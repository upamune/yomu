package app.yomu

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.encodeToJsonElement

@Composable
internal fun MiniPlayer(m: ReaderModel, a: Article) {
    val p=m.player
    val here = m.reading.articleId == a.id && m.reading.episodePane != EpisodePane.Player
    HorizontalDivider()
    Row(Modifier.fillMaxWidth().background(colors.surfaceContainer).padding(start=Space.md),verticalAlignment=Alignment.CenterVertically) {
        Column(Modifier.weight(1f).clickable {
            if (here) m.episodePane(EpisodePane.Player) else m.open(a)
        }) {
            Text(a.title, maxLines=1,overflow=TextOverflow.Ellipsis,style=MaterialTheme.typography.labelLarge)
            Text(if(p.error) "再生できません" else playbackTime(p.elapsed),style=MaterialTheme.typography.labelSmall,color=colors.onSurfaceVariant)
        }
        if (here && p.follow) Action(Glyph.AudioLines,"追従を停止") {p.follow=false}
        else Skip(p,a,-10)
        PlayButton(p, a, compact = true)
        Skip(p,a,30)
        if (!here) Action(Glyph.X,"再生を終了") { p.stop() }
    }
}

@Composable
internal fun Cue(m: ReaderModel,a: Article,index:Int,seconds:Int,modifier:Modifier) {
    val p=m.player
    val active by remember(a.id,a.revision,index) { derivedStateOf { p.id==a.id && a.episode?.at(p.elapsed)==index } }
    val marked = a.highlights.any { it.revision == a.revision && it.paragraph == index && it.seconds != null }
    val time = playbackTime(seconds)
    Row(modifier.padding(horizontal=Space.lg), verticalAlignment=Alignment.CenterVertically) {
        TextButton({ p.start(a,seconds) }, colors=ButtonDefaults.textButtonColors(
            contentColor=if(active) colors.primary else colors.onSurfaceVariant,
            containerColor=if(active) colors.primaryContainer else androidx.compose.ui.graphics.Color.Transparent)) {
            Icon(if(active) Glyph.AudioLines else Glyph.CirclePlay,"ここから再生",Modifier.size(18.dp))
            Spacer(Modifier.width(Space.sm))
            Text(time, fontFamily=androidx.compose.ui.text.font.FontFamily.Monospace)
        }
        Action(Glyph.Highlighter, if(marked) "$time のハイライトを開く" else "$time をハイライト",
            tint=if(marked) colors.primary else colors.onSurfaceVariant) {
            if(marked) m.navigate("memos") else capture(m,a,seconds,index)
        }
    }
}

internal fun Article.cueAt(second:Int):Passage? {
    val index=episode?.at(second) ?: -1
    val text=paragraphs.getOrNull(index) ?: return null
    return Passage(index,0,text.length.coerceAtMost(8000))
}

internal fun capture(m:ReaderModel,a:Article,time:Int,index:Int=a.episode?.at(time)?.coerceAtLeast(0) ?: 0) {
    val line = m.translation.lines[index]?.takeIf { m.translation.mode == '3' }
    val text = line ?: a.paragraphs.getOrNull(index) ?: return
    val mark=Passage(index,0,text.length.coerceAtMost(8000),line).highlight(a) ?: return
    val clip=mark.copy(seconds=time,tags=listOf("クリップ"))
    m.change(a,"annotation",wire.encodeToJsonElement(clip))
    m.notice="${playbackTime(time)} をハイライトに保存しました"
}

internal fun Article.speechLabel(): String? {
    val elapsed = speechSeconds?.let(::playbackTime)
    val total = episode?.duration?.let { " / " + playbackTime(it) }.orEmpty()
    return when {
        speech == "failed" -> elapsed?.let { "$it から再開" } ?: "書き起こしを再試行"
        speech == "queued" -> "書き起こし待ち"
        speech == "running" -> elapsed?.let { "書き起こし中  $it$total" } ?: "書き起こしを準備中"
        content in setOf("queued","fetching") -> "書き起こしを取得中"
        else -> null
    }
}

@Composable
internal fun EpisodeNotes(m: ReaderModel, a: Article, ep: Episode, docked: Boolean) {
    val p = m.player
    val active = p.id == a.id
    val selected = ep.at(p.position(a))
    val processing = a.speech in setOf("queued", "running") || a.content in setOf("queued", "fetching")
    val captioned = ep.starts != null
    if (!captioned || processing || a.speech=="failed") {
        OutlinedButton({ m.refreshArticle(a,"transcribe") },enabled=!processing,modifier=Modifier.fillMaxWidth()) {
            Icon(Glyph.Captions,null,Modifier.size(19.dp))
            Spacer(Modifier.width(Space.sm))
            Text(a.speechLabel() ?: when {
                ep.transcriptUrl!=null -> "配信元の書き起こしを開く"
                else -> "音声から書き起こす"
            })
        }
    } else {
        Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically) {
            if (docked) Spacer(Modifier.weight(1f))
            else Text(if(ep.generated)"自動書き起こし" else "書き起こし",Modifier.weight(1f),fontWeight=FontWeight.Bold)
            if(selected>=0 && active) TextButton({
                p.follow=!p.follow
                if (p.follow) m.citationJumps.tryEmit(selected)
            },colors=ButtonDefaults.textButtonColors(contentColor = colors.onSurface)) {Text(if(p.follow)"追従を停止" else "再生に追従")}
            if(ep.description!=null) {
                var details by rememberSaveable { mutableStateOf(false) }
                TextButton({details=true},colors=ButtonDefaults.textButtonColors(contentColor = colors.onSurface)) {Text("番組説明")}
                if(details) AlertDialog({details=false},confirmButton={TextButton({details=false}){Text("閉じる")}},
                    title = { Text("番組説明") }, text = { EpisodeDescription(m, a, ep.description) { details=false } })
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun EpisodeIndex(m: ReaderModel, a: Article, ep: Episode, chapters: List<Chapter>, dismiss: () -> Unit) {
    ModalBottomSheet(onDismissRequest = dismiss) { EpisodeContents(m, a, ep, chapters, dismiss) }
}

@Composable
internal fun EpisodeContents(m: ReaderModel, a: Article, ep: Episode, chapters: List<Chapter>, dismiss: () -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    val clips=a.highlights.filter { "クリップ" in it.tags }.mapNotNull { mark->
        mark.seconds?.let { Chapter(it,"クリップ　"+mark.quote) }
    }
    val active by remember(a.id, chapters, a.played) { derivedStateOf { chapters.chapterAt(m.player.position(a)) } }
    val sections = remember(query, ep, clips, chapters, a.revision) {
        val transcript = ep.starts.orEmpty().mapIndexedNotNull { i,t -> a.paragraphs.getOrNull(i)?.let { Chapter(t,it) } }
        listOf("チャプター" to chapters, "クリップ" to clips, "書き起こし" to transcript)
            .map { (name, rows) -> name to rows.filter { it.title.contains(query, ignoreCase = true) } }
            .filter { it.second.isNotEmpty() }
    }
    Column(Modifier.fillMaxWidth().padding(Space.lg)) {
        OutlinedTextField(query,{query=it},Modifier.fillMaxWidth(),placeholder={Text("章・クリップ・書き起こしを検索")},singleLine=true)
        val queue=m.player.queued()
        // Leave one chapter of context. Playback must not displace someone browsing the list.
        val scroll = key(a.id, query) {
            rememberLazyListState(if (query.isEmpty() && queue.isEmpty() && active >= 3) active else 0)
        }
        LazyColumn(Modifier.fillMaxWidth().heightIn(min=180.dp,max=580.dp), state = scroll) {
            if (query.isBlank() && queue.isNotEmpty()) {
                item { Section("このあと再生") }
                itemsIndexed(queue) { _,next ->
                    Row(verticalAlignment=Alignment.CenterVertically) {
                        Text(next.title,Modifier.weight(1f).clickable {m.player.start(next);m.open(next);dismiss()}.padding(vertical=Space.md))
                        Action(Glyph.X,"キューから外す") { m.player.schedule(next) }
                    }
                }
            }
            if (sections.isEmpty() && (queue.isEmpty() || query.isNotBlank())) {
                item { Text(if(query.isEmpty())"書き起こしやクリップがここに並びます" else "該当する箇所はありません",Modifier.padding(vertical=Space.xl)) }
            }
            for ((name, entries) in sections) {
                item { Section(name) }
                itemsIndexed(entries) { _, entry ->
                    val here = name == "チャプター" && entry == chapters.getOrNull(active)
                    Row(Modifier.fillMaxWidth().semantics { selected = here }
                        .clip(MaterialTheme.shapes.small)
                        .background(if (here) colors.primaryContainer else androidx.compose.ui.graphics.Color.Transparent)
                        .clickable(role = Role.Button) { m.player.start(a,entry.start);dismiss() }
                        .heightIn(min = ReaderSize.androidTouch).padding(horizontal = Space.sm, vertical = Space.md),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.md)) {
                        Text(playbackTime(entry.start), Modifier.widthIn(min = 64.dp), color = if (here) colors.primary else colors.onSurfaceVariant,
                            fontSize = 14.sp, fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace)
                        Text(entry.title, Modifier.weight(1f), fontWeight = if (here) FontWeight.SemiBold else FontWeight.Normal)
                        if (here) Icon(Glyph.AudioLines,"現在のチャプター",Modifier.size(18.dp),tint=colors.primary)
                    }
                }
            }
        }
    }
}

@Composable
internal fun EpisodeTab(label: String, selected: Boolean, action: () -> Unit) {
    Column(Modifier.clickable(onClick = action).semantics { this.selected = selected }
        .heightIn(min = 56.dp).padding(horizontal = Space.md),
        verticalArrangement = Arrangement.SpaceBetween) {
        Spacer(Modifier.height(2.dp))
        Text(label, color = if (selected) colors.onSurface else colors.onSurfaceVariant,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal, fontSize = 15.sp)
        Box(Modifier.width(24.dp).height(2.dp).background(if (selected) colors.primary else colors.surface))
    }
}
