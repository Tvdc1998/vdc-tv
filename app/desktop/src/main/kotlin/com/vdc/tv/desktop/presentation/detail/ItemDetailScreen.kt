package com.vdc.tv.desktop.presentation.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.CallMerge
import androidx.compose.material.icons.automirrored.filled.CallSplit
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.HighQuality
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.vdc.tv.desktop.data.DesktopMediaItem
import com.vdc.tv.desktop.data.DesktopMediaRepository
import com.vdc.tv.desktop.presentation.components.MediaPosterCard
import com.vdc.tv.desktop.presentation.theme.CinemaColors
import kotlinx.coroutines.launch
import org.jellyfin.sdk.model.api.BaseItemDto
import org.jellyfin.sdk.model.api.BaseItemKind
import java.awt.Desktop
import java.net.URI
import java.util.UUID

@Composable
fun ItemDetailScreen(
    itemId: UUID,
    mediaRepository: DesktopMediaRepository,
    onBackClick: () -> Unit,
    onItemClick: (UUID) -> Unit,
    onPlayClick: (BaseItemDto, Long, String?) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var item by remember { mutableStateOf<BaseItemDto?>(null) }
    var seasons by remember { mutableStateOf<List<BaseItemDto>>(emptyList()) }
    var selectedSeasonId by remember { mutableStateOf<UUID?>(null) }
    var episodes by remember { mutableStateOf<List<BaseItemDto>>(emptyList()) }
    var isLoading by remember { mutableStateOf(true) }
    var actionMessage by remember { mutableStateOf<String?>(null) }
    var isAdmin by remember { mutableStateOf(false) }
    var showIdentifyDialog by remember { mutableStateOf(false) }
    var showEditImagesDialog by remember { mutableStateOf(false) }
    var menuExpanded by remember { mutableStateOf(false) }
    var versionMenuExpanded by remember { mutableStateOf(false) }
    var selectedVersionId by remember(itemId) { mutableStateOf<String?>(null) }
    var showMergeDialog by remember { mutableStateOf(false) }
    var mergeCandidates by remember { mutableStateOf<List<BaseItemDto>>(emptyList()) }

    var movieCollection by remember { mutableStateOf<Pair<String, List<BaseItemDto>>?>(null) }
    var desktopMediaItem by remember { mutableStateOf<DesktopMediaItem?>(null) }

    fun refreshItem() {
        scope.launch {
            val fetched = mediaRepository.getItem(itemId)
            item = fetched
            desktopMediaItem = if (
                fetched != null &&
                (fetched.type == BaseItemKind.MOVIE || fetched.type == BaseItemKind.SERIES)
            ) {
                mediaRepository.resolveDesktopMediaItem(fetched)
            } else {
                null
            }
            if (fetched?.type == BaseItemKind.MOVIE) {
                movieCollection = mediaRepository.getMovieCollection(itemId.toString())
            } else if (fetched?.type == BaseItemKind.SERIES) {
                val sList = mediaRepository.getSeasons(itemId)
                seasons = sList
                val firstSeason = sList.firstOrNull()?.id
                selectedSeasonId = firstSeason
                if (firstSeason != null) {
                    episodes = mediaRepository.getEpisodes(itemId, firstSeason)
                }
            } else if (fetched?.type == BaseItemKind.SEASON) {
                val seriesId = fetched.seriesId
                if (seriesId != null) {
                    episodes = mediaRepository.getEpisodes(seriesId, itemId)
                }
            }
            isLoading = false
        }
    }

    LaunchedEffect(itemId) {
        refreshItem()
    }

    // Identify/remote metadata is admin-only.
    LaunchedEffect(Unit) {
        isAdmin = mediaRepository.getCurrentProfile()?.policy?.isAdministrator == true
    }

    LaunchedEffect(selectedSeasonId) {
        val sId = selectedSeasonId
        if (sId != null && item?.type == BaseItemKind.SERIES) {
            episodes = mediaRepository.getEpisodes(itemId, sId)
        }
    }

    if (isLoading || item == null) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator()
        }
        return
    }

    val currentItem = item!!
    val mediaVersions = mediaRepository.getMediaVersions(currentItem)
    val selectedVersion = mediaVersions.firstOrNull { it.id == selectedVersionId }
        ?: mediaVersions.firstOrNull()
    val selectedMediaSourceId = selectedVersion?.id

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(bottom = 40.dp),
    ) {
        // Backdrop Header with Overlay
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(340.dp)
            ) {
                val backdropUrl = mediaRepository.getItemImageUrl(
                    currentItem.id,
                    "Backdrop",
                    1280,
                    currentItem.backdropImageTags?.firstOrNull()
                )
                AsyncImage(
                    model = backdropUrl,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )

                // Dark gradient scrim
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(
                                    Color.Black.copy(alpha = 0.3f),
                                    MaterialTheme.colorScheme.background.copy(alpha = 0.8f),
                                    MaterialTheme.colorScheme.background,
                                )
                            )
                        )
                )

                // Top bar back button
                IconButton(
                    onClick = onBackClick,
                    modifier = Modifier
                        .padding(16.dp)
                        .background(Color.Black.copy(alpha = 0.5f), shape = RoundedCornerShape(20.dp)),
                ) {
                    Icon(Icons.Default.ArrowBack, contentDescription = "Back", tint = Color.White)
                }

                // Header Info row at bottom of backdrop
                Row(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(horizontal = 32.dp, vertical = 16.dp),
                    verticalAlignment = Alignment.Bottom,
                    horizontalArrangement = Arrangement.spacedBy(24.dp),
                ) {
                    // Poster thumbnail
                    val posterUrl = mediaRepository.getItemImageUrl(
                        currentItem.id,
                        "Primary",
                        300,
                        currentItem.imageTags?.get(org.jellyfin.sdk.model.api.ImageType.PRIMARY)
                    )
                    Box(
                        modifier = Modifier
                            .width(130.dp)
                            .height(190.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(MaterialTheme.colorScheme.surfaceVariant)
                    ) {
                        AsyncImage(
                            model = posterUrl,
                            contentDescription = currentItem.name,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize(),
                        )
                    }

                    Column(modifier = Modifier.weight(1f)) {
                        val logoUrl = mediaRepository.getLogoUrl(currentItem)
                        if (logoUrl != null) {
                            AsyncImage(
                                model = logoUrl,
                                contentDescription = currentItem.name,
                                contentScale = ContentScale.Fit,
                                modifier = Modifier
                                    .heightIn(max = 90.dp)
                                    .widthIn(max = 320.dp),
                            )
                        } else {
                            Text(
                                text = currentItem.name.orEmpty(),
                                style = MaterialTheme.typography.headlineMedium,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onBackground,
                            )
                        }

                        Spacer(Modifier.height(4.dp))

                        val metaParts = mutableListOf<String>()
                        currentItem.productionYear?.let { metaParts.add(it.toString()) }
                        currentItem.officialRating?.let { metaParts.add(it) }
                        val runTimeMinutes = currentItem.runTimeTicks?.let { it / 600_000_000L }
                        if (runTimeMinutes != null && runTimeMinutes > 0) {
                            metaParts.add("${runTimeMinutes} min")
                        }
                        currentItem.genres?.take(3)?.let { metaParts.add(it.joinToString(", ")) }

                        Text(
                            text = metaParts.joinToString(" • "),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )

                        Spacer(Modifier.height(12.dp))

                        // Action Buttons: Resume / Play, Mark Watched, Trailer, More Options (admin)
                        val resumeTicks = currentItem.userData?.playbackPositionTicks ?: 0L
                        val trailerUrl = desktopMediaItem?.trailerUrl
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            if (resumeTicks > 0L) {
                                val resumeSeconds = (resumeTicks / 10_000_000L).toInt()
                                val rh = resumeSeconds / 3600
                                val rm = (resumeSeconds % 3600) / 60
                                val rs = resumeSeconds % 60
                                val resumeFormatted = if (rh > 0) {
                                    String.format("%d:%02d:%02d", rh, rm, rs)
                                } else {
                                    String.format("%02d:%02d", rm, rs)
                                }

                                Button(
                                    onClick = { onPlayClick(currentItem, resumeTicks, selectedMediaSourceId) },
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = MaterialTheme.colorScheme.primary,
                                        contentColor = MaterialTheme.colorScheme.onPrimary,
                                    )
                                ) {
                                    Icon(Icons.Default.PlayArrow, contentDescription = null)
                                    Spacer(Modifier.width(8.dp))
                                    Text("Resume ($resumeFormatted)")
                                }

                                OutlinedButton(
                                    onClick = { onPlayClick(currentItem, 0L, selectedMediaSourceId) }
                                ) {
                                    Text("Play from Beginning")
                                }
                            } else {
                                Button(
                                    onClick = { onPlayClick(currentItem, 0L, selectedMediaSourceId) },
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = MaterialTheme.colorScheme.primary,
                                        contentColor = MaterialTheme.colorScheme.onPrimary,
                                    )
                                ) {
                                    Icon(Icons.Default.PlayArrow, contentDescription = null)
                                    Spacer(Modifier.width(8.dp))
                                    Text("Play")
                                }
                            }

                            // Version selector for items merged by Jellyfin's Merge Versions plugin.
                            if (mediaVersions.size > 1) {
                                Box {
                                    Row(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(50))
                                            .background(CinemaColors.Glass)
                                            .border(1.dp, CinemaColors.GlassBorder, RoundedCornerShape(50))
                                            .clickable { versionMenuExpanded = true }
                                            .padding(start = 16.dp, end = 10.dp, top = 10.dp, bottom = 10.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.Default.HighQuality,
                                            contentDescription = null,
                                            tint = MaterialTheme.colorScheme.primary,
                                            modifier = Modifier.size(18.dp),
                                        )
                                        Text(
                                            text = "Version: ${selectedVersion?.label ?: "Default"}",
                                            style = MaterialTheme.typography.labelLarge,
                                            fontWeight = FontWeight.Medium,
                                            color = MaterialTheme.colorScheme.onSurface,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.widthIn(max = 260.dp),
                                        )
                                        Icon(
                                            imageVector = Icons.Default.ArrowDropDown,
                                            contentDescription = "Select version",
                                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }

                                    DropdownMenu(
                                        expanded = versionMenuExpanded,
                                        onDismissRequest = { versionMenuExpanded = false },
                                        modifier = Modifier
                                            .background(CinemaColors.SlateElevated)
                                            .border(1.dp, CinemaColors.GlassBorder, RoundedCornerShape(12.dp)),
                                    ) {
                                        mediaVersions.forEach { version ->
                                            val fileName = version.path
                                                ?.substringAfterLast('\\')
                                                ?.substringAfterLast('/')
                                                ?.takeIf { it.isNotBlank() }
                                            val details = listOfNotNull(
                                                version.container?.uppercase()?.takeIf { it.isNotBlank() },
                                                fileName,
                                            )
                                            DropdownMenuItem(
                                                text = {
                                                    Column {
                                                        Text(version.label)
                                                        if (details.isNotEmpty()) {
                                                            Text(
                                                                text = details.joinToString(" · "),
                                                                style = MaterialTheme.typography.labelSmall,
                                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                                maxLines = 1,
                                                                overflow = TextOverflow.Ellipsis,
                                                            )
                                                        }
                                                    }
                                                },
                                                leadingIcon = {
                                                    if (version.id == selectedVersion?.id) {
                                                        Icon(Icons.Default.Check, contentDescription = null)
                                                    } else {
                                                        Spacer(Modifier.size(24.dp))
                                                    }
                                                },
                                                onClick = {
                                                    selectedVersionId = version.id
                                                    versionMenuExpanded = false
                                                },
                                            )
                                        }
                                    }
                                }
                            }

                            val isPlayed = currentItem.userData?.played == true
                            OutlinedButton(
                                onClick = {
                                    scope.launch {
                                        if (isPlayed) {
                                            mediaRepository.markAsUnplayed(currentItem.id)
                                        } else {
                                            mediaRepository.markAsPlayed(currentItem.id)
                                        }
                                        refreshItem()
                                    }
                                }
                            ) {
                                Icon(
                                    imageVector = if (isPlayed) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                    contentDescription = null,
                                )
                                Spacer(Modifier.width(8.dp))
                                Text(if (isPlayed) "Mark Unplayed" else "Mark Played")
                            }

                            // Sleek glass pill trailer action (movies and main series only).
                            if (
                                (currentItem.type == BaseItemKind.MOVIE || currentItem.type == BaseItemKind.SERIES) &&
                                !trailerUrl.isNullOrBlank()
                            ) {
                                Row(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(50))
                                        .background(CinemaColors.Glass)
                                        .border(1.dp, CinemaColors.GlassBorder, RoundedCornerShape(50))
                                        .clickable {
                                            val localTrailer = desktopMediaItem?.localTrailer
                                            if (localTrailer != null) {
                                                onPlayClick(localTrailer, 0L, null)
                                            } else {
                                                try {
                                                    if (
                                                        Desktop.isDesktopSupported() &&
                                                        Desktop.getDesktop()
                                                            .isSupported(Desktop.Action.BROWSE)
                                                    ) {
                                                        Desktop.getDesktop().browse(URI(trailerUrl))
                                                    } else {
                                                        actionMessage = "Cannot open a browser on this platform"
                                                    }
                                                } catch (e: Exception) {
                                                    actionMessage = "Could not open trailer: ${e.message}"
                                                }
                                            }
                                        }
                                        .padding(horizontal = 18.dp, vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.Movie,
                                        contentDescription = null,
                                        tint = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.size(18.dp),
                                    )
                                    Text(
                                        text = "Trailer",
                                        style = MaterialTheme.typography.labelLarge,
                                        fontWeight = FontWeight.Medium,
                                        color = MaterialTheme.colorScheme.onSurface,
                                    )
                                }
                            }

                            // Admin metadata actions live behind a compact ⋮ menu.
                            if (isAdmin) {
                                Box {
                                    Box(
                                        modifier = Modifier
                                            .size(40.dp)
                                            .clip(CircleShape)
                                            .background(CinemaColors.SlateElevated)
                                            .border(1.dp, CinemaColors.GlassBorder, CircleShape)
                                            .clickable { menuExpanded = true },
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Icon(
                                            imageVector = Icons.Default.MoreVert,
                                            contentDescription = "More options",
                                            tint = MaterialTheme.colorScheme.onSurface,
                                        )
                                    }

                                    DropdownMenu(
                                        expanded = menuExpanded,
                                        onDismissRequest = { menuExpanded = false },
                                        modifier = Modifier
                                            .background(CinemaColors.SlateElevated)
                                            .border(
                                                1.dp,
                                                CinemaColors.GlassBorder,
                                                RoundedCornerShape(12.dp),
                                            ),
                                    ) {
                                        if ((currentItem.mediaSources?.size ?: 0) > 1) {
                                            DropdownMenuItem(
                                                text = { Text("Split Versions") },
                                                leadingIcon = {
                                                    Icon(Icons.AutoMirrored.Filled.CallSplit, contentDescription = null)
                                                },
                                                onClick = {
                                                    menuExpanded = false
                                                    scope.launch {
                                                        actionMessage = "Splitting versions…"
                                                        try {
                                                            mediaRepository.splitVersions(currentItem.id)
                                                            actionMessage = "Versions split into separate items"
                                                            refreshItem()
                                                        } catch (e: Exception) {
                                                            actionMessage = "Split failed: ${e.message}"
                                                        }
                                                    }
                                                },
                                            )
                                        }
                                        DropdownMenuItem(
                                            text = { Text("Merge Duplicate Versions") },
                                            leadingIcon = {
                                                Icon(Icons.AutoMirrored.Filled.CallMerge, contentDescription = null)
                                            },
                                            onClick = {
                                                menuExpanded = false
                                                scope.launch {
                                                    actionMessage = "Searching duplicate versions…"
                                                    try {
                                                        val candidates = mediaRepository.findMergeCandidates(currentItem)
                                                        if (candidates.isEmpty()) {
                                                            actionMessage = "No duplicate versions found for '${currentItem.name}'"
                                                        } else {
                                                            mergeCandidates = candidates
                                                            actionMessage = null
                                                            showMergeDialog = true
                                                        }
                                                    } catch (e: Exception) {
                                                        actionMessage = "Merge search failed: ${e.message}"
                                                    }
                                                }
                                            },
                                        )
                                        DropdownMenuItem(
                                            text = { Text("Identify") },
                                            leadingIcon = {
                                                Icon(Icons.Default.Edit, contentDescription = null)
                                            },
                                            onClick = {
                                                menuExpanded = false
                                                showIdentifyDialog = true
                                            },
                                        )
                                        DropdownMenuItem(
                                            text = { Text("Edit Images") },
                                            leadingIcon = {
                                                Icon(Icons.Default.Image, contentDescription = null)
                                            },
                                            onClick = {
                                                menuExpanded = false
                                                showEditImagesDialog = true
                                            },
                                        )
                                        DropdownMenuItem(
                                            text = { Text("Refresh Metadata") },
                                            leadingIcon = {
                                                Icon(Icons.Default.Refresh, contentDescription = null)
                                            },
                                            onClick = {
                                                menuExpanded = false
                                                scope.launch {
                                                    actionMessage = "Refreshing metadata…"
                                                    try {
                                                        mediaRepository.refreshItemMetadata(currentItem.id)
                                                        actionMessage = "Metadata refresh started…"
                                                    } catch (e: Exception) {
                                                        actionMessage = "Refresh failed: ${e.message}"
                                                    }
                                                }
                                            },
                                        )
                                    }
                                }
                            }

                            actionMessage?.let {
                                Text(
                                    text = it,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.primary,
                                )
                            }
                        }
                    }
                }
            }
        }

        // Synopsis
        if (!currentItem.overview.isNullOrBlank()) {
            item {
                Column(modifier = Modifier.padding(horizontal = 32.dp, vertical = 16.dp)) {
                    Text(
                        text = "Overview",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onBackground,
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = currentItem.overview.orEmpty(),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface,
                        lineHeight = MaterialTheme.typography.bodyMedium.lineHeight * 1.3f,
                    )
                }
            }
        }

        // More in [Collection Name] row for Movies belonging to a BoxSet collection
        val col = movieCollection
        if (currentItem.type == BaseItemKind.MOVIE && col != null) {
            val (colName, colItems) = col
            if (colItems.isNotEmpty()) {
                item {
                    Column(modifier = Modifier.padding(vertical = 12.dp)) {
                        Text(
                            text = "More in $colName",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onBackground,
                            modifier = Modifier.padding(horizontal = 32.dp, vertical = 8.dp),
                        )
                        LazyRow(
                            contentPadding = PaddingValues(horizontal = 32.dp),
                            horizontalArrangement = Arrangement.spacedBy(16.dp),
                        ) {
                            items(colItems, key = { it.id }) { colItem ->
                                val isCurrent = colItem.id == currentItem.id
                                Box(
                                    modifier = if (isCurrent) {
                                        Modifier
                                            .border(2.dp, MaterialTheme.colorScheme.primary, RoundedCornerShape(8.dp))
                                    } else {
                                        Modifier
                                    }
                                ) {
                                    MediaPosterCard(
                                        item = colItem,
                                        imageUrl = mediaRepository.getItemImageUrl(
                                            colItem.id,
                                            "Primary",
                                            300,
                                            colItem.imageTags?.get(org.jellyfin.sdk.model.api.ImageType.PRIMARY)
                                        ),
                                        onClick = { onItemClick(colItem.id) },
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // Cast & Crew
        val people = currentItem.people
        if (!people.isNullOrEmpty()) {
            item {
                Column(modifier = Modifier.padding(vertical = 12.dp)) {
                    Text(
                        text = "Cast & Crew",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onBackground,
                        modifier = Modifier.padding(horizontal = 32.dp, vertical = 8.dp),
                    )
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = 32.dp),
                        horizontalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        items(people.take(20)) { person ->
                            Column(
                                modifier = Modifier.width(100.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                            ) {
                                val personImgUrl = person.id?.let { pid ->
                                    mediaRepository.getItemImageUrl(pid, "Primary", 200, person.primaryImageTag)
                                }
                                Box(
                                    modifier = Modifier
                                        .size(80.dp)
                                        .clip(RoundedCornerShape(40.dp))
                                        .background(MaterialTheme.colorScheme.surfaceVariant),
                                ) {
                                    if (personImgUrl != null) {
                                        AsyncImage(
                                            model = personImgUrl,
                                            contentDescription = person.name,
                                            contentScale = ContentScale.Crop,
                                            modifier = Modifier.fillMaxSize(),
                                        )
                                    }
                                }
                                Spacer(Modifier.height(6.dp))
                                Text(
                                    text = person.name.orEmpty(),
                                    style = MaterialTheme.typography.bodySmall,
                                    fontWeight = FontWeight.Medium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    color = MaterialTheme.colorScheme.onSurface,
                                )
                                Text(
                                    text = person.role ?: person.type?.name.orEmpty(),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
            }
        }

        // TV Show: Season Picker & Episodes List
        if (currentItem.type == BaseItemKind.SERIES && seasons.isNotEmpty()) {
            item {
                Column(modifier = Modifier.padding(horizontal = 32.dp, vertical = 12.dp)) {
                    Text(
                        text = "Seasons",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onBackground,
                    )
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        seasons.forEach { season ->
                            FilterChip(
                                selected = selectedSeasonId == season.id,
                                onClick = { selectedSeasonId = season.id },
                                label = { Text(season.name.orEmpty()) },
                            )
                        }
                    }
                }
            }
        }

        // Episodes
        if (episodes.isNotEmpty()) {
            item {
                Text(
                    text = "Episodes",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onBackground,
                    modifier = Modifier.padding(horizontal = 32.dp, vertical = 8.dp),
                )
            }

            items(episodes) { ep ->
                ElevatedCard(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 32.dp, vertical = 6.dp)
                        .clickable { onItemClick(ep.id) },
                    colors = CardDefaults.elevatedCardColors(
                        containerColor = MaterialTheme.colorScheme.surfaceContainerHigh
                    ),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        // Episode thumbnail
                        val epThumbUrl = mediaRepository.getItemImageUrl(
                            ep.id,
                            "Primary",
                            300,
                            ep.imageTags?.get(org.jellyfin.sdk.model.api.ImageType.PRIMARY)
                        )
                        Box(
                            modifier = Modifier
                                .width(120.dp)
                                .height(68.dp)
                                .clip(RoundedCornerShape(6.dp))
                                .background(MaterialTheme.colorScheme.surfaceVariant)
                        ) {
                            AsyncImage(
                                model = epThumbUrl,
                                contentDescription = ep.name,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxSize(),
                            )
                        }

                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "${ep.indexNumber?.let { "$it. " }.orEmpty()}${ep.name.orEmpty()}",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onSurface,
                            )
                            if (!ep.overview.isNullOrBlank()) {
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    text = ep.overview.orEmpty(),
                                    style = MaterialTheme.typography.bodySmall,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }

                        IconButton(onClick = { onPlayClick(ep, ep.userData?.playbackPositionTicks ?: 0L, null) }) {
                            Icon(Icons.Default.PlayArrow, contentDescription = "Play", tint = MaterialTheme.colorScheme.primary)
                        }
                    }
                }
            }
        }
    }

    if (showIdentifyDialog && isAdmin) {
        IdentifyDialog(
            item = currentItem,
            mediaRepository = mediaRepository,
            onDismiss = { showIdentifyDialog = false },
            onApplied = {
                showIdentifyDialog = false
                refreshItem()
            },
        )
    }

    if (showEditImagesDialog && isAdmin) {
        EditImagesDialog(
            item = currentItem,
            mediaRepository = mediaRepository,
            onDismiss = { showEditImagesDialog = false },
            onImagesChanged = { refreshItem() },
        )
    }

    if (showMergeDialog && isAdmin) {
        val idsToMerge = listOf(currentItem.id.toString()) +
            mergeCandidates.map { it.id.toString() }
        AlertDialog(
            onDismissRequest = { showMergeDialog = false },
            title = { Text("Merge Duplicate Versions") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        "Combine these duplicate files into one item with multiple selectable versions?"
                    )
                    Text(
                        text = currentItem.name.orEmpty(),
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                    )
                    mergeCandidates.take(10).forEach { candidate ->
                        Text(
                            text = "• ${candidate.name.orEmpty()}" +
                                candidate.productionYear?.let { " ($it)" }.orEmpty(),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (mergeCandidates.size > 10) {
                        Text(
                            text = "…and ${mergeCandidates.size - 10} more",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        showMergeDialog = false
                        scope.launch {
                            actionMessage = "Merging versions…"
                            try {
                                mediaRepository.mergeVersions(idsToMerge)
                                actionMessage = "Merged ${idsToMerge.size} versions"
                                mergeCandidates = emptyList()
                                refreshItem()
                            } catch (e: Exception) {
                                actionMessage = "Merge failed: ${e.message}"
                            }
                        }
                    }
                ) {
                    Text("Merge ${idsToMerge.size} Versions")
                }
            },
            dismissButton = {
                TextButton(onClick = { showMergeDialog = false }) {
                    Text("Cancel")
                }
            },
        )
    }
}
