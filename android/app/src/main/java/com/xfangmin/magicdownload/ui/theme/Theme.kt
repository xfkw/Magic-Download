package com.xfangmin.magicdownload.ui.theme

import android.app.Activity
import android.content.ContextWrapper
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import com.xfangmin.magicdownload.data.AppTheme

data class MagicPalette(
    val bgStart: Color,
    val bgEnd: Color,
    val glassCard: Color,
    val glassBorder: Color,
    val surfaceSoft: Color,
    val textPrimary: Color,
    val textMuted: Color,
    val accent: Color,
    val accentSuccess: Color,
    val isDark: Boolean,
)

val LocalMagicPalette = staticCompositionLocalOf {
    MagicPalette(
        bgStart = Color(0xFF09090C),
        bgEnd = Color(0xFF10131C),
        glassCard = Color(0xCC181B24),
        glassBorder = Color(0x28FFFFFF),
        surfaceSoft = Color(0xFF1F2430),
        textPrimary = Color(0xFFF5F7FA),
        textMuted = Color(0xFF9EA6B8),
        accent = Color(0xFF0A84FF),
        accentSuccess = Color(0xFF30D158),
        isDark = true,
    )
}

fun paletteFor(theme: AppTheme, systemDark: Boolean): MagicPalette = when (theme) {
    AppTheme.GLACIER -> MagicPalette(
        bgStart = Color(0xFFDCE7F5),
        bgEnd = Color(0xFFEEF4FC),
        glassCard = Color(0xDDF7FAFF),
        glassBorder = Color(0x66FFFFFF),
        surfaceSoft = Color(0xFFE6EEF9),
        textPrimary = Color(0xFF0F172A),
        textMuted = Color(0xFF475569),
        accent = Color(0xFF3987DB),
        accentSuccess = Color(0xFF16A34A),
        isDark = false,
    )
    AppTheme.ALABASTER -> MagicPalette(
        bgStart = Color(0xFFEDE9E0),
        bgEnd = Color(0xFFF6F4EF),
        glassCard = Color(0xE8FDFCF9),
        glassBorder = Color(0x220F172A),
        surfaceSoft = Color(0xFFEBE6DC),
        textPrimary = Color(0xFF18181B),
        textMuted = Color(0xFF52525B),
        accent = Color(0xFF3B5BDB),
        accentSuccess = Color(0xFF0F9D58),
        isDark = false,
    )
    AppTheme.SAPPHIRE -> MagicPalette(
        bgStart = Color(0xFF080C16),
        bgEnd = Color(0xFF0D1426),
        glassCard = Color(0xCC121A2B),
        glassBorder = Color(0x2E7DD3FC),
        surfaceSoft = Color(0xFF17223B),
        textPrimary = Color(0xFFF8FAFC),
        textMuted = Color(0xFF94A3B8),
        accent = Color(0xFF38BDF8),
        accentSuccess = Color(0xFF34D399),
        isDark = true,
    )
    AppTheme.AURORA -> MagicPalette(
        bgStart = Color(0xFF071014),
        bgEnd = Color(0xFF0B1C22),
        glassCard = Color(0xCC0D191F),
        glassBorder = Color(0x3099F6E4),
        surfaceSoft = Color(0xFF14262E),
        textPrimary = Color(0xFFF0FDFA),
        textMuted = Color(0xFF99B5BD),
        accent = Color(0xFF14B8A6),
        accentSuccess = Color(0xFF2DD4BF),
        isDark = true,
    )
    AppTheme.OBSIDIAN -> MagicPalette(
        bgStart = Color(0xFF09090C),
        bgEnd = Color(0xFF12141C),
        glassCard = Color(0xCC181B24),
        glassBorder = Color(0x24FFFFFF),
        surfaceSoft = Color(0xFF202430),
        textPrimary = Color(0xFFF5F7FA),
        textMuted = Color(0xFF9EA6B8),
        accent = Color(0xFF0A84FF),
        accentSuccess = Color(0xFF30D158),
        isDark = true,
    )
    AppTheme.SYSTEM -> paletteFor(if (systemDark) AppTheme.OBSIDIAN else AppTheme.GLACIER, systemDark)
}

@Composable
fun MagicDownloadTheme(
    appTheme: AppTheme,
    content: @Composable () -> Unit,
) {
    val sysDark = isSystemInDarkTheme()
    val pal = paletteFor(appTheme, sysDark)
    val scheme = if (pal.isDark) {
        darkColorScheme(
            primary = pal.accent,
            secondary = pal.accentSuccess,
            background = pal.bgStart,
            surface = pal.glassCard,
            surfaceVariant = pal.surfaceSoft,
            onPrimary = Color.White,
            onBackground = pal.textPrimary,
            onSurface = pal.textPrimary,
            onSurfaceVariant = pal.textMuted,
            outline = pal.glassBorder,
        )
    } else {
        lightColorScheme(
            primary = pal.accent,
            secondary = pal.accentSuccess,
            background = pal.bgStart,
            surface = pal.glassCard,
            surfaceVariant = pal.surfaceSoft,
            onPrimary = Color.White,
            onBackground = pal.textPrimary,
            onSurface = pal.textPrimary,
            onSurfaceVariant = pal.textMuted,
            outline = pal.glassBorder,
        )
    }

    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            var ctx = view.context
            while (ctx is ContextWrapper && ctx !is Activity) {
                ctx = ctx.baseContext
            }
            val window = (ctx as? Activity)?.window
            if (window != null) {
                val controller = WindowCompat.getInsetsController(window, view)
                controller.isAppearanceLightStatusBars = !pal.isDark
                controller.isAppearanceLightNavigationBars = !pal.isDark
            }
        }
    }

    CompositionLocalProvider(LocalMagicPalette provides pal) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}
