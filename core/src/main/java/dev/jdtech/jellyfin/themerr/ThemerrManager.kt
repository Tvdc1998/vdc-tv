package dev.jdtech.jellyfin.themerr

import android.content.Context
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer
import com.vdc.tv.repository.JellyfinRepository
import dagger.hilt.android.qualifiers.ApplicationContext
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Singleton
class ThemerrManager @Inject constructor(
    @param:ApplicationContext private val context: Context,
    private val repository: JellyfinRepository,
) {
    private var exoPlayer: ExoPlayer? = null
    private var currentItemId: UUID? = null

    suspend fun startTheme(itemId: UUID) {
        if (itemId == currentItemId && (exoPlayer?.isPlaying == true)) return
        stopTheme()
        currentItemId = itemId

        val themeUrls = repository.getThemeSongs(itemId)
        if (themeUrls.isEmpty()) return

        withContext(Dispatchers.Main) {
            if (exoPlayer == null) {
                exoPlayer = ExoPlayer.Builder(context).build()
            }
            val mediaItem = MediaItem.fromUri(themeUrls.first())
            exoPlayer?.apply {
                setMediaItem(mediaItem)
                volume = 0.5f
                repeatMode = ExoPlayer.REPEAT_MODE_ONE
                prepare()
                play()
            }
        }
    }

    fun stopTheme() {
        exoPlayer?.stop()
        exoPlayer?.release()
        exoPlayer = null
        currentItemId = null
    }
}
