package com.vdc.tv.desktop.presentation.components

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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Tv
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.vdc.tv.desktop.presentation.theme.CinemaColors
import org.jellyfin.sdk.model.api.BaseItemDto
import org.jellyfin.sdk.model.api.BaseItemKind

private val NetflixRed = Color(0xFFE50914)

/**
 * 16:9 landscape card used for episodic Home rows (Continue Watching / Next Up).
 *
 * Shows a hover play overlay and an optional Netflix-style progress bar, and keeps the
 * series/episode labels below the thumbnail.
 */
@Composable
fun LandscapeMediaCard(
    item: BaseItemDto,
    imageUrl: String?,
    showProgress: Boolean,
    onClick: () -> Unit,
    onPlay: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val interactionSource = remember { MutableInteractionSource() }
    val hovered by interactionSource.collectIsHoveredAsState()
    val scale by animateFloatAsState(
        targetValue = if (hovered) 1.04f else 1f,
        label = "landscapeCardScale",
    )
    val borderColor by animateColorAsState(
        targetValue = if (hovered) CinemaColors.GlassBorderHover else CinemaColors.GlassBorder,
        label = "landscapeCardBorder",
    )
    val playAlpha by animateFloatAsState(
        targetValue = if (hovered) 1f else 0f,
        label = "landscapePlayAlpha",
    )

    val shape = RoundedCornerShape(10.dp)
    val progress = if (showProgress) progressFraction(item) else null

    Column(
        modifier = modifier
            .width(268.dp)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .hoverable(interactionSource)
            .clickable(onClick = onClick)
            .padding(4.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(
            modifier = Modifier
                .width(260.dp)
                .height(146.dp)
                .clip(shape)
                .background(CinemaColors.Slate)
                .border(1.dp, borderColor, shape),
        ) {
            // Fallback artwork stays visible if the image is missing or fails to load.
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Icon(
                    imageVector = Icons.Default.Tv,
                    contentDescription = null,
                    tint = Color.White.copy(alpha = 0.18f),
                    modifier = Modifier.size(42.dp),
                )
            }

            if (!imageUrl.isNullOrBlank()) {
                // AsyncImage uses higher-res landscape URL parameters provided by DesktopMediaRepository for crisp desktop rendering
                AsyncImage(
                    model = imageUrl,
                    contentDescription = item.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }

            // Subtle bottom gradient for a streaming-card feel.
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(
                                Color.Transparent,
                                Color.Transparent,
                                Color.Black.copy(alpha = 0.28f),
                            )
                        )
                    )
            )

            if (playAlpha > 0.01f) {
                Box(
                    modifier = Modifier
                        .align(Alignment.Center)
                        .size(52.dp)
                        .graphicsLayer { alpha = playAlpha }
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.55f))
                        .border(1.dp, Color.White.copy(alpha = 0.5f), CircleShape)
                        .clickable(onClick = onPlay),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Default.PlayArrow,
                        contentDescription = "Play ${item.name.orEmpty()}",
                        tint = Color.White,
                        modifier = Modifier.size(30.dp),
                    )
                }
            }

            val progressValue = progress
            if (progressValue != null) {
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .height(4.dp)
                        .background(Color.White.copy(alpha = 0.22f)),
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth(progressValue)
                            .fillMaxHeight()
                            .background(NetflixRed),
                    )
                }
            }
        }

        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = displayTitle(item),
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = displaySubtitle(item),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

private fun progressFraction(item: BaseItemDto): Float? {
    val playedPercentage = item.userData?.playedPercentage
    if (playedPercentage != null && playedPercentage > 0.0) {
        return (playedPercentage / 100.0).toFloat().coerceIn(0f, 1f)
    }

    val position = item.userData?.playbackPositionTicks ?: return null
    val runtime = item.runTimeTicks ?: return null
    if (runtime <= 0L) return null
    return (position.toDouble() / runtime.toDouble()).toFloat().coerceIn(0f, 1f)
}

private fun displayTitle(item: BaseItemDto): String {
    if (item.type == BaseItemKind.EPISODE) {
        item.seriesName?.takeIf { it.isNotBlank() }?.let { return it }
    }
    return item.name.orEmpty()
}

private fun displaySubtitle(item: BaseItemDto): String {
    if (item.type == BaseItemKind.EPISODE) {
        val season = item.parentIndexNumber
        val episode = item.indexNumber
        val label = if (season != null && episode != null) "S$season:E$episode" else null
        val episodeName = item.name?.takeIf { it.isNotBlank() }
        return when {
            label != null && episodeName != null -> "$label · $episodeName"
            label != null -> label
            else -> episodeName.orEmpty()
        }
    }

    return buildList {
        item.productionYear?.let { add(it.toString()) }
        val runtimeMinutes = item.runTimeTicks?.let { it / 600_000_000L }
        if (runtimeMinutes != null && runtimeMinutes > 0) add("$runtimeMinutes min")
    }.joinToString(" · ")
}
