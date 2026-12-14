package com.vdc.tv.desktop.data

import java.io.File
import java.util.UUID
import com.vdc.tv.desktop.util.Timber

/**
 * Desktop stub for Room-based ServerDatabase.
 *
 * In a full port you'd use SQLDelight or Exposed to provide the same DAO interface.
 * This stub stores minimal server/user data in-memory and persists to a JSON file.
 *
 * TODO: Replace with SQLDelight-generated DAO for feature parity with Android Room.
 */
class DesktopServerDatabase {
    data class ServerRecord(
        val id: String,
        val name: String,
        val address: String,
    )

    data class UserRecord(
        val id: UUID,
        val serverId: String,
        val name: String,
        val accessToken: String,
    )

    private val servers = mutableListOf<ServerRecord>()
    private val users = mutableListOf<UserRecord>()

    private val dataDir: File = File(System.getProperty("user.home"), ".vdc-tv/data")

    init {
        if (!dataDir.exists()) dataDir.mkdirs()
        load()
    }

    fun getServers(): List<ServerRecord> = servers.toList()

    fun addServer(server: ServerRecord) {
        servers.removeAll { it.id == server.id }
        servers.add(server)
        save()
    }

    fun removeServer(serverId: String) {
        servers.removeAll { it.id == serverId }
        users.removeAll { it.serverId == serverId }
        save()
    }

    fun getUsers(serverId: String): List<UserRecord> =
        users.filter { it.serverId == serverId }

    fun addUser(user: UserRecord) {
        users.removeAll { it.id == user.id }
        users.add(user)
        save()
    }

    fun removeUser(userId: UUID) {
        users.removeAll { it.id == userId }
        save()
    }

    fun getServerWithAddressAndUser(serverId: String): Triple<ServerRecord, String, UserRecord?>? {
        val server = servers.find { it.id == serverId } ?: return null
        val user = users.find { it.serverId == serverId }
        return Triple(server, server.address, user)
    }

    // ---- Persistence (simple JSON) ----

    private fun save() {
        try {
            val sb = StringBuilder()
            sb.appendLine("# VdC TV Desktop Database")
            sb.appendLine("# Servers")
            servers.forEach { s ->
                sb.appendLine("server|${s.id}|${s.name}|${s.address}")
            }
            sb.appendLine("# Users")
            users.forEach { u ->
                sb.appendLine("user|${u.id}|${u.serverId}|${u.name}|${u.accessToken}")
            }
            File(dataDir, "servers.db").writeText(sb.toString())
        } catch (e: Exception) {
            Timber.e(e, "Failed to save database")
        }
    }

    private fun load() {
        val file = File(dataDir, "servers.db")
        if (!file.exists()) return
        try {
            file.readLines().forEach { line ->
                val parts = line.split("|")
                when {
                    parts[0] == "server" && parts.size >= 4 -> {
                        servers.add(ServerRecord(parts[1], parts[2], parts[3]))
                    }
                    parts[0] == "user" && parts.size >= 5 -> {
                        users.add(UserRecord(UUID.fromString(parts[1]), parts[2], parts[3], parts[4]))
                    }
                }
            }
        } catch (e: Exception) {
            Timber.e(e, "Failed to load database")
        }
    }
}
