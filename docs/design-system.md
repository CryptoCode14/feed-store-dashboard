# Feed Store Dashboard — Design System

Generated 2026-11-21 via DeepSeek V4 Pro (free/deepseek-v4-pro-0813) through Apinex, from the locked terminology sheet and board spec. Cleaned of a duplicated section in the model output. This is the design source for the dashboard build.

## 1. Design Principles
1. Readable across a dusty room. Big numbers, bold words, zero decoration.
2. Gloved-hand friendly. Large touch targets and chunky buttons only.
3. High contrast everywhere. Dark background with light text.
4. No stock photos, no decorative gradients, no emojis on screen.
5. Locked terminology only. Use exactly: Customer number, Feed number, Tare, Full Weight, Net, Capture, Delivery, Scheduled.

## 2. Colour Palette (exact hex)
- Background: #0B0C0E
- Surface: #16181B
- Text: #FFFFFF
- Muted text: #9AA0A6
- Border: #3A3F46
- New / To Pull: #F59E0B (amber)
- Filling: #3B82F6 (blue)
- Ready: #10B981 (green)
- Delivery: #EF4444 (red)
- Missed / Overdue: #8B5CF6 (purple)
- Error: #EF4444 (red)
- Success: #10B981 (green)

Contrast intent: dark background (#0B0C0E) with light text (#FFFFFF). All body text targets at least 7:1 contrast; small UI text targets at least 4.5:1.

## 3. Type Scale (system fonts only)
Font stack: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif.

| Element | TV (1920x1080) | Tablet (~1180x820) | Phone (~390px) |
|---|---|---|---|
| Page title | 48px | 32px | 24px |
| Column header | 28px | 22px | 20px |
| Ticket customer name | 24px | 18px | 16px |
| Big weight number | 72px | 48px | 32px |
| Body text | 20px | 16px | 14px |
| Small label | 16px | 14px | 12px |
| Tag | 22px | 16px | 14px |

All text weights: 600 (semibold) or heavier.

## 4. Spacing and Sizing
- Base spacing unit: 8px
- Card padding: 24px (TV), 16px (tablet)
- Column gap: 32px (TV), 20px (tablet)
- Row gap inside panels: 12px
- Minimum touch target: 60px x 60px
- Minimum button height: 64px
- Completed strip height: 100px (TV), 70px (tablet)

## 5. Components

### Ticket Card
- Structure: customer name on the top row, feed numbers list on the second row, total Net weight on the third row, time elapsed bottom right.
- Colours: surface background #16181B, border #3A3F46, text #FFFFFF.
- States: resting, missed flag overlay, Delivery accent ring.

### Column Board
- Structure: three vertical columns labeled TO PULL, FILLING NOW, READY. Each column stacks ticket cards. A Completed strip runs along the bottom edge.
- Colours: background #0B0C0E, column header text matches status colour (amber / blue / green).

### DELIVERY Tag
- Structure: pill badge attached to ticket cards, text DELIVERY.
- Colours: background #EF4444, text #FFFFFF.
- Placement: top-left corner of the ticket card, always visible.

### Missed Flag
- Structure: small indicator on tickets sitting 15+ minutes.
- Colours: #8B5CF6 dot paired with word Missed.
- Placement: top-right corner of the ticket card.

### Big Capture Button
- Structure: full-width button on the tablet scale lane, text Capture.
- Colours: background #10B981, text #FFFFFF.
- Size: minimum 64px height, full width of capture panel.

### Capture Panel
- Structure: three rows labeled Tare, Full Weight, Net. Each row shows a small label and a big weight number.
- Colours: surface background #16181B, labels #9AA0A6, weights #FFFFFF.
- Chaining behaviour: after Capture, the current Full Weight automatically becomes the next barrel's Tare.

### Delivery Toggle
- Structure: round knob inside a rounded track on the order entry screen.
- Colours: off track #3A3F46, on track #EF4444, knob #FFFFFF.

### Text Input
- Structure: rounded rectangle for Customer number and Feed number entry.
- Colours: background #0B0C0E, border #3A3F46, text #FFFFFF, focus border #3B82F6.
- Size: minimum 64px height.

### Settings Row
- Structure: label on the left, value input on the right (Tuesday show time, feed list).
- Colours: surface background #16181B, label #9AA0A6, value #FFFFFF.

### Completed Strip Item
- Structure: horizontal list item along the bottom TV strip showing completed feed number and Net weight.
- Colours: surface background #16181B, text #9AA0A6 muted.

### Error Banner
- Structure: full-width strip at the top of the scale lane showing one short question (for example: Which customer?).
- Colours: background #EF4444, text #FFFFFF.

### Toast / Confirmation Line
- Structure: temporary line after successful Capture or cancel.
- Colours: background #10B981, text #FFFFFF, auto-dismiss after 3 seconds.

## 6. States Table
| Status | Colour | Word | Where it appears |
|---|---|---|---|
| New / To Pull | #F59E0B | New | TV left column header |
| Filling | #3B82F6 | Filling | TV middle column header |
| Ready | #10B981 | Ready | TV right column header |
| Delivery | #EF4444 | DELIVERY | Ticket card tag |
| Missed / Overdue | #8B5CF6 | Missed | TV ticket card, 15+ minutes |
| Error | #EF4444 | Error | Scale lane banner |
| Success | #10B981 | Captured | Toast line |

## 7. Responsive Rules
- TV: 1920x1080 landscape. Three columns span full width. Completed strip along the bottom. Use TV type scale. No touch target smaller than 64px.
- Tablet: ~1180x820. Single-column order entry at top, scale capture lane in the middle, scheduled deliveries at bottom. Use tablet type scale.
- Phone: ~390px fallback. Stacked vertical layout, one section at a time. Use phone type scale. Buttons remain minimum 60px touch target.

## 8. Accessibility Notes
- Contrast minimums: 7:1 for body text, 4.5:1 for UI text and tags against background.
- No colour-only meaning: every status colour is paired with a visible word (New, Filling, Ready, DELIVERY, Missed, Error, Success).
- Motion rules: no animation except a single gentle pulse on a new order chime flash. Pulse lasts under 1 second, then stops.
- Focus states: visible focus ring #3B82F6 on all inputs and buttons.
- Font sizes scale with system preferences; never lock text below 12px on any screen.

## Locked Example Data (for reference)
Customer 16, tare 210 lb.
Feed 7 Full Weight 340 lb -> Net 130 lb.
Feed 8 Full 485 lb -> Net 145 lb.
Feed 9 Full 610 lb -> Net 125 lb.
Total feed 400 lb.
