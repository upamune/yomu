package app.yomu

import androidx.compose.foundation.Image
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource

private fun readerScheme(dark: Boolean): ColorScheme {
    val p = ReaderPalette(dark)
    val base = if (dark) darkColorScheme() else lightColorScheme()
    return base.copy(
        primary = p.link, onPrimary = p.onLink, inversePrimary = p.onLink,
        primaryContainer = p.focus, onPrimaryContainer = p.link,
        secondary = p.link, onSecondary = p.onLink,
        secondaryContainer = p.focus, onSecondaryContainer = p.link,
        tertiary = p.gold, onTertiary = p.paper,
        tertiaryContainer = p.glow, onTertiaryContainer = p.ink,
        background = p.rail, onBackground = p.ink,
        surface = p.paper, onSurface = p.ink, surfaceTint = p.link,
        surfaceContainer = p.list, surfaceContainerLowest = p.paper,
        surfaceContainerLow = p.list, surfaceContainerHigh = p.list,
        surfaceContainerHighest = p.hover, surfaceVariant = p.hover,
        onSurfaceVariant = p.dim, outlineVariant = p.line, outline = p.dim,
        inverseSurface = p.ink, inverseOnSurface = p.paper,
        error = p.danger, onError = p.paper
    )
}

private val day = readerScheme(false)
private val night = readerScheme(true)
private val shapes = Shapes(
    extraSmall = RoundedCornerShape(Radius.small),
    small = RoundedCornerShape(Radius.control),
    medium = RoundedCornerShape(Radius.row),
    large = RoundedCornerShape(Radius.sheet)
)

internal val colors: ColorScheme @Composable get() = MaterialTheme.colorScheme

@Composable
internal fun ReaderTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) night else day, shapes = shapes, content = content)
}

@Composable
internal fun YomuBrand(modifier: Modifier = Modifier, large: Boolean = false) {
    val size = if (large) ReaderSize.heroMark else ReaderSize.mark
    Row(modifier, verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(if (large) Space.md else Space.sm)) {
        Image(painterResource(R.drawable.ic_launcher), null, Modifier.size(size))
        Icon(painterResource(R.drawable.yomu_wordmark), "yomu",
            Modifier.height(size * 0.75f).aspectRatio(wordmarkRatio).offset(y = size * 0.06f), tint = colors.onSurface)
    }
}
