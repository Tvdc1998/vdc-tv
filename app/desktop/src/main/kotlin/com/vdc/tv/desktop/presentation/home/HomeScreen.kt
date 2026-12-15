package com.vdc.tv.desktop.presentation.home

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.VideoLibrary
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.vdc.tv.desktop.data.DesktopAppPreferences
import com.vdc.tv.desktop.data.DesktopHomeSection
import com.vdc.tv.desktop.data.DesktopMediaRepository
import com.vdc.tv.desktop.presentation.components.LandscapeMediaCard
import com.vdc.tv.desktop.presentation.components.MediaPosterCard
import com.vdc.tv.desktop.presentation.theme.CinemaColors
import com.vdc.tv.desktop.util.Timber
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.jellyfin.sdk.model.api.BaseItemDto
import org.jellyfin.sdk.model.api.BaseItemKind
import java.util.UUID

@Composable
fun HomeScreen(
    mediaRepository: DesktopMediaRepository,
    appPreferences: DesktopAppPreferences,
    onItemClick: (UUID) -> Unit,
    onPlayClick: (BaseItemDto, Long) -> Unit,
    onLibraryClick: (UUID, String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var isLoading by remember { mutableStateOf(true) }
    var userViews by remember { mutableStateOf<List<BaseItemDto>>(emptyList()) }
    var featuredItems by remember { mutableStateOf<List<BaseItemDto>>(emptyList()) }
    var resumeItems by remember { mutableStateOf<List<BaseItemDto>>(emptyList()) }
    var nextUpItems by remember { mutableStateOf<List<BaseItemDto>>(emptyList()) }
    var latestMovies by remember { mutableStateOf<List<BaseItemDto>>(emptyList()) }
    var latestShows by remember { mutableStateOf<List<BaseItemDto>>(emptyList()) }
    var libraryLatestRows by remember { mutableStateOf<Map<UUID, List<BaseItemDto>>>(emptyMap()) }
    var genreRows by remember { mutableStateOf<Map<String, List<BaseItemDto>>>(emptyMap()) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    fun refresh() {
        scope.launch {
            isLoading = true
            errorMessage = null
            try {
                coroutineScope {
                    // Every request below is independent, so they all run at the same time.
                    // The user waits for the slowest request instead of the sum of all requests.
                    val viewsDeferred = async<List<BaseItemDto>> { mediaRepository.getUserViews() }
                    val featuredDeferred = async<List<BaseItemDto>> {
                        try { mediaRepository.getFeaturedItems(6) } catch (e: Exception) { Timber.e(e, "Featured items failed"); emptyList() }
                    }
                    val resumeDeferred = async<List<BaseItemDto>> {
                        try { mediaRepository.getResumeItems(15) } catch (e: Exception) { Timber.e(e, "Resume items failed"); emptyList() }
                    }
                    val nextUpDeferred = async<List<BaseItemDto>> {
                        try { mediaRepository.getNextUp(15) } catch (e: Exception) { Timber.e(e, "NextUp items failed"); emptyList() }
                    }
                    val latestMoviesDeferred = async<List<BaseItemDto>> {
                        try { mediaRepository.getLatestByKind(BaseItemKind.MOVIE, 20) } catch (e: Exception) { Timber.e(e, "Latest movies failed"); emptyList() }
                    }
                    val latestShowsDeferred = async<List<BaseItemDto>> {
                        try { mediaRepository.getLatestByKind(BaseItemKind.SERIES, 20) } catch (e: Exception) { Timber.e(e, "Latest shows failed"); emptyList() }
                    }

                    val views = viewsDeferred.await()
                    userViews = views
                    featuredItems = featuredDeferred.await()
                    resumeItems = resumeDeferred.await()
                    nextUpItems = nextUpDeferred.await()
                    latestMovies = latestMoviesDeferred.await()
                    latestShows = latestShowsDeferred.await()

                    val libraryRowDeferred = mutableListOf<Pair<UUID, Deferred<List<BaseItemDto>>>>()
                    for (libraryId in appPreferences.homeLibraryRowIds) {
                        val view = views.firstOrNull { it.id == libraryId } ?: continue
                        libraryRowDeferred.add(
                            libraryId to async<List<BaseItemDto>> {
                                try {
                                    mediaRepository.getLatestItems(parentId = libraryId, limit = 20)
                                } catch (e: Exception) {
                                    Timber.e(e, "Latest items failed for library '${view.name}'")
                                    emptyList()
                                }
                            }
                        )
                    }

                    val genreRowDeferred = mutableListOf<Pair<String, Deferred<List<BaseItemDto>>>>()
                    for (genre in appPreferences.homeGenreNames) {
                        genreRowDeferred.add(
                            genre to async<List<BaseItemDto>> {
                                try {
                                    mediaRepository.getItemsByGenre(genre, 20)
                                } catch (e: Exception) {
                                    Timber.e(e, "Genre items failed for '$genre'")
                                    emptyList()
                                }
                            }
                        )
                    }

                    val loadedLibraryRows = mutableMapOf<UUID, List<BaseItemDto>>()
                    for ((libraryId, deferred) in libraryRowDeferred) {
                        val items = deferred.await()
                        if (items.isNotEmpty()) loadedLibraryRows[libraryId] = items
                    }
                    libraryLatestRows = loadedLibraryRows

                    val loadedGenreRows = mutableMapOf<String, List<BaseItemDto>>()
                    for ((genre, deferred) in genreRowDeferred) {
                        val items = deferred.await()
                        if (items.isNotEmpty()) loadedGenreRows[genre] = items
                    }
                    genreRows = loadedGenreRows
                }
            } catch (e: Exception) {
                Timber.e(e, "Failed loading home content")
                errorMessage = "${e::class.simpleName}: ${e.message}"
            } finally {
                isLoading = false
            }
        }
    }

    LaunchedEffect(Unit) {
        refresh()
    }

    if (isLoading) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                CircularProgressIndicator()
                Spacer(Modifier.height(16.dp))
                Text("Loading Jellyfin libraries…", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        return
    }

    // Featured hero items: Movies and Series only, fetched by the repository.
    var featuredIndex by remember(featuredItems) { mutableStateOf(0) }

    // Auto-advance the featured carousel every 8 seconds.
    LaunchedEffect(featuredItems.size) {
        if (featuredItems.size > 1) {
            while (true) {
                delay(8_000)
                featuredIndex = (featuredIndex + 1) % featuredItems.size
            }
        }
    }

    val sectionOrder = appPreferences.homeSectionOrder
    val enabledSections = sectionOrder.filter { appPreferences.isHomeSectionEnabled(it) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(bottom = 32.dp),
    ) {
        // Header
        item {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 28.dp, vertical = 20.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column {
                    Text(
                        text = "Home",
                        style = MaterialTheme.typography.headlineLarge,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onBackground,
                    )
                    Text(
                        text = "Welcome to VdC TV Jellyfin Client",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                IconButton(onClick = { refresh() }) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh")
                }
            }
        }

        // Visible Error Banner
        if (errorMessage != null) {
            item {
                Card(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 28.dp, vertical = 8.dp),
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
                            Text("Failed to load Jellyfin libraries", fontWeight = FontWeight.Bold)
                            Text(errorMessage.orEmpty(), style = MaterialTheme.typography.bodySmall)
                        }
                        Button(
                            onClick = { refresh() },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = MaterialTheme.colorScheme.error,
                                contentColor = MaterialTheme.colorScheme.onError,
                            )
                        ) {
                            Text("Retry")
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
            }
        }

        // Configurable sections, rendered in the order chosen in Settings.
        enabledSections.forEach { section ->
            when (section) {
                DesktopHomeSection.FEATURED_HERO -> if (featuredItems.isNotEmpty()) {
                    item(key = section.key) {
                        FeaturedHeroBanner(
                            items = featuredItems,
                            index = featuredIndex.coerceIn(0, featuredItems.lastIndex),
                            mediaRepository = mediaRepository,
                            onIndexChange = { featuredIndex = it },
                            onPlay = onPlayClick,
                            onDetails = { onItemClick(it.id) },
                        )
                        Spacer(Modifier.height(16.dp))
                    }
                }

                DesktopHomeSection.LIBRARIES -> if (userViews.isNotEmpty()) {
                    item(key = section.key) {
                        LibrariesRow(userViews = userViews, onLibraryClick = onLibraryClick)
                    }
                }

                DesktopHomeSection.CONTINUE_WATCHING -> if (resumeItems.isNotEmpty()) {
                    item(key = section.key) {
                        HomeLandscapeRow(
                            title = "Continue Watching",
                            rowItems = resumeItems,
                            mediaRepository = mediaRepository,
                            onItemClick = onItemClick,
                            onPlayClick = onPlayClick,
                            showProgress = true,
                        )
                    }
                }

                DesktopHomeSection.NEXT_UP -> if (nextUpItems.isNotEmpty()) {
                    item(key = section.key) {
                        HomeLandscapeRow(
                            title = "Next Up",
                            rowItems = nextUpItems,
                            mediaRepository = mediaRepository,
                            onItemClick = onItemClick,
                            onPlayClick = onPlayClick,
                            showProgress = false,
                        )
                    }
                }

                DesktopHomeSection.LATEST_MOVIES -> if (latestMovies.isNotEmpty()) {
                    item(key = section.key) {
                        HomePosterRow("Latest Movies", latestMovies, mediaRepository, onItemClick)
                    }
                }

                DesktopHomeSection.LATEST_SHOWS -> if (latestShows.isNotEmpty()) {
                    item(key = section.key) {
                        HomePosterRow("Latest Shows", latestShows, mediaRepository, onItemClick)
                    }
                }
            }
        }

        // Optional "Latest in <library>" rows configured in Settings.
        userViews.forEach { view ->
            val items = libraryLatestRows[view.id].orEmpty()
            if (items.isNotEmpty()) {
                item(key = "library_${view.id}") {
                    HomePosterRow(
                        title = "Latest in ${view.name.orEmpty()}",
                        rowItems = items,
                        mediaRepository = mediaRepository,
                        onItemClick = onItemClick,
                    )
                }
            }
        }

        // Optional genre rows configured in Settings.
        appPreferences.homeGenreNames.forEach { genre ->
            val items = genreRows[genre].orEmpty()
            if (items.isNotEmpty()) {
                item(key = "genre_$genre") {
                    HomePosterRow(
                        title = genre,
                        rowItems = items,
                        mediaRepository = mediaRepository,
                        onItemClick = onItemClick,
                    )
                }
            }
        }
    }
}

@Composable
private fun LibrariesRow(
    userViews: List<BaseItemDto>,
    onLibraryClick: (UUID, String) -> Unit,
) {
    Text(
        text = "Libraries",
        style = MaterialTheme.typography.titleLarge,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.padding(horizontal = 28.dp, vertical = 8.dp),
        color = MaterialTheme.colorScheme.onBackground,
    )
    LazyRow(
        modifier = Modifier.fillMaxWidth(),
        contentPadding = PaddingValues(horizontal = 28.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        items(userViews) { view ->
            LibraryHubTile(
                title = view.name.orEmpty(),
                onClick = { onLibraryClick(view.id, view.name.orEmpty()) },
            )
        }
    }
    Spacer(Modifier.height(24.dp))
}

/**
 * Disney+-style 16:9 library hub tile: dark navy/indigo diagonal gradient, translucent
 * glass border, and a subtle scale + brighter border glow on hover.
 */
@Composable
private fun LibraryHubTile(
    title: String,
    onClick: () -> Unit,
) {
    val interactionSource = remember { MutableInteractionSource() }
    val hovered by interactionSource.collectIsHoveredAsState()
    val scale by animateFloatAsState(
        targetValue = if (hovered) 1.04f else 1f,
        label = "libraryHubScale",
    )
    val borderColor by animateColorAsState(
        targetValue = if (hovered) CinemaColors.GlassBorderHover else CinemaColors.GlassBorder,
        label = "libraryHubBorder",
    )

    val shape = RoundedCornerShape(14.dp)

    Box(
        modifier = Modifier
            .width(180.dp)
            .height(96.dp)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .clip(shape)
            .background(
                Brush.linearGradient(
                    colors = listOf(
                        CinemaColors.HubGradientStart,
                        CinemaColors.HubGradientMid,
                        CinemaColors.HubGradientEnd,
                    )
                )
            )
            .border(1.dp, borderColor, shape)
            .hoverable(interactionSource)
            .clickable(onClick = onClick),
    ) {
        // Soft top-left light sweep for depth.
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.linearGradient(
                        colors = listOf(
                            Color.White.copy(alpha = 0.07f),
                            Color.Transparent,
                            Color.Black.copy(alpha = 0.20f),
                        )
                    )
                )
        )

        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                imageVector = Icons.Default.VideoLibrary,
                contentDescription = null,
                tint = Color.White.copy(alpha = 0.9f),
                modifier = Modifier.size(22.dp),
            )
            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = Color.White,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun HomeLandscapeRow(
    title: String,
    rowItems: List<BaseItemDto>,
    mediaRepository: DesktopMediaRepository,
    onItemClick: (UUID) -> Unit,
    onPlayClick: (BaseItemDto, Long) -> Unit,
    showProgress: Boolean,
) {
    Text(
        text = title,
        style = MaterialTheme.typography.titleLarge,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.padding(horizontal = 28.dp, vertical = 8.dp),
        color = MaterialTheme.colorScheme.onBackground,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
    LazyRow(
        modifier = Modifier.fillMaxWidth(),
        contentPadding = PaddingValues(horizontal = 28.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        items(rowItems, key = { it.id }) { item ->
            LandscapeMediaCard(
                item = item,
                imageUrl = mediaRepository.getLandscapeImageUrl(item),
                showProgress = showProgress,
                onClick = { onItemClick(item.id) },
                onPlay = {
                    onPlayClick(item, item.userData?.playbackPositionTicks ?: 0L)
                },
            )
        }
    }
    Spacer(Modifier.height(24.dp))
}

@Composable
private fun HomePosterRow(
    title: String,
    rowItems: List<BaseItemDto>,
    mediaRepository: DesktopMediaRepository,
    onItemClick: (UUID) -> Unit,
) {
    Text(
        text = title,
        style = MaterialTheme.typography.titleLarge,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.padding(horizontal = 28.dp, vertical = 8.dp),
        color = MaterialTheme.colorScheme.onBackground,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
    LazyRow(
        modifier = Modifier.fillMaxWidth(),
        contentPadding = PaddingValues(horizontal = 28.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        items(rowItems) { item ->
            MediaPosterCard(
                item = item,
                imageUrl = mediaRepository.getItemImageUrl(
                    item.id,
                    "Primary",
                    // Increased to 600 for desktop posters to ensure crisp rendering on high-DPI displays
                    600,
                    item.imageTags?.get(org.jellyfin.sdk.model.api.ImageType.PRIMARY)
                ),
                onClick = { onItemClick(item.id) },
            )
        }
    }
    Spacer(Modifier.height(24.dp))
}

@Composable
private fun FeaturedHeroBanner(
    items: List<BaseItemDto>,
    index: Int,
    mediaRepository: DesktopMediaRepository,
    onIndexChange: (Int) -> Unit,
    onPlay: (BaseItemDto, Long) -> Unit,
    onDetails: (BaseItemDto) -> Unit,
) {
    if (items.isEmpty()) return
    val safeIndex = index.coerceIn(0, items.lastIndex)
    val item = items[safeIndex]

    val backdropTag = item.backdropImageTags?.firstOrNull()
    val imageType = if (backdropTag != null) "Backdrop" else "Primary"
    val imageTag = backdropTag ?: item.imageTags?.get(org.jellyfin.sdk.model.api.ImageType.PRIMARY)
    val imageUrl = mediaRepository.getItemImageUrl(
        itemId = item.id,
        imageType = imageType,
        maxWidth = if (backdropTag != null) 1600 else 800,
        tag = imageTag,
    )

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 28.dp)
            .height(400.dp)
            .clip(RoundedCornerShape(20.dp))
            .background(CinemaColors.Slate),
    ) {
        AsyncImage(
            model = imageUrl,
            contentDescription = item.name,
            contentScale = ContentScale.Crop,
            alignment = BiasAlignment(0f, -0.35f),
            modifier = Modifier.fillMaxSize(),
        )

        // Horizontal scrim: dark on the left for readable text, clear on the right.
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.horizontalGradient(
                        colors = listOf(
                            CinemaColors.Obsidian.copy(alpha = 0.92f),
                            CinemaColors.Obsidian.copy(alpha = 0.62f),
                            Color.Black.copy(alpha = 0.08f),
                            Color.Transparent,
                        )
                    )
                )
        )

        // Vertical scrim: smoothly fades the bottom edge into the obsidian background.
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        colorStops = arrayOf(
                            0f to Color.Transparent,
                            0.42f to Color.Transparent,
                            0.68f to CinemaColors.Obsidian.copy(alpha = 0.45f),
                            0.86f to CinemaColors.Obsidian.copy(alpha = 0.88f),
                            1f to CinemaColors.Obsidian,
                        )
                    )
                )
        )

        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth(0.62f)
                .padding(start = 52.dp, end = 52.dp, top = 36.dp, bottom = 36.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            val logoUrl = mediaRepository.getLogoUrl(item)
            if (logoUrl != null) {
                AsyncImage(
                    model = logoUrl,
                    contentDescription = item.name,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .heightIn(max = 90.dp)
                        .widthIn(max = 320.dp),
                )
            } else {
                Text(
                    text = item.name.orEmpty(),
                    style = MaterialTheme.typography.headlineLarge,
                    fontWeight = FontWeight.Bold,
                    color = Color.White,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            val metaParts = buildList {
                item.productionYear?.let { add(it.toString()) }
                item.officialRating?.takeIf { it.isNotBlank() }?.let { add(it) }
                val runtimeMinutes = item.runTimeTicks?.let { it / 600_000_000L }
                if (runtimeMinutes != null && runtimeMinutes > 0) add("$runtimeMinutes min")
                item.communityRating?.let { add(String.format("%.1f ★", it)) }
                item.genres?.take(3)?.takeIf { it.isNotEmpty() }?.let { add(it.joinToString(", ")) }
            }
            if (metaParts.isNotEmpty()) {
                Text(
                    text = metaParts.joinToString(" • "),
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Medium,
                    color = Color.White.copy(alpha = 0.9f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            if (!item.overview.isNullOrBlank()) {
                Text(
                    text = item.overview.orEmpty(),
                    style = MaterialTheme.typography.bodyMedium,
                    color = Color.White.copy(alpha = 0.82f),
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                    lineHeight = MaterialTheme.typography.bodyMedium.lineHeight * 1.25f,
                )
            }

            Spacer(Modifier.height(2.dp))

            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Button(
                    onClick = {
                        // Series have no directly playable stream; open details so the user can
                        // pick an episode. Movies start playback immediately.
                        if (item.type == BaseItemKind.SERIES) {
                            onDetails(item)
                        } else {
                            onPlay(item, item.userData?.playbackPositionTicks ?: 0L)
                        }
                    },
                    shape = CircleShape,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = Color.White,
                        contentColor = CinemaColors.Obsidian,
                    ),
                    contentPadding = PaddingValues(horizontal = 22.dp, vertical = 12.dp),
                ) {
                    Icon(Icons.Default.PlayArrow, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = if (item.type == BaseItemKind.SERIES) "View Series" else "Play",
                        fontWeight = FontWeight.Bold,
                    )
                }
                OutlinedButton(
                    onClick = { onDetails(item) },
                    shape = CircleShape,
                    border = BorderStroke(1.dp, Color.White.copy(alpha = 0.45f)),
                    colors = ButtonDefaults.outlinedButtonColors(
                        containerColor = Color.White.copy(alpha = 0.10f),
                        contentColor = Color.White,
                    ),
                    contentPadding = PaddingValues(horizontal = 22.dp, vertical = 12.dp),
                ) {
                    Text("Details", fontWeight = FontWeight.SemiBold)
                }
            }
        }

        if (items.size > 1) {
            HeroArrow(
                icon = Icons.Default.ChevronLeft,
                contentDescription = "Previous featured item",
                modifier = Modifier.align(Alignment.CenterStart).padding(start = 14.dp),
                onClick = { onIndexChange((safeIndex - 1 + items.size) % items.size) },
            )
            HeroArrow(
                icon = Icons.Default.ChevronRight,
                contentDescription = "Next featured item",
                modifier = Modifier.align(Alignment.CenterEnd).padding(end = 14.dp),
                onClick = { onIndexChange((safeIndex + 1) % items.size) },
            )
        }

        Row(
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(end = 28.dp, bottom = 30.dp),
            horizontalArrangement = Arrangement.spacedBy(7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            items.indices.forEach { dotIndex ->
                Box(
                    modifier = Modifier
                        .size(if (dotIndex == safeIndex) 10.dp else 8.dp)
                        .clip(CircleShape)
                        .background(if (dotIndex == safeIndex) Color.White else Color.White.copy(alpha = 0.35f))
                        .clickable { onIndexChange(dotIndex) },
                )
            }
        }
    }
}

@Composable
private fun HeroArrow(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    contentDescription: String,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    IconButton(
        onClick = onClick,
        modifier = modifier.background(Color.Black.copy(alpha = 0.45f), CircleShape),
    ) {
        Icon(icon, contentDescription = contentDescription, tint = Color.White)
    }
}
