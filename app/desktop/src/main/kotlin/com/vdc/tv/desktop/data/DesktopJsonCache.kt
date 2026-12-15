package com.vdc.tv.desktop.data

import java.io.File
import java.security.MessageDigest
import com.vdc.tv.desktop.util.Timber

/**
 * Small disk cache for JSON answers of the Jellyfin API.
 *
 * Each entry is one file: the save time on the first line, the JSON payload after it. The file
 * name is a hash of the cache key, so keys with slashes or spaces are safe.
 */
class DesktopJsonCache(private val dir: File) {

    data class Entry(val savedAtMillis: Long, val payload: String)

    init {
        if (!dir.exists()) dir.mkdirs()
    }

    fun read(key: String): Entry? {
        val file = fileFor(key)
        if (!file.exists()) return null
        return try {
            val text = file.readText()
            val newline = text.indexOf('\n')
            if (newline <= 0) return null
            val savedAt = text.substring(0, newline).trim().toLongOrNull() ?: return null
            Entry(savedAt, text.substring(newline + 1))
        } catch (e: Exception) {
            Timber.w(e, "Failed to read API cache entry for '$key'")
            null
        }
    }

    fun write(key: String, payload: String) {
        try {
            val file = fileFor(key)
            val tmp = File(file.parentFile, file.name + ".tmp")
            tmp.writeText("${System.currentTimeMillis()}\n$payload")
            if (!tmp.renameTo(file)) {
                file.delete()
                if (!tmp.renameTo(file)) tmp.delete()
            }
        } catch (e: Exception) {
            Timber.w(e, "Failed to write API cache entry for '$key'")
        }
    }

    /** Removes every entry, for example after playback changed the watch state. */
    fun clear() {
        try {
            dir.listFiles()?.forEach { it.delete() }
        } catch (e: Exception) {
            Timber.w(e, "Failed to clear API cache: ${e.message}")
        }
    }

    private fun fileFor(key: String): File {
        val digest = MessageDigest.getInstance("SHA-256").digest(key.toByteArray(Charsets.UTF_8))
        val name = digest.joinToString(separator = "") { "%02x".format(it) }.take(32)
        return File(dir, "$name.json")
    }
}
