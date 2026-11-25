// Pass 85 (§99): the phone copyright is 409px at 12px in a 356px column,
// so "Technologies" orphaned onto line two (§81.6). At ≤520px the middot
// becomes a zero-height block, breaking the line at the natural seam:
// "© 2026 West Slope Farm & Ranch Delta" / "Developed by Kropf
// Technologies". This locks it: each half occupies exactly one line box,
// the second half starts below the first, and no word is orphaned.
import { test, expect } from "@playwright/test";

test("phone copyright at 390px breaks at the middot seam, no orphaned word", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?role=phone");
  await expect(page.locator("footer")).toHaveCount(1);
  const m = await page.evaluate(() => {
    const p = [...document.querySelectorAll("footer p")].find((x) =>
      x.textContent!.includes("Developed by")
    )!;
    // childNodes: [text "© 2026 ... Delta ", span.phone-copy-sep, text " Developed by ..."]
    const first = p.childNodes[0];
    const second = p.childNodes[2];
    const rects = (node: ChildNode) => {
      const r = document.createRange();
      r.selectNodeContents(node);
      return [...r.getClientRects()].map((x) => ({ top: Math.round(x.top), left: Math.round(x.left), width: Math.round(x.width) }));
    };
    return { first: rects(first), second: rects(second), text: p.textContent!.trim() };
  });
  expect(m.text).toBe("© 2026 West Slope Farm & Ranch Delta · Developed by Kropf Technologies");
  expect(m.first).toHaveLength(1);
  expect(m.second).toHaveLength(1);
  expect(m.second[0].top).toBeGreaterThan(m.first[0].top);
});
