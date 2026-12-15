package com.vdc.tv.desktop

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.type
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Window
import androidx.compose.ui.window.application
import androidx.compose.ui.window.rememberWindowState
import com.vdc.tv.desktop.di.DesktopDependencies
import com.vdc.tv.desktop.presentation.DesktopApp
import com.vdc.tv.desktop.presentation.theme.DesktopTheme
import com.vdc.tv.desktop.util.DesktopImageLoader
import com.vdc.tv.desktop.util.Timber

fun main() = application {
    // Initialize Timber for desktop logging
    Timber.plant(DesktopTimberTree())

    // Initialize desktop dependency graph
    val deps = remember {
        DesktopDependencies.initialize().also { DesktopImageLoader.install(it.appPreferences) }
    }

    val windowState = rememberWindowState(width = 1280.dp, height = 800.dp)

    // Incremented whenever Ctrl+K is pressed. DesktopApp listens to this and jumps to Search.
    var searchShortcutToken by remember { mutableStateOf(0) }

    Window(
        onCloseRequest = ::exitApplication,
        state = windowState,
        title = "VdC TV",
        icon = painterResource("logo.png"),
        onPreviewKeyEvent = { event ->
            if (
                event.type == KeyEventType.KeyDown &&
                event.isCtrlPressed &&
                event.key == Key.K
            ) {
                searchShortcutToken++
                true
            } else {
                false
            }
        },
    ) {
        DesktopTheme {
            DesktopApp(
                deps = deps,
                windowState = windowState,
                searchShortcutToken = searchShortcutToken,
                mainWindow = window,
            )
        }
    }
}

/**
 * Simple Timber tree for desktop that prints to stdout/stderr.
 */
class DesktopTimberTree : Timber.Tree() {
    override fun log(priority: Int, tag: String?, message: String, t: Throwable?) {
        val level = when (priority) {
            2 -> "V"
            3 -> "D"
            4 -> "I"
            5 -> "W"
            6 -> "E"
            7 -> "A"
            else -> "?"
        }
        val prefix = if (tag != null) "[$level/$tag]" else "[$level]"
        println("$prefix $message")
        t?.printStackTrace()
    }
}
