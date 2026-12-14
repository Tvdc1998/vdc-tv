package com.vdc.tv.desktop.presentation.components

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Tv
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.vdc.tv.desktop.presentation.theme.CinemaColors
import org.jellyfin.sdk.model.api.BaseItemDto
import org.jellyfin.sdk.model.api.BaseItemKind

@Composable
fun MediaPosterCard(
    item: BaseItemDto,
    imageUrl: String?,
    modifier: Modifier = Modifier,
    width: Dp = 150.dp,
    height: Dp = 225.dp,
    onClick: () -> Unit,
) {
    val interactionSource = remember { MutableInteractionSource() }
    val hovered by interactionSource.collectIsHoveredAsState()
    val scale by animateFloatAsState(
        targetValue = if (hovered) 1.03f else 1f,
        label = "posterCardScale",
    )
    val borderColor by animateColorAsState(
        targetValue = if (hovered) CinemaColors.GlassBorderHover else CinemaColors.GlassBorder,
        label = "posterCardBorder",
    )
    val posterShape = RoundedCornerShape(10.dp)

    Column(
        modifier = modifier
            .width(width)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .hoverable(interactionSource)
            .clickable(onClick = onClick)
            .padding(4.dp),
    ) {
        Box(
            modifier = Modifier
                .width(width)
                .height(height)
                .clip(posterShape)
                .background(CinemaColors.Slate)
                .border(1.dp, borderColor, posterShape),
        ) {
            if (imageUrl != null) {
                // AsyncImage uses higher-res URL parameters provided by DesktopMediaRepository for crisp desktop rendering
                AsyncImage(
                    model = imageUrl,
                    contentDescription = item.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                Box(
                    modifier = Modifier.fillMaxSize(),
                    contentAlignment = Alignment.Center,
                ) {
                    val icon = when (item.type) {
                        BaseItemKind.SERIES, BaseItemKind.SEASON, BaseItemKind.EPISODE -> Icons.Default.Tv
                        else -> Icons.Default.Movie
                    }
                    Icon(
                        imageVector = icon,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f),
                        modifier = Modifier.size(48.dp),
                    )
                }
            }

            // Played Indicator badge
            if (item.userData?.played == true) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp)
                        .background(
                            Color.Black.copy(alpha = 0.65f),
                            shape = RoundedCornerShape(12.dp)
                        )
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.CheckCircle,
                        contentDescription = "Played",
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }

            // Unplayed count / Episode count badge
            val unplayedCount = item.userData?.unplayedItemCount
            if (unplayedCount != null && unplayedCount > 0) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp)
                        .background(
                            MaterialTheme.colorScheme.primary,
                            shape = RoundedCornerShape(12.dp)
                        )
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                ) {
                    Text(
                        text = unplayedCount.toString(),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onPrimary,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }

            // Resume playback progress bar
            val playbackPosTicks = item.userData?.playbackPositionTicks
            val runTimeTicks = item.runTimeTicks
            if (playbackPosTicks != null && runTimeTicks != null && runTimeTicks > 0) {
                val progress = (playbackPosTicks.toFloat() / runTimeTicks.toFloat()).coerceIn(0f, 1f)
                LinearProgressIndicator(
                    progress = { progress },
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.BottomCenter)
                        .height(4.dp),
                    color = MaterialTheme.colorScheme.primary,
                    trackColor = Color.Black.copy(alpha = 0.5f),
                )
            }
        }

        Spacer(Modifier.height(6.dp))

        Text(
            text = item.name.orEmpty(),
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            color = MaterialTheme.colorScheme.onSurface,
        )

        val subtext = when (item.type) {
            BaseItemKind.EPISODE -> {
                val s = item.parentIndexNumber
                val e = item.indexNumber
                if (s != null && e != null) "S${s}:E${e}" else item.seriesName.orEmpty()
            }
            BaseItemKind.MOVIE -> item.productionYear?.toString().orEmpty()
            BaseItemKind.SERIES -> item.productionYear?.toString().orEmpty()
            else -> item.productionYear?.toString().orEmpty()
        }

        if (subtext.isNotBlank()) {
            Text(
                text = subtext,
                style = MaterialTheme.typography.bodySmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
