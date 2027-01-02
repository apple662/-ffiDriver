#!/usr/bin/env python3
"""Berlin fährt! – Ein einfaches Bahn-Spiel für Kinder.

Wähle ein Verkehrsmittel (S-Bahn, U-Bahn, Straßenbahn, Bus, Fähre …), dann eine Linie
und fahre die Stationen mit den Pfeiltasten ab.

Benötigt nur Python 3 mit Tkinter (auf macOS z. B. der Installer von
python.org). Die Fahrplandaten liegen offline in ``data/berlin_lines.json``.
"""

import bisect
import collections
import datetime
import heapq
import json
import math
import os
import random
import re
import shutil
import signal
import subprocess
import sys
import time
import tkinter as tk
import unicodedata
import tkinter.font as tkfont
from pathlib import Path

BASE = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
DATA_FILE = BASE / "data" / "berlin_lines.json"
SOUND_DIR = BASE / "sounds"

PARENT_KEY = "F10"                      # Elterntaste: Startbahnhof festlegen
DEFAULT_HOME = "S Lichterfelde Ost"     # Startbahnhof, solange nichts anderes gespeichert ist


def settings_file():
    """Einstellungen pro Benutzer, damit sie auch eine neue Programmversion überstehen."""
    if sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    elif sys.platform == "win32":
        base = Path(os.environ.get("APPDATA", Path.home()))
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config"))
    return base / "Berlin faehrt" / "settings.json"

BG = "#FFF8E7"
CARD = "#FFFFFF"
SHADOW = "#E9DFC7"
TEXT = "#2B2B2B"
MUTED = "#9A9488"
HIGHLIGHT = "#FFE58A"
PANEL = "#1E2A38"
HEADER_H = 96
ROW_H = 66

MODES = [
    # Schlüssel, Name, Farbe des Verkehrsmittels, Farbe des Fahrzeugs
    ("sbahn", "S-Bahn", "#008D4F", ("#B5121B", "#F2B233")),
    ("ubahn", "U-Bahn", "#115D91", ("#F7D117", "#3A3A3A")),
    ("tram", "Straßenbahn", "#CC0A22", ("#F7D117", "#FFFFFF")),
    ("bus", "Bus", "#A5027D", ("#F7D117", "#3A3A3A")),
    ("bbus", "Bus Brandenburg", "#C8102E", ("#F4F4F4", "#C8102E")),     # weiß-rot wie die Landesfarben
    ("regio", "Regionalbahn", "#4B5563", ("#D7001D", "#FFFFFF")),
    ("ice", "ICE", "#EC0016", ("#F4F4F4", "#EC0016")),
    ("faehre", "Fähre", "#0080BA", ("#F7D117", "#FFFFFF")),     # gelber Rumpf, weißer Aufbau
    ("flug", "Flugzeug", "#1C6DD0", ("#FFFFFF", "#1C6DD0")),
    ("schiff", "Kreuzfahrt", "#1F3A68", ("#FFFFFF", "#1F3A68")),
    ("rakete", "Rakete", "#3B2F7A", ("#C9CED6", "#2A2B30")),    # Edelstahl und schwarze Hitzeschutzkacheln
    ("uboot", "U-Boot", "#0B5E86", ("#F7C325", "#D9930A")),     # gelbes Forschungs-U-Boot
    ("reisebus", "Reisebus", "#00838F", ("#FFFFFF", "#00838F")),  # Doppelstock-Reisebus, weiß mit Petrol
]
MODE = {m[0]: m for m in MODES}

KEYS_NEXT = {"Down", "Right", "space"}
KEYS_PREV = {"Up", "Left"}
KEYS_OK = {"Return", "KP_Enter", "space"}
KEYS_BACK = {"Escape", "BackSpace"}


# --------------------------------------------------------------------------
# Zeichenhilfen
# --------------------------------------------------------------------------

def round_rect_points(x1, y1, x2, y2, r):
    r = max(0, min(r, (x2 - x1) / 2, (y2 - y1) / 2))
    pts = []
    for cx, cy, a0 in ((x2 - r, y1 + r, -90), (x2 - r, y2 - r, 0), (x1 + r, y2 - r, 90), (x1 + r, y1 + r, 180)):
        for i in range(7):
            a = math.radians(a0 + i * 15)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def circle_points(cx, cy, r, n=24):
    return [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def round_rect(c, x1, y1, x2, y2, r, **kw):
    pts = [v for p in round_rect_points(x1, y1, x2, y2, r) for v in p]
    return c.create_polygon(pts, **kw)


def text_color_for(bg):
    r, g, b = (int(bg[i:i + 2], 16) for i in (1, 3, 5))
    return "#000000" if (0.299 * r + 0.587 * g + 0.114 * b) > 170 else "#FFFFFF"


def readable(color):
    """Helle Farben (z. B. das Gelb der U4) auf weißem Grund abdunkeln, damit man sie gut erkennt."""
    return darker(color, 0.6) if text_color_for(color) == "#000000" else color


def darker(color, f=0.7):
    r, g, b = (int(color[i:i + 2], 16) for i in (1, 3, 5))
    return "#%02X%02X%02X" % (int(r * f), int(g * f), int(b * f))


def draw_vehicle(c, kind, cx, cy, length, flip=False):
    """Zeichnet ein Fahrzeug in Seitenansicht; Fahrtrichtung rechts (``flip``: links)."""
    if kind == "flug":
        return draw_plane(c, cx, cy + length * 0.02, length * 1.05, flip=flip)
    if kind == "faehre":
        return draw_ferry(c, cx, cy, length, flip=flip)
    if kind == "rakete":
        return draw_rocket_icon(c, cx, cy, length)
    if kind == "uboot":
        return draw_sub_icon(c, cx, cy, length)
    if kind == "reisebus":
        return draw_coach_icon(c, cx, cy, length, flip=flip)
    if kind == "schiff":
        wy = cy + 0.12 * length
        draw_cruise_ship(c, cx, wy, length, flip=flip)
        pts = [(cx + (x / 20 * 1.16 - 0.58) * length, wy + (0.01 + 0.012 * math.sin(x * 1.9)) * length) for x in range(21)]
        c.create_polygon([v for p in pts + [(cx + 0.58 * length, wy + 0.06 * length), (cx - 0.58 * length, wy + 0.06 * length)]
                          for v in p], fill="#4FA3D9", outline="")
        c.create_line([v for p in pts for v in p], fill="#BFE2F7", width=max(1, length / 110))
        return
    body, accent = MODE[kind][3]
    if kind == "bbus":
        kind = "bus"            # gleiche Bauform wie der Berliner Bus, nur andere Farben
    mx = -1 if flip else 1

    def T(pts):
        out = []
        for x, y in pts:
            out += [cx + mx * x * length, cy + y * length]
        return out

    def poly(pts, **kw):
        c.create_polygon(T(pts), **kw)

    outline = darker(body, 0.55)
    lw = max(1, length / 90)
    h = {"bus": 0.34, "regio": 0.40}.get(kind, 0.30)
    top, bottom = -h / 2, h / 2 - 0.04
    wheel_r = 0.045 if kind != "bus" else 0.06

    # Stromabnehmer der Straßenbahn
    if kind == "tram":
        c.create_line(T([(-0.05, top), (0.05, top - 0.09), (-0.03, top - 0.12), (0.12, top - 0.12)]),
                      fill="#555555", width=max(1, length / 60))
    # Räder
    wheels = (-0.32, -0.22, 0.22, 0.32) if kind != "bus" else (-0.3, 0.3)
    for wx in wheels:
        poly(circle_points(wx, bottom, wheel_r, 12), fill="#333333", outline="")
    # Wagenkasten (der ICE hat vorne eine spitze Nase)
    if kind == "ice":
        poly([(-0.46, top), (0.2, top), (0.38, top + 0.04), (0.5, bottom - 0.07), (0.5, bottom - 0.02),
              (0.47, bottom), (-0.46, bottom), (-0.5, bottom - 0.04), (-0.5, top + 0.04)],
             fill=body, outline="#9AA0A6", width=lw)
    else:
        poly(round_rect_points(-0.5, top, 0.5, bottom, 0.05 if kind == "bus" else 0.09),
             fill=body, outline=outline, width=lw)
    # Zierstreifen
    if kind == "sbahn":
        poly([(-0.49, top + 0.005), (0.47, top + 0.005), (0.49, top + 0.06), (-0.49, top + 0.06)], fill=accent, outline="")
    else:
        poly([(-0.49, bottom - 0.05), (0.49, bottom - 0.05), (0.48, bottom - 0.02), (-0.48, bottom - 0.02)],
             fill=accent, outline="")
    # Fenster (der Regionalzug ist ein Doppelstockwagen: zwei Fensterreihen)
    win = "#CFE8FF"
    wy1, wy2 = top + 0.07, top + 0.07 + (0.10 if kind != "bus" else 0.12)
    xs = [-0.42, -0.27, -0.12, 0.03, 0.18] if kind != "bus" else [-0.44, -0.29, -0.14, 0.01, 0.16]
    if kind == "ice":
        xs = [-0.44, -0.3, -0.16, 0.06]
    rows = [(wy1, wy2)]
    if kind == "regio":
        wy1, wy2 = top + 0.05, top + 0.13
        rows = [(wy1, wy2), (top + 0.18, top + 0.26)]
    for ry1, ry2 in rows:
        for wx in xs:
            poly(round_rect_points(wx, ry1, wx + 0.11, ry2, 0.015), fill=win, outline=outline, width=lw / 2)
    # Frontscheibe
    if kind == "ice":
        poly([(0.26, wy1), (0.36, wy1 + 0.01), (0.44, wy2 + 0.01), (0.3, wy2 + 0.01)], fill="#2B3440", outline="")
    else:
        poly(round_rect_points(0.33, wy1, 0.47, wy2 + 0.03, 0.03), fill=win, outline=outline, width=lw / 2)
    # Tür
    door = (-0.06, 0.04) if kind != "bus" else (0.29, 0.36)
    poly([(door[0], wy1), (door[1], wy1), (door[1], bottom - 0.055), (door[0], bottom - 0.055)],
         fill=darker(body, 0.85), outline="#9AA0A6" if kind == "ice" else outline, width=lw / 2)
    # Scheinwerfer
    poly(circle_points(0.47, bottom - 0.07, 0.018, 10), fill="#FFF6B0", outline="")


def draw_ferry(c, cx, cy, length, flip=False):
    """Fähre in Seitenansicht, im Wasser: gelber Rumpf, weißer Aufbau, Steuerhaus vorn (rechts)."""
    hull, cabin = MODE["faehre"][3]
    mx = -1 if flip else 1

    def T(pts):
        out = []
        for x, y in pts:
            out += [cx + mx * x * length, cy + y * length]
        return out

    def poly(pts, **kw):
        c.create_polygon(T(pts), **kw)

    lw = max(1, length / 90)
    grey = "#7A808A"
    # Fahnenmast mit blauer Fahne
    c.create_line(T([(-0.3, -0.2), (-0.3, -0.37)]), fill="#555555", width=max(1, length / 80))
    poly([(-0.3, -0.37), (-0.2, -0.345), (-0.3, -0.32)], fill=MODE["faehre"][2], outline="")
    # Aufbau mit Fensterreihe und Tür
    poly(round_rect_points(-0.38, -0.2, 0.24, -0.02, 0.03), fill=cabin, outline=grey, width=lw)
    for wx in (-0.34, -0.23, -0.12, -0.01):
        poly(round_rect_points(wx, -0.17, wx + 0.085, -0.09, 0.012), fill="#CFE8FF", outline=grey, width=lw / 2)
    poly([(0.1, -0.17), (0.16, -0.17), (0.16, -0.03), (0.1, -0.03)], fill="#E3E6EA", outline=grey, width=lw / 2)
    # Rettungsring
    poly(circle_points(0.2, -0.1, 0.026, 12), fill="#E8483B", outline="")
    poly(circle_points(0.2, -0.1, 0.012, 10), fill=cabin, outline="")
    # Steuerhaus mit großer Scheibe nach vorn
    poly(round_rect_points(0.02, -0.3, 0.22, -0.2, 0.02), fill=cabin, outline=grey, width=lw)
    poly([(0.06, -0.28), (0.2, -0.28), (0.21, -0.22), (0.06, -0.22)], fill="#2B3440", outline="")
    # Reling auf dem Vordeck
    c.create_line(T([(0.24, -0.06), (0.44, -0.06)]), fill=grey, width=max(1, length / 120))
    for rx in (0.29, 0.34, 0.39, 0.44):
        c.create_line(T([(rx, -0.06), (rx, -0.02)]), fill=grey, width=max(1, length / 160))
    # Rumpf mit blauem Streifen, der Bug zeigt nach vorn
    poly([(-0.48, -0.02), (0.5, -0.02), (0.43, 0.11), (-0.44, 0.11)], fill=hull, outline=darker(hull, 0.6), width=lw)
    poly([(-0.475, 0.015), (0.485, 0.015), (0.475, 0.04), (-0.465, 0.04)], fill=MODE["faehre"][2], outline="")
    # Wasser mit kleinen Wellen
    pts = [(x / 20 * 1.16 - 0.58, 0.085 + 0.012 * math.sin(x * 1.9)) for x in range(21)]
    poly(pts + [(0.58, 0.15), (-0.58, 0.15)], fill="#4FA3D9", outline="")
    c.create_line(T(pts), fill="#BFE2F7", width=max(1, length / 110))


def draw_mode_sign(c, app, kind, cx, cy, size):
    """Das bekannte Berliner Zeichen: grünes S, blaues U, Schilder für Tram und Bus."""
    color = MODE[kind][2]
    r = size / 2
    if kind == "sbahn":
        c.create_oval(cx - r, cy - r, cx + r, cy + r, fill=color, outline="")
        c.create_text(cx, cy, text="S", fill="white", font=app.font(size / app.s * 0.62, "bold"))
    elif kind == "ubahn":
        round_rect(c, cx - r, cy - r, cx + r, cy + r, size * 0.08, fill=color, outline="")
        c.create_text(cx, cy, text="U", fill="white", font=app.font(size / app.s * 0.62, "bold"))
    elif kind == "ice":
        round_rect(c, cx - r, cy - r, cx + r, cy + r, size * 0.22, fill=color, outline="")
        c.create_text(cx, cy, text="ICE", fill="white", font=app.font(size / app.s * 0.36, "bold"))
    elif kind == "flug":
        round_rect(c, cx - r, cy - r, cx + r, cy + r, size * 0.22, fill=color, outline="")
        c.create_polygon(plane_top_points(cx, cy, size * 0.78, math.pi / 4), fill="white", outline="")
    elif kind == "bbus":
        # rotes Schild mit „Bus“ und darunter „BB“ für Brandenburg
        round_rect(c, cx - r, cy - r, cx + r, cy + r, size * 0.22, fill=color, outline="")
        c.create_text(cx, cy - r * 0.22, text="Bus", fill="white", font=app.font(size / app.s * 0.34, "bold"))
        round_rect(c, cx - r * 0.62, cy + r * 0.22, cx + r * 0.62, cy + r * 0.72, size * 0.06, fill="white", outline="")
        c.create_text(cx, cy + r * 0.47, text="BB", fill=color, font=app.font(size / app.s * 0.2, "bold"))
    elif kind == "schiff":
        round_rect(c, cx - r, cy - r, cx + r, cy + r, size * 0.22, fill=color, outline="")
        draw_anchor(c, cx, cy, r, "white", max(2, size * 0.07))
    elif kind == "reisebus":
        # Reisebus von der Seite, weiß auf Petrol, mit zwei Fensterreihen
        round_rect(c, cx - r, cy - r, cx + r, cy + r, size * 0.22, fill=color, outline="")
        round_rect(c, cx - 0.7 * r, cy - 0.5 * r, cx + 0.72 * r, cy + 0.36 * r, size * 0.06, fill="white", outline="")
        c.create_rectangle(cx - 0.6 * r, cy - 0.4 * r, cx + 0.5 * r, cy - 0.2 * r, fill=color, outline="")
        c.create_rectangle(cx - 0.6 * r, cy - 0.08 * r, cx + 0.2 * r, cy + 0.1 * r, fill=color, outline="")
        c.create_rectangle(cx + 0.55 * r, cy - 0.4 * r, cx + 0.68 * r, cy + 0.1 * r, fill=color, outline="")
        for wx in (-0.45, -0.25, 0.45):
            c.create_oval(cx + (wx - 0.12) * r, cy + 0.26 * r, cx + (wx + 0.12) * r, cy + 0.5 * r, fill="#2B2B2B", outline="white",
                          width=max(1, size * 0.02))
    elif kind == "uboot":
        # gelbes U-Boot unter Wasser mit Luftblasen
        round_rect(c, cx - r, cy - r, cx + r, cy + r, size * 0.22, fill=color, outline="")
        c.create_line(cx - r, cy - 0.45 * r, cx + r, cy - 0.45 * r, fill="#5FB4DA", width=max(1, size * 0.03))
        for bx, by, br in ((0.42, -0.28, 0.06), (0.52, -0.5, 0.045), (0.38, -0.7, 0.035)):
            c.create_oval(cx + (bx - br) * r, cy + (by - br) * r, cx + (bx + br) * r, cy + (by + br) * r, fill="", outline="white",
                          width=max(1, size * 0.015))
        draw_sub(c, cx - 0.05 * r, cy + 0.2 * r, 1.55 * r, crew=False)
    elif kind == "rakete":
        # weiße Rakete mit Flamme, schräg nach oben, und ein paar Sterne
        round_rect(c, cx - r, cy - r, cx + r, cy + r, size * 0.22, fill=color, outline="")
        for sx, sy, sr in ((-0.55, -0.5, 0.06), (0.5, 0.45, 0.05), (-0.5, 0.35, 0.04), (0.2, -0.65, 0.04)):
            c.create_oval(cx + (sx - sr) * r, cy + (sy - sr) * r, cx + (sx + sr) * r, cy + (sy + sr) * r, fill="#FFE27A", outline="")
        F = Frame(cx - 0.32 * r, cy + 0.32 * r, r / 60, 45)
        P = lambda pts: [v for p in F.pts(pts) for v in p]
        c.create_polygon(P([(-4, -3), (4, -3), (0, -26)]), fill="#FFB52E", outline="")
        c.create_polygon(P([(-6, 0), (6, 0), (6, 52), (nose_r(40) * 1.3, 62), (0, 72), (-nose_r(40) * 1.3, 62), (-6, 52)]),
                         fill="white", outline="")
        c.create_polygon(P([(-6, 2), (-13, 4), (-13, 16), (-6, 18)]), fill="white", outline="")
        c.create_polygon(P([(6, 2), (13, 4), (13, 16), (6, 18)]), fill="white", outline="")
    elif kind == "faehre":
        # weißes Schiff auf blauen Wellen
        round_rect(c, cx - r, cy - r, cx + r, cy + r, size * 0.22, fill=color, outline="")
        P = lambda pts: [v for x, y in pts for v in (cx + x * r, cy + y * r)]
        c.create_polygon(P([(-0.12, -0.62), (0.18, -0.62), (0.18, -0.38), (-0.12, -0.38)]), fill="white", outline="")
        c.create_polygon(P([(-0.42, -0.4), (0.3, -0.4), (0.3, -0.12), (-0.42, -0.12)]), fill="white", outline="")
        c.create_polygon(P([(-0.66, -0.08), (0.7, -0.08), (0.5, 0.26), (-0.56, 0.26)]), fill="white", outline="")
        for wy in (0.42, 0.62):
            c.create_line(P([(x / 12 * 1.3 - 0.65, wy + 0.07 * math.sin(x * 1.6)) for x in range(13)]), fill="white",
                          width=max(1, size * 0.045), smooth=True)
    elif kind == "regio":
        # wie die roten Zugschilder der Bahn: „RE“ in Rot auf Weiß
        round_rect(c, cx - r, cy - r, cx + r, cy + r, size * 0.22, fill=color, outline="")
        round_rect(c, cx - r * 0.8, cy - r * 0.55, cx + r * 0.8, cy + r * 0.55, size * 0.1, fill="white", outline="")
        c.create_text(cx, cy, text="RE", fill="#D7001D", font=app.font(size / app.s * 0.42, "bold"))
    else:
        round_rect(c, cx - r, cy - r, cx + r, cy + r, size * 0.22, fill=color, outline="")
        text = "Tram" if kind == "tram" else "Bus"
        c.create_text(cx, cy, text=text, fill="white", font=app.font(size / app.s * (0.3 if kind == "tram" else 0.36), "bold"))


def draw_badge(c, x, y, name, color, kind, h, font, border=0):
    """Linienschild wie an der Haltestelle. Gibt die Breite zurück."""
    w = max(h * 1.6, font.measure(name) + h * 0.6)
    r = {"sbahn": h / 2, "tram": h / 2, "bus": h * 0.3, "faehre": h * 0.3, "schiff": h * 0.3, "bbus": h * 0.3}.get(kind, h * 0.12)
    if border:
        round_rect(c, x - border, y - h / 2 - border, x + w + border, y + h / 2 + border, r + border,
                   fill="white", outline="")
    if kind == "regio":
        # Regionalzüge: rote Schrift auf Weiß mit rotem Rand, wie an den Bahnhöfen
        round_rect(c, x, y - h / 2, x + w, y + h / 2, r, fill="white", outline=color, width=max(1, h * 0.08))
        c.create_text(x + w / 2, y, text=name, fill=color, font=font)
        return w
    round_rect(c, x, y - h / 2, x + w, y + h / 2, r, fill=color, outline="")
    c.create_text(x + w / 2, y, text=name, fill=text_color_for(color), font=font)
    return w


def clock_text(seconds):
    """Sekunden als Uhrzeit-Countdown, z. B. 83 → „1:23“."""
    m, sec = divmod(max(0, int(math.ceil(seconds))), 60)
    return f"{m}:{sec:02d}"


def minutes_text(minutes):
    return "< 1 Min." if minutes < 1 else f"{minutes} Min."


def fit_text(font, text, width):
    if font.measure(text) <= width:
        return text
    while text and font.measure(text + "…") > width:
        text = text[:-1]
    return text + "…"


def wrap_text(font, text, width, max_lines=3):
    words, lines, cur = text.split(), [], ""
    for word in words:
        test = (cur + " " + word).strip()
        if font.measure(test) <= width or not cur:
            cur = test
        else:
            lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)
    if len(lines) > max_lines:
        lines = lines[:max_lines - 1] + [fit_text(font, " ".join(lines[max_lines - 1:]), width)]
    return [fit_text(font, line, width) for line in lines]


# --------------------------------------------------------------------------
# Töne und Ansagen
# --------------------------------------------------------------------------

ABBREVIATIONS = [
    (r"str\.", "straße"), (r"Str\.", "Straße"), (r"\bPl\.", "Platz"), (r"\bBhf\.?", "Bahnhof"),
    (r"\bHbf\.?", "Hauptbahnhof"), (r"\bAlt-", "Alt "), (r"\bS\+U\s+", ""), (r"^[SU]\s+", ""),
    (r"/", ", "),
]


def spoken_name(name):
    """Macht aus "S+U Hermannstr." etwas, das die Sprachausgabe gut vorlesen kann: "Hermannstraße"."""
    for pattern, repl in ABBREVIATIONS:
        name = re.sub(pattern, repl, name)
    return name.strip()


def spoken_line(name):
    """ "S85" -> "S 85", damit die Nummer als Zahl gesprochen wird."""
    name = name.replace("ICE", "I-C-E")
    return re.sub(r"^([A-Z]+)(\d)", r"\1 \2", name)


class SoundPlayer:
    """Spielt WAV-Dateien ohne Zusatzpakete ab (afplay / winsound / paplay / aplay)."""

    def __init__(self):
        self.proc = None
        self.command = None
        if sys.platform == "darwin":
            self.command = ["afplay"]
        elif sys.platform != "win32":
            for cmd in (["paplay"], ["aplay", "-q"], ["pw-play"]):
                if shutil.which(cmd[0]):
                    self.command = cmd
                    break

    def play(self, path, speech=None):
        """Spielt ``path``; auf dem Mac wird ``speech`` vorher gesprochen (falls deutsche Stimme vorhanden)."""
        self.stop()
        if not path.exists():
            return
        if sys.platform == "win32":
            import winsound
            winsound.PlaySound(str(path), winsound.SND_FILENAME | winsound.SND_ASYNC)
            return
        if not self.command:
            return
        args = self.command + [str(path)]
        if speech and sys.platform == "darwin" and shutil.which("say"):
            # erst die Ansage, dann der Warnton – als eigene Prozessgruppe, damit "stop" beides beendet
            args = ["/bin/sh", "-c", 'say -v Anna "$1" 2>/dev/null; exec afplay "$0"', str(path), speech]
        try:
            self.proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                         start_new_session=True)
        except OSError:
            self.proc = None

    def speak(self, text):
        """Liest ``text`` mit der deutschen Systemstimme vor (macOS, Windows, Linux mit espeak)."""
        self.stop()
        env = None
        if sys.platform == "darwin":
            # Stimme "Anna" ist Deutsch; fehlt sie, nimmt "say" die Standardstimme
            args = ["/bin/sh", "-c", 'say -v Anna "$0" 2>/dev/null || say "$0"', text]
        elif sys.platform == "win32":
            env = dict(os.environ, ANSAGE=text)
            args = ["powershell", "-NoProfile", "-Command",
                    "Add-Type -AssemblyName System.Speech; "
                    "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
                    "$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'de*' } "
                    "| Select-Object -First 1; if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }; "
                    "$s.Speak($env:ANSAGE)"]
        else:
            for cmd in (["espeak-ng", "-v", "de"], ["espeak", "-v", "de"], ["spd-say", "-w", "-l", "de"]):
                if shutil.which(cmd[0]):
                    args = cmd + [text]
                    break
            else:
                return
        try:
            self.proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env,
                                         start_new_session=sys.platform != "win32")
        except OSError:
            self.proc = None

    def stop(self):
        if sys.platform == "win32" and self.proc and self.proc.poll() is None:
            self.proc.terminate()
            self.proc = None
        if self.proc and self.proc.poll() is None:
            try:
                os.killpg(self.proc.pid, signal.SIGTERM)
            except OSError:
                pass
        self.proc = None


# --------------------------------------------------------------------------
# Umsteigen
# --------------------------------------------------------------------------

MODE_ORDER = ["sbahn", "ubahn", "regio", "ice", "flug", "schiff", "tram", "bus", "bbus", "faehre"]     # Reihenfolge beim Umsteigen
# Bei „Umsteigen getrennt“ sieht man nur Umstiege innerhalb der eigenen Gruppe.
# Die Fähre gehört zu beiden: Man kommt mit der S-Bahn (z. B. Wannsee) genauso hin wie mit Bus und Tram.
# Der Bus in Brandenburg gehört auch zu beiden: Am Bahnhof in Brandenburg steigt man vom Regionalzug in den Bus.
MODE_GROUPS = [("sbahn", "ubahn", "regio", "ice", "flug", "schiff", "faehre", "bbus"), ("tram", "bus", "faehre", "bbus")]
NEAR_M = 200          # Haltestellen in diesem Umkreis gehören zusammen
SAME_NAME_M = 400     # gleichnamige Stationen (z. B. "S+U" und "U Alexanderplatz") auch etwas weiter


def base_name(name):
    """ "S+U Alexanderplatz/Memhardstr." -> "Alexanderplatz" """
    return re.sub(r"^(S\+U|S|U)\s+", "", name).split("/")[0].strip().lower()


def distance_m(a, b):
    lat = math.radians((a[0] + b[0]) / 2)
    return math.hypot((a[1] - b[1]) * math.cos(lat) * 111320, (a[0] - b[0]) * 110540)


class Transfers:
    """Findet alle Linien, in die man an einer Haltestelle umsteigen kann.

    Bus- und Tramhaltestellen haben oft eigene Nummern („S+U Alexanderplatz/Dircksenstr.“),
    deshalb zählen auch Haltestellen in der Nähe und gleichnamige Bahnhöfe dazu.
    """

    def __init__(self, data):
        self.data = data
        self.coords = data.get("coords", {})
        self.cache = {}
        # Station -> [(Verkehrsmittel, Linien-Nr., Richtung, Position)]
        self.served = {}
        for kind in MODE_ORDER:
            for li, line in enumerate(data["lines"][kind]):
                for d, stops in enumerate(line["directions"]):
                    for i, key in enumerate(stops):
                        self.served.setdefault(key, []).append((kind, li, d, i))

    def nearby(self, key):
        """Haltestellen, die zur selben Umsteigestelle gehören, mit Entfernung."""
        here = self.coords.get(key)
        if not here:
            return [(0.0, key)]
        name = base_name(self.data["stations"][key])
        result = []
        for other, pos in self.coords.items():
            d = distance_m(here, pos)
            if d <= NEAR_M or (d <= SAME_NAME_M and base_name(self.data["stations"][other]) == name):
                result.append((d, other))
        return result

    def options(self, key, exclude=None, kinds=None):
        """Umsteigemöglichkeiten an ``key`` (ohne die Linie ``exclude`` = (Verkehrsmittel, Nr.)).

        ``kinds``: nur diese Verkehrsmittel (None = alle).

        Pro Linie wird die nächste Haltestelle genommen und die Richtung, in der man von dort noch
        am längsten weiterfahren kann.
        """
        if key not in self.cache:
            best = {}
            for dist, other in self.nearby(key):
                for kind, li, d, i in self.served.get(other, []):
                    stops = self.data["lines"][kind][li]["directions"][d]
                    ahead = len(stops) - 1 - i
                    # nächste Haltestelle zuerst, dann die Richtung mit der längeren Fahrt
                    rank = (round(dist / 100), ahead == 0, -ahead, dist)
                    if (kind, li) not in best or rank < best[(kind, li)][0]:
                        best[(kind, li)] = (rank, d, i, other)
            opts = []
            for (kind, li), (_, d, i, other) in best.items():
                line = self.data["lines"][kind][li]
                opts.append({"kind": kind, "index": li, "name": line["name"], "color": line["color"],
                             "direction": d, "stop": i, "key": other})
            opts.sort(key=lambda o: (MODE_ORDER.index(o["kind"]), o["index"]))
            self.cache[key] = opts
        return [o for o in self.cache[key]
                if (o["kind"], o["index"]) != exclude and (kinds is None or o["kind"] in kinds)]


# --------------------------------------------------------------------------
# Netzplan (Minikarte)
# --------------------------------------------------------------------------

def clip_polyline(pts, x1, y1, x2, y2):
    """Schneidet eine Linie (Liste von (x, y)) auf ein Rechteck zu. Liefert sichtbare Teilstücke."""
    pieces, cur = [], []
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        # Liang-Barsky
        t0, t1, dx, dy = 0.0, 1.0, bx - ax, by - ay
        ok = True
        for p, q in ((-dx, ax - x1), (dx, x2 - ax), (-dy, ay - y1), (dy, y2 - ay)):
            if p == 0:
                if q < 0:
                    ok = False
                    break
            else:
                t = q / p
                if p < 0:
                    t0 = max(t0, t)
                else:
                    t1 = min(t1, t)
        if not ok or t0 > t1:
            if len(cur) >= 4:
                pieces.append(cur)
            cur = []
            continue
        sx, sy, ex, ey = ax + t0 * dx, ay + t0 * dy, ax + t1 * dx, ay + t1 * dy
        if cur and t0 == 0.0:
            cur += [ex, ey]
        else:
            if len(cur) >= 4:
                pieces.append(cur)
            cur = [sx, sy, ex, ey]
        if t1 < 1.0:
            pieces.append(cur)
            cur = []
    if len(cur) >= 4:
        pieces.append(cur)
    return pieces


def tint(color, f):
    """Mischt ``color`` mit Weiß (f = 0 → Farbe, f = 1 → weiß)."""
    r, g, b = (int(color[i:i + 2], 16) for i in (1, 3, 5))
    return "#%02X%02X%02X" % tuple(int(v + (255 - v) * f) for v in (r, g, b))


class NetworkMap:
    """Netzplan eines Verkehrsmittels, gezeichnet aus den Koordinaten der Haltestellen."""

    def __init__(self, data, kind):
        self.data = data
        self.kind = kind
        coords = data.get("coords", {})
        self.lines = []
        for line in data["lines"][kind]:
            pts = [coords[k] for k in line["directions"][0] if k in coords]
            if len(pts) >= 2:
                self.lines.append((line["name"], line["color"], pts))
        self.planned = {line["name"] for line in data["lines"][kind] if not_running(line)}
        # Ringbahn als Orientierung („innerhalb/außerhalb des Rings“)
        self.ring = []
        if kind != "sbahn":
            for line in data["lines"]["sbahn"]:
                if line["name"] == "S41":
                    self.ring = [coords[k] for k in line["directions"][0] if k in coords]
        # Die wenigen Fähren liegen weit auseinander: als Orientierung das S-Bahn-Netz dazu
        self.context = []
        if kind == "faehre":
            for line in data["lines"]["sbahn"]:
                pts = [coords[k] for k in line["directions"][0] if k in coords]
                if len(pts) >= 2:
                    self.context.append(pts)
        all_pts = [p for _, _, pts in self.lines for p in pts] or [[52.52, 13.40]]
        self.lat0 = sum(p[0] for p in all_pts) / len(all_pts)
        xs = [self._x(p) for p in all_pts]
        ys = [self._y(p) for p in all_pts]
        self.bounds = (min(xs), min(ys), max(xs), max(ys))
        self.cache = (None, None)   # (Schlüssel, fertig zugeschnittene Linien)

    def _x(self, p):
        return p[1] * math.cos(math.radians(self.lat0))

    def _y(self, p):
        return -p[0]

    def zoom_bounds(self, path):
        """Ausschnitt um die gefahrene Linie (für das riesige Busnetz), mindestens ca. 8 km breit."""
        xs = [self._x(p) for p in path]
        ys = [self._y(p) for p in path]
        cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
        half_w = max((max(xs) - min(xs)) * 0.7, 0.055)
        half_h = max((max(ys) - min(ys)) * 0.7, 0.035)
        return (cx - half_w, cy - half_h, cx + half_w, cy + half_h)

    def fit(self, x1, y1, x2, y2, bounds=None):
        """Rechnet Koordinaten in den Kasten um (seitenrichtig, mittig)."""
        bx1, by1, bx2, by2 = bounds or self.bounds
        scale = min((x2 - x1) / max(1e-9, bx2 - bx1), (y2 - y1) / max(1e-9, by2 - by1))
        ox = x1 + ((x2 - x1) - (bx2 - bx1) * scale) / 2
        oy = y1 + ((y2 - y1) - (by2 - by1) * scale) / 2
        return lambda p: (ox + (self._x(p) - bx1) * scale, oy + (self._y(p) - by1) * scale)

    def draw(self, c, x1, y1, x2, y2, s, line_name, path, pos, kind_label, font):
        """Zeichnet die Karte; ``path`` = Koordinaten der gefahrenen Richtung, ``pos`` = Position darauf."""
        round_rect(c, x1, y1, x2, y2, 16 * s, fill="#F6F1E4", outline="")
        pad = 14 * s
        many = len(self.lines) > 30
        # Beim Bus (riesiges Netz) und Regionalzug (bis an die Ostsee) wäre Berlin winzig, bei der Fähre
        # (kurze Überfahrten am Stadtrand) die Linie: heranzoomen
        zoom = many or self.kind in ("regio", "faehre")
        bounds = self.zoom_bounds(path) if zoom and len(path) >= 2 else None
        P = self.fit(x1 + pad, y1 + pad + 16 * s, x2 - pad, y2 - pad, bounds)
        cx1, cy1, cx2, cy2 = x1 + 4 * s, y1 + 4 * s, x2 - 4 * s, y2 - 4 * s

        # Das Netz ändert sich beim Fahren nicht – nur einmal umrechnen und zuschneiden
        key = (x1, y1, x2, y2, s, line_name, len(path), path[0] if path else None)
        if self.cache[0] != key:
            items = []

            def polyline(pts, **kw):
                for piece in clip_polyline([P(p) for p in pts], cx1, cy1, cx2, cy2):
                    items.append((piece, kw))

            for pts in self.context:
                polyline(pts, fill="#E2DACA", width=max(1, 2.5 * s))
            if len(self.ring) >= 2:
                polyline(self.ring, fill="#DDD5C2", width=max(2, 5 * s))
            for name, color, pts in self.lines:
                if name != line_name:
                    dash = {"dash": (max(2, round(5 * s)), max(2, round(4 * s)))} if name in self.planned else {}
                    polyline(pts, fill=tint(color, 0.7 if many else 0.55), width=max(1, (1.5 if many else 2.5) * s),
                             **dash)
            if len(path) >= 2:
                col = next((col for name, col, _ in self.lines if name == line_name), "#333333")
                polyline(path, fill=readable(col), width=max(3, 5 * s), capstyle="round", joinstyle="round")
            self.cache = (key, items)
        for piece, kw in self.cache[1]:
            c.create_line(piece, **kw)
        col = readable(next((col for name, col, _ in self.lines if name == line_name), "#333333"))
        if len(path) >= 2:
            for end in (path[0], path[-1]):
                ex, ey = P(end)
                if not (cx1 <= ex <= cx2 and cy1 <= ey <= cy2):
                    continue
                r = 4 * s
                c.create_oval(ex - r, ey - r, ex + r, ey + r, fill="white", outline=col, width=max(1, 2 * s))
        # aktuelle Position, zwischen zwei Stationen weich verschoben
        if path:
            i = max(0, min(len(path) - 1, int(math.floor(pos))))
            j = min(len(path) - 1, i + 1)
            f = pos - i
            ax, ay = P(path[i])
            bx, by = P(path[j])
            px, py = ax + (bx - ax) * f, ay + (by - ay) * f
            r = 11 * s
            c.create_oval(px - r, py - r, px + r, py + r, fill="", outline="#E8483B", width=max(1, 2 * s))
            r = 6 * s
            c.create_oval(px - r, py - r, px + r, py + r, fill="#E8483B", outline="white", width=max(1, 2 * s))
        c.create_text(x1 + 12 * s, y1 + 14 * s, text="NETZPLAN " + kind_label.upper(), anchor="w", font=font,
                      fill="#8A8170")


# --------------------------------------------------------------------------
# Bildschirme
# --------------------------------------------------------------------------

class Screen:
    def __init__(self, app):
        self.app = app

    def draw(self, c, w, h):
        pass

    def key(self, keysym, char):
        pass

    def wheel(self, delta):
        pass

    def motion(self, x, y):
        pass

    def tick(self):
        """Ein Animationsschritt; True, solange weiter animiert werden soll."""
        return False


def checkbox(app, c, x, cy, label, on, callback):
    """Ankreuzfeld mit Beschriftung; ganze Zeile anklickbar."""
    s = app.s
    box = 22 * s
    round_rect(c, x, cy - box / 2, x + box, cy + box / 2, 5 * s, fill="#2F855A" if on else "white",
               outline="#2F855A" if on else MUTED, width=2 * s)
    if on:
        c.create_line(x + box * 0.22, cy, x + box * 0.43, cy + box * 0.22, x + box * 0.8, cy - box * 0.25,
                      fill="white", width=3 * s, capstyle="round", joinstyle="round")
    font = app.font(15)
    c.create_text(x + box + 10 * s, cy, text=label, anchor="w", font=font, fill=TEXT)
    app.hit(x - 6 * s, cy - box * 0.6, x + box + 16 * s + font.measure(label), cy + box * 0.6, callback)


def draw_house(c, cx, cy, size, color):
    """Kleines Haus-Symbol für den Startbahnhof."""
    h = size / 2
    c.create_polygon(cx - h, cy - h * 0.1, cx, cy - h, cx + h, cy - h * 0.1, fill=color, outline="")
    c.create_rectangle(cx - h * 0.7, cy - h * 0.15, cx + h * 0.7, cy + h * 0.8, fill=color, outline="")
    c.create_rectangle(cx - h * 0.18, cy + h * 0.25, cx + h * 0.18, cy + h * 0.8, fill="white", outline="")


class HomeScreen(Screen):
    START = len(MODES)      # Auswahl-Nummer des Start-Knopfs unter den Kacheln
    SEARCH = len(MODES) + 1  # … und des Such-Knopfs daneben
    ROUTE = len(MODES) + 2   # … und von „Fahrt nach …“ dazwischen
    HOMEWARD = len(MODES) + 3  # … und von „Nach Hause von …“ daneben

    def __init__(self, app, selected=0):
        super().__init__(app)
        app.journey = None              # zurück im Hauptmenü: eine geplante Fahrt ist vorbei
        self.selected = selected
        self.last_tile = selected if selected < self.START else 0
        self.tiles = []
        self.start_box = None
        self.search_box = None
        self.route_box = None
        self.homeward_box = None
        self.cols = 4

    def draw(self, c, w, h):
        app, s = self.app, self.app.s
        c.create_text(w / 2, 70 * s, text="Womit möchtest du fahren?", font=app.font(46, "bold"), fill=TEXT)
        c.create_text(w / 2, 125 * s, text="Wähle mit den Pfeiltasten und drücke Enter – oder klicke einfach!",
                      font=app.font(20), fill=MUTED)
        # Hilfe-Knopf oben rechts: Tastenbelegung
        hr, hx, hy = 30 * s, w - 52 * s, 52 * s
        c.create_oval(hx - hr + 3 * s, hy - hr + 5 * s, hx + hr + 3 * s, hy + hr + 5 * s, fill=SHADOW, outline="")
        c.create_oval(hx - hr, hy - hr, hx + hr, hy + hr, fill=CARD, outline=HELP_COLOR, width=3 * s)
        c.create_text(hx, hy, text="?", font=app.font(30, "bold"), fill=HELP_COLOR)
        c.create_text(hx, hy + hr + 14 * s, text="Tasten", font=app.font(13, "bold"), fill=HELP_COLOR)
        app.hit(hx - hr, hy - hr, hx + hr, hy + hr + 24 * s, self.help)

        n = len(MODES)
        cols = n if w > h * 1.25 and n <= 6 else math.ceil(n / 2)
        rows = math.ceil(n / cols)
        gap = 30 * s
        area_top = 165 * s
        area_bottom = h - 180 * s       # darunter: Start-Knopf und Ankreuzfelder
        tile_w = min((w - gap * (cols + 1)) / cols, (area_bottom - area_top - gap * (rows - 1)) / rows * 0.95)
        tile_h = tile_w * 1.05
        total_h = rows * tile_h + (rows - 1) * gap
        y0 = area_top + max(0, (area_bottom - area_top - total_h) / 2)

        self.tiles = []
        for i, (kind, label, color, _) in enumerate(MODES):
            col, row = i % cols, i // cols
            in_row = min(cols, n - row * cols)          # letzte Reihe mittig
            x1 = (w - (in_row * tile_w + (in_row - 1) * gap)) / 2 + col * (tile_w + gap)
            y1 = y0 + row * (tile_h + gap)
            x2, y2 = x1 + tile_w, y1 + tile_h
            sel = i == self.selected
            if sel:
                x1 -= 8 * s; y1 -= 8 * s; x2 += 8 * s; y2 += 8 * s
            round_rect(c, x1 + 6 * s, y1 + 8 * s, x2 + 6 * s, y2 + 8 * s, 30 * s, fill=SHADOW, outline="")
            round_rect(c, x1, y1, x2, y2, 30 * s, fill=CARD, outline=color if sel else "#EEE6D2",
                       width=10 * s if sel else 3 * s)
            tw = x2 - x1
            sign = tw * 0.42
            draw_mode_sign(c, app, kind, (x1 + x2) / 2, y1 + tw * 0.29, sign)
            draw_vehicle(c, kind, (x1 + x2) / 2, y1 + tw * 0.70, tw * 0.75)
            label_font = app.font(int(tw / s * 0.12), "bold")
            if label_font.measure(label) > tw * 0.9:
                label_font = app.font(int(tw / s * 0.12 * tw * 0.9 / label_font.measure(label)), "bold")
            c.create_text((x1 + x2) / 2, y2 - tw * 0.13, text=label, fill=color, font=label_font)
            self.tiles.append((x1, y1, x2, y2))
            app.hit(x1, y1, x2, y2, lambda i=i: self.open(i))
        self.cols = cols

        # Start-Knopf: direkt am Startbahnhof losfahren
        home = app.home_station()
        sel = self.selected == self.START
        total = min(w - 60 * s, 1200 * s)
        sw, sgap = min(190 * s, total * 0.16), 16 * s
        rw = min(255 * s, total * 0.22)
        bw, bh = total - sw - 2 * rw - 3 * sgap, 86 * s
        bx1, by1 = (w - total) / 2, h - 165 * s
        rx1 = bx1 + bw + sgap
        hx1 = rx1 + rw + sgap
        sx1 = hx1 + rw + sgap
        if sel:
            bx1 -= 6 * s; by1 -= 6 * s; bw += 12 * s; bh += 12 * s
        bx2, by2 = bx1 + bw, by1 + bh
        green = "#2F855A"
        round_rect(c, bx1 + 5 * s, by1 + 7 * s, bx2 + 5 * s, by2 + 7 * s, 43 * s, fill=SHADOW, outline="")
        round_rect(c, bx1, by1, bx2, by2, 43 * s, fill=green if sel else CARD, outline=green,
                   width=(8 if sel else 3) * s)
        fg = "white" if sel else green
        draw_house(c, bx1 + 50 * s, (by1 + by2) / 2, 40 * s, fg)
        tx = bx1 + 90 * s
        c.create_text(tx, (by1 + by2) / 2 - 16 * s, text="Starte in", anchor="w", font=app.font(16, "bold"),
                      fill=fg)
        name_font = app.font(26, "bold")
        c.create_text(tx, (by1 + by2) / 2 + 12 * s, text=fit_text(name_font, app.data["stations"][home], bx2 - tx - 30 * s),
                      anchor="w", font=name_font, fill=TEXT if not sel else "white")
        self.start_box = (bx1, by1, bx2, by2)
        app.hit(bx1, by1, bx2, by2, self.start)

        # „Fahrt nach …“ (vom Startbahnhof zu einem Ziel) und „Nach Hause von …“ (zurück zum Startbahnhof)
        for which, x0, label, color, action in ((self.ROUTE, rx1, "Fahrt nach …", ROUTE_COLOR, self.route),
                                                (self.HOMEWARD, hx1, "Nach Hause von …", HOMEWARD_COLOR, self.homeward)):
            sel = self.selected == which
            qx1, qx2, qy1, qy2 = x0, x0 + rw, h - 165 * s, h - 165 * s + 86 * s
            if sel:
                qx1 -= 6 * s; qy1 -= 6 * s; qx2 += 6 * s; qy2 += 6 * s
            round_rect(c, qx1 + 5 * s, qy1 + 7 * s, qx2 + 5 * s, qy2 + 7 * s, 43 * s, fill=SHADOW, outline="")
            round_rect(c, qx1, qy1, qx2, qy2, 43 * s, fill=color if sel else CARD, outline=color,
                       width=(8 if sel else 3) * s)
            fg = "white" if sel else color
            if which == self.ROUTE:
                draw_route_icon(c, qx1 + 45 * s, (qy1 + qy2) / 2, 44 * s, fg)
            else:
                draw_house(c, qx1 + 45 * s, (qy1 + qy2) / 2, 38 * s, fg)
            rf, avail, cy = app.font(20, "bold"), qx2 - qx1 - 92 * s, (qy1 + qy2) / 2
            if rf.measure(label) > avail and " von " in label:            # zu lang: zweizeilig
                first, second = label.split(" von ", 1)
                c.create_text(qx1 + 76 * s, cy - 12 * s, text=fit_text(rf, first, avail), anchor="w", font=rf, fill=fg)
                c.create_text(qx1 + 76 * s, cy + 13 * s, text=fit_text(rf, "von " + second, avail), anchor="w", font=rf,
                              fill=fg)
            else:
                c.create_text(qx1 + 76 * s, cy, text=fit_text(rf, label, avail), anchor="w", font=rf, fill=fg)
            if which == self.ROUTE:
                self.route_box = (qx1, qy1, qx2, qy2)
            else:
                self.homeward_box = (qx1, qy1, qx2, qy2)
            app.hit(qx1, qy1, qx2, qy2, action)

        # Such-Knopf: Linie oder Haltestelle suchen
        sel = self.selected == self.SEARCH
        sx2, sy1, sy2 = sx1 + sw, h - 165 * s, h - 165 * s + 86 * s
        if sel:
            sx1 -= 6 * s; sy1 -= 6 * s; sx2 += 6 * s; sy2 += 6 * s
        round_rect(c, sx1 + 5 * s, sy1 + 7 * s, sx2 + 5 * s, sy2 + 7 * s, 43 * s, fill=SHADOW, outline="")
        round_rect(c, sx1, sy1, sx2, sy2, 43 * s, fill=SEARCH_COLOR if sel else CARD, outline=SEARCH_COLOR,
                   width=(8 if sel else 3) * s)
        fg = "white" if sel else SEARCH_COLOR
        draw_magnifier(c, sx1 + 45 * s, (sy1 + sy2) / 2, 40 * s, fg, max(2, 5 * s))
        sf = app.font(24, "bold")
        c.create_text(sx1 + 80 * s, (sy1 + sy2) / 2, text=fit_text(sf, "Suchen", sx2 - sx1 - 95 * s), anchor="w",
                      font=sf, fill=fg)
        self.search_box = (sx1, sy1, sx2, sy2)
        app.hit(sx1, sy1, sx2, sy2, self.search)

        # Ankreuzfelder für Eltern
        checkbox(app, c, 24 * s, h - 50 * s, "Umsteigen getrennt: S-Bahn, U-Bahn, Regio, ICE, Flugzeug, Schiff / Tram, Bus (Fähre, Bus Brandenburg bei beiden)",
                 app.separate_modes(), lambda: self.toggle("separate_modes", app.separate_modes()))
        checkbox(app, c, 24 * s, h - 22 * s, "Zeige ICE-Umstiege", app.show_ice(),
                 lambda: self.toggle("show_ice", app.show_ice()))
        checkbox(app, c, 24 * s + app.font(15).measure("Zeige ICE-Umstiege") + 80 * s, h - 22 * s,
                 "Fahrzeit wie in echt (Taste Z beim Fahren)", app.real_time(),
                 lambda: self.toggle("real_time", app.real_time()))

        c.create_text(w - 24 * s, h - 22 * s, text="Fahrplandaten: DELFI e.V. (gtfs.de), VBB – CC BY 4.0", anchor="e",
                      font=app.font(11), fill=MUTED)

    def toggle(self, setting, current):
        app = self.app
        app.settings[setting] = not current
        app.save_settings()
        app.redraw()

    def open(self, i):
        self.selected = i
        kind = MODES[i][0]
        self.app.show(RegionScreen(self.app) if kind == "bbus" else LinesScreen(self.app, kind))

    def search(self, text=""):
        self.app.show(SearchScreen(self.app, text))

    def help(self):
        """Tastenbelegung zeigen; „Zurück“ führt wieder hierher."""
        self.app.show(HelpScreen(self.app, lambda: self.app.show(self)))

    def route(self):
        """„Fahrt nach …“: Ziel suchen, dann die Verbindung ab dem Startbahnhof planen."""
        app = self.app
        app.show(SearchScreen(app, "", pick=("ziel", lambda key: app.show(RoutePlanScreen(app, app.home_station(), key)),
                                             lambda: app.show(HomeScreen(app, self.ROUTE)))))

    def homeward(self):
        """„Nach Hause von …“: Start suchen, dann die Verbindung von dort zum Startbahnhof planen."""
        app = self.app
        app.show(SearchScreen(app, "", pick=("heim", lambda key: app.show(
            RoutePlanScreen(app, key, app.home_station(), home_button=self.HOMEWARD)),
            lambda: app.show(HomeScreen(app, self.HOMEWARD)))))

    def start(self):
        """Am Startbahnhof losfahren – dieselbe Auswahl wie beim Umsteigen."""
        app = self.app
        home = app.home_station()
        options = app.transfers.options(home)
        back = lambda: app.show(HomeScreen(app, self.START))
        if len(options) == 1:
            board(app, options[0], f"Los geht's mit {options[0]['name']}!")
        elif options:
            app.show(ChangeScreen(app, f"Start in {app.data['stations'][home]}: Womit fährst du los?",
                                  options, back, "Los geht's mit {}!"))

    def reset_home(self):
        """Elterntaste im Hauptmenü: Startbahnhof auf Lichterfelde Ost zurücksetzen (mit Rückfrage)."""
        app = self.app
        if "home_station" not in app.settings:
            return

        def reset():
            app.settings.pop("home_station", None)
            app.save_settings()
            app.show(HomeScreen(app, self.START))

        app.show(ConfirmScreen(app, "Elternbereich: Startbahnhof zurücksetzen",
                               [f"Startbahnhof wieder auf „{DEFAULT_HOME}“ setzen?",
                                f"Bisher: {app.data['stations'][app.home_station()]}"],
                               "Ja, zurücksetzen", reset, lambda: app.show(self)))

    def key(self, k, char):
        n = len(MODES)
        if char == "?" or k == "F1":
            self.help()
            return
        if char and char.isalpha():
            self.search(char)                    # einfach lostippen: die Suche öffnet sich
            return
        if char and char in "1234567890"[:n]:
            self.open("1234567890".index(char))
            return
        if self.selected in (self.START, self.ROUTE, self.HOMEWARD, self.SEARCH):
            row = [self.START, self.ROUTE, self.HOMEWARD, self.SEARCH]
            i = row.index(self.selected)
            if k == "Up":
                self.selected = self.last_tile
            elif k == "Right" and i < len(row) - 1:
                self.selected = row[i + 1]
            elif k == "Left" and i > 0:
                self.selected = row[i - 1]
            elif k in KEYS_OK:
                {self.START: self.start, self.ROUTE: self.route, self.HOMEWARD: self.homeward,
                 self.SEARCH: self.search}[self.selected]()
                return
            elif k == PARENT_KEY and self.selected == self.START:
                self.reset_home()
                return
            else:
                return
        elif k == "Right":
            self.selected = (self.selected + 1) % n
        elif k == "Left":
            self.selected = (self.selected - 1) % n
        elif k == "Down":
            # aus der unteren Kachelreihe geht es zum Start-Knopf
            self.last_tile = self.selected
            below = self.selected + self.cols
            self.selected = below if below < n else self.START
        elif k == "Up":
            if self.selected - self.cols >= 0:
                self.selected -= self.cols
        elif k in KEYS_OK:
            self.open(self.selected)
            return
        elif k == PARENT_KEY:
            self.reset_home()
            return
        elif char and char in "1234567890"[:len(MODES)]:
            self.open("1234567890".index(char))
            return
        if self.selected < self.START:
            self.last_tile = self.selected
        self.app.redraw()

    def motion(self, x, y):
        boxes = list(enumerate(self.tiles)) + ([(self.START, self.start_box)] if self.start_box else []) + \
            ([(self.SEARCH, self.search_box)] if self.search_box else []) + \
            ([(self.ROUTE, self.route_box)] if self.route_box else []) + \
            ([(self.HOMEWARD, self.homeward_box)] if self.homeward_box else [])
        for i, (x1, y1, x2, y2) in boxes:
            if x1 <= x <= x2 and y1 <= y <= y2 and i != self.selected:
                self.selected = i
                if i < self.START:
                    self.last_tile = i
                self.app.redraw()


HELP_COLOR = "#6B46C1"
HOMEWARD_COLOR = "#2C7A7B"      # „Nach Hause von …“

# Tastenbelegung für die Hilfe im Hauptmenü: Abschnitt, Farbe, [(Tasten, Beschreibung)]
HELP_SECTIONS = [
    ("Hauptmenü", "#2F855A", [(["←", "→", "↑", "↓"], "Auswählen"),
                              (["Enter"], "Öffnen, losfahren"),
                              (["1", "…", "0"], "Verkehrsmittel wählen"),
                              (["A", "…", "Z"], "Suche öffnen"),
                              (["?"], "Diese Hilfe")]),
    ("Beim Fahren", "#0A7E3E", [(["↓", "→"], "Nächste Station"),
                                (["↑", "←"], "Eine Station zurück"),
                                (["T"], "Türgeräusch"),
                                (["V"], "Station ansagen"),
                                (["Ö"], "Türen auf und zu (auch O)"),
                                (["U"], "Umsteigen"),
                                (["R"], "Andere Richtung"),
                                (["F"], "Cockpit an und aus"),
                                (["G"], "Wetter wechseln (Cockpit)"),
                                (["Z"], "Fahrzeit wie in echt")]),
    ("Fahrt nach …", "#D9822B", [(["←", "→"], "Route wählen (auch 1–3)"),
                                   (["Enter"], "Los geht's!"),
                                   (["S", "Z"], "Start / Ziel ändern"),
                                   (["U"], "Am Umstieg umsteigen"),
                                   (["P"], "Neu planen")]),
    ("An der Endstation", "#7B3FA0", [(["B"], "Betriebshof, Bootshaus"),
                                      (["A"], "Abstellgleis (Bahnen)"),
                                      (["W"], "Waschanlage"),
                                      (["E"], "Linie endet hier")]),
    ("Flugzeug und Schiff", "#2B6CB0", [(["Enter"], "Abfliegen, ablegen"),
                                        (["Ö"], "Tür auf und zu"),
                                        (["T"], "Durchsage, Schiffshorn"),
                                        (["R"], "Rückflug, Reise noch einmal"),
                                        (["H"], "Hangar (Flugzeug)"),
                                        (["G"], "Wetter wechseln"),
                                        (["W"], "Im Hangar waschen")]),
    ("Rakete", "#3B2F7A", [(["Enter"], "Countdown, im All schneller"),
                           (["Ö"], "Astronauten raus und rein"),
                           (["V"], "Wissenswertes zum Ziel"),
                           (["R"], "Rückflug zur Erde"),
                           (["W"], "Putzkolonne (auf der Erde)")]),
    ("U-Boot", "#0B5E86", [(["Enter"], "Abtauchen, unterwegs schneller"),
                           (["Ö"], "Mannschaft, Taucher, Tauchroboter"),
                           (["L"], "Scheinwerfer an und aus"),
                           (["S"], "Sonar: Ping!"),
                           (["V"], "Wissenswertes zum Ziel"),
                           (["R"], "Zurück nach Kiel")]),
    ("Reisebus", "#00838F", [(["Enter"], "Losfahren, auf der Autobahn schneller"),
                             (["Ö"], "Gepäckklappe: Koffer ein- und ausladen"),
                             (["P"], "Pause an der Raststätte"),
                             (["V"], "Reiseleitung erzählt etwas"),
                             (["G"], "Wetter wechseln"),
                             (["R"], "Rückfahrt nach Berlin")]),
    ("Überall", "#5A5A5A", [(["Esc"], "Einen Schritt zurück"),
                            (["F11"], "Vollbild"),
                            (["F10"], "Eltern: Startbahnhof")]),
]


class HelpScreen(Screen):
    """Kleine Hilfe: welche Taste was macht."""

    def __init__(self, app, back):
        super().__init__(app)
        self.back = back
        self.scroll = 0.0
        self.max_scroll = 0.0

    def draw(self, c, w, h):
        app, s = self.app, self.app.s
        hh = HEADER_H * s
        gap, row_h, head_h = 20 * s, 36 * s, 52 * s
        cols = 3 if w >= 1100 * s else 2 if w >= 700 * s else 1
        cw = (w - 2 * 30 * s - (cols - 1) * gap) / cols
        heights = [20 * s + hh] * cols
        cap_font, txt_font, title_font = app.font(16, "bold"), app.font(17), app.font(20, "bold")
        for title, color, rows in HELP_SECTIONS:
            col = heights.index(min(heights))                     # in die kürzeste Spalte
            x1, y1 = 30 * s + col * (cw + gap), heights[col] - self.scroll
            y2 = y1 + head_h + len(rows) * row_h + 14 * s
            heights[col] += y2 - y1 + gap
            round_rect(c, x1 + 4 * s, y1 + 6 * s, x1 + cw + 4 * s, y2 + 6 * s, 20 * s, fill=SHADOW, outline="")
            round_rect(c, x1, y1, x1 + cw, y2, 20 * s, fill=CARD, outline=color, width=3 * s)
            c.create_text(x1 + 20 * s, y1 + 28 * s, text=title, anchor="w", font=title_font, fill=color)
            cap_w = lambda key: 18 * s if key == "…" else max(30 * s, cap_font.measure(key) + 16 * s) + 6 * s
            tx = x1 + 20 * s + max(sum(cap_w(k) for k in keys) for keys, _ in rows) + 12 * s   # Text bündig
            for j, (keys, text) in enumerate(rows):
                cy = y1 + head_h + j * row_h + row_h / 2
                kx = x1 + 20 * s
                for key in keys:
                    if key == "…":
                        c.create_text(kx + 2 * s, cy, text="…", anchor="w", font=cap_font, fill=MUTED)
                        kx += cap_w(key)
                        continue
                    kw = cap_w(key) - 6 * s
                    round_rect(c, kx, cy - 14 * s + 3 * s, kx + kw, cy + 14 * s + 3 * s, 7 * s, fill="#C9C2B2", outline="")
                    round_rect(c, kx, cy - 14 * s, kx + kw, cy + 14 * s, 7 * s, fill="#F7F4EC", outline="#C9C2B2",
                               width=max(1, 1.5 * s))
                    c.create_text(kx + kw / 2, cy, text=key, font=cap_font, fill=TEXT)
                    kx += kw + 6 * s
                c.create_text(tx, cy, text=fit_text(txt_font, text, x1 + cw - tx - 14 * s), anchor="w", font=txt_font,
                              fill=TEXT)
        self.max_scroll = max(0.0, max(heights) + self.scroll - gap + 20 * s - h)
        hh, left = header(app, c, w, HELP_COLOR, self.back)
        c.create_text(left + 40 * s, hh / 2, text="?", font=app.font(36, "bold"), fill="white")
        c.create_text(left + 75 * s, hh / 2, text=fit_text(app.font(30, "bold"), "Tastenbelegung", w - left - 100 * s),
                      anchor="w", font=app.font(30, "bold"), fill="white")

    def key(self, k, char):
        if k in KEYS_BACK or k in KEYS_OK or char == "?" or k == "F1":
            self.back()
        elif k == "Down":
            self.wheel(-60 * self.app.s)
        elif k == "Up":
            self.wheel(60 * self.app.s)

    def wheel(self, delta):
        self.scroll = max(0.0, min(self.max_scroll, self.scroll - delta))
        self.app.redraw()


def header(app, c, w, color, back):
    """Farbige Kopfzeile mit Zurück-Knopf. Gibt Höhe und rechten Rand des Knopfs zurück."""
    s = app.s
    hh = HEADER_H * s
    c.create_rectangle(0, 0, w, hh, fill=color, outline="")
    bw, bh = 170 * s, 58 * s
    bx, by = 20 * s, (hh - bh) / 2
    round_rect(c, bx, by, bx + bw, by + bh, 29 * s, fill="white", outline="")
    c.create_text(bx + bw / 2, by + bh / 2, text="◀  Zurück", font=app.font(22, "bold"), fill=readable(color))
    app.hit(bx, by, bx + bw, by + bh, back)
    return hh, bx + bw


def draw_planned_tag(c, app, x2, y1, historic=False):
    """Schildchen „geplant“ (rechts oben an ``x2``/``y1``) für Linien, die es noch nicht gibt (z. B. U11),
    bzw. „ehemalig“ für Linien, die nicht mehr fahren (z. B. S45, S6)."""
    s, f = app.s, app.font(13, "bold")
    text, fill, edge, ink = (("EHEMALIG", "#E6E9EF", "#6A7687", "#3E4A5C") if historic
                             else ("GEPLANT", "#FFF1C9", "#C98A0B", "#8A5A00"))
    tw = f.measure(text) + 20 * s
    round_rect(c, x2 - tw, y1, x2, y1 + 24 * s, 12 * s, fill=fill, outline=edge, width=max(1, 2 * s))
    c.create_text(x2 - tw / 2, y1 + 12 * s, text=text, font=f, fill=ink)


def not_running(line):
    """Fährt die Linie (noch) nicht – geplant wie die U11 oder ehemalig wie die S45?"""
    return bool(line.get("planned") or line.get("historic"))


class LinesScreen(Screen):
    def __init__(self, app, kind, selected=0, region=None):
        """``selected``: Nummer der Linie in data["lines"][kind]. Beim Bus in Brandenburg zeigt die Liste nur
        die Linien eines Landkreises (``region``, sonst der Landkreis der gewählten Linie)."""
        super().__init__(app)
        self.kind = kind
        all_lines = app.data["lines"].get(kind, [])
        if kind == "bbus":
            if region is None and 0 <= selected < len(all_lines):
                region = all_lines[selected].get("region")
            self.indices = [i for i, line in enumerate(all_lines) if line.get("region") == region]
        else:
            self.indices = list(range(len(all_lines)))
        self.region = region
        self.lines = [all_lines[i] for i in self.indices]
        self.selected = self.indices.index(selected) if selected in self.indices else 0
        self.scroll = 0.0
        self.scroll_target = None
        self.cards = []
        self.cols = 1
        self.typed = ""
        self.typed_at = 0.0
        self.follow = True

    def draw(self, c, w, h):
        app, s = self.app, self.app.s
        kind, label, color, _ = MODE[self.kind]
        hh = HEADER_H * s

        margin, gap = 30 * s, 22 * s
        card_w_min = 360 * s
        self.cols = cols = max(1, int((w - 2 * margin + gap) // (card_w_min + gap)))
        card_w = (w - 2 * margin - (cols - 1) * gap) / cols
        card_h = 130 * s
        rows = math.ceil(len(self.lines) / cols)
        top = hh + 26 * s
        view_h = h - top
        content_h = rows * (card_h + gap) + gap
        max_scroll = max(0, content_h - view_h)

        if self.follow:
            row = self.selected // cols
            y_sel = row * (card_h + gap)
            if y_sel < self.scroll:
                self.scroll_to(y_sel)
            elif y_sel + card_h > self.scroll + view_h - gap:
                self.scroll_to(y_sel + card_h - view_h + gap * 2)
            self.follow = False
        if self.scroll_target is not None:
            self.scroll_target = max(0, min(max_scroll, self.scroll_target))
        self.scroll = max(0, min(max_scroll, self.scroll))

        badge_font = app.font(30, "bold")
        name_font = app.font(19, "bold")
        small_font = app.font(15)
        stations = app.data["stations"]
        self.cards = []
        for i, line in enumerate(self.lines):
            row, col = divmod(i, cols)
            x1 = margin + col * (card_w + gap)
            y1 = top + row * (card_h + gap) - self.scroll
            if y1 > h or y1 + card_h < top - card_h:
                continue
            x2, y2 = x1 + card_w, y1 + card_h
            sel = i == self.selected
            round_rect(c, x1 + 4 * s, y1 + 6 * s, x2 + 4 * s, y2 + 6 * s, 22 * s, fill=SHADOW, outline="")
            round_rect(c, x1, y1, x2, y2, 22 * s, fill=HIGHLIGHT if sel else CARD,
                       outline=color if sel else "#EEE6D2", width=7 * s if sel else 2 * s)
            bw = draw_badge(c, x1 + 22 * s, (y1 + y2) / 2, line["name"], line["color"], kind, 64 * s, badge_font)
            tx = x1 + 22 * s + bw + 22 * s
            tw = x2 - tx - 18 * s
            self.card_text(c, i, line, tx, tw, y1, name_font, small_font)
            if not_running(line):
                draw_planned_tag(c, app, x2 - 18 * s, y1 + 53 * s, line.get("historic", False))
            self.cards.append((i, x1, max(y1, top), x2, y2))
            if y2 > top:
                app.hit(x1, max(y1, top), x2, y2, lambda i=i: self.open(i))

        # Kopfbereich zuletzt, damit er über den gescrollten Karten liegt
        c.create_rectangle(0, hh, w, top - 4 * s, fill=BG, outline="")
        hh, left = header(app, c, w, color, self.back)
        draw_mode_sign(c, app, kind, left + 60 * s, hh / 2, 62 * s)
        tf = app.font(30, "bold")
        c.create_text(left + 105 * s, hh / 2, text=fit_text(tf, self.title_text(), w - left - 125 * s), anchor="w",
                      font=tf, fill="white")
        if max_scroll > 0:
            bar_h = max(40 * s, view_h * view_h / content_h)
            bar_y = top + (view_h - bar_h) * (self.scroll / max_scroll)
            round_rect(c, w - 12 * s, bar_y, w - 4 * s, bar_y + bar_h, 4 * s, fill="#D8CFB8", outline="")

    def title_text(self):
        label = MODE[self.kind][1]
        if self.kind == "bbus" and self.region:
            label = self.app.data["regions"][self.region]["name"]
        question = {"flug": "Wohin fliegst du?", "schiff": "Welche Reise machst du?",
                    "rakete": "Wohin fliegt die Rakete?", "uboot": "Wohin taucht das U-Boot?",
                    "reisebus": "Wohin reist du?"}.get(self.kind,
                                                                                         "Welche Linie nimmst du?")
        return f"{label}: {question}"

    def card_text(self, c, i, line, tx, tw, y1, name_font, small_font):
        """Text auf der Karte neben dem Linienschild."""
        app, s = self.app, self.app.s
        stations = app.data["stations"]
        first, last = line["directions"][0][0], line["directions"][0][-1]
        if True:
            if self.kind == "reisebus":
                tg = app.data["coach"]["targets"][self.indices[i]]
                c.create_text(tx, y1 + 40 * s, text=fit_text(name_font, tg["name"], tw), anchor="w", font=name_font, fill=TEXT)
                c.create_text(tx, y1 + 66 * s, text=fit_text(small_font, tg["region"], tw), anchor="w", font=small_font, fill=MUTED)
                c.create_text(tx, y1 + 92 * s, text=fit_text(small_font, f"{tg['km']} km · Fahrt ca. {coach_time_text(tg['hours'])}", tw),
                              anchor="w", font=small_font, fill=TEXT)
            elif self.kind == "uboot":
                tg = app.data["sea"]["targets"][self.indices[i]]
                kind = tg["kind"][0].upper() + tg["kind"][1:]
                c.create_text(tx, y1 + 40 * s, text=fit_text(name_font, tg["name"], tw), anchor="w", font=name_font, fill=TEXT)
                c.create_text(tx, y1 + 66 * s, text=fit_text(small_font, kind, tw), anchor="w", font=small_font, fill=MUTED)
                c.create_text(tx, y1 + 92 * s, text=fit_text(small_font, f"{depth_text(tg['depth'])} tief · "
                                                              f"Fahrt ca. {sea_travel_text(tg['km'])}", tw),
                              anchor="w", font=small_font, fill=TEXT)
            elif self.kind == "rakete":
                tg = app.data["space"]["targets"][self.indices[i]]
                kind = tg["kind"][0].upper() + tg["kind"][1:]
                c.create_text(tx, y1 + 40 * s, text=fit_text(name_font, tg["name"], tw), anchor="w", font=name_font, fill=TEXT)
                c.create_text(tx, y1 + 66 * s, text=fit_text(small_font, kind, tw), anchor="w", font=small_font, fill=MUTED)
                c.create_text(tx, y1 + 92 * s, text=fit_text(small_font, "Reise ca. " + travel_text(tg["days"]), tw),
                              anchor="w", font=small_font, fill=TEXT)
            elif self.kind == "schiff":
                cr = app.data["cruises"]["cruises"][self.indices[i]]
                pn = [app.data["cruises"]["ports"][p]["name"] for p in cr["ports"]]
                via = ("↻  " + ", ".join(pn[1:-1])) if pn[0] == pn[-1] else "→  " + ", ".join(pn[1:])
                c.create_text(tx, y1 + 40 * s, text=fit_text(name_font, cr["title"], tw), anchor="w",
                              font=name_font, fill=TEXT)
                c.create_text(tx, y1 + 66 * s, text=fit_text(small_font, "ab " + pn[0], tw), anchor="w",
                              font=small_font, fill=MUTED)
                c.create_text(tx, y1 + 92 * s, text=fit_text(small_font, via, tw), anchor="w", font=small_font,
                              fill=TEXT)
            elif first == last:
                c.create_text(tx, y1 + 40 * s, text=fit_text(name_font, stations[first], tw), anchor="w",
                              font=name_font, fill=TEXT)
                c.create_text(tx, y1 + 90 * s, text="↻  Ringfahrt", anchor="w", font=name_font, fill=TEXT)
            else:
                c.create_text(tx, y1 + 40 * s, text=fit_text(name_font, stations[first], tw), anchor="w",
                              font=name_font, fill=TEXT)
                c.create_text(tx, y1 + 65 * s, text="⇅", anchor="w", font=small_font, fill=MUTED)
                c.create_text(tx, y1 + 90 * s, text=fit_text(name_font, stations[last], tw), anchor="w",
                              font=name_font, fill=TEXT)

    def scroll_to(self, y):
        self.scroll_target = y
        self.app.animate()

    def tick(self):
        if self.scroll_target is None:
            return False
        d = self.scroll_target - self.scroll
        if abs(d) < 1:
            self.scroll = self.scroll_target
            self.scroll_target = None
            return False
        self.scroll += d * 0.25
        return True

    def back(self):
        if self.kind == "bbus":
            self.app.show(RegionScreen(self.app, self.region))
            return
        modes = [m[0] for m in MODES]
        self.app.show(HomeScreen(self.app, modes.index(self.kind)))

    def open(self, i):
        self.selected = i
        gi = self.indices[i]
        if self.kind == "flug":
            self.app.show(FlightScreen(self.app, gi, 0, self))
        elif self.kind == "rakete":
            self.app.show(RocketScreen(self.app, gi, 0, self))
        elif self.kind == "uboot":
            self.app.show(SubmarineScreen(self.app, gi, 0, self))
        elif self.kind == "reisebus":
            self.app.show(CoachScreen(self.app, gi, 0, self))
        elif self.kind == "schiff":
            self.app.show(CruiseScreen(self.app, gi, 0, self))
        else:
            self.app.show(RideScreen(self.app, self.kind, gi, self))

    def key(self, k, char):
        n = len(self.lines)
        if k == "Right":
            self.selected = min(n - 1, self.selected + 1)
        elif k == "Left":
            self.selected = max(0, self.selected - 1)
        elif k == "Down":
            self.selected = min(n - 1, self.selected + self.cols)
        elif k == "Up":
            self.selected = max(0, self.selected - self.cols)
        elif k in ("Next",):
            self.selected = min(n - 1, self.selected + self.cols * 3)
        elif k in ("Prior",):
            self.selected = max(0, self.selected - self.cols * 3)
        elif k in KEYS_OK:
            self.open(self.selected)
            return
        elif k in KEYS_BACK:
            self.back()
            return
        elif char and char.isalnum():
            # Liniennummer eintippen springt direkt zur Linie (z. B. "100")
            now = time.monotonic()
            self.typed = (self.typed if now - self.typed_at < 1.5 else "") + char.upper()
            self.typed_at = now
            # erst der volle Name („100“, „RE1“), sonst nur die Nummer („10“ findet „ICE 10“)
            names = [line["name"].upper().replace(" ", "") for line in self.lines]
            for candidates in (names, [re.sub(r"^[A-Z]+", "", n) for n in names]):
                hit = next((i for i, n in enumerate(candidates) if n.startswith(self.typed)), None)
                if hit is not None:
                    self.selected = hit
                    break
        else:
            return
        self.follow = True
        self.app.redraw()

    def wheel(self, delta):
        self.scroll_target = (self.scroll_target if self.scroll_target is not None else self.scroll) - delta
        self.app.animate()

    def motion(self, x, y):
        for i, x1, y1, x2, y2 in self.cards:
            if x1 <= x <= x2 and y1 <= y <= y2 and i != self.selected:
                self.selected = i
                self.app.redraw()


class RegionScreen(LinesScreen):
    """Bus in Brandenburg: erst den Landkreis bzw. die kreisfreie Stadt wählen (mit Autokennzeichen)."""

    def __init__(self, app, selected=None):
        Screen.__init__(self, app)
        self.kind = "bbus"
        self.region = None
        counts = {}
        for line in app.data["lines"].get("bbus", []):
            counts[line["region"]] = counts.get(line["region"], 0) + 1
        regions = app.data.get("regions", {})
        codes = sorted(counts, key=lambda k: regions[k]["name"])
        self.lines = [{"name": regions[k]["short"], "color": regions[k]["color"], "code": k,
                       "title": regions[k]["name"], "count": counts[k]} for k in codes]
        self.indices = list(range(len(self.lines)))
        self.selected = codes.index(selected) if selected in codes else 0
        self.scroll = 0.0
        self.scroll_target = None
        self.cards = []
        self.cols = 1
        self.typed = ""
        self.typed_at = 0.0
        self.follow = True

    def title_text(self):
        return "Bus Brandenburg: Wohin fährst du?"

    def card_text(self, c, i, line, tx, tw, y1, name_font, small_font):
        s = self.app.s
        kreis = "Kreisfreie Stadt" if line["code"] < "12060" else "Landkreis"
        c.create_text(tx, y1 + 40 * s, text=fit_text(name_font, line["title"], tw), anchor="w", font=name_font, fill=TEXT)
        c.create_text(tx, y1 + 66 * s, text=fit_text(small_font, kreis, tw), anchor="w", font=small_font, fill=MUTED)
        c.create_text(tx, y1 + 92 * s, text=fit_text(small_font, f"{line['count']} Buslinien", tw), anchor="w",
                      font=small_font, fill=TEXT)

    def back(self):
        modes = [m[0] for m in MODES]
        self.app.show(HomeScreen(self.app, modes.index("bbus")))

    def open(self, i):
        self.selected = i
        self.app.show(LinesScreen(self.app, "bbus", region=self.lines[i]["code"], selected=-1))


def depot_info(kind):
    """(Name, Taste, „wohin“) – Bus und Tram fahren auf den Betriebshof, Bahnen aufs Abstellgleis,
    die Fähre ins Bootshaus."""
    if kind in ("bus", "tram", "bbus"):
        return "Betriebshof", "B", "auf den Betriebshof"
    if kind == "faehre":
        return "Bootshaus", "B", "ins Bootshaus"
    return "Abstellgleis", "A", "aufs Abstellgleis"


def depot_at(kind):
    """„wo“: auf dem Betriebshof, auf dem Abstellgleis, im Bootshaus."""
    return "im Bootshaus" if kind == "faehre" else "auf dem " + depot_info(kind)[0]


def departure_text(kind):
    """Was beim Losfahren auf der Anzeige steht."""
    return "Leinen los!" if kind == "faehre" else "Zurückbleiben, bitte!"


class RideScreen(Screen):
    def __init__(self, app, kind, line_index, lines_screen):
        super().__init__(app)
        self.kind = kind
        self.line = app.data["lines"][kind][line_index]
        self.lines_screen = lines_screen
        self.direction = 0
        self.index = 0
        self.pos = 0.0          # animierte Position des Fahrzeugs
        self.scroll = None
        self.backwards = False  # Fahrzeug schaut nach links, wenn man zurückfährt
        if self.line.get("historic"):
            self.message = (f"Zeitreise! Die {self.line['name']} fuhr {self.line.get('years', 'früher')}.",
                            time.monotonic() + 4.0)
        else:
            self.message = (("Einsteigen, bitte! Diese Linie ist erst geplant." if self.line.get("planned")
                             else "Einsteigen, bitte!"), time.monotonic() + (3.0 if self.line.get("planned") else 2.0))
        self.line_index = line_index
        self.last_wheel = 0.0
        self.v = 0.0            # Tempo in der Cockpit-Ansicht (Stationen pro Sekunde)
        self.last_tick = 0.0
        self.depot = False       # steht auf dem Betriebshof bzw. Abstellgleis hinter der Endstation
        self.full_line = self.line   # Taste E kürzt die Linie nur für diese Fahrt (self.line), nicht dauerhaft
        self.wash_start = None       # Zeitpunkt, seit dem das Fahrzeug durch die Waschanlage fährt
        self.speed = 0.0        # 0…1 für den Tacho
        self.door = None        # offene Türen mit Blick in den Innenraum (Taste Ö)
        self.door_count = 0
        self.weather, self.fireworks = roll_weather(app.today)   # Wetter im Cockpit, je Fahrt neu
        greet = {"weihnachten": "Frohe Weihnachten!",
                 "silvester": "Frohes neues Jahr!" if app.today.month == 1 else "Guten Rutsch!"}.get(holiday(app.today))
        if greet and not not_running(self.line):
            self.message = ("Einsteigen, bitte! " + greet, time.monotonic() + 3.0)
        rng = random.Random(self.line["name"])
        self.riders = [{"look": random_look(rng), "slot": i} for i in rng.sample(range(len(SLOTS)), 3)]

    @property
    def stops(self):
        return self.line["directions"][self.direction]

    def travel_time(self, i):
        """Fahrzeit in Minuten von Station i zur nächsten (laut VBB-Fahrplan) oder None."""
        stops = self.stops
        if i + 1 >= len(stops):
            return None
        pairs = self.app.travel_times(self.full_line)
        # fehlt der Abschnitt in dieser Richtung (z. B. nach Taste E), gilt die Gegenrichtung
        return pairs.get((stops[i], stops[i + 1]), pairs.get((stops[i + 1], stops[i])))

    def transfer_options(self, i=None):
        key = self.stops[self.index if i is None else i]
        return self.app.transfers.options(key, exclude=(self.kind, self.line_index), kinds=self.app.transfer_kinds(self.kind))

    @property
    def cockpit(self):
        return self.app.cockpit

    def toggle_cockpit(self):
        self.app.cockpit = not self.app.cockpit
        self.scroll = None
        self.app.redraw()
        self.app.animate()

    def draw(self, c, w, h):
        if self.app.journey:
            self.app.journey.ride_screen = self
        if self.door:
            self.door.draw(c, w, h)
        else:
            self.draw_view(c, w, h)

    def draw_view(self, c, w, h):
        if self.cockpit:
            draw_cockpit(self, c, w, h)
            return
        app, s = self.app, self.app.s
        st = self.app.data["stations"]
        line, kind, color = self.line, self.kind, self.line["color"]
        stops = self.stops
        hh = HEADER_H * s

        # --- Liste der Stationen (links) ---------------------------------
        panel_w = min(430 * s, w * 0.38)
        list_x2 = w - panel_w - 20 * s
        top = hh
        view_h = h - top
        row_h = ROW_H * s
        target_scroll = self.pos * row_h - (view_h / 2 - row_h / 2)
        if self.scroll is None:
            self.scroll = target_scroll
        veh_len = 150 * s
        veh_x = 34 * s + veh_len / 2
        track_x = veh_x + veh_len / 2 + 36 * s
        name_x = track_x + 48 * s

        def row_y(i):
            return top + i * row_h - self.scroll + row_h / 2

        depot_name, depot_key, _ = depot_info(kind)
        cur_y = row_y(self.target)
        round_rect(c, 24 * s, cur_y - row_h / 2 + 4 * s, list_x2, cur_y + row_h / 2 - 4 * s, 18 * s,
                   fill=HIGHLIGHT, outline="")

        # Gleis
        y_first, y_last = row_y(0), row_y(len(stops) - 1)
        tw = 16 * s
        if self.depot or self.pos < 0:
            # Betriebshof/Abstellgleis: grauer Abzweig hinter (bzw. beim Zurückkommen vor) der Endstation
            dr = len(stops) if self.depot else -1
            dy = row_y(dr)
            c.create_line(track_x, row_y(dr + (-1 if self.depot else 1)), track_x, dy, fill="#9A9488", width=tw * 0.7,
                          dash=(6, 4))
            r = 15 * s
            c.create_rectangle(track_x - r, dy - r, track_x + r, dy + r, fill="white", outline="#6B6560", width=5 * s)
            c.create_text(name_x, dy, text=f"{depot_name} ({st[stops[self.index]]})", anchor="w",
                          font=app.font(26 if self.depot else 22, "bold" if self.depot else "normal"),
                          fill=TEXT if self.depot else MUTED)
        c.create_line(track_x, max(top, y_first), track_x, min(h, y_last), fill=color, width=tw, capstyle="round")
        if 0 < self.pos:
            c.create_line(track_x, max(top, y_first), track_x, row_y(self.pos), fill=darker(color, 0.6), width=tw,
                          capstyle="round")

        name_font = app.font(22)
        cur_font = app.font(26, "bold")
        mini_font = app.font(13, "bold")
        time_font = app.font(12, "bold")
        for i, key in enumerate(stops):
            y = row_y(i)
            if y < top - row_h or y > h + row_h:
                continue
            # Fahrzeit bis zur nächsten Station, klein neben der Strecke
            minutes = self.travel_time(i) if i < len(stops) - 1 else None
            if minutes is not None:
                c.create_text(track_x + 20 * s, y + row_h / 2, text=minutes_text(minutes), anchor="w",
                              font=time_font, fill="#B5AD9E" if i < self.index else "#7D766A")
            end = i in (0, len(stops) - 1)
            r = (17 if end else 12) * s
            c.create_oval(track_x - r, y - r, track_x + r, y + r, fill="white", outline=darker(color, 0.8),
                          width=5 * s)
            current = i == self.index and not self.depot
            font = cur_font if current else name_font
            fill = TEXT if i >= self.index else MUTED
            # Der Name hat Vorrang; Linienschilder bekommen höchstens 45 % der Breite
            others = self.transfer_options(i)
            widths = [max(30 * 1.6 * s, mini_font.measure(o["name"]) + 30 * 0.6 * s) + 6 * s for o in others]
            row_w = list_x2 - name_x - 16 * s
            badge_space = min(sum(widths) + 14 * s, row_w * 0.45) if others else 0
            name = fit_text(font, st[key], max(80 * s, row_w - badge_space))
            c.create_text(name_x, y, text=name, anchor="w", font=font, fill=fill)
            x = name_x + font.measure(name) + 14 * s
            plus_w = mini_font.measure("+99") + 6 * s
            for n_shown, (o, bw_) in enumerate(zip(others, widths)):
                rest = len(others) - n_shown
                if x + bw_ + (plus_w if rest > 1 else 0) > list_x2 - 10 * s:
                    c.create_text(x, y, text=f"+{rest}", anchor="w", font=mini_font, fill=MUTED)
                    break
                x += draw_badge(c, x, y, o["name"], o["color"], o["kind"], 30 * s, mini_font) + 6 * s
            app.hit(24 * s, y - row_h / 2, list_x2, y + row_h / 2, lambda i=i: self.go_to(i))
            if current and others:
                # Klick auf die Linienschilder der aktuellen Station = umsteigen
                app.hit(name_x + font.measure(name), y - row_h / 2, list_x2, y + row_h / 2, self.change)

        # Fahrzeug
        draw_vehicle(c, kind, veh_x, row_y(self.pos) + 4 * s, veh_len, flip=self.backwards)
        if self.washing:
            # Seifenblasen steigen auf
            t, vy = self.wash_time, row_y(self.pos)
            for i in range(14):
                rise = (t * 0.6 + rnd(i, 31)) % 1.0
                bx = veh_x + (rnd(i, 32) - 0.5) * veh_len
                by = vy + 20 * s - rise * 90 * s
                r = (4 + 7 * rnd(i, 33)) * s
                c.create_oval(bx - r, by - r, bx + r, by + r, fill="#EAF6FF", outline="#8CC4EE", width=max(1, 1.5 * s))

        # Kopfzeile zuletzt, damit die Liste darunter verschwindet
        hh, left = header(app, c, w, color, self.back)
        badge_font = app.font(34, "bold")
        bx = left + 30 * s
        bw = draw_badge(c, bx, hh / 2, line["name"], color, kind, 64 * s, badge_font, border=5 * s)
        dest = "Ringfahrt ↻" if stops[0] == stops[-1] else "nach " + st[stops[-1]]
        if line.get("planned"):
            dest += "  (geplant)"
        elif line.get("historic"):
            dest += "  (ehemalig)"
        tf = app.font(28, "bold")
        c.create_text(bx + bw + 30 * s, hh / 2, text=fit_text(tf, dest, w - (bx + bw + 60 * s)), anchor="w",
                      font=tf, fill=text_color_for(color))

        # --- Infotafel (rechts) -----------------------------------------
        px1, px2 = w - panel_w, w - 24 * s
        py = top + 24 * s
        pw = px2 - px1 - 48 * s
        round_rect(c, px1 + 5 * s, py + 7 * s, px2 + 5 * s, h - 24 * s + 7 * s, 26 * s, fill=SHADOW, outline="")
        round_rect(c, px1, py, px2, h - 24 * s, 26 * s, fill=PANEL, outline="")
        ix = px1 + 24 * s
        label_font = app.font(14, "bold")
        big_font = app.font(26, "bold")
        mid_font = app.font(20, "bold")

        # Netzplan oben in der Tafel, mit dem aktuellen Standort
        map_h = min(pw * 0.68, (h - top) * 0.3)
        coords = app.data.get("coords", {})
        path = [coords[k] for k in stops if k in coords]
        app.network_map(kind).draw(c, ix - 8 * s, py + 16 * s, ix + pw + 8 * s, py + 16 * s + map_h, s,
                                   line["name"], path, self.pos, MODE[kind][1], app.font(11, "bold"))
        y = py + 16 * s + map_h + 24 * s

        on_way = self.rt_next()                          # Fahrzeit wie in echt: gerade zwischen zwei Stationen
        if on_way:
            here_label, here_info, here_name = "UNTERWEGS NACH", "noch " + clock_text(on_way[1]), st[stops[on_way[0]]]
        else:
            here_label = "DU BIST HIER"
            here_info = f"Station {self.index + 1} von {len(stops)}" if not self.depot else "Pause"
            here_name = depot_name if self.depot else st[stops[self.index]]
        c.create_text(ix, y, text=here_label, anchor="w", font=label_font, fill="#F7D117")
        c.create_text(ix + pw, y, text=here_info, anchor="e", font=app.font(14), fill="#B8C4D0")
        y += 22 * s
        for ln in wrap_text(big_font, here_name, pw, 2):
            c.create_text(ix, y, text=ln, anchor="nw", font=big_font, fill="white")
            y += big_font.metrics("linespace")
        y += 14 * s
        last = self.index == len(stops) - 1
        if self.depot or last:
            title, info = ("RUNDE GESCHAFFT", "Einmal rund um die Stadt!") if self.ring \
                else ("ENDSTATION", "Bitte alle aussteigen!")
            if self.depot:
                title, info = "PAUSE", f"Zurück auf die Strecke: Taste {depot_key}"
            c.create_text(ix, y, text=title, anchor="w", font=label_font, fill="#F7D117")
            y += 22 * s
            for ln in wrap_text(mid_font, info, pw, 2):
                c.create_text(ix, y, text=ln, anchor="nw", font=mid_font, fill="#9FE3B0")
                y += mid_font.metrics("linespace")
        else:
            c.create_text(ix, y, text="NÄCHSTER HALT", anchor="w", font=label_font, fill="#F7D117")
            minutes = self.travel_time(self.index)
            if minutes is not None:
                c.create_text(ix + pw, y, text="Fahrzeit " + minutes_text(minutes), anchor="e", font=app.font(14),
                              fill="#B8C4D0")
            y += 22 * s
            for ln in wrap_text(mid_font, st[stops[self.index + 1]], pw, 2):
                c.create_text(ix, y, text=ln, anchor="nw", font=mid_font, fill="#CFE8FF")
                y += mid_font.metrics("linespace")
        y += 12 * s
        bar_w = px2 - px1 - 48 * s
        round_rect(c, ix, y, ix + bar_w, y + 14 * s, 7 * s, fill="#3A4A5C", outline="")
        frac = max(0.0, min(1.0, self.pos / max(1, len(stops) - 1)))
        if frac > 0:
            round_rect(c, ix, y, ix + max(14 * s, bar_w * frac), y + 14 * s, 7 * s, fill=color, outline="")

        # Knöpfe
        # (Beschriftung, Aktion, aktiv, Farbe, Schriftfarbe, Schriftgröße)
        buttons = [("▲", self.prev, self.index > 0 and not self.depot, "#F7D117", PANEL, 36),
                   ("▼", self.next, not last or self.ring, "#F7D117", PANEL, 36),
                   ("Türen", self.doors, True, "#E8483B", "white", 18),
                   ("Ansage", self.announce, True, "#3D8BD4", "white", 17),
                   (depot_key, self.toggle_depot, self.depot or self.at_terminus(), "#8E6BBF", "white", 30),
                   ("Ö", self.toggle_open, not self.depot and not self.washing, "#2BA59B", "white", 30)]
        bgap = 12 * s
        bsize = min(84 * s, (pw - (len(buttons) - 1) * bgap) / len(buttons))
        by2 = h - 50 * s
        btn_y = by2 - bsize - 76 * s
        cx = (px1 + px2) / 2
        bx1 = cx - (len(buttons) * bsize + (len(buttons) - 1) * bgap) / 2
        for sym, cb, enabled, bg, fg, size in buttons:
            by1 = btn_y
            round_rect(c, bx1, by1, bx1 + bsize, by1 + bsize, 24 * s, fill=bg if enabled else "#3A4A5C", outline="")
            c.create_text(bx1 + bsize / 2, by1 + bsize / 2, text=sym, font=app.font(size, "bold"),
                          fill=fg if enabled else "#5A6A7C")
            if enabled:
                app.hit(bx1, by1, bx1 + bsize, by1 + bsize, cb)
            bx1 += bsize + bgap
        rbw, rbh = px2 - px1 - 48 * s, 56 * s
        rby = by2 - rbh
        round_rect(c, ix, rby, ix + rbw, rby + rbh, 28 * s, fill="#3A4A5C" if self.depot else "white", outline="")
        c.create_text(ix + rbw / 2, rby + rbh / 2, text="⇄  Andere Richtung", font=app.font(20, "bold"),
                      fill="#5A6A7C" if self.depot else PANEL)
        if not self.depot:
            app.hit(ix, rby, ix + rbw, rby + rbh, self.switch)

        # Durchsage als Leuchtanzeige zwischen Fortschritt und Knöpfen
        text, until = self.message
        if not (text and time.monotonic() < until):
            text = ""
        if self.washing:
            text = wash_phase(self.wash_time)
        box_y1, box_y2 = y + 14 * s + 16 * s, btn_y - 14 * s
        if box_y2 - box_y1 >= 40 * s:
            round_rect(c, ix, box_y1, ix + pw, box_y2, 14 * s, fill="#11181F", outline="#3A4A5C", width=2 * s)
            mf = app.font(22 if box_y2 - box_y1 > 70 * s else 19, "bold")
            can_change = bool(self.transfer_options())
            if text:
                lines, font, fill = wrap_text(mf, text, pw - 24 * s, 2), mf, "#FFB000"
            elif self.depot:
                lines, font, fill = [f"Taste {depot_key}: zurück", "Taste W: waschen"], mf, "#C8B6F0"
                mid = (box_y1 + box_y2) / 2
                app.hit(ix, box_y1, ix + pw, mid, self.toggle_depot)
                app.hit(ix, mid, ix + pw, box_y2, self.wash)
            elif last and not self.ring:
                # an der Endstation: Betriebshof bzw. Abstellgleis anbieten
                lines, font, fill = wrap_text(mf, f"Taste {depot_key}: {depot_name}", pw - 24 * s, 2), mf, "#C8B6F0"
                app.hit(ix, box_y1, ix + pw, box_y2, self.toggle_depot)
            elif can_change:
                # Auffordern, wenn man hier umsteigen kann
                lines, font, fill = wrap_text(mf, "Umsteigen? Drücke U", pw - 24 * s, 2), mf, "#7FD4FF"
                app.hit(ix, box_y1, ix + pw, box_y2, self.change)
            else:
                font, fill = app.font(18), "#5A6A7C"
                lines = wrap_text(font, "↑ ↓ fahren · Ö Türen auf · V Ansage", pw - 24 * s, 2)
            lh = font.metrics("linespace")
            ty = (box_y1 + box_y2) / 2 - lh * (len(lines) - 1) / 2
            for ln in lines:
                c.create_text(cx, ty, text=ln, font=font, fill=fill)
                ty += lh
        elif text:
            # Sehr kleines Fenster: Durchsage über die Liste legen
            mf = app.font(26, "bold")
            mw = mf.measure(text) + 60 * s
            mx, my = (list_x2 + 20 * s) / 2, h - 60 * s
            round_rect(c, mx - mw / 2, my - 30 * s, mx + mw / 2, my + 30 * s, 30 * s, fill=PANEL, outline="")
            c.create_text(mx, my, text=text, font=mf, fill="#FFB000")
        if app.journey:                                  # geplante Fahrt immer im Blick
            draw_route_bar(app, c, 24 * s, h - 72 * s, list_x2, h - 14 * s, self)

    def tick(self):
        if self.door:
            if self.door.finished():
                self.door = None
                return True
            return self.door.animating() or time.monotonic() < self.message[1]
        if self.washing:
            self.speed = 5 / VMAX[self.kind]            # Schrittgeschwindigkeit am Tacho
            if self.wash_time >= WASH_TIME:
                self.wash_start = None
                self.speed = 0.0
                self.say("Blitzblank! Fertig gewaschen.", 3)
            return True
        moving = False
        d = self.target - self.pos
        rt = self.rt_state()
        if rt:
            # Fahrzeit wie in echt: jeder Abschnitt dauert so lange wie im Fahrplan, an jeder Station wird gehalten
            seg, fwd, u, period = rt
            now = time.monotonic()
            dt = min(0.1, max(0.001, now - self.last_tick))
            self.last_tick = now
            u = min(1.0, u + dt / period)
            prog = u * u * (3 - 2 * u)
            p = (seg + prog) if fwd else (seg + 1 - prog)
            if u >= 1.0:
                p = float(seg + 1 if fwd else seg)
            self.pos = min(p, self.target) if fwd else max(p, self.target)
            self.v = 0.0
            self.speed = 0.92 * 4 * u * (1 - u)
            moving = True
        elif abs(d) > 0.003:
            if self.cockpit:
                # Im Führerstand gemächlich: anfahren, rollen, vor der Station bremsen – nach echter Zeit,
                # damit es auf langsamen Rechnern nicht langsamer fährt
                now = time.monotonic()
                dt = min(0.1, max(0.001, now - self.last_tick))
                self.last_tick = now
                target = min(COCKPIT_SPEED, max(0.12, abs(d) * 2.4))
                self.v += (target - self.v) * min(1.0, dt * 4.0)
                step = self.v * dt
                self.speed = self.v / COCKPIT_SPEED
            else:
                step = max(0.04, abs(d) * 0.18)
            self.pos += math.copysign(min(step, abs(d)), d)
            moving = True
        else:
            self.pos = float(self.target)
            self.v = 0.0
            if self.speed > 0.01:
                self.speed *= 0.6
                moving = True
            else:
                self.speed = 0.0
        h = self.app.canvas.winfo_height()
        row_h = ROW_H * self.app.s
        view_h = h - HEADER_H * self.app.s
        target = self.pos * row_h - (view_h / 2 - row_h / 2)
        if self.scroll is not None and abs(target - self.scroll) > 0.5:
            self.scroll += (target - self.scroll) * 0.3
            moving = True
        if self.kind == "faehre" and self.cockpit and not self.depot and self.sea() > 0.05:
            moving = True                               # Wellen und Schaukeln laufen weiter, auch im Stand
        if self.cockpit and weather_active(self):
            moving = True                               # Regen, Schnee, Schlitten und Feuerwerk bewegen sich
        return moving or time.monotonic() < self.message[1]

    def say(self, text, seconds=1.6):
        self.message = (text, time.monotonic() + seconds)

    def go_to(self, i):
        if self.depot:
            return self.depot_hint()
        if i == self.index:
            return
        self.backwards = i < self.index
        if self.index == 0 and i > 0:
            self.say(departure_text(self.kind))
        self.index = i
        self.arrived()
        self.app.animate()

    @property
    def ring(self):
        return self.stops[0] == self.stops[-1]

    @property
    def headings(self):
        """Fahrtrichtung an jeder Station in der aktuellen Richtung (für die Kurven im Cockpit)."""
        key = (self.direction, len(self.stops), self.stops[0] if self.stops else None)
        if getattr(self, "_headings_key", None) != key:
            self._headings = track_headings(self.app.data.get("coords", {}), self.stops)
            self._headings_key = key
        return self._headings

    def sea(self):
        """Wellenhöhe 0…1 an der aktuellen Stelle (nur Fähre): je Abschnitt ausgelost, weich übergeblendet."""
        if self.kind != "faehre":
            return 0.0
        key = (self.direction, len(self.stops))
        if getattr(self, "_sea_key", None) != key:
            self._sea = [SEA_STATES[roll_sea(FERRY_SEA_WEIGHTS)][1] for _ in range(max(1, len(self.stops) - 1))]
            self._sea_key = key
        t = max(0.0, min(len(self._sea) - 1e-6, self.pos))
        i = int(t)
        f = t - i
        nxt = self._sea[min(i + 1, len(self._sea) - 1)]
        f = max(0.0, (f - 0.7) / 0.3)                   # kurz vor dem nächsten Anleger in den neuen Seegang
        return self._sea[i] + (nxt - self._sea[i]) * f * f * (3 - 2 * f)

    @property
    def heights(self):
        """Höhe jeder Station in der aktuellen Richtung (für die Hügel im Cockpit)."""
        key = (self.direction, len(self.stops), self.stops[0] if self.stops else None)
        if getattr(self, "_heights_key", None) != key:
            self._heights = track_heights(self.kind, self.stops)
            self._heights_key = key
        return self._heights

    @property
    def levels(self):
        """Höhenlage jedes Bahnhofs in der aktuellen Richtung (für die Cockpit-Ansicht)."""
        key = (self.direction, len(self.stops))
        if getattr(self, "_levels_key", None) != key:
            names = [self.app.data["stations"][k] for k in self.stops]
            self._levels = [station_level(self.kind, self.line["name"], names, i) for i in range(len(names))]
            self._levels_key = key
        return self._levels

    @property
    def target(self):
        """Wohin das Fahrzeug fährt: die Station – oder eine Zeile weiter auf Betriebshof/Abstellgleis."""
        return self.index + (1 if self.depot else 0)

    def segment_seconds(self, i):
        """Echte Fahrzeit in Sekunden von Station i zur nächsten (laut Fahrplan, sonst geschätzt)."""
        minutes = self.travel_time(i)
        if minutes is None:
            minutes = {"ice": 30, "regio": 6}.get(self.kind, 2)
        return max(30.0, minutes * 60.0)                 # „< 1 Min.“ dauert eine halbe Minute

    @property
    def track(self):
        """Lage der Stationen in der Cockpit-Szene (bei „Fahrzeit wie in echt“ so lang wie in echt)."""
        rt = self.app.real_time()
        key = (self.direction, len(self.stops), self.stops[0] if self.stops else None, rt, self.line["name"])
        if getattr(self, "_track_key", None) != key:
            n = len(self.stops)
            if rt:
                v = VMAX[self.kind] / 3.6 * RT_CRUISE          # m/s im Mittel, passend zum Tacho
                self._track = Track([max(SEG, v * self.segment_seconds(i)) for i in range(n - 1)])
            else:
                self._track = Track([SEG] * (n - 1))
            self._track_key = key
        return self._track

    def rt_state(self):
        """Bei „Fahrzeit wie in echt“ unterwegs: (Abschnitt, vorwärts?, Zeitanteil 0…1, Dauer in s), sonst None.

        Die Position folgt einer weichen Kurve (anfahren, fahren, bremsen); der Zeitanteil wird aus der Position
        zurückgerechnet, so braucht es keinen eigenen Zustand."""
        if not self.app.real_time() or self.depot or self.washing:
            return None
        n = len(self.stops)
        d = self.target - self.pos
        if abs(d) <= 0.003 or not (0 <= self.pos <= n - 1) or n < 2:
            return None
        fwd = d > 0
        seg = math.floor(self.pos + 1e-9) if fwd else math.ceil(self.pos - 1e-9) - 1
        seg = max(0, min(n - 2, seg))
        prog = max(0.0, min(1.0, self.pos - seg if fwd else seg + 1 - self.pos))
        u = 0.5 - math.sin(math.asin(1 - 2 * prog) / 3)  # Umkehrung von u² (3 − 2u)
        return seg, fwd, u, self.segment_seconds(seg)

    def rt_next(self):
        """Bei echter Fahrzeit: (nächste Station, Sekunden bis dahin) während der Fahrt, sonst None."""
        rt = self.rt_state()
        if not rt:
            return None
        seg, fwd, u, T = rt
        return (seg + 1 if fwd else seg), (1 - u) * T

    def toggle_real_time(self):
        app = self.app
        app.settings["real_time"] = not app.real_time()
        app.save_settings()
        self.say("Fahrzeit wie in echt" if app.real_time() else "Schnelle Fahrt (wie im Spiel)", 2.5)
        app.redraw()
        app.animate()

    def at_terminus(self):
        return not self.ring and self.index in (0, len(self.stops) - 1)

    def depot_hint(self):
        key = depot_info(self.kind)[1]
        self.say(f"Pause {depot_at(self.kind)}. Zurück auf die Strecke: Taste {key}", 2.5)
        self.app.animate()

    @property
    def washing(self):
        return self.wash_start is not None

    @property
    def wash_time(self):
        return time.monotonic() - self.wash_start

    def wash(self):
        """Taste W: auf dem Abstellgleis bzw. Betriebshof einmal durch die Waschanlage."""
        if self.washing:
            return
        if not self.depot:
            key = depot_info(self.kind)[1]
            self.say(f"Gewaschen wird {depot_at(self.kind)}: an der Endstation Taste {key}", 3)
        else:
            self.wash_start = time.monotonic()
            self.app.sound.play(SOUND_DIR / "bus.wav")         # Rauschen und Zischen wie in der Waschanlage
        self.app.animate()

    def toggle_end(self):
        """Taste E: die Linie endet hier – oder fährt wieder bis zur echten Endstation (nur für diese Fahrt)."""
        if self.depot:
            return self.depot_hint()
        st = self.app.data["stations"]
        here = self.stops[self.index]
        if self.line is not self.full_line:
            # Kürzung aufheben: wieder die ganze Linie, in derselben Fahrtrichtung (gleicher nächster Halt)
            nxt = self.stops[self.index + 1] if self.index + 1 < len(self.stops) else None

            def same_way(stops):
                i = stops.index(here)
                return nxt is None and i < len(stops) - 1 or i + 1 < len(stops) and stops[i + 1] == nxt
            dirs = self.full_line["directions"]
            d = next((d for d, stops in enumerate(dirs) if here in stops and same_way(stops)),
                     next(d for d, stops in enumerate(dirs) if here in stops))
            self.line, self.direction = self.full_line, d
            self.index = self.stops.index(here)
            self.say("Die Linie fährt wieder bis " + st[self.stops[-1]], 3)
        elif self.index == 0:
            self.say("Hier beginnt die Linie – fahr erst ein Stück.", 2.5)
        elif self.index == len(self.stops) - 1 and not self.ring:
            self.say("Das ist schon die Endstation.", 2.5)
        else:
            short = self.stops[:self.index + 1]
            self.line = dict(self.full_line, directions=[short, short[::-1]])
            self.direction = 0
            self.say("Endstation! Die Linie endet heute hier.", 2.5)
        self.pos = float(self.index)
        self.backwards = False
        self.scroll = None
        self.app.animate()

    def toggle_depot(self, key=None):
        """Taste B/A: an der Endhaltestelle auf den Betriebshof bzw. aufs Abstellgleis – und wieder zurück."""
        name, wanted, where = depot_info(self.kind)
        if self.washing:
            return                      # erst fertig waschen
        if key and key.upper() != wanted:
            self.say("Bahnen fahren aufs Abstellgleis: Taste A" if wanted == "A"
                     else f"{MODE[self.kind][1]} fährt {where}: Taste B", 2.5)
        elif self.depot:
            # zurück auf die Strecke – gewendet, also in Gegenrichtung ab derselben Endhaltestelle
            here = self.stops[self.index]
            self.depot = False
            self.direction = 1 - self.direction
            stops = self.stops
            self.index = stops.index(here) if here in stops else 0
            self.pos = self.index - 1.0
            self.backwards = False
            self.scroll = None
            self.say("Zurück auf der Strecke – nach " + self.app.data["stations"][stops[-1]], 3)
        elif self.ring:
            self.say("Die Ringbahn hat keine Endhaltestelle.", 2.5)
        elif not self.at_terminus():
            self.say(f"{where[0].upper()}{where[1:]} geht es nur an der Endhaltestelle.", 2.5)
        else:
            if self.index == 0:
                # am Anfang der Linie: erst wenden, damit der Betriebshof „hinter“ der Endstation liegt
                here = self.stops[0]
                self.direction = 1 - self.direction
                self.index = self.stops.index(here) if here in self.stops else len(self.stops) - 1
                self.pos = float(self.index)
                self.scroll = None
            self.depot = True
            self.backwards = False
            self.say(f"Wir fahren {where}.", 2.5)
        self.app.animate()

    def arrived(self):
        if self.index == len(self.stops) - 1:
            self.say("Einmal rund um die Stadt!" if self.ring else "Endstation – bitte alle aussteigen!", 3)
        if self.app.journey:
            self.app.journey.on_arrive(self)

    def replan(self):
        """Taste P: von der aktuellen Haltestelle aus neu zum Ziel der Fahrt planen."""
        jr = self.app.journey
        if jr:
            ps = getattr(jr, "plan_screen", None)
            self.app.show(RoutePlanScreen(self.app, self.stops[self.index], jr.goal,
                                          home_button=ps.home_button if ps else HomeScreen.ROUTE))

    def next(self):
        if self.depot:
            return self.depot_hint()
        last = len(self.stops) - 1
        if self.index == last and self.ring:
            # Ringbahn: Start und Ziel sind derselbe Bahnhof, also einfach weiterfahren
            self.index = self.pos = 0
            self.scroll = None
        if self.index < last:
            self.say(departure_text(self.kind), 1.4)
            self.backwards = False
            self.index += 1
            self.arrived()
            self.app.animate()

    def prev(self):
        if self.depot:
            return self.depot_hint()
        if self.index == 0 and self.ring:
            self.index = self.pos = len(self.stops) - 1
            self.scroll = None
        if self.index > 0:
            self.backwards = True
            self.index -= 1
            self.say("")
            self.app.animate()

    def doors(self):
        speech = {"sbahn": "Zurückbleiben, bitte!", "ubahn": "Zurückbleiben, bitte!",
                  "regio": "Bitte einsteigen. Vorsicht bei der Abfahrt!",
                  "ice": "Bitte einsteigen. Vorsicht bei der Abfahrt!",
                  "faehre": "Alle an Bord? Leinen los!"}.get(self.kind)
        self.app.sound.play(SOUND_DIR / f"{SOUND_OF.get(self.kind, self.kind)}.wav", speech)
        # Beim Bus zischt die Druckluft, wenn die Türen aufgehen; die Fähre tutet mit dem Schiffshorn
        self.say({"bus": "Pssscht – Türen auf!", "bbus": "Pssscht – Türen auf!",
                  "faehre": "Tuuut! Leinen los!"}.get(self.kind, "Türen schließen!"), 2.5)
        self.app.animate()

    def announce(self):
        """Sagt die aktuelle Station an, wie im Fahrzeug."""
        if self.depot:
            name = depot_info(self.kind)[0]
            self.app.sound.speak(f"{name}. Bitte nicht einsteigen.")
            self.say(f"Hier ist: {name}", 3)
            return self.app.animate()
        stops = self.stops
        key = stops[self.index]
        name = self.app.data["stations"][key]
        text = spoken_name(name) + "."
        others = self.transfer_options()
        if others:
            prefix = {"tram": "Tram ", "bus": "Bus ", "flug": "Flug nach ", "faehre": "Fähre ", "schiff": "Kreuzfahrt ", "bbus": "Bus "}
            names = [prefix.get(o["kind"], "") + spoken_line(o["name"]) for o in others[:8]]
            text += " Umsteigen zu " + ", ".join(names) + (" und weiteren Linien." if len(others) > 8 else ".")
        if self.index == len(stops) - 1 and not self.ring:
            text += " Endstation. Bitte alle aussteigen."
        self.app.sound.speak(text)
        self.say("Hier ist: " + name, 3)
        self.app.animate()

    def change(self):
        """Taste U: umsteigen. Bei mehreren Möglichkeiten erscheint eine Auswahl."""
        if self.depot:
            return self.depot_hint()
        jr = self.app.journey
        if jr and jr.state(self)[0] == "umsteigen":
            jr.board_next()                     # an der geplanten Umsteigestelle gleich in die richtige Linie
            return
        options = self.transfer_options()
        if not options:
            self.say("Hier kann man nicht umsteigen.", 2)
        elif len(options) == 1:
            board(self.app, options[0], f"Umgestiegen in {options[0]['name']}!")
            return
        else:
            name = self.app.data["stations"][self.stops[self.index]]
            self.app.show(ChangeScreen(self.app, "Umsteigen an " + name, options, lambda: self.app.show(self)))
            return
        self.app.animate()

    def switch(self):
        if self.depot:
            return self.depot_hint()
        here = self.stops[self.index]
        self.direction = 1 - self.direction
        stops = self.stops
        self.index = stops.index(here) if here in stops else 0
        if stops[0] == stops[-1] and self.index == len(stops) - 1:
            self.index = 0
        self.pos = float(self.index)
        self.backwards = False
        self.scroll = None
        self.say("Richtung gewechselt!")
        self.app.animate()

    def back(self):
        self.app.sound.stop()
        self.app.show(self.lines_screen)

    def toggle_open(self):
        """Taste Ö: Türen auf (Blick in den Innenraum, Leute steigen ein und aus) bzw. wieder zu."""
        app = self.app
        if self.door:
            if self.door.closing_at is not None:
                return
            if self.door.busy():
                self.say("Moment – es steigen noch Leute ein und aus!", 2)
            else:
                self.door.close()
                self.doors()
                self.say("Türen schließen!", 2)
        elif self.washing:
            return
        elif self.depot:
            self.say(f"Hier steigt niemand ein – wir sind {depot_at(self.kind)}.", 2.5)
        elif abs(self.pos - self.index) > 0.02:
            self.say("Erst anhalten – dann Türen auf!", 2)
        else:
            self.door = Doors(self)
            if self.kind in ("bus", "bbus"):
                app.sound.play(SOUND_DIR / "bus.wav")
            self.say("Türen auf – bitte ein- und aussteigen!", 2.5)
        app.redraw()
        app.animate()

    def key(self, k, char):
        if char in DOOR_KEYS or k == "odiaeresis":
            self.toggle_open()
            return
        if self.door:
            if k in KEYS_BACK:
                self.back()
            elif char in ("t", "T"):
                self.doors()
            elif char in ("v", "V"):
                self.announce()
            else:
                self.say("Die Türen sind offen – schließen mit Ö", 2)
                self.app.animate()
            return
        if k in KEYS_NEXT:
            self.next()
        elif k in KEYS_PREV:
            self.prev()
        elif k in KEYS_BACK:
            self.back()
        elif k in ("Home",):
            self.go_to(0)
        elif k in ("End",):
            self.go_to(len(self.stops) - 1)
        elif char in ("r", "R"):
            self.switch()
        elif char in ("t", "T"):
            self.doors()
        elif char in ("v", "V"):
            self.announce()
        elif char in ("u", "U"):
            self.change()
        elif char in ("w", "W"):
            self.wash()
        elif char in ("e", "E"):
            self.toggle_end()
        elif char in ("a", "A", "b", "B"):
            self.toggle_depot(char)
        elif char in ("f", "F"):
            self.toggle_cockpit()
        elif char in ("p", "P") and self.app.journey:
            self.replan()
        elif char in ("g", "G"):
            self.change_weather()
        elif char in ("z", "Z"):
            self.toggle_real_time()
        elif k == PARENT_KEY:
            self.set_home()

    def change_weather(self):
        """Wettertaste G: ein zufälliges anderes Wetter (Sonne, Regen, Gewitter, Schnee, Regenbogen)."""
        self.weather = random.choice([w for w in PHENOMENA if w != self.weather])
        hint = "" if self.cockpit else " – zu sehen im Cockpit (F)"
        self.say("Wetter: " + WEATHER_NAMES[self.weather] + hint, 2.5)
        self.app.redraw()
        self.app.animate()

    def set_home(self):
        """Elterntaste: aktuelle Haltestelle als Startbahnhof fürs Hauptmenü speichern (mit Rückfrage)."""
        app = self.app
        key = self.stops[self.index]
        name, old = app.data["stations"][key], app.data["stations"][app.home_station()]

        def save():
            app.settings["home_station"] = key
            app.save_settings()
            self.say("Neuer Startbahnhof: " + name, 3)
            app.show(self)
            app.animate()

        app.show(ConfirmScreen(app, "Elternbereich: Startbahnhof ändern",
                               [f"Soll „{name}“ der neue Startbahnhof im Hauptmenü werden?",
                                f"Bisher: {old}"],
                               "Ja, speichern", save, lambda: app.show(self)))

    def wheel(self, delta):
        # Trackpads senden viele Ereignisse – höchstens eine Station je 0,25 s
        now = time.monotonic()
        if now - self.last_wheel < 0.25:
            return
        self.last_wheel = now
        if delta < 0:
            self.next()
        else:
            self.prev()


# --------------------------------------------------------------------------
# Cockpit-Ansicht (Taste F): Blick nach vorn wie aus dem Führerstand
# --------------------------------------------------------------------------

SEG = 60.0              # so viele Meter liegen in der Szene zwischen zwei Stationen
CAM_H = 2.4             # Augenhöhe des Fahrers über den Schienen bzw. der Straße
Z_NEAR, Z_FAR = 1.2, 140.0
RT_CRUISE = 0.92 * 2 / 3   # mittleres Tempo eines Abschnitts bei „Fahrzeit wie in echt“, als Anteil der Höchstgeschw.


class Track:
    """Wo die Stationen in der Szene liegen (Meter vom ersten Bahnhof). Normal alle SEG Meter; bei „Fahrzeit wie in
    echt“ so weit auseinander, wie das Fahrzeug in der Fahrzeit mit dem Tempo am Tacho kommt – dann zieht die
    Landschaft so schnell vorbei, wie der Tacho anzeigt."""

    def __init__(self, lengths):
        self.z = [0.0]
        for length in lengths:
            self.z.append(self.z[-1] + length)

    def station(self, k):
        """Lage von Station k; vor der ersten und hinter der letzten (Betriebshof) im Abstand SEG."""
        n = len(self.z) - 1
        if k <= 0:
            return k * SEG
        if k >= n:
            return self.z[n] + (k - n) * SEG
        return self.z[k]

    def at(self, pos):
        """Lage einer Position zwischen den Stationen (pos in Stationen)."""
        i = math.floor(pos)
        a = self.station(i)
        return a + (pos - i) * (self.station(i + 1) - a)

    def pos_of(self, z):
        """Umkehrung von at: Position (in Stationen) an der Stelle z."""
        n = len(self.z) - 1
        if z <= 0:
            return z / SEG
        if z >= self.z[n]:
            return n + (z - self.z[n]) / SEG
        i = bisect.bisect_right(self.z, z) - 1
        return i + (z - self.z[i]) / (self.z[i + 1] - self.z[i])

    def mid(self, k):
        """Grenze zwischen dem Abschnitt von Station k − 1 und dem von Station k (in der Mitte dazwischen)."""
        return (self.station(k - 1) + self.station(k)) / 2
VMAX = {"sbahn": 100, "ubahn": 70, "tram": 60, "bus": 50, "regio": 160, "ice": 300, "faehre": 25, "bbus": 80}   # km/h am Tacho
COCKPIT_SPEED = 0.7     # höchstes Tempo in Stationen pro Sekunde – ca. 1,5 s von Station zu Station
LED = "#FFA31A"         # Farbe der Leuchtschrift
SOUND_OF = {"bbus": "bus"}  # Verkehrsmittel ohne eigenen Türton


# Kurven: Die Fahrtrichtung kommt aus den echten Koordinaten der Haltestellen. Zwischen zwei Stationen liegen in
# der Szene nur 60 m, deshalb werden die Winkel gedämpft und begrenzt, sonst wäre jede Kurve eine Haarnadel.
BEND_SCALE = 0.6                    # so viel vom echten Richtungswechsel an einer Station kommt in die Szene
BEND_MAX = math.radians(35)         # höchstens so viel Richtungswechsel je Station
BEND_STEP = 2.0                     # Auflösung der Kurventabelle in Metern
BEND_CUTS = [3, 5, 8, 12, 17, 23, 30, 38, 47, 57, 68, 80, 93, 107, 122, 140, 170, 210, 250]  # Teilstücke langer Flächen


def track_headings(coords, stops):
    """Relative Fahrtrichtung (Bogenmaß, rechts +) an jeder Station: Mittel aus ein- und ausfahrender Richtung."""
    bearings = []
    for a, b in zip(stops, stops[1:]):
        pa, pb = coords.get(a), coords.get(b)
        if pa and pb and pa != pb:
            dn = (pb[0] - pa[0]) * 110540.0
            de = (pb[1] - pa[1]) * 111320.0 * math.cos(math.radians(pa[0]))
            bearings.append(math.atan2(de, dn))
        else:
            bearings.append(None)                       # ohne Koordinaten: geradeaus
    seg, h = [], 0.0
    for i, b in enumerate(bearings):
        if i and b is not None and bearings[i - 1] is not None:
            turn = (b - bearings[i - 1] + math.pi) % (2 * math.pi) - math.pi
            h += max(-BEND_MAX, min(BEND_MAX, turn * BEND_SCALE))
        elif i and b is not None:
            # Lücke in den Koordinaten: an die letzte bekannte Richtung anschließen
            prev = next((x for x in reversed(bearings[:i]) if x is not None), None)
            if prev is not None:
                turn = (b - prev + math.pi) % (2 * math.pi) - math.pi
                h += max(-BEND_MAX, min(BEND_MAX, turn * BEND_SCALE))
        seg.append(h)
    if not seg:
        return [0.0] * len(stops)
    return [seg[0]] + [(seg[i - 1] + seg[i]) / 2 for i in range(1, len(seg))] + [seg[-1]]


def track_bend(headings, pos, track=None):
    """Seitlicher Versatz der Strecke (m) alle BEND_STEP Meter vor dem Fahrzeug, von der Kamera aus gesehen."""
    n = len(headings)
    if n < 2 or max(headings) - min(headings) < 1e-3:
        return None

    def heading(t):
        return smooth_at(headings, t)                   # weich in die Kurve hinein und wieder heraus

    z0 = track.at(pos) if track else pos * SEG
    ahead = (lambda z: track.pos_of(z0 + z)) if track else (lambda z: pos + z / SEG)
    h0 = heading(pos)
    out, x = [0.0], 0.0
    steps = int((Z_FAR + 120) / BEND_STEP) + 1
    for k in range(1, steps):
        d = heading(ahead((k - 0.5) * BEND_STEP)) - h0
        d = max(-1.3, min(1.3, d))                       # nicht weiter als bis zur Seite
        x += math.sin(d) * BEND_STEP
        out.append(x)
    return out if max(abs(v) for v in out) > 0.05 else None


# Hügel: Höhen gibt es in den Fahrplandaten nicht. Jede Haltestelle bekommt eine feste, ausgedachte Höhe (immer
# dieselbe, auch auf anderen Linien), dazwischen geht es sanft bergauf und bergab. Auf dem Wasser bleibt es flach.
HILL_HEIGHT = {"sbahn": 1.2, "ubahn": 0.8, "tram": 1.0, "bus": 1.0, "regio": 1.8, "ice": 1.8, "faehre": 0.0, "bbus": 2.0}


def station_hash(key):
    """Gleichbleibende Zahl für eine Haltestellen-Nummer (in Python und JavaScript gleich)."""
    h = 0
    for ch in str(key):
        h = (h * 31 + ord(ch)) % 1000003
    return h


def track_heights(kind, stops):
    """Höhe (m) an jeder Station; die erste liegt bei 0."""
    amp = HILL_HEIGHT.get(kind, 0.0)
    if not amp or not stops:
        return [0.0] * len(stops)
    hs = [amp * (2 * rnd(station_hash(k), 300) - 1) for k in stops]
    return [h - hs[0] for h in hs]


def smooth_at(values, t):
    """Wert zwischen den Stationen, weich übergeblendet (t = Position in Stationen)."""
    n = len(values)
    t = max(0.0, min(n - 1.0, t))
    i = min(int(t), n - 2)
    f = t - i
    f = f * f * (3 - 2 * f)
    return values[i] + (values[i + 1] - values[i]) * f


def track_rise(heights, pos, track=None):
    """Höhe der Strecke (m) alle BEND_STEP Meter vor dem Fahrzeug, von der Kamera aus gesehen. Die Kamera neigt sich
    mit der Steigung, auf der das Fahrzeug gerade steht – deshalb sieht man Kuppen und Senken, keine schiefe Welt."""
    if len(heights) < 2 or max(heights) - min(heights) < 1e-3:
        return None
    z0 = track.at(pos) if track else pos * SEG
    ahead = (lambda z: track.pos_of(z0 + z)) if track else (lambda z: pos + z / SEG)
    h0 = smooth_at(heights, pos)
    slope = smooth_at(heights, ahead(0.5)) - smooth_at(heights, ahead(-0.5))
    out = []
    for k in range(int((Z_FAR + 120) / BEND_STEP) + 1):
        z = k * BEND_STEP
        out.append(smooth_at(heights, ahead(z)) - h0 - slope * z)
    return out if max(abs(v) for v in out) > 0.05 else None


def rnd(i, salt=0):
    """Gleichbleibende Zufallszahl 0…1 für Bäume, Häuser usw. (gleiche Stelle = gleiches Objekt)."""
    x = math.sin(i * 12.9898 + salt * 78.233) * 43758.5453
    return x - math.floor(x)


# --- Höhenlage der Bahnhöfe: Tunnel, ebenerdig oder auf dem Viadukt ---------
# Offene Daten dazu gibt es nicht; die Tabelle beschreibt die bekannten Berliner Strecken.

# U-Bahn: alles unterirdisch, außer diesen Bahnhöfen (je Linie, denn z. B. am Kottbusser Tor
# hält die U1 oben auf dem Viadukt, die U8 aber unten im Tunnel)
U_ELEVATED = {
    "U1": {"S+U Warschauer Str.", "U Schlesisches Tor", "U Görlitzer Bahnhof", "U Kottbusser Tor",
           "U Prinzenstr.", "U Hallesches Tor", "U Möckernbrücke", "U Gleisdreieck"},
    "U2": {"S+U Schönhauser Allee", "U Eberswalder Str.", "U Gleisdreieck", "U Bülowstr.", "U Nollendorfplatz"},
    "U3": {"S+U Warschauer Str.", "U Schlesisches Tor", "U Görlitzer Bahnhof", "U Kottbusser Tor",
           "U Prinzenstr.", "U Hallesches Tor", "U Möckernbrücke", "U Gleisdreieck"},
}
U_GROUND = {
    "U2": {"U Olympia-Stadion", "U Ruhleben"},
    "U3": {"U Krumme Lanke", "U Onkel Toms Hütte", "U Oskar-Helene-Heim", "U Freie Universität (Thielplatz)",
           "U Dahlem-Dorf", "U Podbielskiallee"},
    "U5": {"U Hönow", "U Louis-Lewin-Str.", "U Hellersdorf", "U Cottbusser Platz", "U Kienberg (Gärten der Welt)",
           "U Kaulsdorf-Nord", "S+U Wuhletal", "U Elsterwerdaer Platz", "U Biesdorf-Süd"},
    "U6": {"U Scharnweberstr.", "U Otisstr.", "U Holzhauser Str."},
}
# S-Bahn und Fernbahn: Nord-Süd-Tunnel und Flughafen unter der Erde, Stadtbahn auf dem Viadukt
RAIL_TUNNEL = {"S Nordbahnhof", "S Oranienburger Str.", "S+U Brandenburger Tor", "S+U Potsdamer Platz",
               "S Anhalter Bahnhof", "Flughafen BER"}
STADTBAHN = {"S Charlottenburg", "S Savignyplatz", "S+U Zoologischer Garten", "S Tiergarten", "S Bellevue",
             "S+U Berlin Hauptbahnhof", "S+U Friedrichstr.", "S Hackescher Markt", "S+U Alexanderplatz",
             "S+U Jannowitzbrücke", "S Ostbahnhof"}
# Hauptbahnhof unten (Nord-Süd), wenn die Linie von/nach diesen Bahnhöfen fährt; sonst oben (Stadtbahn)
HBF_LOWER_NEIGHBORS = {"S Südkreuz", "S+U Gesundbrunnen", "S+U Potsdamer Platz", "S+U Wedding"}


def station_level(kind, line_name, names, i):
    """'tunnel', 'ground' oder 'elevated' für Bahnhof ``i`` der Liste ``names``."""
    name = names[i]
    neighbors = {names[j] for j in (i - 1, i + 1) if 0 <= j < len(names)}
    if kind in ("tram", "bus", "faehre", "bbus"):
        return "ground"
    if kind == "ubahn":
        if name in U_ELEVATED.get(line_name, ()):
            return "elevated"
        return "ground" if name in U_GROUND.get(line_name, ()) else "tunnel"
    if name in RAIL_TUNNEL:
        return "tunnel"
    if name == "S+U Friedrichstr.":                      # Stadtbahn oben, Nord-Süd-S-Bahn unten
        return "tunnel" if neighbors & RAIL_TUNNEL else "elevated"
    if name == "S+U Berlin Hauptbahnhof":
        return "tunnel" if neighbors & HBF_LOWER_NEIGHBORS else "elevated"
    return "elevated" if name in STADTBAHN else "ground"


ELEV = -7.0     # so tief liegt die Straße unter einem Viadukt (das Gleis ist immer bei 0)


class Scene:
    """Einfache Zentralperspektive: X quer (rechts +), Y Höhe, Z Entfernung nach vorn (Meter)."""

    def __init__(self, c, x1, y1, x2, y2, ride=None):
        self.c = c
        self.cx = (x1 + x2) / 2
        self.hy = y1 + (y2 - y1) * 0.42
        self.f = (x2 - x1) * 0.75
        # Kurve: seitlicher Versatz der Strecke je Entfernung (None = geradeaus)
        self.bend = track_bend(ride.headings, ride.pos, ride.track) if ride is not None else None
        # Hügel: Höhe der Strecke je Entfernung (None = eben)
        self.rise = track_rise(ride.heights, ride.pos, ride.track) if ride is not None else None
        self.cam_h = CAM_H              # Augenhöhe; auf der Fähre hebt und senkt sie sich mit den Wellen

    @staticmethod
    def table(b, Z):
        if not b or Z <= 0:
            return 0.0
        t = Z / BEND_STEP
        i = int(t)
        if i >= len(b) - 1:
            return b[-1]
        return b[i] + (b[i + 1] - b[i]) * (t - i)

    def off(self, Z):
        """Wie weit die Strecke in Entfernung Z seitlich verschoben ist (Kurve)."""
        return self.table(self.bend, Z)

    def up(self, Z):
        """Wie hoch die Strecke in Entfernung Z liegt (Hügel)."""
        return self.table(self.rise, Z)

    def p(self, X, Y, Z):
        Z = max(Z, Z_NEAR)
        return self.cx + (X + self.off(Z)) * self.f / Z, self.hy + (self.cam_h - Y - self.up(Z)) * self.f / Z

    def poly(self, pts, fill, outline=""):
        self.c.create_polygon([v for P in pts for v in self.p(*P)], fill=fill, outline=outline)

    def cuts(self, za, zb):
        """Lange Flächen in der Kurve in Stücke teilen, damit sie sich mitbiegen."""
        if not (self.bend or self.rise) or zb - za < 3:
            return [(za, zb)]
        zs = [za] + [z for z in BEND_CUTS if za < z < zb] + [zb]
        # Stücke überlappen leicht, damit keine Fugen sichtbar werden; von hinten nach vorn, damit eine Kuppe
        # verdeckt, was dahinter liegt
        return [(a, min(zb, b + (b - a) * 0.02)) for a, b in zip(zs, zs[1:])][::-1]

    def ground(self, xa, xb, za, zb, fill, y=0.0):
        """Fläche auf dem Boden (oder in Höhe y), z. B. Schwelle, Fahrbahn, Bahnsteig."""
        if zb < Z_NEAR or za > Z_FAR:
            return
        za, zb = max(za, Z_NEAR), min(zb, Z_FAR)
        for a, b in self.cuts(za, zb):
            self.poly([(xa, y, a), (xb, y, a), (xb, y, b), (xa, y, b)], fill)

    def wall(self, x, ya, yb, za, zb, fill):
        """Senkrechte Wand längs der Strecke, z. B. Tunnelwand, Hauswand."""
        if zb < Z_NEAR or za > Z_FAR:
            return
        za, zb = max(za, Z_NEAR), min(zb, Z_FAR)
        for a, b in self.cuts(za, zb):
            self.poly([(x, ya, a), (x, yb, a), (x, yb, b), (x, ya, b)], fill)

    def line(self, X, Y, za, zb, **kw):
        """Linie längs der Strecke, z. B. Fahrdraht – folgt der Kurve."""
        za, zb = max(za, Z_NEAR), min(zb, Z_FAR)
        if zb <= za:
            return
        zs = [za] + [z for z in BEND_CUTS if za < z < zb] + [zb] if (self.bend or self.rise) else [za, zb]
        self.c.create_line(*[v for z in zs for v in self.p(X, Y, z)], **kw)

    def front(self, xa, xb, ya, yb, z, fill, outline=""):
        """Fläche, die dem Fahrer zugewandt ist, z. B. Mast, Schild."""
        if Z_NEAR < z < Z_FAR:
            self.poly([(xa, ya, z), (xb, ya, z), (xb, yb, z), (xa, yb, z)], fill, outline)

    def size(self, meters, z):
        return meters * self.f / max(z, Z_NEAR)


def draw_scene(ride, c, app, x1, y1, x2, y2):
    """Die Strecke vor dem Fahrzeug. Alles hängt von ride.pos ab – so zieht die Landschaft beim Fahren vorbei."""
    if ride.kind == "faehre":
        return draw_water_scene(ride, c, app, x1, y1, x2, y2)
    if ride.kind == "bbus":
        return draw_country_scene(ride, c, app, x1, y1, x2, y2)
    if ride.kind not in ("tram", "bus"):
        return draw_rail_scene(ride, c, app, x1, y1, x2, y2)
    # ab hier Straßenbahn und Bus: Straße zwischen Häusern
    s = app.s
    kind = ride.kind
    st = app.data["stations"]
    stops = ride.stops
    cam = ride.track.at(ride.pos)
    sc = Scene(c, x1, y1, x2, y2, ride)
    hy = sc.hy

    # --- Himmel und Boden ---
    sky = sky_colors(ride)
    band = (hy - y1) / len(sky)
    for i, col in enumerate(sky):
        c.create_rectangle(x1, y1 + i * band, x2, y1 + (i + 1) * band + 1, fill=col, outline="")
    draw_sky_extras(ride, c, app, x1, y1, x2, hy)
    c.create_rectangle(x1, hy, x2, y2, fill="#B3AEA4", outline="")
    for k in range(14):                                         # Häuser am Horizont
        bx = x1 + (x2 - x1) * k / 14
        bh = (0.04 + 0.08 * rnd(k, 3)) * (y2 - y1)
        c.create_rectangle(bx, hy - bh, bx + (x2 - x1) / 14 + 1, hy + 1,
                           fill=["#C9C2B8", "#BDB6C4", "#B8C6C9", "#CFC4B0"][k % 4], outline="")

    # --- Fahrweg ---
    sc.ground(-7.0, 2.3, Z_NEAR, Z_FAR, "#5C5E63")              # Fahrbahn
    sc.ground(2.3, 7.0, Z_NEAR, Z_FAR, "#CBC5B8")               # Gehweg rechts
    sc.ground(-10.0, -7.0, Z_NEAR, Z_FAR, "#CBC5B8")            # Gehweg links
    sc.ground(2.2, 2.4, Z_NEAR, Z_FAR, "#E8E8E8", y=0.02)       # Bordstein

    def periodic(spacing, offset=0.0):
        """Positionen (Index, Abstand nach vorn) von Dingen, die alle ``spacing`` Meter wiederkehren."""
        k = math.floor((cam + Z_NEAR - offset) / spacing)
        while True:
            z = k * spacing + offset - cam
            if z > Z_FAR:
                return
            if z >= Z_NEAR - spacing:
                yield k, z
            k += 1

    if kind == "bus":
        for k, z in periodic(9.0):
            sc.ground(-2.45, -2.25, z, z + 4.0, "#F2F2F2", y=0.02)   # Mittellinie
    else:
        for k, z in periodic(6.0):
            sc.ground(-7.0, 2.3, z, z + 0.15, "#686A70", y=0.01)     # Fugen in der Fahrbahn
        for X in (-0.75, 0.75):
            sc.ground(X - 0.05, X + 0.05, Z_NEAR, Z_FAR, "#9A9A9A", y=0.06)   # Schienen in der Straße

    # --- Betriebshof hinter der Endstation ---
    # Was dahinter liegt, ist verdeckt: Häuser, Bäume und Masten werden dort nicht mehr gezeichnet.
    z_end = Z_FAR + 100
    if ride.depot:
        z_end = ride.track.station(len(stops)) - cam + 34
        draw_depot_hall(c, app, sc, z_end, MODE[kind][2], kind)

    # --- Dinge am Rand, von hinten nach vorn gezeichnet ---
    items = []
    houses = []     # Häuserzeilen liegen ganz außen und werden zuerst gezeichnet

    if kind == "tram":
        # Oberleitung: Draht und Masten
        wire_y = 5.6
        sc.line(0, wire_y, Z_NEAR, Z_FAR, fill="#2E2E2E", width=max(1, 2 * s))
        mast_x = 2.9
        for k, z in periodic(30.0, 7.0):
            def mast(z=z):
                sc.front(mast_x - 0.12, mast_x + 0.12, 0, 6.3, z, "#5A5F66")
                sc.front(min(mast_x, 0.2), max(mast_x, -0.2), 5.75, 5.95, z, "#5A5F66")
            items.append((z, mast))
    for k, z in periodic(13.0, 4.0):
        if rnd(k, 1) < 0.35:
            continue
        side = -1 if rnd(k, 2) < 0.5 else 1
        X = 4.0 + rnd(k, 4) * 2.0 if side > 0 else -(7.6 + rnd(k, 4) * 1.6)   # Bäume auf dem Gehweg

        def tree(z=z, X=X, k=k):
            sc.front(X - 0.18, X + 0.18, 0, 2.4, z, "#6B4A2E")
            cx, cy = sc.p(X, 4.0, z)
            r = sc.size(1.9 + 0.6 * rnd(k, 6), z)
            c.create_oval(cx - r, cy - r, cx + r, cy + r, fill=["#4F8F3F", "#5E9C46", "#477F38"][k % 3],
                          outline="")
        items.append((z, tree))
    colors = ["#D9B38C", "#C98D7A", "#E6D3A3", "#B7C3C9", "#D7A9A0", "#C2B59B"]
    for k, z in periodic(12.0):
        for side in (-1, 1):
            X = -10.0 if side < 0 else 7.0
            height = 9 + 9 * rnd(k, 7 + side)
            col = colors[int(rnd(k, 9 + side) * len(colors))]

            def house(z=z, X=X, height=height, col=col):
                sc.wall(X, 0, height, z, z + 11.5, col)
                if z < 45:
                    for fy in range(1, min(4, int(height // 3))):
                        for wz in (2.5, 7.5):
                            sc.wall(X + (0.05 if X > 0 else -0.05), fy * 3 - 0.2, fy * 3 + 1.1, z + wz, z + wz + 1.4,
                                    "#5B7590")
            houses.append((z + 11.5, house))

    # --- Haltestellen ---
    for i in range(math.floor(ride.pos) - 1, math.floor(ride.pos) + 3):
        if not 0 <= i < len(stops):
            continue
        zs = ride.track.station(i) - cam
        name = st[stops[i]]
        za, zb = zs - 12, zs + 28        # 40 m Bahnsteig, dazwischen freie Strecke
        if zb < Z_NEAR or za > Z_FAR:
            continue

        def stop(zs=zs, za=za, zb=zb, name=name):
            if kind == "tram":
                sc.ground(1.4, 3.6, za, zb, "#B0AAA0", y=0.25)
                sc.wall(1.4, 0, 0.25, za, zb, "#8C857A")
            pole_z = zs + 12
            sc.front(2.95, 3.05, 0, 3.6, pole_z, "#6F7378")
            station_sign(c, app, sc, 3.1, 6.4, 2.0, 2.7, pole_z, name, "#2F8F4E")
            if Z_NEAR < pole_z < Z_FAR:
                # das gelbe Berliner Haltestellenschild mit grünem H
                hx, hy2 = sc.p(3.0, 3.6, pole_z)
                r = sc.size(0.45, pole_z)
                c.create_oval(hx - r, hy2 - r, hx + r, hy2 + r, fill="#F7D117", outline="#2F8F4E", width=max(1, r * 0.15))
                if r > 5:
                    c.create_text(hx, hy2, text="H", fill="#2F8F4E", font=app.font(r * 1.3 / s, "bold"))
        items.append((zb, stop))

    houses = [it for it in houses if it[0] - 11.5 < z_end]
    items = [it for it in items if it[0] < z_end]
    for z, fn in sorted(houses, key=lambda it: -it[0]) + sorted(items, key=lambda it: -it[0]):
        fn()


WATER = "#3E86B5"

# Seegang: für jeden Abschnitt (Fähre: von Anleger zu Anleger, Kreuzfahrt: von Hafen zu Hafen) neu ausgelost
SEA_STATES = [("ruhig", 0.12), ("leicht", 0.4), ("mäßig", 0.7), ("hoch", 1.0)]
FERRY_SEA_WEIGHTS = [3.0, 4.0, 2.2, 0.8]        # auf Havel und Müggelsee meist ruhig, selten richtig Wellen
CRUISE_SEA_WEIGHTS = [1.5, 3.5, 3.2, 1.8]       # auf dem Meer öfter Wellen


def roll_sea(weights):
    """Zufälliger Seegang: Index in SEA_STATES."""
    return random.choices(range(len(SEA_STATES)), weights=weights)[0]


def sea_name(amp):
    """Name des Seegangs, der am besten zur Wellenhöhe passt."""
    return min(SEA_STATES, key=lambda st: abs(st[1] - amp))[0]
PIER = "#A47B52"        # Holzbohlen der Anleger
PIER_SIDE = "#6E5236"


def draw_water_scene(ride, c, app, x1, y1, x2, y2):
    """Fähre: Blick über den Bug aufs Wasser. Links und rechts Ufer mit Bäumen und Schilf, an jeder Station
    ein Anleger (Holzsteg) rechts, hinter der Endstation das Bootshaus."""
    s = app.s
    st = app.data["stations"]
    stops = ride.stops
    cam = ride.track.at(ride.pos)
    sc = Scene(c, x1, y1, x2, y2, ride)
    W, H = x2 - x1, y2 - y1
    # Seegang: das Boot nickt (der Horizont wandert auf und ab) und hebt und senkt sich
    sea = ride.sea() if not ride.depot else 0.0
    now = time.monotonic()
    sc.hy += sea * H * (0.035 * math.sin(now * 1.1) + 0.012 * math.sin(now * 2.3 + 1.0))
    sc.cam_h = CAM_H + sea * 0.45 * math.sin(now * 0.9 + 0.5)
    hy = sc.hy

    def wave_h(X, z):
        """Höhe der Wellen (m) an einer Stelle; die Wellen laufen langsam auf das Boot zu."""
        zz = z + cam + now * 2.2
        return sea * (0.32 * (1 + math.sin(zz * 0.55 + X * 0.18)) + 0.12 * (1 + math.sin(zz * 1.3 - X * 0.5 + 2.0)))

    # --- Himmel, Wald am anderen Ende des Sees, Wasser ---
    sky = sky_colors(ride)
    band = (hy - y1) / len(sky)
    for i, col in enumerate(sky):
        c.create_rectangle(x1, y1 + i * band, x2, y1 + (i + 1) * band + 1, fill=col, outline="")
    draw_sky_extras(ride, c, app, x1, y1, x2, hy)
    pts = [(x1, hy + 1)]
    for k in range(25):
        pts.append((x1 + W * k / 24, hy - (0.025 + 0.03 * rnd(k, 15)) * H))
    pts.append((x2, hy + 1))
    c.create_polygon([v for p in pts for v in p], fill="#4F7F45", outline="", smooth=True)
    for k in range(5):                                                  # Häuschen am fernen Ufer
        hx = x1 + W * (0.08 + 0.2 * k + 0.08 * rnd(k, 16))
        hw = W * 0.012
        c.create_rectangle(hx, hy - H * 0.022, hx + hw, hy + 1, fill=["#E8D9B5", "#F2EEE6", "#D9A68C"][k % 3],
                           outline="")
        c.create_polygon(hx - hw * 0.2, hy - H * 0.022, hx + hw / 2, hy - H * 0.036, hx + hw * 1.2, hy - H * 0.022,
                         fill="#A0483A", outline="")
    c.create_rectangle(x1, hy, x2, y2, fill=WATER, outline="")
    far = (y2 - hy) * 0.3                                               # hinten spiegelt das Wasser den Himmel
    for i, col in enumerate(["#8CC3E3", "#73B2DA", "#5FA3D0", "#4C95C5"]):
        c.create_rectangle(x1, hy + far * i / 4, x2, hy + far * (i + 1) / 4 + 1, fill=col, outline="")

    def periodic(spacing, offset=0.0):
        """Positionen (Index, Abstand nach vorn) von Dingen, die alle ``spacing`` Meter wiederkehren."""
        k = math.floor((cam + Z_NEAR - offset) / spacing)
        while True:
            z = k * spacing + offset - cam
            if z > Z_FAR:
                return
            if z >= Z_NEAR - spacing:
                yield k, z
            k += 1

    # --- Ufer links und rechts ---
    left, right = -26.0, 18.0
    sc.ground(-300, left, Z_NEAR, Z_FAR, "#7FAF62", y=0.6)
    sc.ground(right, 300, Z_NEAR, Z_FAR, "#7FAF62", y=0.6)
    sc.wall(left, 0, 0.6, Z_NEAR, Z_FAR, "#8C7A5A")
    sc.wall(right, 0, 0.6, Z_NEAR, Z_FAR, "#8C7A5A")

    # Wellen: kurze helle Striche, die beim Fahren vorbeiziehen
    for k, z in periodic(5.0):
        for j in range(3):
            X = left + 1 + (right - left - 3) * rnd(k * 3 + j, 17)
            sc.ground(X, X + 1.4, z, z + 0.3, "#8CC6E8", y=0.01)

    # --- Bootshaus hinter der Endstation ---
    z_end = Z_FAR + 100
    if ride.depot:
        z_end = ride.track.station(len(stops)) - cam + 34
        draw_boathouse(c, app, sc, z_end, MODE["faehre"][2])

    items = []
    # Wellenkämme quer über das Wasser, von hinten nach vorn mit allem anderen sortiert; bei hohem Seegang mit
    # Schaumkronen
    if sea > 0.05:
        spacing = 3.0 + 3.0 * sea
        shift = (now * 2.2) % spacing
        xs = [left + 0.6 + (right - left - 1.2) * j / 18 for j in range(19)]
        for k, z in periodic(spacing, -shift):
            if z < 2.0:
                continue

            def crest(z=z, k=k):
                tops = [(X, wave_h(X, z), z) for X in xs]
                sc.poly(tops + [(xs[-1], 0, z), (xs[0], 0, z)], "#357DAE")
                sc.poly([(X, y, z) for X, y, _ in tops] + [(X, y - 0.06 * (1 + sea), z) for X, y, _ in reversed(tops)],
                        "#7DBBE2")
                if sea > 0.6 and z < 70:
                    for j, (X, y, _) in enumerate(tops):
                        if y > sea * 0.7 and rnd(k * 20 + j, 24) < 0.3:      # Schaumkrone auf dem Kamm
                            cx, cy = sc.p(X, y, z)
                            r = sc.size(0.18 + 0.15 * rnd(k * 20 + j, 25), z)
                            c.create_oval(cx - r * 2.2, cy - r * 0.7, cx + r * 2.2, cy + r * 0.3, fill="#F4FAFF",
                                          outline="")
            items.append((z, crest))
    for k, z in periodic(11.0, 3.0):
        for side in (-1, 1):
            if rnd(k, 18 + side) < 0.3:
                continue
            X = (right + 3 + 9 * rnd(k, 20 + side)) if side > 0 else (left - 3 - 9 * rnd(k, 20 + side))

            def tree(z=z, X=X, k=k, side=side):
                sc.front(X - 0.2, X + 0.2, 0.6, 3.0, z, "#6B4A2E")
                cx, cy = sc.p(X, 4.6, z)
                r = sc.size(2.0 + 0.8 * rnd(k, 22 + side), z)
                c.create_oval(cx - r, cy - r, cx + r, cy + r, fill=["#4F8F3F", "#5E9C46", "#477F38"][(k + side) % 3],
                              outline="")
            items.append((z, tree))
    for k, z in periodic(4.0, 1.0):                                     # Schilf am Ufer
        for X in (right + 0.4, left - 0.4):
            if rnd(k, 23 + X) < 0.5:
                items.append((z, lambda z=z, X=X: sc.front(X - 0.6, X + 0.6, 0.4, 1.5, z, "#8DA24E")))
    for k, z in periodic(45.0, 20.0):                                   # Fahrwassertonnen: rot links, grün rechts
        for X, col in ((-9.0, "#D23B2E"), (12.0, "#2F9E5B")):
            def buoy(z=z, X=X, col=col):
                b = wave_h(X, z) * 0.8                                  # die Tonne tanzt auf den Wellen
                sc.front(X - 0.45, X + 0.45, b, b + 0.9, z, col)
                sc.front(X - 0.25, X + 0.25, b + 0.9, b + 1.5, z, col)
                sc.front(X - 0.45, X + 0.45, b + 0.35, b + 0.5, z, "white")
            items.append((z, buoy))

    # --- Anleger ---
    for i in range(math.floor(ride.pos) - 1, math.floor(ride.pos) + 3):
        if not 0 <= i < len(stops):
            continue
        zs = ride.track.station(i) - cam
        za, zb = zs - 12, zs + 16
        if zb < Z_NEAR or za > Z_FAR:
            continue

        def pier(zs=zs, za=za, zb=zb, name=st[stops[i]]):
            sc.ground(8.0, right, zs + 3, zs + 6, PIER, y=0.7)             # Steg zum Ufer
            sc.front(8.0, right, 0, 0.7, zs + 3, PIER_SIDE)
            sc.ground(2.8, 8.0, za, zb, PIER, y=0.7)                       # Ponton
            sc.wall(2.8, 0, 0.7, za, zb, PIER_SIDE)
            sc.front(2.8, 8.0, 0, 0.7, za, PIER_SIDE)
            if za < 50:
                for pz in range(int(za) + 1, int(zb), 2):                  # Bohlen
                    sc.ground(2.8, 8.0, pz, pz + 0.12, "#8A6542", y=0.71)
            for pz in (za + 0.6, zb - 0.6):                                # Dalben, an denen die Fähre festmacht
                sc.front(2.45, 2.85, 0, 2.2, pz, "#5A4632")
            for pz in (zs + 2, zs + 9):                                    # Wartehäuschen
                sc.front(7.2, 7.4, 0.7, 3.3, pz, "#5A6470")
            sc.ground(4.6, 8.0, zs + 2, zs + 9, "#5A6470", y=3.3)
            pole_z = zs + 12
            sc.front(2.95, 3.05, 0.7, 4.3, pole_z, "#6F7378")
            station_sign(c, app, sc, 3.1, 6.6, 2.6, 3.3, pole_z, name, MODE["faehre"][2])
            if Z_NEAR < pole_z < Z_FAR:
                # das gelbe Haltestellenschild mit grünem H
                hx, hy2 = sc.p(3.0, 4.3, pole_z)
                r = sc.size(0.45, pole_z)
                c.create_oval(hx - r, hy2 - r, hx + r, hy2 + r, fill="#F7D117", outline="#2F8F4E", width=max(1, r * 0.15))
                if r > 5:
                    c.create_text(hx, hy2, text="H", fill="#2F8F4E", font=app.font(r * 1.3 / s, "bold"))
        items.append((zb, pier))

    for z, fn in sorted((it for it in items if it[0] < z_end), key=lambda it: -it[0]):
        fn()

    # --- der eigene Bug vorn im Bild ---
    cx = (x1 + x2) / 2
    bow = [(cx - W * 0.42, y2 + 2), (cx - W * 0.17, y2 - H * 0.17), (cx, y2 - H * 0.23), (cx + W * 0.17, y2 - H * 0.17),
           (cx + W * 0.42, y2 + 2)]
    c.create_polygon([v for p in bow for v in p], fill=MODE["faehre"][3][0], outline="")
    deck = [(cx - W * 0.35, y2 + 2), (cx - W * 0.14, y2 - H * 0.145), (cx, y2 - H * 0.195), (cx + W * 0.14, y2 - H * 0.145),
            (cx + W * 0.35, y2 + 2)]
    c.create_polygon([v for p in deck for v in p], fill="#D9D4C7", outline="")
    c.create_line([v for p in bow[1:4] for v in p], fill="#7A808A", width=max(2, 4 * s))   # Reling
    c.create_line(cx, y2 - H * 0.23, cx, y2 - H * 0.31, fill="#555555", width=max(1, 3 * s))  # Fahnenstock
    c.create_polygon(cx, y2 - H * 0.31, cx + W * 0.03, y2 - H * 0.295, cx, y2 - H * 0.28, fill=MODE["faehre"][2],
                     outline="")


def draw_boathouse(c, app, sc, z, color):
    """Bootshaus: Holzhalle quer über dem Wasser, mit offenem Tor, durch das die Fähre hineinfährt."""
    if not Z_NEAR < z < Z_FAR:
        return
    sc.poly([(-44, 8.0, z), (0, 14.0, z), (44, 8.0, z)], "#7A3E2E")       # Giebeldach
    sc.front(-40, -4.5, 0, 8.0, z, "#9C6B43")
    sc.front(4.5, 40, 0, 8.0, z, "#9C6B43")
    sc.front(-4.5, 4.5, 5.6, 8.0, z, "#9C6B43")
    for X in range(-38, 40, 3):                                            # Bretter
        sc.front(X, X + 0.15, 0, 8.0 if abs(X) > 5 else 0, z, "#835735")
    sc.front(-4.5, 4.5, 0, 5.6, z, "#1E2A33")                               # Tor: drinnen ist es dunkel
    sc.front(-4.5, 4.5, 0, 0.4, z, "#2C5674")                               # Wasser im Tor
    for X in (-16, -10, 10, 16):                                           # Fenster
        sc.front(X - 1.6, X + 1.6, 3.0, 5.4, z, "#CFE8FF")
    station_sign(c, app, sc, -5.5, 5.5, 6.0, 7.6, z, "Bootshaus", color)


FIELDS = ["#E8D44D", "#9CC17F", "#B39A6B", "#D9C27A", "#7FAE62", "#E8D44D"]   # Raps, Wiese, Acker, Weizen …


def draw_country_scene(ride, c, app, x1, y1, x2, y2):
    """Bus in Brandenburg: Landstraße mit Alleen, Feldern, Kiefernwald und Windrädern; an den Haltestellen
    ein Dorf mit Häusern, manchmal einer Feldsteinkirche, und ein Wartehäuschen."""
    s = app.s
    st = app.data["stations"]
    stops = ride.stops
    cam = ride.track.at(ride.pos)
    sc = Scene(c, x1, y1, x2, y2, ride)
    hy = sc.hy
    W, H = x2 - x1, y2 - y1

    # --- Himmel, Windräder und Wald am Horizont ---
    sky = sky_colors(ride)
    band = (hy - y1) / len(sky)
    for i, col in enumerate(sky):
        c.create_rectangle(x1, y1 + i * band, x2, y1 + (i + 1) * band + 1, fill=col, outline="")
    draw_sky_extras(ride, c, app, x1, y1, x2, hy)
    turn = time.monotonic() * 1.5
    for k in range(6):
        fx = (0.1 + 0.19 * k + 0.05 * rnd(k, 200) - cam * 0.0004) % 1.2 - 0.1
        tx, th = x1 + fx * W, (0.1 + 0.05 * rnd(k, 201)) * H
        c.create_line(tx, hy, tx, hy - th, fill="#E9ECEF", width=max(2, 3 * s))
        for b in range(3):
            a = turn * (0.8 + 0.4 * rnd(k, 202)) + b * 2 * math.pi / 3
            c.create_line(tx, hy - th, tx + math.cos(a) * th * 0.45, hy - th + math.sin(a) * th * 0.45, fill="#F4F6F8",
                          width=max(1, 3 * s), capstyle="round")
        c.create_oval(tx - 3 * s, hy - th - 3 * s, tx + 3 * s, hy - th + 3 * s, fill="#C9CED6", outline="")
    pts = [(x1, hy + 1)]
    for k in range(41):                                          # Kiefernwald am Horizont
        bx = x1 + W * k / 40
        pts += [(bx, hy - (0.025 + 0.02 * rnd(k, 203)) * H), (bx + W / 80, hy - (0.012 + 0.01 * rnd(k, 204)) * H)]
    pts.append((x2, hy + 1))
    c.create_polygon([v for p in pts for v in p], fill="#3F5E3A", outline="")

    # --- Boden: Felder links und rechts ---
    c.create_rectangle(x1, hy, x2, y2, fill="#8DB86A", outline="")

    def periodic(spacing, offset=0.0):
        k = math.floor((cam + Z_NEAR - offset) / spacing)
        while True:
            z = k * spacing + offset - cam
            if z > Z_FAR:
                return
            if z >= Z_NEAR - spacing:
                yield k, z
            k += 1

    def block(z):
        """Art des Abschnitts (alle 200 m): Allee, freies Feld oder Kiefernwald."""
        r = rnd(math.floor((z + cam) / 200.0), 205)
        return "allee" if r < 0.4 else "feld" if r < 0.75 else "wald"

    for k, z in periodic(50.0):
        for side, (xa, xb) in ((1, (3.4, 300)), (-1, (-300, -6.2))):
            if block(z) == "wald":
                col = "#5E7F45"
            else:
                col = FIELDS[int(rnd(k, 206 + side) * len(FIELDS))]
            sc.ground(xa, xb, z, z + 50, col)
    # --- Landstraße ---
    sc.ground(-4.8, 2.0, Z_NEAR, Z_FAR, "#5C5E63")
    for X in (-4.6, 1.8):
        sc.ground(X - 0.06, X + 0.06, Z_NEAR, Z_FAR, "#E8E8E8", y=0.01)          # Randlinien
    for k, z in periodic(12.0):
        sc.ground(-1.47, -1.33, z, z + 6, "#F2F2F2", y=0.01)                     # Mittellinie

    z_end = Z_FAR + 100
    if ride.depot:
        z_end = ride.track.station(len(stops)) - cam + 34
        draw_depot_hall(c, app, sc, z_end, MODE["bbus"][2], "bbus")

    items = []

    def tree(z, X, k, big=True):
        def fn():
            sc.front(X - 0.22, X + 0.22, 0, 3.2, z, "#6B4A2E")
            cx, cy = sc.p(X, 5.4 if big else 3.6, z)
            r = sc.size((2.6 if big else 1.6) + 0.6 * rnd(k, 207), z)
            c.create_oval(cx - r, cy - r, cx + r, cy + r, fill=["#4F8F3F", "#5E9C46", "#477F38"][k % 3], outline="")
        items.append((z, fn))

    def pine(z, X, k):
        def fn():
            sc.front(X - 0.15, X + 0.15, 0, 7.0, z, "#8C5A3C")
            cx, cy = sc.p(X, 8.2, z)
            r = sc.size(1.6 + 0.5 * rnd(k, 208), z)
            c.create_oval(cx - r * 1.1, cy - r * 0.8, cx + r * 1.1, cy + r * 0.8, fill="#355E35", outline="")
        items.append((z, fn))

    for k, z in periodic(9.0, 2.0):
        kind = block(z)
        if kind == "allee":
            tree(z, 3.3, k)
            tree(z + 4.5, -6.1, k + 1)
        elif kind == "feld" and rnd(k, 209) < 0.12:
            tree(z, (1 if rnd(k, 210) < 0.5 else -1) * (14 + 30 * rnd(k, 211)), k, big=False)
    for k, z in periodic(4.0, 1.0):
        if block(z) == "wald":
            for j in range(2):
                pine(z + 2 * j, 5 + 25 * rnd(k * 2 + j, 212), k + j)
                pine(z + 1 + 2 * j, -8 - 25 * rnd(k * 2 + j, 213), k + j + 1)
    for k, z in periodic(50.0, 10.0):                                            # Leitpfosten
        for X in (2.5, -5.3):
            items.append((z, lambda z=z, X=X: (sc.front(X - 0.08, X + 0.08, 0, 1.0, z, "#F4F4F4"),
                                               sc.front(X - 0.08, X + 0.08, 0.7, 0.85, z, "#1E1E1E"))))

    # --- Dörfer an den Haltestellen ---
    colors = ["#F2EEE6", "#E8C9A0", "#D9A68C", "#E6DDB8", "#C7D3DD"]
    for i in range(math.floor(ride.pos) - 1, math.floor(ride.pos) + 3):
        if not 0 <= i < len(stops):
            continue
        zs = ride.track.station(i) - cam
        if zs + 50 < Z_NEAR or zs - 40 > Z_FAR:
            continue
        name = st[stops[i]]
        # in der Stadt (kurze Fahrzeiten) eine ganze Häuserzeile, auf dem Land nur ein kleines Dorf
        gaps = [ride.travel_time(i) if i + 1 < len(stops) else None, ride.travel_time(i - 1) if i > 0 else None]
        town = all(g is not None and g < 3 for g in gaps)
        for j in range(4 if town else 2):                        # Häuser mit Giebel zur Straße
            for side in (1, -1):
                hz = (zs - 24 if town else zs - 8) + j * 14 + 4 * rnd(i * 10 + j, 214 + side)
                if rnd(i * 10 + j, 216 + side) < 0.35:
                    continue
                xa = 9.0 if side > 0 else -12.0
                xb = xa + 7.0 * side
                col = colors[int(rnd(i * 10 + j, 218 + side) * len(colors))]

                def house(hz=hz, xa=xa, xb=xb, col=col):
                    lo, hi = min(xa, xb), max(xa, xb)
                    sc.wall(xa, 0, 3.2, hz, hz + 8, col)
                    sc.wall(xa, 3.2, 3.7, hz, hz + 8, "#A8432F")            # Dachkante (das Dach liegt höher als das Auge)
                    sc.front(lo, hi, 0, 3.2, hz, col)
                    sc.poly([(lo, 3.2, hz), (hi, 3.2, hz), ((lo + hi) / 2, 6.0, hz)], "#B5432F")
                    sc.front(lo + 1.2, lo + 2.4, 1.2, 2.4, hz - 0.01, "#7E97AD")
                    sc.front(hi - 2.4, hi - 1.2, 1.2, 2.4, hz - 0.01, "#7E97AD")
                items.append((hz, house))
        if rnd(i, 220) < 0.45:                                   # Feldsteinkirche mit Turm
            kz = zs + 34

            def church(kz=kz):
                sc.wall(-12.0, 0, 5.0, kz, kz + 14, "#A39A8C")
                sc.front(-19.0, -12.0, 0, 5.0, kz, "#A39A8C")
                sc.poly([(-19.0, 5.0, kz), (-12.0, 5.0, kz), (-15.5, 8.5, kz)], "#7A3E2E")
                sc.front(-17.6, -13.4, 0, 12.0, kz - 0.5, "#9A9183")
                sc.poly([(-17.8, 12.0, kz - 0.5), (-13.2, 12.0, kz - 0.5), (-15.5, 16.5, kz - 0.5)], "#5A4A3A")
                sc.front(-16.0, -15.0, 8.0, 10.0, kz - 0.51, "#3A3A3A")
            items.append((kz - 0.5, church))

        def stop(zs=zs, name=name):
            sc.ground(2.0, 3.6, zs - 12, zs + 18, "#5C5E63")                  # Busbucht
            for wz in (zs + 3, zs + 8):                                       # Wartehäuschen aus Holz
                sc.front(4.0, 4.2, 0, 2.6, wz, "#7A5230")
                sc.front(6.6, 6.8, 0, 2.6, wz, "#7A5230")
            sc.ground(3.8, 7.0, zs + 3, zs + 8, "#8C5A3C", y=2.6)
            sc.wall(6.8, 0, 2.6, zs + 3, zs + 8, "#A47B52")
            pole_z = zs + 12
            sc.front(2.95, 3.05, 0, 3.6, pole_z, "#6F7378")
            station_sign(c, app, sc, 3.1, 6.6, 2.0, 2.7, pole_z, name, MODE["bbus"][2])
            if Z_NEAR < pole_z < Z_FAR:
                hx, hy2 = sc.p(3.0, 3.6, pole_z)
                r = sc.size(0.45, pole_z)
                c.create_oval(hx - r, hy2 - r, hx + r, hy2 + r, fill="#F7D117", outline="#2F8F4E", width=max(1, r * 0.15))
                if r > 5:
                    c.create_text(hx, hy2, text="H", fill="#2F8F4E", font=app.font(r * 1.3 / s, "bold"))
        items.append((zs + 18, stop))

    for z, fn in sorted((it for it in items if it[0] < z_end), key=lambda it: -it[0]):
        fn()


def draw_rail_scene(ride, c, app, x1, y1, x2, y2):
    """Strecke für S-Bahn, U-Bahn, Regio und ICE. Jede Station hat ihren Abschnitt (±30 m), der im Tunnel,
    ebenerdig oder auf dem Viadukt liegt; an den Übergängen gibt es Tunnelportale bzw. Rampen."""
    kind = ride.kind
    st = app.data["stations"]
    stops = ride.stops
    n = len(stops)
    levels = ride.levels
    cam = ride.track.at(ride.pos)
    sc = Scene(c, x1, y1, x2, y2, ride)
    hy = sc.hy

    def level(k):
        return levels[max(0, min(n - 1, k))]

    # Himmel, Wiese und Hügel – im Tunnel verdecken Wände und Decke alles davon
    sky = sky_colors(ride)
    band = (hy - y1) / len(sky)
    for i, col in enumerate(sky):
        c.create_rectangle(x1, y1 + i * band, x2, y1 + (i + 1) * band + 1, fill=col, outline="")
    draw_sky_extras(ride, c, app, x1, y1, x2, hy)
    c.create_rectangle(x1, hy, x2, y2, fill="#86B86A", outline="")
    pts = [(x1, hy)]
    for k in range(13):
        pts.append((x1 + (x2 - x1) * k / 12, hy - (0.02 + 0.05 * rnd(k, 5)) * (y2 - y1)))
    pts.append((x2, hy))
    c.create_polygon([v for p in pts for v in p], fill="#6FA35C", outline="", smooth=True)

    z_end = Z_FAR + 100
    zd = ride.track.station(n) - cam
    if ride.depot:
        z_end = zd + 30                    # dahinter verdecken Prellbock und Erdwall bzw. Tunnelende alles

    # Abschnitte von hinten nach vorn
    regions = []
    tr = ride.track
    k = math.floor(tr.pos_of(cam + Z_NEAR) + 0.5)
    while True:
        za = tr.mid(k) - cam
        if za > min(Z_FAR, z_end):
            break
        regions.append((k, za, min(tr.mid(k + 1) - cam, Z_FAR, z_end), level(k)))
        k += 1
    for idx in range(len(regions) - 1, -1, -1):
        k, za, zb, lv = regions[idx]
        has_end = ride.depot and zb >= z_end - 0.01
        draw_rail_region(ride, c, app, sc, k, max(za, Z_NEAR), zb, lv, st, stops,
                         (lambda lv=lv: draw_siding(c, app, sc, zd, z_end, kind, lv)) if has_end else None)
        if idx > 0 and za > Z_NEAR:
            draw_transition(sc, za, lv, regions[idx - 1][3])


def draw_transition(sc, z, far, near):
    """Übergang zwischen zwei Abschnitten bei Entfernung z (vom näheren aus gesehen)."""
    if far == near or near == "tunnel":
        return                                              # aus dem Tunnel heraus sieht man keine Kante
    concrete = "#8F8A80"
    if far == "tunnel":
        low = ELEV if near == "elevated" else 0.0
        grass = "#6E8F57"
        # begrünter Erdwall, in dem der Tunnel verschwindet, mit Betonrahmen um die Öffnung
        sc.front(-60, -3.0, low, 4.0, z + 0.5, grass)
        sc.front(3.0, 60, low, 4.0, z + 0.5, grass)
        sc.front(-9.0, 9.0, 4.0, 6.0, z + 0.5, grass)
        sc.front(-4.6, -3.0, low, 6.2, z, concrete)
        sc.front(3.0, 4.6, low, 6.2, z, concrete)
        sc.front(-3.0, 3.0, 4.6, 6.2, z, concrete)
        if low < 0:
            sc.front(-3.0, 3.0, low, 0, z, concrete)
    else:
        sc.front(-300, 300, ELEV, 0, z, "#9C8B73")          # Rampe zwischen Viadukt und ebenem Gleis


def draw_rail_region(ride, c, app, sc, k, za, zb, lv, st, stops, after_ground=None):
    s = app.s
    kind = ride.kind
    n = len(stops)
    cam = ride.track.at(ride.pos)
    tunnel = lv == "tunnel"

    def periodic(spacing, offset=0.0):
        """Positionen (Index, Entfernung) von Dingen alle ``spacing`` Meter, nur in diesem Abschnitt."""
        j = math.floor((cam + za - offset) / spacing)
        while True:
            z = j * spacing + offset - cam
            if z > zb:
                return
            if z >= za - 0.01:
                yield j, z
            j += 1

    # --- Boden, Tunnel bzw. Viadukt ---
    background = []
    if tunnel:
        if zb >= Z_FAR - 0.01:
            sc.front(-3.0, 3.0, 0, 4.6, Z_FAR - 0.1, "#0E1013")       # der Tunnel geht im Dunkeln weiter
        sc.wall(-3.0, 0, 4.6, za, zb, "#2A2B2E")
        sc.wall(3.0, 0, 4.6, za, zb, "#2A2B2E")
        sc.ground(-3.0, 3.0, za, zb, "#1E1F22", y=4.6)
        sc.ground(-3.0, 3.0, za, zb, "#3A3632")
    elif lv == "ground":
        sc.ground(-300, 300, za, zb, "#86B86A")
        sc.ground(-5.6, 2.2, za, zb, "#8E8578")
    else:
        # unten die Stadt mit Straße und Häusern, oben das Viadukt mit Geländer
        sc.ground(-300, 300, za, zb, "#A9A39A", y=ELEV)
        sc.ground(-4.0, 1.0, za, zb, "#6C6E73", y=ELEV + 0.01)
        colors = ["#D9B38C", "#C98D7A", "#E6D3A3", "#B7C3C9", "#D7A9A0", "#C2B59B"]
        for j, z in periodic(14.0):
            for X in (-14.0, 11.0):
                height = 14 + 8 * rnd(j, 7 + X)
                col = colors[int(rnd(j, 9 + X) * len(colors))]
                background.append((z + 12, lambda z=z, X=X, height=height, col=col:
                                   sc.wall(X, ELEV, ELEV + height, z, min(z + 12, zb), col)))
        for j, z in periodic(15.0, 5.0):
            background.append((z, lambda z=z: (sc.front(-6.0, -5.3, ELEV, 0, z, "#8A847A"),
                                               sc.front(2.0, 2.7, ELEV, 0, z, "#8A847A"))))
    for z, fn in sorted(background, key=lambda it: -it[0]):
        fn()
    if lv == "elevated":
        sc.ground(-5.9, 2.7, za, zb, "#8C8780")
        sc.ground(-5.6, 2.2, za, zb, "#8E8578", y=0.01)

    # --- Gleise ---
    wood = "#3D3B39" if tunnel else "#6B5444"
    for j, z in periodic(2.0):
        sc.ground(-1.25, 1.25, z, min(z + 0.35, zb), wood, y=0.02)
        if not tunnel:
            sc.ground(-5.05, -2.55, z, min(z + 0.35, zb), wood, y=0.02)    # Nachbargleis
    for X in (-0.75, 0.75):
        sc.ground(X - 0.05, X + 0.05, za, zb, "#D6D6D6", y=0.06)
    if not tunnel:
        for X in (-4.55, -3.05):
            sc.ground(X - 0.05, X + 0.05, za, zb, "#C8C8C8", y=0.06)
    if kind in ("sbahn", "ubahn"):
        sc.ground(1.45, 1.6, za, zb, "#7C7C7C", y=0.15)                     # Stromschiene
    if lv == "elevated":
        sc.wall(2.75, 0, 1.1, za, zb, "#5F646B")                           # Geländer
        sc.wall(-5.95, 0, 1.1, za, zb, "#5F646B")
    if after_ground:
        after_ground()

    # --- Dinge am Rand ---
    items = []
    if kind in ("regio", "ice") and not tunnel:
        sc.line(0, 5.6, za, zb, fill="#2E2E2E", width=max(1, 2 * s))
        for j, z in periodic(30.0, 7.0):
            items.append((z, lambda z=z: (sc.front(-2.92, -2.68, 0, 6.3, z, "#5A5F66"),
                                          sc.front(-2.8, 0.2, 5.75, 5.95, z, "#5A5F66"))))
    zs = ride.track.station(k) - cam
    in_station = 0 <= k < n
    if tunnel:
        for j, z in periodic(8.0):
            if in_station and abs(z - zs) < 40:
                continue                    # in der Bahnhofshalle ist es ohnehin hell
            items.append((z, lambda z=z: (sc.wall(-2.98, 3.5, 3.8, z, z + 1.4, "#FFE9A8"),
                                          sc.wall(2.98, 3.5, 3.8, z, z + 1.4, "#FFE9A8"))))
    elif lv == "ground":
        for j, z in periodic(13.0, 4.0):
            if rnd(j, 1) < 0.35:
                continue
            X = (-1 if rnd(j, 2) < 0.5 else 1) * (10.0 + 6 * rnd(j, 4))

            def tree(z=z, X=X, j=j):
                sc.front(X - 0.18, X + 0.18, 0, 2.4, z, "#6B4A2E")
                cx, cy = sc.p(X, 4.0, z)
                r = sc.size(1.9 + 0.6 * rnd(j, 6), z)
                c.create_oval(cx - r, cy - r, cx + r, cy + r, fill=["#4F8F3F", "#5E9C46", "#477F38"][j % 3],
                              outline="")
            items.append((z, tree))
    if in_station:
        pa, pb = max(zs - 12, za), min(zs + 28, zb)
        if pb > pa:
            items.append((pb, lambda: draw_platform(c, app, sc, ride, k, zs, pa, pb, lv, st[stops[k]])))
    for z, fn in sorted(items, key=lambda it: -it[0]):
        fn()


def draw_platform(c, app, sc, ride, i, zs, za, zb, lv, name):
    """Bahnsteig rechts neben dem Gleis – in der Bahnhofshalle, ebenerdig oder oben auf dem Viadukt."""
    if lv == "tunnel":
        # helle, gekachelte Bahnhofshalle statt Tunnel
        tiles = ["#D8E2D0", "#E3D9C6", "#CFDDE6", "#E6D0CF"][i % 4]
        sc.wall(8.0, 0, 4.8, za, zb, tiles)
        sc.wall(-3.0, 0, 4.6, za, zb, tiles)
        sc.ground(-3.0, 8.0, za, zb, "#EFEDE6", y=4.7)
        for lz in range(int(za), int(zb), 6):
            sc.ground(-1.0, 6.0, lz, lz + 1.2, "#FFF6D8", y=4.68)
    if lv == "elevated":
        sc.ground(2.7, 8.4, za, zb, "#8C8780")                 # Viadukt ist am Bahnhof breiter
        sc.wall(8.4, 0, 1.1, za, zb, "#5F646B")
    sc.ground(2.0, 8.0, za, zb, "#B9B2A6", y=1.0)
    sc.wall(2.0, 0, 1.0, za, zb, "#8C857A")
    sc.ground(2.0, 2.4, za, zb, "#F4F4F4", y=1.01)
    sc.front(2.0, 8.0, 0, 1.0, za, "#8C857A")                     # Stirnseite am Bahnsteiganfang
    if lv != "tunnel":
        for pz in range(int(za) + 4, int(zb), 9):
            sc.front(5.0, 5.18, 1.0, 4.3, pz, "#6F7378")
        sc.ground(2.8, 8.0, za, zb, "#7A8088", y=4.3)
    station_sign(c, app, sc, 2.7, 7.0, 2.4, 3.4, zs + 14, name, MODE[ride.kind][2])


def draw_depot_hall(c, app, sc, z, color, kind):
    """Betriebshof: große Halle quer zur Straße, mit offenen Toren und abgestellten Fahrzeugen."""
    if not Z_NEAR < z < Z_FAR:
        return
    sc.front(-16, 16, 0, 9.5, z, "#B9A88E")
    sc.front(-16.5, 16.5, 9.5, 10.4, z, "#7A6A55")
    body = MODE[kind][3][0]
    for gx in (-11.0, -4.5, 2.0, 8.5):
        sc.front(gx, gx + 5.0, 0, 6.0, z, "#2E3238")
        sc.front(gx + 0.6, gx + 4.4, 0.4, 3.4, z, body)                  # Fahrzeug von vorn
        sc.front(gx + 1.0, gx + 4.0, 1.9, 3.0, z, "#CFE8FF")              # Frontscheibe
    station_sign(c, app, sc, -6.5, 6.5, 7.0, 8.9, z, "Betriebshof", color)


def draw_siding(c, app, sc, zd, z_end, kind, level="ground"):
    """Abstellgleis: Prellbock am Gleisende, daneben abgestellte Züge (im Tunnel nur das Tunnelende)."""
    if level == "tunnel":
        sc.front(-3.0, 3.0, 0, 4.6, z_end, "#3A3B3E")                     # Tunnelende
    else:
        low = ELEV if level == "elevated" else 0.0
        sc.front(-40, 40, low, 3.2, z_end, "#5E8B4C")                     # Erdwall mit Büschen
        for k in range(-6, 7):
            cx, cy = sc.p(k * 3.2, 3.2, z_end)
            r = sc.size(1.8, z_end)
            c.create_oval(cx - r, cy - r, cx + r, cy + r, fill="#4F7F3F", outline="")
        # abgestellte Züge auf den Nachbargleisen (auf dem Viadukt ist dafür kein Platz)
        body, accent = MODE[kind][3]
        for x1, x2 in ((4.4, 7.0), (-8.0, -5.4)) if level != "elevated" else ():
            sc.ground(x1 + 0.3, x1 + 0.4, zd - 30, z_end, "#C8C8C8", y=0.06)
            sc.ground(x2 - 0.4, x2 - 0.3, zd - 30, z_end, "#C8C8C8", y=0.06)
            near_x = x1 if x1 > 0 else x2
            sc.wall(near_x, 0.6, 3.9, zd + 8, z_end - 1, body)
            sc.wall(near_x, 0.6, 1.0, zd + 8, z_end - 1, accent)
            side = 0.02 if near_x < 0 else -0.02
            wz = zd + 10
            while wz < z_end - 3:                                          # Fensterreihe
                sc.wall(near_x + side, 2.2, 3.3, wz, wz + 2.4, "#CFE8FF")
                wz += 3.6
            sc.front(x1, x2, 0.6, 3.9, zd + 8, body)
            sc.front(x1 + 0.4, x2 - 0.4, 2.3, 3.4, zd + 8, "#2B3440")
    # Prellbock: rot-weiß am Gleisende
    zb = z_end - 1.5
    sc.front(-1.1, 1.1, 0, 1.3, zb, "#C62828")
    for k in range(4):
        sc.front(-1.1 + k * 0.55, -0.85 + k * 0.55, 0.2, 1.1, zb, "white")
    sc.front(-0.9, 0.9, 1.3, 1.6, zb, "#3A3A3A")


def station_sign(c, app, sc, xa, xb, ya, yb, z, name, border):
    """Stationsschild, dem Fahrer zugewandt; der Name wird mit der Entfernung größer."""
    if not Z_NEAR + 0.5 < z < Z_FAR:
        return
    sc.front(xa, xb, ya, yb, z, "white", border)
    (ax, ay), (bx, by) = sc.p(xa, yb, z), sc.p(xb, ya, z)
    height = by - ay
    if height < 9:
        return
    px = height * 0.5 / app.s
    font = app.font(px, "bold")
    while font.measure(name) > (bx - ax) * 0.92 and px > 6:
        px *= 0.85
        font = app.font(px, "bold")
    c.create_text((ax + bx) / 2, (ay + by) / 2, text=name, fill="#1E2A38", font=font)


def round_button(app, c, cx, cy, r, color, symbol, label, enabled, callback, glow=False):
    """Echter runder Knopf im Armaturenbrett."""
    s = app.s
    col = color if enabled else "#4B5058"
    c.create_oval(cx - r - 4 * s, cy - r - 4 * s + 4 * s, cx + r + 4 * s, cy + r + 4 * s + 4 * s, fill="#1B1E23",
                  outline="")
    if glow:
        c.create_oval(cx - r - 7 * s, cy - r - 7 * s, cx + r + 7 * s, cy + r + 7 * s, fill="", outline="#7FD4FF",
                      width=3 * s)
    c.create_oval(cx - r - 3 * s, cy - r - 3 * s, cx + r + 3 * s, cy + r + 3 * s, fill="#8B9099", outline="")
    c.create_oval(cx - r, cy - r, cx + r, cy + r, fill=darker(col, 0.8), outline="")
    c.create_oval(cx - r * 0.86, cy - r * 0.92, cx + r * 0.86, cy + r * 0.8, fill=col, outline="")
    c.create_oval(cx - r * 0.5, cy - r * 0.75, cx + r * 0.1, cy - r * 0.45, fill=tint(col, 0.45), outline="")
    fg = text_color_for(col) if enabled else "#7A808A"
    c.create_text(cx, cy, text=symbol, font=app.font(r * 0.75 / s if len(symbol) <= 2 else r * 0.42 / s, "bold"),
                  fill=fg)
    c.create_text(cx, cy + r + 14 * s, text=label, font=app.font(13, "bold"), fill="#C9CED6" if enabled else "#6B7079")
    if enabled:
        app.hit(cx - r - 6 * s, cy - r - 6 * s, cx + r + 6 * s, cy + r + 22 * s, callback)


def draw_gauge(app, c, cx, cy, radius, speed, vmax):
    """Tacho mit Nadel und Ziffern."""
    s = app.s
    c.create_oval(cx - radius - 8 * s, cy - radius - 8 * s, cx + radius + 8 * s, cy + radius + 8 * s,
                  fill="#15181C", outline="#8B9099", width=3 * s)
    a0, a1 = math.radians(225), math.radians(-45)     # von links unten über oben nach rechts unten
    steps = 5
    for i in range(steps * 2 + 1):
        a = a0 + (a1 - a0) * i / (steps * 2)
        r1 = radius * (0.78 if i % 2 == 0 else 0.86)
        c.create_line(cx + math.cos(a) * r1, cy - math.sin(a) * r1, cx + math.cos(a) * radius * 0.95,
                      cy - math.sin(a) * radius * 0.95, fill="#E6E6E6", width=max(1, (2.5 if i % 2 == 0 else 1.2) * s))
        if i % 2 == 0:
            v = round(vmax * i / (steps * 2))
            c.create_text(cx + math.cos(a) * radius * 0.6, cy - math.sin(a) * radius * 0.6, text=str(v),
                          font=app.font(max(9, radius * 0.14 / s), "bold"), fill="#E6E6E6")
    frac = max(0.0, min(1.0, speed / vmax))
    a = a0 + (a1 - a0) * frac
    c.create_line(cx, cy, cx + math.cos(a) * radius * 0.88, cy - math.sin(a) * radius * 0.88, fill="#FF5A3C",
                  width=max(2, 4 * s), capstyle="round")
    c.create_oval(cx - 7 * s, cy - 7 * s, cx + 7 * s, cy + 7 * s, fill="#C9CED6", outline="")
    c.create_text(cx, cy + radius * 0.62, text=f"{round(speed)} km/h", font=app.font(max(9, radius * 0.13 / s), "bold"),
                  fill=LED)


# --------------------------------------------------------------------------
# Waschanlage (Taste W auf dem Abstellgleis bzw. Betriebshof)
# --------------------------------------------------------------------------

WASH_TIME = 10.0        # Sekunden für eine Runde durch die Waschanlage
WASH_START = -14.0      # so viele Meter vor dem Tor geht es los (das Schild ist dann gut zu sehen)
# Ende jedes Schritts in Sekunden – passend dazu, wann man an Wasserbogen, Bürsten usw. vorbeifährt
WASH_PHASES = [(2.2, "Einfahrt in die Waschanlage"), (4.3, "Wasser marsch!"), (6.9, "Die Bürsten schrubben …"),
               (8.1, "Abspülen"), (WASH_TIME, "Trocknen")]
# Stationen in der Halle (Meter hinter dem Tor): Wasserbogen, zwei Bürstenpaare, Spülbogen, Gebläse
WASH_SPRAY, WASH_BRUSHES, WASH_RINSE, WASH_BLOWER, WASH_EXIT = 9.0, (18.0, 22.0), 30.0, 37.0, 44.0


def wash_phase(t):
    """Text zum Waschschritt nach t Sekunden."""
    return next(text for end, text in WASH_PHASES if t < end or end == WASH_TIME)


def wash_phase_start(text):
    return ([0.0] + [end for end, _ in WASH_PHASES])[[t for _, t in WASH_PHASES].index(text)]


def draw_wash(ride, c, app, x1, y1, x2, y2, t):
    """Fahrt durch die Waschanlage: Halle mit Wasserbögen und drehenden Bürsten, Schaum und Tropfen auf der Scheibe."""
    s = app.s
    sc = Scene(c, x1, y1, x2, y2)
    cam = WASH_START + (WASH_EXIT - WASH_START) * min(1.0, t / WASH_TIME)
    phase = wash_phase(t)

    # draußen: Himmel und Hof, dann die Halle
    sky = ["#9CC8EA", "#B4D5EF", "#CCE3F4"]
    band = (sc.hy - y1) / len(sky)
    for i, col in enumerate(sky):
        c.create_rectangle(x1, y1 + i * band, x2, y1 + (i + 1) * band + 1, fill=col, outline="")
    c.create_rectangle(x1, sc.hy, x2, y2, fill="#9A968E", outline="")
    za, zb = max(-cam, Z_NEAR), WASH_EXIT - cam                     # hinten durch die Ausfahrt sieht man nach draußen
    sc.wall(-3.2, 0, 4.8, za, zb, "#B9C4CC")
    sc.wall(3.2, 0, 4.8, za, zb, "#B9C4CC")
    sc.ground(-3.2, 3.2, za, zb, "#8F9BA5", y=4.8)
    ferry = ride.kind == "faehre"                                   # die Fähre schwimmt durch die Waschanlage
    sc.ground(-3.2, 3.2, za, zb, WATER if ferry else "#5E666E")
    for k in range(0, int(WASH_EXIT), 3):                           # nasse Rinnen im Boden bzw. Wellen
        sc.ground(-3.2, 3.2, k - cam, k - cam + 0.25, "#5FA3D0" if ferry else "#4C545C", y=0.01)
    for k in range(2, int(WASH_EXIT), 6):                           # Lampen an der Decke
        sc.ground(-0.6, 0.6, k - cam, k - cam + 1.5, "#E8F4FF", y=4.78)
    if ride.kind not in ("bus", "faehre", "bbus"):
        for X in (-0.75, 0.75):
            sc.ground(X - 0.05, X + 0.05, za, zb, "#C8C8C8", y=0.06)

    items = []

    def arch(z, color):
        sc.front(-3.0, -2.75, 0, 4.4, z, color)
        sc.front(2.75, 3.0, 0, 4.4, z, color)
        sc.front(-3.0, 3.0, 4.15, 4.4, z, color)

    def spray(z, active):
        arch(z, "#3D7FC1")
        if active and Z_NEAR < z < 20:
            for i in range(14):                                      # Wasserstrahlen aus den Düsen
                side = -1 if i % 2 else 1
                y0 = 0.5 + 3.6 * rnd(i, 3)
                ax, ay = sc.p(side * 2.8, y0, z)
                bx, by = sc.p(side * (0.4 + rnd(i + int(t * 8), 4)), y0 - 0.6, z - 1.5)
                c.create_line(ax, ay, bx, by, fill="#CDEBFF", width=max(1, sc.size(0.06, z)))

    def brushes(z, k):
        for X in (-2.25, 2.25):
            base, light = ("#2F6FD6", "#7FB2FF") if (X < 0) == (k == 0) else ("#D63F3F", "#FF9A8A")
            sc.front(X - 0.75, X + 0.75, 0, 4.2, z, base)
            for b in range(9):                                       # Streifen laufen nach oben: die Bürste dreht sich
                y = (b * 0.5 + t * 2.4 * (1 if X < 0 else -1)) % 4.2
                sc.front(X - 0.75, X + 0.75, y, min(4.2, y + 0.18), z, light)
            sc.front(X - 0.08, X + 0.08, 4.2, 4.8, z, "#5F646B")

    items.append((WASH_SPRAY - cam, lambda: spray(WASH_SPRAY - cam, phase == "Wasser marsch!")))
    for k, bz in enumerate(WASH_BRUSHES):
        items.append((bz - cam, lambda bz=bz, k=k: brushes(bz - cam, k)))
    items.append((WASH_RINSE - cam, lambda: spray(WASH_RINSE - cam, phase == "Abspülen")))
    items.append((WASH_BLOWER - cam, lambda: (sc.front(-3.0, 3.0, 3.9, 4.5, WASH_BLOWER - cam, "#9AA4AD"),
                                              sc.front(-2.2, 2.2, 3.95, 4.05, WASH_BLOWER - cam, "#2A3138"))))
    for z, fn in sorted(items, key=lambda it: -it[0]):
        if Z_NEAR < z < Z_FAR:
            fn()
    ze = -cam                                                        # Tor mit Schild, solange es vor uns ist
    if Z_NEAR < ze:
        sc.front(-14, -3.2, 0, 7.5, ze, "#7C8A96")
        sc.front(3.2, 14, 0, 7.5, ze, "#7C8A96")
        sc.front(-3.2, 3.2, 4.8, 7.5, ze, "#7C8A96")
        station_sign(c, app, sc, -3.0, 3.0, 5.3, 6.9, ze, "Waschanlage", "#2B7BB9")

    # --- auf der Scheibe: Tropfen und Schaum ---
    w, h = x2 - x1, y2 - y1
    wet = phase in ("Wasser marsch!", "Die Bürsten schrubben …", "Abspülen")
    if wet or phase == "Trocknen":
        n = 45 if wet else 12
        frame = int(t * 6)                                           # Tropfen wechseln ein paar Mal pro Sekunde
        for i in range(n):
            dx, dy = x1 + w * rnd(i, frame), y1 + h * rnd(i, frame + 1000)
            r = (3 + 6 * rnd(i, 7)) * s
            c.create_oval(dx - r, dy - r, dx + r, dy + r * 1.4, fill="#D6EEFF", outline="#9CC7E8")
    foam = 0.0
    if phase == "Die Bürsten schrubben …":
        foam = min(1.0, (t - wash_phase_start(phase)) / 2.0)
    elif phase == "Abspülen":
        foam = max(0.0, 1.0 - (t - wash_phase_start(phase)) / 1.0)
    for i in range(int(34 * foam)):
        fx, fy = x1 + w * (0.05 + 0.9 * rnd(i, 21)), y1 + h * (0.25 + 0.75 * rnd(i, 22))
        r = (18 + 30 * rnd(i, 23)) * s
        c.create_oval(fx - r, fy - r * 0.8, fx + r, fy + r * 0.8, fill="#FAFCFF", outline="#DCE6EE")
    if phase == "Trocknen":
        # der Scheibenwischer wischt hin und her
        px, py = x1 + w * 0.32, y2 - 6 * s
        a = math.radians(-160 + 120 * (0.5 + 0.5 * math.sin((t - wash_phase_start(phase)) * 5)))
        length = w * 0.36
        c.create_line(px, py, px + math.cos(a) * length, py + math.sin(a) * length, fill="#1B1E23",
                      width=max(3, 7 * s), capstyle="round")


def draw_sea_badge(c, app, x, y, amp):
    """Kleine Anzeige „Seegang: leicht“ mit Wellen-Symbol (oben links im Fenster)."""
    s = app.s
    text = "Seegang: " + sea_name(amp)
    f = app.font(17, "bold")
    tw = f.measure(text) + 70 * s
    round_rect(c, x, y, x + tw, y + 40 * s, 20 * s, fill="#1E2A38", outline="")
    for j in range(2):                                                  # zwei kleine Wellen
        pts = []
        for k in range(9):
            u = k / 8
            pts += [x + 16 * s + u * 30 * s, y + (15 + 10 * j) * s - math.sin(u * 2 * math.pi) * (2 + 4 * amp) * s]
        c.create_line(*pts, fill="#7DBBE2", width=max(1, 2.5 * s), smooth=True)
    c.create_text(x + 56 * s, y + 20 * s, text=text, anchor="w", font=f, fill=LED)


# --------------------------------------------------------------------------
# Wetter und Feiertage im Cockpit: Regen, Gewitter, Schnee; Weihnachtsschlitten (20.–27.12.) und Feuerwerk
# (30.12.–1.1.). Das Wetter wird je Fahrt ausgelost.
# --------------------------------------------------------------------------

SKY = ["#6FB6EA", "#82C0EE", "#96CAF1", "#AAD4F4", "#BFDFF6", "#D4EAF9"]
DUSK_SKY = ["#121A3A", "#1C2650", "#2C3666", "#4A4676", "#7A587A", "#B8746A"]   # Abendhimmel für das Feuerwerk
WEATHERS = ["klar", "regen", "gewitter", "schnee"]
WEATHER_TINT = {"regen": ("#8A939E", 0.6), "gewitter": ("#4E5561", 0.75), "schnee": ("#D5DAE0", 0.7)}
PHENOMENA = ["sonne", "regen", "gewitter", "schnee", "regenbogen"]   # Wettertaste G: eins davon zufällig
WEATHER_NAMES = {"klar": "Klar", "sonne": "Sonnenschein", "regen": "Regen", "gewitter": "Gewitter",
                 "schnee": "Schnee", "regenbogen": "Regenbogen"}
PRECIPITATION = ("regen", "gewitter", "schnee")
RAINBOW = ["#E8483B", "#F28C28", "#F7D117", "#4CAF50", "#2F80ED", "#4B3FA8", "#8E44AD"]
FIREWORK_COLORS = ["#FF4D4D", "#FFD84D", "#4DD2FF", "#7CFF6B", "#FF7AE6", "#FFFFFF", "#FF9A3C"]


def weather_weights(month):
    """Wahrscheinlichkeiten für klar, Regen, Gewitter, Schnee je Monat (Schnee nur im Winter, Gewitter im Sommer)."""
    if month in (12, 1, 2):
        return [4.0, 1.6, 0.2, 2.6]
    if month in (3, 11):
        return [4.5, 2.2, 0.3, 0.9]
    if month in (6, 7, 8):
        return [5.0, 1.6, 1.5, 0.0]
    return [5.0, 2.0, 0.7, 0.0]


def holiday(today):
    """'weihnachten' vom 20. bis 27.12., 'silvester' vom 30.12. bis 1.1., sonst None."""
    md = (today.month, today.day)
    if (12, 20) <= md <= (12, 27):
        return "weihnachten"
    if md >= (12, 30) or md == (1, 1):
        return "silvester"
    return None


def roll_weather(today, rng=random):
    """Wetter und Feuerwerk für eine Fahrt auslosen: (Wetter, Feuerwerk ja/nein)."""
    weather = rng.choices(WEATHERS, weights=weather_weights(today.month))[0]
    fireworks = holiday(today) == "silvester"           # an Silvester bei jeder Fahrt
    if fireworks and weather in ("regen", "gewitter"):
        weather = "klar"                                # Silvester-Feuerwerk nur bei trockenem Wetter
    return weather, fireworks


def sky_colors(ride):
    """Himmelsfarben (oben → Horizont) je nach Wetter; beim Silvester-Feuerwerk Abendhimmel."""
    if getattr(ride, "fireworks", False):
        return DUSK_SKY
    tint_ = WEATHER_TINT.get(getattr(ride, "weather", "klar"))
    return [mix(col, tint_[0], tint_[1]) for col in SKY] if tint_ else SKY


def outdoors(ride):
    """Sieht man gerade den Himmel? (nicht im Tunnel und nicht in der Waschanlage)"""
    if ride.washing:
        return False
    if ride.kind in ("sbahn", "ubahn", "regio", "ice"):
        lv = ride.levels
        k = len(lv) - 1 if ride.depot else max(0, min(len(lv) - 1, math.floor(ride.pos + 0.5)))
        return lv[k] != "tunnel"
    return True


def weather_active(ride):
    """Muss das Cockpit dauernd neu gezeichnet werden (fallender Regen, Schlitten, Feuerwerk)?"""
    return (ride.weather in PRECIPITATION or ride.fireworks or holiday(ride.app.today) == "weihnachten") and outdoors(ride)


def draw_sky_extras(ride, c, app, x1, y1, x2, hy, now=None):
    """Was am Himmel passiert (gleich nach dem Himmel gezeichnet, also hinter Bäumen und Häusern):
    Blitze, Weihnachtsschlitten, Sterne und Feuerwerk."""
    if not getattr(ride, "cockpit", False) or not hasattr(ride, "weather"):
        return
    s = app.s
    now = time.monotonic() if now is None else now
    if ride.fireworks:
        for k in range(40):                                  # Sterne am Abendhimmel
            sx, sy = x1 + (x2 - x1) * rnd(k, 350), y1 + (hy - y1) * 0.55 * rnd(k, 351)
            r = (0.8 + 1.2 * rnd(k, 352)) * s
            c.create_oval(sx - r, sy - r, sx + r, sy + r, fill="#FFF6D0", outline="")
        draw_fireworks(c, s, x1, y1, x2, hy, now)
    if ride.weather == "gewitter":
        draw_lightning(c, s, x1, y1, x2, hy, now)
    elif ride.weather == "sonne":
        draw_sun(c, x1 + (x2 - x1) * 0.46, y1 + (hy - y1) * 0.2, (hy - y1) * 0.09, s)
    elif ride.weather == "regenbogen":
        draw_rainbow(c, s, x1, y1, x2, hy)
    if holiday(app.today) == "weihnachten":
        draw_sleigh_flight(c, s, x1, y1, x2, hy, now)


def draw_weather(ride, c, app, x1, y1, x2, y2, now=None):
    """Regen oder Schnee vor der Scheibe (über der ganzen Landschaft im Fenster)."""
    if not outdoors(ride):
        return
    draw_precipitation(c, app.s, ride.weather, x1, y1, x2, y2, ride.speed, now)


def draw_precipitation(c, s, w, x1, y1, x2, y2, speed, now=None):
    """Regen oder Schnee im Rechteck; speed (0 … 1) neigt die Tropfen."""
    now = time.monotonic() if now is None else now
    W, H = x2 - x1, y2 - y1
    if H <= 0:
        return
    if w in ("regen", "gewitter"):
        storm = w == "gewitter"
        n, L = (130 if storm else 80), H * (0.06 if storm else 0.045)
        slant = (0.15 + 0.35 * speed) * (1.5 if storm else 1.0)
        for i in range(n):
            fall = H * (1.3 + 0.7 * rnd(i, 301))
            y = y1 + (rnd(i, 302) * (H + L) + now * fall) % (H + L)
            x = x1 + (rnd(i, 303) * W + now * W * 0.04 * slant) % W
            c.create_line(x, y - L, x - slant * L, y, fill="#DCE6F0" if i % 3 else "#B9C8D8", width=max(1, 1.4 * s))
    elif w == "schnee":
        for i in range(120):
            r = (1.6 + 2.6 * rnd(i, 311)) * s
            fall = H * (0.12 + 0.14 * rnd(i, 312)) * (1 + 0.8 * speed)
            y = y1 + (rnd(i, 313) * (H + 2 * r) + now * fall) % (H + 2 * r) - r
            x = x1 + (rnd(i, 314) * W + 18 * s * math.sin(now * (0.8 + rnd(i, 315)) + i)) % W
            c.create_oval(x - r, y - r, x + r, y + r, fill="white", outline="")


def draw_sun(c, cx, cy, r, s, rays=True):
    """Sonne mit Strahlen."""
    if rays:
        for k in range(12):
            a = k * math.pi / 6
            c.create_line(cx + math.cos(a) * r * 1.3, cy + math.sin(a) * r * 1.3, cx + math.cos(a) * r * 1.75,
                          cy + math.sin(a) * r * 1.75, fill="#FFD84D", width=max(1, r * 0.16), capstyle="round")
    c.create_oval(cx - r * 1.12, cy - r * 1.12, cx + r * 1.12, cy + r * 1.12, fill="#FFE98A", outline="")
    c.create_oval(cx - r, cy - r, cx + r, cy + r, fill="#FFD23F", outline="")


def rainbow_arc(cx, cy, r, steps=40):
    """Punkte eines Halbkreises (oben) um (cx, cy)."""
    return [v for k in range(steps + 1) for v in (cx - math.cos(math.pi * k / steps) * r,
                                                    cy - math.sin(math.pi * k / steps) * r)]


def draw_rainbow(c, s, x1, y1, x2, hy):
    """Großer Regenbogen über der Landschaft (die Enden verschwinden hinter Bäumen und Häusern)."""
    W = x2 - x1
    cx, cy = x1 + W * 0.58, hy + (hy - y1) * 0.25
    width = (hy - y1) * 0.045
    r0 = (hy - y1) * 1.05
    for j, col in enumerate(RAINBOW):
        c.create_line(rainbow_arc(cx, cy, r0 - j * width), fill=col, width=width + 1)


def draw_weather_icon(c, cx, cy, r, weather, s):
    """Kleines Wettersymbol (Sonne, Wolke mit Tropfen, Blitz oder Flocken, Regenbogen)."""
    if weather in ("klar", "sonne"):
        return draw_sun(c, cx, cy, r * 0.5, s)
    if weather == "regenbogen":
        for j, col in enumerate(RAINBOW[::2]):
            c.create_line(rainbow_arc(cx, cy + r * 0.45, r * (0.95 - j * 0.2), 16), fill=col, width=max(2, r * 0.2))
        return
    cloud = "#8A93A0" if weather == "gewitter" else "#D9DEE5"
    if weather in ("regen", "gewitter"):
        for k in (-1, 0, 1):
            x = cx + k * r * 0.4
            c.create_line(x, cy + r * 0.35, x - r * 0.15, cy + r * 0.8, fill="#7DBBE2", width=max(1, r * 0.12),
                          capstyle="round")
    if weather == "gewitter":
        c.create_polygon(cx + r * 0.05, cy + r * 0.1, cx - r * 0.25, cy + r * 0.55, cx, cy + r * 0.55,
                         cx - r * 0.15, cy + r * 0.95, cx + r * 0.3, cy + r * 0.4, cx + r * 0.05, cy + r * 0.4,
                         fill="#FFD84D", outline="")
    if weather == "schnee":
        for k in (-1, 0, 1):
            x, y = cx + k * r * 0.42, cy + r * (0.6 if k else 0.8)
            c.create_oval(x - r * 0.1, y - r * 0.1, x + r * 0.1, y + r * 0.1, fill="white", outline="")
    for ox, oy, rr in ((-0.35, 0.05, 0.32), (0.05, -0.15, 0.42), (0.42, 0.05, 0.3)):
        c.create_oval(cx + (ox - rr) * r, cy + (oy - rr) * r, cx + (ox + rr) * r, cy + (oy + rr) * r, fill=cloud,
                      outline="")
    c.create_rectangle(cx - 0.35 * r, cy - 0.05 * r, cx + 0.42 * r, cy + 0.35 * r, fill=cloud, outline="")


def draw_weather_button(ride, c, app, x2, y):
    """Knopf oben rechts im Fenster: zeigt das Wetter; antippen (oder Taste G) wechselt es."""
    s = app.s
    f = app.font(17, "bold")
    text = "G  " + WEATHER_NAMES.get(ride.weather, "Wetter")
    tw = f.measure(text) + 74 * s
    x1 = x2 - tw
    round_rect(c, x1, y, x2, y + 44 * s, 22 * s, fill="#1E2A38", outline="#3E4C5E", width=max(1, 2 * s))
    draw_weather_icon(c, x1 + 30 * s, y + 21 * s, 20 * s, ride.weather, s)
    c.create_text(x1 + 58 * s, y + 22 * s, text=text, anchor="w", font=f, fill=LED)
    app.hit(x1, y, x2, y + 44 * s, ride.change_weather)


def draw_lightning(c, s, x1, y1, x2, hy, now):
    """Ab und zu ein Blitz am Himmel (kurz, zackig)."""
    period = 5.3
    k = math.floor(now / period)
    t = now - k * period
    if rnd(k, 320) > 0.75 or not (0.0 <= t < 0.32) or (0.1 < t < 0.16):   # flackert kurz
        return
    W = x2 - x1
    x, y = x1 + W * (0.15 + 0.7 * rnd(k, 321)), y1
    pts = [(x, y)]
    steps = 7
    for j in range(1, steps + 1):
        y = y1 + (hy - y1) * 0.95 * j / steps
        x += (rnd(k * 10 + j, 322) - 0.5) * W * 0.07
        pts.append((x, y))
    flat = [v for p in pts for v in p]
    c.create_line(flat, fill="#FFF3A8", width=max(3, 9 * s), capstyle="round", joinstyle="round")
    c.create_line(flat, fill="white", width=max(1, 3 * s), capstyle="round", joinstyle="round")


def draw_fireworks(c, s, x1, y1, x2, hy, now):
    """Silvester: Raketen steigen auf und zerplatzen in bunte Sterne."""
    W = x2 - x1
    slot = 0.55
    cur = math.floor(now / slot)
    for j in range(cur - 5, cur + 1):
        if rnd(j, 330) > 0.7:
            continue
        t0 = j * slot + rnd(j, 331) * 0.4
        age = now - t0
        bx = x1 + W * (0.1 + 0.8 * rnd(j, 332))
        by = y1 + (hy - y1) * (0.2 + 0.3 * rnd(j, 333))
        color = FIREWORK_COLORS[int(rnd(j, 334) * len(FIREWORK_COLORS))]
        rise = 0.7
        if 0 <= age < rise:                                      # Rakete mit Funkenschweif
            f = age / rise
            ry = hy + (by - hy) * (1 - (1 - f) ** 2)
            c.create_line(bx, ry, bx, ry + 22 * s, fill="#FFD27A", width=max(1, 2 * s))
            c.create_oval(bx - 2.5 * s, ry - 2.5 * s, bx + 2.5 * s, ry + 2.5 * s, fill="white", outline="")
        elif rise <= age < rise + 1.8:                           # Explosion: Sterne fliegen auseinander und sinken
            a = age - rise
            R = (hy - y1) * (0.2 + 0.14 * rnd(j, 335)) * (1 - math.exp(-3.5 * a))
            fade = a / 1.8
            col = mix(color, "#1C2650", fade ** 1.5)
            n = 26
            size = max(1.0, (3.6 - 2.4 * fade) * s)
            for q in range(n):
                ang = 2 * math.pi * q / n + rnd(j, 336)
                px = bx + math.cos(ang) * R
                py = by + math.sin(ang) * R + (hy - y1) * 0.12 * a * a
                c.create_oval(px - size, py - size, px + size, py + size, fill=col, outline="")
                if a < 0.6:                                      # kurze Leuchtspur zur Mitte
                    c.create_line(px, py, bx + math.cos(ang) * R * 0.75, by + math.sin(ang) * R * 0.75
                                  + (hy - y1) * 0.12 * a * a, fill=col, width=max(1, 1.2 * s))


def draw_sleigh_flight(c, s, x1, y1, x2, hy, now):
    """20.–27.12.: Ab und zu fliegt der Weihnachtsmann mit seinem Rentierschlitten über den Himmel."""
    period, dur = 24.0, 8.0
    k = math.floor(now / period)
    t = now - k * period - 2.0
    if rnd(k, 340) > 0.8 or not (0 <= t < dur):
        return
    W = x2 - x1
    d = 1 if rnd(k, 341) < 0.5 else -1                         # von links nach rechts oder umgekehrt
    m = 0.75 * s                                                # Größe
    span = 330 * m
    f = t / dur
    x = (x1 - span if d > 0 else x2 + span) + d * (W + 2 * span) * f
    y = y1 + (hy - y1) * (0.22 + 0.25 * rnd(k, 342)) + 14 * s * math.sin(t * 2.2) - (hy - y1) * 0.12 * f
    gallop = t * 9
    # Sternenstaub hinter dem Schlitten
    for q in range(14):
        tx = x - d * (40 + q * 16) * m
        ty = y + 10 * m + math.sin(q * 1.7 + t * 4) * 6 * m
        r = (2.6 - q * 0.15) * m
        if r > 0.3:
            c.create_oval(tx - r, ty - r, tx + r, ty + r, fill="#FFE27A" if q % 2 else "white", outline="")
    # Rentiere: zwei Paare vor dem Schlitten, Rudolph mit roter Nase vorne
    deer = [(70, 0), (140, -6), (210, -12), (280, -18)]
    sx = x + d * 30 * m
    for n, (ox, oy) in enumerate(deer):
        rx, ry = x + d * ox * m, y + oy * m + 4 * m * math.sin(gallop + n)
        c.create_line(sx, y - 4 * m, rx - d * 10 * m, ry, fill="#7A4A1E", width=max(1, 1.2 * s))   # Zügel
        draw_reindeer(c, rx, ry, d, m, gallop + n * 0.8, n == len(deer) - 1)
    draw_sleigh(c, x, y, d, m)


def draw_reindeer(c, x, y, d, m, phase, rudolph):
    body = "#8B5A2B"
    for j, off in enumerate((-9, -5, 6, 10)):                   # Beine im Galopp
        sw = math.sin(phase + j * 1.6) * 7 * m
        c.create_line(x + d * off * m, y + 4 * m, x + d * off * m + d * sw, y + 15 * m, fill="#5E3A17",
                      width=max(1, 2.2 * m))
    c.create_oval(x - 14 * m, y - 6 * m, x + 14 * m, y + 7 * m, fill=body, outline="")
    hx, hy_ = x + d * 16 * m, y - 9 * m
    c.create_line(x + d * 10 * m, y - 2 * m, hx, hy_, fill=body, width=max(1, 6 * m))   # Hals
    c.create_oval(hx - 6 * m, hy_ - 5 * m, hx + 6 * m, hy_ + 4 * m, fill=body, outline="")
    for a in (-1, 1):                                              # Geweih
        bx = hx - d * 2 * m + a * 2 * m
        c.create_line(bx, hy_ - 4 * m, bx - d * 4 * m, hy_ - 14 * m, fill="#C9A26B", width=max(1, 1.6 * m))
        c.create_line(bx - d * 2 * m, hy_ - 9 * m, bx + d * 3 * m, hy_ - 13 * m, fill="#C9A26B", width=max(1, 1.4 * m))
    nx = hx + d * 6 * m
    if rudolph:
        c.create_oval(nx - 3.5 * m, hy_ - 2 * m, nx + 3.5 * m, hy_ + 5 * m, fill="#FF2A2A", outline="#FFB0B0")
    else:
        c.create_oval(nx - 2 * m, hy_, nx + 2 * m, hy_ + 3 * m, fill="#2A1A0A", outline="")


def draw_sleigh(c, x, y, d, m):
    # Kufen
    c.create_line(x - d * 34 * m, y + 16 * m, x + d * 30 * m, y + 16 * m, x + d * 38 * m, y + 8 * m,
                  fill="#E8B830", width=max(1, 3 * m), capstyle="round")
    # Sack mit Geschenken, Weihnachtsmann, Schlitten
    c.create_oval(x - d * 34 * m - 13 * m, y - 22 * m, x - d * 34 * m + 13 * m, y + 2 * m, fill="#8A5A2E", outline="")
    c.create_rectangle(x - d * 30 * m - 4 * m, y - 26 * m, x - d * 30 * m + 6 * m, y - 18 * m, fill="#3BAA5C",
                       outline="")
    c.create_oval(x - d * 6 * m - 9 * m, y - 24 * m, x - d * 6 * m + 9 * m, y - 2 * m, fill="#D62828", outline="")
    hx, hyy = x - d * 4 * m, y - 30 * m
    c.create_oval(hx - 6 * m, hyy - 6 * m, hx + 6 * m, hyy + 6 * m, fill="#F6CBA8", outline="")
    c.create_oval(hx - 6 * m + d * 2 * m, hyy, hx + 6 * m + d * 2 * m, hyy + 9 * m, fill="white", outline="")
    c.create_polygon(hx - 7 * m, hyy - 3 * m, hx + 7 * m, hyy - 3 * m, hx - d * 9 * m, hyy - 15 * m,
                     fill="#D62828", outline="")
    c.create_oval(hx - d * 9 * m - 3 * m, hyy - 18 * m, hx - d * 9 * m + 3 * m, hyy - 12 * m, fill="white", outline="")
    c.create_polygon(x - d * 30 * m, y - 8 * m, x + d * 24 * m, y - 8 * m, x + d * 32 * m, y - 18 * m,
                     x + d * 28 * m, y + 12 * m, x - d * 26 * m, y + 12 * m, fill="#B3121F", outline="")
    c.create_line(x - d * 28 * m, y - 2 * m, x + d * 26 * m, y - 2 * m, fill="#E8B830", width=max(1, 2 * m))


def draw_cockpit(ride, c, w, h):
    """Führerstand: Fenster mit Strecke, Zielanzeige oben, Armaturenbrett mit Knöpfen unten."""
    app, s = ride.app, ride.app.s
    st = app.data["stations"]
    line, kind = ride.line, ride.kind
    stops = ride.stops
    last = ride.index == len(stops) - 1
    frame = "#2B2F36"
    accent = readable(line["color"])

    top_h = 112 * s
    dash_top = h * 0.6
    pillar = 30 * s
    wx1, wy1, wx2, wy2 = pillar, top_h, w - pillar, dash_top + 30 * s
    if ride.washing:
        draw_wash(ride, c, app, wx1, wy1, wx2, wy2, ride.wash_time)
    else:
        draw_scene(ride, c, app, wx1, wy1, wx2, wy2)
        draw_weather(ride, c, app, wx1, wy1, wx2, wy2)
        if ride.kind == "faehre" and not ride.depot:
            draw_sea_badge(c, app, wx1 + 30 * s, wy1 + 26 * s, ride.sea())

    # Fensterrahmen (deckt alles ab, was über das Fenster hinausragt)
    c.create_rectangle(0, 0, w, wy1, fill=frame, outline="")
    c.create_rectangle(0, 0, wx1, h, fill=frame, outline="")
    c.create_rectangle(wx2, 0, w, h, fill=frame, outline="")
    round_rect(c, wx1 - 10 * s, wy1 - 10 * s, wx2 + 10 * s, wy2 + 10 * s, 30 * s, fill="", outline=frame, width=22 * s)
    c.create_rectangle(0, top_h - 8 * s, w, top_h - 2 * s, fill=accent, outline="")
    # Scheibenwischer (beim Trocknen in der Waschanlage bewegt er sich)
    # und bei Regen und Schnee wischt er hin und her
    if not (ride.washing and wash_phase(ride.wash_time) == "Trocknen"):
        bx, by = wx1 + (wx2 - wx1) * 0.32, wy2 - 6 * s
        length, rest = math.hypot((wx2 - wx1) * 0.2, 64 * s), math.atan2(-64 * s, -(wx2 - wx1) * 0.2)
        ang = rest
        if ride.weather in PRECIPITATION and outdoors(ride):
            ang = rest + 1.9 * (0.5 - 0.5 * math.cos(time.monotonic() * (3.2 if ride.weather == "gewitter" else 2.2)))
        c.create_line(bx, by, bx + length * math.cos(ang), by + length * math.sin(ang), fill="#1B1E23",
                      width=max(2, 5 * s), capstyle="round")

    # --- Zielanzeige an der Decke ---
    dx1, dx2 = 220 * s, w - 220 * s
    dy1, dy2 = 12 * s, top_h - 20 * s
    round_rect(c, dx1, dy1, dx2, dy2, 10 * s, fill="#0B0B0B", outline="#45494F", width=3 * s)
    badge_font = app.font(24, "bold")
    bw = draw_badge(c, dx1 + 16 * s, (dy1 + dy2) / 2, line["name"], line["color"], kind, 46 * s, badge_font)
    led_big = app.font(26, "bold")
    led_small = app.font(19, "bold")
    tx = dx1 + 16 * s + bw + 18 * s
    tw = dx2 - tx - 14 * s
    dest = "Ringfahrt ↻" if ride.ring else st[stops[-1]]
    c.create_text(tx, dy1 + 24 * s, text=fit_text(led_big, dest, tw), anchor="w", font=led_big, fill=LED)
    text, until = ride.message
    depot_name, depot_key, _ = depot_info(kind)
    if ride.washing:
        second = wash_phase(ride.wash_time)
    elif text and time.monotonic() < until:
        second = text
    elif ride.depot:
        second = f"{depot_name} – Pause. Zurück: Taste {depot_key} · Waschen: W"
    elif ride.rt_next():
        nxt, secs = ride.rt_next()
        second = f"Nächster Halt: {st[stops[nxt]]} · noch {clock_text(secs)}"
    elif last:
        second = "Einmal rund um die Stadt!" if ride.ring else "Endstation – bitte alle aussteigen"
    else:
        second = "Nächster Halt: " + st[stops[ride.index + 1]]
        minutes = ride.travel_time(ride.index)
        if minutes is not None:
            second += " · " + minutes_text(minutes)
    c.create_text(tx, dy2 - 20 * s, text=fit_text(led_small, second, tw), anchor="w", font=led_small,
                  fill="#FFD27A")

    # Kleine Knöpfe oben: Zurück und Ansicht wechseln
    def small_button(x1, label, cb):
        bw2, bh2 = 180 * s, 50 * s
        by = (top_h - 8 * s - bh2) / 2
        round_rect(c, x1, by, x1 + bw2, by + bh2, 25 * s, fill="#454A53", outline="")
        c.create_text(x1 + bw2 / 2, by + bh2 / 2, text=label, font=app.font(18, "bold"), fill="white")
        app.hit(x1, by, x1 + bw2, by + bh2, cb)
    small_button(20 * s, "◀  Zurück", ride.back)
    small_button(w - 200 * s, "F  Normale Ansicht", ride.toggle_cockpit)

    # --- Armaturenbrett ---
    c.create_polygon(0, dash_top + 40 * s, w * 0.12, dash_top, w * 0.88, dash_top, w, dash_top + 40 * s, w, h, 0, h,
                     fill="#3A3F48", outline="")
    c.create_line(w * 0.12, dash_top, w * 0.88, dash_top, fill=accent, width=max(2, 4 * s))
    pad = 22 * s
    py1, py2 = dash_top + 28 * s, h - 18 * s
    ph = py2 - py1
    inner_w = w - 2 * pad
    gap = 18 * s
    map_w = inner_w * 0.25
    gauge_w = inner_w * 0.14
    list_w = inner_w * 0.25
    btn_w = inner_w - map_w - gauge_w - list_w - 3 * gap
    x = pad

    # Bildschirm mit Netzplan
    round_rect(c, x, py1, x + map_w, py2, 14 * s, fill="#15181C", outline="#8B9099", width=2 * s)
    coords = app.data.get("coords", {})
    path = [coords[k] for k in stops if k in coords]
    app.network_map(kind).draw(c, x + 8 * s, py1 + 8 * s, x + map_w - 8 * s, py2 - 8 * s, s, line["name"], path,
                               ride.pos, MODE[kind][1], app.font(11, "bold"))
    x += map_w + gap

    # Tacho
    radius = min(gauge_w / 2 - 10 * s, ph / 2 - 10 * s)
    draw_gauge(app, c, x + gauge_w / 2, py1 + ph / 2 + 4 * s, radius, ride.speed * VMAX[kind], VMAX[kind])
    x += gauge_w + gap

    # Stationsanzeige
    round_rect(c, x, py1, x + list_w, py2, 14 * s, fill="#0B0B0B", outline="#8B9099", width=2 * s)
    c.create_text(x + 14 * s, py1 + 18 * s, text="STATIONEN", anchor="w", font=app.font(12, "bold"), fill=LED)
    c.create_text(x + list_w - 14 * s, py1 + 18 * s, text=f"{ride.index + 1} / {len(stops)}", anchor="e",
                  font=app.font(12, "bold"), fill=LED)
    rows = [i for i in range(ride.index - 1, ride.index + 4) if 0 <= i < len(stops)]
    if ride.depot:
        rows = []
        c.create_text(x + list_w / 2, py1 + ph * 0.4, text=depot_name.upper(), font=app.font(22, "bold"), fill=LED)
        c.create_text(x + list_w / 2, py1 + ph * 0.6, text=f"Pause · Taste {depot_key}: zurück",
                      font=app.font(14, "bold"), fill="#FFD27A")
        if not ride.washing:
            # Knopf für die Waschanlage (auch zum Antippen)
            bw2, bh2 = min(list_w - 30 * s, 190 * s), 34 * s
            bx1, by1 = x + (list_w - bw2) / 2, py1 + ph * 0.72
            round_rect(c, bx1, by1, bx1 + bw2, by1 + bh2, bh2 / 2, fill="#2B7BB9", outline="")
            c.create_text(bx1 + bw2 / 2, by1 + bh2 / 2, text="W  Waschanlage", font=app.font(14, "bold"), fill="white")
            app.hit(bx1, by1, bx1 + bw2, by1 + bh2, ride.wash)
    row_h = (ph - 40 * s) / 5
    ry = py1 + 34 * s
    mini = app.font(11, "bold")
    for i in rows:
        cur = i == ride.index
        font = app.font(17 if cur else 14, "bold" if cur else "normal")
        cy = ry + row_h / 2
        if cur:
            round_rect(c, x + 6 * s, ry + 2 * s, x + list_w - 6 * s, ry + row_h - 2 * s, 8 * s, fill="#3A2A0A", outline="")
        mark = "▶ " if cur else "   "
        fill = "#FFD27A" if cur else ("#6E6A60" if i < ride.index else "#E8E2D0")
        others = ride.transfer_options(i)
        bx = x + list_w - 10 * s
        shown = []
        for o in others[:3]:
            ww = max(22 * 1.6 * s, mini.measure(o["name"]) + 22 * 0.6 * s)
            if bx - ww < x + list_w * 0.55:
                break
            bx -= ww + 4 * s
            shown.append((bx, o))
        name = fit_text(font, mark + st[stops[i]], (bx if shown else x + list_w - 10 * s) - (x + 12 * s) - 6 * s)
        c.create_text(x + 12 * s, cy, text=name, anchor="w", font=font, fill=fill)
        for bx2, o in shown:
            draw_badge(c, bx2 + 4 * s, cy, o["name"], o["color"], o["kind"], 22 * s, mini)
        app.hit(x, ry, x + list_w, ry + row_h, lambda i=i: ride.go_to(i))
        ry += row_h
    x += list_w + gap

    # Knöpfe
    can_change = (bool(ride.transfer_options()) or bool(app.journey and app.journey.state(ride)[0] == "umsteigen")) \
        and not ride.depot
    buttons = [("▲", "Zurück", ride.prev, (ride.index > 0 or ride.ring) and not ride.depot, "#F7D117"),
               ("▼", "Weiter", ride.next, not last or ride.ring, "#F7D117"),
               ("U", "Umsteigen", ride.change, can_change, "#2F9E5B"),
               ("Türen", "Türen", ride.doors, True, "#E8483B"),
               ("V", "Ansage", ride.announce, True, "#3D8BD4"),
               ("⇄", "Richtung", ride.switch, not ride.depot, "#E8E8E8"),
               (depot_key, depot_name, ride.toggle_depot, ride.depot or ride.at_terminus(), "#8E6BBF"),
               ("Ö", "Türen auf", ride.toggle_open, not ride.depot and not ride.washing, "#2BA59B")]
    cols, rows_n = 4, 2
    cell_w, cell_h = btn_w / cols, ph / rows_n
    r = max(14 * s, min(cell_w * 0.3, cell_h * 0.3))
    for n, (sym, label, cb, enabled, color) in enumerate(buttons):
        bx = x + cell_w * (n % cols + 0.5)
        by = py1 + cell_h * (n // cols) + cell_h * 0.42
        glow = (sym == "U" and can_change) or (sym == depot_key and (ride.depot or last) and enabled)
        round_button(app, c, bx, by, r, color, sym, label, enabled, cb, glow=glow)
    if app.journey:                                      # geplante Fahrt oben im Fenster
        draw_route_bar(app, c, wx1 + 12 * s, top_h + 8 * s, wx2 - 12 * s, top_h + 64 * s, ride)
    if not ride.washing:
        draw_weather_button(ride, c, app, wx2 - 18 * s, top_h + (76 if app.journey else 18) * s)


def board(app, opt, message):
    """In die Linie ``opt`` (aus Transfers.options) einsteigen, an der passenden Haltestelle."""
    lines_screen = LinesScreen(app, opt["kind"], opt["index"])
    if opt["kind"] == "schiff":
        cruise = CruiseScreen(app, opt["index"], opt["direction"], lines_screen, start=opt["stop"])
        cruise.say(message, 2.5)
        app.sound.stop()
        app.show(cruise)
        app.animate()
        return
    if opt["kind"] == "flug":
        flight = FlightScreen(app, opt["index"], opt["direction"], lines_screen)
        flight.say(message, 2.5)
        app.sound.stop()
        app.show(flight)
        app.animate()
        return
    ride = RideScreen(app, opt["kind"], opt["index"], lines_screen)
    ride.direction = opt["direction"]
    ride.index = opt["stop"]
    ride.pos = float(opt["stop"])
    ride.say(message, 2.5)
    app.sound.stop()
    app.show(ride)
    app.animate()


def dialog_card(app, c, w, h, cancel):
    """Großer Kasten über dem ganzen Fenster; Klick daneben = abbrechen. Gibt die Ecken zurück."""
    s = app.s
    c.create_rectangle(0, 0, w, h, fill="#2B3440", outline="")   # Tk kennt keine Transparenz
    app.hit(0, 0, w, h, cancel)
    x1, y1, x2, y2 = 40 * s, 40 * s, w - 40 * s, h - 40 * s
    round_rect(c, x1, y1, x2, y2, 30 * s, fill=BG, outline="")
    app.hit(x1, y1, x2, y2, lambda: None)   # Klick auf den Kasten selbst schließt nicht
    return x1, y1, x2, y2


def big_button(app, c, cx, cy, text, selected, callback, color="#2B6CB0", width=260):
    s = app.s
    bw, bh = width * s, 60 * s
    x1, y1 = cx - bw / 2, cy - bh / 2
    round_rect(c, x1, y1, x1 + bw, y1 + bh, 30 * s, fill=color if selected else "white",
               outline=color, width=(5 if selected else 2) * s)
    c.create_text(cx, cy, text=text, font=app.font(20, "bold"), fill="white" if selected else TEXT)
    app.hit(x1, y1, x1 + bw, y1 + bh, callback)
    return x1, y1, x1 + bw, y1 + bh


class ChangeScreen(Screen):
    """Auswahl der Linie beim Umsteigen (und beim Start am Startbahnhof)."""

    def __init__(self, app, title, options, back, message="Umgestiegen in {}!"):
        super().__init__(app)
        self.title = title
        self.options = options
        self.back = back
        self.message = message
        self.pick = 0
        self.cols = 1
        self.tiles = []

    def draw(self, c, w, h):
        app, s = self.app, self.app.s
        st = app.data["stations"]
        x1, y1, x2, y2 = dialog_card(app, c, w, h, self.back)
        title_font = app.font(34, "bold")
        c.create_text(w / 2, y1 + 50 * s, text=fit_text(title_font, self.title, x2 - x1 - 60 * s),
                      font=title_font, fill=TEXT)
        c.create_text(w / 2, y1 + 92 * s, text="Wähle mit den Pfeiltasten und drücke Enter",
                      font=app.font(18), fill=MUTED)
        _, by, _, _ = big_button(app, c, w / 2, y2 - 54 * s, "✕  Doch nicht", False, self.back)

        # Kacheln mit Verkehrsmittel, Linienschild und Ziel
        tile_w, tile_h, gap = 230 * s, 150 * s, 18 * s
        area_x1, area_x2 = x1 + 30 * s, x2 - 30 * s
        area_y1, area_y2 = y1 + 140 * s, by - 20 * s
        cols = max(1, int((area_x2 - area_x1 + gap) // (tile_w + gap)))
        rows_visible = max(1, int((area_y2 - area_y1 + gap) // (tile_h + gap)))
        self.cols = cols
        first_row = max(0, self.pick // cols - rows_visible + 1)
        total_rows = math.ceil(len(self.options) / cols)
        used_cols = min(cols, len(self.options))
        left = (x1 + x2) / 2 - (used_cols * tile_w + (used_cols - 1) * gap) / 2

        badge_font = app.font(30, "bold")
        dest_font = app.font(16, "bold")
        small_font = app.font(14)
        self.tiles = []
        for n, opt in enumerate(self.options):
            row, col = divmod(n, cols)
            if not first_row <= row < first_row + rows_visible:
                continue
            tx = left + col * (tile_w + gap)
            ty = area_y1 + (row - first_row) * (tile_h + gap)
            sel = n == self.pick
            round_rect(c, tx + 4 * s, ty + 6 * s, tx + tile_w + 4 * s, ty + tile_h + 6 * s, 20 * s, fill=SHADOW,
                       outline="")
            round_rect(c, tx, ty, tx + tile_w, ty + tile_h, 20 * s, fill=HIGHLIGHT if sel else CARD,
                       outline=MODE[opt["kind"]][2] if sel else "#EEE6D2", width=7 * s if sel else 2 * s)
            draw_mode_sign(c, app, opt["kind"], tx + 30 * s, ty + 30 * s, 32 * s)
            bwid = max(56 * 1.6 * s, badge_font.measure(opt["name"]) + 56 * 0.6 * s)
            draw_badge(c, tx + tile_w / 2 - bwid / 2, ty + 66 * s, opt["name"], opt["color"], opt["kind"],
                       56 * s, badge_font)
            stops = app.data["lines"][opt["kind"]][opt["index"]]["directions"][opt["direction"]]
            dest = "Ringfahrt ↻" if stops[0] == stops[-1] else "nach " + st[stops[-1]]
            c.create_text(tx + tile_w / 2, ty + 118 * s, text=fit_text(dest_font, dest, tile_w - 20 * s),
                          font=dest_font, fill=TEXT)
            self.tiles.append((n, tx, ty, tx + tile_w, ty + tile_h))
            app.hit(tx, ty, tx + tile_w, ty + tile_h, lambda n=n: self.choose(n))
        if first_row > 0:
            c.create_text(w / 2, area_y1 - 12 * s, text="▲ mehr", font=small_font, fill=MUTED)
        if first_row + rows_visible < total_rows:
            c.create_text(w / 2, area_y2 + 4 * s, text="▼ mehr", font=small_font, fill=MUTED)

    def choose(self, n):
        opt = self.options[n]
        board(self.app, opt, self.message.format(opt["name"]))

    def key(self, k, char):
        n, cols = len(self.options), self.cols
        if k == "Right":
            self.pick = min(n - 1, self.pick + 1)
        elif k == "Left":
            self.pick = max(0, self.pick - 1)
        elif k == "Down":
            self.pick = min(n - 1, self.pick + cols)
        elif k == "Up":
            self.pick = max(0, self.pick - cols)
        elif k in KEYS_OK:
            self.choose(self.pick)
            return
        elif k in KEYS_BACK or char in ("u", "U"):
            self.back()
            return
        self.app.redraw()

    def motion(self, x, y):
        for n, x1, y1, x2, y2 in self.tiles:
            if x1 <= x <= x2 and y1 <= y <= y2 and n != self.pick:
                self.pick = n
                self.app.redraw()


class ConfirmScreen(Screen):
    """Rückfrage für Eltern. „Abbrechen“ ist vorausgewählt, damit Kinder nichts aus Versehen ändern."""

    def __init__(self, app, title, lines, yes_text, on_yes, on_no):
        super().__init__(app)
        self.title, self.lines, self.yes_text = title, lines, yes_text
        self.on_yes, self.on_no = on_yes, on_no
        self.yes = False

    def draw(self, c, w, h):
        app, s = self.app, self.app.s
        x1, y1, x2, y2 = dialog_card(app, c, w, h, self.on_no)
        cx = w / 2
        y = y1 + 70 * s
        c.create_text(cx, y, text=self.title, font=app.font(32, "bold"), fill=TEXT)
        y += 70 * s
        font = app.font(22)
        for text in self.lines:
            for ln in wrap_text(font, text, x2 - x1 - 100 * s, 3):
                c.create_text(cx, y, text=ln, font=font, fill=TEXT)
                y += font.metrics("linespace")
            y += 14 * s
        by = min(y + 90 * s, y2 - 110 * s)
        big_button(app, c, cx - 160 * s, by, "Abbrechen", not self.yes, self.on_no, color="#6B7280")
        big_button(app, c, cx + 160 * s, by, self.yes_text, self.yes, self.on_yes, color="#2F855A")
        c.create_text(cx, by + 60 * s, text="← → wählen, Enter bestätigen, Esc bricht ab",
                      font=app.font(15), fill=MUTED)

    def key(self, k, char):
        if k in ("Left", "Right", "Tab"):
            self.yes = not self.yes
            self.app.redraw()
        elif k in ("Return", "KP_Enter"):
            (self.on_yes if self.yes else self.on_no)()
        elif k in KEYS_BACK:
            self.on_no()


# --------------------------------------------------------------------------
# Anwendung
# --------------------------------------------------------------------------

# --------------------------------------------------------------------------
# Fliegen ab dem BER
# --------------------------------------------------------------------------

FLIGHTS_FILE = BASE / "data" / "flights.json"
TAKEOFF_T = 9.0         # Sekunden vom Losrollen bis zur Reiseflughöhe
LANDING_T = 10.0        # Sekunden vom Sinkflug bis zum Stillstand
TOUCHDOWN_T = 6.5       # nach so vielen Sekunden setzt das Flugzeug auf
FLY_V = 1.4             # Tempo in der Luft (Fensterbreiten pro Sekunde)
CRUISE_A = 1.9          # Reiseflughöhe (in Bildhöhen)
CLOUDS_A = (1.0, 1.6)   # Wolkendecke (in Bildhöhen)
PLANE_X = 0.3           # hier steht das Flugzeug im Bild (Anteil der Breite)
SCENE_X = 0.64          # hier steht das Wahrzeichen, wenn das Flugzeug am Boden ist
FAR = 0.06              # so langsam zieht der weit entfernte Hintergrund vorbei
CAM_LIMIT = 0.36        # höher steigt das Flugzeug im Bild nicht – dann sinkt stattdessen der Boden
LANDING_X = FLY_V * TOUCHDOWN_T + FLY_V * (LANDING_T - TOUCHDOWN_T) / 2
SCENE_SCALE = 0.0042    # Wahrzeichen: Bildhöhen pro Einheit (100 Einheiten ≈ 42 % der Bildhöhe)
PLANE_COLORS = ("#FFFFFF", "#1C6DD0")


def add_flights(data):
    """Flüge aus ``data/flights.json`` als Linien „BER → Ziel“ und zurück eintragen."""
    if "flug" in data["lines"]:
        return
    try:
        flights = json.loads(FLIGHTS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        flights = {"home": None, "flights": [], "land": []}
    data["flights"] = flights
    stations = data["stations"]
    ber = next((k for k, n in stations.items() if n == "Flughafen BER"), "BER")
    stations.setdefault(ber, "Flughafen BER")
    data["airport"] = ber
    lines = []
    for f in flights["flights"]:
        key = "AP:" + f["code"]
        stations[key] = f["name"]
        lines.append({"name": f["code"], "color": f["color"], "directions": [[ber, key], [key, ber]]})
    data["lines"]["flug"] = lines


def smooth(u):
    u = max(0.0, min(1.0, u))
    return u * u * (3 - 2 * u)


def mix(c1, c2, t):
    """Farbe zwischen ``c1`` (t = 0) und ``c2`` (t = 1)."""
    a = [int(c1[i:i + 2], 16) for i in (1, 3, 5)]
    b = [int(c2[i:i + 2], 16) for i in (1, 3, 5)]
    t = max(0.0, min(1.0, t))
    return "#%02X%02X%02X" % tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def takeoff_x(t):
    tr = FLY_V / 0.32
    return 0.16 * t * t if t < tr else 0.16 * tr * tr + FLY_V * (t - tr)


FLIGHT_WEATHER_TEXT = {"klar": "", "sonne": "In {name} scheint die Sonne.", "regen": "In {name} regnet es.",
                       "gewitter": "In {name} gibt es ein Gewitter – es kann ein bisschen wackeln.",
                       "schnee": "In {name} schneit es.", "regenbogen": "In {name} gibt es sogar einen Regenbogen."}
FLIGHT_WEATHER_HERE = {"klar": "", "sonne": "Die Sonne scheint!", "regen": "Es regnet – Regenschirm nicht vergessen!",
                       "gewitter": "Es gewittert!", "schnee": "Es schneit!", "regenbogen": "Schau mal, ein Regenbogen!"}


def flight_weather(place, today, rng=random):
    """Wetter an einem Flughafen auslosen; in warmen Ländern schneit es nicht."""
    weather = rng.choices(WEATHERS, weights=weather_weights(today.month))[0]
    if weather == "schnee" and abs(place.get("lat", 52)) < 35:
        weather = "regen"
    return weather


def flight_state(phase, t):
    """(Weg, Höhe, Neigung in Grad, Tempo) – Weg in Fensterbreiten, Höhe in Bildhöhen."""
    if phase == "takeoff":
        def alt(u):
            return 0.0 if u < 4 else CRUISE_A * smooth((u - 4) / 5)
        x, a, v = takeoff_x(t), alt(t), min(FLY_V, 0.32 * t)
        pitch = math.degrees(math.atan2((alt(t + 0.05) - a) / 0.05 * 0.6, max(v, 0.1)))
        if 3.4 <= t < 4.6:
            pitch = max(pitch, 7 * min(1.0, (t - 3.4) / 0.6))       # Bug hebt sich: „Rotieren“
        return x, a, min(15.0, pitch), v
    if phase == "cruise":
        return takeoff_x(TAKEOFF_T) + FLY_V * t, CRUISE_A + 0.015 * math.sin(1.3 * t), 0.0, FLY_V
    if phase == "landing":
        if t < TOUCHDOWN_T:
            def alt(u):
                return CRUISE_A * (1 - smooth(u / TOUCHDOWN_T))
            a = alt(t)
            pitch = max(-4.0, 0.5 * math.degrees(math.atan2((alt(t + 0.05) - a) / 0.05 * 0.6, FLY_V)))
            if t > TOUCHDOWN_T - 0.9:
                pitch = max(pitch, 3 * (t - TOUCHDOWN_T + 0.9) / 0.9)   # abfangen kurz vor dem Aufsetzen
            return FLY_V * t, a, pitch, FLY_V
        b = LANDING_T - TOUCHDOWN_T
        d = min(t, LANDING_T) - TOUCHDOWN_T
        return FLY_V * TOUCHDOWN_T + FLY_V * (d - d * d / (2 * b)), 0.0, max(0.0, 3 * (1 - d / 0.6)), FLY_V * (1 - d / b)
    if phase == "arrived":
        return LANDING_X, 0.0, 0.0, 0.0
    return 0.0, 0.0, 0.0, 0.0


def hours_text(hours, spoken=False):
    h = int(hours)
    m = int(round((hours - h) * 60 / 5) * 5)
    if m == 60:
        h, m = h + 1, 0
    unit_h, unit_m = ("Stunde" if h == 1 else "Stunden", "Minuten") if spoken else ("Std.", "Min.")
    parts = ([f"{h} {unit_h}"] if h else []) + ([f"{m} {unit_m}"] if m or not h else [])
    return " ".join(parts)


def great_circle(a, b, n=48):
    """Punkte (Breite, Länge) auf dem kürzesten Weg über die Erdkugel."""
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    p1 = (math.cos(la1) * math.cos(lo1), math.cos(la1) * math.sin(lo1), math.sin(la1))
    p2 = (math.cos(la2) * math.cos(lo2), math.cos(la2) * math.sin(lo2), math.sin(la2))
    om = math.acos(max(-1.0, min(1.0, sum(x * y for x, y in zip(p1, p2)))))
    out = []
    for i in range(n + 1):
        f = i / n
        if om < 1e-9:
            q = p1
        else:
            k1, k2 = math.sin((1 - f) * om) / math.sin(om), math.sin(f * om) / math.sin(om)
            q = tuple(k1 * x + k2 * y for x, y in zip(p1, p2))
        out.append((math.degrees(math.atan2(q[2], math.hypot(q[0], q[1]))), math.degrees(math.atan2(q[1], q[0]))))
    return out


def earth_km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def clip_polygon(pts, x1, y1, x2, y2):
    """Schneidet ein Vieleck auf ein Rechteck zu (Sutherland-Hodgman)."""
    def clip(points, inside, cut):
        out = []
        for i, p in enumerate(points):
            q = points[i - 1]
            if inside(p):
                if not inside(q):
                    out.append(cut(q, p))
                out.append(p)
            elif inside(q):
                out.append(cut(q, p))
        return out

    def at_x(x):
        return lambda q, p: (x, q[1] + (p[1] - q[1]) * (x - q[0]) / (p[0] - q[0]))

    def at_y(y):
        return lambda q, p: (q[0] + (p[0] - q[0]) * (y - q[1]) / (p[1] - q[1]), y)

    for inside, cut in ((lambda p: p[0] >= x1, at_x(x1)), (lambda p: p[0] <= x2, at_x(x2)),
                        (lambda p: p[1] >= y1, at_y(y1)), (lambda p: p[1] <= y2, at_y(y2))):
        pts = clip(pts, inside, cut)
        if not pts:
            break
    return pts


def plane_top_points(cx, cy, size, angle):
    """Flugzeug von oben (für Schilder und die Karte); ``angle`` im Uhrzeigersinn ab „nach oben“."""
    half = [(0, -0.5), (0.05, -0.44), (0.055, -0.12), (0.46, 0.08), (0.46, 0.15), (0.055, 0.05), (0.045, 0.3),
            (0.17, 0.4), (0.17, 0.46), (0.0, 0.42)]
    pts = half + [(-x, y) for x, y in reversed(half[1:-1])]
    ca, sa = math.cos(angle), math.sin(angle)
    return [(cx + (x * ca - y * sa) * size, cy + (x * sa + y * ca) * size) for x, y in pts]


def draw_plane(c, cx, cy, length, pitch=0.0, flip=False, gear=True, colors=PLANE_COLORS):
    """Verkehrsflugzeug von der Seite, Nase rechts (``flip``: links); ``pitch`` > 0 = Nase hoch."""
    body, accent = colors
    a = math.radians(pitch)
    ca, sa = math.cos(a), math.sin(a)
    mx = -1 if flip else 1

    def T(pts):
        out = []
        for x, y in pts:
            out += [cx + mx * (x * ca + y * sa) * length, cy + (-x * sa + y * ca) * length]
        return out

    def poly(pts, fill, outline=""):
        c.create_polygon(T(pts), fill=fill, outline=outline, width=max(1, length / 160))

    line_w = max(1, length / 70)
    if gear:
        for x in (0.37, -0.06):
            c.create_line(T([(x, 0.05), (x, 0.1)]), fill="#5A6370", width=line_w)
        for x in (0.37, -0.075, -0.045):
            poly(circle_points(x, 0.105, 0.016, 10), "#2B2F36")
    poly([(-0.36, -0.04), (-0.45, -0.21), (-0.5, -0.21), (-0.49, -0.03)], accent)                 # Seitenleitwerk
    poly([(-0.5, -0.045), (0.34, -0.055), (0.44, -0.045), (0.495, -0.015), (0.51, 0.01), (0.49, 0.035),
          (0.43, 0.055), (-0.28, 0.055), (-0.44, 0.025), (-0.51, -0.02)], body, "#9AA4AD")       # Rumpf
    poly([(-0.47, 0.004), (0.5, 0.004), (0.5, 0.016), (-0.45, 0.016)], accent)                    # Zierstreifen
    for i in range(20):
        poly(circle_points(-0.34 + i * 0.034, -0.018, 0.0085, 8), "#2B3A4A")                      # Fenster
    poly([(0.43, -0.034), (0.468, -0.034), (0.492, -0.012), (0.44, -0.012)], "#2B3A4A")           # Cockpit
    poly([(0.35, -0.042), (0.38, -0.042), (0.38, 0.032), (0.35, 0.032)], body, "#9AA4AD")          # Tür
    poly([(-0.38, -0.005), (-0.49, -0.035), (-0.52, -0.03), (-0.44, 0.006)], darker(accent, 0.8))  # Höhenleitwerk
    poly([(0.1, 0.03), (-0.1, 0.075), (-0.16, 0.075), (0.0, 0.03)], "#B8C2CC")                    # Flügel
    poly(round_rect_points(-0.04, 0.055, 0.11, 0.105, 0.02), "#D5DBE1", "#9AA4AD")                # Triebwerk
    poly([(0.1, 0.06), (0.115, 0.06), (0.115, 0.1), (0.1, 0.1)], "#3A4450")


def draw_shapes(c, shapes, ox, oy, k, clamp=None):
    """Wahrzeichen aus flights.json zeichnen: Ursprung (ox, oy) am Boden, k Pixel pro Einheit.

    ``clamp`` = (links, rechts) in Einheiten: breite Flächen (Wasser, Strand) enden dort."""
    for sh in shapes:
        kind, fill = sh[0], sh[1]
        if clamp and kind == "r":
            sh = sh[:2] + [max(sh[2], clamp[0]), sh[3], min(sh[4], clamp[1]), sh[5]]
            if sh[2] >= sh[4]:
                continue
        if kind == "p":
            pts = sh[2]
            c.create_polygon([ox + v * k if i % 2 == 0 else oy - v * k for i, v in enumerate(pts)],
                             fill=fill, outline="")
        elif kind == "r":
            _, _, x1, y1, x2, y2 = sh
            c.create_rectangle(ox + x1 * k, oy - y2 * k, ox + x2 * k, oy - y1 * k, fill=fill, outline="")
        elif kind == "o":
            _, _, cx, cy, rx, ry = sh
            c.create_oval(ox + (cx - rx) * k, oy - (cy + ry) * k, ox + (cx + rx) * k, oy - (cy - ry) * k,
                          fill=fill, outline="")
        elif kind == "l":
            pts = sh[3]
            c.create_line([ox + v * k if i % 2 == 0 else oy - v * k for i, v in enumerate(pts)], fill=fill,
                          width=max(1, sh[2] * k), capstyle="round", joinstyle="round")


def draw_cloud(c, x, y, r, top, bottom):
    c.create_oval(x - r * 1.6, y - r * 0.55, x + r * 1.6, y + r * 0.55, fill=bottom, outline="")
    c.create_oval(x - r * 1.1, y - r * 0.9, x + r * 0.3, y + r * 0.3, fill=top, outline="")
    c.create_oval(x - r * 0.3, y - r * 1.15, x + r * 1.1, y + r * 0.25, fill=top, outline="")


class WorldMap:
    """Ausschnitt der Weltkarte mit der Flugroute; zugeschnittene Landflächen werden gemerkt."""

    def __init__(self, land):
        self.land = [[(r[i], r[i + 1]) for i in range(0, len(r), 2)] for r in land]
        self.cache = {}

    def frame(self, a, b, x1, y1, x2, y2):
        route = great_circle(a, b)
        lats = [p[0] for p in route]
        lons = [p[1] for p in route]
        pad = max(8.0, 0.2 * max(max(lats) - min(lats), max(lons) - min(lons)))
        la1, la2, lo1, lo2 = min(lats) - pad, max(lats) + pad, min(lons) - pad, max(lons) + pad
        cos_m = math.cos(math.radians((la1 + la2) / 2))
        scale = min((x2 - x1) / ((lo2 - lo1) * cos_m), (y2 - y1) / (la2 - la1))
        lat_c, lon_c = (la1 + la2) / 2, (lo1 + lo2) / 2
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2

        def proj(lat, lon):
            return cx + (lon - lon_c) * cos_m * scale, cy - (lat - lat_c) * scale
        return route, proj

    def draw(self, c, a, b, x1, y1, x2, y2, s, progress, labels, font):
        route, proj = self.frame(a, b, x1, y1, x2, y2)
        key = (a, b, round(x1), round(y1), round(x2), round(y2))
        if key not in self.cache:
            polys = []
            for ring in self.land:
                pts = clip_polygon([proj(lat, lon) for lon, lat in ring], x1, y1, x2, y2)
                if len(pts) >= 3:
                    polys.append([v for p in pts for v in p])
            self.cache = {key: polys}
        c.create_rectangle(x1, y1, x2, y2, fill="#AFD7EE", outline="")
        for poly in self.cache[key]:
            c.create_polygon(poly, fill="#F1E9D2", outline="#D2C6A5", width=1)
        pts = [proj(lat, lon) for lat, lon in route]
        n = len(pts) - 1
        done = progress * n
        for i in range(n):                                          # Route: geflogen durchgezogen, sonst Punkte
            (ax, ay), (bx, by) = pts[i], pts[i + 1]
            if i + 1 <= done:
                c.create_line(ax, ay, bx, by, fill="#1C6DD0", width=max(2, 3 * s), capstyle="round")
            elif i % 2 == 0:
                c.create_oval(ax - 1.8 * s, ay - 1.8 * s, ax + 1.8 * s, ay + 1.8 * s, fill="#1C6DD0", outline="")
        for (x, y), label in ((pts[0], labels[0]), (pts[-1], labels[1])):
            c.create_oval(x - 5 * s, y - 5 * s, x + 5 * s, y + 5 * s, fill="#E8483B", outline="white", width=2 * s)
            tw = font.measure(label)
            lx = min(max(x, x1 + tw / 2 + 4 * s), x2 - tw / 2 - 4 * s)
            ly = y - 16 * s if y - 24 * s > y1 else y + 16 * s
            c.create_text(lx, ly, text=label, font=font, fill="#1E2A38")
        i = min(n - 1, int(done))
        f = done - i
        (ax, ay), (bx, by) = pts[i], pts[i + 1]
        px, py = ax + (bx - ax) * f, ay + (by - ay) * f
        angle = math.atan2(bx - ax, -(by - ay))
        c.create_polygon(plane_top_points(px + 1.5 * s, py + 2 * s, 30 * s, angle), fill="#5E7A93", outline="")
        c.create_polygon(plane_top_points(px, py, 30 * s, angle), fill="white", outline="#1C6DD0", width=max(1, 1.5 * s))


HANGAR_T = 2.8          # Sekunden zum Hinein- bzw. Hinausrollen
# Erfundene Flugzeug-Waschanlage: Ende jedes Schritts in Sekunden
PLANE_WASH = [(3.5, "Einschäumen"), (7.0, "Bürsten"), (9.5, "Abspülen"), (12.0, "Trocknen"), (14.0, "Blitzblank!")]
PLANE_WASH_T = PLANE_WASH[-1][0]


def plane_wash_phase(t):
    """(Schritt, Fortschritt 0…1) der Flugzeugwäsche nach t Sekunden."""
    start = 0.0
    for end, name in PLANE_WASH:
        if t < end or end == PLANE_WASH_T:
            return name, min(1.0, max(0.0, (t - start) / (end - start)))
        start = end


class FlightScreen(Screen):
    """Ein Flug vom BER zum Ziel (Richtung 0) oder zurück (Richtung 1): Boarding, Start, Reiseflug, Landung."""

    def __init__(self, app, index, direction=0, lines_screen=None):
        super().__init__(app)
        self.kind = "flug"
        self.index = index
        self.direction = direction
        self.lines_screen = lines_screen
        self.line = app.data["lines"]["flug"][index]
        self.flight = app.data["flights"]["flights"][index]
        self.home = app.data["flights"]["home"]
        self.clean = False      # nach dem Waschen glänzt das Flugzeug, nach dem nächsten Flug ist es wieder schmutzig
        self.weathers = {}      # Wetter je Flughafen (Taste G wechselt es)
        self.wx_said = set()    # Wolken-Ansagen, die auf diesem Flug schon kamen
        self.start_gate()

    def start_gate(self):
        self.phase = "gate"
        self.t0 = time.monotonic()
        self.boost = 0.0
        self.door = None        # offene Flugzeugtür mit Fluggästen auf der Treppe (Taste Ö)
        self.hangar = None      # im Hangar (Taste H), dort auch die Waschanlage (Taste W)
        self.wx_said = set()
        for place in (self.origin, self.target):
            if place["code"] not in self.weathers:
                self.weathers[place["code"]] = flight_weather(place, self.app.today)
        self.message = (f"Boarding nach {self.target['name']}! Drücke ▼ zum Abflug.", time.monotonic() + 4)

    # --- Zustand ---
    @property
    def origin(self):
        return self.home if self.direction == 0 else self.flight

    @property
    def target(self):
        return self.flight if self.direction == 0 else self.home

    @property
    def t(self):
        return time.monotonic() - self.t0 + (self.boost if self.phase == "cruise" else 0.0)

    def cruise_len(self):
        return max(6.0, min(18.0, 5 + 0.6 * self.flight["hours"]))

    def progress(self):
        """Anteil der Strecke für die Karte (0 … 1)."""
        t = self.t
        if self.phase == "takeoff":
            return 0.05 * min(1.0, t / TAKEOFF_T)
        if self.phase == "cruise":
            return 0.05 + 0.9 * min(1.0, t / self.cruise_len())
        if self.phase == "landing":
            return 0.95 + 0.05 * min(1.0, t / LANDING_T)
        return 1.0 if self.phase == "arrived" else 0.0

    def night(self):
        """Lange Flüge gehen durch die Nacht."""
        if self.phase != "cruise" or self.flight["hours"] < 8:
            return 0.0
        return 0.85 * math.sin(math.pi * min(1.0, self.t / self.cruise_len())) ** 2

    def wx_place(self):
        """Wessen Wetter gerade zählt: am Start der Abflughafen, ab dem Reiseflug das Ziel."""
        return self.origin if self.phase in ("gate", "takeoff") else self.target

    @property
    def weather(self):
        return self.weathers.get(self.wx_place()["code"], "klar")

    def change_weather(self):
        """Taste G: anderes Wetter am Flughafen (im Reiseflug: am Ziel)."""
        place = self.wx_place()
        self.weathers[place["code"]] = random.choice([w for w in PHENOMENA if w != self.weather])
        hint = " – zu sehen bei der Landung" if self.phase == "cruise" else ""
        self.say(f"Wetter in {place['name']}: {WEATHER_NAMES[self.weather]}{hint}", 2.5)
        self.app.redraw()
        self.app.animate()

    def low_weather(self):
        """Wie stark Regenwetter zu sehen ist: 1 unter den Wolken, 0 darüber."""
        A = flight_state(self.phase, self.t)[1]
        return 1 - smooth((A - CLOUDS_A[0]) / (CLOUDS_A[1] - CLOUDS_A[0]))

    def at_airport(self):
        """Steht das Flugzeug am BER (dann kann man in Bahn und Bus umsteigen)?"""
        return (self.phase == "gate" and self.direction == 0) or (self.phase == "arrived" and self.direction == 1)

    def say(self, text, seconds=2.5):
        self.message = (text, time.monotonic() + seconds)

    def set_phase(self, phase):
        self.phase = phase
        self.t0 = time.monotonic()
        self.boost = 0.0

    # --- Aktionen ---
    def go(self):
        """▼ / Leertaste: abfliegen; im Reiseflug schneller fliegen."""
        app = self.app
        if self.hangar:
            self.say("Erst aus dem Hangar rollen: Taste H", 2)
        elif self.door:
            self.say("Erst die Tür schließen: Taste Ö", 2)
        elif self.phase == "gate":
            self.set_phase("takeoff")
            self.say("Startfreigabe! Volle Kraft voraus!", 3)
            app.sound.play(SOUND_DIR / "jet.wav")
        elif self.phase == "cruise":
            self.boost += 0.15 * self.cruise_len()
            self.say("Schneller! Rückenwind!", 1.5)
        elif self.phase == "arrived":
            self.say("Rückflug? Drücke R." if self.direction == 0 else "Umsteigen in Bahn und Bus? Drücke U.", 2.5)
        app.animate()

    def toggle_open(self):
        """Taste Ö: Flugzeugtür auf – Fluggäste steigen über die Treppe ein (am Start) bzw. aus (am Ziel)."""
        app, now = self.app, time.monotonic()
        if self.hangar:
            self.say("Im Hangar steigt niemand ein.", 2)
        elif self.phase not in ("gate", "arrived"):
            self.say("In der Luft bleibt die Tür zu!", 2)
        elif self.door:
            if self.door["closing"] is not None:
                return
            if now < self.door["done"]:
                self.say("Moment – es steigen noch Leute ein und aus!", 2)
            else:
                self.door["closing"] = now
                self.doors()
        else:
            way = "in" if self.phase == "gate" else "out"
            rng = random.Random(f"{self.flight['code']}-{self.direction}-{way}")
            people = [(random_look(rng), 0.7 * k) for k in range(6)]
            self.door = {"t0": now, "closing": None, "way": way, "people": people, "done": now + 0.8 + 0.7 * 5 + 3.4}
            self.say("Boarding! Die Fluggäste steigen ein." if way == "in" else "Aussteigen! Alle gehen von Bord.", 3)
        app.animate()

    def zoom(self):
        """Vergrößerung beim Ein- und Aussteigen (1 = normale Ansicht)."""
        d = self.door
        if not d or self.phase not in ("gate", "arrived"):
            return 1.0
        now = time.monotonic()
        if d["closing"] is not None:
            return 1 + 1.4 * (1 - smooth((now - d["closing"]) / 0.8))
        return 1 + 1.4 * smooth((now - d["t0"]) / 0.8)

    # --- Hangar (Taste H) und Flugzeug-Waschanlage (Taste W) ---
    def hangar_state(self):
        """None, ("rein", 0…1), ("drin", None) oder ("raus", 0…1)."""
        hg = self.hangar
        if not hg:
            return None
        now = time.monotonic()
        if hg["out"] is not None:
            return "raus", min(1.0, (now - hg["out"]) / HANGAR_T)
        if now - hg["t0"] < HANGAR_T:
            return "rein", (now - hg["t0"]) / HANGAR_T
        return "drin", None

    def plane_wash_t(self):
        hg = self.hangar
        return None if not hg or hg["wash"] is None else time.monotonic() - hg["wash"]

    def toggle_hangar(self):
        """Taste H: am Boden in den großen Hangar rollen – und wieder hinaus."""
        app, now = self.app, time.monotonic()
        state = self.hangar_state()
        if self.phase not in ("gate", "arrived"):
            self.say("In der Luft gibt es keinen Hangar!", 2)
        elif self.door:
            self.say("Erst die Tür schließen: Taste Ö", 2)
        elif state is None:
            self.hangar = {"t0": now, "out": None, "wash": None}
            self.say("Ab in den Hangar!", 2.5)
            app.sound.play(SOUND_DIR / "jet.wav")
        elif state[0] != "drin":
            return
        elif self.plane_wash_t() is not None:
            self.say("Erst fertig waschen!", 2)
        else:
            self.hangar["out"] = now
            self.say("Wir rollen hinaus.", 2.5)
            app.sound.play(SOUND_DIR / "jet.wav")
        app.animate()

    def wash_plane(self):
        """Taste W: im Hangar durch die (erfundene) Flugzeug-Waschanlage."""
        state = self.hangar_state()
        if state is None or state[0] != "drin":
            self.say("Gewaschen wird im Hangar – erst Taste H!", 2.5)
        elif self.plane_wash_t() is None:
            self.hangar["wash"] = time.monotonic()
            self.app.sound.play(SOUND_DIR / "bus.wav")
            self.say("Die Waschanlage startet!", 2)
        self.app.animate()

    def draw_hangar_outside(self, c, x1, gy, H, W, full_x2, slide, part):
        """Hangar von außen beim Hinein- und Hinausrollen; ``part``: "hinten" (vor dem Flugzeug) oder "vorn"."""
        s = self.app.s
        hx = x1 + (0.62 + slide) * W
        top, door_top = gy - 0.64 * H, gy - 0.46 * H
        right = max(full_x2, hx + 1.4 * W)
        if part == "hinten":
            arc = [(hx + (right - hx) * k / 20, top - 0.08 * H * math.sin(math.pi * k / 20)) for k in range(21)]
            c.create_polygon([hx, gy] + [v for p in arc for v in p] + [right, gy], fill="#B9C1CA", outline="")
            c.create_rectangle(hx + 0.05 * W, door_top, right, gy, fill="#3A4048", outline="")
            for k in range(6):                                     # Lampen in der Halle
                lx = hx + 0.15 * W + k * 0.18 * W
                c.create_oval(lx - 6 * s, door_top + 0.05 * H - 4 * s, lx + 6 * s, door_top + 0.05 * H + 4 * s,
                              fill="#FFE9A8", outline="")
            c.create_rectangle(hx + 0.05 * W, gy - 0.015 * H, right, gy, fill="#5A616B", outline="")
        else:
            c.create_rectangle(hx, top, right, door_top, fill="#C9D0D8", outline="")
            for k in range(int((right - hx) / (0.03 * W)) + 1):   # Wellblech
                lx = hx + k * 0.03 * W
                c.create_line(lx, top, lx, door_top, fill="#AFB8C2", width=max(1, s))
            c.create_rectangle(hx, top, hx + 0.05 * W, gy, fill="#C9D0D8", outline="#AFB8C2")
            c.create_rectangle(hx + 0.05 * W, door_top - 3 * s, right, door_top + 3 * s, fill="#F2B233", outline="")
            f = self.app.font(28, "bold")
            c.create_text(hx + 0.32 * W, (top + door_top) / 2, text="HANGAR", font=f, fill="#1E2A38")

    def draw_hangar(self, c, x1, y1, x2, y2, full_x2):
        """Im Hangar: große Halle, das Flugzeug – und die Flugzeug-Waschanlage."""
        app, s = self.app, self.app.s
        W, H = x2 - x1, y2 - y1
        X = lambda f: x1 + f * W
        Y = lambda f: y1 + f * H
        gy = Y(0.82)
        wt = self.plane_wash_t()
        phase, f = plane_wash_phase(wt) if wt is not None else (None, 0.0)

        # Halle: Rückwand, Fensterband, Dachbinder, Lampen
        c.create_rectangle(x1, y1, full_x2, gy, fill="#D5DAE0", outline="")
        k = 0
        while X(k * 0.06) < full_x2:
            c.create_line(X(k * 0.06), Y(0.2), X(k * 0.06), gy, fill="#C3C9D0", width=max(1, 2 * s))
            k += 1
        c.create_rectangle(x1, Y(0.08), full_x2, Y(0.2), fill="#CFE6F7", outline="")
        k = 0
        while X(k * 0.08) < full_x2:
            c.create_rectangle(X(k * 0.08) - 3 * s, Y(0.08), X(k * 0.08) + 3 * s, Y(0.2), fill="#8B949E", outline="")
            k += 1
        c.create_rectangle(x1, y1, full_x2, Y(0.04), fill="#6F7882", outline="")
        k = 0
        while X(k * 0.05) < full_x2:                                 # Fachwerk unter dem Dach
            c.create_line(X(k * 0.05), Y(0.04), X(k * 0.05 + 0.025), Y(0.08), X(k * 0.05 + 0.05), Y(0.04),
                          fill="#8B949E", width=max(1, 2 * s))
            k += 1
        for k in range(5):
            lx = X(0.1 + k * 0.2)
            c.create_line(lx, Y(0.04), lx, Y(0.2), fill="#5A616B", width=max(1, 2 * s))
            c.create_polygon(lx - 14 * s, Y(0.2) + 12 * s, lx + 14 * s, Y(0.2) + 12 * s, lx + 6 * s, Y(0.2),
                             lx - 6 * s, Y(0.2), fill="#3A4048", outline="")
            c.create_oval(lx - 12 * s, Y(0.2) + 8 * s, lx + 12 * s, Y(0.2) + 18 * s, fill="#FFF3C4", outline="")
        code = (self.origin if self.phase == "gate" else self.target)["code"]
        round_rect(c, X(0.36), Y(0.36), X(0.64), Y(0.46), 8 * s, fill="#1E2A38", outline="")
        c.create_text(X(0.5), Y(0.41), text=f"HANGAR {code}", font=app.font(20, "bold"), fill="white")
        # Boden mit Markierungen und Spiegelung
        c.create_rectangle(x1, gy, full_x2, y2, fill="#AEB5BD", outline="")
        c.create_rectangle(x1, gy + 0.03 * H, full_x2, gy + 0.05 * H, fill="#BCC2C9", outline="")
        c.create_rectangle(x1, gy + 0.09 * H, full_x2, gy + 0.105 * H, fill="#F2D21B", outline="")
        for k in range(8):
            c.create_polygon(X(0.02 + k * 0.03), y2, X(0.035 + k * 0.03), y2, X(0.05 + k * 0.03), y2 - 0.05 * H,
                             X(0.035 + k * 0.03), y2 - 0.05 * H, fill="#2B2B2B", outline="")
        # Waschanlage: Schiene an der Decke, große Ventilatoren am Boden
        rail = Y(0.27)
        c.create_rectangle(X(0.04), rail - 5 * s, X(0.96), rail + 5 * s, fill="#4A525C", outline="")
        drying = phase == "Trocknen"
        for fx in (0.08, 0.92):
            fcx, fcy, fr = X(fx), gy - 0.2 * H, 0.1 * H
            c.create_line(fcx, fcy, fcx, gy, fill="#5A616B", width=max(2, 6 * s))
            c.create_oval(fcx - fr, fcy - fr, fcx + fr, fcy + fr, fill="#E6E9ED", outline="#5A616B", width=max(1, 3 * s))
            spin = (wt or 0) * (14 if drying else 0)
            for b in range(4):
                a = spin + b * math.pi / 2
                c.create_polygon(fcx, fcy, fcx + math.cos(a - 0.3) * fr * 0.9, fcy + math.sin(a - 0.3) * fr * 0.9,
                                 fcx + math.cos(a + 0.3) * fr * 0.9, fcy + math.sin(a + 0.3) * fr * 0.9,
                                 fill="#3D8BD4", outline="")
            c.create_oval(fcx - 6 * s, fcy - 6 * s, fcx + 6 * s, fcy + 6 * s, fill="#5A616B", outline="")

        # Flugzeug
        length = min(0.62 * W, 1.05 * H)
        cx = X(0.5)
        py = gy - 0.121 * length
        tail, nose = cx - 0.56 * length, cx + 0.56 * length
        park = cx - 0.66 * length
        gx = {"Einschäumen": tail + (nose - tail) * f, "Bürsten": nose + (tail - nose) * f}.get(phase, park)
        # Waschroboter: Wagen an der Schiene mit Gesicht, Mast hinter dem Flugzeug
        c.create_rectangle(gx - 0.012 * W, rail, gx + 0.012 * W, gy, fill="#E0A21B", outline="")
        draw_plane(c, cx, py, length)
        # Schmutz (vor dem Waschen) und Schaum
        if not self.clean:
            for i in range(16):
                lx, ly = -0.42 + 0.84 * rnd(i, 51), -0.04 + 0.08 * rnd(i, 52)
                x = cx + lx * length
                if phase in ("Abspülen", "Trocknen", "Blitzblank!") or (phase == "Bürsten" and x > gx):
                    continue
                r = (0.008 + 0.012 * rnd(i, 53)) * length
                c.create_oval(x - r, py + ly * length - r * 0.7, x + r, py + ly * length + r * 0.7, fill="#8A7457",
                              outline="")
        if phase in ("Einschäumen", "Bürsten", "Abspülen"):
            for i in range(60):
                lx, ly = -0.5 + 1.0 * rnd(i, 61), -0.07 + 0.14 * rnd(i, 62)
                x = cx + lx * length
                if (phase == "Einschäumen" and x > gx) or (phase == "Abspülen" and rnd(i, 63) < f):
                    continue
                r = (0.012 + 0.016 * rnd(i, 64)) * length
                c.create_oval(x - r, py + ly * length - r, x + r, py + ly * length + r, fill="#FBFDFF",
                              outline="#D8E6F2")
        # Bürsten am Waschroboter
        spin = (wt or 0) * (16 if phase == "Bürsten" else 5)
        for by, br in ((py - 0.055 * length - 0.06 * length, 0.06 * length), (py + 0.055 * length + 0.04 * length, 0.04 * length)):
            c.create_line(gx, rail if by < py else gy, gx, by, fill="#E0A21B", width=max(2, 6 * s))
            c.create_oval(gx - br, by - br, gx + br, by + br, fill="#3D8BD4", outline="#2B6CB0", width=max(1, 2 * s))
            for b in range(6):
                a = spin + b * math.pi / 3
                c.create_line(gx, by, gx + math.cos(a) * br, by + math.sin(a) * br, fill="#CFE6F7", width=max(1, 2 * s))
            for b in range(16):
                a = spin + b * math.pi / 8
                c.create_oval(gx + math.cos(a) * br - 2 * s, by + math.sin(a) * br - 2 * s,
                              gx + math.cos(a) * br + 2 * s, by + math.sin(a) * br + 2 * s, fill="#7FB2FF", outline="")
        # Wagen mit freundlichem Gesicht
        round_rect(c, gx - 0.04 * W, rail - 0.05 * H, gx + 0.04 * W, rail + 0.03 * H, 10 * s, fill="#F2B233",
                   outline="#C98A12", width=max(1, 2 * s))
        for ex in (-0.014, 0.014):
            c.create_oval(gx + ex * W - 7 * s, rail - 0.03 * H - 7 * s, gx + ex * W + 7 * s, rail - 0.03 * H + 7 * s,
                          fill="white", outline="")
            c.create_oval(gx + ex * W - 3 * s, rail - 0.03 * H - 3 * s, gx + ex * W + 3 * s, rail - 0.03 * H + 3 * s,
                          fill="#1E2A38", outline="")
        c.create_arc(gx - 0.014 * W, rail - 0.03 * H, gx + 0.014 * W, rail + 0.015 * H, start=200, extent=140,
                     style="arc", outline="#1E2A38", width=max(1, 2 * s))
        t = wt or 0.0
        if phase in ("Einschäumen", "Bürsten"):                       # Düsen sprühen Schaum bzw. Wasser
            col = "#FFFFFF" if phase == "Einschäumen" else "#9CCBF0"
            for i in range(14):
                a = rnd(i, 71) * 2 * math.pi
                d = ((t * 3 + rnd(i, 72)) % 1) * 0.12 * length
                x, y = gx + math.cos(a) * d, py + (rnd(i, 73) - 0.5) * 0.25 * length + math.sin(a) * d * 0.3
                r = 3 * s if phase == "Einschäumen" else 2 * s
                c.create_oval(x - r, y - r, x + r, y + r, fill=col, outline="")
        if phase == "Abspülen":                                         # Regen aus der Decke
            c.create_rectangle(X(0.04), Y(0.3), X(0.96), Y(0.3) + 6 * s, fill="#7D8794", outline="")
            for i in range(90):
                x = X(0.05 + 0.9 * rnd(i, 81))
                y = Y(0.31) + ((rnd(i, 82) + t * 1.6) % 1) * (gy - Y(0.31))
                c.create_line(x, y, x, y + 0.035 * H, fill="#7FB8E6", width=max(1, 2 * s))
        if drying:                                                      # Wind von den Ventilatoren
            for i in range(26):
                y = py + (rnd(i, 91) - 0.5) * 0.3 * length
                side = 1 if i % 2 else -1
                prog = (rnd(i, 92) + t * 1.3) % 1
                x = X(0.08) + prog * 0.45 * W if side > 0 else X(0.92) - prog * 0.45 * W
                c.create_line(x, y, x + side * 0.05 * W, y, fill="#FFFFFF", width=max(1, 2 * s))
        if phase == "Blitzblank!":                                      # Glitzern
            for i in range(14):
                x, y = cx + (-0.45 + 0.9 * rnd(i, 101)) * length, py + (-0.06 + 0.1 * rnd(i, 102)) * length
                r = (8 + 12 * abs(math.sin(t * 6 + i))) * s
                c.create_polygon(x, y - r, x + r * 0.25, y - r * 0.25, x + r, y, x + r * 0.25, y + r * 0.25, x, y + r,
                                 x - r * 0.25, y + r * 0.25, x - r, y, x - r * 0.25, y - r * 0.25, fill="#FFE27A",
                                 outline="")

    def draw_boarding(self, c, T, z):
        """Offene Tür und Fluggäste auf der Treppe; ``T`` rechnet Szene- in Bildschirmpunkte um."""
        d = self.door
        px, py, gy, length, W = self.geo
        if d["closing"] is None:
            ax, ay = T(px + 0.35 * length, py - 0.042 * length)
            bx, by = T(px + 0.38 * length, py + 0.032 * length)
            c.create_rectangle(ax, ay, bx, by, fill="#2B3440", outline="#9AA4AD")
        x_top, y_top = px + 0.38 * length, gy - 0.091 * length
        x_bot = x_top + 0.16 * length
        far = x_bot + 0.3 * W           # von dort kommen die Leute (bzw. gehen sie hin)
        t_all = time.monotonic() - d["t0"] - 0.8
        for look, start in d["people"]:
            t = t_all - start
            if t < 0:
                continue
            if d["way"] == "in":
                segs = [(2.0, (far, gy, 1), (x_bot + 0.02 * length, gy, 1), "walk"),
                        (1.0, (x_bot + 0.02 * length, gy, 1), (x_top, y_top, 1), "walk")]
            else:
                segs = [(1.0, (x_top, y_top, 1), (x_bot + 0.02 * length, gy, 1), "walk"),
                        (2.2, (x_bot + 0.02 * length, gy, 1), (far, gy, 1), "walk")]
            pos = follow(segs, t)
            if pos:
                x, y = T(pos[0], pos[1])
                draw_person(c, x, y, 0.085 * length * z, look, "walk", t * 9 + start)

    def doors(self):
        text = "Boarding abgeschlossen. Bitte anschnallen!" if self.phase == "gate" else "Bitte anschnallen!"
        self.app.sound.play(SOUND_DIR / "flug.wav", text)
        self.say("Ding-Dong! " + text, 2.5)
        self.app.animate()

    def announce(self):
        name = self.target["name"]
        if self.hangar:
            text = show = "Wir sind im Hangar. Hier wird das Flugzeug geprüft und gewaschen."
            self.app.sound.speak(text)
            self.say(show, 3)
            self.app.animate()
            return
        if self.phase == "gate":
            text = (f"Willkommen an Bord! Flug nach {name}. Flugzeit etwa {hours_text(self.flight['hours'], True)}. "
                    + FLIGHT_WEATHER_TEXT[self.weathers[self.target["code"]]].format(name=name)).strip()
            show = f"Flug nach {name}"
        elif self.phase == "takeoff":
            text = show = "Wir starten! Bitte bleiben Sie angeschnallt."
        elif self.phase == "cruise":
            rest = self.flight["hours"] * (1 - min(1.0, self.t / self.cruise_len()))
            text = (f"Hier spricht Ihr Kapitän. Wir fliegen in elftausend Metern Höhe. "
                    f"Noch etwa {hours_text(max(rest, 1 / 12), True)} bis {name}.")
            show = f"Noch {hours_text(max(rest, 1 / 12))} bis {name}"
        elif self.phase == "landing":
            show = f"Wir landen gleich in {name}. Bitte anschnallen!"
            text = (show + " " + FLIGHT_WEATHER_TEXT[self.weather].format(name=name)).strip()
        else:
            text = self.welcome_text()
            show = f"Willkommen in {name}!"
        self.app.sound.speak(text)
        self.say(show, 3)
        self.app.animate()

    def welcome_text(self):
        tg = self.target
        if self.direction == 1:
            return ("Willkommen zurück in Berlin! " + FLIGHT_WEATHER_HERE[self.weather] + " " + tg["fact"]).replace("  ", " ")
        return f"Willkommen in {tg['name']}! {tg['hello']} {FLIGHT_WEATHER_HERE[self.weather]} {tg['fact']}".replace("  ", " ")

    def return_flight(self):
        """Taste R: am Ziel wieder zurück (bzw. in Berlin noch einmal hin)."""
        if self.phase != "arrived":
            self.say("Erst landen – dann geht es zurück.", 2)
            self.app.animate()
            return
        self.app.sound.stop()
        self.direction = 1 - self.direction
        self.start_gate()
        self.app.redraw()
        self.app.animate()

    def change(self):
        """Taste U: am BER in Bahn oder Bus umsteigen."""
        app = self.app
        if not self.at_airport():
            self.say("Umsteigen geht nur am Boden am BER.", 2)
            app.animate()
            return
        kinds = app.transfer_kinds("flug") or MODE_ORDER
        options = app.transfers.options(app.data["airport"], kinds=[k for k in kinds if k != "flug"])
        if options:
            app.sound.stop()
            app.show(ChangeScreen(app, "Am Flughafen BER umsteigen", options, lambda: app.show(self)))

    def back(self):
        self.app.sound.stop()
        self.app.show(self.lines_screen or LinesScreen(self.app, "flug", self.index))

    def key(self, k, char):
        ch = (char or "").lower()
        if ch == "h":
            self.toggle_hangar()
        elif ch == "w":
            self.wash_plane()
        elif self.hangar and not (k in KEYS_BACK or ch in ("v", "t")):
            self.say("Wir sind im Hangar – W: waschen, H: hinausrollen", 2.5)
            self.app.animate()
        elif char in DOOR_KEYS or k == "odiaeresis":
            self.toggle_open()
        elif ch == "g":
            self.change_weather()
        elif k in KEYS_NEXT or k in KEYS_OK:
            self.go()
        elif k in KEYS_BACK:
            self.back()
        elif ch == "t":
            self.doors()
        elif ch == "v":
            self.announce()
        elif ch == "r":
            self.return_flight()
        elif ch == "u":
            self.change()

    def tick(self):
        t = self.t
        if self.hangar:
            hg, now = self.hangar, time.monotonic()
            if hg["out"] is not None and now - hg["out"] >= HANGAR_T:
                self.hangar = None
                return True
            wt = self.plane_wash_t()
            if wt is not None:
                name = plane_wash_phase(wt)[0]
                if name != hg.get("said"):
                    hg["said"] = name
                    self.say("Blitzblank! Das Flugzeug glänzt." if name == "Blitzblank!" else name + " …", 3)
                if wt >= PLANE_WASH_T:
                    hg["wash"] = None
                    self.clean = True
                return True
            return self.hangar_state()[0] != "drin" or now < self.message[1]
        if self.door:
            if self.door["closing"] is not None and time.monotonic() - self.door["closing"] > 0.85:
                self.door = None
            return True
        if self.phase in ("takeoff", "landing"):
            A = flight_state(self.phase, t)[1]
            bad = self.weather in PRECIPITATION
            if self.weather == "gewitter" and CLOUDS_A[0] - 0.3 < A < CLOUDS_A[1] and "wackel" + self.phase not in self.wx_said:
                self.wx_said.add("wackel" + self.phase)
                self.say("Turbulenzen! Es wackelt – bitte angeschnallt bleiben!", 3)
                self.app.sound.speak("Turbulenzen! Bitte angeschnallt bleiben.")
            elif self.phase == "takeoff" and bad and A > CLOUDS_A[1] + 0.05 and "sonne" not in self.wx_said:
                self.wx_said.add("sonne")
                self.say("Über den Wolken scheint immer die Sonne!", 3.5)
                self.app.sound.speak("Über den Wolken scheint immer die Sonne!")
        if self.phase == "takeoff" and t >= TAKEOFF_T:
            self.set_phase("cruise")
            self.say("Reiseflughöhe erreicht. Gute Reise!", 3)
        elif self.phase == "cruise" and t >= self.cruise_len():
            self.set_phase("landing")
            self.say(f"Landeanflug auf {self.target['name']}!", 3)
        elif self.phase == "landing" and t >= LANDING_T:
            self.set_phase("arrived")
            self.clean = False
            self.say(f"Willkommen in {self.target['name']}!", 4)
            self.app.sound.speak(self.welcome_text())
        return (self.phase in ("takeoff", "cruise", "landing") or time.monotonic() < self.message[1]
                or self.weather in PRECIPITATION)

    # --- Zeichnen ---
    def draw(self, c, w, h):
        app, s = self.app, self.app.s
        hh = HEADER_H * s
        panel_w = min(430 * s, w * 0.38)
        z = self.zoom()
        state = self.hangar_state()
        if state and state[0] == "drin":
            self.draw_hangar(c, 0, hh, w - panel_w, h, w)
        elif state:
            u = smooth(state[1])
            if state[0] == "rein":
                dx, slide = 0.65 * u, 0.6 * (1 - smooth(state[1] / 0.35))
            else:
                dx, slide = 0.65 * (1 - u), 0.6 * smooth((state[1] - 0.65) / 0.35)
            self.draw_scene(c, 0, hh, w - panel_w, h, w, dx, slide)
        elif z > 1.001:
            # beim Ein- und Aussteigen rückt die Kamera an die Tür heran
            c.addtag_all("vorher")
            self.draw_scene(c, 0, hh, w - panel_w, h, w)
            c.addtag_all("szene")
            c.dtag("vorher", "szene")
            px, py, gy, length, W = self.geo
            cx, cy = px + 0.45 * length, gy - 0.05 * length
            c.scale("szene", cx, cy, z, z)
            c.dtag("all", "vorher")
            c.dtag("all", "szene")
            self.draw_boarding(c, lambda x, y: (cx + (x - cx) * z, cy + (y - cy) * z), z)
        else:
            self.draw_scene(c, 0, hh, w - panel_w, h, w)

        # Kopfzeile
        color = self.line["color"]
        hh, left = header(app, c, w, color, self.back)
        bx = left + 30 * s
        bw = draw_badge(c, bx, hh / 2, self.target["code"], color, "flug", 64 * s, app.font(34, "bold"), border=5 * s)
        tf = app.font(28, "bold")
        dest = f"{self.origin['name']} → {self.target['name']}"
        c.create_text(bx + bw + 30 * s, hh / 2, text=fit_text(tf, dest, w - (bx + bw + 60 * s)), anchor="w",
                      font=tf, fill=text_color_for(color))
        if not (state and state[0] == "drin"):
            draw_weather_button(self, c, app, w - panel_w - 20 * s, hh + 18 * s)
        self.draw_panel(c, w, h, w - panel_w, hh)

    def draw_scene(self, c, x1, y1, x2, y2, full_x2, plane_dx=0.0, hangar=None):
        app, s = self.app, self.app.s
        W, H = x2 - x1, y2 - y1
        X, A, pitch, v = flight_state(self.phase, self.t)
        ground_scene = self.origin if self.phase in ("gate", "takeoff", "cruise") else self.target
        cam = max(0.0, A - CAM_LIMIT)
        gy0 = y1 + 0.8 * H
        gy = gy0 + cam * H                       # Boden (wandert beim Steigen nach unten aus dem Bild)
        night = self.night()
        if ground_scene.get("night") and self.phase != "cruise":
            night = max(night, 0.9)              # z. B. Polarlichter in Rovaniemi

        # Himmel: oben dunkler, in großer Höhe tiefblau, auf langen Flügen nachts
        hi = min(1.0, A / CRUISE_A)
        weather, low = self.weather, self.low_weather()
        sky0, sky1 = ground_scene["sky"]
        tint_ = WEATHER_TINT.get(weather)
        if tint_:                                # unter den Wolken grau, darüber blau
            sky0, sky1 = (mix(col, tint_[0], tint_[1] * low) for col in (sky0, sky1))
        top = mix(mix(sky0, "#2F6FC4", hi), "#0B1633", night)
        bottom = mix(mix(sky1, "#9CCBF0", hi), "#3B3F6E", night)
        bands = 10
        for i in range(bands):
            c.create_rectangle(x1, y1 + H * i / bands, full_x2, y1 + H * (i + 1) / bands + 1,
                               fill=mix(top, bottom, i / (bands - 1)), outline="")
        if night > 0.35:
            for i in range(50):
                sx, sy = x1 + (full_x2 - x1) * rnd(i, 41), y1 + H * 0.6 * rnd(i, 42)
                r = (1 + 1.5 * rnd(i, 43)) * s
                c.create_oval(sx - r, sy - r, sx + r, sy + r, fill="#FFF7D6", outline="")
            mx_, my_ = x1 + W * 0.82, y1 + H * 0.16
            c.create_oval(mx_ - 26 * s, my_ - 26 * s, mx_ + 26 * s, my_ + 26 * s, fill="#F4EFD2", outline="")
            c.create_oval(mx_ - 12 * s, my_ - 30 * s, mx_ + 36 * s, my_ + 18 * s, fill=mix(top, bottom, 0.15),
                          outline="")
        elif not (tint_ and low > 0.5):
            sx, sy = x1 + W * 0.86, y1 + H * 0.14 + cam * H * 0.05
            if weather == "sonne" and low > 0.5:
                draw_sun(c, sx, sy, 34 * s, s)
            else:
                c.create_oval(sx - 30 * s, sy - 30 * s, sx + 30 * s, sy + 30 * s, fill="#FFE27A", outline="")
        deck_bottom = gy - CLOUDS_A[0] * H
        if night < 0.35 and weather == "regenbogen" and deck_bottom < y2:
            draw_rainbow(c, s, x1, gy - 0.75 * H, x1 + 1.3 * W, gy)
        if weather == "gewitter" and deck_bottom < gy:
            draw_lightning(c, s, x1, max(y1, deck_bottom), x2, gy, time.monotonic())

        # Boden: weiter Hintergrund mit Wahrzeichen, davor Wiese und Startbahn
        far_y = gy - 0.07 * H
        if far_y < y2:
            c.create_rectangle(x1, far_y, full_x2, y2, fill=ground_scene["far"], outline="")
            if self.phase in ("gate", "takeoff", "cruise"):
                sx = SCENE_X - X * FAR
            else:
                sx = SCENE_X + (LANDING_X - X) * FAR
            draw_shapes(c, ground_scene["scene"], x1 + sx * W, far_y, SCENE_SCALE * H)
            c.create_rectangle(x1, gy - 0.012 * H, full_x2, y2, fill=ground_scene["ground"], outline="")
            c.create_rectangle(x1, gy - 0.012 * H, full_x2, gy + 0.03 * H, fill="#4E555C", outline="")
            first = math.floor((X - PLANE_X) / 0.25) - 1
            for i in range(first, first + int((full_x2 - x1) / W / 0.25) + 3):
                dx = x1 + (PLANE_X + i * 0.25 - X) * W
                c.create_rectangle(dx, gy + 0.006 * H, dx + 0.1 * W, gy + 0.013 * H, fill="#F2F2F2", outline="")
                c.create_oval(dx - 2 * s, gy - 0.012 * H - 2 * s, dx + 2 * s, gy - 0.012 * H + 2 * s,
                              fill="#FFE27A", outline="")
            if self.phase in ("gate", "arrived") and not self.hangar:
                self.draw_stairs(c, x1 + PLANE_X * W, gy, min(0.36 * W, 0.7 * H))

        # Wolken: einzelne Wolken und die Wolkendecke, durch die man beim Steigen fliegt
        cl_top, cl_bottom = mix("#FFFFFF", "#6B7398", night), mix("#E2E9F0", "#4E5679", night)
        grey = {"regen": 0.35, "schnee": 0.15, "gewitter": 0.6}.get(weather, 0.0)
        deck_fill = mix(mix("#F4F7FA", "#6E7684", grey * 0.6), "#5D6588", night)
        cl_under = mix(cl_bottom, "#59606C", grey)
        first = math.floor((X * 0.7 - PLANE_X - 0.4) / 0.3)
        for i in range(first, first + int((full_x2 - x1) / W / 0.3) + 4):
            if rnd(i, 7) < 0.35:
                continue
            ca = 0.55 + 0.4 * rnd(i, 5)
            cy = gy - ca * H
            if y1 - 0.1 * H < cy < y2 + 0.1 * H:
                draw_cloud(c, x1 + (PLANE_X + i * 0.3 - X * 0.7) * W, cy, (0.035 + 0.03 * rnd(i, 6)) * H,
                           mix(cl_top, "#8A919C", grey * 0.7), cl_under)
        deck_top, deck_bottom = gy - CLOUDS_A[1] * H, gy - CLOUDS_A[0] * H
        if deck_bottom > y1 and deck_top < y2:
            c.create_rectangle(x1, deck_top, full_x2, deck_bottom, fill=deck_fill, outline="")
            r = 0.06 * H
            first = math.floor((X * 0.85) / 0.12) - 2
            for i in range(first, first + int((full_x2 - x1) / W / 0.12) + 4):
                px = x1 + (i * 0.12 - X * 0.85) * W
                c.create_oval(px - r * 1.3, deck_top - r * (0.6 + 0.4 * rnd(i, 9)), px + r * 1.3, deck_top + r * 0.6,
                              fill=cl_top, outline="")
                c.create_oval(px - r * 1.3, deck_bottom - r * 0.6, px + r * 1.3, deck_bottom + r * (0.5 + 0.4 * rnd(i, 8)),
                              fill=cl_under, outline="")

        # Flugzeug
        length = min(0.36 * W, 0.7 * H)
        py = gy0 - min(A, CAM_LIMIT) * H - 0.121 * length
        if weather == "gewitter" and A > 0.05 and self.phase in ("takeoff", "landing"):
            shake = math.exp(-((A - sum(CLOUDS_A) / 2) / 0.45) ** 2)   # in den Gewitterwolken wackelt es
            tt = time.monotonic()
            py += shake * 0.025 * length * (math.sin(tt * 17) + 0.6 * math.sin(tt * 29 + 1))
            pitch += shake * 3.5 * math.sin(tt * 13)
        if A > 1.2:
            # Kondensstreifen hinter den Triebwerken
            trail = mix(bottom, "#FFFFFF", 0.75)
            ex, ey = x1 + PLANE_X * W - 0.06 * length, py + 0.08 * length
            for dy in (-3 * s, 3 * s):
                c.create_line(x1, ey + dy, ex, ey + dy, fill=trail, width=max(2, 4 * s))
        if hangar is not None:
            self.draw_hangar_outside(c, x1, gy, H, W, full_x2, hangar, "hinten")
        draw_plane(c, x1 + (PLANE_X + plane_dx) * W, py, length, pitch, gear=A < 0.6)
        if hangar is not None:
            self.draw_hangar_outside(c, x1, gy, H, W, full_x2, hangar, "vorn")
        self.geo = (x1 + PLANE_X * W, py, gy, length, W)
        if weather in PRECIPITATION:             # Regen und Schnee fallen nur unter den Wolken
            draw_precipitation(c, s, weather, x1, max(y1, deck_bottom), full_x2, y2, min(1.0, v / FLY_V))

        # Höhe und Tempo
        if self.phase in ("takeoff", "cruise", "landing"):
            alt_m = int(round(A / CRUISE_A * 11000, -2))
            kmh = int(round(v / FLY_V * (280 + 590 * min(1.0, A / CRUISE_A)), -1))
            text = f"Höhe {alt_m:,} m   ·   {kmh} km/h".replace(",", ".")
            f = app.font(17, "bold")
            tw = f.measure(text) + 30 * s
            round_rect(c, x1 + 20 * s, y1 + 18 * s, x1 + 20 * s + tw, y1 + 58 * s, 20 * s, fill="#1E2A38", outline="")
            c.create_text(x1 + 20 * s + tw / 2, y1 + 38 * s, text=text, font=f, fill=LED)

    def draw_stairs(self, c, plane_x, gy, length):
        """Fluggasttreppe an der vorderen Tür."""
        s = self.app.s
        x_top = plane_x + 0.365 * length
        y_top = gy - 0.121 * length + 0.03 * length
        x_bot = x_top + 0.16 * length
        c.create_polygon(x_top, y_top, x_top + 0.03 * length, y_top, x_bot + 0.03 * length, gy, x_bot, gy,
                         fill="#C9CED6", outline="#7D8794")
        for k in range(1, 6):
            f = k / 6
            yy = y_top + (gy - y_top) * f
            xx = x_top + (x_bot - x_top) * f
            c.create_line(xx, yy, xx + 0.03 * length, yy, fill="#7D8794", width=max(1, 2 * s))
        c.create_line(x_top + 0.03 * length, y_top - 0.04 * length, x_bot + 0.03 * length, gy - 0.04 * length,
                      fill="#7D8794", width=max(1, 2 * s))
        c.create_rectangle(x_bot - 0.02 * length, gy - 0.05 * length, x_bot + 0.14 * length, gy, fill="#F2B233",
                           outline="")

    def draw_panel(self, c, w, h, px1, top):
        app, s = self.app, self.app.s
        px2 = w - 24 * s
        py = top + 24 * s
        pw = px2 - px1 - 48 * s
        round_rect(c, px1 + 5 * s, py + 7 * s, px2 + 5 * s, h - 24 * s + 7 * s, 26 * s, fill=SHADOW, outline="")
        round_rect(c, px1, py, px2, h - 24 * s, 26 * s, fill=PANEL, outline="")
        ix = px1 + 24 * s
        label_font = app.font(14, "bold")
        big_font = app.font(26, "bold")
        mid_font = app.font(17, "bold")

        # Weltkarte mit der Route
        if not hasattr(app, "world_map"):
            app.world_map = WorldMap(app.data["flights"]["land"])
        og, tg = self.origin, self.target
        map_h = min(pw * 0.68, (h - top) * 0.3)
        mx1, my1, mx2, my2 = ix - 8 * s, py + 16 * s, ix + pw + 8 * s, py + 16 * s + map_h
        app.world_map.draw(c, (og["lat"], og["lon"]), (tg["lat"], tg["lon"]), mx1, my1, mx2, my2, s,
                           self.progress(), (og["code"], tg["code"]), app.font(11, "bold"))
        y = my2 + 24 * s

        c.create_text(ix, y, text="FLUG NACH", anchor="w", font=label_font, fill="#F7D117")
        c.create_text(ix + pw, y, text=f"{og['code']} → {tg['code']}", anchor="e", font=app.font(14), fill="#B8C4D0")
        y += 22 * s
        c.create_text(ix, y, text=fit_text(big_font, tg["name"], pw), anchor="nw", font=big_font, fill="white")
        y += big_font.metrics("linespace")
        km = earth_km((og["lat"], og["lon"]), (tg["lat"], tg["lon"]))
        info = f"{tg['country']} · {int(round(km, -2)):,} km".replace(",", ".")
        c.create_text(ix, y, text=fit_text(mid_font, info, pw), anchor="nw", font=mid_font, fill="#CFE8FF")
        y += mid_font.metrics("linespace")
        c.create_text(ix, y, text=f"Flugzeit ca. {hours_text(self.flight['hours'])}", anchor="nw", font=mid_font,
                      fill="#9FE3B0")
        y += mid_font.metrics("linespace") + 10 * s
        bar_w = px2 - px1 - 48 * s
        round_rect(c, ix, y, ix + bar_w, y + 14 * s, 7 * s, fill="#3A4A5C", outline="")
        frac = self.progress()
        if frac > 0:
            round_rect(c, ix, y, ix + max(14 * s, bar_w * frac), y + 14 * s, 7 * s, fill=self.line["color"],
                       outline="")

        # Knöpfe
        go_label = {"gate": "▼", "cruise": "▶▶"}.get(self.phase, "▼")
        ground = self.phase in ("gate", "arrived")
        state = self.hangar_state()
        washing = self.plane_wash_t() is not None
        if state:
            inside = state[0] == "drin"
            buttons = [("W", self.wash_plane, inside and not washing, "#3D8BD4", "white", 30),
                       ("H", self.toggle_hangar, inside and not washing, "#6B7C93", "white", 30),
                       ("Ansage", self.announce, True, "#3D8BD4", "white", 17)]
        else:
            buttons = [(go_label, self.go, self.phase in ("gate", "cruise"), "#F7D117", PANEL, 30),
                       ("Ansage", self.announce, True, "#3D8BD4", "white", 17),
                       ("R", self.return_flight, self.phase == "arrived", "#8E6BBF", "white", 30),
                       ("U", self.change, self.at_airport(), "#2F855A", "white", 30),
                       ("Ö", self.toggle_open, ground, "#2BA59B", "white", 30),
                       ("H", self.toggle_hangar, ground and not self.door, "#6B7C93", "white", 30)]
        bgap = 12 * s
        bsize = min(84 * s, (pw - (len(buttons) - 1) * bgap) / len(buttons))
        by2 = h - 50 * s
        btn_y = by2 - bsize - 76 * s
        bx1 = (px1 + px2) / 2 - (len(buttons) * bsize + (len(buttons) - 1) * bgap) / 2
        for sym, cb, enabled, bg, fg, size in buttons:
            round_rect(c, bx1, btn_y, bx1 + bsize, btn_y + bsize, 24 * s, fill=bg if enabled else "#3A4A5C",
                       outline="")
            c.create_text(bx1 + bsize / 2, btn_y + bsize / 2, text=sym, font=app.font(size, "bold"),
                          fill=fg if enabled else "#5A6A7C")
            if enabled:
                app.hit(bx1, btn_y, bx1 + bsize, btn_y + bsize, cb)
            bx1 += bsize + bgap
        # großer Knopf unten
        if state:
            label, cb, on = ("Waschanlage läuft …", None, False) if washing else \
                ("H  Raus aus dem Hangar", self.toggle_hangar, state[0] == "drin")
        elif self.phase == "gate":
            label, cb, on = "✈  Abflug!", self.go, True
        elif self.phase == "arrived":
            label, cb, on = ("⟲  Rückflug nach Berlin" if self.direction == 0 else f"✈  Nochmal nach {self.flight['name']}",
                             self.return_flight, True)
        else:
            label, cb, on = "Guten Flug!", None, False
        rbw, rbh = px2 - px1 - 48 * s, 56 * s
        rby = by2 - rbh
        round_rect(c, ix, rby, ix + rbw, rby + rbh, 28 * s, fill="white" if on else "#3A4A5C", outline="")
        bf = app.font(20, "bold")
        c.create_text(ix + rbw / 2, rby + rbh / 2, text=fit_text(bf, label, rbw - 20 * s), font=bf,
                      fill=PANEL if on else "#8A9AAC")
        if on:
            app.hit(ix, rby, ix + rbw, rby + rbh, cb)

        # Leuchtanzeige
        text, until = self.message
        if not (text and time.monotonic() < until):
            text = {"gate": "Ö: Fluggäste einsteigen · ▼: Abflug",
                    "takeoff": "Start!",
                    "cruise": "Reiseflug – ▼ fliegt schneller",
                    "landing": "Landeanflug",
                    "arrived": f"{self.target['hello']} Willkommen in {self.target['name']}!"}[self.phase]
            if self.door:
                text = "Tür offen – Ö schließt sie"
            if state:
                text = plane_wash_phase(self.plane_wash_t())[0] if washing else (
                    "W: waschen · H: hinausrollen" if state[0] == "drin" else "Das Flugzeug rollt …")
        box_y1, box_y2 = y + 30 * s, btn_y - 14 * s
        if box_y2 - box_y1 >= 40 * s:
            round_rect(c, ix, box_y1, ix + pw, box_y2, 14 * s, fill="#11181F", outline="#3A4A5C", width=2 * s)
            mf = app.font(22 if box_y2 - box_y1 > 70 * s else 19, "bold")
            lines = wrap_text(mf, text, pw - 24 * s, 2)
            lh = mf.metrics("linespace")
            ty = (box_y1 + box_y2) / 2 - lh * (len(lines) - 1) / 2
            for ln in lines:
                c.create_text((px1 + px2) / 2, ty, text=ln, font=mf, fill="#FFB000")
                ty += lh


# --------------------------------------------------------------------------
# Rakete: mit Starship und Super Heavy zu den Planeten und Monden
# --------------------------------------------------------------------------

SPACE_FILE = BASE / "data" / "space.json"
ROCKET_COUNT_T = (5.0, 3.0)   # Countdown auf der Erde / anderswo (Sekunden)
ROCKET_LAUNCH_T = 10.0        # Start mit Booster bis zur Stufentrennung
SHIP_LAUNCH_T = 7.0           # Start des Raumschiffs allein (vom Mond, Mars …)
ORBIT_LEAVE_T = 4.5           # aus der Umlaufbahn um einen Gasplaneten heraus
STAGING_T = 4.5               # Stufentrennung, Booster dreht um
CATCH_T = 8.5                 # Booster fliegt zurück und wird am Fangturm aufgefangen
CATCH_AT = 5.6                # … in diesem Moment greifen die Arme zu
ROCKET_LAND_T = 9.0           # Landung (oder Auffangen) am Ziel
TOUCH_T = 8.2                 # … hier steht das Raumschiff
ORBIT_T = 7.0                 # Einschwenken in eine Umlaufbahn um einen Gasplaneten
BOOSTER_H, SHIP_H = 71.5, 50.0   # Meter; Starship steht auf dem Booster
MOUNT_H = 21.0                # Startrampe: so hoch steht der Booster
CATCH_BASE = 25.0             # Unterkante des aufgefangenen Boosters bzw. Raumschiffs
BOOSTER_PIN, SHIP_PIN = 64.0, 41.0   # hier greifen die Arme zu (von unten gemessen)
TOWER_X = (11.0, 21.0)        # Fangturm neben der Rakete (Meter)
TOWER_TOP = 146.0
GROUND_SCALE = 0.62           # auf Mond, Mars … (ohne Fangturm) ist die Ansicht so viel näher dran
LEG_DROP = 3.0                # Landebeine ragen so weit unter das Raumschiff
HATCH_Y = 28.0                # Luke (von unten gemessen)
STEEL, STEEL_LIGHT, STEEL_DARK = "#C9CED6", "#E9EDF1", "#A1A9B3"
TILE = "#2A2B30"              # schwarze Hitzeschutzkacheln
SPACE_SKY = ("#03040A", "#0B1026")
CREW_T = 0.8                  # Abstand zwischen zwei Astronauten
SURFACE_OUT_T = 5.2           # Aufzug hinunter und ein paar Schritte
SOLAR_AU = {"merkur": 0.39, "venus": 0.72, "erde": 1.0, "mars": 1.52, "jupiter": 5.2, "saturn": 9.5,
            "uranus": 19.2, "neptun": 30.0, "pluto": 39.5}
SOLAR_ANGLE = {"merkur": 40, "venus": -35, "erde": 18, "mars": -12, "jupiter": 26, "saturn": -20, "uranus": 10,
               "neptun": -6, "pluto": 16}
BODY_COLORS = {"erde": "#2F74C8", "mond": "#B5B5B2", "mars": "#C1440E", "phobos": "#8A7666", "venus": "#E3BB76",
               "merkur": "#9C948B", "jupiter": "#D8B48A", "io": "#E3C34B", "europa": "#E4DCCD", "ganymed": "#A89E92",
               "saturn": "#E3C98A", "titan": "#D99A3D", "enceladus": "#F4F8FA", "uranus": "#9FE0E4",
               "neptun": "#3F6FD8", "triton": "#DCCFC8", "pluto": "#D9BFA0", "charon": "#A9A39C", "sonne": "#FFD54A"}


def add_space(data):
    """Raketenflüge aus ``data/space.json``: von der Erde zu jedem Ziel und zurück."""
    if "rakete" in data["lines"]:
        return
    try:
        space = json.loads(SPACE_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        space = {"home": None, "targets": []}
    data["space"] = space
    stations = data["stations"]
    lines = []
    if space["home"]:
        home = "SPACE:" + space["home"]["code"]
        stations[home] = "Weltraumbahnhof Erde"
        for tg in space["targets"]:
            key = "SPACE:" + tg["code"]
            stations[key] = tg["name"]
            lines.append({"name": tg["name"], "color": tg["color"], "directions": [[home, key], [key, home]]})
    data["lines"]["rakete"] = lines


def travel_text(days, spoken=False):
    if days < 21:
        return f"{days} Tag{'e' if days != 1 else ''}"
    if days < 700:
        return f"{round(days / 30.4)} Monate"
    return f"{round(days / 365)} Jahre"


def km_text(km, spoken=False):
    if km < 1e6:
        return f"{int(round(km, -3)):,} Kilometer".replace(",", ".") if spoken else f"{int(round(km, -3)):,} km".replace(",", ".")
    if km < 1e9:
        n = int(round(km / 1e6))
        return f"{n} Millionen Kilometer" if spoken else f"{n} Mio. km"
    n = f"{km / 1e9:.1f}".replace(".", ",").replace(",0", "")
    return f"{n} Milliarden Kilometer" if spoken else f"{n} Mrd. km"


def gravity_text(g):
    if g < 0.02:
        return "fast null"
    if g < 0.995:
        return f"{round(g * 100)} % der Erde"
    if g < 1.005:
        return "wie auf der Erde"
    return f"{g:.1f}-fach".replace(".", ",")


def fpoly(c, pts, fill, outline="", width=1):
    c.create_polygon([v for p in pts for v in p], fill=fill, outline=outline, width=width)


def fline(c, pts, fill, width=1):
    c.create_line([v for p in pts for v in p], fill=fill, width=max(1, width))


class Frame:
    """Fahrzeug-Koordinaten in Metern (Ursprung unten in der Mitte, y nach oben) → Bildschirm.
    ``angle``: Neigung in Grad, positiv = Spitze nach rechts."""

    def __init__(self, bx, by, u, angle=0.0):
        a = math.radians(angle)
        self.bx, self.by, self.u, self.ca, self.sa = bx, by, u, math.cos(a), math.sin(a)

    def p(self, x, y):
        return (self.bx + self.u * (x * self.ca + y * self.sa), self.by + self.u * (x * self.sa - y * self.ca))

    def pts(self, pts):
        return [self.p(x, y) for x, y in pts]


class View:
    """Welt in Metern (x nach rechts, y = Höhe über dem Boden) → Bildschirm; (fx, fy) liegt bei (ax, ay)."""

    def __init__(self, ax, ay, u, fx=0.0, fy=0.0):
        self.ax, self.ay, self.u, self.fx, self.fy = ax, ay, u, fx, fy

    def x(self, x):
        return self.ax + (x - self.fx) * self.u

    def y(self, y):
        return self.ay - (y - self.fy) * self.u

    def p(self, x, y):
        return (self.x(x), self.y(y))

    def frame(self, x, y, angle=0.0):
        return Frame(self.x(x), self.y(y), self.u, angle)


def draw_flame(c, F, half, y0, length, t, seed=0.0):
    """Feuerstrahl der Triebwerke unter ``y0`` (Fahrzeug-Koordinaten)."""
    if length <= 0.3:
        return
    L = length * (1 + 0.08 * math.sin(t * 37 + seed) + 0.05 * math.sin(t * 61 + 2 * seed))
    for k, col in ((1.0, "#FF7A1A"), (0.72, "#FFB52E"), (0.42, "#FFF1B8")):
        w = half * (0.55 + 0.45 * k)
        side = w * 1.25 * k + 0.5
        fpoly(c, F.pts([(-w, y0), (w, y0), (side, y0 - L * k * 0.35), (0, y0 - L * k), (-side, y0 - L * k * 0.35)]), col)


def draw_booster(c, F, flame=0.0, t=0.0):
    """Super Heavy: Edelstahl, 33 Triebwerke, Gitterflossen oben, Ring für die heiße Stufentrennung."""
    lw = max(1, 0.25 * F.u)
    draw_flame(c, F, 4.0, -2.2, flame, t)
    for k in range(-3, 4):
        x = k * 1.25
        fpoly(c, F.pts([(x - 0.45, 0), (x + 0.45, 0), (x + 0.6, -2.2), (x - 0.6, -2.2)]), "#4A4F57")
    fpoly(c, F.pts([(-4.6, 0), (4.6, 0), (4.5, 69), (-4.5, 69)]), STEEL)
    fpoly(c, F.pts([(-3.4, 0.5), (-2.2, 0.5), (-2.2, 68.5), (-3.4, 68.5)]), STEEL_LIGHT)
    fpoly(c, F.pts([(3.0, 0), (4.6, 0), (4.5, 69), (2.9, 69)]), STEEL_DARK)
    for y in range(8, 68, 6):
        fline(c, F.pts([(-4.5, y), (4.5, y)]), "#B3BAC3", lw)
    fpoly(c, F.pts([(-4.6, 0), (4.6, 0), (4.6, 5), (-4.6, 5)]), "#B4BBC4")
    fpoly(c, F.pts([(-4.5, 69), (4.5, 69), (4.5, 71.5), (-4.5, 71.5)]), "#41464E")
    for k in range(-3, 4):
        fpoly(c, F.pts([(k * 1.2 - 0.3, 69.5), (k * 1.2 + 0.3, 69.5), (k * 1.2 + 0.3, 71), (k * 1.2 - 0.3, 71)]), "#8C949E")
    for side in (-1, 1):
        a, b = 4.5 * side, 7.2 * side
        fpoly(c, F.pts([(a, 63), (b, 63.4), (b, 67.6), (a, 68)]), "#5A616B", "#3A3F46", lw)
        for k in (1, 2):
            fline(c, F.pts([(a + (b - a) * k / 3, 63.2), (a + (b - a) * k / 3, 67.8)]), "#2E3238", lw)
        fline(c, F.pts([(a, 65.5), (b, 65.5)]), "#2E3238", lw)


def nose_r(y):
    """Halbe Breite der Raumschiffspitze in der Höhe y (34 … 50 m)."""
    k = max(0.0, min(1.0, (y - 34) / 16))
    return max(0.0, 4.5 * math.sqrt(max(0.0, 1 - k ** 2.4)))


def draw_ship(c, F, flame=0.0, t=0.0, door=0.0, legs=False):
    """Starship: Edelstahl mit schwarzem Hitzeschild, Klappen vorn und hinten, Fenster und Luke."""
    lw = max(1, 0.25 * F.u)
    draw_flame(c, F, 3.2, -2.4, flame, t, 1.7)
    for x, w in ((-2.6, 0.9), (0, 0.6), (2.6, 0.9)):
        fpoly(c, F.pts([(x - w * 0.6, 0), (x + w * 0.6, 0), (x + w, -2.4), (x - w, -2.4)]), "#4A4F57")
    if legs:
        for side in (-1, 1):
            fline(c, F.pts([(side * 3.6, 6), (side * 6.6, -LEG_DROP)]), "#5A616B", 0.7 * F.u)
            fline(c, F.pts([(side * 4.4, 1), (side * 6.6, -LEG_DROP)]), "#5A616B", 0.5 * F.u)
            fpoly(c, F.pts([(side * 6.6 - 1.2, -LEG_DROP), (side * 6.6 + 1.2, -LEG_DROP),
                            (side * 6.6 + 0.8, -LEG_DROP + 0.6), (side * 6.6 - 0.8, -LEG_DROP + 0.6)]), "#3A3F46")
    for side in (-1, 1):                                                   # hintere Klappen
        fpoly(c, F.pts([(side * 4.4, 2), (side * 7.6, 3.2), (side * 7.6, 12), (side * 4.4, 14)]), TILE)
    fpoly(c, F.pts([(-4.5, 0), (4.5, 0), (4.5, 34), (-4.5, 34)]), STEEL)
    fpoly(c, F.pts([(0.6, 0.5), (1.8, 0.5), (1.8, 33.5), (0.6, 33.5)]), STEEL_LIGHT)
    fpoly(c, F.pts([(3.2, 0), (4.5, 0), (4.5, 34), (3.2, 34)]), STEEL_DARK)
    for y in range(6, 34, 6):
        fline(c, F.pts([(-1.0, y), (4.5, y)]), "#B3BAC3", lw)
    fpoly(c, F.pts([(-4.5, 0), (-1.0, 0), (-1.0, 34), (-4.5, 34)]), TILE)     # Hitzeschild
    ys = [34 + 16 * k / 14 for k in range(15)]
    right = [(nose_r(y), y) for y in ys]
    fpoly(c, F.pts(right + [(-x, y) for x, y in reversed(right)]), STEEL)
    fpoly(c, F.pts([(x * 0.55, y) for x, y in right] + [(x * 0.95, y) for x, y in reversed(right)]), STEEL_DARK)
    fpoly(c, F.pts([(-x, y) for x, y in right] + [(-x * 0.22, y) for x, y in reversed(right)]), TILE)
    for side in (-1, 1):                                                   # vordere Klappen
        r1, r2 = nose_r(39.5), nose_r(45.5)
        fpoly(c, F.pts([(side * (r1 - 0.3), 39.5), (side * (r1 + 2.2), 40.6), (side * (r2 + 1.6), 44.6),
                        (side * (r2 - 0.3), 45.5)]), TILE)
    for k in range(3):                                                     # Fenster
        x = -0.2 + k * 1.25
        fpoly(c, F.pts([(x, 37.6), (x + 0.8, 37.6), (x + 0.8, 38.8), (x, 38.8)]), "#1C2D4A", "#E6EAEE", lw)
    fpoly(c, F.pts([(2.6, HATCH_Y), (4.5, HATCH_Y), (4.5, HATCH_Y + 3.6), (2.6, HATCH_Y + 3.6)]),
          mix(STEEL_DARK, "#1E2630", door), "#7D8794", lw)


def draw_stack(c, F, flame=0.0, t=0.0, door=0.0):
    draw_booster(c, F, flame, t)
    draw_ship(c, Frame(*F.p(0, BOOSTER_H), F.u, math.degrees(math.atan2(F.sa, F.ca))), 0.0, t, door)


def draw_rocket_icon(c, cx, cy, length):
    """Starship auf Super Heavy, waagerecht nach rechts fliegend (für Kacheln)."""
    u = length / 125
    F = Frame(cx - 61 * u, cy, u, 90)
    draw_flame(c, F, 4.0, -2.2, 22, 0.3)
    draw_stack(c, F)


def draw_mount(c, V):
    """Startrampe: Tisch auf vier Beinen, darunter der Flammenschutz."""
    for a, b in ((-9.5, -7.0), (7.0, 9.5)):
        fpoly(c, [V.p(a, 0), V.p(b, 0), V.p(b, MOUNT_H - 3), V.p(a, MOUNT_H - 3)], "#4A5058")
    fpoly(c, [V.p(-3, 0), V.p(3, 0), V.p(1.5, 4), V.p(-1.5, 4)], "#3A3F46")
    fpoly(c, [V.p(-10.5, MOUNT_H - 4), V.p(10.5, MOUNT_H - 4), V.p(10.5, MOUNT_H), V.p(-10.5, MOUNT_H)], "#5A616B")
    fpoly(c, [V.p(-5.5, MOUNT_H - 4), V.p(5.5, MOUNT_H - 4), V.p(5.5, MOUNT_H - 1), V.p(-5.5, MOUNT_H - 1)], "#2E3238")


def draw_tower(c, V, part, arm_h, arm_open, crew_h=None):
    """Fangturm mit den beiden Greifarmen (hinterer Arm hinter, vorderer vor der Rakete) und dem Zugangsarm."""
    lw = max(1, 0.35 * V.u)
    x0, x1 = TOWER_X

    def arm(h, color, dark):
        tip = x0 - 18.5 * math.cos(math.radians(arm_open))
        fpoly(c, [V.p(x0, h), V.p(tip, h + 0.4), V.p(tip, h + 2.6), V.p(x0, h + 3.4)], color)
        n = max(2, int((x0 - tip) / 3))
        for k in range(n):
            a, b = x0 - (x0 - tip) * k / n, x0 - (x0 - tip) * (k + 1) / n
            fline(c, [V.p(a, h + 0.3), V.p(b, h + 2.8)], dark, lw)
        fpoly(c, [V.p(tip - 0.6, h - 0.4), V.p(tip + 1.2, h - 0.4), V.p(tip + 1.2, h + 3.2), V.p(tip - 0.6, h + 3.2)], dark)

    if part == "back":
        fpoly(c, [V.p(x0, 0), V.p(x1, 0), V.p(x1, TOWER_TOP), V.p(x0, TOWER_TOP)], "#565D66")
        for x in (x0, (x0 + x1) / 2, x1):
            fline(c, [V.p(x, 0), V.p(x, TOWER_TOP)], "#2E3238", 0.9 * V.u)
        y = 0.0
        while y < TOWER_TOP - 1:
            y2 = min(TOWER_TOP, y + 9)
            fline(c, [V.p(x0, y), V.p(x1, y2)], "#3A3F46", lw)
            fline(c, [V.p(x1, y), V.p(x0, y2)], "#3A3F46", lw)
            fline(c, [V.p(x0, y), V.p(x1, y)], "#2E3238", lw)
            y = y2
        fline(c, [V.p(16, TOWER_TOP), V.p(16, TOWER_TOP + 14)], "#2E3238", 0.6 * V.u)
        fpoly(c, [V.p(15, TOWER_TOP + 13), V.p(17, TOWER_TOP + 13), V.p(17, TOWER_TOP + 15), V.p(15, TOWER_TOP + 15)], "#E53E3E")
        fpoly(c, [V.p(x0 - 1, arm_h - 1.5), V.p(x1 + 1, arm_h - 1.5), V.p(x1 + 1, arm_h + 6), V.p(x0 - 1, arm_h + 6)], "#3F454D")
        arm(arm_h + 2.2, "#353A41", "#24282D")
    else:
        arm(arm_h, "#6B737D", "#3A3F46")
        if crew_h is not None:                                               # Zugangsarm zur Luke
            fpoly(c, [V.p(4.4, crew_h - 0.8), V.p(x0, crew_h - 0.8), V.p(x0, crew_h + 3.9), V.p(4.4, crew_h + 3.9)], "#4A5058")
            fpoly(c, [V.p(4.6, crew_h - 0.2), V.p(x0, crew_h - 0.2), V.p(x0, crew_h + 3.6), V.p(4.6, crew_h + 3.6)], "#DCE1E7")
            fpoly(c, [V.p(5.2, crew_h + 1.6), V.p(x0 - 0.6, crew_h + 1.6), V.p(x0 - 0.6, crew_h + 2.8), V.p(5.2, crew_h + 2.8)], "#8FB6DA")


def disk_band(cx, cy, r, ya, yb, n=10):
    """Fläche einer Kreisscheibe zwischen den Höhen ya und yb (−1 … 1, nach unten positiv)."""
    ya, yb = max(-1.0, ya), min(1.0, yb)
    if yb <= ya:
        return []
    ys = [ya + (yb - ya) * k / n for k in range(n + 1)]
    right = [(cx + r * math.sqrt(max(0.0, 1 - y * y)), cy + r * y) for y in ys]
    return right + [(2 * cx - x, y) for x, y in reversed(right)]


def draw_body(c, look, cx, cy, r, shade=True, t=0.0):
    """Planet, Mond oder Sonne als Kugel mit typischen Merkmalen."""
    base = BODY_COLORS.get(look, "#AAAAAA")
    lw = max(1, r * 0.04)

    def oval(dx, dy, rx, ry, fill):
        c.create_oval(cx + (dx - rx) * r, cy + (dy - ry) * r, cx + (dx + rx) * r, cy + (dy + ry) * r, fill=fill, outline="")

    def band(ya, yb, fill):
        pts = disk_band(cx, cy, r, ya, yb)
        if pts:
            fpoly(c, pts, fill)

    if look == "sonne":
        for k, col in ((1.8, "#FFF3B0"), (1.4, "#FFE680")):
            oval(0, 0, k, k, mix(col, "#03040A", 0.35))
        oval(0, 0, 1, 1, base)
        oval(-0.25, -0.25, 0.45, 0.45, "#FFE680")
        return
    if look == "saturn":
        ring = lambda a0, a1: [(cx + 2.1 * r * math.cos(math.radians(a)), cy + 0.42 * r * math.sin(math.radians(a)))
                               for a in range(a0, a1 + 1, 10)] + \
                              [(cx + 1.35 * r * math.cos(math.radians(a)), cy + 0.27 * r * math.sin(math.radians(a)))
                               for a in range(a1, a0 - 1, -10)]
        fpoly(c, ring(180, 360), "#CDB88E")
    if look == "uranus":
        c.create_oval(cx - 0.35 * r, cy - 1.6 * r, cx + 0.35 * r, cy + 1.6 * r, outline="#C8F0F2", width=lw)
    oval(0, 0, 1, 1, base)
    if look == "erde":
        for dx, dy, rx, ry in ((-0.35, -0.25, 0.3, 0.22), (-0.2, 0.25, 0.18, 0.3), (0.35, -0.1, 0.25, 0.35),
                               (0.45, 0.45, 0.15, 0.12)):
            oval(dx, dy, rx, ry, "#4E9A4A")
        band(-1, -0.86, "#F4F8FA")
        band(0.88, 1, "#F4F8FA")
        for dx, dy in ((-0.1, -0.5), (0.2, 0.15), (-0.45, 0.5)):
            oval(dx, dy, 0.32, 0.06, "#F4F8FA")
    elif look == "mars":
        for dx, dy, rx, ry in ((-0.3, 0.1, 0.35, 0.15), (0.3, -0.25, 0.22, 0.12), (0.1, 0.45, 0.3, 0.1)):
            oval(dx, dy, rx, ry, "#8E2F0A")
        band(-1, -0.82, "#F4F0EA")
    elif look == "venus":
        for k, ya in enumerate((-0.7, -0.3, 0.1, 0.5)):
            band(ya, ya + 0.18, "#F0D49A" if k % 2 == 0 else "#D9A85E")
    elif look == "jupiter":
        cols = ("#E9D3B0", "#B07850", "#E9D3B0", "#C08A5A", "#F0DEC0", "#B07850", "#E9D3B0", "#C08A5A")
        for k, col in enumerate(cols):
            band(-0.9 + k * 0.23, -0.9 + k * 0.23 + 0.12, col)
        sx = 0.3 - 0.6 * ((t * 0.02) % 1)
        oval(sx, 0.3, 0.2, 0.11, "#C0502E")
    elif look == "saturn":
        for k, col in enumerate(("#F0DCA8", "#CDAE6E", "#F0DCA8", "#D8BC7C", "#F0DCA8")):
            band(-0.8 + k * 0.34, -0.8 + k * 0.34 + 0.16, col)
    elif look == "neptun":
        band(-0.5, -0.35, "#5A8AE8")
        band(0.3, 0.42, "#2E57B8")
        oval(-0.25, 0.1, 0.22, 0.12, "#27449A")
        oval(0.3, -0.15, 0.12, 0.04, "#DDE8FF")
    elif look == "uranus":
        band(-0.2, 0.2, "#B4E9EC")
    elif look == "io":
        for i in range(9):
            oval(-0.6 + 1.2 * rnd(i, 801), -0.6 + 1.2 * rnd(i, 802), 0.06 + 0.08 * rnd(i, 803), 0.05 + 0.06 * rnd(i, 804),
                 ("#C96A1E", "#4A3A2A", "#F2E6A0", "#A0331E")[i % 4])
    elif look == "europa":
        for i in range(7):
            y = -0.8 + 0.25 * i
            w = math.sqrt(max(0.0, 1 - y * y)) * 0.9
            c.create_line(cx - w * r, cy + (y + 0.1 * rnd(i, 811)) * r, cx + w * r, cy + (y - 0.1 * rnd(i, 812)) * r,
                          fill="#A0764F", width=lw)
    elif look == "enceladus":
        for i in range(4):
            c.create_line(cx + (-0.4 + 0.2 * i) * r, cy + 0.55 * r, cx + (-0.25 + 0.2 * i) * r, cy + 0.85 * r,
                          fill="#6FA9C9", width=lw * 1.5)
    elif look == "titan":
        band(-1, -0.6, "#E8B868")
    elif look == "pluto":
        oval(0.12, 0.12, 0.24, 0.22, "#F4EEE6")
        oval(0.38, 0.16, 0.16, 0.16, "#F4EEE6")
        fpoly(c, [(cx - 0.08 * r, cy + 0.2 * r), (cx + 0.5 * r, cy + 0.22 * r), (cx + 0.25 * r, cy + 0.62 * r)], "#F4EEE6")
        oval(-0.5, 0.25, 0.25, 0.18, "#7A4A32")
    else:                                                                    # Krater
        for i in range(8):
            rr = 0.08 + 0.12 * rnd(i, 821)
            d = (0.85 - rr) * math.sqrt(rnd(i, 822))
            a = 2 * math.pi * rnd(i, 823)
            oval(d * math.cos(a), d * math.sin(a), rr, rr, darker(base, 0.82))
    if look == "saturn":
        fpoly(c, [(cx + 2.1 * r * math.cos(math.radians(a)), cy + 0.42 * r * math.sin(math.radians(a))) for a in range(0, 181, 10)] +
              [(cx + 1.35 * r * math.cos(math.radians(a)), cy + 0.27 * r * math.sin(math.radians(a))) for a in range(180, -1, -10)],
              "#D9C49A")
    if shade:                                                                # Nachtseite
        pts = [(cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a))) for a in range(-90, 91, 10)]
        pts += [(cx + 0.45 * r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a))) for a in range(90, -91, -10)]
        fpoly(c, pts, darker(base, 0.55))


SATURN_RINGS = ((1.55, "#CDB88E", 0.1), (1.4, "#D9C49A", 0.12), (1.27, "#B8A27A", 0.05))
GIANT_BANDS = {"jupiter": ("#E9D3B0", "#B07850", "#F0DEC0", "#C08A5A", "#E9D3B0", "#A86E48"),
               "saturn": ("#F0DCA8", "#CDAE6E", "#F4E4B8", "#D8BC7C", "#F0DCA8", "#C9A866"),
               "uranus": ("#A8E4E8", "#94D8DD", "#B4E9EC", "#9FE0E4", "#A8E4E8", "#8FD3D8"),
               "neptun": ("#4A7BE0", "#3560C8", "#5A8AE8", "#2E57B8", "#4A7BE0", "#3F6FD8")}


def draw_giant(c, look, cx, cy, R, tt):
    """Gasplanet aus der Nähe (Umlaufbahn): Wolkenbänder laufen parallel zum Rand, darüber ein heller Dunstsaum."""
    bands = GIANT_BANDS.get(look, GIANT_BANDS["jupiter"])
    if look == "saturn":                                                  # Ringe hinter dem Planeten
        for rr, col, w in SATURN_RINGS:
            c.create_oval(cx - rr * R, cy - rr * R * 0.8, cx + rr * R, cy + rr * R * 0.8, outline=col, width=w * R * 0.3)
    c.create_oval(cx - 1.012 * R, cy - 1.012 * R, cx + 1.012 * R, cy + 1.012 * R, fill=mix(bands[0], "#FFFFFF", 0.5), outline="")
    k = 0
    r = R
    while r > R * 0.55:
        c.create_oval(cx - r, cy - r, cx + r, cy + r, fill=bands[k % len(bands)], outline="")
        r -= R * (0.018 + 0.012 * rnd(k, 611))
        k += 1
    if look == "jupiter":                                                 # Großer Roter Fleck zieht vorbei
        a = math.radians(-90 + 40 * math.sin(tt * 0.05))
        rx, ry = cx + math.cos(a) * R * 0.93, cy + math.sin(a) * R * 0.93
        c.create_oval(rx - 0.09 * R, ry - 0.025 * R, rx + 0.09 * R, ry + 0.025 * R, fill="#C0502E", outline="#E9D3B0",
                      width=max(1, 0.004 * R))
    elif look == "neptun":
        a = math.radians(-90 + 30 * math.sin(tt * 0.07 + 1))
        rx, ry = cx + math.cos(a) * R * 0.95, cy + math.sin(a) * R * 0.95
        c.create_oval(rx - 0.07 * R, ry - 0.016 * R, rx + 0.07 * R, ry + 0.016 * R, fill="#22388A", outline="")
    if look == "saturn":                                                  # vorderer Teil der Ringe
        for rr, col, w in SATURN_RINGS:
            c.create_arc(cx - rr * R, cy - rr * R * 0.8, cx + rr * R, cy + rr * R * 0.8, start=180, extent=180,
                         style="arc", outline=col, width=w * R * 0.3)


def draw_astronaut(c, x, yf, h, phase=0.0, walking=False, flip=False):
    """Astronaut im weißen Raumanzug mit goldenem Visier; ``yf`` = Füße, ``h`` = Größe in Pixeln."""
    m = -1 if flip else 1
    lw = max(1, h * 0.13)
    swing = math.sin(phase) * 0.12 * h if walking else 0.0
    hip, top = yf - 0.42 * h, yf - 0.78 * h
    c.create_rectangle(x - m * 0.24 * h, top + 0.02 * h, x - m * 0.08 * h, hip - 0.02 * h, fill="#B9C1CA", outline="")
    for dx, sw in ((-0.07, swing), (0.07, -swing)):
        c.create_line(x + dx * h, hip, x + dx * h + sw, yf - 0.04 * h, fill="#E9ECEF", width=lw, capstyle="round")
        c.create_oval(x + dx * h + sw - 0.07 * h, yf - 0.07 * h, x + dx * h + sw + 0.07 * h, yf, fill="#7D8794", outline="")
    for dx, sw in ((-0.17, -swing * 0.8), (0.17, swing * 0.8)):
        c.create_line(x + dx * h, top + 0.08 * h, x + dx * h * 1.15 + sw, top + 0.34 * h, fill="#E9ECEF", width=lw,
                      capstyle="round")
    round_rect(c, x - 0.16 * h, top, x + 0.16 * h, hip + 0.04 * h, 0.06 * h, fill="#F4F6F8", outline="#9AA4AD")
    c.create_rectangle(x - 0.06 * h, top + 0.1 * h, x + 0.06 * h, top + 0.18 * h, fill="#3D8BD4", outline="")
    hy = top - 0.1 * h
    c.create_oval(x - 0.14 * h, hy - 0.13 * h, x + 0.14 * h, hy + 0.12 * h, fill="#F4F6F8", outline="#9AA4AD")
    c.create_oval(x + m * 0.0 * h - 0.1 * h + m * 0.02 * h, hy - 0.08 * h, x + 0.1 * h + m * 0.02 * h, hy + 0.06 * h,
                  fill="#D9A21B", outline="")
    c.create_oval(x - 0.05 * h + m * 0.02 * h, hy - 0.06 * h, x - 0.01 * h + m * 0.02 * h, hy - 0.02 * h, fill="#FFF3C4",
                  outline="")


ROCKET_WASH = (("Die Putzkolonne rückt an!", 3.5), ("Hebebühnen hoch, Seile runter!", 2.0), ("Einschäumen", 3.5),
               ("Schrubben", 4.0), ("Abspülen", 2.5), ("Blitzblank!", 3.0), ("Die Putzkolonne fährt ab", 2.5))
ROCKET_WASH_T = sum(d for _, d in ROCKET_WASH)
WASH_LIFTS = (-16.0, -24.0, -32.0, -40.0)     # Hebebühnen-Wagen links neben der Rakete
WASH_VANS = (-56.0, -68.0, -82.0)             # Busse der Putzkolonne und der Schaumwagen
CLEANER_LOOK = {"shirt": "#F2B233", "pants": "#2B6CB0", "size": 1.0, "hat": True}


def rocket_wash_phase(t):
    """(Name, Fortschritt 0…1, Beginn) der Raketenwäsche zur Zeit t."""
    start = 0.0
    for name, d in ROCKET_WASH:
        if t < start + d:
            return name, (t - start) / d, start
        start += d
    return ROCKET_WASH[-1][0], 1.0, start - ROCKET_WASH[-1][1]


def cleaner_look(i):
    return dict(CLEANER_LOOK, skin=SKIN[int(rnd(i, 901) * len(SKIN)) % len(SKIN)],
                hair=HAIR[int(rnd(i, 902) * len(HAIR)) % len(HAIR)])


def draw_cleaner(c, x, yf, h, i, t, scrub=True, walking=False, side=-1, reach=0.0):
    """Reinigungskraft in gelber Weste mit langer Bürste; ``side``: Richtung der Bürste, ``reach``: Bürste nach oben."""
    look = cleaner_look(i)
    draw_person(c, x, yf, h, look, "walk" if walking else "stand", t * 9 + i)
    hx, hy = x + side * 0.16 * h, yf - 0.62 * h
    wob = math.sin(t * 11 + i * 1.3) * 0.12 * h if scrub else 0.0
    bx, by = hx + side * (0.55 - 0.3 * reach) * h, hy - (0.35 + 0.9 * reach) * h + wob
    c.create_line(hx, hy, bx, by, fill="#8B5A2B", width=max(1, 0.05 * h))
    c.create_oval(bx - 0.1 * h, by - 0.1 * h, bx + 0.1 * h, by + 0.1 * h, fill="#3D8BD4", outline="#2B6CB0")


def draw_wash_van(c, V, x, kind, s):
    """Bus der Putzkolonne bzw. Schaumwagen (Tank); Fahrtrichtung rechts."""
    if kind == "tank":
        fpoly(c, [V.p(x - 5, 1.2), V.p(x + 2.5, 1.2), V.p(x + 2.5, 4.6), V.p(x - 5, 4.6)], "#FFFFFF")
        c.create_oval(V.x(x - 5.4), V.y(4.9), V.x(x + 2.9), V.y(1.0), fill="#7FC8F2", outline="#3D8BD4", width=max(1, 0.2 * V.u))
    else:
        fpoly(c, [V.p(x - 5, 1.2), V.p(x + 2.5, 1.2), V.p(x + 2.5, 4.4), V.p(x - 5, 4.4)], "#F2B233")
        for k in range(3):
            bx, by = V.p(x - 3.8 + k * 1.6, 3.0)
            r = (0.45 + 0.15 * k) * V.u
            c.create_oval(bx - r, by - r, bx + r, by + r, fill="#FFFFFF", outline="#7FB2D0")
    fpoly(c, [V.p(x + 2.5, 1.2), V.p(x + 5, 1.2), V.p(x + 5, 3.4), V.p(x + 4, 4.4), V.p(x + 2.5, 4.4)], "#E6E9EC")
    fpoly(c, [V.p(x + 3.2, 2.8), V.p(x + 4.6, 2.8), V.p(x + 4.0, 3.9), V.p(x + 3.2, 3.9)], "#2B3A4A")
    for wx in (x - 3.2, x + 3.4):
        cx, cy = V.p(wx, 0.7)
        r = 0.75 * V.u
        c.create_oval(cx - r, cy - r, cx + r, cy + r, fill="#2B2B2B", outline="")



class RocketScreen(Screen):
    """Raketenflug: Startrampe mit Fangturm, Countdown, Start, Stufentrennung, Booster wird aufgefangen,
    Flug durchs All und Landung (bzw. Umlaufbahn um einen Gasplaneten)."""

    def __init__(self, app, index, direction=0, lines_screen=None):
        super().__init__(app)
        self.kind = "rakete"
        self.index = index
        self.lines_screen = lines_screen
        self.line = app.data["lines"]["rakete"][index]
        self.dest = app.data["space"]["targets"][index]
        self.home = app.data["space"]["home"]
        self.direction = direction
        self.clean = False         # nach dem Putzen glänzt die Rakete, nach dem nächsten Start ist sie wieder schmutzig
        self.wash = None           # Putzkolonne bei der Arbeit (Taste W)
        self.start_pad()

    def start_pad(self):
        self.phase = "pad"
        self.t0 = time.monotonic()
        self.boost = 0.0
        self.burn = 0.0            # bis dahin feuern die Triebwerke im All (nach ▶▶)
        self.door = None           # Luke offen: Astronauten steigen ein/aus, gehen hinaus oder schweben
        self.zoom_f = 0.0
        self.fact = 0
        self.crew_out = False      # Astronauten draußen (auf dem Boden bzw. beim Weltraumspaziergang)
        self.caught = False
        what = "Triebwerke" if self.in_orbit() else "Countdown"
        self.message = (f"Starship fliegt {self.target['to']}! Ö: Astronauten · ▼: {what}", time.monotonic() + 4)

    # --- Zustand ---
    @property
    def origin(self):
        return self.home if self.direction == 0 else self.dest

    @property
    def target(self):
        return self.dest if self.direction == 0 else self.home

    def target_is_dest(self):
        return self.direction == 0

    def stack(self):
        """Startet die ganze Rakete (mit Booster)? Nur auf der Erde."""
        return self.direction == 0

    def in_orbit(self):
        """Steht das Raumschiff gerade in einer Umlaufbahn um einen Gasplaneten?"""
        body = self.origin if self.phase in ("pad", "countdown", "launch") else self.target
        return not body["land"] and self.phase in ("pad", "countdown", "launch", "landing", "arrived")

    @property
    def t(self):
        return time.monotonic() - self.t0 + (self.boost if self.phase == "cruise" else 0.0)

    def count_len(self):
        return ROCKET_COUNT_T[0 if self.stack() else 1]

    def launch_len(self):
        if self.stack():
            return ROCKET_LAUNCH_T
        return ORBIT_LEAVE_T if not self.origin["land"] else SHIP_LAUNCH_T

    def cruise_len(self):
        return max(6.0, min(18.0, 6 + 2.4 * math.log10(max(1, self.dest["days"]))))

    def land_len(self):
        return ROCKET_LAND_T if self.target["land"] else ORBIT_T

    def progress(self):
        t = self.t
        if self.phase in ("launch", "staging", "catch"):
            return 0.03
        if self.phase == "cruise":
            return 0.03 + 0.94 * min(1.0, t / self.cruise_len())
        if self.phase == "landing":
            return 0.97 + 0.03 * min(1.0, t / self.land_len())
        return 1.0 if self.phase == "arrived" else 0.0

    def say(self, text, seconds=2.5):
        self.message = (text, time.monotonic() + seconds)

    def set_phase(self, phase):
        self.phase = phase
        self.t0 = time.monotonic()
        self.boost = 0.0

    def on_ground(self):
        return self.phase in ("pad", "arrived")

    def at_earth(self):
        return (self.phase == "pad" and self.direction == 0) or (self.phase == "arrived" and self.direction == 1)

    # --- Aktionen ---
    def go(self):
        """▼ / Leertaste: Countdown starten; im All schneller fliegen."""
        app = self.app
        if self.wash:
            self.say("Erst fertig putzen!", 2)
        elif self.door:
            self.say("Erst die Luke schließen: Taste Ö", 2)
        elif self.phase == "pad":
            if self.crew_out:
                self.say("Erst müssen alle Astronauten zurück an Bord: Taste Ö", 2.5)
            else:
                self.set_phase("countdown")
                n = int(self.count_len())
                words = ["eins", "zwei", "drei", "vier", "fünf"][:n][::-1]
                self.say("Countdown!", 1.5)
                app.sound.speak(", ".join(words).capitalize() + " – Zündung!")
        elif self.phase == "cruise":
            self.boost += 0.15 * self.cruise_len()
            self.burn = time.monotonic() + 0.8
            self.say("Triebwerke an – schneller!", 1.5)
        elif self.phase == "arrived":
            self.say(f"Rückflug zur Erde? Drücke R." if self.direction == 0 else
                     f"Nochmal {self.dest['to']}? Drücke R.", 2.5)
        app.animate()

    def door_mode(self):
        if self.in_orbit():
            return "space"
        if self.at_earth():
            return "tower"
        return "surface"

    def toggle_open(self):
        """Taste Ö: Luke auf – Astronauten steigen ein und aus, gehen auf dem Boden spazieren oder ins All."""
        app, now = self.app, time.monotonic()
        if self.wash:
            self.say("Während die Putzkolonne putzt, bleibt die Luke zu!", 2)
        elif not self.on_ground():
            self.say("Während des Flugs bleibt die Luke zu!", 2)
        elif self.door:
            d = self.door
            if d["closing"] is not None:
                return
            if now < d["done"]:
                self.say("Moment – die Astronauten sind noch unterwegs!", 2)
            else:
                d["closing"] = now
                if d["mode"] == "tower":
                    d["done_close"] = now + 0.6
                else:
                    d["done_close"] = now + d["span"]
                    self.say("Alle wieder an Bord!", 2.5)
        else:
            mode = self.door_mode()
            if mode == "tower":
                way = "in" if self.phase == "pad" else "out"
                span = 0.6 + CREW_T * 3 + 2.2
                self.say("Die Astronauten steigen über den Zugangsarm ein." if way == "in" else
                         "Die Astronauten steigen über den Turm aus.", 3)
            elif mode == "space":
                way, span = "space", 3.5
                self.say("Weltraumspaziergang! Die Astronautin ist mit einer Leine gesichert.", 3)
            else:
                way, span = "surface", SURFACE_OUT_T
                self.say("Die Astronauten fahren mit dem Aufzug hinunter.", 3)
            self.door = {"t0": now, "closing": None, "mode": mode, "way": way, "span": span, "done": now + span}
        app.animate()

    def zoom_target(self):
        return 1.0 if self.door and self.door["mode"] != "space" and self.door["closing"] is None else 0.0

    def announce(self):
        tg, name = self.target, self.target["name"]
        ph = self.phase
        if self.wash:
            text = show = "Die Putzkolonne putzt die Rakete von oben bis unten blitzeblank!"
        elif ph == "pad":
            if self.stack():
                text = (f"Willkommen an Bord von Starship! Heute fliegen wir {tg['to']}, {tg['kind']}. "
                        f"Die Reise dauert etwa {travel_text(self.dest['days'], True)}. Unten schiebt der Booster Super Heavy "
                        f"mit 33 Triebwerken, oben sitzt das Raumschiff Starship. Bitte anschnallen!")
            else:
                text = f"Bereit zum Rückflug zur Erde! Die Reise dauert etwa {travel_text(self.dest['days'], True)}."
            show = f"Flug {tg['to']}"
        elif ph == "countdown":
            text = show = "Countdown läuft – gleich zünden die Triebwerke!"
        elif ph == "launch":
            text = show = ("33 Triebwerke schieben uns ins All!" if self.stack() else "Abheben! Wir starten zurück zur Erde.")
        elif ph == "staging":
            text = show = "Stufentrennung! Das Raumschiff fliegt allein weiter, der Booster kehrt um."
        elif ph == "catch":
            text = show = "Der Booster fliegt zurück zum Fangturm. Die Greifarme fangen ihn auf!"
        elif ph == "cruise":
            p = min(1.0, self.t / self.cruise_len())
            rest = self.dest["days"] * (1 - p)
            far = self.dest["km"] * (p if self.direction == 0 else 1 - p)
            text = (f"Hier spricht eure Kommandantin. Wir sind {km_text(max(far, 1000), True)} von der Erde entfernt. "
                    f"Noch etwa {travel_text(max(1, round(rest)), True)} bis {tg['to'].split(' ', 1)[1] if ' ' in tg['to'] else name}.")
            facts = self.dest["facts"]
            if self.direction == 0 and facts:
                text += " Wusstest du schon? " + facts[self.fact % len(facts)]
                self.fact += 1
            show = f"Noch {travel_text(max(1, round(rest)))} – {km_text(max(far, 1000))} von der Erde"
        elif ph == "landing":
            text = show = (f"Wir schwenken in eine Umlaufbahn um den {name} ein." if not tg["land"] else
                           "Gleich landen wir auf der Erde. Der Fangturm fängt uns auf!" if self.direction == 1 else
                           f"Wir landen gleich {tg['at']}. Festhalten!")
        else:
            facts = tg["facts"] + [tg["gravity_text"], f"Die Temperatur: {tg['temp']}."]
            text = facts[self.fact % len(facts)]
            self.fact += 1
            show = text
        self.app.sound.speak(text)
        self.say(show, 4)
        self.app.animate()

    def welcome_text(self):
        tg = self.target
        if self.direction == 1:
            return "Willkommen zurück auf der Erde! Der Fangturm hat Starship sicher aufgefangen."
        if not tg["land"]:
            return f"Wir kreisen jetzt um den {tg['name']}! {tg['facts'][0]}"
        return f"Willkommen {tg['at']}! {tg['facts'][0]} {tg['gravity_text']}"

    def return_flight(self):
        """Taste R: vom Ziel zurück zur Erde (bzw. auf der Erde nochmal hin)."""
        if self.phase != "arrived":
            self.say("Erst ankommen – dann geht es zurück.", 2)
            self.app.animate()
            return
        if self.wash:
            self.say("Erst fertig putzen!", 2)
            self.app.animate()
            return
        if self.door or self.crew_out:
            self.say("Erst müssen alle Astronauten an Bord: Taste Ö", 2.5)
            self.app.animate()
            return
        self.app.sound.stop()
        self.direction = 1 - self.direction
        self.start_pad()
        self.app.redraw()
        self.app.animate()

    def back(self):
        self.app.sound.stop()
        self.app.show(self.lines_screen or LinesScreen(self.app, "rakete", self.index))

    def key(self, k, char):
        ch = (char or "").lower()
        if char in DOOR_KEYS or k == "odiaeresis":
            self.toggle_open()
        elif k in KEYS_NEXT or k in KEYS_OK:
            self.go()
        elif k in KEYS_BACK:
            self.back()
        elif ch == "v":
            self.announce()
        elif ch == "r":
            self.return_flight()
        elif ch == "w":
            self.wash_rocket()

    def tick(self):
        now, t = time.monotonic(), self.t
        if self.wash:
            wt = self.wash_t()
            name = rocket_wash_phase(wt)[0]
            if name != self.wash["said"]:
                self.wash["said"] = name
                self.say(name if name.endswith("!") else name + " …", 3)
                if name in ("Die Putzkolonne rückt an!", "Blitzblank!"):
                    self.app.sound.speak("Die Putzkolonne rückt an und putzt die Rakete blitzeblank!" if name != "Blitzblank!"
                                         else "Blitzblank! Die Rakete glänzt wie neu.")
            if wt >= ROCKET_WASH_T:
                self.wash = None
                self.clean = True
                self.say("Blitzblank! Die Rakete glänzt wie neu.", 3)
            return True
        z = self.zoom_target()
        if abs(self.zoom_f - z) > 1e-3:
            self.zoom_f += max(-0.06, min(0.06, z - self.zoom_f))
        d = self.door
        if d:
            if d["closing"] is not None and now >= d["done_close"]:
                self.door = None
                self.crew_out = False
            elif d["closing"] is None and now >= d["done"] and d["mode"] != "tower":
                self.crew_out = True
            return True
        if self.phase == "countdown" and t >= self.count_len():
            self.set_phase("launch")
            self.clean = False
            self.app.sound.play(SOUND_DIR / "jet.wav")
            self.say("Abheben!" if self.stack() else "Zündung – wir starten!", 2.5)
        elif self.phase == "launch" and t >= self.launch_len():
            if self.stack():
                self.set_phase("staging")
                self.say("Stufentrennung!", 3)
            else:
                self.set_phase("cruise")
                self.burn = time.monotonic() + 1.5
                self.say("Kurs auf die Erde!", 3)
        elif self.phase == "staging" and t >= STAGING_T:
            self.set_phase("catch")
            self.say("Der Booster fliegt zurück zum Fangturm …", 3)
        elif self.phase == "catch":
            if t >= CATCH_AT and not self.caught:
                self.caught = True
                self.say("Gefangen! Der Fangturm hat Super Heavy aufgefangen.", 3.5)
                self.app.sound.speak("Gefangen! Der Fangturm hat den Booster aufgefangen.")
            if t >= CATCH_T:
                self.caught = False
                self.set_phase("cruise")
                self.burn = time.monotonic() + 1.5
                self.say(f"Starship fliegt weiter {self.target['to']}!", 3)
        elif self.phase == "cruise" and t >= self.cruise_len():
            self.set_phase("landing")
            self.say(f"Anflug {self.target['to']}!" if self.target["land"] else f"Ankunft am {self.target['name']}!", 3)
        elif self.phase == "landing" and t >= self.land_len():
            self.set_phase("arrived")
            self.fact = 1
            self.say(("Willkommen zurück auf der Erde!" if self.direction == 1 else
                      f"Willkommen {self.target['at']}!" if self.target["land"] else
                      f"Umlaufbahn um den {self.target['name']} erreicht!"), 4)
            self.app.sound.speak(self.welcome_text())
        if self.phase in ("countdown", "launch", "staging", "catch", "cruise", "landing"):
            return True
        body = self.target if self.phase == "arrived" else self.origin
        anim = any(f in body.get("features", []) for f in ("staubteufel", "ausbruch", "geysir", "nieselregen")) \
            or self.in_orbit()
        return anim or now < self.message[1] or abs(self.zoom_f - z) > 1e-3

    # --- Putzkolonne (Taste W, am Weltraumbahnhof) ---
    def wash_t(self):
        return None if self.wash is None else time.monotonic() - self.wash["t0"]

    def wash_rocket(self):
        """Taste W: Am Weltraumbahnhof rückt die Putzkolonne an und putzt die Rakete blitzeblank."""
        if self.wash:
            self.say("Die Putzkolonne ist schon bei der Arbeit!", 2)
        elif not self.at_earth():
            self.say("Die Putzkolonne gibt es nur am Weltraumbahnhof auf der Erde.", 2.5)
        elif self.door:
            self.say("Erst die Luke schließen: Taste Ö", 2)
        else:
            self.wash = {"t0": time.monotonic(), "said": None}
            self.app.sound.play(SOUND_DIR / "bus.wav")
        self.app.animate()

    def wash_spot(self, i, salt, base, top):
        """Stelle auf der Rakete (für Schmutz, Schaum und Glitzern), in Weltkoordinaten."""
        y = base + 2 + (top - base - 6) * rnd(i, salt)
        half = 4.2
        if y > top - 16:
            half = 0.9 * nose_r(34 + (y - (top - 16)))
        return (-1 + 2 * rnd(i, salt + 1)) * half, y

    def draw_rocket_dirt(self, c, V, st):
        """Schmutz und Ruß auf der Rakete, beim Waschen Schaum."""
        base, top = st["base"], st["top"]
        if base is None or self.phase not in ("pad", "countdown", "arrived"):
            return
        wt = self.wash_t()
        name, f, _ = rocket_wash_phase(wt) if wt is not None else ("", 0.0, 0.0)
        order = [n for n, _ in ROCKET_WASH]
        step = order.index(name) if name else -1
        if not self.clean:
            gone = 0.0 if step < 3 else (f if step == 3 else 1.0)
            for i in range(40):
                if rnd(i, 913) < gone:
                    continue
                x, y = self.wash_spot(i, 911, base, top)
                r = (0.6 + 0.9 * rnd(i, 914)) * V.u
                px, py = V.p(x, y)
                c.create_oval(px - r, py - r * 0.8, px + r, py + r * 0.8, fill="#6B5A48", outline="")
            for k in range(10):                                              # Ruß über den Triebwerken
                if rnd(k, 915) < gone:
                    continue
                px, py = V.p(-3.6 + 0.8 * k, base + 1.5 + 2.5 * rnd(k, 916))
                r = (1.0 + 0.8 * rnd(k, 917)) * V.u
                c.create_oval(px - r, py - r, px + r, py + r, fill="#3A332C", outline="")
        amount = {2: f, 3: 1.0, 4: 1 - f}.get(step, 0.0)
        for i in range(80):
            if rnd(i, 923) >= amount:
                continue
            x, y = self.wash_spot(i, 921, base, top)
            r = (1.1 + 1.3 * rnd(i, 924)) * V.u
            px, py = V.p(x, y)
            c.create_oval(px - r, py - r, px + r, py + r, fill="#FBFDFF", outline="#D8E6F2")
        if step == 5:                                                        # Glitzern
            for i in range(22):
                x, y = self.wash_spot(i, 931, base, top)
                px, py = V.p(x, y)
                r = (1.2 + 1.8 * abs(math.sin(wt * 6 + i))) * V.u
                fpoly(c, [(px, py - r), (px + r * 0.25, py - r * 0.25), (px + r, py), (px + r * 0.25, py + r * 0.25),
                          (px, py + r), (px - r * 0.25, py + r * 0.25), (px - r, py), (px - r * 0.25, py - r * 0.25)], "#FFE27A")

    def draw_wash_crew(self, c, V, st):
        """Putzkolonne: Busse, Hebebühnen, Reinigungskräfte am Seil und am Boden."""
        wt = self.wash_t()
        if wt is None or st["base"] is None:
            return
        s = self.app.s
        base, top = st["base"], st["top"]
        name, f, _ = rocket_wash_phase(wt)
        step = [n for n, _ in ROCKET_WASH].index(name)
        working = 2 <= step <= 4
        drive = -150 * (1 - smooth(wt / 3.5)) - 150 * smooth((wt - 18.5) / 2.5)
        h = 3.2 * V.u
        # Busse und Schaumwagen
        for k, x in enumerate(WASH_VANS):
            draw_wash_van(c, V, x + drive, "tank" if k == 2 else "van", s)
        if step == 2:                                                        # Schaumkanone
            sx, sy = WASH_VANS[2] + drive + 1, 5.0
            for i in range(40):
                u = (rnd(i, 941) + wt * 0.8) % 1
                ty = base + (top - base) * (0.1 + 0.5 * rnd(i, 942))
                px = sx + (-5 - sx) * u
                py = sy + (ty - sy) * u + 25 * u * (1 - u)
                r = (0.6 + 0.8 * rnd(i, 943)) * V.u
                qx, qy = V.p(px, py)
                c.create_oval(qx - r, qy - r, qx + r, qy + r, fill="#FBFDFF", outline="#D8E6F2")
        # Hebebühnen
        e = smooth((wt - 3.5) / 2.0) * (1 - smooth((wt - 15.5) / 2.0))
        for i, tx in enumerate(WASH_LIFTS):
            x = tx + drive
            hi = base + (top - base) * (0.1 + 0.22 * i)
            bx = x + 1.5 + (-7.6 - x - 1.5) * e
            by = 4.6 + (hi - 4.6) * e
            fline(c, [V.p(x - 1, 3.6), V.p(bx - 0.4, by)], "#F2B233", 0.9 * V.u)
            fline(c, [V.p(x - 1, 3.6), V.p(bx - 0.4, by)], "#C98A12", 0.3 * V.u)
            fpoly(c, [V.p(x - 4, 1.2), V.p(x + 2.4, 1.2), V.p(x + 2.4, 3.6), V.p(x - 4, 3.6)], "#E05A2B")
            fpoly(c, [V.p(x + 2.4, 1.2), V.p(x + 4.6, 1.2), V.p(x + 4.6, 3.2), V.p(x + 3.6, 4.2), V.p(x + 2.4, 4.2)], "#E6E9EC")
            fpoly(c, [V.p(x + 3.0, 2.7), V.p(x + 4.3, 2.7), V.p(x + 3.7, 3.7), V.p(x + 3.0, 3.7)], "#2B3A4A")
            for wx in (x - 2.8, x + 3.2):
                cx, cy = V.p(wx, 0.7)
                c.create_oval(cx - 0.75 * V.u, cy - 0.75 * V.u, cx + 0.75 * V.u, cy + 0.75 * V.u, fill="#2B2B2B", outline="")
            fpoly(c, [V.p(bx - 1.7, by - 0.2), V.p(bx + 1.7, by - 0.2), V.p(bx + 1.7, by + 0.2), V.p(bx - 1.7, by + 0.2)], "#C46A1E")
            for k in range(2):
                px, py = V.p(bx - 0.75 + 1.5 * k, by + 0.2)
                draw_cleaner(c, px, py, h, 10 + 2 * i + k, wt, working, False, 1, 0.25 + 0.3 * k)
            fpoly(c, [V.p(bx - 1.7, by + 0.2), V.p(bx + 1.7, by + 0.2), V.p(bx + 1.7, by + 1.2), V.p(bx - 1.7, by + 1.2)], "#F28C28",
                  "#C46A1E", max(1, 0.15 * V.u))
            if step == 4:                                                    # Wasserstrahl
                for d in range(10):
                    u = (d / 10 + wt * 1.5) % 1
                    px, py = V.p(bx + 1.7 + (-4.5 - bx - 1.7) * u, by + 1.8 + 0.8 * u * (1 - u))
                    r = 0.35 * V.u
                    c.create_oval(px - r, py - r, px + r, py + r, fill="#7FC8F2", outline="")
        # Reinigungskräfte am Seil (vom Turm herab)
        if 3.5 <= wt < 17.5:
            down = smooth((wt - 3.5) / 2.5) * (1 - smooth((wt - 15.5) / 2.0))
            for j in range(5):
                y = top - 1 - (top - base - 12) * (0.12 + 0.17 * j) * down
                x = 6.2 + 0.25 * math.sin(wt * 2 + j)
                anchor = min(top + 6, TOWER_TOP)
                fline(c, [V.p(6.4, anchor), V.p(x, y + 2.2)], "#E53E3E", 0.12 * V.u)
                px, py = V.p(x, y)
                draw_cleaner(c, px, py, h, 30 + j, wt, working, False, -1, 0.1)
        # Reinigungskräfte am Boden
        for k in range(7):
            home = WASH_VANS[k % 3] + 2 + drive
            work = -11 + 3.4 * k
            go_in = smooth((wt - 2.5 - 0.15 * k) / 2.0)
            go_out = smooth((wt - 16 - 0.15 * k) / 2.0)
            if wt < 2.0 or wt > 19.5:
                continue
            x = work + (home - work) * go_out if go_out > 0 else home + (work - home) * go_in
            walking = 0 < go_in < 1 or 0 < go_out < 1
            px, py = V.p(x, 0)
            py += (0.8 + 0.8 * (k % 2)) * V.u
            draw_cleaner(c, px, py, h, k, wt, working and not walking, walking, 1 if work < 0 else -1, 0.7)

    # --- Zeichnen ---
    def draw(self, c, w, h):
        app, s = self.app, self.app.s
        hh = HEADER_H * s
        panel_w = min(430 * s, w * 0.38)
        x1, y1, x2, y2 = 0, hh, w - panel_w, h
        ph = self.phase
        if ph == "cruise":
            self.draw_cruise(c, x1, y1, x2, y2, w)
        elif ph == "staging":
            self.draw_staging(c, x1, y1, x2, y2, w)
        elif self.in_orbit() and ph in ("pad", "countdown", "launch", "landing", "arrived"):
            self.draw_orbit(c, x1, y1, x2, y2, w)
        else:
            self.draw_ground(c, x1, y1, x2, y2, w)
        color = self.line["color"]
        hh, left = header(app, c, w, color, self.back)
        bx = left + 30 * s
        bw = draw_badge(c, bx, hh / 2, self.dest["name"], color, "rakete", 64 * s, app.font(30, "bold"), border=5 * s)
        tf = app.font(28, "bold")
        dest = f"{self.origin['name']} → {self.target['name']}"
        c.create_text(bx + bw + 30 * s, hh / 2, text=fit_text(tf, dest, w - (bx + bw + 60 * s)), anchor="w",
                      font=tf, fill=text_color_for(color))
        self.draw_panel(c, w, h, w - panel_w, hh)

    def sky(self, c, x1, y1, x2, y2, top, bottom, stars):
        bands = 12
        for i in range(bands):
            c.create_rectangle(x1, y1 + (y2 - y1) * i / bands, x2, y1 + (y2 - y1) * (i + 1) / bands + 1,
                               fill=mix(top, bottom, i / (bands - 1)), outline="")
        if stars > 0:
            s = self.app.s
            for i in range(int(90 * stars)):
                sx, sy = x1 + (x2 - x1) * rnd(i, 41), y1 + (y2 - y1) * rnd(i, 42)
                r = (0.8 + 1.4 * rnd(i, 43)) * s
                c.create_oval(sx - r, sy - r, sx + r, sy + r, fill="#FFF7D6" if i % 5 else "#CFE0FF", outline="")

    def ground_state(self):
        """Was am Boden zu sehen ist: (Himmelskörper, Ansicht-Daten …) je nach Phase."""
        ph, t = self.phase, self.t
        st = {"body": self.origin, "stack": False, "ship": None, "booster": None, "space": 0.0, "arm": None,
              "crew_arm": None, "dust": 0.0, "smoke": 0.0, "cam": 0.0, "camx": 0.0, "alt": None, "glow": 0.0}
        earth = lambda b: b is self.home
        if ph in ("pad", "countdown", "launch"):
            body = self.origin
            st["body"] = body
            if self.stack():
                lift = 0.0
                if ph == "launch":
                    lift = 0.0 if t < 1.0 else 3.5 * (t - 1.0) ** 2.7
                    st["smoke"] = min(1.0, t / 1.5)
                    st["space"] = smooth((t - 3.5) / 6.5)
                    st["alt"] = (65 * max(0.0, (t - 1) / 9) ** 2, 5800 * max(0.0, (t - 1) / 9) ** 1.3)
                elif ph == "countdown":
                    st["smoke"] = smooth((t - (self.count_len() - 1.2)) / 1.2) * 0.6
                ang = 20 * smooth((t - 4.5) / 5.5) if ph == "launch" else 0.0
                x = lift * math.tan(math.radians(ang)) * 0.5
                fl = 0.0
                if ph == "countdown":
                    fl = 30 * smooth((t - (self.count_len() - 0.8)) / 0.8)
                elif ph == "launch":
                    fl = 40 + 25 * smooth(t / 4)
                st["booster"] = (x, MOUNT_H + lift, ang, fl)
                st["stack"] = True
                st["cam"] = max(0.0, lift - 35)
                st["camx"] = x
                st["arm"] = (MOUNT_H + BOOSTER_PIN + 14, 62.0)
                st["crew_arm"] = MOUNT_H + BOOSTER_H + HATCH_Y - 0.6 if ph == "pad" else None
            else:
                lift = 0.0
                fl = 0.0
                if ph == "launch":
                    lift = 0.0 if t < 0.8 else 4 * (t - 0.8) ** 2.7
                    fl = 26
                    if body["atmo"]:
                        st["space"] = smooth((t - 2) / 5)
                    st["dust"] = min(1.0, t / 1.0) * max(0.0, 1 - lift / 120)
                    st["alt"] = (40 * max(0.0, (t - 0.8) / 6.2) ** 2, 4000 * max(0.0, (t - 0.8) / 6.2) ** 1.3)
                elif ph == "countdown":
                    fl = 18 * smooth((t - (self.count_len() - 0.6)) / 0.6)
                st["ship"] = (0.0, LEG_DROP + lift, 0.0, fl, True)
                st["cam"] = max(0.0, lift - 30)
        elif ph == "catch":
            st["body"] = self.home
            if t < CATCH_AT:
                y = CATCH_BASE + 900 * (1 - t / CATCH_AT) ** 2
            else:
                y = CATCH_BASE
            sway = 0.0 if t < CATCH_AT else 1.2 * math.sin((t - CATCH_AT) * 5) * math.exp(-(t - CATCH_AT) * 1.6)
            fl = 0.0 if t < 2.0 or t > CATCH_AT + 0.05 else 18 + 10 * (1 - t / CATCH_AT)
            st["booster"] = (0.0, y, sway, fl)
            st["arm"] = (CATCH_BASE + BOOSTER_PIN, 55 * (1 - smooth((t - (CATCH_AT - 0.7)) / 0.8)))
            st["smoke"] = 0.4 * smooth((t - 4.0) / 1.2) * (1 - smooth((t - CATCH_AT - 0.5) / 2))
        else:                                                                # Landung oder angekommen
            body = self.target
            st["body"] = body
            earthy = earth(body)
            final = CATCH_BASE if earthy else LEG_DROP
            k = 1.0 if earthy else GROUND_SCALE                              # ohne Turm ist die Ansicht näher dran
            if ph == "landing":
                st["cam"] = 260 * k * (1 - smooth(t / 5.0))
                # Bauchlandung: waagerecht, Hitzeschild nach unten – dann aufrichten und auf den Triebwerken landen
                if t < 5.0:
                    x, y, ang = 70 * k * (1 - smooth(t / 5.5)), k * (370 - 210 * smooth(t / 5.0)), -90.0
                elif t < 6.6:
                    u = smooth((t - 5.0) / 1.6)
                    x, y, ang = 70 * k * (1 - smooth(t / 5.5)), k * (160 - 40 * u), -90 * (1 - u)
                else:
                    u = min(1.0, (t - 6.6) / (TOUCH_T - 6.6))
                    x, y, ang = 0.0, final + (120 * k - final) * (1 - u) ** 2, 0.0
                fl = 0.0
                if 5.0 <= t < TOUCH_T:
                    fl = 22 * (1 - 0.5 * smooth((t - 6.6) / 1.6))
                if body["atmo"] and t < 3.8:
                    st["glow"] = smooth(t / 0.6) * (1 - smooth((t - 2.8) / 1.0))
                st["ship"] = (x, y, ang, fl, not earthy)
                if not earthy:
                    st["dust"] = smooth((t - 6.9) / 0.8) * (1 - smooth((t - TOUCH_T) / 0.8))
                else:
                    st["arm"] = (CATCH_BASE + SHIP_PIN, 55 * (1 - smooth((t - (TOUCH_T - 0.6)) / 0.7)))
            else:
                st["ship"] = (0.0, final, 0.0, 0.0, not earthy)
                if earthy:
                    st["arm"] = (CATCH_BASE + SHIP_PIN, 0.0)
                    st["crew_arm"] = CATCH_BASE + HATCH_Y - 0.6
        if earth(st["body"]) and st["arm"] is None:
            st["arm"] = (MOUNT_H + BOOSTER_PIN + 14, 62.0)
        st["base"] = st["top"] = None                                        # Rakete von unten bis oben (zum Putzen)
        if st["stack"]:
            st["base"] = st["booster"][1]
            st["top"] = st["base"] + BOOSTER_H + SHIP_H
        elif st["ship"]:
            st["base"] = st["ship"][1]
            st["top"] = st["base"] + SHIP_H
        return st

    def view(self, x1, y1, x2, y2, st):
        W, H = x2 - x1, y2 - y1
        u = min(W / 150, 0.8 * H / 165) / (1.0 if st["body"] is self.home else GROUND_SCALE)
        V = View(x1 + 0.4 * W, y1 + 0.88 * H, u, st["camx"], st["cam"])
        z = smooth(self.zoom_f)
        if z > 0 and self.door:
            mode = self.door["mode"]
            if mode == "tower":
                fy = (st["crew_arm"] or 60) + 2
                uz = min(W / 28, H / 20)
                fx, ax, ay = 8.0, x1 + 0.5 * W, y1 + 0.55 * H
            else:
                uz = min(W / 52, 0.85 * H / 40)
                fx, fy, ax, ay = 14.0, 0.0, x1 + 0.42 * W, y1 + 0.9 * H
            V = View(V.ax + (ax - V.ax) * z, V.ay + (ay - V.ay) * z, u + (uz - u) * z,
                     V.fx + (fx - V.fx) * z, V.fy + (fy - V.fy) * z)
        wt = self.wash_t()
        if wt is not None and st["top"] is not None:
            # beim Putzen nah heran, langsam an der Rakete hinauf und wieder hinunter, zum Glitzern ganz heraus
            z = smooth(wt / 1.5) * (1 - smooth((wt - 15.5) / 1.5))
            pan = smooth((wt - 5) / 3) * (1 - smooth((wt - 11.5) / 3))
            uz = min(0.85 * H / 72, W / 105)
            fx, fy = -24.0, max(0.0, st["top"] - 0.8 * H / uz) * pan
            ax, ay = x1 + 0.56 * W, y1 + 0.92 * H
            V = View(V.ax + (ax - V.ax) * z, V.ay + (ay - V.ay) * z, V.u + (uz - V.u) * z,
                     V.fx + (fx - V.fx) * z, V.fy + (fy - V.fy) * z)
        return V

    def draw_ground(self, c, x1, y1, x2, y2, full_x2):
        app, s = self.app, self.app.s
        W, H = x2 - x1, y2 - y1
        st = self.ground_state()
        body = st["body"]
        V = self.view(x1, y1, x2, y2, st)
        now = time.monotonic()
        tt = now % 1000
        earthy = body is self.home
        sky = body.get("sky", SPACE_SKY)
        top, bottom = mix(sky[0], "#02030A", st["space"]), mix(sky[1], "#0A1430", st["space"])
        dark = int(top[1:3], 16) + int(top[3:5], 16) + int(top[5:7], 16) < 120
        self.sky(c, x1, y1, full_x2, y2, top, bottom, 1.0 if dark else 0.0)
        gy = V.y(0)
        sb = body.get("sky_body")
        if sb and gy > y1:
            draw_body(c, sb["look"], x1 + sb["x"] * W, y1 + sb["y"] * H + (gy - (y1 + 0.88 * H)) * 0.1,
                      sb["r"] * H, sb["look"] != "sonne", tt)
        feats = body.get("features", [])
        # Wolken über dem Weltraumbahnhof (beim Start fliegt man hindurch)
        if earthy:
            for i in range(10):
                cy = V.y(260 + 520 * rnd(i, 501))
                cx = x1 + W * (-0.1 + 1.3 * rnd(i, 502))
                if y1 - 60 * s < cy < y2 + 60 * s:
                    draw_cloud(c, cx, cy, (0.04 + 0.03 * rnd(i, 503)) * H, mix("#FFFFFF", top, st["space"]),
                               mix("#E2E9F0", top, st["space"]))
        if gy < y2 + 2 * H:
            # Hintergrund am Horizont
            if earthy:
                c.create_rectangle(x1, gy - 0.025 * H, full_x2, gy, fill="#3E8FC9", outline="")
                c.create_line(x1, gy - 0.025 * H, full_x2, gy - 0.025 * H, fill="#7FB8E6", width=max(1, s))
            else:
                n = 24
                pts = [(x1, gy)]
                for k in range(n + 1):
                    hh_ = (0.015 + 0.05 * rnd(k, 511 + len(body["code"]))) * H
                    pts.append((x1 + (full_x2 - x1) * k / n, gy - hh_))
                pts.append((full_x2, gy))
                fpoly(c, pts, body["far"])
                if "vulkan" in feats:
                    vx = x1 + 0.12 * W
                    fpoly(c, [(vx - 0.3 * W, gy), (vx - 0.06 * W, gy - 0.13 * H), (vx + 0.06 * W, gy - 0.13 * H),
                              (vx + 0.3 * W, gy)], mix(body["far"], body["rock"], 0.3))
                    fpoly(c, [(vx - 0.05 * W, gy - 0.125 * H), (vx + 0.05 * W, gy - 0.125 * H), (vx + 0.04 * W, gy - 0.13 * H),
                              (vx - 0.04 * W, gy - 0.13 * H)], body["rock"])
                if "eisberge" in feats:
                    for k in range(5):
                        bx_ = x1 + W * (0.05 + 0.2 * k)
                        bh = (0.08 + 0.06 * rnd(k, 521)) * H
                        fpoly(c, [(bx_ - 0.1 * W, gy), (bx_ - 0.02 * W, gy - bh), (bx_ + 0.03 * W, gy - bh * 0.8),
                                  (bx_ + 0.11 * W, gy)], "#F4F0EA")
                        fpoly(c, [(bx_ + 0.005 * W, gy - bh * 0.9), (bx_ + 0.03 * W, gy - bh * 0.8), (bx_ + 0.11 * W, gy),
                                  (bx_ + 0.03 * W, gy)], "#CFC4B6")
                if "ausbruch" in feats:
                    vx, vy = x1 + 0.15 * W, gy - 0.05 * H
                    fpoly(c, [(vx - 0.12 * W, gy), (vx - 0.02 * W, vy), (vx + 0.02 * W, vy), (vx + 0.12 * W, gy)], body["rock"])
                    for i in range(40):                                       # Schwefelfontäne
                        u_ = (rnd(i, 531) + tt * 0.35) % 1
                        a = math.radians(-90 + (rnd(i, 532) - 0.5) * 70)
                        sp = 0.55 * H
                        px = vx + math.cos(a) * sp * u_ * 0.6
                        py = vy + math.sin(a) * sp * u_ + 0.9 * H * u_ * u_ * 0.6
                        r = (2 + 3 * rnd(i, 533)) * s
                        c.create_oval(px - r, py - r, px + r, py + r, fill=mix("#F2E6A0", "#7FA8E0", u_), outline="")
                if "duenen" in feats:
                    pts = [(x1, gy + 0.004 * H)]
                    for k in range(41):
                        pts.append((x1 + (full_x2 - x1) * k / 40, gy - 0.012 * H * (1 + math.sin(k * 0.9 + 1.3))))
                    pts.append((full_x2, gy + 0.004 * H))
                    fpoly(c, pts, mix(body["ground"], body["far"], 0.4))
            c.create_rectangle(x1, gy, full_x2, y2 + 1, fill=body["ground"], outline="")
            D = lambda d: gy + d * 30 * V.u                                    # Tiefe auf dem Boden
            if earthy:
                self.draw_spaceport(c, V, gy, W, H, x1, full_x2)
            for f in feats:
                self.draw_feature(c, f, body, V, D, gy, x1, full_x2, W, H, tt)
        # Fangturm, Rakete, Greifarme
        if earthy:                                                           # Turm steht auch, wenn der Boden aus dem Bild ist
            arm_h, arm_open = st["arm"]
            draw_tower(c, V, "back", arm_h, arm_open)
            draw_mount(c, V)
        if st["smoke"] > 0 and earthy:
            for i in range(26):
                a = rnd(i, 541)
                spread = (8 + 55 * a) * st["smoke"]
                sx_ = V.x((spread if i % 2 else -spread))
                sy_ = V.y(2 + 10 * rnd(i, 542) * st["smoke"])
                r = (6 + 10 * rnd(i, 543)) * V.u * (0.4 + 0.6 * st["smoke"])
                c.create_oval(sx_ - r, sy_ - r * 0.7, sx_ + r, sy_ + r * 0.7, fill=mix("#F2F2F0", "#BFC4C9", rnd(i, 544)),
                              outline="")
        if st["booster"]:
            bx, by, ang, fl = st["booster"]
            F = V.frame(bx, by, ang)
            if st["stack"]:
                draw_stack(c, F, fl, tt, 1.0 if self.door else 0.0)
            else:
                draw_booster(c, F, fl, tt)
        if st["ship"]:
            sx, sy, ang, fl, legs = st["ship"]
            F = V.frame(sx, sy, ang)
            if st["glow"] > 0:                                               # Glühen beim Eintritt in die Atmosphäre
                for k, col in ((1.0, "#FF6B3D"), (0.7, "#FFB36B"), (0.4, "#FFE2B8")):
                    L = (14 + 6 * math.sin(tt * 23)) * st["glow"] * k
                    fpoly(c, F.pts([(-4.5, -1), (-4.5 - L, 6), (-4.5 - L * 1.2, 25), (-4.5 - L, 46), (-4.5, 50)]), col)
            door = 1.0 if self.door else 0.0
            draw_ship(c, F, fl, tt, door, legs)
        self.draw_rocket_dirt(c, V, st)
        if st["ship"]:
            if self.door and self.door["mode"] == "surface":
                self.draw_surface_crew(c, V, body)
        if st["dust"] > 0:
            for i in range(22):
                side = 1 if i % 2 else -1
                d = (6 + 34 * rnd(i, 551)) * st["dust"]
                r = (3 + 5 * rnd(i, 552)) * V.u * st["dust"]
                px, py = V.x(side * d), V.y(1.5 + 4 * rnd(i, 553))
                c.create_oval(px - r, py - r * 0.6, px + r, py + r * 0.6, fill=mix(body["ground"], "#FFFFFF", 0.3), outline="")
        if earthy:                                                           # Turm steht auch, wenn der Boden aus dem Bild ist
            arm_h, arm_open = st["arm"]
            draw_tower(c, V, "front", arm_h, arm_open, st["crew_arm"])
            if self.door and self.door["mode"] == "tower":
                self.draw_tower_crew(c, V, st["crew_arm"])
            self.draw_wash_crew(c, V, st)
        if "nieselregen" in body.get("features", []):
            for i in range(70):
                x = x1 + (full_x2 - x1) * ((rnd(i, 561) + tt * 0.05) % 1)
                y = y1 + (y2 - y1) * ((rnd(i, 562) + tt * 0.5) % 1)
                c.create_line(x, y, x - 4 * s, y + 14 * s, fill="#E8C690", width=max(1, s))
        self.draw_countdown(c, x1, y1, x2, y2)
        self.draw_readout(c, x1, y1, st["alt"])

    def draw_spaceport(self, c, V, gy, W, H, x1, x2):
        """Weltraumbahnhof: Tanklager, Halle mit Schild."""
        app, s = self.app, self.app.s
        for k, (x, r, h) in enumerate(((-95, 5, 26), (-83, 5, 22), (-71, 4, 30), (-60, 6, 20))):
            fpoly(c, [V.p(x - r, 0), V.p(x + r, 0), V.p(x + r, h), V.p(x - r, h)], "#E6E9EC")
            fpoly(c, [V.p(x + r * 0.4, 0), V.p(x + r, 0), V.p(x + r, h), V.p(x + r * 0.4, h)], "#C3C9D0")
            c.create_oval(V.x(x - r), V.y(h + r * 0.4), V.x(x + r), V.y(h - r * 0.4), fill="#F4F6F8", outline="")
        cx, cy = V.p(-44, 7)
        c.create_oval(cx - 7 * V.u, cy - 7 * V.u, cx + 7 * V.u, cy + 7 * V.u, fill="#E6E9EC", outline="#B9C1CA")
        fpoly(c, [V.p(-130, 0), V.p(-104, 0), V.p(-104, 34), V.p(-130, 34)], "#B9C1CA")
        fpoly(c, [V.p(-127, 0), V.p(-107, 0), V.p(-107, 26), V.p(-127, 26)], "#7D8794")
        if V.u * 26 > 70 * s:
            f = app.font(max(9, int(V.u * 3.2 / s)), "bold")
            c.create_text(V.x(-117), V.y(30), text="STARBASE", font=f, fill="#1E2A38")
        fpoly(c, [V.p(30, 0), V.p(70, 0), V.p(70, 1.2), V.p(30, 1.2)], "#8C949E")

    def draw_feature(self, c, f, body, V, D, gy, x1, x2, W, H, tt):
        s = self.app.s
        g, rock = body["ground"], body["rock"]
        u = V.u
        X0 = (x1 - V.ax) / u + V.fx - 30
        span = (x2 - x1) / u + 60
        seed = sum(ord(ch) for ch in body["code"])
        if f == "krater":
            for i in range(9):
                d = rnd(i, seed + 1)
                x = V.x(X0 + span * rnd(i, seed + 2))
                y = D(0.1 + 0.9 * d)
                r = (4 + 9 * rnd(i, seed + 3)) * u * (0.5 + 0.7 * d)
                c.create_oval(x - r, y - r * 0.22, x + r, y + r * 0.22, fill=mix(g, "#FFFFFF", 0.18), outline="")
                c.create_oval(x - r * 0.85, y - r * 0.15, x + r * 0.85, y + r * 0.2, fill=darker(g, 0.78), outline="")
        elif f == "felsen":
            for i in range(12):
                d = rnd(i, seed + 11)
                x = V.x(X0 + span * rnd(i, seed + 12))
                y = D(0.05 + 0.95 * d)
                r = (0.8 + 2.2 * rnd(i, seed + 13)) * u * (0.6 + 0.6 * d)
                fpoly(c, [(x - r, y), (x - r * 0.6, y - r * 0.8), (x + r * 0.3, y - r), (x + r, y - r * 0.3), (x + r * 0.9, y)], rock)
                fpoly(c, [(x - r * 0.6, y - r * 0.8), (x + r * 0.3, y - r), (x + r * 0.1, y - r * 0.5)], mix(rock, "#FFFFFF", 0.25))
        elif f == "spuren":
            for i in range(14):
                x, y = V.x(8 + i * 2.2), D(0.25 + 0.012 * i) + (2 * u if i % 2 else 0)
                c.create_oval(x - 0.5 * u, y - 0.2 * u, x + 0.5 * u, y + 0.2 * u, fill=darker(g, 0.8), outline="")
        elif f == "staubteufel":
            x = V.x(X0 + span * ((0.7 + tt * 0.01) % 1))
            for k in range(8):
                y = gy - k * 0.03 * H
                r = (3 + k * 1.6 + math.sin(tt * 6 + k) * 0.8) * u
                c.create_oval(x - r + math.sin(tt * 3 + k * 0.7) * 2 * u, y - r * 0.25, x + r + math.sin(tt * 3 + k * 0.7) * 2 * u,
                              y + r * 0.25, fill=mix(g, "#F2D3B0", 0.5 + 0.05 * k), outline="")
        elif f == "flecken":
            cols = {"IO": ("#C96A1E", "#4A3A2A", "#A0331E", "#F2E6A0"), "TRIT": ("#9C7F78", "#6B5550"),
                    "PLUT": ("#B98A6A", "#8C5A40")}.get(body["code"], (rock,))
            for i in range(10):
                d = rnd(i, seed + 21)
                x = V.x(X0 + span * rnd(i, seed + 22))
                y = D(0.1 + 0.9 * d)
                r = (5 + 10 * rnd(i, seed + 23)) * u * (0.5 + 0.6 * d)
                c.create_oval(x - r, y - r * 0.2, x + r, y + r * 0.2, fill=cols[i % len(cols)], outline="")
        elif f == "risse":
            col = "#A0764F" if body["code"] == "EURO" else "#7FB2D0"
            for i in range(7):
                ya, yb = D(rnd(i, seed + 31)), D(rnd(i, seed + 32))
                xa = V.x(X0 + span * rnd(i, seed + 33))
                pts = [(xa + k * 0.06 * W, ya + (yb - ya) * k / 6 + math.sin(k * 2.1 + i) * 3 * s) for k in range(7)]
                fline(c, pts, col, 0.5 * u)
        elif f == "rillen":
            for i in range(6):
                y = D(0.15 + 0.14 * i)
                c.create_line(x1, y, x2, y + 0.02 * H, fill=darker(g, 0.86), width=max(1, 0.4 * u))
        elif f == "eis":
            for i in range(10):
                d = rnd(i, seed + 41)
                x = V.x(X0 + span * rnd(i, seed + 42))
                y = D(0.1 + 0.9 * d)
                c.create_line(x, y, x + (4 + 8 * d) * u, y, fill="#FFFFFF", width=max(1, 0.4 * u))
        elif f == "seen":
            for i in range(3):
                x = V.x(X0 + span * (0.15 + 0.3 * i + 0.1 * rnd(i, seed + 51)))
                y = D(0.35 + 0.4 * rnd(i, seed + 52))
                r = (16 + 14 * rnd(i, seed + 53)) * u
                c.create_oval(x - r, y - r * 0.16, x + r, y + r * 0.16, fill="#3B3524", outline="")
                c.create_oval(x - r * 0.6, y - r * 0.05, x + r * 0.2, y + r * 0.02, fill="#6B5E3E", outline="")
        elif f == "platten":
            for i in range(8):
                y = D(0.1 + 0.12 * i)
                c.create_line(x1, y, x2, y + (rnd(i, seed + 61) - 0.5) * 0.04 * H, fill=darker(g, 0.8), width=max(1, 0.3 * u))
        elif f == "geysir":
            col = "#4A3F3C" if body["code"] == "TRIT" else "#E8F4FF"
            for j in range(3):
                gx = V.x(X0 + span * (0.55 + 0.15 * j))
                gyy = D(0.2 + 0.2 * j)
                hgt = (0.35 + 0.15 * j) * H
                for i in range(26):
                    u_ = (rnd(i, seed + 71 + j) + tt * 0.6) % 1
                    px = gx + (rnd(i, seed + 72) - 0.5) * 0.04 * W * u_ + (u_ * 0.06 * W if body["code"] == "TRIT" else 0)
                    py = gyy - hgt * u_ * (1.2 - 0.5 * u_)
                    r = (1.5 + 3 * u_) * s
                    c.create_oval(px - r, py - r, px + r, py + r, fill=col, outline="")

    def draw_surface_crew(self, c, V, body):
        """Aufzug von der Luke hinunter, Astronauten hüpfen auf dem Boden herum."""
        d = self.door
        now = time.monotonic()
        span = d["span"]
        tau = min(now - d["t0"], span) if d["closing"] is None else max(0.0, span - (now - d["closing"]))
        lift = smooth(min(1.0, tau / 2.5))
        hatch = LEG_DROP + HATCH_Y
        py = hatch - (hatch - 0.2) * lift
        x0, x1 = 4.6, 9.4
        fline(c, [V.p(x0 + 0.2, hatch + 3.6), V.p(x0 + 0.2, py + 0.4)], "#5A616B", 0.15 * V.u)
        fline(c, [V.p(x1 - 0.2, hatch + 3.6), V.p(x1 - 0.2, py + 0.4)], "#5A616B", 0.15 * V.u)
        fpoly(c, [V.p(x0, py), V.p(x1, py), V.p(x1, py + 0.5), V.p(x0, py + 0.5)], "#F2B233")
        g = body["gravity"]
        hop_h = min(2.4, 0.35 / max(g, 0.05)) if g < 0.9 else 0.0
        wander = (now - d["t0"] - span) if d["closing"] is None and now - d["t0"] > span else 0.0
        H = 3.2 * V.u
        for k in range(3):
            walk = max(0.0, min(1.0, (tau - 2.5 - 0.5 * k) / 2.0))
            spot = 14 + 7 * k
            x = 5.5 + 1.4 * k + (spot - 5.5 - 1.4 * k) * smooth(walk)
            ph = now * 3 + k * 1.7
            moving = 0 < walk < 1 or wander > 0
            if wander > 0:
                x += 3 * math.sin(wander * 0.6 + k * 2)
            y = py + 0.5 if walk <= 0 else 0.0
            if moving and walk > 0:
                y += hop_h * abs(math.sin(ph * 0.8))
            draw_astronaut(c, V.x(x), V.y(y), H, ph * 2, moving and walk > 0, flip=wander > 0 and math.cos(wander * 0.6 + k * 2) < 0)

    def draw_tower_crew(self, c, V, crew_h):
        """Astronauten gehen über den Zugangsarm zwischen Turm und Luke."""
        d = self.door
        if crew_h is None:
            return
        t_all = time.monotonic() - d["t0"] - 0.6
        H = 2.6 * V.u
        a, b = TOWER_X[0] - 0.5, 4.8
        if d["way"] == "out":
            a, b = b, a
        for k in range(4):
            t = t_all - k * CREW_T
            if t < 0 or t > 2.2:
                continue
            x = a + (b - a) * t / 2.2
            draw_astronaut(c, V.x(x), V.y(crew_h - 0.2), H, t * 9, True, flip=b < a)

    def draw_countdown(self, c, x1, y1, x2, y2):
        if self.phase != "countdown":
            return
        t = self.t
        n = math.ceil(self.count_len() - t)
        if n <= 0:
            return
        f = self.app.font(140, "bold")
        k = 1 + 0.3 * (1 - ((self.count_len() - t) % 1))
        cx, cy = x1 + 0.72 * (x2 - x1), y1 + 0.35 * (y2 - y1)
        c.create_text(cx + 6 * self.app.s, cy + 8 * self.app.s, text=str(n), font=f, fill="#1E2A38")
        c.create_text(cx, cy, text=str(n), font=f, fill="#FFD54A" if k < 1.15 else "#FFFFFF")

    def draw_readout(self, c, x1, y1, alt):
        if not alt:
            return
        app, s = self.app, self.app.s
        km, v = alt
        text = f"Höhe {km:.0f} km   ·   {int(round(v, -2)):,} km/h".replace(",", ".")
        f = app.font(17, "bold")
        tw = f.measure(text) + 30 * s
        round_rect(c, x1 + 20 * s, y1 + 18 * s, x1 + 20 * s + tw, y1 + 58 * s, 20 * s, fill="#1E2A38", outline="")
        c.create_text(x1 + 20 * s + tw / 2, y1 + 38 * s, text=text, font=f, fill=LED)

    def draw_staging(self, c, x1, y1, x2, y2, full_x2):
        """Stufentrennung hoch über der Erde: Starship zündet, Super Heavy dreht um."""
        s = self.app.s
        W, H = x2 - x1, y2 - y1
        t = self.t
        tt = time.monotonic() % 1000
        self.sky(c, x1, y1, full_x2, y2, "#02030A", "#14306A", 0.8)
        R = 3.2 * W                                                           # Erde unten im Bild
        cx, cy = x1 + 0.5 * W, y1 + 0.9 * H + R
        c.create_oval(cx - R - 0.02 * H, cy - R - 0.02 * H, cx + R + 0.02 * H, cy + R + 0.02 * H, fill="#6FB6F0", outline="")
        c.create_oval(cx - R, cy - R, cx + R, cy + R, fill="#2F74C8", outline="")
        for i in range(6):
            draw_cloud(c, x1 + W * (0.1 + 0.18 * i), y1 + 0.93 * H + 0.02 * H * rnd(i, 571), 0.025 * H, "#F4F8FA", "#DCE6EE")
        u = 0.72 * H / 125
        ang = 20.0
        a = math.radians(ang)
        upx, upy = math.sin(a), -math.cos(a)
        bx0, by0 = x1 + 0.42 * W, y1 + 0.82 * H
        sep = max(0.0, t - 0.6)
        ds = 26 * sep * sep                                                  # Raumschiff fliegt davon
        db = -3 * sep * sep
        flip = 180 * smooth((t - 1.2) / 2.3)
        cxb = bx0 + upx * (db + 35) * u
        cyb = by0 + upy * (db + 35) * u
        ab = math.radians(ang + flip)
        B = Frame(cxb - math.sin(ab) * 35 * u, cyb + math.cos(ab) * 35 * u, u, ang + flip)
        fl_b = 16 if t > 3.4 else 0.0
        draw_booster(c, B, fl_b, tt)
        S = Frame(bx0 + upx * (BOOSTER_H + ds) * u, by0 + upy * (BOOSTER_H + ds) * u, u, ang)
        draw_ship(c, S, 24 * smooth(t / 0.4), tt)
        if t < 1.2:                                                           # Feuer aus dem Ring
            ring = Frame(bx0 + upx * (db + BOOSTER_H) * u, by0 + upy * (db + BOOSTER_H) * u, u, ang)
            for side in (-1, 1):
                L = (6 + 4 * math.sin(tt * 40)) * (1 - t / 1.2)
                fpoly(c, ring.pts([(side * 4.5, -1.2), (side * (4.5 + L), 0.6), (side * (4.5 + L * 0.7), -2.4)]), "#FFB52E")

    def draw_cruise(self, c, x1, y1, x2, y2, full_x2):
        """Flug durchs All: Sterne ziehen vorbei, hinten wird die Erde kleiner, vorne wächst das Ziel."""
        s = self.app.s
        W, H = x2 - x1, y2 - y1
        t = self.t
        tt = time.monotonic() % 1000
        p = min(1.0, t / self.cruise_len())
        self.sky(c, x1, y1, full_x2, y2, SPACE_SKY[0], SPACE_SKY[1], 0)
        for layer, (speed, size, count) in enumerate(((0.01, 0.8, 60), (0.03, 1.3, 35), (0.08, 1.8, 14))):
            for i in range(count):
                sx = x1 + ((rnd(i, 581 + layer) - t * speed) % 1) * (full_x2 - x1)
                sy = y1 + rnd(i, 591 + layer) * H
                r = size * s
                c.create_oval(sx - r, sy - r, sx + r, sy + r, fill="#FFF7D6" if i % 4 else "#CFE0FF", outline="")
        draw_body(c, "sonne", x1 + 0.9 * W, y1 + 0.12 * H, 0.03 * H, False)
        og, tg = self.origin, self.target
        ro = 0.55 * H * (1 - p) ** 3 + 0.02 * H
        draw_body(c, og["look"], x1 + (0.02 - 0.15 * p) * W, y1 + 0.72 * H, ro, True, tt)
        rt = 0.02 * H + 0.26 * H * smooth(p) ** 2
        draw_body(c, tg["look"], x1 + 0.86 * W, y1 + 0.45 * H, rt, True, tt)
        outer = SOLAR_AU.get(self.dest["planet"], 1) > 2
        if outer and 0.2 < p < 0.55:                                          # Asteroidengürtel
            for i in range(18):
                ax = x1 + W * (1.2 - ((p - 0.2) / 0.35) * 1.5 - 0.6 * rnd(i, 601) + 0.6)
                ay = y1 + H * rnd(i, 602)
                r = (4 + 10 * rnd(i, 603)) * s
                fpoly(c, [(ax - r, ay), (ax - r * 0.4, ay - r * 0.8), (ax + r * 0.6, ay - r * 0.6), (ax + r, ay + r * 0.2),
                          (ax + r * 0.2, ay + r * 0.8), (ax - r * 0.7, ay + r * 0.6)], "#7A6E62")
        u = 0.36 * W / 52
        bob = math.sin(tt * 1.3) * 0.01 * H
        F = Frame(x1 + 0.22 * W, y1 + 0.42 * H + bob, u, 90)
        fl = 18 if time.monotonic() < self.burn else 0
        draw_ship(c, F, fl, tt)

    def draw_orbit(self, c, x1, y1, x2, y2, full_x2):
        """Umlaufbahn um einen Gasplaneten (Jupiter, Saturn, Uranus, Neptun): der Riese füllt den unteren Bildteil."""
        s = self.app.s
        W, H = x2 - x1, y2 - y1
        tt = time.monotonic() % 1000
        ph, t = self.phase, self.t
        body = self.target if ph in ("landing", "arrived") else self.origin
        self.sky(c, x1, y1, full_x2, y2, SPACE_SKY[0], SPACE_SKY[1], 1.0)
        draw_body(c, "sonne", x1 + 0.9 * W, y1 + 0.1 * H, 0.02 * H, False)
        if ph == "landing":
            g = smooth(t / ORBIT_T)
        elif ph == "launch":
            g = 1 - smooth(t / ORBIT_LEAVE_T)
        else:
            g = 1.0
        R = (0.25 + 1.35 * g) * W
        cy = y1 + 0.62 * H + R - 0.1 * H * (1 - g) + (1 - g) * 0.2 * H
        draw_giant(c, body["look"], x1 + 0.55 * W, cy, R, tt)
        moons = {"jupiter": ("io", "europa", "ganymed"), "saturn": ("titan", "enceladus"), "neptun": ("triton",),
                 "uranus": ("mond",)}.get(body["look"], ())
        for k, m in enumerate(moons):
            draw_body(c, m, x1 + W * (0.12 + 0.3 * k), y1 + H * (0.12 + 0.08 * (k % 2)), 0.025 * H, True, tt)
        u = 0.5 * W / 52
        ang = 90.0
        fl = 0.0
        if ph == "landing":
            turn = smooth((t - 1.0) / 1.2) * (1 - smooth((t - 4.6) / 1.2))
            ang = 90 + 180 * turn
            fl = 20 if 2.2 < t < 4.5 else 0
        elif ph in ("launch", "countdown"):
            fl = 20 if ph == "launch" else 14 * smooth((t - (self.count_len() - 0.5)) / 0.5)
        bob = math.sin(tt * 0.9) * 0.01 * H
        a = math.radians(ang)                                                # um die Mitte drehen
        F = Frame(x1 + 0.34 * W - math.sin(a) * 25 * u, y1 + 0.34 * H + bob + math.cos(a) * 25 * u, u, ang)
        door = 1.0 if self.door else 0.0
        draw_ship(c, F, fl, tt, door)
        if self.door:                                                         # Weltraumspaziergang
            d = self.door
            now = time.monotonic()
            tau = min(now - d["t0"], d["span"]) if d["closing"] is None else max(0.0, d["span"] - (now - d["closing"]))
            k = smooth(tau / d["span"])
            hx, hy = F.p(4.5, HATCH_Y + 1.8)
            ax = hx + (0.1 * W + math.sin(now * 0.7) * 0.02 * W) * k
            ay = hy - (0.12 * H + math.cos(now * 0.9) * 0.02 * H) * k
            c.create_line(hx, hy, (hx + ax) / 2, (hy + ay) / 2 + 0.05 * H * k, ax, ay, fill="#F2B233", smooth=True,
                          width=max(1, 2 * s))
            draw_astronaut(c, ax, ay + 1.3 * u, 2.6 * u, now * 2, False)
        self.draw_countdown(c, x1, y1, x2, y2)

    def draw_solar_map(self, c, x1, y1, x2, y2):
        """Kleine Karte des Sonnensystems mit dem Weg der Rakete."""
        s = self.app.s
        round_rect(c, x1, y1, x2, y2, 12 * s, fill="#0B1026", outline="#3A4A5C", width=2 * s)
        p = self.progress()
        planet = self.dest["planet"]
        if planet == "erde":                                                  # Mond: Erde und Mondbahn
            ex, ey, R = x1 + 0.3 * (x2 - x1), (y1 + y2) / 2, 0.36 * (y2 - y1)
            c.create_oval(ex + R * 1.6 - R, ey - R, ex + R * 1.6 + R, ey + R, outline="#3A4A5C", width=max(1, s))
            draw_body(c, "erde", ex, ey, 0.12 * (y2 - y1), True)
            mx, my = ex + R * 2.6, ey
            draw_body(c, "mond", mx, my, 0.06 * (y2 - y1), True)
            a, b = (ex + 0.12 * (y2 - y1), ey), (mx - 0.06 * (y2 - y1), my)
        else:
            sx, sy = x1 + 14 * s, (y1 + y2) / 2
            Rmax = (x2 - x1) - 30 * s
            pos = {}
            for name, au in SOLAR_AU.items():
                r = Rmax * math.sqrt(au / 40)
                pts = [(sx + r * math.cos(math.radians(a)), sy + r * math.sin(math.radians(a))) for a in range(-80, 81, 4)]
                for piece in clip_polyline(pts, x1 + 3 * s, y1 + 3 * s, x2 - 3 * s, y2 - 3 * s):
                    c.create_line(piece, fill="#26324A", width=max(1, s))
                ang = math.radians(SOLAR_ANGLE[name])
                px, py = sx + r * math.cos(ang), sy + r * math.sin(ang) * 0.8
                pos[name] = (px, py)
                rr = (5 if name in ("jupiter", "saturn") else 3.5) * s
                draw_body(c, name, px, py, rr, False)
            draw_body(c, "sonne", sx, sy, 7 * s, False)
            a, b = pos["erde"], pos[planet]
        if self.direction == 1:
            a, b = b, a
        mx_, my_ = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 0.25 * abs(b[0] - a[0]) - 6 * s
        curve = [((1 - k) ** 2 * a[0] + 2 * (1 - k) * k * mx_ + k * k * b[0],
                  (1 - k) ** 2 * a[1] + 2 * (1 - k) * k * my_ + k * k * b[1]) for k in [i / 30 for i in range(31)]]
        c.create_line([v for q in curve for v in q], fill=self.line["color"], width=max(1, 2 * s), dash=(4, 3))
        k = p
        qx = (1 - k) ** 2 * a[0] + 2 * (1 - k) * k * mx_ + k * k * b[0]
        qy = (1 - k) ** 2 * a[1] + 2 * (1 - k) * k * my_ + k * k * b[1]
        c.create_oval(qx - 5 * s, qy - 5 * s, qx + 5 * s, qy + 5 * s, fill="#FFFFFF", outline=self.line["color"], width=2 * s)

    def draw_panel(self, c, w, h, px1, top):
        app, s = self.app, self.app.s
        px2 = w - 24 * s
        py = top + 24 * s
        pw = px2 - px1 - 48 * s
        round_rect(c, px1 + 5 * s, py + 7 * s, px2 + 5 * s, h - 24 * s + 7 * s, 26 * s, fill=SHADOW, outline="")
        round_rect(c, px1, py, px2, h - 24 * s, 26 * s, fill=PANEL, outline="")
        ix = px1 + 24 * s
        label_font, big_font, mid_font = app.font(14, "bold"), app.font(26, "bold"), app.font(17, "bold")
        map_h = min(pw * 0.55, (h - top) * 0.24)
        self.draw_solar_map(c, ix - 8 * s, py + 16 * s, ix + pw + 8 * s, py + 16 * s + map_h)
        y = py + 16 * s + map_h + 24 * s
        tg, dest = self.target, self.dest
        c.create_text(ix, y, text="REISEZIEL", anchor="w", font=label_font, fill="#F7D117")
        c.create_text(ix + pw, y, text=f"{self.origin['name']} → {tg['name']}", anchor="e", font=app.font(14),
                      fill="#B8C4D0")
        y += 22 * s
        c.create_text(ix, y, text=fit_text(big_font, tg["name"], pw), anchor="nw", font=big_font, fill="white")
        y += big_font.metrics("linespace")
        kind = tg["kind"][0].upper() + tg["kind"][1:]
        c.create_text(ix, y, text=fit_text(mid_font, kind, pw), anchor="nw", font=mid_font, fill="#CFE8FF")
        y += mid_font.metrics("linespace")
        c.create_text(ix, y, text=fit_text(mid_font, f"{km_text(dest['km'])} · Reise ca. {travel_text(dest['days'])}", pw),
                      anchor="nw", font=mid_font, fill="#9FE3B0")
        y += mid_font.metrics("linespace")
        c.create_text(ix, y, text=fit_text(mid_font, f"Schwerkraft {gravity_text(tg['gravity'])} · {tg['temp']}", pw),
                      anchor="nw", font=mid_font, fill="#F2C38B")
        y += mid_font.metrics("linespace") + 10 * s
        round_rect(c, ix, y, ix + pw, y + 14 * s, 7 * s, fill="#3A4A5C", outline="")
        frac = self.progress()
        if frac > 0:
            round_rect(c, ix, y, ix + max(14 * s, pw * frac), y + 14 * s, 7 * s, fill=self.line["color"], outline="")
        ground = self.on_ground()
        go_label = "▶▶" if self.phase == "cruise" else "▼"
        buttons = [(go_label, self.go, self.phase in ("pad", "cruise"), "#F7D117", PANEL, 30),
                   ("Ansage", self.announce, True, "#3D8BD4", "white", 17),
                   ("R", self.return_flight, self.phase == "arrived", "#8E6BBF", "white", 30),
                   ("Ö", self.toggle_open, ground and not self.wash, "#2BA59B", "white", 30),
                   ("W", self.wash_rocket, self.at_earth() and not self.door and not self.wash, "#3D8BD4", "white", 30)]
        bgap = 12 * s
        bsize = min(84 * s, (pw - (len(buttons) - 1) * bgap) / len(buttons))
        by2 = h - 50 * s
        btn_y = by2 - bsize - 76 * s
        bx1 = (px1 + px2) / 2 - (len(buttons) * bsize + (len(buttons) - 1) * bgap) / 2
        for sym, cb, enabled, bg, fg, size in buttons:
            round_rect(c, bx1, btn_y, bx1 + bsize, btn_y + bsize, 24 * s, fill=bg if enabled else "#3A4A5C", outline="")
            c.create_text(bx1 + bsize / 2, btn_y + bsize / 2, text=sym, font=app.font(size, "bold"),
                          fill=fg if enabled else "#5A6A7C")
            if enabled:
                app.hit(bx1, btn_y, bx1 + bsize, btn_y + bsize, cb)
            bx1 += bsize + bgap
        if self.wash:
            label, cb, on = "Die Putzkolonne putzt …", None, False
        elif self.phase == "pad":
            label, cb, on = ("🚀  Countdown starten" if not self.in_orbit() else "🚀  Triebwerke zünden"), self.go, True
        elif self.phase == "arrived":
            label, cb, on = ("⟲  Rückflug zur Erde" if self.direction == 0 else f"🚀  Nochmal {dest['to']}",
                             self.return_flight, True)
        else:
            label, cb, on = "Guten Flug!", None, False
        rbw, rbh = px2 - px1 - 48 * s, 56 * s
        rby = by2 - rbh
        round_rect(c, ix, rby, ix + rbw, rby + rbh, 28 * s, fill="white" if on else "#3A4A5C", outline="")
        bf = app.font(20, "bold")
        c.create_text(ix + rbw / 2, rby + rbh / 2, text=fit_text(bf, label, rbw - 20 * s), font=bf,
                      fill=PANEL if on else "#8A9AAC")
        if on:
            app.hit(ix, rby, ix + rbw, rby + rbh, cb)
        text, until = self.message
        if not (text and time.monotonic() < until):
            text = {"pad": "Ö: Astronauten · ▼: Countdown",
                    "countdown": "Countdown …",
                    "launch": "Abheben!",
                    "staging": "Stufentrennung",
                    "catch": "Der Fangturm fängt den Booster",
                    "cruise": "Flug durchs All – ▼ fliegt schneller",
                    "landing": "Landeanflug" if tg["land"] else "Einschwenken in die Umlaufbahn",
                    "arrived": f"Willkommen {tg['at']}!" if tg["land"] else f"In der Umlaufbahn um den {tg['name']}"}[self.phase]
            if self.wash:
                text = rocket_wash_phase(self.wash_t())[0]
            elif self.door:
                text = "Luke offen – Ö schließt sie"
            elif self.phase == "arrived":
                text += " V: Wissenswertes"
            if self.at_earth() and not self.wash and not self.door and not self.clean:
                text += " · W: Putzkolonne"
        box_y1, box_y2 = y + 30 * s, btn_y - 14 * s
        if box_y2 - box_y1 >= 40 * s:
            round_rect(c, ix, box_y1, ix + pw, box_y2, 14 * s, fill="#11181F", outline="#3A4A5C", width=2 * s)
            mf = app.font(22 if box_y2 - box_y1 > 70 * s else 19, "bold")
            lines = wrap_text(mf, text, pw - 24 * s, max(2, int((box_y2 - box_y1) / mf.metrics("linespace")) - 0))
            lh = mf.metrics("linespace")
            lines = lines[:max(1, int((box_y2 - box_y1 - 8 * s) / lh))]
            ty = (box_y1 + box_y2) / 2 - lh * (len(lines) - 1) / 2
            for ln in lines:
                c.create_text((px1 + px2) / 2, ty, text=ln, font=mf, fill="#FFB000")
                ty += lh


# --------------------------------------------------------------------------
# U-Boot: gelbes Forschungs-U-Boot ab Kiel zu Riffen, Wracks und in die Tiefsee
# --------------------------------------------------------------------------

SEA_FILE = BASE / "data" / "sea.json"
SUB_START_T = 6.0       # Abtauchen bzw. Losfahren am Ziel
SUB_ARRIVE_T = 6.0      # Ankommen bzw. Auftauchen in Kiel
SUB_L = 12.0            # Länge des U-Boots in Bild-Einheiten (1 Einheit ≈ 1 m)
VIEW_UNITS = 30.0       # so viele Einheiten ist das Bild hoch
SUB_KMH = 30            # Reisetempo
DIVE_MAX = 60           # bis hierhin steigen Taucher aus, tiefer fährt der Tauchroboter hinaus
DEPTH_COLORS = ((0, "#5AB8D6"), (30, "#2E86B0"), (150, "#1B5584"), (500, "#0E2D55"), (1500, "#06142A"),
                (5000, "#030A16"), (11000, "#01040A"))
SKY = ("#7CC4EE", "#D6EEF9")
DIVER_SUIT, DIVER_TANK = "#1F2A36", "#F2B233"
SUB_YELLOW, SUB_DARK, SUB_GLASS = "#F7C325", "#D9930A", "#9FD8F2"
BIG_ANIMALS = {"wal", "pottwal", "hai", "hammerhai", "delfin", "kalmar", "schildkroete", "narwal", "anglerfisch", "manta", "orca", "blauwal", "walhai"}


def ellipse_pts(x1, y1, x2, y2, n=16):
    cx, cy, rx, ry = (x1 + x2) / 2, (y1 + y2) / 2, (x2 - x1) / 2, (y2 - y1) / 2
    return [(cx + rx * math.cos(2 * math.pi * i / n), cy + ry * math.sin(2 * math.pi * i / n)) for i in range(n)]


def add_sea(data):
    """U-Boot-Fahrten aus ``data/sea.json``: von Kiel zu jedem Ziel und zurück. Formen werden vorbereitet."""
    if "uboot" in data["lines"]:
        return
    try:
        sea = json.loads(SEA_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        sea = {"home": None, "targets": [], "shapes": {}, "cruise": {}}
    for shp in sea["shapes"].values():
        recolor = shp.get("recolor", {})
        parts = []
        for p in shp["parts"]:
            q = {"fill": recolor.get(p["fill"], p["fill"]), "glow": p.get("glow", False), "line": "line" in p,
                 "w": p.get("w", 0.0)}
            q["pts"] = ellipse_pts(*p["oval"]) if "oval" in p else [tuple(v) for v in (p.get("pts") or p["line"])]
            parts.append(q)
        shp["parts"] = parts
    data["sea"] = sea
    stations = data["stations"]
    lines = []
    if sea["home"]:
        home = "SEA:" + sea["home"]["code"]
        stations[home] = "U-Boot-Hafen Kiel"
        for tg in sea["targets"]:
            key = "SEA:" + tg["code"]
            stations[key] = tg["name"]
            lines.append({"name": tg["name"], "color": tg["color"], "directions": [[home, key], [key, home]]})
    data["lines"]["uboot"] = lines


def sea_travel_text(km, spoken=False):
    hours = km / SUB_KMH
    if hours < 20:
        n = max(1, round(hours))
        return f"{n} Stunde{'n' if n != 1 else ''}"
    days = max(1, round(hours / 24))
    return f"{days} Tag{'e' if days != 1 else ''}"


def sea_km_text(km):
    return f"{km} km" if km < 1000 else km_text(km)


def depth_text(m, spoken=False):
    m = int(round(m))
    return (f"{m:,}".replace(",", ".") + (" Meter" if spoken else " m"))


def depth_color(d):
    for (d1, c1), (d2, c2) in zip(DEPTH_COLORS, DEPTH_COLORS[1:]):
        if d <= d2:
            return mix(c1, c2, max(0.0, (d - d1) / (d2 - d1)))
    return DEPTH_COLORS[-1][1]


def draw_shape(c, shp, x, y, L, flip=False, t=0.0, phase=0.0, dark=0.0, bg="#000000"):
    """Form aus ``sea.json``: Teile in Einheiten der Länge ``L`` (nach rechts, y nach unten), schwankt nach ``sway``."""
    sw = shp.get("sway")
    sgn = -1 if flip else 1
    for p in shp["parts"]:
        pts = p["pts"]
        if sw:
            out = []
            for px, py in pts:
                if sw["axis"] == "x":
                    d = (px - sw["frm"]) * sw["dir"]
                    if d > 0:
                        py += sw["amp"] * d * math.sin(t * sw["speed"] + phase + sw["k"] * d)
                else:
                    d = (py - sw["frm"]) * sw["dir"]
                    if d > 0:
                        px += sw["amp"] * d * math.sin(t * sw["speed"] + phase + sw["k"] * d)
                out.append((px, py))
            pts = out
        flat = [v for px, py in pts for v in (x + sgn * px * L, y + py * L)]
        if p["glow"]:
            col = p["fill"]
            if dark > 0.3 and not p["line"]:
                xs, ys = flat[0::2], flat[1::2]
                cx, cy = sum(xs) / len(xs), sum(ys) / len(ys)
                r = max(max(xs) - min(xs), max(ys) - min(ys)) * 0.9 + 2
                for k, f in ((1.0, 0.88), (0.65, 0.72)):
                    c.create_oval(cx - r * k, cy - r * k, cx + r * k, cy + r * k, fill=mix(col, bg, f), outline="")
        else:
            col = mix(p["fill"], bg, dark * 0.85) if dark > 0 else p["fill"]
        if p["line"]:
            c.create_line(flat, fill=col, width=max(1, p["w"] * L), capstyle="round", smooth=True)
        else:
            c.create_polygon(flat, fill=col, outline="")


class SubFrame:
    """U-Boot-Koordinaten: Länge 1, nach rechts, y nach unten, gedreht um ``angle`` Grad (positiv: Bug nach unten)."""

    def __init__(self, x, y, L, angle=0.0):
        self.x, self.y, self.L = x, y, L
        self.ca, self.sa = math.cos(math.radians(angle)), math.sin(math.radians(angle))

    def p(self, px, py):
        return (self.x + (px * self.ca - py * self.sa) * self.L, self.y + (px * self.sa + py * self.ca) * self.L)

    def flat(self, pts):
        return [v for q in pts for v in self.p(*q)]


SUB_HULL = [(0.5, 0.0), (0.48, -0.06), (0.42, -0.1), (0.3, -0.115), (-0.2, -0.115), (-0.36, -0.08), (-0.46, -0.03),
            (-0.46, 0.03), (-0.36, 0.08), (-0.2, 0.115), (0.3, 0.115), (0.42, 0.1), (0.48, 0.06)]
SUB_TOWER = [(0.02, -0.11), (0.05, -0.23), (0.22, -0.23), (0.25, -0.11)]
SUB_WINDOWS = (-0.22, -0.08, 0.06, 0.2)
SUB_HATCH = (0.135, -0.23)          # Turmluke
SUB_LOCK = (-0.1, 0.115)            # Taucherschleuse unten


def draw_sub(c, x, y, L, t=0.0, prop=0.0, lights=False, crew=True, hatch=0.0, lock=0.0, angle=0.0, s=1.0):
    """Gelbes Forschungs-U-Boot, Bug rechts; (x, y) = Mitte des Rumpfs."""
    F = SubFrame(x, y, L, angle)
    w = max(1, L / 160)
    # Ruder und Tiefenruder hinten
    c.create_polygon(F.flat([(-0.36, -0.07), (-0.47, -0.17), (-0.48, -0.03)]), fill=SUB_DARK, outline="")
    c.create_polygon(F.flat([(-0.36, 0.07), (-0.47, 0.17), (-0.48, 0.03)]), fill=SUB_DARK, outline="")
    # Propeller
    hx, hy = F.p(-0.49, 0)
    a = t * prop * 14
    for k in range(3):
        h = 0.11 * math.cos(a + k * 2.094)
        c.create_polygon(F.flat([(-0.5, 0), (-0.52, h * 0.5), (-0.505, h), (-0.49, h * 0.5)]), fill="#9AA4AE", outline="")
    c.create_oval(hx - 0.02 * L, hy - 0.02 * L, hx + 0.02 * L, hy + 0.02 * L, fill="#6E7780", outline="")
    # Turm mit Periskop
    px1, py1 = F.p(0.18, -0.23)
    c.create_line(F.flat([(0.18, -0.23), (0.18, -0.33), (0.22, -0.33)]), fill="#5A636C", width=max(2, L * 0.012))
    c.create_polygon(F.flat(SUB_TOWER), fill=SUB_YELLOW, outline=SUB_DARK, width=w)
    c.create_polygon(F.flat([(0.09, -0.2), (0.19, -0.2), (0.19, -0.16), (0.09, -0.16)]), fill=SUB_GLASS, outline="#5A636C", width=w)
    hx, hy = F.p(*SUB_HATCH)
    if hatch > 0:
        c.create_polygon(F.flat([(0.095, -0.23), (0.095 - 0.03 * hatch, -0.23 - 0.05 * hatch), (0.105 - 0.03 * hatch, -0.235 - 0.05 * hatch),
                                 (0.105, -0.23)]), fill="#8A939C", outline="")
    c.create_line(F.flat([(0.1, -0.232), (0.17, -0.232)]), fill="#5A636C" if hatch <= 0 else "#1A1A1A", width=max(2, L * 0.01))
    # Rumpf
    c.create_polygon(F.flat(SUB_HULL), fill=SUB_YELLOW, outline=SUB_DARK, width=w)
    c.create_polygon(F.flat([(0.44, 0.08), (0.3, 0.115), (-0.2, 0.115), (-0.36, 0.08), (-0.4, 0.06), (0.47, 0.05)]), fill=SUB_DARK,
                     outline="")
    c.create_line(F.flat([(-0.32, -0.085), (0.36, -0.085)]), fill="#FFE27A", width=max(1, L * 0.008))
    # Bullaugen mit Mannschaft
    for i, wx in enumerate(SUB_WINDOWS):
        cx, cy = F.p(wx, -0.01)
        r = 0.04 * L
        c.create_oval(cx - r * 1.25, cy - r * 1.25, cx + r * 1.25, cy + r * 1.25, fill="#6E7780", outline="")
        c.create_oval(cx - r, cy - r, cx + r, cy + r, fill=SUB_GLASS, outline="")
        if crew and i % 2 == 0 or crew and i == 3:
            look = cleaner_look(70 + i)
            fr = 0.55 * r
            c.create_oval(cx - fr, cy - fr * 0.6, cx + fr, cy + fr * 1.3, fill=look["skin"], outline="")
            c.create_oval(cx - fr, cy - fr * 0.8, cx + fr, cy + fr * 0.1, fill=look["hair"], outline="")
            for ex in (-0.35, 0.35):
                c.create_oval(cx + ex * fr - 0.12 * fr, cy + 0.25 * fr, cx + ex * fr + 0.12 * fr, cy + 0.5 * fr, fill="#1A1A1A", outline="")
        c.create_oval(cx - r * 0.55, cy - r * 0.7, cx - r * 0.15, cy - r * 0.35, fill="#E6F6FD", outline="")
    # Glaskuppel am Bug und Scheinwerfer
    c.create_polygon(F.flat([(0.42, -0.1), (0.48, -0.06), (0.5, 0.0), (0.48, 0.04), (0.4, 0.04), (0.38, -0.04)]), fill=SUB_GLASS,
                     outline="#5A636C", width=w)
    for ly in (-0.07, 0.07):
        lx, lyy = F.p(0.44 if ly < 0 else 0.43, ly)
        r = 0.018 * L
        c.create_oval(lx - r, lyy - r, lx + r, lyy + r, fill="#FFF3B0" if lights else "#C9CED6", outline="#5A636C")
    # Greifarm unter dem Bug
    c.create_line(F.flat([(0.3, 0.11), (0.36, 0.17), (0.44, 0.16)]), fill="#7A848E", width=max(2, L * 0.014))
    c.create_line(F.flat([(0.44, 0.16), (0.47, 0.14)]), fill="#5A636C", width=max(1, L * 0.008))
    c.create_line(F.flat([(0.44, 0.16), (0.47, 0.18)]), fill="#5A636C", width=max(1, L * 0.008))
    # Taucherschleuse
    if lock > 0:
        c.create_polygon(F.flat([(-0.14, 0.112), (-0.06, 0.112), (-0.06, 0.112 + 0.03 * lock), (-0.14, 0.112 + 0.03 * lock)]),
                         fill="#1A1A1A", outline="")
    # Name
    tx, ty = F.p(-0.27, 0.06)
    if L > 120 and abs(angle) < 1:
        c.create_text(tx, ty, text="U-BERLIN", font=("Helvetica", max(6, int(L * 0.028)), "bold"), fill="#5A3E00")


def draw_sub_icon(c, cx, cy, length):
    draw_sub(c, cx, cy + 0.04 * length, length * 0.95, prop=0, crew=False)


def draw_diver(c, x, y, h, t, flip=False, i=0):
    """Taucher waagerecht (Kopf vorne), ``h`` = Körperlänge."""
    F = SubFrame(x, y, h, 0)
    sg = -1 if flip else 1
    P = lambda pts: F.flat([(sg * px, py) for px, py in pts])
    kick = math.sin(t * 7 + i) * 0.12
    for k, ph in ((0, kick), (1, -kick)):
        c.create_line(P([(-0.15, 0.02 * k), (-0.38, 0.03 + ph * 0.5)]), fill=DIVER_SUIT, width=max(2, h * 0.07))
        c.create_polygon(P([(-0.38, 0.0 + ph * 0.5), (-0.56, -0.04 + ph), (-0.56, 0.1 + ph), (-0.38, 0.07 + ph * 0.5)]),
                         fill="#F28C28", outline="")
    c.create_polygon(P([(-0.18, -0.07), (0.2, -0.08), (0.28, -0.03), (0.2, 0.06), (-0.18, 0.05)]), fill=DIVER_SUIT, outline="")
    c.create_polygon(P([(-0.12, -0.12), (0.14, -0.12), (0.14, -0.06), (-0.12, -0.06)]), fill=DIVER_TANK, outline="")
    hx, hy = F.p(sg * 0.33, -0.03)
    r = 0.08 * h
    c.create_oval(hx - r, hy - r, hx + r, hy + r, fill=DIVER_SUIT, outline="")
    mx, my = F.p(sg * 0.38, -0.03)
    c.create_oval(mx - r * 0.5, my - r * 0.6, mx + r * 0.6, my + r * 0.5, fill="#9FD8F2", outline="#F2B233")
    arm = math.sin(t * 3 + i) * 0.06
    c.create_line(P([(0.2, 0.0), (0.4, 0.06 + arm)]), fill=DIVER_SUIT, width=max(2, h * 0.05))
    lx, ly = F.p(sg * 0.42, 0.06 + arm)
    c.create_oval(lx - r * 0.35, ly - r * 0.35, lx + r * 0.35, ly + r * 0.35, fill="#FFF3B0", outline="")


def draw_rov(c, x, y, size, t, light=True, bg="#000000"):
    """Tauchroboter: gelber Rahmen mit Kamera, Licht und Propellern."""
    if light:
        c.create_polygon(x + 0.2 * size, y + 0.25 * size, x - 0.6 * size, y + 2.2 * size, x + 1.4 * size, y + 2.2 * size,
                         fill=mix(bg, "#FFF3B0", 0.18), outline="")
    round_rect(c, x - 0.5 * size, y - 0.35 * size, x + 0.5 * size, y + 0.35 * size, 0.08 * size, fill="#F2B233", outline="#B07E14",
               width=max(1, size * 0.03))
    c.create_rectangle(x - 0.38 * size, y - 0.22 * size, x + 0.1 * size, y + 0.2 * size, fill="#3A4A5C", outline="")
    c.create_oval(x + 0.18 * size, y - 0.12 * size, x + 0.42 * size, y + 0.12 * size, fill="#1A1A1A", outline="#9AA4AE")
    c.create_oval(x + 0.25 * size, y - 0.05 * size, x + 0.33 * size, y + 0.03 * size, fill="#7FC8F2", outline="")
    for sx in (-0.5, 0.5):
        h = 0.18 * size * abs(math.cos(t * 20 + sx))
        c.create_rectangle(x + sx * size - 0.06 * size, y - 0.1 * size, x + sx * size + 0.06 * size, y + 0.1 * size, fill="#5A636C",
                           outline="")
        c.create_line(x + sx * size * 1.18, y - h, x + sx * size * 1.18, y + h, fill="#9AA4AE", width=max(1, size * 0.04))
    blink = "#FF4D4D" if int(t * 2) % 2 else "#7A1A1A"
    c.create_oval(x - 0.45 * size, y - 0.48 * size, x - 0.33 * size, y - 0.36 * size, fill=blink, outline="")


class SubmarineScreen(Screen):
    """U-Boot-Fahrt: Hafen in Kiel, Abtauchen, Tauchfahrt, Ankunft am Ziel – und zurück mit Auftauchen."""

    def __init__(self, app, index, direction=0, lines_screen=None):
        super().__init__(app)
        self.kind = "uboot"
        self.index = index
        self.lines_screen = lines_screen
        self.line = app.data["lines"]["uboot"][index]
        self.dest = app.data["sea"]["targets"][index]
        self.home = app.data["sea"]["home"]
        self.shapes = app.data["sea"]["shapes"]
        self.direction = direction
        self.lights = False
        self.start_pad()

    def start_pad(self):
        self.phase = "pad"
        self.t0 = time.monotonic()
        self.boost = 0.0
        self.door = None           # Ö: Mannschaft steigt ein/aus, Taucher oder Tauchroboter draußen
        self.sonar = None          # Zeitpunkt des letzten Sonar-Pings
        self.fact = 0
        self.seen = set()          # große Tiere, die unterwegs schon angesagt wurden
        what = f"taucht {self.target['to']}" if self.direction == 0 else "fährt zurück nach Kiel"
        self.message = (f"Das U-Boot {what}! Ö: {self.door_label()} · ▼: Los", time.monotonic() + 4)

    # --- Zustand ---
    @property
    def origin(self):
        return self.home if self.direction == 0 else self.dest

    @property
    def target(self):
        return self.dest if self.direction == 0 else self.home

    @property
    def t(self):
        return time.monotonic() - self.t0 + (self.boost if self.phase == "cruise" else 0.0)

    def place(self):
        """Wo das U-Boot gerade ist (am Start oder am Ziel) – oder None unterwegs."""
        return self.origin if self.phase == "pad" else self.target if self.phase == "arrived" else None

    def cruise_len(self):
        return max(6.0, min(14.0, 6 + 2.2 * math.log10(max(1, self.dest["km"] / 50))))

    def progress(self):
        t = self.t
        if self.phase == "start":
            return 0.03 * min(1.0, t / SUB_START_T)
        if self.phase == "cruise":
            return 0.03 + 0.94 * min(1.0, t / self.cruise_len())
        if self.phase == "arrive":
            return 0.97 + 0.03 * min(1.0, t / SUB_ARRIVE_T)
        return 1.0 if self.phase == "arrived" else 0.0

    def transit_depth(self):
        return max(80.0, min(250.0, self.dest["depth"]))

    def depth_at(self, p):
        """Tiefe auf der Strecke (p = 0 … 1 vom Start zum Ziel): unterwegs mindestens in Reisetiefe."""
        a, b = self.origin["depth"], self.target["depth"]
        base = a + (b - a) * smooth(max(0.0, min(1.0, (p - 0.15) / 0.75)))
        m = self.transit_depth()
        return max(base, min(m, 1.6 * m * math.sin(math.pi * max(0.0, min(1.0, p)))))

    def depth_now(self):
        if self.phase == "pad":
            return self.origin["depth"] if self.direction == 1 else 0.0
        if self.phase == "start":
            if self.direction == 0:
                return self.depth_at(0) * smooth(self.t / SUB_START_T)
            return self.origin["depth"]
        if self.phase == "cruise":
            return self.depth_at(min(1.0, self.t / self.cruise_len()))
        if self.phase == "arrive":
            if self.direction == 1:
                return self.depth_at(1.0) * (1 - smooth(self.t / SUB_ARRIVE_T))
            return self.target["depth"]
        return self.target["depth"] if self.direction == 0 else 0.0

    def say(self, text, seconds=2.5):
        self.message = (text, time.monotonic() + seconds)

    def set_phase(self, phase):
        self.phase = phase
        self.t0 = time.monotonic()
        self.boost = 0.0

    def at_home(self):
        return (self.phase == "pad" and self.direction == 0) or (self.phase == "arrived" and self.direction == 1)

    def door_mode(self):
        if self.at_home():
            return "crew"
        return "diver" if self.dest["depth"] <= DIVE_MAX else "rov"

    def door_label(self):
        return {"crew": "Mannschaft", "diver": "Taucher", "rov": "Tauchroboter"}[self.door_mode()]

    # --- Aktionen ---
    def go(self):
        """▼ / Leertaste: Abtauchen bzw. losfahren; unterwegs schneller."""
        app = self.app
        if self.door:
            self.say("Erst die Luke schließen: Taste Ö", 2)
        elif self.phase == "pad":
            self.set_phase("start")
            if self.direction == 0:
                self.say("Luken dicht! Fluten!", 2.5)
                app.sound.play(SOUND_DIR / "tauchen.wav")
                app.sound.speak("Luken dicht! Fluten! Wir tauchen ab.")
            else:
                self.say("Volle Fahrt voraus – zurück nach Kiel!", 2.5)
                app.sound.speak("Volle Fahrt voraus – zurück nach Kiel!")
        elif self.phase == "cruise":
            self.boost += 0.15 * self.cruise_len()
            self.say("Volle Kraft voraus – schneller!", 1.5)
        elif self.phase == "arrived":
            self.say("Zurück nach Kiel? Drücke R." if self.direction == 0 else f"Nochmal {self.dest['to']}? Drücke R.", 2.5)
        app.animate()

    def toggle_open(self):
        """Taste Ö: im Hafen steigt die Mannschaft ein oder aus; am Ziel schwimmen Taucher hinaus
        bzw. der Tauchroboter fährt hinaus."""
        now = time.monotonic()
        if self.phase not in ("pad", "arrived"):
            self.say("Während der Fahrt bleiben die Luken zu!", 2)
        elif self.door:
            d = self.door
            if d["closing"] is None:
                if now < d["done"]:
                    self.say("Moment – gleich!", 1.5)
                else:
                    d["closing"] = now
                    d["done_close"] = now + d["back"]
                    self.say({"crew": "Luke zu!", "diver": "Die Taucher schwimmen zurück in die Schleuse.",
                              "rov": "Der Tauchroboter kommt zurück."}[d["mode"]], 2.5)
        else:
            mode = self.door_mode()
            if mode == "crew":
                way = "in" if self.phase == "pad" else "out"
                span, back = 7.2, 0.6
                self.say("Die Mannschaft klettert über den Steg in den Turm." if way == "in" else
                         "Die Mannschaft klettert aus dem Turm auf den Steg.", 3)
            elif mode == "diver":
                way, span, back = "diver", 2.5, 2.5
                self.say("Die Taucher schwimmen durch die Taucherschleuse hinaus!", 3)
                self.app.sound.speak("Die Taucher schwimmen durch die Taucherschleuse hinaus!")
            else:
                way, span, back = "rov", 3.0, 3.0
                self.say(f"Hier ist es zu tief für Taucher. Der Tauchroboter fährt hinaus!", 3)
                self.app.sound.speak("Hier ist es zu tief für Taucher. Der Tauchroboter fährt hinaus!")
            self.door = {"t0": now, "closing": None, "mode": mode, "way": way, "done": now + span, "back": back}
        self.app.animate()

    def toggle_lights(self):
        self.lights = not self.lights
        self.say("Scheinwerfer an!" if self.lights else "Scheinwerfer aus – schau mal, was im Dunkeln leuchtet!"
                 if self.depth_now() > 500 else "Scheinwerfer aus.", 2.5)
        self.app.animate()

    def ping(self):
        """Taste S: Sonar – ein Ping, und das Echo verrät, was im Wasser ist."""
        self.sonar = time.monotonic()
        self.app.sound.play(SOUND_DIR / "sonar.wav")
        place = self.place()
        if place and place is not self.home:
            names = [self.shapes[sw["shape"]].get("name") for sw in place["swim"]] + \
                    [self.shapes[st["shape"]].get("name") for st in place["static"]]
            names = [n for n in names if n]
            what = names[self.fact % len(names)] if names else None
            self.fact += 1
            text = f"Ping! Das Sonar hat {what} entdeckt." if what else "Ping! Hier ist nur Wasser."
        elif place:
            text = "Ping! Das Echo kommt von der Kaimauer zurück."
        else:
            d = self.depth_now()
            text = f"Ping! Wir sind {depth_text(d, True)} tief."
        self.say(text, 3.5)
        self.app.animate()

    def announce(self):
        tg, ph = self.target, self.phase
        if ph == "pad":
            if self.direction == 0:
                text = (f"Willkommen an Bord des U-Boots! Heute tauchen wir {tg['to']}, {tg['kind']}. "
                        f"Die Fahrt dauert etwa {sea_travel_text(self.dest['km'], True)}. Luken dicht – gleich geht es abwärts!")
            else:
                text = f"Bereit für die Rückfahrt nach Kiel! Die Fahrt dauert etwa {sea_travel_text(self.dest['km'], True)}."
            show = f"Tauchfahrt {tg['to']}"
        elif ph == "start":
            text = show = ("Fluten! Die Tanks füllen sich mit Wasser – darum sinkt das U-Boot." if self.direction == 0
                           else "Volle Fahrt voraus – zurück nach Kiel!")
        elif ph == "cruise":
            p = min(1.0, self.t / self.cruise_len())
            rest = self.dest["km"] * (1 - p)
            d = self.depth_now()
            text = (f"Hier spricht euer Kapitän. Wir sind {depth_text(d, True)} tief. "
                    f"Noch etwa {sea_travel_text(max(rest, 30), True)} bis {tg['name']}.")
            facts = self.dest["facts"]
            if self.direction == 0 and facts:
                text += " Wusstest du schon? " + facts[self.fact % len(facts)]
                self.fact += 1
            show = f"{depth_text(d)} tief – noch {sea_travel_text(max(rest, 30))}"
        elif ph == "arrive":
            text = show = ("Anblasen! Wir pressen Luft in die Tanks – das U-Boot steigt nach oben." if self.direction == 1
                           else f"Gleich sind wir da – {tg['at']}!")
        else:
            facts = list(tg["facts"])
            d = tg["depth"]
            if d >= 20:
                facts.append(f"Hier unten drückt das Wasser {round(d / 10) + 1}-mal so stark wie die Luft an Land.")
            if d >= 368:
                n = d / 368
                facts.append(f"So tief – da würden {round(n)} Berliner Fernsehtürme übereinander hineinpassen!" if n >= 1.5 else
                             "So tief – da würde der Berliner Fernsehturm ganz hineinpassen!")
            facts.append(f"Das Wasser hat hier {tg['temp']}.")
            text = facts[self.fact % len(facts)]
            self.fact += 1
            show = text
        self.app.sound.speak(text)
        self.say(show, 4)
        self.app.animate()

    def welcome_text(self):
        tg = self.target
        if self.direction == 1:
            return "Aufgetaucht! Willkommen zurück im Hafen von Kiel."
        dark = " Es ist stockdunkel – drück L für die Scheinwerfer!" if tg["light"] < 0.2 else ""
        return f"Willkommen {tg['at']}! {tg['facts'][0]}{dark}"

    def return_trip(self):
        if self.phase != "arrived":
            self.say("Erst ankommen – dann geht es zurück.", 2)
        elif self.door:
            self.say("Erst müssen alle wieder an Bord: Taste Ö", 2.5)
        else:
            self.app.sound.stop()
            self.direction = 1 - self.direction
            self.start_pad()
            self.app.redraw()
        self.app.animate()

    def back(self):
        self.app.sound.stop()
        self.app.show(self.lines_screen or LinesScreen(self.app, "uboot", self.index))

    def key(self, k, char):
        ch = (char or "").lower()
        if char in DOOR_KEYS or k == "odiaeresis":
            self.toggle_open()
        elif k in KEYS_NEXT or k in KEYS_OK:
            self.go()
        elif k in KEYS_BACK:
            self.back()
        elif ch == "v":
            self.announce()
        elif ch == "r":
            self.return_trip()
        elif ch == "l":
            self.toggle_lights()
        elif ch == "s":
            self.ping()

    def tick(self):
        now, t = time.monotonic(), self.t
        d = self.door
        if d and d["closing"] is not None and now >= d["done_close"]:
            self.door = None
        if self.phase == "start" and t >= SUB_START_T:
            self.set_phase("cruise")
            self.say(f"Tauchfahrt {self.target['to']}!", 3)
        elif self.phase == "cruise":
            if self.depth_now() > 300 and not self.lights and not getattr(self, "auto_lit", False):
                self.lights = True
                self.auto_lit = True
                self.say("Es wird dunkel – Scheinwerfer an!", 3)
            if t >= self.cruise_len():
                self.set_phase("arrive")
                self.say("Anblasen – wir tauchen auf!" if self.direction == 1 else f"Gleich sind wir {self.target['at']}!", 3)
                if self.direction == 1:
                    self.app.sound.play(SOUND_DIR / "tauchen.wav")
        elif self.phase == "arrive" and t >= SUB_ARRIVE_T:
            self.set_phase("arrived")
            self.fact = 1
            self.auto_lit = False
            if self.direction == 1:
                self.lights = False
            self.say("Aufgetaucht! Willkommen in Kiel!" if self.direction == 1 else f"Willkommen {self.target['at']}!", 4)
            self.app.sound.speak(self.welcome_text())
        return True

    # --- Zeichnen ---
    def draw(self, c, w, h):
        app, s = self.app, self.app.s
        hh = HEADER_H * s
        panel_w = min(430 * s, w * 0.38)
        self.draw_scene(c, 0, hh, w - panel_w, h)
        color = self.line["color"]
        hh, left = header(app, c, w, color, self.back)
        bx = left + 30 * s
        bw = draw_badge(c, bx, hh / 2, self.dest["name"], color, "uboot", 64 * s, app.font(30, "bold"), border=5 * s)
        tf = app.font(28, "bold")
        dest = f"{self.origin['name']} → {self.target['name']}"
        c.create_text(bx + bw + 30 * s, hh / 2, text=fit_text(tf, dest, w - (bx + bw + 60 * s)), anchor="w",
                      font=tf, fill=text_color_for(color))
        self.draw_panel(c, w, h, w - panel_w, hh)

    def scene_state(self, W, H, U):
        """Was zu sehen ist: Orte mit Verschiebung, Lage des U-Boots, Wasserfarbe."""
        ph, t = self.phase, self.t
        d = self.depth_now()
        cruise_w = (depth_color(d * 0.6), depth_color(d * 1.3 + 20))
        st = {"places": [], "depth": d, "sub_x": 0.36 * W, "sub_v": 14.0, "angle": 0.0, "prop": 1.0, "bubbles": 0.0,
              "scroll": 0.0, "water": cruise_w, "light": max(0.0, min(1.0, 1 - (d - 30) / 500))}

        def at(place, dx=0.0, voff=0.0, f=1.0):
            st["places"].append((place, dx, voff))
            st["water"] = tuple(mix(a, b, f) for a, b in zip(st["water"], place["water"]))
            st["light"] = st["light"] + (place.get("light", 1.0) - st["light"]) * f

        def rest_v(place):
            return place["top"] + 0.6 if place is self.home else place.get("sub_v", self.floor_v(place, 0.36) - 8)
        if ph == "pad" or ph == "arrived":
            place = self.place()
            at(place)
            st["prop"] = 0.0 if place is self.home else 0.3
            if place is self.home:
                st["sub_x"] = 0.5 * W
            st["sub_v"] = rest_v(place)
        elif ph == "start":
            f = smooth(t / SUB_START_T)
            if self.direction == 0:
                v0 = rest_v(self.home)
                voff = 9 * smooth((t - 0.8) / (SUB_START_T - 0.8))
                at(self.home, -W * smooth((t - 1.5) / 4.5), voff, f)
                st["sub_v"] = v0 + (14 - v0) * smooth(t / SUB_START_T)
                st["sub_x"] = (0.5 - 0.14 * smooth((t - 1) / 4)) * W
                st["angle"] = 6 * math.sin(math.pi * min(1.0, t / SUB_START_T))
                st["bubbles"] = 1 - smooth((t - 3) / 2)
                st["prop"] = smooth(t / 2)
            else:
                v0 = rest_v(self.dest)
                at(self.dest, -W * 1.1 * smooth(t / SUB_START_T), 0, f)
                st["sub_v"] = v0 + (14 - v0) * smooth(t / SUB_START_T)
        elif ph == "cruise":
            st["scroll"] = t * 0.35 * W
        elif ph == "arrive":
            f = smooth(t / SUB_ARRIVE_T)
            if self.direction == 0:
                v1 = rest_v(self.dest)
                at(self.dest, W * 1.1 * (1 - f), 0, f)
                st["sub_v"] = 14 + (v1 - 14) * f
            else:
                v1 = rest_v(self.home)
                f2 = smooth(t / (SUB_ARRIVE_T - 0.8))
                voff = 9 * (1 - f2)
                at(self.home, W * (1 - smooth(t / 4.5)), voff, f)
                st["sub_v"] = 14 + (v1 - 14) * f2
                st["sub_x"] = (0.36 + 0.14 * smooth((t - 1) / 4)) * W
                st["angle"] = -6 * math.sin(math.pi * f)
                st["bubbles"] = smooth(t / 1.5) * (1 - smooth((t - 4) / 2))
        return st

    def floor_v(self, place, xf):
        pts = place["floor"]
        for (xa, va), (xb, vb) in zip(pts, pts[1:]):
            if xa <= xf <= xb:
                return va + (vb - va) * (xf - xa) / max(1e-6, xb - xa)
        return pts[-1][1] if xf > pts[-1][0] else pts[0][1]

    def draw_scene(self, c, x1, y1, x2, y2):
        s, tt = self.app.s, time.monotonic()
        W, H = x2 - x1, y2 - y1
        U = H / VIEW_UNITS
        st = self.scene_state(W, H, U)
        top, bottom = st["water"]
        bands = 14
        for i in range(bands):
            c.create_rectangle(x1, y1 + H * i / bands, x2, y1 + H * (i + 1) / bands + 1, fill=mix(top, bottom, i / (bands - 1)), outline="")
        dark = 1 - st["light"]
        if self.lights:
            dark *= 0.25
        sub_x, sub_y = x1 + st["sub_x"], y1 + st["sub_v"] * U
        L = SUB_L * U
        if self.lights:
            F = SubFrame(sub_x, sub_y, L, st["angle"])
            nx, ny = F.p(0.5, 0.02)
            for spread, k in ((0.42, 0.16), (0.24, 0.3)):
                c.create_polygon(nx, ny - 0.03 * L, x2 + W * 0.2, ny - spread * H, x2 + W * 0.2, ny + spread * H, nx, ny + 0.03 * L,
                                 fill=mix(mix(top, bottom, 0.5), "#FFF3B0", k * (0.4 + 0.6 * (1 - st["light"]))), outline="")
        for place, dx, voff in st["places"]:
            self.draw_place(c, place, x1, y1, x2, y2, U, dx, voff, tt, dark, bottom)
        if self.phase == "cruise":
            self.draw_cruise_life(c, x1, y1, x2, y2, U, st, tt, dark, bottom)
        # Schwebeteilchen
        snow = mix(bottom, "#FFFFFF", 0.3)
        for i in range(36):
            px = x1 + (rnd(i, 801) * W - st["scroll"] * (0.6 + 0.4 * rnd(i, 803))) % W
            py = y1 + (rnd(i, 802) * H + tt * U * 0.15 * (0.5 + rnd(i, 804))) % H
            if not self.surface_above(st, py, y1, U):
                r = (0.8 + 1.2 * rnd(i, 805)) * s
                c.create_oval(px - r, py - r, px + r, py + r, fill=snow, outline="")
        # U-Boot, Blasen, Taucher
        moving = self.phase in ("start", "cruise", "arrive")
        for i in range(14 if moving else 4):
            age = (tt * (1.2 if moving else 0.4) + rnd(i, 811)) % 1
            F = SubFrame(sub_x, sub_y, L, st["angle"])
            bx, by = F.p(-0.52, 0)
            bx -= age * (0.5 if moving else 0.1) * W * 0.4
            by += (rnd(i, 812) - 0.5) * 0.1 * L - age * 2 * U
            r = (1.5 + 3 * rnd(i, 813)) * s * (0.5 + age)
            if not self.surface_above(st, by, y1, U):
                c.create_oval(bx - r, by - r, bx + r, by + r, fill="", outline=mix("#FFFFFF", bottom, 0.3), width=max(1, s))
        door = self.door
        crew_in = not (door and door["mode"] == "crew" and (door["way"] == "out" or tt < door["done"]))
        hatch = 1.0 if door and door["mode"] == "crew" else 0.0
        lock = 1.0 if door and door["mode"] == "diver" else 0.0
        if door and door["mode"] == "rov":
            self.draw_rov_out(c, sub_x, sub_y, L, U, tt, x1, y1, W, dark, bottom)
        draw_sub(c, sub_x, sub_y, L, tt, st["prop"], self.lights, crew_in, hatch, lock, st["angle"], s)
        if st["bubbles"] > 0:
            F = SubFrame(sub_x, sub_y, L, st["angle"])
            for i in range(int(40 * st["bubbles"])):
                age = (tt * 0.9 + rnd(i, 821)) % 1
                bx, by = F.p(-0.35 + 0.75 * rnd(i, 822), -0.1)
                by -= age * 7 * U
                bx += math.sin(tt * 3 + i) * 0.4 * U
                r = (2 + 4 * rnd(i, 823)) * s
                if not self.surface_above(st, by, y1, U):
                    c.create_oval(bx - r, by - r, bx + r, by + r, fill=mix("#FFFFFF", top, 0.4), outline="#FFFFFF")
        if door and door["mode"] == "diver":
            self.draw_divers(c, sub_x, sub_y, L, U, tt, top)
        if door and door["mode"] == "crew":
            self.draw_crew(c, st, x1, y1, W, U, sub_x, sub_y, L, tt)
        # Sonar
        if self.sonar and tt - self.sonar < 2.4:
            F = SubFrame(sub_x, sub_y, L, st["angle"])
            nx, ny = F.p(0.5, 0)
            for k in range(3):
                a = (tt - self.sonar - 0.3 * k) / 2.0
                if 0 < a < 1:
                    r = a * W * 0.9
                    pts = [v for j in range(13) for v in (nx + r * math.cos(math.radians(-40 + j * 80 / 12)),
                                                          ny + r * math.sin(math.radians(-40 + j * 80 / 12)))]
                    c.create_line(pts, fill=mix("#7FF7C8", bottom, a), width=max(2, 3 * s * (1 - a)), smooth=True)
        self.draw_readout(c, x1, y1, st)

    def surface_above(self, st, y, y1, U):
        for place, dx, voff in st["places"]:
            if place.get("top") is not None and y < y1 + (place["top"] - voff) * U and dx == 0:
                return True
        return False

    def draw_place(self, c, place, x1, y1, x2, y2, U, dx, voff, tt, dark, bg):
        s = self.app.s
        W = x2 - x1
        X = lambda xf: x1 + dx + xf * W
        Y = lambda v: y1 + (v - voff) * U
        px1, px2 = max(x1, X(0)), min(x2, X(1))
        if px2 <= px1:
            return
        top = place.get("top")
        home = place is self.home
        if top is not None:
            sy = Y(top)
            if sy > y1:
                sky = ("#A9C8DE", "#E6F0F5") if place.get("ice") or place["code"] == "ANTARKTIS" else SKY
                n = 6
                for i in range(n):
                    c.create_rectangle(px1, y1 + (sy - y1) * i / n, px2, y1 + (sy - y1) * (i + 1) / n + 1,
                                       fill=mix(sky[0], sky[1], i / (n - 1)), outline="")
                for k in range(2):
                    cx, cy = X(0.15 + 0.5 * k), y1 + (sy - y1) * 0.3
                    if y1 < cy < sy - 10 * s:
                        for ox, r in ((-1, 0.9), (0, 1.3), (1.1, 0.8)):
                            c.create_oval(cx + ox * U * 1.4 - r * U, cy - r * U, cx + ox * U * 1.4 + r * U, cy + r * U * 0.6,
                                          fill="#FFFFFF", outline="")
            # Lichtstrahlen von oben
            if not place.get("ice") and sy < y2:
                ray = mix(place["water"][0], "#FFFFFF", 0.1)
                for k in range(5):
                    rx = X(0.08 + 0.2 * k + 0.02 * math.sin(tt * 0.5 + k))
                    c.create_polygon(rx, max(sy, y1), rx + 1.2 * U, max(sy, y1), rx + 5 * U, y2, rx + 2.5 * U, y2, fill=ray, outline="")
        # Meeresboden
        pts = [(X(xf), Y(v)) for xf, v in place["floor"]]
        poly = [(pts[0][0], y2 + 10)] + pts + [(pts[-1][0], y2 + 10)]
        gcol = mix(place["ground"], bg, dark * 0.8)
        c.create_polygon([v for p in poly for v in p], fill=gcol, outline="")
        c.create_line([v for p in pts for v in p], fill=mix(gcol, "#FFFFFF", 0.15), width=max(2, 3 * s))
        for i in range(40):
            xf = rnd(i, 831)
            gy = Y(self.floor_v(place, xf)) + (0.5 + 4 * rnd(i, 832)) * U
            if gy < y2:
                r = (0.15 + 0.25 * rnd(i, 833)) * U
                c.create_oval(X(xf) - r, gy - r * 0.6, X(xf) + r, gy + r * 0.6, fill=mix(gcol, "#000000", 0.15), outline="")
        if home:
            self.draw_harbor(c, place, X, Y, U, tt, y1)
        if place.get("ice"):
            iy = Y(top)
            pts = [(X(k / 20), iy + (1.2 + 0.8 * rnd(k, 841)) * U) for k in range(21)]
            c.create_polygon([v for p in [(X(0), iy - 1.2 * U)] + pts + [(X(1), iy - 1.2 * U)] for v in p], fill="#E6F4FA", outline="")
            c.create_line([v for p in pts for v in p], fill="#A9D4E8", width=max(2, 3 * s))
            c.create_rectangle(X(0), iy - 1.3 * U, X(1), iy - 1.1 * U, fill="#FFFFFF", outline="")
        for it in place["static"]:
            shp = self.shapes[it["shape"]]
            xf = it["x"]
            v = it.get("y", self.floor_v(place, xf) + 0.3)
            draw_shape(c, shp, X(xf), Y(v), it["size"] * U, it.get("flip", False), tt, xf * 7, dark, bg)
            if "emit" in shp:
                e = shp["emit"]
                ex, ey = X(xf) + e["x"] * it["size"] * U, Y(v) + e["y"] * it["size"] * U
                for i in range(18):
                    age = (tt * 0.3 + rnd(i, 851)) % 1
                    r = (0.4 + 2.2 * age) * U * it["size"] / 10
                    px = ex + math.sin(tt * 1.3 + i) * age * 1.5 * U + age * 2 * U
                    py = ey - age * it["size"] * 1.2 * U
                    c.create_oval(px - r, py - r, px + r, py + r, fill=mix(e.get("color", "#2A2522"), bg, 0.15 + 0.7 * age), outline="")
                c.create_oval(ex - 0.6 * U, ey - 0.4 * U, ex + 0.6 * U, ey + 0.2 * U, fill="#E2752E", outline="")
        span = W * 1.4
        for j, sw in enumerate(place["swim"]):
            shp = self.shapes[sw["shape"]]
            L = sw["size"] * U
            base = (sw["x"] * W + sw["speed"] * U * tt + 0.2 * W) % span - 0.2 * W
            for k in range(sw.get("n", 1)):
                ox = (rnd(k, 861 + j) - 0.5) * sw.get("spread", 0) * U * 2 if k else 0
                oy = (rnd(k, 871 + j) - 0.5) * sw.get("spread", 0) * U if k else 0
                bob = math.sin(tt * 1.3 + k + j) * 0.3 * U
                draw_shape(c, shp, X(0) + base + ox, Y(sw["y"]) + oy + bob, L, sw["speed"] < 0, tt, k * 1.7 + j, dark, bg)
        if top is not None and not place.get("ice"):
            sy = Y(top)
            if y1 - 10 < sy < y2:
                wave = [v for k in range(41) for v in (px1 + (px2 - px1) * k / 40,
                                                       sy + math.sin(k * 0.9 + tt * 2) * 0.25 * U)]
                c.create_line(wave, fill="#E6F6FD", width=max(2, 3 * s), smooth=True)

    def draw_harbor(self, c, place, X, Y, U, tt, y1):
        """Kaimauer mit Steg, Kran und Hafengebäude in Kiel."""
        s = self.app.s
        top = place["top"]
        qy = Y(top - 2.3)
        c.create_polygon(X(0.74), qy, X(1.0), qy, X(1.0), Y(26), X(0.74), Y(26), fill="#8A8F96", outline="")
        for k in range(8):
            c.create_line(X(0.74), Y(top - 2.3 + 3 * k), X(1.0), Y(top - 2.3 + 3 * k), fill="#7A7F86", width=max(1, s))
        c.create_rectangle(X(0.74), qy - 0.3 * U, X(1.0), qy, fill="#6E737A", outline="")
        for xf in (0.77, 0.83):
            c.create_rectangle(X(xf) - 0.3 * U, qy - 1.0 * U, X(xf) + 0.3 * U, qy - 0.3 * U, fill="#3A3F46", outline="")
        # Gebäude
        bx1, bx2 = X(0.86), X(1.0) + 2 * U
        c.create_rectangle(bx1, Y(top - 10), bx2, qy - 0.3 * U, fill="#B5452B", outline="")
        c.create_rectangle(bx1, Y(top - 10.6), bx2, Y(top - 10), fill="#7A2A1C", outline="")
        for r in range(2):
            for k in range(3):
                wx = bx1 + (1 + 2 * k) * U
                wy = Y(top - 8.5 + 3 * r)
                c.create_rectangle(wx, wy, wx + 1.2 * U, wy + 1.4 * U, fill="#F2E6B0", outline="")
        c.create_rectangle(X(0.875), qy - 3 * U, X(0.875) + 1.6 * U, qy - 0.3 * U, fill="#5A2A1C", outline="")
        f = self.app.font(max(8, U * 0.55 / s), "bold")
        c.create_text((bx1 + X(1.0)) / 2, Y(top - 9.6), text="U-BOOT-HAFEN KIEL", font=f, fill="#FFFFFF")
        # Kran
        kx = X(0.79)
        c.create_line(kx, qy - 0.3 * U, kx, Y(top - 13), fill="#F2B233", width=max(3, 0.5 * U))
        c.create_line(kx - 3 * U, Y(top - 12.5), kx + 9 * U, Y(top - 12.5), fill="#F2B233", width=max(3, 0.45 * U))
        c.create_line(kx - 8 * U * 0, Y(top - 12.5), kx - 6 * U, Y(top - 7), fill="#5A5A5A", width=max(1, s))
        c.create_rectangle(kx - 3.4 * U, Y(top - 12.9), kx - 1.6 * U, Y(top - 11.6), fill="#5A5A5A", outline="")

    def gangway(self, st, x1, W, U, sub_x, sub_y, L):
        """Steg vom Kai zur Turmluke (nur im Hafen)."""
        F = SubFrame(sub_x, sub_y, L, st["angle"])
        hx, hy = F.p(*SUB_HATCH)
        qx = x1 + 0.74 * W
        return hx, hy, qx

    def draw_crew(self, c, st, x1, y1, W, U, sub_x, sub_y, L, tt):
        """Mannschaft in orangen Overalls: vom Hafengebäude über den Steg in die Turmluke (oder umgekehrt)."""
        d = self.door
        if d["closing"] is not None:
            return
        hx, hy, qx = self.gangway(st, x1, W, U, sub_x, sub_y, L)
        c.create_line(hx + 0.4 * U, hy, qx, hy, fill="#5A4632", width=max(3, 0.35 * U))
        c.create_line(hx + 0.4 * U, hy - 1.0 * U, qx, hy - 1.0 * U, fill="#9AA4AE", width=max(1, 0.12 * U))
        far = x1 + 0.9 * W
        if d["way"] == "out":
            path = [(0, hx, hy + 1.5 * U, 0.3), (0.8, hx, hy, 1.0), (2.6, qx, hy, 1.0), (4.4, far, hy, 1.0)]
        else:
            path = [(0, far, hy, 1.0), (1.8, qx, hy, 1.0), (3.6, hx, hy, 1.0), (4.4, hx, hy + 1.5 * U, 0.3)]
        for i in range(4):
            u = tt - d["t0"] - 0.9 * i
            if u < 0 or u >= path[-1][0]:
                continue
            for (ta, xa, ya, sa), (tb, xb, yb, sb) in zip(path, path[1:]):
                if u <= tb:
                    f = (u - ta) / (tb - ta)
                    x, y, sz = xa + (xb - xa) * f, ya + (yb - ya) * f, sa + (sb - sa) * f
                    break
            look = dict(cleaner_look(60 + i), shirt="#F28C28", pants="#2B3A4A", hat=True)
            draw_person(c, x, y, 1.8 * U * sz, look, "walk", tt * 9 + i)

    def draw_divers(self, c, sub_x, sub_y, L, U, tt, top):
        d = self.door
        lx, ly = sub_x + SUB_LOCK[0] * L, sub_y + SUB_LOCK[1] * L
        if d["closing"] is None:
            k_out = smooth((tt - d["t0"]) / 2.5)
        else:
            k_out = 1 - smooth((tt - d["closing"]) / d["back"])
        for i in range(2):
            a = tt * 0.45 + i * math.pi
            ex, ey = sub_x + 0.15 * L + math.cos(a) * 0.55 * L, sub_y + 0.36 * L + math.sin(a) * 0.12 * L
            x, y = lx + (ex - lx) * k_out, ly + (ey - ly) * k_out
            flip = math.sin(a) > 0
            draw_diver(c, x, y, 2.2 * U, tt, flip, i)
            for b in range(4):
                age = (tt * 0.8 + b * 0.25 + i * 0.1) % 1
                bx, by = x + math.sin(tt * 4 + b) * 0.2 * U, y - 0.5 * U - age * 5 * U
                r = (0.12 + 0.12 * age) * U
                c.create_oval(bx - r, by - r, bx + r, by + r, fill="", outline=mix("#FFFFFF", top, 0.2), width=max(1, self.app.s))

    def draw_rov_out(self, c, sub_x, sub_y, L, U, tt, x1, y1, W, dark, bg):
        d = self.door
        place = self.place()
        lx, ly = sub_x + 0.05 * L, sub_y + 0.11 * L
        floor_y = y1 + (self.floor_v(place, 0.55) - 2.2) * U if place else ly + 6 * U
        if d["closing"] is None:
            k = smooth((tt - d["t0"]) / 3.0)
        else:
            k = 1 - smooth((tt - d["closing"]) / d["back"])
        ex = sub_x + 0.45 * L + math.sin(tt * 0.4) * 0.3 * L
        x, y = lx + (ex - lx) * k, ly + 1.2 * U + (floor_y - ly - 1.2 * U) * k
        mx = (lx + x) / 2 - 1.5 * U
        c.create_line(lx, ly, mx, (ly + y) / 2 + 2 * U, x, y, fill="#F28C28", width=max(1, 0.12 * U), smooth=True)
        draw_rov(c, x, y, 2.2 * U, tt, True, bg)

    def draw_cruise_life(self, c, x1, y1, x2, y2, U, st, tt, dark, bg):
        """Unterwegs: Tiere ziehen vorbei – oben im Meer andere als in der Tiefsee."""
        W = x2 - x1
        gap = 0.42 * W
        s0 = st["scroll"]
        pools = self.app.data["sea"]["cruise"]
        total = self.cruise_len() * 0.35 * W
        k0 = int(s0 // gap)
        for k in range(k0 - 1, k0 + 4):
            if k < 1:
                continue
            p = min(1.0, max(0.0, (k * gap - 0.6 * W) / max(1, total)))
            dk = self.depth_at(p)
            pool = pools["flach"] if dk < 150 else pools["mittel"] if dk < 1200 else pools["tief"]
            it = pool[int(rnd(k, 777) * len(pool)) % len(pool)]
            shp = self.shapes[it["shape"]]
            toward = rnd(k, 779) < 0.35
            x = x1 + 0.6 * W + k * gap - s0 + (0.3 * rnd(k, 780) - 0.15) * W
            y = y1 + (5 + 19 * rnd(k, 778)) * U
            L = it["size"] * U
            if x < x1 - L * 2 or x > x2 + L * 2:
                continue
            for j in range(it.get("n", 1)):
                ox = (rnd(j, 881) - 0.5) * it.get("spread", 0) * U * 2 if j else 0
                oy = (rnd(j, 882) - 0.5) * it.get("spread", 0) * U if j else 0
                draw_shape(c, shp, x + ox, y + oy, L, toward, tt, j * 1.3 + k, dark, bg)
            if it["shape"] in BIG_ANIMALS and k not in self.seen and abs(x - (x1 + 0.55 * W)) < 0.1 * W:
                self.seen.add(k)
                name = shp.get("name")
                if name:
                    self.say(f"Ich sehe {name}!", 2.5)

    def draw_readout(self, c, x1, y1, st):
        app, s = self.app, self.app.s
        f1, f2 = app.font(22, "bold"), app.font(15, "bold")
        lines = [(f"Tiefe {depth_text(st['depth'])}", f1, "#FFFFFF")]
        place = self.place()
        if place:
            lines.append((f"Wasser {place['temp'].split(' –')[0]}", f2, "#BFE2F7"))
        elif self.phase == "cruise":
            lines.append((f"Tempo {SUB_KMH} km/h" if self.boost == 0 else f"Tempo {SUB_KMH} km/h · Zeitraffer", f2, "#BFE2F7"))
        bw = max(f.measure(t) for t, f, _ in lines) + 30 * s
        bh = sum(f.metrics("linespace") for _, f, _ in lines) + 18 * s
        round_rect(c, x1 + 16 * s, y1 + 16 * s, x1 + 16 * s + bw, y1 + 16 * s + bh, 12 * s, fill="#0B1E33", outline="#2E86B0",
                   width=max(1, 2 * s))
        y = y1 + 25 * s
        for t, f, col in lines:
            c.create_text(x1 + 31 * s, y, text=t, anchor="nw", font=f, fill=col)
            y += f.metrics("linespace")

    def draw_profile(self, c, x1, y1, x2, y2):
        """Querschnitt der Strecke: wie tief es unterwegs hinuntergeht."""
        app, s = self.app, self.app.s
        round_rect(c, x1, y1, x2, y2, 14 * s, fill="#0B1E33", outline="")
        pad = 12 * s
        lx1, lx2, ly1, ly2 = x1 + 64 * s, x2 - pad, y1 + pad + 6 * s, y2 - pad
        sy = lambda d: ly1 + (ly2 - ly1) * math.sqrt(max(0.0, d) / 11000)
        c.create_rectangle(x1 + 6 * s, y1 + 6 * s, x2 - 6 * s, ly1, fill="#7CC4EE", outline="")
        f = app.font(11)
        for d in (100, 1000, 4000, 11000):
            yy = sy(d)
            c.create_line(lx1 - 4 * s, yy, lx2, yy, fill="#1E3A57", dash=(2, 4))
            c.create_text(lx1 - 8 * s, yy, text=depth_text(d), anchor="e", font=f, fill="#7FA6C8")
        pts = []
        for i in range(41):
            p = i / 40
            dd = self.depth_at(p) if self.direction == 0 else self.depth_at(1 - p)
            pts.append((lx1 + (lx2 - lx1) * p, sy(dd)))
        c.create_line([v for q in pts for v in q], fill="#FFE27A", width=max(1, 2 * s), dash=(5, 4))
        prog = self.progress()
        p = prog if self.direction == 0 else 1 - prog
        mx, my = lx1 + (lx2 - lx1) * p, sy(self.depth_now())
        draw_sub(c, mx, my, 34 * s, time.monotonic(), 1.0 if self.phase in ("start", "cruise", "arrive") else 0, crew=False,
                 angle=0)
        c.create_text(lx1, y1 + pad - 2 * s, text="Kiel", anchor="w", font=app.font(11, "bold"), fill="#0B1E33")
        c.create_text(lx2, y1 + pad - 2 * s, text=self.dest["name"], anchor="e", font=app.font(11, "bold"), fill="#0B1E33")

    def draw_panel(self, c, w, h, px1, top):
        app, s = self.app, self.app.s
        px2 = w - 24 * s
        py = top + 24 * s
        pw = px2 - px1 - 48 * s
        round_rect(c, px1 + 5 * s, py + 7 * s, px2 + 5 * s, h - 24 * s + 7 * s, 26 * s, fill=SHADOW, outline="")
        round_rect(c, px1, py, px2, h - 24 * s, 26 * s, fill=PANEL, outline="")
        ix = px1 + 24 * s
        label_font, big_font, mid_font = app.font(14, "bold"), app.font(26, "bold"), app.font(17, "bold")
        map_h = min(pw * 0.55, (h - top) * 0.24)
        self.draw_profile(c, ix - 8 * s, py + 16 * s, ix + pw + 8 * s, py + 16 * s + map_h)
        y = py + 16 * s + map_h + 24 * s
        tg, dest = self.target, self.dest
        c.create_text(ix, y, text="TAUCHZIEL", anchor="w", font=label_font, fill="#F7D117")
        c.create_text(ix + pw, y, text=f"{self.origin['name']} → {tg['name']}", anchor="e", font=app.font(14), fill="#B8C4D0")
        y += 22 * s
        c.create_text(ix, y, text=fit_text(big_font, tg["name"], pw), anchor="nw", font=big_font, fill="white")
        y += big_font.metrics("linespace")
        kind = tg["kind"][0].upper() + tg["kind"][1:]
        c.create_text(ix, y, text=fit_text(mid_font, kind, pw), anchor="nw", font=mid_font, fill="#CFE8FF")
        y += mid_font.metrics("linespace")
        c.create_text(ix, y, text=fit_text(mid_font, f"{sea_km_text(dest['km'])} · Fahrt ca. {sea_travel_text(dest['km'])}", pw),
                      anchor="nw", font=mid_font, fill="#9FE3B0")
        y += mid_font.metrics("linespace")
        c.create_text(ix, y, text=fit_text(mid_font, f"Tiefe {depth_text(tg['depth'])} · Wasser {tg['temp'].split(' –')[0]}", pw),
                      anchor="nw", font=mid_font, fill="#F2C38B")
        y += mid_font.metrics("linespace") + 10 * s
        round_rect(c, ix, y, ix + pw, y + 14 * s, 7 * s, fill="#3A4A5C", outline="")
        frac = self.progress()
        if frac > 0:
            round_rect(c, ix, y, ix + max(14 * s, pw * frac), y + 14 * s, 7 * s, fill=self.line["color"], outline="")
        still = self.phase in ("pad", "arrived")
        buttons = [("▶▶" if self.phase == "cruise" else "▼", self.go, self.phase in ("pad", "cruise"), "#F7D117", PANEL, 30),
                   ("Ansage", self.announce, True, "#3D8BD4", "white", 17),
                   ("R", self.return_trip, self.phase == "arrived", "#8E6BBF", "white", 30),
                   ("Ö", self.toggle_open, still, "#2BA59B", "white", 30),
                   ("L", self.toggle_lights, True, "#F2B233" if self.lights else "#5A6A7C", "white", 30),
                   ("S", self.ping, True, "#2E86B0", "white", 30)]
        bgap = 10 * s
        bsize = min(84 * s, (pw - (len(buttons) - 1) * bgap) / len(buttons))
        by2 = h - 50 * s
        btn_y = by2 - bsize - 76 * s
        bx1 = (px1 + px2) / 2 - (len(buttons) * bsize + (len(buttons) - 1) * bgap) / 2
        for sym, cb, enabled, bg, fg, size in buttons:
            round_rect(c, bx1, btn_y, bx1 + bsize, btn_y + bsize, 20 * s, fill=bg if enabled else "#3A4A5C", outline="")
            fs = size if bsize > 70 * s else size * 0.8
            c.create_text(bx1 + bsize / 2, btn_y + bsize / 2, text=sym, font=app.font(fs, "bold"), fill=fg if enabled else "#5A6A7C")
            if enabled:
                app.hit(bx1, btn_y, bx1 + bsize, btn_y + bsize, cb)
            bx1 += bsize + bgap
        if self.phase == "pad":
            label, cb = ("⬇  Abtauchen" if self.direction == 0 else "▶  Losfahren"), self.go
        elif self.phase == "arrived":
            label, cb = ("⟲  Zurück nach Kiel" if self.direction == 0 else f"⬇  Nochmal {dest['to']}"), self.return_trip
        else:
            label, cb = "Gute Fahrt!", None
        rbw, rbh = px2 - px1 - 48 * s, 56 * s
        rby = by2 - rbh
        round_rect(c, ix, rby, ix + rbw, rby + rbh, 28 * s, fill="white" if cb else "#3A4A5C", outline="")
        bf = app.font(20, "bold")
        c.create_text(ix + rbw / 2, rby + rbh / 2, text=fit_text(bf, label, rbw - 20 * s), font=bf, fill=PANEL if cb else "#8A9AAC")
        if cb:
            app.hit(ix, rby, ix + rbw, rby + rbh, cb)
        text, until = self.message
        if not (text and time.monotonic() < until):
            text = {"pad": f"Ö: {self.door_label()} · ▼: Los",
                    "start": "Abtauchen …" if self.direction == 0 else "Losfahren …",
                    "cruise": "Tauchfahrt – ▼ fährt schneller · S: Sonar · L: Licht",
                    "arrive": "Auftauchen …" if self.direction == 1 else "Gleich da …",
                    "arrived": f"Willkommen {tg['at']}! V: Wissenswertes · Ö: {self.door_label()}"
                    if self.direction == 0 else "Willkommen in Kiel! Ö: Mannschaft"}[self.phase]
            if self.door:
                text = "Ö: alle wieder an Bord holen"
        box_y1, box_y2 = y + 30 * s, btn_y - 14 * s
        if box_y2 - box_y1 >= 40 * s:
            round_rect(c, ix, box_y1, ix + pw, box_y2, 14 * s, fill="#11181F", outline="#3A4A5C", width=2 * s)
            mf = app.font(22 if box_y2 - box_y1 > 70 * s else 19, "bold")
            lh = mf.metrics("linespace")
            lines = wrap_text(mf, text, pw - 24 * s, max(2, int((box_y2 - box_y1) / lh)))
            lines = lines[:max(1, int((box_y2 - box_y1 - 8 * s) / lh))]
            ty = (box_y1 + box_y2) / 2 - lh * (len(lines) - 1) / 2
            for ln in lines:
                c.create_text((px1 + px2) / 2, ty, text=ln, font=mf, fill="#FFB000")
                ty += lh


# --------------------------------------------------------------------------
# Reisebus ab Berlin ZOB: lange Fahrt über die Autobahn, die Landschaft wechselt
# --------------------------------------------------------------------------

COACH_FILE = BASE / "data" / "coach.json"
COACH_V = 0.6           # Tempo bei 100 km/h (Fensterbreiten pro Sekunde)
COACH_A = COACH_V / 3.0  # Anfahren und Bremsen
BUS_X = 0.3             # hier steht der Bus im Bild (Anteil der Breite)
F_FAR, F_MID, F_NEAR = 0.2, 0.35, 0.65     # Parallaxe: Berge, Mittelgrund, Straßenrand
LM_F, LM_DX, LM_K = 0.3, 0.33, 0.0034      # Wahrzeichen am Start und Ziel: Ebene, Lage, Größe
HOLD_T = 0.6            # Gepäckklappe auf- bzw. zuklappen
CASE_COLORS = ("#E8483B", "#3D8BD4", "#F2B233", "#2F9E5B", "#8E6BBF", "#F07FA8")
TULIP_COLORS = ("#E8483B", "#F2D43A", "#F07FA8")

# Landschaften: Himmel, Berge (Art, Farbe), Boden hinten und vorn, Dinge im Mittelgrund und am Straßenrand
BIOMES = {
    "stadt": {"name": "Stadt", "sky": ("#78B2E0", "#DCE9F2"), "far": ("city", "#A7B4C0"),
              "band": ("#9DA79C", "#A9B0A4"), "near": ("#8FA286", "#97A88C"), "mid": ("block", "block", "tower", "tree"),
              "side": ("tree", "bush", "lamp"), "say": "Wir fahren noch durch die Stadt – viele Häuser und Autos."},
    "kiefern": {"name": "Kiefernwald", "sky": ("#74B0E0", "#DDEBF2"), "far": ("forest", "#5F8466"),
                "band": ("#CDBB86", "#B9B07A"), "near": ("#C9B781", "#BFAF78"), "mid": ("pines", "pines", "pines", "stand"),
                "side": ("pine", "pine", "birch"),
                "say": "Brandenburg hat ganz viel Kiefernwald. Der Boden ist sandig – fast wie am Strand!"},
    "felder": {"name": "Felder und Windräder", "sky": ("#6FAEE2", "#DFEDF5"), "far": ("flat", "#7FA07A"),
               "band": ("#9CC46A", "#C9B45E", "#8DB85E", "#B7C86E"), "near": ("#A3C86E", "#D3BE66", "#94BD62"),
               "mid": ("wind", "wind", "village", "trees", "wind"), "side": ("bush", "tree", "stand"),
               "say": "Felder, so weit man schauen kann! Die großen Windräder machen aus Wind Strom."},
    "raps": {"name": "Rapsfelder", "sky": ("#6AACE4", "#E2EEF6"), "far": ("flat", "#80A07A"),
             "band": ("#F2D43A", "#9CC46A", "#F0CF2E"), "near": ("#F4D83E", "#A3C86E", "#F2D232"),
             "mid": ("wind", "village", "trees", "wind"), "side": ("bush", "tree"),
             "say": "Das leuchtend gelbe Feld ist Raps. Aus den kleinen Samen presst man Öl."},
    "seen": {"name": "Seenland", "sky": ("#6FB0E4", "#DDEEF6"), "far": ("forest", "#5E8A66"),
             "band": ("#8DBB6E", "#4F93C8", "#8DBB6E", "#4F93C8", "#7FB063"), "near": ("#8DBB6E", "#86B566"),
             "mid": ("lake", "trees", "reeds", "lake", "village"), "side": ("tree", "birch", "reeds"),
             "say": "Hier gibt es ganz viele Seen. Vielleicht siehst du ein Segelboot oder einen Kranich?"},
    "kueste": {"name": "Ostseeküste", "sky": ("#5FA8E2", "#DDF0F9"), "far": ("sea", "#3F8FC6"),
               "band": ("#3F8FC6",), "near": ("#E3D39E", "#D9C891"), "mid": ("lighthouse", "thatch", "dune", "dune", "thatch"),
               "side": ("grass", "grass", "bush"), "say": "Riechst du das Meer? Hinter den Dünen liegt die Ostsee."},
    "heide": {"name": "Heide", "sky": ("#74AEDF", "#E3E8F0"), "far": ("flat", "#7E8A6A"),
              "band": ("#9A7AA6", "#8D9A6A", "#A583AE"), "near": ("#A07EA8", "#8F9C6C"), "mid": ("sheep", "juniper", "birches", "sheep"),
              "side": ("juniper", "birch"), "say": "Das ist Heide. Im Spätsommer blüht sie lila, und Heidschnucken – das sind Schafe – fressen hier."},
    "mittelgebirge": {"name": "Mittelgebirge", "sky": ("#78B0DA", "#E2EBEE"), "far": ("hills", "#4E7A56"),
                      "band": ("#6F9E58", "#5A8A4E", "#7DAA5E"), "near": ("#7DAA5E", "#6E9E54"),
                      "mid": ("firs", "timber", "castle", "firs", "timber"), "side": ("fir", "fir", "tree"),
                      "say": "Jetzt wird es bergig! Auf den Hügeln wachsen dunkle Fichten, unten stehen Fachwerkhäuser."},
    "elbsandstein": {"name": "Sandsteinfelsen", "sky": ("#70ACDF", "#E3EDF0"), "far": ("mesa", "#B89A74"),
                     "band": ("#7FAE5E", "#6E9E54"), "near": ("#7FAE5E", "#74A556"), "mid": ("rocks", "firs", "rocks", "steamer"),
                     "side": ("fir", "pine", "tree"),
                     "say": "Schau mal, die Felsen! Sie sind aus Sandstein, den Wind und Wasser in Millionen Jahren geformt haben."},
    "weinberge": {"name": "Weinberge", "sky": ("#6CAAE0", "#E6EEF0"), "far": ("hills", "#8AA070"),
                  "band": ("#9DB56A", "#8CAA5E"), "near": ("#9DB56A", "#93AE62"), "mid": ("vines", "vines", "village", "vines"),
                  "side": ("vine", "vine", "tree"), "say": "An den sonnigen Hängen wachsen Weintrauben. Die Reihen heißen Weinberge."},
    "voralpen": {"name": "Alpenvorland", "sky": ("#5FA2DE", "#E2EEF8"), "far": ("alps", "#8696B0"),
                 "band": ("#7DBB5E", "#6FAF52"), "near": ("#80BE60", "#74B356"), "mid": ("cows", "onion", "farm", "cows", "firs"),
                 "side": ("fir", "tree", "bush"), "say": "Ganz hinten siehst du schon die Alpen. Hier grasen Kühe auf saftigen Wiesen."},
    "alpen": {"name": "Alpen", "sky": ("#559CDC", "#E4F0FA"), "far": ("alps", "#6E7E98"),
              "band": ("#6FAF52", "#5E9E48"), "near": ("#74B356", "#68A84C"), "mid": ("firs", "farm", "cows", "firs", "onion"),
              "side": ("fir", "fir", "bush"), "say": "Die Alpen! Die höchsten Gipfel haben sogar im Sommer Schnee."},
    "polder": {"name": "Polder und Windmühlen", "sky": ("#6FA8DE", "#E4ECF4"), "far": ("flat", "#7EA07A"),
               "band": ("#7EC86A", "#4F93C8", "#7EC86A", "#E8483B", "#7EC86A", "#F2D43A", "#F07FA8"), "near": ("#86CC6E", "#7EC468"),
               "mid": ("mill", "mill", "cows", "mill", "village"), "side": ("tulips", "tulips", "bush"),
               "say": "Die Niederlande sind flach wie ein Pfannkuchen. Früher pumpten Windmühlen das Wasser aus dem Land."},
    "spreewald": {"name": "Spreewald", "sky": ("#72B0E0", "#DFEDE4"), "far": ("forest", "#4F7A52"),
                  "band": ("#6FA05A", "#4C8FB5", "#6FA05A", "#62965A"), "near": ("#6FA05A", "#66995A"),
                  "mid": ("punt", "alders", "log", "alders", "punt"), "side": ("tree", "reeds", "tree"),
                  "say": "Der Spreewald: Hier gibt es mehr Kanäle als Straßen. Sogar die Post kommt manchmal mit dem Kahn!"},
    "faehre": {"name": "Fähre über die Ostsee", "sky": ("#5FA8E2", "#DDF0F9"), "far": ("sea", "#3F8FC6"),
               "band": ("#3F8FC6",), "near": ("#2F7FB8",), "mid": ("ship", "gulls", "gulls"), "side": (),
               "say": "Der Bus fährt auf die Fähre! Jetzt geht es übers Meer nach Dänemark."},
}


def add_coach(data):
    """Reisebus-Fahrten aus ``data/coach.json``: vom ZOB in Berlin zu jedem Ziel und zurück."""
    if "reisebus" in data["lines"]:
        return
    try:
        coach = json.loads(COACH_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        coach = {"home": None, "targets": []}
    data["coach"] = coach
    stations = data["stations"]
    lines = []
    if coach["home"]:
        home = "COACH:" + coach["home"]["code"]
        stations[home] = coach["home"]["stop"]
        for tg in coach["targets"]:
            key = "COACH:" + tg["code"]
            stations[key] = tg["name"]
            lines.append({"name": tg["name"], "color": tg["color"], "directions": [[home, key], [key, home]]})
    data["lines"]["reisebus"] = lines


def coach_time_text(hours, spoken=False):
    """Fahrzeit: „1½ Std.“ bzw. gesprochen „eineinhalb Stunden“ (auf halbe Stunden gerundet)."""
    h = max(0.5, math.floor(hours * 2 + 0.5) / 2)
    whole, half = int(h), h % 1 >= 0.5
    if spoken:
        if whole == 0:
            return "eine halbe Stunde"
        words = {1: "ein", 2: "zwei", 3: "drei", 4: "vier", 5: "fünf", 6: "sechs", 7: "sieben", 8: "acht", 9: "neun", 10: "zehn"}
        if half:
            return ("eineinhalb" if whole == 1 else f"{words.get(whole, whole)}einhalb") + " Stunden"
        return "eine Stunde" if whole == 1 else f"{words.get(whole, whole)} Stunden"
    return (f"{whole}½" if half else str(whole)) + " Std."


def coach_segments(target, direction):
    """Landschaften der Strecke als [(Art, von, bis)] in Anteilen der Strecke, in Fahrtrichtung."""
    segs, a = [], 0.0
    for key, end in target["biomes"]:
        segs.append((key, a, end))
        a = end
    if direction == 1:
        segs = [(k, 1 - b, 1 - a) for k, a, b in reversed(segs)]
    return segs


def coach_signs(target, home, direction):
    """Schilder an der Strecke: (Anteil, Art, Text, …). Blaue Entfernungstafeln kommen dazu."""
    dest = target if direction == 0 else home
    km = target["km"]
    signs = []
    for sg in target["signs"]:
        kind, frac = sg[0], sg[1]
        if direction == 0:
            signs.append((frac, kind) + tuple(sg[2:]))
        elif kind == "brown":
            signs.append((1 - frac, kind, sg[2]))
        elif kind == "border":
            signs.append((1 - frac, "border", "Deutschland", "Deutschland", "Guten Tag"))
    if direction == 1:
        signs.append((0.94, "land", "Berlin"))
    for frac in (0.12, 0.5, 0.82):
        if all(abs(frac - s[0]) > 0.05 for s in signs):
            rest = km * (1 - frac)
            signs.append((frac, "blue", dest["name"], f"{int(round(rest / 10) * 10) if rest > 30 else int(round(rest))} km"))
    return sorted(signs)


def draw_coach(c, cx, yb, L, color="#00838F", accent="#FF8F00", wheel=0.0, hold=0.0, faces=(), dest=None, font=None,
               flip=False):
    """Doppelstock-Reisebus von der Seite: ``yb`` = Straße, ``L`` = Länge, ``hold`` = Gepäckklappe 0…1 offen."""
    mx = -1 if flip else 1

    def X(x):
        return cx + mx * x * L

    def P(pts):
        return [v for x, y in pts for v in (X(x), yb - y * L)]

    top, bot = 0.33, 0.045
    dark, glass = "#22303C", "#2E4656"
    # Schatten unter dem Bus
    c.create_oval(X(-0.52), yb - 0.012 * L, X(0.52), yb + 0.012 * L, fill="#3C4248", outline="")
    # Wagenkasten: hinten rund, vorne leicht schräg
    body = [(-0.5, bot + 0.01), (-0.5, top - 0.03), (-0.49, top - 0.005), (-0.46, top), (0.43, top), (0.47, top - 0.01),
            (0.495, top - 0.05), (0.505, bot + 0.03), (0.5, bot)]
    c.create_polygon(P(body + [(-0.49, bot)]), fill="#F7F8F8", outline="#9AA3AB", width=max(1, L / 300))
    # Farbiger Schwung der Lackierung und Zierstreifen
    c.create_polygon(P([(-0.5, bot + 0.01), (-0.5, 0.15), (-0.3, 0.12), (0.05, 0.085), (0.3, 0.07), (0.505, 0.066), (0.505, bot + 0.03),
                        (0.5, bot), (-0.49, bot)]), fill=color, outline="")
    c.create_polygon(P([(-0.5, 0.165), (-0.3, 0.135), (0.05, 0.1), (0.3, 0.085), (0.505, 0.08), (0.505, 0.073), (0.3, 0.078),
                        (0.05, 0.092), (-0.3, 0.127), (-0.5, 0.157)]), fill=accent, outline="")
    # Oberdeck: durchgehendes Panoramafenster
    c.create_polygon(P([(-0.47, top - 0.025), (0.4, top - 0.025), (0.44, top - 0.03), (0.47, top - 0.085), (-0.47, top - 0.085)]),
                     fill=glass, outline="")
    # Unterdeck: Fenster hinten und vorne, dazwischen die Treppe
    for x1, x2 in ((-0.47, -0.3), (-0.28, -0.1), (0.1, 0.31)):
        c.create_rectangle(X(x1) if mx > 0 else X(x2), yb - (top - 0.125) * L, X(x2) if mx > 0 else X(x1), yb - (top - 0.19) * L,
                           fill=glass, outline="")
    # Fahrgäste (Köpfe) in den Fenstern
    for fx, deck, skin, hair in faces:
        hy = top - (0.06 if deck else 0.16)
        r = 0.018
        c.create_oval(X(fx) - r * L, yb - (hy + r) * L, X(fx) + r * L, yb - (hy - r) * L, fill=skin, outline="")
        c.create_oval(X(fx) - r * L, yb - (hy + r * 1.1) * L, X(fx) + r * L, yb - (hy + r * 0.1) * L, fill=hair, outline="")
    # Fensterholme
    for x in (-0.3, -0.12, 0.06, 0.24):
        c.create_line(X(x), yb - (top - 0.025) * L, X(x), yb - (top - 0.085) * L, fill="#F7F8F8", width=max(1, L / 160))
    # Große Frontscheibe über beide Stockwerke
    c.create_polygon(P([(0.44, top - 0.012), (0.475, top - 0.02), (0.5, top - 0.07), (0.507, bot + 0.07), (0.45, bot + 0.07)]),
                     fill="#3B5568", outline="")
    c.create_line(P([(0.46, top - 0.02), (0.49, top - 0.11)]), fill="#7D98AB", width=max(1, L / 250))
    # Fahrer
    c.create_oval(X(0.465) - 0.018 * L, yb - 0.19 * L, X(0.465) + 0.018 * L, yb - 0.154 * L, fill="#E0AC85", outline="")
    c.create_rectangle(X(0.465) - 0.02 * L, yb - 0.192 * L, X(0.465) + 0.02 * L, yb - 0.182 * L, fill="#1F3A68", outline="")
    # Tür vorn mit Zielanzeige darüber
    c.create_rectangle(min(X(0.33), X(0.42)), yb - 0.215 * L, max(X(0.33), X(0.42)), yb - (bot + 0.005) * L, fill="#2E4656",
                       outline="#9AA3AB")
    c.create_line(X(0.375), yb - 0.215 * L, X(0.375), yb - (bot + 0.005) * L, fill="#9AA3AB", width=max(1, L / 250))
    if dest and font:
        c.create_rectangle(min(X(0.31), X(0.44)), yb - 0.26 * L, max(X(0.31), X(0.44)), yb - 0.228 * L, fill="#111111", outline="")
        c.create_text(X(0.375), yb - 0.244 * L, text=dest, font=font, fill=LED)
    # Gepäckraum zwischen den Achsen: Klappe schwenkt nach oben
    hx1, hx2, hy1, hy2 = -0.2, 0.27, bot + 0.005, bot + 0.065
    c.create_line(X(hx1), yb - hy2 * L, X(hx2), yb - hy2 * L, fill="#5A6670", width=max(1, L / 400))
    if hold > 0:
        c.create_rectangle(min(X(hx1), X(hx2)), yb - hy2 * L, max(X(hx1), X(hx2)), yb - hy1 * L, fill="#1E252C", outline="")
        fy = hy1 + (hy2 - hy1) * hold
        c.create_polygon(P([(hx1, hy2), (hx2, hy2), (hx2, fy + 0.012 * hold), (hx1, fy + 0.012 * hold)]), fill=color,
                         outline="#5A6670")
    else:
        for x in (-0.04, 0.12):
            c.create_line(X(x), yb - hy2 * L, X(x), yb - hy1 * L, fill=darker(color, 0.75), width=max(1, L / 300))
    # Scheinwerfer, Rücklicht, Spiegel
    c.create_oval(X(0.49) - 0.01 * L, yb - 0.08 * L, X(0.49) + 0.01 * L, yb - 0.06 * L, fill="#FFF6B0", outline="")
    c.create_rectangle(min(X(-0.5), X(-0.492)), yb - 0.13 * L, max(X(-0.5), X(-0.492)), yb - 0.08 * L, fill="#D7263D", outline="")
    c.create_line(P([(0.495, top - 0.03), (0.53, top - 0.02), (0.535, top - 0.09)]), fill=dark, width=max(1, L / 180), smooth=True)
    c.create_rectangle(min(X(0.527), X(0.543)), yb - (top - 0.08) * L, max(X(0.527), X(0.543)), yb - (top - 0.12) * L, fill=dark,
                       outline="")
    # Drei Achsen: vorn eine, hinten zwei
    for wx in (0.34, -0.27, -0.38):
        r = 0.052
        c.create_oval(X(wx) - r * L, yb - 2 * r * L, X(wx) + r * L, yb, fill="#2B2B2B", outline="")
        c.create_oval(X(wx) - r * 0.55 * L, yb - r * 1.55 * L, X(wx) + r * 0.55 * L, yb - r * 0.45 * L, fill="#A8AEB5", outline="")
        for k in range(3):
            a = wheel * mx + k * 2 * math.pi / 3
            c.create_line(X(wx), yb - r * L, X(wx) + math.cos(a) * r * 0.5 * L, yb - r * L + math.sin(a) * r * 0.5 * L,
                          fill="#5A6068", width=max(1, L / 250))


def draw_coach_icon(c, cx, cy, length, flip=False):
    draw_coach(c, cx, cy + 0.17 * length, length, MODE["reisebus"][3][1], "#FF8F00", flip=flip)


def coach_far_h(kind, u):
    """Höhe der Berge am Horizont (Anteil der Bildhöhe) für eine Landschaft an der Stelle u."""
    if kind == "flat":
        return 0.012 + 0.006 * math.sin(u * 7.1) + 0.004 * math.sin(u * 23.0)
    if kind == "forest":
        return 0.03 + 0.008 * math.sin(u * 5.3) + 0.012 * abs(math.sin(u * 61.0))
    if kind == "hills":
        return 0.075 + 0.04 * math.sin(u * 3.1) + 0.02 * math.sin(u * 7.3 + 1) + 0.006 * abs(math.sin(u * 53.0))
    if kind == "alps":
        def tri(v):
            return 1 - 2 * abs(v - math.floor(v) - 0.5)
        return 0.15 + 0.1 * tri(u * 2.7) + 0.05 * tri(u * 7.9 + 0.3) + 0.02 * tri(u * 19.0)
    if kind == "mesa":
        top = max(0.0, min(1.0, (math.sin(u * 4.3) + math.sin(u * 1.7) * 0.5 - 0.1) * 6))
        return 0.03 + 0.07 * top + 0.01 * math.sin(u * 17.0)
    if kind == "city":
        return 0.02 + 0.06 * rnd(int(math.floor(u * 22)), 331) ** 2
    return 0.0


# --- Dinge in der Landschaft (Fuß bei x, y; q = Pixel pro Einheit, 1 Einheit ≈ 1 % der Bildhöhe) ---

def cl_pine(c, x, y, q, i):
    h = (11 + 5 * rnd(i, 401)) * q
    c.create_line(x, y, x + 0.3 * q, y - h, fill="#A0603A", width=max(1, 0.8 * q))
    c.create_oval(x - 3.2 * q, y - h - 2.2 * q, x + 2.8 * q, y - h + 1.8 * q, fill="#2F5E3A", outline="")
    c.create_oval(x - 1.2 * q, y - h - 3.4 * q, x + 3.8 * q, y - h + 0.4 * q, fill="#3A6E44", outline="")


def cl_fir(c, x, y, q, i):
    h = (12 + 6 * rnd(i, 402)) * q
    c.create_rectangle(x - 0.5 * q, y - 1.5 * q, x + 0.5 * q, y, fill="#5A3A22", outline="")
    c.create_polygon(x - 3.5 * q, y - 1.5 * q, x + 3.5 * q, y - 1.5 * q, x, y - h, fill="#24502F", outline="")


def cl_tree(c, x, y, q, i, col="#4E8C4E"):
    h = (9 + 4 * rnd(i, 403)) * q
    c.create_rectangle(x - 0.6 * q, y - h * 0.5, x + 0.6 * q, y, fill="#6B4A2E", outline="")
    c.create_oval(x - 4 * q, y - h - 1.5 * q, x + 4 * q, y - h * 0.4, fill=col, outline="")
    c.create_oval(x - 2.5 * q, y - h - 2.5 * q, x + 3 * q, y - h * 0.7, fill=mix(col, "#FFFFFF", 0.12), outline="")


def cl_birch(c, x, y, q, i):
    h = (10 + 4 * rnd(i, 404)) * q
    c.create_rectangle(x - 0.5 * q, y - h * 0.8, x + 0.5 * q, y, fill="#F2F2EE", outline="")
    for k in range(3):
        yy = y - (2 + k * 2.5) * q
        c.create_line(x - 0.5 * q, yy, x + 0.2 * q, yy, fill="#2B2B2B", width=max(1, 0.4 * q))
    c.create_oval(x - 2.8 * q, y - h - 1.5 * q, x + 2.8 * q, y - h * 0.45, fill="#8CBF5A", outline="")


def cl_bush(c, x, y, q, i):
    c.create_oval(x - 3 * q, y - 3.2 * q, x + 3 * q, y + 0.3 * q, fill="#5E9A4E", outline="")
    c.create_oval(x - 1 * q, y - 4 * q, x + 3.5 * q, y, fill="#6AA85A", outline="")


def cl_reeds(c, x, y, q, i):
    for k in range(6):
        dx = (k - 2.5) * 0.8 * q
        c.create_line(x + dx, y, x + dx * 1.4, y - (4 + 2 * rnd(i, 410 + k)) * q, fill="#8A8A3A", width=max(1, 0.4 * q))
    c.create_oval(x - 0.4 * q, y - 6.4 * q, x + 0.4 * q, y - 4.6 * q, fill="#6B4A2E", outline="")


def cl_grass(c, x, y, q, i):
    for k in range(5):
        dx = (k - 2) * 0.9 * q
        c.create_line(x + dx, y, x + dx * 1.8, y - (2.5 + 1.5 * rnd(i, 420 + k)) * q, fill="#9AA05A", width=max(1, 0.35 * q))


def cl_lamp(c, x, y, q, i):
    c.create_line(x, y, x, y - 12 * q, x + 2 * q, y - 12.5 * q, fill="#6E7378", width=max(1, 0.5 * q))
    c.create_oval(x + 1.2 * q, y - 13 * q, x + 3 * q, y - 12 * q, fill="#F4E6A0", outline="")


def cl_stand(c, x, y, q, i):
    """Hochsitz für Jäger am Waldrand."""
    col = "#7A5A3A"
    for dx in (-1.5, 1.5):
        c.create_line(x + dx * q, y, x + dx * 0.6 * q, y - 8 * q, fill=col, width=max(1, 0.5 * q))
    for k in range(4):
        yy = y - (1.5 + k * 1.7) * q
        c.create_line(x - 1.3 * q, yy, x + 1.3 * q, yy, fill=col, width=max(1, 0.3 * q))
    c.create_rectangle(x - 1.8 * q, y - 11 * q, x + 1.8 * q, y - 8 * q, fill=col, outline="")
    c.create_polygon(x - 2.4 * q, y - 11 * q, x + 2.4 * q, y - 11 * q, x, y - 13 * q, fill="#5A4030", outline="")


def cl_vine(c, x, y, q, i):
    c.create_line(x, y, x, y - 4 * q, fill="#6B4A2E", width=max(1, 0.4 * q))
    c.create_oval(x - 1.6 * q, y - 5 * q, x + 1.6 * q, y - 2 * q, fill="#5E9A3E", outline="")
    c.create_oval(x - 0.6 * q, y - 2.6 * q, x + 0.6 * q, y - 1.4 * q, fill="#6E3A6E", outline="")


def cl_juniper(c, x, y, q, i):
    c.create_oval(x - 1.6 * q, y - 7 * q, x + 1.6 * q, y + 0.2 * q, fill="#2F5A3A", outline="")


def cl_tulips(c, x, y, q, i):
    cols = ("#E8483B", "#F2D43A", "#F07FA8", "#FFFFFF")
    for k in range(7):
        dx = (k - 3) * 1.3 * q
        col = cols[int(rnd(i, 430) * 4 + k // 3) % 4]
        c.create_line(x + dx, y, x + dx, y - 2 * q, fill="#4E8C3E", width=max(1, 0.3 * q))
        c.create_oval(x + dx - 0.6 * q, y - 2.8 * q, x + dx + 0.6 * q, y - 1.6 * q, fill=col, outline="")


SIDE_DRAW = {"pine": cl_pine, "fir": cl_fir, "tree": cl_tree, "birch": cl_birch, "bush": cl_bush, "reeds": cl_reeds,
             "grass": cl_grass, "lamp": cl_lamp, "stand": cl_stand, "vine": cl_vine, "juniper": cl_juniper, "tulips": cl_tulips}


def cl_house(c, x, y, q, w, h, wall, roof, timber=False):
    c.create_rectangle(x - w / 2 * q, y - h * q, x + w / 2 * q, y, fill=wall, outline="")
    c.create_polygon(x - (w / 2 + 0.8) * q, y - h * q, x + (w / 2 + 0.8) * q, y - h * q, x, y - (h + w * 0.5) * q, fill=roof,
                     outline="")
    if timber:
        for k in range(int(w // 2) + 1):
            xx = x + (-w / 2 + k * 2) * q
            c.create_line(xx, y, xx, y - h * q, fill="#5A3A22", width=max(1, 0.3 * q))
        c.create_line(x - w / 2 * q, y - h / 2 * q, x + w / 2 * q, y - h / 2 * q, fill="#5A3A22", width=max(1, 0.3 * q))
    else:
        c.create_rectangle(x - 0.25 * w * q, y - h * 0.65 * q, x - 0.05 * w * q, y - h * 0.35 * q, fill="#CFE3F2", outline="")
        c.create_rectangle(x + 0.05 * w * q, y - h * 0.65 * q, x + 0.25 * w * q, y - h * 0.35 * q, fill="#CFE3F2", outline="")


def cl_church(c, x, y, q, onion=False):
    c.create_rectangle(x - 4 * q, y - 6 * q, x + 4 * q, y, fill="#F2EEE4", outline="")
    c.create_polygon(x - 4.5 * q, y - 6 * q, x + 4.5 * q, y - 6 * q, x + 2 * q, y - 9 * q, x - 2 * q, y - 9 * q, fill="#B04A35",
                     outline="")
    c.create_rectangle(x + 2 * q, y - 13 * q, x + 5 * q, y, fill="#F2EEE4", outline="")
    if onion:
        c.create_oval(x + 1.6 * q, y - 16.5 * q, x + 5.4 * q, y - 12.5 * q, fill="#4E7A5E", outline="")
        c.create_polygon(x + 2.6 * q, y - 16 * q, x + 4.4 * q, y - 16 * q, x + 3.5 * q, y - 19 * q, fill="#4E7A5E", outline="")
    else:
        c.create_polygon(x + 1.6 * q, y - 13 * q, x + 5.4 * q, y - 13 * q, x + 3.5 * q, y - 20 * q, fill="#3E4A54", outline="")


def mid_object(c, kind, x, y, q, i, t):
    """Ein Ding im Mittelgrund der Landschaft."""
    if kind == "wind":
        h = 26 * q
        c.create_polygon(x - 0.9 * q, y, x + 0.9 * q, y, x + 0.4 * q, y - h, x - 0.4 * q, y - h, fill="#F2F4F5", outline="")
        c.create_rectangle(x - 0.8 * q, y - h - 0.8 * q, x + 1.8 * q, y - h + 0.8 * q, fill="#E6EAEC", outline="")
        a0 = t * 1.6 + i
        for k in range(3):
            a = a0 + k * 2 * math.pi / 3
            c.create_line(x, y - h, x + math.cos(a) * 11 * q, y - h + math.sin(a) * 11 * q, fill="#F7F8F8", width=max(1, 0.9 * q))
    elif kind == "village":
        for k, (dx, col) in enumerate(((-9, "#F2E4C8"), (-3, "#E8D6B0"), (9, "#F0E8DC"))):
            cl_house(c, x + dx * q, y, q, 5, 4 + rnd(i, 440 + k) * 2, col, "#B04A35")
        cl_church(c, x + 2 * q, y, q)
    elif kind == "trees":
        for k in range(4):
            cl_tree(c, x + (k - 1.5) * 5 * q, y, q * 0.9, i * 7 + k, "#4E8C4E")
    elif kind == "pines":
        for k in range(6):
            cl_pine(c, x + (k - 2.5) * 3.8 * q, y, q * (0.85 + 0.3 * rnd(i, 450 + k)), i * 9 + k)
    elif kind == "firs":
        for k in range(5):
            cl_fir(c, x + (k - 2) * 4.2 * q, y, q * (0.8 + 0.4 * rnd(i, 455 + k)), i * 9 + k)
    elif kind == "birches":
        for k in range(3):
            cl_birch(c, x + (k - 1) * 4.5 * q, y, q, i * 5 + k)
    elif kind == "alders":
        for k in range(3):
            cl_tree(c, x + (k - 1) * 6 * q, y, q * 1.1, i * 5 + k, "#3F7A3C")
    elif kind == "block":
        for k in range(3):
            w, h = (6 + 4 * rnd(i, 460 + k)) * q, (8 + 14 * rnd(i, 463 + k)) * q
            bx = x + (k - 1) * 8 * q
            col = ("#C9CED6", "#E3D9C6", "#B8C4CE", "#E8C9A0")[int(rnd(i, 466 + k) * 4)]
            c.create_rectangle(bx - w / 2, y - h, bx + w / 2, y, fill=col, outline="")
            for yy in range(int(h / q / 3)):
                c.create_line(bx - w / 2 + q, y - (yy * 3 + 2) * q, bx + w / 2 - q, y - (yy * 3 + 2) * q, fill="#8FA3B5",
                              width=max(1, q), dash=(max(1, int(q)), max(1, int(q))))
    elif kind == "tower":
        w, h = 7 * q, 30 * q
        c.create_rectangle(x - w / 2, y - h, x + w / 2, y, fill="#9FB3C4", outline="")
        for yy in range(9):
            c.create_line(x - w / 2 + q, y - (yy * 3 + 2) * q, x + w / 2 - q, y - (yy * 3 + 2) * q, fill="#D6E4EE", width=max(1, q))
    elif kind == "tree":
        cl_tree(c, x, y, q, i)
    elif kind == "lake":
        c.create_oval(x - 14 * q, y - 1.5 * q, x + 14 * q, y + 1.5 * q, fill="#4F93C8", outline="")
        c.create_polygon(x - 2 * q, y - 0.6 * q, x + 3 * q, y - 0.6 * q, x + 2.4 * q, y + 0.4 * q, x - 1.4 * q, y + 0.4 * q,
                         fill="#FFFFFF", outline="")
        c.create_polygon(x + 0.4 * q, y - 0.8 * q, x + 0.4 * q, y - 7 * q, x + 3.4 * q, y - 1 * q, fill="#FFFFFF", outline="")
    elif kind == "reeds":
        for k in range(3):
            cl_reeds(c, x + (k - 1) * 3 * q, y, q * 0.8, i * 3 + k)
    elif kind == "lighthouse":
        h = 22 * q
        for k in range(5):
            ya, yb = y - h * k / 5, y - h * (k + 1) / 5
            wa, wb = 2.6 - 1.0 * k / 5, 2.6 - 1.0 * (k + 1) / 5
            c.create_polygon(x - wa * q, ya, x + wa * q, ya, x + wb * q, yb, x - wb * q, yb,
                             fill="#D7263D" if k % 2 == 0 else "#FFFFFF", outline="")
        c.create_rectangle(x - 1.8 * q, y - h - 3 * q, x + 1.8 * q, y - h, fill="#FFF3B0", outline="#3A3A3A")
        c.create_polygon(x - 2.2 * q, y - h - 3 * q, x + 2.2 * q, y - h - 3 * q, x, y - h - 5.5 * q, fill="#D7263D", outline="")
        if int(t * 1.2) % 2 == 0:
            c.create_polygon(x, y - h - 1.5 * q, x + 14 * q, y - h - 4 * q, x + 14 * q, y - h + 1 * q, fill="#FFF7C8", outline="")
    elif kind == "thatch":
        c.create_rectangle(x - 6 * q, y - 4.5 * q, x + 6 * q, y, fill="#FFFFFF", outline="")
        c.create_polygon(x - 7.5 * q, y - 4 * q, x + 7.5 * q, y - 4 * q, x + 3 * q, y - 10 * q, x - 3 * q, y - 10 * q,
                         fill="#8A7A52", outline="")
        c.create_rectangle(x - 3 * q, y - 3 * q, x - 1 * q, y - 1.2 * q, fill="#3D8BD4", outline="")
        c.create_rectangle(x + 1.5 * q, y - 3 * q, x + 3.5 * q, y - 1.2 * q, fill="#3D8BD4", outline="")
    elif kind == "dune":
        c.create_polygon(x - 14 * q, y, x - 6 * q, y - 5 * q, x + 2 * q, y - 6 * q, x + 14 * q, y, fill="#E8D9A8", outline="",
                         smooth=True)
        for k in range(5):
            cl_grass(c, x + (k - 2) * 4 * q, y - (3 if abs(k - 2) < 2 else 1) * q, q, i * 5 + k)
    elif kind == "sheep":
        for k in range(3):
            sx = x + (k - 1) * 5 * q
            c.create_oval(sx - 2 * q, y - 3 * q, sx + 2 * q, y - 0.8 * q, fill="#F2F0EA", outline="")
            c.create_oval(sx + 1.4 * q, y - 3.2 * q, sx + 2.8 * q, y - 1.8 * q, fill="#2B2B2B", outline="")
            for dx in (-1.2, 1.0):
                c.create_line(sx + dx * q, y - q, sx + dx * q, y, fill="#2B2B2B", width=max(1, 0.35 * q))
    elif kind == "juniper":
        for k in range(3):
            cl_juniper(c, x + (k - 1) * 4 * q, y, q * (0.8 + 0.4 * rnd(i, 470 + k)), i)
    elif kind == "timber":
        cl_house(c, x - 5 * q, y, q, 7, 6, "#F2E4C8", "#B04A35", timber=True)
        cl_house(c, x + 4 * q, y, q, 6, 5, "#F6EBD6", "#8C3A2A", timber=True)
    elif kind == "castle":
        c.create_polygon(x - 14 * q, y, x - 6 * q, y - 8 * q, x + 6 * q, y - 9 * q, x + 14 * q, y, fill="#5E8A4E", outline="",
                         smooth=True)
        c.create_rectangle(x - 5 * q, y - 14 * q, x + 5 * q, y - 8 * q, fill="#C9B59A", outline="")
        c.create_rectangle(x + 3 * q, y - 19 * q, x + 6 * q, y - 8 * q, fill="#C9B59A", outline="")
        c.create_polygon(x + 2.5 * q, y - 19 * q, x + 6.5 * q, y - 19 * q, x + 4.5 * q, y - 23 * q, fill="#5A6E7A", outline="")
        for k in range(5):
            c.create_rectangle(x - 5 * q + k * 2 * q, y - 15 * q, x - 4 * q + k * 2 * q, y - 14 * q, fill="#C9B59A", outline="")
    elif kind == "rocks":
        for k in range(3):
            rx, rh, rw = x + (k - 1) * 6 * q, (12 + 10 * rnd(i, 475 + k)) * q, (3 + 2 * rnd(i, 478 + k)) * q
            c.create_polygon(rx - rw, y, rx + rw, y, rx + rw * 0.8, y - rh, rx - rw * 0.7, y - rh, fill="#C9A27A", outline="")
            c.create_line(rx - rw * 0.2, y, rx - rw * 0.1, y - rh, fill="#A9825C", width=max(1, 0.5 * q))
            c.create_polygon(rx - 2 * q, y - rh, rx + 2 * q, y - rh, rx, y - rh - 4 * q, fill="#2F5E3A", outline="")
    elif kind == "steamer":
        c.create_rectangle(x - 18 * q, y - 0.5 * q, x + 18 * q, y + 1.5 * q, fill="#4F8FB0", outline="")
        c.create_polygon(x - 8 * q, y - 0.5 * q, x + 8 * q, y - 0.5 * q, x + 7 * q, y - 2.5 * q, x - 7 * q, y - 2.5 * q, fill="#FFFFFF",
                         outline="")
        c.create_rectangle(x - 5 * q, y - 4.5 * q, x + 5 * q, y - 2.5 * q, fill="#FFFFFF", outline="")
        c.create_rectangle(x - 0.6 * q, y - 8 * q, x + 0.6 * q, y - 4.5 * q, fill="#2B2B2B", outline="")
        c.create_oval(x + 2 * q, y - 4 * q, x + 5 * q, y - 0.8 * q, fill="#C9302C", outline="")
    elif kind == "vines":
        c.create_polygon(x - 16 * q, y, x - 6 * q, y - 9 * q, x + 8 * q, y - 11 * q, x + 16 * q, y, fill="#8CAA5E", outline="",
                         smooth=True)
        for k in range(6):
            yy = y - (1.2 + k * 1.4) * q
            span = 14 - k * 1.8
            c.create_line(x - span * q, yy, x + span * q * 0.9, yy - 0.6 * q, fill="#4E7A34", width=max(1, 0.7 * q),
                          dash=(max(1, int(q)), max(1, int(q * 0.6))))
    elif kind == "cows":
        for k in range(2):
            kx = x + (k - 0.5) * 7 * q
            c.create_rectangle(kx - 2.5 * q, y - 3.5 * q, kx + 2.5 * q, y - 1.2 * q, fill="#FFFFFF", outline="")
            c.create_oval(kx - 1.6 * q, y - 3.5 * q, kx + 0.2 * q, y - 2.2 * q, fill="#2B2B2B", outline="")
            c.create_rectangle(kx + 2.3 * q, y - 4 * q, kx + 3.8 * q, y - 2.4 * q, fill="#FFFFFF", outline="")
            for dx in (-2, -1, 1.4, 2.2):
                c.create_line(kx + dx * q, y - 1.2 * q, kx + dx * q, y, fill="#5A5A5A", width=max(1, 0.35 * q))
    elif kind == "onion":
        cl_church(c, x, y, q, onion=True)
        cl_house(c, x - 8 * q, y, q, 5, 4, "#F4EEE2", "#8C4A2A")
    elif kind == "farm":
        c.create_rectangle(x - 7 * q, y - 5 * q, x + 7 * q, y, fill="#F4EEE2", outline="")
        c.create_rectangle(x - 7 * q, y - 8 * q, x + 7 * q, y - 5 * q, fill="#9A6A3A", outline="")
        c.create_polygon(x - 9 * q, y - 8 * q, x + 9 * q, y - 8 * q, x, y - 12 * q, fill="#6E4A2E", outline="")
        for k in range(4):
            c.create_rectangle(x + (-5.5 + k * 3) * q, y - 7.5 * q, x + (-4 + k * 3) * q, y - 6.6 * q, fill="#E8483B", outline="")
    elif kind == "mill":
        c.create_polygon(x - 3 * q, y, x + 3 * q, y, x + 1.8 * q, y - 12 * q, x - 1.8 * q, y - 12 * q, fill="#6E4A3A", outline="")
        c.create_polygon(x - 2.2 * q, y - 12 * q, x + 2.2 * q, y - 12 * q, x, y - 15 * q, fill="#3A3A3A", outline="")
        a0 = t * 0.9 + i
        hx, hy = x, y - 12.5 * q
        for k in range(4):
            a = a0 + k * math.pi / 2
            ex, ey = hx + math.cos(a) * 10 * q, hy + math.sin(a) * 10 * q
            nx, ny = -math.sin(a) * 1.3 * q, math.cos(a) * 1.3 * q
            c.create_polygon(hx + math.cos(a) * 2 * q, hy + math.sin(a) * 2 * q, ex, ey, ex + nx, ey + ny,
                             hx + math.cos(a) * 2 * q + nx, hy + math.sin(a) * 2 * q + ny, fill="#F2EEE4", outline="#5A4A3A")
    elif kind == "punt":
        c.create_rectangle(x - 16 * q, y - 0.5 * q, x + 16 * q, y + 1.5 * q, fill="#4C8FB5", outline="")
        c.create_polygon(x - 8 * q, y - 0.5 * q, x + 8 * q, y - 0.5 * q, x + 9 * q, y - 1.6 * q, x - 9 * q, y - 1.6 * q, fill="#5A3A22",
                         outline="")
        for k in range(3):
            c.create_oval(x + (-5 + k * 3) * q, y - 4 * q, x + (-3.6 + k * 3) * q, y - 2.6 * q, fill=SKIN[k], outline="")
            c.create_rectangle(x + (-5.2 + k * 3) * q, y - 2.6 * q, x + (-3.4 + k * 3) * q, y - 1.6 * q, fill=SHIRT[k + 1], outline="")
        c.create_line(x + 6 * q, y - 6 * q, x + 9 * q, y + 1.5 * q, fill="#8A6A3A", width=max(1, 0.4 * q))
        c.create_oval(x + 5.3 * q, y - 6.6 * q, x + 6.7 * q, y - 5.2 * q, fill=SKIN[0], outline="")
    elif kind == "log":
        c.create_rectangle(x - 5 * q, y - 5 * q, x + 5 * q, y, fill="#8A5A34", outline="")
        c.create_polygon(x - 7 * q, y - 5 * q, x + 7 * q, y - 5 * q, x, y - 10 * q, fill="#7A6A4A", outline="")
        c.create_rectangle(x - 1 * q, y - 3.5 * q, x + 1.4 * q, y - 1.5 * q, fill="#2E5A7A", outline="")
    elif kind == "ship":
        c.create_polygon(x - 14 * q, y - 3 * q, x + 14 * q, y - 3 * q, x + 11 * q, y, x - 12 * q, y, fill="#F4F4F4", outline="")
        c.create_rectangle(x - 9 * q, y - 6 * q, x + 7 * q, y - 3 * q, fill="#FFFFFF", outline="")
        c.create_rectangle(x + 2 * q, y - 9 * q, x + 5 * q, y - 6 * q, fill="#C8102E", outline="")
        c.create_line(x - 12 * q, y - 1.5 * q, x + 12 * q, y - 1.5 * q, fill="#1F3A68", width=max(1, 0.8 * q))
    elif kind == "gulls":
        for k in range(3):
            gx, gy = x + (k - 1) * 6 * q, y - (14 + 5 * rnd(i, 480 + k)) * q + math.sin(t * 2 + k) * q
            wing = 2.5 * q * (0.8 + 0.4 * abs(math.sin(t * 6 + k + i)))
            c.create_line(gx - wing, gy - wing * 0.4, gx, gy, gx + wing, gy - wing * 0.4, fill="#F4F4F4", width=max(1, 0.5 * q),
                          smooth=True)


def draw_road_sign(c, app, x, y_ground, s, sign, H):
    """Schild am Straßenrand: blau (Entfernung), braun (Sehenswürdigkeit), weiß (Bundesland), Europa (Grenze)."""
    kind = sign[1]
    f = app.font(15, "bold")
    f2 = app.font(12, "bold")
    if kind == "blue":
        lines, fill, ink = [sign[2] + "  " + sign[3]], "#1D5FA8", "white"
    elif kind == "brown":
        lines, fill, ink = [sign[2]], "#7A4A28", "white"
    elif kind == "land":
        lines, fill, ink = ["Willkommen in", sign[2]], "#FFFFFF", "#2B2B2B"
    else:
        lines, fill, ink = [sign[2]], "#1D4FA8", "white"
    tw = max(f.measure(t) for t in lines) + 24 * s + (40 * s if kind == "border" else 0)
    th = 30 * s * len(lines) + 8 * s
    top = y_ground - 0.3 * H
    for dx in (-tw * 0.3, tw * 0.3):
        c.create_rectangle(x + dx - 2 * s, top + th, x + dx + 2 * s, y_ground, fill="#8E969E", outline="")
    round_rect(c, x - tw / 2, top, x + tw / 2, top + th, 6 * s, fill=fill, outline="white" if kind != "land" else "#2B2B2B",
               width=max(1, 2 * s))
    tx = x + (20 * s if kind == "border" else 0)
    for k, t in enumerate(lines):
        c.create_text(tx, top + 19 * s + k * 30 * s, text=t, font=f if k == len(lines) - 1 else f2, fill=ink)
    if kind == "border":
        ex, ey, er = x - tw / 2 + 24 * s, top + th / 2, 12 * s
        for k in range(12):
            a = 2 * math.pi * k / 12
            sx, sy = ex + math.cos(a) * er, ey + math.sin(a) * er
            c.create_oval(sx - 1.8 * s, sy - 1.8 * s, sx + 1.8 * s, sy + 1.8 * s, fill="#FFD617", outline="")


class CoachScreen(Screen):
    """Reisebus-Fahrt: am ZOB einsteigen (Gepäck mit Ö einladen), über die Autobahn durch wechselnde Landschaften,
    Pause an der Raststätte (P), Ankunft am Ziel – und zurück (R)."""

    def __init__(self, app, index, direction=0, lines_screen=None):
        super().__init__(app)
        self.kind = "reisebus"
        self.index = index
        self.lines_screen = lines_screen
        self.line = app.data["lines"]["reisebus"][index]
        self.dest = app.data["coach"]["targets"][index]
        self.home = app.data["coach"]["home"]
        self.direction = direction
        rng = random.Random(self.dest["code"])
        seats = [(-0.43 + k * 0.1, True) for k in range(9)] + [(-0.42, False), (-0.2, False), (0.15, False), (0.25, False)]
        self.faces = [(fx, deck, rng.choice(SKIN), rng.choice(HAIR)) for fx, deck in seats if rng.random() < 0.75]
        self.walkers = [random_look(rng) for _ in range(4)]
        self.weathers = {p["code"]: flight_weather(p, app.today) for p in (self.home, self.dest)}
        self.start_stop()

    def start_stop(self):
        self.phase = "stop"
        self.X = 0.0
        self.v = 0.0
        self.boost_until = 0.0
        self.last = time.monotonic()
        self.wheel = 0.0
        self.hold = None
        self.rest_at = None
        self.rest_spot = None      # wo die Raststätte steht (bleibt sichtbar, bis sie aus dem Bild ist)
        self.rest_t0 = None
        self.fact = 0
        self.passed = set()
        self.biome_now = None
        self.segs = coach_segments(self.dest, self.direction)
        self.signs = coach_signs(self.dest, self.home, self.direction)
        self.total = COACH_V * (14 + 3.5 * self.dest["hours"])
        self.say(f"Reisebus {self.target['to'] if self.direction == 0 else 'nach Berlin'}! Ö: Gepäck · ▼: Los", 4)

    # --- Zustand ---
    @property
    def origin(self):
        return self.home if self.direction == 0 else self.dest

    @property
    def target(self):
        return self.dest if self.direction == 0 else dict(self.home, to="nach Berlin", at="in Berlin")

    def say(self, text, seconds=2.5):
        self.message = (text, time.monotonic() + seconds)

    def progress(self):
        return max(0.0, min(1.0, self.X / self.total))

    def biome_mix(self, Xr):
        """[(Landschaft, Gewicht)] an der Stelle Xr der Strecke – an den Grenzen gehen zwei ineinander über."""
        f = max(0.0, min(1.0, Xr / self.total))
        tw = 0.7 / self.total
        for k, (key, a, b) in enumerate(self.segs):
            if f <= b or k == len(self.segs) - 1:
                if k + 1 < len(self.segs) and f > b - tw / 2:
                    w = (f - (b - tw / 2)) / tw
                    return [(key, 1 - w), (self.segs[k + 1][0], w)]
                if k > 0 and f < a + tw / 2:
                    w = ((a + tw / 2) - f) / tw
                    return [(key, 1 - w), (self.segs[k - 1][0], w)]
                return [(key, 1.0)]
        return [(self.segs[-1][0], 1.0)]

    def biome_pick(self, Xr, r):
        m = self.biome_mix(Xr)
        return m[1][0] if len(m) > 1 and r < m[1][1] else m[0][0]

    def biome_at_bus(self):
        m = self.biome_mix(self.X)
        return max(m, key=lambda e: e[1])[0]

    def wx_place(self):
        return self.origin if self.progress() < 0.5 else self.target

    @property
    def weather(self):
        return self.weathers.get(self.wx_place()["code"], "klar")

    def km_left(self):
        return self.dest["km"] * (1 - self.progress())

    # --- Bewegung ---
    def advance(self, dt):
        """Bus ein Stück weiterfahren lassen (Anfahren, Reisetempo, Bremsen vor der Raststätte und am Ziel)."""
        while dt > 0:
            step = min(dt, 0.05)
            dt -= step
            if self.phase in ("drive", "rest_in", "arrive"):
                if self.phase == "drive":
                    goal = COACH_V * (1.8 if time.monotonic() < self.boost_until else 1.0)
                    self.v = min(goal, self.v + COACH_A * step) if self.v < goal else max(goal, self.v - COACH_A * step)
                    brake = self.v * self.v / (2 * COACH_A)
                    if self.total - self.X <= brake:
                        self.phase = "arrive"
                        self.say(f"Gleich sind wir da – {self.target['at']}!", 3)
                else:
                    goal_x = self.total if self.phase == "arrive" else self.rest_at
                    self.v = math.sqrt(max(0.0, 2 * COACH_A * (goal_x - self.X)))
                    if goal_x - self.X < 0.002 or self.v < 0.01:
                        self.X, self.v = goal_x, 0.0
                        if self.phase == "arrive":
                            self.phase = "arrived"
                            self.fact = 0
                            self.say(f"Willkommen {self.target['at']}!", 4)
                            self.app.sound.speak(self.welcome_text())
                        else:
                            self.phase = "rest"
                            self.rest_t0 = time.monotonic()
                            self.say("Pause an der Raststätte! Beine vertreten, Eis essen … ▼: weiter", 4)
                            self.app.sound.speak("Pause an der Raststätte! Alle dürfen kurz aussteigen.")
                        return
                self.X += self.v * step
                self.wheel += self.v * step * 40

    def events(self):
        """Schilder und neue Landschaften ansagen, wenn der Bus daran vorbeikommt."""
        for sg in self.signs:
            sx = sg[0] * self.total
            if sg in self.passed or self.X < sx:
                continue
            self.passed.add(sg)
            if sg[1] == "border":
                text = f"Wir fahren über die Grenze – willkommen in {sg[3]}! Hier sagt man „{sg[4]}“."
                self.say(text, 4)
                self.app.sound.speak(text)
            elif sg[1] == "land":
                self.say(f"Willkommen in {sg[2]}!", 3)
            elif sg[1] == "brown":
                self.say(f"Braunes Schild: {sg[2]} – hier gibt es etwas Schönes zu sehen!", 3)
        b = self.biome_at_bus()
        if b != self.biome_now:
            if self.biome_now is not None and self.phase in ("drive", "arrive"):
                if b == "faehre":
                    self.say(BIOMES[b]["say"], 4)
                    self.app.sound.speak(BIOMES[b]["say"])
                elif self.biome_now == "faehre":
                    self.say("Der Bus rollt wieder von der Fähre an Land.", 3)
                else:
                    self.say(f"Die Landschaft ändert sich: {BIOMES[b]['name']}", 3)
            self.biome_now = b

    # --- Aktionen ---
    def go(self):
        app = self.app
        if self.hold:
            self.say("Erst die Gepäckklappe schließen: Taste Ö", 2)
        elif self.phase == "stop":
            self.phase = "drive"
            text = f"Alle eingestiegen? Anschnallen, bitte – es geht los {self.target['to']}!"
            self.say(text, 3)
            app.sound.speak(text)
        elif self.phase == "drive":
            self.boost_until = time.monotonic() + 2.5
            self.say("Schneller! (Aber nur auf der Autobahn …)", 1.5)
        elif self.phase == "rest":
            self.phase = "drive"
            self.rest_at = None
            self.say("Alle wieder an Bord? Weiter geht's!", 2.5)
        elif self.phase == "arrived":
            self.say("Zurück nach Berlin? Drücke R." if self.direction == 0 else f"Nochmal {self.dest['to']}? Drücke R.", 2.5)
        app.animate()

    def pause(self):
        """Taste P: an der nächsten Raststätte anhalten."""
        if self.phase == "drive" and self.total - self.X > 2.5:
            self.phase = "rest_in"
            self.rest_at = self.rest_spot = self.X + self.v * self.v / (2 * COACH_A) + 0.4
            self.say("Blinker rechts – wir fahren auf die Raststätte.", 3)
        elif self.phase == "rest":
            self.go()
        elif self.phase in ("stop", "arrived"):
            self.say("Eine Pause gibt es unterwegs – auf der Autobahn an der Raststätte.", 2.5)
        else:
            self.say("Jetzt nicht – wir sind gleich da!", 2)
        self.app.animate()

    def toggle_hold(self):
        """Taste Ö: Gepäckklappe auf, die Koffer werden ein- bzw. ausgeladen; nochmal Ö: Klappe zu."""
        now = time.monotonic()
        if self.phase not in ("stop", "arrived"):
            self.say("Die Gepäckklappe bleibt während der Fahrt zu!", 2)
        elif self.hold:
            h = self.hold
            if h["closing"] is None:
                if now < h["done"]:
                    self.say("Moment – gleich sind alle Koffer verstaut!", 1.5)
                else:
                    h["closing"] = now
                    self.say("Klappe zu!", 1.5)
        else:
            way = "in" if self.phase == "stop" else "out"
            self.hold = {"t0": now, "closing": None, "way": way, "done": now + HOLD_T + 0.45 * len(CASE_COLORS) + 0.8}
            self.say("Der Fahrer lädt die Koffer in den Gepäckraum." if way == "in" else
                     "Der Fahrer holt die Koffer aus dem Gepäckraum.", 3)
            self.app.sound.play(SOUND_DIR / "bus.wav")
        self.app.animate()

    def change_weather(self):
        place = self.wx_place()
        self.weathers[place["code"]] = random.choice([w for w in PHENOMENA if w != self.weather])
        self.say(f"Wetter: {WEATHER_NAMES[self.weather]}", 2.5)
        self.app.redraw()
        self.app.animate()

    def announce(self):
        """Taste V: Die Reiseleitung erzählt etwas."""
        tg, ph = self.target, self.phase
        if ph == "stop":
            text = (f"Herzlich willkommen im Reisebus {tg['to']}! Die Fahrt dauert etwa "
                    f"{coach_time_text(self.dest['hours'], True)}. Bitte anschnallen!")
            if self.direction == 0 and self.dest["country"] != "Deutschland":
                text += f" Wir fahren ins Ausland, nach {self.dest['country']}."
            show = f"{self.origin['name']} → {tg['name']} · ca. {coach_time_text(self.dest['hours'])}"
        elif ph in ("drive", "rest_in", "arrive"):
            b = BIOMES[self.biome_at_bus()]
            rest = self.km_left()
            facts = [b["say"], f"Noch etwa {int(round(rest / 10) * 10) if rest > 30 else int(round(rest))} Kilometer bis {tg['name']}."]
            if self.direction == 0:
                facts += self.dest["facts"]
            text = show = facts[self.fact % len(facts)]
            self.fact += 1
        elif ph == "rest":
            text = show = "Hier an der Raststätte gibt es Toiletten, Essen und Eis. Gleich geht es weiter!"
        else:
            facts = self.dest["facts"] if self.direction == 0 else self.home["facts"]
            text = show = facts[self.fact % len(facts)]
            self.fact += 1
        self.app.sound.speak(text)
        self.say(show, 4)
        self.app.animate()

    def welcome_text(self):
        if self.direction == 1:
            return "Willkommen zurück in Berlin am ZOB! Bitte das Gepäck nicht vergessen."
        tg = self.dest
        text = f"Willkommen {tg['at']}! {tg['hello']} {FLIGHT_WEATHER_HERE[self.weather]} {tg['facts'][0]}"
        return text.replace("  ", " ")

    def return_trip(self):
        if self.phase != "arrived":
            self.say("Erst ankommen – dann geht es zurück.", 2)
        elif self.hold:
            self.say("Erst die Gepäckklappe schließen: Taste Ö", 2.5)
        else:
            self.app.sound.stop()
            self.direction = 1 - self.direction
            self.start_stop()
            self.app.redraw()
        self.app.animate()

    def back(self):
        self.app.sound.stop()
        self.app.show(self.lines_screen or LinesScreen(self.app, "reisebus", self.index))

    def key(self, k, char):
        ch = (char or "").lower()
        if char in DOOR_KEYS or k == "odiaeresis":
            self.toggle_hold()
        elif k in KEYS_NEXT or k in KEYS_OK:
            self.go()
        elif k in KEYS_BACK:
            self.back()
        elif ch == "v":
            self.announce()
        elif ch == "r":
            self.return_trip()
        elif ch == "p":
            self.pause()
        elif ch == "g":
            self.change_weather()

    def tick(self):
        now = time.monotonic()
        dt, self.last = min(0.25, now - self.last), now
        self.advance(dt)
        self.events()
        h = self.hold
        if h and h["closing"] is not None and now - h["closing"] > HOLD_T:
            self.hold = None
        return True

    # --- Zeichnen ---
    def draw(self, c, w, h):
        app, s = self.app, self.app.s
        hh = HEADER_H * s
        panel_w = min(430 * s, w * 0.38)
        self.draw_scene(c, 0, hh, w - panel_w, h, w)
        color = self.line["color"]
        hh, left = header(app, c, w, color, self.back)
        bx = left + 30 * s
        bw = draw_badge(c, bx, hh / 2, self.dest["name"], color, "reisebus", 64 * s, app.font(30, "bold"), border=5 * s)
        tf = app.font(28, "bold")
        title = f"{self.origin['name']} → {self.target['name']}"
        c.create_text(bx + bw + 30 * s, hh / 2, text=fit_text(tf, title, w - (bx + bw + 60 * s)), anchor="w", font=tf,
                      fill=text_color_for(color))
        draw_weather_button(self, c, app, w - panel_w - 20 * s, hh + 18 * s)
        self.draw_panel(c, w, h, w - panel_w, hh)

    def lm_x(self, x1, W, at_end):
        """Bildlage des Wahrzeichens am Start bzw. Ziel (Mitte)."""
        base = 0.0 if not at_end else self.total
        return x1 + W * (BUS_X + LM_DX + (base - self.X) * LM_F)

    def draw_scene(self, c, x1, y1, x2, y2, full_x2):
        app, s = self.app, self.app.s
        W, H = x2 - x1, y2 - y1
        X, t_now = self.X, time.monotonic()
        bus_x = x1 + BUS_X * W
        here = self.biome_mix(X)
        weather = self.weather
        tint = WEATHER_TINT.get(weather)
        grey = {"regen": 0.35, "schnee": 0.15, "gewitter": 0.6}.get(weather, 0.0)

        def blend(key_fn, mixture):
            col = key_fn(BIOMES[mixture[0][0]])
            for k, wgt in mixture[1:]:
                col = mix(col, key_fn(BIOMES[k]), wgt)
            return col

        # Himmel
        sky = [blend(lambda b, i=i: b["sky"][i], here) for i in (0, 1)]
        if tint:
            sky = [mix(col, tint[0], tint[1]) for col in sky]
        hy = y1 + 0.5 * H
        bands = 8
        for i in range(bands):
            c.create_rectangle(x1, y1 + (hy - y1) * i / bands, full_x2, y1 + (hy - y1) * (i + 1) / bands + 1,
                               fill=mix(sky[0], sky[1], i / (bands - 1)), outline="")
        if not tint:
            if weather == "sonne":
                draw_sun(c, x1 + 0.84 * W, y1 + 0.13 * H, 34 * s, s)
            else:
                c.create_oval(x1 + 0.84 * W - 28 * s, y1 + 0.13 * H - 28 * s, x1 + 0.84 * W + 28 * s, y1 + 0.13 * H + 28 * s,
                              fill="#FFE27A", outline="")
        if weather == "regenbogen":
            draw_rainbow(c, s, x1, y1, x2, hy)
        if weather == "gewitter":
            draw_lightning(c, s, x1, y1, x2, hy, t_now)
        cl_top, cl_bottom = mix("#FFFFFF", "#8A919C", grey * 0.7), mix("#E2E9F0", "#59606C", grey)
        first = math.floor((X * 0.08 - 0.4) / 0.33)
        for i in range(first, first + int((full_x2 - x1) / W / 0.33) + 4):
            if rnd(i, 7) < 0.45:
                continue
            draw_cloud(c, x1 + (i * 0.33 - X * 0.08 + 0.02 * t_now) * W, y1 + (0.06 + 0.18 * rnd(i, 5)) * H,
                       (0.03 + 0.025 * rnd(i, 6)) * H, cl_top, cl_bottom)

        # Berge am Horizont: Streifen für Streifen, damit die Landschaften ineinander übergehen
        n = 64
        sw = (full_x2 - x1) / n
        prev = None
        for k in range(n + 1):
            xs = x1 + k * sw
            dx = (xs - bus_x) / W
            u = X * F_FAR + dx
            m = self.biome_mix(X + dx / F_FAR)
            hgt = sum(coach_far_h(BIOMES[key]["far"][0], u) * wgt for key, wgt in m)
            col = blend(lambda b: b["far"][1], m)
            snow = sum(wgt for key, wgt in m if BIOMES[key]["far"][0] == "alps")
            col = mix(col, sky[1], (0.35 - 0.2 * snow) + 0.3 * grey)
            sea = sum(wgt for key, wgt in m if BIOMES[key]["far"][0] == "sea")
            cur = (xs, hy - hgt * H, col, snow, hgt, sea)
            if prev:
                px, py, pcol, psnow, phgt, psea = prev
                if phgt > 0.002 or hgt > 0.002:
                    c.create_polygon(px, hy + 1, px, py, xs + 1, cur[1], xs + 1, hy + 1, fill=pcol, outline="")
                line = hy - 0.24 * H                                   # Schneegrenze: nur die Gipfel sind weiß
                if psnow > 0.5 and (py < line or cur[1] < line):
                    c.create_polygon(px, py, xs + 1, cur[1], xs + 1, max(cur[1], line), px, max(py, line),
                                     fill=mix("#FFFFFF", sky[1], 0.1), outline="")
                if psea > 0.5:
                    c.create_rectangle(px, hy - 1, xs + 1, hy + 0.03 * H, fill=mix("#3F8FC6", sky[1], 0.25), outline="")
            prev = cur

        # Boden: hinten (langsam) und vorn (schneller), in Feldern
        def ground(ya, yb, f, seg, palette_key, salt):
            first = math.floor((X * f + (x1 - bus_x) / W) / seg) - 1
            last = math.floor((X * f + (full_x2 - bus_x) / W) / seg) + 1
            for i in range(first, last + 1):
                u = (i + 0.5) * seg
                key = self.biome_pick(u / f, rnd(i, salt + 1))
                pal = BIOMES[key][palette_key]
                col = pal[int(rnd(i, salt) * len(pal))]
                sx1 = bus_x + (i * seg - X * f) * W
                if col in TULIP_COLORS:                           # Tulpenfeld: bunte Streifen im Grün
                    for r_ in range(5):
                        c.create_rectangle(sx1, ya + (yb - ya) * r_ / 5, sx1 + seg * W + 1, ya + (yb - ya) * (r_ + 1) / 5 + 1,
                                           fill=mix(col if r_ % 2 == 0 else "#7EC86A", "#7A828C", grey * 0.35), outline="")
                    continue
                col = mix(col, "#7A828C", grey * 0.35)
                c.create_rectangle(sx1, ya, sx1 + seg * W + 1, yb, fill=col, outline="")

        far_top = hy + (0.03 * H if sum(w for k, w in here if BIOMES[k]["far"][0] == "sea") > 0.5 else 0)
        ground(far_top, y1 + 0.585 * H, F_MID, 0.11, "band", 301)
        ground(y1 + 0.585 * H, y1 + 0.705 * H, F_NEAR, 0.17, "near", 311)

        # Wahrzeichen am Start und am Ziel
        lms = []
        for at_end, place in ((False, self.origin), (True, self.target)):
            lx = self.lm_x(x1, W, at_end)
            if -0.8 * W < lx - x1 < 1.9 * W:
                lms.append(lx)
                k = LM_K * H
                gy = y1 + 0.63 * H
                half = 0.75 * W
                c.create_rectangle(lx - half, y1 + 0.585 * H, lx + half, y1 + 0.705 * H, fill=place["ground"], outline="")
                c.create_rectangle(lx - half, gy - 0.02 * H, lx + half, y1 + 0.585 * H + 1, fill=place["far"], outline="")
                draw_shapes(c, place["scene"], lx, gy, k, clamp=(-half / k, half / k))

        def near_landmark(x):
            return any(abs(x - lx) < 0.8 * W for lx in lms)

        # Mittelgrund: Windräder, Dörfer, Wälder, Burgen …
        seg = 0.16
        first = math.floor((X * F_MID + (x1 - bus_x) / W) / seg) - 2
        last = math.floor((X * F_MID + (full_x2 - bus_x) / W) / seg) + 2
        for i in range(first, last + 1):
            u = i * seg + rnd(i, 321) * seg * 0.5
            key = self.biome_pick(u / F_MID, rnd(i, 322))
            opts = BIOMES[key]["mid"]
            if not opts or rnd(i, 323) < 0.25:
                continue
            ox = bus_x + (u - X * F_MID) * W
            if near_landmark(ox):
                continue
            mid_object(c, opts[int(rnd(i, 324) * len(opts))], ox, y1 + 0.585 * H, 0.0055 * H, i, t_now)

        # Straßenrand: Bäume und Büsche
        seg = 0.09
        first = math.floor((X * F_NEAR + (x1 - bus_x) / W) / seg) - 2
        last = math.floor((X * F_NEAR + (full_x2 - bus_x) / W) / seg) + 2
        for i in range(first, last + 1):
            u = i * seg + rnd(i, 331) * seg * 0.6
            key = self.biome_pick(u / F_NEAR, rnd(i, 332))
            opts = BIOMES[key]["side"]
            if not opts or rnd(i, 333) < 0.2:
                continue
            ox = bus_x + (u - X * F_NEAR) * W
            if near_landmark(ox) and rnd(i, 334) < 0.7:
                continue
            SIDE_DRAW[opts[int(rnd(i, 335) * len(opts))]](c, ox, y1 + (0.69 + 0.012 * rnd(i, 336)) * H, 0.0095 * H, i)

        # Autobahn – oder auf der Fähre das Autodeck mitten auf dem Meer
        ferry = sum(w for k, w in here if k == "faehre") > 0.5
        road_y = y1 + 0.925 * H
        L = min(0.5 * W, 1.0 * H)
        if ferry:
            for i in range(6):
                c.create_rectangle(x1, y1 + 0.705 * H + i * 0.05 * H, full_x2, y1 + 0.705 * H + (i + 1) * 0.05 * H + 1,
                                   fill=mix("#2F7FB8", "#1B4F7A", i / 5), outline="")
            for i in range(int(X / 0.15) - 1, int(X / 0.15) + int((full_x2 - x1) / W / 0.15) + 3):
                wx = bus_x + (i * 0.15 + rnd(i, 341) * 0.06 - X) * W
                yy = y1 + (0.72 + 0.2 * rnd(i, 342)) * H
                c.create_line(wx, yy, wx + 0.04 * W, yy, fill="#8FC3E6", width=max(1, 2 * s))
            # Aufbau der Fähre hinter dem Bus: Fensterreihe, Brücke, roter Schornstein; darunter das Autodeck
            sx1, sx2 = bus_x - 0.72 * L, bus_x + 0.7 * L
            c.create_rectangle(sx1 + 0.12 * L, road_y - 0.78 * L, sx1 + 0.24 * L, road_y - 0.6 * L, fill="#C8102E", outline="")
            c.create_rectangle(sx1 + 0.12 * L, road_y - 0.8 * L, sx1 + 0.24 * L, road_y - 0.76 * L, fill="#2B2B2B", outline="")
            c.create_rectangle(sx1 + 0.02 * L, road_y - 0.6 * L, bus_x + 0.2 * L, road_y - 0.36 * L, fill="#FFFFFF", outline="#C9CED6")
            c.create_rectangle(bus_x - 0.02 * L, road_y - 0.72 * L, bus_x + 0.2 * L, road_y - 0.6 * L, fill="#FFFFFF", outline="#C9CED6")
            c.create_rectangle(bus_x + 0.01 * L, road_y - 0.69 * L, bus_x + 0.19 * L, road_y - 0.64 * L, fill="#2E4656", outline="")
            for k in range(11):
                wx = sx1 + (0.06 + k * 0.075) * L
                c.create_rectangle(wx, road_y - 0.54 * L, wx + 0.045 * L, road_y - 0.48 * L, fill="#9FD8F2", outline="")
            c.create_rectangle(sx1, road_y - 0.36 * L, sx2, road_y, fill="#5A6068", outline="")
            c.create_rectangle(sx1, road_y - 0.36 * L, sx2, road_y - 0.34 * L, fill="#C9CED6", outline="")
            c.create_rectangle(sx1, road_y - 0.01 * L, sx2, road_y, fill="#3A3F45", outline="")
        else:
            side_col = blend(lambda b: b["near"][0], here)
            c.create_rectangle(x1, y1 + 0.705 * H, full_x2, y1 + 0.745 * H, fill="#6E7378", outline="")
            c.create_rectangle(x1, y1 + 0.745 * H, full_x2, y1 + 0.76 * H, fill=mix(side_col, "#7A828C", 0.4), outline="")
            c.create_rectangle(x1, y1 + 0.76 * H, full_x2, y1 + 0.94 * H, fill="#80858A", outline="")
            c.create_rectangle(x1, y1 + 0.94 * H, full_x2, y2, fill=mix(side_col, "#7A828C", grey * 0.35), outline="")
            c.create_line(x1, y1 + 0.935 * H, full_x2, y1 + 0.935 * H, fill="#F4F4F4", width=max(1, 3 * s))
            for lane_y, spd, dash in ((0.725, 1.0, 0.09), (0.8, 1.0, 0.12)):
                first = math.floor((X - (bus_x - x1) / W) / dash) - 1
                for i in range(first, first + int((full_x2 - x1) / W / dash) + 3):
                    dx1 = bus_x + (i * dash - X) * W
                    c.create_line(dx1, y1 + lane_y * H, dx1 + dash * 0.45 * W, y1 + lane_y * H, fill="#F4F4F4", width=max(1, 2 * s))
            # Leitplanke in der Mitte
            c.create_line(x1, y1 + 0.748 * H, full_x2, y1 + 0.748 * H, fill="#C9CED6", width=max(2, 4 * s))
            first = math.floor((X - (bus_x - x1) / W) / 0.05) - 1
            for i in range(first, first + int((full_x2 - x1) / W / 0.05) + 3):
                px = bus_x + (i * 0.05 - X) * W
                c.create_line(px, y1 + 0.746 * H, px, y1 + 0.762 * H, fill="#8E969E", width=max(1, 2 * s))
            # Gegenverkehr und Überholer (nicht im Stand)
            if self.phase in ("drive", "rest_in", "arrive"):
                vrel = self.v / COACH_V
                for i in range(6):
                    xx = ((i * 0.6 + rnd(i, 351) * 0.3 - X - t_now * 0.5) % 3.6) - 0.6
                    self.draw_car(c, x1 + xx * W, y1 + 0.742 * H, 0.055 * W, CASE_COLORS[i % 6], True, i)
                for i in range(2):
                    xx = ((i * 1.7 + rnd(i, 352) + t_now * 0.13 * (0.3 + vrel)) % 3.4) - 0.6
                    self.draw_car(c, x1 + xx * W, y1 + 0.79 * H, 0.075 * W, ("#5A6E8A", "#E8E4DC")[i], False, i + 7)
            # Bushaltestelle am Start und am Ziel: Bordstein und Bussteig
            for base, name in ((0.0, self.origin.get("stop", self.origin["name"])), (self.total, self.target["name"])):
                bx1 = bus_x + (base - 0.55 - X) * W
                bx2 = bus_x + (base + 0.75 - X) * W
                if bx2 < x1 or bx1 > full_x2:
                    continue
                c.create_rectangle(bx1, y1 + 0.94 * H, bx2, y2, fill="#C9CED2", outline="")
                c.create_rectangle(bx1, y1 + 0.94 * H, bx2, y1 + 0.955 * H, fill="#E6E8EA", outline="")
                px = bus_x + (base + 0.62 - X) * W
                c.create_line(px, y2 - 2 * s, px, y1 + 0.78 * H, fill="#6E7378", width=max(2, 4 * s))
                c.create_oval(px - 16 * s, y1 + 0.75 * H, px + 16 * s, y1 + 0.75 * H + 32 * s, fill="#F2D21B", outline="#2E7D32",
                              width=max(1, 3 * s))
                c.create_text(px, y1 + 0.75 * H + 16 * s, text="H", font=app.font(18, "bold"), fill="#2E7D32")
            # Leitpfosten vorn am Rand
            first = math.floor((X * 1.08 - (bus_x - x1) / W) / 0.25) - 1
            for i in range(first, first + int((full_x2 - x1) / W / 0.25) + 3):
                px = bus_x + (i * 0.25 - X * 1.08) * W
                if any(bus_x + (b - 0.55 - X) * W < px < bus_x + (b + 0.75 - X) * W for b in (0.0, self.total)):
                    continue
                c.create_rectangle(px - 3 * s, y1 + 0.955 * H, px + 3 * s, y1 + 0.99 * H, fill="#F4F4F4", outline="")
                c.create_rectangle(px - 3 * s, y1 + 0.962 * H, px + 3 * s, y1 + 0.97 * H, fill="#2B2B2B", outline="")

        # Schilder am Straßenrand
        for sg in self.signs:
            sx = bus_x + (sg[0] * self.total + 0.9 - X) * W
            if x1 - 0.3 * W < sx < full_x2 + 0.3 * W and not ferry:
                draw_road_sign(c, app, sx, y1 + 0.705 * H, s, sg, H)

        # Raststätte
        if self.rest_spot is not None and abs(self.rest_spot - X) < 2.0:
            rx = bus_x + (self.rest_spot - X) * W + 0.25 * W
            gy = y1 + 0.705 * H
            c.create_rectangle(rx - 0.2 * W, gy - 0.12 * H, rx + 0.12 * W, gy, fill="#E8E2D4", outline="")
            c.create_rectangle(rx - 0.21 * W, gy - 0.13 * H, rx + 0.13 * W, gy - 0.115 * H, fill="#1D5FA8", outline="")
            c.create_rectangle(rx - 0.18 * W, gy - 0.1 * H, rx + 0.1 * W, gy - 0.04 * H, fill="#9FD8F2", outline="")
            c.create_rectangle(rx + 0.15 * W, gy - 0.14 * H, rx + 0.42 * W, gy - 0.125 * H, fill="#F4F4F4", outline="")
            for px in (rx + 0.17 * W, rx + 0.4 * W):
                c.create_rectangle(px - 2 * s, gy - 0.125 * H, px + 2 * s, gy, fill="#A8AEB5", outline="")
            for px in (rx + 0.24 * W, rx + 0.33 * W):
                c.create_rectangle(px - 7 * s, gy - 0.05 * H, px + 7 * s, gy, fill="#E8483B", outline="")
            round_rect(c, rx - 0.08 * W, gy - 0.26 * H, rx + 0.08 * W, gy - 0.16 * H, 6 * s, fill="#1D5FA8", outline="white",
                       width=max(1, 2 * s))
            c.create_text(rx, gy - 0.21 * H, text="Raststätte", font=app.font(15, "bold"), fill="white")
            c.create_line(rx, gy - 0.16 * H, rx, gy - 0.13 * H, fill="#8E969E", width=max(2, 3 * s))

        # Der Reisebus
        bob = math.sin(t_now * 9) * 0.8 * s * min(1.0, self.v / COACH_V) if not ferry else math.sin(t_now * 1.3) * 2 * s
        hold_open = 0.0
        if self.hold:
            hh = self.hold
            hold_open = min(1.0, (t_now - hh["t0"]) / HOLD_T)
            if hh["closing"] is not None:
                hold_open = max(0.0, 1 - (t_now - hh["closing"]) / HOLD_T)
        dest_text = self.target["name"]
        draw_coach(c, bus_x, road_y + bob, L, MODE["reisebus"][3][1], "#FF8F00", self.wheel, hold_open, self.faces,
                   dest_text, app.font(max(7, L / s * 0.022), "bold"))
        self.geo = (bus_x, road_y, L)
        if ferry:
            # Rumpf vor dem Bus mit Bug nach rechts, davor Wasser mit Wellen
            sx1, sx2 = bus_x - 0.72 * L, bus_x + 0.7 * L
            wl = road_y + 0.07 * L
            c.create_polygon(sx1, road_y - 0.05 * L, sx2, road_y - 0.05 * L, sx2 + 0.14 * L, road_y - 0.36 * L, sx2 + 0.2 * L,
                             road_y - 0.36 * L, sx2 + 0.08 * L, wl, sx1 + 0.03 * L, wl, fill="#F4F4F4", outline="#C9CED6")
            c.create_polygon(sx1, road_y - 0.005 * L, sx2 + 0.1 * L, road_y - 0.005 * L, sx2 + 0.095 * L, road_y + 0.02 * L,
                             sx1 + 0.01 * L, road_y + 0.02 * L, fill="#1F3A68", outline="")
            c.create_rectangle(x1, wl, full_x2, y2, fill="#2A74AA", outline="")
            for i in range(int(X / 0.11) - 1, int(X / 0.11) + int((full_x2 - x1) / W / 0.11) + 3):
                wx = bus_x + (i * 0.11 + rnd(i, 343) * 0.05 - X) * W
                c.create_line(wx, wl + 3 * s, wx + 0.05 * W, wl + 3 * s, fill="#CFE8F6", width=max(1, 3 * s))
        if self.hold:
            self.draw_luggage(c, bus_x, road_y, L, y1, H, t_now)
        if self.phase == "rest" and self.rest_t0:
            self.draw_break(c, bus_x, road_y, L, y1, H, t_now - self.rest_t0)
        if weather in PRECIPITATION:
            draw_precipitation(c, s, weather, x1, y1, full_x2, y2, self.v / COACH_V, t_now)

        # Anzeige oben links
        if self.phase in ("drive", "rest_in", "arrive"):
            kmh = int(round(100 * self.v / COACH_V))
            rest = self.km_left()
            text = f"{kmh} km/h  ·  noch {int(round(rest))} km  ·  {BIOMES[self.biome_at_bus()]['name']}"
            f = app.font(17, "bold")
            tw = f.measure(text) + 30 * s
            round_rect(c, x1 + 20 * s, y1 + 18 * s, x1 + 20 * s + tw, y1 + 58 * s, 20 * s, fill="#1E2A38", outline="")
            c.create_text(x1 + 20 * s + tw / 2, y1 + 38 * s, text=text, font=f, fill=LED)

    def draw_car(self, c, x, y, length, color, left, i):
        """Kleines Auto (Gegenverkehr fährt nach links); y = Straße."""
        m = -1 if left else 1
        h = 0.32 * length
        truck = rnd(i, 360) < 0.25
        if truck:
            tx1, tx2 = (x - 0.5 * length, x + 0.28 * length) if m > 0 else (x - 0.28 * length, x + 0.5 * length)
            cx1, cx2 = (x + 0.3 * length, x + 0.5 * length) if m > 0 else (x - 0.5 * length, x - 0.3 * length)
            c.create_rectangle(tx1, y - 0.55 * length, tx2, y - 0.1 * length, fill="#E6E8EA", outline="#9AA3AB")
            c.create_rectangle(cx1, y - 0.4 * length, cx2, y - 0.1 * length, fill=color, outline="")
        else:
            c.create_polygon(x - 0.5 * length, y - 0.1 * length, x - 0.5 * length, y - h * 0.6, x - 0.2 * m * length, y - h,
                             x + 0.2 * m * length, y - h, x + 0.5 * length, y - h * 0.55, x + 0.5 * length, y - 0.1 * length,
                             fill=color, outline="")
            c.create_polygon(x - 0.14 * m * length, y - h * 0.92, x + 0.16 * m * length, y - h * 0.92, x + 0.26 * m * length,
                             y - h * 0.6, x - 0.24 * m * length, y - h * 0.6, fill="#CFE3F2", outline="")
        for wx in (-0.3, 0.3):
            c.create_oval(x + wx * length - 0.08 * length, y - 0.17 * length, x + wx * length + 0.08 * length, y - 0.01 * length,
                          fill="#2B2B2B", outline="")

    def draw_luggage(self, c, bus_x, road_y, L, y1, H, t_now):
        """Koffer wandern zwischen Bussteig und Gepäckraum; der Fahrer hilft."""
        h = self.hold
        t = t_now - h["t0"] - HOLD_T
        closing = h["closing"] is not None
        side_y = y1 + 0.985 * H
        u = 0.2 * H
        draw_person(c, bus_x + 0.33 * L, side_y, u, {"skin": "#E0AC85", "hair": "#5A3A22", "shirt": "#1F3A68", "pants": "#2F3E5C",
                                                      "size": 1.0, "hat": True}, "stand")
        for k, col in enumerate(CASE_COLORS):
            sx, sy = bus_x + (-0.32 + k * 0.085) * L, side_y
            hx, hy = bus_x + (-0.17 + k * 0.07) * L, road_y - 0.06 * L
            f = 0.0 if t < 0 else max(0.0, min(1.0, (t - k * 0.45) / 0.6))
            if h["way"] == "out":
                f = 1 - f
            if closing or h["way"] == "in" and f >= 1:
                continue
            x = sx + (hx - sx) * f
            y = sy + (hy - sy) * f - math.sin(math.pi * f) * 0.08 * L
            cw, ch = 0.055 * L, 0.07 * L
            round_rect(c, x - cw / 2, y - ch, x + cw / 2, y, 0.01 * L, fill=col, outline=darker(col, 0.6))
            c.create_line(x - cw * 0.2, y - ch, x - cw * 0.2, y - ch - 0.015 * L, x + cw * 0.2, y - ch - 0.015 * L, x + cw * 0.2, y - ch,
                          fill="#3A3A3A", width=max(1, L / 250))

    def draw_break(self, c, bus_x, road_y, L, y1, H, t):
        """Pause an der Raststätte: ein paar Fahrgäste steigen aus und vertreten sich die Beine."""
        side_y = y1 + 0.99 * H
        door_x = bus_x + 0.375 * L
        for k, look in enumerate(self.walkers):
            tk = t - 0.8 - k * 0.6
            if tk < 0:
                continue
            goal = bus_x + (-0.35 + k * 0.22) * L + (0.5 * L if k >= 2 else 0)
            f = min(1.0, tk / 1.4)
            x = door_x + (goal - door_x) * f
            pose = "walk" if f < 1 else "stand"
            draw_person(c, x, side_y - (1 - f) * 0.06 * L, 0.2 * H, look, pose, tk * 8)
            if f >= 1 and k % 2 == 0:
                ix, iy = x + 0.15 * 0.2 * H * look["size"], side_y - 0.3 * 0.2 * H * look["size"]
                c.create_polygon(ix - 4 * self.app.s, iy, ix + 4 * self.app.s, iy, ix, iy + 11 * self.app.s, fill="#D9A85A", outline="")
                c.create_oval(ix - 5 * self.app.s, iy - 8 * self.app.s, ix + 5 * self.app.s, iy + 2 * self.app.s,
                              fill=("#F07FA8", "#FFF3C4")[k // 2 % 2], outline="")

    def draw_panel(self, c, w, h, px1, top):
        app, s = self.app, self.app.s
        px2 = w - 24 * s
        py = top + 24 * s
        pw = px2 - px1 - 48 * s
        round_rect(c, px1 + 5 * s, py + 7 * s, px2 + 5 * s, h - 24 * s + 7 * s, 26 * s, fill=SHADOW, outline="")
        round_rect(c, px1, py, px2, h - 24 * s, 26 * s, fill=PANEL, outline="")
        ix = px1 + 24 * s
        label_font, big_font, mid_font = app.font(14, "bold"), app.font(26, "bold"), app.font(17, "bold")
        # Karte mit der Strecke
        if not hasattr(app, "sea_map"):
            app.sea_map = SeaMap(app.data["flights"]["land"])
        route = [tuple(p) for p in self.dest["route"]]
        if self.direction == 1:
            route = route[::-1]
        map_h = min(pw * 0.6, (h - top) * 0.25)
        mx1, my1, mx2, my2 = ix - 8 * s, py + 16 * s, ix + pw + 8 * s, py + 16 * s + map_h
        ports = [(self.origin["lat"], self.origin["lon"], self.origin["name"]), (self.target["lat"], self.target["lon"], self.target["name"])]
        app.sea_map.draw(c, [route], mx1, my1, mx2, my2, s, 0, self.progress(), ports, app.font(11, "bold"),
                         marker=lambda c, x, y, flip: draw_coach(c, x, y + 5 * s, 34 * s, MODE["reisebus"][3][1], flip=flip),
                         pad_min=0.9)
        y = my2 + 24 * s
        tg = self.target
        c.create_text(ix, y, text="REISEBUS", anchor="w", font=label_font, fill="#F7D117")
        c.create_text(ix + pw, y, text=f"{self.origin['name']} → {tg['name']}", anchor="e", font=app.font(14), fill="#B8C4D0")
        y += 22 * s
        c.create_text(ix, y, text=fit_text(big_font, tg["name"], pw), anchor="nw", font=big_font, fill="white")
        y += big_font.metrics("linespace")
        sub = f"{self.dest['country']} · {self.dest['region']}" if self.direction == 0 else "Deutschland · Zentraler Omnibusbahnhof"
        c.create_text(ix, y, text=fit_text(mid_font, sub, pw), anchor="nw", font=mid_font, fill="#CFE8FF")
        y += mid_font.metrics("linespace")
        c.create_text(ix, y, text=fit_text(mid_font, f"{self.dest['km']} km · Fahrt ca. {coach_time_text(self.dest['hours'])}", pw),
                      anchor="nw", font=mid_font, fill="#9FE3B0")
        y += mid_font.metrics("linespace") + 8 * s
        # Streifen mit allen Landschaften der Strecke, der Bus darauf
        bar_h = 16 * s
        for key, a, b in self.segs:
            col = BIOMES[key]["near"][0] if key not in ("kueste", "faehre") else BIOMES[key]["band"][0]
            c.create_rectangle(ix + pw * a, y, ix + pw * b, y + bar_h, fill=col, outline="")
        for sg in self.signs:
            if sg[1] == "border":
                c.create_line(ix + pw * sg[0], y - 3 * s, ix + pw * sg[0], y + bar_h + 3 * s, fill="#1D4FA8", width=max(2, 3 * s))
        bxp = ix + pw * self.progress()
        c.create_polygon(bxp - 7 * s, y - 8 * s, bxp + 7 * s, y - 8 * s, bxp, y + 2 * s, fill="#FFFFFF", outline="")
        y += bar_h + 6 * s
        c.create_text(ix, y, text=fit_text(app.font(14, "bold"), "Landschaft: " + BIOMES[self.biome_at_bus()]["name"], pw), anchor="nw",
                      font=app.font(14, "bold"), fill="#F2C38B")
        y += 20 * s
        still = self.phase in ("stop", "arrived")
        buttons = [("▶▶" if self.phase == "drive" else "▼", self.go, self.phase in ("stop", "drive", "rest"), "#F7D117", PANEL, 30),
                   ("Ansage", self.announce, True, "#3D8BD4", "white", 17),
                   ("P", self.pause, self.phase in ("drive", "rest"), "#1D5FA8", "white", 30),
                   ("Ö", self.toggle_hold, still, "#2BA59B", "white", 30),
                   ("R", self.return_trip, self.phase == "arrived", "#8E6BBF", "white", 30)]
        bgap = 10 * s
        bsize = min(84 * s, (pw - (len(buttons) - 1) * bgap) / len(buttons))
        by2 = h - 50 * s
        btn_y = by2 - bsize - 76 * s
        bx1 = (px1 + px2) / 2 - (len(buttons) * bsize + (len(buttons) - 1) * bgap) / 2
        for sym, cb, enabled, bg, fg, size in buttons:
            round_rect(c, bx1, btn_y, bx1 + bsize, btn_y + bsize, 20 * s, fill=bg if enabled else "#3A4A5C", outline="")
            fs = size if bsize > 70 * s else size * 0.8
            c.create_text(bx1 + bsize / 2, btn_y + bsize / 2, text=sym, font=app.font(fs, "bold"), fill=fg if enabled else "#5A6A7C")
            if enabled:
                app.hit(bx1, btn_y, bx1 + bsize, btn_y + bsize, cb)
            bx1 += bsize + bgap
        if self.phase == "stop":
            label, cb = "▶  Losfahren", self.go
        elif self.phase == "rest":
            label, cb = "▶  Weiterfahren", self.go
        elif self.phase == "arrived":
            label, cb = ("⟲  Zurück nach Berlin" if self.direction == 0 else f"▶  Nochmal {self.dest['to']}"), self.return_trip
        else:
            label, cb = "Gute Fahrt!", None
        rbw, rbh = px2 - px1 - 48 * s, 56 * s
        rby = by2 - rbh
        round_rect(c, ix, rby, ix + rbw, rby + rbh, 28 * s, fill="white" if cb else "#3A4A5C", outline="")
        bf = app.font(20, "bold")
        c.create_text(ix + rbw / 2, rby + rbh / 2, text=fit_text(bf, label, rbw - 20 * s), font=bf, fill=PANEL if cb else "#8A9AAC")
        if cb:
            app.hit(ix, rby, ix + rbw, rby + rbh, cb)
        text, until = self.message
        if not (text and time.monotonic() < until):
            text = {"stop": "Ö: Gepäck einladen · ▼: Los",
                    "drive": "Autobahn – ▼ schneller · P: Raststätte · V: Reiseleitung",
                    "rest_in": "Wir fahren auf die Raststätte …",
                    "rest": "Pause! ▼ oder P: weiterfahren",
                    "arrive": "Gleich da …",
                    "arrived": f"Willkommen {tg['at']}! Ö: Gepäck · V: Wissenswertes · R: Rückfahrt"}[self.phase]
            if self.hold:
                text = "Ö: Gepäckklappe schließen"
        box_y1, box_y2 = y + 14 * s, btn_y - 14 * s
        if box_y2 - box_y1 >= 40 * s:
            round_rect(c, ix, box_y1, ix + pw, box_y2, 14 * s, fill="#11181F", outline="#3A4A5C", width=2 * s)
            mf = app.font(22 if box_y2 - box_y1 > 70 * s else 19, "bold")
            lh = mf.metrics("linespace")
            lines = wrap_text(mf, text, pw - 24 * s, max(2, int((box_y2 - box_y1) / lh)))
            lines = lines[:max(1, int((box_y2 - box_y1 - 8 * s) / lh))]
            ty = (box_y1 + box_y2) / 2 - lh * (len(lines) - 1) / 2
            for ln in lines:
                c.create_text((px1 + px2) / 2, ty, text=ln, font=mf, fill="#FFB000")
                ty += lh


# --------------------------------------------------------------------------
# Kreuzfahrt ab Hamburg, Kiel oder Warnemünde
# --------------------------------------------------------------------------

CRUISES_FILE = BASE / "data" / "cruises.json"
LEAVE_T = 5.0           # Sekunden zum Ablegen (das Schiff fährt an, der Hafen gleitet aus dem Bild)
ARRIVE_T = 6.0          # Sekunden zum Einlaufen und Anlegen
SAIL_V = 0.6            # Tempo auf See (Fensterbreiten pro Sekunde)
ARRIVE_X = SAIL_V * ARRIVE_T / 2
SHIP_X = 0.3            # hier liegt das Schiff im Bild (Anteil der Breite)
SEA_Y = 0.6             # Horizont bzw. Uferlinie (Anteil der Höhe)
WL_Y = 0.84             # Wasserlinie des Schiffs
LAND_W = 0.95           # so weit reicht das Ufer links und rechts vom Wahrzeichen (Fensterbreiten)
SHIP_COLORS = ("#FFFFFF", "#1F3A68")


def add_cruises(data):
    """Kreuzfahrten aus ``data/cruises.json`` als Linien eintragen (Häfen als Haltestellen).

    Ein Hafen mit Bahnhof (Hamburg: Hamburg-Altona) bekommt dessen Schlüssel – so kann man dort
    zwischen ICE und Schiff umsteigen."""
    if "schiff" in data["lines"]:
        return
    try:
        cruises = json.loads(CRUISES_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cruises = {"ports": {}, "cruises": []}
    data["cruises"] = cruises
    stations = data["stations"]
    by_name = {n: k for k, n in stations.items()}
    keys = {}
    for code, port in cruises["ports"].items():
        key = by_name.get(port.get("station"))
        if not key:
            key = "PORT:" + code
            stations[key] = port["name"]
        keys[code] = key
    data["port_keys"] = keys
    data["lines"]["schiff"] = [{"name": cr["name"], "color": cr["color"],
                                "directions": [[keys[p] for p in cr["ports"]], [keys[p] for p in cr["ports"][::-1]]]}
                               for cr in cruises["cruises"]]


def days_text(hours, spoken=False):
    """Fahrzeit auf See: „5 Std.“ oder „3 Tage 4 Std.“."""
    h = int(round(hours))
    d, h = divmod(h, 24)
    if not d:
        return f"{h} Stunde" + ("" if h == 1 else "n") if spoken else f"{h} Std."
    day = ("Tag" if d == 1 else "Tage")
    if not h:
        return f"{d} {day}"
    return f"{d} {day} und {h} Stunden" if spoken else f"{d} {day} {h} Std."


def draw_cruise_ship(c, cx, wy, length, funnel=SHIP_COLORS[1], night=0.0, flip=False, tilt=0.0):
    """Kreuzfahrtschiff von der Seite, Bug rechts (``flip``: links); ``wy`` = Wasserlinie.
    ``tilt``: Neigung im Seegang (Bogenmaß, positiv = Bug hoch)."""
    mx = -1 if flip else 1
    ca, sa = math.cos(tilt), math.sin(tilt)

    def T(pts):
        out = []
        for x, y in pts:
            x, y = x * ca + y * sa, -x * sa + y * ca
            out += [cx + mx * x * length, wy + y * length]
        return out

    def poly(pts, fill, outline=""):
        c.create_polygon(T(pts), fill=fill, outline=outline, width=max(1, length / 260))

    lit = night > 0.35
    win = "#FFE08A" if lit else "#2B3A4A"
    # Flagge am Heck
    c.create_line(T([(-0.485, -0.1), (-0.485, -0.16)]), fill="#5A5A5A", width=max(1, length / 300))
    for k, col in enumerate(("#1E1E1E", "#DD0000", "#FFCE00")):
        poly([(-0.485, -0.16 + k * 0.01), (-0.445, -0.16 + k * 0.01), (-0.445, -0.15 + k * 0.01),
              (-0.485, -0.15 + k * 0.01)], col)
    # Schornstein, Mast und Wasserrutsche auf dem Oberdeck
    poly([(-0.31, -0.24), (-0.19, -0.24), (-0.21, -0.32), (-0.32, -0.32)], funnel)
    poly([(-0.32, -0.32), (-0.21, -0.32), (-0.212, -0.31), (-0.318, -0.31)], "#1E1E1E")
    c.create_line(T([(0.2, -0.24), (0.2, -0.31)]), fill="#7A808A", width=max(1, length / 260))
    c.create_line(T([(0.17, -0.29), (0.23, -0.29)]), fill="#7A808A", width=max(1, length / 300))
    slide = [(-0.12 + 0.05 * math.cos(a / 8 * 2 * math.pi) + a * 0.012, -0.275 + 0.025 * math.sin(a / 8 * 2 * math.pi))
             for a in range(17)]
    c.create_line(T(slide), fill="#F2C230", width=max(2, length / 110), smooth=True)
    c.create_line(T([(-0.12, -0.24), (-0.12, -0.3)]), fill="#7A808A", width=max(1, length / 260))
    # Decks: jedes etwas kürzer, vorn schräg
    decks = [(-0.47, 0.41, -0.1, -0.14), (-0.45, 0.37, -0.14, -0.175), (-0.42, 0.33, -0.175, -0.21),
             (-0.36, 0.27, -0.21, -0.24)]
    for i, (a, b, yb, yt) in enumerate(decks):
        poly([(a, yb), (b + 0.03, yb), (b, yt), (a, yt)], "#F7F8FA", "#C9CED6")
        poly([(a + 0.01, yb - 0.012), (b + 0.012, yb - 0.012), (b + 0.006, yt + 0.01), (a + 0.01, yt + 0.01)],
             "#5E7A93" if not lit else "#6B5A3A")
        n = int((b - a) / 0.022)
        for k in range(n):
            x = a + 0.016 + k * 0.022
            if lit and rnd(k, 140 + i) < 0.25:
                continue
            poly([(x, yb - 0.01), (x + 0.012, yb - 0.01), (x + 0.012, yt + 0.012), (x, yt + 0.012)], win)
    poly([(0.19, -0.237), (0.27, -0.237), (0.275, -0.226), (0.19, -0.226)], "#2B3440")    # Brücke
    # Rettungsboote
    for k in range(9):
        x = -0.38 + k * 0.085
        poly(round_rect_points(x, -0.136, x + 0.06, -0.114, 0.008), "#F28C28", "#C96A12")
    # Rumpf mit Bullaugen, Zierstreifen und dunklem Unterwasserschiff
    poly([(-0.5, -0.1), (0.46, -0.1), (0.53, -0.13), (0.47, 0.03), (-0.46, 0.03), (-0.5, -0.03)], "#FFFFFF", "#9AA4AD")
    poly([(-0.5, -0.032), (0.495, -0.032), (0.492, -0.02), (-0.499, -0.02)], funnel)
    poly([(-0.497, -0.004), (0.485, -0.004), (0.47, 0.03), (-0.46, 0.03)], "#1F3A68")
    for k in range(27):
        x = -0.44 + k * 0.034
        poly(circle_points(x, -0.065, 0.0075, 8), win)
    poly(circle_points(0.48, -0.075, 0.012, 10), "#3A3A3A")                                # Anker


def draw_anchor(c, cx, cy, r, color, width):
    """Anker für das Schild der Kreuzfahrt."""
    c.create_oval(cx - 0.13 * r, cy - 0.68 * r, cx + 0.13 * r, cy - 0.42 * r, outline=color, width=width)
    c.create_line(cx, cy - 0.42 * r, cx, cy + 0.6 * r, fill=color, width=width)
    c.create_line(cx - 0.3 * r, cy - 0.26 * r, cx + 0.3 * r, cy - 0.26 * r, fill=color, width=width, capstyle="round")
    arc = [(cx + 0.55 * r * math.cos(math.radians(a)), cy + 0.05 * r + 0.55 * r * math.sin(math.radians(a)))
           for a in range(10, 171, 10)]
    c.create_line([v for p in arc for v in p], fill=color, width=width, smooth=True)
    for sx in (-1, 1):
        ex, ey = cx + sx * 0.55 * r * math.cos(math.radians(10)), cy + 0.05 * r + 0.55 * r * math.sin(math.radians(10))
        c.create_polygon(ex - 0.12 * r, ey + 0.02 * r, ex + 0.12 * r, ey + 0.02 * r, ex + sx * 0.05 * r, ey - 0.2 * r,
                         fill=color, outline="")


def draw_dolphin(c, x, y, size, phase, color="#6E8496"):
    """Springender Delfin: Körper als Bogen, ``phase`` 0…1 durch den Sprung."""
    pts_top, pts_bot = [], []
    for k in range(11):
        u = k / 10
        a = math.pi * (0.15 + 0.7 * u)
        px = x + (u - 0.5) * size
        py = y - math.sin(a) * size * 0.35 * math.sin(math.pi * phase) - size * 0.05
        th = size * 0.07 * math.sin(math.pi * u) + size * 0.01
        pts_top.append((px, py - th))
        pts_bot.append((px, py + th))
    c.create_polygon([v for p in pts_top + pts_bot[::-1] for v in p], fill=color, outline="", smooth=True)
    hx, hy = pts_top[5]
    c.create_polygon(hx - size * 0.04, hy + size * 0.02, hx + size * 0.04, hy + size * 0.02, hx - size * 0.02,
                     hy - size * 0.1, fill=color, outline="")                                  # Rückenflosse
    tx, ty = pts_top[0]
    c.create_polygon(tx, ty, tx - size * 0.08, ty - size * 0.05, tx - size * 0.06, ty + size * 0.06, fill=color,
                     outline="")                                                               # Schwanzflosse


class SeaMap:
    """Karte mit der ganzen Seeroute einer Kreuzfahrt (Landflächen wie bei den Flügen)."""

    def __init__(self, land):
        self.land = [[(r[i], r[i + 1]) for i in range(0, len(r), 2)] for r in land]
        self.cache = {}

    def draw(self, c, legs, x1, y1, x2, y2, s, leg, frac, ports, font, marker=None, pad_min=2.5):
        """``marker(c, x, y, flip)`` zeichnet das Fahrzeug (sonst ein Kreuzfahrtschiff)."""
        pts = [p for lg in legs for p in lg]
        lats = [p[0] for p in pts]
        lons = [p[1] for p in pts]
        pad = max(pad_min, 0.15 * max(max(lats) - min(lats), max(lons) - min(lons)))
        la1, la2, lo1, lo2 = min(lats) - pad, max(lats) + pad, min(lons) - pad, max(lons) + pad
        cos_m = math.cos(math.radians((la1 + la2) / 2))
        scale = min((x2 - x1) / ((lo2 - lo1) * cos_m), (y2 - y1) / (la2 - la1))
        lat_c, lon_c = (la1 + la2) / 2, (lo1 + lo2) / 2
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2

        def proj(lat, lon):
            return cx + (lon - lon_c) * cos_m * scale, cy - (lat - lat_c) * scale
        key = (tuple(pts[:2]), len(pts), round(x1), round(y1), round(x2), round(y2), pad)
        if key not in self.cache:
            polys = []
            for ring in self.land:
                p = clip_polygon([proj(lat, lon) for lon, lat in ring], x1, y1, x2, y2)
                if len(p) >= 3:
                    polys.append([v for q in p for v in q])
            self.cache = {key: polys}
        c.create_rectangle(x1, y1, x2, y2, fill="#AFD7EE", outline="")
        for poly in self.cache[key]:
            c.create_polygon(poly, fill="#F1E9D2", outline="#D2C6A5", width=1)
        for k, lg in enumerate(legs):                             # gefahrene Abschnitte durchgezogen, sonst Punkte
            xy = [proj(*p) for p in lg]
            if k < leg or (k == leg and frac >= 1):
                c.create_line([v for p in xy for v in p], fill="#1F3A68", width=max(2, 3 * s), capstyle="round",
                              joinstyle="round")
                continue
            for a, b in zip(xy, xy[1:]):
                n = max(1, int(math.hypot(b[0] - a[0], b[1] - a[1]) / (6 * s)))
                for i in range(n):
                    x, y = a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n
                    c.create_oval(x - 1.6 * s, y - 1.6 * s, x + 1.6 * s, y + 1.6 * s, fill="#1F3A68", outline="")
            if k == leg and frac > 0:
                c.create_line([v for p in self.part(xy, frac) for v in p], fill="#1F3A68", width=max(2, 3 * s),
                              capstyle="round", joinstyle="round")
        for i, (lat, lon, label) in enumerate(ports):
            x, y = proj(lat, lon)
            c.create_oval(x - 5 * s, y - 5 * s, x + 5 * s, y + 5 * s, fill="#E8483B", outline="white", width=2 * s)
            tw = font.measure(label)
            lx = min(max(x, x1 + tw / 2 + 4 * s), x2 - tw / 2 - 4 * s)
            ly = y - 14 * s if (i % 2 == 0 and y - 22 * s > y1) or y + 22 * s > y2 else y + 14 * s
            c.create_text(lx, ly, text=label, font=font, fill="#1E2A38")
        xy = [proj(*p) for p in legs[min(leg, len(legs) - 1)]]
        part = self.part(xy, min(1.0, frac))
        px, py = part[-1]
        ax, ay = part[-2] if len(part) >= 2 else xy[0]
        if len(part) < 2 or (abs(px - ax) < 0.01 and abs(py - ay) < 0.01):
            ax, ay = xy[0]
        flip = px < ax
        if marker:
            marker(c, px, py, flip)
        else:
            draw_cruise_ship(c, px, py + 2 * s, 30 * s, flip=flip)

    @staticmethod
    def part(xy, frac):
        """Anfang der Linie ``xy`` bis zum Anteil ``frac`` der Länge."""
        lens = [math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(xy, xy[1:])]
        goal = sum(lens) * frac
        out = [xy[0]]
        for (a, b), d in zip(zip(xy, xy[1:]), lens):
            if goal >= d:
                out.append(b)
                goal -= d
            else:
                f = goal / d if d else 0
                out.append((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f))
                break
        return out


class CruiseScreen(Screen):
    """Eine Kreuzfahrt Hafen für Hafen: im Hafen liegen, ablegen, Seefahrt, einlaufen."""

    def __init__(self, app, index, direction=0, lines_screen=None, start=0):
        super().__init__(app)
        self.kind = "schiff"
        self.index = index
        self.lines_screen = lines_screen
        self.line = app.data["lines"]["schiff"][index]
        self.cruise = app.data["cruises"]["cruises"][index]
        self.ports_info = app.data["cruises"]["ports"]
        self.direction = direction
        self.stop = start
        self.sea_amp = SEA_STATES[0][1]     # Seegang der aktuellen Etappe (wird beim Ablegen ausgelost)
        self.weathers = {code: flight_weather(p, app.today) for code, p in self.ports_info.items()
                         if code in self.cruise["ports"]}   # Wetter je Hafen (Taste G wechselt es)
        self.start_port(f"Willkommen an Bord! Drücke ▼ zum Ablegen.")

    def start_port(self, message):
        self.phase = "port"
        self.t0 = time.monotonic()
        self.boost = 0.0
        self.gangway = None
        self.message = (message, time.monotonic() + 4)

    # --- Route ---
    @property
    def codes(self):
        p = self.cruise["ports"]
        return p if self.direction == 0 else p[::-1]

    def port(self, i):
        return self.ports_info[self.codes[i]]

    def leg(self, k):
        n = len(self.cruise["legs"])
        raw = self.cruise["legs"][k if self.direction == 0 else n - 1 - k]
        pts = [(raw[i], raw[i + 1]) for i in range(0, len(raw), 2)]
        return pts if self.direction == 0 else pts[::-1]

    def hours(self, k):
        n = len(self.cruise["hours"])
        return self.cruise["hours"][k if self.direction == 0 else n - 1 - k]

    @property
    def last(self):
        return self.stop == len(self.codes) - 1

    @property
    def round_trip(self):
        return self.codes[0] == self.codes[-1]

    @property
    def here(self):
        """Hafen, an dem das Schiff liegt bzw. von dem es gerade kommt."""
        return self.port(self.stop)

    @property
    def target(self):
        return self.port(self.stop + 1) if self.phase in ("leave", "sea", "arrive") else None

    @property
    def t(self):
        return time.monotonic() - self.t0 + (self.boost if self.phase == "sea" else 0.0)

    def sea_len(self):
        return max(6.0, min(18.0, 5 + 0.06 * self.hours(self.stop)))

    def hop_progress(self):
        t = self.t
        if self.phase == "leave":
            return 0.05 * min(1.0, t / LEAVE_T)
        if self.phase == "sea":
            return 0.05 + 0.9 * min(1.0, t / self.sea_len())
        if self.phase == "arrive":
            return 0.95 + 0.05 * min(1.0, t / ARRIVE_T)
        return 0.0

    def sail(self):
        """(Weg in Fensterbreiten seit dem Ablegen, Tempo 0…1)."""
        t = self.t
        if self.phase == "leave":
            return SAIL_V * t * t / (2 * LEAVE_T), min(1.0, t / LEAVE_T)
        if self.phase == "sea":
            return SAIL_V * LEAVE_T / 2 + SAIL_V * t, 1.0
        if self.phase == "arrive":
            t = min(t, ARRIVE_T)
            return SAIL_V * (t - t * t / (2 * ARRIVE_T)), 1 - t / ARRIVE_T
        return 0.0, 0.0

    def shore(self):
        """Lage des Ufers mit Wahrzeichen (Anteil der Breite) und welcher Hafen, oder None auf hoher See."""
        X, _ = self.sail()
        if self.phase in ("port", "leave", "sea"):
            sx, port = SCENE_X - X, self.here
        else:
            sx, port = SCENE_X + ARRIVE_X - X, self.target
        return (sx, port) if sx - LAND_W < 1.6 and sx + LAND_W > -0.2 else None

    def night(self):
        if self.phase != "sea" or self.hours(self.stop) < 20:
            return 0.0
        return 0.85 * math.sin(math.pi * min(1.0, self.t / self.sea_len())) ** 2

    def say(self, text, seconds=2.5):
        self.message = (text, time.monotonic() + seconds)

    def set_phase(self, phase):
        self.phase = phase
        self.t0 = time.monotonic()
        self.boost = 0.0
        if phase == "leave":
            self.sea_amp = SEA_STATES[roll_sea(CRUISE_SEA_WEIGHTS)][1]

    def sea(self):
        """Wellenhöhe 0…1: im Hafen glatt, beim Ablegen und Einlaufen übergeblendet."""
        t, amp = self.t, self.amp()
        if self.phase == "leave":
            return amp * min(1.0, t / LEAVE_T)
        if self.phase == "sea":
            return amp
        if self.phase == "arrive":
            return amp * max(0.0, 1 - t / ARRIVE_T)
        return 0.0

    def wx_place(self):
        """Wessen Wetter gerade zählt: im Hafen und beim Ablegen dort, ab der Hälfte der Seefahrt am Ziel."""
        if self.phase in ("port", "leave") or (self.phase == "sea" and self.t < self.sea_len() / 2):
            return self.here
        return self.target

    @property
    def weather(self):
        return self.weathers.get(self.wx_place()["code"], "klar")

    def change_weather(self):
        """Taste G: anderes Wetter – im Hafen dort, unterwegs auf dem Meer."""
        place = self.wx_place()
        self.weathers[place["code"]] = random.choice([w for w in PHENOMENA if w != self.weather])
        where = f"in {place['name']}" if self.phase == "port" else "auf See"
        self.say(f"Wetter {where}: {WEATHER_NAMES[self.weather]}", 2.5)
        self.app.redraw()
        self.app.animate()

    def amp(self):
        """Seegang der Etappe; bei Gewitter auf See mindestens mäßig bis hoch."""
        return max(self.sea_amp, 0.85) if self.weather == "gewitter" else self.sea_amp

    def station_key(self):
        """Bahnhof am Hafen (zum Umsteigen), sonst None."""
        if self.phase != "port" or "station" not in self.here:
            return None
        return self.app.data["port_keys"].get(self.here["code"])

    # --- Aktionen ---
    def go(self):
        """▼ / Leertaste: ablegen; auf See schneller fahren."""
        app = self.app
        if self.gangway:
            self.say("Erst die Gangway einholen: Taste Ö", 2)
        elif self.phase == "port":
            if self.last:
                self.say("Die Reise ist zu Ende. Nochmal? Drücke R.", 2.5)
            else:
                self.set_phase("leave")
                self.say(f"Leinen los! Kurs auf {self.target['name']}.", 3)
                app.sound.play(SOUND_DIR / "schiff.wav")
        elif self.phase == "sea":
            self.boost += 0.15 * self.sea_len()
            self.say("Volle Fahrt voraus!", 1.5)
        app.animate()

    def horn(self):
        self.app.sound.play(SOUND_DIR / "schiff.wav")
        self.say("Tuuuuut!", 2)
        self.app.animate()

    def toggle_open(self):
        """Taste Ö: Gangway ausfahren – Passagiere gehen an bzw. von Bord – und wieder einholen."""
        now = time.monotonic()
        if self.phase != "port":
            self.say("Auf See bleibt die Gangway eingeholt!", 2)
        elif self.gangway:
            if self.gangway["closing"] is not None:
                return
            if now < self.gangway["done"]:
                self.say("Moment – es gehen noch Leute an und von Bord!", 2)
            else:
                self.gangway["closing"] = now
                self.say("Gangway eingeholt.", 2)
        else:
            rng = random.Random(f"{self.cruise['name']}-{self.direction}-{self.stop}")
            if self.stop == 0:
                ways = ["in"] * 6
                text = "Einschiffung! Die Passagiere kommen an Bord."
            elif self.last:
                ways = ["out"] * 6
                text = "Ausschiffung! Alle gehen von Bord."
            else:
                ways = ["out"] * 3 + ["in"] * 3
                text = "Landgang! Einige gehen an Land, andere kommen zurück."
            people = [(random_look(rng), 0.8 * k, way) for k, way in enumerate(ways)]
            self.gangway = {"t0": now, "closing": None, "people": people, "done": now + 0.8 + 0.8 * 5 + 3.6}
            self.say(text, 3)
        self.app.animate()

    def announce(self):
        tg = self.target
        if self.phase == "port":
            here = self.here
            if self.stop == 0:
                rest = [self.port(i)["name"] for i in range(1, len(self.codes))]
                if self.round_trip:
                    rest = rest[:-1]
                text = (f"Willkommen an Bord! Unsere Kreuzfahrt {self.cruise['title']} geht nach "
                        f"{', '.join(rest[:-1]) + ' und ' if len(rest) > 1 else ''}{rest[-1]}.")
                show = self.cruise["title"]
            else:
                text = self.welcome_text()
                show = f"Willkommen in {here['name']}!"
        elif self.phase == "leave":
            show = f"Leinen los! Wir legen ab und fahren nach {tg['name']}."
            text = (show + " " + FLIGHT_WEATHER_TEXT[self.weathers.get(tg["code"], "klar")].format(name=tg["name"])).strip()
        elif self.phase == "sea":
            rest = self.hours(self.stop) * (1 - min(1.0, self.t / self.sea_len()))
            text = f"Hier spricht Ihr Kapitän. Noch etwa {days_text(max(rest, 1), True)} bis {tg['name']}."
            show = f"Noch {days_text(max(rest, 1))} bis {tg['name']}"
        else:
            text = show = f"Wir laufen gleich in {tg['name']} ein. Bitte nicht über die Reling lehnen!"
        self.app.sound.speak(text)
        self.say(show, 3)
        self.app.animate()

    def welcome_text(self):
        p = self.here
        if self.last and self.round_trip:
            return f"Willkommen zurück in {p['name']}! Die Kreuzfahrt ist zu Ende. Bitte alle von Bord gehen."
        text = f"Willkommen in {p['name']}! {p['hello']} {FLIGHT_WEATHER_HERE[self.weather]} {p['fact']}".replace("  ", " ")
        return text + (" Hier endet die Kreuzfahrt." if self.last else "")

    def again(self):
        """Taste R: am Ende der Reise noch einmal (Rundreise) bzw. zurück (Reise in eine Richtung)."""
        if not (self.phase == "port" and self.last):
            self.say("Erst am Ende der Reise – dann geht es noch einmal los.", 2.5)
            self.app.animate()
            return
        self.app.sound.stop()
        if not self.round_trip:
            self.direction = 1 - self.direction
        self.stop = 0
        self.start_port("Neue Reise! Drücke ▼ zum Ablegen.")
        self.app.redraw()
        self.app.animate()

    def change(self):
        """Taste U: im Hafen mit Bahnhof (Hamburg) in die Bahn umsteigen."""
        app = self.app
        key = self.station_key()
        if not key:
            self.say("Umsteigen in die Bahn geht nur im Hafen Hamburg.", 2.5)
            app.animate()
            return
        kinds = app.transfer_kinds("schiff") or MODE_ORDER
        options = app.transfers.options(key, kinds=[k for k in kinds if k != "schiff"])
        if options:
            app.sound.stop()
            app.show(ChangeScreen(app, f"Im Hafen {self.here['name']} umsteigen", options, lambda: app.show(self)))

    def back(self):
        self.app.sound.stop()
        self.app.show(self.lines_screen or LinesScreen(self.app, "schiff", self.index))

    def key(self, k, char):
        ch = (char or "").lower()
        if char in DOOR_KEYS or k == "odiaeresis":
            self.toggle_open()
        elif k in KEYS_NEXT or k in KEYS_OK:
            self.go()
        elif k in KEYS_BACK:
            self.back()
        elif ch == "t":
            self.horn()
        elif ch == "v":
            self.announce()
        elif ch == "r":
            self.again()
        elif ch == "u":
            self.change()
        elif ch == "g":
            self.change_weather()

    def tick(self):
        t = self.t
        if self.gangway:
            if self.gangway["closing"] is not None and time.monotonic() - self.gangway["closing"] > 0.85:
                self.gangway = None
            return True
        if self.phase == "leave" and t >= LEAVE_T:
            self.set_phase("sea")
            if self.weather == "gewitter":
                self.say(f"Gewitter auf See! Bitte gut festhalten – wir fahren nach {self.target['name']}.", 3.5)
            elif self.sea_amp >= 1.0:
                self.say(f"Hoher Seegang! Bitte gut festhalten – wir fahren nach {self.target['name']}.", 3.5)
            else:
                self.say(f"Auf hoher See, Seegang {sea_name(self.sea_amp)}. Gute Fahrt nach {self.target['name']}!", 3)
        elif self.phase == "sea" and t >= self.sea_len():
            self.set_phase("arrive")
            self.say(f"Land in Sicht! Wir laufen in {self.target['name']} ein.", 3)
        elif self.phase == "arrive" and t >= ARRIVE_T:
            self.stop += 1
            self.start_port(f"Willkommen in {self.here['name']}!")
            self.app.sound.speak(self.welcome_text())
        return (self.phase in ("leave", "sea", "arrive") or time.monotonic() < self.message[1]
                or self.weather in PRECIPITATION)

    # --- Zeichnen ---
    def draw(self, c, w, h):
        app, s = self.app, self.app.s
        hh = HEADER_H * s
        panel_w = min(430 * s, w * 0.38)
        self.draw_scene(c, 0, hh, w - panel_w, h, w)
        color = self.line["color"]
        hh, left = header(app, c, w, color, self.back)
        bx = left + 30 * s
        bw = draw_badge(c, bx, hh / 2, self.line["name"], color, "schiff", 64 * s, app.font(34, "bold"), border=5 * s)
        tf = app.font(28, "bold")
        title = self.cruise["title"] if self.phase == "port" else f"{self.here['name']} → {self.target['name']}"
        c.create_text(bx + bw + 30 * s, hh / 2, text=fit_text(tf, title, w - (bx + bw + 60 * s)), anchor="w",
                      font=tf, fill=text_color_for(color))
        if not self.gangway:
            draw_weather_button(self, c, app, w - panel_w - 20 * s, hh + 18 * s)
        self.draw_panel(c, w, h, w - panel_w, hh)

    def draw_scene(self, c, x1, y1, x2, y2, full_x2):
        app, s = self.app, self.app.s
        W, H = x2 - x1, y2 - y1
        X, v = self.sail()
        t_now = time.monotonic()
        night = self.night()
        frac = self.hop_progress()
        here, tg = self.here, self.target
        sky_a = here["sky"] if tg is None else [mix(here["sky"][i], tg["sky"][i], frac) for i in (0, 1)]
        weather = self.weather
        tint_ = WEATHER_TINT.get(weather)
        grey = {"regen": 0.35, "schnee": 0.15, "gewitter": 0.6}.get(weather, 0.0)
        if tint_:
            sky_a = [mix(col, tint_[0], tint_[1]) for col in sky_a]
        top, bottom = mix(sky_a[0], "#0B1633", night), mix(sky_a[1], "#3B3F6E", night)
        hy = y1 + SEA_Y * H
        bands = 8
        for i in range(bands):
            c.create_rectangle(x1, y1 + (hy - y1) * i / bands, full_x2, y1 + (hy - y1) * (i + 1) / bands + 1,
                               fill=mix(top, bottom, i / (bands - 1)), outline="")
        if night > 0.35:
            for i in range(50):
                sx_, sy_ = x1 + (full_x2 - x1) * rnd(i, 41), y1 + (hy - y1) * 0.85 * rnd(i, 42)
                r = (1 + 1.5 * rnd(i, 43)) * s
                c.create_oval(sx_ - r, sy_ - r, sx_ + r, sy_ + r, fill="#FFF7D6", outline="")
            mx_, my_ = x1 + W * 0.82, y1 + H * 0.14
            c.create_oval(mx_ - 26 * s, my_ - 26 * s, mx_ + 26 * s, my_ + 26 * s, fill="#F4EFD2", outline="")
            c.create_oval(mx_ - 12 * s, my_ - 30 * s, mx_ + 36 * s, my_ + 18 * s, fill=mix(top, bottom, 0.15),
                          outline="")
        elif not tint_:
            sx_, sy_ = x1 + W * 0.86, y1 + H * 0.13
            if weather == "sonne":
                draw_sun(c, sx_, sy_, 34 * s, s)
            else:
                c.create_oval(sx_ - 30 * s, sy_ - 30 * s, sx_ + 30 * s, sy_ + 30 * s, fill="#FFE27A", outline="")
        if night < 0.35 and weather == "regenbogen":
            draw_rainbow(c, s, x1, y1, x2, hy)
        if weather == "gewitter":
            draw_lightning(c, s, x1, y1, x2, hy, t_now)
        cl_top, cl_bottom = mix("#FFFFFF", "#6B7398", night), mix("#E2E9F0", "#4E5679", night)
        cl_top, cl_bottom = mix(cl_top, "#8A919C", grey * 0.7), mix(cl_bottom, "#59606C", grey)
        first = math.floor((X * 0.2 - 0.4) / 0.35)
        for i in range(first, first + int((full_x2 - x1) / W / 0.35) + 4):
            if rnd(i, 7) < 0.4:
                continue
            draw_cloud(c, x1 + (i * 0.35 - X * 0.2) * W, y1 + (0.08 + 0.2 * rnd(i, 5)) * H,
                       (0.03 + 0.025 * rnd(i, 6)) * H, cl_top, cl_bottom)

        # Meer bis zum Horizont
        sea_top, sea_bottom = mix("#7FB6DA", "#1E2E52", night), mix("#1F5F8E", "#0B1633", night)
        sea_top, sea_bottom = mix(sea_top, "#6E7F8C", grey * 0.6), mix(sea_bottom, "#34414E", grey * 0.5)
        wl = y1 + WL_Y * H
        for i in range(bands):
            c.create_rectangle(x1, hy + (y2 - hy) * i / bands, full_x2, hy + (y2 - hy) * (i + 1) / bands + 1,
                               fill=mix(sea_top, sea_bottom, i / (bands - 1)), outline="")
        k = SCENE_SCALE * H
        sh = self.shore()
        if sh is None and self.phase == "sea":
            # weit draußen: Inseln und andere Schiffe am Horizont
            first = math.floor(X * 0.15 / 0.9) - 1
            for i in range(first, first + 4):
                if rnd(i, 120) < 0.45:
                    continue
                ix = x1 + (i * 0.9 + 0.3 - X * 0.15) * W
                iw = (0.12 + 0.15 * rnd(i, 121)) * W
                ih = (0.02 + 0.03 * rnd(i, 122)) * H
                c.create_polygon(ix, hy + 1, ix + iw * 0.3, hy - ih, ix + iw * 0.7, hy - ih * 0.8, ix + iw, hy + 1,
                                 fill=mix("#7E9A86", "#2A3550", night), outline="", smooth=True)
            first = math.floor(X * 0.3 / 1.3) - 1
            for i in range(first, first + 3):
                if rnd(i, 125) < 0.5:
                    continue
                bx_ = x1 + (i * 1.3 + 0.5 - X * 0.3) * W
                u = 0.022 * H
                c.create_polygon(bx_, hy - u * 0.2, bx_ + u * 3, hy - u * 0.2, bx_ + u * 2.7, hy + u * 0.3, bx_ + u * 0.2,
                                 hy + u * 0.3, fill=mix("#5A6470", "#1E2533", night), outline="")
                c.create_rectangle(bx_ + u * 0.3, hy - u * 0.9, bx_ + u * 2.2, hy - u * 0.2,
                                   fill=mix("#C8442F", "#3A2A33", night), outline="")
        if sh is not None:
            sx, port = sh
            lx1, lx2 = x1 + (sx - LAND_W) * W, x1 + (sx + LAND_W) * W
            c.create_rectangle(lx1, hy - 0.05 * H, lx2, hy + 0.012 * H, fill=port["far"], outline="")
            draw_shapes(c, port["scene"], x1 + sx * W, hy, k, clamp=(-LAND_W * W / k, LAND_W * W / k))
            c.create_rectangle(lx1, hy - 0.004 * H, lx2, hy + 0.012 * H, fill=port["ground"], outline="")
            c.create_polygon(lx1, hy + 0.012 * H, lx1 - 0.04 * W, hy + 0.012 * H, lx1, hy - 0.05 * H,
                             fill=port["far"], outline="")
            c.create_polygon(lx2, hy + 0.012 * H, lx2 + 0.04 * W, hy + 0.012 * H, lx2, hy - 0.05 * H,
                             fill=port["far"], outline="")
        # Wellen: weiter hinten langsamer und kleiner; im Seegang als Bögen, bei hohem Seegang mit Schaumkronen
        sea = self.sea()
        wave = mix("#A9D3EE", "#4A5A80", night)
        foam = mix("#FFFFFF", "#8090B0", night)
        for j in range(6):
            f = (j + 1) / 7
            y = hy + (wl - hy) * f * f
            speed = 0.15 + 0.85 * f * f
            sp = 0.12 + 0.1 * f
            first = math.floor((X * speed) / sp) - 1
            for i in range(first, first + int((full_x2 - x1) / W / sp) + 3):
                wx = x1 + (i * sp + rnd(i, 130 + j) * sp * 0.6 - X * speed) * W
                ww = (0.02 + 0.03 * f) * W * (1 + 0.6 * sea)
                hh = sea * (2 + 12 * f) * s * (0.6 + 0.4 * math.sin(t_now * 1.7 + i * 1.3 + j))
                if hh > 1:
                    c.create_line(wx, y, wx + ww * 0.5, y - hh, wx + ww, y, fill=wave, width=max(1, (1 + 2 * f) * s),
                                  smooth=True)
                    if sea > 0.6 and rnd(i, 135 + j) < 0.35:
                        r = (1.5 + 3 * f) * s
                        c.create_oval(wx + ww * 0.5 - 2 * r, y - hh * 0.55 - r * 0.7, wx + ww * 0.5 + 2 * r,
                                      y - hh * 0.55 + r * 0.5, fill=foam, outline="")
                else:
                    c.create_line(wx, y, wx + ww, y, fill=wave, width=max(1, (1 + 2 * f) * s))

        # Möwen in Hafennähe
        if sh is not None and night < 0.3:
            for i in range(5):
                gx = x1 + ((rnd(i, 150) + t_now * 0.03 * (0.6 + rnd(i, 151))) % 1.2 - 0.1) * W
                gy = y1 + (0.12 + 0.25 * rnd(i, 152)) * H + math.sin(t_now * 2 + i) * 4 * s
                wing = 8 * s * (0.8 + 0.4 * abs(math.sin(t_now * 6 + i)))
                c.create_line(gx - wing, gy - wing * 0.4, gx, gy, gx + wing, gy - wing * 0.4, fill="#F4F4F4",
                              width=max(1, 2 * s), smooth=True)

        # Delfine auf hoher See
        if self.phase == "sea" and night < 0.5:
            first = math.floor(X / 1.7) - 1
            for i in range(first, first + 3):
                if rnd(i, 160) < 0.4:
                    continue
                dx = x1 + (i * 1.7 + 0.6 - X) * W
                u = (dx - x1) / W
                if 0.5 < u < 1.0:
                    phase = (u - 0.5) / 0.5
                    for kk in range(2):
                        draw_dolphin(c, dx + kk * 0.07 * W, hy + (wl - hy) * (0.55 + 0.1 * kk), 0.07 * W,
                                     (phase * 2 + kk * 0.3) % 1)

        # Schiff mit Bugwelle und Kielwasser
        length = min(0.46 * W, 0.95 * H)
        bob = math.sin(t_now * 1.3) * (2.5 + 14 * sea) * s if self.phase != "port" else 0.0
        tilt = math.radians(sea * (2.2 * math.sin(t_now * 1.3 + 1.2) + 0.8 * math.sin(t_now * 2.1)))   # stampfen
        sxp = x1 + SHIP_X * W
        if v > 0.02:
            foam = mix("#FFFFFF", "#8090B0", night)
            for kk in range(3):
                c.create_line(x1, wl + (2 + kk * 5) * s, sxp - 0.48 * length, wl + (2 + kk * 3) * s, fill=foam,
                              width=max(1, (3 - kk) * s))
            bx_ = sxp + 0.5 * length
            c.create_polygon(bx_ - 0.04 * length, wl, bx_ + 0.03 * length, wl - 0.025 * length * v,
                             bx_ + 0.08 * length, wl + 3 * s, fill=foam, outline="")
            # Gischt am Bug, wenn das Schiff bei hohem Seegang in die Welle eintaucht
            dip = math.sin(t_now * 1.3 + 1.2)
            if sea > 0.6 and dip < -0.3:
                for kk in range(10):
                    a = rnd(kk, 175)
                    r = (2 + 4 * rnd(kk, 176)) * s * sea
                    gx = bx_ + (0.02 + 0.08 * a) * length
                    gy = wl - (0.02 + 0.12 * rnd(kk, 177)) * length * (-dip) * sea
                    c.create_oval(gx - r, gy - r, gx + r, gy + r, fill=foam, outline="")
        draw_cruise_ship(c, sxp, wl + bob, length, self.line["color"], night, tilt=tilt)
        # Wasser vor dem Rumpf
        near_top, near_bottom = mix("#2F78A8", "#152247", night), sea_bottom
        for i in range(3):
            c.create_rectangle(x1, wl + 0.004 * H + (y2 - wl) * i / 3, full_x2, wl + 0.004 * H + (y2 - wl) * (i + 1) / 3 + 1,
                               fill=mix(near_top, near_bottom, i / 2), outline="")
        if sea > 0.05:                                     # die vorderste Welle läuft am Rumpf vorbei
            top = wl + 0.004 * H
            pts = [x1, top + 20 * s]
            n = 40
            for k in range(n + 1):
                px = x1 + (full_x2 - x1) * k / n
                pts += [px, top - sea * 9 * s * (1 + math.sin((px - x1) / W * 9 + X * 12 + t_now * 1.6))]
            pts += [full_x2, top + 20 * s]
            c.create_polygon(pts, fill=near_top, outline="", smooth=True)
        for i in range(math.floor(X / 0.18) - 1, math.floor(X / 0.18) + int((full_x2 - x1) / W / 0.18) + 3):
            wx = x1 + (i * 0.18 + rnd(i, 170) * 0.08 - X) * W
            yy = wl + (0.02 + 0.08 * rnd(i, 171)) * H
            c.create_line(wx, yy, wx + 0.05 * W, yy, fill=wave, width=max(1, 3 * s))
        self.geo = (sxp, wl, length, W, H)

        # Kai im Vordergrund (im Hafen), mit Pollern
        if sh is not None:
            qx1 = x1 + max(sh[0] - SCENE_X + SHIP_X - 1.1, sh[0] - LAND_W) * W      # der Kai endet mit dem Ufer
            qx2 = x1 + (sh[0] - SCENE_X + SHIP_X + 1.0) * W
            qy = wl + 0.03 * H
            if qx2 > x1 and qx1 < full_x2:
                c.create_rectangle(qx1, qy, qx2, y2, fill="#A3A8AE", outline="")
                c.create_rectangle(qx1, qy, qx2, qy + 0.012 * H, fill="#C9CED6", outline="")
                c.create_rectangle(qx1, qy + 0.012 * H, qx2, qy + 0.018 * H, fill="#F2D21B", outline="")
                bx_ = qx1 + 0.05 * W
                while bx_ < qx2:
                    c.create_rectangle(bx_ - 5 * s, qy - 6 * s, bx_ + 5 * s, qy + 2 * s, fill="#3A3A3A", outline="")
                    c.create_oval(bx_ - 7 * s, qy - 9 * s, bx_ + 7 * s, qy - 4 * s, fill="#3A3A3A", outline="")
                    bx_ += 0.22 * W
                if self.phase == "port":                                   # Leinen zum Poller
                    for fx in (-0.42, 0.42):
                        c.create_line(sxp + fx * length, wl - 0.1 * length, sxp + fx * length + 0.05 * W, qy - 6 * s,
                                      fill="#E9DCC0", width=max(1, 2 * s))
        if self.gangway:
            self.draw_gangway(c, wl + 0.03 * H)
        if weather in PRECIPITATION:
            draw_precipitation(c, s, weather, x1, y1, full_x2, y2, v, t_now)

        # Fahrt-Anzeige oben links
        if self.phase in ("leave", "sea", "arrive"):
            kn = int(round(18 * v))
            text = f"{kn} Knoten  ·  {int(round(kn * 1.852))} km/h  ·  Seegang: {sea_name(self.amp())}"
            f = app.font(17, "bold")
            tw = f.measure(text) + 30 * s
            round_rect(c, x1 + 20 * s, y1 + 18 * s, x1 + 20 * s + tw, y1 + 58 * s, 20 * s, fill="#1E2A38", outline="")
            c.create_text(x1 + 20 * s + tw / 2, y1 + 38 * s, text=text, font=f, fill=LED)

    def draw_gangway(self, c, qy):
        """Gangway von der Tür im Rumpf hinunter auf den Kai, mit Passagieren."""
        s = self.app.s
        sxp, wl, length, W, H = self.geo
        g = self.gangway
        now = time.monotonic()
        out = 1.0 - (min(1.0, (now - g["closing"]) / 0.8) if g["closing"] is not None else 0.0)
        out *= min(1.0, (now - g["t0"]) / 0.8)
        dx, dy = sxp + 0.2 * length, wl - 0.07 * length
        c.create_rectangle(dx - 0.012 * length, dy - 0.025 * length, dx + 0.012 * length, dy + 0.012 * length,
                           fill="#2B3440", outline="")
        ex, ey = dx + 0.16 * length * out, dy + (qy - dy) * out
        c.create_polygon(dx, dy + 0.012 * length, ex, ey, ex, ey - 4 * s, dx, dy + 0.012 * length - 4 * s,
                         fill="#C9CED6", outline="#7D8794")
        c.create_line(dx, dy - 0.02 * length, ex, ey - 0.03 * length, fill="#7D8794", width=max(1, 2 * s))
        if out < 1:
            return
        far = ex + 0.35 * W
        t_all = now - g["t0"] - 0.8
        for look, start, way in g["people"]:
            t = t_all - start
            if t < 0:
                continue
            if way == "in":
                segs = [(2.0, (far, qy, 1), (ex, qy, 1), "walk"), (1.2, (ex, qy, 1), (dx, dy + 0.012 * length, 1), "walk")]
            else:
                segs = [(1.2, (dx, dy + 0.012 * length, 1), (ex, qy, 1), "walk"), (2.2, (ex, qy, 1), (far, qy, 1), "walk")]
            pos = follow(segs, t)
            if pos:
                draw_person(c, pos[0], pos[1], 0.07 * length, look, "walk", t * 9 + start)

    def draw_panel(self, c, w, h, px1, top):
        app, s = self.app, self.app.s
        px2 = w - 24 * s
        py = top + 24 * s
        pw = px2 - px1 - 48 * s
        round_rect(c, px1 + 5 * s, py + 7 * s, px2 + 5 * s, h - 24 * s + 7 * s, 26 * s, fill=SHADOW, outline="")
        round_rect(c, px1, py, px2, h - 24 * s, 26 * s, fill=PANEL, outline="")
        ix = px1 + 24 * s
        label_font = app.font(14, "bold")
        big_font = app.font(26, "bold")
        mid_font = app.font(17, "bold")

        # Karte mit der Seeroute
        if not hasattr(app, "sea_map"):
            app.sea_map = SeaMap(app.data["flights"]["land"])
        n = len(self.codes)
        legs = [self.leg(k) for k in range(n - 1)]
        ports = []
        for i in range(n - (1 if self.round_trip else 0)):
            p = self.port(i)
            ports.append((p["lat"], p["lon"], p["name"]))
        map_h = min(pw * 0.68, (h - top) * 0.3)
        mx1, my1, mx2, my2 = ix - 8 * s, py + 16 * s, ix + pw + 8 * s, py + 16 * s + map_h
        cur = min(self.stop, n - 2)
        frac = self.hop_progress() if self.phase != "port" else (1.0 if self.stop > cur else 0.0)
        app.sea_map.draw(c, legs, mx1, my1, mx2, my2, s, cur, frac, ports, app.font(11, "bold"))
        y = my2 + 24 * s

        c.create_text(ix, y, text="KREUZFAHRT", anchor="w", font=label_font, fill="#F7D117")
        c.create_text(ix + pw, y, text=f"Hafen {self.stop + 1} von {n}", anchor="e", font=app.font(14), fill="#B8C4D0")
        y += 22 * s
        tg = self.target
        if self.phase == "port":
            c.create_text(ix, y, text=fit_text(big_font, self.here["name"], pw), anchor="nw", font=big_font, fill="white")
            y += big_font.metrics("linespace")
            c.create_text(ix, y, text=fit_text(mid_font, self.here["country"], pw), anchor="nw", font=mid_font,
                          fill="#CFE8FF")
            y += mid_font.metrics("linespace")
            if self.last:
                info = "Ende der Reise"
            else:
                nxt = self.port(self.stop + 1)
                info = f"Nächster Hafen: {nxt['name']} · {days_text(self.hours(self.stop))}"
        else:
            c.create_text(ix, y, text=fit_text(big_font, "Nach " + tg["name"], pw), anchor="nw", font=big_font,
                          fill="white")
            y += big_font.metrics("linespace")
            km = self.cruise["km"][self.stop if self.direction == 0 else len(self.cruise["km"]) - 1 - self.stop]
            c.create_text(ix, y, text=fit_text(mid_font, f"{tg['country']} · {km:,} km".replace(",", "."), pw),
                          anchor="nw", font=mid_font, fill="#CFE8FF")
            y += mid_font.metrics("linespace")
            info = f"Auf See ca. {days_text(self.hours(self.stop))}"
        c.create_text(ix, y, text=fit_text(mid_font, info, pw), anchor="nw", font=mid_font, fill="#9FE3B0")
        y += mid_font.metrics("linespace") + 10 * s
        bar_w = px2 - px1 - 48 * s
        round_rect(c, ix, y, ix + bar_w, y + 14 * s, 7 * s, fill="#3A4A5C", outline="")
        total = (self.stop + (self.hop_progress() if self.phase != "port" else 0.0)) / max(1, n - 1)
        if total > 0:
            round_rect(c, ix, y, ix + max(14 * s, bar_w * total), y + 14 * s, 7 * s, fill=self.line["color"],
                       outline="")

        # Knöpfe
        in_port = self.phase == "port"
        buttons = [({"sea": "▶▶"}.get(self.phase, "▼"), self.go, (in_port and not self.last) or self.phase == "sea",
                    "#F7D117", PANEL, 30),
                   ("Ansage", self.announce, True, "#3D8BD4", "white", 17),
                   ("T", self.horn, True, "#E8483B", "white", 30),
                   ("Ö", self.toggle_open, in_port, "#2BA59B", "white", 30),
                   ("U", self.change, bool(self.station_key()), "#2F855A", "white", 30),
                   ("R", self.again, in_port and self.last, "#8E6BBF", "white", 30)]
        bgap = 12 * s
        bsize = min(84 * s, (pw - (len(buttons) - 1) * bgap) / len(buttons))
        by2 = h - 50 * s
        btn_y = by2 - bsize - 76 * s
        bx1 = (px1 + px2) / 2 - (len(buttons) * bsize + (len(buttons) - 1) * bgap) / 2
        for sym, cb, enabled, bg, fg, size in buttons:
            round_rect(c, bx1, btn_y, bx1 + bsize, btn_y + bsize, 24 * s, fill=bg if enabled else "#3A4A5C",
                       outline="")
            c.create_text(bx1 + bsize / 2, btn_y + bsize / 2, text=sym, font=app.font(size, "bold"),
                          fill=fg if enabled else "#5A6A7C")
            if enabled:
                app.hit(bx1, btn_y, bx1 + bsize, btn_y + bsize, cb)
            bx1 += bsize + bgap
        # großer Knopf unten
        if in_port and not self.last:
            label, cb, on = f"⚓  Leinen los – nach {self.port(self.stop + 1)['name']}", self.go, True
        elif in_port:
            label, cb, on = (("⟲  Nochmal: " + self.cruise["title"]) if self.round_trip
                             else f"⟲  Zurück nach {self.port(0)['name']}"), self.again, True
        else:
            label, cb, on = "Gute Fahrt!", None, False
        rbw, rbh = px2 - px1 - 48 * s, 56 * s
        rby = by2 - rbh
        round_rect(c, ix, rby, ix + rbw, rby + rbh, 28 * s, fill="white" if on else "#3A4A5C", outline="")
        bf = app.font(20, "bold")
        c.create_text(ix + rbw / 2, rby + rbh / 2, text=fit_text(bf, label, rbw - 20 * s), font=bf,
                      fill=PANEL if on else "#8A9AAC")
        if on:
            app.hit(ix, rby, ix + rbw, rby + rbh, cb)

        # Leuchtanzeige
        text, until = self.message
        if not (text and time.monotonic() < until):
            if self.gangway:
                text = "Gangway draußen – Ö holt sie ein"
            elif in_port:
                text = ("Ö: Gangway · R: nochmal" if self.last else "Ö: Gangway · ▼: Ablegen")
            else:
                text = {"leave": "Ablegen …", "sea": "Auf hoher See – ▼ fährt schneller",
                        "arrive": f"Einlaufen in {tg['name']}"}[self.phase]
        box_y1, box_y2 = y + 30 * s, btn_y - 14 * s
        if box_y2 - box_y1 >= 40 * s:
            round_rect(c, ix, box_y1, ix + pw, box_y2, 14 * s, fill="#11181F", outline="#3A4A5C", width=2 * s)
            mf = app.font(22 if box_y2 - box_y1 > 70 * s else 19, "bold")
            lines = wrap_text(mf, text, pw - 24 * s, 2)
            lh = mf.metrics("linespace")
            ty = (box_y1 + box_y2) / 2 - lh * (len(lines) - 1) / 2
            for ln in lines:
                c.create_text((px1 + px2) / 2, ty, text=ln, font=mf, fill="#FFB000")
                ty += lh


# --------------------------------------------------------------------------
# Suche (Hauptmenü): Linien, Haltestellen, Flugziele und Kreuzfahrten
# --------------------------------------------------------------------------

SEARCH_COLOR = "#2B6CB0"
SEARCH_MAX = 80             # so viele Treffer werden höchstens gezeigt


def search_norm(text):
    """Für den Vergleich: klein, ohne Akzente und Satzzeichen („S+U Alexanderplatz“ -> „sualexanderplatz“)."""
    text = unicodedata.normalize("NFD", text.replace("ß", "ss").replace("ẞ", "ss"))
    return re.sub(r"[^a-z0-9]", "", "".join(ch for ch in text if not unicodedata.combining(ch)).lower())


def station_base(name):
    """Haltestellenname ohne „S+U “ usw. davor, für die Suche am Wortanfang."""
    return search_norm(re.sub(r"^(S\+U|S|U)\s+", "", name))


class SearchIndex:
    """Alles, was man suchen kann, einmal aufbereitet."""

    def __init__(self, data):
        self.lines = []          # (Verkehrsmittel, Nr., Namen zum Vergleichen, weitere Texte)
        for kind in [m[0] for m in MODES]:
            label = search_norm(MODE[kind][1])
            for gi, line in enumerate(data["lines"].get(kind, [])):
                name = search_norm(line["name"])
                extra = []
                if kind == "flug":
                    extra = [search_norm(data["stations"][line["directions"][0][-1]])]
                elif kind == "rakete":
                    tg = data["space"]["targets"][gi]
                    extra = [search_norm(tg["kind"]), search_norm("Weltraum Starship Planet")]
                elif kind == "uboot":
                    tg = data["sea"]["targets"][gi]
                    extra = [search_norm(tg["kind"]), search_norm("Meer Tauchen Tiefsee Unterwasser")]
                elif kind == "reisebus":
                    tg = data["coach"]["targets"][gi]
                    extra = [search_norm(tg["region"]), search_norm(tg["country"]), search_norm("Fernbus Urlaub Ausflug Reise")]
                elif kind == "schiff":
                    cr = data["cruises"]["cruises"][gi]
                    extra = [search_norm(cr["title"])] + [search_norm(data["cruises"]["ports"][p]["name"])
                                                          for p in cr["ports"]]
                self.lines.append((kind, gi, (name, label + name), extra))
        # Haltestellen: gleicher Name nur einmal (die erste Nummer genügt, Umsteigen sucht ohnehin in der Nähe).
        # Große Umsteigebahnhöfe (viele Linien) kommen in der Trefferliste zuerst.
        served = {}
        for lines in data["lines"].values():
            for line in lines:
                for key in set(line["directions"][0]):
                    served[key] = served.get(key, 0) + 1
        self.stations = []
        seen = set()
        for key, name in sorted(data["stations"].items(), key=lambda kv: kv[1]):
            if key.startswith(("AP:", "PORT:", "SPACE:", "SEA:", "COACH:")) or name in seen:
                continue
            seen.add(name)
            self.stations.append((key, name, search_norm(name), station_base(name), served.get(key, 0)))

    def find(self, query):
        """Treffer als Liste von ("linie", Verkehrsmittel, Nr.) bzw. ("halt", Schlüssel, Name), die besten zuerst."""
        q = search_norm(query)
        if not q:
            return []
        ranked = []
        order = {k: i for i, k in enumerate(m[0] for m in MODES)}
        for kind, gi, names, extra in self.lines:
            if q in names:
                rank = 0
            elif any(n.startswith(q) for n in names):
                rank = 1
            elif len(q) >= 3 and any(q in e for e in extra):
                rank = 3
            else:
                continue
            ranked.append((rank, order[kind], gi, ("linie", kind, gi)))
        if len(q) >= 2:
            for key, name, full, base, pop in self.stations:
                if base.startswith(q) or full.startswith(q):
                    ranked.append((2, -pop, len(name), ("halt", key, name)))
                elif len(q) >= 3 and q in full:
                    ranked.append((4, -pop, len(name), ("halt", key, name)))
        ranked.sort(key=lambda r: r[:3] + (r[3][2] if r[3][0] == "halt" else "",))
        return [r[3] for r in ranked[:SEARCH_MAX]]


def draw_magnifier(c, cx, cy, size, color, width):
    r = size * 0.32
    c.create_oval(cx - r - size * 0.1, cy - r - size * 0.1, cx + r - size * 0.1, cy + r - size * 0.1, outline=color,
                  width=width)
    c.create_line(cx + r * 0.55, cy + r * 0.55, cx + size * 0.45, cy + size * 0.45, fill=color, width=width * 1.4,
                  capstyle="round")


def open_line(app, kind, gi, back_screen=None):
    """Linie aus der Suche öffnen (am Anfang der Linie); „Zurück“ führt wieder zu ``back_screen``."""
    back = back_screen or LinesScreen(app, kind, gi)
    if kind == "flug":
        app.show(FlightScreen(app, gi, 0, back))
    elif kind == "rakete":
        app.show(RocketScreen(app, gi, 0, back))
    elif kind == "uboot":
        app.show(SubmarineScreen(app, gi, 0, back))
    elif kind == "reisebus":
        app.show(CoachScreen(app, gi, 0, back))
    elif kind == "schiff":
        app.show(CruiseScreen(app, gi, 0, back))
    else:
        app.show(RideScreen(app, kind, gi, back))
    app.animate()


class SearchScreen(Screen):
    """Suchfeld mit Trefferliste: Liniennummer oder Haltestelle eintippen."""

    ROW_H = 74

    def __init__(self, app, query="", pick=None):
        """``pick`` = (Zweck, bei Auswahl, bei Zurück): nur Haltestellen, z. B. das Ziel für „Fahrt nach …“."""
        super().__init__(app)
        if not hasattr(app, "search_index"):
            app.search_index = SearchIndex(app.data)
        self.pick = pick
        self.query = ""
        self.results = []
        self.selected = 0
        self.scroll = 0.0
        self.rows = []
        self.set_query(query)

    def set_query(self, query):
        self.query = query
        self.results = self.app.search_index.find(query)
        if self.pick:
            self.results = [r for r in self.results if r[0] == "halt"]
        self.selected = 0
        self.scroll = 0.0

    def row_text(self, res):
        """(Titel, Untertitel) eines Treffers."""
        app = self.app
        st = app.data["stations"]
        if res[0] == "halt":
            n = len(app.transfers.options(res[1]))
            what = {"ziel": "hierhin fahren", "start": "hier losfahren", "heim": "von hier nach Hause"}.get(self.pick[0] if self.pick else "",
                                                                             "hier einsteigen")
            return res[2], f"Haltestelle · {n} Linie{'n' if n != 1 else ''} – {what}"
        kind, gi = res[1], res[2]
        line = app.data["lines"][kind][gi]
        stops = line["directions"][0]
        if kind == "flug":
            return f"Flughafen BER → {st[stops[-1]]}", "Flugzeug"
        if kind == "rakete":
            return f"Erde → {st[stops[-1]]}", "Rakete"
        if kind == "uboot":
            return f"Kiel → {st[stops[-1]]}", "U-Boot"
        if kind == "reisebus":
            return f"Berlin → {st[stops[-1]]}", "Reisebus"
        if kind == "schiff":
            cr = app.data["cruises"]["cruises"][gi]
            return cr["title"], "Kreuzfahrt ab " + app.data["cruises"]["ports"][cr["ports"][0]]["name"]
        title = f"{st[stops[0]]}  ↻  Ringfahrt" if stops[0] == stops[-1] else f"{st[stops[0]]}  ⇄  {st[stops[-1]]}"
        sub = MODE[kind][1]
        if kind == "bbus":
            sub += " · " + app.data["regions"][line["region"]]["name"]
        return title, sub

    def draw(self, c, w, h):
        app, s = self.app, self.app.s
        hh = HEADER_H * s
        fx1, fx2 = 30 * s, w - 30 * s
        fy1 = hh + 22 * s
        fy2 = fy1 + 72 * s
        top = fy2 + 22 * s
        row_h = self.ROW_H * s
        view_h = h - top
        max_scroll = max(0, len(self.results) * row_h + 20 * s - view_h)
        y_sel = self.selected * row_h                                   # Auswahl im Bild halten
        if y_sel < self.scroll:
            self.scroll = y_sel
        elif y_sel + row_h > self.scroll + view_h:
            self.scroll = y_sel + row_h - view_h
        self.scroll = max(0.0, min(max_scroll, self.scroll))

        # Trefferliste
        title_font, sub_font, badge_font = app.font(21, "bold"), app.font(15), app.font(24, "bold")
        self.rows = []
        for n, res in enumerate(self.results):
            y1 = top + n * row_h - self.scroll
            if y1 + row_h < top or y1 > h:
                continue
            y2 = y1 + row_h - 8 * s
            sel = n == self.selected
            round_rect(c, fx1, y1, fx2, y2, 18 * s, fill=HIGHLIGHT if sel else CARD,
                       outline=SEARCH_COLOR if sel else "#EEE6D2", width=(5 if sel else 2) * s)
            cy = (y1 + y2) / 2
            if res[0] == "halt":
                r = 20 * s
                c.create_oval(fx1 + 40 * s - r, cy - r, fx1 + 40 * s + r, cy + r, fill="#F7D117", outline="#2F8F4E",
                              width=3 * s)
                c.create_text(fx1 + 40 * s, cy, text="H", font=app.font(20, "bold"), fill="#2F8F4E")
                tx = fx1 + 80 * s
            else:
                kind, gi = res[1], res[2]
                line = app.data["lines"][kind][gi]
                draw_mode_sign(c, app, kind, fx1 + 40 * s, cy, 42 * s)
                bw = draw_badge(c, fx1 + 76 * s, cy, line["name"], line["color"], kind, 44 * s, badge_font)
                tx = fx1 + 76 * s + bw + 18 * s
            title, sub = self.row_text(res)
            c.create_text(tx, cy - 12 * s, text=fit_text(title_font, title, fx2 - tx - 20 * s), anchor="w",
                          font=title_font, fill=TEXT)
            c.create_text(tx, cy + 15 * s, text=fit_text(sub_font, sub, fx2 - tx - 20 * s), anchor="w", font=sub_font,
                          fill=MUTED)
            self.rows.append((n, fx1, max(y1, top), fx2, y2))
            if y2 > top:
                app.hit(fx1, max(y1, top), fx2, y2, lambda n=n: self.choose(n))
        if self.query and not self.results:
            c.create_text(w / 2, top + 60 * s, text="Nichts gefunden – versuch es mit weniger Buchstaben.",
                          font=app.font(22), fill=MUTED)
        if not self.query:
            hint = app.font(19)
            texts = ("Tippe eine Liniennummer, z. B. 100, M10, U8, RE1, ICE 10 oder 873,",
                     "eine Haltestelle, z. B. Alexanderplatz oder Strausberg,",
                     "ein Flugziel wie Tokio oder eine Kreuzfahrt wie Fjorde.")
            if self.pick:
                texts = ("Tippe den Namen einer Haltestelle oder eines Bahnhofs,",
                         "z. B. Alexanderplatz, Zoologischer Garten, Potsdam Hauptbahnhof oder Strausberg.",
                         "Das Programm sucht dann die schnellste Verbindung.")
            for k, ln in enumerate(texts):
                c.create_text(w / 2, top + 50 * s + k * 34 * s, text=ln, font=hint, fill=MUTED)

        # Kopf und Suchfeld zuletzt, damit die Liste darunter verschwindet
        c.create_rectangle(0, hh, w, top - 4 * s, fill=BG, outline="")
        title = {"ziel": "Fahrt nach … Wohin möchtest du?", "start": "Von wo fährst du los?",
                 "heim": "Nach Hause von … Wo bist du gerade?"}.get(
            self.pick[0] if self.pick else "", "Suchen: Linie oder Haltestelle")
        hh, left = header(app, c, w, (HOMEWARD_COLOR if self.pick[0] == "heim" else ROUTE_COLOR) if self.pick
                          else SEARCH_COLOR, self.back)
        if self.pick and self.pick[0] == "heim":
            draw_house(c, left + 55 * s, hh / 2, 46 * s, "white")
        elif self.pick:
            draw_route_icon(c, left + 55 * s, hh / 2, 50 * s, "white")
        else:
            draw_magnifier(c, left + 55 * s, hh / 2, 50 * s, "white", max(2, 5 * s))
        c.create_text(left + 100 * s, hh / 2, text=title, anchor="w", font=app.font(30, "bold"), fill="white")
        self.draw_field(c, fx1, fy1, fx2, fy2)

    def draw_field(self, c, fx1, fy1, fx2, fy2):
        """Suchfeld mit Text und blinkender Schreibmarke."""
        app, s = self.app, self.app.s
        round_rect(c, fx1, fy1, fx2, fy2, 36 * s, fill="white", outline=SEARCH_COLOR, width=4 * s)
        draw_magnifier(c, fx1 + 40 * s, (fy1 + fy2) / 2, 34 * s, SEARCH_COLOR, max(2, 4 * s))
        f = app.font(30, "bold")
        tx = fx1 + 75 * s
        count = f"{len(self.results)}{'+' if len(self.results) >= SEARCH_MAX else ''} Treffer" if self.query else ""
        cf = app.font(16)
        right = fx2 - 30 * s - (cf.measure(count) + 20 * s if count else 0)
        if self.query:
            text = self.query
            while text and f.measure(text) > right - tx:
                text = text[1:]
            c.create_text(tx, (fy1 + fy2) / 2, text=text, anchor="w", font=f, fill=TEXT)
            cx = tx + f.measure(text) + 3 * s
        else:
            c.create_text(tx, (fy1 + fy2) / 2, text="Haltestelle …" if self.pick else "Linie oder Haltestelle …",
                          anchor="w", font=f, fill="#B8B2A6")
            cx = tx
        if int(time.monotonic() * 2) % 2 == 0:
            c.create_line(cx, fy1 + 18 * s, cx, fy2 - 18 * s, fill=SEARCH_COLOR, width=max(2, 3 * s))
        if count:
            c.create_text(fx2 - 30 * s, (fy1 + fy2) / 2, text=count, anchor="e", font=cf, fill=MUTED)

    def tick(self):
        return True                                                   # Schreibmarke blinkt

    def choose(self, n):
        if not 0 <= n < len(self.results):
            return
        self.selected = n
        res = self.results[n]
        app = self.app
        if self.pick:
            self.pick[1](res[1])
            return
        if res[0] == "linie":
            open_line(app, res[1], res[2], self)
            return
        options = app.transfers.options(res[1])
        if options:
            app.show(ChangeScreen(app, f"{res[2]}: Womit fährst du los?", options, lambda: app.show(self),
                                  "Los geht's mit {}!"))

    def back(self):
        if self.pick and len(self.pick) > 2 and self.pick[2]:
            self.pick[2]()
            return
        self.app.show(HomeScreen(self.app, HomeScreen.ROUTE if self.pick else HomeScreen.SEARCH))

    def key(self, k, char):
        n = len(self.results)
        if k == "BackSpace":
            self.set_query(self.query[:-1])
        elif k == "Escape":
            self.back()
            return
        elif k == "Down":
            self.selected = min(n - 1, self.selected + 1) if n else 0
        elif k == "Up":
            self.selected = max(0, self.selected - 1)
        elif k == "Next":
            self.selected = min(n - 1, self.selected + 6) if n else 0
        elif k == "Prior":
            self.selected = max(0, self.selected - 6)
        elif k in ("Return", "KP_Enter"):
            self.choose(self.selected)
            return
        elif char and char.isprintable() and len(self.query) < 40:
            self.set_query(self.query + char)
        else:
            return
        self.app.redraw()

    def wheel(self, delta):
        self.scroll -= delta
        self.app.redraw()

    def motion(self, x, y):
        for n, x1, y1, x2, y2 in self.rows:
            if x1 <= x <= x2 and y1 <= y <= y2 and n != self.selected:
                self.selected = n
                self.app.redraw()


# --------------------------------------------------------------------------
# „Fahrt nach …“: Route zu einem Zielbahnhof planen und abfahren
# --------------------------------------------------------------------------

ROUTE_KINDS = ("sbahn", "ubahn", "regio", "ice", "tram", "bus", "bbus", "faehre")
ROUTE_COLOR = "#D9822B"
CHANGE_MIN = 5          # Aufschlag je Einstieg (Umsteigen und Warten), damit nicht unnötig oft umgestiegen wird
WALK_M_PER_MIN = 70     # Gehtempo für Fußwege zwischen nahen Haltestellen
WALK_MAX_M = 400        # so weit wird höchstens zu Fuß gegangen (wie beim Umsteigen: 200 m, gleicher Name 400 m)
NIGHT_LINE = re.compile(r"^N\d")


class Router:
    """Schnellste Verbindung zwischen zwei Haltestellen über alle Linien (Dijkstra).

    Knoten sind Haltestellen (angekommen mit einem Fahrzeug bzw. zu Fuß) und „im Fahrzeug an Station i einer Linie“.
    Einsteigen kostet CHANGE_MIN, Fahren die Fahrzeit laut Fahrplan, ein Fußweg zu einer nahen Haltestelle
    1 Minute plus Gehzeit. Zweimal hintereinander zu Fuß geht nicht."""

    def __init__(self, data, kinds):
        self.data = data
        self.coords = data.get("coords", {})
        self.kinds = kinds
        self.served = collections.defaultdict(list)          # Haltestelle -> [(Verkehrsmittel, Nr., Richtung, i)]
        keys = set()
        for kind in kinds:
            for li, line in enumerate(data["lines"].get(kind, [])):
                if NIGHT_LINE.match(line["name"]) or not_running(line):
                    continue                    # Nachtbusse fahren nur nachts, U11 noch nicht, S45 und S6 nicht mehr
                for d, stops in enumerate(line["directions"]):
                    keys.update(stops)
                    for i, key in enumerate(stops[:-1]):
                        self.served[key].append((kind, li, d, i))
        self.grid = collections.defaultdict(list)
        for key in keys:
            p = self.coords.get(key)
            if p:
                self.grid[(int(p[0] / 0.004), int(p[1] / 0.006))].append(key)
        self.near_cache = {}

    def near(self, key):
        """Haltestellen zu Fuß erreichbar: bis 200 m, gleichnamige bis 400 m. [(Schlüssel, Meter)]"""
        if key not in self.near_cache:
            out = []
            p = self.coords.get(key)
            if p:
                name = base_name(self.data["stations"][key])
                gx, gy = int(p[0] / 0.004), int(p[1] / 0.006)
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        for other in self.grid.get((gx + dx, gy + dy), ()):
                            if other == key:
                                continue
                            d = distance_m(p, self.coords[other])
                            if d <= NEAR_M or (d <= WALK_MAX_M and base_name(self.data["stations"][other]) == name):
                                out.append((other, d))
            self.near_cache[key] = out
        return self.near_cache[key]

    def seg_time(self, kind, li, d, i):
        line = self.data["lines"][kind][li]
        times = line.get("times") or []
        t = times[d][i] if d < len(times) and i < len(times[d]) else None
        if t is None:
            return {"ice": 30, "regio": 6}.get(kind, 2)
        return max(0.5, t)                                     # „< 1 Min.“ zählt als halbe Minute

    def plan(self, start, goal, change_min=CHANGE_MIN, skip=()):
        """Liste der Schritte {"typ": "fahrt"|"fuss", …} und Gesamtdauer in Minuten – oder (None, 0).

        ``change_min``: Aufschlag je Einstieg bei der Suche (groß = möglichst wenig umsteigen);
        ``skip``: Verkehrsmittel, die nicht benutzt werden. Die Gesamtdauer rechnet immer mit CHANGE_MIN."""
        targets = {goal} | {k for k, _ in self.near(goal)}
        start_node = ("S", start)
        dist = {start_node: 0.0}
        prev = {}
        heap = [(0.0, 0, start_node)]
        count = 1
        found = None
        while heap:
            cost, _, node = heapq.heappop(heap)
            if cost > dist.get(node, float("inf")):
                continue
            edges = []
            if node[0] in ("S", "W"):
                key = node[1]
                if key in targets:
                    found = node
                    break
                if node[0] == "S":
                    edges += [(("W", other), 1 + m / WALK_M_PER_MIN, ("fuss", m)) for other, m in self.near(key)]
                edges += [(("L",) + s, change_min, ("ein",)) for s in self.served.get(key, ()) if s[0] not in skip]
            else:
                _, kind, li, d, i = node
                stops = self.data["lines"][kind][li]["directions"][d]
                if i + 1 < len(stops):
                    edges.append((("L", kind, li, d, i + 1), self.seg_time(kind, li, d, i), ("fahrt",)))
                edges.append((("S", stops[i]), 0.0, ("aus",)))
            for nxt, w, how in edges:
                c = cost + w
                if c < dist.get(nxt, float("inf")):
                    dist[nxt] = c
                    prev[nxt] = (node, how)
                    heapq.heappush(heap, (c, count, nxt))
                    count += 1
        if not found:
            return None, 0
        path = [(found, None)]
        while path[-1][0] in prev:
            path.append(prev[path[-1][0]])
        path.reverse()                                          # [(Knoten, wie man zum nächsten kam)]
        steps = []
        for (node, how), (nxt, _) in zip(path, path[1:]):
            if how[0] == "ein":
                _, kind, li, d, i = nxt
                steps.append({"typ": "fahrt", "kind": kind, "li": li, "d": d, "von": i, "bis": i, "min": 0.0})
            elif how[0] == "fahrt":
                steps[-1]["bis"] = nxt[4]
                steps[-1]["min"] += self.seg_time(nxt[1], nxt[2], nxt[3], nxt[4] - 1)
            elif how[0] == "fuss":
                steps.append({"typ": "fuss", "von": node[1], "nach": nxt[1], "min": 1 + how[1] / WALK_M_PER_MIN,
                              "m": how[1]})
        if found[1] != goal:                                   # das letzte Stück zum Ziel zu Fuß
            m = distance_m(self.coords[found[1]], self.coords[goal])
            steps.append({"typ": "fuss", "von": found[1], "nach": goal, "min": 1 + m / WALK_M_PER_MIN, "m": m})
        rides = [st for st in steps if st["typ"] == "fahrt"]
        total = sum(st["min"] for st in steps) + CHANGE_MIN * max(0, len(rides) - 1)
        return steps, total


def route_router(app):
    """Der Planer (einmal aufgebaut; ICE nur, wenn ICE-Umstiege gezeigt werden)."""
    kinds = tuple(k for k in ROUTE_KINDS if k != "ice" or app.show_ice())
    if getattr(app, "router", None) is None or app.router.kinds != kinds:
        app.router = Router(app.data, kinds)
    return app.router


def minutes_long(m):
    m = int(round(m))
    if m < 60:
        return f"{m} Min."
    return f"{m // 60} Std. {m % 60} Min." if m % 60 else f"{m // 60} Std."


class Journey:
    """Eine geplante Fahrt, die gerade abgefahren wird."""

    def __init__(self, app, start, goal, steps, total):
        self.app, self.start, self.goal, self.steps, self.total = app, start, goal, steps, total
        self.rides = [st for st in steps if st["typ"] == "fahrt"]
        self.leg = 0
        self.done = False
        self.plan_screen = None
        self.ride_screen = None

    def line(self, r):
        return self.app.data["lines"][r["kind"]][r["li"]]

    def stops(self, r):
        return self.line(r)["directions"][r["d"]]

    def stop_name(self, r, i):
        return self.app.data["stations"][self.stops(r)[i]]

    def walk_after(self, k):
        """Fußweg nach Teilstrecke k (oder None)."""
        n = -1
        for st in self.steps:
            if st["typ"] == "fahrt":
                n += 1
            elif n == k:
                return st
        return None

    def state(self, ride):
        """("vorher"|"unterwegs"|"umsteigen"|"ziel"|"daneben", Stationen bis zum Ausstieg)."""
        if not self.rides:
            return "ziel", 0
        r = self.rides[self.leg]
        if (ride.kind, ride.line_index, ride.direction) != (r["kind"], r["li"], r["d"]) or ride.line is not ride.full_line:
            return "daneben", 0
        if ride.index > r["bis"] or ride.depot:
            return "daneben", 0
        if ride.index == r["bis"]:
            return ("ziel" if self.leg == len(self.rides) - 1 else "umsteigen"), 0
        if ride.index < r["von"]:
            return "vorher", r["bis"] - ride.index
        return "unterwegs", r["bis"] - ride.index

    def minutes_done(self, ride):
        done = 0.0
        for k, r in enumerate(self.rides[:self.leg]):
            done += r["min"] + CHANGE_MIN + (self.walk_after(k) or {"min": 0})["min"]
        r = self.rides[self.leg] if self.rides else None
        if r and self.state(ride)[0] in ("unterwegs", "umsteigen", "ziel"):
            router = route_router(self.app)
            pos = min(ride.pos, r["bis"])
            for i in range(r["von"], r["bis"]):
                if pos >= i + 1:
                    done += router.seg_time(r["kind"], r["li"], r["d"], i)
                elif pos > i:
                    done += router.seg_time(r["kind"], r["li"], r["d"], i) * (pos - i)
        return min(done, self.total)

    def next_text(self):
        """„in die U7 Richtung Rudow“ für die nächste Teilstrecke."""
        r = self.rides[self.leg + 1]
        line = self.line(r)
        stops = self.stops(r)
        return f"{spoken_kind(r['kind'])}{line['name']} Richtung {self.app.data['stations'][stops[-1]]}"

    def on_arrive(self, ride):
        """Wird beim Erreichen einer Station aufgerufen: Hinweise zum Umsteigen und am Ziel."""
        state, left = self.state(ride)
        st = self.app.data["stations"]
        if state == "umsteigen":
            walk = self.walk_after(self.leg)
            where = f" Fußweg {minutes_text(round(walk['min']))} nach {st[walk['nach']]}." if walk else ""
            text = f"Hier umsteigen in {self.next_text()}!{where}"
            ride.say(text + " Drücke U.", 8)
            self.app.sound.speak(spoken_name(text.replace("!", ".")))
        elif state == "ziel":
            self.done = True
            ride.say(f"Ziel erreicht: {st[self.goal]}! Gut gemacht!", 8)
            self.app.sound.speak(f"Ziel erreicht: {spoken_name(st[self.goal])}. Gut gemacht!")
        elif state == "unterwegs" and left == 1:
            nxt = "Ziel" if self.leg == len(self.rides) - 1 else "Umsteigen"
            ride.say(f"Nächster Halt: {self.stop_name(self.rides[self.leg], self.rides[self.leg]['bis'])} – {nxt}!", 4)

    def board_next(self):
        """An der Umsteigestelle in die nächste Linie."""
        app = self.app
        self.leg += 1
        r = self.rides[self.leg]
        ride = RideScreen(app, r["kind"], r["li"], self.plan_screen)
        ride.direction, ride.index, ride.pos = r["d"], r["von"], float(r["von"])
        line = self.line(r)
        ride.say(f"Umgestiegen in {line['name']}! Richtung {app.data['stations'][self.stops(r)[-1]]}", 3)
        self.ride_screen = ride
        app.sound.stop()
        app.show(ride)
        app.animate()

    def start_ride(self):
        """Losfahren mit der ersten Teilstrecke (bzw. zurück in die laufende Fahrt)."""
        app = self.app
        if self.ride_screen:
            app.show(self.ride_screen)
            return
        self.leg = -1
        self.board_next()


def spoken_kind(kind):
    return {"tram": "Tram ", "bus": "Bus ", "bbus": "Bus ", "faehre": "Fähre ", "regio": "", "ice": ""}.get(kind, "")


def draw_route_bar(app, c, x1, y1, x2, y2, ride):
    """Routenleiste: alle Teilstrecken, die aktuelle hervorgehoben, Fortschritt, Restzeit und Hinweis."""
    jr = app.journey
    s = app.s
    st = app.data["stations"]
    round_rect(c, x1, y1, x2, y2, 14 * s, fill="#1B2430", outline=ROUTE_COLOR, width=max(2, 3 * s))
    state, left = jr.state(ride)
    done = jr.minutes_done(ride)
    rest = max(0, jr.total - done)
    # rechts: Knopf je nach Lage
    bf = app.font(15, "bold")
    label, cb = None, None
    if state == "umsteigen":
        label, cb = f"U  Umsteigen in {jr.line(jr.rides[jr.leg + 1])['name']} ▶", jr.board_next
    elif state == "daneben":
        label, cb = "P  Neu planen", ride.replan
    elif state == "ziel":
        ps = getattr(jr, "plan_screen", None)
        label, cb = "✓  Geschafft!", lambda: app.show(HomeScreen(app, ps.home_button if ps else HomeScreen.ROUTE))
    bx2 = x2 - 8 * s
    if label:
        bw = bf.measure(label) + 30 * s
        bx1 = bx2 - bw
        round_rect(c, bx1, y1 + 8 * s, bx2, y2 - 8 * s, (y2 - y1 - 16 * s) / 2, fill=ROUTE_COLOR, outline="")
        c.create_text((bx1 + bx2) / 2, (y1 + y2) / 2, text=label, font=bf, fill="white")
        app.hit(bx1, y1, bx2, y2, cb)
        bx2 = bx1 - 10 * s
    # links: Ziel und Linienschilder der Teilstrecken
    lf = app.font(11, "bold")
    c.create_text(x1 + 14 * s, y1 + 14 * s, text="FAHRT NACH", anchor="w", font=lf, fill=ROUTE_COLOR)
    nf = app.font(15, "bold")
    c.create_text(x1 + 14 * s, y1 + 33 * s, text=fit_text(nf, st[jr.goal], 170 * s), anchor="w", font=nf, fill="white")
    x = x1 + 200 * s
    cy = y1 + 22 * s
    mini = app.font(12, "bold")
    for k, r in enumerate(jr.rides):
        line = jr.line(r)
        w = max(22 * 1.6 * s, mini.measure(line["name"]) + 22 * 0.6 * s)
        if x + w > bx2 - 150 * s:
            c.create_text(x, cy, text="…", anchor="w", font=mini, fill="#B8C4D0")
            break
        if k == jr.leg and not jr.done:
            round_rect(c, x - 4 * s, cy - 15 * s, x + w + 4 * s, cy + 15 * s, 8 * s, fill="", outline="#FFE58A",
                       width=max(2, 3 * s))
        draw_badge(c, x, cy, line["name"], line["color"] if k >= jr.leg or jr.done else "#5A6A7C", r["kind"], 22 * s,
                   mini)
        x += w + 6 * s
        if k < len(jr.rides) - 1:
            c.create_text(x + 2 * s, cy, text="›", anchor="w", font=mini, fill="#B8C4D0")
            x += 14 * s
    # Fortschrittsbalken
    px1, px2 = x1 + 200 * s, bx2 - 150 * s
    if px2 < x + 10 * s:
        px2 = max(px1 + 40 * s, bx2 - 10 * s)
    py = y2 - 13 * s
    round_rect(c, px1, py - 4 * s, max(px1 + 40 * s, px2), py + 4 * s, 4 * s, fill="#3A4A5C", outline="")
    frac = 1.0 if jr.done else (done / jr.total if jr.total else 0)
    if frac > 0:
        round_rect(c, px1, py - 4 * s, px1 + max(8 * s, (max(px1 + 40 * s, px2) - px1) * frac), py + 4 * s, 4 * s,
                   fill=ROUTE_COLOR, outline="")
    # Hinweis
    r = jr.rides[jr.leg] if jr.rides else None
    if state == "ziel":
        hint = "Ziel erreicht!"
    elif state == "umsteigen":
        hint = "Hier umsteigen!"
    elif state == "daneben":
        hint = "Nicht auf deiner Route"
    elif state == "vorher":
        hint = f"Fahre bis {jr.stop_name(r, r['von'])}"
    else:
        what = "Ziel" if jr.leg == len(jr.rides) - 1 else "Umsteigen"
        hint = f"{what} in {left} Station{'en' if left != 1 else ''}"
    hf = app.font(13, "bold")
    c.create_text(bx2, y1 + 15 * s, text=hint, anchor="e", font=hf, fill="#FFE58A")
    c.create_text(bx2, y1 + 32 * s, text=f"noch ca. {minutes_long(rest)}", anchor="e", font=app.font(12), fill="#B8C4D0")


# Routen zur Auswahl: Name, Aufschlag je Einstieg bei der Suche, Verkehrsmittel, die nicht benutzt werden
ROUTE_OPTIONS = [("Schnellste", CHANGE_MIN, ()),
                 ("Wenig umsteigen", 25, ()),
                 ("Ohne RE und ICE", CHANGE_MIN, ("regio", "ice"))]


class RoutePlanScreen(Screen):
    """Übersicht der geplanten Fahrt: mehrere Routen zur Auswahl, Teilstrecken, Umstiege, Gesamtdauer."""

    def __init__(self, app, start, goal, home_button=None):
        super().__init__(app)
        self.start, self.goal = start, goal
        # von welchem Knopf im Hauptmenü die Fahrt kommt („Fahrt nach …“ oder „Nach Hause von …“)
        self.home_button = HomeScreen.ROUTE if home_button is None else home_button
        self.scroll = 0.0
        # Routen nach den verschiedenen Kriterien; kommt dieselbe Route mehrmals heraus, steht sie nur einmal da
        self.options = []                                    # [Namen, Schritte, Dauer]
        if start != goal:
            router = route_router(app)
            for name, change_min, skip in ROUTE_OPTIONS:
                steps, total = router.plan(start, goal, change_min, skip)
                if not steps:
                    continue
                sig = [(r["kind"], r["li"], r["d"], r["von"], r["bis"]) for r in steps if r["typ"] == "fahrt"]
                same = next((o for o in self.options if o[3] == sig), None)
                if same:
                    same[0].append(name)
                else:
                    self.options.append([[name], steps, total, sig])
        self.choice = 0
        self.select(0)

    def select(self, n):
        """Route ``n`` aus der Auswahl übernehmen (eine schon laufende Fahrt bleibt, bis man neu losfährt)."""
        if self.options and 0 <= n < len(self.options):
            self.choice = n
            _, self.steps, self.total, _ = self.options[n]
        else:
            self.steps, self.total = [], 0
        self.scroll = 0.0
        current = getattr(self, "journey", None)
        if current is not None and self.app.journey is current and current.steps is self.steps:
            return
        self.journey = Journey(self.app, self.start, self.goal, self.steps, self.total) if self.steps else None
        if self.journey:
            self.journey.plan_screen = self

    def active(self):
        return self.journey is not None and self.app.journey is self.journey

    def draw(self, c, w, h):
        app, s = self.app, self.app.s
        st = app.data["stations"]
        hh = HEADER_H * s
        x1, x2 = 30 * s, w - 30 * s
        # Zusammenfassung
        y = hh + 20 * s
        round_rect(c, x1, y, x2, y + 150 * s, 22 * s, fill=CARD, outline=ROUTE_COLOR, width=3 * s)
        lf, bf = app.font(15, "bold"), app.font(24, "bold")
        c.create_text(x1 + 24 * s, y + 26 * s, text="VON", anchor="w", font=lf, fill=MUTED)
        c.create_text(x1 + 80 * s, y + 26 * s, text=fit_text(bf, st[self.start], (x2 - x1) * 0.5), anchor="w", font=bf,
                      fill=TEXT)
        c.create_text(x1 + 24 * s, y + 64 * s, text="NACH", anchor="w", font=lf, fill=MUTED)
        c.create_text(x1 + 80 * s, y + 64 * s, text=fit_text(bf, st[self.goal], (x2 - x1) * 0.5), anchor="w", font=bf,
                      fill=TEXT)
        if self.journey:
            changes = len(self.journey.rides) - 1
            summary = f"ca. {minutes_long(self.total)}"
            sub = "ohne Umsteigen" if changes == 0 else f"{changes}× umsteigen"
        else:
            summary, sub = ("Du bist schon da!", "") if self.start == self.goal else ("Keine Verbindung gefunden", "")
        c.create_text(x1 + 24 * s, y + 112 * s, text=summary, anchor="w", font=app.font(30, "bold"), fill=ROUTE_COLOR)
        c.create_text(x1 + 30 * s + app.font(30, "bold").measure(summary), y + 116 * s, text="  " + sub, anchor="w",
                      font=app.font(20), fill=TEXT)
        # Knöpfe rechts in der Zusammenfassung
        bx = x2 - 24 * s
        buttons = []
        if self.journey:
            buttons.append(("▶  Weiterfahren" if self.active() else "▶  Los geht's!", self.go, True))
        buttons += [("Ziel ändern", self.change_goal, False), ("Start ändern", self.change_start, False)]
        f = app.font(18, "bold")
        for k, (label, cb, main) in enumerate(buttons):
            bw = f.measure(label) + 40 * s
            by = y + 20 * s + k * 42 * s if not main else y + 20 * s
            if main:
                bw, bh, by = max(bw, 220 * s), 70 * s, y + 40 * s
                round_rect(c, bx - bw, by, bx, by + bh, 35 * s, fill=ROUTE_COLOR, outline="")
                c.create_text(bx - bw / 2, by + bh / 2, text=label, font=app.font(22, "bold"), fill="white")
                app.hit(bx - bw, by, bx, by + bh, cb)
                bx -= bw + 20 * s
            else:
                bh = 44 * s
                by = y + 20 * s + (k - (1 if self.journey else 0)) * 58 * s
                round_rect(c, bx - bw, by, bx, by + bh, 22 * s, fill="white", outline=ROUTE_COLOR, width=2 * s)
                c.create_text(bx - bw / 2, by + bh / 2, text=label, font=f, fill=ROUTE_COLOR)
                app.hit(bx - bw, by, bx, by + bh, cb)
        # Routen zur Auswahl
        oy = y + 166 * s
        if len(self.options) > 1:
            gap = 16 * s
            ow = (x2 - x1 - gap * (len(self.options) - 1)) / len(self.options)
            mini = app.font(12, "bold")
            for n, (names, steps, total, sig) in enumerate(self.options):
                ox = x1 + n * (ow + gap)
                sel = n == self.choice
                round_rect(c, ox, oy, ox + ow, oy + 96 * s, 18 * s, fill=HIGHLIGHT if sel else CARD,
                           outline=ROUTE_COLOR if sel else "#EEE6D2", width=(5 if sel else 2) * s)
                c.create_text(ox + 16 * s, oy + 20 * s, text=fit_text(app.font(16, "bold"), f"{n + 1}  " + " · ".join(names),
                                                                    ow - 30 * s),
                              anchor="w", font=app.font(16, "bold"), fill=ROUTE_COLOR)
                rides = [st for st in steps if st["typ"] == "fahrt"]
                ch = len(rides) - 1
                c.create_text(ox + 16 * s, oy + 46 * s, text=fit_text(app.font(17, "bold"), f"ca. {minutes_long(total)} · "
                              + ("ohne Umsteigen" if ch == 0 else f"{ch}× umsteigen"), ow - 30 * s),
                              anchor="w", font=app.font(17, "bold"), fill=TEXT)
                bx_ = ox + 16 * s
                for r in rides:
                    line = app.data["lines"][r["kind"]][r["li"]]
                    bw_ = max(22 * 1.6 * s, mini.measure(line["name"]) + 22 * 0.6 * s)
                    if bx_ + bw_ > ox + ow - 30 * s:
                        c.create_text(bx_, oy + 76 * s, text="…", anchor="w", font=mini, fill=MUTED)
                        break
                    draw_badge(c, bx_, oy + 76 * s, line["name"], line["color"], r["kind"], 22 * s, mini)
                    bx_ += bw_ + 5 * s
                app.hit(ox, oy, ox + ow, oy + 96 * s, lambda n=n: self.choose(n))
            oy += 110 * s
        # Teilstrecken
        top = oy + 4 * s
        row_y = top - self.scroll
        tf, sf, badge_font = app.font(21, "bold"), app.font(16), app.font(24, "bold")
        jr = self.journey
        items = []
        for k, step in enumerate(self.steps):
            items.append(step)
            nxt = self.steps[k + 1] if k + 1 < len(self.steps) else None
            if step["typ"] == "fahrt" and nxt and nxt["typ"] == "fahrt":
                items.append({"typ": "um"})
        content_h = 0
        for it in items:
            hgt = (86 if it["typ"] == "fahrt" else 44) * s
            if top - 1 <= row_y < h:                         # nur unterhalb der Auswahl zeichnen
                if it["typ"] == "fahrt":
                    line = app.data["lines"][it["kind"]][it["li"]]
                    stops = line["directions"][it["d"]]
                    k = jr.rides.index(it) if jr else 0
                    now = self.active() and k == jr.leg and not jr.done
                    past = self.active() and (k < jr.leg or jr.done)
                    round_rect(c, x1, row_y, x2, row_y + hgt - 10 * s, 18 * s, fill=HIGHLIGHT if now else CARD,
                               outline=ROUTE_COLOR if now else "#EEE6D2", width=(4 if now else 2) * s)
                    cy = row_y + (hgt - 10 * s) / 2
                    draw_mode_sign(c, app, it["kind"], x1 + 40 * s, cy, 44 * s)
                    bw = draw_badge(c, x1 + 78 * s, cy, line["name"], line["color"] if not past else "#B8B2A6", it["kind"],
                                    46 * s, badge_font)
                    tx = x1 + 78 * s + bw + 20 * s
                    n = it["bis"] - it["von"]
                    title = f"{st[stops[it['von']]]}  →  {st[stops[it['bis']]]}"
                    c.create_text(tx, cy - 14 * s, text=fit_text(tf, title, x2 - tx - 170 * s), anchor="w", font=tf,
                                  fill=MUTED if past else TEXT)
                    c.create_text(tx, cy + 16 * s, text=fit_text(sf, f"Richtung {st[stops[-1]]} · {n} Station"
                                                                     f"{'en' if n != 1 else ''}", x2 - tx - 170 * s),
                                  anchor="w", font=sf, fill=MUTED)
                    c.create_text(x2 - 24 * s, cy, text=("✓ " if past else "") + minutes_long(it["min"]), anchor="e",
                                  font=app.font(20, "bold"), fill=MUTED if past else TEXT)
                elif it["typ"] == "fuss":
                    c.create_text(x1 + 40 * s, row_y + 17 * s, text=f"Zu Fuß {round(it['m'])} m nach {st[it['nach']]} "
                                                                     f"· ca. {minutes_text(round(it['min']))}",
                                  anchor="w", font=sf, fill=TEXT)
                else:
                    c.create_text(x1 + 40 * s, row_y + 17 * s, text="⇄  Umsteigen (ca. 5 Min.)", anchor="w", font=sf,
                                  fill=MUTED)
            row_y += hgt
            content_h += hgt
        self.max_scroll = max(0, content_h - (h - top) + 20 * s)
        # Kopf zuletzt
        c.create_rectangle(0, hh, w, y - 2 * s, fill=BG, outline="")
        homeward = self.homeward()
        hh, left = header(app, c, w, HOMEWARD_COLOR if homeward else ROUTE_COLOR, self.back)
        if homeward:
            draw_house(c, left + 55 * s, hh / 2, 46 * s, "white")
        else:
            draw_route_icon(c, left + 55 * s, hh / 2, 50 * s, "white")
        title = ("Nach Hause von " + st[self.start]) if homeward else ("Fahrt nach " + st[self.goal])
        c.create_text(left + 100 * s, hh / 2, text=fit_text(app.font(30, "bold"), title, w - left - 130 * s),
                      anchor="w", font=app.font(30, "bold"), fill="white")

    def homeward(self):
        """Fahrt zum Startbahnhof über „Nach Hause von …“?"""
        return self.home_button == HomeScreen.HOMEWARD and self.goal == self.app.home_station()

    def go(self):
        if not self.journey:
            return
        if not self.active():
            self.app.journey = self.journey
        self.journey.start_ride()

    def change_goal(self):
        self.app.show(SearchScreen(self.app, "", pick=("ziel", lambda key: self.app.show(
            RoutePlanScreen(self.app, self.start, key, self.home_button)), lambda: self.app.show(self))))

    def change_start(self):
        self.app.show(SearchScreen(self.app, "", pick=("start", lambda key: self.app.show(
            RoutePlanScreen(self.app, key, self.goal, self.home_button)), lambda: self.app.show(self))))

    def back(self):
        self.app.sound.stop()
        self.app.show(HomeScreen(self.app, self.home_button))

    def choose(self, n):
        self.select(n)
        self.app.redraw()

    def key(self, k, char):
        if k in KEYS_BACK:
            self.back()
        elif k in ("Return", "KP_Enter", "space"):
            self.go()
        elif k in ("Left", "Right") and self.options:
            self.choose((self.choice + (1 if k == "Right" else -1)) % len(self.options))
        elif char and char in "123"[:len(self.options)]:
            self.choose(int(char) - 1)
        elif char in ("z", "Z"):
            self.change_goal()
        elif char in ("s", "S"):
            self.change_start()
        elif k == "Down":
            self.wheel(-60 * self.app.s)
        elif k == "Up":
            self.wheel(60 * self.app.s)

    def wheel(self, delta):
        self.scroll = max(0.0, min(getattr(self, "max_scroll", 0), self.scroll - delta))
        self.app.redraw()


def draw_route_icon(c, cx, cy, size, color):
    """Symbol für „Fahrt nach …“: Fähnchen am Ziel."""
    w = max(2, size * 0.08)
    c.create_line(cx - size * 0.2, cy + size * 0.42, cx - size * 0.2, cy - size * 0.42, fill=color, width=w)
    c.create_polygon(cx - size * 0.2, cy - size * 0.42, cx + size * 0.32, cy - size * 0.26, cx - size * 0.2,
                     cy - size * 0.08, fill=color, outline="")
    c.create_oval(cx - size * 0.42, cy + size * 0.3, cx + size * 0.02, cy + size * 0.46, fill="", outline=color, width=w)


# --------------------------------------------------------------------------
# Türen auf (Taste Ö): Blick in den Innenraum, Fahrgäste steigen ein und aus
# --------------------------------------------------------------------------

DOOR_KEYS = ("ö", "Ö", "o", "O")
ROT_T = 0.8             # Sekunden für das Umdrehen in den Innenraum
DOOR_T = 0.7            # Sekunden zum Öffnen bzw. Schließen der Türen
DOORS_X = (0.22, 0.70)  # Türmitten (Anteil der Breite)
DOOR_W = 0.16
# Plätze im Innenraum: Sitzplätze und zwei Stehplätze an den Haltestangen
SLOTS = [(0.05, "sit"), (0.38, "sit"), (0.46, "sit"), (0.54, "sit"), (0.86, "sit"), (0.94, "sit"),
         (0.33, "stand"), (0.59, "stand")]
IN_Y, OUT_Y, OUT_S = 0.95, 0.80, 0.72    # Fußhöhe drinnen/draußen, Größe draußen (weiter weg)
SKIN = ["#F2C9A8", "#E0AC85", "#C68B5E", "#8D5A3B", "#F5D6BC"]
HAIR = ["#2B1E16", "#5A3A22", "#C9A15A", "#8C8C8C", "#B5442A", "#111111"]
SHIRT = ["#E8483B", "#3D8BD4", "#F2B233", "#2F9E5B", "#8E6BBF", "#F07FA8", "#FFFFFF", "#2BA59B", "#F28C28"]
PANTS = ["#2F3E5C", "#3A3A3A", "#6B5A4A", "#4F6D8A", "#7A4E8C"]
INTERIOR = {   # Wand, Sitze, Haltestangen, Türflügel
    "sbahn": ("#ECE7DC", "#B5121B", "#F2B233", "#C9CED6"),
    "ubahn": ("#EFEAE0", "#2F5597", "#F7D117", "#F7D117"),
    "tram": ("#F2EEE6", "#C9302C", "#F7D117", "#D5D9DE"),
    "bus": ("#EEEEEE", "#2F4E8C", "#F7D117", "#D5D9DE"),
    "bbus": ("#EEEEEE", "#8C1C2C", "#C9CED6", "#D5D9DE"),
    "regio": ("#ECECEC", "#2F5A9E", "#A8AEB5", "#D7001D"),
    "ice": ("#F4F4F4", "#59636F", "#A8AEB5", "#D5D9DE"),
    "faehre": ("#EFE9DC", "#1F6FA8", "#B8BEC6", "#F7D117"),
}


def random_look(rng):
    return {"skin": rng.choice(SKIN), "hair": rng.choice(HAIR), "shirt": rng.choice(SHIRT), "pants": rng.choice(PANTS),
            "size": rng.choice((0.68, 0.74, 0.95, 1.0, 1.0, 1.05)), "hat": rng.random() < 0.2}


def draw_person(c, x, yf, u, look, pose="stand", phase=0.0):
    """Mensch von vorn; ``yf`` = Füße (beim Sitzen: Sitzfläche), ``u`` = Größe eines Erwachsenen in Pixeln."""
    u *= look["size"]
    lw = max(1, u * 0.075)
    if pose == "sit":
        hip = yf
        for dx in (-0.06, 0.06):
            c.create_line(x + dx * u, hip, x + dx * u, hip + 0.24 * u, fill=look["pants"], width=lw, capstyle="round")
            c.create_oval(x + dx * u - 0.05 * u, hip + 0.22 * u, x + dx * u + 0.05 * u, hip + 0.27 * u, fill="#2B2B2B",
                          outline="")
        top = hip - 0.36 * u
    else:
        hip = yf - 0.44 * u
        swing = math.sin(phase) * 0.07 * u if pose == "walk" else 0.0
        for dx, sw in ((-0.06, swing), (0.06, -swing)):
            c.create_line(x + dx * u, hip, x + dx * u + sw, yf - 0.03 * u, fill=look["pants"], width=lw, capstyle="round")
            c.create_oval(x + dx * u + sw - 0.05 * u, yf - 0.05 * u, x + dx * u + sw + 0.05 * u, yf, fill="#2B2B2B",
                          outline="")
        top = hip - 0.36 * u
    arm = math.sin(phase) * 0.06 * u if pose == "walk" else 0.0
    for dx, sw in ((-0.15, -arm), (0.15, arm)):
        c.create_line(x + dx * u, top + 0.06 * u, x + dx * u * 1.1 + sw, top + 0.32 * u, fill=look["shirt"], width=lw,
                      capstyle="round")
    round_rect(c, x - 0.14 * u, top, x + 0.14 * u, hip + 0.03 * u, 0.06 * u, fill=look["shirt"], outline="")
    hy = top - 0.11 * u
    c.create_oval(x - 0.1 * u, hy - 0.11 * u, x + 0.1 * u, hy + 0.11 * u, fill=look["skin"], outline="")
    if look["hat"]:
        c.create_rectangle(x - 0.12 * u, hy - 0.08 * u, x + 0.12 * u, hy - 0.04 * u, fill=look["pants"], outline="")
        c.create_oval(x - 0.09 * u, hy - 0.17 * u, x + 0.09 * u, hy - 0.04 * u, fill=look["pants"], outline="")
    else:
        c.create_oval(x - 0.105 * u, hy - 0.125 * u, x + 0.105 * u, hy - 0.01 * u, fill=look["hair"], outline="")
    c.create_oval(x - 0.045 * u, hy - 0.01 * u, x - 0.02 * u, hy + 0.015 * u, fill="#2B2B2B", outline="")
    c.create_oval(x + 0.02 * u, hy - 0.01 * u, x + 0.045 * u, hy + 0.015 * u, fill="#2B2B2B", outline="")


def follow(segments, t):
    """Weg aus Abschnitten (Dauer, von, nach, Haltung): (x, y, Größe, Haltung) zur Zeit t – oder None."""
    for dur, a, b, pose in segments:
        if t < dur or dur == float("inf"):
            f = 0.0 if dur in (0, float("inf")) else max(0.0, t / dur)
            return tuple(a[i] + (b[i] - a[i]) * f for i in range(3)) + (pose,)
        t -= dur
    return None


class Doors:
    """Türen eines Fahrzeugs an einer Station: umdrehen, Türen auf, Leute steigen ein und aus."""

    def __init__(self, ride):
        self.ride = ride
        self.t0 = time.monotonic()
        self.closing_at = None
        key = ride.stops[ride.index]
        rng = random.Random(f"{key}-{ride.line['name']}-{ride.door_count}")
        ride.door_count += 1
        last = ride.index == len(ride.stops) - 1 and not ride.ring
        busy = min(3, len(ride.transfer_options()) // 3)
        # wer aussteigt (an der Endstation alle), wer bleibt
        leaving = [r for r in ride.riders if last or rng.random() < 0.4]
        self.stay = [r for r in ride.riders if r not in leaving]
        free = [i for i in range(len(SLOTS)) if i not in {r["slot"] for r in self.stay}]
        rng.shuffle(free)
        n_in = 0 if last else min(len(free), rng.randint(1, 3) + busy)
        entering = [{"look": random_look(rng), "slot": free[i]} for i in range(n_in)]
        self.movers = []
        start = ROT_T + DOOR_T
        for k, r in enumerate(leaving):
            self.movers.append(self.path(r, "out", start + 0.7 * k, rng))
        for k, r in enumerate(entering):
            self.movers.append(self.path(r, "in", start + 0.6 + 0.8 * k, rng))
        self.done_at = max([sum(seg[0] for seg in m["segs"] if seg[0] != float("inf")) for m in self.movers] + [start])
        ride.riders = self.stay + entering
        # Leute, die auf dem Bahnsteig warten und nicht einsteigen
        self.crowd = [(rng.uniform(0.02, 0.98), random_look(rng)) for _ in range(rng.randint(1, 3))]

    def path(self, rider, way, start, rng):
        sx, pose = SLOTS[rider["slot"]]
        dx = min(DOORS_X, key=lambda d: abs(d - sx))
        side = rng.choice((-1, 1))
        outside = (dx + side * 0.09, OUT_Y, OUT_S)
        door_out, door_in = (dx, OUT_Y, OUT_S), (dx, IN_Y, 1.0)
        seat = (sx, IN_Y, 1.0)
        walk_in = 0.3 + abs(sx - dx) * 2.5
        if way == "in":
            segs = [(start, outside, outside, "stand"), (0.6, outside, door_out, "walk"), (0.5, door_out, door_in, "walk"),
                    (walk_in, door_in, seat, "walk"), (float("inf"), seat, seat, pose)]
        else:
            away = (dx + side * 0.3, OUT_Y, OUT_S)
            segs = [(start, seat, seat, pose), (walk_in, seat, door_in, "walk"), (0.5, door_in, door_out, "walk"),
                    (1.2, door_out, away, "walk")]
        return {"look": rider["look"], "segs": segs, "start": start, "way": way, "seed": rng.random() * 6}

    @property
    def t(self):
        return time.monotonic() - self.t0

    def rotation(self):
        """0 = Ansicht von vorher, 1 = Innenraum."""
        if self.closing_at is not None:
            return 1 - smooth((self.t - self.closing_at - DOOR_T) / ROT_T)
        return smooth(self.t / ROT_T)

    def opening(self):
        """0 = Türen zu, 1 = ganz offen."""
        if self.closing_at is not None:
            return 1 - min(1.0, (self.t - self.closing_at) / DOOR_T)
        return min(1.0, max(0.0, (self.t - ROT_T) / DOOR_T))

    def busy(self):
        return self.closing_at is None and self.t < self.done_at

    def finished(self):
        return self.closing_at is not None and self.t >= self.closing_at + DOOR_T + ROT_T

    def close(self):
        self.closing_at = self.t

    def animating(self):
        return self.closing_at is not None or self.t < self.done_at + 0.2

    # --- Zeichnen ---
    def draw(self, c, w, h):
        ride, app, s = self.ride, self.ride.app, self.ride.app.s
        p = self.rotation()
        if p < 1:
            # Umdrehen: die bisherige Ansicht schiebt sich zur Seite, der Innenraum kommt nach
            ride.draw_view(c, w, h)
            c.move("all", -p * w, 0)
            last = (c.find_all() or (0,))[-1]
            self.draw_inside(c, w, h)
            for item in c.find_all():
                if item > last:
                    c.move(item, (1 - p) * w, 0)
            app.hits = []
        else:
            self.draw_inside(c, w, h)

    def draw_inside(self, c, w, h):
        ride, app, s = self.ride, self.ride.app, self.ride.app.s
        kind = ride.kind
        st = app.data["stations"]
        name = st[ride.stops[ride.index]]
        top_h, bottom_h = 112 * s, 120 * s
        x1, y1, x2, y2 = 0, top_h, w, h - bottom_h
        W, H = x2 - x1, y2 - y1
        X = lambda f: x1 + f * W
        Y = lambda f: y1 + f * H
        wall, seat_col, pole, leaf = INTERIOR.get(kind, INTERIOR["sbahn"])
        t = self.t

        self.draw_outside(c, x1, y1, x2, y2, name)
        u = 0.55 * H
        # Leute draußen (nur durch Fenster und Türen zu sehen)
        for fx, look in self.crowd:
            draw_person(c, X(fx), Y(OUT_Y), u * OUT_S, look)
        people_in = []
        for m in self.movers:
            pos = follow(m["segs"], t)
            if pos is None:
                continue
            fx, fy, sc, pose = pos
            if sc < 0.86:
                draw_person(c, X(fx), Y(fy), u * sc, m["look"], pose, t * 9 + m["seed"])
            else:
                people_in.append((fx, fy, sc, pose, m["look"], m["seed"]))

        # Wand mit Fenstern und Türöffnungen
        win_top, win_bot, door_top = 0.16, 0.48, 0.14
        doors = [(X(d - DOOR_W / 2), X(d + DOOR_W / 2)) for d in DOORS_X]
        c.create_rectangle(x1, y1, x2, Y(win_top), fill=wall, outline="")
        cols = [x1] + [v for d in doors for v in d] + [x2]
        for a, b in zip(cols[0::2], cols[1::2]):                 # Wandstücke zwischen den Türen
            c.create_rectangle(a, Y(win_bot), b, Y(0.82), fill=wall, outline="")
            n = 1 if a > x1 and b < x2 else max(1, round((b - a) / (0.13 * W)))   # zwischen den Türen ein großes Fenster
            for k in range(n + 1):                                # Fensterpfosten
                px = a + (b - a) * k / n
                c.create_rectangle(px - 0.008 * W, Y(win_top), px + 0.008 * W, Y(win_bot), fill=wall, outline="")
            c.create_rectangle(a, Y(win_top) - 2 * s, b, Y(win_top) + 3 * s, fill=darker(wall, 0.85), outline="")
        for a, b in doors:                                        # Türrahmen
            c.create_rectangle(a - 0.012 * W, Y(door_top) - 0.012 * W, b + 0.012 * W, Y(door_top), fill="#5F6670",
                               outline="")
            c.create_rectangle(a - 0.012 * W, Y(door_top), a, Y(0.82), fill="#5F6670", outline="")
            c.create_rectangle(b, Y(door_top), b + 0.012 * W, Y(0.82), fill="#5F6670", outline="")
            # Türflügel gleiten zur Seite
            o = self.opening()
            half = (b - a) / 2
            for lx1, lx2 in ((a - o * half * 0.95, a + half - o * half * 0.95), (a + half + o * half * 0.95, b + o * half * 0.95)):
                c.create_rectangle(lx1, Y(door_top), lx2, Y(0.82), fill=leaf, outline=darker(leaf, 0.7), width=max(1, 2 * s))
                c.create_rectangle(lx1 + half * 0.18, Y(door_top + 0.05), lx2 - half * 0.18, Y(0.5), fill="#BFD9EE",
                                   outline=darker(leaf, 0.7))
            # Lampe über der Tür: blinkt beim Öffnen und Schließen
            moving = 0 < o < 1
            lamp = "#FF9A1F" if moving and int(t * 6) % 2 == 0 else "#7A5A2A"
            cx = (a + b) / 2
            c.create_oval(cx - 7 * s, Y(door_top) - 0.012 * W - 14 * s, cx + 7 * s, Y(door_top) - 0.012 * W, fill=lamp,
                          outline="")
        # Decke: Haltestange und Griffe, Werbeflächen
        c.create_line(x1, Y(0.09), x2, Y(0.09), fill=pole, width=max(2, 5 * s))
        for k in range(14):
            gx = X((k + 0.5) / 14)
            c.create_line(gx, Y(0.09), gx, Y(0.13), fill="#6B7079", width=max(1, 2 * s))
            c.create_oval(gx - 6 * s, Y(0.13), gx + 6 * s, Y(0.13) + 12 * s, fill="", outline="#6B7079", width=max(1, 2 * s))
        for fx in (0.04, 0.36, 0.84):
            c.create_rectangle(X(fx), Y(0.015), X(fx + 0.12), Y(0.065), fill="#FFFFFF", outline=darker(wall, 0.8))
            c.create_rectangle(X(fx + 0.01), Y(0.025), X(fx + 0.05), Y(0.055), fill=MODE[kind][2], outline="")
        # Boden
        c.create_rectangle(x1, Y(0.82), x2, y2, fill="#5C5F66", outline="")
        for k in range(1, 4):
            c.create_line(x1, Y(0.82 + k * 0.045), x2, Y(0.82 + k * 0.045), fill="#52555C", width=max(1, s))
        # Sitze
        for fx, pose in SLOTS:
            if pose != "sit":
                continue
            round_rect(c, X(fx - 0.035), Y(0.5), X(fx + 0.035), Y(0.72), 8 * s, fill=seat_col, outline=darker(seat_col, 0.7))
            for k in range(3):                                    # Muster im Sitzbezug
                c.create_oval(X(fx - 0.02 + k * 0.02) - 2 * s, Y(0.58) - 2 * s, X(fx - 0.02 + k * 0.02) + 2 * s,
                              Y(0.58) + 2 * s, fill=tint(seat_col, 0.5), outline="")
            round_rect(c, X(fx - 0.04), Y(0.7), X(fx + 0.04), Y(0.75), 6 * s, fill=darker(seat_col, 0.85), outline="")
        # Haltestangen neben den Türen
        for a, b in doors:
            for px in (a - 0.03 * W, b + 0.03 * W):
                c.create_line(px, Y(0.09), px, y2, fill=pole, width=max(3, 7 * s))
        # Fahrgäste drinnen: sitzend, stehend, gehend
        for r in self.stay:
            fx, pose = SLOTS[r["slot"]]
            draw_person(c, X(fx), Y(0.71) if pose == "sit" else Y(IN_Y), u, r["look"], pose)
        for fx, fy, sc, pose, look, seed in sorted(people_in, key=lambda q: q[1]):
            yy = Y(0.71) if pose == "sit" else Y(fy)
            draw_person(c, X(fx), yy, u * sc, look, pose, t * 9 + seed)

        self.draw_bars(c, w, h, top_h, bottom_h, name)

    def draw_outside(self, c, x1, y1, x2, y2, name):
        """Was man durch Fenster und Türen sieht: Bahnsteig, Haltestelle oder Straße."""
        ride, app, s = self.ride, self.ride.app, self.ride.app.s
        kind = ride.kind
        W, H = x2 - x1, y2 - y1
        X = lambda f: x1 + f * W
        Y = lambda f: y1 + f * H
        level = ride.levels[ride.index] if kind not in ("tram", "bus", "faehre", "bbus") else "ground"
        if level == "tunnel":
            c.create_rectangle(x1, y1, x2, Y(0.82), fill="#E6DFC8", outline="")
            for k in range(0, 60):
                c.create_line(X(k / 60), y1, X(k / 60), Y(0.7), fill="#D6CEB4")
            for k in range(0, 14):
                c.create_line(x1, Y(k * 0.05), x2, Y(k * 0.05), fill="#D6CEB4")
            c.create_rectangle(x1, Y(0.34), x2, Y(0.38), fill=ride.line["color"], outline="")
            sign_bg, sign_fg = "#0A3E7A", "white"
        else:
            for i, col in enumerate(("#8EC3EC", "#A9D2F1", "#C4E1F6")):
                c.create_rectangle(x1, Y(i * 0.15), x2, Y((i + 1) * 0.15) + 1, fill=col, outline="")
            if kind in ("tram", "bus"):
                for k in range(8):                               # Häuser auf der anderen Straßenseite
                    hx = X(k / 8)
                    col = ["#E8C9A0", "#D9A68C", "#C7D3DD", "#E6DDB8"][k % 4]
                    c.create_rectangle(hx, Y(0.12 + 0.04 * (k % 3)), hx + W / 8 + 1, Y(0.7), fill=col, outline="")
                    for wy in (0.24, 0.38, 0.52):
                        for wx in (0.2, 0.6):
                            c.create_rectangle(hx + W / 8 * wx, Y(wy), hx + W / 8 * (wx + 0.2), Y(wy + 0.07),
                                               fill="#7E97AD", outline="")
                sign_bg, sign_fg = "#F2D21B", "#0F6B3A"
            elif kind == "bbus":
                c.create_rectangle(x1, Y(0.42), x2, Y(0.58), fill="#9CC17F", outline="")      # Wiese
                c.create_rectangle(x1, Y(0.42), x2, Y(0.46), fill="#E8D44D", outline="")      # Rapsfeld dahinter
                for k in range(3):                               # Dorfhäuser mit roten Dächern
                    hx, hw = X(0.06 + k * 0.34), 0.15 * W
                    c.create_rectangle(hx, Y(0.36), hx + hw, Y(0.58), fill=["#F2EEE6", "#E8C9A0", "#D9A68C"][k],
                                       outline="")
                    c.create_polygon(hx - 0.01 * W, Y(0.36), hx + hw / 2, Y(0.2), hx + hw + 0.01 * W, Y(0.36),
                                     fill="#B5432F", outline="")
                    for wx in (0.15, 0.6):
                        c.create_rectangle(hx + hw * wx, Y(0.42), hx + hw * (wx + 0.22), Y(0.5), fill="#7E97AD",
                                           outline="")
                for k in range(4):                               # Bäume der Allee
                    tx = X(0.23 + k * 0.34)
                    c.create_rectangle(tx - 3 * s, Y(0.4), tx + 3 * s, Y(0.58), fill="#6B4A2E", outline="")
                    c.create_oval(tx - 0.05 * W, Y(0.18), tx + 0.05 * W, Y(0.44), fill="#5E9C46", outline="")
                sign_bg, sign_fg = "#F2D21B", "#0F6B3A"
            elif kind == "faehre":
                for k in range(12):                              # Bäume am anderen Ufer
                    tx = X((k + 0.3) / 12)
                    c.create_oval(tx - 0.05 * W, Y(0.3), tx + 0.05 * W, Y(0.54), fill=["#5E9C46", "#4F8F3F"][k % 2],
                                  outline="")
                c.create_rectangle(x1, Y(0.5), x2, Y(0.56), fill="#7FAF62", outline="")
                sign_bg, sign_fg = "#F2D21B", "#0F6B3A"
            else:
                for k in range(12):                              # Bäume hinter dem Bahnsteig
                    tx = X((k + 0.3) / 12)
                    c.create_oval(tx - 0.05 * W, Y(0.36), tx + 0.05 * W, Y(0.6), fill="#6E9E58", outline="")
                c.create_rectangle(x1, Y(0.0), x2, Y(0.05), fill="#6B7079", outline="")      # Bahnsteigdach
                sign_bg, sign_fg = ("#00703C", "white") if kind == "sbahn" else ("#0A1E6E", "white")
            if kind == "faehre":                                 # Wasser mit Wellen
                c.create_rectangle(x1, Y(0.56), x2, Y(0.7), fill="#4C95C5", outline="")
                for k in range(16):
                    wx = X(rnd(k, 24))
                    c.create_line(wx, Y(0.58 + 0.1 * rnd(k, 25)), wx + 0.05 * W, Y(0.58 + 0.1 * rnd(k, 25)),
                                  fill="#8CC6E8", width=max(1, 3 * s))
            else:
                c.create_rectangle(x1, Y(0.58), x2, Y(0.7), fill="#B9B4AA", outline="")
        if kind == "faehre":                                     # Anleger aus Holzbohlen
            c.create_rectangle(x1, Y(0.7), x2, Y(0.82), fill=PIER, outline="")
            for k in range(1, 40):
                c.create_line(X(k / 40), Y(0.7), X(k / 40), Y(0.8), fill="#8A6542", width=max(1, 2 * s))
            c.create_rectangle(x1, Y(0.80), x2, Y(0.82), fill=PIER_SIDE, outline="")
        else:
            c.create_rectangle(x1, Y(0.7), x2, Y(0.82), fill="#A9A49A", outline="")          # Bahnsteig / Gehweg
            c.create_rectangle(x1, Y(0.80), x2, Y(0.82),
                               fill="#F2D21B" if level == "tunnel" or kind in ("sbahn", "ubahn", "regio", "ice") else "#8C877D",
                               outline="")
        # Stationsschild, durch das mittlere Fenster zu sehen
        f = app.font(22, "bold")
        text = fit_text(f, name, 0.14 * W)
        tw = f.measure(text) + 24 * s
        cx = X(0.46)                                   # mitten im großen Fenster zwischen den Türen
        round_rect(c, cx - tw / 2, Y(0.2), cx + tw / 2, Y(0.2) + 50 * s, 8 * s, fill=sign_bg, outline="white",
                   width=3 * s)
        c.create_text(cx, Y(0.2) + 25 * s, text=text, font=f, fill=sign_fg)
        if kind in ("tram", "bus", "faehre", "bbus"):  # Haltestellenschild mit „H“
            hx = X(0.86)
            c.create_line(hx, Y(0.24), hx, Y(0.8), fill="#8C877D", width=max(2, 4 * s))
            c.create_oval(hx - 22 * s, Y(0.2) - 22 * s, hx + 22 * s, Y(0.2) + 22 * s, fill="#F2D21B", outline="#0F6B3A",
                          width=3 * s)
            c.create_text(hx, Y(0.2), text="H", font=app.font(24, "bold"), fill="#0F6B3A")

    def draw_bars(self, c, w, h, top_h, bottom_h, name):
        ride, app, s = self.ride, self.ride.app, self.ride.app.s
        frame = "#2B2F36"
        c.create_rectangle(0, 0, w, top_h, fill=frame, outline="")
        c.create_rectangle(0, h - bottom_h, w, h, fill=frame, outline="")
        # Anzeige oben wie im Führerstand
        dx1, dx2, dy1, dy2 = 220 * s, w - 220 * s, 12 * s, top_h - 20 * s
        round_rect(c, dx1, dy1, dx2, dy2, 10 * s, fill="#0B0B0B", outline="#45494F", width=3 * s)
        bw = draw_badge(c, dx1 + 16 * s, (dy1 + dy2) / 2, ride.line["name"], ride.line["color"], ride.kind, 46 * s,
                        app.font(24, "bold"))
        tx = dx1 + 16 * s + bw + 18 * s
        tw = dx2 - tx - 14 * s
        big, small = app.font(26, "bold"), app.font(19, "bold")
        c.create_text(tx, dy1 + 24 * s, text=fit_text(big, "Hier ist: " + name, tw), anchor="w", font=big, fill=LED)
        text, until = ride.message
        if self.closing_at is not None:
            second = "Türen schließen – Vorsicht!"
        elif text and time.monotonic() < until:
            second = text
        elif self.busy():
            second = "Bitte ein- und aussteigen …"
        else:
            second = f"Fahrgäste: {len(ride.riders)} · Türen schließen: Ö"
        c.create_text(tx, dy2 - 20 * s, text=fit_text(small, second, tw), anchor="w", font=small, fill="#FFD27A")
        bw2, bh2 = 180 * s, 50 * s
        by = (top_h - 8 * s - bh2) / 2
        round_rect(c, 20 * s, by, 20 * s + bw2, by + bh2, 25 * s, fill="#454A53", outline="")
        c.create_text(20 * s + bw2 / 2, by + bh2 / 2, text="◀  Zurück", font=app.font(18, "bold"), fill="white")
        app.hit(20 * s, by, 20 * s + bw2, by + bh2, ride.back)
        # Knöpfe unten
        cy, r = h - bottom_h / 2 - 8 * s, min(38 * s, bottom_h * 0.32)
        closing = self.closing_at is not None
        for k, (sym, label, cb, color) in enumerate((("Ö", "Türen zu", ride.toggle_open, "#2BA59B"),
                                                     ("T", "Signal", ride.doors, "#E8483B"),
                                                     ("V", "Ansage", ride.announce, "#3D8BD4"))):
            round_button(app, c, w / 2 + (k - 1) * 160 * s, cy, r, color, sym, label, not closing, cb,
                         glow=k == 0 and not self.busy() and not closing)


class App:
    def __init__(self, root, data):
        self.root = root
        add_flights(data)
        add_cruises(data)
        add_space(data)
        add_sea(data)
        add_coach(data)
        self.data = data
        self.canvas = tk.Canvas(root, bg=BG, highlightthickness=0)
        self.canvas.pack(fill="both", expand=True)
        self.s = 1.0
        self.hits = []
        self.fonts = {}
        self.family = self.pick_family()
        self.animating = False
        self.transfers = Transfers(data)
        self.maps = {}
        self.time_cache = {}
        self.settings = self.load_settings()
        self.today = datetime.date.today()   # für Weihnachtsschlitten und Silvester-Feuerwerk im Cockpit
        self.cockpit = False    # Cockpit-Ansicht beim Fahren (Taste F), bleibt beim Umsteigen erhalten
        self.journey = None     # geplante Fahrt („Fahrt nach …“), die gerade abgefahren wird
        self.sound = SoundPlayer()
        root.bind("<Destroy>", lambda e: self.sound.stop() if e.widget is root else None)

        root.bind("<Key>", self.on_key)
        root.bind("<F11>", lambda e: root.attributes("-fullscreen", not root.attributes("-fullscreen")))
        self.canvas.bind("<Configure>", lambda e: self.redraw())
        self.canvas.bind("<Button-1>", self.on_click)
        self.canvas.bind("<Motion>", self.on_motion)
        self.canvas.bind("<MouseWheel>", self.on_wheel)
        self.canvas.bind("<Button-4>", lambda e: self.screen.wheel(80 * self.s))
        self.canvas.bind("<Button-5>", lambda e: self.screen.wheel(-80 * self.s))
        self.screen = HomeScreen(self)

    def load_settings(self):
        try:
            return json.loads(settings_file().read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def save_settings(self):
        try:
            path = settings_file()
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(self.settings, ensure_ascii=False, indent=2), encoding="utf-8")
        except OSError as e:
            print("Einstellungen konnten nicht gespeichert werden:", e, file=sys.stderr)

    def separate_modes(self):
        """Ankreuzfeld im Hauptmenü, standardmäßig an."""
        return self.settings.get("separate_modes", True)

    def real_time(self):
        """Fahrten zwischen den Stationen dauern so lange wie laut Fahrplan (Minuten statt Sekunden)."""
        return self.settings.get("real_time", False)

    def show_ice(self):
        """Ankreuzfeld „Zeige ICE-Umstiege“, standardmäßig an."""
        return self.settings.get("show_ice", True)

    def transfer_kinds(self, kind):
        """Verkehrsmittel, in die man von ``kind`` aus umsteigen kann (None = alle)."""
        # alle Gruppen, zu denen das Verkehrsmittel gehört (die Fähre gehört zu beiden)
        kinds = [k for k in MODE_ORDER if any(kind in g and k in g for g in MODE_GROUPS)] \
            if self.separate_modes() else MODE_ORDER
        if not self.show_ice():
            kinds = [k for k in kinds if k != "ice"]
        return None if len(kinds) == len(MODE_ORDER) else kinds

    def home_station(self):
        """Gespeicherter Startbahnhof, sonst Lichterfelde Ost."""
        stations = self.data["stations"]
        key = self.settings.get("home_station")
        if key in stations:
            return key
        for k, name in stations.items():
            if name == DEFAULT_HOME:
                return k
        return next(iter(stations))

    def travel_times(self, line):
        """(von, nach) -> Minuten für eine Linie, aus beiden Richtungen."""
        key = id(line)
        if key not in self.time_cache:
            pairs = {}
            for stops, row in zip(line["directions"], line.get("times", [])):
                for a, b, v in zip(stops, stops[1:], row):
                    if v is not None:
                        pairs[(a, b)] = v
            self.time_cache[key] = pairs
        return self.time_cache[key]

    def network_map(self, kind):
        if kind not in self.maps:
            self.maps[kind] = NetworkMap(self.data, kind)
        return self.maps[kind]

    def pick_family(self):
        available = set(tkfont.families(self.root))
        for fam in ("Arial Rounded MT Bold", "Avenir Next", "Helvetica Neue", "Segoe UI", "Inter", "DejaVu Sans",
                    "Helvetica", "Arial"):
            if fam in available:
                return fam
        return "TkDefaultFont"

    def font(self, size, weight="normal"):
        px = max(8, round(size * self.s))
        key = (px, weight)
        if key not in self.fonts:
            # Negative Größe = Pixel, damit es auf allen Systemen gleich aussieht
            self.fonts[key] = tkfont.Font(root=self.root, family=self.family, size=-px, weight=weight)
        return self.fonts[key]

    def hit(self, x1, y1, x2, y2, callback):
        self.hits.append((x1, y1, x2, y2, callback))

    def show(self, screen):
        self.screen = screen
        self.redraw()

    def redraw(self):
        c = self.canvas
        w, h = max(c.winfo_width(), 300), max(c.winfo_height(), 300)
        self.s = max(0.55, min(w / 1280, h / 800))
        c.delete("all")
        self.hits = []
        c.create_rectangle(0, 0, w, h, fill=BG, outline="")
        self.screen.draw(c, w, h)

    def animate(self):
        if not self.animating:
            self.animating = True
            self.root.after(16, self._frame)

    def _frame(self):
        self.animating = False
        running = self.screen.tick()
        self.redraw()
        if running:
            self.animate()

    def on_key(self, e):
        self.screen.key(e.keysym, e.char)

    def on_click(self, e):
        for x1, y1, x2, y2, cb in reversed(self.hits):
            if x1 <= e.x <= x2 and y1 <= e.y <= y2:
                cb()
                return

    def on_motion(self, e):
        self.screen.motion(e.x, e.y)

    def on_wheel(self, e):
        # macOS liefert kleine Werte, Windows Vielfache von 120
        delta = e.delta if sys.platform == "darwin" else e.delta / 120
        self.screen.wheel(delta * 60 * self.s)


def main():
    try:
        data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        print(f"Datendatei fehlt: {DATA_FILE}\nBitte zuerst 'python3 tools/build_data.py' ausführen.")
        sys.exit(1)

    root = tk.Tk()
    root.title("Berlin fährt!")
    root.geometry("1280x800")
    root.minsize(800, 560)
    root.configure(bg=BG)
    App(root, data)
    if sys.platform == "darwin":
        # Fenster nach vorne holen, wenn per Doppelklick gestartet
        root.lift()
        root.attributes("-topmost", True)
        root.after(300, lambda: root.attributes("-topmost", False))
    root.mainloop()


if __name__ == "__main__":
    main()
