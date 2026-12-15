package com.vdc.tv.desktop.util

import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.annotation.ExperimentalCoilApi
import coil3.disk.DiskCache
import coil3.network.cachecontrol.CacheControlCacheStrategy
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.CachePolicy
import coil3.request.crossfade
import com.vdc.tv.desktop.data.DesktopAppPreferences
import java.io.File
import okio.Path.Companion.toOkioPath

/**
 * Coil image loader for the desktop app.
 *
 * Without this the app only keeps images in memory, so every poster, backdrop and avatar was
 * downloaded again on each start. The disk cache keeps them on the local disk between runs, which
 * makes Home, Media and detail screens open faster.
 *
 * The cache lives in `~/.vdc-tv/cache/image_cache` and uses the size and on/off setting from the
 * user preferences (Settings -> Cache).
 */
class DesktopImageLoader(
    private val cacheDir: File,
    private val enabled: Boolean,
    private val maxSizeBytes: Long,
) : SingletonImageLoader.Factory {

    @OptIn(ExperimentalCoilApi::class)
    override fun newImageLoader(context: PlatformContext): ImageLoader {
        return ImageLoader.Builder(context)
            .components {
                add(OkHttpNetworkFetcherFactory(cacheStrategy = { CacheControlCacheStrategy() }))
            }
            .diskCachePolicy(if (enabled) CachePolicy.ENABLED else CachePolicy.DISABLED)
            .diskCache {
                DiskCache.Builder()
                    .directory(cacheDir.toOkioPath())
                    .maxSizeBytes(maxSizeBytes)
                    .build()
            }
            .crossfade(true)
            .build()
    }

    companion object {
        @Volatile
        private var installed = false

        /** Registers the loader as Coil's singleton loader. Safe to call more than once. */
        fun install(preferences: DesktopAppPreferences) {
            if (installed) return
            installed = true

            val cacheDir = File(File(System.getProperty("user.home"), ".vdc-tv/cache"), "image_cache")
            val maxSizeMb = preferences.imageCacheSize.coerceAtLeast(1)
            val loader = DesktopImageLoader(
                cacheDir = cacheDir,
                enabled = preferences.imageCache,
                maxSizeBytes = maxSizeMb * 1024L * 1024L,
            )
            SingletonImageLoader.setSafe(loader)
            Timber.i(
                "Image cache ${if (loader.enabled) "enabled" else "disabled"} " +
                    "($maxSizeMb MB) at ${cacheDir.absolutePath}"
            )
        }
    }
}
