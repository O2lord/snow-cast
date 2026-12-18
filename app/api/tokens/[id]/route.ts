import { connection } from "next/server";
import { getCurrentUser, rejectCrossOrigin, unauthorizedResponse } from "@/lib/auth/current-user";
import { UserError } from "@/lib/errors";
import { mcpDepsFromEnv } from "@/lib/mcp-http";
import { revokeToken } from "@/lib/mcp-tokens";

type Context = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Revokes one of the signed-in person's own tokens. The MCP route checks tokens on every request, so it stops at once. */
export async function DELETE(request: Request, { params }: Context) {
  await connection();
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;

  const user = await getCurrentUser();
  if (!user) return unauthorizedResponse();

  const { id } = await params;
  if (!UUID.test(id)) return Response.json({ error: "No such token." }, { status: 404 });

  try {
    await revokeToken(mcpDepsFromEnv().tokens, user.ownerId, id);
    return Response.json({ id, revoked: true });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 404 });
    console.error("[tokens] revoke failed:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "Could not revoke the token. Please try again." }, { status: 500 });
  }
}
