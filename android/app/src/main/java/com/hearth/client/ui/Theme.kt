package com.hearth.client.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val HearthRed = Color(0xFFE8453C)
val HearthOrange = Color(0xFFFF8A5C)
val HearthInk = Color(0xFF140E0D)

private val HearthColorScheme = darkColorScheme(
    primary = HearthRed,
    onPrimary = Color.White,
    primaryContainer = Color(0xFF5A1D17),
    onPrimaryContainer = Color(0xFFFFDAD4),
    inversePrimary = HearthRed,
    secondary = HearthOrange,
    onSecondary = Color(0xFF2B140D),
    secondaryContainer = Color(0xFF4A2419),
    onSecondaryContainer = Color(0xFFFFDBCC),
    tertiary = Color(0xFFFFB258),
    onTertiary = Color(0xFF2B1700),
    background = HearthInk,
    onBackground = Color(0xFFF8ECE8),
    surface = Color(0xFF1B1211),
    onSurface = Color(0xFFF8ECE8),
    surfaceVariant = Color(0xFF2B1F1D),
    onSurfaceVariant = Color(0xFFD9C2BC),
    surfaceContainer = Color(0xFF1F1514),
    surfaceContainerHigh = Color(0xFF291C1A),
    outline = Color(0xFF8B6A63),
    outlineVariant = Color(0xFF4C3531),
    error = Color(0xFFFFB4AB),
    onError = Color(0xFF690005),
    errorContainer = Color(0xFF4C1512),
    onErrorContainer = Color(0xFFFFDAD6),
    scrim = Color.Black,
)

@Composable
fun HearthTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = HearthColorScheme,
        content = content,
    )
}
