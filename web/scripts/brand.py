"""Writes TypeWit's logo SVGs into public/brand/. Run from web/:

    # a static Fraunces instance (wght 600, opsz 72, SOFT 0, WONK 0) made with fontTools' instancer
    python3 scripts/wordmark.py fraunces-600.ttf > /tmp/wordmark.json
    python3 scripts/brand.py /tmp/wordmark.json
    node scripts/render-brand.mjs        # PNGs, favicon sources, Google logo, Word icons

The mark: a typewriter's fan of typebars striking one point, under a typed line
and its cursor: words arriving one at a time. One colour, drawn on a 64-unit grid,
with a simpler five-bar cut for 16-48 px icons.
"""
import json
import math
import sys
from pathlib import Path

BLUE = "#1d3f6e"
BLUE_DARK = "#16325a"
CURSOR = "#e9dcc0"
INK = "#15202e"
CREAM = "#fbf9f5"
OUT = Path("public/brand")


def _wedge(cx: float, cy: float, a0: float, a1: float, r0: float, r1: float) -> str:
    def pt(r, a):
        a = math.radians(a)
        return cx + math.cos(a) * r, cy + math.sin(a) * r
    p0, p1, p2, p3 = pt(r0, a0), pt(r1, a0), pt(r1, a1), pt(r0, a1)
    return (
        f"M{p0[0]:.2f} {p0[1]:.2f}L{p1[0]:.2f} {p1[1]:.2f}A{r1:g} {r1:g} 0 0 1 {p2[0]:.2f} {p2[1]:.2f}"
        f"L{p3[0]:.2f} {p3[1]:.2f}A{r0:g} {r0:g} 0 0 0 {p0[0]:.2f} {p0[1]:.2f}Z"
    )


def glyph(color: str = BLUE, small: bool = False) -> str:
    """The strike: a typewriter's fan of typebars meeting at one point, under a typed
    line and its cursor. One colour, on the 64-unit grid. `small` is the simpler cut
    (five bars, no line) for 16-48 px icons."""
    cx, cy = 32, 28
    rays, gap = (5, 11) if small else (7, 7)
    step = 180 / rays
    d = "".join(
        _wedge(cx, cy, i * step + gap / 2, (i + 1) * step - gap / 2, 5.5 if small else 6.5, 27)
        for i in range(rays)
    )
    hub = f'<circle cx="{cx}" cy="{cy}" r="{3.6 if small else 3}"/>'
    if small:
        line = f'<rect x="29.6" y="{cy - 19}" width="4.8" height="13" rx="2.4"/>'
    else:
        line = (
            f'<rect x="9" y="{cy - 13}" width="17" height="4" rx="2"/>'
            f'<rect x="30" y="{cy - 19}" width="4" height="13" rx="2"/>'
        )
    return f'<g fill="{color}"><path d="{d}"/>{hub}{line}</g>'


def on_tile(color: str = CREAM, small: bool = False, scale: float = 0.72) -> str:
    """The glyph centred on a 64-unit tile, leaving room for rounded or circular crops."""
    t = (64 - 64 * scale) / 2
    return f'<g transform="translate({t:g} {t + 1:g}) scale({scale:g})">{glyph(color, small)}</g>'


def tile(fill: str = BLUE) -> str:
    return f'<rect width="64" height="64" rx="15" fill="{fill}"/>'


def svg(view_w: float, view_h: float, body: str, title: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {view_w:g} {view_h:g}" role="img" aria-label="{title}">'
        f"<title>{title}</title>{body}</svg>\n"
    )


def main() -> None:
    wm = json.load(open(sys.argv[1]))
    OUT.mkdir(parents=True, exist_ok=True)

    marks = {
        # App icon: cream strike on the navy tile.
        "mark.svg": tile() + on_tile(),
        "mark-small.svg": tile() + on_tile(small=True, scale=0.78),
        # The bare glyph, one colour, no tile.
        "mark-black.svg": glyph(INK),
        "mark-white.svg": glyph("#fff"),
        # Full-bleed square for avatars and Google's consent screen, which crop to a circle.
        "mark-square.svg": f'<rect width="64" height="64" fill="{BLUE}"/>' + on_tile(scale=0.62),
    }
    for name, body in marks.items():
        (OUT / name).write_text(svg(64, 64, body, "TypeWit"))

    # Horizontal logo: the glyph + the wordmark, both in one colour.
    scale = 30 / wm["cap_height"]
    text_w = wm["width"] * scale
    gap = 12
    baseline = 47
    width = 64 + gap + text_w + 2
    for name, fill in (("logo.svg", BLUE), ("logo-white.svg", "#fff"), ("logo-black.svg", INK)):
        body = (
            glyph(fill)
            + f'<g transform="translate({64 + gap:g} {baseline:g}) scale({scale:.6f})" fill="{fill}">'
            + f'<path d="{wm["type"]}"/><path d="{wm["wit"]}"/></g>'
        )
        (OUT / name).write_text(svg(round(width, 2), 64, body, "TypeWit"))

    # Wordmark alone.
    body = f'<g transform="translate(0 {wm["cap_height"]})" fill="{BLUE}"><path d="{wm["type"]}"/><path d="{wm["wit"]}"/></g>'
    (OUT / "wordmark.svg").write_text(svg(wm["width"], wm["cap_height"] * 1.35, body, "TypeWit"))
    print("wrote", ", ".join(sorted(p.name for p in OUT.glob("*.svg"))))


main()
