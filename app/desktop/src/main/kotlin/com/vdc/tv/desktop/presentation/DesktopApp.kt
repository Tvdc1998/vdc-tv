package com.vdc.tv.desktop.presentation

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.VideoLibrary
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.WindowPlacement
import androidx.compose.ui.window.WindowState
import com.vdc.tv.desktop.di.DesktopDependencies
import com.vdc.tv.desktop.presentation.components.ProfileAvatar
import com.vdc.tv.desktop.presentation.detail.ItemDetailScreen
import com.vdc.tv.desktop.presentation.home.HomeScreen
import com.vdc.tv.desktop.presentation.media.MediaScreen
import com.vdc.tv.desktop.presentation.player.DesktopPlayerScreen
import com.vdc.tv.desktop.presentation.player.DesktopSystemPlayerScreen
import com.vdc.tv.desktop.presentation.profile.ProfileSwitcherScreen
import com.vdc.tv.desktop.presentation.search.SearchScreen
import com.vdc.tv.desktop.presentation.settings.SettingsScreen
import com.vdc.tv.desktop.util.Timber
import kotlinx.coroutines.launch
import org.jellyfin.sdk.model.api.BaseItemDto
import org.jellyfin.sdk.model.api.UserDto
import java.util.UUID

enum class DesktopNavTab {
    Home,
    Media,
    Search,
    Downloads,
    Settings,
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DesktopApp(
    deps: DesktopDependencies,
    windowState: WindowState? = null,
    searchShortcutToken: Int = 0,
    mainWindow: java.awt.Window? = null,
) {
    var setupComplete by remember {
        mutableStateOf(deps.serverDatabase.getServers().isNotEmpty())
    }
    var currentTab by remember { mutableStateOf(DesktopNavTab.Home) }
    var selectedLibraryId by remember { mutableStateOf<UUID?>(null) }
    var viewingItemId by remember { mutableStateOf<UUID?>(null) }
    var playingItem by remember { mutableStateOf<Triple<BaseItemDto, Long, String?>?>(null) }
    val playScope = rememberCoroutineScope()

    /**
     * Opens the player with an item that can really play.
     *
     * A series or a season has no video file of its own. Asking Jellyfin for a stream of a series
     * returns HTTP 400, and the player then stays at 0:00. Such items are resolved to an episode
     * before the player starts.
     */
    fun playItem(dto: BaseItemDto, resumeTicks: Long, mediaSourceId: String?) {
        playScope.launch {
            val playable = try {
                deps.mediaRepository.resolvePlayableItem(dto)
            } catch (e: Exception) {
                Timber.e(e, "Could not resolve a playable item for '${dto.name}'")
                dto
            }
            val sameItem = playable.id == dto.id
            Timber.i("Play request for '${dto.name}' -> playing '${playable.name}' (${playable.type})")
            playingItem = Triple(
                playable,
                if (sameItem) resumeTicks else (playable.userData?.playbackPositionTicks ?: 0L),
                if (sameItem) mediaSourceId else null,
            )
        }
    }
    var showProfileSwitcher by remember { mutableStateOf(false) }
    var profileRevision by remember { mutableStateOf(0) }
    var activeProfile by remember { mutableStateOf<UserDto?>(null) }
    var searchFocusRequestToken by remember { mutableStateOf(0) }

    // Ctrl+K jumps to Search and asks the Search screen to focus its text field.
    LaunchedEffect(searchShortcutToken) {
        if (searchShortcutToken > 0) {
            currentTab = DesktopNavTab.Search
            viewingItemId = null
            searchFocusRequestToken++
        }
    }

    // Keeps the nav-rail avatar chip in sync with the active profile.
    LaunchedEffect(setupComplete, profileRevision) {
        activeProfile = if (setupComplete) deps.mediaRepository.getCurrentProfile() else null
    }

    if (showProfileSwitcher && setupComplete) {
        ProfileSwitcherScreen(
            mediaRepository = deps.mediaRepository,
            currentUserId = deps.appPreferences.currentUserId,
            onDismiss = { showProfileSwitcher = false },
            onProfileSwitched = { user ->
                activeProfile = user
                selectedLibraryId = null
                viewingItemId = null
                currentTab = DesktopNavTab.Home
                showProfileSwitcher = false
                // Force Home / Media / Settings to reload their data for the new profile.
                profileRevision++
            },
        )
        return
    }

    if (!setupComplete) {
        SetupScreen(
            deps = deps,
            onSetupComplete = { setupComplete = true },
        )
    } else {
        Row(modifier = Modifier.fillMaxSize()) {
            // Hide NavigationRail while the video player is open so video fills the full window
            if (playingItem == null) {
                NavigationRail(
                    modifier = Modifier.fillMaxHeight(),
                    containerColor = MaterialTheme.colorScheme.surfaceContainer,
                ) {
                Spacer(Modifier.height(12.dp))

                // App Logo
                Box(
                    modifier = Modifier
                        .size(52.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant),
                    contentAlignment = Alignment.Center,
                ) {
                    Image(
                        painter = painterResource("logo.png"),
                        contentDescription = "VdC TV Logo",
                        modifier = Modifier.size(44.dp),
                    )
                }

                Spacer(Modifier.height(20.dp))

                NavigationRailItem(
                    selected = currentTab == DesktopNavTab.Home && viewingItemId == null,
                    onClick = {
                        currentTab = DesktopNavTab.Home
                        viewingItemId = null
                    },
                    icon = { Icon(Icons.Default.Home, contentDescription = "Home") },
                    label = { Text("Home") },
                )

                NavigationRailItem(
                    selected = currentTab == DesktopNavTab.Media && viewingItemId == null,
                    onClick = {
                        currentTab = DesktopNavTab.Media
                        viewingItemId = null
                    },
                    icon = { Icon(Icons.Default.VideoLibrary, contentDescription = "Media") },
                    label = { Text("Media") },
                )

                NavigationRailItem(
                    selected = currentTab == DesktopNavTab.Search && viewingItemId == null,
                    onClick = {
                        currentTab = DesktopNavTab.Search
                        viewingItemId = null
                    },
                    icon = { Icon(Icons.Default.Search, contentDescription = "Search") },
                    label = { Text("Search") },
                )

                NavigationRailItem(
                    selected = currentTab == DesktopNavTab.Downloads && viewingItemId == null,
                    onClick = {
                        currentTab = DesktopNavTab.Downloads
                        viewingItemId = null
                    },
                    icon = { Icon(Icons.Default.Download, contentDescription = "Downloads") },
                    label = { Text("Downloads") },
                )

                Spacer(Modifier.weight(1f))

                // Compact active-profile chip -> opens the "Who's Watching?" switcher
                val railProfileName = activeProfile?.name
                    ?: deps.appPreferences.currentUserName
                    ?: "User"
                val railAvatarUrl = activeProfile?.let {
                    deps.mediaRepository.getUserAvatarUrl(it.id, it.primaryImageTag)
                }
                Surface(
                    onClick = { showProfileSwitcher = true },
                    shape = RoundedCornerShape(14.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    modifier = Modifier
                        .padding(horizontal = 8.dp)
                        .widthIn(max = 72.dp),
                ) {
                    Column(
                        modifier = Modifier.padding(vertical = 8.dp, horizontal = 6.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        ProfileAvatar(
                            name = railProfileName,
                            imageUrl = railAvatarUrl,
                            size = 30.dp,
                        )
                        Text(
                            text = railProfileName,
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }

                Spacer(Modifier.height(8.dp))

                NavigationRailItem(
                    selected = currentTab == DesktopNavTab.Settings && viewingItemId == null,
                    onClick = {
                        currentTab = DesktopNavTab.Settings
                        viewingItemId = null
                    },
                    icon = { Icon(Icons.Default.Settings, contentDescription = "Settings") },
                    label = { Text("Settings") },
                )

                Spacer(Modifier.height(12.dp))
                }
            }

            // Main Content Area
            Surface(
                modifier = Modifier.fillMaxSize(),
                color = MaterialTheme.colorScheme.background,
            ) {
                key(profileRevision) {
                if (playingItem != null) {
                    val (playDto, resumeTicks, playMediaSourceId) = playingItem!!
                    if (deps.appPreferences.playerEngine == "system") {
                        DesktopSystemPlayerScreen(
                            item = playDto,
                            mediaRepository = deps.mediaRepository,
                            onClosePlayer = {
                                if (windowState?.placement == WindowPlacement.Fullscreen) {
                                    windowState.placement = WindowPlacement.Floating
                                }
                                playingItem = null
                            },
                        )
                    } else {
                    DesktopPlayerScreen(
                        item = playDto,
                        mediaSourceId = playMediaSourceId,
                        resumePositionTicks = resumeTicks,
                        mediaRepository = deps.mediaRepository,
                        parentWindow = mainWindow,
                        hwdec = deps.appPreferences.playerMpvHwdec,
                        isFullscreen = windowState?.placement == WindowPlacement.Fullscreen,
                        onToggleFullscreen = {
                            windowState?.let { ws ->
                                ws.placement = if (ws.placement == WindowPlacement.Fullscreen) {
                                    WindowPlacement.Floating
                                } else {
                                    WindowPlacement.Fullscreen
                                }
                            }
                        },
                        onClosePlayer = {
                            if (windowState?.placement == WindowPlacement.Fullscreen) {
                                windowState.placement = WindowPlacement.Floating
                            }
                            playingItem = null
                        },
                        onPlayNext = { nextDto ->
                            playItem(nextDto, 0L, null)
                        },
                        showSkipButton = deps.appPreferences.playerMediaSegmentsSkipButton,
                    )
                    }
                } else if (viewingItemId != null) {
                    ItemDetailScreen(
                        itemId = viewingItemId!!,
                        mediaRepository = deps.mediaRepository,
                        onBackClick = { viewingItemId = null },
                        onItemClick = { newItemId -> viewingItemId = newItemId },
                        onPlayClick = { itemToPlay, resumeTicks, mediaSourceId ->
                            playItem(itemToPlay, resumeTicks, mediaSourceId)
                        },
                    )
                } else {
                    when (currentTab) {
                        DesktopNavTab.Home -> {
                            HomeScreen(
                                mediaRepository = deps.mediaRepository,
                                appPreferences = deps.appPreferences,
                                onItemClick = { itemId -> viewingItemId = itemId },
                                onPlayClick = { itemToPlay, resumeTicks ->
                                    playItem(itemToPlay, resumeTicks, null)
                                },
                                onLibraryClick = { libId, _ ->
                                    selectedLibraryId = libId
                                    currentTab = DesktopNavTab.Media
                                }
                            )
                        }
                        DesktopNavTab.Media -> {
                            MediaScreen(
                                mediaRepository = deps.mediaRepository,
                                appPreferences = deps.appPreferences,
                                selectedLibraryId = selectedLibraryId,
                                onItemClick = { itemId -> viewingItemId = itemId },
                            )
                        }
                        DesktopNavTab.Search -> {
                            SearchScreen(
                                mediaRepository = deps.mediaRepository,
                                onItemClick = { itemId -> viewingItemId = itemId },
                                focusRequestToken = searchFocusRequestToken,
                            )
                        }
                        DesktopNavTab.Downloads -> {
                            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                    Icon(Icons.Default.Download, contentDescription = null, modifier = Modifier.size(64.dp), tint = MaterialTheme.colorScheme.primary)
                                    Spacer(Modifier.height(16.dp))
                                    Text("Downloads", style = MaterialTheme.typography.headlineMedium)
                                    Spacer(Modifier.height(8.dp))
                                    Text("Offline downloads will appear here.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                        }
                        DesktopNavTab.Settings -> {
                            SettingsScreen(
                                appPreferences = deps.appPreferences,
                                jellyfinApi = deps.jellyfinApi,
                                mediaRepository = deps.mediaRepository,
                                serverDatabase = deps.serverDatabase,
                                onSwitchProfile = { showProfileSwitcher = true },
                                onLogout = { setupComplete = false },
                            )
                        }
                    }
                }
                }
            }
        }
    }
}
