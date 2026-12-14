package com.vdc.tv.desktop.data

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
    /** Human-friendly provider label used for the result badge. */
    val providerLabel: String
        get() = providerName?.takeIf { it.isNotBlank() }
            ?: providerIds.keys.firstOrNull()
            ?: "Metadata"
}
