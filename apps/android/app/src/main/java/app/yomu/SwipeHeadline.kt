package app.yomu

import androidx.compose.animation.core.animate
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.abs
import kotlin.math.sign

internal enum class HeadlineAction { Read, Save }

private const val reveal = 88f

internal fun headlineAction(distance: Float, velocity: Float): HeadlineAction? {
    val flick = abs(distance) >= 48f && velocity * distance.sign >= 900f
    if (abs(distance) < reveal && !flick) return null
    return if (distance > 0) HeadlineAction.Read else HeadlineAction.Save
}

@Composable
internal fun SwipeHeadline(m: ReaderModel, article: Article, content: @Composable (Modifier) -> Unit) {
    val current by rememberUpdatedState(article)
    val read = if (article.read) "未読に戻す" else "既読にする"
    val save = if (article.saved) "保存を解除" else "あとで読む"
    fun apply(action: HeadlineAction): Boolean {
        when (action) {
            HeadlineAction.Read -> m.change(current, "read", JsonPrimitive(!current.read))
            HeadlineAction.Save -> m.change(current, "saved", JsonPrimitive(!current.saved))
        }
        return true
    }

    var offset by remember { mutableFloatStateOf(0f) }
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    val scale = LocalDensity.current.density
    val gesture = Modifier.pointerInput(article.id) {
        var settle: Job? = null
        val limit = reveal * density
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            val start = awaitTouchSlopOrCancellation(down.id) { change, _ ->
                val travel = change.position - down.position
                if (abs(travel.x) > abs(travel.y) * 1.2f) change.consume()
            } ?: return@awaitEachGesture
            settle?.cancel()
            val tracker = VelocityTracker()
            tracker.addPosition(down.uptimeMillis, down.position)
            val origin = down.position.x - offset
            var armed = false
            var distance = 0f
            fun move(x: Float) {
                distance = x - origin
                val beyond = (abs(distance) - limit).coerceAtLeast(0f)
                offset = distance.sign * (abs(distance).coerceAtMost(limit) + limit * beyond / (2 * limit + beyond))
                val ready = abs(distance) >= limit
                if (ready && !armed) haptic.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate)
                armed = ready
            }
            move(start.position.x)
            tracker.addPosition(start.uptimeMillis, start.position)
            val released = horizontalDrag(start.id) { change ->
                change.consume()
                tracker.addPosition(change.uptimeMillis, change.position)
                move(change.position.x)
            }
            // Include the lift so a pause at the end of a short swipe cancels a flick.
            if (released) currentEvent.changes.firstOrNull { it.id == start.id }?.let {
                tracker.addPosition(it.uptimeMillis, it.position)
            }
            val velocity = if (released) tracker.calculateVelocity().x else 0f
            if (released) headlineAction(distance / density, velocity / density)?.let { apply(it) }
            settle = scope.launch {
                animate(offset, 0f, velocity.coerceIn(-limit * 6, limit * 6), spring(stiffness = 600f)) { x, _ ->
                    offset = x
                }
            }
        }
    }
    val feedback by remember { derivedStateOf {
        when {
            offset > 0f -> HeadlineAction.Read
            offset < 0f -> HeadlineAction.Save
            else -> null
        }
    } }
    Box(Modifier.clipToBounds().then(gesture)) {
        feedback?.let { action ->
            val reading = action == HeadlineAction.Read
            val armed by remember(scale) { derivedStateOf { abs(offset) >= reveal * scale } }
            val label = remember(action) { if (reading) read else save }
            val icon = remember(action) {
                if (reading) {
                    if (article.read) Glyph.Circle else Glyph.CircleCheck
                } else if (article.saved) Glyph.Bookmark else Glyph.Saved
            }
            val ink = if (armed) colors.onPrimary else colors.onPrimaryContainer
            Box(Modifier.matchParentSize().clearAndSetSemantics {}
                .background(if (armed) colors.primary else colors.primaryContainer, RoundedCornerShape(Radius.row)),
                contentAlignment = if (reading) Alignment.CenterStart else Alignment.CenterEnd) {
                Column(Modifier.width(reveal.dp), horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(Space.tight)) {
                    Icon(icon, null, tint = ink)
                    Text(label, color = ink, fontSize = ReaderType.meta)
                }
            }
        }
        content(Modifier.graphicsLayer { translationX = offset }.background(colors.surfaceContainer).semantics {
            customActions = listOf(
                CustomAccessibilityAction(read) { apply(HeadlineAction.Read) },
                CustomAccessibilityAction(save) { apply(HeadlineAction.Save) }
            )
        })
    }
}
