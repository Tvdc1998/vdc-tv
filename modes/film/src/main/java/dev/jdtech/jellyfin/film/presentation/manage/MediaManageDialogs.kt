package com.vdc.tv.film.presentation.manage

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import com.vdc.tv.models.ItemImageInfo
import com.vdc.tv.models.RemoteImageInfo
import com.vdc.tv.models.RemoteMetadataResult

/** Image slots offered by the "Edit Images" dialog, in display order. */
private val IMAGE_SLOTS = listOf(
    "Primary" to "Primary / Poster",
    "Thumb" to "Thumb / Thumbnail",
    "Backdrop" to "Backdrop",
    "Banner" to "Banner",
    "Logo" to "Logo",
    "Art" to "Art",
    "Disc" to "Disc",
)

private fun resolveRemoteUrl(baseUrl: String, url: String?): String? {
    if (url.isNullOrBlank()) return null
    return if (url.startsWith("http://") || url.startsWith("https://")) {
        url
    } else {
        "$baseUrl/${url.trimStart('/')}"
    }
}

/**
 * "Identify" dialog. Searches the metadata providers enabled on the Jellyfin server and
 * applies the chosen match to the item, so the change is stored on the server.
 */
@Composable
fun IdentifyDialog(
    state: IdentifyDialogState,
    onDismiss: () -> Unit,
    onTitleChange: (String) -> Unit,
    onYearChange: (String) -> Unit,
    onTmdbIdChange: (String) -> Unit,
    onImdbIdChange: (String) -> Unit,
    onTvdbIdChange: (String) -> Unit,
    onReplaceAllMetadataChange: (Boolean) -> Unit,
    onReplaceAllImagesChange: (Boolean) -> Unit,
    onSearch: () -> Unit,
    onApply: (RemoteMetadataResult) -> Unit,
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            modifier = Modifier.fillMaxWidth(0.94f).widthIn(max = 760.dp).heightIn(max = 640.dp),
            shape = RoundedCornerShape(20.dp),
            color = MaterialTheme.colorScheme.surface,
        ) {
            Column(modifier = Modifier.fillMaxWidth().padding(20.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Identify",
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                        )
                        Text(
                            text = "Search remote metadata providers and apply a match.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    TextButton(onClick = onDismiss) { Text("Close") }
                }

                Spacer(Modifier.height(10.dp))

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = state.title,
                        onValueChange = onTitleChange,
                        label = { Text("Title") },
                        singleLine = true,
                        enabled = !state.isSearching && state.applying == null,
                        modifier = Modifier.weight(1f),
                    )
                    OutlinedTextField(
                        value = state.year,
                        onValueChange = onYearChange,
                        label = { Text("Year") },
                        singleLine = true,
                        enabled = !state.isSearching && state.applying == null,
                        modifier = Modifier.width(100.dp),
                    )
                }

                Spacer(Modifier.height(8.dp))

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = state.tmdbId,
                        onValueChange = onTmdbIdChange,
                        label = { Text("TMDB ID") },
                        singleLine = true,
                        enabled = !state.isSearching && state.applying == null,
                        modifier = Modifier.weight(1f),
                    )
                    OutlinedTextField(
                        value = state.tvdbId,
                        onValueChange = onTvdbIdChange,
                        label = { Text("TVDB ID") },
                        singleLine = true,
                        enabled = !state.isSearching && state.applying == null,
                        modifier = Modifier.weight(1f),
                    )
                    OutlinedTextField(
                        value = state.imdbId,
                        onValueChange = onImdbIdChange,
                        label = { Text("IMDb ID") },
                        singleLine = true,
                        enabled = !state.isSearching && state.applying == null,
                        modifier = Modifier.weight(1f),
                    )
                }

                Spacer(Modifier.height(6.dp))

                Button(
                    onClick = onSearch,
                    enabled = !state.isSearching && state.applying == null && state.title.isNotBlank(),
                ) {
                    if (state.isSearching) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                            color = MaterialTheme.colorScheme.onPrimary,
                        )
                        Spacer(Modifier.width(8.dp))
                        Text("Searching…")
                    } else {
                        Text("Search")
                    }
                }

                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(
                            checked = state.replaceAllMetadata,
                            onCheckedChange = onReplaceAllMetadataChange,
                            enabled = !state.isSearching && state.applying == null,
                        )
                        Text("Replace metadata", style = MaterialTheme.typography.bodySmall)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(
                            checked = state.replaceAllImages,
                            onCheckedChange = onReplaceAllImagesChange,
                            enabled = !state.isSearching && state.applying == null,
                        )
                        Text("Replace images", style = MaterialTheme.typography.bodySmall)
                    }
                }

                if (state.applied) {
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = "Metadata applied. The item is updated on the server.",
                        color = MaterialTheme.colorScheme.primary,
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = FontWeight.Bold,
                    )
                }

                state.error?.let { message ->
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = message,
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }

                Spacer(Modifier.height(6.dp))

                Box(modifier = Modifier.fillMaxWidth().weight(1f, fill = false)) {
                    when {
                        state.isSearching && state.results.isEmpty() -> Box(
                            modifier = Modifier.fillMaxWidth().height(160.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            CircularProgressIndicator()
                        }

                        state.results.isNotEmpty() -> LazyColumn(
                            modifier = Modifier.fillMaxWidth(),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                            contentPadding = PaddingValues(vertical = 2.dp),
                        ) {
                            items(state.results, key = { result ->
                                "${result.providerLabel}|${result.providerIds}|${result.name}"
                            }) { result ->
                                IdentifyResultRow(
                                    result = result,
                                    baseUrl = state.baseUrl,
                                    isApplying = state.applying === result,
                                    enabled = state.applying == null,
                                    onClick = { onApply(result) },
                                )
                            }
                        }

                        state.hasSearched && state.error == null -> Box(
                            modifier = Modifier.fillMaxWidth().height(120.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text("No matches found.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }

                        else -> Box(
                            modifier = Modifier.fillMaxWidth().height(120.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = "Enter a title and press Search.",
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun IdentifyResultRow(
    result: RemoteMetadataResult,
    baseUrl: String,
    isApplying: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(10.dp)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f))
            .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.3f), shape)
            .clickable(enabled = enabled, onClick = onClick)
            .focusable(enabled)
            .padding(10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AsyncImage(
            model = resolveRemoteUrl(baseUrl, result.imageUrl),
            contentDescription = result.name,
            contentScale = ContentScale.Crop,
            modifier = Modifier.width(56.dp).height(84.dp).clip(RoundedCornerShape(6.dp))
                .background(MaterialTheme.colorScheme.surface),
        )
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = result.name.ifBlank { "Untitled" },
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                result.productionYear?.let { year ->
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = year.toString(),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Spacer(Modifier.width(8.dp))
                Text(
                    text = result.providerLabel,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.primary,
                    fontWeight = FontWeight.Bold,
                )
            }
            result.overview?.takeIf { it.isNotBlank() }?.let { overview ->
                Text(
                    text = overview,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (isApplying) {
            CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
        }
    }
}

/**
 * "Edit Images" dialog. Lists the item's current images per type and lets an admin delete
 * them or find and download artwork from the server's remote image providers.
 */
@Composable
fun EditImagesDialog(
    state: EditImagesDialogState,
    onDismiss: () -> Unit,
    onRetryCurrent: () -> Unit,
    onDeleteImage: (ItemImageInfo) -> Unit,
    onOpenPicker: (String) -> Unit,
    onClosePicker: () -> Unit,
    onSelectType: (String) -> Unit,
    onIncludeAllLanguagesChange: (Boolean) -> Unit,
    onDownload: (RemoteImageInfo) -> Unit,
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            modifier = Modifier.fillMaxWidth(0.94f).widthIn(max = 900.dp).heightIn(max = 680.dp),
            shape = RoundedCornerShape(20.dp),
            color = MaterialTheme.colorScheme.surface,
        ) {
            Column(modifier = Modifier.fillMaxSize().padding(20.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = if (state.pickerOpen) {
                                "Choose ${state.pickerType} image"
                            } else {
                                "Edit Images"
                            },
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                        )
                        Text(
                            text = if (state.pickerOpen) {
                                "Pick a remote image to store on the Jellyfin server."
                            } else {
                                "Manage the images for ${state.itemName}."
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (state.pickerOpen) {
                        TextButton(onClick = onClosePicker) { Text("Back") }
                    }
                    TextButton(onClick = onDismiss) { Text("Close") }
                }

                state.statusMessage?.let { message ->
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = message,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (message.contains("failed", ignoreCase = true)) {
                            MaterialTheme.colorScheme.error
                        } else {
                            MaterialTheme.colorScheme.primary
                        },
                    )
                }

                Spacer(Modifier.height(10.dp))

                if (state.pickerOpen) {
                    RemoteImagePicker(state = state, onSelectType = onSelectType,
                        onIncludeAllLanguagesChange = onIncludeAllLanguagesChange,
                        onDownload = onDownload)
                } else {
                    when {
                        state.isLoadingCurrent -> Box(
                            modifier = Modifier.fillMaxSize(),
                            contentAlignment = Alignment.Center,
                        ) { CircularProgressIndicator() }

                        state.currentError != null -> Box(
                            modifier = Modifier.fillMaxSize(),
                            contentAlignment = Alignment.Center,
                        ) {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Text(
                                    text = state.currentError,
                                    color = MaterialTheme.colorScheme.error,
                                    style = MaterialTheme.typography.bodySmall,
                                )
                                Button(onClick = onRetryCurrent) { Text("Retry") }
                            }
                        }

                        else -> LazyVerticalGrid(
                            columns = GridCells.Adaptive(minSize = 200.dp),
                            modifier = Modifier.fillMaxSize(),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp),
                            contentPadding = PaddingValues(bottom = 12.dp),
                        ) {
                            items(IMAGE_SLOTS, key = { it.first }) { (type, label) ->
                                val current = state.currentImages.firstOrNull {
                                    it.imageType.equals(type, ignoreCase = true)
                                }
                                ImageSlotCard(
                                    type = type,
                                    label = label,
                                    current = current,
                                    imageUrl = current?.let { image ->
                                        buildImageUrl(state, type, image)
                                    },
                                    enabled = state.downloadingImage == null,
                                    onSearch = { onOpenPicker(type) },
                                    onDelete = { current?.let(onDeleteImage) },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

private fun buildImageUrl(
    state: EditImagesDialogState,
    imageType: String,
    image: ItemImageInfo,
): String {
    val indexSegment = if (image.imageIndex > 0) "/${image.imageIndex}" else ""
    val tagParam = image.imageTag?.let { "&tag=$it" }.orEmpty()
    val tokenParam = state.accessToken?.let { "&ApiKey=$it" }.orEmpty()
    return "${state.baseUrl}/Items/${state.itemId}/Images/$imageType$indexSegment" +
        "?maxWidth=400$tagParam$tokenParam"
}

@Composable
private fun ImageSlotCard(
    type: String,
    label: String,
    current: ItemImageInfo?,
    imageUrl: String?,
    enabled: Boolean,
    onSearch: () -> Unit,
    onDelete: () -> Unit,
) {
    val shape = RoundedCornerShape(12.dp)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f))
            .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.3f), shape)
            .padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
        Box(
            modifier = Modifier.fillMaxWidth().height(110.dp).clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.surface),
            contentAlignment = Alignment.Center,
        ) {
            if (imageUrl != null) {
                AsyncImage(
                    model = imageUrl,
                    contentDescription = label,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                Text(
                    text = "No image",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        Text(
            text = current?.resolutionLabel ?: "Not set",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            TextButton(onClick = onSearch, enabled = enabled) { Text("Search") }
            if (current != null) {
                TextButton(onClick = onDelete, enabled = enabled) {
                    Text("Delete", color = MaterialTheme.colorScheme.error)
                }
            }
        }
    }
}

@Composable
private fun RemoteImagePicker(
    state: EditImagesDialogState,
    onSelectType: (String) -> Unit,
    onIncludeAllLanguagesChange: (Boolean) -> Unit,
    onDownload: (RemoteImageInfo) -> Unit,
) {
    Column(modifier = Modifier.fillMaxSize()) {
        androidx.compose.foundation.lazy.LazyRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            contentPadding = PaddingValues(vertical = 2.dp),
        ) {
            items(IMAGE_SLOTS) { (type, label) ->
                FilterChip(
                    selected = state.pickerType == type,
                    onClick = { onSelectType(type) },
                    label = { Text(label) },
                )
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = "All languages",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Switch(
                checked = state.includeAllLanguages,
                onCheckedChange = onIncludeAllLanguagesChange,
            )
        }

        state.remoteError?.let { message ->
            Text(
                text = message,
                color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodySmall,
            )
        }

        when {
            state.isLoadingRemote -> Box(
                modifier = Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center,
            ) { CircularProgressIndicator() }

            state.remoteImages.isEmpty() -> Box(
                modifier = Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "No remote images found for this type.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                )
            }

            else -> {
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = 160.dp),
                    modifier = Modifier.fillMaxSize(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    contentPadding = PaddingValues(bottom = 12.dp),
                ) {
                    items(state.remoteImages, key = { image ->
                        "${image.providerName}|${image.url}|${image.width}x${image.height}"
                    }) { image ->
                        RemoteImageCard(
                            image = image,
                            baseUrl = state.baseUrl,
                            isDownloading = state.downloadingImage === image,
                            enabled = state.downloadingImage == null,
                            onClick = { onDownload(image) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun RemoteImageCard(
    image: RemoteImageInfo,
    baseUrl: String,
    isDownloading: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(10.dp)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f))
            .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.3f), shape)
            .clickable(enabled = enabled, onClick = onClick)
            .focusable(enabled)
            .padding(8.dp),
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Box(
            modifier = Modifier.fillMaxWidth().height(120.dp).clip(RoundedCornerShape(6.dp))
                .background(MaterialTheme.colorScheme.surface),
            contentAlignment = Alignment.Center,
        ) {
            AsyncImage(
                model = resolveRemoteUrl(baseUrl, image.thumbnailUrl ?: image.url),
                contentDescription = image.providerLabel,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
            if (isDownloading) {
                CircularProgressIndicator(modifier = Modifier.size(24.dp), strokeWidth = 2.dp)
            }
        }
        Text(image.providerLabel, style = MaterialTheme.typography.labelMedium, maxLines = 1,
            overflow = TextOverflow.Ellipsis)
        Text(
            text = image.resolutionLabel,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        image.language?.takeIf { it.isNotBlank() }?.let { language ->
            Text(
                text = language,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** Small admin action row used on detail screens. */
@Composable
fun MediaManageButtons(
    showIdentify: Boolean,
    onIdentify: () -> Unit,
    onEditImages: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(modifier = modifier, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (showIdentify) {
            Button(onClick = onIdentify, contentPadding = PaddingValues(horizontal = 14.dp)) {
                Text("Identify")
            }
        }
        Button(onClick = onEditImages, contentPadding = PaddingValues(horizontal = 14.dp)) {
            Text("Edit Images")
        }
    }
}
