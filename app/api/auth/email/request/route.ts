import { connection } from "next/server";
import { normalizeEmail } from "@/lib/auth/accounts";
import { authDepsFromEnv } from "@/lib/auth/auth-store";
import { rejectCrossOrigin } from "@/lib/auth/current-user";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Step 1 of email sign-in. Body: { email }. Supabase Auth emails a 6-digit code to the address.
 *
 * The answer is the same whether or not the address already has an account (signing in and signing up are the
 * same step), so this cannot be used to find out who is registered.
 */
export async function POST(request: Request) {
  await connection();
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Send the email as JSON." }, { status: 400 });
  }
  const email = normalizeEmail(typeof body === "object" && body !== null ? (body as Record<string, unknown>).email : undefined);
  if (!email) return Response.json({ error: "Enter a valid email address." }, { status: 400 });

  try {
    const result = await authDepsFromEnv().otp.sendCode(email);
    if (!result.ok) {
      const message =
        result.reason === "wait"
          ? "A code was just sent. Wait a minute before asking for another."
          : "Too many codes have been sent. Please try again in a little while.";
      return Response.json({ error: message }, { status: 429, headers: NO_STORE });
    }
    return Response.json({ ok: true }, { headers: NO_STORE });
  } catch (e) {
    console.error("[auth] could not send email code:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "Could not send the email. Please try again." }, { status: 502 });
  }
}
