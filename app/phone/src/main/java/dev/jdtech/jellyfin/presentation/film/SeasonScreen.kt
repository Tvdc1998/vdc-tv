package com.vdc.tv.presentation.film

import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.PreviewScreenSizes
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.vdc.tv.PlayerActivity
import com.vdc.tv.core.presentation.downloader.DownloaderAction
import com.vdc.tv.core.presentation.downloader.DownloaderEvent
import com.vdc.tv.core.presentation.downloader.DownloaderState
import com.vdc.tv.core.presentation.downloader.DownloaderViewModel
import com.vdc.tv.core.presentation.dummy.dummySeason
import com.vdc.tv.film.presentation.manage.EditImagesDialog
import com.vdc.tv.film.presentation.manage.MediaManageButtons
import com.vdc.tv.film.presentation.manage.MediaManageViewModel
import com.vdc.tv.film.presentation.season.SeasonAction
import com.vdc.tv.film.presentation.season.SeasonState
import com.vdc.tv.film.presentation.season.SeasonViewModel
import com.vdc.tv.models.FindroidItem
import com.vdc.tv.presentation.film.components.Direction
import com.vdc.tv.presentation.film.components.EpisodeCard
import com.vdc.tv.presentation.film.components.ItemButtonsBar
import com.vdc.tv.presentation.film.components.ItemHeader
import com.vdc.tv.presentation.film.components.ItemPoster
import com.vdc.tv.presentation.film.components.ItemTopBar
import com.vdc.tv.presentation.theme.FindroidTheme
import com.vdc.tv.presentation.theme.spacings
import com.vdc.tv.presentation.utils.LocalOfflineMode
import com.vdc.tv.presentation.utils.rememberSafePadding
import com.vdc.tv.utils.ObserveAsEvents
import java.util.UUID
import org.jellyfin.sdk.model.api.BaseItemKind

@Composable
fun SeasonScreen(
    seasonId: UUID,
    navigateBack: () -> Unit,
    navigateHome: () -> Unit,
    navigateToItem: (item: FindroidItem) -> Unit,
    navigateToSeries: (seriesId: UUID) -> Unit,
    viewModel: SeasonViewModel = hiltViewModel(),
    downloaderViewModel: DownloaderViewModel = hiltViewModel(),
    manageViewModel: MediaManageViewModel = hiltViewModel(),
) {
    val context = LocalContext.current
    val isOfflineMode = LocalOfflineMode.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    val downloaderState by downloaderViewModel.state.collectAsStateWithLifecycle()
    val manageState by manageViewModel.state.collectAsStateWithLifecycle()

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
                if (isOfflineMode) {
                    navigateBack()
                } else {
                    viewModel.loadSeason(seasonId = seasonId)
                }
            }
            else -> Unit
        }
    }

    SeasonScreenLayout(
        state = state,
        downloaderState = downloaderState,
        isAdministrator = manageState.isAdministrator,
        onEditImages = {
            state.season?.let { season ->
                manageViewModel.openEditImages(itemId = season.id, itemName = season.name)
            }
        },
        onAction = { action ->
            when (action) {
                is SeasonAction.Play -> {
                    val intent = Intent(context, PlayerActivity::class.java)
                    intent.putExtra("itemId", seasonId.toString())
                    intent.putExtra("itemKind", BaseItemKind.SEASON.serialName)
                    context.startActivity(intent)
                }
                is SeasonAction.OnBackClick -> navigateBack()
                is SeasonAction.OnHomeClick -> navigateHome()
                is SeasonAction.NavigateToItem -> navigateToItem(action.item)
                is SeasonAction.NavigateToSeries -> navigateToSeries(action.seriesId)
                else -> Unit
            }
            viewModel.onAction(action)
        },
        onDownloaderAction = { action -> downloaderViewModel.onAction(action) },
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
    downloaderState: DownloaderState,
    isAdministrator: Boolean,
    onEditImages: () -> Unit,
    onAction: (SeasonAction) -> Unit,
    onDownloaderAction: (DownloaderAction) -> Unit,
) {
    val safePadding = rememberSafePadding()

    val paddingStart = safePadding.start + MaterialTheme.spacings.default
    val paddingEnd = safePadding.end + MaterialTheme.spacings.default
    val paddingBottom = safePadding.bottom + MaterialTheme.spacings.default

    val lazyListState = rememberLazyListState()

    Box(modifier = Modifier.fillMaxSize()) {
        state.season?.let { season ->
            LazyColumn(
                modifier = Modifier.fillMaxWidth(),
                state = lazyListState,
                contentPadding = PaddingValues(bottom = paddingBottom),
                verticalArrangement = Arrangement.spacedBy(MaterialTheme.spacings.default),
            ) {
                item {
                    ItemHeader(
                        item = season,
                        lazyListState = lazyListState,
                        content = {
                            Row(
                                modifier =
                                    Modifier.align(Alignment.BottomStart)
                                        .padding(start = paddingStart, end = paddingEnd),
                                verticalAlignment = Alignment.Bottom,
                            ) {
                                ItemPoster(
                                    item = season,
                                    direction = Direction.VERTICAL,
                                    modifier =
                                        Modifier.width(120.dp).clip(MaterialTheme.shapes.small),
                                )
                                Spacer(Modifier.width(MaterialTheme.spacings.medium))
                                Column(modifier = Modifier) {
                                    Text(
                                        text = season.seriesName,
                                        overflow = TextOverflow.Ellipsis,
                                        maxLines = 1,
                                        style = MaterialTheme.typography.bodyLarge,
                                    )
                                    Text(
                                        text = season.name,
                                        overflow = TextOverflow.Ellipsis,
                                        maxLines = 3,
                                        style = MaterialTheme.typography.headlineMedium,
                                    )
                                }
                            }
                        },
                    )
                    Spacer(Modifier.height(MaterialTheme.spacings.default.div(2)))
                    ItemButtonsBar(
                        item = season,
                        downloaderState = downloaderState,
                        onPlayClick = { startFromBeginning ->
                            onAction(SeasonAction.Play(startFromBeginning = startFromBeginning))
                        },
                        onMarkAsPlayedClick = {
                            when (season.played) {
                                true -> onAction(SeasonAction.UnmarkAsPlayed)
                                false -> onAction(SeasonAction.MarkAsPlayed)
                            }
                        },
                        onMarkAsFavoriteClick = {
                            when (season.favorite) {
                                true -> onAction(SeasonAction.UnmarkAsFavorite)
                                false -> onAction(SeasonAction.MarkAsFavorite)
                            }
                        },
                        onTrailerClick = {},
                        onDownloadClick = {},
                        onDownloadCancelClick = {},
                        onDownloadDeleteClick = {
                            onDownloaderAction(DownloaderAction.DeleteSeason(season.id))
                        },
                        modifier =
                            Modifier.padding(start = paddingStart, end = paddingEnd).fillMaxWidth(),
                        canPlay = state.episodes.isNotEmpty(),
                    )
                    if (isAdministrator) {
                        MediaManageButtons(
                            showIdentify = false,
                            onIdentify = {},
                            onEditImages = onEditImages,
                            modifier =
                                Modifier.padding(start = paddingStart, end = paddingEnd),
                        )
                    }
                }
                items(items = state.episodes, key = { episode -> episode.id }) { episode ->
                    EpisodeCard(
                        episode = episode,
                        onClick = { onAction(SeasonAction.NavigateToItem(episode)) },
                        modifier = Modifier.padding(start = paddingStart, end = paddingEnd),
                    )
                }
            }
        } ?: run { CircularProgressIndicator(modifier = Modifier.align(Alignment.Center)) }

        ItemTopBar(
            hasBackButton = true,
            hasHomeButton = true,
            onBackClick = { onAction(SeasonAction.OnBackClick) },
            onHomeClick = { onAction(SeasonAction.OnHomeClick) },
        ) {
            Spacer(modifier = Modifier.width(4.dp))
            state.season?.let { season ->
                Button(
                    onClick = { onAction(SeasonAction.NavigateToSeries(season.seriesId)) },
                    modifier = Modifier.alpha(0.7f),
                    colors =
                        ButtonDefaults.buttonColors(
                            containerColor = Color.Black,
                            contentColor = Color.White,
                        ),
                ) {
                    Text(text = season.seriesName, overflow = TextOverflow.Ellipsis, maxLines = 1)
                }
            }
        }
    }
}

@PreviewScreenSizes
@Composable
private fun SeasonScreenLayoutPreview() {
    FindroidTheme {
        SeasonScreenLayout(
            state = SeasonState(season = dummySeason),
            downloaderState = DownloaderState(),
            isAdministrator = false,
            onEditImages = {},
            onAction = {},
            onDownloaderAction = {},
        )
    }
}
