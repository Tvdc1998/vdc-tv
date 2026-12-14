package com.vdc.tv.desktop.presentation.profile

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.vdc.tv.desktop.data.DesktopMediaRepository
import com.vdc.tv.desktop.presentation.components.ProfileAvatar
import com.vdc.tv.desktop.presentation.theme.CinemaColors
import com.vdc.tv.desktop.util.Timber
import kotlinx.coroutines.launch
import org.jellyfin.sdk.model.api.UserDto
import java.util.UUID

/**
 * Netflix / Disney+-style full-screen "Who's Watching?" profile picker.
 */
@Composable
fun ProfileSwitcherScreen(
    mediaRepository: DesktopMediaRepository,
    currentUserId: UUID?,
    onDismiss: () -> Unit,
    onProfileSwitched: (UserDto) -> Unit,
) {
    val scope = rememberCoroutineScope()

    var profiles by remember { mutableStateOf<List<UserDto>>(emptyList()) }
    var isLoading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var activeProfile by remember { mutableStateOf<UserDto?>(null) }

    var pinProfile by remember { mutableStateOf<UserDto?>(null) }
    var pinInput by remember { mutableStateOf("") }
    var pinError by remember { mutableStateOf<String?>(null) }
    var isAuthenticating by remember { mutableStateOf(false) }

    var showCreateDialog by remember { mutableStateOf(false) }
    var isCreating by remember { mutableStateOf(false) }
    var createError by remember { mutableStateOf<String?>(null) }

    val isAdmin = activeProfile?.policy?.isAdministrator == true

    fun refreshProfiles() {
        scope.launch {
            isLoading = true
            loadError = null
            try {
                val loaded = mediaRepository.getServerProfiles()
                profiles = loaded
                activeProfile = loaded.firstOrNull { it.id == currentUserId }
                    ?: mediaRepository.getCurrentProfile()
            } catch (e: Exception) {
                Timber.e(e, "Failed to load server profiles")
                loadError = e.message ?: "Failed to load profiles"
            } finally {
                isLoading = false
            }
        }
    }

    LaunchedEffect(Unit) {
        refreshProfiles()
    }

    fun switchTo(profile: UserDto, password: String) {
        scope.launch {
            isAuthenticating = true
            pinError = null
            try {
                val authenticated = mediaRepository.authenticateProfile(profile, password)
                onProfileSwitched(authenticated)
            } catch (e: Exception) {
                Timber.e(e, "Profile switch failed for '${profile.name}'")
                pinError = "Incorrect PIN or password. Please try again."
            } finally {
                isAuthenticating = false
            }
        }
    }

    fun handleProfileClick(profile: UserDto) {
        if (profile.hasPassword) {
            pinProfile = profile
            pinInput = ""
            pinError = null
        } else {
            switchTo(profile, "")
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CinemaColors.Obsidian),
    ) {
        IconButton(
            onClick = onDismiss,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(24.dp),
        ) {
            Icon(Icons.Default.Close, contentDescription = "Close profile picker", tint = Color.White)
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(48.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Text(
                text = "Who's Watching?",
                style = MaterialTheme.typography.headlineLarge,
                fontWeight = FontWeight.Bold,
                color = Color.White,
            )
            Spacer(Modifier.height(8.dp))
            Text(
                text = "Choose a profile to continue",
                style = MaterialTheme.typography.bodyMedium,
                color = Color.White.copy(alpha = 0.55f),
            )
            Spacer(Modifier.height(40.dp))

            when {
                isLoading -> CircularProgressIndicator(color = Color.White)

                loadError != null -> Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(
                        text = loadError.orEmpty(),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.error,
                    )
                    OutlinedButton(onClick = { refreshProfiles() }) {
                        Text("Retry")
                    }
                }

                else -> LazyRow(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(32.dp, Alignment.CenterHorizontally),
                    contentPadding = PaddingValues(horizontal = 24.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    items(profiles, key = { it.id }) { profile ->
                        SelectableProfileCard(
                            profile = profile,
                            avatarUrl = mediaRepository.getUserAvatarUrl(profile.id, profile.primaryImageTag),
                            isActive = profile.id == currentUserId,
                            enabled = !isAuthenticating,
                            onClick = { handleProfileClick(profile) },
                        )
                    }

                    if (isAdmin) {
                        item(key = "add_profile") {
                            AddProfileTile(
                                enabled = !isAuthenticating,
                                onClick = {
                                    createError = null
                                    showCreateDialog = true
                                },
                            )
                        }
                    }
                }
            }
        }
    }

    val pinTarget = pinProfile
    if (pinTarget != null) {
        AlertDialog(
            onDismissRequest = { if (!isAuthenticating) pinProfile = null },
            containerColor = CinemaColors.SlateElevated,
            title = { Text("Enter PIN for ${pinTarget.name.orEmpty()}") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = pinInput,
                        onValueChange = {
                            pinInput = it
                            pinError = null
                        },
                        label = { Text("PIN or Password") },
                        singleLine = true,
                        enabled = !isAuthenticating,
                        isError = pinError != null,
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    )
                    if (pinError != null) {
                        Text(
                            text = pinError.orEmpty(),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = { switchTo(pinTarget, pinInput) },
                    enabled = !isAuthenticating,
                ) {
                    Text(if (isAuthenticating) "Signing in…" else "Sign In")
                }
            },
            dismissButton = {
                TextButton(
                    onClick = { pinProfile = null },
                    enabled = !isAuthenticating,
                ) {
                    Text("Cancel")
                }
            },
        )
    }

    if (showCreateDialog) {
        CreateProfileDialog(
            isCreating = isCreating,
            error = createError,
            onDismiss = { if (!isCreating) showCreateDialog = false },
            onCreate = { name, pin ->
                scope.launch {
                    isCreating = true
                    createError = null
                    try {
                        mediaRepository.createProfile(name, pin)
                        showCreateDialog = false
                        refreshProfiles()
                    } catch (e: Exception) {
                        Timber.e(e, "Failed to create profile")
                        createError = e.message ?: "Failed to create profile"
                    } finally {
                        isCreating = false
                    }
                }
            },
        )
    }
}

@Composable
private fun SelectableProfileCard(
    profile: UserDto,
    avatarUrl: String?,
    isActive: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val interactionSource = remember { MutableInteractionSource() }
    val hovered by interactionSource.collectIsHoveredAsState()
    val scale by animateFloatAsState(
        targetValue = if (hovered) 1.06f else 1f,
        label = "profileCardScale",
    )
    val borderColor by animateColorAsState(
        targetValue = when {
            hovered -> Color.White
            isActive -> Color.White.copy(alpha = 0.55f)
            else -> CinemaColors.GlassBorder
        },
        label = "profileCardBorder",
    )

    Column(
        modifier = Modifier
            .width(120.dp)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
                alpha = if (enabled) 1f else 0.6f
            }
            .hoverable(interactionSource)
            .clickable(enabled = enabled, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        ProfileAvatar(
            name = profile.name.orEmpty(),
            imageUrl = avatarUrl,
            size = 120.dp,
            borderColor = borderColor,
            borderWidth = if (hovered || isActive) 2.dp else 1.dp,
            showLock = profile.hasPassword,
        )

        Text(
            text = profile.name.orEmpty(),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = if (isActive) FontWeight.Bold else FontWeight.Medium,
            color = Color.White,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )

        if (isActive) {
            Text(
                text = "Active",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.primary,
            )
        }
    }
}

@Composable
private fun AddProfileTile(
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val interactionSource = remember { MutableInteractionSource() }
    val hovered by interactionSource.collectIsHoveredAsState()
    val scale by animateFloatAsState(
        targetValue = if (hovered) 1.06f else 1f,
        label = "addProfileScale",
    )
    val dashColor = if (hovered) Color.White.copy(alpha = 0.75f) else Color.White.copy(alpha = 0.35f)

    Column(
        modifier = Modifier
            .width(120.dp)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
                alpha = if (enabled) 1f else 0.6f
            },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            modifier = Modifier
                .size(120.dp)
                .clip(CircleShape)
                .background(CinemaColors.Slate)
                .drawBehind {
                    drawCircle(
                        color = dashColor,
                        style = Stroke(
                            width = 2.dp.toPx(),
                            pathEffect = PathEffect.dashPathEffect(floatArrayOf(12f, 10f)),
                        ),
                    )
                }
                .hoverable(interactionSource)
                .clickable(enabled = enabled, onClick = onClick),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Icons.Default.Add,
                contentDescription = "Add Profile",
                tint = Color.White.copy(alpha = 0.8f),
                modifier = Modifier.size(44.dp),
            )
        }

        Text(
            text = "Add Profile",
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Medium,
            color = Color.White.copy(alpha = 0.8f),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun CreateProfileDialog(
    isCreating: Boolean,
    error: String?,
    onDismiss: () -> Unit,
    onCreate: (String, String) -> Unit,
) {
    var name by remember { mutableStateOf("") }
    var pin by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = { if (!isCreating) onDismiss() },
        containerColor = CinemaColors.SlateElevated,
        title = { Text("Add Profile") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("Name") },
                    singleLine = true,
                    enabled = !isCreating,
                )
                OutlinedTextField(
                    value = pin,
                    onValueChange = { pin = it },
                    label = { Text("PIN or Password (optional)") },
                    singleLine = true,
                    enabled = !isCreating,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                )
                if (error != null) {
                    Text(
                        text = error,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onCreate(name.trim(), pin) },
                enabled = !isCreating && name.isNotBlank(),
            ) {
                Text(if (isCreating) "Creating…" else "Create")
            }
        },
        dismissButton = {
            TextButton(
                onClick = onDismiss,
                enabled = !isCreating,
            ) {
                Text("Cancel")
            }
        },
    )
}
