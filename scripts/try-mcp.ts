// Checks the MCP server.
//   npx tsx scripts/try-mcp.ts                                   protocol logic only, no server, no network
//   npx tsx scripts/try-mcp.ts --url http://localhost:3000/api/mcp   also checks the running route over HTTP
//   ... --key <MCP_ACCESS_KEY>   when the server has MCP_ACCESS_KEY set, sends it and checks that calls without it are refused
//
// For --url, start the app first with `npm run dev` in another terminal. The live checks only read data;
// they do not register farmers, so they leave nothing behind in Supabase.

import { createMemoryStore } from "../lib/farmers";
import { handleMcpMessage, isAllowedOrigin, isAuthorized } from "../lib/mcp";
import type { ToolContext } from "../lib/tools";
import { deriveFlags, type DailyForecast, type Forecast } from "../lib/weather";

let failures = 0;
function check(ok: boolean, label: string) {
  console.log(`  ${ok ? "PASS" : "FAIL"}: ${label}`);
  if (!ok) failures++;
}
// Loose shape for poking at JSON-RPC responses in a test script.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = Record<string, any>;

function dryWeek(start: string): Forecast {
  const days: DailyForecast[] = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${start}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return { date: d.toISOString().slice(0, 10), tempMaxC: 31, tempMinC: 18, rainMm: 0, rainProbabilityPct: 2 };
  });
  return { lat: 0, lon: 0, timezone: "Africa/Lagos", fetchedAt: "test", days, flags: deriveFlags(days) };
}

const req = (id: number | undefined, method: string, params?: unknown) =>
  id === undefined ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id, method, params };

async function offline() {
  const ctx: ToolContext = {
    store: createMemoryStore(),
    today: () => "2026-11-30",
    fetchForecast: async () => dryWeek("2026-11-30"),
  };
  const send = async (m: unknown) => (await handleMcpMessage(m, ctx)) as Any | null;

  console.log("\n1. Handshake");
  let r = await send(req(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }));
  check(r?.id === 1 && r?.result?.protocolVersion === "2025-06-18", "initialize echoes a supported protocol version");
  check(r?.result?.serverInfo?.name === "sowcast", "serverInfo names sowcast");
  check(!!r?.result?.capabilities?.tools, "tools capability is advertised");
  r = await send(req(2, "initialize", { protocolVersion: "1999-01-01" }));
  check(r?.result?.protocolVersion === "2025-11-25", "unknown version gets the latest supported one");
  check((await send(req(undefined, "notifications/initialized"))) === null, "notification gets no response");
  r = await send(req(3, "ping"));
  check(r?.id === 3 && JSON.stringify(r?.result) === "{}", "ping returns an empty result");

  console.log("\n2. tools/list");
  r = await send(req(4, "tools/list"));
  const tools = (r?.result?.tools ?? []) as Any[];
  check(tools.length === 11, "eleven tools are listed");
  check(tools.every((t) => t.name && t.description && t.inputSchema?.type === "object"), "each tool has name, description and inputSchema");
  check(tools.every((t) => t.title && typeof t.annotations?.readOnlyHint === "boolean"), "each tool has a title and annotations");
  const byName = (n: string) => tools.find((t) => t.name === n);
  check(byName("get_forecast")?.annotations?.readOnlyHint === true, "get_forecast is marked read-only");
  check(byName("register_farmer")?.annotations?.readOnlyHint === false, "register_farmer is marked as writing data");
  check(byName("register_farmer")?.annotations?.destructiveHint === false, "register_farmer is not marked destructive");

  console.log("\n3. tools/call");
  r = await send(req(5, "tools/call", { name: "get_crops_in_season", arguments: { place: "Kano" } }));
  check(r?.result?.isError === false, "get_crops_in_season for Kano succeeds");
  check(typeof r?.result?.content?.[0]?.text === "string", "result has text content");
  check(Array.isArray(r?.result?.structuredContent?.needsIrrigation), "result has structuredContent");
  r = await send(req(6, "tools/call", { name: "get_forecast", arguments: { place: "Kano" } }));
  check(r?.result?.structuredContent?.flags?.drySpell?.days === 7, "get_forecast flags the dry week");
  r = await send(req(7, "tools/call", { name: "get_forecast", arguments: { place: "Paris" } }));
  check(r?.result?.isError === true && /Known places/.test(r?.result?.content?.[0]?.text), "bad place comes back as a tool error the model can read");
  r = await send(req(8, "tools/call", { name: "no_such_tool", arguments: {} }));
  check(r?.error?.code === -32602, "unknown tool is a protocol error");

  console.log("\n3b. A chat user's journey: register, plant, ask again with the farmer_id");
  r = await send(req(11, "tools/call", { name: "register_farmer", arguments: { place: "Kano" } }));
  const farmerId = r?.result?.structuredContent?.farmer_id as string | undefined;
  check(r?.result?.isError === false && !!farmerId, "register_farmer returns a farmer_id");
  r = await send(req(12, "tools/call", { name: "register_planting", arguments: { farmer_id: farmerId, crop: "millet", planted_on: "2026-11-20" } }));
  check(r?.result?.isError === false, "register_planting works with that farmer_id");
  r = await send(req(13, "tools/call", { name: "get_crop_stage_advice", arguments: { farmer_id: farmerId } }));
  check(r?.result?.isError === false && r?.result?.structuredContent?.advice?.length === 1, "get_crop_stage_advice finds the saved planting");
  r = await send(req(14, "tools/call", { name: "get_crop_stage_advice", arguments: { farmer_id: "not-a-real-id" } }));
  check(r?.result?.isError === true, "a made-up farmer_id comes back as a tool error");
  r = await send(req(15, "tools/call", { name: "register_farmer", arguments: {} }));
  check(r?.result?.isError === true, "register_farmer without a place is a tool error");

  console.log("\n4. Bad messages");
  check((await send({ hello: "world" }))?.error?.code === -32600, "non-JSON-RPC is refused");
  check((await send([req(9, "ping")]))?.error?.code === -32600, "batches are refused");
  check((await send(req(10, "resources/list")))?.error?.code === -32601, "unsupported method is refused");

  console.log("\n5. Origin check");
  check(isAllowedOrigin(null, ""), "no Origin (server-to-server) is allowed");
  check(isAllowedOrigin("https://claude.ai", ""), "claude.ai is allowed");
  check(isAllowedOrigin("http://localhost:6274", ""), "localhost is allowed (MCP Inspector)");
  check(!isAllowedOrigin("https://evil.example", ""), "unknown website is refused");

  console.log("\n5b. Access key");
  const none = { authorization: null, queryKey: null };
  check(isAuthorized(none, undefined), "no key configured: open to everyone");
  check(isAuthorized(none, ""), "empty key configured: open to everyone");
  check(!isAuthorized(none, "s3cret"), "key configured, none sent: refused");
  check(isAuthorized({ authorization: "Bearer s3cret", queryKey: null }, "s3cret"), "correct Bearer token is accepted");
  check(isAuthorized({ authorization: "bearer s3cret", queryKey: null }, "s3cret"), "Bearer is case-insensitive");
  check(isAuthorized({ authorization: null, queryKey: "s3cret" }, "s3cret"), "correct ?key= is accepted");
  check(!isAuthorized({ authorization: "Bearer wrong", queryKey: null }, "s3cret"), "wrong Bearer token is refused");
  check(!isAuthorized({ authorization: null, queryKey: "wrong" }, "s3cret"), "wrong ?key= is refused");
  check(!isAuthorized({ authorization: "Basic s3cret", queryKey: null }, "s3cret"), "other auth schemes are refused");
  check(!isAuthorized({ authorization: "Bearer s3cre", queryKey: null }, "s3cret"), "a prefix of the key is refused");
}

async function overHttp(url: string, key: string | undefined) {
  console.log(`\n6. LIVE: ${url}${key ? " (with access key)" : ""}`);
  const auth: Record<string, string> = key ? { Authorization: `Bearer ${key}` } : {};
  const post = async (body: unknown, extra: Record<string, string> = {}, useAuth = true) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(useAuth ? auth : {}), ...extra },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? (JSON.parse(text) as Any) : null };
  };

  try {
    let r = await post(req(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "try-mcp", version: "1" } }));
    check(r.status === 200 && r.body?.result?.serverInfo?.name === "sowcast", "initialize over HTTP");
    r = await post(req(undefined, "notifications/initialized"));
    check(r.status === 202, "notification gets HTTP 202");
    r = await post(req(2, "tools/list"));
    check(r.body?.result?.tools?.length === 10, "tools/list over HTTP");
    r = await post(req(3, "tools/call", { name: "get_forecast", arguments: { place: "Kano" } }));
    check(r.body?.result?.isError === false, "get_forecast for Kano over HTTP (real Open-Meteo)");
    console.log("   " + (r.body?.result?.structuredContent?.summary ?? []).join(" "));
    r = await post(req(4, "tools/call", { name: "get_crops_in_season", arguments: { place: "Abuja" } }));
    const s = r.body?.result?.structuredContent as Any | undefined;
    check(r.body?.result?.isError === false, "get_crops_in_season for Abuja over HTTP");
    console.log(`   rain-fed: ${(s?.rainFed ?? []).map((c: Any) => c.crop).join(", ") || "none"}; needs irrigation: ${(s?.needsIrrigation ?? []).map((c: Any) => c.crop).join(", ") || "none"}`);
    r = await post(req(5, "ping"), { Origin: "https://evil.example" });
    check(r.status === 403, "unknown browser Origin gets 403");
    const get = await fetch(url, { method: "GET" });
    check(get.status === 405, "GET returns 405");
    if (key) {
      r = await post(req(6, "ping"), {}, false);
      check(r.status === 401, "no key gets 401");
      r = await post(req(7, "ping"), { Authorization: "Bearer wrong-key" }, false);
      check(r.status === 401, "wrong key gets 401");
      const viaQuery = await fetch(`${url}${url.includes("?") ? "&" : "?"}key=${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req(8, "ping")),
      });
      check(viaQuery.status === 200, "?key= in the URL works for clients that cannot set headers");
    }
  } catch (e) {
    failures++;
    console.error(`  FAIL: could not reach ${url}. Is \`npm run dev\` running?`);
    console.error("  " + (e instanceof Error ? e.message : String(e)));
  }
}

async function main() {
  await offline();
  const i = process.argv.indexOf("--url");
  const k = process.argv.indexOf("--key");
  if (i !== -1) await overHttp(process.argv[i + 1] ?? "http://localhost:3000/api/mcp", k !== -1 ? process.argv[k + 1] : undefined);
  console.log(failures === 0 ? "\nAll MCP checks passed.\n" : `\n${failures} MCP check(s) failed.\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
