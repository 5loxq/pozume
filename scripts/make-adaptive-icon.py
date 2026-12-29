#!/usr/bin/env python3
"""Erzeugt die Android-Adaptive-Icons (Foreground + Monochrome) aus assets/icon.png.

Einmalig ausgeführt (Dezember 2026); die erzeugten PNGs liegen committet in
assets/. Erneut ausführen nur, wenn sich das Haupt-Icon aendert:

    python3 scripts/make-adaptive-icon.py     # braucht Pillow (pip install pillow)

Hintergrund: Android schneidet das Launcher-Icon mit einer Maske (Kreis,
Rundung, ...) zu und zeigt nur das innere Drittel (66 %) sicher. Das runde
Pozume-Icon wird deshalb auf ein transparentes 1024x1024-Quadrat skaliert
und so verkleinert, dass der blaue Kreis inkl. Blatt komplett in der sicheren
Zone liegt. Der cremefarbene Grund kommt als backgroundColor (colors.xml)
dahinter. Das monochrome Icon (Android 13+ Themen-Icons) ist die Blatt-Silhouette.

Falle: Der Blatt-Tip ragt oben aus dem blauen Kreis heraus und verbindet das
cremefarbene Blatt mit dem Bildhintergrund. Eine reine Flut-Fuellung vom Rand
wuerde das Blatt mit transparent machen. Deshalb wird der Kreis zuerst
geometrisch aus den blauen Pixeln bestimmt (Mittelpunkt + Radius) und das
Kreisinnere nach der Fuellung wieder opak gesetzt.
"""
import sys
from pathlib import Path

try:
    from PIL import Image, ImageDraw
except ImportError:
    sys.exit("Pillow fehlt: pip install pillow")

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "assets" / "icon.png"
OUT_FG = ROOT / "assets" / "adaptive-icon-foreground.png"
OUT_MONO = ROOT / "assets" / "adaptive-icon-monochrome.png"

SIZE = 1024            # Kantenlaenge des Adaptive-Icon-Vordergrunds
MOTIF = 620            # groesste Ausdehnung des Motivs (sichere Zone = 683 px)
FLOOD_THRESH = 70      # Toleranz fuer Antialiasing an der Kreiskante
TRANSPARENT = (0, 0, 0, 0)


def is_blue(p) -> bool:
    r, g, b, a = p
    return a > 0 and b > 120 and b - r > 40


def main() -> None:
    original = Image.open(SRC).convert("RGBA").resize((SIZE, SIZE), Image.LANCZOS)
    background = original.getpixel((3, 3))
    hex_color = "#%02X%02X%02X" % background[:3]
    print(f"Hintergrundfarbe (Ecke): {hex_color}")

    # Blauen Kreis geometrisch bestimmen: Mitte = Mitte der Bounding-Box der
    # blauen Pixel (symmetrisch; ein Centroid waere durch das Blatt verschoben)
    op = original.load()
    pts = [(x, y) for y in range(SIZE) for x in range(SIZE) if is_blue(op[x, y])]
    if not pts:
        sys.exit("Kein blaues Motiv im Icon erkannt")
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    cx = (min(xs) + max(xs)) / 2
    cy = (min(ys) + max(ys)) / 2
    radius = (max(xs) - min(xs)) / 2
    print(f"Blauer Kreis: Mittelpunkt ({cx:.0f},{cy:.0f}), Radius {radius:.0f}")

    # Aeusseren Hintergrund von den Ecken aus transparent fuellen ...
    icon = original.copy()
    for corner in [(0, 0), (SIZE - 1, 0), (0, SIZE - 1), (SIZE - 1, SIZE - 1)]:
        ImageDraw.floodfill(icon, corner, TRANSPARENT, thresh=FLOOD_THRESH)
    # ... und das Kreisinnere wieder opak setzen (Blatt bleibt erhalten)
    ip = icon.load()
    r2 = (radius + 2) ** 2
    for y in range(SIZE):
        for x in range(SIZE):
            if (x - cx) ** 2 + (y - cy) ** 2 <= r2:
                ip[x, y] = op[x, y]

    bbox = icon.getbbox()
    if bbox is None:
        sys.exit("Kein Motiv gefunden")
    motif = icon.crop(bbox)
    scale = MOTIF / max(motif.size)
    motif = motif.resize(
        (max(1, round(motif.width * scale)), max(1, round(motif.height * scale))),
        Image.LANCZOS,
    )
    foreground = Image.new("RGBA", (SIZE, SIZE), TRANSPARENT)
    foreground.paste(motif, ((SIZE - motif.width) // 2, (SIZE - motif.height) // 2))
    foreground.save(OUT_FG)
    print(f"Foreground: {OUT_FG.relative_to(ROOT)} ({motif.size[0]}x{motif.size[1]} Motiv)")

    # Monochrom: Blatt = innerhalb des Kreises alles, was nicht blau ist
    # (Creme-Ton); die blauen Adern bleiben ausgespart.
    fp = foreground.load()
    # Mitte im skalierten und platzierten Vordergrund (Offset skalieren!)
    mcx = (cx - bbox[0]) * scale + (SIZE - motif.width) // 2
    mcy = (cy - bbox[1]) * scale + (SIZE - motif.height) // 2
    mr = radius * scale
    mono = Image.new("RGBA", (SIZE, SIZE), TRANSPARENT)
    mp = mono.load()
    leaves = 0
    mr2 = (mr - 5) ** 2
    for y in range(SIZE):
        for x in range(SIZE):
            if (x - mcx) ** 2 + (y - mcy) ** 2 > mr2:
                continue
            r, g, b, a = fp[x, y]
            # nur das cremefarbene Blatt, nicht den Anti-Aliasing-Saum des Kreises
            if a > 200 and r > 190 and not (b > 120 and b - r > 40):
                mp[x, y] = (0, 0, 0, 255)
                leaves += 1
    if leaves < 500:
        print(f"Warnung: Blatt-Silhouette zu klein ({leaves} Pixel) - kein Monochrome-Icon")
        return
    mono.save(OUT_MONO)
    print(f"Monochrome: {OUT_MONO.relative_to(ROOT)} ({leaves} Pixel Blatt)")
    print(f"app.json -> android.adaptiveIcon.backgroundColor = {hex_color}")


if __name__ == "__main__":
    main()
