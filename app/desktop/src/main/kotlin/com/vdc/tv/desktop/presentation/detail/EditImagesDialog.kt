package com.vdc.tv.desktop.presentation.detail

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CloudDownload
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Image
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
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil3.compose.AsyncImage
import com.vdc.tv.desktop.data.DesktopMediaRepository
import com.vdc.tv.desktop.data.ItemImageInfo
import com.vdc.tv.desktop.data.RemoteImageInfo
import com.vdc.tv.desktop.presentation.theme.CinemaColors
import com.vdc.tv.desktop.util.Timber
import kotlinx.coroutines.launch
import org.jellyfin.sdk.model.api.BaseItemDto
import java.util.UUID

private data class ImageSlot(
    val type: String,
    val label: String,
    val previewWidth: Dp,
    val previewHeight: Dp,
)

private val IMAGE_SLOTS = listOf(
    ImageSlot("Primary", "Primary / Poster", 120.dp, 180.dp),
    ImageSlot("Thumb", "Thumb / Thumbnail", 180.dp, 101.dp),
    ImageSlot("Backdrop", "Backdrop", 180.dp, 101.dp),
    ImageSlot("Logo", "Logo", 180.dp, 70.dp),
    ImageSlot("Banner", "Banner", 180.dp, 60.dp),
    ImageSlot("Disc", "Disc", 120.dp, 120.dp),
)

private val PROVIDER_FILTERS = listOf("All", "TheMovieDb", "Fanart", "TheTVDB")

/** Friendly display name used in the picker header. */
private fun imageTypeDisplayName(imageType: String): String = when (imageType) {
    "Primary" -> "Poster"
    "Thumb" -> "Thumbnail"
    else -> imageType
}

/** Preview/grid metrics tailored to the selected image type so nothing gets cropped. */
private data class ImageCardLayout(
    val aspectRatio: Float,
    val minColumnSize: Dp,
    val fit: Boolean,
)

private fun imageCardLayout(imageType: String): ImageCardLayout = when (imageType) {
    "Primary" -> ImageCardLayout(2f / 3f, 150.dp, fit = true)
    "Disc" -> ImageCardLayout(1f, 170.dp, fit = true)
    "Thumb", "Backdrop" -> ImageCardLayout(16f / 9f, 220.dp, fit = false)
    "Banner", "Logo", "Art" -> ImageCardLayout(16f / 5f, 260.dp, fit = true)
    else -> ImageCardLayout(16f / 9f, 220.dp, fit = false)
}

/**
 * Admin "Edit Images" dialog. View 1 shows the current image slots; view 2 lets the admin
 * browse and download remote replacements that are stored permanently on the Jellyfin server.
 */
@Composable
fun EditImagesDialog(
    item: BaseItemDto,
    mediaRepository: DesktopMediaRepository,
    onDismiss: () -> Unit,
    onImagesChanged: () -> Unit,
) {
    val scope = rememberCoroutineScope()

    var currentImages by remember { mutableStateOf<List<ItemImageInfo>>(emptyList()) }
    var isLoadingCurrent by remember { mutableStateOf(true) }
    var currentError by remember { mutableStateOf<String?>(null) }
    var statusMessage by remember { mutableStateOf<String?>(null) }
    var busyMessage by remember { mutableStateOf<String?>(null) }

    var showPicker by remember { mutableStateOf(false) }
    var pickerType by remember { mutableStateOf("Primary") }

    fun loadCurrentImages() {
        scope.launch {
            isLoadingCurrent = true
            currentError = null
            try {
                currentImages = mediaRepository.getItemImages(item.id)
            } catch (e: Exception) {
                currentError = e.message ?: "Failed to load images."
            } finally {
                isLoadingCurrent = false
            }
        }
    }

    LaunchedEffect(item.id) {
        loadCurrentImages()
    }

    fun deleteImage(image: ItemImageInfo) {
        if (busyMessage != null) return
        scope.launch {
            busyMessage = "Deleting ${image.imageType}…"
            statusMessage = null
            try {
                mediaRepository.deleteItemImage(item.id, image.imageType, image.imageIndex)
                statusMessage = "${image.imageType} image deleted."
                loadCurrentImages()
                onImagesChanged()
            } catch (e: Exception) {
                Timber.e(e, "Failed to delete image ${image.imageType}[${image.imageIndex}]")
                statusMessage = "Delete failed: ${e.message}"
            } finally {
                busyMessage = null
            }
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            modifier = Modifier.width(940.dp).height(740.dp),
            shape = RoundedCornerShape(18.dp),
            color = CinemaColors.SlateElevated,
            border = BorderStroke(1.dp, CinemaColors.GlassBorder),
        ) {
            Column(modifier = Modifier.fillMaxSize().padding(24.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (showPicker) {
                        IconButton(onClick = { showPicker = false }) {
                            Icon(
                                Icons.Default.ArrowBack,
                                contentDescription = "Back",
                                tint = Color.White,
                            )
                        }
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = if (showPicker) {
                                "Choose ${imageTypeDisplayName(pickerType)} image"
                            } else {
                                "Edit Images"
                            },
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            color = Color.White,
                        )
                        Text(
                            text = if (showPicker) {
                                "Pick a remote image to download and store on the server."
                            } else {
                                "Manage the images for ${item.name.orEmpty()}."
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = Color.White.copy(alpha = 0.55f),
                        )
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Default.Close, contentDescription = "Close", tint = Color.White)
                    }
                }

                statusMessage?.let { message ->
                    Spacer(Modifier.height(8.dp))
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
                busyMessage?.let { message ->
                    Spacer(Modifier.height(8.dp))
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(16.dp),
                            strokeWidth = 2.dp,
                        )
                        Text(
                            text = message,
                            style = MaterialTheme.typography.bodySmall,
                            color = Color.White.copy(alpha = 0.7f),
                        )
                    }
                }

                Spacer(Modifier.height(16.dp))

                if (showPicker) {
                    RemoteImagePicker(
                        itemId = item.id,
                        initialType = pickerType,
                        mediaRepository = mediaRepository,
                        onTypeChanged = { pickerType = it },
                        onBack = { showPicker = false },
                        onDownloaded = { type ->
                            showPicker = false
                            statusMessage = "$type image downloaded and saved to the server."
                            loadCurrentImages()
                            onImagesChanged()
                        },
                    )
                } else {
                    when {
                        isLoadingCurrent -> Box(
                            modifier = Modifier.fillMaxSize(),
                            contentAlignment = Alignment.Center,
                        ) {
                            CircularProgressIndicator()
                        }

                        currentError != null -> Box(
                            modifier = Modifier.fillMaxSize(),
                            contentAlignment = Alignment.Center,
                        ) {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                Text(
                                    text = currentError.orEmpty(),
                                    color = MaterialTheme.colorScheme.error,
                                )
                                OutlinedButton(onClick = { loadCurrentImages() }) {
                                    Text("Retry")
                                }
                            }
                        }

                        else -> LazyVerticalGrid(
                            columns = GridCells.Adaptive(minSize = 240.dp),
                            modifier = Modifier.fillMaxSize(),
                            horizontalArrangement = Arrangement.spacedBy(16.dp),
                            verticalArrangement = Arrangement.spacedBy(16.dp),
                            contentPadding = PaddingValues(bottom = 16.dp),
                        ) {
                            items(IMAGE_SLOTS) { slot ->
                                val current = currentImages.firstOrNull {
                                    it.imageType.equals(slot.type, ignoreCase = true)
                                }
                                ImageSlotCard(
                                    slot = slot,
                                    current = current,
                                    imageUrl = current?.let { image ->
                                        mediaRepository.getItemImageUrl(
                                            itemId = item.id,
                                            imageType = slot.type,
                                            maxWidth = 400,
                                            tag = image.imageTag,
                                            imageIndex = image.imageIndex,
                                        )
                                    },
                                    enabled = busyMessage == null,
                                    onSearch = {
                                        pickerType = slot.type
                                        statusMessage = null
                                        showPicker = true
                                    },
                                    onDelete = { current?.let { deleteImage(it) } },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ImageSlotCard(
    slot: ImageSlot,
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
            .background(CinemaColors.Slate)
            .border(1.dp, CinemaColors.GlassBorder, shape)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(
            text = slot.label,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.Bold,
            color = Color.White,
        )

        Box(
            modifier = Modifier.fillMaxWidth(),
            contentAlignment = Alignment.Center,
        ) {
            Box(
                modifier = Modifier
                    .width(slot.previewWidth)
                    .height(slot.previewHeight)
                    .clip(RoundedCornerShape(8.dp))
                    .background(CinemaColors.Obsidian)
                    .border(1.dp, CinemaColors.GlassBorder, RoundedCornerShape(8.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.Default.Image,
                    contentDescription = null,
                    tint = Color.White.copy(alpha = 0.18f),
                    modifier = Modifier.size(32.dp),
                )
                if (!imageUrl.isNullOrBlank()) {
                    AsyncImage(
                        model = imageUrl,
                        contentDescription = slot.label,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            }
        }

        val dimensions = if (current?.width != null && current.height != null) {
            "${current.width} × ${current.height}"
        } else {
            "Not set"
        }
        Text(
            text = dimensions,
            style = MaterialTheme.typography.bodySmall,
            color = Color.White.copy(alpha = 0.55f),
        )

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedButton(
                onClick = onSearch,
                enabled = enabled,
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
            ) {
                Icon(Icons.Default.Search, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("Search")
            }
            if (current != null) {
                IconButton(onClick = onDelete, enabled = enabled) {
                    Icon(
                        Icons.Default.Delete,
                        contentDescription = "Delete image",
                        tint = MaterialTheme.colorScheme.error,
                    )
                }
            }
        }
    }
}

@Composable
private fun RemoteImagePicker(
    itemId: UUID,
    initialType: String,
    mediaRepository: DesktopMediaRepository,
    onTypeChanged: (String) -> Unit,
    onBack: () -> Unit,
    onDownloaded: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()

    var selectedType by remember { mutableStateOf(initialType) }
    var providerFilter by remember { mutableStateOf("All") }
    var includeAllLanguages by remember { mutableStateOf(false) }

    var remoteImages by remember { mutableStateOf<List<RemoteImageInfo>>(emptyList()) }
    var isLoading by remember { mutableStateOf(true) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var downloadingUrl by remember { mutableStateOf<String?>(null) }

    fun loadRemoteImages() {
        scope.launch {
            isLoading = true
            errorMessage = null
            try {
                remoteImages = mediaRepository.getRemoteImages(
                    itemId = itemId,
                    imageType = selectedType,
                    includeAllLanguages = includeAllLanguages,
                )
            } catch (e: Exception) {
                Timber.e(e, "Failed to load remote $selectedType images")
                errorMessage = e.message ?: "Failed to load remote images."
                remoteImages = emptyList()
            } finally {
                isLoading = false
            }
        }
    }

    LaunchedEffect(selectedType, includeAllLanguages) {
        loadRemoteImages()
    }

    val filteredImages = remoteImages.filter { image ->
        when (providerFilter) {
            "All" -> true
            "TheMovieDb" -> image.providerName?.contains("moviedb", ignoreCase = true) == true ||
                image.providerName?.contains("tmdb", ignoreCase = true) == true
            "Fanart" -> image.providerName?.contains("fanart", ignoreCase = true) == true
            "TheTVDB" -> image.providerName?.contains("tvdb", ignoreCase = true) == true
            else -> true
        }
    }

    // Preview metrics follow the selected image type so posters, discs and banners are not cropped.
    val cardLayout = imageCardLayout(selectedType)

    Column(modifier = Modifier.fillMaxSize()) {
        // Filter bar
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            FilterDropdown(
                label = "Type",
                value = selectedType,
                options = IMAGE_SLOTS.map { it.type },
                onSelect = {
                    selectedType = it
                    onTypeChanged(it)
                },
            )
            FilterDropdown(
                label = "Provider",
                value = providerFilter,
                options = PROVIDER_FILTERS,
                onSelect = { providerFilter = it },
            )

            Spacer(Modifier.weight(1f))

            Text(
                text = "All languages",
                style = MaterialTheme.typography.bodyMedium,
                color = Color.White.copy(alpha = 0.8f),
            )
            Switch(
                checked = includeAllLanguages,
                onCheckedChange = { includeAllLanguages = it },
            )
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

        when {
            isLoading -> Box(
                modifier = Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center,
            ) {
                CircularProgressIndicator()
            }

            filteredImages.isEmpty() -> Box(
                modifier = Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "No images found for this type.",
                    color = Color.White.copy(alpha = 0.5f),
                    style = MaterialTheme.typography.bodyMedium,
                )
            }

            else -> LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = cardLayout.minColumnSize),
                modifier = Modifier.fillMaxSize(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                contentPadding = PaddingValues(bottom = 16.dp),
            ) {
                itemsIndexed(
                    items = filteredImages,
                    key = { index, image -> "${image.providerName}-${image.url}-$index" },
                ) { _, image ->
                    RemoteImageCard(
                        image = image,
                        previewUrl = mediaRepository.resolveRemoteImageUrl(image.thumbnailUrl ?: image.url),
                        aspectRatio = cardLayout.aspectRatio,
                        fit = cardLayout.fit,
                        isDownloading = downloadingUrl == image.url,
                        enabled = downloadingUrl == null,
                        onDownload = {
                            val url = image.url ?: return@RemoteImageCard
                            scope.launch {
                                downloadingUrl = url
                                errorMessage = null
                                try {
                                    mediaRepository.downloadRemoteImage(
                                        itemId = itemId,
                                        imageType = selectedType,
                                        imageUrl = url,
                                        providerName = image.providerName,
                                    )
                                    onDownloaded(selectedType)
                                } catch (e: Exception) {
                                    Timber.e(e, "Failed to download remote image")
                                    errorMessage = e.message ?: "Download failed."
                                } finally {
                                    downloadingUrl = null
                                }
                            }
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun FilterDropdown(
    label: String,
    value: String,
    options: List<String>,
    onSelect: (String) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(onClick = { expanded = true }) {
            Text("$label: $value")
            Icon(Icons.Default.ArrowDropDown, contentDescription = null)
        }
        DropdownMenu(
            expanded = expanded,
            onDismissRequest = { expanded = false },
            modifier = Modifier.background(CinemaColors.SlateElevated),
        ) {
            options.forEach { option ->
                DropdownMenuItem(
                    text = { Text(option) },
                    onClick = {
                        expanded = false
                        onSelect(option)
                    },
                )
            }
        }
    }
}

@Composable
private fun RemoteImageCard(
    image: RemoteImageInfo,
    previewUrl: String?,
    aspectRatio: Float,
    fit: Boolean,
    isDownloading: Boolean,
    enabled: Boolean,
    onDownload: () -> Unit,
) {
    val shape = RoundedCornerShape(12.dp)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(CinemaColors.Slate)
            .border(1.dp, CinemaColors.GlassBorder, shape)
            .padding(8.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(aspectRatio)
                .clip(RoundedCornerShape(8.dp))
                .background(CinemaColors.Obsidian),
        ) {
            if (!previewUrl.isNullOrBlank()) {
                AsyncImage(
                    model = previewUrl,
                    contentDescription = image.providerLabel,
                    contentScale = if (fit) ContentScale.Fit else ContentScale.Crop,
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(if (fit) 6.dp else 0.dp),
                )
            }

            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(8.dp)
                    .size(36.dp)
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.6f))
                    .border(1.dp, Color.White.copy(alpha = 0.35f), CircleShape)
                    .clickable(enabled = enabled, onClick = onDownload),
                contentAlignment = Alignment.Center,
            ) {
                if (isDownloading) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(18.dp),
                        strokeWidth = 2.dp,
                        color = Color.White,
                    )
                } else {
                    Icon(
                        imageVector = Icons.Default.CloudDownload,
                        contentDescription = "Download image",
                        tint = Color.White,
                        modifier = Modifier.size(20.dp),
                    )
                }
            }
        }

        Text(
            text = image.providerLabel,
            style = MaterialTheme.typography.bodySmall,
            fontWeight = FontWeight.Bold,
            color = Color.White,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        val meta = buildList {
            add(image.resolutionLabel)
            image.language?.takeIf { it.isNotBlank() }?.let { add(it) }
        }.joinToString(" · ")
        Text(
            text = meta,
            style = MaterialTheme.typography.labelSmall,
            color = Color.White.copy(alpha = 0.55f),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
