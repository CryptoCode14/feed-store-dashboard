// TEST badge (§114): one quiet pill, shared by the TV ticket, the
// front "On the board" rail, and the phone card, so a test order reads
// as a test order on every screen. Muted on purpose: thin ink-soft
// border, ink-soft text, no fill, no colored background, no left color
// border, no maroon outline. The TV passes a larger fontSize (its base
// type is 18px+); the front and phone use the 11px default. `inverse`
// is only for the TV's solid-maroon NEXT UP ticket, where ink-soft on
// maroon would not read: bone border and text on the maroon.
export function TestBadge({ fontSize = 11, inverse = false }: { fontSize?: number; inverse?: boolean }) {
  const color = inverse ? "var(--color-bone)" : "var(--color-ink-soft)";
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        borderRadius: 999,
        border: `1px solid ${color}`,
        color,
        fontSize,
        fontWeight: 700,
        letterSpacing: "0.08em",
        lineHeight: 1,
        padding: fontSize > 12 ? "4px 10px" : "3px 7px",
        textTransform: "uppercase",
        whiteSpace: "nowrap",
      }}
    >
      TEST
    </span>
  );
}
