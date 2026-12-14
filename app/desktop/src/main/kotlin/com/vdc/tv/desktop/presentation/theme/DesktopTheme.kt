package com.vdc.tv.desktop.presentation.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/**
 * Cinema palette shared by the Desktop UI.
 *
 * Deep obsidian background with elevated dark-slate cards and translucent glass accents.
 */
object CinemaColors {
    val Obsidian = Color(0xFF0B0D12)
    val Slate = Color(0xFF141821)
    val SlateElevated = Color(0xFF1A1F2B)
    val SlateHighest = Color(0xFF232A38)

    val GlassBorder = Color.White.copy(alpha = 0.12f)
    val GlassBorderHover = Color.White.copy(alpha = 0.40f)
    val Glass = Color.White.copy(alpha = 0.08f)

    // Disney+-style hub tile gradient stops (diagonal dark navy/indigo).
    val HubGradientStart = Color(0xFF161C33)
    val HubGradientMid = Color(0xFF1B2244)
    val HubGradientEnd = Color(0xFF0E1220)
    val HubGlow = Color(0xFF3A4390)
}

// Findroid ColorDark palette ported directly from core, retuned for a cinema look.
object FindroidDarkColors {
    val primary = Color(0xFFA4C9FE)
    val onPrimary = Color(0xFF00315C)
    val primaryContainer = Color(0xFF1F4876)
    val onPrimaryContainer = Color(0xFFD3E3FF)

    val secondary = Color(0xFFBCC7DB)
    val onSecondary = Color(0xFF263141)
    val secondaryContainer = Color(0xFF3C4758)
    val onSecondaryContainer = Color(0xFFD8E3F8)

    val tertiary = Color(0xFFD9BDE3)
    val onTertiary = Color(0xFF3C2947)
    val tertiaryContainer = Color(0xFF543F5E)
    val onTertiaryContainer = Color(0xFFF5D9FF)

    val error = Color(0xFFFFB4AB)
    val onError = Color(0xFF690005)
    val errorContainer = Color(0xFF93000A)
    val onErrorContainer = Color(0xFFFFDAD6)

    val background = CinemaColors.Obsidian
    val onBackground = Color(0xFFF4F6FB)

    val surface = CinemaColors.Obsidian
    val onSurface = Color(0xFFF4F6FB)
    val surfaceVariant = Color(0xFF1D2330)
    val onSurfaceVariant = Color(0xFFAAB2C5)

    val surfaceContainerLowest = Color(0xFF07090D)
    val surfaceContainerLow = Color(0xFF0F1218)
    val surfaceContainer = CinemaColors.Slate
    val surfaceContainerHigh = CinemaColors.SlateElevated
    val surfaceContainerHighest = CinemaColors.SlateHighest

    val outline = Color(0xFF6B7488)
    val outlineVariant = Color(0xFF2A3140)
}

val FindroidDarkColorScheme = darkColorScheme(
    primary = FindroidDarkColors.primary,
    onPrimary = FindroidDarkColors.onPrimary,
    primaryContainer = FindroidDarkColors.primaryContainer,
    onPrimaryContainer = FindroidDarkColors.onPrimaryContainer,
    secondary = FindroidDarkColors.secondary,
    onSecondary = FindroidDarkColors.onSecondary,
    secondaryContainer = FindroidDarkColors.secondaryContainer,
    onSecondaryContainer = FindroidDarkColors.onSecondaryContainer,
    tertiary = FindroidDarkColors.tertiary,
    onTertiary = FindroidDarkColors.onTertiary,
    tertiaryContainer = FindroidDarkColors.tertiaryContainer,
    onTertiaryContainer = FindroidDarkColors.onTertiaryContainer,
    error = FindroidDarkColors.error,
    onError = FindroidDarkColors.onError,
    errorContainer = FindroidDarkColors.errorContainer,
    onErrorContainer = FindroidDarkColors.onErrorContainer,
    background = FindroidDarkColors.background,
    onBackground = FindroidDarkColors.onBackground,
    surface = FindroidDarkColors.surface,
    onSurface = FindroidDarkColors.onSurface,
    surfaceVariant = FindroidDarkColors.surfaceVariant,
    onSurfaceVariant = FindroidDarkColors.onSurfaceVariant,
    outline = FindroidDarkColors.outline,
    outlineVariant = FindroidDarkColors.outlineVariant,
    surfaceContainerLowest = FindroidDarkColors.surfaceContainerLowest,
    surfaceContainerLow = FindroidDarkColors.surfaceContainerLow,
    surfaceContainer = FindroidDarkColors.surfaceContainer,
    surfaceContainerHigh = FindroidDarkColors.surfaceContainerHigh,
    surfaceContainerHighest = FindroidDarkColors.surfaceContainerHighest,
)

@Composable
fun DesktopTheme(
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = FindroidDarkColorScheme,
        content = content,
    )
}
