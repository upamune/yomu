package app.yomu

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.database.sqlite.transaction
import kotlinx.serialization.json.*
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// Bind both the endpoint and credential to one authenticated record.
internal class Vault(context: Context) {
    private val prefs = context.getSharedPreferences("device", Context.MODE_PRIVATE)
    private val alias = "yomu.login"
    private fun store() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private fun key(): SecretKey {
        (store().getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build())
            generateKey()
        }
    }

    fun read(): Login? {
        val secret = prefs.getString("secret", null) ?: return null
        val bytes = Base64.decode(secret, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
        return wire.decodeFromString(cipher.doFinal(bytes, 12, bytes.size - 12).decodeToString())
    }

    fun write(login: Login) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val bytes = cipher.iv + cipher.doFinal(wire.encodeToString(login).encodeToByteArray())
        check(prefs.edit().putString("secret", Base64.encodeToString(bytes, Base64.NO_WRAP)).commit())
    }

    fun clear() {
        try {
            check(prefs.edit().clear().commit()) { "端末登録を消去できませんでした" }
        } finally {
            store().deleteEntry(alias)
        }
    }
}

internal class Storage(context: Context) : SQLiteOpenHelper(context, "library.db", null, 3) {
    override fun onConfigure(db: SQLiteDatabase) { db.rawQuery("PRAGMA secure_delete=ON", null).use { it.moveToFirst() } }
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE records(kind TEXT, id TEXT, data TEXT NOT NULL, PRIMARY KEY(kind,id))")
        db.execSQL("CREATE TABLE queue(id TEXT PRIMARY KEY, body TEXT NOT NULL, conflict INTEGER DEFAULT 0)")
    }
    override fun onUpgrade(db: SQLiteDatabase, old: Int, new: Int) {
        // Re-fetch result IDs omitted by the old decoder. Keep offline data and pending operations.
        if (old < 2) db.execSQL("""DELETE FROM records WHERE kind='cursor' AND EXISTS
            (SELECT 1 FROM records WHERE kind='messages' AND data LIKE '%"state":"answer"%')""")
        // Briefings use a new required shape. Never let cached legacy issues block offline access.
        if (old < 3) db.execSQL("DELETE FROM records WHERE kind='issues'")
    }

    private fun save(kind: String, id: String, value: String) {
        writableDatabase.execSQL("INSERT OR REPLACE INTO records VALUES(?,?,?)", arrayOf(kind, id, value))
    }
    private fun one(kind: String): String? =
        readableDatabase.rawQuery("SELECT data FROM records WHERE kind=? AND id=''", arrayOf(kind))
            .use { if (it.moveToFirst()) it.getString(0) else null }

    private fun rows(kind: String): List<String> =
        readableDatabase.rawQuery("SELECT data FROM records WHERE kind=?", arrayOf(kind)).use { c ->
            buildList { while (c.moveToNext()) add(c.getString(0)) }
        }
    private inline fun <reified T> list(kind: String): List<T> = rows(kind).map { wire.decodeFromString<T>(it) }
    fun read() = one("reading")?.let { wire.decodeFromString<Reading>(it) } ?: Reading()
    fun write(r: Reading) = save("reading", "", wire.encodeToString(r))
    fun pin(article: Article) = save("pin", "", wire.encodeToString(article))
    fun pinned() = one("pin")?.let { wire.decodeFromString<Article>(it) }
    // All calls run on ReaderModel's serial disk dispatcher. Never put an
    // optimistic overlay in this cache or retain it across a login change.
    private var confirmed: Snapshot? = null
    fun saveSettings(settings: Settings) {
        save("settings", "", wire.encodeToString(settings))
        confirmed = confirmed?.copy(settings = settings)
    }
    fun snapshot(): Snapshot = confirmed ?: Snapshot(
        cursor = one("cursor")?.toLong() ?: 0,
        settings = one("settings")?.let { wire.decodeFromString<Settings>(it) } ?: Settings(),
        articles = list("articles"), sources = list("sources"),
        proposals = list("proposals"), issues = decodeStoredIssues(rows("issues")), messages = list("messages"),
        deliveries = list("deliveries")
    ).also { confirmed = it }
    fun enqueueAll(ops: List<Op>) = writableDatabase.transaction { ops.forEach(::enqueue) }
    fun enqueue(op: Op) = writableDatabase.execSQL(
        "INSERT INTO queue(id,body) VALUES(?,?)", arrayOf(op.id, wire.encodeToString(op))
    )
    fun operations(conflicts: Boolean = false, limit: Int = -1): List<Op> =
        readableDatabase.rawQuery("SELECT body FROM queue WHERE conflict=? ORDER BY rowid LIMIT ?", arrayOf(if (conflicts) "1" else "0", limit.toString()))
            .use { c -> buildList { while (c.moveToNext()) add(wire.decodeFromString<Op>(c.getString(0))) } }

    fun discard(id: String) { writableDatabase.delete("queue", "id=?", arrayOf(id)) }

    fun resolve(id: String, replacement: Op?) = writableDatabase.transaction {
        discard(id)
        replacement?.let(::enqueue)
    }

    // Changes, cursor and acknowledged operation IDs move together. A crash before
    // commit repeats the same UUIDs, never a fresh operation against a stale base.
    fun apply(delta: Snapshot, sent: List<Op>, conflicts: List<Op>) {
        val updated = confirmed?.merged(delta)
        writableDatabase.transaction {
            val kinds = setOf("articles", "sources", "proposals", "issues", "messages", "deliveries")
            if (delta.reset) kinds.forEach { delete("records", "kind=?", arrayOf(it)) }
            delta.deleted.filter { it.kind in kinds }.forEach { delete("records", "kind=? AND id=?", arrayOf(it.kind, it.id)) }
            delta.articles.forEach { save("articles", it.id, wire.encodeToString(it)) }
            delta.sources.forEach { save("sources", it.id, wire.encodeToString(it)) }
            delta.issues.forEach { save("issues", it.id, wire.encodeToString(it)) }
            delta.messages.forEach { save("messages", it.id, wire.encodeToString(it)) }
            delta.proposals.forEach { save("proposals", it.id, wire.encodeToString(it)) }
            delta.deliveries.forEach { save("deliveries", it.id, wire.encodeToString(it)) }
            if (confirmed?.cursor != delta.cursor) save("cursor", "", delta.cursor.toString())
            if (confirmed?.settings != delta.settings) save("settings", "", wire.encodeToString(delta.settings))
            val ids = conflicts.map { it.id }.toSet()
            sent.forEach { op ->
                if (op.id in ids) execSQL("UPDATE queue SET conflict=1 WHERE id=?", arrayOf(op.id))
                else discard(op.id)
            }
        }
        confirmed = updated
    }

    fun clear() = writableDatabase.transaction {
        confirmed = null
        delete("queue", null, null)
        delete("records", null, null)
    }
}
