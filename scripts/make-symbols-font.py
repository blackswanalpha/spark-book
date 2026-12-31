#!/usr/bin/env python3
"""Makes src/assets/fonts/symbols-*.woff2, the signs that JetBrains Mono's web files leave out.

A sign that no named font has sends WebKitGTK to every installed font, at 40 ms a
family, again for each size and each of regular, bold and italic. A terminal full of
box lines and bullets then stands still for a second whenever the text size changes.

  python3 scripts/make-symbols-font.py DejaVuSansMonoForPowerline.ttf NotoSansSymbols2.ttf NotoSansSymbols.ttf

Each file takes only what the ones before it lack. Needs fonttools and brotli.
"""
import sys
from pathlib import Path
from fontTools.misc.transform import Transform
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont

BLOCKS = [(0x2010, 0x2027), (0x2030, 0x205E), (0x2070, 0x209C), (0x20A0, 0x20BF), (0x2100, 0x23FF),
          (0x2500, 0x28FF), (0x2B00, 0x2BFF), (0xE0A0, 0xE0B3), (0x1FB00, 0x1FBAF)]
# Signs that are colour emoji of two cells by default (Emoji_Presentation in
# Unicode's emoji-data.txt). They stay with the system's emoji font.
EMOJI = {0x231A, 0x231B, 0x23E9, 0x23EA, 0x23EB, 0x23EC, 0x23F0, 0x23F3, 0x25FD, 0x25FE, 0x2614, 0x2615, *range(0x2648, 0x2654),
         0x267F, 0x2693, 0x26A1, 0x26AA, 0x26AB, 0x26BD, 0x26BE, 0x26C4, 0x26C5, 0x26CE, 0x26D4, 0x26EA, 0x26F2, 0x26F3, 0x26F5,
         0x26FA, 0x26FD, 0x2705, 0x270A, 0x270B, 0x2728, 0x274C, 0x274E, 0x2753, 0x2754, 0x2755, 0x2757, 0x2795, 0x2796, 0x2797,
         0x27B0, 0x27BF, 0x2B1B, 0x2B1C, 0x2B50, 0x2B55}
# Of a character cell, in ems, as in JetBrains Mono.
CELL = 0.6
OUT = Path(__file__).parent.parent / "src/assets/fonts"

def ranges(codes):
    runs = []
    for c in sorted(codes):
        if runs and c == runs[-1][1] + 1: runs[-1][1] = c
        else: runs.append([c, c])
    return ", ".join(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}" for a, b in runs)

taken = set()
for name, source in zip(("lines", "signs", "rest"), sys.argv[1:]):
    font = TTFont(source)
    codes = {c for c in font.getBestCmap() if any(a <= c <= b for a, b in BLOCKS)} - taken - EMOJI
    taken |= codes
    options = Options(flavor="woff2", hinting=False, layout_features=[], name_IDs=[], notdef_outline=False)
    cut = Subsetter(options)
    cut.populate(unicodes=codes)
    cut.subset(font)
    # Every sign gets one cell. A drawing wider than that is made smaller, about the middle of its height.
    # In a font with this cell, box lines reach past it a little, to join the next one, and stay so.
    cell, glyphs, drawn = round(font["head"].unitsPerEm * CELL), font.getGlyphSet(), {}
    for glyph, (advance, _) in font["hmtx"].metrics.items():
        shape = DecomposingRecordingPen(glyphs)
        glyphs[glyph].draw(shape)
        ink = BoundsPen(glyphs)
        glyphs[glyph].draw(ink)
        left, _, right, _ = ink.bounds or (0, 0, 0, 0)
        if advance <= cell * 1.01: left, right = 0, advance
        pen, scale = TTGlyphPen(None), min(1, cell / (right - left)) if right > left else 1
        middle = font["head"].unitsPerEm * 0.36
        place = Transform().translate((cell - (left + right) * scale) / 2, middle * (1 - scale)).scale(scale)
        shape.replay(TransformPen(pen, place))
        drawn[glyph] = pen.glyph()
    for glyph, shape in drawn.items():
        font["glyf"][glyph] = shape
        shape.recalcBounds(font["glyf"])
        font["hmtx"][glyph] = (cell, getattr(shape, "xMin", 0))
    # The licences ask that a changed font does not keep its name.
    font["name"].names = []
    for i, text in {1: "sparkBook Symbols", 2: "Regular", 4: f"sparkBook Symbols {name}", 6: f"sparkBookSymbols-{name}"}.items():
        font["name"].setName(text, i, 3, 1, 0x409)
    font.flavor = "woff2"
    file = OUT / f"symbols-{name}.woff2"
    font.save(file)
    print(f"{file.name}: {len(codes)} signs, {file.stat().st_size} bytes\n  unicode-range: {ranges(codes)};")
