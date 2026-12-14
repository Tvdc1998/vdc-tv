package com.vdc.tv.ui.dialogs

import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Border
import androidx.tv.material3.Button
import androidx.tv.material3.ButtonDefaults
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.ClickableSurfaceScale
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import com.vdc.tv.core.R
import com.vdc.tv.core.presentation.subtitles.SubtitlesAction
import com.vdc.tv.core.presentation.subtitles.SubtitlesEvent
import com.vdc.tv.core.presentation.subtitles.SubtitlesViewModel
import com.vdc.tv.presentation.theme.spacings
import com.vdc.tv.utils.ObserveAsEvents
import java.util.UUID

@Composable
fun SubtitleDownloadDialog(
    itemId: UUID,
    onSubtitleDownloaded: (url: String, title: String?, language: String?) -> Unit,
    onDismissRequest: () -> Unit,
    viewModel: SubtitlesViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val focusRequester = remember { FocusRequester() }
    var showingLanguageList by remember { mutableStateOf(false) }

    val languages = remember(context) {
        context.resources.getStringArray(com.vdc.tv.settings.R.array.languages).toList()
    }
    val languageValues = remember(context) {
        context.resources.getStringArray(com.vdc.tv.settings.R.array.languages_values).toList()
    }

    val selectedLanguageName = remember(state.selectedLanguage, languages, languageValues) {
        val index = languageValues.indexOf(state.selectedLanguage)
        if (index >= 0 && index < languages.size) languages[index] else state.selectedLanguage
    }

    LaunchedEffect(state.isLoading, showingLanguageList, state.selectedLanguage) {
        if (!state.isLoading) {
            focusRequester.requestFocus()
        }
    }

    LaunchedEffect(itemId) {
        viewModel.setItemId(itemId)
    }

    ObserveAsEvents(viewModel.events) { event ->
        when (event) {
            is SubtitlesEvent.SubtitleDownloading -> {
                Toast.makeText(context, context.getString(R.string.downloading_subtitle), Toast.LENGTH_SHORT).show()
            }
            is SubtitlesEvent.SubtitleDownloaded -> {
                Toast.makeText(context, context.getString(R.string.subtitle_downloaded), Toast.LENGTH_SHORT).show()
                onSubtitleDownloaded(event.url, event.title, event.language)
                onDismissRequest()
            }
            is SubtitlesEvent.Error -> {
                Toast.makeText(context, event.message, Toast.LENGTH_SHORT).show()
            }
        }
    }

    Dialog(onDismissRequest = onDismissRequest) {
        Surface(
            modifier = Modifier.fillMaxWidth(0.9f),
            shape = MaterialTheme.shapes.large,
        ) {
            Column(modifier = Modifier.padding(MaterialTheme.spacings.medium)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = stringResource(R.string.download_subtitles),
                        style = MaterialTheme.typography.headlineMedium,
                    )

                    Button(
                        onClick = { showingLanguageList = !showingLanguageList },
                        shape = ButtonDefaults.shape(shape = RoundedCornerShape(8.dp)),
                    ) {
                        Text(
                            text = if (showingLanguageList) "Close List"
                            else (selectedLanguageName ?: stringResource(R.string.select_language))
                        )
                    }
                }

                Spacer(modifier = Modifier.height(MaterialTheme.spacings.medium))

                if (showingLanguageList || state.selectedLanguage == null) {
                    LanguageList(
                        languages = languages,
                        languageValues = languageValues,
                        onLanguageClick = { languageCode ->
                            viewModel.onAction(SubtitlesAction.OnLanguageSelected(languageCode))
                            showingLanguageList = false
                        },
                        focusRequester = focusRequester
                    )
                } else if (state.isLoading && state.remoteSubtitles.isEmpty()) {
                    Box(modifier = Modifier.fillMaxWidth().height(200.dp), contentAlignment = Alignment.Center) {
                        Text(text = stringResource(R.string.searching_subtitles))
                    }
                } else {
                    SubtitleList(
                        subtitles = state.remoteSubtitles,
                        isLoading = state.isLoading,
                        onSubtitleClick = { viewModel.onAction(SubtitlesAction.OnSubtitleSelected(it)) },
                        focusRequester = focusRequester
                    )
                }
            }
        }
    }
}

@Composable
private fun LanguageList(
    languages: List<String>,
    languageValues: List<String>,
    onLanguageClick: (String) -> Unit,
    focusRequester: FocusRequester
) {
    LazyColumn(
        verticalArrangement = Arrangement.spacedBy(MaterialTheme.spacings.small),
        contentPadding = PaddingValues(vertical = MaterialTheme.spacings.extraSmall),
    ) {
        item {
            Text(
                text = stringResource(R.string.select_language),
                style = MaterialTheme.typography.titleMedium,
            )
        }
        itemsIndexed(languages.zip(languageValues)) { index, (name, value) ->
            Surface(
                onClick = { onLanguageClick(value) },
                modifier = if (index == 0) Modifier.focusRequester(focusRequester) else Modifier,
                shape = ClickableSurfaceDefaults.shape(shape = RoundedCornerShape(4.dp)),
                colors = ClickableSurfaceDefaults.colors(
                    containerColor = Color.Transparent,
                    focusedContainerColor = Color.Transparent,
                ),
                border = ClickableSurfaceDefaults.border(
                    focusedBorder = Border(
                        BorderStroke(4.dp, Color.White),
                        shape = RoundedCornerShape(10.dp),
                    )
                ),
                scale = ClickableSurfaceScale.None,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.padding(MaterialTheme.spacings.small),
                ) {
                    Text(text = name, style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
    }
}

@Composable
private fun SubtitleList(
    subtitles: List<com.vdc.tv.models.RemoteSubtitleDto>,
    isLoading: Boolean,
    onSubtitleClick: (com.vdc.tv.models.RemoteSubtitleDto) -> Unit,
    focusRequester: FocusRequester
) {
    LazyColumn(
        verticalArrangement = Arrangement.spacedBy(MaterialTheme.spacings.small),
        contentPadding = PaddingValues(vertical = MaterialTheme.spacings.extraSmall),
    ) {
        if (isLoading) {
            item {
                Box(modifier = Modifier.fillMaxWidth().height(100.dp), contentAlignment = Alignment.Center) {
                    Text(text = stringResource(R.string.searching_subtitles))
                }
            }
        } else if (subtitles.isEmpty()) {
            item {
                Text(text = stringResource(R.string.no_subtitles_found))
            }
        }

        itemsIndexed(subtitles) { index, subtitle ->
            Surface(
                onClick = { onSubtitleClick(subtitle) },
                modifier = if (index == 0) Modifier.focusRequester(focusRequester) else Modifier,
                shape = ClickableSurfaceDefaults.shape(shape = RoundedCornerShape(4.dp)),
                colors = ClickableSurfaceDefaults.colors(
                    containerColor = Color.Transparent,
                    focusedContainerColor = Color.Transparent,
                ),
                border = ClickableSurfaceDefaults.border(
                    focusedBorder = Border(
                        BorderStroke(4.dp, Color.White),
                        shape = RoundedCornerShape(10.dp),
                    )
                ),
                scale = ClickableSurfaceScale.None,
            ) {
                Column(
                    modifier = Modifier.padding(MaterialTheme.spacings.small),
                ) {
                    Text(
                        text = subtitle.name ?: "Unknown Subtitle",
                        style = MaterialTheme.typography.bodyLarge,
                    )
                    Text(
                        text = "${subtitle.providerName ?: "Unknown"} - ${subtitle.format ?: "SRT"}",
                        style = MaterialTheme.typography.bodySmall,
                        color = Color.Gray
                    )
                }
            }
        }
    }
}
