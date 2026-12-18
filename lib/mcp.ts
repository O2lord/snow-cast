// Minimal MCP server (Streamable HTTP transport, stateless, JSON responses only).
//
// Hand-written instead of using the MCP SDK: Sowcast only needs initialize, ping, tools/list
// and tools/call, and this keeps it dependency-free and testable without a server.
// Spec: https://modelcontextprotocol.io/specification (transport: Streamable HTTP).
//
// The route in app/api/mcp/route.ts parses the HTTP request and calls handleMcpMessage.

import { timingSafeEqual } from "node:crypto";
import { runTool, TOOLS, type ToolContext } from "./tools";

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
export const SERVER_INFO = { name: "sowcast", version: "0.1.0" };

const INSTRUCTIONS =
  "Sowcast gives Nigerian smallholder farmers weather forecasts and crop calendar advice. " +
  "Use the tools for every farming answer; do not guess agronomy. Places can be Nigerian town names " +
  "(e.g. Kano, Abuja, Lagos) or coordinates. Crop calendars are drafts pending agronomist review. " +
  "For one-off questions, pass a place (and crop and planting date) directly. To follow a farmer's crops over " +
  "time, call register_farmer once and pass the farmer_id it returns to later calls; never invent a farmer_id. " +
  "If the connector is linked to the user's Discord account, no farmer_id is needed: the user's saved farms are " +
  "used automatically. A user can have several farms. Call list_farms to see them, pass the farm's name as " +
  "\"farm\" to act on a specific one (the default is the one registered or moved most recently), and give a new " +
  "farm a name when registering it, or the farm they already have is moved instead of a second one added. " +
  "When the user has more than one farm and it is unclear which they mean, ask. " +
  "update_farm renames or moves a farm, and update_planting changes a crop's crop, date or irrigation, or moves it " +
  "to another farm (get_crop_stage_advice returns each planting_id). delete_farm and delete_planting are permanent: " +
  "call them without confirm first, tell the user exactly what would be deleted, and set confirm true only after " +
  "the user clearly says yes.";

type JsonRpcId = string | number;
type JsonRpcRequest = { jsonrpc: "2.0"; id?: JsonRpcId; method: string; params?: unknown };
export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId | null; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId | null; error: { code: number; message: string } };

export const ERR = {
  PARSE: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
} as const;

export function rpcError(id: JsonRpcId | null, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// Returns the response to send, or null for notifications (which get HTTP 202 and no body).
export async function handleMcpMessage(message: unknown, ctx: ToolContext): Promise<JsonRpcResponse | null> {
  if (Array.isArray(message)) {
    return rpcError(null, ERR.INVALID_REQUEST, "Batch requests are not supported.");
  }
  if (!isObj(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return rpcError(null, ERR.INVALID_REQUEST, "Not a JSON-RPC 2.0 request.");
  }
  const req = message as JsonRpcRequest;
  const isNotification = req.id === undefined || req.id === null;
  if (isNotification) return null; // e.g. notifications/initialized, notifications/cancelled
  const id = req.id as JsonRpcId;
  const params = isObj(req.params) ? req.params : {};

  switch (req.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(asked) ? asked : SUPPORTED_PROTOCOL_VERSIONS[0];
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        },
      };
    }

    case "ping":
      return { jsonrpc: "2.0", id, result: {} };

    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: TOOLS.map((t) => ({
            name: t.name,
            title: t.title,
            description: t.description,
            inputSchema: t.inputSchema,
            annotations: { title: t.title, ...t.annotations },
          })),
        },
      };

    case "tools/call": {
      const name = params.name;
      if (typeof name !== "string") return rpcError(id, ERR.INVALID_PARAMS, 'tools/call needs a "name".');
      if (!TOOLS.some((t) => t.name === name)) return rpcError(id, ERR.INVALID_PARAMS, `Unknown tool "${name}".`);
      const outcome = await runTool(name, params.arguments ?? {}, ctx);
      if (!outcome.ok) {
        // Tool-level errors go back to the model as content, so it can fix its input and retry.
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: outcome.error }], isError: true } };
      }
      const result = outcome.result;
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          ...(isObj(result) ? { structuredContent: result } : {}),
          isError: false,
        },
      };
    }

    default:
      return rpcError(id, ERR.METHOD_NOT_FOUND, `Method "${req.method}" is not supported.`);
  }
}

// Optional shared secret. If MCP_ACCESS_KEY is not set, the endpoint is open (public demo).
// If it is set, callers must send it as "Authorization: Bearer <key>" or, for clients that only take a
// URL, as "?key=<key>". Note that URLs can end up in logs, so prefer the header where the client allows it.
function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function isAuthorized(
  credentials: { authorization: string | null; queryKey: string | null },
  expected: string | undefined = process.env.MCP_ACCESS_KEY,
): boolean {
  if (!expected) return true;
  const bearer = /^Bearer\s+(.+)$/i.exec(credentials.authorization ?? "")?.[1]?.trim();
  return [bearer, credentials.queryKey].some((given) => !!given && sameText(given, expected));
}

// Browsers send an Origin header; server-to-server MCP clients usually do not. Reject unknown
// browser origins (DNS-rebinding protection, as the MCP spec asks). Extra origins can be added
// with MCP_ALLOWED_ORIGINS="https://a.com,https://b.com".
export function isAllowedOrigin(origin: string | null, extra: string | undefined = process.env.MCP_ALLOWED_ORIGINS): boolean {
  if (!origin) return true;
  let host: string;
  try {
    host = new URL(origin).hostname;
  } catch {
    return false;
  }
  if (host === "localhost" || host === "127.0.0.1") return true;
  const trusted = ["claude.ai", "claude.com", "anthropic.com", "chatgpt.com", "openai.com"];
  if (trusted.some((d) => host === d || host.endsWith(`.${d}`))) return true;
  const allowed = (extra ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return allowed.includes(origin);
}
