"use client";

import { useState } from "react";

type SignInResult = { ok: true } | { ok: false; message: string };

type SignInScreenProps = {
  onSignIn: (email: string, password: string) => Promise<SignInResult>;
  initialEmail?: string;
};

const labelStyle = {
  display: "block",
  fontSize: 13,
  fontWeight: 600,
  color: "var(--color-ink-soft)",
  marginBottom: 6,
  letterSpacing: "0.01em",
} as const;

const fieldStyle = {
  width: "100%",
  boxSizing: "border-box",
  padding: "11px 12px",
  fontSize: 15,
  color: "var(--color-ink)",
  background: "var(--color-white)",
  border: "2px solid var(--color-line)",
  borderRadius: 8,
  outlineColor: "var(--color-maroon)",
} as const;

export default function SignInScreen({ onSignIn, initialEmail = "" }: SignInScreenProps) {
  const [email, setEmail] = useState<string>(initialEmail);
  const [password, setPassword] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);

  return (
    <main
      className="font-sans"
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--color-cream)",
        color: "var(--color-ink)",
        padding: "32px 20px",
        boxSizing: "border-box",
      }}
    >
      <img
        src="/brand-logo.png"
        alt="West Slope Farm & Ranch Delta"
        width={190}
        height={105}
        style={{ display: "block", marginBottom: 18 }}
      />

      <div
        style={{
          width: "100%",
          background: "var(--color-maroon)",
          color: "var(--color-white)",
          textAlign: "center",
          padding: "12px 20px",
          boxSizing: "border-box",
          fontSize: 13,
          fontWeight: 600,
          letterSpacing: "0.01em",
          marginBottom: 22,
        }}
      >
        Feed store order board
      </div>

      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          const trimmedEmail = email.trim();
          if (trimmedEmail === "" || password === "") {
            setError("Enter your email and password.");
            return;
          }
          setError("");
          setBusy(true);
          const result = await onSignIn(trimmedEmail, password);
          // Always release the form: on success the parent swaps this
          // screen away, but a slow unmount must never leave it stuck
          // showing "Signing in…" if the screen stays.
          setBusy(false);
          if (!result.ok) {
            setError(result.message);
          }
        }}
        style={{
          width: "100%",
          maxWidth: 420,
          background: "var(--color-white)",
          border: "2px solid var(--color-line)",
          borderRadius: 12,
          padding: 28,
          boxSizing: "border-box",
          boxShadow: "0 12px 28px rgba(26, 23, 20, 0.08)",
        }}
      >
        <h1
          className="font-display"
          style={{ margin: "0 0 8px", fontSize: 24, fontWeight: 700, color: "var(--color-ink)" }}
        >
          Sign in to the order board
        </h1>
        <p style={{ margin: "0 0 20px", fontSize: 14, lineHeight: 1.5, color: "var(--color-ink-soft)" }}>
          One shared store login connects this screen to the live board.
        </p>

        {error !== "" && (
          <div
            role="alert"
            data-testid="signin-error"
            style={{
              background: "var(--color-danger-tint)",
              color: "var(--color-danger)",
              fontSize: 14,
              lineHeight: 1.45,
              padding: "10px 12px",
              borderRadius: 8,
              marginBottom: 12,
            }}
          >
            {error}
          </div>
        )}

        <div style={{ marginBottom: 14 }}>
          <label htmlFor="signin-email" style={labelStyle}>
            Email
          </label>
          <input
            id="signin-email"
            data-testid="signin-email"
            type="email"
            autoComplete="username"
            placeholder="you@westslopedeltaelevator.com"
            value={email}
            disabled={busy}
            onChange={(event) => setEmail(event.target.value)}
            style={fieldStyle}
          />
        </div>

        <div style={{ marginBottom: 20 }}>
          <label htmlFor="signin-password" style={labelStyle}>
            Password
          </label>
          <input
            id="signin-password"
            data-testid="signin-password"
            type="password"
            autoComplete="current-password"
            value={password}
            disabled={busy}
            onChange={(event) => setPassword(event.target.value)}
            style={fieldStyle}
          />
        </div>

        <button
          type="submit"
          data-testid="signin-submit"
          disabled={busy}
          style={{
            width: "100%",
            background: "var(--color-maroon)",
            color: "var(--color-white)",
            fontSize: 16,
            fontWeight: 700,
            padding: 12,
            borderRadius: 8,
            border: "none",
            fontFamily: "inherit",
            cursor: busy ? "default" : "pointer",
            opacity: busy ? 0.7 : 1,
          }}
        >
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>

      <p
        style={{
          margin: "14px 0 0",
          maxWidth: 420,
          textAlign: "center",
          fontSize: 13,
          lineHeight: 1.5,
          color: "var(--color-ink-soft)",
        }}
      >
        Signed in once per device — the TV stays signed in on its normal browser profile.
      </p>
    </main>
  );
}