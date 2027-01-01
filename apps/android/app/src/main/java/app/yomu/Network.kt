package app.yomu

import kotlinx.serialization.json.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.ConnectionPool
import okhttp3.Request
import okhttp3.ResponseBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

internal fun origin(input: String, debug: Boolean = BuildConfig.DEBUG): String {
    val url = input.trim().toHttpUrlOrNull() ?: error("サーバーの URL を入力してください")
    require(url.isHttps || (debug && url.host == "127.0.0.1")) { "HTTPS のみ利用できます" }
    require(url.username.isEmpty() && url.password.isEmpty() && url.encodedPath == "/" &&
        url.query == null && url.fragment == null) { "サーバーのオリジンだけを入力してください" }
    return url.toString().removeSuffix("/")
}

internal class RemoteError(val code: Int, message: String) : IOException(message)

internal suspend fun Api.changePages(after: Long, receive: suspend (Snapshot) -> Unit) {
    var cursor = after
    repeat(64) { index ->
        val page = withContext(Dispatchers.IO) { changes(cursor) }
        val previous = if (index == 0 && page.reset) 0L else cursor
        if (page.more && page.cursor <= previous) {
            throw IOException("同期の続きが取得できません")
        }
        receive(page)
        if (!page.more) return
        cursor = page.cursor
    }
    throw IOException("同期のページ数が上限を超えました")
}

// OkHttp exposes the decoded stream here, including chunked and gzip replies.
internal fun ResponseBody.boundedText(limit: Long, json: Boolean): String {
    if (contentLength() > limit) throw IOException("応答のサイズが上限を超えました")
    val input = source()
    if (input.request(limit + 1)) throw IOException("応答のサイズが上限を超えました")
    val text = input.readUtf8().removePrefix("\uFEFF")
    if (!json) return text
    var depth = 0
    var quoted = false
    var escaped = false
    for (c in text) {
        when {
            escaped -> escaped = false
            quoted && c == '\\' -> escaped = true
            c == '"' -> quoted = !quoted
            quoted -> continue
            c == '{' || c == '[' -> if (++depth > 64) throw IOException("JSON の階層が深すぎます")
            c == '}' || c == ']' -> if (--depth < 0) throw IOException("JSON の形式が不正です")
        }
    }
    return text
}

internal class Api(private val base: String, private val token: String? = null) {
    companion object {
        private val http = OkHttpClient.Builder()
            // Retire idle sockets before the local Node host closes them at 5s.
            .connectionPool(ConnectionPool(5, 4, TimeUnit.SECONDS))
            .callTimeout(90, TimeUnit.SECONDS)
            .readTimeout(80, TimeUnit.SECONDS)
            .retryOnConnectionFailure(false)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()

        // After a fold or screen lock a pooled connection can have been closed
        // by the host. Let OkHttp recover reads without replaying writes.
        private val reads = http.newBuilder().retryOnConnectionFailure(true).build()

        // A web turn can wait for the planner, search worker and answer in sequence.
        private val chat = http.newBuilder()
            .callTimeout(165, TimeUnit.SECONDS)
            .readTimeout(160, TimeUnit.SECONDS).build()

        // Saving can follow a long pause while the reader types. Open a fresh
        // connection for these infrequent writes, without replaying a POST.
        private val saves = http.newBuilder()
            .connectionPool(ConnectionPool(0, 1, TimeUnit.SECONDS)).build()
    }

    fun raw(path: String, data: JsonObject? = null, method: String = if (data == null) "GET" else "POST"): String {
        require(path.startsWith("/") && !path.contains(".."))
        val builder = Request.Builder().url("$base/v1$path")
        if (token != null) builder.header("Authorization", "Bearer $token")
        val body = data?.toString()?.toRequestBody("application/json; charset=utf-8".toMediaType())
        val client = when {
            method == "GET" -> reads
            path == "/agent" || path == "/chat" -> chat
            path == "/later" || path == "/article-refresh" -> saves
            else -> http
        }
        client.newCall(builder.method(method, body).build()).execute().use { response ->
            if (!response.isSuccessful) {
                val msg = runCatching {
                    val text = response.body?.boundedText(64 * 1024L, json = true).orEmpty()
                    wire.parseToJsonElement(text).jsonObject["error"]?.jsonPrimitive?.content
                }.getOrNull()
                throw RemoteError(response.code, msg?.take(200) ?: "通信エラー (${response.code})")
            }
            return response.body?.boundedText(16 * 1024 * 1024L, json = path != "/opml" || method != "GET").orEmpty()
        }
    }

    fun request(path: String, data: JsonObject? = null, method: String = if (data == null) "GET" else "POST"): JsonObject =
        wire.parseToJsonElement(raw(path, data, method).ifBlank { "{}" }).jsonObject

    fun pair(code: String, name: String): Login {
        val response = request("/pair", json("code" to code.trim(), "name" to name.trim()))
        return Login(base, response.getValue("token").jsonPrimitive.content, response.getValue("deviceId").jsonPrimitive.content)
    }

    fun article(id: String, revision: Int): Article = wire.decodeFromString(raw("/articles/${java.net.URLEncoder.encode(id, "UTF-8")}?revision=$revision"))
}

internal fun pairingDigits(value: String): String? =
    java.text.Normalizer.normalize(value, java.text.Normalizer.Form.NFKC)
        .filterNot { it.isWhitespace() || it == '-' }
        .uppercase().takeIf { it.length <= 16 && it.all { c -> c in '0'..'9' || c in 'A'..'F' } }
