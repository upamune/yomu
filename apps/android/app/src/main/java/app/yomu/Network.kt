package app.yomu

import kotlinx.serialization.json.*
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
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

internal class Api(private val base: String, private val token: String? = null) {
    companion object {
        private val http = OkHttpClient.Builder()
            .callTimeout(90, TimeUnit.SECONDS)
            .readTimeout(80, TimeUnit.SECONDS)
            .retryOnConnectionFailure(false)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
    }

    fun raw(path: String, data: JsonObject? = null, method: String = if (data == null) "GET" else "POST"): String {
        require(path.startsWith("/") && !path.contains(".."))
        val builder = Request.Builder().url("$base/v1$path")
        if (token != null) builder.header("Authorization", "Bearer $token")
        val body = data?.toString()?.toRequestBody("application/json; charset=utf-8".toMediaType())
        http.newCall(builder.method(method, body).build()).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                val msg = runCatching { wire.parseToJsonElement(text).jsonObject["error"]?.jsonPrimitive?.content }.getOrNull()
                throw RemoteError(response.code, msg?.take(200) ?: "通信エラー (${response.code})")
            }
            return text
        }
    }

    fun request(path: String, data: JsonObject? = null, method: String = if (data == null) "GET" else "POST"): JsonObject =
        wire.parseToJsonElement(raw(path, data, method).ifBlank { "{}" }).jsonObject

    fun pair(code: String, name: String): Login {
        val response = request("/pair", json("code" to code.trim(), "name" to name.trim()))
        return Login(base, response.getValue("token").jsonPrimitive.content, response.getValue("deviceId").jsonPrimitive.content)
    }

    fun upload(ops: List<Op>): List<Op> =
        wire.decodeFromJsonElement(request("/operations", json("operations" to wire.encodeToJsonElement(ops))).getValue("conflicts"))

    fun changes(after: Long): Snapshot = wire.decodeFromString(raw("/changes?after=$after"))
    fun article(id: String, revision: Int): Article = wire.decodeFromString(raw("/articles/${java.net.URLEncoder.encode(id, "UTF-8")}?revision=$revision"))
}
