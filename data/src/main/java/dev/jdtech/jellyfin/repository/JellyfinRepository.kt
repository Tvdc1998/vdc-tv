package com.vdc.tv.repository

import androidx.paging.PagingData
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
import java.util.UUID
import kotlinx.coroutines.flow.Flow
import org.jellyfin.sdk.model.api.BaseItemDto
import org.jellyfin.sdk.model.api.BaseItemKind
import org.jellyfin.sdk.model.api.ItemFields
import org.jellyfin.sdk.model.api.PublicSystemInfo
import org.jellyfin.sdk.model.api.UserConfiguration

interface JellyfinRepository {
    suspend fun getPublicSystemInfo(): PublicSystemInfo

    suspend fun getUserViews(): List<BaseItemDto>

    suspend fun getEpisode(itemId: UUID): FindroidEpisode

    suspend fun getMovie(itemId: UUID): FindroidMovie

    suspend fun getShow(itemId: UUID): FindroidShow

    suspend fun getSeason(itemId: UUID): FindroidSeason

    suspend fun getLibraries(): List<FindroidCollection>

    suspend fun getItem(itemId: UUID): FindroidItem?

    suspend fun getItems(
        parentId: UUID? = null,
        includeTypes: List<BaseItemKind>? = null,
        recursive: Boolean = false,
        sortBy: SortBy = SortBy.defaultValue,
        sortOrder: SortOrder = SortOrder.ASCENDING,
        filters: List<ItemFilter>? = null,
        genreIds: List<UUID>? = null,
        startIndex: Int? = null,
        limit: Int? = null,
    ): List<FindroidItem>

    suspend fun getItemsPaging(
        parentId: UUID? = null,
        includeTypes: List<BaseItemKind>? = null,
        recursive: Boolean = false,
        sortBy: SortBy = SortBy.defaultValue,
        sortOrder: SortOrder = SortOrder.ASCENDING,
        filters: List<ItemFilter>? = null,
        genreIds: List<UUID>? = null,
    ): Flow<PagingData<FindroidItem>>

    suspend fun getPerson(personId: UUID): FindroidPerson

    suspend fun getPersonItems(
        personIds: List<UUID>,
        includeTypes: List<BaseItemKind>? = null,
        recursive: Boolean = true,
    ): List<FindroidItem>

    suspend fun getFavoriteItems(): List<FindroidItem>

    suspend fun getSearchItems(query: String): List<FindroidItem>

    suspend fun getSuggestions(): List<FindroidItem>

    suspend fun getResumeItems(): List<FindroidItem>

    suspend fun getLatestMedia(parentId: UUID): List<FindroidItem>

    suspend fun getItemsByGenre(genreName: String, limit: Int = 16): List<FindroidItem>

    suspend fun getGenres(parentId: UUID): List<FindroidItem>

    suspend fun getSeasons(seriesId: UUID, offline: Boolean = false): List<FindroidSeason>

    suspend fun getNextUp(seriesId: UUID? = null): List<FindroidEpisode>

    suspend fun getEpisodes(
        seriesId: UUID,
        seasonId: UUID,
        fields: List<ItemFields>? = null,
        startItemId: UUID? = null,
        limit: Int? = null,
        offline: Boolean = false,
    ): List<FindroidEpisode>

    suspend fun getMediaSources(itemId: UUID, includePath: Boolean = false): List<FindroidSource>

    suspend fun getStreamUrl(itemId: UUID, mediaSourceId: String): String

    suspend fun getSegments(itemId: UUID): List<FindroidSegment>

    suspend fun getTrickplayData(itemId: UUID, width: Int, index: Int): ByteArray?

    suspend fun postCapabilities()

    suspend fun postPlaybackStart(itemId: UUID)

    suspend fun postPlaybackStop(itemId: UUID, positionTicks: Long, playedPercentage: Int)

    suspend fun postPlaybackProgress(itemId: UUID, positionTicks: Long, isPaused: Boolean)

    suspend fun markAsFavorite(itemId: UUID)

    suspend fun unmarkAsFavorite(itemId: UUID)

    suspend fun markAsPlayed(itemId: UUID)

    suspend fun markAsUnplayed(itemId: UUID)

    fun getBaseUrl(): String

    fun getAccessToken(): String?

    suspend fun updateDeviceName(name: String)

    suspend fun getUserConfiguration(): UserConfiguration?

    suspend fun getDownloads(): List<FindroidItem>

    suspend fun searchRemoteSubtitles(itemId: UUID, language: String? = null): List<RemoteSubtitleDto>

    suspend fun downloadRemoteSubtitle(itemId: UUID, remoteSubtitleId: String): Boolean

    /** True when the signed-in Jellyfin user may change metadata and images. */
    suspend fun isCurrentUserAdministrator(): Boolean

    /** Searches the server's enabled remote metadata providers for [itemId]. */
    suspend fun searchRemoteMetadata(
        itemId: UUID,
        itemType: String,
        name: String,
        year: Int?,
        providerIds: Map<String, String> = emptyMap(),
    ): List<RemoteMetadataResult>

    /** Applies one remote metadata search result to [itemId] on the server. */
    suspend fun applyRemoteMetadata(
        itemId: UUID,
        result: RemoteMetadataResult,
        replaceAllMetadata: Boolean = true,
        replaceAllImages: Boolean = true,
    ): Boolean

    /** Lists the images that currently exist on the server for [itemId]. */
    suspend fun getItemImages(itemId: UUID): List<ItemImageInfo>

    /** Deletes one image slot from the server. */
    suspend fun deleteItemImage(itemId: UUID, imageType: String, imageIndex: Int): Boolean

    /** Searches the server's remote image providers. */
    suspend fun getRemoteImages(
        itemId: UUID,
        imageType: String,
        includeAllLanguages: Boolean = false,
    ): List<RemoteImageInfo>

    /** Downloads a remote image to the server and stores it on [itemId]. */
    suspend fun downloadRemoteImage(
        itemId: UUID,
        imageType: String,
        imageUrl: String,
        providerName: String?,
    ): Boolean

    fun getUserId(): UUID

    fun getPreferredAudioLanguage(): String?

    fun getPreferredSubtitleLanguage(): String?

    suspend fun getThemeSongs(itemId: UUID): List<String>
}
