package app.yomu

import android.content.Context
import androidx.compose.runtime.mutableStateMapOf
import java.io.File
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.*
import okhttp3.OkHttpClient
import okhttp3.Request

internal fun audioAddress(raw: String) = originalUrl(raw)?.takeIf {
    it.isHttps || (BuildConfig.DEBUG && it.host == "127.0.0.1")
}

// Kept in app-private storage until removed in the player or on device unlink.
internal class EpisodeFiles(context: Context, private val scope: CoroutineScope) {
    private val directory = File(context.noBackupFilesDir, "episodes")
    private val client = OkHttpClient.Builder().followSslRedirects(false)
        .callTimeout(8, TimeUnit.MINUTES).build()
    private val jobs = mutableMapOf<String, Job>()
    private val progress = mutableStateMapOf<String, Int>()
    private val disk = Dispatchers.IO.limitedParallelism(1)
    private val limit = 160L * 1024L * 1024L
    private fun file(a: Article): File {
        val key = UUID.nameUUIDFromBytes((a.id + "\u0000" + a.episode?.audio).toByteArray())
        return File(directory, key.toString())
    }
    fun path(a: Article) = file(a).takeIf { it.isFile }

    fun state(a: Article): Int? = progress[a.id] ?: if (path(a) != null) 100 else null

    fun toggle(a: Article) {
        val id = a.id
        val url = audioAddress(a.episode?.audio ?: return) ?: return
        jobs.remove(id)?.let { it.cancel(); progress.remove(id); return }
        val target = file(a)
        if (target.isFile) {
            if (target.delete()) progress.remove(id)
            return
        }
        if (jobs.size >= 2) { progress[id] = -1; return }
        progress[id] = 0
        jobs[id] = scope.launch {
            try {
                withContext(disk) {
                    directory.mkdirs()
                    val tmp = File.createTempFile("saving", ".part", directory)
                    try {
                        client.newCall(Request.Builder().url(url).build()).execute().use { response ->
                            check(response.code == 200)
                            val body = checkNotNull(response.body)
                            val length = body.contentLength()
                            check(length <= limit && length < directory.usableSpace)
                            val input = body.byteStream()
                            var size = 0L
                            var last = 0
                            tmp.outputStream().use { output ->
                                val buf = ByteArray(65536)
                                while (true) {
                                    ensureActive()
                                    val n = input.read(buf)
                                    if (n < 0) break
                                    size += n
                                    check(size <= limit)
                                    output.write(buf, 0, n)
                                    val percent = if (length > 0) (size * 100 / length).toInt().coerceAtMost(99) else 0
                                    if (percent > last) {
                                        withContext(Dispatchers.Main) { progress[id] = percent }
                                        last = percent
                                    }
                                }
                            }
                            check(size > 0 && (length < 0 || size == length))
                        }
                        ensureActive()
                        check(tmp.renameTo(target))
                    } finally { tmp.delete() }
                }
                progress[id] = 100
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { if (isActive) progress[id] = -1 }
            finally { if (jobs[id] === coroutineContext[Job]) jobs.remove(id) }
        }
    }
    init {
        scope.launch(disk) { directory.listFiles()?.filter { it.extension == "part" }?.forEach { it.delete() } }
    }
    suspend fun clear() {
        jobs.values.toList().forEach { it.cancel() }
        client.dispatcher.cancelAll()
        progress.clear()
        jobs.clear()
        withContext(disk) { directory.deleteRecursively() }
    }
}
