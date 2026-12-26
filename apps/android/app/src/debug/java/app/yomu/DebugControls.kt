package app.yomu

import androidx.compose.runtime.Composable
import androidx.compose.material3.*

@Composable internal fun DebugControls(m: ReaderModel) {
    val local = "http://127.0.0.1:4837"
    if (m.origin != null && m.origin != local) return
    HorizontalDivider()
    Note("Debug ・ 開発用受信箱（127.0.0.1:4837）")
    Choices(listOf("demo" to "Demo data", "worst" to "Worst case", "empty" to "Empty", "one" to "One", "huge" to "1,000 rows"), null) {
        if (m.busy == 0) {
            if (m.origin == local) m.logout { m.pair(local, it, "debug") }
            else m.pair(local, it, "debug")
        }
    }
}
