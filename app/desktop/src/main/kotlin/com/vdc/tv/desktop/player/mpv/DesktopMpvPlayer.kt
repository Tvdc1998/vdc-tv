package com.vdc.tv.desktop.player.mpv

import com.sun.jna.Memory
import com.sun.jna.Native
import com.sun.jna.Pointer
import com.vdc.tv.desktop.util.Timber
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.awt.Canvas
import java.io.File
import kotlin.math.roundToInt
import kotlin.math.roundToLong

data class MpvTrack(
    val id: Int,
    val type: String, // "video", "audio", "sub"
    val title: String?,
    val lang: String?,
    val isSelected: Boolean,
)

data class MpvChapter(
    val title: String?,
    val time: Double,
)

data class MpvState(
    val isPlaying: Boolean = false,
    val positionSeconds: Double = 0.0,
    val durationSeconds: Double = 0.0,
    val volume: Int = 100,
    val isMuted: Boolean = false,
    val subtitleDelaySeconds: Double = 0.0,
    val tracks: List<MpvTrack> = emptyList(),
    val chapters: List<MpvChapter> = emptyList(),
    val isEof: Boolean = false,
    val isFileLoaded: Boolean = false,
    /** Set when MPV could not open or decode the stream; shown in the player UI. */
    val playbackError: String? = null,
)

/**
 * High-level wrapper over LibMpv for desktop playback.
 */
class DesktopMpvPlayer(
    val canvas: Canvas,
    val hwdec: String = "auto",
) {
    private var lib: LibMpv? = null
    private var handle: Pointer? = null
    private var isDestroyed = false

    /** `true` when libmpv loaded and a player instance exists. */
    val isReady: Boolean get() = handle != null

    /** Message that explains why the player could not start, or `null` when it did start. */
    var initError: String? = null
        private set

    private val _state = MutableStateFlow(MpvState())
    val state = _state.asStateFlow()

    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private var eventLoopJob: Job? = null
    private var pendingStartSeekSeconds: Double = 0.0

    private var currentUrl: String? = null
    private var currentStartSeconds: Double = 0.0
    private var retriedWithSoftwareDecoding = false
    private var startupWatchdogJob: Job? = null

    /** `true` when the file opened and the first frame is ready. */
    private var fileLoadedOnce = false

    init {
        try {
            lib = LibMpv.load()
            val mpv = lib!!.mpv_create() ?: throw RuntimeException("mpv_create returned null")
            handle = mpv

            // Embed directly into AWT Canvas window handle (HWND on Windows)
            val ptr = try {
                Native.getComponentPointer(canvas)
            } catch (_: Throwable) {
                null
            }
            val wid = if (ptr != null) Pointer.nativeValue(ptr) else Native.getComponentID(canvas)
            Timber.i("Embedding MPV in AWT Canvas (HWND / componentID: $wid, displayable: ${canvas.isDisplayable})")

            lib!!.mpv_set_option_string(mpv, "wid", wid.toString())
            lib!!.mpv_set_option_string(mpv, "profile", "fast")
            lib!!.mpv_set_option_string(mpv, "vo", "gpu")
            // Force the Direct3D 11 output on Windows. Autodetect sometimes picks a context that
            // fails on some drivers, and then the video window stays blank (or white).
            if (System.getProperty("os.name").orEmpty().lowercase().contains("win")) {
                lib!!.mpv_set_option_string(mpv, "gpu-api", "d3d11")
                lib!!.mpv_set_option_string(mpv, "gpu-context", "d3d11")
            }
            lib!!.mpv_set_option_string(mpv, "hwdec", if (hwdec.isBlank() || hwdec == "auto") "auto-safe" else hwdec)
            // Black surface instead of a white one when no frame can be shown.
            lib!!.mpv_set_option_string(mpv, "background-color", "#000000")
            lib!!.mpv_set_option_string(mpv, "hwdec-codecs", "h264,hevc,mpeg4,mpeg2video,vp8,vp9,av1")
            lib!!.mpv_set_option_string(mpv, "tls-verify", "no")
            lib!!.mpv_set_option_string(mpv, "user-agent", "VdC-TV-Desktop/1.0.2")
            lib!!.mpv_set_option_string(mpv, "keep-open", "always")
            lib!!.mpv_set_option_string(mpv, "cache", "yes")
            lib!!.mpv_set_option_string(mpv, "demuxer-max-bytes", "50M")
            lib!!.mpv_set_option_string(mpv, "demuxer-readahead-secs", "20")
            lib!!.mpv_set_option_string(mpv, "cache-pause-initial", "no")
            lib!!.mpv_set_option_string(mpv, "hr-seek", "default")
            lib!!.mpv_set_option_string(mpv, "sub-auto", "all")
            lib!!.mpv_set_option_string(mpv, "sub-font-size", "45")
            lib!!.mpv_request_log_messages(mpv, "warn")

            val initRes = lib!!.mpv_initialize(mpv)
            if (initRes < 0) {
                Timber.e("mpv_initialize failed with code: $initRes")
            } else {
                Timber.i("libmpv successfully initialized!")
            }

            // Observe essential properties
            lib!!.mpv_observe_property(mpv, 1, "pause", LibMpv.MPV_FORMAT_FLAG)
            lib!!.mpv_observe_property(mpv, 2, "time-pos", LibMpv.MPV_FORMAT_DOUBLE)
            lib!!.mpv_observe_property(mpv, 3, "duration", LibMpv.MPV_FORMAT_DOUBLE)
            lib!!.mpv_observe_property(mpv, 4, "volume", LibMpv.MPV_FORMAT_DOUBLE)
            lib!!.mpv_observe_property(mpv, 5, "mute", LibMpv.MPV_FORMAT_FLAG)
            lib!!.mpv_observe_property(mpv, 6, "sub-delay", LibMpv.MPV_FORMAT_DOUBLE)
            lib!!.mpv_observe_property(mpv, 7, "track-list", LibMpv.MPV_FORMAT_NONE)
            lib!!.mpv_observe_property(mpv, 8, "chapter-list", LibMpv.MPV_FORMAT_NONE)
            lib!!.mpv_observe_property(mpv, 9, "eof-reached", LibMpv.MPV_FORMAT_FLAG)

            startEventLoop()
        } catch (e: Throwable) {
            initError = e.message ?: e.javaClass.simpleName
            Timber.e(e, "Failed to initialize DesktopMpvPlayer: $initError")
        }
    }

    private fun startEventLoop() {
        eventLoopJob = scope.launch {
            val mpv = handle ?: return@launch
            val l = lib ?: return@launch

            while (!isDestroyed && isActive) {
                val event = l.mpv_wait_event(mpv, 0.05) ?: continue
                when (event.event_id) {
                    LibMpv.MPV_EVENT_NONE -> {}
                    LibMpv.MPV_EVENT_FILE_LOADED -> {
                        fileLoadedOnce = true
                        startupWatchdogJob?.cancel()
                        _state.value = _state.value.copy(isFileLoaded = true, playbackError = null)
                        if (pendingStartSeekSeconds > 0.0) {
                            val seekTarget = pendingStartSeekSeconds
                            pendingStartSeekSeconds = 0.0
                            Timber.i("Seeking on file loaded to resume position: $seekTarget s")
                            seek(seekTarget)
                        }
                        refreshTracks()
                        refreshChapters()
                    }
                    LibMpv.MPV_EVENT_LOG_MESSAGE -> {
                        val logPtr = event.data
                        if (logPtr != null) {
                            val logMsg = LibMpv.MpvEventLogMessage(logPtr)
                            Timber.w("[MPV/${logMsg.level}/${logMsg.prefix}] ${logMsg.text?.trimEnd()}")
                        }
                    }
                    LibMpv.MPV_EVENT_PROPERTY_CHANGE -> {
                        val propPtr = event.data
                        if (propPtr != null) {
                            val prop = LibMpv.MpvEventProperty(propPtr)
                            handlePropertyChange(prop.name, prop.format, prop.data)
                        }
                    }
                    LibMpv.MPV_EVENT_END_FILE -> {
                        val endPtr = event.data
                        val endInfo = endPtr?.let { LibMpv.MpvEventEndFile(it) }
                        Timber.w("MPV_EVENT_END_FILE: reason=${endInfo?.reason}, error=${endInfo?.error}")

                        val failed = endInfo != null && (endInfo.reason == 4 || endInfo.error < 0)
                        if (failed && !fileLoadedOnce && !retriedWithSoftwareDecoding) {
                            // Hardware decoding can fail on 10-bit HEVC and some MKV files.
                            // Try one time more with software decoding before giving up.
                            retriedWithSoftwareDecoding = true
                            Timber.w("MPV could not start playback, retrying with software decoding")
                            _state.value = _state.value.copy(
                                playbackError = "Hardware decoding failed. Retrying with software decoding…"
                            )
                            retryWithSoftwareDecoding()
                        } else if (failed && !fileLoadedOnce) {
                            _state.value = _state.value.copy(
                                isEof = true,
                                playbackError = buildString {
                                    append("MPV could not open this video")
                                    append(" (mpv error ")
                                    append(endInfo?.error ?: 0)
                                    append(").\n\n")
                                    append("The server did not send a playable stream. Check that the item has a video file ")
                                    append("and that the stream URL with ApiKey is correct.\n\n")
                                    append(currentUrl ?: "")
                                },
                            )
                        } else {
                            _state.value = _state.value.copy(isEof = true)
                        }
                    }
                }
            }
        }
    }

    private fun handlePropertyChange(name: String?, format: Int, data: Pointer?) {
        if (name == null || data == null) return
        when (name) {
            "pause" -> {
                val paused = data.getInt(0) != 0
                _state.value = _state.value.copy(isPlaying = !paused)
            }
            "time-pos" -> {
                val pos = data.getDouble(0)
                _state.value = _state.value.copy(positionSeconds = pos)
            }
            "duration" -> {
                val dur = data.getDouble(0)
                _state.value = _state.value.copy(durationSeconds = dur)
            }
            "volume" -> {
                val vol = data.getDouble(0).roundToInt()
                _state.value = _state.value.copy(volume = vol)
            }
            "mute" -> {
                val muted = data.getInt(0) != 0
                _state.value = _state.value.copy(isMuted = muted)
            }
            "sub-delay" -> {
                val delay = data.getDouble(0)
                _state.value = _state.value.copy(subtitleDelaySeconds = delay)
            }
            "track-list" -> refreshTracks()
            "chapter-list" -> refreshChapters()
            "eof-reached" -> {
                val eof = data.getInt(0) != 0
                _state.value = _state.value.copy(isEof = eof)
            }
        }
    }

    /** Reloads the current file with hardware decoding turned off. */
    private fun retryWithSoftwareDecoding() {
        val mpv = handle ?: return
        val l = lib ?: return
        val url = currentUrl ?: return
        l.mpv_set_property_string(mpv, "hwdec", "no")
        fileLoadedOnce = false
        pendingStartSeekSeconds = currentStartSeconds
        l.mpv_command(mpv, arrayOf("loadfile", url, "replace"))
        l.mpv_set_property_string(mpv, "pause", "no")
        startStartupWatchdog()
    }

    /** Shows an error message when no frame arrives, so the user never sees a blank player. */
    private fun startStartupWatchdog() {
        startupWatchdogJob?.cancel()
        startupWatchdogJob = scope.launch {
            delay(20_000)
            val st = _state.value
            if (!fileLoadedOnce && st.positionSeconds <= 0.0 && st.playbackError == null) {
                Timber.w("MPV did not start playback within 20 seconds")
                _state.value = st.copy(
                    playbackError = "The video did not start within 20 seconds.\n\n" +
                        "The stream may be slow, or the server refused the request. URL:\n" +
                        (currentUrl ?: "")
                )
            }
        }
    }

    fun loadFile(url: String, startPositionSeconds: Double = 0.0) {
        val mpv = handle ?: return
        val l = lib ?: return
        Timber.i("MPV loading file: $url, startPosition: $startPositionSeconds")
        currentUrl = url
        currentStartSeconds = startPositionSeconds
        fileLoadedOnce = false
        retriedWithSoftwareDecoding = false
        _state.value = _state.value.copy(playbackError = null, isFileLoaded = false, isEof = false)
        pendingStartSeekSeconds = startPositionSeconds
        if (startPositionSeconds > 0.0) {
            l.mpv_set_option_string(mpv, "start", "+$startPositionSeconds")
            l.mpv_set_property_string(mpv, "start", "+$startPositionSeconds")
        }
        l.mpv_command(mpv, arrayOf("loadfile", url, "replace"))
        l.mpv_set_property_string(mpv, "pause", "no")
        startStartupWatchdog()
    }

    fun play() {
        val mpv = handle ?: return
        lib?.mpv_set_property_string(mpv, "pause", "no")
    }

    fun pause() {
        val mpv = handle ?: return
        lib?.mpv_set_property_string(mpv, "pause", "yes")
    }

    fun togglePlayPause() {
        if (_state.value.isPlaying) pause() else play()
    }

    fun seek(seconds: Double) {
        val mpv = handle ?: return
        lib?.mpv_command(mpv, arrayOf("seek", seconds.toString(), "absolute"))
    }

    fun seekRelative(seconds: Double) {
        val mpv = handle ?: return
        lib?.mpv_command(mpv, arrayOf("seek", seconds.toString(), "relative"))
    }

    fun setVolume(volume: Int) {
        val mpv = handle ?: return
        lib?.mpv_set_property_string(mpv, "volume", volume.coerceIn(0, 150).toString())
    }

    fun adjustVolume(delta: Int) {
        setVolume(_state.value.volume + delta)
    }

    // Ported from :player MPVPlayer: Live subtitle injection via sub-add
    fun subAdd(url: String, title: String? = "Extern", language: String? = null) {
        val mpv = handle ?: return
        Timber.i("MPV sub-add: url=$url, title=$title, lang=$language")
        lib?.mpv_command(mpv, arrayOf("sub-add", url, "select", title ?: "Extern", language ?: ""))
        refreshTracks()
    }

    // Ported from :player MPVPlayer: Set subtitle delay in seconds (Double)
    fun setSubtitleDelay(delaySeconds: Double) {
        val mpv = handle ?: return
        Timber.i("Setting sub-delay to: $delaySeconds")
        lib?.mpv_set_property_string(mpv, "sub-delay", delaySeconds.toString())
    }

    fun adjustSubtitleDelay(deltaSeconds: Double) {
        setSubtitleDelay(_state.value.subtitleDelaySeconds + deltaSeconds)
    }

    fun selectTrack(type: String, id: Int) {
        val mpv = handle ?: return
        val prop = when (type) {
            "audio" -> "aid"
            "sub" -> "sid"
            "video" -> "vid"
            else -> return
        }
        val value = if (id <= 0) "no" else id.toString()
        Timber.i("Selecting $prop: $value")
        lib?.mpv_set_property_string(mpv, prop, value)
        refreshTracks()
    }

    private fun refreshTracks() {
        val mpv = handle ?: return
        val l = lib ?: return
        scope.launch {
            val countStr = l.mpv_get_property_string(mpv, "track-list/count")
            val count = countStr?.toIntOrNull() ?: 0
            val list = mutableListOf<MpvTrack>()
            for (i in 0 until count) {
                val id = l.mpv_get_property_string(mpv, "track-list/$i/id")?.toIntOrNull() ?: continue
                val type = l.mpv_get_property_string(mpv, "track-list/$i/type") ?: "unknown"
                val title = l.mpv_get_property_string(mpv, "track-list/$i/title")
                val lang = l.mpv_get_property_string(mpv, "track-list/$i/lang")
                val selected = l.mpv_get_property_string(mpv, "track-list/$i/selected") == "yes"
                list.add(MpvTrack(id, type, title, lang, selected))
            }
            _state.value = _state.value.copy(tracks = list)
        }
    }

    private fun refreshChapters() {
        val mpv = handle ?: return
        val l = lib ?: return
        scope.launch {
            val countStr = l.mpv_get_property_string(mpv, "chapters")
            val count = countStr?.toIntOrNull() ?: 0
            val list = mutableListOf<MpvChapter>()
            for (i in 0 until count) {
                val title = l.mpv_get_property_string(mpv, "chapter-list/$i/title")
                val time = l.mpv_get_property_string(mpv, "chapter-list/$i/time")?.toDoubleOrNull() ?: 0.0
                list.add(MpvChapter(title, time))
            }
            _state.value = _state.value.copy(chapters = list)
        }
    }

    fun destroy() {
        if (isDestroyed) return
        isDestroyed = true
        eventLoopJob?.cancel()
        val mpv = handle
        if (mpv != null) {
            handle = null
            lib?.mpv_terminate_destroy(mpv)
            Timber.i("libmpv instance destroyed")
        }
        scope.cancel()
    }
}
