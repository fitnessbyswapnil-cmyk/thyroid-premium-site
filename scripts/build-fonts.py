"""Rebuild the self-hosted font files in app/fonts/ from their OFL sources.

Why these files exist: next/font/google downloads font files from Google at
BUILD time. When that download flakes, the Cloudflare Workers Build fails and
a merge to main silently does not deploy (audit N4). The fonts now live in the
repo and are loaded with next/font/local, so the build needs no network.

Sources (all SIL Open Font License 1.1; the licence texts sit beside the
files as app/fonts/OFL-*.txt), from Google's own font repository,
https://github.com/google/fonts/tree/main/ofl :

    inter/Inter[opsz,wght].ttf                  Version 4.001
    newsreader/Newsreader[opsz,wght].ttf        Version 1.003
    caveat/Caveat[wght].ttf                     Version 2.000
    ibmplexsans/IBMPlexSans[wdth,wght].ttf      Version 3.201
    ibmplexmono/IBMPlexMono-{Regular,Medium}.ttf  Version 2.3
    plusjakartasans/PlusJakartaSans[wght].ttf   Version 2.071 (/decode only, 6-Dec-2026; unused since 7-Dec)
    poppins/Poppins-Bold.ttf                    Version 4.004 (/decode headings, 7-Dec-2026)
    montserrat/Montserrat[wght].ttf             Version 9.000 (/decode story names, 7-Dec-2026)

These are the same versions fonts.googleapis.com served the site before the
switch, and every output is cut the way Google cut it: the same pinned optical
size (Inter opsz 14, Newsreader opsz 16), the same weights, no hinting, all
OpenType layout features kept. So nothing a visitor sees changes.

ONE FILE PER FAMILY AND WEIGHT. next/font/local cannot give a src its own
unicode-range, so Google's separate latin / latin-ext files cannot be listed
side by side: with identical descriptors the browser would use only one of
them. Each file below therefore covers latin AND latin-ext together where the
page needs latin-ext, which is wherever a rupee sign (U+20B9) is set in that
face. The script checks that.

Usage (needs fonttools and brotli: `pip install fonttools brotli`):

    python3 scripts/build-fonts.py <dir holding the sources above> app/fonts
"""

import io
import os
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

# Google Fonts' own unicode-range for each subset. LATIN also carries the five
# combining accents (U+0300/0301/0303/0309/0323) that Google's served latin
# files hold, so no glyph the old files had is lost.
LATIN = (
    "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,"
    "U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,"
    "U+FEFF,U+FFFD,U+0300-0301,U+0303,U+0309,U+0323"
)
LATIN_EXT = (
    "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,"
    "U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,"
    "U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF"
)

RUPEE = 0x20B9

# (output, source, axis limits, ranges, must hold the rupee sign)
OUTPUTS = [
    # Marketing site (app/layout.tsx).
    ("inter-var.woff2", "inter/Inter[opsz,wght].ttf",
     {"opsz": 14, "wght": (400, 700)}, LATIN + "," + LATIN_EXT, True),
    ("newsreader-600.woff2", "newsreader/Newsreader[opsz,wght].ttf",
     {"opsz": 16, "wght": 600}, LATIN + "," + LATIN_EXT, True),
    ("caveat-600.woff2", "caveat/Caveat[wght].ttf",
     {"wght": 600}, LATIN, False),
    # /decode and its quiz only (app/decode/layout.tsx), 6-Dec-2026: the one
    # family of the premium look, the face Miracle Veda's /apply page uses.
    ("plus-jakarta-sans-var.woff2", "plusjakartasans/PlusJakartaSans[wght].ttf",
     {"wght": (400, 800)}, LATIN + "," + LATIN_EXT, True),
    # /decode since 7-Dec-2026: the faces the reference page (Aakash Varma's)
    # renders. Poppins 700 for headings (with the rupee sign), Montserrat 700
    # for the video-story names; body stays the site's Inter.
    ("poppins-700.woff2", "poppins/Poppins-Bold.ttf", None, LATIN + "," + LATIN_EXT, True),
    ("montserrat-700.woff2", "montserrat/Montserrat[wght].ttf", {"wght": 700}, LATIN, False),
    # Operator desk: /admin, /crm, /inbox (app/fonts/desk.ts). Latin only, as before.
    ("newsreader-desk-var.woff2", "newsreader/Newsreader[opsz,wght].ttf",
     {"opsz": 16, "wght": (400, 600)}, LATIN, False),
    ("ibm-plex-sans-var.woff2", "ibmplexsans/IBMPlexSans[wdth,wght].ttf",
     {"wdth": 100, "wght": (400, 600)}, LATIN, False),
    ("ibm-plex-mono-400.woff2", "ibmplexmono/IBMPlexMono-Regular.ttf",
     None, LATIN, False),
    ("ibm-plex-mono-500.woff2", "ibmplexmono/IBMPlexMono-Medium.ttf",
     None, LATIN, False),
]


def parse_ranges(spec):
    cps = set()
    for part in spec.split(","):
        part = part.strip().upper().replace("U+", "")
        if "-" in part:
            lo, hi = part.split("-")
            cps.update(range(int(lo, 16), int(hi, 16) + 1))
        else:
            cps.add(int(part, 16))
    return cps


def build(src_dir, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    for out_name, src_name, limits, ranges, needs_rupee in OUTPUTS:
        font = TTFont(os.path.join(src_dir, src_name))
        if limits:
            font = instancer.instantiateVariableFont(font, limits)
            # Round-trip once: the subsetter trips over gvar's lazily loaded
            # entries on a freshly instanced font.
            buf = io.BytesIO()
            font.save(buf)
            buf.seek(0)
            font = TTFont(buf)
        options = subset.Options()
        options.flavor = "woff2"
        options.layout_features = ["*"]
        options.hinting = False
        options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]  # keep copyright + licence
        options.notdef_outline = True
        subsetter = subset.Subsetter(options)
        subsetter.populate(unicodes=sorted(parse_ranges(ranges)))
        subsetter.subset(font)
        out_path = os.path.join(out_dir, out_name)
        font.flavor = "woff2"
        font.save(out_path)
        cmap = TTFont(out_path).getBestCmap()
        if needs_rupee and RUPEE not in cmap:
            raise SystemExit(f"{out_name}: U+20B9 missing; the rupee sign would fall out of this face")
        print(f"{out_name}: {os.path.getsize(out_path)} bytes, {len(cmap)} code points,"
              f" rupee={'yes' if RUPEE in cmap else 'no'}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    build(sys.argv[1], sys.argv[2])
