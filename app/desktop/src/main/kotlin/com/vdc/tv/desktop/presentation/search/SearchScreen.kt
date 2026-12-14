package com.vdc.tv.desktop.presentation.search

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.vdc.tv.desktop.data.DesktopMediaRepository
import com.vdc.tv.desktop.presentation.components.MediaPosterCard
import kotlinx.coroutines.delay
import org.jellyfin.sdk.model.api.BaseItemDto
import org.jellyfin.sdk.model.api.BaseItemKind
import java.util.UUID

/**
 * Quick filters shown above the search results.
 *
 * [itemTypes] is null for "All" so the server searches every item type.
 */
private enum class SearchFilter(
    val label: String,
    val itemTypes: List<BaseItemKind>?,
) {
    ALL("All", null),
    MOVIES("Movies", listOf(BaseItemKind.MOVIE)),
    SERIES("Series", listOf(BaseItemKind.SERIES)),
    EPISODES("Episodes", listOf(BaseItemKind.EPISODE)),
    MUSIC(
        "Music",
        listOf(
            BaseItemKind.AUDIO,
            BaseItemKind.MUSIC_ALBUM,
            BaseItemKind.MUSIC_VIDEO,
        ),
    ),
}

@Composable
fun SearchScreen(
    mediaRepository: DesktopMediaRepository,
    onItemClick: (UUID) -> Unit,
    focusRequestToken: Int = 0,
) {
    var query by remember { mutableStateOf("") }
    var searchResults by remember { mutableStateOf<List<BaseItemDto>>(emptyList()) }
    var isSearching by remember { mutableStateOf(false) }
    var selectedFilter by remember { mutableStateOf(SearchFilter.ALL) }
    var searchError by remember { mutableStateOf<String?>(null) }
    val focusRequester = remember { FocusRequester() }

    // Ctrl+K (or any other caller bumping the token) focuses the search box.
    LaunchedEffect(focusRequestToken) {
        if (focusRequestToken > 0) {
            withFrameNanos { }
            focusRequester.requestFocus()
        }
    }

    // Debounced search, re-run when the query or quick filter changes.
    LaunchedEffect(query, selectedFilter) {
        if (query.isBlank()) {
            searchResults = emptyList()
            searchError = null
            isSearching = false
            return@LaunchedEffect
        }
        isSearching = true
        searchError = null
        delay(350)
        try {
            searchResults = mediaRepository.searchItems(
                query = query.trim(),
                includeItemTypes = selectedFilter.itemTypes,
            )
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            searchResults = emptyList()
            searchError = e.message ?: "Search failed"
        } finally {
            isSearching = false
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 28.dp, vertical = 20.dp),
    ) {
        Text(
            text = "Search",
            style = MaterialTheme.typography.headlineLarge,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onBackground,
        )

        Spacer(Modifier.height(16.dp))

        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            modifier = Modifier
                .fillMaxWidth()
                .focusRequester(focusRequester),
            placeholder = { Text("Search movies, shows, episodes…  (Ctrl+K)") },
            leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
            trailingIcon = {
                if (query.isNotEmpty()) {
                    IconButton(onClick = { query = "" }) {
                        Icon(Icons.Default.Clear, contentDescription = "Clear")
                    }
                }
            },
            singleLine = true,
        )

        Spacer(Modifier.height(12.dp))

        // Quick filter pills: All / Movies / Series / Episodes / Music
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            SearchFilter.entries.forEach { filter ->
                FilterChip(
                    selected = selectedFilter == filter,
                    onClick = { selectedFilter = filter },
                    label = { Text(filter.label) },
                )
            }
        }

        Spacer(Modifier.height(20.dp))

        when {
            isSearching -> {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator()
                }
            }

            searchError != null -> {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text(
                        text = "Search failed: $searchError",
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            }

            query.isNotBlank() && searchResults.isEmpty() -> {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text(
                        text = "No results found for \"$query\"",
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            else -> {
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = 160.dp),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(bottom = 32.dp),
                ) {
                    items(searchResults) { item ->
                        MediaPosterCard(
                            item = item,
                            imageUrl = mediaRepository.getItemImageUrl(
                                item.id,
                                "Primary",
                                300,
                                item.imageTags?.get(org.jellyfin.sdk.model.api.ImageType.PRIMARY)
                            ),
                            onClick = { onItemClick(item.id) },
                            width = 160.dp,
                            height = 240.dp,
                        )
                    }
                }
            }
        }
    }
}
