package com.vdc.tv.desktop.data

/**
 * An image that currently exists on the Jellyfin server for a given item.
 * Mirrors `ImageInfo` from `GET /Items/{itemId}/Images`.
 */
data class ItemImageInfo(
    val imageType: String,
    val imageIndex: Int,
    val width: Int? = null,
    val height: Int? = null,
    val imageTag: String? = null,
)

/**
 * A candidate image returned by `GET /Items/{itemId}/RemoteImages`.
 * Mirrors `RemoteImageInfo` from the Jellyfin API.
 */
data class RemoteImageInfo(
    val providerName: String? = null,
    val url: String? = null,
    val thumbnailUrl: String? = null,
    val width: Int? = null,
    val height: Int? = null,
    val language: String? = null,
    val communityRating: Double? = null,
    val voteCount: Int? = null,
    val type: String? = null,
) {
    val resolutionLabel: String
        get() = if (width != null && height != null) "$width × $height" else "Unknown size"

    val providerLabel: String
        get() = providerName?.takeIf { it.isNotBlank() } ?: "Unknown"
}
