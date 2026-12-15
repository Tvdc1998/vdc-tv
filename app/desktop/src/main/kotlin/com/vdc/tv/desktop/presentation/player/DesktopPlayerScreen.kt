package com.vdc.tv.desktop.presentation.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.VolumeMute
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.awt.ComposeDialog
import androidx.compose.ui.awt.SwingPanel
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.*
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.onPointerEvent
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogWindow
import androidx.compose.ui.window.DialogWindowScope
import coil3.compose.AsyncImage
import com.sun.jna.Native
import com.vdc.tv.desktop.data.DesktopMediaRepository
import com.vdc.tv.desktop.data.DesktopMediaSegment
import com.vdc.tv.desktop.data.DesktopRemoteSubtitleDto
import com.vdc.tv.desktop.player.mpv.DesktopMpvPlayer
import com.vdc.tv.desktop.player.mpv.LibMpv
import com.vdc.tv.desktop.presentation.theme.DesktopTheme
import com.vdc.tv.desktop.util.Timber
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.jellyfin.sdk.model.api.BaseItemDto
import org.jellyfin.sdk.model.api.BaseItemKind
import org.jellyfin.sdk.model.api.MediaSegmentType
import java.awt.Canvas
import java.awt.Color as AwtColor
import java.awt.event.ComponentAdapter
import java.awt.event.ComponentEvent
import java.awt.event.KeyAdapter
import java.awt.event.KeyEvent
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import java.awt.event.MouseMotionAdapter
import java.awt.event.WindowAdapter
import java.awt.event.WindowEvent
import javax.swing.SwingUtilities
import kotlin.math.roundToInt
import kotlin.math.roundToLong

@OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class)
@Composable
fun DesktopPlayerScreen(
    item: BaseItemDto,
    mediaRepository: DesktopMediaRepository,
    mediaSourceId: String? = null,
    resumePositionTicks: Long = item.userData?.playbackPositionTicks ?: 0L,
    parentWindow: java.awt.Window? = null,
    hwdec: String = "auto-safe",
    isFullscreen: Boolean = false,
    onToggleFullscreen: () -> Unit = {},
    onClosePlayer: () -> Unit,
    onPlayNext: ((BaseItemDto) -> Unit)? = null,
    showSkipButton: Boolean = true,
) {
    val scope = rememberCoroutineScope()
    var mpvPlayer by remember { mutableStateOf<DesktopMpvPlayer?>(null) }
    var engineErrorMessage by remember { mutableStateOf<String?>(null) }
    var isControlsVisible by remember { mutableStateOf(true) }
    var lastInteractionTime by remember { mutableStateOf(System.currentTimeMillis()) }

    val itemDurationSeconds = remember(item.id) {
        (item.runTimeTicks ?: 0L) / 10_000_000.0
    }

    // Up Next auto-play state
    var nextEpisode by remember(item.id) { mutableStateOf<BaseItemDto?>(null) }
    var isUpNextCancelled by remember(item.id) { mutableStateOf(false) }
    var hasAutoPlayed by remember(item.id) { mutableStateOf(false) }

    LaunchedEffect(item.id) {
        val sId = item.seriesId
            ?: item.seasonId
            ?: try { mediaRepository.getItem(item.id)?.seriesId } catch (_: Exception) { null }
        if (sId != null) {
            try {
                val allEpisodes = mediaRepository.getEpisodes(sId)
                val currentIndex = allEpisodes.indexOfFirst { it.id == item.id }
                if (currentIndex >= 0 && currentIndex < allEpisodes.lastIndex) {
                    nextEpisode = allEpisodes[currentIndex + 1]
                }
            } catch (e: Exception) {
                Timber.w(e, "Failed to fetch next episode for ${item.id}: ${e.message}")
            }
        }
    }

    // Dialog state
    var showTrackDialog by remember { mutableStateOf(false) }
    var showSubtitleDialog by remember { mutableStateOf(false) }
    var showSubtitleSyncDialog by remember { mutableStateOf(false) }

    // Subtitle search state
    var subtitleLanguage by remember { mutableStateOf("dut") }
    var subtitleFilterQuery by remember { mutableStateOf("") }
    var subtitleResults by remember { mutableStateOf<List<DesktopRemoteSubtitleDto>>(emptyList()) }
    var isSearchingSubtitles by remember { mutableStateOf(false) }
    var subtitleNotice by remember { mutableStateOf<String?>(null) }

    fun triggerInteraction() {
        lastInteractionTime = System.currentTimeMillis()
        isControlsVisible = true
    }

    fun handleCloseOrExitFullscreen() {
        if (isFullscreen) {
            onToggleFullscreen()
        } else {
            onClosePlayer()
        }
    }

    // Canvas on which libmpv renders directly via native HWND (wid)
    val canvas = remember {
        Canvas().apply {
            background = AwtColor.BLACK
            isFocusable = true

            // Forward AWT mouse events to wake controls
            addMouseListener(object : MouseAdapter() {
                override fun mouseClicked(e: MouseEvent?) {
                    triggerInteraction()
                    if (e?.clickCount == 2) {
                        onToggleFullscreen()
                    }
                }
            })
            addMouseMotionListener(object : MouseMotionAdapter() {
                override fun mouseMoved(e: MouseEvent?) {
                    triggerInteraction()
                }
            })

            // Forward AWT keyboard events directly while canvas is focused
            addKeyListener(object : KeyAdapter() {
                override fun keyPressed(e: KeyEvent?) {
                    triggerInteraction()
                    when (e?.keyCode) {
                        KeyEvent.VK_SPACE -> mpvPlayer?.togglePlayPause()
                        KeyEvent.VK_LEFT -> mpvPlayer?.seekRelative(-10.0)
                        KeyEvent.VK_RIGHT -> mpvPlayer?.seekRelative(10.0)
                        KeyEvent.VK_UP -> mpvPlayer?.adjustVolume(5)
                        KeyEvent.VK_DOWN -> mpvPlayer?.adjustVolume(-5)
                        KeyEvent.VK_F -> onToggleFullscreen()
                        KeyEvent.VK_T -> showTrackDialog = !showTrackDialog
                        KeyEvent.VK_S -> showSubtitleDialog = !showSubtitleDialog
                        KeyEvent.VK_MINUS, KeyEvent.VK_SUBTRACT -> mpvPlayer?.adjustSubtitleDelay(-0.1)
                        KeyEvent.VK_PLUS, KeyEvent.VK_ADD, KeyEvent.VK_EQUALS -> mpvPlayer?.adjustSubtitleDelay(0.1)
                        KeyEvent.VK_ESCAPE -> handleCloseOrExitFullscreen()
                    }
                }
            })
        }
    }

    // Geometry sync state for Overlay Window
    var overlayBounds by remember { mutableStateOf<java.awt.Rectangle?>(null) }

    // Wait for Canvas to be realized with a valid HWND, then initialize MPV and start playback
    LaunchedEffect(item.id, mediaSourceId, resumePositionTicks) {
        while (!canvas.isDisplayable || Native.getComponentID(canvas) == 0L) {
            delay(30)
        }

        val player = DesktopMpvPlayer(canvas, hwdec = hwdec)
        mpvPlayer = player

        if (!player.isReady) {
            // libmpv is missing or broken: stop here and show what to do instead of a black screen.
            engineErrorMessage = player.initError ?: LibMpv.missingLibraryMessage()
            return@LaunchedEffect
        }

        Timber.i(
            "Active video engine: MPV (embedded libmpv on an AWT canvas) for '${item.name}' " +
                "(hwdec=$hwdec, vo=gpu, gpu sandbox=auto)"
        )

        val streamUrl = mediaRepository.getDirectPlayStreamUrl(item.id, mediaSourceId)
        val resumePosSec = resumePositionTicks / 10_000_000.0

        Timber.i("Starting direct playback for '${item.name}' from $resumePosSec seconds: $streamUrl")
        mediaRepository.reportPlaybackStart(item.id)
        player.loadFile(streamUrl, resumePosSec)

        // Load any external subtitles already on Jellyfin into MPV
        val externalSubs = mediaRepository.getExternalSubtitles(item.id, mediaSourceId)
        if (externalSubs.isNotEmpty()) {
            delay(600)
            externalSubs.forEach { sub ->
                player.subAdd(sub.url, sub.title, sub.language)
            }
        }

        // Periodic Jellyfin progress ticks every 10 seconds
        while (true) {
            delay(10_000)
            val st = player.state.value
            if (st.positionSeconds > 0) {
                val ticks = (st.positionSeconds * 10_000_000.0).roundToLong()
                mediaRepository.reportPlaybackProgress(item.id, ticks, !st.isPlaying)
            }
        }
    }

    // Auto-hide controls after 3.5 seconds of inactivity (keep visible if any dialog is open)
    LaunchedEffect(lastInteractionTime, showTrackDialog, showSubtitleDialog, showSubtitleSyncDialog) {
        if (showTrackDialog || showSubtitleDialog || showSubtitleSyncDialog) {
            isControlsVisible = true
        } else {
            delay(3500)
            isControlsVisible = false
        }
    }

    val state = mpvPlayer?.state?.collectAsState()?.value

    // ---- Intro / credits segments (Skip Intro & Up Next) ----
    var mediaSegments by remember(item.id) { mutableStateOf<List<DesktopMediaSegment>>(emptyList()) }
    var dismissedIntroSegmentKey by remember(item.id) { mutableStateOf<String?>(null) }

    LaunchedEffect(item.id) {
        mediaSegments = try {
            mediaRepository.getMediaSegments(item.id, item.runTimeTicks)
        } catch (e: Exception) {
            Timber.w(e, "Failed to load media segments for ${item.id}: ${e.message}")
            emptyList()
        }
    }

    val positionTicks = ((state?.positionSeconds ?: 0.0) * 10_000_000.0).roundToLong()
    val effectiveDurationSeconds = (state?.durationSeconds ?: 0.0)
        .takeIf { it > 0.0 }
        ?: itemDurationSeconds
    val durationTicks = (effectiveDurationSeconds * 10_000_000.0).roundToLong()

    val activeIntroSegment = mediaSegments.firstOrNull { segment ->
        segment.type == MediaSegmentType.INTRO &&
            positionTicks >= segment.startTicks &&
            positionTicks < segment.endTicks
    }
    val activeIntroKey = activeIntroSegment?.let { "${it.startTicks}-${it.endTicks}" }
    LaunchedEffect(activeIntroKey) {
        if (activeIntroKey == null) dismissedIntroSegmentKey = null
    }
    val showSkipIntro = showSkipButton &&
        activeIntroSegment != null &&
        activeIntroKey != dismissedIntroSegmentKey

    val activeOutroSegment = mediaSegments.firstOrNull { segment ->
        segment.type == MediaSegmentType.OUTRO &&
            positionTicks >= segment.startTicks &&
            positionTicks < segment.endTicks
    }

    val nextEpisodeForUpNext = nextEpisode
    val canPlayNext = nextEpisodeForUpNext != null && onPlayNext != null
    val remainingTicks = (durationTicks - positionTicks).coerceAtLeast(0L)
    // Same 20 second binge-watch window the Android player uses when there is no outro segment.
    val nearEndThresholdTicks = 20_000L * 10_000L
    val inUpNextZone = canPlayNext &&
        !isUpNextCancelled &&
        (activeOutroSegment != null || (durationTicks > 0L && remainingTicks <= nearEndThresholdTicks))
    val upNextTargetTicks = activeOutroSegment?.endTicks
        ?.takeIf { it > positionTicks }
        ?: durationTicks
    // Floor so the countdown reaches 0 while the outro segment is still active (Android behaviour).
    val upNextCountdownSeconds = if (upNextTargetTicks > 0L) {
        ((upNextTargetTicks - positionTicks).coerceAtLeast(0L) / 10_000_000L).toInt()
    } else {
        0
    }

    LaunchedEffect(inUpNextZone, upNextCountdownSeconds, nextEpisodeForUpNext?.id, isUpNextCancelled, hasAutoPlayed) {
        val next = nextEpisodeForUpNext ?: return@LaunchedEffect
        if (inUpNextZone && upNextCountdownSeconds <= 0 && !isUpNextCancelled && !hasAutoPlayed) {
            hasAutoPlayed = true
            Timber.i("Up Next countdown finished; auto-playing '${next.name}'")
            onPlayNext?.invoke(next)
        }
    }

    // Cleanup when leaving screen (use independent IO scope so stop report isn't cancelled)
    DisposableEffect(item.id) {
        onDispose {
            val currentPos = mpvPlayer?.state?.value?.positionSeconds ?: 0.0
            val ticks = (currentPos * 10_000_000.0).roundToLong()
            CoroutineScope(Dispatchers.IO).launch {
                mediaRepository.reportPlaybackStop(item.id, ticks)
            }
            mpvPlayer?.destroy()
        }
    }

    engineErrorMessage?.let { message ->
        VideoEngineErrorPanel(message = message, onClose = onClosePlayer)
        return
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
            .onPointerEvent(PointerEventType.Move) {
                triggerInteraction()
            }
    ) {
        // Video Surface (Heavyweight AWT Canvas inside SwingPanel)
        SwingPanel(
            factory = {
                canvas.apply {
                    addComponentListener(object : ComponentAdapter() {
                        override fun componentResized(e: ComponentEvent?) {
                            updateCanvasBounds(this@apply) { rect -> overlayBounds = rect }
                        }
                        override fun componentMoved(e: ComponentEvent?) {
                            updateCanvasBounds(this@apply) { rect -> overlayBounds = rect }
                        }
                    })
                }
            },
            modifier = Modifier.fillMaxSize(),
        )

        // Sync canvas bounds on initial layout and whenever parent window moves/resizes
        DisposableEffect(canvas) {
            var parentWindow: java.awt.Window? = null
            val windowListener = object : ComponentAdapter() {
                override fun componentResized(e: ComponentEvent?) {
                    updateCanvasBounds(canvas) { rect -> overlayBounds = rect }
                }
                override fun componentMoved(e: ComponentEvent?) {
                    updateCanvasBounds(canvas) { rect -> overlayBounds = rect }
                }
            }
            val job = scope.launch {
                delay(150)
                updateCanvasBounds(canvas) { rect -> overlayBounds = rect }
                SwingUtilities.invokeLater {
                    parentWindow = SwingUtilities.getWindowAncestor(canvas)?.also {
                        it.addComponentListener(windowListener)
                    }
                }
            }
            onDispose {
                job.cancel()
                parentWindow?.removeComponentListener(windowListener)
            }
        }

        // Synchronized Transparent Overlay Window: renders HUD & dialogs above heavyweight AWT Canvas
        val bounds = overlayBounds
        if (bounds != null && bounds.width > 50 && bounds.height > 50) {
            // Modeless overlay. Compose's DialogWindow is document-modal by default, and a modal
            // dialog disables its owner window: the main window's title bar buttons greyed out
            // and the window could not be resized or moved while a video played.
            ModelessOverlayWindow(
                owner = parentWindow,
                bounds = bounds,
                onCloseRequest = onClosePlayer,
            ) {
                DesktopTheme {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(Color.Transparent)
                            .onPointerEvent(PointerEventType.Move) { triggerInteraction() }
                            .onPointerEvent(PointerEventType.Press) { triggerInteraction() }
                            .onKeyEvent { keyEvent ->
                                if (keyEvent.type != KeyEventType.KeyDown) return@onKeyEvent false
                                triggerInteraction()
                                when (keyEvent.key) {
                                    Key.Spacebar -> {
                                        mpvPlayer?.togglePlayPause()
                                        true
                                    }
                                    Key.DirectionLeft -> {
                                        mpvPlayer?.seekRelative(-10.0)
                                        true
                                    }
                                    Key.DirectionRight -> {
                                        mpvPlayer?.seekRelative(10.0)
                                        true
                                    }
                                    Key.DirectionUp -> {
                                        mpvPlayer?.adjustVolume(5)
                                        true
                                    }
                                    Key.DirectionDown -> {
                                        mpvPlayer?.adjustVolume(-5)
                                        true
                                    }
                                    Key.F -> {
                                        onToggleFullscreen()
                                        true
                                    }
                                    Key.T -> {
                                        showTrackDialog = !showTrackDialog
                                        true
                                    }
                                    Key.S -> {
                                        showSubtitleDialog = !showSubtitleDialog
                                        true
                                    }
                                    Key.Minus, Key.NumPadSubtract -> {
                                        mpvPlayer?.adjustSubtitleDelay(-0.1)
                                        true
                                    }
                                    Key.Plus, Key.NumPadAdd, Key.Equals -> {
                                        mpvPlayer?.adjustSubtitleDelay(0.1)
                                        true
                                    }
                                    Key.Escape -> {
                                        handleCloseOrExitFullscreen()
                                        true
                                    }
                                    else -> false
                                }
                            }
                    ) {
                        // Animated HUD Controls (only top and bottom bars have scrims; center remains transparent)
                        AnimatedVisibility(
                            visible = isControlsVisible,
                            enter = fadeIn(),
                            exit = fadeOut(),
                            modifier = Modifier.fillMaxSize()
                        ) {
                            Box(modifier = Modifier.fillMaxSize()) {
                                // Top Header Bar
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .align(Alignment.TopCenter)
                                        .background(
                                            Brush.verticalGradient(
                                                colors = listOf(
                                                    Color.Black.copy(alpha = 0.8f),
                                                    Color.Transparent,
                                                )
                                            )
                                        )
                                        .padding(horizontal = 24.dp, vertical = 18.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(16.dp),
                                    ) {
                                        IconButton(onClick = onClosePlayer) {
                                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
                                        }
                                        Column {
                                            Text(
                                                text = item.name.orEmpty(),
                                                style = MaterialTheme.typography.titleLarge,
                                                fontWeight = FontWeight.Bold,
                                                color = Color.White,
                                            )
                                            val subInfo = item.seriesName ?: item.productionYear?.toString()
                                            if (subInfo != null) {
                                                Text(
                                                    text = subInfo,
                                                    style = MaterialTheme.typography.bodySmall,
                                                    color = Color.LightGray,
                                                )
                                            }
                                        }
                                    }
                                }

                                // Center Play/Pause button
                                IconButton(
                                    onClick = { mpvPlayer?.togglePlayPause() },
                                    modifier = Modifier
                                        .align(Alignment.Center)
                                        .size(76.dp)
                                        .background(Color.Black.copy(alpha = 0.55f), shape = RoundedCornerShape(38.dp)),
                                ) {
                                    Icon(
                                        imageVector = if (state?.isPlaying == true) Icons.Default.Pause else Icons.Default.PlayArrow,
                                        contentDescription = "Play/Pause",
                                        tint = Color.White,
                                        modifier = Modifier.size(52.dp),
                                    )
                                }

                                // Bottom Control Bar
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .align(Alignment.BottomCenter)
                                        .background(
                                            Brush.verticalGradient(
                                                colors = listOf(
                                                    Color.Transparent,
                                                    Color.Black.copy(alpha = 0.88f),
                                                )
                                            )
                                        )
                                        .padding(horizontal = 24.dp, vertical = 16.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    val pos = state?.positionSeconds ?: 0.0
                                    val dur = (if (itemDurationSeconds > 0.0) itemDurationSeconds else (state?.durationSeconds ?: 0.0)).coerceAtLeast(1.0)
                                    val progress = (pos / dur).toFloat().coerceIn(0f, 1f)

                                    // Timeline Scrubber
                                    Slider(
                                        value = progress,
                                        onValueChange = { frac ->
                                            triggerInteraction()
                                            mpvPlayer?.seek(frac.toDouble() * dur)
                                        },
                                        colors = SliderDefaults.colors(
                                            thumbColor = MaterialTheme.colorScheme.primary,
                                            activeTrackColor = MaterialTheme.colorScheme.primary,
                                            inactiveTrackColor = Color.Gray.copy(alpha = 0.5f),
                                        ),
                                        modifier = Modifier.fillMaxWidth(),
                                    )

                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        // Left controls: Play/Pause, Seek, Time
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                                        ) {
                                            IconButton(onClick = { mpvPlayer?.togglePlayPause() }) {
                                                Icon(
                                                    imageVector = if (state?.isPlaying == true) Icons.Default.Pause else Icons.Default.PlayArrow,
                                                    contentDescription = "Toggle Play",
                                                    tint = Color.White,
                                                )
                                            }
                                            IconButton(onClick = { mpvPlayer?.seekRelative(-10.0) }) {
                                                Icon(Icons.Default.Replay10, contentDescription = "Rewind 10s", tint = Color.White)
                                            }
                                            IconButton(onClick = { mpvPlayer?.seekRelative(10.0) }) {
                                                Icon(Icons.Default.Forward10, contentDescription = "Forward 10s", tint = Color.White)
                                            }

                                            Text(
                                                text = "${formatSeconds(pos)} / ${formatSeconds(dur)}",
                                                style = MaterialTheme.typography.bodyMedium,
                                                color = Color.White,
                                            )
                                        }

                                        // Bottom-Right Controls: Subtitle Delay (-100ms/+100ms), Subtitle Downloader, Track Picker, Volume, Fullscreen
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        ) {
                                            // Inline Subtitle Delay Controls (-100ms / readout / +100ms)
                                            val currentDelay = state?.subtitleDelaySeconds ?: 0.0
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                modifier = Modifier
                                                    .background(
                                                        Color.White.copy(alpha = 0.12f),
                                                        shape = RoundedCornerShape(8.dp)
                                                    )
                                                    .padding(horizontal = 4.dp, vertical = 2.dp),
                                            ) {
                                                IconButton(
                                                    onClick = {
                                                        triggerInteraction()
                                                        mpvPlayer?.adjustSubtitleDelay(-0.1)
                                                    },
                                                    modifier = Modifier.size(30.dp),
                                                ) {
                                                    Icon(Icons.Default.Remove, contentDescription = "Subtitle Delay -100ms", tint = Color.White, modifier = Modifier.size(16.dp))
                                                }
                                                Text(
                                                    text = "Delay ${String.format("%.1f", currentDelay)}s",
                                                    style = MaterialTheme.typography.labelMedium,
                                                    color = if (currentDelay != 0.0) MaterialTheme.colorScheme.primary else Color.White,
                                                    modifier = Modifier
                                                        .clickable { showSubtitleSyncDialog = true }
                                                        .padding(horizontal = 6.dp),
                                                )
                                                IconButton(
                                                    onClick = {
                                                        triggerInteraction()
                                                        mpvPlayer?.adjustSubtitleDelay(0.1)
                                                    },
                                                    modifier = Modifier.size(30.dp),
                                                ) {
                                                    Icon(Icons.Default.Add, contentDescription = "Subtitle Delay +100ms", tint = Color.White, modifier = Modifier.size(16.dp))
                                                }
                                            }

                                            // Live Subtitle Downloader & Sync button
                                            FilledTonalButton(
                                                onClick = { showSubtitleDialog = true },
                                                colors = ButtonDefaults.filledTonalButtonColors(
                                                    containerColor = Color.White.copy(alpha = 0.14f),
                                                    contentColor = Color.White,
                                                ),
                                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                                            ) {
                                                Icon(Icons.Default.Subtitles, contentDescription = "Download Subtitles", modifier = Modifier.size(18.dp))
                                                Spacer(Modifier.width(6.dp))
                                                Text("Download Subs", style = MaterialTheme.typography.labelMedium)
                                            }

                                            // Audio & Subtitle Track Picker button
                                            FilledTonalButton(
                                                onClick = { showTrackDialog = true },
                                                colors = ButtonDefaults.filledTonalButtonColors(
                                                    containerColor = Color.White.copy(alpha = 0.14f),
                                                    contentColor = Color.White,
                                                ),
                                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                                            ) {
                                                Icon(Icons.Default.Audiotrack, contentDescription = "Audio & Subtitle Tracks", modifier = Modifier.size(18.dp))
                                                Spacer(Modifier.width(6.dp))
                                                Text("Tracks", style = MaterialTheme.typography.labelMedium)
                                            }

                                            // Volume Slider
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                                                modifier = Modifier.width(140.dp)
                                            ) {
                                                Icon(
                                                    imageVector = if ((state?.volume ?: 100) == 0) Icons.AutoMirrored.Filled.VolumeMute else Icons.AutoMirrored.Filled.VolumeUp,
                                                    contentDescription = "Volume",
                                                    tint = Color.White,
                                                    modifier = Modifier.size(20.dp),
                                                )
                                                Slider(
                                                    value = (state?.volume ?: 100).toFloat(),
                                                    onValueChange = { v ->
                                                        triggerInteraction()
                                                        mpvPlayer?.setVolume(v.roundToInt())
                                                    },
                                                    valueRange = 0f..150f,
                                                    colors = SliderDefaults.colors(
                                                        thumbColor = MaterialTheme.colorScheme.primary,
                                                        activeTrackColor = MaterialTheme.colorScheme.primary,
                                                    ),
                                                )
                                            }

                                            // Fullscreen Toggle
                                            IconButton(onClick = onToggleFullscreen) {
                                                Icon(
                                                    imageVector = if (isFullscreen) Icons.Default.FullscreenExit else Icons.Default.Fullscreen,
                                                    contentDescription = "Toggle Fullscreen",
                                                    tint = Color.White,
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        // Playback failure: explain it instead of a blank white or black screen.
                        state?.playbackError?.let { message ->
                            PlaybackErrorCard(
                                message = message,
                                onClose = onClosePlayer,
                                modifier = Modifier.align(Alignment.Center),
                            )
                        }

                        // Skip Intro pill (bottom-right, stays visible independent of the HUD)
                        if (showSkipIntro && activeIntroSegment != null) {
                            val intro = activeIntroSegment
                            Button(
                                onClick = {
                                    triggerInteraction()
                                    dismissedIntroSegmentKey = activeIntroKey
                                    mpvPlayer?.seek(intro.endTicks / 10_000_000.0)
                                },
                                shape = RoundedCornerShape(50),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = Color.White,
                                    contentColor = Color.Black,
                                ),
                                elevation = ButtonDefaults.buttonElevation(defaultElevation = 10.dp),
                                contentPadding = PaddingValues(horizontal = 22.dp, vertical = 12.dp),
                                modifier = Modifier
                                    .align(Alignment.BottomEnd)
                                    .padding(end = 32.dp, bottom = 110.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Default.SkipNext,
                                    contentDescription = null,
                                    modifier = Modifier.size(20.dp),
                                )
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    text = "Skip Intro",
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                        }

                        // Up Next card (bottom-right) with countdown and next episode preview
                        if (inUpNextZone) {
                            val next = nextEpisodeForUpNext
                            if (next != null) {
                                val nextThumbUrl = remember(next.id) {
                                    mediaRepository.getLandscapeImageUrl(next, maxWidth = 480)
                                }
                                val nextEpisodeSubtitle = remember(next.id, item.seriesName) {
                                    buildString {
                                        val series = next.seriesName ?: item.seriesName
                                        if (!series.isNullOrBlank()) append(series)
                                        val season = next.parentIndexNumber
                                        val episode = next.indexNumber
                                        if (season != null && episode != null) {
                                            if (isNotEmpty()) append("  •  ")
                                            append("S$season:E$episode")
                                        }
                                    }
                                }

                                Surface(
                                    shape = RoundedCornerShape(16.dp),
                                    color = Color(0xFF141414).copy(alpha = 0.96f),
                                    contentColor = Color.White,
                                    shadowElevation = 16.dp,
                                    modifier = Modifier
                                        .align(Alignment.BottomEnd)
                                        .padding(end = 32.dp, bottom = 110.dp)
                                        .width(400.dp),
                                ) {
                                    Column(
                                        modifier = Modifier.padding(16.dp),
                                        verticalArrangement = Arrangement.spacedBy(12.dp),
                                    ) {
                                        Text(
                                            text = "Up Next",
                                            style = MaterialTheme.typography.labelMedium,
                                            color = Color.White.copy(alpha = 0.7f),
                                        )

                                        Row(
                                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                        ) {
                                            AsyncImage(
                                                model = nextThumbUrl,
                                                contentDescription = next.name,
                                                contentScale = ContentScale.Crop,
                                                modifier = Modifier
                                                    .width(132.dp)
                                                    .aspectRatio(16f / 9f)
                                                    .clip(RoundedCornerShape(10.dp))
                                                    .background(Color.Black),
                                            )

                                            Column(
                                                verticalArrangement = Arrangement.spacedBy(4.dp),
                                                modifier = Modifier.weight(1f),
                                            ) {
                                                Text(
                                                    text = next.name.orEmpty(),
                                                    style = MaterialTheme.typography.titleSmall,
                                                    fontWeight = FontWeight.Bold,
                                                    color = Color.White,
                                                    maxLines = 2,
                                                    overflow = TextOverflow.Ellipsis,
                                                )
                                                if (nextEpisodeSubtitle.isNotBlank()) {
                                                    Text(
                                                        text = nextEpisodeSubtitle,
                                                        style = MaterialTheme.typography.bodySmall,
                                                        color = Color.White.copy(alpha = 0.7f),
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis,
                                                    )
                                                }
                                                Text(
                                                    text = "Playing in ${upNextCountdownSeconds.coerceAtLeast(0)}s",
                                                    style = MaterialTheme.typography.labelMedium,
                                                    color = MaterialTheme.colorScheme.primary,
                                                )
                                            }
                                        }

                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                        ) {
                                            Button(
                                                onClick = {
                                                    triggerInteraction()
                                                    hasAutoPlayed = true
                                                    onPlayNext?.invoke(next)
                                                },
                                                modifier = Modifier.weight(1f),
                                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                                            ) {
                                                Icon(
                                                    imageVector = Icons.Default.SkipNext,
                                                    contentDescription = null,
                                                    modifier = Modifier.size(18.dp),
                                                )
                                                Spacer(Modifier.width(6.dp))
                                                Text("Play Next", style = MaterialTheme.typography.labelLarge)
                                            }
                                            OutlinedButton(
                                                onClick = {
                                                    triggerInteraction()
                                                    isUpNextCancelled = true
                                                },
                                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                                            ) {
                                                Text("Cancel", style = MaterialTheme.typography.labelLarge)
                                            }
                                        }

                                        if (activeOutroSegment != null) {
                                            TextButton(
                                                onClick = {
                                                    triggerInteraction()
                                                    hasAutoPlayed = true
                                                    onPlayNext?.invoke(next)
                                                },
                                                modifier = Modifier.fillMaxWidth(),
                                            ) {
                                                Text("Skip Credits", style = MaterialTheme.typography.labelLarge)
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        // Subtitle Delay & Sync Dialog
                        if (showSubtitleSyncDialog) {
                            val currentDelay = state?.subtitleDelaySeconds ?: 0.0
                            AlertDialog(
                                onDismissRequest = { showSubtitleSyncDialog = false },
                                title = { Text("Subtitle Sync & Delay") },
                                text = {
                                    Column(
                                        horizontalAlignment = Alignment.CenterHorizontally,
                                        verticalArrangement = Arrangement.spacedBy(16.dp),
                                        modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                                    ) {
                                        Text(
                                            text = "${String.format("%.1f", currentDelay)} s",
                                            style = MaterialTheme.typography.headlineMedium,
                                            fontWeight = FontWeight.Bold,
                                            color = MaterialTheme.colorScheme.primary,
                                        )
                                        Row(
                                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                        ) {
                                            Button(onClick = { mpvPlayer?.adjustSubtitleDelay(-0.5) }) { Text("-500ms") }
                                            Button(onClick = { mpvPlayer?.adjustSubtitleDelay(-0.1) }) { Text("-100ms") }
                                            OutlinedButton(onClick = { mpvPlayer?.setSubtitleDelay(0.0) }) { Text("Reset") }
                                            Button(onClick = { mpvPlayer?.adjustSubtitleDelay(0.1) }) { Text("+100ms") }
                                            Button(onClick = { mpvPlayer?.adjustSubtitleDelay(0.5) }) { Text("+500ms") }
                                        }
                                        Text(
                                            "Tip: Use '-' and '+' keys on your keyboard during playback for fast sync adjustments.",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }
                                },
                                confirmButton = {
                                    Button(onClick = { showSubtitleSyncDialog = false }) {
                                        Text("Done")
                                    }
                                }
                            )
                        }

                        // Live Subtitle Download Dialog (downloads to Jellyfin and injects live via sub-add)
                        if (showSubtitleDialog) {
                            fun performSubtitleSearch(langCode: String) {
                                val normalized = mediaRepository.normalizeSubtitleLanguage(langCode)
                                subtitleLanguage = normalized
                                scope.launch {
                                    isSearchingSubtitles = true
                                    subtitleNotice = null
                                    try {
                                        subtitleResults = mediaRepository.searchRemoteSubtitles(item.id, normalized)
                                        if (subtitleResults.isEmpty()) {
                                            subtitleNotice = "No subtitles found for '$normalized' (check Jellyfin OpenSubtitles/Subdl plugin)"
                                        }
                                    } catch (e: kotlinx.coroutines.CancellationException) {
                                        throw e
                                    } catch (e: Exception) {
                                        Timber.e(e, "Subtitle search failed for '$normalized'")
                                        subtitleResults = emptyList()
                                        subtitleNotice = "Subtitle search failed: ${e.message ?: e::class.simpleName ?: "Unknown error"}"
                                    } finally {
                                        isSearchingSubtitles = false
                                    }
                                }
                            }

                            val filteredSubtitles = remember(subtitleResults, subtitleFilterQuery) {
                                val q = subtitleFilterQuery.trim()
                                if (q.isBlank()) subtitleResults
                                else subtitleResults.filter {
                                    (it.name ?: "").contains(q, ignoreCase = true) ||
                                        (it.comment ?: "").contains(q, ignoreCase = true) ||
                                        (it.providerName ?: "").contains(q, ignoreCase = true)
                                }
                            }

                            AlertDialog(
                                onDismissRequest = { showSubtitleDialog = false },
                                title = { Text("Download Subtitles") },
                                text = {
                                    Column(
                                        modifier = Modifier.fillMaxWidth().heightIn(max = 460.dp),
                                        verticalArrangement = Arrangement.spacedBy(10.dp)
                                    ) {
                                        // Quick preset chips for dut / eng (matching Android languages.xml)
                                        Row(
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                        ) {
                                            FilterChip(
                                                selected = mediaRepository.normalizeSubtitleLanguage(subtitleLanguage) == "dut",
                                                onClick = { performSubtitleSearch("dut") },
                                                label = { Text("Dutch (dut)") },
                                            )
                                            FilterChip(
                                                selected = mediaRepository.normalizeSubtitleLanguage(subtitleLanguage) == "eng",
                                                onClick = { performSubtitleSearch("eng") },
                                                label = { Text("English (eng)") },
                                            )
                                        }

                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                                            modifier = Modifier.fillMaxWidth()
                                        ) {
                                            OutlinedTextField(
                                                value = subtitleLanguage,
                                                onValueChange = { subtitleLanguage = it },
                                                label = { Text("Language Code (nl/nld -> dut, en -> eng)") },
                                                modifier = Modifier.weight(1f),
                                                singleLine = true,
                                            )
                                            Button(
                                                onClick = { performSubtitleSearch(subtitleLanguage) },
                                                enabled = !isSearchingSubtitles,
                                            ) {
                                                Text(if (isSearchingSubtitles) "Searching…" else "Search")
                                            }
                                        }

                                        OutlinedTextField(
                                            value = subtitleFilterQuery,
                                            onValueChange = { subtitleFilterQuery = it },
                                            label = { Text("Filter results (optional title/release query)") },
                                            modifier = Modifier.fillMaxWidth(),
                                            singleLine = true,
                                        )

                                        subtitleNotice?.let {
                                            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
                                        }

                                        if (isSearchingSubtitles) {
                                            Box(modifier = Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                                                CircularProgressIndicator()
                                            }
                                        } else {
                                            LazyColumn(
                                                modifier = Modifier.fillMaxWidth().weight(1f),
                                                verticalArrangement = Arrangement.spacedBy(8.dp)
                                            ) {
                                                items(filteredSubtitles) { sub ->
                                                    ElevatedCard(
                                                        modifier = Modifier.fillMaxWidth(),
                                                        onClick = {
                                                            scope.launch {
                                                                subtitleNotice = "Downloading '${sub.name}'…"
                                                                val beforeIndices = mediaRepository
                                                                    .getExternalSubtitles(item.id, mediaSourceId)
                                                                    .map { it.index }
                                                                    .toSet()

                                                                val ok = mediaRepository.downloadRemoteSubtitle(item.id, sub.id)
                                                                if (ok) {
                                                                    subtitleNotice = "Loading subtitle into MPV…"
                                                                    var newSub: com.vdc.tv.desktop.data.DesktopMediaRepository.ExternalSubtitleInfo? = null
                                                                    for (attempt in 1..5) {
                                                                        delay(1000)
                                                                        val afterSubs = mediaRepository.getExternalSubtitles(item.id, mediaSourceId)
                                                                        newSub = afterSubs.firstOrNull { it.index !in beforeIndices }
                                                                            ?: afterSubs.lastOrNull()
                                                                        if (newSub != null) break
                                                                    }
                                                                    if (newSub != null) {
                                                                        mpvPlayer?.subAdd(
                                                                            url = newSub.url,
                                                                            title = sub.name ?: newSub.title,
                                                                            language = newSub.language ?: mediaRepository.normalizeSubtitleLanguage(subtitleLanguage),
                                                                        )
                                                                        subtitleNotice = "Loaded '${sub.name ?: newSub.title}'!"
                                                                        delay(500)
                                                                        showSubtitleDialog = false
                                                                    } else {
                                                                        subtitleNotice = "Saved on server, but could not locate in media sources after 5 attempts."
                                                                    }
                                                                } else {
                                                                    subtitleNotice = "Failed downloading subtitle."
                                                                }
                                                            }
                                                        }
                                                    ) {
                                                        Column(modifier = Modifier.padding(12.dp)) {
                                                            Text(
                                                                text = sub.name ?: "Unknown Subtitle",
                                                                style = MaterialTheme.typography.titleSmall,
                                                                fontWeight = FontWeight.Bold,
                                                            )
                                                            Text(
                                                                text = "Format: ${sub.format ?: "srt"} • Provider: ${sub.providerName ?: "Remote"} • Downloads: ${sub.downloadCount ?: 0}",
                                                                style = MaterialTheme.typography.bodySmall,
                                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                            )
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                },
                                confirmButton = {
                                    Button(onClick = { showSubtitleDialog = false }) {
                                        Text("Close")
                                    }
                                }
                            )
                        }

                        // Track Selector Dialog (Audio & Subtitles)
                        if (showTrackDialog) {
                            val audioTracks = state?.tracks?.filter { it.type == "audio" } ?: emptyList()
                            val subTracks = state?.tracks?.filter { it.type == "sub" } ?: emptyList()

                            AlertDialog(
                                onDismissRequest = { showTrackDialog = false },
                                title = { Text("Select Audio & Subtitle Tracks") },
                                text = {
                                    LazyColumn(
                                        modifier = Modifier.fillMaxWidth().heightIn(max = 400.dp),
                                        verticalArrangement = Arrangement.spacedBy(16.dp)
                                    ) {
                                        item {
                                            Text("Audio Tracks", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                                        }
                                        items(audioTracks) { track ->
                                            Row(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clickable { mpvPlayer?.selectTrack("audio", track.id) }
                                                    .padding(vertical = 4.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.SpaceBetween,
                                            ) {
                                                Text("${track.id}: ${track.title ?: track.lang ?: "Audio ${track.id}"}")
                                                RadioButton(
                                                    selected = track.isSelected,
                                                    onClick = {
                                                        mpvPlayer?.selectTrack("audio", track.id)
                                                    }
                                                )
                                            }
                                        }

                                        item {
                                            HorizontalDivider()
                                            Text("Subtitle Tracks", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                                        }
                                        item {
                                            Row(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clickable { mpvPlayer?.selectTrack("sub", 0) }
                                                    .padding(vertical = 4.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.SpaceBetween,
                                            ) {
                                                Text("Off (Disable Subtitles)")
                                                RadioButton(
                                                    selected = subTracks.none { it.isSelected },
                                                    onClick = {
                                                        mpvPlayer?.selectTrack("sub", 0)
                                                    }
                                                )
                                            }
                                        }
                                        items(subTracks) { track ->
                                            Row(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clickable { mpvPlayer?.selectTrack("sub", track.id) }
                                                    .padding(vertical = 4.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.SpaceBetween,
                                            ) {
                                                Text("${track.id}: ${track.title ?: track.lang ?: "Subtitle ${track.id}"}")
                                                RadioButton(
                                                    selected = track.isSelected,
                                                    onClick = {
                                                        mpvPlayer?.selectTrack("sub", track.id)
                                                    }
                                                )
                                            }
                                        }
                                    }
                                },
                                confirmButton = {
                                    Button(onClick = { showTrackDialog = false }) {
                                        Text("Close")
                                    }
                                }
                            )
                        }
                    }
                }
            }
        }
    }
}

/**
 * Shown over the video when MPV could not open the stream, so a stall never looks like a freeze.
 */
@Composable
private fun PlaybackErrorCard(message: String, onClose: () -> Unit, modifier: Modifier = Modifier) {
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = Color(0xFF1A1A1A).copy(alpha = 0.97f),
        contentColor = Color.White,
        modifier = modifier.widthIn(max = 640.dp),
    ) {
        Column(
            modifier = Modifier.padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = "This video could not be played",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
            )
            Text(
                text = message,
                style = MaterialTheme.typography.bodySmall,
                color = Color.LightGray,
            )
            Text(
                text = "Engine: MPV (libmpv). The server log and the app log show the same reason.",
                style = MaterialTheme.typography.labelSmall,
                color = Color.Gray,
            )
            Button(onClick = onClose) { Text("Back") }
        }
    }
}

/**
 * Shown when the MPV library is missing or cannot start. Explains where to put the library file.
 */
@Composable
private fun VideoEngineErrorPanel(message: String, onClose: () -> Unit) {
    Box(
        modifier = Modifier.fillMaxSize().background(Color.Black).padding(32.dp),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = Color(0xFF1A1A1A),
            contentColor = Color.White,
            modifier = Modifier.widthIn(max = 720.dp),
        ) {
            Column(modifier = Modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Text(
                    text = "The video player could not start",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    text = "MPV is the video engine of this app. It needs the libmpv library file.",
                    style = MaterialTheme.typography.bodyMedium,
                )
                Text(
                    text = message,
                    style = MaterialTheme.typography.bodySmall,
                    color = Color.LightGray,
                )
                Text(
                    text = "Tip: you can also play this item in your Windows video app. " +
                        "Choose 'System player' in Settings -> Player.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary,
                )
                Button(onClick = onClose) { Text("Back") }
            }
        }
    }
}

/**
 * Transparent, click-through-less overlay window that draws the player HUD on top of the
 * heavyweight AWT video canvas.
 *
 * It is created as a MODELESS dialog on purpose. Compose's [DialogWindow] defaults to a
 * document-modal dialog, and a modal dialog disables its owner window on Windows (like a Win32
 * DialogBox): the owner's title bar minimize/maximize/close buttons grey out and the owner can no
 * longer be moved or resized. A modeless dialog keeps the main window fully usable.
 *
 * The window bounds are copied from the video canvas in screen pixels, so the overlay covers
 * exactly the client area and never the title bar or the resize borders.
 */
@OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class)
@Composable
private fun ModelessOverlayWindow(
    owner: java.awt.Window?,
    bounds: java.awt.Rectangle,
    onCloseRequest: () -> Unit,
    content: @Composable DialogWindowScope.() -> Unit,
) {
    val currentOnCloseRequest by rememberUpdatedState(onCloseRequest)

    DialogWindow(
        visible = true,
        create = {
            val initialBounds = java.awt.Rectangle(bounds)
            ComposeDialog(owner, java.awt.Dialog.ModalityType.MODELESS).also { dialog ->
                dialog.isUndecorated = true
                dialog.isResizable = false
                dialog.isTransparent = true
                dialog.background = AwtColor(0, 0, 0, 0)
                dialog.bounds = initialBounds
                dialog.addWindowListener(object : WindowAdapter() {
                    override fun windowClosing(e: WindowEvent?) {
                        currentOnCloseRequest()
                    }
                })
            }
        },
        dispose = { it.dispose() },
        update = { dialog ->
            if (dialog.bounds != bounds) {
                dialog.bounds = java.awt.Rectangle(bounds)
            }
        },
        content = content,
    )
}

private fun updateCanvasBounds(canvas: Canvas, onBounds: (java.awt.Rectangle) -> Unit) {    SwingUtilities.invokeLater {
        try {
            if (canvas.isShowing) {
                val loc = canvas.locationOnScreen
                onBounds(java.awt.Rectangle(loc.x, loc.y, canvas.width, canvas.height))
            }
        } catch (_: Exception) {}
    }
}

fun formatSeconds(seconds: Double): String {
    val totalSec = seconds.roundToInt()
    val h = totalSec / 3600
    val m = (totalSec % 3600) / 60
    val s = totalSec % 60
    return if (h > 0) {
        String.format("%d:%02d:%02d", h, m, s)
    } else {
        String.format("%02d:%02d", m, s)
    }
}
