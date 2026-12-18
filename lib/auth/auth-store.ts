// Supabase-backed store for accounts (table in supabase/schema.sql), plus authDepsFromEnv().
// The sign-in codes themselves are made, emailed and checked by Supabase Auth: see email-otp.ts.
//
// Same approach as lib/mcp-token-store.ts: plain fetch against PostgREST with the server's secret key. Server
// only. Never import this from browser code. Errors never include request bodies (they hold emails).

import {
  AccountConflictError,
  createMemoryAccountStore,
  type Account,
  type AccountDeps,
  type AccountPatch,
  type AccountStore,
} from "./accounts";
import { createEmailOtpFromEnv, type EmailOtp } from "./email-otp";
import { mcpDepsFromEnv } from "../mcp-http";
import type { SupabaseConfig } from "../supabase-store";

type AccountRow = {
  id: string;
  email: string | null;
  discord_user_id: string | null;
  display_name: string;
  created_at: string;
};

const toAccount = (r: AccountRow): Account => ({
  id: r.id,
  email: r.email,
  discordUserId: r.discord_user_id,
  displayName: r.display_name,
  createdAt: r.created_at,
});

function createClient(config: SupabaseConfig) {
  const base = config.url.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "") + "/rest/v1";
  const key = config.key.trim();
  const doFetch = config.fetch ?? fetch;
  const authHeaders: Record<string, string> = key.startsWith("sb_")
    ? { apikey: key }
    : { apikey: key, Authorization: `Bearer ${key}` };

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

  function fail(what: string, res: { status: number; text: string }): never {
    throw new Error(`Supabase ${what} failed (${res.status}): ${res.text.slice(0, 200)}`);
  }

  return { request, fail };
}

export function createSupabaseAccountStore(config: SupabaseConfig): AccountStore {
  const { request, fail } = createClient(config);
  const enc = encodeURIComponent;

  async function one(query: string, what: string): Promise<Account | null> {
    const res = await request(`accounts?${query}&limit=1`);
    if (!res.ok) fail(what, res);
    const rows = JSON.parse(res.text) as AccountRow[];
    return rows[0] ? toAccount(rows[0]) : null;
  }

  // 23505 is Postgres's "unique violation": the email or the Discord ID already belongs to another account.
  const isConflict = (res: { status: number; text: string }) => res.status === 409 || res.text.includes("23505");

  return {
    getById: (id) => one(`id=eq.${enc(id)}`, "get accounts"),
    findByEmail: (email) => one(`email=eq.${enc(email)}`, "find accounts by email"),
    findByDiscordId: (did) => one(`discord_user_id=eq.${enc(did)}`, "find accounts by discord"),

    async insert(account) {
      const res = await request("accounts", {
        method: "POST",
        body: {
          id: account.id,
          email: account.email,
          email_verified_at: account.email ? new Date().toISOString() : null,
          discord_user_id: account.discordUserId,
          display_name: account.displayName,
          created_at: account.createdAt,
        },
        prefer: "return=representation",
      });
      if (!res.ok) {
        if (isConflict(res)) throw new AccountConflictError();
        fail("insert accounts", res);
      }
      return toAccount((JSON.parse(res.text) as AccountRow[])[0]);
    },

    async update(id, patch: AccountPatch) {
      const body: Record<string, unknown> = {};
      if (patch.email !== undefined) {
        body.email = patch.email;
        body.email_verified_at = patch.email ? new Date().toISOString() : null;
      }
      if (patch.discordUserId !== undefined) body.discord_user_id = patch.discordUserId;
      if (patch.displayName !== undefined) body.display_name = patch.displayName;
      const res = await request(`accounts?id=eq.${enc(id)}`, { method: "PATCH", body, prefer: "return=representation" });
      if (!res.ok) {
        if (isConflict(res)) throw new AccountConflictError();
        fail("update accounts", res);
      }
      const rows = JSON.parse(res.text) as AccountRow[];
      if (!rows[0]) throw new Error(`Account ${id} does not exist.`);
      return toAccount(rows[0]);
    },

    async delete(id) {
      const res = await request(`accounts?id=eq.${enc(id)}`, { method: "DELETE", prefer: "return=representation" });
      if (!res.ok) fail("delete accounts", res);
      return (JSON.parse(res.text) as unknown[]).length > 0;
    },
  };
}

export type AuthDeps = AccountDeps & { otp: EmailOtp };

let cached: AuthDeps | null = null;

// One set of stores per server process, picked from the environment on first use. Farms and tokens are the same
// instances the MCP route uses, so an in-memory dev setup shares one state. Supabase if SUPABASE_URL and
// SUPABASE_SERVICE_KEY are set, otherwise in memory (local dev only: accounts vanish with the process).
export function authDepsFromEnv(): AuthDeps {
  if (!cached) {
    const { store, tokens } = mcpDepsFromEnv();
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_KEY;
    const useSupabase = Boolean(url && key);
    cached = {
      accounts: useSupabase ? createSupabaseAccountStore({ url: url!, key: key! }) : createMemoryAccountStore(),
      farms: store,
      tokens,
      otp: createEmailOtpFromEnv(),
    };
  }
  return cached;
}
