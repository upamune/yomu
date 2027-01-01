package app.yomu

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.*

@Composable
internal fun EpisodePlayerScreen(m: ReaderModel, a: Article, ep: Episode, docked: Boolean = false, navigation: @Composable () -> Unit) {
    val p = m.player
    var browse by rememberSaveable(a.id) { mutableStateOf(false) }
    val chapters = ep.chapters.ifEmpty { (a.rss ?: a.reading?.brief)?.chapters.orEmpty() }
    fun openIndex() {
        if (docked) m.episodePane(EpisodePane.Chapters) else browse = true
    }
    DisposableEffect(a.id) {
        p.visibleId = a.id
        onDispose { if (p.visibleId == a.id) p.visibleId = null }
    }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = Space.sm), verticalAlignment = Alignment.CenterVertically) {
            navigation()
            if (p.id != null && p.id != a.id) TextButton({
                m.data.articles.find { it.id == p.id }?.let { m.open(it) }
            }) { Text("再生中に戻る") }
            Spacer(Modifier.weight(1f))
            if (!docked) Action(Glyph.ListMusic, "再生キュー・チャプター・クリップ") { openIndex() }
            ShareAction(m, a)
            EpisodeOptions(m, a)
        }
        BoxWithConstraints(Modifier.fillMaxSize().padding(horizontal = Space.xl), contentAlignment = Alignment.Center) {
            val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
            val wide = maxHeight < 420.dp && maxWidth >= 526.dp
            val deck: @Composable () -> Unit = { PlayerDeck(m, a, ep, chapters) { openIndex() } }
            if (wide) {
                Row(Modifier.widthIn(max = 960.dp).fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f).fillMaxHeight().padding(vertical = Space.xl), contentAlignment = Alignment.Center) {
                        Cover(m, a)
                    }
                    Spacer(Modifier.width(Space.xxl))
                    Column(Modifier.weight(1.15f).verticalScroll(rememberScrollState())) { deck() }
                }
            } else {
                val height = maxOf(maxHeight, 300.dp + 166.dp * scale)
                Column(Modifier.widthIn(max = 438.dp).fillMaxWidth().verticalScroll(rememberScrollState()).height(height),
                    horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.weight(1f).fillMaxWidth().padding(horizontal = Space.md, vertical = Space.lg),
                        contentAlignment = Alignment.Center) {
                        Cover(m, a)
                    }
                    deck()
                    Spacer(Modifier.height((height * .04f).coerceIn(Space.sm, Space.xxl)))
                }
            }
        }
    }
    if (browse) EpisodeIndex(m, a, ep, chapters) { browse = false }
}

@Composable
private fun Cover(m: ReaderModel, a: Article) {
    val shape = RoundedCornerShape(16.dp)
    Box(Modifier.sizeIn(maxWidth = 400.dp, maxHeight = 400.dp).aspectRatio(1f)
        .shadow(5.dp, shape).clip(shape).background(Color(0xff193443))) {
        // A station-specific print also fills the artwork slot when offline.
        val seed = a.source.hashCode()
        Canvas(Modifier.fillMaxSize()) {
            val side = size.minDimension
            val phase = seed % 12 * .33f
            drawCircle(Color(0xffff967d), side * .16f, Offset(side * .62f, side * .35f))
            for (line in 0..23) {
                val path = androidx.compose.ui.graphics.Path()
                for (i in 0..100) {
                    val x = i / 100f
                    val y = .54f + line * .018f + .056f * sin(7f * x + phase + line * .07f) + .027f * cos(11f * x + phase)
                    if (i == 0) path.moveTo(0f, y * side) else path.lineTo(x * side, y * side)
                }
                drawPath(path, Color(0xffbfe1dc), style = androidx.compose.ui.graphics.drawscope.Stroke(side / 240f))
            }
        }
        if (m.reading.images && a.image != null) Photo(m, "article/${a.id}", Modifier.fillMaxSize())
    }
}

@Composable
private fun ChapterNavigation(p: EpisodePlayer, a: Article, chapters: List<Chapter>, browse: () -> Unit) {
    val index by remember(a.id, a.played, chapters) { derivedStateOf { chapters.chapterAt(p.position(a)) } }
    val current = chapters.getOrNull(index)
    Row(Modifier.fillMaxWidth().padding(top = Space.xs), verticalAlignment = Alignment.CenterVertically) {
        Action(Glyph.ChevronLeft, "前のチャプター", enabled = index > 0) {
            chapters.getOrNull(index - 1)?.let { p.start(a, it.start) }
        }
        Column(Modifier.weight(1f).clickable(onClickLabel = "チャプター一覧を開く", onClick = browse)
            .heightIn(min = ReaderSize.androidTouch), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center) {
            Text(if (index < 0) "全 ${chapters.size} 章" else "${index + 1} / ${chapters.size}",
                style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant)
            Text(current?.title ?: "チャプター", color = colors.primary, fontWeight = FontWeight.Medium,
                maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 15.sp, lineHeight = 21.sp)
        }
        Action(Glyph.ChevronRight, "次のチャプター", enabled = index < chapters.lastIndex) {
            chapters.getOrNull(index + 1)?.let { p.start(a, it.start) }
        }
    }
}

@Composable
private fun PlayerDeck(m: ReaderModel, a: Article, ep: Episode, chapters: List<Chapter>, browse: () -> Unit) {
    val p = m.player
    val active = p.id == a.id
    Column(Modifier.fillMaxWidth().padding(vertical = Space.sm), horizontalAlignment = Alignment.CenterHorizontally) {
        Column(Modifier.fillMaxWidth().clickable(onClickLabel = "エピソードの詳細") { m.episodePane(EpisodePane.Notes) }
            .padding(horizontal = Space.xs), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(a.title.ifBlank { "無題" }, fontWeight = FontWeight.Bold, fontSize = 22.sp, lineHeight = 30.sp,
                textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(Space.xs))
            Text(a.source, color = colors.onSurfaceVariant, fontSize = 15.sp, lineHeight = 22.sp,
                textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (chapters.isNotEmpty()) ChapterNavigation(p, a, chapters, browse)
        else Spacer(Modifier.height(Space.lg))
        a.speechLabel()?.let { label ->
            if (a.speech == "failed") {
                TextButton({ m.refreshArticle(a, "transcribe") }) { Text(label) }
            } else {
                Text(label, style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant)
            }
        }
        Timeline(p, a, if (active && p.duration > 0) p.duration else ep.duration ?: 0)
        Row(Modifier.widthIn(max = 308.dp).fillMaxWidth().padding(vertical = Space.lg),
            horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.CenterVertically) {
            Skip(p, a, -10)
            PlayButton(p, a)
            Skip(p, a, 30)
        }
        Row(Modifier.fillMaxWidth().padding(top = Space.md), horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically) {
            PlaybackSettings(p)
            Action(Glyph.Highlighter, "クリップを保存", enabled = a.paragraphs.isNotEmpty()) { capture(m, a, p.position(a)) }
            Action(Glyph.Sparkles, if (ep.starts.isNullOrEmpty()) "番組に質問" else "ここを質問",
                tint = if (m.reading.page == "ask") colors.primary else colors.onSurfaceVariant) {
                if (m.reading.page == "ask") m.back() else {
                    m.update(m.reading.copy(selection = a.cueAt(p.position(a)), thread = null))
                    m.chat("article")
                }
            }
            Action(Glyph.Captions, "書き起こしと詳細") { m.episodePane(EpisodePane.Notes) }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Timeline(p: EpisodePlayer, a: Article, duration: Int) {
    var scrub by remember(a.id) { mutableStateOf<Float?>(null) }
    val position = scrub?.toInt() ?: p.position(a)
    val active = a.id == p.id
    val ink = colors.primary
    val track = colors.onSurface.copy(alpha = .14f)
    Slider(
        value = (scrub ?: position.toFloat()).coerceIn(0f, duration.coerceAtLeast(1).toFloat()),
        onValueChange = { scrub = it },
        onValueChangeFinished = { scrub?.let { p.seek(a, it.toInt()) }; scrub = null },
        modifier = Modifier.fillMaxWidth().height(36.dp).semantics { contentDescription = "再生位置" },
        enabled = duration > 0, valueRange = 0f..duration.coerceAtLeast(1).toFloat(),
        thumb = { Box(Modifier.size(13.dp).background(if (duration > 0) ink else track, CircleShape)) },
        track = { state ->
            Canvas(Modifier.fillMaxWidth().height(4.dp)) {
                val start = Offset(0f, center.y)
                drawLine(track, start, Offset(size.width, center.y), size.height, StrokeCap.Round)
                if (duration > 0) drawLine(ink, start, Offset(size.width * state.value / duration, center.y), size.height, StrokeCap.Round)
            }
        }
    )
    Row(Modifier.fillMaxWidth().padding(horizontal = Space.xs), horizontalArrangement = Arrangement.SpaceBetween) {
        val clock = TextStyle(fontSize = 13.sp, fontFeatureSettings = "tnum", color = colors.onSurfaceVariant)
        Text(playbackTime(position), style = clock)
        Text(when {
            active && p.error -> "再生できません"
            duration > 0 -> "−" + playbackTime((duration - position).coerceAtLeast(0))
            else -> "–:––"
        }, style = clock, maxLines = 1)
    }
}

@Composable
internal fun PlayButton(p: EpisodePlayer, a: Article, compact: Boolean = false) {
    val pause = p.id == a.id && (p.playing || p.loading)
    val icon = if (pause) Glyph.Pause else Glyph.Play
    val label = if (pause) "一時停止" else "再生"
    if (compact) Action(icon, label) { p.toggle(a) }
    else Box(contentAlignment = Alignment.Center) {
        FilledIconButton({ p.toggle(a) }, Modifier.size(74.dp),
            colors = IconButtonDefaults.filledIconButtonColors(containerColor = colors.onSurface, contentColor = colors.surface)) {
            Icon(icon, label, Modifier.size(32.dp))
        }
        if (p.id == a.id && p.loading) CircularProgressIndicator(Modifier.size(74.dp), strokeWidth = 3.dp)
    }
}

@Composable
internal fun Skip(p: EpisodePlayer, a: Article, amount: Int) {
    val description = if (amount < 0) "${-amount}秒戻る" else "${amount}秒進む"
    IconButton({ p.seek(a, p.position(a) + amount) }, Modifier.size(48.dp)) {
        Box(contentAlignment = Alignment.Center) {
            Icon(if (amount < 0) Glyph.RotateCcw else Glyph.RotateCw, description, Modifier.size(34.dp))
            Text(abs(amount).toString(), Modifier.clearAndSetSemantics {}.padding(top = 2.dp),
                fontWeight = FontWeight.Bold, fontSize = with(LocalDensity.current) { 11.dp.toSp() }, lineHeight = 12.sp)
        }
    }
}

private val speeds = listOf(.75f, 1f, 1.2f, 1.5f, 1.75f, 2f, 2.5f)
private fun Float.label() = toString().removeSuffix(".0") + "×"

@Composable
private fun RowScope.PlaybackSettings(p: EpisodePlayer) {
    var speed by remember { mutableStateOf(false) }
    var sleep by remember { mutableStateOf(false) }
    Box {
        TextButton({ speed = true }, Modifier.semantics { contentDescription = "再生速度" }.widthIn(min = 48.dp),
            contentPadding = PaddingValues(horizontal = Space.xs), colors = ButtonDefaults.textButtonColors(contentColor = colors.onSurfaceVariant)) {
            Text(p.speed.label(), fontSize = 16.sp, fontWeight = FontWeight.Bold, maxLines = 1)
        }
        DropdownMenu(speed, { speed = false }) {
            speeds.forEach { rate ->
                DropdownMenuItem(text = { Text(rate.label()) }, trailingIcon = { if (p.speed == rate) Icon(Glyph.Check, null) },
                    onClick = { speed = false; p.rate(rate) })
            }
        }
    }
    Box {
        Action(Glyph.Moon, "スリープタイマー", tint = if (p.sleepUntil > 0) colors.primary else colors.onSurfaceVariant) { sleep = true }
        DropdownMenu(sleep, { sleep = false }) {
            for (minutes in listOf(0, 10, 20, 30, 60)) {
                DropdownMenuItem(text = { Text(if (minutes == 0) "オフ" else "${minutes}分") },
                    onClick = { sleep = false; p.sleep(minutes) })
            }
        }
    }
}

@Composable
private fun EpisodeOptions(m: ReaderModel, a: Article) {
    val p = m.player
    var expanded by remember(a.id) { mutableStateOf(false) }
    val progress = p.files.state(a)
    Box {
        Action(Glyph.EllipsisVertical, "音声の操作") { expanded = true }
        DropdownMenu(expanded, { expanded = false }) {
            FeedAction(m, a) { expanded = false }
            fun close(action: () -> Unit) { expanded = false; action() }
            DropdownMenuItem(text = { Text("書き起こしと詳細") }, leadingIcon = { Icon(Glyph.Captions, null) },
                onClick = { close { m.episodePane(EpisodePane.Notes) } })
            val brief = a.rss ?: a.reading?.brief
            DropdownMenuItem(text = { Text(if (brief?.summary != null) "要約を表示" else "要約を作成") },
                enabled = a.paragraphs.isNotEmpty() && a.speech !in setOf("running","queued"),
                leadingIcon = { Icon(Glyph.FileText, null) }, onClick = { close {
                    m.episodePane(EpisodePane.Summary)
                    if (brief?.summary == null && brief?.status !in setOf("running","queued")) m.refreshArticle(a, "summary")
                } })
            DropdownMenuItem(text = { Text(when (progress) {
                null -> "オフライン用に保存"
                -1 -> "保存を再試行"
                100 -> "端末の音声を削除"
                else -> "保存を中止　$progress%"
            }) }, leadingIcon = { Icon(Glyph.Download, null) }, onClick = { close { p.files.toggle(a) } })
            if (p.id != a.id) DropdownMenuItem(text = { Text(if (a.id in p.queue) "キューから外す" else "再生キューに追加") },
                leadingIcon = { Icon(Glyph.ListMusic, null) }, onClick = { close { p.schedule(a) } })
            DropdownMenuItem(text = { Text("30秒戻る") }, leadingIcon = { Icon(Glyph.RotateCcw, null) },
                onClick = { close { p.seek(a, p.position(a) - 30) } })
            DropdownMenuItem(text = { Text("10秒進む") }, leadingIcon = { Icon(Glyph.RotateCw, null) },
                onClick = { close { p.seek(a, p.position(a) + 10) } })
            DropdownMenuItem(text = { Text("イヤホンの「前へ」でクリップ") },
                leadingIcon = { Checkbox(p.headset, onCheckedChange = null) }, onClick = { close { p.switchCapture() } })
            if (p.id == a.id) DropdownMenuItem(text = { Text("再生を終了") }, onClick = { close { p.stop() } })
        }
    }
}
