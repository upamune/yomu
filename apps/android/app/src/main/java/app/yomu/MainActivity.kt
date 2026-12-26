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
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.material3.adaptive.collectFoldingFeaturesAsState
import androidx.compose.material3.adaptive.currentWindowAdaptiveInfo
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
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
        // Leave IME composition, virtual keyboards, modified and repeated keys alone.
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0 &&
            event.deviceId != KeyCharacterMap.VIRTUAL_KEYBOARD && !event.isCtrlPressed &&
            !event.isAltPressed && !event.isMetaPressed && state.shortcut(event.unicodeChar.toChar())) {
            return true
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

private val day = lightColorScheme(
    secondaryContainer = Color(0xffdbeaff), onSecondaryContainer = Color(0xff084d9e),
    primary = Color(0xff2169c8), primaryContainer = Color(0xffdbeaff), onPrimaryContainer = Color(0xff084d9e),
    background = Color(0xffeceef0), surface = Color.White, onSurface = Color(0xff202227),
    onBackground = Color(0xff202227), surfaceContainer = Color(0xfff3f4f5),
    onSurfaceVariant = Color(0xff5e636b), outlineVariant = Color(0x19151420)
)
private val night = darkColorScheme(
    secondaryContainer = Color(0xff274366), onSecondaryContainer = Color(0xffdbebff),
    primary = Color(0xff87baff), primaryContainer = Color(0xff274366), onPrimaryContainer = Color(0xffdbebff),
    background = Color(0xff191a1e), surface = Color(0xff2a2b2f), onSurface = Color(0xfff0f0f2),
    onBackground = Color(0xfff0f0f2), surfaceContainer = Color(0xff202125),
    onSurfaceVariant = Color(0xffb0b3b8), outlineVariant = Color(0x20eeeeff)
)
internal val colors: ColorScheme @Composable get() = MaterialTheme.colorScheme

@Composable
private fun App(m: ReaderModel) {
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner, m) {
        owner.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) { delay(60_000); m.sync() }
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { m.persist() }
    val snack = remember { SnackbarHostState() }
    LaunchedEffect(m.notice) {
        m.notice?.let {
            snack.showSnackbar(it, withDismissAction = true, duration = SnackbarDuration.Short)
            m.notice = null
        }
    }
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) night else day) {
        Surface(color = colors.background, modifier = Modifier.fillMaxSize()) {
            Box(Modifier.windowInsetsPadding(WindowInsets.safeDrawing)) {
                val r = m.reading
                when {
                    !m.ready -> CircularProgressIndicator(Modifier.align(Alignment.Center))
                    m.deviceId == null -> PairDevice(m)
                    else -> {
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
                            if (r.page == "library") {
                                Library(m, start, end, useVertical, useHorizontal || tabletop)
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
                                            "issues" -> Issues(m)
                                            "chat" -> Chat(m)
                                            "wiki" -> Wiki(m)
                                            "edit" -> WikiEditor(m)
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
                if (m.showKeys) AlertDialog(
                    onDismissRequest = { m.showKeys = false },
                    title = { Text("キーボード操作") },
                    text = { Text("J / K　次の記事・前の記事\nS　あとで読む\nM　未読・既読\nF　スター\nR　印とタグを調整\n/　検索\n?　この一覧") },
                    confirmButton = { TextButton({ m.showKeys = false }) { Text("閉じる") } }
                )
                if (m.busy > 0) LinearProgressIndicator(Modifier.fillMaxWidth().height(2.dp))
                SnackbarHost(snack, Modifier.align(Alignment.BottomCenter).padding(bottom = if (r.page == "library" && m.deviceId != null) 56.dp else 0.dp))
            }
        }
    }
}

@Composable
private fun PairDevice(m: ReaderModel) {
    var server by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf(android.os.Build.MODEL) }
    val scan = rememberLauncherForActivityResult(ScanContract()) { result -> result.contents?.let { code = it.trim() } }
    Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), Alignment.Center) {
        Column(Modifier.widthIn(max = 424.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Image(painterResource(R.drawable.ic_launcher), null, Modifier.size(40.dp).clip(RoundedCornerShape(10.dp)))
                Text("yomu", Modifier.padding(start = 12.dp), fontSize = 28.sp, fontWeight = FontWeight.Bold)
            }
            Text("自分のライブラリを開く", fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
            Note("VPN に接続して、管理画面か登録済みの端末で発行したコードを入力してください。")
            if (m.reading.share.isNotEmpty()) Note("共有された URL は登録後に確認できます。")
            OutlinedTextField(server, { server = it }, Modifier.fillMaxWidth(), label = { Text("サーバー URL") },
                placeholder = { Text("https://yomu.example.test") }, singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
            OutlinedTextField(code, { code = it }, Modifier.fillMaxWidth(), label = { Text("登録コード") }, singleLine = true,
                trailingIcon = { Action(Icons.Outlined.QrCodeScanner, "QR を読み取る") {
                    scan.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setPrompt("登録コードをかざしてください").setBeepEnabled(false))
                } })
            Field("端末名", name, { name = it })
            Button({ m.pair(server, code, name) }, Modifier.fillMaxWidth().heightIn(min = 52.dp),
                enabled = server.isNotBlank() && code.isNotBlank() && m.busy == 0) { Text("端末を登録") }
            DebugControls(m)
        }
    }
}

@Composable
internal fun Action(icon: ImageVector, label: String, tint: Color = colors.onSurfaceVariant, enabled: Boolean = true, onClick: () -> Unit) {
    IconButton(onClick, Modifier.size(48.dp), enabled = enabled) {
        Icon(icon, label, Modifier.size(22.dp), tint = if (enabled) tint else tint.copy(alpha = 0.35f))
    }
}

@Composable
internal fun Header(title: String, back: (() -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}) {
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        if (back != null) Action(Icons.AutoMirrored.Outlined.ArrowBack, "戻る", onClick = back)
        Text(title, Modifier.weight(1f).padding(start = if (back == null) 12.dp else 0.dp),
            fontSize = 18.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        actions()
    }
}

@Composable
internal fun Screen(title: String, m: ReaderModel, actions: @Composable RowScope.() -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.widthIn(max = 720.dp).fillMaxSize().background(colors.surface)) {
        Header(title, m::back, actions)
        HorizontalDivider()
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
    }
}

@Composable
internal fun Section(label: String) =
    Text(label, Modifier.padding(top = 9.dp), color = colors.onSurface, fontSize = 17.sp, fontWeight = FontWeight.Bold)
@Composable
internal fun Note(text: String) = Text(text, color = colors.onSurfaceVariant, fontSize = 14.sp, lineHeight = 21.sp)
@Composable
internal fun Field(label: String, value: String, change: (String) -> Unit, lines: Int = 1) {
    OutlinedTextField(value, change, modifier = Modifier.fillMaxWidth(), label = { Text(label) },
        singleLine = lines == 1, minLines = lines, maxLines = if (lines == 1) 1 else 16)
}
@Composable
internal fun Toggle(label: String, checked: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, role = Role.Switch, onValueChange = change), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f).padding(end = 8.dp))
        Switch(checked, onCheckedChange = null)
    }
}
@Composable
internal fun LinkRow(icon: ImageVector, title: String, selected: Boolean = false, count: String? = null, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
        .background(if (selected) colors.primaryContainer else Color.Transparent).clickable(onClick = onClick)
        .heightIn(min = 48.dp).padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, Modifier.size(21.dp), tint = colors.primary)
        Text(title, Modifier.weight(1f).padding(horizontal = 12.dp), maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (count != null) Note(count)
    }
}
@Composable
internal fun Choices(options: List<Pair<String, String>>, value: String?, change: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        options.forEach { (id, label) ->
            FilterChip(value == id, { change(id) }, { Text(label) })
        }
    }
}
@Composable
internal fun Confirm(title: String, message: String, button: String, cancel: () -> Unit, action: () -> Unit) {
    AlertDialog(onDismissRequest = cancel, title = { Text(title) }, text = { Text(message) },
        confirmButton = { TextButton({ cancel(); action() }) { Text(button) } },
        dismissButton = { TextButton(cancel) { Text("キャンセル") } })
}

internal fun stamp(time: Long, compact: Boolean = false): String {
    if (time <= 0) return "日時不明"
    val date = Instant.ofEpochMilli(time).atZone(ZoneId.systemDefault())
    return DateTimeFormatter.ofPattern(if (!compact) "yyyy年M月d日  HH:mm"
        else if (date.toLocalDate() == java.time.LocalDate.now()) "HH:mm" else "M/d").format(date)
}
