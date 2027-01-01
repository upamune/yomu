package app.yomu

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.*
import androidx.compose.ui.text.style.TextDecoration

@Composable
private fun linkOpener(m: ReaderModel, a: Article, text: String): (NoteLink) -> Unit {
    val context = LocalContext.current
    return { link ->
        if (link.seconds != null) m.player.start(a, link.seconds)
        else originalUrl(text.substring(link.start, link.end))?.let { externalPage(context, it, m) }
    }
}

@Composable
internal fun EpisodeDescription(m: ReaderModel, a: Article, text: String, dismiss: () -> Unit) {
    val open = linkOpener(m, a, text)
    val style = TextLinkStyles(SpanStyle(color = colors.primary, textDecoration = TextDecoration.Underline))
    Text(buildAnnotatedString {
        append(text)
        for (link in a.episode?.noteLinks?.get("0").orEmpty().filter { it.fits(text) }) {
            addLink(LinkAnnotation.Clickable(link.start.toString(), style) {
                open(link)
                if (link.seconds != null) dismiss()
            }, link.start, link.end)
        }
    }, Modifier.verticalScroll(rememberScrollState()))
}

// BasicTextField owns selection and the highlight/ask menu. Observe short
// stationary taps without taking long presses or swipes from the reader.
@Composable
internal fun Modifier.episodeTaps(m: ReaderModel, a: Article, text: String, links: List<NoteLink>,
                                  layout: () -> TextLayoutResult?): Modifier {
    if (links.isEmpty()) return this
    val open by rememberUpdatedState(linkOpener(m, a, text))
    return semantics {
        customActions = links.map { link ->
            CustomAccessibilityAction(text.substring(link.start, link.end)) { open(link);true }
        }
    }.pointerInput(links, text) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            while (true) {
                val pointer = awaitPointerEvent(PointerEventPass.Initial).changes.singleOrNull() ?: break
                if (pointer.id != down.id || (pointer.position - down.position).getDistance() > viewConfiguration.touchSlop ||
                    pointer.uptimeMillis - down.uptimeMillis >= viewConfiguration.longPressTimeoutMillis) break
                if (!pointer.pressed) {
                    val result = layout() ?: break
                    val offset = result.getOffsetForPosition(pointer.position)
                    links.firstOrNull { offset in it.start until it.end && result.getBoundingBox(offset).inflate(2f).contains(pointer.position) }
                        ?.let(open)
                    break
                }
            }
        }
    }
}
