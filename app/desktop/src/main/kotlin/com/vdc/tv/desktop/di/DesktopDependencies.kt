package com.vdc.tv.desktop.di

import com.vdc.tv.desktop.data.DesktopAppPreferences
import com.vdc.tv.desktop.data.DesktopJellyfinApi
import com.vdc.tv.desktop.data.DesktopServerDatabase
import com.vdc.tv.desktop.stub.DesktopDownloader
import com.vdc.tv.desktop.util.Timber

/**
 * Manual dependency injection container for the desktop application.
 * Replaces Hilt/Dagger which is Android-only.
 */
class DesktopDependencies private constructor() {
    // Preferences (replaces Android SharedPreferences)
    val appPreferences: DesktopAppPreferences by lazy {
        DesktopAppPreferences()
    }

    // Database (replaces Android Room)
    val serverDatabase: DesktopServerDatabase by lazy {
        DesktopServerDatabase()
    }

    // Jellyfin API (replaces Android Context-based JellyfinApi)
    val jellyfinApi: DesktopJellyfinApi by lazy {
        DesktopJellyfinApi(
            appName = "VdC TV Desktop",
            appVersion = "1.0.2",
            deviceId = appPreferences.deviceId,
            deviceName = DesktopJellyfinApi.getDeviceHostName(),
            requestTimeout = appPreferences.requestTimeout,
            connectTimeout = appPreferences.connectTimeout,
            socketTimeout = appPreferences.socketTimeout,
        ).apply {
            // Restore current server and authenticated user credentials if available
            val currentServerId = appPreferences.currentServer
            if (currentServerId != null) {
                val serverData = serverDatabase.getServerWithAddressAndUser(currentServerId)
                if (serverData != null) {
                    val address = serverData.second
                    val user = serverData.third
                    val restoredUserId = appPreferences.currentUserId ?: user?.id
                    val restoredToken = appPreferences.accessToken ?: user?.accessToken
                    updateServer(baseUrl = address, token = restoredToken)
                    userId = restoredUserId
                    Timber.i(
                        "Restored Jellyfin session for server '${serverData.first.name}' and user " +
                            "'${appPreferences.currentUserName ?: user?.name}' (userId: $restoredUserId)"
                    )
                }
            }
        }
    }

    // Media Repository
    val mediaRepository: com.vdc.tv.desktop.data.DesktopMediaRepository by lazy {
        com.vdc.tv.desktop.data.DesktopMediaRepository(jellyfinApi, appPreferences, serverDatabase)
    }

    // Downloader (stub — replaces Android DownloadManager + WorkManager)
    val downloader: DesktopDownloader by lazy {
        DesktopDownloader()
    }

    companion object {
        @Volatile
        private var INSTANCE: DesktopDependencies? = null

        fun initialize(): DesktopDependencies {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: DesktopDependencies().also {
                    INSTANCE = it
                    Timber.i("Desktop dependencies initialized")
                }
            }
        }
    }
}
