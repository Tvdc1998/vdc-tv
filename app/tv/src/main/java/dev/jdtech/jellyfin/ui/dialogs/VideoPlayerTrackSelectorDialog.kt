package com.vdc.tv.ui.dialogs

import android.os.Parcelable
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.media3.common.C
import androidx.tv.material3.Border
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.ClickableSurfaceScale
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.RadioButton
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import com.vdc.tv.core.R as CoreR
import com.vdc.tv.player.core.domain.models.Track
import com.vdc.tv.player.local.R as PlayerLocalR
import com.vdc.tv.presentation.theme.FindroidTheme
import com.vdc.tv.presentation.theme.spacings
import kotlinx.parcelize.Parcelize

@Parcelize
data class VideoPlayerTrackSelectorDialogResult(val trackType: @C.TrackType Int, val index: Int) :
    Parcelable

@Composable
fun VideoPlayerTrackSelectorDialog(
    trackType: @C.TrackType Int,
    tracks: Array<Track>,
    onTrackSelected: (VideoPlayerTrackSelectorDialogResult) -> Unit,
    onDismissRequest: () -> Unit,
) {
    val dialogTitle =
        when (trackType) {
            C.TRACK_TYPE_AUDIO -> PlayerLocalR.string.select_audio_track
            C.TRACK_TYPE_TEXT -> PlayerLocalR.string.select_subtitle_track
            else -> CoreR.string.unknown_error
        }
    
    val focusRequester = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        focusRequester.requestFocus()
    }

    Dialog(onDismissRequest = onDismissRequest) {
        Surface(
            modifier = Modifier.fillMaxWidth(0.9f).heightIn(max = 500.dp),
            shape = MaterialTheme.shapes.large,
        ) {
            Column(modifier = Modifier.padding(MaterialTheme.spacings.medium)) {
                Text(
                    text = stringResource(id = dialogTitle),
                    style = MaterialTheme.typography.headlineMedium,
                )
                Spacer(modifier = Modifier.height(MaterialTheme.spacings.medium))
                LazyColumn(
                    verticalArrangement =
                        Arrangement.spacedBy(
                            MaterialTheme.spacings.medium - MaterialTheme.spacings.extraSmall
                        ),
                    contentPadding = PaddingValues(vertical = MaterialTheme.spacings.extraSmall),
                ) {
                    itemsIndexed(tracks) { index, track ->
                        Surface(
                            onClick = {
                                onTrackSelected(VideoPlayerTrackSelectorDialogResult(trackType, track.id))
                            },
                            enabled = track.supported,
                            modifier = if (index == 0) Modifier.focusRequester(focusRequester) else Modifier,
                            shape = ClickableSurfaceDefaults.shape(shape = RoundedCornerShape(4.dp)),
                            colors =
                                ClickableSurfaceDefaults.colors(
                                    containerColor = Color.Transparent,
                                    focusedContainerColor = Color.Transparent,
                                    disabledContainerColor = Color.Transparent,
                                ),
                            border =
                                ClickableSurfaceDefaults.border(
                                    focusedBorder =
                                        Border(
                                            BorderStroke(4.dp, Color.White),
                                            shape = RoundedCornerShape(10.dp),
                                        )
                                ),
                            scale = ClickableSurfaceScale.None,
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.padding(MaterialTheme.spacings.extraSmall),
                            ) {
                                RadioButton(selected = track.selected, onClick = null, enabled = true)
                                Spacer(modifier = Modifier.width(MaterialTheme.spacings.medium))
                                Text(
                                    text =
                                        listOf(track.label, track.language, track.codec)
                                            .mapNotNull { it }
                                            .joinToString(" - ")
                                            .ifEmpty { stringResource(id = PlayerLocalR.string.none) },
                                    style = MaterialTheme.typography.bodyLarge,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Preview
@Composable
private fun VideoPlayerTrackSelectorDialogPreview() {
    FindroidTheme {
        VideoPlayerTrackSelectorDialog(
            trackType = C.TRACK_TYPE_AUDIO,
            tracks =
                arrayOf(
                    Track(
                        id = 0,
                        label = null,
                        language = "English",
                        codec = "flac",
                        selected = true,
                        supported = true,
                    ),
                    Track(
                        id = 0,
                        label = null,
                        language = "Japanese",
                        codec = "flac",
                        selected = false,
                        supported = true,
                    ),
                    Track(
                        id = 0,
                        label = null,
                        language = "English",
                        codec = "truehd",
                        selected = false,
                        supported = false,
                    ),
                ),
            onTrackSelected = {},
            onDismissRequest = {},
        )
    }
}
