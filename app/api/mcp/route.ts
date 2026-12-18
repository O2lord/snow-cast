// MCP endpoint: POST JSON-RPC messages to /api/mcp. See lib/mcp.ts for the protocol logic and
// lib/mcp-http.ts for the request handling. Connect it from Claude or ChatGPT with docs/connect-mcp.md.
//
// Stateless: no sessions and no server-to-client stream, so GET returns 405 (allowed by the spec).
// Uses Supabase when SUPABASE_URL and SUPABASE_SERVICE_KEY are set, otherwise an in-memory store.
// The in-memory store loses everything between requests on serverless hosting, so set Supabase
// before deploying.
//
// Two kinds of caller:
//   Signed in: sends a token minted on the Connect page, as "Authorization: Bearer mcp_..." here, or as the
//              last part of the link /api/mcp/mcp_... (see [token]/route.ts). The token names a Discord user,
//              so the tools work on that user's own farm, the same one the Discord bot uses.
//   Anonymous: no token. Place-based questions work for anyone. Farm-specific tools use the demo farmer
//              (MCP_DEMO_FARMER_ID) or a farmer_id the caller was given.
// A token that is present but invalid gets 401. It is never treated as anonymous.
//
// Environment:
//   MCP_ACCESS_KEY      optional. Guards the ANONYMOUS path: if set, anonymous callers must send it
//                       (Authorization: Bearer <key>, or ?key=<key>). A valid token does not need it.
//   MCP_DEMO_FARMER_ID  optional. Used by anonymous calls that do not pass farmer_id. Demo only: on a public
//                       endpoint, everyone then shares that one farmer's plantings.
//   MCP_ALLOWED_ORIGINS optional. Extra browser origins, comma separated.

import { handleMcpRequest, mcpDepsFromEnv, methodNotAllowed } from "@/lib/mcp-http";

export async function POST(request: Request): Promise<Response> {
  return handleMcpRequest(request, mcpDepsFromEnv(), null);
}

export async function GET(): Promise<Response> {
  return methodNotAllowed();
}
