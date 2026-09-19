package com.vdc.tv.ui.dialogs

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.tv.material3.Button
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import com.vdc.tv.player.local.R as PlayerLocalR
import com.vdc.tv.presentation.theme.spacings

@Composable
fun SubtitleSyncDialog(
    currentDelay: Double,
    onDelayChanged: (Double) -> Unit,
    onDismissRequest: () -> Unit
) {
    val focusRequester = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        focusRequester.requestFocus()
    }

    Dialog(onDismissRequest = onDismissRequest) {
        Surface(
            shape = MaterialTheme.shapes.large,
            modifier = Modifier.width(350.dp).padding(MaterialTheme.spacings.medium)
        ) {
            Column(
                modifier = Modifier.padding(MaterialTheme.spacings.medium),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text(
                    text = stringResource(id = PlayerLocalR.string.subtitle_sync),
                    style = MaterialTheme.typography.headlineSmall
                )
                Spacer(modifier = Modifier.height(MaterialTheme.spacings.medium))
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center
                ) {
                    Button(
                        onClick = { onDelayChanged(currentDelay - 0.1) },
                        modifier = Modifier.focusRequester(focusRequester)
                    ) {
                        Text("-0.1s")
                    }
                    Text(
                        text = stringResource(id = PlayerLocalR.string.subtitle_delay_value, currentDelay),
                        modifier = Modifier.padding(horizontal = MaterialTheme.spacings.medium),
                        style = MaterialTheme.typography.bodyLarge
                    )
                    Button(onClick = { onDelayChanged(currentDelay + 0.1) }) {
                        Text("+0.1s")
                    }
                }
                Spacer(modifier = Modifier.height(MaterialTheme.spacings.medium))
                Button(
                    onClick = onDismissRequest,
                    modifier = Modifier.width(100.dp)
                ) {
                    Text(text = "Done")
                }
            }
        }
    }
}
