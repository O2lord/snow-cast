// Exercises email codes (the console version, and the Supabase Auth client against a fake server) and account
// linking with in-memory stores. No database, no network, no email sent:
//   npx tsx scripts/try-auth.ts

import {
  LinkError,
  attachEmail,
  createMemoryAccountStore,
  normalizeEmail,
  ownerIdOf,
  signInWithDiscord,
  signInWithEmail,
  type AccountDeps,
} from "../lib/auth/accounts";
import {
  CONSOLE_CODE_TTL_MS,
  CONSOLE_COOLDOWN_MS,
  CONSOLE_MAX_ATTEMPTS,
  cleanCode,
  createConsoleEmailOtp,
  createSupabaseEmailOtp,
} from "../lib/auth/email-otp";
import { createFarmer, createMemoryStore, ownerChannel } from "../lib/farmers";
import { createMemoryTokenStore, listTokens, mintToken, verifyToken } from "../lib/mcp-tokens";
import { SESSION_TTL_SECONDS, createSessionToken, verifySessionToken } from "../lib/auth/session";

let failures = 0;
function check(ok: boolean, label: string) {
  console.log(`  ${ok ? "PASS" : "FAIL"}: ${label}`);
  if (!ok) failures++;
}

const SECRET = "test-secret-test-secret-test-secret";

function freshDeps(): AccountDeps {
  return { accounts: createMemoryAccountStore(), farms: createMemoryStore(), tokens: createMemoryTokenStore() };
}

async function linkErrorCode(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (e) {
    return e instanceof LinkError ? e.code : `other:${e instanceof Error ? e.message : String(e)}`;
  }
}

async function farmCount(deps: AccountDeps, ownerId: string): Promise<number> {
  return (await deps.farms.listFarmers(ownerChannel(ownerId), ownerId)).length;
}

async function main() {
  console.log("\n1. Email addresses");
  check(normalizeEmail("  Ada@Example.COM ") === "ada@example.com", "trimmed and lowercased");
  check(normalizeEmail("not-an-email") === null, "no @ is refused");
  check(normalizeEmail("a@b") === null, "no dot in the domain is refused");
  check(normalizeEmail("") === null && normalizeEmail(42) === null, "empty and non-string are refused");
  check(normalizeEmail(`${"a".repeat(250)}@x.co`) === null, "over 254 characters is refused");

  console.log("\n2. Email codes, console version (local development)");
  {
    const email = "ada@example.com";
    let nowMs = Date.UTC(2026, 11, 1, 9, 0, 0);
    const makeOtp = () => {
      const lines: string[] = [];
      const otp = createConsoleEmailOtp({ now: () => nowMs, log: (l) => void lines.push(l) });
      const lastCode = () => lines[lines.length - 1]?.match(/Code: (\d{6})/)?.[1] ?? "";
      return { otp, lines, lastCode };
    };

    const { otp, lines, lastCode } = makeOtp();
    const first = await otp.sendCode(email);
    const code = lastCode();
    check(first.ok && lines.length === 1 && lines[0].includes(`To: ${email}`), "a code is requested and printed");
    check(code.length === 6, "the printed message contains a 6-digit code");

    nowMs += 1000;
    const tooSoon = await otp.sendCode(email);
    check(!tooSoon.ok && tooSoon.reason === "wait" && lines.length === 1, "a second request within 30 seconds is refused");

    const wrongCode = code === "000000" ? "111111" : "000000";
    const wrong = await otp.verifyCode(email, wrongCode);
    check(!wrong.ok && wrong.reason === "invalid", "a wrong code is refused");
    check(!(await otp.verifyCode("bola@example.com", code)).ok, "the code does not work for another email");
    check(!(await otp.verifyCode(email, "12ab56")).ok, "a malformed code is refused");
    check((await otp.verifyCode(email, ` ${code.slice(0, 3)} ${code.slice(3)} `)).ok, "the right code works, spaces ignored");
    check(!(await otp.verifyCode(email, code)).ok, "a code works only once");

    // Expiry
    const b = makeOtp();
    await b.otp.sendCode(email);
    const codeB = b.lastCode();
    nowMs += CONSOLE_CODE_TTL_MS + 1;
    check(!(await b.otp.verifyCode(email, codeB)).ok, "an expired code is refused");

    // Guess limit: after the allowed wrong guesses even the right code is dead.
    const c = makeOtp();
    await c.otp.sendCode(email);
    const codeC = c.lastCode();
    const wrongC = codeC === "999999" ? "888888" : "999999";
    for (let i = 0; i < CONSOLE_MAX_ATTEMPTS; i++) await c.otp.verifyCode(email, wrongC);
    check(!(await c.otp.verifyCode(email, codeC)).ok, `after ${CONSOLE_MAX_ATTEMPTS} wrong guesses the right code is refused`);

    // Newest code only
    const d = makeOtp();
    await d.otp.sendCode(email);
    const older = d.lastCode();
    nowMs += CONSOLE_COOLDOWN_MS + 1;
    await d.otp.sendCode(email);
    const newer = d.lastCode();
    if (older !== newer) check(!(await d.otp.verifyCode(email, older)).ok, "an older code stops working once a newer one is sent");
    check((await d.otp.verifyCode(email, newer)).ok, "the newest code works");

    check(cleanCode(" 123 456 ") === "123456" && cleanCode("12345") === null && cleanCode(123456) === null, "cleanCode strips spaces and wants exactly 6 digits");
  }

  console.log("\n2b. Email codes, Supabase Auth client (fake server)");
  {
    type Call = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
    type Reply = { status: number; body?: unknown };
    const fake = (replies: Reply[]) => {
      const calls: Call[] = [];
      const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          headers: (init?.headers ?? {}) as Record<string, string>,
          body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
        });
        const r = replies.shift() ?? { status: 200, body: {} };
        return new Response(r.status === 204 ? null : JSON.stringify(r.body ?? {}), {
          status: r.status,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch;
      return { fn, calls };
    };
    const URL_ = "https://abc.supabase.co";
    const email = "ada@example.com";

    // Sending
    const s1 = fake([{ status: 200, body: {} }]);
    const sent = await createSupabaseEmailOtp({ url: URL_, key: "sb_publishable_x", fetch: s1.fn }).sendCode(email);
    check(sent.ok, "a code request that Supabase accepts is ok");
    check(s1.calls[0].url === `${URL_}/auth/v1/otp`, "it calls the Supabase Auth otp endpoint");
    check(s1.calls[0].body.email === email && s1.calls[0].body.create_user === true, "it sends the address and lets new addresses sign up");
    check(s1.calls[0].headers.apikey === "sb_publishable_x" && s1.calls[0].headers.Authorization === undefined, "a new-style key goes in apikey only");

    const s2 = fake([{ status: 200 }]);
    await createSupabaseEmailOtp({ url: `${URL_}/`, key: "eyJhbGciOi.legacy.jwt", fetch: s2.fn }).sendCode(email);
    check(s2.calls[0].headers.Authorization === "Bearer eyJhbGciOi.legacy.jwt", "a legacy key also goes in Authorization");

    const wait = await createSupabaseEmailOtp({
      url: URL_,
      key: "sb_publishable_x",
      fetch: fake([{ status: 429, body: { error_code: "over_email_send_rate_limit", msg: "For security purposes, you can only request this after 42 seconds." } }]).fn,
    }).sendCode(email);
    check(!wait.ok && wait.reason === "wait", "the per-address pause maps to wait");

    const limit = await createSupabaseEmailOtp({
      url: URL_,
      key: "sb_publishable_x",
      fetch: fake([{ status: 429, body: { error_code: "over_email_send_rate_limit", msg: "email rate limit exceeded" } }]).fn,
    }).sendCode(email);
    check(!limit.ok && limit.reason === "limit", "the wider email limit maps to limit");

    let sendError = "";
    try {
      await createSupabaseEmailOtp({
        url: URL_,
        key: "sb_publishable_x",
        fetch: fake([{ status: 500, body: { error_code: "unexpected_failure", msg: `could not mail ${email}` } }]).fn,
      }).sendCode(email);
    } catch (e) {
      sendError = e instanceof Error ? e.message : String(e);
    }
    check(sendError.includes("500") && !sendError.includes(email), "an outage throws, and the error does not contain the address");

    // Checking
    const session = { access_token: "access-123", refresh_token: "r", user: { email } };
    const v1 = fake([{ status: 200, body: session }, { status: 204 }]);
    const ok = await createSupabaseEmailOtp({ url: URL_, key: "sb_publishable_x", fetch: v1.fn }).verifyCode(email, " 123 456 ");
    check(ok.ok, "a code Supabase accepts is ok");
    check(v1.calls[0].url === `${URL_}/auth/v1/verify`, "it calls the Supabase Auth verify endpoint");
    check(v1.calls[0].body.type === "email" && v1.calls[0].body.email === email && v1.calls[0].body.token === "123456", "it sends type, address and the code with spaces removed");
    check(v1.calls[1]?.url === `${URL_}/auth/v1/logout?scope=local` && v1.calls[1].headers.Authorization === "Bearer access-123", "the Supabase session it opened is ended straight away");

    const v2 = fake([{ status: 403, body: { error_code: "otp_expired", msg: "Token has expired or is invalid" } }]);
    const bad = await createSupabaseEmailOtp({ url: URL_, key: "sb_publishable_x", fetch: v2.fn }).verifyCode(email, "123456");
    check(!bad.ok && bad.reason === "invalid" && v2.calls.length === 1, "a wrong or expired code is invalid, and no session is touched");

    const v3 = fake([]);
    const malformed = await createSupabaseEmailOtp({ url: URL_, key: "sb_publishable_x", fetch: v3.fn }).verifyCode(email, "12ab56");
    check(!malformed.ok && v3.calls.length === 0, "a malformed code is refused without calling Supabase");

    const limited = await createSupabaseEmailOtp({
      url: URL_,
      key: "sb_publishable_x",
      fetch: fake([{ status: 429, body: { error_code: "over_request_rate_limit" } }]).fn,
    }).verifyCode(email, "123456");
    check(!limited.ok && limited.reason === "limited", "too many tries maps to limited");

    for (const status of [401, 500]) {
      let threw = false;
      try {
        await createSupabaseEmailOtp({ url: URL_, key: "sb_publishable_x", fetch: fake([{ status, body: {} }]).fn }).verifyCode(email, "123456");
      } catch {
        threw = true;
      }
      check(threw, `a ${status} from Supabase throws instead of saying the code is wrong`);
    }

    const other = await createSupabaseEmailOtp({
      url: URL_,
      key: "sb_publishable_x",
      fetch: fake([{ status: 200, body: { access_token: "a", user: { email: "someone-else@example.com" } } }, { status: 204 }]).fn,
    }).verifyCode(email, "123456");
    check(!other.ok && other.reason === "invalid", "a check that confirms a different address is refused");
  }

  console.log("\n3. Email sign-in");
  {
    const deps = freshDeps();
    const a = await signInWithEmail(deps, "ada@example.com");
    check(a.created && a.account.email === "ada@example.com" && a.account.discordUserId === null, "first sign-in creates an account");
    check(a.account.displayName === "ada", "display name comes from the email");
    check(ownerIdOf(a.account) === `acct_${a.account.id}`, "an email-only account is owned by acct_<id>");
    const b = await signInWithEmail(deps, "ada@example.com");
    check(!b.created && b.account.id === a.account.id, "signing in again finds the same account");
  }

  console.log("\n4. Discord sign-in");
  {
    const deps = freshDeps();
    const a = await signInWithDiscord(deps, { discordUserId: "1000000001", username: "ada" }, null);
    check(!a.merged && a.account.discordUserId === "1000000001" && a.account.email === null, "first Discord sign-in creates an account");
    check(ownerIdOf(a.account) === "1000000001", "a Discord account is owned by its Discord ID");
    const b = await signInWithDiscord(deps, { discordUserId: "1000000001", username: "ada_new" }, null);
    check(b.account.id === a.account.id && b.account.displayName === "ada_new", "signing in again finds it and refreshes the name");
  }

  console.log("\n5. Connect Discord to an email account (no Discord account yet)");
  {
    const deps = freshDeps();
    const { account: mail } = await signInWithEmail(deps, "ada@example.com");
    const owner = ownerIdOf(mail);
    await createFarmer(deps.farms, { channel: "web", externalId: owner, name: "Kano", lat: 12.0, lon: 8.52 });
    await mintToken(deps.tokens, owner, "claude");
    // The bot may already hold a farm under this Discord ID.
    await createFarmer(deps.farms, { channel: "discord", externalId: "1000000001", name: "Abuja", lat: 9.07, lon: 7.4 });

    const r = await signInWithDiscord(deps, { discordUserId: "1000000001", username: "ada" }, mail.id);
    check(!r.merged && r.account.id === mail.id, "the same account gains the Discord ID");
    check(r.account.discordUserId === "1000000001" && r.account.email === "ada@example.com", "it keeps its email and now has Discord");
    check(ownerIdOf(r.account) === "1000000001", "the owner is now the Discord ID");
    check((await farmCount(deps, owner)) === 0, "nothing is left under the old acct_ owner");
    check((await farmCount(deps, "1000000001")) === 2, "the web farm joined the bot's farm");
    check((await listTokens(deps.tokens, "1000000001")).length === 1, "the token moved with it");
    check((await listTokens(deps.tokens, owner)).length === 0, "and is gone from the old owner");
  }

  console.log("\n6. Merging two separate accounts");
  {
    const deps = freshDeps();
    const { account: mail } = await signInWithEmail(deps, "ada@example.com");
    const mailOwner = ownerIdOf(mail);
    await createFarmer(deps.farms, { channel: "web", externalId: mailOwner, name: "Kano", lat: 12.0, lon: 8.52 });
    const { token } = await mintToken(deps.tokens, mailOwner, "chatgpt");
    const { account: disc } = await signInWithDiscord(deps, { discordUserId: "1000000001", username: "ada" }, null);
    await createFarmer(deps.farms, { channel: "discord", externalId: "1000000001", name: "Abuja", lat: 9.07, lon: 7.4 });

    const r = await signInWithDiscord(deps, { discordUserId: "1000000001", username: "ada" }, mail.id);
    check(r.merged && r.account.id === disc.id, "the Discord account survives the merge");
    check(r.account.email === "ada@example.com", "it takes over the email");
    check((await deps.accounts.getById(mail.id)) === null, "the email-only account is deleted");
    check((await farmCount(deps, "1000000001")) === 2, "both farms are now under the Discord ID");
    check((await verifyToken(deps.tokens, token))?.ownerId === "1000000001", "the old token now acts for the Discord owner");
  }

  console.log("\n7. Link errors");
  {
    // Same farm name on both sides: refused before anything is deleted.
    const deps = freshDeps();
    const { account: mail } = await signInWithEmail(deps, "ada@example.com");
    await createFarmer(deps.farms, { channel: "web", externalId: ownerIdOf(mail), name: "Kano", lat: 12.0, lon: 8.52 });
    await signInWithDiscord(deps, { discordUserId: "1000000001", username: "ada" }, null);
    await createFarmer(deps.farms, { channel: "discord", externalId: "1000000001", name: "kano", lat: 12.0, lon: 8.52 });
    const code = await linkErrorCode(() => signInWithDiscord(deps, { discordUserId: "1000000001", username: "ada" }, mail.id));
    check(code === "farm_clash", "a farm name on both sides gives farm_clash");
    check((await deps.accounts.getById(mail.id)) !== null, "the email account was not deleted");
    check((await farmCount(deps, ownerIdOf(mail))) === 1, "and kept its farm");

    // Already connected to a different Discord.
    const deps2 = freshDeps();
    const first = await signInWithDiscord(deps2, { discordUserId: "1000000001", username: "ada" }, null);
    const other = await linkErrorCode(() => signInWithDiscord(deps2, { discordUserId: "1000000002", username: "bola" }, first.account.id));
    check(other === "other_discord", "connecting a second Discord gives other_discord");

    // Attach email with no live account.
    const gone = await linkErrorCode(() => attachEmail(deps2, "no-such-account", "x@example.com"));
    check(gone === "signed_out", "adding an email to a missing account gives signed_out");

    // Attach an email that belongs to an account with its own Discord.
    const deps3 = freshDeps();
    const a = await signInWithDiscord(deps3, { discordUserId: "1000000001", username: "ada" }, null);
    const b = await signInWithDiscord(deps3, { discordUserId: "1000000002", username: "bola" }, null);
    await attachEmail(deps3, b.account.id, "shared@example.com");
    const taken = await linkErrorCode(() => attachEmail(deps3, a.account.id, "shared@example.com"));
    check(taken === "email_taken", "an email on another Discord account gives email_taken");
  }

  console.log("\n8. Add an email to a Discord account");
  {
    const deps = freshDeps();
    const { account: disc } = await signInWithDiscord(deps, { discordUserId: "1000000001", username: "ada" }, null);
    const plain = await attachEmail(deps, disc.id, "ada@example.com");
    check(!plain.merged && plain.account.email === "ada@example.com", "a new email is simply added");
    check((await attachEmail(deps, disc.id, "ada@example.com")).merged === false, "adding the same email again changes nothing");

    // An email-only account already has that email: it is merged in.
    const deps2 = freshDeps();
    const { account: mail } = await signInWithEmail(deps2, "ada@example.com");
    await createFarmer(deps2.farms, { channel: "web", externalId: ownerIdOf(mail), name: "Kano", lat: 12.0, lon: 8.52 });
    const { account: d2 } = await signInWithDiscord(deps2, { discordUserId: "1000000001", username: "ada" }, null);
    const merged = await attachEmail(deps2, d2.id, "ada@example.com");
    check(merged.merged && merged.account.id === d2.id && merged.account.email === "ada@example.com", "an email-only account with that email is merged in");
    check((await farmCount(deps2, "1000000001")) === 1, "its farm now belongs to the Discord account");
    check((await deps2.accounts.findByEmail("ada@example.com"))?.id === d2.id, "the email now points at the surviving account");
  }

  console.log("\n9. Session cookie");
  {
    const aid = "123e4567-e89b-42d3-a456-426614174000";
    const now = Date.UTC(2026, 11, 1, 9, 0, 0);
    const token = createSessionToken({ accountId: aid, displayName: "Ada" }, SECRET, now);
    const ok = verifySessionToken(token, SECRET, now + 1000);
    check(ok?.aid === aid && ok?.name === "Ada", "a fresh token verifies and carries the account ID and name");
    check(verifySessionToken(token, "another-secret-another-secret-123", now + 1000) === null, "a token signed with another secret is refused");
    const [body, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ aid, name: "Ada", iat: 0, exp: 9_999_999_999 }), "utf8").toString("base64url");
    check(verifySessionToken(`${forged}.${sig}`, SECRET, now) === null, "a token with an edited body is refused");
    check(verifySessionToken(body, SECRET, now) === null, "a token with no signature is refused");
    check(verifySessionToken(token, SECRET, now + (SESSION_TTL_SECONDS + 1) * 1000) === null, "an expired token is refused");
    const old = createSessionToken({ accountId: "1000000001", displayName: "Ada" }, SECRET, now);
    check(verifySessionToken(old, SECRET, now) === null, "a token whose ID is not an account uuid (the old Discord-ID kind) is refused");
    check(createSessionToken({ accountId: aid, displayName: "x".repeat(200) }, SECRET, now).length < 1024, "a very long name cannot push the cookie over its size limit");
  }

  console.log(failures ? `\n${failures} check(s) failed.` : "\nAll auth checks passed.");
  if (failures) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
