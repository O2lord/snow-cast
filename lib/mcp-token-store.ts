// TokenStore backed by Supabase (table mcp_tokens in supabase/schema.sql).
//
// Same approach as lib/supabase-store.ts: plain fetch against PostgREST with the server's secret key,
// so no extra dependency. Server-side only. Never import this from browser code.
//
// Only token hashes live here. The plain token exists once, in the return value of mintToken.

import {
  createMemoryTokenStore,
  TokenLimitError,
  type TokenRecord,
  type TokenStore,
} from "./mcp-tokens";
import type { SupabaseConfig } from "./supabase-store";

type TokenRow = {
  id: string;
  owner_id: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

// token_hash is never selected, so a bug elsewhere cannot leak it.
const COLUMNS = "id,owner_id,label,created_at,last_used_at,revoked_at";

const toRecord = (r: TokenRow): TokenRecord => ({
  id: r.id,
  ownerId: r.owner_id,
  label: r.label,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
  revokedAt: r.revoked_at,
});

export function createSupabaseTokenStore(config: SupabaseConfig): TokenStore {
  const base = config.url.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "") + "/rest/v1";
  const key = config.key.trim();
  const doFetch = config.fetch ?? fetch;
  const authHeaders: Record<string, string> = key.startsWith("sb_")
    ? { apikey: key }
    : { apikey: key, Authorization: `Bearer ${key}` };
  const enc = encodeURIComponent;

  async function request(
    path: string,
    init: { method?: string; body?: unknown; prefer?: string } = {},
  ): Promise<{ status: number; text: string; ok: boolean }> {
    const headers: Record<string, string> = { ...authHeaders, Accept: "application/json" };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    if (init.prefer) headers.Prefer = init.prefer;
    const res = await doFetch(`${base}/${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
    });
    return { status: res.status, text: await res.text(), ok: res.ok };
  }

  // Failures never include the request body (it holds a token hash).
  function fail(what: string, res: { status: number; text: string }): never {
    throw new Error(`Supabase ${what} failed (${res.status}): ${res.text.slice(0, 200)}`);
  }

  return {
    async insertToken(input) {
      const res = await request(`mcp_tokens?select=${COLUMNS}`, {
        method: "POST",
        body: {
          id: input.id,
          owner_id: input.ownerId,
          token_hash: input.tokenHash,
          label: input.label,
          created_at: input.createdAt,
        },
        prefer: "return=representation",
      });
      if (!res.ok) {
        // The trigger in schema.sql raises this when a user already has 5 active tokens.
        if (res.text.includes("token limit reached")) throw new TokenLimitError();
        fail("insert mcp_tokens", res);
      }
      return toRecord((JSON.parse(res.text) as TokenRow[])[0]);
    },

    async findByHash(tokenHash) {
      const res = await request(`mcp_tokens?select=${COLUMNS}&token_hash=eq.${enc(tokenHash)}&limit=1`);
      if (!res.ok) fail("find mcp_tokens", res);
      const rows = JSON.parse(res.text) as TokenRow[];
      return rows[0] ? toRecord(rows[0]) : null;
    },

    async listActive(ownerId) {
      const res = await request(
        `mcp_tokens?select=${COLUMNS}&owner_id=eq.${enc(ownerId)}&revoked_at=is.null&order=created_at.asc`,
      );
      if (!res.ok) fail("list mcp_tokens", res);
      return (JSON.parse(res.text) as TokenRow[]).map(toRecord);
    },

    async revoke(id, ownerId) {
      const res = await request(
        `mcp_tokens?select=id&id=eq.${enc(id)}&owner_id=eq.${enc(ownerId)}&revoked_at=is.null`,
        { method: "PATCH", body: { revoked_at: new Date().toISOString() }, prefer: "return=representation" },
      );
      if (!res.ok) fail("revoke mcp_tokens", res);
      return (JSON.parse(res.text) as unknown[]).length > 0;
    },

    async reassign(from, to) {
      const res = await request(`mcp_tokens?select=id&owner_id=eq.${enc(from)}`, {
        method: "PATCH",
        body: { owner_id: to },
        prefer: "return=representation",
      });
      if (!res.ok) fail("reassign mcp_tokens", res);
      return (JSON.parse(res.text) as unknown[]).length;
    },

    async touch(id, at) {
      const res = await request(`mcp_tokens?id=eq.${enc(id)}`, { method: "PATCH", body: { last_used_at: at } });
      if (!res.ok) fail("touch mcp_tokens", res);
    },
  };
}

// Supabase if SUPABASE_URL and SUPABASE_SERVICE_KEY are set, otherwise in memory (local dev and tests only:
// memory tokens vanish with the process, and the bot would not share them).
export function createTokenStoreFromEnv(env: Record<string, string | undefined> = process.env): {
  tokens: TokenStore;
  kind: "supabase" | "memory";
} {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_KEY;
  if (url && key) return { tokens: createSupabaseTokenStore({ url, key }), kind: "supabase" };
  return { tokens: createMemoryTokenStore(), kind: "memory" };
}
