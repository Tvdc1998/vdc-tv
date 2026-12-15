package com.vdc.tv.desktop.presentation.player

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.vdc.tv.desktop.data.DesktopMediaRepository
import com.vdc.tv.desktop.util.Timber
import java.awt.Desktop
import java.net.URI
import org.jellyfin.sdk.model.api.BaseItemDto

/**
 * Fallback player: hands the direct-play stream URL to the app Windows uses for that file type
 * (VLC, the Films & TV app, the browser, …).
 *
 * The alternative is MPV, which is the default and gives the in-app controls. This screen has no
 * seek bar and does not report progress to Jellyfin, because the other app owns playback.
 */
@Composable
fun DesktopSystemPlayerScreen(
    item: BaseItemDto,
    mediaRepository: DesktopMediaRepository,
    onClosePlayer: () -> Unit,
) {
    var status by remember(item.id) { mutableStateOf("Opening the video in your system player…") }

    LaunchedEffect(item.id) {
        try {
            val url = mediaRepository.getDirectPlayStreamUrl(item.id)
            Timber.i("System player: opening $url")
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.BROWSE)) {
                Desktop.getDesktop().browse(URI(url))
                status = "The video is open in the app Windows uses for this file.\n" +
                    "Close that app to stop playback."
            } else {
                status = "This system cannot open a video in an external app."
            }
        } catch (e: Exception) {
            Timber.e(e, "System player failed to open the stream")
            status = "Could not open the video: ${e.message ?: e.javaClass.simpleName}"
        }
    }

    Box(
        modifier = Modifier.fillMaxSize().background(Color.Black).padding(32.dp),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = Color(0xFF1A1A1A),
            contentColor = Color.White,
            modifier = Modifier.widthIn(max = 640.dp),
        ) {
            Column(modifier = Modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Text(
                    text = item.name.orEmpty(),
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                )
                Text(text = status, style = MaterialTheme.typography.bodyMedium, color = Color.LightGray)
                Text(
                    text = "No seek bar and no progress reporting in this mode. " +
                        "Choose 'MPV' in Settings -> Player for the full player.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary,
                )
                Button(onClick = onClosePlayer) { Text("Back") }
            }
        }
    }
}
