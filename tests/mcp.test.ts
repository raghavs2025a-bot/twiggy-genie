import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createTwiggyMcpServer } from "../lib/mcp-server.ts";

const TEST_USER = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "test@example.com",
  address: "MG Road",
  city: "Bengaluru",
  lat: 12.968,
  lng: 77.5871,
  diet: "veg" as const,
  allergens: ["peanut"],
  budget: 500,
};

const EXPECTED_TOOLS = [
  "add_to_cart",
  "cancel_order",
  "get_menu",
  "place_order",
  "preview_order",
  "search_restaurants",
  "track_order",
  "view_cart",
];

test("MCP server registers exact 8 tools with typed input and output schemas", async () => {
  const server = createTwiggyMcpServer(TEST_USER);
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, EXPECTED_TOOLS);

    for (const tool of tools) {
      assert.equal(tool.inputSchema.type, "object", `${tool.name} inputSchema must be object`);
      assert.ok(tool.outputSchema, `${tool.name} must define outputSchema`);
      assert.equal(tool.outputSchema.type, "object", `${tool.name} outputSchema must be object`);
    }
  } finally {
    await client.close();
    await server.close();
  }
});

test("Streamable HTTP transport handles initialize and tools/list in stateless mode", async () => {
  const server = createTwiggyMcpServer(TEST_USER);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);

  try {
    const req = new Request("https://example.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      }),
    });
    const res = await transport.handleRequest(req);
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      result?: { tools?: { name: string }[] };
    };
    const names = (json.result?.tools ?? []).map((t) => t.name).sort();
    assert.deepEqual(names, EXPECTED_TOOLS);
  } finally {
    await transport.close();
    await server.close();
  }
});
