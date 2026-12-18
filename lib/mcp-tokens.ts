// Access tokens for the MCP route. Ported from the copy trader's pattern.
//
// A person signs in on the website (with Discord or email), mints a token on the Connect page, and pastes it
// into Claude or ChatGPT. The token identifies the owner (see ownerChannel in lib/farmers.ts), so a chat app acts
// on the same farms as the Discord bot and the website.
//
// A token is 256 random bits. Only its SHA-256 is stored, so a leaked table does not leak working
// tokens. The plain token exists once, in the return value of mintToken. Nothing here logs a token.
// No Next.js imports, so it can be tried from a plain script.

import { createHash, randomBytes } from "node:crypto";
import { UserError } from "./errors";

export const TOKEN_PREFIX = "mcp_";
const TOKEN_BODY = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes in base64url
export const MAX_ACTIVE_TOKENS = 5;
export const MAX_LABEL = 60;
// last_used_at is refreshed at most this often, so a busy chat is not one database write per call.
const TOUCH_EVERY_MS = 10 * 60 * 1000;

export type TokenRecord = {
  id: string;
  ownerId: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

// What the Connect page may see about a token. Never includes the hash.
export type TokenView = Pick<TokenRecord, "id" | "label" | "createdAt" | "lastUsedAt">;

// Thrown by a store when the active-token cap is hit (the database trigger does this under a race).
export class TokenLimitError extends Error {
  constructor() {
    super("token limit reached");
    this.name = "TokenLimitError";
  }
}

export interface TokenStore {
  insertToken(input: { id: string; ownerId: string; tokenHash: string; label: string; createdAt: string }): Promise<TokenRecord>;
  findByHash(tokenHash: string): Promise<TokenRecord | null>; // revoked tokens included
  listActive(ownerId: string): Promise<TokenRecord[]>; // oldest first
  revoke(id: string, ownerId: string): Promise<boolean>; // false if none was revoked
  // Hand every token (revoked ones too) to another owner, when two accounts are joined. Returns how many moved.
  reassign(fromOwnerId: string, toOwnerId: string): Promise<number>;
  touch(id: string, at: string): Promise<void>;
}

export function createMemoryTokenStore(): TokenStore {
  const rows = new Map<string, TokenRecord & { tokenHash: string }>();
  const strip = ({ tokenHash: _hash, ...rest }: TokenRecord & { tokenHash: string }): TokenRecord => ({ ...rest });
  return {
    async insertToken(input) {
      const active = [...rows.values()].filter((r) => r.ownerId === input.ownerId && r.revokedAt === null);
      if (active.length >= MAX_ACTIVE_TOKENS) throw new TokenLimitError();
      const row = {
        id: input.id,
        ownerId: input.ownerId,
        tokenHash: input.tokenHash,
        label: input.label,
        createdAt: input.createdAt,
        lastUsedAt: null,
        revokedAt: null,
      };
      rows.set(row.id, row);
      return strip(row);
    },
    async findByHash(tokenHash) {
      for (const r of rows.values()) if (r.tokenHash === tokenHash) return strip(r);
      return null;
    },
    async listActive(ownerId) {
      return [...rows.values()]
        .filter((r) => r.ownerId === ownerId && r.revokedAt === null)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map(strip);
    },
    async revoke(id, ownerId) {
      const r = rows.get(id);
      if (!r || r.ownerId !== ownerId || r.revokedAt !== null) return false;
      r.revokedAt = new Date().toISOString();
      return true;
    },
    async reassign(from, to) {
      let moved = 0;
      for (const r of rows.values()) {
        if (r.ownerId === from) {
          r.ownerId = to;
          moved++;
        }
      }
      return moved;
    },
    async touch(id, at) {
      const r = rows.get(id);
      if (r) r.lastUsedAt = at;
    },
  };
}

// ---------- token format ----------

export function generateToken(): string {
  return `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

// True only for text shaped like a token we issue, so junk never reaches the database.
export function looksLikeToken(value: string): boolean {
  return value.startsWith(TOKEN_PREFIX) && TOKEN_BODY.test(value.slice(TOKEN_PREFIX.length));
}

// The token from "Authorization: Bearer mcp_...", or null if the header is missing or not shaped like ours.
export function parseBearer(header: string | null | undefined): string | null {
  const match = /^Bearer[ \t]+(\S+)$/i.exec((header ?? "").trim());
  return match && looksLikeToken(match[1]) ? match[1] : null;
}

// ---------- operations (these are what routes call) ----------

// Labels are optional text so a person can tell their tokens apart. Control characters become spaces.
export function cleanLabel(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") throw new UserError("The label must be text.");
  const label = raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim();
  if (label.length > MAX_LABEL) throw new UserError(`The label can be at most ${MAX_LABEL} characters.`);
  return label;
}

const LIMIT_MESSAGE = `You already have ${MAX_ACTIVE_TOKENS} active tokens. Revoke one first.`;

export const toView = (r: TokenRecord): TokenView => ({
  id: r.id,
  label: r.label,
  createdAt: r.createdAt,
  lastUsedAt: r.lastUsedAt,
});

export async function listTokens(store: TokenStore, ownerId: string): Promise<TokenView[]> {
  return (await store.listActive(ownerId)).map(toView);
}

// Returns the plain token ONCE. Only its hash is stored.
export async function mintToken(
  store: TokenStore,
  ownerId: string,
  rawLabel: unknown,
): Promise<{ token: string; view: TokenView }> {
  const label = cleanLabel(rawLabel);
  if ((await store.listActive(ownerId)).length >= MAX_ACTIVE_TOKENS) throw new UserError(LIMIT_MESSAGE);

  const token = generateToken();
  try {
    const record = await store.insertToken({
      id: globalThis.crypto.randomUUID(),
      ownerId,
      tokenHash: hashToken(token),
      label,
      createdAt: new Date().toISOString(),
    });
    return { token, view: toView(record) };
  } catch (e) {
    if (e instanceof TokenLimitError) throw new UserError(LIMIT_MESSAGE); // two mints raced past the count above
    throw e;
  }
}

// Revokes one of this person's own tokens. It stops working on its next request.
export async function revokeToken(store: TokenStore, ownerId: string, tokenId: string): Promise<void> {
  if (!(await store.revoke(tokenId, ownerId))) throw new UserError("No such token.");
}

export type VerifiedToken = { ownerId: string; tokenId: string };

// Looks a token up by its hash. Unknown, revoked, malformed, or any storage error is just null: the
// caller answers 401 and never learns which. Never throws.
export async function verifyToken(store: TokenStore, token: string, now: Date = new Date()): Promise<VerifiedToken | null> {
  try {
    if (!looksLikeToken(token)) return null;
    const record = await store.findByHash(hashToken(token));
    if (!record || record.revokedAt !== null) return null;

    const last = record.lastUsedAt ? Date.parse(record.lastUsedAt) : 0;
    if (!(now.getTime() - last < TOUCH_EVERY_MS)) {
      await store.touch(record.id, now.toISOString()).catch(() => {}); // best effort
    }
    return { ownerId: record.ownerId, tokenId: record.id };
  } catch {
    return null;
  }
}
