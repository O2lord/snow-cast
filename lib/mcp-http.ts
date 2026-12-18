// The HTTP side of the MCP route, shared by app/api/mcp/route.ts (token in a header, or no token for the
// public demo) and app/api/mcp/[token]/route.ts (token in the link, for connectors that cannot send headers).
// Web-standard Request and Response only, so it can be tested without Next.js.

import type { FarmerStore } from "./farmers";
import { createSupabaseHazardReader, type HazardReader } from "./hazard-snapshots";
import { createLocationResolverFromEnv, type LocationResolver } from "./locations";
import { ERR, handleMcpMessage, isAllowedOrigin, isAuthorized, rpcError } from "./mcp";
import { resolveCaller } from "./mcp-caller";
import type { TokenStore } from "./mcp-tokens";
import { createTokenStoreFromEnv } from "./mcp-token-store";
import { createStoreFromEnv } from "./supabase-store";
import type { ToolContext } from "./tools";

export type McpDeps = {
  store: FarmerStore;
  tokens: TokenStore;
  // Demo farmer for anonymous calls only. A signed-in caller never falls back to it.
  defaultFarmerId?: string;
  // Finds places by name for every tool call. Left out, only the built-in towns are known (see lib/tools.ts).
  locations?: LocationResolver;
  // Reads the stored hazard snapshots for get_hazard_risk and get_regional_summary. Left out, those two tools say they are not set up.
  hazards?: HazardReader;
};

let cached: McpDeps | null = null;

// One set of stores per server process, picked from the environment on first use.
export function mcpDepsFromEnv(): McpDeps {
  if (!cached) {
    const { store } = createStoreFromEnv();
    const { tokens } = createTokenStoreFromEnv();
    cached = {
      store,
      tokens,
      defaultFarmerId: process.env.MCP_DEMO_FARMER_ID || undefined,
      locations: createLocationResolverFromEnv(),
      hazards: hazardsFromEnv(),
    };
  }
  return cached;
}

// Only with Supabase configured: the snapshots live there, and there is no in-memory stand-in that could look real.
function hazardsFromEnv(): HazardReader | undefined {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  return url && key ? createSupabaseHazardReader({ url, key }) : undefined;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

export async function handleMcpRequest(request: Request, deps: McpDeps, pathToken: string | null): Promise<Response> {
  if (!isAllowedOrigin(request.headers.get("origin"))) {
    return json(rpcError(null, ERR.INVALID_REQUEST, "Origin not allowed."), 403);
  }

  const authorization = request.headers.get("authorization");
  const auth = await resolveCaller({ authorization, pathToken, tokens: deps.tokens });

  if (auth.kind === "rejected") {
    return json(
      rpcError(null, ERR.INVALID_REQUEST, "That token is not valid. It may have been revoked: make a new one on the Connect page."),
      401,
      { "WWW-Authenticate": 'Bearer realm="sowcast"' },
    );
  }
  if (auth.kind === "anonymous") {
    const authorized = isAuthorized({ authorization, queryKey: new URL(request.url).searchParams.get("key") });
    if (!authorized) return json(rpcError(null, ERR.INVALID_REQUEST, "Missing or wrong access key."), 401);
  }

  let message: unknown;
  try {
    message = await request.json();
  } catch {
    return json(rpcError(null, ERR.PARSE, "Body is not valid JSON."), 400);
  }

  const ctx: ToolContext =
    auth.kind === "signed_in"
      ? { store: deps.store, caller: auth.caller, locations: deps.locations, hazards: deps.hazards }
      : { store: deps.store, defaultFarmerId: deps.defaultFarmerId, locations: deps.locations, hazards: deps.hazards };

  // Debug line: the JSON-RPC method and the outcome, never the token or the URL.
  const method = typeof message === "object" && message !== null && "method" in message ? String((message as { method: unknown }).method) : "?";
  const response = await handleMcpMessage(message, ctx);
  if (response === null) {
    console.log(`[mcp] ${method} -> 202 (notification)`);
    return new Response(null, { status: 202 }); // notification accepted
  }
  console.log(`[mcp] ${method} -> ${"error" in response ? `error ${response.error.code}: ${response.error.message}` : "ok"}`);
  return json(response);
}

export function methodNotAllowed(): Response {
  return new Response("This MCP server does not offer a GET stream. Send JSON-RPC with POST.", {
    status: 405,
    headers: { Allow: "POST" },
  });
}
