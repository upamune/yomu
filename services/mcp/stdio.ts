import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const url = new URL(process.env.YOMU_MCP_URL!);
if (
  (url.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(url.hostname)) ||
  !process.env.YOMU_MCP_TOKEN
)
  throw Error("MCP connection not configured");
const client = new StreamableHTTPClientTransport(url, {
  requestInit: {
    redirect: "error",
    headers: { Authorization: "Bearer " + process.env.YOMU_MCP_TOKEN },
  },
});
const stdio = new StdioServerTransport();
client.onmessage = (m) => void stdio.send(m);
stdio.onmessage = (m) =>
  void client.send(m).catch(() => {
    if ("id" in m && m.id != null)
      void stdio.send({
        jsonrpc: "2.0",
        id: m.id,
        error: { code: -32000, message: "yomu unavailable" },
      });
  });
stdio.onclose = () => void client.close();
await client.start();
await stdio.start();
