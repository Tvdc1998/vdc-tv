package com.vdc.tv.desktop.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class DesktopRemoteSubtitleDto(
    @SerialName("Id") val id: String,
    @SerialName("Name") val name: String? = null,
    @SerialName("Format") val format: String? = null,
    @SerialName("Author") val author: String? = null,
    @SerialName("ProviderName") val providerName: String? = null,
    @SerialName("Comment") val comment: String? = null,
    @SerialName("DateCreated") val dateCreated: String? = null,
    @SerialName("CommunityRating") val communityRating: Float? = null,
    @SerialName("DownloadCount") val downloadCount: Int? = null,
    @SerialName("IsHashMatch") val isHashMatch: Boolean? = null,
)
