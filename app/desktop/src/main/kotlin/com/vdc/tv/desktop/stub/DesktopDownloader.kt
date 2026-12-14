package com.vdc.tv.desktop.stub

import com.vdc.tv.desktop.util.Timber
import java.util.UUID

/**
 * Stub for Android DownloadManager + WorkManager based Downloader.
 *
 * On desktop, downloads would use OkHttp/Ktor with coroutines directly.
 * This stub provides the interface so the rest of the app compiles.
 *
 * TODO: Implement actual HTTP downloads with progress tracking using
 *       OkHttp streaming response body or Ktor client.
 */
class DesktopDownloader {

    data class DownloadTask(
        val id: Long,
        val itemId: UUID,
        val url: String,
        val destinationPath: String,
        val progress: Int = 0,
        val status: DownloadStatus = DownloadStatus.PENDING,
    )

    enum class DownloadStatus {
        PENDING,
        RUNNING,
        PAUSED,
        SUCCESSFUL,
        FAILED,
    }

    private val activeTasks = mutableMapOf<Long, DownloadTask>()
    private var nextId = 1L

    /**
     * Stub: would start an HTTP download using OkHttp/Ktor.
     */
    fun downloadItem(
        itemId: UUID,
        url: String,
        destinationPath: String,
    ): Long {
        val id = nextId++
        activeTasks[id] = DownloadTask(
            id = id,
            itemId = itemId,
            url = url,
            destinationPath = destinationPath,
        )
        Timber.i("Desktop download stub: queued download #$id for $url")
        // TODO: Launch coroutine with OkHttp streaming download
        return id
    }

    /**
     * Stub: would cancel an active download.
     */
    fun cancelDownload(downloadId: Long) {
        activeTasks.remove(downloadId)
        Timber.i("Desktop download stub: cancelled download #$downloadId")
    }

    /**
     * Stub: returns current progress.
     */
    fun getProgress(downloadId: Long?): Pair<Int, Int> {
        if (downloadId == null) return Pair(-1, -1)
        val task = activeTasks[downloadId] ?: return Pair(-1, -1)
        return when (task.status) {
            DownloadStatus.SUCCESSFUL -> Pair(1, 100) // STATUS_SUCCESSFUL = 8 on Android
            DownloadStatus.RUNNING -> Pair(2, task.progress) // STATUS_RUNNING = 2
            DownloadStatus.FAILED -> Pair(16, -1) // STATUS_FAILED = 16
            else -> Pair(1, 0) // STATUS_PENDING = 1
        }
    }

    /**
     * Stub: would delete downloaded files.
     */
    fun deleteItem(itemId: UUID) {
        activeTasks.entries.removeAll { it.value.itemId == itemId }
        Timber.i("Desktop download stub: deleted files for $itemId")
    }
}
