"""Design-audit regression tests (Pass 43, DESIGN.md §58).

The Pass 43 documentation audit found the shipped code had drifted from
the docs in two places a grep could have caught, and the docs had drifted
from the code in several more. These tests lock the code side so the next
audit starts from green instead of from a stale claim:

- the PWA manifest carries the shipped palette, not the Pass 9 cream
  (``background_color`` was still ``#FAF7F2`` — the one warm hex the
  Pass 9 grep missed, because it only covered app/components/lib);
- no banned warm hex survives in any shipped public/ text file;
- every ``--color-*`` token defined in app/globals.css is actually
  referenced somewhere (19 dead tokens deleted in this pass: the whole
  dark-TV layer plus the old #8A6410 brass family and the never-wired
  semantic aliases);
- the shipped palette hexes of DESIGN.md §20/§22 are the values in
  globals.css (board white, ink, maroon, re-cut brass, bone).

Stdlib only. No server, no browser, no network.
"""
import json
import os
import re
import unittest

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Warm hexes killed by Pass 9 (§20) / Pass 10 (§22). None may survive in
# shipped files. (globals.css comments still name a few as history — the
# public/ scan below does not cover globals.css for that reason.)
BANNED_WARM_HEXES = {
    "#FAF7F2", "#F4EDE1", "#EDE7E0", "#F0EBE4", "#D8CFC2", "#E3DCD6",
    "#C9912F", "#C9A227", "#FBF3DC", "#D9A441",
}

# Shipped palette (DESIGN.md §20/§22 + §83 delivery wash): token -> hex in app/globals.css.
SHIPPED_PALETTE = {
    "paper": "#ffffff",
    "ink": "#1a1714",
    "maroon": "#7a1f2b",
    "brass": "#6b4a0b",
    "bone": "#e2e4e2",
    "cream": "#e7e8e6",
    "wash": "#f0e1e1",
    # Pass 77 audit (§92): delivery-wash #f1e6c8 shipped in Pass 68 (§83)
    # and is used by TvBoard, but was never added to this lock.
    "delivery-wash": "#f1e6c8",
}

TEXT_EXTS = {".html", ".js", ".json", ".webmanifest", ".txt"}


class ManifestTests(unittest.TestCase):
    def test_manifest_carries_shipped_palette(self):
        """background/theme are the shipped board white + maroon (§58.1)."""
        with open(os.path.join(REPO_ROOT, "public", "manifest.webmanifest")) as f:
            manifest = json.load(f)
        self.assertEqual(manifest["background_color"].lower(), "#ffffff")
        self.assertEqual(manifest["theme_color"].lower(), "#7a1f2b")

    def test_no_warm_hex_in_public(self):
        """Pass 9's grep missed public/; the manifest proved it (§58.1)."""
        public_dir = os.path.join(REPO_ROOT, "public")
        offenders = []
        for dirpath, _dirnames, filenames in os.walk(public_dir):
            for name in filenames:
                if os.path.splitext(name)[1] not in TEXT_EXTS:
                    continue
                path = os.path.join(dirpath, name)
                with open(path, errors="ignore") as f:
                    text = f.read()
                for banned in BANNED_WARM_HEXES:
                    if banned.lower() in text.lower():
                        offenders.append(f"{os.path.relpath(path, REPO_ROOT)}: {banned}")
        self.assertEqual(offenders, [])


class TokenTests(unittest.TestCase):
    def _globals_css(self):
        with open(os.path.join(REPO_ROOT, "app", "globals.css")) as f:
            return f.read()

    def _repo_text(self, subdirs):
        """All source text under the given repo subdirs (no build output)."""
        chunks = []
        for sub in subdirs:
            root = os.path.join(REPO_ROOT, sub)
            for dirpath, _dirnames, filenames in os.walk(root):
                for name in filenames:
                    if os.path.splitext(name)[1] not in {".ts", ".tsx", ".css"}:
                        continue
                    with open(os.path.join(dirpath, name), errors="ignore") as f:
                        chunks.append(f.read())
        return "\n".join(chunks)

    def test_shipped_palette_hexes(self):
        """DESIGN.md §20/§22 hexes are the values in globals.css (§58)."""
        css = self._globals_css()
        for token, hex_value in SHIPPED_PALETTE.items():
            pattern = re.compile(
                r"--color-" + re.escape(token) + r":\s*" + re.escape(hex_value) + r"\b",
                re.IGNORECASE,
            )
            self.assertRegex(css, pattern, f"--color-{token} is not {hex_value}")

    def test_no_dead_color_tokens(self):
        """Every defined --color-* token is referenced somewhere (§58.2).

        A token counts as used when some file references it as
        ``var(--color-X)`` or as a Tailwind utility (``bg-X`` etc.).
        Definition lines and comment mentions do not count.
        """
        css = self._globals_css()
        defined = set(re.findall(r"^\s*--color-([a-z-]+):", css, re.MULTILINE))
        self.assertGreater(len(defined), 0)
        text = self._repo_text(["app", "lib", "components"])
        dead = []
        for token in sorted(defined):
            # A definition line never contains its own var() or utility
            # reference, so no stripping is needed: any match is a use.
            var_use = re.search(r"var\(--color-" + re.escape(token) + r"\)", text)
            tw_use = re.search(
                r"(?:bg|text|border|ring|divide|from|to|via|fill|stroke|accent|outline|decoration|caret|placeholder|shadow)-"
                + re.escape(token)
                + r"(?![a-z-])",
                text,
            )
            if not var_use and not tw_use:
                dead.append(token)
        self.assertEqual(dead, [])


if __name__ == "__main__":
    unittest.main()
