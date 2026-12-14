package com.vdc.tv.desktop.presentation.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.vdc.tv.desktop.presentation.theme.CinemaColors

private val AvatarGradients = listOf(
    listOf(Color(0xFF3A4390), Color(0xFF161C33)),
    listOf(Color(0xFF7A1F2B), Color(0xFFE50914)),
    listOf(Color(0xFF1F5F6B), Color(0xFF10303A)),
    listOf(Color(0xFF5B3A7A), Color(0xFF241733)),
    listOf(Color(0xFF6B4A1F), Color(0xFF2D1E0C)),
    listOf(Color(0xFF2F5D3A), Color(0xFF142A1B)),
)

private fun avatarGradient(name: String): List<Color> {
    val index = (name.hashCode() and Int.MAX_VALUE) % AvatarGradients.size
    return AvatarGradients[index]
}

/**
 * Circular Jellyfin profile avatar with a deterministic gradient + initial fallback.
 * Optionally shows a small lock badge for PIN-protected profiles.
 */
@Composable
fun ProfileAvatar(
    name: String,
    imageUrl: String?,
    size: Dp,
    modifier: Modifier = Modifier,
    borderColor: Color = CinemaColors.GlassBorder,
    borderWidth: Dp = 1.dp,
    showLock: Boolean = false,
) {
    val initial = name.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "?"
    val gradient = avatarGradient(name)

    Box(modifier = modifier.size(size)) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .clip(CircleShape)
                .background(Brush.linearGradient(gradient))
                .border(borderWidth, borderColor, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = initial,
                color = Color.White,
                fontWeight = FontWeight.Bold,
                fontSize = (size.value * 0.36f).sp,
            )

            if (!imageUrl.isNullOrBlank()) {
                AsyncImage(
                    model = imageUrl,
                    contentDescription = name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }

        if (showLock) {
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .size(size * 0.30f)
                    .clip(CircleShape)
                    .background(CinemaColors.Obsidian)
                    .border(1.dp, Color.White.copy(alpha = 0.30f), CircleShape)
                    .padding(size * 0.06f),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.Default.Lock,
                    contentDescription = "PIN protected",
                    tint = Color.White.copy(alpha = 0.85f),
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }
    }
}
