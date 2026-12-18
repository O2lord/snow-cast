// Who is calling the MCP route: nobody in particular (the public demo), or a farmer who minted a token.
//
// A token (Authorization: Bearer mcp_..., or the last part of the connector link /api/mcp/mcp_...) names an
// owner: the person's Discord ID, or "acct_..." for someone who signed up with email and has not connected
// Discord (see ownerChannel in lib/farmers.ts). That owner's farms are the same farmer rows the Discord bot
// and the website use. The tools look the farms up when they need them (a person can have several), so
// nothing about a farm is read here.
//
// A token that is present but not valid (unknown, revoked, malformed) is REJECTED, never quietly treated as
// anonymous: the person would think they were linked and would be answered as a stranger.
// No Next.js imports, so it can be tried from a plain script.

import { parseBearer, verifyToken, type TokenStore } from "./mcp-tokens";
import type { ToolContext } from "./tools";

export type Caller = NonNullable<ToolContext["caller"]>;

export type CallerResult =
  | { kind: "anonymous" }
  | { kind: "signed_in"; caller: Caller; tokenId: string }
  | { kind: "rejected" };

export async function resolveCaller(input: {
  authorization: string | null;
  pathToken: string | null; // the token in a /api/mcp/<token> link, if the route got one
  tokens: TokenStore;
}): Promise<CallerResult> {
  // A header wins over the path. parseBearer returns null for a Bearer value that is not shaped like our
  // tokens, so the old shared MCP_ACCESS_KEY keeps working as an anonymous credential.
  const token = parseBearer(input.authorization) ?? input.pathToken;
  if (token === null) return { kind: "anonymous" };

  const verified = await verifyToken(input.tokens, token);
  if (!verified) return { kind: "rejected" };

  return { kind: "signed_in", tokenId: verified.tokenId, caller: { ownerId: verified.ownerId } };
}
