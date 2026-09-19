package com.vdc.tv.core.presentation.downloader

import com.vdc.tv.models.FindroidItem
import java.util.UUID

sealed interface DownloaderAction {
    data class Download(val item: FindroidItem, val storageIndex: Int = 0) : DownloaderAction

    data class DeleteDownload(val item: FindroidItem) : DownloaderAction

    data class DeleteShow(val showId: UUID) : DownloaderAction

    data class DeleteSeason(val seasonId: UUID) : DownloaderAction

    data class CancelDownload(val item: FindroidItem) : DownloaderAction
}
