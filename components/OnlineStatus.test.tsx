// OnlineStatus — the shared Online/Offline dot + word (Pass 56, §71).
// The TV had it since Pass 45; the front and phone had none, so an offline
// reload rendered the full board with no signal the tablet was offline.
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import OnlineStatus from "./OnlineStatus";

const now = new Date("2026-11-25T15:56:00");

describe("OnlineStatus", () => {
  it("shows a green Online dot + word while online", () => {
    render(<OnlineStatus now={now} />);
    expect(screen.getByText("Online")).toBeInTheDocument();
    expect(document.querySelector('[aria-label^="Online"]')).not.toBeNull();
    const dot = document.querySelector('[aria-label^="Online"] span[aria-hidden="true"]') as HTMLElement;
    expect(dot.style.backgroundColor).toBe("var(--color-success)");
  });

  it("flips to a red Offline dot + word on the offline event, and back on online", () => {
    render(<OnlineStatus now={now} />);
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(screen.getByText("Offline")).toBeInTheDocument();
    expect(screen.queryByText("Online")).toBeNull();
    expect(document.querySelector('[aria-label^="Offline"]')).not.toBeNull();
    const dot = document.querySelector('[aria-label^="Offline"] span[aria-hidden="true"]') as HTMLElement;
    expect(dot.style.backgroundColor).toBe("var(--color-danger)");
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(screen.getByText("Online")).toBeInTheDocument();
    expect(screen.queryByText("Offline")).toBeNull();
  });

  it("sizes the dot and word to the header it sits in", () => {
    render(<OnlineStatus now={now} dotSize={11} fontSize={12} />);
    const dot = document.querySelector('[aria-label^="Online"] span[aria-hidden="true"]') as HTMLElement;
    expect(dot.style.width).toBe("11px");
    expect(dot.style.height).toBe("11px");
    expect((screen.getByText("Online") as HTMLElement).style.fontSize).toBe("12px");
  });

  it("closes the dot-word gap per header (Pass 71, §86): phone 6px, default 12px", () => {
    const { unmount } = render(<OnlineStatus now={now} dotSize={11} fontSize={12} gap={6} />);
    expect((document.querySelector('[role="status"]') as HTMLElement).style.gap).toBe("6px");
    unmount();
    render(<OnlineStatus now={now} />);
    expect((document.querySelector('[role="status"]') as HTMLElement).style.gap).toBe("12px");
  });
});
