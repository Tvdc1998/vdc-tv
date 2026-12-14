package com.vdc.tv.film.presentation.manage

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import coil3.SingletonImageLoader
import com.vdc.tv.models.ItemImageInfo
import com.vdc.tv.models.RemoteImageInfo
import com.vdc.tv.models.RemoteMetadataResult
import com.vdc.tv.repository.JellyfinRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import java.util.UUID
import javax.inject.Inject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import timber.log.Timber

/** State of the "Identify" dialog: a remote metadata search for one item. */
data class IdentifyDialogState(
    val itemId: UUID,
    val itemType: String,
    val baseUrl: String,
    val title: String,
    val year: String,
    val tmdbId: String = "",
    val imdbId: String = "",
    val tvdbId: String = "",
    val replaceAllMetadata: Boolean = true,
    val replaceAllImages: Boolean = true,
    val results: List<RemoteMetadataResult> = emptyList(),
    val isSearching: Boolean = false,
    val hasSearched: Boolean = false,
    val applying: RemoteMetadataResult? = null,
    val error: String? = null,
    val applied: Boolean = false,
)

/** State of the "Edit Images" dialog: current artwork plus the remote image picker. */
data class EditImagesDialogState(
    val itemId: UUID,
    val itemName: String,
    val baseUrl: String,
    val accessToken: String?,
    val currentImages: List<ItemImageInfo> = emptyList(),
    val isLoadingCurrent: Boolean = true,
    val currentError: String? = null,
    val pickerOpen: Boolean = false,
    val pickerType: String = "Primary",
    val includeAllLanguages: Boolean = false,
    val remoteImages: List<RemoteImageInfo> = emptyList(),
    val isLoadingRemote: Boolean = false,
    val remoteError: String? = null,
    val downloadingImage: RemoteImageInfo? = null,
    val statusMessage: String? = null,
)

data class MediaManageState(
    val isAdministrator: Boolean = false,
    val identify: IdentifyDialogState? = null,
    val images: EditImagesDialogState? = null,
    /** Increases after every server-side change so detail screens can reload. */
    val dataVersion: Int = 0,
)

/**
 * Shared controller for the admin "Identify" and "Edit Images" features.
 *
 * The same Jellyfin endpoints are used by the Android TV and phone apps. Successful
 * changes clear the Coil memory and disk caches so updated artwork shows at once.
 */
@HiltViewModel
class MediaManageViewModel
@Inject
constructor(
    private val repository: JellyfinRepository,
    @ApplicationContext private val context: Context,
) : ViewModel() {
    private val _state = MutableStateFlow(MediaManageState())
    val state = _state.asStateFlow()

    private var adminLoaded = false

    fun refreshAdministrator() {
        if (adminLoaded) return
        adminLoaded = true
        viewModelScope.launch {
            val isAdmin = try {
                repository.isCurrentUserAdministrator()
            } catch (_: Exception) {
                false
            }
            _state.value = _state.value.copy(isAdministrator = isAdmin)
        }
    }

    // ---- Identify ----

    fun openIdentify(
        itemId: UUID,
        itemType: String,
        title: String,
        year: Int?,
        providerIds: Map<String, String> = emptyMap(),
    ) {
        _state.value = _state.value.copy(
            identify = IdentifyDialogState(
                itemId = itemId,
                itemType = itemType,
                baseUrl = repository.getBaseUrl().trimEnd('/'),
                title = title,
                year = year?.toString().orEmpty(),
                tmdbId = providerIds["Tmdb"].orEmpty(),
                imdbId = providerIds["Imdb"].orEmpty(),
                tvdbId = providerIds["Tvdb"].orEmpty(),
            )
        )
    }

    fun closeIdentify() {
        _state.value = _state.value.copy(identify = null)
    }

    private fun updateIdentify(transform: (IdentifyDialogState) -> IdentifyDialogState) {
        val current = _state.value.identify ?: return
        _state.value = _state.value.copy(identify = transform(current))
    }

    fun setIdentifyTitle(value: String) = updateIdentify {
        it.copy(title = value, error = null)
    }

    fun setIdentifyYear(value: String) = updateIdentify {
        it.copy(year = value.filter { char -> char.isDigit() }.take(4), error = null)
    }

    fun setIdentifyTmdbId(value: String) = updateIdentify {
        it.copy(tmdbId = value.filter { char -> char.isDigit() }, error = null)
    }

    fun setIdentifyImdbId(value: String) = updateIdentify {
        it.copy(imdbId = value.trim(), error = null)
    }

    fun setIdentifyTvdbId(value: String) = updateIdentify {
        it.copy(tvdbId = value.filter { char -> char.isDigit() }, error = null)
    }

    fun setReplaceAllMetadata(value: Boolean) = updateIdentify {
        it.copy(replaceAllMetadata = value)
    }

    fun setReplaceAllImages(value: Boolean) = updateIdentify { it.copy(replaceAllImages = value) }

    fun searchIdentify() {
        val dialog = _state.value.identify ?: return
        if (dialog.title.isBlank() || dialog.isSearching) return
        updateIdentify { it.copy(isSearching = true, error = null, results = emptyList()) }

        viewModelScope.launch {
            try {
                val ids = buildMap {
                    dialog.tmdbId.takeIf { it.isNotBlank() }?.let { put("Tmdb", it) }
                    dialog.imdbId.takeIf { it.isNotBlank() }?.let { put("Imdb", it) }
                    dialog.tvdbId.takeIf { it.isNotBlank() }?.let { put("Tvdb", it) }
                }
                Timber.i("Identify: searching '%s' (%s) for %s", dialog.title, dialog.itemType, dialog.itemId)
                val results = repository.searchRemoteMetadata(
                    itemId = dialog.itemId,
                    itemType = dialog.itemType,
                    name = dialog.title.trim(),
                    year = dialog.year.toIntOrNull(),
                    providerIds = ids,
                )
                Timber.i("Identify: %d result(s) for %s", results.size, dialog.itemId)
                updateIdentify {
                    it.copy(
                        results = results,
                        isSearching = false,
                        hasSearched = true,
                        error = if (results.isEmpty()) {
                            "No matches found. Try another title, year or provider ID."
                        } else {
                            null
                        },
                    )
                }
            } catch (e: Exception) {
                Timber.e(e, "Identify: search failed for %s", dialog.itemId)
                updateIdentify {
                    it.copy(isSearching = false, hasSearched = true, error = e.message ?: "Search failed.")
                }
            }
        }
    }

    fun applyIdentify(result: RemoteMetadataResult) {
        val dialog = _state.value.identify ?: return
        if (dialog.applying != null) return
        updateIdentify { it.copy(applying = result, error = null) }

        viewModelScope.launch {
            try {
                repository.applyRemoteMetadata(
                    itemId = dialog.itemId,
                    result = result,
                    replaceAllMetadata = dialog.replaceAllMetadata,
                    replaceAllImages = dialog.replaceAllImages,
                )
                Timber.i("Identify: applied %s to %s", result.providerLabel, dialog.itemId)
                clearImageCaches()
                updateIdentify { it.copy(applying = null, applied = true) }
                bumpDataVersion()
            } catch (e: Exception) {
                Timber.e(e, "Identify: apply failed for %s", dialog.itemId)
                updateIdentify {
                    it.copy(applying = null, error = e.message ?: "Failed to apply metadata.")
                }
            }
        }
    }

    // ---- Edit images ----

    fun openEditImages(itemId: UUID, itemName: String) {
        _state.value = _state.value.copy(
            images = EditImagesDialogState(
                itemId = itemId,
                itemName = itemName,
                baseUrl = repository.getBaseUrl().trimEnd('/'),
                accessToken = repository.getAccessToken(),
            )
        )
        loadCurrentImages()
    }

    fun closeEditImages() {
        _state.value = _state.value.copy(images = null)
    }

    private fun updateImages(transform: (EditImagesDialogState) -> EditImagesDialogState) {
        val current = _state.value.images ?: return
        _state.value = _state.value.copy(images = transform(current))
    }

    private fun loadCurrentImages() {
        val dialog = _state.value.images ?: return
        updateImages { it.copy(isLoadingCurrent = true, currentError = null) }
        viewModelScope.launch {
            try {
                val images = repository.getItemImages(dialog.itemId)
                Timber.i("EditImages: %d current image(s) for %s", images.size, dialog.itemId)
                updateImages {
                    it.copy(currentImages = images, isLoadingCurrent = false, currentError = null)
                }
            } catch (e: Exception) {
                Timber.e(e, "EditImages: loading current images failed for %s", dialog.itemId)
                updateImages {
                    it.copy(
                        isLoadingCurrent = false,
                        currentError = e.message ?: "Failed to load images.",
                    )
                }
            }
        }
    }

    fun retryCurrentImages() = loadCurrentImages()

    fun deleteCurrentImage(image: ItemImageInfo) {
        val dialog = _state.value.images ?: return
        if (dialog.downloadingImage != null) return
        updateImages { it.copy(statusMessage = "Deleting ${image.imageType}…") }
        viewModelScope.launch {
            try {
                repository.deleteItemImage(dialog.itemId, image.imageType, image.imageIndex)
                Timber.i("EditImages: deleted %s[%d] for %s", image.imageType, image.imageIndex, dialog.itemId)
                clearImageCaches()
                updateImages { it.copy(statusMessage = "${image.imageType} image deleted.") }
                loadCurrentImages()
                bumpDataVersion()
            } catch (e: Exception) {
                Timber.e(e, "EditImages: delete failed for %s", dialog.itemId)
                updateImages {
                    it.copy(statusMessage = "Delete failed: ${e.message ?: "unknown error"}")
                }
            }
        }
    }

    fun openImagePicker(imageType: String) {
        updateImages {
            it.copy(
                pickerOpen = true,
                pickerType = imageType,
                statusMessage = null,
                remoteImages = emptyList(),
                remoteError = null,
            )
        }
        loadRemoteImages()
    }

    fun closeImagePicker() = updateImages { it.copy(pickerOpen = false) }

    fun selectImageType(imageType: String) {
        val dialog = _state.value.images ?: return
        if (dialog.pickerType == imageType) return
        updateImages {
            it.copy(
                pickerType = imageType,
                remoteImages = emptyList(),
                remoteError = null,
                statusMessage = null,
            )
        }
        loadRemoteImages()
    }

    fun setIncludeAllLanguages(value: Boolean) {
        updateImages {
            it.copy(
                includeAllLanguages = value,
                remoteImages = emptyList(),
                remoteError = null,
            )
        }
        loadRemoteImages()
    }

    private fun loadRemoteImages() {
        val dialog = _state.value.images ?: return
        updateImages { it.copy(isLoadingRemote = true, remoteError = null) }
        viewModelScope.launch {
            try {
                val images = repository.getRemoteImages(
                    itemId = dialog.itemId,
                    imageType = dialog.pickerType,
                    includeAllLanguages = dialog.includeAllLanguages,
                )
                Timber.i(
                    "EditImages: %d remote %s image(s) for %s",
                    images.size,
                    dialog.pickerType,
                    dialog.itemId,
                )
                updateImages {
                    it.copy(
                        remoteImages = images,
                        isLoadingRemote = false,
                        remoteError = null,
                    )
                }
            } catch (e: Exception) {
                Timber.e(e, "EditImages: remote image search failed for %s", dialog.itemId)
                updateImages {
                    it.copy(
                        isLoadingRemote = false,
                        remoteError = e.message ?: "Failed to load remote images.",
                    )
                }
            }
        }
    }

    fun downloadRemoteImage(image: RemoteImageInfo) {
        val dialog = _state.value.images ?: return
        val url = image.url ?: return
        if (dialog.downloadingImage != null) return
        updateImages { it.copy(downloadingImage = image, statusMessage = null) }
        viewModelScope.launch {
            try {
                repository.downloadRemoteImage(
                    itemId = dialog.itemId,
                    imageType = dialog.pickerType,
                    imageUrl = url,
                    providerName = image.providerName,
                )
                Timber.i("EditImages: downloaded %s image for %s", dialog.pickerType, dialog.itemId)
                clearImageCaches()
                updateImages {
                    it.copy(
                        downloadingImage = null,
                        pickerOpen = false,
                        statusMessage = "${dialog.pickerType} image downloaded and saved to the server.",
                    )
                }
                loadCurrentImages()
                bumpDataVersion()
            } catch (e: Exception) {
                Timber.e(e, "EditImages: download failed for %s", dialog.itemId)
                updateImages {
                    it.copy(
                        downloadingImage = null,
                        remoteError = "Download failed: ${e.message ?: "unknown error"}",
                    )
                }
            }
        }
    }

    fun clearStatusMessage() = updateImages { it.copy(statusMessage = null, remoteError = null) }

    private fun bumpDataVersion() {
        _state.value = _state.value.copy(dataVersion = _state.value.dataVersion + 1)
    }

    private fun clearImageCaches() {
        runCatching {
            val loader = SingletonImageLoader.get(context)
            loader.memoryCache?.clear()
            loader.diskCache?.clear()
        }
    }
}
