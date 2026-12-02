// Shared store login (§116.14): sign-in / sign-out through the same
// Supabase client the sync layer uses (lib/supabaseClient.ts). One
// shared store account signs every device in; public signup is
// DISABLED on the live project, so this is the only way an account
// exists. The session lands in localStorage under syncStorageKey()
// and persists per browser profile until sign-out.
//
// Sign-out is local-scope on purpose: it clears this device's session
// without a server round trip, so it works even if the network is
// down — and it touches nothing else. The board's local data
// (orders, feeds, sales in localStorage) is never wiped by sign-out;
// the board just goes back to local-only until someone signs in again.

import { getSupabaseClient, syncStorageKey } from "./supabaseClient";

export type AuthStatus = "unknown" | "signed-in" | "signed-out";

export type SignInResult = { ok: true; email: string } | { ok: false; message: string };

/** Plain-English sign-in errors. GoTrue's raw strings ("Invalid login
 * credentials", "Failed to fetch") are not clerk-facing copy. */
export function authErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? String((error as { message: unknown }).message)
        : typeof error === "string"
          ? error
          : "";
  const lower = raw.toLowerCase();
  if (lower.includes("invalid login credentials") || lower.includes("invalid_credentials")) {
    return "Wrong email or password — try again.";
  }
  if (lower.includes("failed to fetch") || lower.includes("networkerror") || lower.includes("network request failed")) {
    return "Could not reach the sign-in service — check the connection and try again.";
  }
  if (lower.includes("email not confirmed")) {
    return "This login still needs confirming — ask Westin.";
  }
  if (
    lower.includes("signup_disabled") ||
    lower.includes("signups not allowed") ||
    (lower.includes("signup") && lower.includes("disabled"))
  ) {
    return "New logins are closed — this store uses one shared login. Ask Westin.";
  }
  return "Sign-in failed — try again.";
}

export async function signInWithPassword(email: string, password: string): Promise<SignInResult> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, message: "Sign-in is not available — no live board is configured." };
  }
  try {
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) return { ok: false, message: authErrorMessage(error) };
    if (!data.session) return { ok: false, message: "Sign-in did not return a session — try again." };
    return { ok: true, email: data.session.user.email ?? email };
  } catch (error) {
    return { ok: false, message: authErrorMessage(error) };
  }
}

/** Clears this device's session only. Never touches board data. */
export async function signOutStore(): Promise<void> {
  const client = getSupabaseClient();
  try {
    await client?.auth.signOut({ scope: "local" });
  } catch (error) {
    console.warn("signOut failed", error);
  }
  // Defensive: the session key must be gone even if signOut threw.
  try {
    const key = syncStorageKey();
    if (key) localStorage.removeItem(key);
  } catch (error) {
    console.warn("signOut cleanup failed", error);
  }
}
