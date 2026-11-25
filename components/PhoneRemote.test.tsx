import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import PhoneRemote from "./PhoneRemote";
import { StoreProvider } from "../lib/store";

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe("PhoneRemote bottom nav (Westin 23:20 MST)", () => {
  it("shows a bottom nav with Orders and Past orders, Orders active by default", () => {
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    const nav = screen.getByLabelText("Phone sections");
    expect(nav).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Orders/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Past orders/ })).toBeInTheDocument();
    // Orders tab is the working screen by default.
    expect(screen.getByText("To Pull")).toBeInTheDocument();
    expect(screen.queryByText("Past orders", { selector: "h2" })).toBeNull();
  });

  it("Past tab shows the full done record with feed, total, amount and Bring back", () => {
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: /Past orders/ }));
    expect(screen.getByText("Past orders", { selector: "h2" })).toBeInTheDocument();
    // D. Miller: 180 lbs Barley, done 12 min ago, with amount to ring up.
    expect(screen.getByText(/D\. Miller/)).toBeInTheDocument();
    expect(screen.getByText(/180 lbs Barley/)).toBeInTheDocument();
    expect(screen.getByText(/done 12 min ago/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Bring back" }).length).toBeGreaterThan(0);
    // Orders tab is hidden while Past is open.
    expect(screen.queryByText("To Pull")).toBeNull();
  });

  it("Bring back returns a past order to the Orders tab", () => {
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: /Past orders/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "Bring back" })[0]);
    fireEvent.click(screen.getByRole("button", { name: /Orders/ }));
    // D. Miller is back on the working board.
    expect(screen.getByText(/D\. Miller/)).toBeInTheDocument();
  });
});

describe("Phone summary card (DESIGN.md §24)", () => {
  it("has no vertical divider between TO PULL and DONE — spacing separates them", () => {
    // Pass 11 (§24, defect 3): the 3px bg-line divider was a rule on a
    // card, the tell Westin killed twice, rotated 90 degrees. It is
    // deleted, not hidden; justify-between does the separation.
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    expect(document.querySelector(".bg-line")).toBeNull();
    expect(screen.getByText("to pull")).toBeInTheDocument();
    expect(screen.getByText("done")).toBeInTheDocument();
  });
});

describe("No assignment on the phone (DESIGN.md §25)", () => {
  it("Mark done is the only action — no Start pulling, no Release, no Pulling tag", () => {
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    // Claim model killed (Westin 00:19 MST): workers will not tap to
    // say they started a job. The ticket is the lock; first done wins.
    expect(screen.queryByRole("button", { name: "Start pulling" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Release" })).toBeNull();
    expect(screen.queryByText("Pulling")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Mark done" }).length).toBeGreaterThan(0);
  });
});

describe("Per-feed ring-up on the phone (DESIGN.md §26)", () => {
  it("To Pull card shows every feed with its own pounds and dollars, never a summed poundage", () => {
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    // Customer 16: 130 lbs Cracked Corn $41.60, 145 lbs Barley $40.60,
    // 125 lbs Layer Pellets $51.25 — total $133.45, never "400 lbs".
    expect(screen.getByText(/130 lbs Cracked Corn · \$41\.60/)).toBeInTheDocument();
    expect(screen.getByText(/145 lbs Barley · \$40\.60/)).toBeInTheDocument();
    expect(screen.getByText(/125 lbs Layer Pellets · \$51\.25/)).toBeInTheDocument();
    expect(screen.queryByText(/400 lbs/)).toBeNull();
    expect(screen.getByText("$133.45")).toBeInTheDocument();
    // Pass 14 (§29): the per-feed separator was ", " — at the end of a
    // wrapped line it read as stray punctuation ("$41.60,"). Each feed
    // is its own nowrap span now, separated by a plain space.
    expect(document.body.textContent).not.toContain("$41.60,");
    expect(document.body.textContent).not.toContain("$40.60,");
  });

  it("tags the weighing order On the scale, not just waiting", () => {
    // Pass 14 (§29): Customer 16 is weighing — a worker has the barrel
    // on the scale. The card used to say only "waiting 6 min", the
    // same as an untouched order.
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    expect(screen.getByText("On the scale")).toBeInTheDocument();
  });

  it("single-feed card prints its amount once — the per-feed line is the total", () => {
    // §26 re-review: A. Garcia has one feed, 200 lbs Cracked Corn at
    // $0.32 = $64.00. Printing it again as a total line repeats the
    // same number twice on one card.
    render(
      <StoreProvider>
        <PhoneRemote />
      </StoreProvider>
    );
    expect(screen.getAllByText(/\$64\.00/)).toHaveLength(1);
  });
});
