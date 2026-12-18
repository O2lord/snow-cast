import { connection } from "next/server";
import { getCurrentUser, rejectCrossOrigin, unauthorizedResponse } from "@/lib/auth/current-user";
import { UserError } from "@/lib/errors";
import { mcpDepsFromEnv } from "@/lib/mcp-http";
import { listTokens, mintToken } from "@/lib/mcp-tokens";

const NO_STORE = { "Cache-Control": "no-store" };

/** The signed-in person's active tokens: id, label, created and last used. Token values are never stored, so never returned. */
export async function GET() {
  await connection();
  const user = await getCurrentUser();
  if (!user) return unauthorizedResponse();

  try {
    const tokens = await listTokens(mcpDepsFromEnv().tokens, user.ownerId);
    return Response.json({ tokens }, { headers: NO_STORE });
  } catch (e) {
    console.error("[tokens] list failed:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "Could not load your tokens. Please try again." }, { status: 500 });
  }
}

/**
 * Mint a token. Body: { label? }. The response carries the token ONCE: it is not stored anywhere that can show
 * it again. A person may hold 5 active tokens.
 */
export async function POST(request: Request) {
  await connection();
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;

  const user = await getCurrentUser();
  if (!user) return unauthorizedResponse();

  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    // An empty or missing body just means no label.
  }
  const label = typeof body === "object" && body !== null ? (body as Record<string, unknown>).label : undefined;

  try {
    const { token, view } = await mintToken(mcpDepsFromEnv().tokens, user.ownerId, label);
    return Response.json({ token, view }, { status: 201, headers: NO_STORE });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error("[tokens] mint failed:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "Could not create a token. Please try again." }, { status: 500 });
  }
}
