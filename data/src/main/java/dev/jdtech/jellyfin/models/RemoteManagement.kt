package com.vdc.tv.models

/**
 * An image that currently exists on the Jellyfin server for an item.
 * Mirrors `ImageInfo` from `GET /Items/{itemId}/Images`.
 */
data class ItemImageInfo(
    val imageType: String,
    val imageIndex: Int,
    val width: Int? = null,
    val height: Int? = null,
    val imageTag: String? = null,
) {
    val resolutionLabel: String
        get() = if (width != null && height != null) "$width × $height" else "Not set"
}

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

/**
 * A single result returned by Jellyfin's remote metadata ("Identify") search.
 *
 * [rawJson] keeps the exact server payload so it can be posted back verbatim to
 * `/Items/RemoteSearch/Apply/{itemId}` without losing provider-specific fields.
 */
data class RemoteMetadataResult(
    val name: String,
    val productionYear: Int? = null,
    val overview: String? = null,
    val imageUrl: String? = null,
    val providerName: String? = null,
    val providerIds: Map<String, String> = emptyMap(),
    val rawJson: String = "{}",
) {
    val providerLabel: String
        get() = providerName?.takeIf { it.isNotBlank() }
            ?: providerIds.keys.firstOrNull()
            ?: "Metadata"
}
