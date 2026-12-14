package com.vdc.tv.repository

import android.content.Context
import androidx.paging.PagingData
import com.vdc.tv.api.JellyfinApi
import com.vdc.tv.database.ServerDatabaseDao
import com.vdc.tv.models.FindroidCollection
import com.vdc.tv.models.FindroidEpisode
import com.vdc.tv.models.FindroidItem
import com.vdc.tv.models.FindroidMovie
import com.vdc.tv.models.FindroidPerson
import com.vdc.tv.models.FindroidSeason
import com.vdc.tv.models.FindroidSegment
import com.vdc.tv.models.FindroidShow
import com.vdc.tv.models.FindroidSource
import com.vdc.tv.models.ItemImageInfo
import com.vdc.tv.models.RemoteImageInfo
import com.vdc.tv.models.RemoteMetadataResult
import com.vdc.tv.models.RemoteSubtitleDto
import com.vdc.tv.models.SortBy
import com.vdc.tv.models.SortOrder
import org.jellyfin.sdk.model.api.ItemFilter
import com.vdc.tv.models.toFindroidEpisode
import com.vdc.tv.models.toFindroidMovie
import com.vdc.tv.models.toFindroidSeason
import com.vdc.tv.models.toFindroidSegment
import com.vdc.tv.models.toFindroidShow
import com.vdc.tv.models.toFindroidSource
import com.vdc.tv.settings.domain.AppPreferences
import java.io.File
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import org.jellyfin.sdk.model.api.BaseItemDto
import org.jellyfin.sdk.model.api.BaseItemKind
import org.jellyfin.sdk.model.api.ItemFields
import org.jellyfin.sdk.model.api.PublicSystemInfo
import org.jellyfin.sdk.model.api.UserConfiguration

class JellyfinRepositoryOfflineImpl(
    private val context: Context,
    private val jellyfinApi: JellyfinApi,
    private val database: ServerDatabaseDao,
    private val appPreferences: AppPreferences,
) : JellyfinRepository {

    override suspend fun getPublicSystemInfo(): PublicSystemInfo {
        throw Exception("System info not available in offline mode")
    }

    override suspend fun getUserViews(): List<BaseItemDto> {
        return emptyList()
    }

    override suspend fun getMovie(itemId: UUID): FindroidMovie =
        withContext(Dispatchers.IO) {
            database.getMovie(itemId).toFindroidMovie(database, jellyfinApi.userId!!)
        }

    override suspend fun getShow(itemId: UUID): FindroidShow =
        withContext(Dispatchers.IO) {
            val show = database.getShow(itemId).toFindroidShow(database, jellyfinApi.userId!!)
            val episodes = database.getEpisodesByShowId(itemId)
            if (episodes.isNotEmpty()) {
                show.copy(
                    sources =
                        listOf(
                            FindroidSource(
                                id = "local",
                                name = "Local",
                                type = com.vdc.tv.models.FindroidSourceType.LOCAL,
                                path = "local",
                                size = 0,
                                mediaStreams = emptyList(),
                            )
                        )
                )
            } else {
                show
            }
        }

    override suspend fun getSeason(itemId: UUID): FindroidSeason =
        withContext(Dispatchers.IO) {
            val season = database.getSeason(itemId).toFindroidSeason(database, jellyfinApi.userId!!)
            val episodes = database.getEpisodesBySeasonId(itemId)
            if (episodes.isNotEmpty()) {
                season.copy(
                    sources =
                        listOf(
                            FindroidSource(
                                id = "local",
                                name = "Local",
                                type = com.vdc.tv.models.FindroidSourceType.LOCAL,
                                path = "local",
                                size = 0,
                                mediaStreams = emptyList(),
                            )
                        )
                )
            } else {
                season
            }
        }

    override suspend fun getEpisode(itemId: UUID): FindroidEpisode =
        withContext(Dispatchers.IO) {
            database.getEpisode(itemId).toFindroidEpisode(database, jellyfinApi.userId!!)
        }

    override suspend fun getLibraries(): List<FindroidCollection> {
        return emptyList()
    }

    override suspend fun getItem(itemId: UUID): FindroidItem? =
        withContext(Dispatchers.IO) {
            val item = try {
                val movie = database.getMovie(itemId)
                movie.toFindroidMovie(database, jellyfinApi.userId!!)
            } catch (_: Exception) {
                try {
                    val show = database.getShow(itemId)
                    show.toFindroidShow(database, jellyfinApi.userId!!)
                } catch (_: Exception) {
                    try {
                        val season = database.getSeason(itemId)
                        season.toFindroidSeason(database, jellyfinApi.userId!!)
                    } catch (_: Exception) {
                        try {
                            val episode = database.getEpisode(itemId)
                            episode.toFindroidEpisode(database, jellyfinApi.userId!!)
                        } catch (_: Exception) {
                            null
                        }
                    }
                }
            } ?: return@withContext null

            val episodes = when (item) {
                is FindroidShow -> database.getEpisodesByShowId(itemId)
                is FindroidSeason -> database.getEpisodesBySeasonId(itemId)
                else -> emptyList()
            }

            if (episodes.isNotEmpty()) {
                val localSource = FindroidSource(
                    id = "local",
                    name = "Local",
                    type = com.vdc.tv.models.FindroidSourceType.LOCAL,
                    path = "local",
                    size = 0,
                    mediaStreams = emptyList(),
                )
                when (item) {
                    is FindroidShow -> item.copy(sources = listOf(localSource))
                    is FindroidSeason -> item.copy(sources = listOf(localSource))
                    else -> item
                }
            } else {
                item
            }
        }

    override suspend fun getItems(
        parentId: UUID?,
        includeTypes: List<BaseItemKind>?,
        recursive: Boolean,
        sortBy: SortBy,
        sortOrder: SortOrder,
        filters: List<ItemFilter>?,
        genreIds: List<UUID>?,
        startIndex: Int?,
        limit: Int?,
    ): List<FindroidItem> {
        return emptyList()
    }

    override suspend fun getItemsPaging(
        parentId: UUID?,
        includeTypes: List<BaseItemKind>?,
        recursive: Boolean,
        sortBy: SortBy,
        sortOrder: SortOrder,
        filters: List<ItemFilter>?,
        genreIds: List<UUID>?,
    ): Flow<PagingData<FindroidItem>> {
        TODO("Not yet implemented")
    }

    override suspend fun getGenres(parentId: UUID): List<FindroidItem> {
        return emptyList()
    }

    override suspend fun getPerson(personId: UUID): FindroidPerson {
        TODO("Not yet implemented")
    }

    override suspend fun getPersonItems(
        personIds: List<UUID>,
        includeTypes: List<BaseItemKind>?,
        recursive: Boolean,
    ): List<FindroidItem> {
        TODO("Not yet implemented")
    }

    override suspend fun getFavoriteItems(): List<FindroidItem> {
        TODO("Not yet implemented")
    }

    override suspend fun getSearchItems(query: String): List<FindroidItem> {
        return withContext(Dispatchers.IO) {
            val movies =
                database
                    .searchMovies(appPreferences.getValue(appPreferences.currentServer)!!, query)
                    .map { it.toFindroidMovie(database, jellyfinApi.userId!!) }
            val shows =
                database
                    .searchShows(appPreferences.getValue(appPreferences.currentServer)!!, query)
                    .map { it.toFindroidShow(database, jellyfinApi.userId!!) }
            val episodes =
                database
                    .searchEpisodes(appPreferences.getValue(appPreferences.currentServer)!!, query)
                    .map { it.toFindroidEpisode(database, jellyfinApi.userId!!) }
            movies + shows + episodes
        }
    }

    override suspend fun getSuggestions(): List<FindroidItem> {
        return emptyList()
    }

    override suspend fun getResumeItems(): List<FindroidItem> {
        return withContext(Dispatchers.IO) {
            val movies =
                database
                    .getMoviesByServerId(appPreferences.getValue(appPreferences.currentServer)!!)
                    .map { it.toFindroidMovie(database, jellyfinApi.userId!!) }
                    .filter { it.playbackPositionTicks > 0 }
            val episodes =
                database
                    .getEpisodesByServerId(appPreferences.getValue(appPreferences.currentServer)!!)
                    .map { it.toFindroidEpisode(database, jellyfinApi.userId!!) }
                    .filter { it.playbackPositionTicks > 0 }
            movies + episodes
        }
    }

    override suspend fun getLatestMedia(parentId: UUID): List<FindroidItem> {
        return emptyList()
    }

    override suspend fun getItemsByGenre(genreName: String, limit: Int): List<FindroidItem> {
        return emptyList()
    }

    override suspend fun getSeasons(seriesId: UUID, offline: Boolean): List<FindroidSeason> =
        withContext(Dispatchers.IO) {
            database.getSeasonsByShowId(seriesId).map {
                it.toFindroidSeason(database, jellyfinApi.userId!!)
            }.map { season ->
                val episodes = database.getEpisodesBySeasonId(season.id)
                if (episodes.isNotEmpty()) {
                    season.copy(
                        sources =
                            listOf(
                                FindroidSource(
                                    id = "local",
                                    name = "Local",
                                    type = com.vdc.tv.models.FindroidSourceType.LOCAL,
                                    path = "local",
                                    size = 0,
                                    mediaStreams = emptyList(),
                                )
                            )
                    )
                } else {
                    season
                }
            }
        }

    override suspend fun getNextUp(seriesId: UUID?): List<FindroidEpisode> {
        return withContext(Dispatchers.IO) {
            val result = mutableListOf<FindroidEpisode>()
            val shows =
                database
                    .getShowsByServerId(appPreferences.getValue(appPreferences.currentServer)!!)
                    .filter { if (seriesId != null) it.id == seriesId else true }
            for (show in shows) {
                val episodes =
                    database.getEpisodesByShowId(show.id).map {
                        it.toFindroidEpisode(database, jellyfinApi.userId!!)
                    }
                val indexOfLastPlayed = episodes.indexOfLast { it.played }
                if (indexOfLastPlayed == -1) {
                    result.add(episodes.first())
                } else {
                    episodes.getOrNull(indexOfLastPlayed + 1)?.let { result.add(it) }
                }
            }
            result.filter { it.playbackPositionTicks == 0L }
        }
    }

    override suspend fun getEpisodes(
        seriesId: UUID,
        seasonId: UUID,
        fields: List<ItemFields>?,
        startItemId: UUID?,
        limit: Int?,
        offline: Boolean,
    ): List<FindroidEpisode> =
        withContext(Dispatchers.IO) {
            val items =
                database.getEpisodesBySeasonId(seasonId).map {
                    it.toFindroidEpisode(database, jellyfinApi.userId!!)
                }
            if (startItemId != null) return@withContext items.dropWhile { it.id != startItemId }
            items
        }

    override suspend fun getMediaSources(itemId: UUID, includePath: Boolean): List<FindroidSource> =
        withContext(Dispatchers.IO) {
            database.getSources(itemId).map { it.toFindroidSource(database) }
        }

    override suspend fun getStreamUrl(itemId: UUID, mediaSourceId: String): String {
        TODO("Not yet implemented")
    }

    override suspend fun getSegments(itemId: UUID): List<FindroidSegment> =
        withContext(Dispatchers.IO) { database.getSegments(itemId).map { it.toFindroidSegment() } }

    override suspend fun getTrickplayData(itemId: UUID, width: Int, index: Int): ByteArray? =
        withContext(Dispatchers.IO) {
            try {
                val sources =
                    File(context.filesDir, "trickplay/$itemId").listFiles()
                        ?: return@withContext null
                File(sources.first(), index.toString()).readBytes()
            } catch (_: Exception) {
                null
            }
        }

    override suspend fun postCapabilities() {}

    override suspend fun postPlaybackStart(itemId: UUID) {}

    override suspend fun postPlaybackStop(
        itemId: UUID,
        positionTicks: Long,
        playedPercentage: Int,
    ) {
        withContext(Dispatchers.IO) {
            when {
                playedPercentage < 10 -> {
                    database.setPlaybackPositionTicks(itemId, jellyfinApi.userId!!, 0)
                    database.setPlayed(jellyfinApi.userId!!, itemId, false)
                }
                playedPercentage > 90 -> {
                    database.setPlaybackPositionTicks(itemId, jellyfinApi.userId!!, 0)
                    database.setPlayed(jellyfinApi.userId!!, itemId, true)
                }
                else -> {
                    database.setPlaybackPositionTicks(itemId, jellyfinApi.userId!!, positionTicks)
                    database.setPlayed(jellyfinApi.userId!!, itemId, false)
                }
            }
            database.setUserDataToBeSynced(jellyfinApi.userId!!, itemId, true)
        }
    }

    override suspend fun postPlaybackProgress(
        itemId: UUID,
        positionTicks: Long,
        isPaused: Boolean,
    ) {
        withContext(Dispatchers.IO) {
            database.setPlaybackPositionTicks(itemId, jellyfinApi.userId!!, positionTicks)
            database.setUserDataToBeSynced(jellyfinApi.userId!!, itemId, true)
        }
    }

    override suspend fun markAsFavorite(itemId: UUID) {
        withContext(Dispatchers.IO) {
            database.setFavorite(jellyfinApi.userId!!, itemId, true)
            database.setUserDataToBeSynced(jellyfinApi.userId!!, itemId, true)
        }
    }

    override suspend fun unmarkAsFavorite(itemId: UUID) {
        withContext(Dispatchers.IO) {
            database.setFavorite(jellyfinApi.userId!!, itemId, false)
            database.setUserDataToBeSynced(jellyfinApi.userId!!, itemId, true)
        }
    }

    override suspend fun markAsPlayed(itemId: UUID) {
        withContext(Dispatchers.IO) {
            database.setPlayed(jellyfinApi.userId!!, itemId, true)
            database.setPlaybackPositionTicks(itemId, jellyfinApi.userId!!, 0)
            database.setUserDataToBeSynced(jellyfinApi.userId!!, itemId, true)
        }
    }

    override suspend fun markAsUnplayed(itemId: UUID) {
        withContext(Dispatchers.IO) {
            database.setPlayed(jellyfinApi.userId!!, itemId, false)
            database.setUserDataToBeSynced(jellyfinApi.userId!!, itemId, true)
        }
    }

    override fun getBaseUrl(): String {
        return ""
    }

    override fun getAccessToken(): String? {
        return jellyfinApi.accessToken
    }

    override suspend fun updateDeviceName(name: String) {
        TODO("Not yet implemented")
    }

    override suspend fun getUserConfiguration(): UserConfiguration? {
        return null
    }

    override suspend fun getDownloads(): List<FindroidItem> =
        withContext(Dispatchers.IO) {
            val items = mutableListOf<FindroidItem>()
            items.addAll(
                database
                    .getMoviesByServerId(appPreferences.getValue(appPreferences.currentServer)!!)
                    .map { it.toFindroidMovie(database, jellyfinApi.userId!!) }
            )
            items.addAll(
                database
                    .getShowsByServerId(appPreferences.getValue(appPreferences.currentServer)!!)
                    .map { it.toFindroidShow(database, jellyfinApi.userId!!) }
                    .map { show ->
                        val episodes = database.getEpisodesByShowId(show.id)
                        if (episodes.isNotEmpty()) {
                            show.copy(
                                sources =
                                    listOf(
                                        FindroidSource(
                                            id = "local",
                                            name = "Local",
                                            type = com.vdc.tv.models.FindroidSourceType.LOCAL,
                                            path = "local",
                                            size = 0,
                                            mediaStreams = emptyList(),
                                        )
                                    )
                            )
                        } else {
                            show
                        }
                    }
            )
            items
        }

    override suspend fun searchRemoteSubtitles(
        itemId: UUID,
        language: String?,
    ): List<RemoteSubtitleDto> {
        return emptyList()
    }

    override suspend fun downloadRemoteSubtitle(itemId: UUID, remoteSubtitleId: String): Boolean {
        return false
    }

    override suspend fun isCurrentUserAdministrator(): Boolean = false

    override suspend fun searchRemoteMetadata(
        itemId: UUID,
        itemType: String,
        name: String,
        year: Int?,
        providerIds: Map<String, String>,
    ): List<RemoteMetadataResult> = emptyList()

    override suspend fun applyRemoteMetadata(
        itemId: UUID,
        result: RemoteMetadataResult,
        replaceAllMetadata: Boolean,
        replaceAllImages: Boolean,
    ): Boolean = false

    override suspend fun getItemImages(itemId: UUID): List<ItemImageInfo> = emptyList()

    override suspend fun deleteItemImage(
        itemId: UUID,
        imageType: String,
        imageIndex: Int,
    ): Boolean = false

    override suspend fun getRemoteImages(
        itemId: UUID,
        imageType: String,
        includeAllLanguages: Boolean,
    ): List<RemoteImageInfo> = emptyList()

    override suspend fun downloadRemoteImage(
        itemId: UUID,
        imageType: String,
        imageUrl: String,
        providerName: String?,
    ): Boolean = false

    override fun getUserId(): UUID {
        return jellyfinApi.userId!!
    }

    override fun getPreferredAudioLanguage(): String? {
        val userId = getUserId()
        return if (userId != UUID(0L, 0L)) {
            appPreferences.getValue(appPreferences.getUserPreferredAudioLanguage(userId))
        } else {
            appPreferences.getValue(appPreferences.preferredAudioLanguage)
        }
    }

    override fun getPreferredSubtitleLanguage(): String? {
        val userId = getUserId()
        return if (userId != UUID(0L, 0L)) {
            appPreferences.getValue(appPreferences.getUserPreferredSubtitleLanguage(userId))
        } else {
            appPreferences.getValue(appPreferences.preferredSubtitleLanguage)
        }
    }

    override suspend fun getThemeSongs(itemId: UUID): List<String> {
        return emptyList()
    }
}
