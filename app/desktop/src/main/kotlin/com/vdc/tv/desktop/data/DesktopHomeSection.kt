package com.vdc.tv.desktop.data

/**
 * Built-in sections rendered on the Desktop Home screen.
 *
 * The persisted key must stay stable; the title is what Settings shows to the user.
 */
enum class DesktopHomeSection(
    val key: String,
    val title: String,
) {
    FEATURED_HERO("featured_hero", "Featured Hero Banner"),
    LIBRARIES("libraries", "Libraries"),
    CONTINUE_WATCHING("continue_watching", "Continue Watching"),
    NEXT_UP("next_up", "Next Up"),
    LATEST_MOVIES("latest_movies", "Latest Movies"),
    LATEST_SHOWS("latest_shows", "Latest Shows"),
    ;

    companion object {
        fun defaultOrder(): List<DesktopHomeSection> = values().toList()

        fun fromKey(key: String): DesktopHomeSection? =
            values().firstOrNull { it.key == key.trim() }
    }
}
