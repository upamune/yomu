package app.yomu

import android.content.Intent
import android.os.Bundle
import android.view.KeyEvent
import android.view.KeyCharacterMap
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.OutputTransformation
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.material3.*
import androidx.compose.material3.adaptive.collectFoldingFeaturesAsState
import androidx.compose.material3.adaptive.currentWindowAdaptiveInfo
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.window.layout.FoldingFeature
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

class MainActivity : ComponentActivity() {
    private val state by viewModels<ReaderModel>()
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) handle(intent)
        setContent { App(state) }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        val config = resources.configuration
        if (keyboardAvailable(config.keyboard, config.hardKeyboardHidden) &&
            event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0 &&
            event.deviceId != KeyCharacterMap.VIRTUAL_KEYBOARD && !event.isAltPressed) {
            if (event.isCtrlPressed || event.isMetaPressed) {
                if (!event.isShiftPressed && keyCode == KeyEvent.KEYCODE_K && state.shortcut('k', command = true)) return true
            } else if (state.shortcut(event.unicodeChar.toChar())) return true
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    private fun handle(intent: Intent) {
        if (intent.action == Intent.ACTION_SEND && intent.type == "text/plain")
            intent.getStringExtra(Intent.EXTRA_TEXT)?.let(state::share)
    }
}

@Composable
private fun App(m: ReaderModel) {
    val keyboard = hasHardwareKeyboard
    LaunchedEffect(keyboard) {
        if (!keyboard) {
            m.showKeys = false
            m.showCommands = false
            m.jumping = false
        }
    }
    val owner = LocalLifecycleOwner.current
    val waiting = remember(m) {
        derivedStateOf {
            (m.reading.page == "chat" || m.reading.page == "ask") &&
                m.data.messages.any { it.thread == m.reading.thread && it.pending } ||
                (m.reading.page == "library" || m.reading.page == "ask") && m.reading.detail &&
                (m.article?.speech in setOf("queued","running") || m.article?.rss?.status in setOf("queued", "running") || m.article?.reading?.brief?.status in setOf("queued", "running") || m.article?.content in setOf("queued", "fetching"))
        }
    }
    val interval = if (waiting.value && !m.offline) 4_000L else 60_000L
    LaunchedEffect(owner, m, interval) {
        owner.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) { delay(interval); m.sync() }
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_START) {
        m.foreground.value = true
        if (m.ready) m.sync()
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { m.foreground.value = false; m.player.persist(); m.persist() }
    val snack = remember { SnackbarHostState() }
    LaunchedEffect(m.notice) {
        m.notice?.let {
            snack.showSnackbar(it, withDismissAction = true, duration = SnackbarDuration.Short)
            m.notice = null
        }
    }
    ReaderTheme {
        Surface(color = colors.background, modifier = Modifier.fillMaxSize()) {
            Box(Modifier.windowInsetsPadding(WindowInsets.safeDrawing)) {
                val r = m.reading
                when {
                    !m.ready -> CircularProgressIndicator(Modifier.align(Alignment.Center))
                    m.deviceId == null -> PairDevice(m)
                    else -> {
                        val panels = androidx.compose.runtime.saveable.rememberSaveableStateHolder()
                        BackHandler(r.page != "library" || r.detail || r.filter != "all" || r.query.isNotEmpty(), m::back)
                        val features by collectFoldingFeaturesAsState()
                        val fold = features.firstOrNull { it.isSeparating || it.occlusionType == FoldingFeature.OcclusionType.FULL }
                        val tabletop = currentWindowAdaptiveInfo().windowPosture.isTabletop
                        val horizontal = fold?.orientation == FoldingFeature.Orientation.HORIZONTAL
                        val density = LocalDensity.current
                        BoxWithConstraints(Modifier.fillMaxSize()) {
                            val insets = WindowInsets.safeDrawing
                            val left = insets.getLeft(density, androidx.compose.ui.unit.LayoutDirection.Ltr)
                            val top = insets.getTop(density)
                            val start = with(density) {
                                (if (fold == null) 0 else if (horizontal) fold.bounds.top - top else fold.bounds.left - left).toDp()
                            }
                            val end = with(density) {
                                (if (fold == null) 0 else if (horizontal) fold.bounds.bottom - top else fold.bounds.right - left).toDp()
                            }
                            val useVertical = fold != null && !horizontal && start > 0.dp && end < maxWidth
                            val useHorizontal = fold != null && horizontal && start > 0.dp && end < maxHeight
                            val companion = when (r.page) {
                                "ask", "memos", "notes", "annotation", "proposals" -> if (!useHorizontal && !tabletop) m.article else null
                                else -> null
                            }
                            val asking = companion?.takeIf { r.page == "ask" || r.page == "memos" }
                            val sideWidth = companion?.let {
                                articleSidebarWidth(maxWidth, density.fontScale, start.takeIf { useVertical }, end)
                            }
                            if (r.page == "library" || sideWidth != null || (asking != null && !useVertical)) {
                                Column(Modifier.fillMaxSize()) {
                                    Box(Modifier.weight(1f)) { Library(m, start, end, useVertical, useHorizontal || tabletop, sideWidth) }
                                    val id = m.player.id
                                    if (id != null && m.player.visibleId == null) {
                                        m.data.articles.find { it.id == id }?.let { MiniPlayer(m, it) }
                                    }
                                }
                                if (asking != null && sideWidth == null) {
                                    if (r.page == "memos") MemoSheet(m, asking)
                                    else ArticleQuestionSheet(m, asking)
                                }
                            } else {
                                val safe = when {
                                    useVertical && start > maxWidth - end -> Modifier.padding(end = maxWidth - start)
                                    useVertical -> Modifier.padding(start = end)
                                    useHorizontal -> Modifier.padding(top = end)
                                    else -> Modifier
                                }
                                Box(safe.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
                                    key(r.page) {
                                        when (r.page) {
                                            "menu" -> Screen("ライブラリ", m) { Menu(m) }
                                            "subscribe" -> Subscribe(m)
                                            "sources" -> Sources(m)
                                            "issues" -> panels.SaveableStateProvider("issues") { Issues(m) }
                                            "memos", "notes", "annotation", "proposals" -> KnowledgePanel(m)
                                            "research" -> Research(m)
                                            "chat" -> panels.SaveableStateProvider("chat") { Chat(m) }
                                            "ask" -> Chat(m)
                                            "aiSettings" -> AiSettings(m)
                                            "laterAI" -> LaterPreferences(m)
                                            "rssAI" -> RssPreferences(m)
                                            "delivery" -> DeliveryOptions(m)
                                            "devices" -> Devices(m)
                                            "sample" -> Rating(m)
                                            "conflicts" -> Conflicts(m)
                                            else -> Preferences(m)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                if (keyboard && (m.showKeys || m.showCommands)) CommandDialog(m)
                if (keyboard && m.jumping) Surface(Modifier.align(Alignment.BottomCenter).padding(Space.xl), color = colors.inverseSurface) {
                    Text("G　A すべて　U 未読　S あとで読む　P ピックアップ　F スター", Modifier.padding(Space.md))
                }
                if (m.busy > 0 && r.page != "ask") LinearProgressIndicator(Modifier.fillMaxWidth().height(2.dp))
                val noticePosition = when (r.page) {
                    "chat", "ask" -> Modifier.align(Alignment.TopCenter).padding(top = 56.dp)
                    "library" -> Modifier.align(Alignment.BottomCenter).padding(bottom = if (m.deviceId != null) 56.dp else 0.dp)
                    else -> Modifier.align(Alignment.BottomCenter)
                }
                SnackbarHost(snack, noticePosition)
            }
        }
    }
}

@Composable
private fun PairDevice(m: ReaderModel) {
    var server by rememberSaveable { mutableStateOf("") }
    val code = remember { TextFieldState() }
    var invalid by remember { mutableStateOf(false) }
    var name by rememberSaveable { mutableStateOf(android.os.Build.MODEL) }
    var showCode by rememberSaveable { mutableStateOf(false) }
    val nameValid = name.trim().isNotEmpty() && name.trim().length <= 120
    val scan = rememberLauncherForActivityResult(ScanContract()) { result ->
        result.contents?.let {
            val scanned = pairingDigits(it)
            invalid = scanned?.length != 16
            if (scanned != null && !invalid) code.setTextAndPlaceCursorAtEnd(scanned)
        }
    }
    Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Space.xl), Alignment.Center) {
        Column(Modifier.widthIn(max = 424.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Space.lg)) {
            YomuBrand(large = true)
            Text("自分のライブラリを開く", fontSize = ReaderType.title, fontWeight = FontWeight.SemiBold)
            if (!showCode) {
                if (m.reading.share.isNotEmpty()) Note("共有された URL は登録後に確認できます。")
                OutlinedTextField(server, { server = it }, Modifier.fillMaxWidth(), label = { Text("サーバー URL") },
                    placeholder = { Text("https://yomu.example.test") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
                Field("端末名", name, { name = it })
                if (!nameValid) Text("端末名は1〜120文字で入力してください。", color = colors.error)
                Button({ showCode = true }, Modifier.fillMaxWidth().heightIn(min = 52.dp),
                    enabled = server.isNotBlank() && nameValid) { Text("次へ") }
            } else {
                Note("登録済みの端末で「端末の管理」を開き、ワンタイムコードを発行してください。")
                Text("端末名: ${name.trim()}", fontWeight = FontWeight.Medium)
                OutlinedButton({ showCode = false }, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = m.busy == 0) {
                    Text("変更")
                }
                OutlinedButton({
                    scan.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                        .setPrompt("登録用 QR コードを枠に合わせてください").setBeepEnabled(false))
                }, Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Icon(Glyph.QrCode, null, Modifier.size(20.dp))
                    Spacer(Modifier.width(Space.sm))
                    Text("QR コードを読み取る")
                }
                OutlinedTextField(state = code, modifier = Modifier.fillMaxWidth(),
                    label = { Text("ワンタイムコード") },
                    placeholder = { Text("0000 0000 0000 0000", fontFamily = FontFamily.Monospace) },
                    textStyle = LocalTextStyle.current.copy(fontFamily = FontFamily.Monospace, fontSize = 17.sp),
                    lineLimits = TextFieldLineLimits.SingleLine,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters,
                        keyboardType = KeyboardType.Ascii, autoCorrectEnabled = false),
                    inputTransformation = InputTransformation {
                        val digits = pairingDigits(asCharSequence().toString())
                        invalid = digits == null
                        if (digits == null) revertAllChanges()
                        else if (digits != asCharSequence().toString()) {
                            val pos = pairingDigits(asCharSequence().subSequence(0, selection.end).toString())?.length ?: digits.length
                            replace(0, length, digits)
                            selection = androidx.compose.ui.text.TextRange(pos)
                        }
                    },
                    outputTransformation = OutputTransformation {
                        for (i in 12 downTo 4 step 4) if (length > i) replace(i, i, " ")
                    },
                    isError = invalid)
                if (invalid) Text("数字と A〜F の16文字か、登録用 QR コードを使ってください。", color = colors.error)
                Button({ m.pair(server, code.text.toString(), name.trim()) }, Modifier.fillMaxWidth().heightIn(min = 52.dp),
                    enabled = server.isNotBlank() && nameValid && code.text.length == 16 && !invalid && m.busy == 0) { Text("端末を登録") }
                Note("初めての端末では、サーバーで発行したコードを使います。")
            }
            DebugControls(m)
        }
    }
}

internal fun stamp(time: Long, compact: Boolean = false): String {
    if (time <= 0) return "日時不明"
    val date = Instant.ofEpochMilli(time).atZone(ZoneId.systemDefault())
    return DateTimeFormatter.ofPattern(if (!compact) "yyyy年M月d日  HH:mm"
        else if (date.toLocalDate() == java.time.LocalDate.now()) "HH:mm" else "M/d").format(date)
}
