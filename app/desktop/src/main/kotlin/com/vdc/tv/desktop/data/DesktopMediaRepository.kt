package com.vdc.tv.desktop.data

import java.io.IOException
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import org.jellyfin.sdk.model.api.AuthenticateUserByName
import org.jellyfin.sdk.model.api.BaseItemDto
import org.jellyfin.sdk.model.api.BaseItemKind
import org.jellyfin.sdk.model.api.CreateUserByName
import org.jellyfin.sdk.model.api.ImageType
import org.jellyfin.sdk.model.api.ItemFields
import org.jellyfin.sdk.model.api.UserDto
import org.jellyfin.sdk.model.api.ItemFilter
import org.jellyfin.sdk.model.api.ItemSortBy
import org.jellyfin.sdk.model.api.MediaSegmentType
import org.jellyfin.sdk.model.api.MediaSourceInfo
import org.jellyfin.sdk.model.api.MediaStreamType
import org.jellyfin.sdk.model.api.VideoRangeType
import org.jellyfin.sdk.model.api.SortOrder
import org.jellyfin.sdk.model.api.PlaybackInfoDto
import org.jellyfin.sdk.model.api.PlaybackStartInfo
import org.jellyfin.sdk.model.api.PlaybackProgressInfo
import org.jellyfin.sdk.model.api.PlaybackStopInfo
import org.jellyfin.sdk.model.api.PlayMethod
import org.jellyfin.sdk.model.api.RepeatMode
import org.jellyfin.sdk.model.api.PlaybackOrder
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import kotlin.math.roundToLong
import com.vdc.tv.desktop.util.Timber

/**
 * Desktop-facing media item with its resolved trailer information.
 *
 * [trailerUrl] points at a locally stored trailer stream when the server has one
 * ([localTrailer] is set), otherwise it contains the first RemoteTrailers URL.
 */
data class DesktopMediaItem(
    val item: BaseItemDto,
    val trailerUrl: String? = null,
    val localTrailer: BaseItemDto? = null,
)

/**
 * A playback segment (intro, outro/credits, recap, …) resolved for an item.
 *
 * Times are expressed in Jellyfin ticks (100-nanosecond units), exactly like the
 * Android `FindroidSegment` model used by the phone app.
 */
data class DesktopMediaSegment(
    val type: MediaSegmentType,
    val startTicks: Long,
    val endTicks: Long,
)

/**
 * A playable version (Jellyfin `MediaSource`) of an item.
 *
 * Items merged by Jellyfin's Merge Versions plugin expose one media source per file.
 * [label] is a human-friendly summary such as `1080p · Dutch` or `Director's Cut · 4K · English`
 * that can be shown directly in the version picker on the detail screen.
 */
data class DesktopMediaVersion(
    val id: String,
    val name: String?,
    val path: String?,
    val container: String?,
    val label: String,
    val width: Int? = null,
    val height: Int? = null,
    val videoCodec: String? = null,
    val audioLanguage: String? = null,
    val videoRange: String? = null,
    val bitrate: Int? = null,
)

/**
 * High-level repository for desktop fetching real Jellyfin libraries,
 * items, seasons, episodes, and actions like watched toggling.
 */
class DesktopMediaRepository(
    private val jellyfinApi: DesktopJellyfinApi,
    private val appPreferences: DesktopAppPreferences,
    private val serverDatabase: DesktopServerDatabase,
) {
    /** Disk cache for Jellyfin JSON answers, so a repeat visit does not wait on the server. */
    private val jsonCache = DesktopJsonCache(
        java.io.File(java.io.File(System.getProperty("user.home"), ".vdc-tv/cache"), "api")
    )

    /** Used to refresh cached answers in the background, after the screen already got its data. */
    private val backgroundScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** A cached answer younger than this is used as-is; an older one is refreshed in the background. */
    private val jsonCacheMaxAgeMillis = 60_000L

    val baseUrl: String
        get() = jellyfinApi.api.baseUrl.orEmpty().trimEnd('/')

    val accessToken: String?
        get() = jellyfinApi.accessToken

    val userId: UUID?
        get() = jellyfinApi.userId

    fun requireUserId(): UUID {
        return userId ?: throw IllegalStateException(
            "Jellyfin userId is not initialized. Please log in or check server connection."
        )
    }

    /**
     * Builds a full image URL for poster, backdrop, or primary artwork.
     * Note: maxWidth increased to 800 for Desktop to ensure crisp rendering on high-DPI displays without pixelation.
     */
    fun getItemImageUrl(
        itemId: UUID,
        imageType: String = "Primary",
        maxWidth: Int = 800,
        tag: String? = null,
        imageIndex: Int? = null,
    ): String {
        val base = baseUrl
        val token = accessToken
        val tagParam = if (tag != null) "&tag=$tag" else ""
        val tokenParam = if (token != null) "&ApiKey=$token" else ""
        val indexSegment = if (imageIndex != null && imageIndex > 0) "/$imageIndex" else ""
        return "$base/Items/$itemId/Images/$imageType$indexSegment?maxWidth=$maxWidth$tagParam$tokenParam"
    }

    /**
     * Resolves a 16:9 landscape image for episodic Home rows (Continue Watching / Next Up).
     * Note: maxWidth increased to 1280 for Desktop to ensure crisp widescreen landscape thumbnails.
     */
    fun getLandscapeImageUrl(item: BaseItemDto, maxWidth: Int = 1280): String {
        item.imageTags?.get(ImageType.THUMB)?.let { tag ->
            return getItemImageUrl(item.id, "Thumb", maxWidth, tag)
        }

        item.backdropImageTags?.firstOrNull()?.let { tag ->
            return getItemImageUrl(item.id, "Backdrop", maxWidth, tag)
        }

        val parentThumbItemId = item.parentThumbItemId ?: item.seriesId
        if (parentThumbItemId != null) {
            val parentThumbTag = item.parentThumbImageTag ?: item.seriesThumbImageTag
            return getItemImageUrl(parentThumbItemId, "Thumb", maxWidth, parentThumbTag)
        }

        return getItemImageUrl(item.id, "Primary", maxWidth, item.imageTags?.get(ImageType.PRIMARY))
    }

    /**
     * Resolves a clear logo URL for hero banner and item detail screens.
     * Uses Logo when present in ImageTags, or ParentLogoItemId / ParentLogoImageTag.
     */
    fun getLogoUrl(item: BaseItemDto, maxWidth: Int = 800): String? {
        val logoTag = item.imageTags?.get(ImageType.LOGO)
        if (logoTag != null || item.imageTags?.containsKey(ImageType.LOGO) == true) {
            return getItemImageUrl(item.id, "Logo", maxWidth, logoTag)
        }
        val parentLogoItemId = item.parentLogoItemId
        if (parentLogoItemId != null) {
            val parentLogoTag = item.parentLogoImageTag
            return getItemImageUrl(parentLogoItemId, "Logo", maxWidth, parentLogoTag)
        }
        return null
    }

    fun getItemLogoUrl(item: BaseItemDto, maxWidth: Int = 800): String? = getLogoUrl(item, maxWidth)

    // ---- Remote metadata / Identify (admin) ----

    /** Maps an item type name to Jellyfin's remote-search endpoint segment. */
    private fun remoteSearchEndpoint(itemType: String): String = when (itemType.trim().lowercase()) {
        "movie" -> "Movie"
        "series" -> "Series"
        "episode" -> "Episode"
        "musicalbum", "music_album" -> "MusicAlbum"
        "musicvideo", "music_video" -> "MusicVideo"
        else -> itemType.trim()
    }

    /** Resolves a remote poster URL (absolute, or a server-relative path). */
    fun resolveRemoteImageUrl(imageUrl: String?): String? {
        if (imageUrl.isNullOrBlank()) return null
        return if (imageUrl.startsWith("http://") || imageUrl.startsWith("https://")) {
            imageUrl
        } else {
            "$baseUrl/${imageUrl.trimStart('/')}"
        }
    }

    /**
     * Searches the server's enabled remote metadata providers (TheMovieDb, TheTVDB, …)
     * via `POST /Items/RemoteSearch/{endpointType}`.
     */
    suspend fun searchRemoteMetadata(
        itemType: String,
        name: String,
        year: Int?,
        providerIds: Map<String, String> = emptyMap(),
    ): List<RemoteMetadataResult> = withContext(Dispatchers.IO) {
        val base = baseUrl
        val token = accessToken
            ?: throw IllegalStateException("Cannot search remote metadata: not authenticated (no access token)")
        val endpoint = remoteSearchEndpoint(itemType)
        val url = "$base/Items/RemoteSearch/$endpoint"

        val requestJson = buildJsonObject {
            putJsonObject("SearchInfo") {
                put("Name", name)
                if (year != null) put("Year", year)
                if (providerIds.isNotEmpty()) {
                    putJsonObject("ProviderIds") {
                        providerIds.forEach { (key, value) -> put(key, value) }
                    }
                }
            }
            put("IncludeDisabledProviders", false)
        }

        Timber.i("Remote metadata search ($endpoint) for '$name'${year?.let { " ($it)" } ?: ""}")
        val req = Request.Builder()
            .url(url)
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .post(requestJson.toString().toRequestBody("application/json".toMediaType()))
            .build()

        try {
            httpClient.newCall(req).execute().use { res ->
                val body = res.body.string()
                if (!res.isSuccessful) {
                    val detail = body.take(500).ifBlank { "<empty response body>" }
                    throw IOException("Remote metadata search failed: HTTP ${res.code} ${res.message} - $detail")
                }

                val array = jsonParser.parseToJsonElement(body) as? JsonArray ?: return@use emptyList()
                array.mapNotNull { element ->
                    val obj = element as? JsonObject ?: return@mapNotNull null
                    val providerIdsMap = (obj["ProviderIds"] as? JsonObject)
                        ?.mapNotNull { (key, value) ->
                            runCatching { value.jsonPrimitive.contentOrNull }
                                .getOrNull()
                                ?.let { key to it }
                        }
                        ?.toMap()
                        .orEmpty()

                    RemoteMetadataResult(
                        name = obj["Name"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                        productionYear = obj["ProductionYear"]?.jsonPrimitive?.intOrNull,
                        overview = obj["Overview"]?.jsonPrimitive?.contentOrNull,
                        imageUrl = obj["ImageUrl"]?.jsonPrimitive?.contentOrNull,
                        providerName = obj["SearchProviderName"]?.jsonPrimitive?.contentOrNull,
                        providerIds = providerIdsMap,
                        rawJson = obj.toString(),
                    )
                }
            }
        } catch (e: Exception) {
            Timber.e(e, "Error searching remote metadata for '$name'")
            throw e
        }
    }

    /**
     * Applies a selected remote metadata result to [itemId] via
     * `POST /Items/RemoteSearch/Apply/{itemId}?ReplaceAllImages=…`.
     */
    suspend fun applyRemoteMetadata(
        itemId: String,
        result: RemoteMetadataResult,
        replaceAllImages: Boolean = true,
    ): Boolean = withContext(Dispatchers.IO) {
        val base = baseUrl
        val token = accessToken
            ?: throw IllegalStateException("Cannot apply remote metadata: not authenticated (no access token)")
        val url = "$base/Items/RemoteSearch/Apply/$itemId?ReplaceAllImages=$replaceAllImages"

        val req = Request.Builder()
            .url(url)
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .post(result.rawJson.toRequestBody("application/json".toMediaType()))
            .build()

        try {
            httpClient.newCall(req).execute().use { res ->
                val body = res.body.string()
                if (!res.isSuccessful) {
                    val detail = body.take(500).ifBlank { "<empty response body>" }
                    throw IOException("Applying remote metadata failed: HTTP ${res.code} ${res.message} - $detail")
                }
            }
            Timber.i("Applied remote metadata to $itemId from ${result.providerLabel}")
            true
        } catch (e: Exception) {
            Timber.e(e, "Error applying remote metadata to $itemId")
            throw e
        }
    }

    // ---- Image management / Edit Images (admin) ----

    private fun encodeQuery(value: String): String =
        URLEncoder.encode(value, StandardCharsets.UTF_8.toString())

    private fun mediaBrowserAuthHeader(token: String): String =
        "MediaBrowser Token=\"$token\""

    /** Lists the images that currently exist on the server for an item. */
    suspend fun getItemImages(itemId: UUID): List<ItemImageInfo> = withContext(Dispatchers.IO) {
        val base = baseUrl
        val token = accessToken
            ?: throw IllegalStateException("Cannot load item images: not authenticated (no access token)")
        val url = "$base/Items/$itemId/Images"

        val req = Request.Builder()
            .url(url)
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .get()
            .build()

        try {
            httpClient.newCall(req).execute().use { res ->
                val body = res.body.string()
                if (!res.isSuccessful) {
                    val detail = body.take(500).ifBlank { "<empty response body>" }
                    throw IOException("Loading item images failed: HTTP ${res.code} ${res.message} - $detail")
                }
                val array = jsonParser.parseToJsonElement(body) as? JsonArray ?: return@use emptyList()
                array.mapNotNull { element ->
                    val obj = element as? JsonObject ?: return@mapNotNull null
                    ItemImageInfo(
                        imageType = obj["ImageType"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                        imageIndex = obj["ImageIndex"]?.jsonPrimitive?.intOrNull ?: 0,
                        width = obj["Width"]?.jsonPrimitive?.intOrNull,
                        height = obj["Height"]?.jsonPrimitive?.intOrNull,
                        imageTag = obj["ImageTag"]?.jsonPrimitive?.contentOrNull,
                    )
                }
            }
        } catch (e: Exception) {
            Timber.e(e, "Error loading images for item $itemId")
            throw e
        }
    }

    /** Deletes a single image slot (`DELETE /Items/{itemId}/Images/{type}/{index}`). */
    suspend fun deleteItemImage(itemId: UUID, imageType: String, imageIndex: Int): Boolean =
        withContext(Dispatchers.IO) {
            val base = baseUrl
            val token = accessToken
                ?: throw IllegalStateException("Cannot delete image: not authenticated (no access token)")
            val url = "$base/Items/$itemId/Images/$imageType/$imageIndex"

            val req = Request.Builder()
                .url(url)
                .addHeader("Authorization", mediaBrowserAuthHeader(token))
                .delete()
                .build()

            try {
                httpClient.newCall(req).execute().use { res ->
                    val body = res.body.string()
                    if (!res.isSuccessful) {
                        val detail = body.take(300).ifBlank { "<empty response body>" }
                        throw IOException("Deleting image failed: HTTP ${res.code} ${res.message} - $detail")
                    }
                }
                Timber.i("Deleted $imageType[$imageIndex] for item $itemId")
                true
            } catch (e: Exception) {
                Timber.e(e, "Error deleting $imageType[$imageIndex] for item $itemId")
                throw e
            }
        }

    /**
     * Searches remote image providers for replacements.
     * `GET /Items/{itemId}/RemoteImages?type={type}&startIndex=0&limit=40&includeAllLanguages=…`
     */
    suspend fun getRemoteImages(
        itemId: UUID,
        imageType: String,
        includeAllLanguages: Boolean,
    ): List<RemoteImageInfo> = withContext(Dispatchers.IO) {
        val base = baseUrl
        val token = accessToken
            ?: throw IllegalStateException("Cannot search remote images: not authenticated (no access token)")
        val url = "$base/Items/$itemId/RemoteImages" +
            "?type=${encodeQuery(imageType)}&startIndex=0&limit=40&includeAllLanguages=$includeAllLanguages"

        val req = Request.Builder()
            .url(url)
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .get()
            .build()

        try {
            httpClient.newCall(req).execute().use { res ->
                val body = res.body.string()
                if (!res.isSuccessful) {
                    val detail = body.take(500).ifBlank { "<empty response body>" }
                    throw IOException("Remote image search failed: HTTP ${res.code} ${res.message} - $detail")
                }
                val root = jsonParser.parseToJsonElement(body) as? JsonObject ?: return@use emptyList()
                val array = root["Images"] as? JsonArray ?: return@use emptyList()
                array.mapNotNull { element ->
                    val obj = element as? JsonObject ?: return@mapNotNull null
                    RemoteImageInfo(
                        providerName = obj["ProviderName"]?.jsonPrimitive?.contentOrNull,
                        url = obj["Url"]?.jsonPrimitive?.contentOrNull,
                        thumbnailUrl = obj["ThumbnailUrl"]?.jsonPrimitive?.contentOrNull,
                        width = obj["Width"]?.jsonPrimitive?.intOrNull,
                        height = obj["Height"]?.jsonPrimitive?.intOrNull,
                        language = obj["Language"]?.jsonPrimitive?.contentOrNull,
                        communityRating = obj["CommunityRating"]?.jsonPrimitive?.doubleOrNull,
                        voteCount = obj["VoteCount"]?.jsonPrimitive?.intOrNull,
                        type = obj["Type"]?.jsonPrimitive?.contentOrNull,
                    )
                }
            }
        } catch (e: Exception) {
            Timber.e(e, "Error searching remote $imageType images for item $itemId")
            throw e
        }
    }

    /**
     * Asks Jellyfin to download and permanently store a remote image on the server.
     * `POST /Items/{itemId}/RemoteImages/Download?type=…&imageUrl=…&providerName=…`
     */
    suspend fun downloadRemoteImage(
        itemId: UUID,
        imageType: String,
        imageUrl: String,
        providerName: String?,
    ): Boolean = withContext(Dispatchers.IO) {
        val base = baseUrl
        val token = accessToken
            ?: throw IllegalStateException("Cannot download image: not authenticated (no access token)")
        val providerParam = providerName?.takeIf { it.isNotBlank() }
            ?.let { "&providerName=${encodeQuery(it)}" }
            .orEmpty()
        val url = "$base/Items/$itemId/RemoteImages/Download" +
            "?type=${encodeQuery(imageType)}&imageUrl=${encodeQuery(imageUrl)}$providerParam"

        val req = Request.Builder()
            .url(url)
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .post("".toRequestBody("application/json".toMediaType()))
            .build()

        try {
            httpClient.newCall(req).execute().use { res ->
                val body = res.body.string()
                if (!res.isSuccessful) {
                    val detail = body.take(300).ifBlank { "<empty response body>" }
                    throw IOException("Downloading image failed: HTTP ${res.code} ${res.message} - $detail")
                }
            }
            Timber.i("Downloaded remote $imageType image for item $itemId")
            true
        } catch (e: Exception) {
            Timber.e(e, "Error downloading remote image for item $itemId")
            throw e
        }
    }

    // ---- Profiles / session switching ----

    /** Builds a Jellyfin profile avatar URL from the user's primary image tag. */
    fun getUserAvatarUrl(userId: UUID, primaryImageTag: String?, maxHeight: Int = 240): String {
        val base = baseUrl
        val token = accessToken
        val tagParam = if (!primaryImageTag.isNullOrBlank()) "&tag=$primaryImageTag" else ""
        val tokenParam = if (token != null) "&ApiKey=$token" else ""
        return "$base/Users/$userId/Images/Primary?maxHeight=$maxHeight$tagParam$tokenParam"
    }

    /** Returns the currently authenticated user, or null when the call fails. */
    suspend fun getCurrentProfile(): UserDto? = withContext(Dispatchers.IO) {
        try {
            jellyfinApi.userApi.getCurrentUser().content
        } catch (e: Exception) {
            Timber.e(e, "Failed to load current profile: ${e.message}")
            null
        }
    }

    /**
     * Lists all visible profiles from `/Users/Public`, then merges in the currently
     * authenticated user in case they are hidden from the public list.
     */
    suspend fun getServerProfiles(): List<UserDto> = withContext(Dispatchers.IO) {
        val merged = LinkedHashMap<UUID, UserDto>()

        try {
            jellyfinApi.userApi.getPublicUsers().content.forEach { user ->
                merged[user.id] = user
            }
        } catch (e: Exception) {
            Timber.e(e, "Failed to load public users: ${e.message}")
        }

        try {
            val current = jellyfinApi.userApi.getCurrentUser().content
            merged[current.id] = current
        } catch (e: Exception) {
            Timber.e(e, "Failed to load current user for profile list: ${e.message}")
        }

        merged.values.sortedBy { (it.name ?: "").lowercase() }
    }

    /**
     * Authenticates as another Jellyfin profile and persists the new user id + token.
     * Pass an empty [password] for profiles without a PIN/password.
     */
    suspend fun authenticateProfile(profile: UserDto, password: String): UserDto = withContext(Dispatchers.IO) {
        try {
            val result = jellyfinApi.userApi.authenticateUserByName(
                AuthenticateUserByName(
                    username = profile.name.orEmpty(),
                    pw = password,
                )
            ).content

            val user = result.user
                ?: throw IllegalStateException("Authentication succeeded but no user was returned")
            val token = result.accessToken
                ?: throw IllegalStateException("Authentication succeeded but no access token was returned")

            val address = baseUrl
            val serverId = appPreferences.currentServer

            jellyfinApi.updateServer(address, token)
            jellyfinApi.userId = user.id
            appPreferences.currentUserId = user.id
            appPreferences.currentUserName = user.name
            appPreferences.accessToken = token

            if (serverId != null) {
                serverDatabase.addUser(
                    DesktopServerDatabase.UserRecord(
                        id = user.id,
                        serverId = serverId,
                        name = user.name.orEmpty(),
                        accessToken = token,
                    )
                )
            }

            Timber.i("Switched to profile '${user.name}' (userId=${user.id})")
            user
        } catch (e: Exception) {
            Timber.e(e, "Failed to authenticate profile '${profile.name}': ${e.message}")
            throw e
        }
    }

    /**
     * Creates a new Jellyfin user on the server. Requires the active session to be an admin.
     */
    suspend fun createProfile(name: String, password: String): UserDto = withContext(Dispatchers.IO) {
        try {
            val created = jellyfinApi.userApi.createUserByName(
                CreateUserByName(
                    name = name,
                    password = password,
                )
            ).content
            Timber.i("Created profile '${created.name}' (userId=${created.id})")
            created
        } catch (e: Exception) {
            Timber.e(e, "Failed to create profile '$name': ${e.message}")
            throw e
        }
    }

    /**
     * Fetches user media libraries/views (e.g., Movies, TV Shows, Music, etc.).
     */
        suspend fun getUserViews(): List<BaseItemDto> = cachedJson(
        key = "views",
        serializer = ListSerializer(BaseItemDto.serializer()),
    ) {
        withContext(Dispatchers.IO) {
            val uid = requireUserId()
            try {
                val response = jellyfinApi.viewsApi.getUserViews(userId = uid)
                val items = response.content.items
                Timber.i("getUserViews(userId=$uid) returned ${items.size} libraries: ${items.map { it.name } }")
                items
            } catch (e: Exception) {
                Timber.e(e, "Failed to load user views for userId $uid: ${e.message}")
                throw e
            }
        }
    }

    /**
     * Fetches items to continue watching.
     */
    suspend fun getResumeItems(limit: Int = 12): List<BaseItemDto> = cachedJson(
        key = "resume/$limit",
        serializer = ListSerializer(BaseItemDto.serializer()),
    ) {
        withContext(Dispatchers.IO) {
            val uid = requireUserId()
            try {
                val response = jellyfinApi.itemsApi.getResumeItems(
                    userId = uid,
                    limit = limit,
                    fields = listOf(ItemFields.PRIMARY_IMAGE_ASPECT_RATIO, ItemFields.OVERVIEW),
                )
                val items = response.content.items
                Timber.i("getResumeItems(userId=$uid) returned ${items.size} items")
                items
            } catch (e: Exception) {
                Timber.e(e, "Failed to load resume items for userId $uid: ${e.message}")
                throw e
            }
        }
    }

    /**
     * Fetches next up episodes.
     */
    suspend fun getNextUp(limit: Int = 12): List<BaseItemDto> = cachedJson(
        key = "nextup/$limit",
        serializer = ListSerializer(BaseItemDto.serializer()),
    ) {
        withContext(Dispatchers.IO) {
        val uid = requireUserId()
        try {
            // Safety net: hide any episode that is already in Continue Watching.
            val resumeIds = try {
                jellyfinApi.itemsApi.getResumeItems(
                    userId = uid,
                    limit = 100,
                ).content.items.mapNotNull { it.id }.toSet()
            } catch (e: Exception) {
                Timber.w(e, "Failed to load resume IDs for Next Up filtering")
                emptySet()
            }

            val response = jellyfinApi.showsApi.getNextUp(
                userId = uid,
                limit = limit,
                enableResumable = false,
                fields = listOf(ItemFields.PRIMARY_IMAGE_ASPECT_RATIO, ItemFields.OVERVIEW),
            )
            val items = response.content.items.filterNot { it.id in resumeIds }
            Timber.i("getNextUp(userId=$uid) returned ${items.size} items (${response.content.items.size - items.size} filtered as resumable)")
            items
        } catch (e: Exception) {
            Timber.e(e, "Failed to load next up items for userId $uid: ${e.message}")
            throw e
        }
        }
    }

    /**
     * Fetches latest added items.
     */
    suspend fun getLatestItems(parentId: UUID? = null, limit: Int = 16): List<BaseItemDto> = cachedJson(
        key = "latest/$parentId/$limit",
        serializer = ListSerializer(BaseItemDto.serializer()),
    ) {
        withContext(Dispatchers.IO) {
            val uid = requireUserId()
            try {
                val response = jellyfinApi.userLibraryApi.getLatestMedia(
                    userId = uid,
                    parentId = parentId,
                    limit = limit,
                    fields = listOf(ItemFields.PRIMARY_IMAGE_ASPECT_RATIO, ItemFields.OVERVIEW),
                )
                val items = response.content
                Timber.i("getLatestMedia(userId=$uid, parentId=$parentId) returned ${items.size} items")
                items
            } catch (e: Exception) {
                Timber.e(e, "Failed to load latest items for userId $uid: ${e.message}")
                throw e
            }
        }
    }

    /**
     * Fetches the newest items of a single type (for the configurable "Latest Movies" /
     * "Latest Shows" Home rows).
     */
    suspend fun getLatestByKind(kind: BaseItemKind, limit: Int = 20): List<BaseItemDto> = cachedJson(
        key = "latest-kind/${kind.name}/$limit",
        serializer = ListSerializer(BaseItemDto.serializer()),
    ) {
        withContext(Dispatchers.IO) {
            val uid = requireUserId()
            try {
                val response = jellyfinApi.itemsApi.getItems(
                    userId = uid,
                    includeItemTypes = listOf(kind),
                    recursive = true,
                    sortBy = listOf(ItemSortBy.DATE_CREATED),
                    sortOrder = listOf(SortOrder.DESCENDING),
                    limit = limit,
                    fields = listOf(ItemFields.PRIMARY_IMAGE_ASPECT_RATIO, ItemFields.OVERVIEW),
                )
                val items = response.content.items
                Timber.i("getLatestByKind(userId=$uid, kind=$kind) returned ${items.size} items")
                items
            } catch (e: Exception) {
                Timber.e(e, "Failed to load latest ${kind.name} items for user $uid: ${e.message}")
                throw e
            }
        }
    }

    data class PagedItemsResult(
        val items: List<BaseItemDto>,
        val totalRecordCount: Int,
    )

    /**
     * Browses items within a collection/library with pagination and strict item type filtering
     * so folder items (like 'fi' / 'fr') never appear in the grid.
     */
    suspend fun getLibraryItems(
        parentId: UUID,
        includeItemTypes: List<BaseItemKind>? = null,
        sortBy: ItemSortBy = ItemSortBy.SORT_NAME,
        sortOrder: SortOrder = SortOrder.ASCENDING,
        searchTerm: String? = null,
        startIndex: Int = 0,
        limit: Int = 60,
    ): PagedItemsResult = withContext(Dispatchers.IO) {
        val uid = requireUserId()
        val effectiveTypes = includeItemTypes?.takeIf { it.isNotEmpty() }
            ?: listOf(BaseItemKind.MOVIE, BaseItemKind.SERIES)
        try {
            val response = jellyfinApi.itemsApi.getItems(
                userId = uid,
                parentId = parentId,
                includeItemTypes = effectiveTypes,
                sortBy = listOf(sortBy),
                sortOrder = listOf(sortOrder),
                searchTerm = searchTerm,
                recursive = true,
                startIndex = startIndex,
                limit = limit,
                fields = listOf(
                    ItemFields.PRIMARY_IMAGE_ASPECT_RATIO,
                    ItemFields.OVERVIEW,
                    ItemFields.ITEM_COUNTS,
                ),
            )
            val items = response.content.items
            val total = response.content.totalRecordCount ?: (startIndex + items.size)
            Timber.i("getItems(userId=$uid, parentId=$parentId, types=$effectiveTypes, startIndex=$startIndex, limit=$limit) returned ${items.size}/$total items")
            PagedItemsResult(items, total)
        } catch (e: Exception) {
            Timber.e(e, "Failed to get library items for parent $parentId, user $uid: ${e.message}")
            throw e
        }
    }

    /**
     * Featured Movies and Series for the Home hero banner.
     *
     * Deliberately restricted to top-level [BaseItemKind.MOVIE] and [BaseItemKind.SERIES] so the
     * banner never shows individual episode titles. Unplayed items are preferred, newest first.
     */
    suspend fun getFeaturedItems(limit: Int = 6): List<BaseItemDto> = cachedJson(
        key = "featured/$limit",
        serializer = ListSerializer(BaseItemDto.serializer()),
    ) {
        withContext(Dispatchers.IO) {
            val uid = requireUserId()
            try {
                val response = jellyfinApi.itemsApi.getItems(
                    userId = uid,
                    includeItemTypes = listOf(BaseItemKind.MOVIE, BaseItemKind.SERIES),
                    recursive = true,
                    sortBy = listOf(ItemSortBy.DATE_CREATED),
                    sortOrder = listOf(SortOrder.DESCENDING),
                    filters = listOf(ItemFilter.IS_UNPLAYED),
                    limit = limit,
                    fields = listOf(
                        ItemFields.OVERVIEW,
                        ItemFields.GENRES,
                    ),
                )
                val items = response.content.items
                Timber.i("getFeaturedItems(userId=$uid) returned ${items.size} movie/series items")
                items
            } catch (e: Exception) {
                Timber.e(e, "Failed to load featured items for user $uid: ${e.message}")
                throw e
            }
        }
    }

    /**
     * Fetches all genres available to the current user (/Genres with UserId).
     */
    suspend fun getGenres(limit: Int = 500): List<BaseItemDto> = withContext(Dispatchers.IO) {
        val uid = requireUserId()
        try {
            val response = jellyfinApi.genresApi.getGenres(
                userId = uid,
                sortBy = listOf(ItemSortBy.SORT_NAME),
                sortOrder = listOf(SortOrder.ASCENDING),
                limit = limit,
            )
            val genres = response.content.items
            Timber.i("getGenres(userId=$uid) returned ${genres.size} genres")
            genres
        } catch (e: Exception) {
            Timber.e(e, "Failed to load genres for user $uid: ${e.message}")
            throw e
        }
    }

    /**
     * Fetches a randomized selection of Movies and Series for a genre Home row.
     */
    suspend fun getItemsByGenre(genre: String, limit: Int = 20): List<BaseItemDto> = cachedJson(
        key = "genre/$genre/$limit",
        serializer = ListSerializer(BaseItemDto.serializer()),
    ) {
        withContext(Dispatchers.IO) {
            val uid = requireUserId()
            try {
                val response = jellyfinApi.itemsApi.getItems(
                    userId = uid,
                    genres = listOf(genre),
                    includeItemTypes = listOf(BaseItemKind.MOVIE, BaseItemKind.SERIES),
                    recursive = true,
                    sortBy = listOf(ItemSortBy.RANDOM),
                    limit = limit,
                    fields = listOf(ItemFields.PRIMARY_IMAGE_ASPECT_RATIO, ItemFields.OVERVIEW),
                )
                val items = response.content.items
                Timber.i("getItemsByGenre(userId=$uid, genre='$genre') returned ${items.size} items")
                items
            } catch (e: Exception) {
                Timber.e(e, "Failed to load genre items for '$genre', user $uid: ${e.message}")
                throw e
            }
        }
    }

    /**
     * Global search across all libraries.
     *
     * Hits Jellyfin's `/Users/{userId}/Items` endpoint with `SearchTerm` + `Recursive=true` so
     * any server-side search backend (such as the Meilisearch plugin) is used automatically.
     * Pass [includeItemTypes] to restrict the search to the quick filter pills on the UI.
     */
    suspend fun searchItems(
        query: String,
        includeItemTypes: List<BaseItemKind>? = null,
        limit: Int = 40,
    ): List<BaseItemDto> = withContext(Dispatchers.IO) {
        val uid = requireUserId()
        if (query.isBlank()) return@withContext emptyList()
        val base = baseUrl
        val token = accessToken
            ?: throw IllegalStateException("Cannot search items: not authenticated (no access token)")

        val url = buildString {
            append(base)
            append("/Users/$uid/Items")
            append("?SearchTerm=")
            append(encodeQuery(query))
            append("&Recursive=true")
            append("&Limit=")
            append(limit)
            append("&Fields=PrimaryImageAspectRatio,Overview")
            if (!includeItemTypes.isNullOrEmpty()) {
                append("&IncludeItemTypes=")
                append(includeItemTypes.joinToString(",") { it.serialName })
            }
        }

        val req = Request.Builder()
            .url(url)
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .get()
            .build()

        try {
            httpClient.newCall(req).execute().use { res ->
                val body = res.body.string()
                if (!res.isSuccessful) {
                    val detail = body.take(500).ifBlank { "<empty response body>" }
                    throw IOException("Search failed: HTTP ${res.code} ${res.message} - $detail")
                }
                val root = jsonParser.parseToJsonElement(body) as? JsonObject ?: return@use emptyList()
                val array = root["Items"] as? JsonArray ?: return@use emptyList()
                val items = array.mapNotNull { element ->
                    val obj = element as? JsonObject ?: return@mapNotNull null
                    runCatching { jsonParser.decodeFromString<BaseItemDto>(obj.toString()) }.getOrNull()
                }
                Timber.i(
                    "searchItems(query='$query', userId=$uid, types=${includeItemTypes?.map { it.serialName }}) " +
                        "returned ${items.size} results"
                )
                items
            }
        } catch (e: Exception) {
            Timber.e(e, "Failed search query '$query' for user $uid: ${e.message}")
            throw e
        }
    }

    /**
     * Fetches complete item details.
     */
    suspend fun getItem(itemId: UUID): BaseItemDto? = withContext(Dispatchers.IO) {
        val uid = requireUserId()
        try {
            jellyfinApi.userLibraryApi.getItem(itemId = itemId, userId = uid).content
        } catch (e: Exception) {
            Timber.e(e, "Failed to fetch item $itemId for user $uid: ${e.message}")
            throw e
        }
    }

    // ---- Media versions (Merge Versions plugin) ----

    /** Parses the item's Jellyfin `MediaSources` into readable, playable versions. */
    fun getMediaVersions(item: BaseItemDto): List<DesktopMediaVersion> =
        parseMediaVersions(item.mediaSources, item.name)

    /**
     * Parses a raw [MediaSourceInfo] list into [DesktopMediaVersion]s.
     *
     * Each label is composed from the version name (when it is meaningful), the video
     * resolution (1080p / 4K / …), HDR range and the default audio language, so merged
     * versions such as "1080p · Dutch" and "4K · English" are easy to tell apart.
     */
    fun parseMediaVersions(
        mediaSources: List<MediaSourceInfo>?,
        itemName: String? = null,
    ): List<DesktopMediaVersion> {
        val sources = mediaSources
            ?.filter { !it.id.isNullOrBlank() }
            ?: return emptyList()

        return sources.mapIndexed { index, source ->
            val streams = source.mediaStreams.orEmpty()
            val video = streams.firstOrNull { it.type == MediaStreamType.VIDEO }
            val audio = streams.firstOrNull { it.type == MediaStreamType.AUDIO && it.isDefault }
                ?: streams.firstOrNull { it.type == MediaStreamType.AUDIO }

            val resolution = resolutionLabel(video?.width, video?.height)
                ?: inferResolutionLabel(source.name, source.path)
            val audioLanguage = audio?.language
                ?.trim()
                ?.takeIf { it.isNotBlank() && it.lowercase() !in UNDEFINED_LANGUAGE_CODES }
                ?.let(::languageDisplayName)
            val videoRange = videoRangeLabel(video?.videoRangeType)
            val versionName = cleanVersionName(source.name, itemName)

            val parts = buildList {
                if (versionName != null) add(versionName)
                if (resolution != null) add(resolution)
                if (videoRange != null) add(videoRange)
                if (audioLanguage != null) add(audioLanguage)
            }.distinctBy { it.lowercase() }

            DesktopMediaVersion(
                id = source.id.orEmpty(),
                name = source.name,
                path = source.path,
                container = source.container,
                label = parts.joinToString(" · ").ifBlank { "Version ${index + 1}" },
                width = video?.width,
                height = video?.height,
                videoCodec = video?.codec,
                audioLanguage = audioLanguage,
                videoRange = videoRange,
                bitrate = source.bitrate,
            )
        }
    }

    private fun resolutionLabel(width: Int?, height: Int?): String? {
        val h = height ?: return null
        val w = width ?: 0
        return when {
            h >= 2000 || w >= 3500 -> "4K"
            h >= 1000 -> "1080p"
            h >= 700 -> "720p"
            h >= 500 -> "576p"
            h >= 400 -> "480p"
            else -> "${h}p"
        }
    }

    private fun inferResolutionLabel(vararg hints: String?): String? {
        val text = hints.filterNotNull().joinToString(" ").lowercase()
        if (text.isBlank()) return null
        return when {
            "2160" in text || "4k" in text || "uhd" in text -> "4K"
            "1080" in text || "fhd" in text -> "1080p"
            "720" in text -> "720p"
            "576" in text -> "576p"
            "480" in text -> "480p"
            else -> null
        }
    }

    private fun videoRangeLabel(range: VideoRangeType?): String? = when (range) {
        VideoRangeType.HDR10, VideoRangeType.HDR10_PLUS -> "HDR"
        VideoRangeType.HLG -> "HLG"
        VideoRangeType.DOVI,
        VideoRangeType.DOVI_WITH_HDR10,
        VideoRangeType.DOVI_WITH_HLG,
        VideoRangeType.DOVI_WITH_SDR,
        VideoRangeType.DOVI_WITH_EL,
        VideoRangeType.DOVI_WITH_HDR10_PLUS,
        VideoRangeType.DOVI_WITH_ELHDR10_PLUS -> "Dolby Vision"
        else -> null
    }

    private fun cleanVersionName(rawName: String?, itemName: String?): String? {
        var name = rawName?.trim().orEmpty()
        if (name.isEmpty()) return null
        if (name.contains('/') || name.contains('\\')) return null

        // MediaSource.Name is often the full file title (e.g. "Movie (2016) - Extended
        // Edition v2.1"). Strip the repeated title prefix so the descriptive suffix that
        // distinguishes fanedits / language editions is still visible in the version picker.
        if (itemName != null) {
            name = stripRepeatedTitlePrefix(name, itemName)
        }

        // Drop a trailing media file extension and tidy filename-style separators.
        name = name.replace(VIDEO_FILE_EXTENSION_REGEX, "").trim()
        name = name.replace('_', ' ')
        name = name.replace(Regex("(?<=[A-Za-z])\\.(?=[A-Za-z])"), " ")
        name = name.replace(Regex("\\s+"), " ")
        // Strip leftover separators from the removed title, e.g. ") HDTV-1080p" -> "HDTV-1080p".
        name = name.trimStart('-', '.', ' ', '\t', ')', '–', '—')
        name = name.trimEnd('-', '.', ' ', '\t', '–', '—')
        if (name.isEmpty()) return null

        val lower = name.lowercase()
        if (itemName != null && name.equals(itemName.trim(), ignoreCase = true)) return null
        if (RESOLUTION_ONLY_REGEX.matches(lower)) return null
        return name.take(40)
    }

    /**
     * Removes a leading copy of the item title (optionally followed by a production year)
     * from a [MediaSourceInfo.name], keeping everything after it.
     *
     * Example: `"Fantastic Beasts 2016 - Extended Edition v2.1"` becomes
     * `" - Extended Edition v2.1"`, which is then trimmed by [cleanVersionName].
     */
    private fun stripRepeatedTitlePrefix(name: String, itemName: String): String {
        fun titleWords(value: String): List<String> =
            value.lowercase()
                .replace(NON_ALPHANUMERIC_REGEX, " ")
                .trim()
                .split(' ')
                .filter { it.isNotBlank() }

        val rawTitleWords = titleWords(itemName)
        // A trailing year in the item title ("Movie (2016)") is matched separately.
        val titleWords = rawTitleWords
            .dropLastWhile { YEAR_REGEX.matches(it) }
            .ifEmpty { rawTitleWords }
        if (titleWords.isEmpty()) return name

        val nameWords = Regex("[A-Za-z0-9]+").findAll(name).toList()
        if (nameWords.size < titleWords.size) return name

        val prefix = nameWords.take(titleWords.size)
        val startsWithTitle = prefix.withIndex().all { (index, match) ->
            match.value.lowercase() == titleWords[index]
        }
        if (!startsWithTitle) return name

        var end = prefix.last().range.last + 1
        // Also swallow a standalone production year directly after the title.
        val nextWord = nameWords.getOrNull(titleWords.size)
        if (nextWord != null && YEAR_REGEX.matches(nextWord.value)) {
            end = nextWord.range.last + 1
        }
        return name.substring(end)
    }

    private fun languageDisplayName(code: String): String {
        val key = code.trim().lowercase()
        return LANGUAGE_DISPLAY_NAMES[key]
            ?: key.replaceFirstChar { if (it.isLowerCase()) it.titlecase() else it.toString() }
    }

    /**
     * Splits all versions merged into [itemId] back into separate library items.
     * `DELETE /Videos/{itemId}/Merges` (requires an administrator session).
     */
    suspend fun splitVersions(itemId: UUID): Boolean = withContext(Dispatchers.IO) {
        val base = baseUrl
        val token = accessToken
            ?: throw IllegalStateException("Cannot split versions: not authenticated (no access token)")
        val request = Request.Builder()
            .url("$base/Videos/$itemId/Merges")
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .delete()
            .build()

        try {
            httpClient.newCall(request).execute().use { res ->
                val body = res.body.string()
                if (!res.isSuccessful) {
                    val detail = body.take(500).ifBlank { "<empty response body>" }
                    throw IOException("Splitting versions failed: HTTP ${res.code} ${res.message} - $detail")
                }
            }
            Timber.i("Split merged versions for item $itemId")
            clearMovieCollectionCache()
            true
        } catch (e: Exception) {
            Timber.e(e, "Error splitting versions for item $itemId")
            throw e
        }
    }

    /**
     * Merges several library items into one item with multiple playable versions.
     * `POST /Videos/MergeVersions?ids={commaSeparatedIds}` (requires an administrator session).
     */
    suspend fun mergeVersions(itemIds: List<String>): Boolean = withContext(Dispatchers.IO) {
        val base = baseUrl
        val token = accessToken
            ?: throw IllegalStateException("Cannot merge versions: not authenticated (no access token)")
        val ids = itemIds.map { it.trim() }.filter { it.isNotBlank() }.distinct()
        if (ids.size < 2) {
            throw IllegalArgumentException("At least two item ids are required to merge versions")
        }
        val url = "$base/Videos/MergeVersions?ids=${ids.joinToString(",") { encodeQuery(it) }}"
        val request = Request.Builder()
            .url(url)
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .post("".toRequestBody("application/json".toMediaType()))
            .build()

        try {
            httpClient.newCall(request).execute().use { res ->
                val body = res.body.string()
                if (!res.isSuccessful) {
                    val detail = body.take(500).ifBlank { "<empty response body>" }
                    throw IOException("Merging versions failed: HTTP ${res.code} ${res.message} - $detail")
                }
            }
            Timber.i("Merged ${ids.size} items into one multi-version item: $ids")
            clearMovieCollectionCache()
            true
        } catch (e: Exception) {
            Timber.e(e, "Error merging versions for ids $ids")
            throw e
        }
    }

    /**
     * Finds unmerged duplicate movies for [item] by searching the user's library for the same
     * title and matching on production year and/or TMDb / IMDb provider ids.
     */
    suspend fun findMergeCandidates(item: BaseItemDto): List<BaseItemDto> = withContext(Dispatchers.IO) {
        val uid = requireUserId()
        val base = baseUrl
        val token = accessToken
            ?: throw IllegalStateException("Cannot search duplicates: not authenticated (no access token)")
        val title = item.name?.trim().orEmpty()
        if (title.isBlank()) return@withContext emptyList()

        val url = "$base/Users/$uid/Items" +
            "?IncludeItemTypes=Movie&Recursive=true" +
            "&SearchTerm=${encodeQuery(title)}" +
            "&Fields=ProviderIds,MediaSources&Limit=50"
        val request = Request.Builder()
            .url(url)
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .get()
            .build()

        try {
            httpClient.newCall(request).execute().use { res ->
                val body = res.body.string()
                if (!res.isSuccessful) {
                    val detail = body.take(500).ifBlank { "<empty response body>" }
                    throw IOException("Duplicate search failed: HTTP ${res.code} ${res.message} - $detail")
                }
                val root = jsonParser.parseToJsonElement(body) as? JsonObject
                    ?: return@use emptyList()
                val array = root["Items"] as? JsonArray ?: return@use emptyList()
                val results = array.mapNotNull { element ->
                    val obj = element as? JsonObject ?: return@mapNotNull null
                    runCatching { jsonParser.decodeFromString<BaseItemDto>(obj.toString()) }.getOrNull()
                }

                val candidates = results.filter { candidate ->
                    candidate.id != item.id && isSameMovie(item, candidate)
                }
                Timber.i("Found ${candidates.size} merge candidate(s) for '${item.name}'")
                candidates
            }
        } catch (e: Exception) {
            Timber.e(e, "Error searching merge candidates for '${item.name}'")
            throw e
        }
    }

    private fun isSameMovie(target: BaseItemDto, candidate: BaseItemDto): Boolean {
        val sameProviderId = listOf("Tmdb", "Imdb").any { key ->
            val targetId = providerId(target, key)
            val candidateId = providerId(candidate, key)
            !targetId.isNullOrBlank() && targetId == candidateId
        }
        if (sameProviderId) return true

        val sameTitle = !target.name.isNullOrBlank() &&
            normalizedTitle(target.name) == normalizedTitle(candidate.name)
        return sameTitle && target.productionYear == candidate.productionYear
    }

    private fun providerId(item: BaseItemDto, key: String): String? =
        item.providerIds.orEmpty().entries
            .firstOrNull { it.key.equals(key, ignoreCase = true) }
            ?.value
            ?.takeIf { it.isNotBlank() }

    private fun normalizedTitle(name: String?): String =
        name.orEmpty().trim().lowercase().replace(Regex("\\s+"), " ")

    /**
     * Resolves a [DesktopMediaItem] for [item], including its best available trailer.
     *
     * Local trailers are preferred and exposed as a stream URL on [DesktopMediaItem.trailerUrl]
     * (with [DesktopMediaItem.localTrailer] set so the caller can play it in the in-app player).
     * When no local trailer exists, the first RemoteTrailers URL is used instead and is meant to
     * be opened in the system browser.
     */
    suspend fun resolveDesktopMediaItem(item: BaseItemDto): DesktopMediaItem = withContext(Dispatchers.IO) {
        // Trailers only make sense for movies and main series, not seasons/episodes.
        if (item.type != BaseItemKind.MOVIE && item.type != BaseItemKind.SERIES) {
            return@withContext DesktopMediaItem(item)
        }

        // getItem() does not request the optional trailer fields, so fetch them explicitly
        // when the payload is missing them.
        val metadata = if (item.remoteTrailers == null || item.localTrailerCount == null) {
            fetchTrailerMetadata(item.id)
        } else {
            null
        }

        val localTrailerCount = item.localTrailerCount ?: metadata?.localTrailerCount
        val localTrailer = if (localTrailerCount == null || localTrailerCount > 0) {
            fetchFirstLocalTrailer(item.id)
        } else {
            null
        }

        if (localTrailer != null) {
            return@withContext DesktopMediaItem(
                item = item,
                trailerUrl = getVideoStreamUrl(localTrailer.id),
                localTrailer = localTrailer,
            )
        }

        val remoteTrailerUrl = (item.remoteTrailers ?: metadata?.remoteTrailers)
            ?.firstNotNullOfOrNull { trailer -> trailer.url?.takeIf { it.isNotBlank() } }

        DesktopMediaItem(item = item, trailerUrl = remoteTrailerUrl)
    }

    /** Requests the optional RemoteTrailers / LocalTrailerCount fields for an item. */
    private suspend fun fetchTrailerMetadata(itemId: UUID): BaseItemDto? {
        val uid = userId ?: return null
        return try {
            jellyfinApi.itemsApi.getItems(
                userId = uid,
                ids = listOf(itemId),
                fields = listOf(ItemFields.REMOTE_TRAILERS, ItemFields.LOCAL_TRAILER_COUNT),
                limit = 1,
            ).content.items.firstOrNull()
        } catch (e: Exception) {
            Timber.w(e, "Failed to load trailer metadata for item $itemId: ${e.message}")
            null
        }
    }

    /** Fetches the first local trailer stored on the server for an item. */
    private suspend fun fetchFirstLocalTrailer(itemId: UUID): BaseItemDto? {
        return try {
            jellyfinApi.userLibraryApi.getLocalTrailers(
                itemId = itemId,
                userId = userId,
            ).content.firstOrNull()
        } catch (e: Exception) {
            Timber.w(e, "Failed to load local trailers for item $itemId: ${e.message}")
            null
        }
    }

    /**
     * Fetches seasons for a series.
     */
    suspend fun getSeasons(seriesId: UUID): List<BaseItemDto> = withContext(Dispatchers.IO) {
        val uid = requireUserId()
        try {
            jellyfinApi.showsApi.getSeasons(
                seriesId = seriesId,
                userId = uid,
                fields = listOf(ItemFields.PRIMARY_IMAGE_ASPECT_RATIO, ItemFields.OVERVIEW),
            ).content.items
        } catch (e: Exception) {
            Timber.e(e, "Failed to get seasons for series $seriesId, user $uid: ${e.message}")
            throw e
        }
    }

    /**
     * Fetches episodes for a season or series.
     */
    suspend fun getEpisodes(seriesId: UUID, seasonId: UUID? = null): List<BaseItemDto> = withContext(Dispatchers.IO) {
        val uid = requireUserId()
        try {
            jellyfinApi.showsApi.getEpisodes(
                seriesId = seriesId,
                userId = uid,
                seasonId = seasonId,
                fields = listOf(
                    ItemFields.PRIMARY_IMAGE_ASPECT_RATIO,
                    ItemFields.OVERVIEW,
                ),
            ).content.items
        } catch (e: Exception) {
            Timber.e(e, "Failed to get episodes for series $seriesId, season $seasonId, user $uid: ${e.message}")
            throw e
        }
    }

    /**
     * Fetches intro / outro (credits) segments for an item.
     *
     * Mirrors the Android `JellyfinRepositoryImpl.getSegments()` behaviour: query Jellyfin's
     * `/MediaSegments/{itemId}` endpoint first (the Media Segments API used by the Intro Skipper
     * plugin) and fall back to the plugin's legacy `IntroTimestamps` endpoint when the server
     * does not expose media segments.
     *
     * @param fallbackDurationTicks total runtime of the item, used to close a legacy credits
     *   segment when the plugin only reports where the credits start.
     */
    suspend fun getMediaSegments(
        itemId: UUID,
        fallbackDurationTicks: Long? = null,
    ): List<DesktopMediaSegment> = withContext(Dispatchers.IO) {
        val apiSegments = try {
            jellyfinApi.mediaSegmentsApi.getItemSegments(itemId = itemId).content.items.mapNotNull { segment ->
                val start = segment.startTicks
                val end = segment.endTicks
                if (end > start) {
                    DesktopMediaSegment(
                        type = segment.type,
                        startTicks = start,
                        endTicks = end,
                    )
                } else {
                    null
                }
            }
        } catch (e: Exception) {
            Timber.w(e, "Failed to load media segments for $itemId: ${e.message}")
            emptyList()
        }

        if (apiSegments.isNotEmpty()) {
            return@withContext apiSegments
        }

        // Fallback: legacy Intro Skipper endpoint, which reports second-based timestamps.
        val durationTicks = fallbackDurationTicks
            ?: try {
                getItem(itemId)?.runTimeTicks
            } catch (e: Exception) {
                Timber.w(e, "Failed to resolve runtime for legacy segment fallback ($itemId): ${e.message}")
                null
            }

        fetchLegacyMediaSegments(itemId, durationTicks)
    }

    /**
     * Parses the legacy Intro Skipper plugin response
     * (`GET /Episode/{itemId}/IntroTimestamps`) into [DesktopMediaSegment]s.
     */
    private fun fetchLegacyMediaSegments(itemId: UUID, durationTicks: Long?): List<DesktopMediaSegment> {
        val base = baseUrl
        val token = accessToken ?: return emptyList()
        val request = Request.Builder()
            .url("$base/Episode/$itemId/IntroTimestamps")
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .get()
            .build()

        return try {
            httpClient.newCall(request).execute().use { res ->
                if (!res.isSuccessful) {
                    return@use emptyList()
                }
                val obj = jsonParser.parseToJsonElement(res.body.string()) as? JsonObject
                    ?: return@use emptyList()

                fun seconds(key: String): Double? =
                    (obj[key] as? JsonPrimitive)?.doubleOrNull

                val result = mutableListOf<DesktopMediaSegment>()

                val introStart = seconds("IntroStart")
                val introEnd = seconds("IntroEnd")
                if (introStart != null && introEnd != null && introEnd > introStart) {
                    result += DesktopMediaSegment(
                        type = MediaSegmentType.INTRO,
                        startTicks = (introStart * TICKS_PER_SECOND).roundToLong(),
                        endTicks = (introEnd * TICKS_PER_SECOND).roundToLong(),
                    )
                }

                val creditsStart = seconds("CreditsStart")
                if (creditsStart != null) {
                    val creditsStartTicks = (creditsStart * TICKS_PER_SECOND).roundToLong()
                    val creditsEndTicks = seconds("CreditsEnd")
                        ?.let { (it * TICKS_PER_SECOND).roundToLong() }
                        ?.takeIf { it > creditsStartTicks }
                        ?: durationTicks?.takeIf { it > creditsStartTicks }
                        ?: (creditsStartTicks + 30 * TICKS_PER_SECOND.toLong())
                    result += DesktopMediaSegment(
                        type = MediaSegmentType.OUTRO,
                        startTicks = creditsStartTicks,
                        endTicks = creditsEndTicks,
                    )
                }

                Timber.i("Legacy IntroTimestamps for $itemId resolved ${result.size} segments")
                result
            }
        } catch (e: Exception) {
            Timber.w(e, "Failed to load legacy intro timestamps for $itemId: ${e.message}")
            emptyList()
        }
    }

    /**
     * Mark item as played.
     */
    suspend fun markAsPlayed(itemId: UUID) = withContext(Dispatchers.IO) {
        val uid = requireUserId()
        try {
            jellyfinApi.playStateApi.markPlayedItem(userId = uid, itemId = itemId)
        } catch (e: Exception) {
            Timber.e(e, "Failed to mark item $itemId as played for user $uid: ${e.message}")
            throw e
        }
    }

    /**
     * Mark item as unplayed.
     */
    suspend fun markAsUnplayed(itemId: UUID) = withContext(Dispatchers.IO) {
        val uid = requireUserId()
        try {
            jellyfinApi.playStateApi.markUnplayedItem(userId = uid, itemId = itemId)
        } catch (e: Exception) {
            Timber.e(e, "Failed to mark item $itemId as unplayed for user $uid: ${e.message}")
            throw e
        }
    }

    /**
     * Build direct video stream URL for an item using PlaybackInfo + videosApi.getVideoStreamUrl(static = true),
     * matching Android's JellyfinRepositoryImpl so .mp4 and all episodes direct-play reliably.
     */
    suspend fun getDirectPlayStreamUrl(
        itemId: UUID,
        mediaSourceId: String? = null,
    ): String = withContext(Dispatchers.IO) {
        val uid = userId
        var resolvedMediaSourceId: String? = mediaSourceId?.takeIf { it.isNotBlank() }
        if (resolvedMediaSourceId == null && uid != null) {
            try {
                val playbackInfo = jellyfinApi.mediaInfoApi.getPostedPlaybackInfo(
                    itemId = itemId,
                    data = PlaybackInfoDto(
                        userId = uid,
                        deviceProfile = DesktopDirectPlayProfile.build(),
                    ),
                ).content
                resolvedMediaSourceId = playbackInfo.mediaSources.firstOrNull()?.id
                Timber.i("PlaybackInfo for $itemId resolved mediaSourceId=$resolvedMediaSourceId")
            } catch (e: Exception) {
                Timber.w(e, "Failed to fetch PlaybackInfo for $itemId, falling back to static stream URL")
            }
        }

        // Always build the URL here. The SDK helper added parameters the server rejects with
        // HTTP 400 (streamOptions={}, enableAudioVbrEncoding=true) when it was used as fallback.
        val url = getVideoStreamUrl(itemId, resolvedMediaSourceId)
        Timber.i("Direct play stream URL for $itemId: $url")
        url
    }

    /**
     * Returns an item that a player can really open.
     *
     * A series or a season has no video file of its own: asking Jellyfin for a stream of a series
     * fails with HTTP 400, and the player then stays at 0:00. For those items this picks the first
     * unwatched episode (or the first episode when everything is watched).
     */
    suspend fun resolvePlayableItem(item: BaseItemDto): BaseItemDto = withContext(Dispatchers.IO) {
        when (item.type) {
            BaseItemKind.SERIES -> {
                val seasons = try { getSeasons(item.id) } catch (e: Exception) { emptyList() }
                    .sortedBy { it.indexNumber ?: 0 }
                val episodes = seasons.flatMap { season ->
                    try { getEpisodes(item.id, season.id) } catch (e: Exception) { emptyList() }
                }
                val next = episodes.firstOrNull { it.userData?.played != true } ?: episodes.firstOrNull()
                if (next != null) {
                    Timber.i("Series '${item.name}' resolves to episode '${next.name}'")
                    next
                } else {
                    Timber.w("Series '${item.name}' has no episodes to play")
                    item
                }
            }
            BaseItemKind.SEASON -> {
                val seriesId = item.seriesId ?: item.parentId
                val episodes = if (seriesId != null) {
                    try { getEpisodes(seriesId, item.id) } catch (e: Exception) { emptyList() }
                } else {
                    emptyList()
                }
                val next = episodes.firstOrNull { it.userData?.played != true } ?: episodes.firstOrNull()
                next ?: item
            }
            else -> item
        }
    }

    /**
     * Build direct video stream URL for an item.
     */
    fun getVideoStreamUrl(itemId: UUID, mediaSourceId: String? = null): String {
        val base = baseUrl
        val token = accessToken
        // Jellyfin expects Static=true and a mediaSourceId. Without a mediaSourceId the server
        // answers 400 for many files, and MPV then never reports a position.
        // Fall back to the item id: Jellyfin uses the item id as the media source id by default.
        val resolvedSourceId = mediaSourceId?.takeIf { it.isNotBlank() }
            ?: itemId.toString().replace("-", "")
        val params = buildList {
            add("Static=true")
            add("mediaSourceId=$resolvedSourceId")
            if (token != null) add("ApiKey=$token")
        }.joinToString("&")
        return "$base/Videos/$itemId/stream?$params"
    }

    /**
     * Report playback started to Jellyfin.
     */
    suspend fun reportPlaybackStart(itemId: UUID) = withContext(Dispatchers.IO) {
        val uid = userId ?: return@withContext
        try {
            jellyfinApi.playStateApi.reportPlaybackStart(
                PlaybackStartInfo(
                    itemId = itemId,
                    canSeek = true,
                    isPaused = false,
                    isMuted = false,
                    playMethod = PlayMethod.DIRECT_PLAY,
                    repeatMode = RepeatMode.REPEAT_NONE,
                    playbackOrder = PlaybackOrder.DEFAULT,
                )
            )
            Timber.i("Reported playback start for $itemId")
        } catch (e: Exception) {
            Timber.e(e, "Failed reporting playback start for $itemId")
        }
    }

    /**
     * Report periodic playback progress ticks to Jellyfin.
     */
    suspend fun reportPlaybackProgress(itemId: UUID, positionTicks: Long, isPaused: Boolean) = withContext(Dispatchers.IO) {
        val uid = userId ?: return@withContext
        try {
            jellyfinApi.playStateApi.reportPlaybackProgress(
                PlaybackProgressInfo(
                    itemId = itemId,
                    canSeek = true,
                    isPaused = isPaused,
                    isMuted = false,
                    playMethod = PlayMethod.DIRECT_PLAY,
                    repeatMode = RepeatMode.REPEAT_NONE,
                    playbackOrder = PlaybackOrder.DEFAULT,
                    positionTicks = positionTicks,
                )
            )
        } catch (e: Exception) {
            Timber.e(e, "Failed reporting playback progress for $itemId")
        }
    }

    /**
     * Report playback stopped to Jellyfin so Continue Watching updates properly.
     */
    suspend fun reportPlaybackStop(itemId: UUID, positionTicks: Long) = withContext(Dispatchers.IO) {
        val uid = userId ?: return@withContext
        try {
            jellyfinApi.playStateApi.reportPlaybackStopped(
                PlaybackStopInfo(itemId = itemId, positionTicks = positionTicks, failed = false)
            )
            // The watch state changed, so cached Home rows must not be shown again.
            jsonCache.clear()
            Timber.i("Reported playback stop for $itemId at position $positionTicks")
        } catch (e: Exception) {
            Timber.e(e, "Failed reporting playback stop for $itemId")
        }
    }

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(30_000L, java.util.concurrent.TimeUnit.MILLISECONDS)
        .readTimeout(30_000L, java.util.concurrent.TimeUnit.MILLISECONDS)
        .writeTimeout(30_000L, java.util.concurrent.TimeUnit.MILLISECONDS)
        .build()
    private val jsonParser = Json { ignoreUnknownKeys = true }

    /**
     * Returns a cached JSON answer when one exists, otherwise fetches it from the server.
     *
     * An answer older than [jsonCacheMaxAgeMillis] is returned at once and refreshed in the
     * background, so a screen opens fast and the next visit sees the new data.
     */
    private suspend fun <T> cachedJson(
        key: String,
        serializer: KSerializer<T>,
        fetch: suspend () -> T,
    ): T = withContext(Dispatchers.IO) {
        if (!appPreferences.apiCache) return@withContext fetch()
        val uid = userId ?: return@withContext fetch()

        val fullKey = "$uid/$key"
        val entry = jsonCache.read(fullKey)
        if (entry == null) {
            val value = fetch()
            storeInJsonCache(fullKey, serializer, value)
            return@withContext value
        }

        val cachedValue = try {
            jsonParser.decodeFromString(serializer, entry.payload)
        } catch (e: Exception) {
            Timber.w(e, "Cached answer for '$key' is unreadable, fetching it again")
            val value = fetch()
            storeInJsonCache(fullKey, serializer, value)
            return@withContext value
        }

        if (System.currentTimeMillis() - entry.savedAtMillis > jsonCacheMaxAgeMillis) {
            backgroundScope.launch {
                try {
                    storeInJsonCache(fullKey, serializer, fetch())
                } catch (e: Exception) {
                    Timber.w(e, "Background refresh failed for '$key': ${e.message}")
                }
            }
        }
        cachedValue
    }

    private fun <T> storeInJsonCache(key: String, serializer: KSerializer<T>, value: T) {
        try {
            jsonCache.write(key, jsonParser.encodeToString(serializer, value))
        } catch (e: Exception) {
            Timber.w(e, "Failed to cache answer for '$key': ${e.message}")
        }
    }

    /** Drops all cached JSON answers, for example after playback changed the watch state. */
    fun clearJsonCache() = jsonCache.clear()

    /**
     * Normalizes 2-letter / 3-letter codes to Jellyfin's ISO-639-2/B codes used in settings/languages.xml
     * (e.g., nl / nld -> dut, en -> eng).
     */
    fun normalizeSubtitleLanguage(code: String): String {
        return when (code.trim().lowercase()) {
            "nl", "nld", "dut" -> "dut"
            "en", "eng" -> "eng"
            "de", "deu", "ger" -> "ger"
            "fr", "fra", "fre" -> "fre"
            "es", "spa" -> "spa"
            "it", "ita" -> "ita"
            "pt", "por" -> "por"
            "ja", "jpn" -> "jpn"
            "ko", "kor" -> "kor"
            "zh", "zho", "chi" -> "chi"
            "pl", "pol" -> "pol"
            "ru", "rus" -> "rus"
            "sv", "swe" -> "swe"
            "da", "dan" -> "dan"
            "no", "nor" -> "nor"
            "fi", "fin" -> "fin"
            "tr", "tur" -> "tur"
            "ar", "ara" -> "ara"
            else -> code.trim().lowercase()
        }
    }

    /**
     * Ported from SubtitleApi: Search remote subtitles for an item by language.
     */
    suspend fun searchRemoteSubtitles(itemId: UUID, language: String): List<DesktopRemoteSubtitleDto> = withContext(Dispatchers.IO) {
        val base = baseUrl
        val token = accessToken
            ?: throw IllegalStateException("Cannot search remote subtitles: not authenticated (no access token)")
        val normalizedLang = normalizeSubtitleLanguage(language)
        val url = "$base/Items/$itemId/RemoteSearch/Subtitles/$normalizedLang"

        Timber.i("Searching remote subtitles at: $url (raw='$language')")
        val req = Request.Builder()
            .url(url)
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .get()
            .build()

        try {
            httpClient.newCall(req).execute().use { res ->
                val body = res.body.string()
                if (!res.isSuccessful) {
                    val detail = body.take(500).ifBlank { "<empty response body>" }
                    Timber.e("Failed subtitle search: HTTP ${res.code} - $body")
                    throw IOException(
                        "Subtitle search failed: HTTP ${res.code} ${res.message} - $detail"
                    )
                }
                val parsed = jsonParser.decodeFromString<List<DesktopRemoteSubtitleDto>>(body)
                Timber.i("Remote subtitle search returned ${parsed.size} results")
                parsed
            }
        } catch (e: Exception) {
            Timber.e(e, "Error searching subtitles for $itemId in $normalizedLang")
            throw e
        }
    }

    /**
     * Ported from SubtitleApi: Download remote subtitle on the Jellyfin server.
     */
    suspend fun downloadRemoteSubtitle(itemId: UUID, subtitleId: String): Boolean = withContext(Dispatchers.IO) {
        val base = baseUrl
        val token = accessToken ?: return@withContext false
        val url = "$base/Items/$itemId/RemoteSearch/Subtitles/$subtitleId"

        val req = Request.Builder()
            .url(url)
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .post("".toRequestBody("application/json".toMediaType()))
            .build()

        try {
            httpClient.newCall(req).execute().use { res ->
                res.isSuccessful
            }
        } catch (e: Exception) {
            Timber.e(e, "Error downloading subtitle $subtitleId for $itemId")
            false
        }
    }

    /**
     * Build URL to directly fetch a subtitle stream for live MPV sub-add.
     */
    fun getSubtitleDownloadUrl(itemId: UUID, mediaStreamIndex: Int): String {
        val base = baseUrl
        val token = accessToken
        val tokenParam = if (token != null) "?ApiKey=$token" else ""
        return "$base/Videos/$itemId/$itemId/Subtitles/$mediaStreamIndex/Stream.srt$tokenParam"
    }

    data class ExternalSubtitleInfo(
        val index: Int,
        val title: String,
        val language: String?,
        val codec: String?,
        val url: String,
    )

    /**
     * Fetches external subtitle streams via getPostedPlaybackInfo (matching Android's getMediaSources)
     * so newly downloaded remote subtitles are detected immediately without item cache staleness.
     */
    suspend fun getExternalSubtitles(
        itemId: UUID,
        mediaSourceId: String? = null,
    ): List<ExternalSubtitleInfo> = withContext(Dispatchers.IO) {
        val uid = userId
        val base = baseUrl
        val token = accessToken

        val mediaSources = if (uid != null) {
            try {
                jellyfinApi.mediaInfoApi.getPostedPlaybackInfo(
                    itemId = itemId,
                    data = PlaybackInfoDto(
                        userId = uid,
                        deviceProfile = DesktopDirectPlayProfile.build(),
                    ),
                ).content.mediaSources
            } catch (e: Exception) {
                Timber.w(e, "getPostedPlaybackInfo failed in getExternalSubtitles, falling back to getItem")
                getItem(itemId)?.mediaSources ?: emptyList()
            }
        } else {
            getItem(itemId)?.mediaSources ?: emptyList()
        }

        val mediaSource = mediaSourceId
            ?.takeIf { it.isNotBlank() }
            ?.let { requestedId -> mediaSources.firstOrNull { it.id == requestedId } }
            ?: mediaSources.firstOrNull()
        val resolvedMediaSourceId = mediaSource?.id ?: itemId.toString()
        val streams = mediaSource?.mediaStreams ?: emptyList()

        streams.filter {
            it.type == org.jellyfin.sdk.model.api.MediaStreamType.SUBTITLE && it.isExternal
        }.mapNotNull { stream ->
            val deliveryUrl = stream.deliveryUrl
            val rawUrl = if (!deliveryUrl.isNullOrBlank()) {
                val sep = if (deliveryUrl.contains("?")) "&" else "?"
                val authPart = if (token != null && !deliveryUrl.contains("ApiKey=") && !deliveryUrl.contains("api_key=")) "${sep}ApiKey=$token" else ""
                "$base$deliveryUrl$authPart"
            } else {
                val codec = stream.codec?.lowercase()?.takeIf { it.isNotBlank() } ?: "srt"
                val tokenParam = if (token != null) "?ApiKey=$token" else ""
                "$base/Videos/$itemId/$resolvedMediaSourceId/Subtitles/${stream.index}/0/Stream.$codec$tokenParam"
            }
            ExternalSubtitleInfo(
                index = stream.index,
                title = stream.displayTitle ?: stream.title ?: stream.language ?: "External ${stream.index}",
                language = stream.language,
                codec = stream.codec,
                url = rawUrl,
            )
        }
    }

    /**
     * Trigger Jellyfin library refresh / scan task.
     */
    suspend fun refreshLibrary() = withContext(Dispatchers.IO) {
        try {
            jellyfinApi.libraryApi.refreshLibrary()
            Timber.i("Library refresh scan initiated")
        } catch (e: Exception) {
            Timber.e(e, "Failed to refresh library: ${e.message}")
            throw e
        }
    }

    /**
     * Refreshes metadata and images for a single item.
     * POST /Items/{itemId}/Refresh?Recursive=true&MetadataRefreshMode=Default&ImageRefreshMode=Default
     */
    suspend fun refreshItemMetadata(itemId: UUID): Boolean = withContext(Dispatchers.IO) {
        val base = baseUrl
        val token = accessToken
            ?: throw IllegalStateException("Cannot refresh metadata: not authenticated (no access token)")
        val url = "$base/Items/$itemId/Refresh" +
            "?Recursive=true&MetadataRefreshMode=Default&ImageRefreshMode=Default"

        val req = Request.Builder()
            .url(url)
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .post("".toRequestBody("application/json".toMediaType()))
            .build()

        try {
            httpClient.newCall(req).execute().use { res ->
                val body = res.body.string()
                if (!res.isSuccessful) {
                    val detail = body.take(300).ifBlank { "<empty response body>" }
                    throw IOException("Metadata refresh failed: HTTP ${res.code} ${res.message} - $detail")
                }
            }
            Timber.i("Requested metadata refresh for item $itemId")
            true
        } catch (e: Exception) {
            Timber.e(e, "Failed to refresh metadata for $itemId")
            throw e
        }
    }

    /** A resolved BoxSet collection, cached in memory for instant movie-detail lookups. */
    private data class MovieCollectionEntry(
        val name: String,
        val items: List<BaseItemDto>,
        /**
         * Every raw member id: both the BoxSet item ids and the ids of all merged
         * [MediaSourceInfo]s. Jellyfin exposes secondary merged versions only as media source
         * ids, so membership must be checked against these as well.
         */
        val memberIds: Set<String> = emptySet(),
    )

    /**
     * Movie id -> its BoxSet collection (or null when the movie is not part of any collection).
     * [containsKey] is used to distinguish "not looked up yet" from "looked up, no collection".
     */
    private val movieCollectionCache = mutableMapOf<String, MovieCollectionEntry?>()

    /** BoxSet id -> its ordered contents, so a collection is only fetched once. */
    private val boxSetItemsCache = mutableMapOf<String, MovieCollectionEntry>()

    private val movieCollectionCacheLock = Any()

    /**
     * Checks if a movie belongs to a Jellyfin BoxSet collection.
     *
     * Jellyfin's `/Items/{movieId}/Ancestors` misses virtual BoxSets (the collections Jellyfin
     * generates automatically), so instead list every BoxSet and check which one contains the
     * movie. The result is cached in memory, making subsequent detail opens instant.
     *
     * Returns a Pair of (Collection Name, List of items in the collection), or null if not in one.
     */
    suspend fun getMovieCollection(movieId: String): Pair<String, List<BaseItemDto>>? = withContext(Dispatchers.IO) {
        val uid = requireUserId()
        val base = baseUrl
        val token = accessToken
            ?: throw IllegalStateException("Cannot fetch movie collection: not authenticated (no access token)")
        val targetId = movieId.trim()

        // Fast path: this movie (or a sibling from the same collection) was resolved before.
        var cacheHit = false
        var cachedEntry: MovieCollectionEntry? = null
        synchronized(movieCollectionCacheLock) {
            if (movieCollectionCache.containsKey(targetId)) {
                cacheHit = true
                cachedEntry = movieCollectionCache[targetId]
            }
        }
        if (cacheHit) {
            return@withContext cachedEntry?.let { it.name to it.items }
        }

        try {
            val (entry, usedCachedBoxSet) = scanBoxSetsForMovie(base, uid, token, targetId)
            if (entry != null) {
                return@withContext entry.name to entry.items
            }

            // Cached BoxSet contents can predate a newly merged/added movie. Drop them and
            // rescan once with fresh data before declaring that this movie has no collection.
            if (usedCachedBoxSet) {
                clearMovieCollectionCache()
                val (refreshed, _) = scanBoxSetsForMovie(base, uid, token, targetId)
                if (refreshed != null) {
                    return@withContext refreshed.name to refreshed.items
                }
            }

            // No BoxSet contains this movie: remember that so we don't rescan on every open.
            synchronized(movieCollectionCacheLock) {
                movieCollectionCache[targetId] = null
            }
            null
        } catch (e: Exception) {
            Timber.e(e, "Failed to load movie collection for $movieId")
            null
        }
    }

    /**
     * Scans every BoxSet for [targetId], matching both item ids and merged media source ids.
     * Returns the resolved entry (when found) and whether cached BoxSet contents were used.
     */
    private fun scanBoxSetsForMovie(
        base: String,
        uid: UUID,
        token: String,
        targetId: String,
    ): Pair<MovieCollectionEntry?, Boolean> {
        var usedCachedBoxSet = false
        val boxSets = fetchAllBoxSets(base, uid, token)
        for ((boxSetId, boxSetName) in boxSets) {
            val cached = synchronized(movieCollectionCacheLock) { boxSetItemsCache[boxSetId] }
            if (cached != null) usedCachedBoxSet = true
            val entry = cached ?: run {
                // Fetch without CollapseBoxSetItems so merged versions arrive with all
                // their media sources; membership is matched against those ids below.
                val items = fetchBoxSetItems(base, uid, token, boxSetId)
                if (items.isEmpty()) {
                    null
                } else {
                    MovieCollectionEntry(
                        name = boxSetName ?: "Collection",
                        items = deduplicateCollectionItems(items),
                        memberIds = collectionMemberIds(items),
                    ).also { newEntry ->
                        synchronized(movieCollectionCacheLock) {
                            boxSetItemsCache[boxSetId] = newEntry
                            // Remember every sibling (and merged media source id) too,
                            // so opening any of them is instant.
                            newEntry.memberIds.forEach { memberId ->
                                if (!movieCollectionCache.containsKey(memberId)) {
                                    movieCollectionCache[memberId] = newEntry
                                }
                            }
                        }
                    }
                }
            }

            if (entry != null && targetId in entry.memberIds) {
                synchronized(movieCollectionCacheLock) {
                    movieCollectionCache[targetId] = entry
                }
                return entry to usedCachedBoxSet
            }
        }
        return null to usedCachedBoxSet
    }

    /** Lists every BoxSet collection visible to the user as (id, name) pairs. */
    private fun fetchAllBoxSets(base: String, uid: UUID, token: String): List<Pair<String, String?>> {
        val url = "$base/Users/$uid/Items?IncludeItemTypes=BoxSet&Recursive=true"
        val request = Request.Builder()
            .url(url)
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .get()
            .build()

        return httpClient.newCall(request).execute().use { res ->
            val body = res.body.string()
            if (!res.isSuccessful) {
                Timber.w("Loading BoxSets failed: HTTP ${res.code} ${res.message}")
                return@use emptyList()
            }
            val root = jsonParser.parseToJsonElement(body) as? JsonObject ?: return@use emptyList()
            val itemsArray = root["Items"] as? JsonArray ?: return@use emptyList()
            itemsArray.mapNotNull { element ->
                val obj = element as? JsonObject ?: return@mapNotNull null
                val id = obj["Id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
                id to obj["Name"]?.jsonPrimitive?.contentOrNull
            }
        }
    }

    /**
     * Fetches the raw, ordered contents of a single BoxSet.
     *
     * Deliberately does **not** pass `CollapseBoxSetItems=true`: that would hide secondary
     * merged versions, whose ids only appear in each item's `MediaSources`. Callers collapse
     * the returned list for display (see [deduplicateCollectionItems]) after membership checks.
     */
    private fun fetchBoxSetItems(
        base: String,
        uid: UUID,
        token: String,
        boxSetId: String,
    ): List<BaseItemDto> {
        val url = "$base/Users/$uid/Items?ParentId=$boxSetId" +
            "&SortBy=PremiereDate,SortName&SortOrder=Ascending&Fields=MediaSources"
        val request = Request.Builder()
            .url(url)
            .addHeader("Authorization", mediaBrowserAuthHeader(token))
            .get()
            .build()

        return httpClient.newCall(request).execute().use { res ->
            val body = res.body.string()
            if (!res.isSuccessful) {
                Timber.w("Loading items for BoxSet $boxSetId failed: HTTP ${res.code} ${res.message}")
                return@use emptyList()
            }
            val root = jsonParser.parseToJsonElement(body) as? JsonObject ?: return@use emptyList()
            val itemsArray = root["Items"] as? JsonArray ?: return@use emptyList()
            itemsArray.mapNotNull { element ->
                val obj = element as? JsonObject ?: return@mapNotNull null
                runCatching { jsonParser.decodeFromString<BaseItemDto>(obj.toString()) }.getOrNull()
            }
        }
    }

    /** All item ids plus every merged media source id contained in a BoxSet listing. */
    private fun collectionMemberIds(items: List<BaseItemDto>): Set<String> =
        buildSet {
            items.forEach { item ->
                add(item.id.toString())
                item.mediaSources?.forEach { source ->
                    source.id?.takeIf { it.isNotBlank() }?.let { add(it) }
                }
            }
        }

    /** Drops both per-movie and per-BoxSet caches so newly merged/fetched data is re-read. */
    private fun clearMovieCollectionCache() {
        synchronized(movieCollectionCacheLock) {
            movieCollectionCache.clear()
            boxSetItemsCache.clear()
        }
    }

    /**
     * Collapses duplicates inside a BoxSet listing.
     *
     * Merged multi-version movies can surface as several entries sharing the same title and
     * production year. Keep exactly one entry per normalized title + year, preferring the
     * primary item (the one carrying the most merged media sources) so fanedits only show
     * once in "More in [Collection Name]".
     */
    private fun deduplicateCollectionItems(items: List<BaseItemDto>): List<BaseItemDto> {
        val byTitleAndYear = LinkedHashMap<String, BaseItemDto>()
        for (item in items) {
            val key = "${normalizedTitle(item.name)}|${item.productionYear ?: ""}"
            val existing = byTitleAndYear[key]
            if (existing == null || mediaSourceCount(item) > mediaSourceCount(existing)) {
                byTitleAndYear[key] = item
            }
        }
        return byTitleAndYear.values.toList()
    }

    private fun mediaSourceCount(item: BaseItemDto): Int = item.mediaSources?.size ?: 0

    private companion object {
        /** Jellyfin ticks per second (100-nanosecond units). */
        const val TICKS_PER_SECOND = 10_000_000.0

        val VIDEO_FILE_EXTENSIONS = setOf(
            "mkv", "mp4", "m4v", "avi", "mov", "wmv", "ts", "m2ts", "webm", "mpg", "mpeg",
        )

        val VIDEO_FILE_EXTENSION_REGEX =
            Regex("\\.(?:${VIDEO_FILE_EXTENSIONS.joinToString("|")})$", RegexOption.IGNORE_CASE)

        val NON_ALPHANUMERIC_REGEX = Regex("[^a-z0-9]+")

        val YEAR_REGEX = Regex("(?:19|20)\\d{2}")

        val RESOLUTION_ONLY_REGEX = Regex("^(\\d{3,4}p|[48]k|uhd|fhd)$", RegexOption.IGNORE_CASE)

        val UNDEFINED_LANGUAGE_CODES = setOf("", "und", "unk", "unknown", "zxx", "mul")

        val LANGUAGE_DISPLAY_NAMES = mapOf(
            "nl" to "Dutch", "nld" to "Dutch", "dut" to "Dutch",
            "en" to "English", "eng" to "English",
            "de" to "German", "deu" to "German", "ger" to "German",
            "fr" to "French", "fra" to "French", "fre" to "French",
            "es" to "Spanish", "spa" to "Spanish",
            "it" to "Italian", "ita" to "Italian",
            "pt" to "Portuguese", "por" to "Portuguese",
            "ja" to "Japanese", "jpn" to "Japanese",
            "ko" to "Korean", "kor" to "Korean",
            "zh" to "Chinese", "zho" to "Chinese", "chi" to "Chinese",
            "pl" to "Polish", "pol" to "Polish",
            "ru" to "Russian", "rus" to "Russian",
            "sv" to "Swedish", "swe" to "Swedish",
            "da" to "Danish", "dan" to "Danish",
            "no" to "Norwegian", "nor" to "Norwegian",
            "fi" to "Finnish", "fin" to "Finnish",
            "tr" to "Turkish", "tur" to "Turkish",
            "ar" to "Arabic", "ara" to "Arabic",
        )
    }
}

