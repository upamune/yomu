package app.yomu

import androidx.compose.foundation.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.encodeToJsonElement

@Composable
private fun Toggle(p: EpisodePlayer, a: Article, prominent: Boolean) {
    val active = p.id == a.id
    val pause = active && (p.playing || p.loading)
    val icon = if (pause) Glyph.Pause else Glyph.Play
    val label = if (pause) "一時停止" else "再生"
    if (prominent) FilledIconButton({ p.toggle(a) }, Modifier.size(54.dp)) { Icon(icon, label) }
    else Action(icon,label) { p.toggle(a) }
}

@Composable
private fun Skip(p: EpisodePlayer, a: Article, amount: Int) {
    val description = if (amount<0) "${-amount}秒戻る" else "${amount}秒進む"
    IconButton({ p.seek(a,p.position(a)+amount) },Modifier.size(48.dp)) {
        Box(contentAlignment = Alignment.Center) {
            Icon(if (amount<0) Glyph.RotateCcw else Glyph.RotateCw,description,Modifier.size(30.dp))
            Text(kotlin.math.abs(amount).toString(),Modifier.clearAndSetSemantics {},fontWeight=FontWeight.SemiBold,fontSize=10.sp)
        }
    }
}

@Composable
internal fun MiniPlayer(m: ReaderModel, a: Article) {
    val p=m.player
    val here=m.article?.id==a.id && m.reading.detail
    HorizontalDivider()
    Row(Modifier.fillMaxWidth().background(colors.surfaceContainer).padding(start=Space.md),verticalAlignment=Alignment.CenterVertically) {
        Column(Modifier.weight(1f).clickable {
            if (!here) m.open(a)
            else m.citationJumps.tryEmit(a.episode?.at(p.elapsed) ?: -1)
        }) {
            Text(a.title, maxLines=1,overflow=TextOverflow.Ellipsis,style=MaterialTheme.typography.labelLarge)
            Text(if(p.error) "再生できません" else playbackTime(p.elapsed),style=MaterialTheme.typography.labelSmall,color=colors.onSurfaceVariant)
        }
        if (here && p.follow) Action(Glyph.AudioLines,"追従を停止") {p.follow=false}
        else Skip(p,a,-10)
        Toggle(p,a,false)
        Skip(p,a,30)
        Action(Glyph.X,"再生を終了") { p.stop() }
    }
}

@Composable
internal fun Cue(m: ReaderModel,a: Article,index:Int,seconds:Int,modifier:Modifier) {
    val p=m.player
    val active by remember(a.id,a.revision,index) { derivedStateOf { p.id==a.id && a.episode?.at(p.elapsed)==index } }
    TextButton({p.start(a,seconds)},modifier.padding(horizontal=Space.lg),
        colors=ButtonDefaults.textButtonColors(contentColor=if(active)colors.primary else colors.onSurfaceVariant)) {
        Icon(if(active) Glyph.AudioLines else Glyph.CirclePlay,"ここから再生",Modifier.size(18.dp))
        Spacer(Modifier.width(Space.sm))
        Text(playbackTime(seconds))
    }
}

internal fun Article.cueAt(second:Int):Passage? {
    val index=episode?.at(second) ?: -1
    val text=paragraphs.getOrNull(index) ?: return null
    return Passage(index,0,text.length.coerceAtMost(8000))
}

internal fun capture(m:ReaderModel,a:Article,time:Int) {
    val mark=(a.cueAt(time) ?: a.paragraphs.firstOrNull()?.let { Passage(0,0,it.length.coerceAtMost(8000)) })
        ?.highlight(a) ?: return
    val clip=mark.copy(seconds=time,tags=listOf("クリップ"))
    m.change(a,"annotation",wire.encodeToJsonElement(clip))
    m.notice="${playbackTime(time)} をハイライトに保存しました"
}

@Composable
private fun Choice(icon: ImageVector, label: String, options: List<String>, choose:(Int)->Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        TextButton({expanded=true},colors=quietColors()) {
            if (icon != Glyph.AudioLines) Icon(icon,null,Modifier.size(17.dp))
            Spacer(Modifier.width(Space.xs))
            Text(label)
        }
        DropdownMenu(expanded,{expanded=false}) {
            options.forEachIndexed { i, title ->
                DropdownMenuItem(text={Text(title)},onClick={expanded=false;choose(i)})
            }
        }
    }
}

@Composable
private fun quietColors() = ButtonDefaults.textButtonColors(contentColor=colors.onSurface)

@Composable
internal fun EpisodeControls(m: ReaderModel, a: Article, ep: Episode) {
    val p=m.player
    val active=p.id==a.id
    val duration=if(active && p.duration>0) p.duration else ep.duration?:0
    var scrub by remember(a.id) { mutableStateOf<Float?>(null) }
    var browse by rememberSaveable(a.id) { mutableStateOf(false) }
    val position=scrub?.toInt() ?: p.position(a)
    val processing=a.speech in setOf("queued","running") || a.content in setOf("queued","fetching")
    val captioned=ep.starts!=null
    val selected=ep.at(position)
    val chapters=ep.chapters.ifEmpty { (a.rss ?: a.reading?.brief)?.chapters.orEmpty() }
    val current=chapters.lastOrNull { it.start<=position }
    val rates=listOf(.75f,1f,1.2f,1.5f,1.75f,2f,2.5f)
    val timers=listOf(0,10,20,30,60)
    Column(Modifier.fillMaxWidth().background(colors.surfaceContainer,MaterialTheme.shapes.large).padding(horizontal=Space.md,vertical=Space.sm)) {
        Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(Space.sm)) {
            if (m.reading.images && a.image!=null) Photo(m,"article/${a.id}",Modifier.size(42.dp).clip(RoundedCornerShape(8.dp)))
            else Icon(Glyph.Headphones,null,Modifier.size(18.dp),tint=colors.onSurfaceVariant)
            Text(current?.title ?: a.source, Modifier.weight(1f),fontWeight=FontWeight.Medium,maxLines=2,overflow=TextOverflow.Ellipsis)
            EpisodeOptions(a, p)
            Action(Glyph.ListMusic,"章・書き起こし・クリップを検索") {browse=true}
        }
        if (duration>0) {
            Slider((scrub ?: position.toFloat()).coerceIn(0f,duration.toFloat()),{scrub=it},Modifier.semantics {contentDescription="再生位置"},
                valueRange=0f..duration.toFloat(),onValueChangeFinished={scrub?.let {p.seek(a,it.toInt())};scrub=null})
        }
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
            Note(playbackTime(position))
            if(duration>0) Note("−"+playbackTime((duration-position).coerceAtLeast(0)))
        }
        Row(Modifier.fillMaxWidth().padding(vertical=Space.xs),horizontalArrangement=Arrangement.SpaceEvenly,verticalAlignment=Alignment.CenterVertically) {
            Skip(p,a,-10)
            Toggle(p,a,true)
            Skip(p,a,30)
        }
        Box(Modifier.height(4.dp)) { if(active && p.loading) LinearProgressIndicator(Modifier.fillMaxWidth()) }
        if(active && p.error) Note("音声を再生できません。接続を確認して再生してください。")
        FlowRow(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceEvenly) {
            Choice(Glyph.AudioLines,"${p.speed}×",rates.map{"${it}×"}) {p.rate(rates[it])}
            Choice(Glyph.Moon,if(p.sleepUntil>0)"設定中" else "タイマー",timers.map{if(it==0)"オフ" else "${it}分"}) {p.sleep(timers[it])}
            Choice(Glyph.Clock,"移動",listOf("30秒戻る","10秒戻る","10秒進む","30秒進む")) {p.seek(a,position+listOf(-30,-10,10,30)[it])}
        }
        HorizontalDivider()
        FlowRow(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceEvenly) {
            TextButton({capture(m,a,position)},enabled=a.paragraphs.isNotEmpty(),colors=quietColors()) {
                Icon(Glyph.Highlighter,null,Modifier.size(17.dp))
                Text(" クリップ")
            }
            if (!ep.starts.isNullOrEmpty()) TextButton({
                m.update(m.reading.copy(selection=a.cueAt(position),thread=null))
                m.chat("article")
            },enabled=selected>=0,colors=quietColors()) {
                Icon(Glyph.Sparkles,null,Modifier.size(17.dp))
                Text(" ここを質問")
            }
            TextButton({m.refreshArticle(a,"summary")},enabled=!processing&&a.paragraphs.isNotEmpty()&&(a.rss?:a.reading?.brief)?.status !in setOf("queued","running"),colors=quietColors()) {
                Icon(Glyph.FileText,null,Modifier.size(17.dp))
                Text(if (captioned)" 要約" else " 説明を要約")
            }
        }
    }
    if (!captioned || processing || a.speech=="failed") {
        OutlinedButton({ m.refreshArticle(a,"transcribe") },enabled=!processing,modifier=Modifier.fillMaxWidth()) {
            Icon(Glyph.Captions,null,Modifier.size(19.dp))
            Spacer(Modifier.width(Space.sm))
            Text(when {
                processing -> "書き起こしを準備中"
                a.speech=="failed" -> "書き起こしを再試行"
                ep.transcriptUrl!=null -> "配信元の書き起こしを開く"
                else -> "音声から書き起こす"
            })
        }
    } else {
        Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically) {
            Text(if(ep.generated)"自動書き起こし" else "書き起こし",Modifier.weight(1f),fontWeight=FontWeight.Bold)
            if(selected>=0 && active) TextButton({
                p.follow=!p.follow
                if (p.follow) m.citationJumps.tryEmit(selected)
            },colors=quietColors()) {Text(if(p.follow)"追従を停止" else "再生に追従")}
            if(ep.description!=null) {
                var details by rememberSaveable { mutableStateOf(false) }
                TextButton({details=true},colors=quietColors()) {Text("番組説明")}
                if(details) AlertDialog({details=false},confirmButton={TextButton({details=false}){Text("閉じる")}},
                    text={Text(ep.description,Modifier.verticalScroll(rememberScrollState()))})
            }
        }
    }
    if (browse) EpisodeIndex(m,a,ep,chapters) {browse=false}
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun EpisodeIndex(m:ReaderModel,a:Article,ep:Episode,chapters:List<Chapter>,dismiss:()->Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    val clips=a.highlights.filter { "クリップ" in it.tags }.mapNotNull { mark->
        mark.seconds?.let { Chapter(it,"クリップ　"+mark.quote) }
    }
    val items=remember(query,ep,clips,chapters) {
        (chapters+clips+ep.starts.orEmpty().mapIndexedNotNull { i,t->a.paragraphs.getOrNull(i)?.let {Chapter(t,it)} })
            .filter { it.title.contains(query,ignoreCase=true) }
    }
    ModalBottomSheet(onDismissRequest=dismiss) {
        Column(Modifier.fillMaxWidth().padding(horizontal=Space.lg)) {
            OutlinedTextField(query,{query=it},Modifier.fillMaxWidth(),placeholder={Text("章・クリップ・書き起こしを検索")},singleLine=true)
            val queue=m.player.queued()
            LazyColumn(Modifier.fillMaxWidth().heightIn(min=180.dp,max=580.dp)) {
                if (query.isBlank() && queue.isNotEmpty()) {
                    item { Section("このあと再生") }
                    itemsIndexed(queue) { _,next ->
                        Row(verticalAlignment=Alignment.CenterVertically) {
                            Text(next.title,Modifier.weight(1f).clickable {m.player.start(next);m.open(next);dismiss()}.padding(vertical=Space.md))
                            Action(Glyph.X,"キューから外す") { m.player.schedule(next) }
                        }
                    }
                }
                if (items.isEmpty() && (queue.isEmpty()||query.isNotBlank())) item { Text(if(query.isEmpty())"書き起こしやクリップがここに並びます" else "該当する箇所はありません",Modifier.padding(vertical=Space.xl)) }
                itemsIndexed(items) { _,entry->
                    Row(Modifier.fillMaxWidth().clickable { m.player.start(a,entry.start);dismiss() }.padding(vertical=Space.md),
                        horizontalArrangement=Arrangement.spacedBy(Space.md)) {
                        Text(playbackTime(entry.start),color=colors.primary)
                        Text(entry.title)
                    }
                }
            }
        }
    }
}

@Composable
private fun EpisodeOptions(a:Article,p:EpisodePlayer) {
    var expanded by remember { mutableStateOf(false) }
    val progress=p.files.state(a)
    Box {
        Action(if(progress==100) Glyph.Check else Glyph.EllipsisVertical, "音声の操作") { expanded=true }
        DropdownMenu(expanded,{expanded=false}) {
            DropdownMenuItem(text={Text(when (progress) {
                null -> "オフライン用に保存"
                -1 -> "保存を再試行"
                100 -> "端末の音声を削除"
                else -> "保存を中止　$progress%"
            })},leadingIcon={Icon(Glyph.Download,null)},onClick={p.files.toggle(a);expanded=false})
            DropdownMenuItem(text={Text("イヤホンの「前へ」でクリップ")},leadingIcon={Checkbox(p.headset,onCheckedChange=null)},onClick={p.switchCapture();expanded=false})
            if(p.id!=a.id) DropdownMenuItem(text={Text(if(a.id in p.queue) "キューから外す" else "再生キューに追加")},
                leadingIcon={Icon(Glyph.ListMusic,null)},onClick={p.schedule(a);expanded=false})
            else DropdownMenuItem(text={Text("再生を終了")},onClick={p.stop();expanded=false})
        }
    }
}
