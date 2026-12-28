package app.yomu

import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class HostTest {
    @Test fun pairSyncReadQuoteApproveAndRevoke() {
        val process = ProcessBuilder("node", "apps/android/qa/integration.mjs").apply {
            directory(File("../../..").canonicalFile)
            redirectError(ProcessBuilder.Redirect.INHERIT)
            environment()["YOMU_ANDROID_EPHEMERAL"] = "1"
        }.start()
        try {
            val start = wire.parseToJsonElement(requireNotNull(process.inputStream.bufferedReader().readLine())).jsonObject
            val host = "http://127.0.0.1:${start.getValue("port").jsonPrimitive.int}"
            val code = start.getValue("code").jsonPrimitive.content
            val login = Api(host).pair(code, "Android integration")
            assertThrows(RemoteError::class.java) { Api(host).pair(code, "Reused") }
            val api = Api(host, login.token)
            val initial = api.changes(0)
            assertEquals(3, initial.articles.size)
            val a = initial.articles.first()
            val mutation = Op(target = a.id, field = "read", value = JsonPrimitive(true), base = a.version)
            repeat(2) { assertTrue(api.upload(listOf(mutation)).isEmpty()) }
            val update = api.changes(initial.cursor)
            assertTrue(update.articles.single().read)
            assertEquals(a.version + 1, update.articles.single().version)

            val later = wire.decodeFromJsonElement<Article>(api.request("/later", json("url" to a.url)))
            assertTrue(later.saved)
            assertNotNull(later.reading)
            assertEquals(a.id, later.id)
            assertEquals(1, api.changes(0).sources.size)
            assertEquals(a.id, api.changes(0).filtered(Reading(filter = "later")).single().id)
            val fields = json("action" to "start", "articleId" to a.id, "provider" to "mock", "revision" to a.revision)
            val queued = wire.decodeFromJsonElement<TranslationProgress>(api.request("/translation-jobs", fields))
            assertEquals("queued", queued.status)
            assertEquals(a.paragraphs.size, queued.total)
            assertEquals(queued, wire.decodeFromJsonElement<TranslationProgress>(api.request("/translation-jobs", fields)))
            val paused = api.request("/translation-jobs", json("action" to "pause", "id" to queued.id))
            assertEquals("paused", paused["status"]?.jsonPrimitive?.content)
            val question = json(
                "provider" to "mock", "question" to "朝の出発は何時ですか？", "revision" to a.revision,
                "paragraph" to 0, "selection" to a.paragraphs.first(), "articleIds" to wire.encodeToJsonElement(listOf(a.id))
            )
            val reply = wire.decodeFromJsonElement<Message>(api.request("/chat", question))
            val citation = reply.citations.single()
            val original = api.article(citation.articleId, citation.revision)
            assertTrue(citation.quote in original.paragraphs[citation.paragraph])
            val editor = Editor("朝のフェリー", reply.text, reply.citations)
            val patch = wire.decodeFromJsonElement<Proposal>(api.request("/wiki", wire.encodeToJsonElement(editor).jsonObject))
            assertEquals(patch.id, api.changes(update.cursor).proposals.single().id)
            api.request("/approve", json("accept" to true, "id" to patch.id))
            val reviewed = api.changes(update.cursor)
            assertTrue(reviewed.proposals.isEmpty())
            assertEquals(editor.markdown, reviewed.pages.single().markdown)
            assertTrue(reviewed.deleted.contains(Deleted("proposals", patch.id)))
            api.request("/logout", json())
            assertEquals(401, assertThrows(RemoteError::class.java) { api.changes(0) }.code)
        } finally {
            process.destroyForcibly()
        }
    }
}
