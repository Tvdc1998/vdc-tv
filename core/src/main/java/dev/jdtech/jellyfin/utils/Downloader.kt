package com.vdc.tv.utils

import com.vdc.tv.models.FindroidItem
import com.vdc.tv.models.FindroidSource
import com.vdc.tv.models.UiText
import java.util.UUID

interface Downloader {
    suspend fun downloadItem(
        item: FindroidItem,
        sourceId: String,
        storageIndex: Int = 0,
    ): Pair<Long, UiText?>

    suspend fun cancelDownload(item: FindroidItem, downloadId: Long)

    suspend fun deleteItem(item: FindroidItem, source: FindroidSource)

    suspend fun deleteShow(showId: UUID)

    suspend fun deleteSeason(seasonId: UUID)

    suspend fun getProgress(downloadId: Long?): Pair<Int, Int>
}
