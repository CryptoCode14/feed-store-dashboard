import { describe, it, expect } from "vitest";
import { authErrorMessage, signInWithPassword, signOutStore } from "./auth";

// §116.14: the sign-in screen's copy is clerk-facing, never GoTrue's
// raw strings — and the no-backend path must fail soft, never throw.
describe("authErrorMessage", () => {
  it("maps wrong credentials to plain English", () => {
    expect(authErrorMessage(new Error("Invalid login credentials"))).toBe(
      "Wrong email or password — try again."
    );
    expect(authErrorMessage({ message: "invalid_credentials" })).toBe(
      "Wrong email or password — try again."
    );
  });

  it("maps network failures to plain English", () => {
    expect(authErrorMessage(new Error("Failed to fetch"))).toBe(
      "Could not reach the sign-in service — check the connection and try again."
    );
    expect(authErrorMessage(new Error("Network request failed"))).toBe(
      "Could not reach the sign-in service — check the connection and try again."
    );
  });

  it("maps unconfirmed email and disabled signup", () => {
    expect(authErrorMessage(new Error("Email not confirmed"))).toBe(
      "This login still needs confirming — ask Westin."
    );
    expect(authErrorMessage(new Error("Signups not allowed for this instance"))).toBe(
      "New logins are closed — this store uses one shared login. Ask Westin."
    );
  });

  it("falls back to a generic message for unknown errors", () => {
    expect(authErrorMessage(new Error("something odd"))).toBe("Sign-in failed — try again.");
    expect(authErrorMessage(undefined)).toBe("Sign-in failed — try again.");
  });
});

describe("sign-in with no backend configured", () => {
  it("signInWithPassword fails soft instead of throwing", async () => {
    const result = await signInWithPassword("a@b.c", "x");
    expect(result).toEqual({
      ok: false,
      message: "Sign-in is not available — no live board is configured.",
    });
  });

  it("signOutStore is a no-op instead of throwing", async () => {
    await expect(signOutStore()).resolves.toBeUndefined();
  });
});
