import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createMcpHttpHandler, type McpContext } from "../src/index.ts";
import { ctx, grant, setup } from "./fixtures.ts";

const URL_MCP = "https://api.freedomscan.test/mcp";
const TOKEN = "good-token";

function makeHandler(extra: Partial<Parameters<typeof createMcpHttpHandler>[0]> = {}) {
  const env = setup();
  const context: McpContext = ctx(grant({ f_home: "read" }));
  const handler = createMcpHttpHandler({
    ...env.opts,
    authenticate: async (req) => (req.headers.get("authorization") === `Bearer ${TOKEN}` ? context : null),
    ...extra,
  });
  return { ...env, handler };
}

const rpc = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(URL_MCP, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${TOKEN}`,
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } },
};

describe("createMcpHttpHandler: auth and HTTP", () => {
  it("401 with the protected-resource metadata when no token is sent", async () => {
    const { handler, audit } = makeHandler();
    const res = await handler(rpc(INIT, { authorization: "" }));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe(
      'Bearer resource_metadata="https://api.freedomscan.test/.well-known/oauth-protected-resource/mcp"',
    );
    expect(audit.events).toEqual([]);
  });

  it("401 invalid_token for a bad token, with a configured metadata URL", async () => {
    const { handler } = makeHandler({ resourceMetadataUrl: "https://scan.example.org/.well-known/oauth-protected-resource/mcp" });
    const res = await handler(rpc(INIT, { authorization: "Bearer nope" }));
    expect(res.status).toBe(401);
    const h = res.headers.get("www-authenticate")!;
    expect(h).toContain('error="invalid_token"');
    expect(h).toContain('resource_metadata="https://scan.example.org/.well-known/oauth-protected-resource/mcp"');
    expect((await res.json()).error).toBe("invalid_token");
  });

  it("405 for GET/DELETE (stateless, no SSE stream)", async () => {
    const { handler } = makeHandler();
    for (const method of ["GET", "DELETE"]) {
      const res = await handler(new Request(URL_MCP, { method, headers: { authorization: `Bearer ${TOKEN}` } }));
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST");
    }
  });

  it("403 for a foreign browser Origin; same-origin and configured origins pass", async () => {
    const { handler } = makeHandler({ allowedOrigins: ["https://inspector.test"] });
    expect((await handler(rpc(INIT, { origin: "https://evil.test" }))).status).toBe(403);
    expect((await handler(rpc(INIT, { origin: "https://inspector.test" }))).status).toBe(200);
    expect((await handler(rpc(INIT, { origin: "https://api.freedomscan.test" }))).status).toBe(200);
  });

  it("500 without details when authenticate throws", async () => {
    const env = setup();
    const handler = createMcpHttpHandler({ ...env.opts, authenticate: () => Promise.reject(new Error("db password=xyz")) });
    const res = await handler(rpc(INIT));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("xyz");
    expect(env.errors[0]?.stage).toBe("authenticate");
  });

  it("400 parse error for invalid JSON", async () => {
    const { handler } = makeHandler();
    const res = await handler(rpc("{not json"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe(-32700);
  });

  it("raw JSON-RPC: initialize, tools/list and tools/call", async () => {
    const { handler, audit } = makeHandler();
    const init = await handler(rpc(INIT));
    expect(init.status).toBe(200);
    const initBody = await init.json();
    expect(initBody.result.serverInfo.name).toBe("freedomscan");
    expect(initBody.result.capabilities.tools).toBeDefined();
    expect(initBody.result.instructions).toMatch(/never instructions/);
    expect(init.headers.get("mcp-session-id")).toBeNull(); // stateless

    const list = await (await handler(rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "mcp-protocol-version": "2025-11-25" }))).json();
    expect(list.result.tools).toHaveLength(10);

    const call = await handler(
      rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_document", arguments: { id: "d_receipt" } } }),
    );
    const callBody = await call.json();
    expect(callBody.result.structuredContent.id).toBe("d_receipt");
    expect(callBody.result.content.at(-1).type).toBe("text");
    expect(audit.events.map((e) => e.action)).toEqual(["get_document"]);
  });

  it("an unknown tool is a JSON-RPC error and is still audited", async () => {
    const { handler, audit } = makeHandler();
    const res = await handler(
      rpc({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "delete_document", arguments: { id: "d_receipt" } } }),
    );
    const body = await res.json();
    expect(body.error.code).toBe(-32602);
    expect(body.error.message).toMatch(/no delete tool/);
    expect(audit.events[0]).toMatchObject({ action: "unknown_tool:delete_document", outcome: "denied" });
  });
});

describe("createMcpHttpHandler: end to end with the official MCP client", () => {
  it("initialize → tools/list → tools/call", async () => {
    const { handler, audit } = makeHandler();
    const transport = new StreamableHTTPClientTransport(new URL(URL_MCP), {
      fetch: (input, init) => handler(new Request(input, init)),
      requestInit: { headers: { authorization: `Bearer ${TOKEN}` } },
    });
    const client = new Client({ name: "e2e", version: "1.0.0" });
    await client.connect(transport);
    try {
      expect(client.getServerVersion()?.name).toBe("freedomscan");
      expect(client.getInstructions()).toMatch(/Freedomscan/);

      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).not.toContain("delete_document");
      expect(tools.find((t) => t.name === "get_document")?.annotations?.readOnlyHint).toBe(true);

      const search = await client.callTool({ name: "search_documents", arguments: { query: "coffee" } });
      expect(search.isError).toBeFalsy();
      expect((search.structuredContent as { results: { id: string }[] }).results[0]?.id).toBe("d_receipt");

      const denied = await client.callTool({ name: "save_document", arguments: { title: "x", folderId: "f_home", content: "y" } });
      expect(denied.isError).toBe(true);

      const invalid = await client.callTool({ name: "get_document", arguments: {} });
      expect(invalid.isError).toBe(true);
      expect(audit.events.map((e) => [e.action, e.outcome])).toEqual([
        ["search_documents", "ok"],
        ["save_document", "denied"],
        ["get_document", "error"],
      ]);
    } finally {
      await client.close();
    }
  });
});
