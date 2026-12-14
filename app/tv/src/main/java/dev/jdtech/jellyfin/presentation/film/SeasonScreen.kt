package com.vdc.tv.presentation.film

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.tooling.preview.Preview
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.tv.material3.Button
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.vdc.tv.core.R as CoreR
import com.vdc.tv.core.presentation.downloader.DownloaderAction
import com.vdc.tv.core.presentation.downloader.DownloaderEvent
import com.vdc.tv.core.presentation.downloader.DownloaderViewModel
import com.vdc.tv.core.presentation.dummy.dummyEpisodes
import com.vdc.tv.core.presentation.dummy.dummySeason
import com.vdc.tv.film.presentation.manage.EditImagesDialog
import com.vdc.tv.film.presentation.manage.MediaManageViewModel
import com.vdc.tv.film.presentation.season.SeasonAction
import com.vdc.tv.film.presentation.season.SeasonState
import com.vdc.tv.film.presentation.season.SeasonViewModel

import com.vdc.tv.models.isDownloaded
import com.vdc.tv.presentation.theme.FindroidTheme
import com.vdc.tv.presentation.theme.spacings
import com.vdc.tv.ui.components.EpisodeCard
import com.vdc.tv.utils.ObserveAsEvents
import java.util.UUID

@Composable
fun SeasonScreen(
    seasonId: UUID,
    navigateToPlayer: (itemId: UUID) -> Unit,
    viewModel: SeasonViewModel = hiltViewModel(),
    downloaderViewModel: DownloaderViewModel = hiltViewModel(),
    manageViewModel: MediaManageViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsState()
    val manageState by manageViewModel.state.collectAsState()

    LaunchedEffect(true) { viewModel.loadSeason(seasonId = seasonId) }
    LaunchedEffect(true) { manageViewModel.refreshAdministrator() }
    LaunchedEffect(manageState.dataVersion) {
        if (manageState.dataVersion > 0) viewModel.loadSeason(seasonId = seasonId)
    }

    LaunchedEffect(state.season) {
        state.season?.let { season -> downloaderViewModel.update(season) }
    }

    ObserveAsEvents(downloaderViewModel.events) { event ->
        when (event) {
            is DownloaderEvent.Deleted -> {
                viewModel.loadSeason(seasonId = seasonId)
            }
            else -> Unit
        }
    }

    SeasonScreenLayout(
        state = state,
        isAdministrator = manageState.isAdministrator,
        onEditImages = {
            state.season?.let { season ->
                manageViewModel.openEditImages(itemId = season.id, itemName = season.name)
            }
        },
        onAction = { action ->
            when (action) {
                is SeasonAction.NavigateToItem -> navigateToPlayer(action.item.id)
                else -> Unit
            }
            viewModel.onAction(action)
        },
        onDownloaderAction = { action -> downloaderViewModel.onAction(action) }
    )

    manageState.images?.let { dialogState ->
        EditImagesDialog(
            state = dialogState,
            onDismiss = { manageViewModel.closeEditImages() },
            onRetryCurrent = manageViewModel::retryCurrentImages,
            onDeleteImage = manageViewModel::deleteCurrentImage,
            onOpenPicker = manageViewModel::openImagePicker,
            onClosePicker = manageViewModel::closeImagePicker,
            onSelectType = manageViewModel::selectImageType,
            onIncludeAllLanguagesChange = manageViewModel::setIncludeAllLanguages,
            onDownload = manageViewModel::downloadRemoteImage,
        )
    }
}

@Composable
private fun SeasonScreenLayout(
    state: SeasonState,
    isAdministrator: Boolean,
    onEditImages: () -> Unit,
    onAction: (SeasonAction) -> Unit,
    onDownloaderAction: (DownloaderAction) -> Unit,
) {
    Box(modifier = Modifier.fillMaxSize()) {
        state.season?.let { season ->
            Row(modifier = Modifier.fillMaxSize()) {
                Column(
                    modifier =
                        Modifier.weight(1f)
                            .padding(
                                start = MaterialTheme.spacings.extraLarge,
                                top = MaterialTheme.spacings.large,
                                end = MaterialTheme.spacings.large,
                            )
                ) {
                    Text(text = season.name, style = MaterialTheme.typography.displayMedium)
                    Text(text = season.seriesName, style = MaterialTheme.typography.headlineMedium)
                    Spacer(modifier = Modifier.height(MaterialTheme.spacings.medium))
                    Row(horizontalArrangement = Arrangement.spacedBy(MaterialTheme.spacings.medium)) {
                        Button(onClick = { onAction(SeasonAction.Play()) }) {
                            Icon(
                                painter = painterResource(id = CoreR.drawable.ic_play),
                                contentDescription = null,
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(text = stringResource(id = CoreR.string.play))
                        }
                        if (isAdministrator) {
                            Button(onClick = onEditImages) {
                                Text(text = "Edit Images")
                            }
                        }
                        if (season.isDownloaded()) {
                            Button(
                                onClick = {
                                    onDownloaderAction(DownloaderAction.DeleteSeason(season.id))
                                }
                            ) {
                                Icon(
                                    painter = painterResource(id = CoreR.drawable.ic_trash),
                                    contentDescription = null,
                                )
                                Spacer(modifier = Modifier.width(6.dp))
                                Text(text = stringResource(id = CoreR.string.delete_download))
                            }
                        }
                    }
                }
                LazyColumn(
                    contentPadding =
                        PaddingValues(
                            top = MaterialTheme.spacings.large,
                            bottom = MaterialTheme.spacings.large,
                        ),
                    verticalArrangement = Arrangement.spacedBy(MaterialTheme.spacings.medium),
                    modifier = Modifier.weight(2f).padding(end = MaterialTheme.spacings.extraLarge),
                ) {
                    items(state.episodes) { episode ->
                        EpisodeCard(
                            episode = episode,
                            onClick = { onAction(SeasonAction.NavigateToItem(episode)) },
                        )
                    }
                }
            }
        } ?: run { CircularProgressIndicator(modifier = Modifier.align(Alignment.Center)) }
    }
}

@Preview(device = "id:tv_1080p")
@Composable
private fun SeasonScreenLayoutPreview() {
    FindroidTheme {
        SeasonScreenLayout(
            state = SeasonState(season = dummySeason, episodes = dummyEpisodes),
            isAdministrator = false,
            onEditImages = {},
            onAction = {},
            onDownloaderAction = {},
        )
    }
}
