package app.yomu

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun Action(icon: ImageVector, label: String, tint: Color = colors.onSurfaceVariant, enabled: Boolean = true, shortcut: String? = null, onClick: () -> Unit) {
    IconButton(onClick, Modifier.size(ReaderSize.androidTouch), enabled = enabled) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, label, Modifier.size(22.dp), tint = if (enabled) tint else tint.copy(alpha = 0.35f))
            KeyHint(shortcut)
        }
    }
}

@Composable
internal fun Header(title: String, back: (() -> Unit)? = null, leading: (@Composable () -> Unit)? = null, subtitle: String? = null, actions: @Composable RowScope.() -> Unit = {}) {
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = Space.xs), verticalAlignment = Alignment.CenterVertically) {
        leading?.invoke()
        if (back != null) Action(Glyph.ArrowLeft, "戻る", onClick = back)
        Column(Modifier.weight(1f).padding(start = if (back == null && leading == null) 12.dp else 0.dp)) {
            Text(title, fontSize = ReaderType.reading, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (subtitle != null) Text(subtitle, fontSize = ReaderType.meta, color = colors.onSurfaceVariant, maxLines = 1)
        }
        actions()
    }
}

@Composable
internal fun Screen(title: String, m: ReaderModel, actions: @Composable RowScope.() -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.widthIn(max = 720.dp).fillMaxSize().background(colors.surface)) {
        Header(title, m::back, actions = actions)
        HorizontalDivider()
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = Space.lg, vertical = Space.lg),
            verticalArrangement = Arrangement.spacedBy(Space.md), content = content)
    }
}

@Composable
internal fun Section(label: String) =
    Text(label, Modifier.padding(top = Space.sm), color = colors.onSurface, fontSize = 17.sp, fontWeight = FontWeight.Bold)
@Composable
internal fun Note(text: String) = Text(text, color = colors.onSurfaceVariant, fontSize = ReaderType.summary, lineHeight = 21.sp)
@Composable
internal fun Field(label: String, value: String, change: (String) -> Unit, lines: Int = 1, enabled: Boolean = true) {
    OutlinedTextField(value, change, modifier = Modifier.fillMaxWidth(), label = { Text(label) },
        enabled = enabled, singleLine = lines == 1, minLines = lines, maxLines = if (lines == 1) 1 else 16)
}
@Composable
internal fun Toggle(label: String, checked: Boolean, enabled: Boolean = true, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = ReaderSize.androidTouch).toggleable(checked, enabled = enabled, role = Role.Switch, onValueChange = change), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f).padding(end = Space.sm))
        Switch(checked, onCheckedChange = null, enabled = enabled)
    }
}
@Composable
internal fun LinkRow(icon: ImageVector, title: String, selected: Boolean = false, count: String? = null, shortcut: String? = null, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(Radius.row))
        .background(if (selected) colors.primaryContainer else Color.Transparent).clickable(onClick = onClick)
        .heightIn(min = ReaderSize.androidTouch).padding(horizontal = Space.md, vertical = Space.tight), verticalAlignment = Alignment.CenterVertically) {
        val accent = if (selected) colors.primary else colors.onSurfaceVariant
        Icon(icon, null, Modifier.size(21.dp), tint = accent)
        Text(title, Modifier.weight(1f).padding(horizontal = Space.md), color = if (selected) accent else colors.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (shortcut != null && hasHardwareKeyboard) Note(shortcut)
        if (count != null) { Spacer(Modifier.width(Space.sm)); Note(count) }
    }
}

@Composable
internal fun DestructiveAction(label: String, enabled: Boolean = true, onClick: () -> Unit) {
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.heightIn(min = 48.dp),
        colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.error)
    ) { Text(label) }
}

@Composable
internal fun Choices(options: List<Pair<String, String>>, value: String?, change: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.tight)) {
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
