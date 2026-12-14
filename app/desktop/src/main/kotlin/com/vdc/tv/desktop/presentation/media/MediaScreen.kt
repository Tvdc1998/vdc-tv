package com.vdc.tv.desktop.presentation.media

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.GridOn
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.ViewAgenda
import androidx.compose.material.icons.filled.VideoLibrary
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.vdc.tv.desktop.data.DesktopAppPreferences
import com.vdc.tv.desktop.data.DesktopMediaRepository
import com.vdc.tv.desktop.data.DesktopMediaViewMode
import com.vdc.tv.desktop.presentation.components.LibraryLandscapeCard
import com.vdc.tv.desktop.presentation.components.LibrarySquareCard
import com.vdc.tv.desktop.presentation.components.MediaPosterCard
import com.vdc.tv.desktop.presentation.theme.CinemaColors
import com.vdc.tv.desktop.util.Timber
import kotlinx.coroutines.launch
import org.jellyfin.sdk.model.api.BaseItemDto
import org.jellyfin.sdk.model.api.BaseItemKind
import org.jellyfin.sdk.model.api.CollectionType
import org.jellyfin.sdk.model.api.ImageType
import java.util.UUID

/**
 * Main media libraries: Movies, TV Shows, Collections (BoxSets), Music and Music Videos.
 * Live TV and Playlists are intentionally excluded.
 */
private val MAIN_LIBRARY_TYPES = setOf(
    CollectionType.MOVIES,
    CollectionType.TVSHOWS,
    CollectionType.BOXSETS,
    CollectionType.MUSIC,
    CollectionType.MUSICVIDEOS,
)

private val MAIN_LIBRARY_NAME_HINTS = setOf(
    "films", "movies", "series", "tv shows", "collecties", "collections", "boxsets", "box sets",
    "muziek", "music", "muziekvideo's", "muziekvideos", "music videos",
)

/** Preferred tab order, so the Movies library (Films) is selected by default. */
private val MAIN_LIBRARY_ORDER = listOf(
    CollectionType.MOVIES,
    CollectionType.TVSHOWS,
    CollectionType.BOXSETS,
    CollectionType.MUSIC,
    CollectionType.MUSICVIDEOS,
)

private fun BaseItemDto.mainLibraryRank(): Int {
    val index = MAIN_LIBRARY_ORDER.indexOf(collectionType)
    return if (index >= 0) index else MAIN_LIBRARY_ORDER.size
}

private fun BaseItemDto.isMainMediaLibrary(): Boolean {
    if (collectionType in MAIN_LIBRARY_TYPES) return true
    if (collectionType == null || collectionType == CollectionType.UNKNOWN) {
        val normalizedName = name?.trim()?.lowercase() ?: return false
        return normalizedName in MAIN_LIBRARY_NAME_HINTS
    }
    return false
}

private fun resolveItemTypes(collectionType: CollectionType?): List<BaseItemKind> = when (collectionType) {
    CollectionType.MOVIES -> listOf(BaseItemKind.MOVIE)
    CollectionType.TVSHOWS -> listOf(BaseItemKind.SERIES)
    CollectionType.BOXSETS -> listOf(BaseItemKind.BOX_SET)
    CollectionType.MUSIC -> listOf(BaseItemKind.MUSIC_ALBUM)
    CollectionType.MUSICVIDEOS -> listOf(BaseItemKind.MUSIC_VIDEO)
    else -> listOf(BaseItemKind.MOVIE, BaseItemKind.SERIES)
}

/**
 * Resolves the effective collection type of a library, falling back to its name when Jellyfin
 * reports `null` / `UNKNOWN` (common for older or custom libraries).
 */
private fun BaseItemDto.effectiveCollectionType(): CollectionType? {
    if (collectionType != null && collectionType != CollectionType.UNKNOWN) return collectionType
    return when (name?.trim()?.lowercase()) {
        "films", "movies" -> CollectionType.MOVIES
        "series", "tv shows" -> CollectionType.TVSHOWS
        "collecties", "collections", "boxsets", "box sets" -> CollectionType.BOXSETS
        "muziek", "music" -> CollectionType.MUSIC
        "muziekvideo's", "muziekvideos", "music videos" -> CollectionType.MUSICVIDEOS
        else -> null
    }
}

/** Layout strategy derived from the active library, independent of the Poster/Thumbnail preference. */
private enum class LibraryLayout {
    /** Movies & TV shows: user can switch between 2:3 posters and 16:9 thumbnails. */
    BROWSABLE,

    /** BoxSet collections: always 2:3 vertical posters; no view toggle. */
    COLLECTIONS,

    /** Music: always 1:1 square covers; no view toggle. */
    MUSIC,

    /** Music videos: always 16:9 thumbnails; no view toggle. */
    MUSIC_VIDEOS,
}

private fun layoutFor(collectionType: CollectionType?): LibraryLayout = when (collectionType) {
    CollectionType.BOXSETS -> LibraryLayout.COLLECTIONS
    CollectionType.MUSIC -> LibraryLayout.MUSIC
    CollectionType.MUSICVIDEOS -> LibraryLayout.MUSIC_VIDEOS
    else -> LibraryLayout.BROWSABLE
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MediaScreen(
    mediaRepository: DesktopMediaRepository,
    appPreferences: DesktopAppPreferences,
    selectedLibraryId: UUID? = null,
    onItemClick: (UUID) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val gridState = rememberLazyGridState()

    var libraries by remember { mutableStateOf<List<BaseItemDto>>(emptyList()) }
    var activeLibraryId by remember { mutableStateOf(selectedLibraryId) }
    var libraryItems by remember { mutableStateOf<List<BaseItemDto>>(emptyList()) }
    var totalCount by remember { mutableStateOf(0) }
    var isLoading by remember { mutableStateOf(true) }
    var isLoadingMore by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var viewMode by remember { mutableStateOf(appPreferences.mediaViewMode) }

    val pageSize = 60
    val hasMore = libraryItems.size < totalCount

    val activeLibrary = libraries.firstOrNull { it.id == activeLibraryId }
    val activeLayout = layoutFor(activeLibrary?.effectiveCollectionType())

    fun loadFirstPage(libId: UUID, collectionType: CollectionType?) {
        scope.launch {
            isLoading = true
            isLoadingMore = false
            errorMessage = null
            try {
                val result = mediaRepository.getLibraryItems(
                    parentId = libId,
                    includeItemTypes = resolveItemTypes(collectionType),
                    startIndex = 0,
                    limit = pageSize,
                )
                libraryItems = result.items
                totalCount = result.totalRecordCount
            } catch (e: Exception) {
                Timber.e(e, "Failed loading library items for library $libId")
                errorMessage = "${e::class.simpleName}: ${e.message}"
            } finally {
                isLoading = false
            }
        }
    }

    fun loadMoreItems() {
        val libId = activeLibraryId ?: return
        if (isLoading || isLoadingMore || !hasMore) return
        val collectionType = libraries.firstOrNull { it.id == libId }?.effectiveCollectionType()
        scope.launch {
            isLoadingMore = true
            try {
                val result = mediaRepository.getLibraryItems(
                    parentId = libId,
                    includeItemTypes = resolveItemTypes(collectionType),
                    startIndex = libraryItems.size,
                    limit = pageSize,
                )
                libraryItems = (libraryItems + result.items).distinctBy { it.id }
                totalCount = result.totalRecordCount
            } catch (e: Exception) {
                Timber.e(e, "Failed loading next page for library $libId")
            } finally {
                isLoadingMore = false
            }
        }
    }

    fun selectLibrary(library: BaseItemDto) {
        activeLibraryId = library.id
        loadFirstPage(library.id, library.effectiveCollectionType())
    }

    fun loadLibraries() {
        scope.launch {
            isLoading = true
            errorMessage = null
            try {
                val allViews = mediaRepository.getUserViews()
                val mainLibraries = allViews
                    .filter { it.isMainMediaLibrary() }
                    .sortedBy { it.mainLibraryRank() }
                libraries = mainLibraries
                val target = mainLibraries.firstOrNull { it.id == activeLibraryId }
                    ?: mainLibraries.firstOrNull()
                activeLibraryId = target?.id
                if (target != null) {
                    loadFirstPage(target.id, target.effectiveCollectionType())
                } else {
                    libraryItems = emptyList()
                    totalCount = 0
                    isLoading = false
                }
            } catch (e: Exception) {
                Timber.e(e, "Failed loading libraries in MediaScreen")
                errorMessage = "${e::class.simpleName}: ${e.message}"
                isLoading = false
            }
        }
    }

    LaunchedEffect(Unit) {
        loadLibraries()
    }

    // React when Home navigates to a specific library while this screen is already composed.
    LaunchedEffect(selectedLibraryId) {
        val target = selectedLibraryId ?: return@LaunchedEffect
        val library = libraries.firstOrNull { it.id == target } ?: return@LaunchedEffect
        if (activeLibraryId != target) {
            selectLibrary(library)
        }
    }

    // Infinite scroll trigger when scrolling near bottom of grid
    val shouldLoadMore by remember {
        derivedStateOf {
            val lastVisible = gridState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            libraryItems.isNotEmpty() && lastVisible >= libraryItems.size - 12
        }
    }

    LaunchedEffect(shouldLoadMore, hasMore, isLoading, isLoadingMore) {
        if (shouldLoadMore && hasMore && !isLoading && !isLoadingMore) {
            loadMoreItems()
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 28.dp, vertical = 20.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                verticalAlignment = Alignment.Bottom,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    text = "Media Library",
                    style = MaterialTheme.typography.headlineLarge,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onBackground,
                )
                if (totalCount > 0) {
                    Text(
                        text = "${libraryItems.size} / $totalCount",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(bottom = 4.dp),
                    )
                }
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                // The Poster/Thumbnail switch only applies to Movies & TV Shows libraries.
                if (activeLayout == LibraryLayout.BROWSABLE) {
                    ViewModeToggle(
                        viewMode = viewMode,
                        onViewModeChange = { mode ->
                            viewMode = mode
                            appPreferences.setMediaViewMode(mode)
                            scope.launch { gridState.scrollToItem(0) }
                        },
                    )
                }
                IconButton(onClick = { loadLibraries() }) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh")
                }
            }
        }

        Spacer(Modifier.height(16.dp))

        // Visible Error Banner
        if (errorMessage != null) {
            Card(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 8.dp),
                colors = CardDefaults.cardColors(
                    containerColor = MaterialTheme.colorScheme.errorContainer,
                    contentColor = MaterialTheme.colorScheme.onErrorContainer,
                ),
            ) {
                Row(
                    modifier = Modifier.padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Icon(Icons.Default.ErrorOutline, contentDescription = null, tint = MaterialTheme.colorScheme.error)
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Error accessing media library", fontWeight = FontWeight.Bold)
                        Text(errorMessage.orEmpty(), style = MaterialTheme.typography.bodySmall)
                    }
                    Button(
                        onClick = { loadLibraries() },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = MaterialTheme.colorScheme.error,
                            contentColor = MaterialTheme.colorScheme.onError,
                        )
                    ) {
                        Text("Retry")
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
        }

        // Main library tabs (Movies, TV Shows, Music, Music Videos only)
        if (libraries.isNotEmpty()) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                libraries.forEach { lib ->
                    FilterChip(
                        selected = activeLibraryId == lib.id,
                        onClick = { selectLibrary(lib) },
                        label = { Text(lib.name.orEmpty()) },
                        leadingIcon = {
                            Icon(Icons.Default.VideoLibrary, contentDescription = null, modifier = Modifier.size(18.dp))
                        }
                    )
                }
            }
            Spacer(Modifier.height(8.dp))
        }

        Spacer(Modifier.height(16.dp))

        if (isLoading) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator()
            }
        } else if (libraryItems.isEmpty() && errorMessage == null) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(
                    text = "No items found in this library.",
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        } else {
            val minColumnSize = when (activeLayout) {
                LibraryLayout.MUSIC -> 170.dp
                LibraryLayout.MUSIC_VIDEOS -> 260.dp
                LibraryLayout.COLLECTIONS -> 160.dp
                LibraryLayout.BROWSABLE ->
                    if (viewMode == DesktopMediaViewMode.POSTER) 160.dp else 260.dp
            }
            LazyVerticalGrid(
                state = gridState,
                columns = GridCells.Adaptive(minSize = minColumnSize),
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = 32.dp),
            ) {
                items(libraryItems, key = { it.id }) { item ->
                    when (activeLayout) {
                        // Collections (BoxSets): always 2:3 vertical posters.
                        LibraryLayout.COLLECTIONS -> {
                            Box(
                                modifier = Modifier.fillMaxWidth(),
                                contentAlignment = Alignment.Center,
                            ) {
                                MediaPosterCard(
                                    item = item,
                                    imageUrl = mediaRepository.getItemImageUrl(
                                        item.id,
                                        "Primary",
                                        300,
                                        item.imageTags?.get(ImageType.PRIMARY)
                                    ),
                                    onClick = { onItemClick(item.id) },
                                    width = 160.dp,
                                    height = 240.dp,
                                )
                            }
                        }

                        // Music: always 1:1 square covers from Primary artwork.
                        LibraryLayout.MUSIC -> LibrarySquareCard(
                            item = item,
                            imageUrl = mediaRepository.getItemImageUrl(
                                item.id,
                                "Primary",
                                400,
                                item.imageTags?.get(ImageType.PRIMARY)
                            ),
                            onClick = { onItemClick(item.id) },
                        )

                        // Music videos: always 16:9 thumbnails (Thumb/Backdrop, Primary fallback).
                        LibraryLayout.MUSIC_VIDEOS -> LibraryLandscapeCard(
                            item = item,
                            imageUrl = mediaRepository.getLandscapeImageUrl(item),
                            onClick = { onItemClick(item.id) },
                        )

                        // Movies & TV Shows: respect the persisted Poster/Thumbnail preference.
                        LibraryLayout.BROWSABLE -> {
                            if (viewMode == DesktopMediaViewMode.POSTER) {
                                Box(
                                    modifier = Modifier.fillMaxWidth(),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    MediaPosterCard(
                                        item = item,
                                        imageUrl = mediaRepository.getItemImageUrl(
                                            item.id,
                                            "Primary",
                                            300,
                                            item.imageTags?.get(ImageType.PRIMARY)
                                        ),
                                        onClick = { onItemClick(item.id) },
                                        width = 160.dp,
                                        height = 240.dp,
                                    )
                                }
                            } else {
                                LibraryLandscapeCard(
                                    item = item,
                                    imageUrl = mediaRepository.getLandscapeImageUrl(item),
                                    onClick = { onItemClick(item.id) },
                                )
                            }
                        }
                    }
                }

                if (isLoadingMore) {
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Box(
                            modifier = Modifier.fillMaxWidth().padding(16.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            CircularProgressIndicator(modifier = Modifier.size(28.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ViewModeToggle(
    viewMode: DesktopMediaViewMode,
    onViewModeChange: (DesktopMediaViewMode) -> Unit,
) {
    val shape = RoundedCornerShape(10.dp)
    Row(
        modifier = Modifier
            .clip(shape)
            .background(CinemaColors.SlateElevated)
            .border(1.dp, CinemaColors.GlassBorder, shape)
            .padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ViewModeSegment(
            label = "Poster",
            icon = Icons.Default.GridOn,
            selected = viewMode == DesktopMediaViewMode.POSTER,
            onClick = { onViewModeChange(DesktopMediaViewMode.POSTER) },
        )
        ViewModeSegment(
            label = "Thumbnail",
            icon = Icons.Default.ViewAgenda,
            selected = viewMode == DesktopMediaViewMode.THUMBNAIL,
            onClick = { onViewModeChange(DesktopMediaViewMode.THUMBNAIL) },
        )
    }
}

@Composable
private fun ViewModeSegment(
    label: String,
    icon: ImageVector,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val background by animateColorAsState(
        targetValue = if (selected) Color.White else Color.Transparent,
        label = "viewModeSegmentBackground",
    )
    val contentColor by animateColorAsState(
        targetValue = if (selected) CinemaColors.Obsidian else MaterialTheme.colorScheme.onSurfaceVariant,
        label = "viewModeSegmentContent",
    )

    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(7.dp))
            .background(background)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = contentColor,
            modifier = Modifier.size(16.dp),
        )
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
            color = contentColor,
        )
    }
}
