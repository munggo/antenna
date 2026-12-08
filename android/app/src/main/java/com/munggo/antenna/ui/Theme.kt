package com.munggo.antenna.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.sp

/** 아이폰 앱(ios/PiRemote/Theme.swift)과 같은 색. 폰의 밝은·어두운 화면 설정을 따른다 */
@Immutable
data class Palette(
    val bg: Color,
    val bgElevated: Color,
    val surface: Color,
    val bubble: Color,
    val surfaceHigh: Color,
    val border: Color,
    val text: Color,
    val muted: Color,
    val accent: Color,
    val green: Color,
    /** 사용자를 기다림(허락·질문·답): 카드·탭·위 줄 모두 이 색 하나 */
    val purple: Color,
    /** 기다림 카드 바탕 */
    val purpleTint: Color,
    /** 기다림 카드 테두리·옅은 막대 */
    val purpleLine: Color,
    /** 위 줄 '승인 기다림' 알약·고른 기다리는 탭 */
    val purpleChip: Color,
    val teal: Color,
    val red: Color,
    val codeInline: Color,
)

private fun c(hex: Long) = Color(0xFF000000 or hex)

val LightPalette = Palette(
    bg = c(0xF7F6F3), bgElevated = c(0xEFEDE8), surface = c(0xFFFFFF), bubble = c(0xEAE7E0), surfaceHigh = c(0xEFEDE8),
    border = Color.Black.copy(alpha = 0.10f), text = c(0x1A1915), muted = c(0x6B675E), accent = c(0xB5532F),
    green = c(0x3F7D3A), purple = c(0x6D4FB8), purpleTint = c(0xF6F2FC), purpleLine = c(0xDDD2F3), purpleChip = c(0xEFE8FA),
    teal = c(0x2E7D8C), red = c(0xC0453A), codeInline = c(0xB5532F),
)

val DarkPalette = Palette(
    bg = c(0x141413), bgElevated = c(0x1B1A18), surface = c(0x24231F), bubble = c(0x2E2C28), surfaceHigh = c(0x2E2C28),
    border = Color.White.copy(alpha = 0.08f), text = c(0xF4F2EC), muted = c(0xA29E94), accent = c(0xD98A66),
    green = c(0x8DC07E), purple = c(0xB39BEA), purpleTint = c(0x262130), purpleLine = c(0x3E3556), purpleChip = c(0x312A42),
    teal = c(0x6FB7C4), red = c(0xE5675A), codeInline = c(0xEBA37E),
)

/** 터미널은 맥 화면을 그대로 옮기므로 밝은 화면에서도 어둡게 둔다 */
val TerminalBg = c(0x151515)

/** 글자 크기(아이폰 앱의 Typo 와 같은 값, pt → sp) */
object Typo {
    val body = 17.sp
    val quote = 16.sp
    val h1 = 22.sp
    val h2 = 20.sp
    val h3 = 18.sp
    val inlineCode = 15.5.sp
    val code = 14.sp
    val codeSmall = 13.sp
    val table = 15.sp
    val row = 16.sp
    val caption = 13.sp
    val chip = 15.sp
    val title = 17.sp
    val subtitle = 14.sp
    val tab = 14.sp
}

/** 글자 크기 더하고 빼기(둘 다 sp): Typo.caption + 1.sp */
operator fun androidx.compose.ui.unit.TextUnit.plus(other: androidx.compose.ui.unit.TextUnit) = (value + other.value).sp
operator fun androidx.compose.ui.unit.TextUnit.minus(other: androidx.compose.ui.unit.TextUnit) = (value - other.value).sp

val LocalPalette = staticCompositionLocalOf { DarkPalette }

/** 지금 화면의 색 */
val colors: Palette @Composable get() = LocalPalette.current

@Composable
fun AntennaTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val p = if (dark) DarkPalette else LightPalette
    val scheme = if (dark) {
        darkColorScheme(primary = p.accent, background = p.bg, surface = p.surface, onBackground = p.text, onSurface = p.text,
            surfaceVariant = p.surfaceHigh, onSurfaceVariant = p.muted, error = p.red, outline = p.border)
    } else {
        lightColorScheme(primary = p.accent, background = p.bg, surface = p.surface, onBackground = p.text, onSurface = p.text,
            surfaceVariant = p.surfaceHigh, onSurfaceVariant = p.muted, error = p.red, outline = p.border)
    }
    CompositionLocalProvider(LocalPalette provides p) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}
