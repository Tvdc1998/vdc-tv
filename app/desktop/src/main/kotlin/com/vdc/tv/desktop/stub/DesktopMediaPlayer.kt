package com.vdc.tv.desktop.stub

import com.vdc.tv.desktop.util.Timber

/**
 * Stub for Android ExoPlayer / Media3 player.
 *
 * On desktop, media playback would use:
 * - VLC4J (libVLC bindings for Java)
 * - mpv via JNI (mpv is already used in the Android version)
 * - JavaFX MediaPlayer
 * - Or embedding a native player via JNI/JNA
 *
 * This stub provides the interface so the UI code compiles.
 *
 * TODO: Integrate vlcj or mpv-java for actual desktop playback.
 */
class DesktopMediaPlayer {

    enum class PlaybackState {
        IDLE,
        BUFFERING,
        READY,
        ENDED,
    }

    var playbackState: PlaybackState = PlaybackState.IDLE
        private set

    var isPlaying: Boolean = false
        private set

    var currentPositionMs: Long = 0L
        private set

    var durationMs: Long = 0L
        private set

    var playbackSpeed: Float = 1.0f
        private set

    private var mediaUrl: String? = null
    private val listeners = mutableListOf<Listener>()

    interface Listener {
        fun onPlaybackStateChanged(state: PlaybackState) {}
        fun onIsPlayingChanged(isPlaying: Boolean) {}
        fun onPositionChanged(positionMs: Long) {}
        fun onMediaItemTransition(url: String?) {}
    }

    fun addListener(listener: Listener) {
        listeners.add(listener)
    }

    fun removeListener(listener: Listener) {
        listeners.remove(listener)
    }

    /**
     * Stub: would load and prepare media for playback.
     */
    fun setMediaItem(url: String) {
        mediaUrl = url
        playbackState = PlaybackState.BUFFERING
        Timber.i("Desktop player stub: media set to $url")
        listeners.forEach { it.onPlaybackStateChanged(playbackState) }
        // TODO: Initialize actual player
        // After real initialization, would transition to READY
    }

    /**
     * Stub: would start playback.
     */
    fun play() {
        isPlaying = true
        Timber.i("Desktop player stub: play")
        listeners.forEach { it.onIsPlayingChanged(true) }
    }

    /**
     * Stub: would pause playback.
     */
    fun pause() {
        isPlaying = false
        Timber.i("Desktop player stub: pause")
        listeners.forEach { it.onIsPlayingChanged(false) }
    }

    /**
     * Stub: would seek to a position.
     */
    fun seekTo(positionMs: Long) {
        currentPositionMs = positionMs
        Timber.i("Desktop player stub: seek to ${positionMs}ms")
        listeners.forEach { it.onPositionChanged(positionMs) }
    }

    /**
     * Stub: would set playback speed.
     */
    fun setPlaybackSpeed(speed: Float) {
        playbackSpeed = speed
        Timber.i("Desktop player stub: speed set to $speed")
    }

    /**
     * Stub: would release player resources.
     */
    fun release() {
        isPlaying = false
        playbackState = PlaybackState.IDLE
        mediaUrl = null
        listeners.clear()
        Timber.i("Desktop player stub: released")
    }
}
