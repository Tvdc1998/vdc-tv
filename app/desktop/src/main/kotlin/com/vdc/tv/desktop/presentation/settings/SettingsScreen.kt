package com.vdc.tv.desktop.presentation.settings

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.automirrored.filled.ViewList
import androidx.compose.material.icons.filled.Dns
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Language
import androidx.compose.material.icons.filled.PlayCircle
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Subtitles
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.vdc.tv.desktop.data.DesktopAppPreferences
import com.vdc.tv.desktop.data.DesktopHomeSection
import com.vdc.tv.desktop.data.DesktopJellyfinApi
import com.vdc.tv.desktop.data.DesktopMediaRepository
import com.vdc.tv.desktop.player.mpv.LibMpv
import com.vdc.tv.desktop.data.DesktopServerDatabase
import com.vdc.tv.desktop.presentation.components.ProfileAvatar
import com.vdc.tv.desktop.util.Timber
import kotlinx.coroutines.launch
import org.jellyfin.sdk.model.api.BaseItemDto
import org.jellyfin.sdk.model.api.UserDto

@Composable
fun SettingsScreen(
    appPreferences: DesktopAppPreferences,
    jellyfinApi: DesktopJellyfinApi,
    mediaRepository: DesktopMediaRepository,
    serverDatabase: DesktopServerDatabase,
    onSwitchProfile: () -> Unit,
    onLogout: () -> Unit,
) {
    val scrollState = rememberScrollState()
    val scope = rememberCoroutineScope()
    var isScanning by remember { mutableStateOf(false) }
    var scanStatus by remember { mutableStateOf<String?>(null) }

    var audioLang by remember { mutableStateOf(appPreferences.preferredAudioLanguage ?: "English") }
    var subLang by remember { mutableStateOf(appPreferences.preferredSubtitleLanguage ?: "English") }
    var skipIntroButton by remember { mutableStateOf(appPreferences.playerMediaSegmentsSkipButton) }
    var seekBackInc by remember { mutableStateOf(appPreferences.playerSeekBackInc.toString()) }
    var seekForwardInc by remember { mutableStateOf(appPreferences.playerSeekForwardInc.toString()) }
    var hwdec by remember { mutableStateOf(appPreferences.playerMpvHwdec) }
    var playerEngine by remember { mutableStateOf(appPreferences.playerEngine) }
    val mpvLibraryAvailable = remember { LibMpv.isAvailable() }

    var homeSectionOrder by remember { mutableStateOf(appPreferences.homeSectionOrder) }
    var homeSectionEnabled by remember {
        mutableStateOf(
            DesktopHomeSection.values().associateWith { appPreferences.isHomeSectionEnabled(it) }
        )
    }
    var libraries by remember { mutableStateOf<List<BaseItemDto>>(emptyList()) }
    var libraryRowsEnabled by remember { mutableStateOf(appPreferences.homeLibraryRowIds) }
    var genres by remember { mutableStateOf<List<String>>(emptyList()) }
    var genreRowsEnabled by remember { mutableStateOf(appPreferences.homeGenreNames) }
    var activeProfile by remember { mutableStateOf<UserDto?>(null) }

    LaunchedEffect(Unit) {
        libraries = try {
            mediaRepository.getUserViews()
        } catch (e: Exception) {
            Timber.e(e, "Failed to load libraries for Home section settings")
            emptyList()
        }
        genres = try {
            mediaRepository.getGenres()
                .mapNotNull { it.name }
                .distinct()
                .sortedBy { it.lowercase() }
        } catch (e: Exception) {
            Timber.e(e, "Failed to load genres for Home section settings")
            emptyList()
        }
        activeProfile = mediaRepository.getCurrentProfile()
    }

    fun moveHomeSection(index: Int, delta: Int) {
        val target = index + delta
        if (index !in homeSectionOrder.indices || target !in homeSectionOrder.indices) return
        val reordered = homeSectionOrder.toMutableList()
        val moved = reordered.removeAt(index)
        reordered.add(target, moved)
        homeSectionOrder = reordered
        appPreferences.setHomeSectionOrder(reordered)
    }

    val currentServerId = appPreferences.currentServer
    val serverInfo = remember(currentServerId) {
        currentServerId?.let { serverDatabase.getServerWithAddressAndUser(it) }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(scrollState)
            .padding(horizontal = 32.dp, vertical = 24.dp),
        verticalArrangement = Arrangement.spacedBy(24.dp),
    ) {
        Text(
            text = "Settings",
            style = MaterialTheme.typography.headlineLarge,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onBackground,
        )

        // 1. Server Information & Account Card
        ElevatedCard(
            modifier = Modifier.fillMaxWidth(),
            colors = CardDefaults.elevatedCardColors(
                containerColor = MaterialTheme.colorScheme.surfaceContainerHigh
            ),
        ) {
            Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Icon(Icons.Default.Dns, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                    Text("Jellyfin Server & Account", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                }

                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

                val profileName = activeProfile?.name
                    ?: serverInfo?.third?.name
                    ?: appPreferences.currentUserName
                    ?: "User"
                val profileAvatarUrl = activeProfile?.let { profile ->
                    mediaRepository.getUserAvatarUrl(profile.id, profile.primaryImageTag)
                }
                val isAdmin = activeProfile?.policy?.isAdministrator == true

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    ProfileAvatar(
                        name = profileName,
                        imageUrl = profileAvatarUrl,
                        size = 64.dp,
                    )

                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                text = profileName,
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                            )
                            if (isAdmin) {
                                Surface(
                                    shape = RoundedCornerShape(50),
                                    color = MaterialTheme.colorScheme.primary.copy(alpha = 0.16f),
                                ) {
                                    Text(
                                        text = "Admin",
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = FontWeight.Bold,
                                        color = MaterialTheme.colorScheme.primary,
                                    )
                                }
                            }
                        }
                        Text(
                            text = serverInfo?.first?.name ?: "Jellyfin Server",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Text(
                            text = serverInfo?.second ?: jellyfinApi.api.baseUrl ?: "Not connected",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }

                Spacer(Modifier.height(4.dp))

                Row(
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Button(
                        onClick = onSwitchProfile,
                        shape = CircleShape,
                    ) {
                        Icon(Icons.Default.SwapHoriz, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text("Switch Profile")
                    }

                    OutlinedButton(
                        onClick = {
                            appPreferences.setString("pref_current_server", null)
                            appPreferences.currentUserId = null
                            appPreferences.currentUserName = null
                            appPreferences.accessToken = null
                            currentServerId?.let { serverDatabase.removeServer(it) }
                            onLogout()
                        },
                        shape = CircleShape,
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.error.copy(alpha = 0.55f)),
                        colors = ButtonDefaults.outlinedButtonColors(
                            contentColor = MaterialTheme.colorScheme.error,
                        ),
                    ) {
                        Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text("Log Out")
                    }
                }

                if (isAdmin) {
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Icon(Icons.Default.Refresh, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        Text(
                            text = "Server Management",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.Bold,
                        )
                    }

                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        OutlinedButton(
                            onClick = {
                                if (!isScanning) {
                                    scope.launch {
                                        isScanning = true
                                        scanStatus = null
                                        try {
                                            mediaRepository.refreshLibrary()
                                            scanStatus = "Library scan started..."
                                        } catch (e: Exception) {
                                            Timber.e(e, "Failed to start library scan")
                                            scanStatus = "Scan failed: ${e.message}"
                                        } finally {
                                            isScanning = false
                                        }
                                    }
                                }
                            },
                            enabled = !isScanning,
                            shape = CircleShape,
                        ) {
                            if (isScanning) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(18.dp),
                                    strokeWidth = 2.dp,
                                )
                                Spacer(Modifier.width(8.dp))
                                Text("Scanning…")
                            } else {
                                Icon(Icons.Default.Refresh, contentDescription = null)
                                Spacer(Modifier.width(8.dp))
                                Text("Scan All Libraries")
                            }
                        }

                        scanStatus?.let { status ->
                            Text(
                                text = status,
                                style = MaterialTheme.typography.bodySmall,
                                color = if (status.startsWith("Scan failed")) {
                                    MaterialTheme.colorScheme.error
                                } else {
                                    MaterialTheme.colorScheme.primary
                                },
                            )
                        }
                    }
                }
            }
        }

        // 2. Playback & Language Preferences
        ElevatedCard(
            modifier = Modifier.fillMaxWidth(),
            colors = CardDefaults.elevatedCardColors(
                containerColor = MaterialTheme.colorScheme.surfaceContainerHigh
            ),
        ) {
            Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Icon(Icons.Default.Language, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                    Text("Audio & Subtitle Preferences", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                }

                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

                OutlinedTextField(
                    value = audioLang,
                    onValueChange = {
                        audioLang = it
                        appPreferences.setString("pref_audio_language", it)
                    },
                    label = { Text("Preferred Audio Language") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                )

                OutlinedTextField(
                    value = subLang,
                    onValueChange = {
                        subLang = it
                        appPreferences.setString("pref_subtitle_language", it)
                    },
                    label = { Text("Preferred Subtitle Language") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                )
            }
        }

        // 3. Player Settings
        ElevatedCard(
            modifier = Modifier.fillMaxWidth(),
            colors = CardDefaults.elevatedCardColors(
                containerColor = MaterialTheme.colorScheme.surfaceContainerHigh
            ),
        ) {
            Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Icon(Icons.Default.Tune, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                    Text("Player & Seeking Controls", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                }

                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Show Skip Intro / Outro Button", style = MaterialTheme.typography.bodyLarge)
                        Text(
                            "Display automatic skip prompt when media segments exist",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Switch(
                        checked = skipIntroButton,
                        onCheckedChange = {
                            skipIntroButton = it
                            appPreferences.setBoolean("pref_player_media_segments_skip_button", it)
                        }
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    OutlinedTextField(
                        value = seekBackInc,
                        onValueChange = {
                            seekBackInc = it
                            it.toLongOrNull()?.let { v -> appPreferences.setLong("pref_player_seek_back_inc", v) }
                        },
                        label = { Text("Seek Back (ms)") },
                        modifier = Modifier.weight(1f),
                        singleLine = true,
                    )

                    OutlinedTextField(
                        value = seekForwardInc,
                        onValueChange = {
                            seekForwardInc = it
                            it.toLongOrNull()?.let { v -> appPreferences.setLong("pref_player_seek_forward_inc", v) }
                        },
                        label = { Text("Seek Forward (ms)") },
                        modifier = Modifier.weight(1f),
                        singleLine = true,
                    )
                }

                Text("Video engine", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)

                listOf(
                    "mpv" to "MPV (recommended) — plays MKV, HEVC, EAC3, DTS and embedded subtitles",
                    "system" to "System player — opens the video in your Windows video app",
                ).forEach { (engine, label) ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                playerEngine = engine
                                appPreferences.setPlayerEngine(engine)
                            },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(
                            selected = playerEngine == engine,
                            onClick = {
                                playerEngine = engine
                                appPreferences.setPlayerEngine(engine)
                            },
                        )
                        Text(label, style = MaterialTheme.typography.bodyMedium)
                    }
                }

                Text(
                    text = if (mpvLibraryAvailable) {
                        "MPV library found. Hardware decoding: $hwdec"
                    } else {
                        "MPV library NOT found. Put libmpv-2.dll next to VdC-TV.exe " +
                            "or in %USERPROFILE%\\.vdc-tv, then restart the app."
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = if (mpvLibraryAvailable) {
                        MaterialTheme.colorScheme.onSurfaceVariant
                    } else {
                        MaterialTheme.colorScheme.error
                    },
                )

                OutlinedTextField(
                    value = hwdec,
                    onValueChange = {
                        hwdec = it
                        appPreferences.setString("pref_player_mpv_hwdec", it)
                    },
                    label = { Text("Hardware Decoding (auto, vaapi, nvdec, d3d11va)") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                )
            }
        }

        // 4. Home Screen Sections
        ElevatedCard(
            modifier = Modifier.fillMaxWidth(),
            colors = CardDefaults.elevatedCardColors(
                containerColor = MaterialTheme.colorScheme.surfaceContainerHigh
            ),
        ) {
            Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Icon(Icons.AutoMirrored.Filled.ViewList, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                    Text("Home Screen Sections", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                }

                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

                Text(
                    "Toggle sections and use the arrows to change their order on the Home screen.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )

                homeSectionOrder.forEachIndexed { index, section ->
                    val enabled = homeSectionEnabled[section] == true
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(section.title, style = MaterialTheme.typography.bodyLarge)
                            Text(
                                text = if (enabled) "Visible" else "Hidden",
                                style = MaterialTheme.typography.labelSmall,
                                color = if (enabled) MaterialTheme.colorScheme.primary
                                else MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }

                        IconButton(
                            onClick = { moveHomeSection(index, -1) },
                            enabled = index > 0,
                        ) {
                            Icon(Icons.Default.KeyboardArrowUp, contentDescription = "Move ${section.title} up")
                        }
                        IconButton(
                            onClick = { moveHomeSection(index, 1) },
                            enabled = index < homeSectionOrder.lastIndex,
                        ) {
                            Icon(Icons.Default.KeyboardArrowDown, contentDescription = "Move ${section.title} down")
                        }
                        Switch(
                            checked = enabled,
                            onCheckedChange = { checked ->
                                homeSectionEnabled = homeSectionEnabled + (section to checked)
                                appPreferences.setHomeSectionEnabled(section, checked)
                            }
                        )
                    }

                    if (index < homeSectionOrder.lastIndex) {
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    }
                }

                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

                Text(
                    "Library Rows",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    "Add a \"Latest in <library>\" row for selected libraries. Library rows appear after the sections above.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )

                if (libraries.isEmpty()) {
                    Text(
                        "No libraries found. Connect to a Jellyfin server to configure library rows.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    libraries.forEach { library ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                text = library.name.orEmpty(),
                                style = MaterialTheme.typography.bodyLarge,
                                modifier = Modifier.weight(1f),
                            )
                            Switch(
                                checked = library.id in libraryRowsEnabled,
                                onCheckedChange = { checked ->
                                    libraryRowsEnabled = if (checked) {
                                        libraryRowsEnabled + library.id
                                    } else {
                                        libraryRowsEnabled - library.id
                                    }
                                    appPreferences.setHomeLibraryRowEnabled(library.id, checked)
                                }
                            )
                        }
                    }
                }

                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

                Text(
                    "Genre Rows",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    "Add a row of Movies and Series for selected genres. Genre rows appear after the library rows.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )

                if (genres.isEmpty()) {
                    Text(
                        "No genres found. Connect to a Jellyfin server to configure genre rows.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    genres.forEach { genre ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                text = genre,
                                style = MaterialTheme.typography.bodyLarge,
                                modifier = Modifier.weight(1f),
                            )
                            Switch(
                                checked = genre in genreRowsEnabled,
                                onCheckedChange = { checked ->
                                    genreRowsEnabled = if (checked) {
                                        genreRowsEnabled + genre
                                    } else {
                                        genreRowsEnabled - genre
                                    }
                                    appPreferences.setHomeGenreEnabled(genre, checked)
                                }
                            )
                        }
                    }
                }
            }
        }
    }
}
