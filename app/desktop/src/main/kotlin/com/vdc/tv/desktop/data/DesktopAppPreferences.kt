package com.vdc.tv.desktop.data

import java.io.File
import java.util.Properties
import java.util.UUID
import com.vdc.tv.desktop.util.Timber

/**
 * Desktop replacement for Android SharedPreferences-based AppPreferences.
 * Stores preferences in a properties file in the user's home directory.
 */
class DesktopAppPreferences {
    private val propsFile: File
    private val properties = Properties()

    private companion object {
        const val PREF_CURRENT_SERVER = "pref_current_server"
        const val PREF_CURRENT_USER_ID = "pref_current_user_id"
        const val PREF_CURRENT_USER_NAME = "pref_current_user_name"
        const val PREF_ACCESS_TOKEN = "pref_access_token"
        const val PREF_HOME_SECTION_ORDER = "pref_home_section_order"
        const val PREF_HOME_SECTION_ENABLED_PREFIX = "pref_home_section_enabled_"
        const val PREF_HOME_LIBRARY_ROWS = "pref_home_library_rows"
        const val PREF_HOME_GENRES = "pref_home_genres"
        const val PREF_MEDIA_VIEW_MODE = "pref_media_view_mode"
    }

    init {
        val configDir = File(System.getProperty("user.home"), ".vdc-tv")
        if (!configDir.exists()) configDir.mkdirs()
        propsFile = File(configDir, "preferences.properties")
        if (propsFile.exists()) {
            propsFile.inputStream().use { properties.load(it) }
        }
    }

    // Server
    val currentServer: String? get() = getString("pref_current_server")

    // Session (persisted so the last selected profile is restored on restart)
    var currentUserId: UUID?
        get() = getString(PREF_CURRENT_USER_ID)?.let { value ->
            runCatching { UUID.fromString(value) }.getOrNull()
        }
        set(value) = setString(PREF_CURRENT_USER_ID, value?.toString())

    var currentUserName: String?
        get() = getString(PREF_CURRENT_USER_NAME)
        set(value) = setString(PREF_CURRENT_USER_NAME, value)

    var accessToken: String?
        get() = getString(PREF_ACCESS_TOKEN)
        set(value) = setString(PREF_ACCESS_TOKEN, value)

    // Device
    val deviceId: String
        get() {
            val existing = getString("pref_device_id")
            if (existing != null) return existing
            val newId = UUID.randomUUID().toString()
            setString("pref_device_id", newId)
            return newId
        }

    // Network
    val requestTimeout: Long get() = getLong("pref_network_request_timeout", 30_000L)
    val connectTimeout: Long get() = getLong("pref_network_connect_timeout", 30_000L)
    val socketTimeout: Long get() = getLong("pref_network_socket_timeout", 30_000L)

    // Interface
    val theme: String get() = getString("pref_theme") ?: "system"
    val dynamicColors: Boolean get() = getBoolean("pref_dynamic_colors", false)
    val displayExtraInfo: Boolean get() = getBoolean("pref_display_extra_info", false)

    // Media library
    val mediaViewMode: DesktopMediaViewMode
        get() = DesktopMediaViewMode.fromKey(getString(PREF_MEDIA_VIEW_MODE))

    fun setMediaViewMode(mode: DesktopMediaViewMode) {
        setString(PREF_MEDIA_VIEW_MODE, mode.key)
    }

    // Home sections
    val homeSectionOrder: List<DesktopHomeSection>
        get() {
            val stored = getString(PREF_HOME_SECTION_ORDER)
                ?.split(',')
                ?.mapNotNull { DesktopHomeSection.fromKey(it) }
                .orEmpty()
                .distinct()
            // Append any sections added in a newer app version so they are never lost.
            val missing = DesktopHomeSection.values().filter { it !in stored }
            return stored + missing
        }

    fun setHomeSectionOrder(order: List<DesktopHomeSection>) {
        setString(PREF_HOME_SECTION_ORDER, order.joinToString(",") { it.key })
    }

    fun isHomeSectionEnabled(section: DesktopHomeSection): Boolean =
        getBoolean(PREF_HOME_SECTION_ENABLED_PREFIX + section.key, true)

    fun setHomeSectionEnabled(section: DesktopHomeSection, enabled: Boolean) {
        setBoolean(PREF_HOME_SECTION_ENABLED_PREFIX + section.key, enabled)
    }

    /** Optional "Latest in <library>" rows appended after the built-in sections. */
    val homeLibraryRowIds: Set<UUID>
        get() = getString(PREF_HOME_LIBRARY_ROWS)
            ?.split(',')
            ?.mapNotNull { entry ->
                entry.trim().takeIf { it.isNotEmpty() }?.let { value ->
                    runCatching { UUID.fromString(value) }.getOrNull()
                }
            }
            ?.toSet()
            .orEmpty()

    fun setHomeLibraryRowIds(ids: Set<UUID>) {
        setString(PREF_HOME_LIBRARY_ROWS, ids.joinToString(",") { it.toString() })
    }

    fun isHomeLibraryRowEnabled(libraryId: UUID): Boolean = libraryId in homeLibraryRowIds

    fun setHomeLibraryRowEnabled(libraryId: UUID, enabled: Boolean) {
        val ids = homeLibraryRowIds.toMutableSet()
        if (enabled) ids.add(libraryId) else ids.remove(libraryId)
        setHomeLibraryRowIds(ids)
    }

    /** Optional genre-specific Home rows, stored by genre name. */
    val homeGenreNames: Set<String>
        get() = getString(PREF_HOME_GENRES)
            ?.split(',')
            ?.map { it.trim() }
            ?.filter { it.isNotEmpty() }
            ?.toSet()
            .orEmpty()

    fun setHomeGenreNames(names: Set<String>) {
        setString(PREF_HOME_GENRES, names.joinToString(","))
    }

    fun isHomeGenreEnabled(genre: String): Boolean = genre in homeGenreNames

    fun setHomeGenreEnabled(genre: String, enabled: Boolean) {
        val names = homeGenreNames.toMutableSet()
        if (enabled) names.add(genre) else names.remove(genre)
        setHomeGenreNames(names)
    }

    // Player
    /**
     * Video engine used to play items: "mpv" (default, plays almost every file) or "system"
     * (opens the stream in the app Windows uses for that file type).
     */
    val playerEngine: String get() = getString("pref_player_engine") ?: "mpv"
    fun setPlayerEngine(value: String) = setString("pref_player_engine", value)

    val playerMpv: Boolean get() = playerEngine != "system"
    val playerMpvHwdec: String get() = getString("pref_player_mpv_hwdec") ?: "auto"
    val playerMpvVo: String get() = getString("pref_player_mpv_vo") ?: "gpu"
    val playerMpvAo: String get() = getString("pref_player_mpv_ao") ?: "pulse"

    // Player - seeking
    val playerSeekBackInc: Long get() = getLong("pref_player_seek_back_inc", 5_000L)
    val playerSeekForwardInc: Long get() = getLong("pref_player_seek_forward_inc", 15_000L)

    // Player - Media Segments
    val playerMediaSegmentsSkipButton: Boolean
        get() = getBoolean("pref_player_media_segments_skip_button", true)

    // Offline mode
    val offlineMode: Boolean get() = getBoolean("pref_offline_mode", false)

    // Language
    val preferredAudioLanguage: String? get() = getString("pref_audio_language")
    val preferredSubtitleLanguage: String? get() = getString("pref_subtitle_language")

    // Sorting
    val sortBy: String get() = getString("pref_sort_by") ?: "SortName"
    val sortOrder: String get() = getString("pref_sort_order") ?: "Ascending"

    // Cache
    val imageCache: Boolean get() = getBoolean("pref_image_cache", true)
    val imageCacheSize: Int get() = getInt("pref_image_cache_size", 20)

    /** Keeps Jellyfin JSON answers on disk, so screens open faster on a repeat visit. */
    val apiCache: Boolean get() = getBoolean("pref_api_cache", true)

    // ---- Helpers ----

    fun getString(key: String): String? = properties.getProperty(key)

    fun setString(key: String, value: String?) {
        if (value != null) properties.setProperty(key, value)
        else properties.remove(key)
        save()
    }

    fun getBoolean(key: String, default: Boolean = false): Boolean =
        properties.getProperty(key)?.toBooleanStrictOrNull() ?: default

    fun setBoolean(key: String, value: Boolean) {
        properties.setProperty(key, value.toString())
        save()
    }

    fun getLong(key: String, default: Long = 0L): Long =
        properties.getProperty(key)?.toLongOrNull() ?: default

    fun setLong(key: String, value: Long) {
        properties.setProperty(key, value.toString())
        save()
    }

    fun getInt(key: String, default: Int = 0): Int =
        properties.getProperty(key)?.toIntOrNull() ?: default

    fun setInt(key: String, value: Int) {
        properties.setProperty(key, value.toString())
        save()
    }

    private fun save() {
        try {
            propsFile.outputStream().use { properties.store(it, "VdC TV Desktop Preferences") }
        } catch (e: Exception) {
            Timber.e(e, "Failed to save preferences")
        }
    }
}
