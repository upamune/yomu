// Generated from packages/contracts/openapi.json by bun run generate.
package app.yomu

import kotlinx.serialization.json.*

internal const val BATCH_LIMIT = 500

internal fun Api.upload(ops: List<Op>): List<Op> {
    require(ops.size <= BATCH_LIMIT)
    val result = request("/operations", json("operations" to wire.encodeToJsonElement(ops)), "POST")
    return wire.decodeFromJsonElement(result.getValue("conflicts"))
}

internal fun Api.changes(after: Long): Snapshot =
    wire.decodeFromString(raw("/changes?after=$after"))
