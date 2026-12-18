// Accounts: one row per person, who can sign in with Discord, with an email code, or both.
// No Next.js imports, so the logic can be tried from a plain script.
//
// OWNER ID. Farms and MCP tokens belong to an "owner ID" (see ownerChannel in lib/farmers.ts): the person's
// Discord user ID once Discord is connected, otherwise "acct_<account id>". Discord stays the owner whenever
// it exists, so the bot never needs to know about accounts and its farms never move.
//
// LINKING. Connecting Discord to an email-only account, or adding an email to a Discord account, can find that
// the "other half" already exists as a separate account (for example someone who signed up with email on one
// device and used Discord on another). Then the two are merged: the account that has the Discord ID survives,
// and the other one's farms and tokens are handed to it. If both have a farm with the same name the merge is
// refused with a readable message, before anything is deleted.
//
// Emails are only ever stored after a code proved the person owns them (see email-otp.ts).

import { FarmNameClashError, ownerChannel, type FarmerStore } from "../farmers";
import { UserError } from "../errors";
import type { TokenStore } from "../mcp-tokens";

export type Account = {
  id: string;
  email: string | null; // lowercase, verified
  discordUserId: string | null;
  displayName: string;
  createdAt: string;
};

export type AccountPatch = { email?: string | null; discordUserId?: string | null; displayName?: string };

// Thrown by a store when the email or the Discord ID is already used by another account.
export class AccountConflictError extends Error {
  constructor() {
    super("account conflict");
    this.name = "AccountConflictError";
  }
}

export interface AccountStore {
  getById(id: string): Promise<Account | null>;
  findByEmail(email: string): Promise<Account | null>;
  findByDiscordId(discordUserId: string): Promise<Account | null>;
  insert(account: Account): Promise<Account>; // throws AccountConflictError
  update(id: string, patch: AccountPatch): Promise<Account>; // throws AccountConflictError
  delete(id: string): Promise<boolean>;
}

export type AccountDeps = { accounts: AccountStore; farms: FarmerStore; tokens: TokenStore };

// A UserError from linking or merging, with a fixed code the website maps to a message (never reflect text in a URL).
export type LinkErrorCode = "farm_clash" | "other_discord" | "email_taken" | "signed_out";
export class LinkError extends UserError {
  constructor(
    readonly code: LinkErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "LinkError";
  }
}

export function ownerIdOf(account: Pick<Account, "id" | "discordUserId">): string {
  return account.discordUserId ?? `acct_${account.id}`;
}

const MAX_EMAIL_LENGTH = 254;
const MAX_NAME_LENGTH = 80;

/** Lowercase, trimmed email, or null when it does not look like one. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (email.length === 0 || email.length > MAX_EMAIL_LENGTH) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

function nameFromEmail(email: string): string {
  return email.split("@")[0].slice(0, MAX_NAME_LENGTH) || "Farmer";
}

export function createMemoryAccountStore(): AccountStore {
  const rows = new Map<string, Account>();
  const clash = (id: string, email: string | null | undefined, did: string | null | undefined): boolean =>
    [...rows.values()].some(
      (a) => a.id !== id && ((email != null && a.email === email) || (did != null && a.discordUserId === did)),
    );
  return {
    async getById(id) {
      const a = rows.get(id);
      return a ? { ...a } : null;
    },
    async findByEmail(email) {
      const a = [...rows.values()].find((r) => r.email === email);
      return a ? { ...a } : null;
    },
    async findByDiscordId(did) {
      const a = [...rows.values()].find((r) => r.discordUserId === did);
      return a ? { ...a } : null;
    },
    async insert(account) {
      if (clash(account.id, account.email, account.discordUserId)) throw new AccountConflictError();
      rows.set(account.id, { ...account });
      return { ...account };
    },
    async update(id, patch) {
      const a = rows.get(id);
      if (!a) throw new Error(`Account ${id} does not exist.`);
      const next: Account = { ...a, ...patch };
      if (clash(id, next.email, next.discordUserId)) throw new AccountConflictError();
      rows.set(id, next);
      return { ...next };
    },
    async delete(id) {
      return rows.delete(id);
    },
  };
}

// Hand every farm and token of one owner to another. Refuses (before changing anything that matters) when both
// owners have a farm with the same name.
async function moveOwner(deps: AccountDeps, from: string, to: string): Promise<void> {
  if (from === to) return;
  try {
    await deps.farms.reassignFarmers(
      { channel: ownerChannel(from), externalId: from },
      { channel: ownerChannel(to), externalId: to },
    );
  } catch (e) {
    if (e instanceof FarmNameClashError) {
      throw new LinkError(
        "farm_clash",
        "Both of your accounts have a farm with the same name. Rename one of them (in Discord with /editfarm, or on the Farms page), then try again.",
      );
    }
    throw e;
  }
  await deps.tokens.reassign(from, to);
}

/** The account for a verified email: found, or created on first sign-in. */
export async function signInWithEmail(deps: AccountDeps, email: string): Promise<{ account: Account; created: boolean }> {
  const found = await deps.accounts.findByEmail(email);
  if (found) return { account: found, created: false };
  try {
    const account = await deps.accounts.insert({
      id: globalThis.crypto.randomUUID(),
      email,
      discordUserId: null,
      displayName: nameFromEmail(email),
      createdAt: new Date().toISOString(),
    });
    return { account, created: true };
  } catch (e) {
    // Two sign-ins at the same instant: the other one won, use its row.
    if (e instanceof AccountConflictError) {
      const winner = await deps.accounts.findByEmail(email);
      if (winner) return { account: winner, created: false };
    }
    throw e;
  }
}

/**
 * Discord sign-in. With no `currentAccountId` this is a plain sign-in: the account for that Discord ID, created
 * on first use. With one (the person is already signed in, e.g. with email) it connects Discord to that account,
 * merging if the Discord ID already has an account of its own.
 */
export async function signInWithDiscord(
  deps: AccountDeps,
  identity: { discordUserId: string; username: string },
  currentAccountId: string | null,
): Promise<{ account: Account; merged: boolean }> {
  const name = identity.username.slice(0, MAX_NAME_LENGTH);
  const existing = await deps.accounts.findByDiscordId(identity.discordUserId);
  const current = currentAccountId ? await deps.accounts.getById(currentAccountId) : null;

  // Plain sign-in, or already connected to this very account.
  if (!current || (existing && existing.id === current.id)) {
    if (existing) {
      const account = existing.displayName === name ? existing : await deps.accounts.update(existing.id, { displayName: name });
      return { account, merged: false };
    }
    try {
      const account = await deps.accounts.insert({
        id: globalThis.crypto.randomUUID(),
        email: null,
        discordUserId: identity.discordUserId,
        displayName: name,
        createdAt: new Date().toISOString(),
      });
      return { account, merged: false };
    } catch (e) {
      if (e instanceof AccountConflictError) {
        const winner = await deps.accounts.findByDiscordId(identity.discordUserId);
        if (winner) return { account: winner, merged: false };
      }
      throw e;
    }
  }

  if (current.discordUserId && current.discordUserId !== identity.discordUserId) {
    throw new LinkError("other_discord", "This account is already connected to a different Discord account.");
  }

  const discordOwner = identity.discordUserId;
  const currentOwner = ownerIdOf(current); // "acct_..." here, since the account has no Discord ID yet

  if (!existing) {
    // Nobody has this Discord ID as an account yet. Farms may still exist under it from the bot alone.
    await moveOwner(deps, currentOwner, discordOwner);
    const account = await deps.accounts.update(current.id, { discordUserId: discordOwner, displayName: name });
    return { account, merged: false };
  }

  // Both exist: the Discord account survives and takes the email account's farms, tokens and email.
  await moveOwner(deps, currentOwner, discordOwner);
  await deps.accounts.delete(current.id);
  const patch: AccountPatch = { displayName: name };
  if (current.email && !existing.email) patch.email = current.email;
  const account = await deps.accounts.update(existing.id, patch);
  return { account, merged: true };
}

/**
 * Add a VERIFIED email to the signed-in account (the code was already checked). If another account already has
 * that email it is merged in, unless that account has its own Discord connection.
 */
export async function attachEmail(
  deps: AccountDeps,
  accountId: string,
  email: string,
): Promise<{ account: Account; merged: boolean }> {
  const current = await deps.accounts.getById(accountId);
  if (!current) throw new LinkError("signed_out", "Sign in again, then add your email.");
  if (current.email === email) return { account: current, merged: false };

  const other = await deps.accounts.findByEmail(email);
  if (!other) {
    try {
      return { account: await deps.accounts.update(current.id, { email }), merged: false };
    } catch (e) {
      if (e instanceof AccountConflictError) throw new LinkError("email_taken", "That email was just used by another account. Please try again.");
      throw e;
    }
  }

  if (other.discordUserId && other.discordUserId !== current.discordUserId) {
    throw new LinkError("email_taken", "That email already belongs to another Sowcast account that has its own Discord connection.");
  }

  await moveOwner(deps, ownerIdOf(other), ownerIdOf(current));
  await deps.accounts.delete(other.id);
  return { account: await deps.accounts.update(current.id, { email }), merged: true };
}
