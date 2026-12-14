package com.vdc.tv.desktop.presentation

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.vdc.tv.desktop.data.DesktopServerDatabase
import com.vdc.tv.desktop.di.DesktopDependencies
import com.vdc.tv.desktop.util.Timber
import kotlinx.coroutines.launch

/**
 * Setup screen for initial server connection.
 * Desktop equivalent of the Android setup flow (WelcomeScreen → AddServer → Login).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SetupScreen(
    deps: DesktopDependencies,
    onSetupComplete: () -> Unit,
) {
    var serverUrl by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var isConnecting by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    Box(
        modifier = Modifier.fillMaxSize(),
        contentAlignment = Alignment.Center,
    ) {
        Card(
            modifier = Modifier.width(480.dp).padding(32.dp),
        ) {
            Column(
                modifier = Modifier.padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Text(
                    "Welcome to VdC TV",
                    style = MaterialTheme.typography.headlineMedium,
                )
                Text(
                    "Connect to your Jellyfin server to get started.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )

                Spacer(Modifier.height(8.dp))

                OutlinedTextField(
                    value = serverUrl,
                    onValueChange = { serverUrl = it },
                    label = { Text("Server URL") },
                    placeholder = { Text("https://jellyfin.example.com") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                )

                OutlinedTextField(
                    value = username,
                    onValueChange = { username = it },
                    label = { Text("Username") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                )

                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    label = { Text("Password") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                )

                errorMessage?.let { error ->
                    Text(
                        text = error,
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }

                Spacer(Modifier.height(8.dp))

                Button(
                    onClick = {
                        if (serverUrl.isBlank()) {
                            errorMessage = "Please enter a server URL"
                            return@Button
                        }
                        isConnecting = true
                        errorMessage = null

                        scope.launch {
                            try {
                                // Test connection with the Jellyfin SDK
                                val normalizedUrl = serverUrl.trim().trimEnd('/')
                                deps.jellyfinApi.updateServer(normalizedUrl, null)
                                val info = deps.jellyfinApi.systemApi.getPublicSystemInfo()

                                // Connection successful — save server
                                val serverId = info.content.id ?: java.util.UUID.randomUUID().toString()
                                deps.serverDatabase.addServer(
                                    DesktopServerDatabase.ServerRecord(
                                        id = serverId,
                                        name = info.content.serverName ?: "Jellyfin Server",
                                        address = normalizedUrl,
                                    )
                                )
                                deps.appPreferences.setString("pref_current_server", serverId)

                                // If credentials provided, attempt login
                                if (username.isNotBlank()) {
                                    val authResult = deps.jellyfinApi.userApi.authenticateUserByName(
                                        org.jellyfin.sdk.model.api.AuthenticateUserByName(
                                            username = username,
                                            pw = password,
                                        )
                                    )
                                    val userId = authResult.content.user?.id
                                    val token = authResult.content.accessToken
                                    if (userId != null && token != null) {
                                        deps.jellyfinApi.updateServer(normalizedUrl, token)
                                        deps.jellyfinApi.userId = userId
                                        deps.appPreferences.currentUserId = userId
                                        deps.appPreferences.currentUserName = username
                                        deps.appPreferences.accessToken = token
                                        deps.serverDatabase.addUser(
                                            DesktopServerDatabase.UserRecord(
                                                id = userId,
                                                serverId = serverId,
                                                name = username,
                                                accessToken = token,
                                            )
                                        )
                                    }
                                }

                                Timber.i("Connected to server: ${info.content.serverName}")
                                onSetupComplete()
                            } catch (e: Exception) {
                                Timber.e(e, "Failed to connect to server")
                                errorMessage = "Connection failed: ${e.message}"
                            } finally {
                                isConnecting = false
                            }
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !isConnecting,
                ) {
                    if (isConnecting) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(20.dp),
                            strokeWidth = 2.dp,
                        )
                        Spacer(Modifier.width(8.dp))
                    }
                    Text(if (isConnecting) "Connecting…" else "Connect")
                }
            }
        }
    }
}
