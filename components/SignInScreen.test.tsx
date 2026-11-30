import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import SignInScreen from "./SignInScreen";

// §116.14: the sign-in screen is the gate when a backend is
// configured and there is no session. The parent owns auth; these
// tests prove the screen's own contract — fields, blank guard,
// error display, and the busy state — with a stubbed onSignIn.
describe("SignInScreen", () => {
  it("renders the brand heading and the fields", () => {
    render(<SignInScreen onSignIn={async () => ({ ok: true })} />);
    expect(screen.getByRole("heading", { name: "Sign in to the order board" })).toBeInTheDocument();
    expect(screen.getByTestId("signin-email")).toBeInTheDocument();
    expect(screen.getByTestId("signin-password")).toBeInTheDocument();
    expect(screen.getByTestId("signin-submit")).toBeInTheDocument();
    expect(screen.queryByTestId("signin-error")).not.toBeInTheDocument();
  });

  it("refuses a blank submit without calling onSignIn", async () => {
    const onSignIn = vi.fn(async () => ({ ok: true as const }));
    render(<SignInScreen onSignIn={onSignIn} />);
    fireEvent.click(screen.getByTestId("signin-submit"));
    expect(await screen.findByTestId("signin-error")).toHaveTextContent("Enter your email and password.");
    expect(onSignIn).not.toHaveBeenCalled();
  });

  it("shows the parent's failure message and stays on the screen", async () => {
    const onSignIn = vi.fn(async () => ({ ok: false as const, message: "Wrong email or password — try again." }));
    render(<SignInScreen onSignIn={onSignIn} />);
    fireEvent.change(screen.getByTestId("signin-email"), { target: { value: "store@example.com" } });
    fireEvent.change(screen.getByTestId("signin-password"), { target: { value: "nope" } });
    fireEvent.click(screen.getByTestId("signin-submit"));
    expect(await screen.findByTestId("signin-error")).toHaveTextContent("Wrong email or password — try again.");
    expect(onSignIn).toHaveBeenCalledWith("store@example.com", "nope");
    expect(screen.getByTestId("signin-submit")).toBeInTheDocument();
  });

  it("disables the form while a sign-in is in flight", async () => {
    let resolve!: (v: { ok: true }) => void;
    const onSignIn = vi.fn(() => new Promise<{ ok: true }>((r) => (resolve = r)));
    render(<SignInScreen onSignIn={onSignIn} />);
    fireEvent.change(screen.getByTestId("signin-email"), { target: { value: "store@example.com" } });
    fireEvent.change(screen.getByTestId("signin-password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByTestId("signin-submit"));
    expect(await screen.findByText("Signing in…")).toBeInTheDocument();
    expect(screen.getByTestId("signin-email")).toBeDisabled();
    resolve({ ok: true });
    await waitFor(() => expect(screen.queryByText("Signing in…")).not.toBeInTheDocument());
  });
});
