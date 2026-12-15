package com.vdc.tv.desktop.player.mpv

import com.sun.jna.Callback
import com.sun.jna.Library
import com.sun.jna.Native
import com.sun.jna.Pointer
import com.sun.jna.Structure
import com.sun.jna.ptr.PointerByReference
import java.io.File
import com.vdc.tv.desktop.util.Timber

/**
 * JNA bindings for libmpv (mpv C API).
 */
interface LibMpv : Library {

    companion object {
        const val MPV_FORMAT_NONE = 0
        const val MPV_FORMAT_STRING = 1
        const val MPV_FORMAT_OSD_STRING = 2
        const val MPV_FORMAT_FLAG = 3
        const val MPV_FORMAT_INT64 = 4
        const val MPV_FORMAT_DOUBLE = 5
        const val MPV_FORMAT_NODE = 6

        const val MPV_EVENT_NONE = 0
        const val MPV_EVENT_SHUTDOWN = 1
        const val MPV_EVENT_LOG_MESSAGE = 2
        const val MPV_EVENT_GET_PROPERTY_REPLY = 3
        const val MPV_EVENT_SET_PROPERTY_REPLY = 4
        const val MPV_EVENT_COMMAND_REPLY = 5
        const val MPV_EVENT_START_FILE = 6
        const val MPV_EVENT_END_FILE = 7
        const val MPV_EVENT_FILE_LOADED = 8
        const val MPV_EVENT_IDLE = 11
        const val MPV_EVENT_TICK = 14
        const val MPV_EVENT_SCRIPT_INPUT_DISPATCH = 15
        const val MPV_EVENT_CLIENT_MESSAGE = 16
        const val MPV_EVENT_VIDEO_RECONFIG = 17
        const val MPV_EVENT_AUDIO_RECONFIG = 18
        const val MPV_EVENT_SEEK = 20
        const val MPV_EVENT_PLAYBACK_RESTART = 21
        const val MPV_EVENT_PROPERTY_CHANGE = 22
        const val MPV_EVENT_QUEUE_OVERFLOW = 24
        const val MPV_EVENT_HOOK = 25

        private val isWindows: Boolean =
            System.getProperty("os.name").orEmpty().lowercase().contains("win")

        /** File name of the libmpv library for the current operating system. */
        val libraryFileName: String = if (isWindows) "libmpv-2.dll" else "libmpv.so.2"

        @Volatile
        private var cached: LibMpv? = null

        @Volatile
        private var loadFailure: String? = null

        /**
         * Folders searched for [libraryFileName], in order:
         * 1. the folder of the running program (next to `VdC-TV.exe`)
         * 2. the app resources folder of a packaged Compose app
         * 3. the current working directory
         * 4. `~/.vdc-tv`
         * 5. the development build folder
         */
        fun searchFolders(): List<String> = buildList {
            runCatching {
                ProcessHandle.current().info().command().orElse(null)
            }.getOrNull()?.let { command ->
                java.io.File(command).parentFile?.let { add(it.absolutePath) }
            }
            System.getProperty("compose.application.resources.dir")?.let { add(it) }
            runCatching { java.io.File("").absolutePath }.getOrNull()?.let { add(it) }
            System.getProperty("user.dir")?.let { add(it) }
            System.getProperty("user.home")?.let { add(java.io.File(it, ".vdc-tv").absolutePath) }
            add("D:\\build\\vdc-tv2")
        }.filter { it.isNotBlank() }.distinct()

        /** `true` when the libmpv library can be loaded. */
        fun isAvailable(): Boolean = try {
            load()
            true
        } catch (e: Throwable) {
            false
        }

        /** Explains where to put the library when it cannot be loaded. */
        fun missingLibraryMessage(): String = buildString {
            append("The MPV library '$libraryFileName' was not found.\n\n")
            append("Put it next to VdC-TV.exe (or in %USERPROFILE%\\.vdc-tv on Windows), then start the app again.\n\n")
            append("Searched in:\n")
            searchFolders().forEach { append("  - ").append(it).append('\n') }
            loadFailure?.let { append("\nLast error: ").append(it) }
        }

        fun load(): LibMpv {
            cached?.let { return it }
            synchronized(this) {
                cached?.let { return it }

                for (path in searchFolders()) {
                    val file = java.io.File(path, libraryFileName)
                    if (file.exists()) {
                        Timber.i("Found libmpv at: ${file.absolutePath}")
                        try {
                            return Native.load(file.absolutePath, LibMpv::class.java).also {
                                cached = it
                            }
                        } catch (e: Throwable) {
                            Timber.e(e, "Failed loading libmpv from ${file.absolutePath}")
                            loadFailure = e.message
                        }
                    }
                }

                // Fallback to library name resolution (system PATH)
                Timber.i("Loading mpv-2 via system PATH")
                return try {
                    Native.load("mpv-2", LibMpv::class.java).also { cached = it }
                } catch (e: Throwable) {
                    loadFailure = e.message
                    Timber.e(e, "libmpv is not on the system PATH either")
                    throw IllegalStateException(missingLibraryMessage(), e)
                }
            }
        }
    }

    @Structure.FieldOrder("event_id", "error", "reply_userdata", "data")
    open class MpvEvent : Structure() {
        @JvmField var event_id: Int = 0
        @JvmField var error: Int = 0
        @JvmField var reply_userdata: Long = 0
        @JvmField var data: Pointer? = null

        class ByReference : MpvEvent(), Structure.ByReference
    }

    @Structure.FieldOrder("name", "format", "data")
    open class MpvEventProperty(p: Pointer? = null) : Structure(p) {
        @JvmField var name: String? = null
        @JvmField var format: Int = 0
        @JvmField var data: Pointer? = null

        init {
            if (p != null) {
                read()
            }
        }
    }

    @Structure.FieldOrder("prefix", "level", "text", "log_level")
    open class MpvEventLogMessage(p: Pointer? = null) : Structure(p) {
        @JvmField var prefix: String? = null
        @JvmField var level: String? = null
        @JvmField var text: String? = null
        @JvmField var log_level: Int = 0

        init {
            if (p != null) {
                read()
            }
        }
    }

    @Structure.FieldOrder("reason", "error")
    open class MpvEventEndFile(p: Pointer? = null) : Structure(p) {
        @JvmField var reason: Int = 0
        @JvmField var error: Int = 0

        init {
            if (p != null) {
                read()
            }
        }
    }

    fun mpv_create(): Pointer?
    fun mpv_initialize(handle: Pointer): Int
    fun mpv_destroy(handle: Pointer)
    fun mpv_terminate_destroy(handle: Pointer)

    fun mpv_command(handle: Pointer, args: Array<String?>): Int
    fun mpv_command_string(handle: Pointer, args: String): Int

    fun mpv_set_option(handle: Pointer, name: String, format: Int, data: Pointer): Int
    fun mpv_set_option_string(handle: Pointer, name: String, data: String): Int

    fun mpv_get_property_string(handle: Pointer, name: String): String?
    fun mpv_set_property_string(handle: Pointer, name: String, data: String): Int

    fun mpv_get_property(handle: Pointer, name: String, format: Int, data: Pointer): Int
    fun mpv_set_property(handle: Pointer, name: String, format: Int, data: Pointer): Int

    fun mpv_free(data: Pointer?)

    fun mpv_observe_property(handle: Pointer, reply_userdata: Long, name: String, format: Int): Int
    fun mpv_unobserve_property(handle: Pointer, registered_reply_userdata: Long): Int

    fun mpv_wait_event(handle: Pointer, timeout: Double): MpvEvent.ByReference?
    fun mpv_wakeup(handle: Pointer)
    fun mpv_request_log_messages(handle: Pointer, min_level: String): Int
}
