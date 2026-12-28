import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import assert from "node:assert/strict";
import { XApiClient } from "./dist/x-api.js";

const readTools = ["get_timeline", "get_tweet", "get_user", "preview_post", "search_tweets"];
const app = { X_BEARER_TOKEN: "test" };
const full = { ...app, X_API_KEY: "a", X_API_SECRET: "b", X_ACCESS_TOKEN: "c", X_ACCESS_TOKEN_SECRET: "d" };
const client = () => new Client({ name: "smoke", version: "1" });

for (const env of [app, full]) {
  const c = client();
  try {
    await c.connect(new StdioClientTransport({ command: process.execPath, args: ["dist/index.js"], env }));
    const names = (await c.listTools()).tools.map(t => t.name);
    if (env === app) assert.deepEqual(names.sort(), readTools);
    else assert.equal(names.length, 37);
    console.log("STDIO:", names.length, "tools");
  } finally { await c.close(); }
}

// Preload a mock in the server process. No real X traffic or credentials.
const mock = `
  globalThis.fetch = async (url, opts) => {
    if (new URL(url).origin !== 'https://api.x.com' ||
        new URL(url).pathname !== '/2/users/by/username/example' ||
        opts.method !== 'GET' || opts.headers.Authorization !== 'Bearer test') {
      throw new Error('Unexpected X request');
    }
    return Response.json({data:{username:'example', id:'123'}});
  };
`;

for (const mode of ["--http", "--nodeflare"]) {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = String(listener.address().port);
  await new Promise(resolve => listener.close(resolve));
  const url = new URL("http://127.0.0.1:" + port + "/mcp");
  const proc = spawn(process.execPath, [
    "--import", "data:text/javascript," + encodeURIComponent(mock), "dist/index.js", mode
  ], { env: { ...(mode === "--nodeflare" ? app : full), PORT: port }, stdio: ["ignore","ignore","pipe"] });
  const c = client();
  try {
    const [msg] = await once(proc.stderr, "data", { signal: AbortSignal.timeout(8000) });
    assert.match(msg.toString(), /X MCP listening/);
    const probe = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: {name:"nodeflare-probe",version:"1.0"} }
      }),
    });
    assert.equal(probe.status, 200);
    assert.equal((await probe.json()).result.serverInfo.name, "x-mcp");
    await c.connect(new StreamableHTTPClientTransport(url, mode === "--nodeflare"
      ? { requestInit: { headers: { Origin: "https://chatgpt.com" } } }
      : {}));
    assert.deepEqual((await c.listTools()).tools.map(t => t.name).sort(), readTools);
    const [user, preview] = await Promise.all([
      c.callTool({ name: "get_user", arguments: { username: "example" } }),
      c.callTool({ name: "preview_post", arguments: { text: "test" } }),
    ]);
    assert.equal(JSON.parse(user.content[0].text).data.data.id, "123");
    assert.equal(JSON.parse(preview.content[0].text).data.weighted_length, 4);
    assert.equal((await fetch(url)).status, 405);
    assert.equal((await fetch(new URL("/wrong", url))).status, 404);
    assert.equal((await fetch(url, {method:"POST",headers:{Origin:"https://example.org"}})).status,403);
    console.log(mode, "5 tools, mock user, preview, HTTP guards OK");
  } finally {
    proc.kill();
    await c.close();
  }
}
const x = new XApiClient({bearerToken: "test"});
globalThis.fetch = async (url, opt) => {
  assert.equal(opt.headers.Authorization,"Bearer test");
  assert.equal(opt.method,"GET");
  assert.equal(new URL(url).searchParams.get("query"),"example");
  return Response.json({data:[{id:"123"}]});
};
assert.equal((await x.searchTweets("example")).result.data[0].id,"123");
await assert.rejects(x.postTweet({text:"test"}),/requires OAuth/);
console.log("Mock search and missing OAuth check OK");
