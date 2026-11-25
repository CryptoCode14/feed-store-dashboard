import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import Home from "../app/page";
import { StoreProvider } from "../lib/store";

// ?role= is read through next/navigation's useSearchParams, which returns
// null outside the Next router. The mock reads a mutable value so each
// test can set its own query string.
const mockRole = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => ({
    get: (key: string) => (key === "role" ? mockRole.value : null),
  }),
}));

beforeEach(() => {
  // The role persists in localStorage: without this, one test's role
  // leaks into the next through the provider's hydration.
  localStorage.clear();
  mockRole.value = null;
});

const renderHome = () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <StoreProvider>{children}</StoreProvider>
  );
  return render(<Home />, { wrapper });
};

describe("?role= deep links (DESIGN.md §39)", () => {
  it("treats ?role=TV the same as ?role=tv", () => {
    // The match was case-sensitive, so ?role=TV silently showed the
    // front counter on the TV — the URL said TV, the screen said
    // FRONT COUNTER. Lowercase before matching.
    mockRole.value = "TV";
    renderHome();
    expect(screen.getByText("ORDERS TODAY")).toBeInTheDocument();
  });

  it("falls back to the front counter for an unknown role", () => {
    // An invalid value is the safe default, not an error: the front is
    // the counter screen, and there is no wrong-role risk to signal.
    mockRole.value = "tablet";
    renderHome();
    expect(screen.getByText("Talk to take an order")).toBeInTheDocument();
  });
});
