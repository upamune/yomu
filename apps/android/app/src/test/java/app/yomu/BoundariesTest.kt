package app.yomu

import java.io.IOException
import kotlinx.coroutines.runBlocking
import okhttp3.ResponseBody.Companion.toResponseBody
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.Assert.*
import org.junit.Test

class BoundariesTest {
    @Test fun syncRecoversACloseOnReuseButNeverRetriesWrites() {
        MockWebServer().use { server ->
            val api = Api(server.url("/").toString().removeSuffix("/"))
            server.enqueue(MockResponse().setBody("""{"cursor":1}"""))
            server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST))
            server.enqueue(MockResponse().setBody("""{"cursor":2}"""))
            runBlocking {
                api.changePages(0) { assertEquals(1L, it.cursor) }
                api.changePages(1) { assertEquals(2L, it.cursor) }
            }
            assertEquals(3, server.requestCount)
            server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST))
            server.enqueue(MockResponse().setBody("{}"))
            assertThrows(IOException::class.java) { api.request("/operations", json("operations" to "fixture")) }
            assertEquals(4, server.requestCount)
        }
    }

    @Test fun syncFollowsPageCursorsAndRejectsStalledPages() {
        MockWebServer().use { server ->
            val api = Api(server.url("/").toString().removeSuffix("/"))
            server.enqueue(MockResponse().setBody("""{"cursor":5,"reset":true,"more":true}"""))
            server.enqueue(MockResponse().setBody("""{"cursor":9}"""))
            val cursors = mutableListOf<Long>()
            runBlocking { api.changePages(0) { cursors.add(it.cursor) } }
            assertEquals(listOf(5L, 9L), cursors)
            assertEquals("/v1/changes?after=0", server.takeRequest().path)
            assertEquals("/v1/changes?after=5", server.takeRequest().path)
            server.enqueue(MockResponse().setBody("""{"cursor":9,"more":true}"""))
            assertThrows(IOException::class.java) {
                runBlocking { api.changePages(9) { fail("stalled page was accepted") } }
            }
        }
    }

    @Test fun responseLimitsCountBytesAndIgnoreBracketsInStrings() {
        assertEquals("港", "港".toResponseBody().boundedText(3, false))
        assertThrows(IOException::class.java) { "港".toResponseBody().boundedText(2, false) }
        val quoted = kotlinx.serialization.json.JsonPrimitive("\"\\" + "[".repeat(80)).toString()
        assertEquals(quoted, quoted.toResponseBody().boundedText(500, true))
        val valid = "[".repeat(64) + "]".repeat(64)
        assertEquals(valid, valid.toResponseBody().boundedText(128, true))
        assertThrows(IOException::class.java) { "[$valid]".toResponseBody().boundedText(130, true) }
    }

    @Test fun oversizedChunkedErrorsKeepTheStatusCode() {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(401).setChunkedBody(" ".repeat(65537), 1024))
            val error = assertThrows(RemoteError::class.java) {
                Api(server.url("/").toString().removeSuffix("/")).request("/changes")
            }
            assertEquals(401, error.code)
            assertEquals("通信エラー (401)", error.message)
        }
    }

    @Test fun markdownPathsHaveOnlyPortableSegments() {
        assertTrue(safeWikiPath("wiki/topics/港.md"))
        assertTrue(safeWikiPath("AGENTS.md"))
        for (name in listOf("/a.md", "C:/a.md", "a:b.md", "a\u0000b.md", "a\\b.md",
            "./a.md", "a//b.md", "../a.md", "a.txt", "a.md/")) assertFalse(name, safeWikiPath(name))
    }

    @Test fun signingOutAttemptsBothCleanupsEvenIfOneFails() {
        for (fail in listOf("key", "cache")) {
            val actions = mutableListOf<String>()
            fun clear(name: String) {
                actions.add(name)
                if (name == fail) error(name)
            }
            assertThrows(IllegalStateException::class.java) {
                clearSession({ clear("key") }, { clear("cache") })
            }
            assertEquals(listOf("key", "cache"), actions)
        }
    }
}
