// Generated from packages/contracts/openapi.json by bun run generate.

extension API {
    static let batchLimit = 500

    func changes(after: Int) async throws -> Snapshot {
        try await get("changes?after=\(after)")
    }

    func upload(_ operations: [Change]) async throws -> [Change] {
        struct Reply: Decodable { let conflicts: [Change] }
        let result: Reply = try await post("operations", ["operations": operations], method: "POST")
        return result.conflicts
    }
}
