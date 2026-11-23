import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import FrontApp from "./FrontApp";
import { StoreProvider } from "../lib/store";
import { PLACEHOLDER_FEEDS } from "../lib/data";

const renderApp = () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => <StoreProvider>{children}</StoreProvider>;
  return render(<FrontApp />, { wrapper });
};

beforeEach(() => {
  vi.useFakeTimers();
});

describe("Settings price edits price new orders", () => {
  it("uses the edited price for a new order total", () => {
    const { getByText, getByLabelText, getByRole } = renderApp();

    // Open Settings
    fireEvent.click(getByRole("button", { name: /Settings/i }));

    // Change Feed 7 price to 0.50
    const priceInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(priceInput, { target: { value: "0.50" } });
    fireEvent.click(getByRole("button", { name: /New order/i }));

    // Add a Feed 7 line
    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "7" } });
    const qtyInput = screen.getAllByRole("spinbutton")[1];
    fireEvent.change(qtyInput, { target: { value: "100" } });

    // Total should reflect 100 * 0.50 = 50.00
    expect(screen.getByText(/\$50\.00/)).toBeInTheDocument();

    fireEvent.click(getByRole("button", { name: /Send order/i }));
    expect(screen.getByText(/Order sent/)).toBeInTheDocument();
  });

  it("falls back to placeholder price when no stored price exists", () => {
    const { getByRole } = renderApp();
    fireEvent.click(getByRole("button", { name: /New order/i }));

    const feedSelect = screen.getAllByRole("combobox")[0];
    fireEvent.change(feedSelect, { target: { value: "7" } });
    const qtyInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(qtyInput, { target: { value: "100" } });

    // Placeholder price for Feed 7 is 0.32 -> 32.00
    expect(screen.getByText(/\$32\.00/)).toBeInTheDocument();
  });
});

declare global {
  namespace React {
    type ReactNode = any;
  }
}
