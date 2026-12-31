import Foundation
import SQLite3

/// The cursor and the acknowledged queue are committed together. A crash before
/// COMMIT leaves the same operation UUIDs for the next replay.
final class Cache {
    private let db: OpaquePointer
    static func open() throws -> Cache {
        var directory = URL.applicationSupportDirectory.appending(
            path: "app.upamune.yomu", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(
            at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try directory.setResourceValues(values)
        return try Cache(path: directory.appending(path: "library.sqlite").path)
    }

    init(path: String) throws {
        var handle: OpaquePointer?
        guard sqlite3_open(path, &handle) == SQLITE_OK, let handle else {
            sqlite3_close(handle)
            throw Problem("端末のライブラリを開けませんでした。")
        }
        db = handle
        try run(
            """
            PRAGMA secure_delete=ON;
            PRAGMA synchronous=FULL;
            CREATE TABLE IF NOT EXISTS cache (id INTEGER PRIMARY KEY, data BLOB NOT NULL);
            """)
    }

    deinit { sqlite3_close(db) }

    private func run(_ sql: String) throws {
        guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw Problem("端末のライブラリを更新できませんでした。") }
    }

    enum Row: Int32 { case state, pending, conflicts, owner, resultIDs }

    func initialSnapshot() throws -> Snapshot {
        var stored = try read(.state, fallback: Snapshot())
        if try !read(.resultIDs, fallback: false) {
            // Re-fetch the IDs the previous decoder discarded, keeping offline content intact.
            if stored.messages.contains(where: { $0.agent?.state == "answer" && $0.agent?.items == nil }) {
                stored.cursor = 0
                try write(.state, stored)
            }
            try write(.resultIDs, true)
        }
        return stored
    }
    func read<T: Decodable>(_ key: Row, fallback: T) throws -> T {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, "SELECT data FROM cache WHERE id=?", -1, &statement, nil) == SQLITE_OK else {
            throw Problem("端末のライブラリを読み出せません。")
        }
        defer { sqlite3_finalize(statement) }
        sqlite3_bind_int(statement, 1, key.rawValue)
        switch sqlite3_step(statement) {
        case SQLITE_DONE: return fallback
        case SQLITE_ROW:
            guard let pointer = sqlite3_column_blob(statement, 0) else { throw Problem("空のデータを検出しました。") }
            let data = Data(bytes: pointer, count: Int(sqlite3_column_bytes(statement, 0)))
            return try JSONDecoder().decode(T.self, from: data)
        default: throw Problem("端末のライブラリを読み出せません。")
        }
    }

    func write(_ key: Row, _ object: some Encodable) throws {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, "INSERT OR REPLACE INTO cache VALUES (?,?)", -1, &statement, nil) == SQLITE_OK
        else {
            throw Problem("保存先が見つかりません。")
        }
        defer { sqlite3_finalize(statement) }
        let data = try JSONEncoder().encode(object)
        sqlite3_bind_int(statement, 1, key.rawValue)
        try data.withUnsafeBytes { bytes in
            guard sqlite3_bind_blob(statement, 2, bytes.baseAddress, Int32(bytes.count), nil) == SQLITE_OK,
                sqlite3_step(statement) == SQLITE_DONE
            else { throw Problem("保存に失敗しました。空き容量を確認してください。") }
            sqlite3_clear_bindings(statement)
        }
    }

    func commit(state: Snapshot?, pending: [Change], conflicts: [Change]) throws {
        try run("BEGIN IMMEDIATE")
        do {
            if let state { try write(.state, state) }
            try write(.pending, pending)
            try write(.conflicts, conflicts)
            try run("COMMIT")
        } catch {
            try? run("ROLLBACK")
            throw error
        }
    }

    func clear() throws { try run("DELETE FROM cache; VACUUM;") }
}
