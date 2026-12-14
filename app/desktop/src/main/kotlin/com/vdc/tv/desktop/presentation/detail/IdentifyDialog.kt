package com.vdc.tv.desktop.presentation.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil3.compose.AsyncImage
import com.vdc.tv.desktop.data.DesktopMediaRepository
import com.vdc.tv.desktop.data.RemoteMetadataResult
import com.vdc.tv.desktop.presentation.theme.CinemaColors
import com.vdc.tv.desktop.util.Timber
import kotlinx.coroutines.launch
import org.jellyfin.sdk.model.api.BaseItemDto

/**
 * "Identify" dialog: search Jellyfin's enabled remote metadata providers and apply a match.
 * Admin-only; the caller is responsible for gating visibility.
 */
@Composable
fun IdentifyDialog(
    item: BaseItemDto,
    mediaRepository: DesktopMediaRepository,
    onDismiss: () -> Unit,
    onApplied: () -> Unit,
) {
    val scope = rememberCoroutineScope()

    var title by remember(item.id) { mutableStateOf(item.name.orEmpty()) }
    var year by remember(item.id) { mutableStateOf(item.productionYear?.toString().orEmpty()) }
    var tmdb by remember(item.id) { mutableStateOf(item.providerIds?.get("Tmdb").orEmpty()) }
    var tvdb by remember(item.id) { mutableStateOf(item.providerIds?.get("Tvdb").orEmpty()) }
    var imdb by remember(item.id) { mutableStateOf(item.providerIds?.get("Imdb").orEmpty()) }
    var showExternalIds by remember { mutableStateOf(false) }
    var replaceImages by remember { mutableStateOf(true) }

    var results by remember { mutableStateOf<List<RemoteMetadataResult>>(emptyList()) }
    var isSearching by remember { mutableStateOf(false) }
    var hasSearched by remember { mutableStateOf(false) }
    var applyingResult by remember { mutableStateOf<RemoteMetadataResult?>(null) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    fun search() {
        if (title.isBlank()) {
            errorMessage = "Enter a title to search."
            return
        }
        scope.launch {
            isSearching = true
            errorMessage = null
            results = emptyList()
            try {
                val providerIds = buildMap {
                    if (tmdb.isNotBlank()) put("Tmdb", tmdb.trim())
                    if (tvdb.isNotBlank()) put("Tvdb", tvdb.trim())
                    if (imdb.isNotBlank()) put("Imdb", imdb.trim())
                }
                results = mediaRepository.searchRemoteMetadata(
                    itemType = item.type.name,
                    name = title.trim(),
                    year = year.trim().toIntOrNull(),
                    providerIds = providerIds,
                )
                hasSearched = true
                if (results.isEmpty()) {
                    errorMessage = "No matches found. Try a different title, year or provider ID."
                }
            } catch (e: Exception) {
                Timber.e(e, "Identify search failed for ${item.id}")
                errorMessage = e.message ?: "Search failed."
            } finally {
                isSearching = false
            }
        }
    }

    fun apply(result: RemoteMetadataResult) {
        if (applyingResult != null) return
        scope.launch {
            applyingResult = result
            errorMessage = null
            try {
                mediaRepository.applyRemoteMetadata(
                    itemId = item.id.toString(),
                    result = result,
                    replaceAllImages = replaceImages,
                )
                onApplied()
            } catch (e: Exception) {
                Timber.e(e, "Identify apply failed for ${item.id}")
                errorMessage = e.message ?: "Failed to apply metadata."
                applyingResult = null
            }
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            modifier = Modifier
                .width(780.dp)
                .height(660.dp),
            shape = RoundedCornerShape(18.dp),
            color = CinemaColors.SlateElevated,
            border = androidx.compose.foundation.BorderStroke(1.dp, CinemaColors.GlassBorder),
        ) {
            Column(modifier = Modifier.fillMaxSize().padding(24.dp)) {
                // Header
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = Icons.Default.Search,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary,
                    )
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Identify",
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            color = Color.White,
                        )
                        Text(
                            text = "Search remote metadata providers and apply a match.",
                            style = MaterialTheme.typography.bodySmall,
                            color = Color.White.copy(alpha = 0.55f),
                        )
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Default.Close, contentDescription = "Close", tint = Color.White)
                    }
                }

                Spacer(Modifier.height(18.dp))

                // Search fields
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedTextField(
                        value = title,
                        onValueChange = {
                            title = it
                            errorMessage = null
                        },
                        label = { Text("Title") },
                        singleLine = true,
                        enabled = !isSearching && applyingResult == null,
                        modifier = Modifier.weight(1f),
                    )
                    OutlinedTextField(
                        value = year,
                        onValueChange = { value ->
                            year = value.filter { it.isDigit() }.take(4)
                            errorMessage = null
                        },
                        label = { Text("Year") },
                        singleLine = true,
                        enabled = !isSearching && applyingResult == null,
                        modifier = Modifier.width(110.dp),
                    )
                }

                // Collapsible external IDs
                TextButton(
                    onClick = { showExternalIds = !showExternalIds },
                    contentPadding = PaddingValues(horizontal = 4.dp, vertical = 4.dp),
                ) {
                    Icon(
                        imageVector = if (showExternalIds) {
                            Icons.Default.KeyboardArrowUp
                        } else {
                            Icons.Default.KeyboardArrowDown
                        },
                        contentDescription = null,
                        tint = Color.White.copy(alpha = 0.7f),
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(
                        text = "External IDs",
                        color = Color.White.copy(alpha = 0.7f),
                        style = MaterialTheme.typography.labelLarge,
                    )
                }

                if (showExternalIds) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        OutlinedTextField(
                            value = tmdb,
                            onValueChange = { tmdb = it.filter { c -> c.isDigit() } },
                            label = { Text("TMDB ID") },
                            singleLine = true,
                            enabled = !isSearching && applyingResult == null,
                            modifier = Modifier.weight(1f),
                        )
                        OutlinedTextField(
                            value = tvdb,
                            onValueChange = { tvdb = it.filter { c -> c.isDigit() } },
                            label = { Text("TVDB ID") },
                            singleLine = true,
                            enabled = !isSearching && applyingResult == null,
                            modifier = Modifier.weight(1f),
                        )
                        OutlinedTextField(
                            value = imdb,
                            onValueChange = { imdb = it.trim() },
                            label = { Text("IMDb ID") },
                            singleLine = true,
                            enabled = !isSearching && applyingResult == null,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }

                Spacer(Modifier.height(12.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    Button(
                        onClick = { search() },
                        enabled = !isSearching && applyingResult == null && title.isNotBlank(),
                    ) {
                        if (isSearching) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp,
                                color = MaterialTheme.colorScheme.onPrimary,
                            )
                            Spacer(Modifier.width(8.dp))
                            Text("Searching…")
                        } else {
                            Icon(Icons.Default.Search, contentDescription = null)
                            Spacer(Modifier.width(8.dp))
                            Text("Search")
                        }
                    }

                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.clickable {
                            if (!isSearching && applyingResult == null) replaceImages = !replaceImages
                        },
                    ) {
                        Checkbox(
                            checked = replaceImages,
                            onCheckedChange = { replaceImages = it },
                            enabled = !isSearching && applyingResult == null,
                        )
                        Text(
                            text = "Replace existing images",
                            style = MaterialTheme.typography.bodyMedium,
                            color = Color.White.copy(alpha = 0.85f),
                        )
                    }
                }

                if (errorMessage != null) {
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = errorMessage.orEmpty(),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }

                Spacer(Modifier.height(12.dp))
                HorizontalDivider(color = Color.White.copy(alpha = 0.08f))
                Spacer(Modifier.height(8.dp))

                // Results
                when {
                    isSearching && results.isEmpty() -> Box(
                        modifier = Modifier.fillMaxWidth().weight(1f),
                        contentAlignment = Alignment.Center,
                    ) {
                        CircularProgressIndicator()
                    }

                    results.isNotEmpty() -> LazyColumn(
                        modifier = Modifier.fillMaxWidth().weight(1f),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        itemsIndexed(
                            items = results,
                            key = { index, result ->
                                "${result.providerLabel}-${result.providerIds}-${result.name}-$index"
                            },
                        ) { _, result ->
                            IdentifyResultRow(
                                result = result,
                                imageUrl = mediaRepository.resolveRemoteImageUrl(result.imageUrl),
                                isApplying = applyingResult === result,
                                enabled = applyingResult == null,
                                onClick = { apply(result) },
                            )
                        }
                    }

                    hasSearched -> Box(
                        modifier = Modifier.fillMaxWidth().weight(1f),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "No matches found.",
                            color = Color.White.copy(alpha = 0.55f),
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    }

                    else -> Box(
                        modifier = Modifier.fillMaxWidth().weight(1f),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "Enter a title and press Search to find matches.",
                            color = Color.White.copy(alpha = 0.45f),
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun IdentifyResultRow(
    result: RemoteMetadataResult,
    imageUrl: String?,
    isApplying: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(CinemaColors.Slate)
            .border(1.dp, CinemaColors.GlassBorder, RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, onClick = onClick)
            .padding(10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .width(64.dp)
                .height(96.dp)
                .clip(RoundedCornerShape(7.dp))
                .background(CinemaColors.Obsidian),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Icons.Default.Movie,
                contentDescription = null,
                tint = Color.White.copy(alpha = 0.18f),
                modifier = Modifier.size(28.dp),
            )
            if (!imageUrl.isNullOrBlank()) {
                AsyncImage(
                    model = imageUrl,
                    contentDescription = result.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }

        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = result.name.ifBlank { "Untitled" },
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    color = Color.White,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                result.productionYear?.let { yearValue ->
                    Text(
                        text = yearValue.toString(),
                        style = MaterialTheme.typography.bodySmall,
                        color = Color.White.copy(alpha = 0.6f),
                    )
                }
                Surface(
                    shape = CircleShape,
                    color = MaterialTheme.colorScheme.primary.copy(alpha = 0.18f),
                ) {
                    Text(
                        text = result.providerLabel,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
            if (!result.overview.isNullOrBlank()) {
                Text(
                    text = result.overview.orEmpty(),
                    style = MaterialTheme.typography.bodySmall,
                    color = Color.White.copy(alpha = 0.6f),
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }

        if (isApplying) {
            CircularProgressIndicator(modifier = Modifier.size(22.dp), strokeWidth = 2.dp)
        }
    }
}
