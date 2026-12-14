package com.vdc.tv.desktop.data

/**
 * Layout used by the Desktop Media Library grid.
 */
enum class DesktopMediaViewMode(val key: String) {
    POSTER("poster"),
    THUMBNAIL("thumbnail"),
    ;

    companion object {
        fun fromKey(value: String?): DesktopMediaViewMode {
            val normalized = value?.trim()?.lowercase()
            return values().firstOrNull { it.key == normalized } ?: POSTER
        }
    }
}
