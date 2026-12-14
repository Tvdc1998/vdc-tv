package com.vdc.tv.desktop.data

import java.net.InetAddress
import java.util.UUID
import kotlin.time.DurationUnit
import kotlin.time.toDuration
import org.jellyfin.sdk.api.client.HttpClientOptions
import org.jellyfin.sdk.api.client.extensions.brandingApi
import org.jellyfin.sdk.api.client.extensions.devicesApi
import org.jellyfin.sdk.api.client.extensions.genresApi
import org.jellyfin.sdk.api.client.extensions.itemsApi
import org.jellyfin.sdk.api.client.extensions.libraryApi
import org.jellyfin.sdk.api.client.extensions.mediaInfoApi
import org.jellyfin.sdk.api.client.extensions.mediaSegmentsApi
import org.jellyfin.sdk.api.client.extensions.playStateApi
import org.jellyfin.sdk.api.client.extensions.quickConnectApi
import org.jellyfin.sdk.api.client.extensions.sessionApi
import org.jellyfin.sdk.api.client.extensions.suggestionsApi
import org.jellyfin.sdk.api.client.extensions.systemApi
import org.jellyfin.sdk.api.client.extensions.trickplayApi
import org.jellyfin.sdk.api.client.extensions.tvShowsApi
import org.jellyfin.sdk.api.client.extensions.userApi
import org.jellyfin.sdk.api.client.extensions.userLibraryApi
import org.jellyfin.sdk.api.client.extensions.userViewsApi
import org.jellyfin.sdk.api.client.extensions.videosApi
import org.jellyfin.sdk.createJellyfin
import org.jellyfin.sdk.model.ClientInfo
import org.jellyfin.sdk.model.DeviceInfo

/**
 * Desktop replacement for the Android JellyfinApi.
 * Uses jellyfin-sdk-kotlin directly without Android Context.
 *
 * The Jellyfin SDK's `createJellyfin {}` DSL does NOT require Android —
 * it needs `clientInfo`, `deviceInfo`, and optional `context` (which is an Android-specific
 * discovery feature). On desktop we supply a persistent deviceId and host device name.
 */
class DesktopJellyfinApi(
    appName: String = "VdC TV Desktop",
    appVersion: String = "1.0.2",
    deviceId: String = UUID.randomUUID().toString(),
    deviceName: String = getDeviceHostName(),
    requestTimeout: Long = 30_000L,
    connectTimeout: Long = 30_000L,
    socketTimeout: Long = 30_000L,
) {
    val jellyfin = createJellyfin {
        clientInfo = ClientInfo(name = appName, version = appVersion)
        deviceInfo = DeviceInfo(id = deviceId, name = deviceName)
        // No Android context needed — server discovery will use direct URL
    }

    val api = jellyfin.createApi(
        httpClientOptions = HttpClientOptions(
            requestTimeout = requestTimeout.toDuration(DurationUnit.MILLISECONDS),
            connectTimeout = connectTimeout.toDuration(DurationUnit.MILLISECONDS),
            socketTimeout = socketTimeout.toDuration(DurationUnit.MILLISECONDS),
        ),
        deviceInfo = DeviceInfo(id = deviceId, name = deviceName),
    )

    var userId: UUID? = null
    var accessToken: String? = null

    // API extensions (identical to Android version)
    val brandingApi = api.brandingApi
    val devicesApi = api.devicesApi
    val itemsApi = api.itemsApi
    val genresApi = api.genresApi
    val libraryApi = api.libraryApi
    val mediaInfoApi = api.mediaInfoApi
    val mediaSegmentsApi = api.mediaSegmentsApi
    val playStateApi = api.playStateApi
    val quickConnectApi = api.quickConnectApi
    val sessionApi = api.sessionApi
    val showsApi = api.tvShowsApi
    val suggestionsApi = api.suggestionsApi
    val systemApi = api.systemApi
    val trickplayApi = api.trickplayApi
    val userApi = api.userApi
    val userLibraryApi = api.userLibraryApi
    val videosApi = api.videosApi
    val viewsApi = api.userViewsApi

    fun updateServer(baseUrl: String, token: String?) {
        api.update(baseUrl = baseUrl, accessToken = token)
        accessToken = token
    }

    companion object {
        fun getDeviceHostName(): String {
            return try {
                InetAddress.getLocalHost().hostName
            } catch (_: Exception) {
                System.getenv("COMPUTERNAME")
                    ?: System.getenv("HOSTNAME")
                    ?: "VdC TV Desktop"
            }
        }
    }
}
