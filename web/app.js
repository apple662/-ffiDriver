/* Berlin fährt! – Browser-Version.
 *
 * Dieselben Bildschirme und Funktionen wie bahnfahren.py, gezeichnet auf ein <canvas>.
 * Läuft ohne Server: index.html einfach im Browser öffnen.
 * Daten: window.BERLIN_DATA (data.js), Töne: window.BERLIN_SOUNDS (sounds.js),
 * beide erzeugt von tools/build_web.py.
 */
"use strict";

const PARENT_KEY = "F10";                   // Elterntaste: Startbahnhof festlegen
const DEFAULT_HOME = "S Lichterfelde Ost";  // Startbahnhof, solange nichts anderes gespeichert ist
const SETTINGS_KEY = "berlin-faehrt-einstellungen";

const BG = "#FFF8E7";
const CARD = "#FFFFFF";
const SHADOW = "#E9DFC7";
const TEXT = "#2B2B2B";
const MUTED = "#9A9488";
const HIGHLIGHT = "#FFE58A";
const PANEL = "#1E2A38";
const HEADER_H = 96;
const ROW_H = 66;

const MODES = [
  // Schlüssel, Name, Farbe des Verkehrsmittels, Farbe des Fahrzeugs
  ["sbahn", "S-Bahn", "#008D4F", ["#B5121B", "#F2B233"]],
  ["ubahn", "U-Bahn", "#115D91", ["#F7D117", "#3A3A3A"]],
  ["tram", "Straßenbahn", "#CC0A22", ["#F7D117", "#FFFFFF"]],
  ["bus", "Bus", "#A5027D", ["#F7D117", "#3A3A3A"]],
  ["bbus", "Bus Brandenburg", "#C8102E", ["#F4F4F4", "#C8102E"]],     // weiß-rot wie die Landesfarben
  ["regio", "Regionalbahn", "#4B5563", ["#D7001D", "#FFFFFF"]],
  ["ice", "ICE", "#EC0016", ["#F4F4F4", "#EC0016"]],
  ["faehre", "Fähre", "#0080BA", ["#F7D117", "#FFFFFF"]],      // gelber Rumpf, weißer Aufbau
  ["flug", "Flugzeug", "#1C6DD0", ["#FFFFFF", "#1C6DD0"]],
  ["schiff", "Kreuzfahrt", "#1F3A68", ["#FFFFFF", "#1F3A68"]],
  ["rakete", "Rakete", "#3B2F7A", ["#C9CED6", "#2A2B30"]],    // Edelstahl und schwarze Hitzeschutzkacheln
  ["uboot", "U-Boot", "#0B5E86", ["#F7C325", "#D9930A"]],     // gelbes Forschungs-U-Boot
  ["reisebus", "Reisebus", "#00838F", ["#FFFFFF", "#00838F"]],  // Doppelstock-Reisebus, weiß mit Petrol
];
const MODE = Object.fromEntries(MODES.map(m => [m[0], m]));

const KEYS_NEXT = new Set(["Down", "Right", "space"]);
const KEYS_PREV = new Set(["Up", "Left"]);
const KEYS_OK = new Set(["Return", "space"]);
const KEYS_BACK = new Set(["Escape", "BackSpace"]);

const FONT_FAMILY = '"Arial Rounded MT Bold", "Avenir Next", "Helvetica Neue", "Segoe UI", Inter, ' +
  '"DejaVu Sans", Helvetica, Arial, sans-serif';

const now = () => performance.now() / 1000;

// --------------------------------------------------------------------------
// Zeichenhilfen
// --------------------------------------------------------------------------

function hexRgb(color) {
  return [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
}

function hex(r, g, b) {
  return "#" + [r, g, b].map(v => Math.max(0, Math.min(255, Math.floor(v))).toString(16).padStart(2, "0")).join("").toUpperCase();
}

function textColorFor(bg) {
  const [r, g, b] = hexRgb(bg);
  return 0.299 * r + 0.587 * g + 0.114 * b > 170 ? "#000000" : "#FFFFFF";
}

function darker(color, f = 0.7) {
  const [r, g, b] = hexRgb(color);
  return hex(r * f, g * f, b * f);
}

/** Helle Farben (z. B. das Gelb der U4) auf weißem Grund abdunkeln, damit man sie gut erkennt. */
function readable(color) {
  return textColorFor(color) === "#000000" ? darker(color, 0.6) : color;
}

/** Mischt color mit Weiß (f = 0 → Farbe, f = 1 → weiß). */
function tint(color, f) {
  const [r, g, b] = hexRgb(color);
  return hex(r + (255 - r) * f, g + (255 - g) * f, b + (255 - b) * f);
}

function roundRectPoints(x1, y1, x2, y2, r) {
  r = Math.max(0, Math.min(r, (x2 - x1) / 2, (y2 - y1) / 2));
  const pts = [];
  for (const [cx, cy, a0] of [[x2 - r, y1 + r, -90], [x2 - r, y2 - r, 0], [x1 + r, y2 - r, 90], [x1 + r, y1 + r, 180]]) {
    for (let i = 0; i < 7; i++) {
      const a = (a0 + i * 15) * Math.PI / 180;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  return pts;
}

function circlePoints(cx, cy, r, n = 24) {
  const pts = [];
  for (let i = 0; i < n; i++) pts.push([cx + r * Math.cos(2 * Math.PI * i / n), cy + r * Math.sin(2 * Math.PI * i / n)]);
  return pts;
}

/** Schrift mit Pixelgröße; misst Text über eine eigene Zeichenfläche. */
class Font {
  constructor(px, weight) {
    this.px = px;
    this.css = `${weight === "bold" ? "bold " : ""}${px}px ${FONT_FAMILY}`;
    this.cache = new Map();
  }
  measure(text) {
    let w = this.cache.get(text);
    if (w === undefined) {
      Font.ctx.font = this.css;
      w = Font.ctx.measureText(text).width;
      this.cache.set(text, w);
    }
    return w;
  }
  linespace() {
    return Math.round(this.px * 1.21);
  }
}
Font.ctx = document.createElement("canvas").getContext("2d");

/** Dünne Schicht über dem Canvas mit denselben Befehlen wie im Tk-Original. */
class Painter {
  constructor(ctx) {
    this.ctx = ctx;
  }
  path(pts, close) {
    const ctx = this.ctx;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (close) ctx.closePath();
  }
  polygon(pts, o = {}) {
    if (pts.length < 2) return;
    const ctx = this.ctx;
    this.path(pts, true);
    if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); }
    if (o.outline) {
      ctx.strokeStyle = o.outline;
      ctx.lineWidth = o.width || 1;
      ctx.lineJoin = "round";
      ctx.stroke();
    }
  }
  roundRect(x1, y1, x2, y2, r, o) {
    this.polygon(roundRectPoints(x1, y1, x2, y2, r), o);
  }
  rect(x1, y1, x2, y2, fill) {
    this.ctx.fillStyle = fill;
    this.ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
  }
  oval(x1, y1, x2, y2, o = {}) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, 2 * Math.PI);
    if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); }
    if (o.outline) { ctx.strokeStyle = o.outline; ctx.lineWidth = o.width || 1; ctx.stroke(); }
  }
  /** Linie durch Punkte [x, y] oder ein flaches Array [x1, y1, x2, y2, …]. */
  line(pts, o = {}) {
    if (typeof pts[0] === "number") {
      const p = [];
      for (let i = 0; i + 1 < pts.length; i += 2) p.push([pts[i], pts[i + 1]]);
      pts = p;
    }
    const ctx = this.ctx;
    this.path(pts, false);
    ctx.strokeStyle = o.fill || "#000";
    ctx.lineWidth = o.width || 1;
    ctx.lineCap = o.cap || "butt";
    ctx.lineJoin = o.join || "miter";
    if (o.dash) ctx.setLineDash(o.dash);
    ctx.stroke();
    if (o.dash) ctx.setLineDash([]);
  }
  /** Text wie Tk create_text: anchor center, w, e, nw. */
  text(x, y, text, font, fill, anchor = "center") {
    const ctx = this.ctx;
    ctx.font = font.css;
    ctx.fillStyle = fill;
    ctx.textAlign = anchor === "w" || anchor === "nw" ? "left" : anchor === "e" ? "right" : "center";
    ctx.textBaseline = anchor === "nw" ? "top" : "middle";
    ctx.fillText(text, x, y);
  }
}

function drawVehicle(c, kind, cx, cy, length, flip = false) {
  if (kind === "flug") return drawPlane(c, cx, cy + length * 0.02, length * 1.05, 0, flip);
  if (kind === "faehre") return drawFerry(c, cx, cy, length, flip);
  if (kind === "rakete") return drawRocketIcon(c, cx, cy, length);
  if (kind === "uboot") return drawSubIcon(c, cx, cy, length);
  if (kind === "reisebus") return drawCoachIcon(c, cx, cy, length, flip);
  if (kind === "schiff") {
    const wy = cy + 0.12 * length;
    drawCruiseShip(c, cx, wy, length, SHIP_COLORS[1], 0, flip);
    const pts = [];
    for (let x = 0; x <= 20; x++) pts.push([cx + (x / 20 * 1.16 - 0.58) * length, wy + (0.01 + 0.012 * Math.sin(x * 1.9)) * length]);
    c.polygon(pts.concat([[cx + 0.58 * length, wy + 0.06 * length], [cx - 0.58 * length, wy + 0.06 * length]]), { fill: "#4FA3D9" });
    c.line(pts, { fill: "#BFE2F7", width: Math.max(1, length / 110) });
    return;
  }
  const [body, accent] = MODE[kind][3];
  if (kind === "bbus") kind = "bus";       // gleiche Bauform wie der Berliner Bus, nur andere Farben
  const mx = flip ? -1 : 1;
  const T = pts => pts.map(([x, y]) => [cx + mx * x * length, cy + y * length]);
  const poly = (pts, o) => c.polygon(T(pts), o);

  const outline = darker(body, 0.55);
  const lw = Math.max(1, length / 90);
  const h = { bus: 0.34, regio: 0.40 }[kind] || 0.30;
  const top = -h / 2, bottom = h / 2 - 0.04;
  const wheelR = kind !== "bus" ? 0.045 : 0.06;

  // Stromabnehmer der Straßenbahn
  if (kind === "tram") {
    c.line(T([[-0.05, top], [0.05, top - 0.09], [-0.03, top - 0.12], [0.12, top - 0.12]]),
      { fill: "#555555", width: Math.max(1, length / 60) });
  }
  // Räder
  for (const wx of kind !== "bus" ? [-0.32, -0.22, 0.22, 0.32] : [-0.3, 0.3]) {
    poly(circlePoints(wx, bottom, wheelR, 12), { fill: "#333333" });
  }
  // Wagenkasten (der ICE hat vorne eine spitze Nase)
  if (kind === "ice") {
    poly([[-0.46, top], [0.2, top], [0.38, top + 0.04], [0.5, bottom - 0.07], [0.5, bottom - 0.02],
      [0.47, bottom], [-0.46, bottom], [-0.5, bottom - 0.04], [-0.5, top + 0.04]], { fill: body, outline: "#9AA0A6", width: lw });
  } else {
    poly(roundRectPoints(-0.5, top, 0.5, bottom, kind === "bus" ? 0.05 : 0.09), { fill: body, outline, width: lw });
  }
  // Zierstreifen
  if (kind === "sbahn") {
    poly([[-0.49, top + 0.005], [0.47, top + 0.005], [0.49, top + 0.06], [-0.49, top + 0.06]], { fill: accent });
  } else {
    poly([[-0.49, bottom - 0.05], [0.49, bottom - 0.05], [0.48, bottom - 0.02], [-0.48, bottom - 0.02]], { fill: accent });
  }
  // Fenster (der Regionalzug ist ein Doppelstockwagen: zwei Fensterreihen)
  const win = "#CFE8FF";
  let wy1 = top + 0.07, wy2 = top + 0.07 + (kind !== "bus" ? 0.10 : 0.12);
  let xs = kind !== "bus" ? [-0.42, -0.27, -0.12, 0.03, 0.18] : [-0.44, -0.29, -0.14, 0.01, 0.16];
  if (kind === "ice") xs = [-0.44, -0.3, -0.16, 0.06];
  let rows = [[wy1, wy2]];
  if (kind === "regio") {
    wy1 = top + 0.05; wy2 = top + 0.13;
    rows = [[wy1, wy2], [top + 0.18, top + 0.26]];
  }
  for (const [ry1, ry2] of rows) {
    for (const wx of xs) poly(roundRectPoints(wx, ry1, wx + 0.11, ry2, 0.015), { fill: win, outline, width: lw / 2 });
  }
  // Frontscheibe
  if (kind === "ice") poly([[0.26, wy1], [0.36, wy1 + 0.01], [0.44, wy2 + 0.01], [0.3, wy2 + 0.01]], { fill: "#2B3440" });
  else poly(roundRectPoints(0.33, wy1, 0.47, wy2 + 0.03, 0.03), { fill: win, outline, width: lw / 2 });
  // Tür
  const door = kind !== "bus" ? [-0.06, 0.04] : [0.29, 0.36];
  poly([[door[0], wy1], [door[1], wy1], [door[1], bottom - 0.055], [door[0], bottom - 0.055]],
    { fill: darker(body, 0.85), outline: kind === "ice" ? "#9AA0A6" : outline, width: lw / 2 });
  // Scheinwerfer
  poly(circlePoints(0.47, bottom - 0.07, 0.018, 10), { fill: "#FFF6B0" });
}

/** Fähre in Seitenansicht, im Wasser: gelber Rumpf, weißer Aufbau, Steuerhaus vorn (rechts). */
function drawFerry(c, cx, cy, length, flip = false) {
  const [hull, cabin] = MODE.faehre[3];
  const blue = MODE.faehre[2];
  const mx = flip ? -1 : 1;
  const T = pts => pts.map(([x, y]) => [cx + mx * x * length, cy + y * length]);
  const poly = (pts, o) => c.polygon(T(pts), o);
  const lw = Math.max(1, length / 90);
  const grey = "#7A808A";
  // Fahnenmast mit blauer Fahne
  c.line(T([[-0.3, -0.2], [-0.3, -0.37]]), { fill: "#555555", width: Math.max(1, length / 80) });
  poly([[-0.3, -0.37], [-0.2, -0.345], [-0.3, -0.32]], { fill: blue });
  // Aufbau mit Fensterreihe und Tür
  poly(roundRectPoints(-0.38, -0.2, 0.24, -0.02, 0.03), { fill: cabin, outline: grey, width: lw });
  for (const wx of [-0.34, -0.23, -0.12, -0.01]) {
    poly(roundRectPoints(wx, -0.17, wx + 0.085, -0.09, 0.012), { fill: "#CFE8FF", outline: grey, width: lw / 2 });
  }
  poly([[0.1, -0.17], [0.16, -0.17], [0.16, -0.03], [0.1, -0.03]], { fill: "#E3E6EA", outline: grey, width: lw / 2 });
  // Rettungsring
  poly(circlePoints(0.2, -0.1, 0.026, 12), { fill: "#E8483B" });
  poly(circlePoints(0.2, -0.1, 0.012, 10), { fill: cabin });
  // Steuerhaus mit großer Scheibe nach vorn
  poly(roundRectPoints(0.02, -0.3, 0.22, -0.2, 0.02), { fill: cabin, outline: grey, width: lw });
  poly([[0.06, -0.28], [0.2, -0.28], [0.21, -0.22], [0.06, -0.22]], { fill: "#2B3440" });
  // Reling auf dem Vordeck
  c.line(T([[0.24, -0.06], [0.44, -0.06]]), { fill: grey, width: Math.max(1, length / 120) });
  for (const rx of [0.29, 0.34, 0.39, 0.44]) c.line(T([[rx, -0.06], [rx, -0.02]]), { fill: grey, width: Math.max(1, length / 160) });
  // Rumpf mit blauem Streifen, der Bug zeigt nach vorn
  poly([[-0.48, -0.02], [0.5, -0.02], [0.43, 0.11], [-0.44, 0.11]], { fill: hull, outline: darker(hull, 0.6), width: lw });
  poly([[-0.475, 0.015], [0.485, 0.015], [0.475, 0.04], [-0.465, 0.04]], { fill: blue });
  // Wasser mit kleinen Wellen
  const pts = [];
  for (let x = 0; x <= 20; x++) pts.push([x / 20 * 1.16 - 0.58, 0.085 + 0.012 * Math.sin(x * 1.9)]);
  poly(pts.concat([[0.58, 0.15], [-0.58, 0.15]]), { fill: "#4FA3D9" });
  c.line(T(pts), { fill: "#BFE2F7", width: Math.max(1, length / 110) });
}

/** Das bekannte Berliner Zeichen: grünes S, blaues U, Schilder für Tram, Bus und Regionalzug. */
function drawModeSign(c, app, kind, cx, cy, size) {
  const color = MODE[kind][2];
  const r = size / 2;
  const s = app.s;
  if (kind === "sbahn") {
    c.oval(cx - r, cy - r, cx + r, cy + r, { fill: color });
    c.text(cx, cy, "S", app.font(size / s * 0.62, "bold"), "white");
  } else if (kind === "ubahn") {
    c.roundRect(cx - r, cy - r, cx + r, cy + r, size * 0.08, { fill: color });
    c.text(cx, cy, "U", app.font(size / s * 0.62, "bold"), "white");
  } else if (kind === "ice") {
    c.roundRect(cx - r, cy - r, cx + r, cy + r, size * 0.22, { fill: color });
    c.text(cx, cy, "ICE", app.font(size / s * 0.36, "bold"), "white");
  } else if (kind === "flug") {
    c.roundRect(cx - r, cy - r, cx + r, cy + r, size * 0.22, { fill: color });
    c.polygon(planeTopPoints(cx, cy, size * 0.78, Math.PI / 4), { fill: "white" });
  } else if (kind === "bbus") {
    // rotes Schild mit „Bus“ und darunter „BB“ für Brandenburg
    c.roundRect(cx - r, cy - r, cx + r, cy + r, size * 0.22, { fill: color });
    c.text(cx, cy - r * 0.22, "Bus", app.font(size / s * 0.34, "bold"), "white");
    c.roundRect(cx - r * 0.62, cy + r * 0.22, cx + r * 0.62, cy + r * 0.72, size * 0.06, { fill: "white" });
    c.text(cx, cy + r * 0.47, "BB", app.font(size / s * 0.2, "bold"), color);
  } else if (kind === "schiff") {
    c.roundRect(cx - r, cy - r, cx + r, cy + r, size * 0.22, { fill: color });
    drawAnchor(c, cx, cy, r, "white", Math.max(2, size * 0.07));
  } else if (kind === "reisebus") {
    // Reisebus von der Seite, weiß auf Petrol, mit zwei Fensterreihen
    c.roundRect(cx - r, cy - r, cx + r, cy + r, size * 0.22, { fill: color });
    c.roundRect(cx - 0.7 * r, cy - 0.5 * r, cx + 0.72 * r, cy + 0.36 * r, size * 0.06, { fill: "white" });
    c.rect(cx - 0.6 * r, cy - 0.4 * r, cx + 0.5 * r, cy - 0.2 * r, color);
    c.rect(cx - 0.6 * r, cy - 0.08 * r, cx + 0.2 * r, cy + 0.1 * r, color);
    c.rect(cx + 0.55 * r, cy - 0.4 * r, cx + 0.68 * r, cy + 0.1 * r, color);
    for (const wx of [-0.45, -0.25, 0.45]) {
      c.oval(cx + (wx - 0.12) * r, cy + 0.26 * r, cx + (wx + 0.12) * r, cy + 0.5 * r, { fill: "#2B2B2B", outline: "white", width: Math.max(1, size * 0.02) });
    }
  } else if (kind === "uboot") {
    // gelbes U-Boot unter Wasser mit Luftblasen
    c.roundRect(cx - r, cy - r, cx + r, cy + r, size * 0.22, { fill: color });
    c.line([[cx - r, cy - 0.45 * r], [cx + r, cy - 0.45 * r]], { fill: "#5FB4DA", width: Math.max(1, size * 0.03) });
    for (const [bx, by, br] of [[0.42, -0.28, 0.06], [0.52, -0.5, 0.045], [0.38, -0.7, 0.035]]) {
      c.oval(cx + (bx - br) * r, cy + (by - br) * r, cx + (bx + br) * r, cy + (by + br) * r, { outline: "white", width: Math.max(1, size * 0.015) });
    }
    drawSub(c, cx - 0.05 * r, cy + 0.2 * r, 1.55 * r, 0, 0, false, false);
  } else if (kind === "rakete") {
    // weiße Rakete mit Flamme, schräg nach oben, und ein paar Sterne
    c.roundRect(cx - r, cy - r, cx + r, cy + r, size * 0.22, { fill: color });
    for (const [sx, sy, sr] of [[-0.55, -0.5, 0.06], [0.5, 0.45, 0.05], [-0.5, 0.35, 0.04], [0.2, -0.65, 0.04]]) {
      c.oval(cx + (sx - sr) * r, cy + (sy - sr) * r, cx + (sx + sr) * r, cy + (sy + sr) * r, { fill: "#FFE27A" });
    }
    const F = new Frame(cx - 0.32 * r, cy + 0.32 * r, r / 60, 45), n = noseR(40) * 1.3;
    c.polygon(F.pts([[-4, -3], [4, -3], [0, -26]]), { fill: "#FFB52E" });
    c.polygon(F.pts([[-6, 0], [6, 0], [6, 52], [n, 62], [0, 72], [-n, 62], [-6, 52]]), { fill: "white" });
    c.polygon(F.pts([[-6, 2], [-13, 4], [-13, 16], [-6, 18]]), { fill: "white" });
    c.polygon(F.pts([[6, 2], [13, 4], [13, 16], [6, 18]]), { fill: "white" });
  } else if (kind === "faehre") {
    // weißes Schiff auf blauen Wellen
    c.roundRect(cx - r, cy - r, cx + r, cy + r, size * 0.22, { fill: color });
    const P = pts => pts.map(([x, y]) => [cx + x * r, cy + y * r]);
    c.polygon(P([[-0.12, -0.62], [0.18, -0.62], [0.18, -0.38], [-0.12, -0.38]]), { fill: "white" });
    c.polygon(P([[-0.42, -0.4], [0.3, -0.4], [0.3, -0.12], [-0.42, -0.12]]), { fill: "white" });
    c.polygon(P([[-0.66, -0.08], [0.7, -0.08], [0.5, 0.26], [-0.56, 0.26]]), { fill: "white" });
    for (const wy of [0.42, 0.62]) {
      const wave = [];
      for (let x = 0; x <= 12; x++) wave.push([x / 12 * 1.3 - 0.65, wy + 0.07 * Math.sin(x * 1.6)]);
      c.line(P(wave), { fill: "white", width: Math.max(1, size * 0.045), cap: "round", join: "round" });
    }
  } else if (kind === "regio") {
    // wie die roten Zugschilder der Bahn: „RE“ in Rot auf Weiß
    c.roundRect(cx - r, cy - r, cx + r, cy + r, size * 0.22, { fill: color });
    c.roundRect(cx - r * 0.8, cy - r * 0.55, cx + r * 0.8, cy + r * 0.55, size * 0.1, { fill: "white" });
    c.text(cx, cy, "RE", app.font(size / s * 0.42, "bold"), "#D7001D");
  } else {
    c.roundRect(cx - r, cy - r, cx + r, cy + r, size * 0.22, { fill: color });
    const text = kind === "tram" ? "Tram" : "Bus";
    c.text(cx, cy, text, app.font(size / s * (kind === "tram" ? 0.3 : 0.36), "bold"), "white");
  }
}

/** Linienschild wie an der Haltestelle. Gibt die Breite zurück. */
function drawBadge(c, x, y, name, color, kind, h, font, border = 0) {
  const w = Math.max(h * 1.6, font.measure(name) + h * 0.6);
  const r = { sbahn: h / 2, tram: h / 2, bus: h * 0.3, faehre: h * 0.3, schiff: h * 0.3, bbus: h * 0.3 }[kind] ?? h * 0.12;
  if (border) {
    c.roundRect(x - border, y - h / 2 - border, x + w + border, y + h / 2 + border, r + border, { fill: "white" });
  }
  if (kind === "regio") {
    // Regionalzüge: rote Schrift auf Weiß mit rotem Rand, wie an den Bahnhöfen
    c.roundRect(x, y - h / 2, x + w, y + h / 2, r, { fill: "white", outline: color, width: Math.max(1, h * 0.08) });
    c.text(x + w / 2, y, name, font, color);
    return w;
  }
  c.roundRect(x, y - h / 2, x + w, y + h / 2, r, { fill: color });
  c.text(x + w / 2, y, name, font, textColorFor(color));
  return w;
}

/** Sekunden als Countdown, z. B. 83 → „1:23“. */
function clockText(seconds) {
  const t = Math.max(0, Math.ceil(seconds));
  return Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
}

function minutesText(minutes) {
  return minutes < 1 ? "< 1 Min." : `${minutes} Min.`;
}

function fitText(font, text, width) {
  if (font.measure(text) <= width) return text;
  while (text && font.measure(text + "…") > width) text = text.slice(0, -1);
  return text + "…";
}

function wrapText(font, text, width, maxLines = 3) {
  const words = text.split(/\s+/).filter(Boolean);
  let lines = [], cur = "";
  for (const word of words) {
    const test = (cur + " " + word).trim();
    if (font.measure(test) <= width || !cur) cur = test;
    else { lines.push(cur); cur = word; }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines - 1).concat([fitText(font, lines.slice(maxLines - 1).join(" "), width)]);
  }
  return lines.map(line => fitText(font, line, width));
}

/** Ankreuzfeld mit Beschriftung; ganze Zeile anklickbar. */
function checkbox(app, c, x, cy, label, on, callback) {
  const s = app.s, box = 22 * s;
  c.roundRect(x, cy - box / 2, x + box, cy + box / 2, 5 * s,
    { fill: on ? "#2F855A" : "white", outline: on ? "#2F855A" : MUTED, width: 2 * s });
  if (on) {
    c.line([[x + box * 0.22, cy], [x + box * 0.43, cy + box * 0.22], [x + box * 0.8, cy - box * 0.25]],
      { fill: "white", width: 3 * s, cap: "round", join: "round" });
  }
  const font = app.font(15);
  c.text(x + box + 10 * s, cy, label, font, TEXT, "w");
  app.hit(x - 6 * s, cy - box * 0.6, x + box + 16 * s + font.measure(label), cy + box * 0.6, callback);
}

function drawHouse(c, cx, cy, size, color) {
  const h = size / 2;
  c.polygon([[cx - h, cy - h * 0.1], [cx, cy - h], [cx + h, cy - h * 0.1]], { fill: color });
  c.rect(cx - h * 0.7, cy - h * 0.15, cx + h * 0.7, cy + h * 0.8, color);
  c.rect(cx - h * 0.18, cy + h * 0.25, cx + h * 0.18, cy + h * 0.8, "white");
}

// --------------------------------------------------------------------------
// Töne und Ansagen
// --------------------------------------------------------------------------

const ABBREVIATIONS = [
  [/str\./g, "straße"], [/Str\./g, "Straße"], [/\bPl\./g, "Platz"], [/\bBhf\.?/g, "Bahnhof"],
  [/\bHbf\.?/g, "Hauptbahnhof"], [/\bAlt-/g, "Alt "], [/\bS\+U\s+/g, ""], [/^[SU]\s+/, ""], [/\//g, ", "],
];

/** Macht aus "S+U Hermannstr." etwas, das die Sprachausgabe gut vorlesen kann: "Hermannstraße". */
function spokenName(name) {
  for (const [pattern, repl] of ABBREVIATIONS) name = name.replace(pattern, repl);
  return name.trim();
}

/** "S85" -> "S 85", damit die Nummer als Zahl gesprochen wird. */
function spokenLine(name) {
  return name.replace("ICE", "I-C-E").replace(/^([A-Z]+)(\d)/, "$1 $2");
}

class SoundPlayer {
  constructor() {
    this.audio = null;
    this.token = 0;   // verhindert, dass ein abgebrochener Ton nach der Ansage doch noch startet
  }

  /** Spielt den Ton von kind; vorher wird speech gesprochen (falls angegeben). */
  play(kind, speech) {
    this.stop();
    const src = (window.BERLIN_SOUNDS || {})[kind] || `sounds/${kind}.wav`;
    const token = this.token;
    const start = () => {
      if (token !== this.token) return;
      this.audio = new Audio(src);
      this.audio.play().catch(() => {});
    };
    if (speech && this.canSpeak()) this.say(speech, start);
    else start();
  }

  speak(text) {
    this.stop();
    if (this.canSpeak()) this.say(text);
  }

  canSpeak() {
    return "speechSynthesis" in window;
  }

  say(text, onEnd) {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "de-DE";
    const voice = speechSynthesis.getVoices().find(v => v.lang && v.lang.toLowerCase().startsWith("de"));
    if (voice) u.voice = voice;
    if (onEnd) { u.onend = onEnd; u.onerror = onEnd; }
    speechSynthesis.speak(u);
  }

  stop() {
    this.token++;
    if (this.audio) { this.audio.pause(); this.audio = null; }
    if (this.canSpeak()) speechSynthesis.cancel();
  }
}

// --------------------------------------------------------------------------
// Umsteigen
// --------------------------------------------------------------------------

const MODE_ORDER = ["sbahn", "ubahn", "regio", "ice", "flug", "schiff", "tram", "bus", "bbus", "faehre"];     // Reihenfolge beim Umsteigen
// Bei „Umsteigen getrennt“ sieht man nur Umstiege innerhalb der eigenen Gruppe.
// Die Fähre gehört zu beiden: Man kommt mit der S-Bahn (z. B. Wannsee) genauso hin wie mit Bus und Tram.
// Der Bus in Brandenburg gehört auch zu beiden: Am Bahnhof in Brandenburg steigt man vom Regionalzug in den Bus.
const MODE_GROUPS = [["sbahn", "ubahn", "regio", "ice", "flug", "schiff", "faehre", "bbus"], ["tram", "bus", "faehre", "bbus"]];
const NEAR_M = 200;          // Haltestellen in diesem Umkreis gehören zusammen
const SAME_NAME_M = 400;     // gleichnamige Stationen (z. B. "S+U" und "U Alexanderplatz") auch etwas weiter

/** "S+U Alexanderplatz/Memhardstr." -> "alexanderplatz" */
function baseName(name) {
  return name.replace(/^(S\+U|S|U)\s+/, "").split("/")[0].trim().toLowerCase();
}

function distanceM(a, b) {
  const lat = (a[0] + b[0]) / 2 * Math.PI / 180;
  return Math.hypot((a[1] - b[1]) * Math.cos(lat) * 111320, (a[0] - b[0]) * 110540);
}

function compareTuples(a, b) {
  for (let i = 0; i < a.length; i++) {
    const x = +a[i], y = +b[i];
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** Findet alle Linien, in die man an einer Haltestelle umsteigen kann (auch an nahen Masten). */
class Transfers {
  constructor(data) {
    this.data = data;
    this.coords = data.coords || {};
    this.cache = new Map();
    // Station -> [[Verkehrsmittel, Linien-Nr., Richtung, Position]]
    this.served = new Map();
    for (const kind of MODE_ORDER) {
      (data.lines[kind] || []).forEach((line, li) => {
        line.directions.forEach((stops, d) => {
          stops.forEach((key, i) => {
            if (!this.served.has(key)) this.served.set(key, []);
            this.served.get(key).push([kind, li, d, i]);
          });
        });
      });
    }
  }

  nearby(key) {
    const here = this.coords[key];
    if (!here) return [[0, key]];
    const name = baseName(this.data.stations[key]);
    const result = [];
    for (const [other, pos] of Object.entries(this.coords)) {
      const d = distanceM(here, pos);
      if (d <= NEAR_M || (d <= SAME_NAME_M && baseName(this.data.stations[other]) === name)) result.push([d, other]);
    }
    return result;
  }

  /** Umsteigemöglichkeiten an key, ohne die Linie exclude = [kind, nr], nur Verkehrsmittel aus kinds. */
  options(key, exclude = null, kinds = null) {
    if (!this.cache.has(key)) {
      const best = new Map();
      for (const [dist, other] of this.nearby(key)) {
        for (const [kind, li, d, i] of this.served.get(other) || []) {
          const stops = this.data.lines[kind][li].directions[d];
          const ahead = stops.length - 1 - i;
          // nächste Haltestelle zuerst, dann die Richtung mit der längeren Fahrt
          const rank = [Math.round(dist / 100), ahead === 0, -ahead, dist];
          const id = kind + "/" + li;
          if (!best.has(id) || compareTuples(rank, best.get(id).rank) < 0) best.set(id, { rank, kind, li, d, i, other });
        }
      }
      const opts = [];
      for (const b of best.values()) {
        const line = this.data.lines[b.kind][b.li];
        opts.push({ kind: b.kind, index: b.li, name: line.name, color: line.color, direction: b.d, stop: b.i, key: b.other });
      }
      opts.sort((a, b) => MODE_ORDER.indexOf(a.kind) - MODE_ORDER.indexOf(b.kind) || a.index - b.index);
      this.cache.set(key, opts);
    }
    return this.cache.get(key).filter(o =>
      !(exclude && o.kind === exclude[0] && o.index === exclude[1]) && (!kinds || kinds.includes(o.kind)));
  }
}

// --------------------------------------------------------------------------
// Netzplan (Minikarte)
// --------------------------------------------------------------------------

/** Schneidet eine Linie (Punkte [x, y]) auf ein Rechteck zu (Liang-Barsky). Liefert sichtbare Teilstücke. */
function clipPolyline(pts, x1, y1, x2, y2) {
  const pieces = [];
  let cur = [];
  for (let k = 0; k + 1 < pts.length; k++) {
    const [ax, ay] = pts[k], [bx, by] = pts[k + 1];
    let t0 = 0, t1 = 1, ok = true;
    const dx = bx - ax, dy = by - ay;
    for (const [p, q] of [[-dx, ax - x1], [dx, x2 - ax], [-dy, ay - y1], [dy, y2 - ay]]) {
      if (p === 0) {
        if (q < 0) { ok = false; break; }
      } else {
        const t = q / p;
        if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
      }
    }
    if (!ok || t0 > t1) {
      if (cur.length >= 4) pieces.push(cur);
      cur = [];
      continue;
    }
    const sx = ax + t0 * dx, sy = ay + t0 * dy, ex = ax + t1 * dx, ey = ay + t1 * dy;
    if (cur.length && t0 === 0) cur.push(ex, ey);
    else {
      if (cur.length >= 4) pieces.push(cur);
      cur = [sx, sy, ex, ey];
    }
    if (t1 < 1) { pieces.push(cur); cur = []; }
  }
  if (cur.length >= 4) pieces.push(cur);
  return pieces;
}

/** Netzplan eines Verkehrsmittels, gezeichnet aus den Koordinaten der Haltestellen. */
class NetworkMap {
  constructor(data, kind) {
    this.kind = kind;
    const coords = data.coords || {};
    this.lines = [];
    for (const line of data.lines[kind]) {
      const pts = line.directions[0].filter(k => coords[k]).map(k => coords[k]);
      if (pts.length >= 2) this.lines.push([line.name, line.color, pts]);
    }
    this.planned = new Set(data.lines[kind].filter(notRunning).map(l => l.name));
    // Ringbahn als Orientierung („innerhalb/außerhalb des Rings“)
    this.ring = [];
    if (kind !== "sbahn") {
      const s41 = data.lines.sbahn.find(l => l.name === "S41");
      if (s41) this.ring = s41.directions[0].filter(k => coords[k]).map(k => coords[k]);
    }
    // Die wenigen Fähren liegen weit auseinander: als Orientierung das S-Bahn-Netz dazu
    this.context = [];
    if (kind === "faehre") {
      for (const line of data.lines.sbahn) {
        const pts = line.directions[0].filter(k => coords[k]).map(k => coords[k]);
        if (pts.length >= 2) this.context.push(pts);
      }
    }
    let all = this.lines.flatMap(l => l[2]);
    if (!all.length) all = [[52.52, 13.40]];
    this.lat0 = all.reduce((a, p) => a + p[0], 0) / all.length;
    const xs = all.map(p => this.x(p)), ys = all.map(p => this.y(p));
    this.bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    this.cacheKey = null;
    this.cacheItems = [];
  }

  x(p) { return p[1] * Math.cos(this.lat0 * Math.PI / 180); }
  y(p) { return -p[0]; }

  /** Ausschnitt um die gefahrene Linie (für Bus und Regionalzug), mindestens ca. 8 km breit. */
  zoomBounds(path) {
    const xs = path.map(p => this.x(p)), ys = path.map(p => this.y(p));
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const hw = Math.max((maxX - minX) * 0.7, 0.055), hh = Math.max((maxY - minY) * 0.7, 0.035);
    return [cx - hw, cy - hh, cx + hw, cy + hh];
  }

  fit(x1, y1, x2, y2, bounds) {
    const [bx1, by1, bx2, by2] = bounds || this.bounds;
    const scale = Math.min((x2 - x1) / Math.max(1e-9, bx2 - bx1), (y2 - y1) / Math.max(1e-9, by2 - by1));
    const ox = x1 + ((x2 - x1) - (bx2 - bx1) * scale) / 2;
    const oy = y1 + ((y2 - y1) - (by2 - by1) * scale) / 2;
    return p => [ox + (this.x(p) - bx1) * scale, oy + (this.y(p) - by1) * scale];
  }

  draw(c, x1, y1, x2, y2, s, lineName, path, pos, kindLabel, font) {
    c.roundRect(x1, y1, x2, y2, 16 * s, { fill: "#F6F1E4" });
    const pad = 14 * s;
    const many = this.lines.length > 30;
    // Beim Bus (riesiges Netz) und Regionalzug (bis an die Ostsee) wäre Berlin winzig, bei der Fähre
    // (kurze Überfahrten am Stadtrand) die Linie: heranzoomen
    const zoom = many || this.kind === "regio" || this.kind === "faehre";
    const bounds = zoom && path.length >= 2 ? this.zoomBounds(path) : null;
    const P = this.fit(x1 + pad, y1 + pad + 16 * s, x2 - pad, y2 - pad, bounds);
    const cx1 = x1 + 4 * s, cy1 = y1 + 4 * s, cx2 = x2 - 4 * s, cy2 = y2 - 4 * s;
    const lineColor = (this.lines.find(l => l[0] === lineName) || [0, "#333333"])[1];

    // Das Netz ändert sich beim Fahren nicht – nur einmal umrechnen und zuschneiden
    const key = [x1, y1, x2, y2, s, lineName, path.length, path[0] && path[0].join()].join("|");
    if (this.cacheKey !== key) {
      const items = [];
      const polyline = (pts, o) => {
        for (const piece of clipPolyline(pts.map(P), cx1, cy1, cx2, cy2)) items.push([piece, o]);
      };
      for (const pts of this.context) polyline(pts, { fill: "#E2DACA", width: Math.max(1, 2.5 * s) });
      if (this.ring.length >= 2) polyline(this.ring, { fill: "#DDD5C2", width: Math.max(2, 5 * s) });
      for (const [name, color, pts] of this.lines) {
        if (name !== lineName) {
          const o = { fill: tint(color, many ? 0.7 : 0.55), width: Math.max(1, (many ? 1.5 : 2.5) * s) };
          if (this.planned.has(name)) o.dash = [Math.max(2, Math.round(5 * s)), Math.max(2, Math.round(4 * s))];
          polyline(pts, o);
        }
      }
      if (path.length >= 2) {
        polyline(path, { fill: readable(lineColor), width: Math.max(3, 5 * s), cap: "round", join: "round" });
      }
      this.cacheKey = key;
      this.cacheItems = items;
    }
    for (const [piece, o] of this.cacheItems) c.line(piece, o);
    const col = readable(lineColor);
    if (path.length >= 2) {
      for (const end of [path[0], path[path.length - 1]]) {
        const [ex, ey] = P(end);
        if (ex < cx1 || ex > cx2 || ey < cy1 || ey > cy2) continue;
        const r = 4 * s;
        c.oval(ex - r, ey - r, ex + r, ey + r, { fill: "white", outline: col, width: Math.max(1, 2 * s) });
      }
    }
    // aktuelle Position, zwischen zwei Stationen weich verschoben
    if (path.length) {
      const i = Math.max(0, Math.min(path.length - 1, Math.floor(pos)));
      const j = Math.min(path.length - 1, i + 1);
      const f = pos - i;
      const [ax, ay] = P(path[i]), [bx, by] = P(path[j]);
      const px = ax + (bx - ax) * f, py = ay + (by - ay) * f;
      let r = 11 * s;
      c.oval(px - r, py - r, px + r, py + r, { outline: "#E8483B", width: Math.max(1, 2 * s) });
      r = 6 * s;
      c.oval(px - r, py - r, px + r, py + r, { fill: "#E8483B", outline: "white", width: Math.max(1, 2 * s) });
    }
    c.text(x1 + 12 * s, y1 + 14 * s, "NETZPLAN " + kindLabel.toUpperCase(), font, "#8A8170", "w");
  }
}

// --------------------------------------------------------------------------
// Bildschirme
// --------------------------------------------------------------------------

class Screen {
  constructor(app) { this.app = app; }
  draw(c, w, h) {}
  key(k, char) {}
  wheel(delta) {}
  motion(x, y) {}
  /** Finger (oder Maus mit gedrückter Taste) wird senkrecht um dy verschoben. */
  drag(dy) {}
  /** Wischen beendet; v = Geschwindigkeit in Pixel pro Millisekunde (positiv = nach unten). */
  dragEnd(v) {}
  /** Ein Animationsschritt; true, solange weiter animiert werden soll. */
  tick() { return false; }
}

/** Farbige Kopfzeile mit Zurück-Knopf. Gibt Höhe und rechten Rand des Knopfs zurück. */
const HELP_COLOR = "#6B46C1";
const HOMEWARD_COLOR = "#2C7A7B";      // „Nach Hause von …“

// Tastenbelegung für die Hilfe im Hauptmenü: Abschnitt, Farbe, [[Tasten, Beschreibung]]
const HELP_SECTIONS = [
  ["Hauptmenü", "#2F855A", [[["←", "→", "↑", "↓"], "Auswählen"],
                            [["Enter"], "Öffnen, losfahren"],
                            [["1", "…", "0"], "Verkehrsmittel wählen"],
                            [["A", "…", "Z"], "Suche öffnen"],
                            [["?"], "Diese Hilfe"]]],
  ["Beim Fahren", "#0A7E3E", [[["↓", "→"], "Nächste Station"],
                              [["↑", "←"], "Eine Station zurück"],
                              [["T"], "Türgeräusch"],
                              [["V"], "Station ansagen"],
                              [["Ö"], "Türen auf und zu (auch O)"],
                              [["U"], "Umsteigen"],
                              [["R"], "Andere Richtung"],
                              [["F"], "Cockpit an und aus"],
                              [["G"], "Wetter wechseln (Cockpit)"],
                              [["Z"], "Fahrzeit wie in echt"]]],
  ["Fahrt nach …", "#D9822B", [[["←", "→"], "Route wählen (auch 1–3)"],
                               [["Enter"], "Los geht's!"],
                               [["S", "Z"], "Start / Ziel ändern"],
                               [["U"], "Am Umstieg umsteigen"],
                               [["P"], "Neu planen"]]],
  ["An der Endstation", "#7B3FA0", [[["B"], "Betriebshof, Bootshaus"],
                                    [["A"], "Abstellgleis (Bahnen)"],
                                    [["W"], "Waschanlage"],
                                    [["E"], "Linie endet hier"]]],
  ["Flugzeug und Schiff", "#2B6CB0", [[["Enter"], "Abfliegen, ablegen"],
                                      [["Ö"], "Tür auf und zu"],
                                      [["T"], "Durchsage, Schiffshorn"],
                                      [["R"], "Rückflug, Reise noch einmal"],
                                      [["H"], "Hangar (Flugzeug)"],
                                      [["G"], "Wetter wechseln"],
                                      [["W"], "Im Hangar waschen"]]],
  ["Rakete", "#3B2F7A", [[["Enter"], "Countdown, im All schneller"],
                         [["Ö"], "Astronauten raus und rein"],
                         [["V"], "Wissenswertes zum Ziel"],
                         [["R"], "Rückflug zur Erde"],
                         [["W"], "Putzkolonne (auf der Erde)"]]],
  ["U-Boot", "#0B5E86", [[["Enter"], "Abtauchen, unterwegs schneller"],
                         [["Ö"], "Mannschaft, Taucher, Tauchroboter"],
                         [["L"], "Scheinwerfer an und aus"],
                         [["S"], "Sonar: Ping!"],
                         [["V"], "Wissenswertes zum Ziel"],
                         [["R"], "Zurück nach Kiel"]]],
  ["Reisebus", "#00838F", [[["Enter"], "Losfahren, auf der Autobahn schneller"],
                           [["Ö"], "Gepäckklappe: Koffer ein- und ausladen"],
                           [["P"], "Pause an der Raststätte"],
                           [["V"], "Reiseleitung erzählt etwas"],
                           [["G"], "Wetter wechseln"],
                           [["R"], "Rückfahrt nach Berlin"]]],
  ["Überall", "#5A5A5A", [[["Esc"], "Einen Schritt zurück"],
                          [["F11"], "Vollbild"],
                          [["F10"], "Eltern: Startbahnhof"]]],
];

/** Kleine Hilfe: welche Taste was macht. */
class HelpScreen extends Screen {
  constructor(app, back) {
    super(app);
    this.back = back;
    this.scroll = 0;
    this.maxScroll = 0;
  }

  draw(c, w, h) {
    const app = this.app, s = app.s;
    let hh = HEADER_H * s;
    const gap = 20 * s, rowH = 36 * s, headH = 52 * s;
    const cols = w >= 1100 * s ? 3 : w >= 700 * s ? 2 : 1;
    const cw = (w - 2 * 30 * s - (cols - 1) * gap) / cols;
    const heights = new Array(cols).fill(20 * s + hh);
    const capFont = app.font(16, "bold"), txtFont = app.font(17), titleFont = app.font(20, "bold");
    const capW = key => key === "…" ? 18 * s : Math.max(30 * s, capFont.measure(key) + 16 * s) + 6 * s;
    for (const [title, color, rows] of HELP_SECTIONS) {
      const col = heights.indexOf(Math.min(...heights));     // in die kürzeste Spalte
      const x1 = 30 * s + col * (cw + gap), y1 = heights[col] - this.scroll;
      const y2 = y1 + headH + rows.length * rowH + 14 * s;
      heights[col] += y2 - y1 + gap;
      c.roundRect(x1 + 4 * s, y1 + 6 * s, x1 + cw + 4 * s, y2 + 6 * s, 20 * s, { fill: SHADOW });
      c.roundRect(x1, y1, x1 + cw, y2, 20 * s, { fill: CARD, outline: color, width: 3 * s });
      c.text(x1 + 20 * s, y1 + 28 * s, title, titleFont, color, "w");
      // Text bündig hinter der breitesten Tastenreihe
      const tx = x1 + 20 * s + Math.max(...rows.map(([keys]) => keys.reduce((a, k) => a + capW(k), 0))) + 12 * s;
      rows.forEach(([keys, text], j) => {
        const cy = y1 + headH + j * rowH + rowH / 2;
        let kx = x1 + 20 * s;
        for (const key of keys) {
          if (key === "…") { c.text(kx + 2 * s, cy, "…", capFont, MUTED, "w"); kx += capW(key); continue; }
          const kw = capW(key) - 6 * s;
          c.roundRect(kx, cy - 11 * s, kx + kw, cy + 17 * s, 7 * s, { fill: "#C9C2B2" });
          c.roundRect(kx, cy - 14 * s, kx + kw, cy + 14 * s, 7 * s, { fill: "#F7F4EC", outline: "#C9C2B2", width: Math.max(1, 1.5 * s) });
          c.text(kx + kw / 2, cy, key, capFont, TEXT);
          kx += kw + 6 * s;
        }
        c.text(tx, cy, fitText(txtFont, text, x1 + cw - tx - 14 * s), txtFont, TEXT, "w");
      });
    }
    this.maxScroll = Math.max(0, Math.max(...heights) + this.scroll - gap + 20 * s - h);
    let left;
    [hh, left] = header(app, c, w, HELP_COLOR, this.back);
    c.text(left + 40 * s, hh / 2, "?", app.font(36, "bold"), "white");
    c.text(left + 75 * s, hh / 2, fitText(app.font(30, "bold"), "Tastenbelegung", w - left - 100 * s), app.font(30, "bold"), "white", "w");
  }

  key(k, char) {
    if (KEYS_BACK.has(k) || KEYS_OK.has(k) || char === "?" || k === "F1") this.back();
    else if (k === "Down") this.wheel(-60 * this.app.s);
    else if (k === "Up") this.wheel(60 * this.app.s);
  }

  wheel(delta) {
    this.scroll = Math.max(0, Math.min(this.maxScroll, this.scroll - delta));
    this.app.redraw();
  }

  drag(dy) { this.wheel(dy); }
}

function header(app, c, w, color, back) {
  const s = app.s;
  const hh = HEADER_H * s;
  c.rect(0, 0, w, hh, color);
  const bw = 170 * s, bh = 58 * s, bx = 20 * s, by = (hh - bh) / 2;
  c.roundRect(bx, by, bx + bw, by + bh, 29 * s, { fill: "white" });
  c.text(bx + bw / 2, by + bh / 2, "◀  Zurück", app.font(22, "bold"), readable(color));
  app.hit(bx, by, bx + bw, by + bh, back);
  return [hh, bx + bw];
}

class HomeScreen extends Screen {
  constructor(app, selected = 0) {
    super(app);
    app.journey = null;             // zurück im Hauptmenü: eine geplante Fahrt ist vorbei
    this.selected = selected;
    this.lastTile = selected < HomeScreen.START ? selected : 0;
    this.tiles = [];
    this.startBox = null;
    this.searchBox = null;
    this.routeBox = null;
    this.homewardBox = null;
    this.cols = 4;
  }

  draw(c, w, h) {
    const app = this.app, s = app.s;
    c.text(w / 2, 70 * s, "Womit möchtest du fahren?", app.font(46, "bold"), TEXT);
    c.text(w / 2, 125 * s, "Wähle mit den Pfeiltasten und drücke Enter – oder klicke einfach!", app.font(20), MUTED);
    // Hilfe-Knopf oben rechts: Tastenbelegung
    const hr = 30 * s, hx = w - 52 * s, hy = 52 * s;
    c.oval(hx - hr + 3 * s, hy - hr + 5 * s, hx + hr + 3 * s, hy + hr + 5 * s, { fill: SHADOW });
    c.oval(hx - hr, hy - hr, hx + hr, hy + hr, { fill: CARD, outline: HELP_COLOR, width: 3 * s });
    c.text(hx, hy, "?", app.font(30, "bold"), HELP_COLOR);
    c.text(hx, hy + hr + 14 * s, "Tasten", app.font(13, "bold"), HELP_COLOR);
    app.hit(hx - hr, hy - hr, hx + hr, hy + hr + 24 * s, () => this.help());

    const n = MODES.length;
    const cols = w > h * 1.25 && n <= 6 ? n : Math.ceil(n / 2);
    const rows = Math.ceil(n / cols);
    const gap = 30 * s;
    const areaTop = 165 * s;
    const areaBottom = h - 180 * s;       // darunter: Start-Knopf und Ankreuzfelder
    const tileW = Math.min((w - gap * (cols + 1)) / cols, (areaBottom - areaTop - gap * (rows - 1)) / rows * 0.95);
    const tileH = tileW * 1.05;
    const totalH = rows * tileH + (rows - 1) * gap;
    const y0 = areaTop + Math.max(0, (areaBottom - areaTop - totalH) / 2);

    this.tiles = [];
    MODES.forEach(([kind, label, color], i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const inRow = Math.min(cols, n - row * cols);          // letzte Reihe mittig
      let x1 = (w - (inRow * tileW + (inRow - 1) * gap)) / 2 + col * (tileW + gap);
      let y1 = y0 + row * (tileH + gap);
      let x2 = x1 + tileW, y2 = y1 + tileH;
      const sel = i === this.selected;
      if (sel) { x1 -= 8 * s; y1 -= 8 * s; x2 += 8 * s; y2 += 8 * s; }
      c.roundRect(x1 + 6 * s, y1 + 8 * s, x2 + 6 * s, y2 + 8 * s, 30 * s, { fill: SHADOW });
      c.roundRect(x1, y1, x2, y2, 30 * s, { fill: CARD, outline: sel ? color : "#EEE6D2", width: sel ? 10 * s : 3 * s });
      const tw = x2 - x1;
      drawModeSign(c, app, kind, (x1 + x2) / 2, y1 + tw * 0.29, tw * 0.42);
      drawVehicle(c, kind, (x1 + x2) / 2, y1 + tw * 0.70, tw * 0.75);
      let labelFont = app.font(Math.floor(tw / s * 0.12), "bold");
      if (labelFont.measure(label) > tw * 0.9) {
        labelFont = app.font(Math.floor(tw / s * 0.12 * tw * 0.9 / labelFont.measure(label)), "bold");
      }
      c.text((x1 + x2) / 2, y2 - tw * 0.13, label, labelFont, color);
      this.tiles.push([x1, y1, x2, y2]);
      app.hit(x1, y1, x2, y2, () => this.open(i));
    });
    this.cols = cols;

    // Start-Knopf: direkt am Startbahnhof losfahren
    const home = app.homeStation();
    const sel = this.selected === HomeScreen.START;
    const total = Math.min(w - 60 * s, 1200 * s), sw = Math.min(190 * s, total * 0.16), sgap = 16 * s;
    const rw = Math.min(255 * s, total * 0.22);
    let bw = total - sw - 2 * rw - 3 * sgap, bh = 86 * s;
    let bx1 = (w - total) / 2, by1 = h - 165 * s;
    const rx1 = bx1 + bw + sgap, hx1 = rx1 + rw + sgap;
    let sx1 = hx1 + rw + sgap;
    if (sel) { bx1 -= 6 * s; by1 -= 6 * s; bw += 12 * s; bh += 12 * s; }
    const bx2 = bx1 + bw, by2 = by1 + bh;
    const green = "#2F855A";
    c.roundRect(bx1 + 5 * s, by1 + 7 * s, bx2 + 5 * s, by2 + 7 * s, 43 * s, { fill: SHADOW });
    c.roundRect(bx1, by1, bx2, by2, 43 * s, { fill: sel ? green : CARD, outline: green, width: (sel ? 8 : 3) * s });
    const fg = sel ? "white" : green;
    drawHouse(c, bx1 + 50 * s, (by1 + by2) / 2, 40 * s, fg);
    const tx = bx1 + 90 * s;
    c.text(tx, (by1 + by2) / 2 - 16 * s, "Starte in", app.font(16, "bold"), fg, "w");
    const nameFont = app.font(26, "bold");
    c.text(tx, (by1 + by2) / 2 + 12 * s, fitText(nameFont, app.data.stations[home], bx2 - tx - 30 * s), nameFont,
      sel ? "white" : TEXT, "w");
    this.startBox = [bx1, by1, bx2, by2];
    app.hit(bx1, by1, bx2, by2, () => this.start());

    // „Fahrt nach …“ (vom Startbahnhof zu einem Ziel) und „Nach Hause von …“ (zurück zum Startbahnhof)
    for (const [which, x0, label, color, action] of [[HomeScreen.ROUTE, rx1, "Fahrt nach …", ROUTE_COLOR, () => this.route()],
                                                     [HomeScreen.HOMEWARD, hx1, "Nach Hause von …", HOMEWARD_COLOR, () => this.homeward()]]) {
      const qsel = this.selected === which;
      let qx1 = x0, qx2 = x0 + rw, qy1 = h - 165 * s, qy2 = qy1 + 86 * s;
      if (qsel) { qx1 -= 6 * s; qy1 -= 6 * s; qx2 += 6 * s; qy2 += 6 * s; }
      c.roundRect(qx1 + 5 * s, qy1 + 7 * s, qx2 + 5 * s, qy2 + 7 * s, 43 * s, { fill: SHADOW });
      c.roundRect(qx1, qy1, qx2, qy2, 43 * s, { fill: qsel ? color : CARD, outline: color, width: (qsel ? 8 : 3) * s });
      const qfg = qsel ? "white" : color, rf = app.font(20, "bold"), avail = qx2 - qx1 - 92 * s, cy = (qy1 + qy2) / 2;
      if (which === HomeScreen.ROUTE) drawRouteIcon(c, qx1 + 45 * s, cy, 44 * s, qfg);
      else drawHouse(c, qx1 + 45 * s, cy, 38 * s, qfg);
      if (rf.measure(label) > avail && label.includes(" von ")) {        // zu lang: zweizeilig
        const [first, second] = label.split(" von ");
        c.text(qx1 + 76 * s, cy - 12 * s, fitText(rf, first, avail), rf, qfg, "w");
        c.text(qx1 + 76 * s, cy + 13 * s, fitText(rf, "von " + second, avail), rf, qfg, "w");
      } else c.text(qx1 + 76 * s, cy, fitText(rf, label, avail), rf, qfg, "w");
      if (which === HomeScreen.ROUTE) this.routeBox = [qx1, qy1, qx2, qy2];
      else this.homewardBox = [qx1, qy1, qx2, qy2];
      app.hit(qx1, qy1, qx2, qy2, action);
    }

    // Such-Knopf: Linie oder Haltestelle suchen
    const ssel = this.selected === HomeScreen.SEARCH;
    let sx2 = sx1 + sw, sy1 = h - 165 * s, sy2 = sy1 + 86 * s;
    if (ssel) { sx1 -= 6 * s; sy1 -= 6 * s; sx2 += 6 * s; sy2 += 6 * s; }
    c.roundRect(sx1 + 5 * s, sy1 + 7 * s, sx2 + 5 * s, sy2 + 7 * s, 43 * s, { fill: SHADOW });
    c.roundRect(sx1, sy1, sx2, sy2, 43 * s, { fill: ssel ? SEARCH_COLOR : CARD, outline: SEARCH_COLOR, width: (ssel ? 8 : 3) * s });
    const sfg = ssel ? "white" : SEARCH_COLOR, sf = app.font(24, "bold");
    drawMagnifier(c, sx1 + 45 * s, (sy1 + sy2) / 2, 40 * s, sfg, Math.max(2, 5 * s));
    c.text(sx1 + 80 * s, (sy1 + sy2) / 2, fitText(sf, "Suchen", sx2 - sx1 - 95 * s), sf, sfg, "w");
    this.searchBox = [sx1, sy1, sx2, sy2];
    app.hit(sx1, sy1, sx2, sy2, () => this.search());

    // Ankreuzfelder für Eltern
    checkbox(app, c, 24 * s, h - 50 * s, "Umsteigen getrennt: S-Bahn, U-Bahn, Regio, ICE, Flugzeug, Schiff / Tram, Bus (Fähre, Bus Brandenburg bei beiden)",
      app.separateModes(), () => this.toggle("separate_modes", app.separateModes()));
    checkbox(app, c, 24 * s, h - 22 * s, "Zeige ICE-Umstiege", app.showIce(),
      () => this.toggle("show_ice", app.showIce()));
    checkbox(app, c, 24 * s + app.font(15).measure("Zeige ICE-Umstiege") + 80 * s, h - 22 * s,
      "Fahrzeit wie in echt (Taste Z beim Fahren)", app.realTime(), () => this.toggle("real_time", app.realTime()));

    c.text(w - 24 * s, h - 22 * s, "Fahrplandaten: DELFI e.V. (gtfs.de), VBB – CC BY 4.0", app.font(11), MUTED, "e");
  }

  toggle(setting, current) {
    const app = this.app;
    app.settings[setting] = !current;
    app.saveSettings();
    app.redraw();
  }

  open(i) {
    this.selected = i;
    const kind = MODES[i][0];
    this.app.show(kind === "bbus" ? new RegionScreen(this.app) : new LinesScreen(this.app, kind));
  }

  /** Am Startbahnhof losfahren – dieselbe Auswahl wie beim Umsteigen. */
  search(text = "") {
    this.app.show(new SearchScreen(this.app, text));
  }

  /** Tastenbelegung zeigen; „Zurück“ führt wieder hierher. */
  help() {
    this.app.show(new HelpScreen(this.app, () => this.app.show(this)));
  }

  /** „Fahrt nach …“: Ziel suchen, dann die Verbindung ab dem Startbahnhof planen. */
  route() {
    const app = this.app;
    app.show(new SearchScreen(app, "", ["ziel", key => app.show(new RoutePlanScreen(app, app.homeStation(), key)),
      () => app.show(new HomeScreen(app, HomeScreen.ROUTE))]));
  }

  /** „Nach Hause von …“: Start suchen, dann die Verbindung von dort zum Startbahnhof planen. */
  homeward() {
    const app = this.app;
    app.show(new SearchScreen(app, "", ["heim", key => app.show(new RoutePlanScreen(app, key, app.homeStation(), HomeScreen.HOMEWARD)),
      () => app.show(new HomeScreen(app, HomeScreen.HOMEWARD))]));
  }

  start() {
    const app = this.app;
    const home = app.homeStation();
    const options = app.transfers.options(home);
    if (options.length === 1) {
      board(app, options[0], `Los geht's mit ${options[0].name}!`);
    } else if (options.length) {
      app.show(new ChangeScreen(app, `Start in ${app.data.stations[home]}: Womit fährst du los?`, options,
        () => app.show(new HomeScreen(app, HomeScreen.START)), "Los geht's mit {}!"));
    }
  }

  /** Elterntaste im Hauptmenü: Startbahnhof auf Lichterfelde Ost zurücksetzen (mit Rückfrage). */
  resetHome() {
    const app = this.app;
    if (!("home_station" in app.settings)) return;
    const reset = () => {
      delete app.settings.home_station;
      app.saveSettings();
      app.show(new HomeScreen(app, HomeScreen.START));
    };
    app.show(new ConfirmScreen(app, "Elternbereich: Startbahnhof zurücksetzen",
      [`Startbahnhof wieder auf „${DEFAULT_HOME}“ setzen?`, `Bisher: ${app.data.stations[app.homeStation()]}`],
      "Ja, zurücksetzen", reset, () => app.show(this)));
  }

  key(k, char) {
    const n = MODES.length;
    if (char === "?" || k === "F1") return this.help();
    if (char && /\p{L}/u.test(char)) return this.search(char);    // einfach lostippen: die Suche öffnet sich
    if (char && "1234567890".slice(0, n).includes(char)) return this.open("1234567890".indexOf(char));
    const row = [HomeScreen.START, HomeScreen.ROUTE, HomeScreen.HOMEWARD, HomeScreen.SEARCH], ri = row.indexOf(this.selected);
    if (ri >= 0) {
      if (k === "Up") this.selected = this.lastTile;
      else if (k === "Right" && ri < row.length - 1) this.selected = row[ri + 1];
      else if (k === "Left" && ri > 0) this.selected = row[ri - 1];
      else if (KEYS_OK.has(k)) return [() => this.start(), () => this.route(), () => this.homeward(), () => this.search()][ri]();
      else if (k === PARENT_KEY && ri === 0) return this.resetHome();
      else return;
    } else if (k === "Right") {
      this.selected = (this.selected + 1) % n;
    } else if (k === "Left") {
      this.selected = (this.selected - 1 + n) % n;
    } else if (k === "Down") {
      // aus der unteren Kachelreihe geht es zum Start-Knopf
      this.lastTile = this.selected;
      const below = this.selected + this.cols;
      this.selected = below < n ? below : HomeScreen.START;
    } else if (k === "Up") {
      if (this.selected - this.cols >= 0) this.selected -= this.cols;
    } else if (KEYS_OK.has(k)) {
      return this.open(this.selected);
    } else if (k === PARENT_KEY) {
      return this.resetHome();
    } else if (char && "1234567890".slice(0, n).includes(char)) {
      return this.open("1234567890".indexOf(char));
    }
    if (this.selected < HomeScreen.START) this.lastTile = this.selected;
    this.app.redraw();
  }

  motion(x, y) {
    const boxes = this.tiles.map((b, i) => [i, b]);
    if (this.startBox) boxes.push([HomeScreen.START, this.startBox]);
    if (this.searchBox) boxes.push([HomeScreen.SEARCH, this.searchBox]);
    if (this.routeBox) boxes.push([HomeScreen.ROUTE, this.routeBox]);
    if (this.homewardBox) boxes.push([HomeScreen.HOMEWARD, this.homewardBox]);
    for (const [i, [x1, y1, x2, y2]] of boxes) {
      if (x1 <= x && x <= x2 && y1 <= y && y <= y2 && i !== this.selected) {
        this.selected = i;
        if (i < HomeScreen.START) this.lastTile = i;
        this.app.redraw();
      }
    }
  }
}
HomeScreen.START = MODES.length;      // Auswahl-Nummer des Start-Knopfs unter den Kacheln
HomeScreen.SEARCH = MODES.length + 1; // … und des Such-Knopfs daneben
HomeScreen.ROUTE = MODES.length + 2;  // … und von „Fahrt nach …“ dazwischen
HomeScreen.HOMEWARD = MODES.length + 3;  // … und von „Nach Hause von …“ daneben

/** Schildchen „geplant“ (rechts oben an x2/y1) für Linien, die es noch nicht gibt (z. B. U11). */
function drawPlannedTag(c, app, x2, y1, historic = false) {
  const s = app.s, f = app.font(13, "bold");
  const [text, fill, edge, ink] = historic ? ["EHEMALIG", "#E6E9EF", "#6A7687", "#3E4A5C"] : ["GEPLANT", "#FFF1C9", "#C98A0B", "#8A5A00"];
  const tw = f.measure(text) + 20 * s;
  c.roundRect(x2 - tw, y1, x2, y1 + 24 * s, 12 * s, { fill, outline: edge, width: Math.max(1, 2 * s) });
  c.text(x2 - tw / 2, y1 + 12 * s, text, f, ink);
}

/** Fährt die Linie (noch) nicht – geplant wie die U11 oder ehemalig wie die S45? */
function notRunning(line) { return !!(line.planned || line.historic); }

class LinesScreen extends Screen {
  /** selected: Nummer der Linie in data.lines[kind]. Beim Bus in Brandenburg zeigt die Liste nur die Linien
   *  eines Landkreises (region, sonst der Landkreis der gewählten Linie). */
  constructor(app, kind, selected = 0, region = null) {
    super(app);
    this.kind = kind;
    const all = app.data.lines[kind] || [];
    if (kind === "bbus") {
      if (region === null && selected >= 0 && selected < all.length) region = all[selected].region;
      this.indices = all.map((line, i) => (line.region === region ? i : -1)).filter(i => i >= 0);
    } else this.indices = all.map((_, i) => i);
    this.region = region;
    this.lines = this.indices.map(i => all[i]);
    this.selected = Math.max(0, this.indices.indexOf(selected));
    this.scroll = 0;
    this.scrollTarget = null;
    this.cards = [];
    this.cols = 1;
    this.typed = "";
    this.typedAt = 0;
    this.follow = true;
  }

  draw(c, w, h) {
    const app = this.app, s = app.s;
    const [kind, label, color] = MODE[this.kind];
    let hh = HEADER_H * s;

    const margin = 30 * s, gap = 22 * s;
    const cols = this.cols = Math.max(1, Math.floor((w - 2 * margin + gap) / (360 * s + gap)));
    const cardW = (w - 2 * margin - (cols - 1) * gap) / cols;
    const cardH = 130 * s;
    const rows = Math.ceil(this.lines.length / cols);
    const top = hh + 26 * s;
    const viewH = h - top;
    const contentH = rows * (cardH + gap) + gap;
    const maxScroll = Math.max(0, contentH - viewH);

    if (this.follow) {
      const ySel = Math.floor(this.selected / cols) * (cardH + gap);
      if (ySel < this.scroll) this.scrollTo(ySel);
      else if (ySel + cardH > this.scroll + viewH - gap) this.scrollTo(ySel + cardH - viewH + gap * 2);
      this.follow = false;
    }
    if (this.scrollTarget !== null) this.scrollTarget = Math.max(0, Math.min(maxScroll, this.scrollTarget));
    this.scroll = Math.max(0, Math.min(maxScroll, this.scroll));

    const badgeFont = app.font(30, "bold"), nameFont = app.font(19, "bold"), smallFont = app.font(15);
    const stations = app.data.stations;
    this.cards = [];
    this.lines.forEach((line, i) => {
      const row = Math.floor(i / cols), col = i % cols;
      const x1 = margin + col * (cardW + gap);
      const y1 = top + row * (cardH + gap) - this.scroll;
      if (y1 > h || y1 + cardH < top - cardH) return;
      const x2 = x1 + cardW, y2 = y1 + cardH;
      const sel = i === this.selected;
      c.roundRect(x1 + 4 * s, y1 + 6 * s, x2 + 4 * s, y2 + 6 * s, 22 * s, { fill: SHADOW });
      c.roundRect(x1, y1, x2, y2, 22 * s, { fill: sel ? HIGHLIGHT : CARD, outline: sel ? color : "#EEE6D2", width: sel ? 7 * s : 2 * s });
      const bw = drawBadge(c, x1 + 22 * s, (y1 + y2) / 2, line.name, line.color, kind, 64 * s, badgeFont);
      const tx = x1 + 22 * s + bw + 22 * s;
      const tw = x2 - tx - 18 * s;
      this.cardText(c, i, line, tx, tw, y1, nameFont, smallFont);
      if (notRunning(line)) drawPlannedTag(c, app, x2 - 18 * s, y1 + 53 * s, !!line.historic);
      this.cards.push([i, x1, Math.max(y1, top), x2, y2]);
      if (y2 > top) app.hit(x1, Math.max(y1, top), x2, y2, () => this.open(i));
    });

    // Kopfbereich zuletzt, damit er über den gescrollten Karten liegt
    c.rect(0, hh, w, top - 4 * s, BG);
    let left;
    [hh, left] = header(app, c, w, color, () => this.back());
    drawModeSign(c, app, kind, left + 60 * s, hh / 2, 62 * s);
    const tf = app.font(30, "bold");
    c.text(left + 105 * s, hh / 2, fitText(tf, this.titleText(), w - left - 125 * s), tf, "white", "w");
    if (maxScroll > 0) {
      const barH = Math.max(40 * s, viewH * viewH / contentH);
      const barY = top + (viewH - barH) * (this.scroll / maxScroll);
      c.roundRect(w - 12 * s, barY, w - 4 * s, barY + barH, 4 * s, { fill: "#D8CFB8" });
    }
  }

  titleText() {
    let label = MODE[this.kind][1];
    if (this.kind === "bbus" && this.region) label = this.app.data.regions[this.region].name;
    const question = { flug: "Wohin fliegst du?", schiff: "Welche Reise machst du?", rakete: "Wohin fliegt die Rakete?", uboot: "Wohin taucht das U-Boot?", reisebus: "Wohin reist du?" }[this.kind] || "Welche Linie nimmst du?";
    return `${label}: ${question}`;
  }

  /** Text auf der Karte neben dem Linienschild. */
  cardText(c, i, line, tx, tw, y1, nameFont, smallFont) {
    const app = this.app, s = app.s, stations = app.data.stations;
    const d0 = line.directions[0];
    const first = d0[0], last = d0[d0.length - 1];
    {
      if (this.kind === "reisebus") {
        const tg = app.data.coach.targets[this.indices[i]];
        c.text(tx, y1 + 40 * s, fitText(nameFont, tg.name, tw), nameFont, TEXT, "w");
        c.text(tx, y1 + 66 * s, fitText(smallFont, tg.region, tw), smallFont, MUTED, "w");
        c.text(tx, y1 + 92 * s, fitText(smallFont, `${tg.km} km · Fahrt ca. ${coachTimeText(tg.hours)}`, tw), smallFont, TEXT, "w");
      } else if (this.kind === "uboot") {
        const tg = app.data.sea.targets[this.indices[i]];
        c.text(tx, y1 + 40 * s, fitText(nameFont, tg.name, tw), nameFont, TEXT, "w");
        c.text(tx, y1 + 66 * s, fitText(smallFont, tg.kind[0].toUpperCase() + tg.kind.slice(1), tw), smallFont, MUTED, "w");
        c.text(tx, y1 + 92 * s, fitText(smallFont, `${depthText(tg.depth)} tief · Fahrt ca. ${seaTravelText(tg.km)}`, tw), smallFont, TEXT, "w");
      } else if (this.kind === "rakete") {
        const tg = app.data.space.targets[this.indices[i]];
        c.text(tx, y1 + 40 * s, fitText(nameFont, tg.name, tw), nameFont, TEXT, "w");
        c.text(tx, y1 + 66 * s, fitText(smallFont, tg.kind[0].toUpperCase() + tg.kind.slice(1), tw), smallFont, MUTED, "w");
        c.text(tx, y1 + 92 * s, fitText(smallFont, "Reise ca. " + travelText(tg.days), tw), smallFont, TEXT, "w");
      } else if (this.kind === "schiff") {
        const cr = app.data.cruises.cruises[this.indices[i]];
        const pn = cr.ports.map(p => app.data.cruises.ports[p].name);
        const via = pn[0] === pn[pn.length - 1] ? "↻  " + pn.slice(1, -1).join(", ") : "→  " + pn.slice(1).join(", ");
        c.text(tx, y1 + 40 * s, fitText(nameFont, cr.title, tw), nameFont, TEXT, "w");
        c.text(tx, y1 + 66 * s, fitText(smallFont, "ab " + pn[0], tw), smallFont, MUTED, "w");
        c.text(tx, y1 + 92 * s, fitText(smallFont, via, tw), smallFont, TEXT, "w");
      } else if (first === last) {
        c.text(tx, y1 + 40 * s, fitText(nameFont, stations[first], tw), nameFont, TEXT, "w");
        c.text(tx, y1 + 90 * s, "↻  Ringfahrt", nameFont, TEXT, "w");
      } else {
        c.text(tx, y1 + 40 * s, fitText(nameFont, stations[first], tw), nameFont, TEXT, "w");
        c.text(tx, y1 + 65 * s, "⇅", smallFont, MUTED, "w");
        c.text(tx, y1 + 90 * s, fitText(nameFont, stations[last], tw), nameFont, TEXT, "w");
      }
    }
  }

  scrollTo(y) {
    this.scrollTarget = y;
    this.app.animate();
  }

  tick() {
    if (this.scrollTarget === null) return false;
    const d = this.scrollTarget - this.scroll;
    if (Math.abs(d) < 1) {
      this.scroll = this.scrollTarget;
      this.scrollTarget = null;
      return false;
    }
    this.scroll += d * 0.25;
    return true;
  }

  back() {
    if (this.kind === "bbus") return this.app.show(new RegionScreen(this.app, this.region));
    this.app.show(new HomeScreen(this.app, MODES.findIndex(m => m[0] === this.kind)));
  }

  open(i) {
    this.selected = i;
    const gi = this.indices[i];
    if (this.kind === "flug") this.app.show(new FlightScreen(this.app, gi, 0, this));
    else if (this.kind === "rakete") this.app.show(new RocketScreen(this.app, gi, 0, this));
    else if (this.kind === "uboot") this.app.show(new SubmarineScreen(this.app, gi, 0, this));
    else if (this.kind === "reisebus") this.app.show(new CoachScreen(this.app, gi, 0, this));
    else if (this.kind === "schiff") this.app.show(new CruiseScreen(this.app, gi, 0, this));
    else this.app.show(new RideScreen(this.app, this.kind, gi, this));
  }

  key(k, char) {
    const n = this.lines.length;
    if (k === "Right") this.selected = Math.min(n - 1, this.selected + 1);
    else if (k === "Left") this.selected = Math.max(0, this.selected - 1);
    else if (k === "Down") this.selected = Math.min(n - 1, this.selected + this.cols);
    else if (k === "Up") this.selected = Math.max(0, this.selected - this.cols);
    else if (k === "Next") this.selected = Math.min(n - 1, this.selected + this.cols * 3);
    else if (k === "Prior") this.selected = Math.max(0, this.selected - this.cols * 3);
    else if (KEYS_OK.has(k)) return this.open(this.selected);
    else if (KEYS_BACK.has(k)) return this.back();
    else if (char && /^[0-9a-zäöü]$/i.test(char)) {
      // Liniennummer eintippen springt direkt zur Linie (z. B. "100")
      const t = now();
      this.typed = (t - this.typedAt < 1.5 ? this.typed : "") + char.toUpperCase();
      this.typedAt = t;
      // erst der volle Name („100“, „RE1“), sonst nur die Nummer („10“ findet „ICE 10“)
      const names = this.lines.map(line => line.name.toUpperCase().replace(/ /g, ""));
      for (const candidates of [names, names.map(n => n.replace(/^[A-Z]+/, ""))]) {
        const i = candidates.findIndex(n => n.startsWith(this.typed));
        if (i >= 0) { this.selected = i; break; }
      }
    } else return;
    this.follow = true;
    this.app.redraw();
  }

  wheel(delta) {
    this.scrollTarget = (this.scrollTarget !== null ? this.scrollTarget : this.scroll) - delta;
    this.app.animate();
  }

  drag(dy) {
    this.scrollTarget = null;
    this.scroll -= dy;
    this.app.redraw();
  }

  dragEnd(v) {
    // mit Schwung weiterrollen, wie man es vom Handy kennt
    if (Math.abs(v) > 0.2) this.scrollTo(this.scroll - v * 300);
  }

  motion(x, y) {
    for (const [i, x1, y1, x2, y2] of this.cards) {
      if (x1 <= x && x <= x2 && y1 <= y && y <= y2 && i !== this.selected) {
        this.selected = i;
        this.app.redraw();
      }
    }
  }
}

/** Bus in Brandenburg: erst den Landkreis bzw. die kreisfreie Stadt wählen (mit Autokennzeichen). */
class RegionScreen extends LinesScreen {
  constructor(app, selected = null) {
    super(app, "bbus", -1);
    const counts = {};
    for (const line of app.data.lines.bbus || []) counts[line.region] = (counts[line.region] || 0) + 1;
    const regions = app.data.regions || {};
    const codes = Object.keys(counts).sort((a, b) => regions[a].name.localeCompare(regions[b].name, "de"));
    this.region = null;
    this.lines = codes.map(k => ({ name: regions[k].short, color: regions[k].color, code: k, title: regions[k].name, count: counts[k] }));
    this.indices = this.lines.map((_, i) => i);
    this.selected = Math.max(0, codes.indexOf(selected));
  }

  titleText() { return "Bus Brandenburg: Wohin fährst du?"; }

  cardText(c, i, line, tx, tw, y1, nameFont, smallFont) {
    const s = this.app.s;
    c.text(tx, y1 + 40 * s, fitText(nameFont, line.title, tw), nameFont, TEXT, "w");
    c.text(tx, y1 + 66 * s, fitText(smallFont, line.code < "12060" ? "Kreisfreie Stadt" : "Landkreis", tw), smallFont, MUTED, "w");
    c.text(tx, y1 + 92 * s, fitText(smallFont, `${line.count} Buslinien`, tw), smallFont, TEXT, "w");
  }

  back() { this.app.show(new HomeScreen(this.app, MODES.findIndex(m => m[0] === "bbus"))); }

  open(i) {
    this.selected = i;
    this.app.show(new LinesScreen(this.app, "bbus", -1, this.lines[i].code));
  }
}

/** [Name, Taste, „wohin“] – Bus und Tram fahren auf den Betriebshof, Bahnen aufs Abstellgleis,
 *  die Fähre ins Bootshaus. */
function depotInfo(kind) {
  if (kind === "bus" || kind === "tram" || kind === "bbus") return ["Betriebshof", "B", "auf den Betriebshof"];
  if (kind === "faehre") return ["Bootshaus", "B", "ins Bootshaus"];
  return ["Abstellgleis", "A", "aufs Abstellgleis"];
}

/** „wo“: auf dem Betriebshof, auf dem Abstellgleis, im Bootshaus. */
function depotAt(kind) {
  return kind === "faehre" ? "im Bootshaus" : "auf dem " + depotInfo(kind)[0];
}

/** Was beim Losfahren auf der Anzeige steht. */
function departureText(kind) {
  return kind === "faehre" ? "Leinen los!" : "Zurückbleiben, bitte!";
}

class RideScreen extends Screen {
  constructor(app, kind, lineIndex, linesScreen) {
    super(app);
    this.kind = kind;
    this.line = app.data.lines[kind][lineIndex];
    this.lineIndex = lineIndex;
    this.linesScreen = linesScreen;
    this.direction = 0;
    this.index = 0;
    this.pos = 0;            // animierte Position des Fahrzeugs
    this.scroll = null;
    this.backwards = false;  // Fahrzeug schaut nach links, wenn man zurückfährt
    this.message = this.line.historic
      ? [`Zeitreise! Die ${this.line.name} fuhr ${this.line.years || "früher"}.`, now() + 4]
      : this.line.planned ? ["Einsteigen, bitte! Diese Linie ist erst geplant.", now() + 3] : ["Einsteigen, bitte!", now() + 2];
    this.lastWheel = 0;
    this.dragAcc = 0;
    this.v = 0;              // Tempo in der Cockpit-Ansicht (Stationen pro Sekunde)
    this.lastTick = 0;
    this.speed = 0;          // 0…1 für den Tacho
    this.depot = false;      // steht auf dem Betriebshof bzw. Abstellgleis hinter der Endstation
    this.washStart = null;   // seit wann das Fahrzeug durch die Waschanlage fährt
    this.fullLine = this.line;   // Taste E kürzt die Linie nur für diese Fahrt (this.line), nicht dauerhaft
    this.door = null;        // offene Türen mit Blick in den Innenraum (Taste Ö)
    this.doorCount = 0;
    [this.weather, this.fireworks] = rollWeather(app.today);   // Wetter im Cockpit, je Fahrt neu
    const greet = { weihnachten: "Frohe Weihnachten!", silvester: app.today.getMonth() === 0 ? "Frohes neues Jahr!" : "Guten Rutsch!" }[holiday(app.today)];
    if (greet && !notRunning(this.line)) this.message = ["Einsteigen, bitte! " + greet, now() + 3];
    const rng = seededRandom(this.line.name);
    this.riders = rng.shuffle(SLOTS.map((_, i) => i)).slice(0, 3).map(slot => ({ look: randomLook(rng), slot }));
  }

  /** Fahrtrichtung an jeder Station in der aktuellen Richtung (für die Kurven im Cockpit). */
  get headings() {
    const key = this.direction + "/" + this.stops.length + "/" + this.stops[0];
    if (this.headingsKey !== key) {
      this.headingsCache = trackHeadings(this.app.data.coords || {}, this.stops);
      this.headingsKey = key;
    }
    return this.headingsCache;
  }

  /** Wellenhöhe 0…1 an der aktuellen Stelle (nur Fähre): je Abschnitt ausgelost, weich übergeblendet. */
  sea() {
    if (this.kind !== "faehre") return 0;
    const key = this.direction + "/" + this.stops.length;
    if (this.seaKey !== key) {
      this.seaCache = Array.from({ length: Math.max(1, this.stops.length - 1) }, () => SEA_STATES[rollSea(FERRY_SEA_WEIGHTS)][1]);
      this.seaKey = key;
    }
    const a = this.seaCache, t = Math.max(0, Math.min(a.length - 1e-6, this.pos)), i = Math.floor(t);
    const nxt = a[Math.min(i + 1, a.length - 1)];
    const f = Math.max(0, (t - i - 0.7) / 0.3);         // kurz vor dem nächsten Anleger in den neuen Seegang
    return a[i] + (nxt - a[i]) * f * f * (3 - 2 * f);
  }

  /** Höhe jeder Station in der aktuellen Richtung (für die Hügel im Cockpit). */
  get heights() {
    const key = this.direction + "/" + this.stops.length + "/" + this.stops[0];
    if (this.heightsKey !== key) {
      this.heightsCache = trackHeights(this.kind, this.stops);
      this.heightsKey = key;
    }
    return this.heightsCache;
  }

  /** Höhenlage jedes Bahnhofs in der aktuellen Richtung (für die Cockpit-Ansicht). */
  get levels() {
    const key = this.direction + "/" + this.stops.length;
    if (this.levelsKey !== key) {
      const names = this.stops.map(k => this.app.data.stations[k]);
      this.levelsCache = names.map((_, i) => stationLevel(this.kind, this.line.name, names, i));
      this.levelsKey = key;
    }
    return this.levelsCache;
  }

  /** Wohin das Fahrzeug fährt: die Station – oder eine Zeile weiter auf Betriebshof/Abstellgleis. */
  get target() { return this.index + (this.depot ? 1 : 0); }

  /** Echte Fahrzeit in Sekunden von Station i zur nächsten (laut Fahrplan, sonst geschätzt). */
  segmentSeconds(i) {
    let minutes = this.travelTime(i);
    if (minutes === null || minutes === undefined) minutes = { ice: 30, regio: 6 }[this.kind] || 2;
    return Math.max(30, minutes * 60);                 // „< 1 Min.“ dauert eine halbe Minute
  }

  /** Bei „Fahrzeit wie in echt“ unterwegs: [Abschnitt, vorwärts?, Zeitanteil 0…1, Dauer in s], sonst null.
   *  Die Position folgt einer weichen Kurve (anfahren, fahren, bremsen); der Zeitanteil wird aus der Position
   *  zurückgerechnet, so braucht es keinen eigenen Zustand. */
  /** Lage der Stationen in der Cockpit-Szene (bei „Fahrzeit wie in echt“ so lang wie in echt). */
  get track() {
    const rt = this.app.realTime();
    const key = [this.direction, this.stops.length, this.stops[0], rt, this.line.name].join("|");
    if (this.trackKey !== key) {
      const n = this.stops.length, lengths = [];
      const v = VMAX[this.kind] / 3.6 * RT_CRUISE;          // m/s im Mittel, passend zum Tacho
      for (let i = 0; i < n - 1; i++) lengths.push(rt ? Math.max(SEG, v * this.segmentSeconds(i)) : SEG);
      this.trackCache = new Track(lengths);
      this.trackKey = key;
    }
    return this.trackCache;
  }

  rtState() {
    if (!this.app.realTime() || this.depot || this.washing) return null;
    const n = this.stops.length, d = this.target - this.pos;
    if (Math.abs(d) <= 0.003 || !(this.pos >= 0 && this.pos <= n - 1) || n < 2) return null;
    const fwd = d > 0;
    let seg = fwd ? Math.floor(this.pos + 1e-9) : Math.ceil(this.pos - 1e-9) - 1;
    seg = Math.max(0, Math.min(n - 2, seg));
    const prog = Math.max(0, Math.min(1, fwd ? this.pos - seg : seg + 1 - this.pos));
    const u = 0.5 - Math.sin(Math.asin(1 - 2 * prog) / 3);   // Umkehrung von u² (3 − 2u)
    return [seg, fwd, u, this.segmentSeconds(seg)];
  }

  /** Bei echter Fahrzeit: [nächste Station, Sekunden bis dahin] während der Fahrt, sonst null. */
  rtNext() {
    const rt = this.rtState();
    if (!rt) return null;
    const [seg, fwd, u, T] = rt;
    return [fwd ? seg + 1 : seg, (1 - u) * T];
  }

  toggleRealTime() {
    const app = this.app;
    app.settings.real_time = !app.realTime();
    app.saveSettings();
    this.say(app.realTime() ? "Fahrzeit wie in echt" : "Schnelle Fahrt (wie im Spiel)", 2.5);
    app.redraw();
    app.animate();
  }

  atTerminus() { return !this.ring && (this.index === 0 || this.index === this.stops.length - 1); }

  depotHint() {
    const key = depotInfo(this.kind)[1];
    this.say(`Pause ${depotAt(this.kind)}. Zurück auf die Strecke: Taste ${key}`, 2.5);
    this.app.animate();
  }

  get washing() { return this.washStart !== null; }
  get washTime() { return now() - this.washStart; }

  /** Taste W: auf dem Abstellgleis bzw. Betriebshof einmal durch die Waschanlage. */
  wash() {
    if (this.washing) return;
    if (!this.depot) {
      const key = depotInfo(this.kind)[1];
      this.say(`Gewaschen wird ${depotAt(this.kind)}: an der Endstation Taste ${key}`, 3);
    } else {
      this.washStart = now();
      this.app.sound.play("bus");          // Rauschen und Zischen wie in der Waschanlage
    }
    this.app.animate();
  }

  /** Taste E: die Linie endet hier – oder fährt wieder bis zur echten Endstation (nur für diese Fahrt). */
  toggleEnd() {
    if (this.depot) return this.depotHint();
    const st = this.app.data.stations, here = this.stops[this.index];
    if (this.line !== this.fullLine) {
      // Kürzung aufheben: wieder die ganze Linie, in derselben Fahrtrichtung (gleicher nächster Halt)
      const nxt = this.index + 1 < this.stops.length ? this.stops[this.index + 1] : null;
      const sameWay = stops => {
        const i = stops.indexOf(here);
        return (nxt === null && i < stops.length - 1) || (i + 1 < stops.length && stops[i + 1] === nxt);
      };
      const dirs = this.fullLine.directions;
      let d = dirs.findIndex(stops => stops.includes(here) && sameWay(stops));
      if (d < 0) d = dirs.findIndex(stops => stops.includes(here));
      this.line = this.fullLine;
      this.direction = d;
      this.index = Math.max(0, this.stops.indexOf(here));
      this.say("Die Linie fährt wieder bis " + st[this.stops[this.stops.length - 1]], 3);
    } else if (this.index === 0) {
      this.say("Hier beginnt die Linie – fahr erst ein Stück.", 2.5);
    } else if (this.index === this.stops.length - 1 && !this.ring) {
      this.say("Das ist schon die Endstation.", 2.5);
    } else {
      const short = this.stops.slice(0, this.index + 1);
      this.line = Object.assign({}, this.fullLine, { directions: [short, short.slice().reverse()] });
      this.direction = 0;
      this.say("Endstation! Die Linie endet heute hier.", 2.5);
    }
    this.pos = this.index;
    this.backwards = false;
    this.scroll = null;
    this.app.animate();
  }

  /** Taste B/A: an der Endhaltestelle auf den Betriebshof bzw. aufs Abstellgleis – und wieder zurück. */
  toggleDepot(key = null) {
    const [, wanted, where] = depotInfo(this.kind);
    if (this.washing) return;            // erst fertig waschen
    if (key && key.toUpperCase() !== wanted) {
      this.say(wanted === "A" ? "Bahnen fahren aufs Abstellgleis: Taste A" : `${MODE[this.kind][1]} fährt ${where}: Taste B`, 2.5);
    } else if (this.depot) {
      // zurück auf die Strecke – gewendet, also in Gegenrichtung ab derselben Endhaltestelle
      const here = this.stops[this.index];
      this.depot = false;
      this.direction = 1 - this.direction;
      this.index = Math.max(0, this.stops.indexOf(here));
      this.pos = this.index - 1;
      this.backwards = false;
      this.scroll = null;
      this.say("Zurück auf der Strecke – nach " + this.app.data.stations[this.stops[this.stops.length - 1]], 3);
    } else if (this.ring) {
      this.say("Die Ringbahn hat keine Endhaltestelle.", 2.5);
    } else if (!this.atTerminus()) {
      this.say(`${where[0].toUpperCase()}${where.slice(1)} geht es nur an der Endhaltestelle.`, 2.5);
    } else {
      if (this.index === 0) {
        // am Anfang der Linie: erst wenden, damit der Betriebshof „hinter“ der Endstation liegt
        const here = this.stops[0];
        this.direction = 1 - this.direction;
        const i = this.stops.indexOf(here);
        this.index = i >= 0 ? i : this.stops.length - 1;
        this.pos = this.index;
        this.scroll = null;
      }
      this.depot = true;
      this.backwards = false;
      this.say(`Wir fahren ${where}.`, 2.5);
    }
    this.app.animate();
  }

  get cockpit() { return this.app.cockpit; }

  toggleCockpit() {
    this.app.cockpit = !this.app.cockpit;
    this.scroll = null;
    this.app.redraw();
    this.app.animate();
  }

  get stops() { return this.line.directions[this.direction]; }
  get ring() { const st = this.stops; return st[0] === st[st.length - 1]; }

  /** Fahrzeit in Minuten von Station i zur nächsten (laut VBB-Fahrplan) oder null. */
  travelTime(i) {
    const stops = this.stops;
    if (i + 1 >= stops.length) return null;
    const pairs = this.app.travelTimes(this.fullLine);
    // fehlt der Abschnitt in dieser Richtung (z. B. nach Taste E), gilt die Gegenrichtung
    let v = pairs.get(stops[i] + ">" + stops[i + 1]);
    if (v === undefined) v = pairs.get(stops[i + 1] + ">" + stops[i]);
    return v === undefined ? null : v;
  }

  transferOptions(i = null) {
    const key = this.stops[i === null ? this.index : i];
    return this.app.transfers.options(key, [this.kind, this.lineIndex], this.app.transferKinds(this.kind));
  }

  draw(c, w, h) {
    if (this.app.journey) this.app.journey.rideScreen = this;
    if (this.door) this.door.draw(c, w, h);
    else this.drawView(c, w, h);
  }

  drawView(c, w, h) {
    if (this.cockpit) return drawCockpit(this, c, w, h);
    const app = this.app, s = app.s;
    const st = app.data.stations;
    const line = this.line, kind = this.kind, color = line.color;
    const stops = this.stops;
    const top = HEADER_H * s;

    // --- Liste der Stationen (links) ---------------------------------
    const panelW = Math.min(430 * s, w * 0.38);
    const listX2 = w - panelW - 20 * s;
    const viewH = h - top;
    const rowH = ROW_H * s;
    if (this.scroll === null) this.scroll = this.pos * rowH - (viewH / 2 - rowH / 2);
    const vehLen = 150 * s;
    const vehX = 34 * s + vehLen / 2;
    const trackX = vehX + vehLen / 2 + 36 * s;
    const nameX = trackX + 48 * s;
    const rowY = i => top + i * rowH - this.scroll + rowH / 2;

    const [depotName, depotKey] = depotInfo(kind);
    const curY = rowY(this.target);
    c.roundRect(24 * s, curY - rowH / 2 + 4 * s, listX2, curY + rowH / 2 - 4 * s, 18 * s, { fill: HIGHLIGHT });

    // Gleis
    const yFirst = rowY(0), yLast = rowY(stops.length - 1);
    const tw = 16 * s;
    if (this.depot || this.pos < 0) {
      // Betriebshof/Abstellgleis: grauer Abzweig hinter (bzw. beim Zurückkommen vor) der Endstation
      const dr = this.depot ? stops.length : -1, dy = rowY(dr);
      const ctx = c.ctx;
      ctx.setLineDash([6, 4]);
      c.line([[trackX, rowY(dr + (this.depot ? -1 : 1))], [trackX, dy]], { fill: "#9A9488", width: tw * 0.7 });
      ctx.setLineDash([]);
      const r = 15 * s;
      c.rect(trackX - r - 2.5 * s, dy - r - 2.5 * s, trackX + r + 2.5 * s, dy + r + 2.5 * s, "#6B6560");
      c.rect(trackX - r + 2.5 * s, dy - r + 2.5 * s, trackX + r - 2.5 * s, dy + r - 2.5 * s, "white");
      c.text(nameX, dy, `${depotName} (${st[stops[this.index]]})`, app.font(this.depot ? 26 : 22, this.depot ? "bold" : "normal"),
        this.depot ? TEXT : MUTED, "w");
    }
    c.line([[trackX, Math.max(top, yFirst)], [trackX, Math.min(h, yLast)]], { fill: color, width: tw, cap: "round" });
    if (this.pos > 0) {
      c.line([[trackX, Math.max(top, yFirst)], [trackX, rowY(this.pos)]], { fill: darker(color, 0.6), width: tw, cap: "round" });
    }

    const nameFont = app.font(22), curFont = app.font(26, "bold"), miniFont = app.font(13, "bold");
    const timeFont = app.font(12, "bold");
    stops.forEach((key, i) => {
      const y = rowY(i);
      if (y < top - rowH || y > h + rowH) return;
      // Fahrzeit bis zur nächsten Station, klein neben der Strecke
      const minutes = this.travelTime(i);
      if (minutes !== null) c.text(trackX + 20 * s, y + rowH / 2, minutesText(minutes), timeFont, i < this.index ? "#B5AD9E" : "#7D766A", "w");
      const end = i === 0 || i === stops.length - 1;
      const r = (end ? 17 : 12) * s;
      c.oval(trackX - r, y - r, trackX + r, y + r, { fill: "white", outline: darker(color, 0.8), width: 5 * s });
      const current = i === this.index && !this.depot;
      const font = current ? curFont : nameFont;
      const fill = i >= this.index ? TEXT : MUTED;
      // Der Name hat Vorrang; Linienschilder bekommen höchstens 45 % der Breite
      const others = this.transferOptions(i);
      const widths = others.map(o => Math.max(30 * 1.6 * s, miniFont.measure(o.name) + 30 * 0.6 * s) + 6 * s);
      const rowW = listX2 - nameX - 16 * s;
      const badgeSpace = others.length ? Math.min(widths.reduce((a, b) => a + b, 0) + 14 * s, rowW * 0.45) : 0;
      const name = fitText(font, st[key], Math.max(80 * s, rowW - badgeSpace));
      c.text(nameX, y, name, font, fill, "w");
      let x = nameX + font.measure(name) + 14 * s;
      const plusW = miniFont.measure("+99") + 6 * s;
      for (let n = 0; n < others.length; n++) {
        const rest = others.length - n;
        if (x + widths[n] + (rest > 1 ? plusW : 0) > listX2 - 10 * s) {
          c.text(x, y, `+${rest}`, miniFont, MUTED, "w");
          break;
        }
        const o = others[n];
        x += drawBadge(c, x, y, o.name, o.color, o.kind, 30 * s, miniFont) + 6 * s;
      }
      app.hit(24 * s, y - rowH / 2, listX2, y + rowH / 2, () => this.goTo(i));
      if (current && others.length) {
        // Klick auf die Linienschilder der aktuellen Station = umsteigen
        app.hit(nameX + font.measure(name), y - rowH / 2, listX2, y + rowH / 2, () => this.change());
      }
    });

    // Fahrzeug
    drawVehicle(c, kind, vehX, rowY(this.pos) + 4 * s, vehLen, this.backwards);
    if (this.washing) {
      // Seifenblasen steigen auf
      const t = this.washTime, vy = rowY(this.pos);
      for (let i = 0; i < 14; i++) {
        const rise = (t * 0.6 + rnd(i, 31)) % 1.0;
        const bx = vehX + (rnd(i, 32) - 0.5) * vehLen, by = vy + 20 * s - rise * 90 * s;
        const r = (4 + 7 * rnd(i, 33)) * s;
        c.oval(bx - r, by - r, bx + r, by + r, { fill: "#EAF6FF", outline: "#8CC4EE", width: Math.max(1, 1.5 * s) });
      }
    }

    // Kopfzeile zuletzt, damit die Liste darunter verschwindet
    const [hh, left] = header(app, c, w, color, () => this.back());
    const badgeFont = app.font(34, "bold");
    const bx = left + 30 * s;
    const bw = drawBadge(c, bx, hh / 2, line.name, color, kind, 64 * s, badgeFont, 5 * s);
    let dest = this.ring ? "Ringfahrt ↻" : "nach " + st[stops[stops.length - 1]];
    if (line.planned) dest += "  (geplant)";
    else if (line.historic) dest += "  (ehemalig)";
    const tf = app.font(28, "bold");
    c.text(bx + bw + 30 * s, hh / 2, fitText(tf, dest, w - (bx + bw + 60 * s)), tf, textColorFor(color), "w");

    // --- Infotafel (rechts) -----------------------------------------
    const px1 = w - panelW, px2 = w - 24 * s;
    const py = top + 24 * s;
    const pw = px2 - px1 - 48 * s;
    c.roundRect(px1 + 5 * s, py + 7 * s, px2 + 5 * s, h - 24 * s + 7 * s, 26 * s, { fill: SHADOW });
    c.roundRect(px1, py, px2, h - 24 * s, 26 * s, { fill: PANEL });
    const ix = px1 + 24 * s;
    const labelFont = app.font(14, "bold"), bigFont = app.font(26, "bold"), midFont = app.font(20, "bold");

    // Netzplan oben in der Tafel, mit dem aktuellen Standort
    const mapH = Math.min(pw * 0.68, (h - top) * 0.3);
    const coords = app.data.coords || {};
    const path = stops.filter(k => coords[k]).map(k => coords[k]);
    app.networkMap(kind).draw(c, ix - 8 * s, py + 16 * s, ix + pw + 8 * s, py + 16 * s + mapH, s,
      line.name, path, this.pos, MODE[kind][1], app.font(11, "bold"));
    let y = py + 16 * s + mapH + 24 * s;

    const onWay = this.rtNext();                         // Fahrzeit wie in echt: gerade zwischen zwei Stationen
    const hereLabel = onWay ? "UNTERWEGS NACH" : "DU BIST HIER";
    const hereInfo = onWay ? "noch " + clockText(onWay[1]) : this.depot ? "Pause" : `Station ${this.index + 1} von ${stops.length}`;
    const hereName = onWay ? st[stops[onWay[0]]] : this.depot ? depotName : st[stops[this.index]];
    c.text(ix, y, hereLabel, labelFont, "#F7D117", "w");
    c.text(ix + pw, y, hereInfo, app.font(14), "#B8C4D0", "e");
    y += 22 * s;
    for (const ln of wrapText(bigFont, hereName, pw, 2)) {
      c.text(ix, y, ln, bigFont, "white", "nw");
      y += bigFont.linespace();
    }
    y += 14 * s;
    const last = this.index === stops.length - 1;
    if (this.depot || last) {
      let [title, info] = this.ring ? ["RUNDE GESCHAFFT", "Einmal rund um die Stadt!"] : ["ENDSTATION", "Bitte alle aussteigen!"];
      if (this.depot) [title, info] = ["PAUSE", `Zurück auf die Strecke: Taste ${depotKey}`];
      c.text(ix, y, title, labelFont, "#F7D117", "w");
      y += 22 * s;
      for (const ln of wrapText(midFont, info, pw, 2)) {
        c.text(ix, y, ln, midFont, "#9FE3B0", "nw");
        y += midFont.linespace();
      }
    } else {
      c.text(ix, y, "NÄCHSTER HALT", labelFont, "#F7D117", "w");
      const minutes = this.travelTime(this.index);
      if (minutes !== null) c.text(ix + pw, y, "Fahrzeit " + minutesText(minutes), app.font(14), "#B8C4D0", "e");
      y += 22 * s;
      for (const ln of wrapText(midFont, st[stops[this.index + 1]], pw, 2)) {
        c.text(ix, y, ln, midFont, "#CFE8FF", "nw");
        y += midFont.linespace();
      }
    }
    y += 12 * s;
    const barW = px2 - px1 - 48 * s;
    c.roundRect(ix, y, ix + barW, y + 14 * s, 7 * s, { fill: "#3A4A5C" });
    const frac = Math.max(0, Math.min(1, this.pos / Math.max(1, stops.length - 1)));
    if (frac > 0) c.roundRect(ix, y, ix + Math.max(14 * s, barW * frac), y + 14 * s, 7 * s, { fill: color });

    // Knöpfe: [Beschriftung, Aktion, aktiv, Farbe, Schriftfarbe, Schriftgröße]
    const buttons = [
      ["▲", () => this.prev(), this.index > 0 && !this.depot, "#F7D117", PANEL, 36],
      ["▼", () => this.next(), !last || this.ring, "#F7D117", PANEL, 36],
      ["Türen", () => this.doors(), true, "#E8483B", "white", 18],
      ["Ansage", () => this.announce(), true, "#3D8BD4", "white", 17],
      [depotKey, () => this.toggleDepot(), this.depot || this.atTerminus(), "#8E6BBF", "white", 30],
      ["Ö", () => this.toggleOpen(), !this.depot && !this.washing, "#2BA59B", "white", 30],
    ];
    const bgap = 12 * s;
    const bsize = Math.min(84 * s, (pw - (buttons.length - 1) * bgap) / buttons.length);
    const by2 = h - 50 * s;
    const btnY = by2 - bsize - 76 * s;
    const cx = (px1 + px2) / 2;
    let bx1 = cx - (buttons.length * bsize + (buttons.length - 1) * bgap) / 2;
    for (const [sym, cb, enabled, bg, fg, size] of buttons) {
      c.roundRect(bx1, btnY, bx1 + bsize, btnY + bsize, 24 * s, { fill: enabled ? bg : "#3A4A5C" });
      c.text(bx1 + bsize / 2, btnY + bsize / 2, sym, app.font(size, "bold"), enabled ? fg : "#5A6A7C");
      if (enabled) app.hit(bx1, btnY, bx1 + bsize, btnY + bsize, cb);
      bx1 += bsize + bgap;
    }
    const rbw = px2 - px1 - 48 * s, rbh = 56 * s, rby = by2 - rbh;
    c.roundRect(ix, rby, ix + rbw, rby + rbh, 28 * s, { fill: this.depot ? "#3A4A5C" : "white" });
    c.text(ix + rbw / 2, rby + rbh / 2, "⇄  Andere Richtung", app.font(20, "bold"), this.depot ? "#5A6A7C" : PANEL);
    if (!this.depot) app.hit(ix, rby, ix + rbw, rby + rbh, () => this.switchDirection());

    // Durchsage als Leuchtanzeige zwischen Fortschritt und Knöpfen
    let [text, until] = this.message;
    if (!(text && now() < until)) text = "";
    if (this.washing) text = washPhase(this.washTime);
    const boxY1 = y + 14 * s + 16 * s, boxY2 = btnY - 14 * s;
    if (boxY2 - boxY1 >= 40 * s) {
      c.roundRect(ix, boxY1, ix + pw, boxY2, 14 * s, { fill: "#11181F", outline: "#3A4A5C", width: 2 * s });
      const mf = app.font(boxY2 - boxY1 > 70 * s ? 22 : 19, "bold");
      let lines, font, fill;
      if (text) {
        [lines, font, fill] = [wrapText(mf, text, pw - 24 * s, 2), mf, "#FFB000"];
      } else if (this.depot) {
        [lines, font, fill] = [[`Taste ${depotKey}: zurück`, "Taste W: waschen"], mf, "#C8B6F0"];
        const mid = (boxY1 + boxY2) / 2;
        app.hit(ix, boxY1, ix + pw, mid, () => this.toggleDepot());
        app.hit(ix, mid, ix + pw, boxY2, () => this.wash());
      } else if (last && !this.ring) {
        // an der Endstation: Betriebshof bzw. Abstellgleis anbieten
        [lines, font, fill] = [wrapText(mf, `Taste ${depotKey}: ${depotName}`, pw - 24 * s, 2), mf, "#C8B6F0"];
        app.hit(ix, boxY1, ix + pw, boxY2, () => this.toggleDepot());
      } else if (this.transferOptions().length) {
        // Auffordern, wenn man hier umsteigen kann
        [lines, font, fill] = [wrapText(mf, "Umsteigen? Drücke U", pw - 24 * s, 2), mf, "#7FD4FF"];
        app.hit(ix, boxY1, ix + pw, boxY2, () => this.change());
      } else {
        font = app.font(18);
        fill = "#5A6A7C";
        lines = wrapText(font, "↑ ↓ fahren · Ö Türen auf · V Ansage", pw - 24 * s, 2);
      }
      const lh = font.linespace();
      let ty = (boxY1 + boxY2) / 2 - lh * (lines.length - 1) / 2;
      for (const ln of lines) { c.text(cx, ty, ln, font, fill); ty += lh; }
    } else if (text) {
      // Sehr kleines Fenster: Durchsage über die Liste legen
      const mf = app.font(26, "bold");
      const mw = mf.measure(text) + 60 * s;
      const mx = (listX2 + 20 * s) / 2, my = h - 60 * s;
      c.roundRect(mx - mw / 2, my - 30 * s, mx + mw / 2, my + 30 * s, 30 * s, { fill: PANEL });
      c.text(mx, my, text, mf, "#FFB000");
    }
    if (app.journey) drawRouteBar(app, c, 24 * s, h - 72 * s, listX2, h - 14 * s, this);   // geplante Fahrt immer im Blick
  }

  tick() {
    if (this.door) {
      if (this.door.finished()) {
        this.door = null;
        return true;
      }
      return this.door.animating() || now() < this.message[1];
    }
    if (this.washing) {
      this.speed = 5 / VMAX[this.kind];           // Schrittgeschwindigkeit am Tacho
      if (this.washTime >= WASH_TIME) {
        this.washStart = null;
        this.speed = 0;
        this.say("Blitzblank! Fertig gewaschen.", 3);
      }
      return true;
    }
    let moving = false;
    const d = this.target - this.pos;
    const rt = this.rtState();
    if (rt) {
      // Fahrzeit wie in echt: jeder Abschnitt dauert so lange wie im Fahrplan, an jeder Station wird gehalten
      const [seg, fwd, u0, period] = rt;
      const t = now(), dt = Math.min(0.1, Math.max(0.001, t - this.lastTick));
      this.lastTick = t;
      const u = Math.min(1, u0 + dt / period), prog = u * u * (3 - 2 * u);
      let p = fwd ? seg + prog : seg + 1 - prog;
      if (u >= 1) p = fwd ? seg + 1 : seg;
      this.pos = fwd ? Math.min(p, this.target) : Math.max(p, this.target);
      this.v = 0;
      this.speed = 0.92 * 4 * u * (1 - u);
      moving = true;
    } else if (Math.abs(d) > 0.003) {
      let step;
      if (this.cockpit) {
        // Im Führerstand gemächlich: anfahren, rollen, vor der Station bremsen – nach echter Zeit
        const t = now(), dt = Math.min(0.1, Math.max(0.001, t - this.lastTick));
        this.lastTick = t;
        const target = Math.min(COCKPIT_SPEED, Math.max(0.12, Math.abs(d) * 2.4));
        this.v += (target - this.v) * Math.min(1, dt * 4);
        step = this.v * dt;
        this.speed = this.v / COCKPIT_SPEED;
      } else {
        step = Math.max(0.04, Math.abs(d) * 0.18);
      }
      this.pos += Math.sign(d) * Math.min(step, Math.abs(d));
      moving = true;
    } else {
      this.pos = this.target;
      this.v = 0;
      if (this.speed > 0.01) { this.speed *= 0.6; moving = true; } else this.speed = 0;
    }
    const s = this.app.s;
    const rowH = ROW_H * s, viewH = this.app.height - HEADER_H * s;
    const target = this.pos * rowH - (viewH / 2 - rowH / 2);
    if (this.scroll !== null && Math.abs(target - this.scroll) > 0.5) {
      this.scroll += (target - this.scroll) * 0.3;
      moving = true;
    }
    if (this.kind === "faehre" && this.app.cockpit && !this.depot && this.sea() > 0.05) moving = true;   // Wellen laufen weiter
    if (this.app.cockpit && weatherActive(this)) moving = true;   // Regen, Schnee, Schlitten und Feuerwerk bewegen sich
    return moving || now() < this.message[1];
  }

  say(text, seconds = 1.6) {
    this.message = [text, now() + seconds];
  }

  goTo(i) {
    if (this.depot) return this.depotHint();
    if (i === this.index) return;
    this.backwards = i < this.index;
    if (this.index === 0 && i > 0) this.say(departureText(this.kind));
    this.index = i;
    this.arrived();
    this.app.animate();
  }

  arrived() {
    if (this.index === this.stops.length - 1) {
      this.say(this.ring ? "Einmal rund um die Stadt!" : "Endstation – bitte alle aussteigen!", 3);
    }
    if (this.app.journey) this.app.journey.onArrive(this);
  }

  /** Taste P: von der aktuellen Haltestelle aus neu zum Ziel der Fahrt planen. */
  replan() {
    const jr = this.app.journey;
    if (jr) this.app.show(new RoutePlanScreen(this.app, this.stops[this.index], jr.goal, jr.planScreen ? jr.planScreen.homeButton : HomeScreen.ROUTE));
  }

  next() {
    if (this.depot) return this.depotHint();
    const last = this.stops.length - 1;
    if (this.index === last && this.ring) {
      // Ringbahn: Start und Ziel sind derselbe Bahnhof, also einfach weiterfahren
      this.index = this.pos = 0;
      this.scroll = null;
    }
    if (this.index < last) {
      this.say(departureText(this.kind), 1.4);
      this.backwards = false;
      this.index++;
      this.arrived();
      this.app.animate();
    }
  }

  prev() {
    if (this.depot) return this.depotHint();
    if (this.index === 0 && this.ring) {
      this.index = this.pos = this.stops.length - 1;
      this.scroll = null;
    }
    if (this.index > 0) {
      this.backwards = true;
      this.index--;
      this.say("");
      this.app.animate();
    }
  }

  doors() {
    const speech = { sbahn: "Zurückbleiben, bitte!", ubahn: "Zurückbleiben, bitte!",
      regio: "Bitte einsteigen. Vorsicht bei der Abfahrt!", ice: "Bitte einsteigen. Vorsicht bei der Abfahrt!",
      faehre: "Alle an Bord? Leinen los!" }[this.kind];
    this.app.sound.play(SOUND_OF[this.kind] || this.kind, speech);
    // Beim Bus zischt die Druckluft, wenn die Türen aufgehen; die Fähre tutet mit dem Schiffshorn
    this.say({ bus: "Pssscht – Türen auf!", bbus: "Pssscht – Türen auf!", faehre: "Tuuut! Leinen los!" }[this.kind] || "Türen schließen!", 2.5);
    this.app.animate();
  }

  /** Sagt die aktuelle Station an, wie im Fahrzeug. */
  announce() {
    if (this.depot) {
      const name = depotInfo(this.kind)[0];
      this.app.sound.speak(`${name}. Bitte nicht einsteigen.`);
      this.say(`Hier ist: ${name}`, 3);
      return this.app.animate();
    }
    const stops = this.stops;
    const name = this.app.data.stations[stops[this.index]];
    let text = spokenName(name) + ".";
    const others = this.transferOptions();
    if (others.length) {
      const prefix = { tram: "Tram ", bus: "Bus ", flug: "Flug nach ", faehre: "Fähre ", schiff: "Kreuzfahrt ", bbus: "Bus " };
      const names = others.slice(0, 8).map(o => (prefix[o.kind] || "") + spokenLine(o.name));
      text += " Umsteigen zu " + names.join(", ") + (others.length > 8 ? " und weiteren Linien." : ".");
    }
    if (this.index === stops.length - 1 && !this.ring) text += " Endstation. Bitte alle aussteigen.";
    this.app.sound.speak(text);
    this.say("Hier ist: " + name, 3);
    this.app.animate();
  }

  /** Taste U: umsteigen. Bei mehreren Möglichkeiten erscheint eine Auswahl. */
  change() {
    if (this.depot) return this.depotHint();
    const jr = this.app.journey;
    if (jr && jr.state(this)[0] === "umsteigen") return jr.boardNext();   // an der Umsteigestelle gleich in die richtige Linie
    const options = this.transferOptions();
    if (!options.length) {
      this.say("Hier kann man nicht umsteigen.", 2);
      this.app.animate();
    } else if (options.length === 1) {
      board(this.app, options[0], `Umgestiegen in ${options[0].name}!`);
    } else {
      const name = this.app.data.stations[this.stops[this.index]];
      this.app.show(new ChangeScreen(this.app, "Umsteigen an " + name, options, () => this.app.show(this)));
    }
  }

  switchDirection() {
    if (this.depot) return this.depotHint();
    const here = this.stops[this.index];
    this.direction = 1 - this.direction;
    const stops = this.stops;
    this.index = Math.max(0, stops.indexOf(here));
    if (this.ring && this.index === stops.length - 1) this.index = 0;
    this.pos = this.index;
    this.backwards = false;
    this.scroll = null;
    this.say("Richtung gewechselt!");
    this.app.animate();
  }

  back() {
    this.app.sound.stop();
    this.app.show(this.linesScreen);
  }

  /** Taste Ö: Türen auf (Blick in den Innenraum, Leute steigen ein und aus) bzw. wieder zu. */
  toggleOpen() {
    const app = this.app;
    if (this.door) {
      if (this.door.closingAt !== null) return;
      if (this.door.busy()) this.say("Moment – es steigen noch Leute ein und aus!", 2);
      else {
        this.door.close();
        this.doors();
        this.say("Türen schließen!", 2);
      }
    } else if (this.washing) {
      return;
    } else if (this.depot) {
      this.say(`Hier steigt niemand ein – wir sind ${depotAt(this.kind)}.`, 2.5);
    } else if (Math.abs(this.pos - this.index) > 0.02) {
      this.say("Erst anhalten – dann Türen auf!", 2);
    } else {
      this.door = new Doors(this);
      if (this.kind === "bus" || this.kind === "bbus") app.sound.play("bus");
      this.say("Türen auf – bitte ein- und aussteigen!", 2.5);
    }
    app.redraw();
    app.animate();
  }

  key(k, char) {
    const c = (char || "").toLowerCase();
    if (DOOR_KEYS.has(char)) return this.toggleOpen();
    if (this.door) {
      if (KEYS_BACK.has(k)) this.back();
      else if (c === "t") this.doors();
      else if (c === "v") this.announce();
      else { this.say("Die Türen sind offen – schließen mit Ö", 2); this.app.animate(); }
      return;
    }
    if (KEYS_NEXT.has(k)) this.next();
    else if (KEYS_PREV.has(k)) this.prev();
    else if (KEYS_BACK.has(k)) this.back();
    else if (k === "Home") this.goTo(0);
    else if (k === "End") this.goTo(this.stops.length - 1);
    else if (c === "r") this.switchDirection();
    else if (c === "t") this.doors();
    else if (c === "v") this.announce();
    else if (c === "u") this.change();
    else if (c === "e") this.toggleEnd();
    else if (c === "a" || c === "b") this.toggleDepot(c);
    else if (c === "w") this.wash();
    else if (c === "f") this.toggleCockpit();
    else if (c === "p" && this.app.journey) this.replan();
    else if (c === "g") this.changeWeather();
    else if (c === "z") this.toggleRealTime();
    else if (k === PARENT_KEY) this.setHome();
  }

  /** Wettertaste G: ein zufälliges anderes Wetter (Sonne, Regen, Gewitter, Schnee, Regenbogen). */
  changeWeather() {
    const options = PHENOMENA.filter(w => w !== this.weather);
    this.weather = options[Math.floor(Math.random() * options.length)];
    this.say("Wetter: " + WEATHER_NAMES[this.weather] + (this.cockpit ? "" : " – zu sehen im Cockpit (F)"), 2.5);
    this.app.redraw();
    this.app.animate();
  }

  /** Elterntaste: aktuelle Haltestelle als Startbahnhof fürs Hauptmenü speichern (mit Rückfrage). */
  setHome() {
    const app = this.app;
    const key = this.stops[this.index];
    const name = app.data.stations[key], old = app.data.stations[app.homeStation()];
    const save = () => {
      app.settings.home_station = key;
      app.saveSettings();
      this.say("Neuer Startbahnhof: " + name, 3);
      app.show(this);
      app.animate();
    };
    app.show(new ConfirmScreen(app, "Elternbereich: Startbahnhof ändern",
      [`Soll „${name}“ der neue Startbahnhof im Hauptmenü werden?`, `Bisher: ${old}`],
      "Ja, speichern", save, () => app.show(this)));
  }

  /** Wischen in der Stationsliste: je eine Zeile Weg = eine Station weiter (nach oben wischen = vorwärts). */
  drag(dy) {
    const step = ROW_H * this.app.s;
    this.dragAcc += dy;
    while (this.dragAcc <= -step) { this.dragAcc += step; this.next(); }
    while (this.dragAcc >= step) { this.dragAcc -= step; this.prev(); }
  }

  dragEnd() {
    this.dragAcc = 0;
  }

  wheel(delta) {
    // Trackpads senden viele Ereignisse – höchstens eine Station je 0,25 s
    const t = now();
    if (t - this.lastWheel < 0.25) return;
    this.lastWheel = t;
    if (delta < 0) this.next(); else this.prev();
  }
}

// --------------------------------------------------------------------------
// Cockpit-Ansicht (Taste F): Blick nach vorn wie aus dem Führerstand
// --------------------------------------------------------------------------

const SEG = 60;               // so viele Meter liegen in der Szene zwischen zwei Stationen
const CAM_H = 2.4;            // Augenhöhe des Fahrers über den Schienen bzw. der Straße
const Z_NEAR = 1.2, Z_FAR = 140;
const RT_CRUISE = 0.92 * 2 / 3;   // mittleres Tempo eines Abschnitts bei „Fahrzeit wie in echt“, als Anteil der Höchstgeschw.

/** Wo die Stationen in der Szene liegen (Meter vom ersten Bahnhof). Normal alle SEG Meter; bei „Fahrzeit wie in
 *  echt“ so weit auseinander, wie das Fahrzeug in der Fahrzeit mit dem Tempo am Tacho kommt – dann zieht die
 *  Landschaft so schnell vorbei, wie der Tacho anzeigt. */
class Track {
  constructor(lengths) {
    this.z = [0];
    for (const length of lengths) this.z.push(this.z[this.z.length - 1] + length);
  }
  /** Lage von Station k; vor der ersten und hinter der letzten (Betriebshof) im Abstand SEG. */
  station(k) {
    const n = this.z.length - 1;
    if (k <= 0) return k * SEG;
    if (k >= n) return this.z[n] + (k - n) * SEG;
    return this.z[k];
  }
  /** Lage einer Position zwischen den Stationen (pos in Stationen). */
  at(pos) {
    const i = Math.floor(pos), a = this.station(i);
    return a + (pos - i) * (this.station(i + 1) - a);
  }
  /** Umkehrung von at: Position (in Stationen) an der Stelle z. */
  posOf(z) {
    const n = this.z.length - 1;
    if (z <= 0) return z / SEG;
    if (z >= this.z[n]) return n + (z - this.z[n]) / SEG;
    let lo = 0, hi = n;                                   // letzte Station mit z[i] <= z
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.z[m] <= z) lo = m; else hi = m; }
    return lo + (z - this.z[lo]) / (this.z[lo + 1] - this.z[lo]);
  }
  /** Grenze zwischen dem Abschnitt von Station k − 1 und dem von Station k (in der Mitte dazwischen). */
  mid(k) { return (this.station(k - 1) + this.station(k)) / 2; }
}
const SOUND_OF = { bbus: "bus" };   // Verkehrsmittel ohne eigenen Türton
const VMAX = { sbahn: 100, ubahn: 70, tram: 60, bus: 50, regio: 160, ice: 300, faehre: 25, bbus: 80 };   // km/h am Tacho
const COCKPIT_SPEED = 0.7;    // höchstes Tempo in Stationen pro Sekunde – ca. 1,5 s von Station zu Station
const LED = "#FFA31A";        // Farbe der Leuchtschrift

/** Gleichbleibende Zufallszahl 0…1 für Bäume, Häuser usw. (gleiche Stelle = gleiches Objekt). */
// Kurven: Die Fahrtrichtung kommt aus den echten Koordinaten der Haltestellen. Zwischen zwei Stationen liegen in
// der Szene nur 60 m, deshalb werden die Winkel gedämpft und begrenzt, sonst wäre jede Kurve eine Haarnadel.
const BEND_SCALE = 0.6;                    // so viel vom echten Richtungswechsel an einer Station kommt in die Szene
const BEND_MAX = 35 * Math.PI / 180;       // höchstens so viel Richtungswechsel je Station
const BEND_STEP = 2.0;                     // Auflösung der Kurventabelle in Metern
const BEND_CUTS = [3, 5, 8, 12, 17, 23, 30, 38, 47, 57, 68, 80, 93, 107, 122, 140, 170, 210, 250];  // Teilstücke langer Flächen

/** Relative Fahrtrichtung (Bogenmaß, rechts +) an jeder Station: Mittel aus ein- und ausfahrender Richtung. */
function trackHeadings(coords, stops) {
  const bearings = [];
  for (let i = 0; i + 1 < stops.length; i++) {
    const pa = coords[stops[i]], pb = coords[stops[i + 1]];
    if (pa && pb && (pa[0] !== pb[0] || pa[1] !== pb[1])) {
      const dn = (pb[0] - pa[0]) * 110540, de = (pb[1] - pa[1]) * 111320 * Math.cos(pa[0] * Math.PI / 180);
      bearings.push(Math.atan2(de, dn));
    } else bearings.push(null);                       // ohne Koordinaten: geradeaus
  }
  const wrap = a => ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  const seg = [];
  let h = 0;
  bearings.forEach((b, i) => {
    if (i && b !== null) {
      // an die letzte bekannte Richtung anschließen (auch über Lücken in den Koordinaten)
      let prev = null;
      for (let j = i - 1; j >= 0 && prev === null; j--) prev = bearings[j];
      if (prev !== null) h += Math.max(-BEND_MAX, Math.min(BEND_MAX, wrap(b - prev) * BEND_SCALE));
    }
    seg.push(h);
  });
  if (!seg.length) return stops.map(() => 0);
  return [seg[0], ...seg.slice(1).map((v, i) => (seg[i] + v) / 2), seg[seg.length - 1]];
}

/** Seitlicher Versatz der Strecke (m) alle BEND_STEP Meter vor dem Fahrzeug, von der Kamera aus gesehen. */
function trackBend(headings, pos, track = null) {
  const n = headings.length;
  if (n < 2 || Math.max(...headings) - Math.min(...headings) < 1e-3) return null;
  const heading = t => smoothAt(headings, t);        // weich in die Kurve hinein und wieder heraus
  const z0 = track ? track.at(pos) : pos * SEG;
  const ahead = track ? z => track.posOf(z0 + z) : z => pos + z / SEG;
  const h0 = heading(pos), out = [0];
  let x = 0, big = false;
  const steps = Math.floor((Z_FAR + 120) / BEND_STEP) + 1;
  for (let k = 1; k < steps; k++) {
    const d = Math.max(-1.3, Math.min(1.3, heading(ahead((k - 0.5) * BEND_STEP)) - h0));   // nicht weiter als bis zur Seite
    x += Math.sin(d) * BEND_STEP;
    if (Math.abs(x) > 0.05) big = true;
    out.push(x);
  }
  return big ? out : null;
}

// Hügel: Höhen gibt es in den Fahrplandaten nicht. Jede Haltestelle bekommt eine feste, ausgedachte Höhe (immer
// dieselbe, auch auf anderen Linien), dazwischen geht es sanft bergauf und bergab. Auf dem Wasser bleibt es flach.
const HILL_HEIGHT = { sbahn: 1.2, ubahn: 0.8, tram: 1.0, bus: 1.0, regio: 1.8, ice: 1.8, faehre: 0, bbus: 2.0 };

/** Gleichbleibende Zahl für eine Haltestellen-Nummer (in Python und JavaScript gleich). */
function stationHash(key) {
  let h = 0;
  for (const ch of String(key)) h = (h * 31 + ch.charCodeAt(0)) % 1000003;
  return h;
}

/** Höhe (m) an jeder Station; die erste liegt bei 0. */
function trackHeights(kind, stops) {
  const amp = HILL_HEIGHT[kind] || 0;
  if (!amp || !stops.length) return stops.map(() => 0);
  const hs = stops.map(k => amp * (2 * rnd(stationHash(k), 300) - 1));
  return hs.map(h => h - hs[0]);
}

/** Wert zwischen den Stationen, weich übergeblendet (t = Position in Stationen). */
function smoothAt(values, t) {
  const n = values.length;
  t = Math.max(0, Math.min(n - 1, t));
  const i = Math.min(Math.floor(t), n - 2);
  let f = t - i;
  f = f * f * (3 - 2 * f);
  return values[i] + (values[i + 1] - values[i]) * f;
}

/** Höhe der Strecke (m) alle BEND_STEP Meter vor dem Fahrzeug, von der Kamera aus gesehen. Die Kamera neigt sich
 *  mit der Steigung, auf der das Fahrzeug gerade steht – deshalb sieht man Kuppen und Senken, keine schiefe Welt. */
function trackRise(heights, pos, track = null) {
  if (heights.length < 2 || Math.max(...heights) - Math.min(...heights) < 1e-3) return null;
  const z0 = track ? track.at(pos) : pos * SEG;
  const ahead = track ? z => track.posOf(z0 + z) : z => pos + z / SEG;
  const h0 = smoothAt(heights, pos);
  const slope = smoothAt(heights, ahead(0.5)) - smoothAt(heights, ahead(-0.5));
  const out = [];
  let big = false;
  for (let k = 0; k <= Math.floor((Z_FAR + 120) / BEND_STEP); k++) {
    const z = k * BEND_STEP, v = smoothAt(heights, ahead(z)) - h0 - slope * z;
    if (Math.abs(v) > 0.05) big = true;
    out.push(v);
  }
  return big ? out : null;
}

function rnd(i, salt = 0) {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Einfache Zentralperspektive: X quer (rechts +), Y Höhe, Z Entfernung nach vorn (Meter). */
class Scene {
  constructor(c, x1, y1, x2, y2, ride = null) {
    this.c = c;
    this.cx = (x1 + x2) / 2;
    this.hy = y1 + (y2 - y1) * 0.42;
    this.f = (x2 - x1) * 0.75;
    // Kurve: seitlicher Versatz der Strecke je Entfernung (null = geradeaus)
    this.bend = ride ? trackBend(ride.headings, ride.pos, ride.track) : null;
    // Hügel: Höhe der Strecke je Entfernung (null = eben)
    this.rise = ride ? trackRise(ride.heights, ride.pos, ride.track) : null;
    this.camH = CAM_H;              // Augenhöhe; auf der Fähre hebt und senkt sie sich mit den Wellen
  }
  static table(b, Z) {
    if (!b || Z <= 0) return 0;
    const t = Z / BEND_STEP, i = Math.floor(t);
    if (i >= b.length - 1) return b[b.length - 1];
    return b[i] + (b[i + 1] - b[i]) * (t - i);
  }
  /** Wie weit die Strecke in Entfernung Z seitlich verschoben ist (Kurve). */
  off(Z) { return Scene.table(this.bend, Z); }
  /** Wie hoch die Strecke in Entfernung Z liegt (Hügel). */
  up(Z) { return Scene.table(this.rise, Z); }
  p(X, Y, Z) {
    Z = Math.max(Z, Z_NEAR);
    return [this.cx + (X + this.off(Z)) * this.f / Z, this.hy + (this.camH - Y - this.up(Z)) * this.f / Z];
  }
  poly(pts, fill, outline) {
    this.c.polygon(pts.map(([X, Y, Z]) => this.p(X, Y, Z)), { fill, outline, width: 2 });
  }
  /** Lange Flächen in Kurven und über Hügel in Stücke teilen, damit sie sich mitbiegen (leicht überlappend, ohne
   *  Fugen; von hinten nach vorn, damit eine Kuppe verdeckt, was dahinter liegt). */
  cuts(za, zb) {
    if (!(this.bend || this.rise) || zb - za < 3) return [[za, zb]];
    const zs = [za, ...BEND_CUTS.filter(z => z > za && z < zb), zb];
    return zs.slice(1).map((b, i) => [zs[i], Math.min(zb, b + (b - zs[i]) * 0.02)]).reverse();
  }
  /** Fläche auf dem Boden (oder in Höhe y), z. B. Schwelle, Fahrbahn, Bahnsteig. */
  ground(xa, xb, za, zb, fill, y = 0) {
    if (zb < Z_NEAR || za > Z_FAR) return;
    za = Math.max(za, Z_NEAR); zb = Math.min(zb, Z_FAR);
    for (const [a, b] of this.cuts(za, zb)) this.poly([[xa, y, a], [xb, y, a], [xb, y, b], [xa, y, b]], fill);
  }
  /** Senkrechte Wand längs der Strecke, z. B. Tunnelwand, Hauswand. */
  wall(x, ya, yb, za, zb, fill) {
    if (zb < Z_NEAR || za > Z_FAR) return;
    za = Math.max(za, Z_NEAR); zb = Math.min(zb, Z_FAR);
    for (const [a, b] of this.cuts(za, zb)) this.poly([[x, ya, a], [x, yb, a], [x, yb, b], [x, ya, b]], fill);
  }
  /** Linie längs der Strecke, z. B. Fahrdraht – folgt der Kurve. */
  line(X, Y, za, zb, opts) {
    za = Math.max(za, Z_NEAR); zb = Math.min(zb, Z_FAR);
    if (zb <= za) return;
    const zs = this.bend || this.rise ? [za, ...BEND_CUTS.filter(z => z > za && z < zb), zb] : [za, zb];
    this.c.line(zs.map(z => this.p(X, Y, z)), opts);
  }
  /** Fläche, die dem Fahrer zugewandt ist, z. B. Mast, Schild. */
  front(xa, xb, ya, yb, z, fill, outline) {
    if (z > Z_NEAR && z < Z_FAR) this.poly([[xa, ya, z], [xb, ya, z], [xb, yb, z], [xa, yb, z]], fill, outline);
  }
  size(meters, z) { return meters * this.f / Math.max(z, Z_NEAR); }
}

/** Betriebshof: große Halle quer zur Straße, mit offenen Toren und abgestellten Fahrzeugen. */
function drawDepotHall(c, app, sc, z, color, kind) {
  if (!(z > Z_NEAR && z < Z_FAR)) return;
  sc.front(-16, 16, 0, 9.5, z, "#B9A88E");
  sc.front(-16.5, 16.5, 9.5, 10.4, z, "#7A6A55");
  const body = MODE[kind][3][0];
  for (const gx of [-11.0, -4.5, 2.0, 8.5]) {
    sc.front(gx, gx + 5.0, 0, 6.0, z, "#2E3238");
    sc.front(gx + 0.6, gx + 4.4, 0.4, 3.4, z, body);                   // Fahrzeug von vorn
    sc.front(gx + 1.0, gx + 4.0, 1.9, 3.0, z, "#CFE8FF");               // Frontscheibe
  }
  stationSign(c, app, sc, -6.5, 6.5, 7.0, 8.9, z, "Betriebshof", color);
}

/** Abstellgleis: Prellbock am Gleisende, daneben abgestellte Züge (im Tunnel nur das Tunnelende). */
function drawSiding(c, app, sc, zd, zEnd, kind, level = "ground") {
  if (level === "tunnel") {
    sc.front(-3.0, 3.0, 0, 4.6, zEnd, "#3A3B3E");                      // Tunnelende
  } else {
    sc.front(-40, 40, level === "elevated" ? ELEV : 0, 3.2, zEnd, "#5E8B4C");   // Erdwall mit Büschen
    for (let k = -6; k <= 6; k++) {
      const [cx, cy] = sc.p(k * 3.2, 3.2, zEnd), r = sc.size(1.8, zEnd);
      c.oval(cx - r, cy - r, cx + r, cy + r, { fill: "#4F7F3F" });
    }
    // abgestellte Züge auf den Nachbargleisen (auf dem Viadukt ist dafür kein Platz)
    const [body, accent] = MODE[kind][3];
    for (const [x1, x2] of level === "elevated" ? [] : [[4.4, 7.0], [-8.0, -5.4]]) {
      sc.ground(x1 + 0.3, x1 + 0.4, zd - 30, zEnd, "#C8C8C8", 0.06);
      sc.ground(x2 - 0.4, x2 - 0.3, zd - 30, zEnd, "#C8C8C8", 0.06);
      const nearX = x1 > 0 ? x1 : x2;
      sc.wall(nearX, 0.6, 3.9, zd + 8, zEnd - 1, body);
      sc.wall(nearX, 0.6, 1.0, zd + 8, zEnd - 1, accent);
      const side = nearX < 0 ? 0.02 : -0.02;
      for (let wz = zd + 10; wz < zEnd - 3; wz += 3.6) sc.wall(nearX + side, 2.2, 3.3, wz, wz + 2.4, "#CFE8FF");   // Fenster
      sc.front(x1, x2, 0.6, 3.9, zd + 8, body);
      sc.front(x1 + 0.4, x2 - 0.4, 2.3, 3.4, zd + 8, "#2B3440");
    }
  }
  // Prellbock: rot-weiß am Gleisende
  const zb = zEnd - 1.5;
  sc.front(-1.1, 1.1, 0, 1.3, zb, "#C62828");
  for (let k = 0; k < 4; k++) sc.front(-1.1 + k * 0.55, -0.85 + k * 0.55, 0.2, 1.1, zb, "white");
  sc.front(-0.9, 0.9, 1.3, 1.6, zb, "#3A3A3A");
}

/** Stationsschild, dem Fahrer zugewandt; der Name wird mit der Entfernung größer. */
function stationSign(c, app, sc, xa, xb, ya, yb, z, name, border) {
  if (!(z > Z_NEAR + 0.5 && z < Z_FAR)) return;
  sc.front(xa, xb, ya, yb, z, "white", border);
  const [ax, ay] = sc.p(xa, yb, z), [bx, by] = sc.p(xb, ya, z);
  const height = by - ay;
  if (height < 9) return;
  let px = height * 0.5 / app.s;
  let font = app.font(px, "bold");
  while (font.measure(name) > (bx - ax) * 0.92 && px > 6) { px *= 0.85; font = app.font(px, "bold"); }
  c.text((ax + bx) / 2, (ay + by) / 2, name, font, "#1E2A38");
}

// --- Höhenlage der Bahnhöfe: Tunnel, ebenerdig oder auf dem Viadukt ---------
// Offene Daten dazu gibt es nicht; die Tabelle beschreibt die bekannten Berliner Strecken.

// U-Bahn: alles unterirdisch, außer diesen Bahnhöfen (je Linie, denn z. B. am Kottbusser Tor
// hält die U1 oben auf dem Viadukt, die U8 aber unten im Tunnel)
const U1_VIADUKT = ["S+U Warschauer Str.", "U Schlesisches Tor", "U Görlitzer Bahnhof", "U Kottbusser Tor",
  "U Prinzenstr.", "U Hallesches Tor", "U Möckernbrücke", "U Gleisdreieck"];
const U_ELEVATED = {
  U1: new Set(U1_VIADUKT),
  U2: new Set(["S+U Schönhauser Allee", "U Eberswalder Str.", "U Gleisdreieck", "U Bülowstr.", "U Nollendorfplatz"]),
  U3: new Set(U1_VIADUKT),
};
const U_GROUND = {
  U2: new Set(["U Olympia-Stadion", "U Ruhleben"]),
  U3: new Set(["U Krumme Lanke", "U Onkel Toms Hütte", "U Oskar-Helene-Heim", "U Freie Universität (Thielplatz)",
    "U Dahlem-Dorf", "U Podbielskiallee"]),
  U5: new Set(["U Hönow", "U Louis-Lewin-Str.", "U Hellersdorf", "U Cottbusser Platz", "U Kienberg (Gärten der Welt)",
    "U Kaulsdorf-Nord", "S+U Wuhletal", "U Elsterwerdaer Platz", "U Biesdorf-Süd"]),
  U6: new Set(["U Scharnweberstr.", "U Otisstr.", "U Holzhauser Str."]),
};
// S-Bahn und Fernbahn: Nord-Süd-Tunnel und Flughafen unter der Erde, Stadtbahn auf dem Viadukt
const RAIL_TUNNEL = new Set(["S Nordbahnhof", "S Oranienburger Str.", "S+U Brandenburger Tor", "S+U Potsdamer Platz",
  "S Anhalter Bahnhof", "Flughafen BER"]);
const STADTBAHN = new Set(["S Charlottenburg", "S Savignyplatz", "S+U Zoologischer Garten", "S Tiergarten", "S Bellevue",
  "S+U Berlin Hauptbahnhof", "S+U Friedrichstr.", "S Hackescher Markt", "S+U Alexanderplatz",
  "S+U Jannowitzbrücke", "S Ostbahnhof"]);
// Hauptbahnhof unten (Nord-Süd), wenn die Linie von/nach diesen Bahnhöfen fährt; sonst oben (Stadtbahn)
const HBF_LOWER_NEIGHBORS = new Set(["S Südkreuz", "S+U Gesundbrunnen", "S+U Potsdamer Platz", "S+U Wedding"]);

/** "tunnel", "ground" oder "elevated" für Bahnhof i der Liste names. */
function stationLevel(kind, lineName, names, i) {
  const name = names[i];
  const neighbors = [names[i - 1], names[i + 1]].filter(Boolean);
  if (kind === "tram" || kind === "bus" || kind === "faehre" || kind === "bbus") return "ground";
  if (kind === "ubahn") {
    if (U_ELEVATED[lineName] && U_ELEVATED[lineName].has(name)) return "elevated";
    return U_GROUND[lineName] && U_GROUND[lineName].has(name) ? "ground" : "tunnel";
  }
  if (RAIL_TUNNEL.has(name)) return "tunnel";
  if (name === "S+U Friedrichstr.") return neighbors.some(n => RAIL_TUNNEL.has(n)) ? "tunnel" : "elevated";   // Stadtbahn oben, Nord-Süd-S-Bahn unten
  if (name === "S+U Berlin Hauptbahnhof") return neighbors.some(n => HBF_LOWER_NEIGHBORS.has(n)) ? "tunnel" : "elevated";
  return STADTBAHN.has(name) ? "elevated" : "ground";
}

const ELEV = -7;    // so tief liegt die Straße unter einem Viadukt (das Gleis ist immer bei 0)

/** Strecke für S-Bahn, U-Bahn, Regio und ICE. Jede Station hat ihren Abschnitt (±30 m), der im Tunnel,
 *  ebenerdig oder auf dem Viadukt liegt; an den Übergängen gibt es Tunnelportale bzw. Rampen. */
function drawRailScene(ride, c, app, x1, y1, x2, y2) {
  const kind = ride.kind, st = app.data.stations, stops = ride.stops, n = stops.length;
  const levels = ride.levels;
  const cam = ride.track.at(ride.pos);
  const sc = new Scene(c, x1, y1, x2, y2, ride);
  const hy = sc.hy;
  const level = k => levels[Math.max(0, Math.min(n - 1, k))];

  // Himmel, Wiese und Hügel – im Tunnel verdecken Wände und Decke alles davon
  const sky = skyColors(ride);
  const band = (hy - y1) / sky.length;
  sky.forEach((col, i) => c.rect(x1, y1 + i * band, x2, y1 + (i + 1) * band + 1, col));
  drawSkyExtras(ride, c, app, x1, y1, x2, hy);
  c.rect(x1, hy, x2, y2, "#86B86A");
  const pts = [[x1, hy]];
  for (let k = 0; k < 13; k++) pts.push([x1 + (x2 - x1) * k / 12, hy - (0.02 + 0.05 * rnd(k, 5)) * (y2 - y1)]);
  pts.push([x2, hy]);
  c.polygon(pts, { fill: "#6FA35C" });

  const zd = ride.track.station(n) - cam;
  const zEnd = ride.depot ? zd + 30 : Z_FAR + 100;   // dahinter verdecken Prellbock und Erdwall bzw. Tunnelende alles

  // Abschnitte von hinten nach vorn
  const regions = [];
  const tr = ride.track;
  for (let k = Math.floor(tr.posOf(cam + Z_NEAR) + 0.5); ; k++) {
    const za = tr.mid(k) - cam;
    if (za > Math.min(Z_FAR, zEnd)) break;
    regions.push([k, za, Math.min(tr.mid(k + 1) - cam, Z_FAR, zEnd), level(k)]);
  }
  for (let idx = regions.length - 1; idx >= 0; idx--) {
    const [k, za, zb, lv] = regions[idx];
    const hasEnd = ride.depot && zb >= zEnd - 0.01;
    drawRailRegion(ride, c, app, sc, k, Math.max(za, Z_NEAR), zb, lv, st, stops,
      hasEnd ? () => drawSiding(c, app, sc, zd, zEnd, kind, lv) : null);
    if (idx > 0 && za > Z_NEAR) drawTransition(sc, za, lv, regions[idx - 1][3]);
  }
}

/** Übergang zwischen zwei Abschnitten bei Entfernung z (vom näheren aus gesehen). */
function drawTransition(sc, z, far, near) {
  if (far === near || near === "tunnel") return;            // aus dem Tunnel heraus sieht man keine Kante
  const concrete = "#8F8A80";
  if (far === "tunnel") {
    const low = near === "elevated" ? ELEV : 0, grass = "#6E8F57";
    // begrünter Erdwall, in dem der Tunnel verschwindet, mit Betonrahmen um die Öffnung
    sc.front(-60, -3.0, low, 4.0, z + 0.5, grass);
    sc.front(3.0, 60, low, 4.0, z + 0.5, grass);
    sc.front(-9.0, 9.0, 4.0, 6.0, z + 0.5, grass);
    sc.front(-4.6, -3.0, low, 6.2, z, concrete);
    sc.front(3.0, 4.6, low, 6.2, z, concrete);
    sc.front(-3.0, 3.0, 4.6, 6.2, z, concrete);
    if (low < 0) sc.front(-3.0, 3.0, low, 0, z, concrete);
  } else {
    sc.front(-300, 300, ELEV, 0, z, "#9C8B73");              // Rampe zwischen Viadukt und ebenem Gleis
  }
}

function drawRailRegion(ride, c, app, sc, k, za, zb, lv, st, stops, afterGround) {
  const s = app.s, kind = ride.kind, n = stops.length, cam = ride.track.at(ride.pos);
  const tunnel = lv === "tunnel";

  /** Positionen [Index, Entfernung] von Dingen alle spacing Meter, nur in diesem Abschnitt. */
  const periodic = (spacing, offset = 0) => {
    const out = [];
    for (let j = Math.floor((cam + za - offset) / spacing); ; j++) {
      const z = j * spacing + offset - cam;
      if (z > zb) return out;
      if (z >= za - 0.01) out.push([j, z]);
    }
  };
  const byDistance = (a, b) => b[0] - a[0];

  // --- Boden, Tunnel bzw. Viadukt ---
  const background = [];
  if (tunnel) {
    if (zb >= Z_FAR - 0.01) sc.front(-3.0, 3.0, 0, 4.6, Z_FAR - 0.1, "#0E1013");   // der Tunnel geht im Dunkeln weiter
    sc.wall(-3.0, 0, 4.6, za, zb, "#2A2B2E");
    sc.wall(3.0, 0, 4.6, za, zb, "#2A2B2E");
    sc.ground(-3.0, 3.0, za, zb, "#1E1F22", 4.6);
    sc.ground(-3.0, 3.0, za, zb, "#3A3632");
  } else if (lv === "ground") {
    sc.ground(-300, 300, za, zb, "#86B86A");
    sc.ground(-5.6, 2.2, za, zb, "#8E8578");
  } else {
    // unten die Stadt mit Straße und Häusern, oben das Viadukt mit Geländer
    sc.ground(-300, 300, za, zb, "#A9A39A", ELEV);
    sc.ground(-4.0, 1.0, za, zb, "#6C6E73", ELEV + 0.01);
    const colors = ["#D9B38C", "#C98D7A", "#E6D3A3", "#B7C3C9", "#D7A9A0", "#C2B59B"];
    for (const [j, z] of periodic(14)) {
      for (const X of [-14, 11]) {
        const height = 14 + 8 * rnd(j, 7 + X), col = colors[Math.floor(rnd(j, 9 + X) * colors.length)];
        background.push([z + 12, () => sc.wall(X, ELEV, ELEV + height, z, Math.min(z + 12, zb), col)]);
      }
    }
    for (const [, z] of periodic(15, 5)) {
      background.push([z, () => { sc.front(-6.0, -5.3, ELEV, 0, z, "#8A847A"); sc.front(2.0, 2.7, ELEV, 0, z, "#8A847A"); }]);
    }
  }
  for (const [, fn] of background.sort(byDistance)) fn();
  if (lv === "elevated") {
    sc.ground(-5.9, 2.7, za, zb, "#8C8780");
    sc.ground(-5.6, 2.2, za, zb, "#8E8578", 0.01);
  }

  // --- Gleise ---
  const wood = tunnel ? "#3D3B39" : "#6B5444";
  for (const [, z] of periodic(2)) {
    sc.ground(-1.25, 1.25, z, Math.min(z + 0.35, zb), wood, 0.02);
    if (!tunnel) sc.ground(-5.05, -2.55, z, Math.min(z + 0.35, zb), wood, 0.02);      // Nachbargleis
  }
  for (const X of [-0.75, 0.75]) sc.ground(X - 0.05, X + 0.05, za, zb, "#D6D6D6", 0.06);
  if (!tunnel) for (const X of [-4.55, -3.05]) sc.ground(X - 0.05, X + 0.05, za, zb, "#C8C8C8", 0.06);
  if (kind === "sbahn" || kind === "ubahn") sc.ground(1.45, 1.6, za, zb, "#7C7C7C", 0.15);   // Stromschiene
  if (lv === "elevated") {
    sc.wall(2.75, 0, 1.1, za, zb, "#5F646B");                                         // Geländer
    sc.wall(-5.95, 0, 1.1, za, zb, "#5F646B");
  }
  if (afterGround) afterGround();

  // --- Dinge am Rand ---
  const items = [];
  if ((kind === "regio" || kind === "ice") && !tunnel) {
    sc.line(0, 5.6, za, zb, { fill: "#2E2E2E", width: Math.max(1, 2 * s) });
    for (const [, z] of periodic(30, 7)) {
      items.push([z, () => { sc.front(-2.92, -2.68, 0, 6.3, z, "#5A5F66"); sc.front(-2.8, 0.2, 5.75, 5.95, z, "#5A5F66"); }]);
    }
  }
  const zs = ride.track.station(k) - cam, inStation = k >= 0 && k < n;
  if (tunnel) {
    for (const [, z] of periodic(8)) {
      if (inStation && Math.abs(z - zs) < 40) continue;          // in der Bahnhofshalle ist es ohnehin hell
      items.push([z, () => { sc.wall(-2.98, 3.5, 3.8, z, z + 1.4, "#FFE9A8"); sc.wall(2.98, 3.5, 3.8, z, z + 1.4, "#FFE9A8"); }]);
    }
  } else if (lv === "ground") {
    for (const [j, z] of periodic(13, 4)) {
      if (rnd(j, 1) < 0.35) continue;
      const X = (rnd(j, 2) < 0.5 ? -1 : 1) * (10 + 6 * rnd(j, 4));
      items.push([z, () => {
        sc.front(X - 0.18, X + 0.18, 0, 2.4, z, "#6B4A2E");
        const [cx, cy] = sc.p(X, 4.0, z), r = sc.size(1.9 + 0.6 * rnd(j, 6), z);
        c.oval(cx - r, cy - r, cx + r, cy + r, { fill: ["#4F8F3F", "#5E9C46", "#477F38"][((j % 3) + 3) % 3] });
      }]);
    }
  }
  if (inStation) {
    const pa = Math.max(zs - 12, za), pb = Math.min(zs + 28, zb);
    if (pb > pa) items.push([pb, () => drawPlatform(c, app, sc, ride, k, zs, pa, pb, lv, st[stops[k]])]);
  }
  for (const [, fn] of items.sort(byDistance)) fn();
}

/** Bahnsteig rechts neben dem Gleis – in der Bahnhofshalle, ebenerdig oder oben auf dem Viadukt. */
function drawPlatform(c, app, sc, ride, i, zs, za, zb, lv, name) {
  if (lv === "tunnel") {
    // helle, gekachelte Bahnhofshalle statt Tunnel
    const tiles = ["#D8E2D0", "#E3D9C6", "#CFDDE6", "#E6D0CF"][i % 4];
    sc.wall(8.0, 0, 4.8, za, zb, tiles);
    sc.wall(-3.0, 0, 4.6, za, zb, tiles);
    sc.ground(-3.0, 8.0, za, zb, "#EFEDE6", 4.7);
    for (let lz = Math.trunc(za); lz < zb; lz += 6) sc.ground(-1.0, 6.0, lz, lz + 1.2, "#FFF6D8", 4.68);
  }
  if (lv === "elevated") {
    sc.ground(2.7, 8.4, za, zb, "#8C8780");                  // Viadukt ist am Bahnhof breiter
    sc.wall(8.4, 0, 1.1, za, zb, "#5F646B");
  }
  sc.ground(2.0, 8.0, za, zb, "#B9B2A6", 1.0);
  sc.wall(2.0, 0, 1.0, za, zb, "#8C857A");
  sc.ground(2.0, 2.4, za, zb, "#F4F4F4", 1.01);
  sc.front(2.0, 8.0, 0, 1.0, za, "#8C857A");                  // Stirnseite am Bahnsteiganfang
  if (lv !== "tunnel") {
    for (let pz = Math.trunc(za) + 4; pz < zb; pz += 9) sc.front(5.0, 5.18, 1.0, 4.3, pz, "#6F7378");
    sc.ground(2.8, 8.0, za, zb, "#7A8088", 4.3);
  }
  stationSign(c, app, sc, 2.7, 7.0, 2.4, 3.4, zs + 14, name, MODE[ride.kind][2]);
}

/** Die Strecke vor dem Fahrzeug. Alles hängt von ride.pos ab – so zieht die Landschaft beim Fahren vorbei. */
const WATER = "#3E86B5";

// Seegang: für jeden Abschnitt (Fähre: von Anleger zu Anleger, Kreuzfahrt: von Hafen zu Hafen) neu ausgelost
const SEA_STATES = [["ruhig", 0.12], ["leicht", 0.4], ["mäßig", 0.7], ["hoch", 1.0]];
const FERRY_SEA_WEIGHTS = [3.0, 4.0, 2.2, 0.8];      // auf Havel und Müggelsee meist ruhig, selten richtig Wellen
const CRUISE_SEA_WEIGHTS = [1.5, 3.5, 3.2, 1.8];     // auf dem Meer öfter Wellen

/** Zufälliger Seegang: Index in SEA_STATES. */
function rollSea(weights) {
  let r = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r < 0) return i; }
  return weights.length - 1;
}

/** Name des Seegangs, der am besten zur Wellenhöhe passt. */
function seaName(amp) {
  return SEA_STATES.reduce((a, b) => Math.abs(b[1] - amp) < Math.abs(a[1] - amp) ? b : a)[0];
}

/** Kleine Anzeige „Seegang: leicht“ mit Wellen-Symbol (oben links im Fenster). */
function drawSeaBadge(c, app, x, y, amp) {
  const s = app.s, text = "Seegang: " + seaName(amp), f = app.font(17, "bold");
  const tw = f.measure(text) + 70 * s;
  c.roundRect(x, y, x + tw, y + 40 * s, 20 * s, { fill: "#1E2A38" });
  for (let j = 0; j < 2; j++) {                                            // zwei kleine Wellen
    const pts = [];
    for (let k = 0; k <= 16; k++) {
      const u = k / 16;
      pts.push([x + 16 * s + u * 30 * s, y + (15 + 10 * j) * s - Math.sin(u * 2 * Math.PI) * (2 + 4 * amp) * s]);
    }
    c.line(pts, { fill: "#7DBBE2", width: Math.max(1, 2.5 * s), cap: "round", join: "round" });
  }
  c.text(x + 56 * s, y + 20 * s, text, f, LED, "w");
}
const PIER = "#A47B52";        // Holzbohlen der Anleger
const PIER_SIDE = "#6E5236";

/** Fähre: Blick über den Bug aufs Wasser. Links und rechts Ufer mit Bäumen und Schilf, an jeder Station
 *  ein Anleger (Holzsteg) rechts, hinter der Endstation das Bootshaus. */
function drawWaterScene(ride, c, app, x1, y1, x2, y2) {
  const s = app.s, st = app.data.stations, stops = ride.stops;
  const cam = ride.track.at(ride.pos);
  const sc = new Scene(c, x1, y1, x2, y2, ride);
  const W = x2 - x1, H = y2 - y1;
  // Seegang: das Boot nickt (der Horizont wandert auf und ab) und hebt und senkt sich
  const sea = ride.depot ? 0 : ride.sea(), tNow = now();
  sc.hy += sea * H * (0.035 * Math.sin(tNow * 1.1) + 0.012 * Math.sin(tNow * 2.3 + 1.0));
  sc.camH = CAM_H + sea * 0.45 * Math.sin(tNow * 0.9 + 0.5);
  const hy = sc.hy;
  /** Höhe der Wellen (m) an einer Stelle; die Wellen laufen langsam auf das Boot zu. */
  const waveH = (X, z) => {
    const zz = z + cam + tNow * 2.2;
    return sea * (0.32 * (1 + Math.sin(zz * 0.55 + X * 0.18)) + 0.12 * (1 + Math.sin(zz * 1.3 - X * 0.5 + 2.0)));
  };
  const blue = MODE.faehre[2];
  const mod3 = k => ((k % 3) + 3) % 3;

  // --- Himmel, Wald am anderen Ende des Sees, Wasser ---
  const sky = skyColors(ride);
  const band = (hy - y1) / sky.length;
  sky.forEach((col, i) => c.rect(x1, y1 + i * band, x2, y1 + (i + 1) * band + 1, col));
  drawSkyExtras(ride, c, app, x1, y1, x2, hy);
  const pts = [[x1, hy + 1]];
  for (let k = 0; k < 25; k++) pts.push([x1 + W * k / 24, hy - (0.025 + 0.03 * rnd(k, 15)) * H]);
  pts.push([x2, hy + 1]);
  c.polygon(pts, { fill: "#4F7F45" });
  for (let k = 0; k < 5; k++) {                                            // Häuschen am fernen Ufer
    const hx = x1 + W * (0.08 + 0.2 * k + 0.08 * rnd(k, 16)), hw = W * 0.012;
    c.rect(hx, hy - H * 0.022, hx + hw, hy + 1, ["#E8D9B5", "#F2EEE6", "#D9A68C"][k % 3]);
    c.polygon([[hx - hw * 0.2, hy - H * 0.022], [hx + hw / 2, hy - H * 0.036], [hx + hw * 1.2, hy - H * 0.022]], { fill: "#A0483A" });
  }
  c.rect(x1, hy, x2, y2, WATER);
  const far = (y2 - hy) * 0.3;                                             // hinten spiegelt das Wasser den Himmel
  ["#8CC3E3", "#73B2DA", "#5FA3D0", "#4C95C5"].forEach((col, i) => c.rect(x1, hy + far * i / 4, x2, hy + far * (i + 1) / 4 + 1, col));

  /** Positionen [Index, Abstand nach vorn] von Dingen, die alle spacing Meter wiederkehren. */
  function periodic(spacing, offset = 0) {
    const out = [];
    for (let k = Math.floor((cam + Z_NEAR - offset) / spacing); ; k++) {
      const z = k * spacing + offset - cam;
      if (z > Z_FAR) return out;
      if (z >= Z_NEAR - spacing) out.push([k, z]);
    }
  }

  // --- Ufer links und rechts ---
  const left = -26, right = 18;
  sc.ground(-300, left, Z_NEAR, Z_FAR, "#7FAF62", 0.6);
  sc.ground(right, 300, Z_NEAR, Z_FAR, "#7FAF62", 0.6);
  sc.wall(left, 0, 0.6, Z_NEAR, Z_FAR, "#8C7A5A");
  sc.wall(right, 0, 0.6, Z_NEAR, Z_FAR, "#8C7A5A");

  // Wellen: kurze helle Striche, die beim Fahren vorbeiziehen
  for (const [k, z] of periodic(5)) {
    for (let j = 0; j < 3; j++) {
      const X = left + 1 + (right - left - 3) * rnd(k * 3 + j, 17);
      sc.ground(X, X + 1.4, z, z + 0.3, "#8CC6E8", 0.01);
    }
  }

  // --- Bootshaus hinter der Endstation ---
  let zEnd = Z_FAR + 100;
  if (ride.depot) {
    zEnd = ride.track.station(stops.length) - cam + 34;
    drawBoathouse(c, app, sc, zEnd, blue);
  }

  const items = [];
  // Wellenkämme quer über das Wasser, von hinten nach vorn mit allem anderen sortiert; bei hohem Seegang mit
  // Schaumkronen
  if (sea > 0.05) {
    const spacing = 3 + 3 * sea, shift = (tNow * 2.2) % spacing;
    const xs = Array.from({ length: 19 }, (_, j) => left + 0.6 + (right - left - 1.2) * j / 18);
    for (const [k, z] of periodic(spacing, -shift)) {
      if (z < 2) continue;
      items.push([z, () => {
        const tops = xs.map(X => [X, waveH(X, z), z]);
        sc.poly([...tops, [xs[xs.length - 1], 0, z], [xs[0], 0, z]], "#357DAE");
        sc.poly([...tops, ...tops.slice().reverse().map(([X, y]) => [X, y - 0.06 * (1 + sea), z])], "#7DBBE2");
        if (sea > 0.6 && z < 70) {
          tops.forEach(([X, y], j) => {
            if (y > sea * 0.7 && rnd(k * 20 + j, 24) < 0.3) {                // Schaumkrone auf dem Kamm
              const [cx, cy] = sc.p(X, y, z), r = sc.size(0.18 + 0.15 * rnd(k * 20 + j, 25), z);
              c.oval(cx - r * 2.2, cy - r * 0.7, cx + r * 2.2, cy + r * 0.3, { fill: "#F4FAFF" });
            }
          });
        }
      }]);
    }
  }
  for (const [k, z] of periodic(11, 3)) {
    for (const side of [-1, 1]) {
      if (rnd(k, 18 + side) < 0.3) continue;
      const X = side > 0 ? right + 3 + 9 * rnd(k, 20 + side) : left - 3 - 9 * rnd(k, 20 + side);
      items.push([z, () => {
        sc.front(X - 0.2, X + 0.2, 0.6, 3.0, z, "#6B4A2E");
        const [cx, cy] = sc.p(X, 4.6, z), r = sc.size(2.0 + 0.8 * rnd(k, 22 + side), z);
        c.oval(cx - r, cy - r, cx + r, cy + r, { fill: ["#4F8F3F", "#5E9C46", "#477F38"][mod3(k + side)] });
      }]);
    }
  }
  for (const [k, z] of periodic(4, 1)) {                                   // Schilf am Ufer
    for (const X of [right + 0.4, left - 0.4]) {
      if (rnd(k, 23 + X) < 0.5) items.push([z, () => sc.front(X - 0.6, X + 0.6, 0.4, 1.5, z, "#8DA24E")]);
    }
  }
  for (const [, z] of periodic(45, 20)) {                                  // Fahrwassertonnen: rot links, grün rechts
    for (const [X, col] of [[-9, "#D23B2E"], [12, "#2F9E5B"]]) {
      items.push([z, () => {
        const b = waveH(X, z) * 0.8;                                      // die Tonne tanzt auf den Wellen
        sc.front(X - 0.45, X + 0.45, b, b + 0.9, z, col);
        sc.front(X - 0.25, X + 0.25, b + 0.9, b + 1.5, z, col);
        sc.front(X - 0.45, X + 0.45, b + 0.35, b + 0.5, z, "white");
      }]);
    }
  }

  // --- Anleger ---
  for (let i = Math.floor(ride.pos) - 1; i < Math.floor(ride.pos) + 3; i++) {
    if (i < 0 || i >= stops.length) continue;
    const zs = ride.track.station(i) - cam, name = st[stops[i]];
    const za = zs - 12, zb = zs + 16;
    if (zb < Z_NEAR || za > Z_FAR) continue;
    items.push([zb, () => {
      sc.ground(8, right, zs + 3, zs + 6, PIER, 0.7);                       // Steg zum Ufer
      sc.front(8, right, 0, 0.7, zs + 3, PIER_SIDE);
      sc.ground(2.8, 8, za, zb, PIER, 0.7);                                 // Ponton
      sc.wall(2.8, 0, 0.7, za, zb, PIER_SIDE);
      sc.front(2.8, 8, 0, 0.7, za, PIER_SIDE);
      if (za < 50) {
        for (let pz = Math.trunc(za) + 1; pz < Math.trunc(zb); pz += 2) sc.ground(2.8, 8, pz, pz + 0.12, "#8A6542", 0.71);   // Bohlen
      }
      for (const pz of [za + 0.6, zb - 0.6]) sc.front(2.45, 2.85, 0, 2.2, pz, "#5A4632");   // Dalben, an denen die Fähre festmacht
      for (const pz of [zs + 2, zs + 9]) sc.front(7.2, 7.4, 0.7, 3.3, pz, "#5A6470");      // Wartehäuschen
      sc.ground(4.6, 8, zs + 2, zs + 9, "#5A6470", 3.3);
      const poleZ = zs + 12;
      sc.front(2.95, 3.05, 0.7, 4.3, poleZ, "#6F7378");
      stationSign(c, app, sc, 3.1, 6.6, 2.6, 3.3, poleZ, name, blue);
      if (poleZ > Z_NEAR && poleZ < Z_FAR) {
        // das gelbe Haltestellenschild mit grünem H
        const [hx, hy2] = sc.p(3.0, 4.3, poleZ), r = sc.size(0.45, poleZ);
        c.oval(hx - r, hy2 - r, hx + r, hy2 + r, { fill: "#F7D117", outline: "#2F8F4E", width: Math.max(1, r * 0.15) });
        if (r > 5) c.text(hx, hy2, "H", app.font(r * 1.3 / s, "bold"), "#2F8F4E");
      }
    }]);
  }

  for (const [, fn] of items.filter(it => it[0] < zEnd).sort((a, b) => b[0] - a[0])) fn();

  // --- der eigene Bug vorn im Bild ---
  const cx = (x1 + x2) / 2;
  const bow = [[cx - W * 0.42, y2 + 2], [cx - W * 0.17, y2 - H * 0.17], [cx, y2 - H * 0.23], [cx + W * 0.17, y2 - H * 0.17],
    [cx + W * 0.42, y2 + 2]];
  c.polygon(bow, { fill: MODE.faehre[3][0] });
  c.polygon([[cx - W * 0.35, y2 + 2], [cx - W * 0.14, y2 - H * 0.145], [cx, y2 - H * 0.195], [cx + W * 0.14, y2 - H * 0.145],
    [cx + W * 0.35, y2 + 2]], { fill: "#D9D4C7" });
  c.line(bow.slice(1, 4), { fill: "#7A808A", width: Math.max(2, 4 * s) });                         // Reling
  c.line([[cx, y2 - H * 0.23], [cx, y2 - H * 0.31]], { fill: "#555555", width: Math.max(1, 3 * s) });  // Fahnenstock
  c.polygon([[cx, y2 - H * 0.31], [cx + W * 0.03, y2 - H * 0.295], [cx, y2 - H * 0.28]], { fill: blue });
}

/** Bootshaus: Holzhalle quer über dem Wasser, mit offenem Tor, durch das die Fähre hineinfährt. */
function drawBoathouse(c, app, sc, z, color) {
  if (!(z > Z_NEAR && z < Z_FAR)) return;
  sc.poly([[-44, 8, z], [0, 14, z], [44, 8, z]], "#7A3E2E");               // Giebeldach
  sc.front(-40, -4.5, 0, 8, z, "#9C6B43");
  sc.front(4.5, 40, 0, 8, z, "#9C6B43");
  sc.front(-4.5, 4.5, 5.6, 8, z, "#9C6B43");
  for (let X = -38; X < 40; X += 3) sc.front(X, X + 0.15, 0, Math.abs(X) > 5 ? 8 : 0, z, "#835735");   // Bretter
  sc.front(-4.5, 4.5, 0, 5.6, z, "#1E2A33");                                // Tor: drinnen ist es dunkel
  sc.front(-4.5, 4.5, 0, 0.4, z, "#2C5674");                                // Wasser im Tor
  for (const X of [-16, -10, 10, 16]) sc.front(X - 1.6, X + 1.6, 3.0, 5.4, z, "#CFE8FF");   // Fenster
  stationSign(c, app, sc, -5.5, 5.5, 6.0, 7.6, z, "Bootshaus", color);
}

const FIELDS = ["#E8D44D", "#9CC17F", "#B39A6B", "#D9C27A", "#7FAE62", "#E8D44D"];   // Raps, Wiese, Acker, Weizen …

/** Bus in Brandenburg: Landstraße mit Alleen, Feldern, Kiefernwald und Windrädern; an den Haltestellen
 *  ein Dorf mit Häusern, manchmal einer Feldsteinkirche, und ein Wartehäuschen. */
function drawCountryScene(ride, c, app, x1, y1, x2, y2) {
  const s = app.s, st = app.data.stations, stops = ride.stops;
  const cam = ride.track.at(ride.pos);
  const sc = new Scene(c, x1, y1, x2, y2, ride);
  const hy = sc.hy, W = x2 - x1, H = y2 - y1;

  // --- Himmel, Windräder und Wald am Horizont ---
  const sky = skyColors(ride);
  const band = (hy - y1) / sky.length;
  sky.forEach((col, i) => c.rect(x1, y1 + i * band, x2, y1 + (i + 1) * band + 1, col));
  drawSkyExtras(ride, c, app, x1, y1, x2, hy);
  const turn = now() * 1.5;
  for (let k = 0; k < 6; k++) {
    const fx = ((((0.1 + 0.19 * k + 0.05 * rnd(k, 200) - cam * 0.0004) % 1.2) + 1.2) % 1.2) - 0.1;
    const tx = x1 + fx * W, th = (0.1 + 0.05 * rnd(k, 201)) * H;
    c.line([[tx, hy], [tx, hy - th]], { fill: "#E9ECEF", width: Math.max(2, 3 * s) });
    for (let b = 0; b < 3; b++) {
      const a = turn * (0.8 + 0.4 * rnd(k, 202)) + b * 2 * Math.PI / 3;
      c.line([[tx, hy - th], [tx + Math.cos(a) * th * 0.45, hy - th + Math.sin(a) * th * 0.45]], { fill: "#F4F6F8", width: Math.max(1, 3 * s), cap: "round" });
    }
    c.oval(tx - 3 * s, hy - th - 3 * s, tx + 3 * s, hy - th + 3 * s, { fill: "#C9CED6" });
  }
  const pts = [[x1, hy + 1]];
  for (let k = 0; k < 41; k++) {                                          // Kiefernwald am Horizont
    const bx = x1 + W * k / 40;
    pts.push([bx, hy - (0.025 + 0.02 * rnd(k, 203)) * H], [bx + W / 80, hy - (0.012 + 0.01 * rnd(k, 204)) * H]);
  }
  pts.push([x2, hy + 1]);
  c.polygon(pts, { fill: "#3F5E3A" });

  // --- Boden: Felder links und rechts ---
  c.rect(x1, hy, x2, y2, "#8DB86A");
  function periodic(spacing, offset = 0) {
    const out = [];
    for (let k = Math.floor((cam + Z_NEAR - offset) / spacing); ; k++) {
      const z = k * spacing + offset - cam;
      if (z > Z_FAR) return out;
      if (z >= Z_NEAR - spacing) out.push([k, z]);
    }
  }
  /** Art des Abschnitts (alle 200 m): Allee, freies Feld oder Kiefernwald. */
  const block = z => {
    const r = rnd(Math.floor((z + cam) / 200), 205);
    return r < 0.4 ? "allee" : r < 0.75 ? "feld" : "wald";
  };
  for (const [k, z] of periodic(50)) {
    for (const [side, xa, xb] of [[1, 3.4, 300], [-1, -300, -6.2]]) {
      const col = block(z) === "wald" ? "#5E7F45" : FIELDS[Math.floor(rnd(k, 206 + side) * FIELDS.length)];
      sc.ground(xa, xb, z, z + 50, col);
    }
  }
  // --- Landstraße ---
  sc.ground(-4.8, 2.0, Z_NEAR, Z_FAR, "#5C5E63");
  for (const X of [-4.6, 1.8]) sc.ground(X - 0.06, X + 0.06, Z_NEAR, Z_FAR, "#E8E8E8", 0.01);   // Randlinien
  for (const [, z] of periodic(12)) sc.ground(-1.47, -1.33, z, z + 6, "#F2F2F2", 0.01);         // Mittellinie

  let zEnd = Z_FAR + 100;
  if (ride.depot) {
    zEnd = ride.track.station(stops.length) - cam + 34;
    drawDepotHall(c, app, sc, zEnd, MODE.bbus[2], "bbus");
  }

  const items = [];
  const tree = (z, X, k, big = true) => items.push([z, () => {
    sc.front(X - 0.22, X + 0.22, 0, 3.2, z, "#6B4A2E");
    const [cx, cy] = sc.p(X, big ? 5.4 : 3.6, z), r = sc.size((big ? 2.6 : 1.6) + 0.6 * rnd(k, 207), z);
    c.oval(cx - r, cy - r, cx + r, cy + r, { fill: ["#4F8F3F", "#5E9C46", "#477F38"][((k % 3) + 3) % 3] });
  }]);
  const pine = (z, X, k) => items.push([z, () => {
    sc.front(X - 0.15, X + 0.15, 0, 7.0, z, "#8C5A3C");
    const [cx, cy] = sc.p(X, 8.2, z), r = sc.size(1.6 + 0.5 * rnd(k, 208), z);
    c.oval(cx - r * 1.1, cy - r * 0.8, cx + r * 1.1, cy + r * 0.8, { fill: "#355E35" });
  }]);
  for (const [k, z] of periodic(9, 2)) {
    const kind = block(z);
    if (kind === "allee") {
      tree(z, 3.3, k);
      tree(z + 4.5, -6.1, k + 1);
    } else if (kind === "feld" && rnd(k, 209) < 0.12) {
      tree(z, (rnd(k, 210) < 0.5 ? 1 : -1) * (14 + 30 * rnd(k, 211)), k, false);
    }
  }
  for (const [k, z] of periodic(4, 1)) {
    if (block(z) !== "wald") continue;
    for (let j = 0; j < 2; j++) {
      pine(z + 2 * j, 5 + 25 * rnd(k * 2 + j, 212), k + j);
      pine(z + 1 + 2 * j, -8 - 25 * rnd(k * 2 + j, 213), k + j + 1);
    }
  }
  for (const [, z] of periodic(50, 10)) {                                  // Leitpfosten
    for (const X of [2.5, -5.3]) items.push([z, () => {
      sc.front(X - 0.08, X + 0.08, 0, 1.0, z, "#F4F4F4");
      sc.front(X - 0.08, X + 0.08, 0.7, 0.85, z, "#1E1E1E");
    }]);
  }

  // --- Dörfer an den Haltestellen ---
  const colors = ["#F2EEE6", "#E8C9A0", "#D9A68C", "#E6DDB8", "#C7D3DD"];
  for (let i = Math.floor(ride.pos) - 1; i < Math.floor(ride.pos) + 3; i++) {
    if (i < 0 || i >= stops.length) continue;
    const zs = ride.track.station(i) - cam;
    if (zs + 50 < Z_NEAR || zs - 40 > Z_FAR) continue;
    const name = st[stops[i]];
    // in der Stadt (kurze Fahrzeiten) eine ganze Häuserzeile, auf dem Land nur ein kleines Dorf
    const gaps = [i + 1 < stops.length ? ride.travelTime(i) : null, i > 0 ? ride.travelTime(i - 1) : null];
    const town = gaps.every(g => g !== null && g !== undefined && g < 3);
    for (let j = 0; j < (town ? 4 : 2); j++) {                             // Häuser mit Giebel zur Straße
      for (const side of [1, -1]) {
        const hz = (town ? zs - 24 : zs - 8) + j * 14 + 4 * rnd(i * 10 + j, 214 + side);
        if (rnd(i * 10 + j, 216 + side) < 0.35) continue;
        const xa = side > 0 ? 9 : -12, xb = xa + 7 * side;
        const col = colors[Math.floor(rnd(i * 10 + j, 218 + side) * colors.length)];
        const lo = Math.min(xa, xb), hi = Math.max(xa, xb);
        items.push([hz, () => {
          sc.wall(xa, 0, 3.2, hz, hz + 8, col);
          sc.wall(xa, 3.2, 3.7, hz, hz + 8, "#A8432F");                    // Dachkante (das Dach liegt höher als das Auge)
          sc.front(lo, hi, 0, 3.2, hz, col);
          sc.poly([[lo, 3.2, hz], [hi, 3.2, hz], [(lo + hi) / 2, 6.0, hz]], "#B5432F");
          sc.front(lo + 1.2, lo + 2.4, 1.2, 2.4, hz - 0.01, "#7E97AD");
          sc.front(hi - 2.4, hi - 1.2, 1.2, 2.4, hz - 0.01, "#7E97AD");
        }]);
      }
    }
    if (rnd(i, 220) < 0.45) {                                              // Feldsteinkirche mit Turm
      const kz = zs + 34;
      items.push([kz - 0.5, () => {
        sc.wall(-12, 0, 5, kz, kz + 14, "#A39A8C");
        sc.front(-19, -12, 0, 5, kz, "#A39A8C");
        sc.poly([[-19, 5, kz], [-12, 5, kz], [-15.5, 8.5, kz]], "#7A3E2E");
        sc.front(-17.6, -13.4, 0, 12, kz - 0.5, "#9A9183");
        sc.poly([[-17.8, 12, kz - 0.5], [-13.2, 12, kz - 0.5], [-15.5, 16.5, kz - 0.5]], "#5A4A3A");
        sc.front(-16, -15, 8, 10, kz - 0.51, "#3A3A3A");
      }]);
    }
    items.push([zs + 18, () => {
      sc.ground(2.0, 3.6, zs - 12, zs + 18, "#5C5E63");                    // Busbucht
      for (const wz of [zs + 3, zs + 8]) {                                 // Wartehäuschen aus Holz
        sc.front(4.0, 4.2, 0, 2.6, wz, "#7A5230");
        sc.front(6.6, 6.8, 0, 2.6, wz, "#7A5230");
      }
      sc.ground(3.8, 7.0, zs + 3, zs + 8, "#8C5A3C", 2.6);
      sc.wall(6.8, 0, 2.6, zs + 3, zs + 8, "#A47B52");
      const poleZ = zs + 12;
      sc.front(2.95, 3.05, 0, 3.6, poleZ, "#6F7378");
      stationSign(c, app, sc, 3.1, 6.6, 2.0, 2.7, poleZ, name, MODE.bbus[2]);
      if (poleZ > Z_NEAR && poleZ < Z_FAR) {
        const [hx, hy2] = sc.p(3.0, 3.6, poleZ), r = sc.size(0.45, poleZ);
        c.oval(hx - r, hy2 - r, hx + r, hy2 + r, { fill: "#F7D117", outline: "#2F8F4E", width: Math.max(1, r * 0.15) });
        if (r > 5) c.text(hx, hy2, "H", app.font(r * 1.3 / s, "bold"), "#2F8F4E");
      }
    }]);
  }
  for (const [, fn] of items.filter(it => it[0] < zEnd).sort((a, b) => b[0] - a[0])) fn();
}

function drawScene(ride, c, app, x1, y1, x2, y2) {
  if (ride.kind === "faehre") return drawWaterScene(ride, c, app, x1, y1, x2, y2);
  if (ride.kind === "bbus") return drawCountryScene(ride, c, app, x1, y1, x2, y2);
  if (ride.kind !== "tram" && ride.kind !== "bus") return drawRailScene(ride, c, app, x1, y1, x2, y2);
  // ab hier Straßenbahn und Bus: Straße zwischen Häusern
  const s = app.s, kind = ride.kind, st = app.data.stations, stops = ride.stops;
  const cam = ride.track.at(ride.pos);
  const sc = new Scene(c, x1, y1, x2, y2, ride);
  const hy = sc.hy;

  // --- Himmel und Boden ---
  const sky = skyColors(ride);
  const band = (hy - y1) / sky.length;
  sky.forEach((col, i) => c.rect(x1, y1 + i * band, x2, y1 + (i + 1) * band + 1, col));
  drawSkyExtras(ride, c, app, x1, y1, x2, hy);
  c.rect(x1, hy, x2, y2, "#B3AEA4");
  for (let k = 0; k < 14; k++) {                                           // Häuser am Horizont
    const bx = x1 + (x2 - x1) * k / 14, bh = (0.04 + 0.08 * rnd(k, 3)) * (y2 - y1);
    c.rect(bx, hy - bh, bx + (x2 - x1) / 14 + 1, hy + 1, ["#C9C2B8", "#BDB6C4", "#B8C6C9", "#CFC4B0"][k % 4]);
  }

  // --- Fahrweg ---
  sc.ground(-7.0, 2.3, Z_NEAR, Z_FAR, "#5C5E63");                         // Fahrbahn
  sc.ground(2.3, 7.0, Z_NEAR, Z_FAR, "#CBC5B8");                          // Gehweg rechts
  sc.ground(-10.0, -7.0, Z_NEAR, Z_FAR, "#CBC5B8");                       // Gehweg links
  sc.ground(2.2, 2.4, Z_NEAR, Z_FAR, "#E8E8E8", 0.02);                    // Bordstein

  /** Positionen [Index, Abstand nach vorn] von Dingen, die alle spacing Meter wiederkehren. */
  function periodic(spacing, offset = 0) {
    const out = [];
    for (let k = Math.floor((cam + Z_NEAR - offset) / spacing); ; k++) {
      const z = k * spacing + offset - cam;
      if (z > Z_FAR) return out;
      if (z >= Z_NEAR - spacing) out.push([k, z]);
    }
  }

  if (kind === "bus") {
    for (const [, z] of periodic(9)) sc.ground(-2.45, -2.25, z, z + 4, "#F2F2F2", 0.02);     // Mittellinie
  } else {
    for (const [, z] of periodic(6)) sc.ground(-7.0, 2.3, z, z + 0.15, "#686A70", 0.01);     // Fugen
    for (const X of [-0.75, 0.75]) sc.ground(X - 0.05, X + 0.05, Z_NEAR, Z_FAR, "#9A9A9A", 0.06);   // Schienen in der Straße
  }

  // --- Betriebshof hinter der Endstation ---
  // Was dahinter liegt, ist verdeckt: Häuser, Bäume und Masten werden dort nicht mehr gezeichnet.
  let zEnd = Z_FAR + 100;
  if (ride.depot) {
    zEnd = ride.track.station(stops.length) - cam + 34;
    drawDepotHall(c, app, sc, zEnd, MODE[kind][2], kind);
  }

  // --- Dinge am Rand, von hinten nach vorn gezeichnet ---
  const items = [];
  const houses = [];      // Häuserzeilen liegen ganz außen und werden zuerst gezeichnet

  if (kind === "tram") {
    // Oberleitung: Draht und Masten
    sc.line(0, 5.6, Z_NEAR, Z_FAR, { fill: "#2E2E2E", width: Math.max(1, 2 * s) });
    const mastX = 2.9;
    for (const [, z] of periodic(30, 7)) {
      items.push([z, () => {
        sc.front(mastX - 0.12, mastX + 0.12, 0, 6.3, z, "#5A5F66");
        sc.front(0.2, mastX, 5.75, 5.95, z, "#5A5F66");
      }]);
    }
  }
  for (const [k, z] of periodic(13, 4)) {
    if (rnd(k, 1) < 0.35) continue;
    const side = rnd(k, 2) < 0.5 ? -1 : 1;
    const X = side > 0 ? 4 + rnd(k, 4) * 2 : -(7.6 + rnd(k, 4) * 1.6);     // Bäume auf dem Gehweg
    items.push([z, () => {
      sc.front(X - 0.18, X + 0.18, 0, 2.4, z, "#6B4A2E");
      const [cx, cy] = sc.p(X, 4.0, z), r = sc.size(1.9 + 0.6 * rnd(k, 6), z);
      c.oval(cx - r, cy - r, cx + r, cy + r, { fill: ["#4F8F3F", "#5E9C46", "#477F38"][((k % 3) + 3) % 3] });
    }]);
  }
  const colors = ["#D9B38C", "#C98D7A", "#E6D3A3", "#B7C3C9", "#D7A9A0", "#C2B59B"];
  for (const [k, z] of periodic(12)) {
    for (const side of [-1, 1]) {
      const X = side < 0 ? -10 : 7, height = 9 + 9 * rnd(k, 7 + side);
      const col = colors[Math.floor(rnd(k, 9 + side) * colors.length)];
      houses.push([z + 11.5, () => {
        sc.wall(X, 0, height, z, z + 11.5, col);
        if (z < 45) {
          for (let fy = 1; fy < Math.min(4, Math.floor(height / 3)); fy++) {
            for (const wz of [2.5, 7.5]) sc.wall(X + (X > 0 ? 0.05 : -0.05), fy * 3 - 0.2, fy * 3 + 1.1, z + wz, z + wz + 1.4, "#5B7590");
          }
        }
      }]);
    }
  }

  // --- Haltestellen ---
  for (let i = Math.floor(ride.pos) - 1; i < Math.floor(ride.pos) + 3; i++) {
    if (i < 0 || i >= stops.length) continue;
    const zs = ride.track.station(i) - cam, name = st[stops[i]];
    const za = zs - 12, zb = zs + 28;        // 40 m Haltestelle, dazwischen freie Strecke
    if (zb < Z_NEAR || za > Z_FAR) continue;
    items.push([zb, () => {
      if (kind === "tram") {
        sc.ground(1.4, 3.6, za, zb, "#B0AAA0", 0.25);
        sc.wall(1.4, 0, 0.25, za, zb, "#8C857A");
      }
      const poleZ = zs + 12;
      sc.front(2.95, 3.05, 0, 3.6, poleZ, "#6F7378");
      stationSign(c, app, sc, 3.1, 6.4, 2.0, 2.7, poleZ, name, "#2F8F4E");
      if (poleZ > Z_NEAR && poleZ < Z_FAR) {
        // das gelbe Berliner Haltestellenschild mit grünem H
        const [hx, hy2] = sc.p(3.0, 3.6, poleZ), r = sc.size(0.45, poleZ);
        c.oval(hx - r, hy2 - r, hx + r, hy2 + r, { fill: "#F7D117", outline: "#2F8F4E", width: Math.max(1, r * 0.15) });
        if (r > 5) c.text(hx, hy2, "H", app.font(r * 1.3 / s, "bold"), "#2F8F4E");
      }
    }]);
  }

  const byDistance = (a, b) => b[0] - a[0];
  const visibleHouses = houses.filter(it => it[0] - 11.5 < zEnd), visibleItems = items.filter(it => it[0] < zEnd);
  for (const [, fn] of visibleHouses.sort(byDistance).concat(visibleItems.sort(byDistance))) fn();
}

/** Echter runder Knopf im Armaturenbrett. */
function roundButton(app, c, cx, cy, r, color, symbol, label, enabled, callback, glow = false) {
  const s = app.s;
  const col = enabled ? color : "#4B5058";
  c.oval(cx - r - 4 * s, cy - r, cx + r + 4 * s, cy + r + 8 * s, { fill: "#1B1E23" });
  if (glow) c.oval(cx - r - 7 * s, cy - r - 7 * s, cx + r + 7 * s, cy + r + 7 * s, { outline: "#7FD4FF", width: 3 * s });
  c.oval(cx - r - 3 * s, cy - r - 3 * s, cx + r + 3 * s, cy + r + 3 * s, { fill: "#8B9099" });
  c.oval(cx - r, cy - r, cx + r, cy + r, { fill: darker(col, 0.8) });
  c.oval(cx - r * 0.86, cy - r * 0.92, cx + r * 0.86, cy + r * 0.8, { fill: col });
  c.oval(cx - r * 0.5, cy - r * 0.75, cx + r * 0.1, cy - r * 0.45, { fill: tint(col, 0.45) });
  const fg = enabled ? textColorFor(col) : "#7A808A";
  c.text(cx, cy, symbol, app.font(symbol.length <= 2 ? r * 0.75 / s : r * 0.42 / s, "bold"), fg);
  c.text(cx, cy + r + 14 * s, label, app.font(13, "bold"), enabled ? "#C9CED6" : "#6B7079");
  if (enabled) app.hit(cx - r - 6 * s, cy - r - 6 * s, cx + r + 6 * s, cy + r + 22 * s, callback);
}

/** Tacho mit Nadel und Ziffern. */
function drawGauge(app, c, cx, cy, radius, speed, vmax) {
  const s = app.s;
  c.oval(cx - radius - 8 * s, cy - radius - 8 * s, cx + radius + 8 * s, cy + radius + 8 * s,
    { fill: "#15181C", outline: "#8B9099", width: 3 * s });
  const a0 = 225 * Math.PI / 180, a1 = -45 * Math.PI / 180;    // von links unten über oben nach rechts unten
  const steps = 5;
  for (let i = 0; i <= steps * 2; i++) {
    const a = a0 + (a1 - a0) * i / (steps * 2);
    const r1 = radius * (i % 2 === 0 ? 0.78 : 0.86);
    c.line([[cx + Math.cos(a) * r1, cy - Math.sin(a) * r1], [cx + Math.cos(a) * radius * 0.95, cy - Math.sin(a) * radius * 0.95]],
      { fill: "#E6E6E6", width: Math.max(1, (i % 2 === 0 ? 2.5 : 1.2) * s) });
    if (i % 2 === 0) {
      c.text(cx + Math.cos(a) * radius * 0.6, cy - Math.sin(a) * radius * 0.6, String(Math.round(vmax * i / (steps * 2))),
        app.font(Math.max(9, radius * 0.14 / s), "bold"), "#E6E6E6");
    }
  }
  const a = a0 + (a1 - a0) * Math.max(0, Math.min(1, speed / vmax));
  c.line([[cx, cy], [cx + Math.cos(a) * radius * 0.88, cy - Math.sin(a) * radius * 0.88]], { fill: "#FF5A3C", width: Math.max(2, 4 * s), cap: "round" });
  c.oval(cx - 7 * s, cy - 7 * s, cx + 7 * s, cy + 7 * s, { fill: "#C9CED6" });
  c.text(cx, cy + radius * 0.62, `${Math.round(speed)} km/h`, app.font(Math.max(9, radius * 0.13 / s), "bold"), LED);
}

/** Führerstand: Fenster mit Strecke, Zielanzeige oben, Armaturenbrett mit Knöpfen unten. */
// --- Waschanlage (Taste W auf dem Abstellgleis bzw. Betriebshof) ---------

const WASH_TIME = 10.0;     // Sekunden für eine Runde durch die Waschanlage
const WASH_START = -14.0;   // so viele Meter vor dem Tor geht es los (das Schild ist dann gut zu sehen)
// Ende jedes Schritts in Sekunden – passend dazu, wann man an Wasserbogen, Bürsten usw. vorbeifährt
const WASH_PHASES = [[2.2, "Einfahrt in die Waschanlage"], [4.3, "Wasser marsch!"], [6.9, "Die Bürsten schrubben …"],
  [8.1, "Abspülen"], [WASH_TIME, "Trocknen"]];
// Stationen in der Halle (Meter hinter dem Tor): Wasserbogen, zwei Bürstenpaare, Spülbogen, Gebläse
const WASH_SPRAY = 9.0, WASH_BRUSHES = [18.0, 22.0], WASH_RINSE = 30.0, WASH_BLOWER = 37.0, WASH_EXIT = 44.0;

/** Text zum Waschschritt nach t Sekunden. */
function washPhase(t) {
  return WASH_PHASES.find(([end]) => t < end || end === WASH_TIME)[1];
}

function washPhaseStart(text) {
  const i = WASH_PHASES.findIndex(([, name]) => name === text);
  return i > 0 ? WASH_PHASES[i - 1][0] : 0;
}

/** Fahrt durch die Waschanlage: Halle mit Wasserbögen und drehenden Bürsten, Schaum und Tropfen auf der Scheibe. */
function drawWash(ride, c, app, x1, y1, x2, y2, t) {
  const s = app.s;
  const sc = new Scene(c, x1, y1, x2, y2);
  const cam = WASH_START + (WASH_EXIT - WASH_START) * Math.min(1, t / WASH_TIME);
  const phase = washPhase(t);

  // draußen: Himmel und Hof, dann die Halle
  const sky = ["#9CC8EA", "#B4D5EF", "#CCE3F4"];
  const band = (sc.hy - y1) / sky.length;
  sky.forEach((col, i) => c.rect(x1, y1 + i * band, x2, y1 + (i + 1) * band + 1, col));
  c.rect(x1, sc.hy, x2, y2, "#9A968E");
  const za = Math.max(-cam, Z_NEAR), zb = WASH_EXIT - cam;          // hinten durch die Ausfahrt sieht man nach draußen
  sc.wall(-3.2, 0, 4.8, za, zb, "#B9C4CC");
  sc.wall(3.2, 0, 4.8, za, zb, "#B9C4CC");
  sc.ground(-3.2, 3.2, za, zb, "#8F9BA5", 4.8);
  const ferry = ride.kind === "faehre";                            // die Fähre schwimmt durch die Waschanlage
  sc.ground(-3.2, 3.2, za, zb, ferry ? WATER : "#5E666E");
  for (let k = 0; k < WASH_EXIT; k += 3) {                         // nasse Rinnen im Boden bzw. Wellen
    sc.ground(-3.2, 3.2, k - cam, k - cam + 0.25, ferry ? "#5FA3D0" : "#4C545C", 0.01);
  }
  for (let k = 2; k < WASH_EXIT; k += 6) sc.ground(-0.6, 0.6, k - cam, k - cam + 1.5, "#E8F4FF", 4.78);   // Lampen
  if (ride.kind !== "bus" && ride.kind !== "bbus" && !ferry) for (const X of [-0.75, 0.75]) sc.ground(X - 0.05, X + 0.05, za, zb, "#C8C8C8", 0.06);

  const arch = (z, color) => {
    sc.front(-3.0, -2.75, 0, 4.4, z, color);
    sc.front(2.75, 3.0, 0, 4.4, z, color);
    sc.front(-3.0, 3.0, 4.15, 4.4, z, color);
  };
  const spray = (z, active) => {
    arch(z, "#3D7FC1");
    if (active && Z_NEAR < z && z < 20) {
      for (let i = 0; i < 14; i++) {                                 // Wasserstrahlen aus den Düsen
        const side = i % 2 ? -1 : 1;
        const y0 = 0.5 + 3.6 * rnd(i, 3);
        const a = sc.p(side * 2.8, y0, z);
        const b = sc.p(side * (0.4 + rnd(i + Math.floor(t * 8), 4)), y0 - 0.6, z - 1.5);
        c.line([a, b], { fill: "#CDEBFF", width: Math.max(1, sc.size(0.06, z)) });
      }
    }
  };
  const brushes = (z, k) => {
    for (const X of [-2.25, 2.25]) {
      const [base, light] = (X < 0) === (k === 0) ? ["#2F6FD6", "#7FB2FF"] : ["#D63F3F", "#FF9A8A"];
      sc.front(X - 0.75, X + 0.75, 0, 4.2, z, base);
      for (let b = 0; b < 9; b++) {                                  // Streifen laufen: die Bürste dreht sich
        const y = (((b * 0.5 + t * 2.4 * (X < 0 ? 1 : -1)) % 4.2) + 4.2) % 4.2;
        sc.front(X - 0.75, X + 0.75, y, Math.min(4.2, y + 0.18), z, light);
      }
      sc.front(X - 0.08, X + 0.08, 4.2, 4.8, z, "#5F646B");
    }
  };
  const items = [];
  items.push([WASH_SPRAY - cam, () => spray(WASH_SPRAY - cam, phase === "Wasser marsch!")]);
  WASH_BRUSHES.forEach((bz, k) => items.push([bz - cam, () => brushes(bz - cam, k)]));
  items.push([WASH_RINSE - cam, () => spray(WASH_RINSE - cam, phase === "Abspülen")]);
  items.push([WASH_BLOWER - cam, () => {
    sc.front(-3.0, 3.0, 3.9, 4.5, WASH_BLOWER - cam, "#9AA4AD");
    sc.front(-2.2, 2.2, 3.95, 4.05, WASH_BLOWER - cam, "#2A3138");
  }]);
  items.sort((a, b) => b[0] - a[0]);
  for (const [z, fn] of items) if (Z_NEAR < z && z < Z_FAR) fn();
  const ze = -cam;                                                   // Tor mit Schild, solange es vor uns ist
  if (Z_NEAR < ze) {
    sc.front(-14, -3.2, 0, 7.5, ze, "#7C8A96");
    sc.front(3.2, 14, 0, 7.5, ze, "#7C8A96");
    sc.front(-3.2, 3.2, 4.8, 7.5, ze, "#7C8A96");
    stationSign(c, app, sc, -3.0, 3.0, 5.3, 6.9, ze, "Waschanlage", "#2B7BB9");
  }

  // --- auf der Scheibe: Tropfen und Schaum ---
  const w = x2 - x1, h = y2 - y1;
  const wet = ["Wasser marsch!", "Die Bürsten schrubben …", "Abspülen"].includes(phase);
  if (wet || phase === "Trocknen") {
    const n = wet ? 45 : 12, frame = Math.floor(t * 6);             // Tropfen wechseln ein paar Mal pro Sekunde
    for (let i = 0; i < n; i++) {
      const dx = x1 + w * rnd(i, frame), dy = y1 + h * rnd(i, frame + 1000);
      const r = (3 + 6 * rnd(i, 7)) * s;
      c.oval(dx - r, dy - r, dx + r, dy + r * 1.4, { fill: "#D6EEFF", outline: "#9CC7E8" });
    }
  }
  let foam = 0;
  if (phase === "Die Bürsten schrubben …") foam = Math.min(1, (t - washPhaseStart(phase)) / 2.0);
  else if (phase === "Abspülen") foam = Math.max(0, 1 - (t - washPhaseStart(phase)) / 1.0);
  for (let i = 0; i < Math.floor(34 * foam); i++) {
    const fx = x1 + w * (0.05 + 0.9 * rnd(i, 21)), fy = y1 + h * (0.25 + 0.75 * rnd(i, 22));
    const r = (18 + 30 * rnd(i, 23)) * s;
    c.oval(fx - r, fy - r * 0.8, fx + r, fy + r * 0.8, { fill: "#FAFCFF", outline: "#DCE6EE" });
  }
  if (phase === "Trocknen") {
    // der Scheibenwischer wischt hin und her
    const px = x1 + w * 0.32, py = y2 - 6 * s;
    const a = (-160 + 120 * (0.5 + 0.5 * Math.sin((t - washPhaseStart(phase)) * 5))) * Math.PI / 180;
    const len = w * 0.36;
    c.line([[px, py], [px + Math.cos(a) * len, py + Math.sin(a) * len]], { fill: "#1B1E23", width: Math.max(3, 7 * s), cap: "round" });
  }
}

// --------------------------------------------------------------------------
// Wetter und Feiertage im Cockpit: Regen, Gewitter, Schnee; Weihnachtsschlitten (20.–27.12.) und Feuerwerk
// (30.12.–1.1.). Das Wetter wird je Fahrt ausgelost.
// --------------------------------------------------------------------------

const SKY = ["#6FB6EA", "#82C0EE", "#96CAF1", "#AAD4F4", "#BFDFF6", "#D4EAF9"];
const DUSK_SKY = ["#121A3A", "#1C2650", "#2C3666", "#4A4676", "#7A587A", "#B8746A"];   // Abendhimmel für das Feuerwerk
const WEATHERS = ["klar", "regen", "gewitter", "schnee"];
const WEATHER_TINT = { regen: ["#8A939E", 0.6], gewitter: ["#4E5561", 0.75], schnee: ["#D5DAE0", 0.7] };
const PHENOMENA = ["sonne", "regen", "gewitter", "schnee", "regenbogen"];   // Wettertaste G: eins davon zufällig
const WEATHER_NAMES = { klar: "Klar", sonne: "Sonnenschein", regen: "Regen", gewitter: "Gewitter", schnee: "Schnee", regenbogen: "Regenbogen" };
const PRECIPITATION = ["regen", "gewitter", "schnee"];
const RAINBOW = ["#E8483B", "#F28C28", "#F7D117", "#4CAF50", "#2F80ED", "#4B3FA8", "#8E44AD"];
const FIREWORK_COLORS = ["#FF4D4D", "#FFD84D", "#4DD2FF", "#7CFF6B", "#FF7AE6", "#FFFFFF", "#FF9A3C"];

/** Wahrscheinlichkeiten für klar, Regen, Gewitter, Schnee je Monat (1–12; Schnee nur im Winter, Gewitter im Sommer). */
function weatherWeights(month) {
  if ([12, 1, 2].includes(month)) return [4.0, 1.6, 0.2, 2.6];
  if ([3, 11].includes(month)) return [4.5, 2.2, 0.3, 0.9];
  if ([6, 7, 8].includes(month)) return [5.0, 1.6, 1.5, 0.0];
  return [5.0, 2.0, 0.7, 0.0];
}

/** "weihnachten" vom 20. bis 27.12., "silvester" vom 30.12. bis 1.1., sonst null. */
function holiday(today) {
  const m = today.getMonth() + 1, d = today.getDate();
  if (m === 12 && d >= 20 && d <= 27) return "weihnachten";
  if ((m === 12 && d >= 30) || (m === 1 && d === 1)) return "silvester";
  return null;
}

/** Wetter und Feuerwerk für eine Fahrt auslosen: [Wetter, Feuerwerk ja/nein]. */
function rollWeather(today) {
  let weather = WEATHERS[rollSea(weatherWeights(today.getMonth() + 1))];
  const fireworks = holiday(today) === "silvester";   // an Silvester bei jeder Fahrt
  if (fireworks && (weather === "regen" || weather === "gewitter")) weather = "klar";   // Feuerwerk nur bei trockenem Wetter
  return [weather, fireworks];
}

/** Himmelsfarben (oben → Horizont) je nach Wetter; beim Silvester-Feuerwerk Abendhimmel. */
function skyColors(ride) {
  if (ride.fireworks) return DUSK_SKY;
  const t = WEATHER_TINT[ride.weather];
  return t ? SKY.map(col => mix(col, t[0], t[1])) : SKY;
}

/** Sieht man gerade den Himmel? (nicht im Tunnel und nicht in der Waschanlage) */
function outdoors(ride) {
  if (ride.washing) return false;
  if (["sbahn", "ubahn", "regio", "ice"].includes(ride.kind)) {
    const lv = ride.levels;
    const k = ride.depot ? lv.length - 1 : Math.max(0, Math.min(lv.length - 1, Math.floor(ride.pos + 0.5)));
    return lv[k] !== "tunnel";
  }
  return true;
}

/** Muss das Cockpit dauernd neu gezeichnet werden (fallender Regen, Schlitten, Feuerwerk)? */
function weatherActive(ride) {
  return (PRECIPITATION.includes(ride.weather) || ride.fireworks || holiday(ride.app.today) === "weihnachten") && outdoors(ride);
}

/** Was am Himmel passiert (gleich nach dem Himmel gezeichnet, also hinter Bäumen und Häusern):
 *  Blitze, Weihnachtsschlitten, Sterne und Feuerwerk. */
function drawSkyExtras(ride, c, app, x1, y1, x2, hy, t = now()) {
  if (!ride.cockpit || ride.weather === undefined) return;
  const s = app.s;
  if (ride.fireworks) {
    for (let k = 0; k < 40; k++) {                              // Sterne am Abendhimmel
      const sx = x1 + (x2 - x1) * rnd(k, 350), sy = y1 + (hy - y1) * 0.55 * rnd(k, 351), r = (0.8 + 1.2 * rnd(k, 352)) * s;
      c.oval(sx - r, sy - r, sx + r, sy + r, { fill: "#FFF6D0" });
    }
    drawFireworks(c, s, x1, y1, x2, hy, t);
  }
  if (ride.weather === "gewitter") drawLightning(c, s, x1, y1, x2, hy, t);
  else if (ride.weather === "sonne") drawSun(c, x1 + (x2 - x1) * 0.46, y1 + (hy - y1) * 0.2, (hy - y1) * 0.09);
  else if (ride.weather === "regenbogen") drawRainbow(c, x1, y1, x2, hy);
  if (holiday(app.today) === "weihnachten") drawSleighFlight(c, s, x1, y1, x2, hy, t);
}

/** Regen oder Schnee vor der Scheibe (über der ganzen Landschaft im Fenster). */
function drawWeather(ride, c, app, x1, y1, x2, y2, t = now()) {
  if (!outdoors(ride)) return;
  drawPrecipitation(c, app.s, ride.weather, x1, y1, x2, y2, ride.speed, t);
}

/** Regen oder Schnee im Rechteck; speed (0 … 1) neigt die Tropfen. */
function drawPrecipitation(c, s, w, x1, y1, x2, y2, speed, t = now()) {
  const W = x2 - x1, H = y2 - y1;
  if (H <= 0) return;
  if (w === "regen" || w === "gewitter") {
    const storm = w === "gewitter";
    const n = storm ? 130 : 80, L = H * (storm ? 0.06 : 0.045);
    const slant = (0.15 + 0.35 * speed) * (storm ? 1.5 : 1.0);
    for (let i = 0; i < n; i++) {
      const fall = H * (1.3 + 0.7 * rnd(i, 301));
      const y = y1 + pmod(rnd(i, 302) * (H + L) + t * fall, H + L);
      const x = x1 + pmod(rnd(i, 303) * W + t * W * 0.04 * slant, W);
      c.line([[x, y - L], [x - slant * L, y]], { fill: i % 3 ? "#DCE6F0" : "#B9C8D8", width: Math.max(1, 1.4 * s) });
    }
  } else if (w === "schnee") {
    for (let i = 0; i < 120; i++) {
      const r = (1.6 + 2.6 * rnd(i, 311)) * s;
      const fall = H * (0.12 + 0.14 * rnd(i, 312)) * (1 + 0.8 * speed);
      const y = y1 + pmod(rnd(i, 313) * (H + 2 * r) + t * fall, H + 2 * r) - r;
      const x = x1 + pmod(rnd(i, 314) * W + 18 * s * Math.sin(t * (0.8 + rnd(i, 315)) + i), W);
      c.oval(x - r, y - r, x + r, y + r, { fill: "white" });
    }
  }
}

function pmod(a, b) { return ((a % b) + b) % b; }

/** Sonne mit Strahlen. */
function drawSun(c, cx, cy, r) {
  for (let k = 0; k < 12; k++) {
    const a = k * Math.PI / 6;
    c.line([[cx + Math.cos(a) * r * 1.3, cy + Math.sin(a) * r * 1.3], [cx + Math.cos(a) * r * 1.75, cy + Math.sin(a) * r * 1.75]],
      { fill: "#FFD84D", width: Math.max(1, r * 0.16), cap: "round" });
  }
  c.oval(cx - r * 1.12, cy - r * 1.12, cx + r * 1.12, cy + r * 1.12, { fill: "#FFE98A" });
  c.oval(cx - r, cy - r, cx + r, cy + r, { fill: "#FFD23F" });
}

/** Punkte eines Halbkreises (oben) um (cx, cy). */
function rainbowArc(cx, cy, r, steps = 40) {
  const pts = [];
  for (let k = 0; k <= steps; k++) pts.push([cx - Math.cos(Math.PI * k / steps) * r, cy - Math.sin(Math.PI * k / steps) * r]);
  return pts;
}

/** Großer Regenbogen über der Landschaft (die Enden verschwinden hinter Bäumen und Häusern). */
function drawRainbow(c, x1, y1, x2, hy) {
  const W = x2 - x1, cx = x1 + W * 0.58, cy = hy + (hy - y1) * 0.25, width = (hy - y1) * 0.045, r0 = (hy - y1) * 1.05;
  RAINBOW.forEach((col, j) => c.line(rainbowArc(cx, cy, r0 - j * width), { fill: col, width: width + 1 }));
}

/** Kleines Wettersymbol (Sonne, Wolke mit Tropfen, Blitz oder Flocken, Regenbogen). */
function drawWeatherIcon(c, cx, cy, r, weather) {
  if (weather === "klar" || weather === "sonne") return drawSun(c, cx, cy, r * 0.5);
  if (weather === "regenbogen") {
    RAINBOW.filter((_, i) => i % 2 === 0).forEach((col, j) =>
      c.line(rainbowArc(cx, cy + r * 0.45, r * (0.95 - j * 0.2), 16), { fill: col, width: Math.max(2, r * 0.2) }));
    return;
  }
  const cloud = weather === "gewitter" ? "#8A93A0" : "#D9DEE5";
  if (weather === "regen" || weather === "gewitter") {
    for (const k of [-1, 0, 1]) {
      const x = cx + k * r * 0.4;
      c.line([[x, cy + r * 0.35], [x - r * 0.15, cy + r * 0.8]], { fill: "#7DBBE2", width: Math.max(1, r * 0.12), cap: "round" });
    }
  }
  if (weather === "gewitter") {
    c.polygon([[cx + r * 0.05, cy + r * 0.1], [cx - r * 0.25, cy + r * 0.55], [cx, cy + r * 0.55], [cx - r * 0.15, cy + r * 0.95],
      [cx + r * 0.3, cy + r * 0.4], [cx + r * 0.05, cy + r * 0.4]], { fill: "#FFD84D" });
  }
  if (weather === "schnee") {
    for (const k of [-1, 0, 1]) {
      const x = cx + k * r * 0.42, y = cy + r * (k ? 0.6 : 0.8);
      c.oval(x - r * 0.1, y - r * 0.1, x + r * 0.1, y + r * 0.1, { fill: "white" });
    }
  }
  for (const [ox, oy, rr] of [[-0.35, 0.05, 0.32], [0.05, -0.15, 0.42], [0.42, 0.05, 0.3]]) {
    c.oval(cx + (ox - rr) * r, cy + (oy - rr) * r, cx + (ox + rr) * r, cy + (oy + rr) * r, { fill: cloud });
  }
  c.rect(cx - 0.35 * r, cy - 0.05 * r, cx + 0.42 * r, cy + 0.35 * r, cloud);
}

/** Knopf oben rechts im Fenster: zeigt das Wetter; antippen (oder Taste G) wechselt es. */
function drawWeatherButton(ride, c, app, x2, y) {
  const s = app.s, f = app.font(17, "bold");
  const text = "G  " + (WEATHER_NAMES[ride.weather] || "Wetter");
  const x1 = x2 - (f.measure(text) + 74 * s);
  c.roundRect(x1, y, x2, y + 44 * s, 22 * s, { fill: "#1E2A38", outline: "#3E4C5E", width: Math.max(1, 2 * s) });
  drawWeatherIcon(c, x1 + 30 * s, y + 21 * s, 20 * s, ride.weather);
  c.text(x1 + 58 * s, y + 22 * s, text, f, LED, "w");
  app.hit(x1, y, x2, y + 44 * s, () => ride.changeWeather());
}

/** Ab und zu ein Blitz am Himmel (kurz, zackig). */
function drawLightning(c, s, x1, y1, x2, hy, t) {
  const period = 5.3, k = Math.floor(t / period), dt = t - k * period;
  if (rnd(k, 320) > 0.75 || !(dt >= 0 && dt < 0.32) || (dt > 0.1 && dt < 0.16)) return;   // flackert kurz
  const W = x2 - x1;
  let x = x1 + W * (0.15 + 0.7 * rnd(k, 321)), y = y1;
  const pts = [[x, y]];
  for (let j = 1; j <= 7; j++) {
    y = y1 + (hy - y1) * 0.95 * j / 7;
    x += (rnd(k * 10 + j, 322) - 0.5) * W * 0.07;
    pts.push([x, y]);
  }
  c.line(pts, { fill: "#FFF3A8", width: Math.max(3, 9 * s), cap: "round", join: "round" });
  c.line(pts, { fill: "white", width: Math.max(1, 3 * s), cap: "round", join: "round" });
}

/** Silvester: Raketen steigen auf und zerplatzen in bunte Sterne. */
function drawFireworks(c, s, x1, y1, x2, hy, t) {
  const W = x2 - x1, slot = 0.55, cur = Math.floor(t / slot), rise = 0.7;
  for (let j = cur - 5; j <= cur; j++) {
    if (rnd(j, 330) > 0.7) continue;
    const age = t - (j * slot + rnd(j, 331) * 0.4);
    const bx = x1 + W * (0.1 + 0.8 * rnd(j, 332)), by = y1 + (hy - y1) * (0.2 + 0.3 * rnd(j, 333));
    const color = FIREWORK_COLORS[Math.floor(rnd(j, 334) * FIREWORK_COLORS.length)];
    if (age >= 0 && age < rise) {                                       // Rakete mit Funkenschweif
      const f = age / rise, ry = hy + (by - hy) * (1 - (1 - f) ** 2);
      c.line([[bx, ry], [bx, ry + 22 * s]], { fill: "#FFD27A", width: Math.max(1, 2 * s) });
      c.oval(bx - 2.5 * s, ry - 2.5 * s, bx + 2.5 * s, ry + 2.5 * s, { fill: "white" });
    } else if (age >= rise && age < rise + 1.8) {                       // Explosion: Sterne fliegen auseinander und sinken
      const a = age - rise, fade = a / 1.8;
      const R = (hy - y1) * (0.2 + 0.14 * rnd(j, 335)) * (1 - Math.exp(-3.5 * a));
      const col = mix(color, "#1C2650", fade ** 1.5), n = 26, size = Math.max(1, (3.6 - 2.4 * fade) * s);
      const drop = (hy - y1) * 0.12 * a * a;
      for (let q = 0; q < n; q++) {
        const ang = 2 * Math.PI * q / n + rnd(j, 336);
        const px = bx + Math.cos(ang) * R, py = by + Math.sin(ang) * R + drop;
        c.oval(px - size, py - size, px + size, py + size, { fill: col });
        if (a < 0.6) c.line([[px, py], [bx + Math.cos(ang) * R * 0.75, by + Math.sin(ang) * R * 0.75 + drop]], { fill: col, width: Math.max(1, 1.2 * s) });
      }
    }
  }
}

/** 20.–27.12.: Ab und zu fliegt der Weihnachtsmann mit seinem Rentierschlitten über den Himmel. */
function drawSleighFlight(c, s, x1, y1, x2, hy, tNow) {
  const period = 24, dur = 8, k = Math.floor(tNow / period), t = tNow - k * period - 2;
  if (rnd(k, 340) > 0.8 || !(t >= 0 && t < dur)) return;
  const W = x2 - x1, d = rnd(k, 341) < 0.5 ? 1 : -1, m = 0.75 * s, span = 330 * m, f = t / dur;
  const x = (d > 0 ? x1 - span : x2 + span) + d * (W + 2 * span) * f;
  const y = y1 + (hy - y1) * (0.22 + 0.25 * rnd(k, 342)) + 14 * s * Math.sin(t * 2.2) - (hy - y1) * 0.12 * f;
  const gallop = t * 9;
  for (let q = 0; q < 14; q++) {                                        // Sternenstaub hinter dem Schlitten
    const tx = x - d * (40 + q * 16) * m, ty = y + 10 * m + Math.sin(q * 1.7 + t * 4) * 6 * m, r = (2.6 - q * 0.15) * m;
    if (r > 0.3) c.oval(tx - r, ty - r, tx + r, ty + r, { fill: q % 2 ? "#FFE27A" : "white" });
  }
  const deer = [[70, 0], [140, -6], [210, -12], [280, -18]];             // Rudolph mit roter Nase vorne
  const sx = x + d * 30 * m;
  deer.forEach(([ox, oy], n) => {
    const rx = x + d * ox * m, ry = y + oy * m + 4 * m * Math.sin(gallop + n);
    c.line([[sx, y - 4 * m], [rx - d * 10 * m, ry]], { fill: "#7A4A1E", width: Math.max(1, 1.2 * s) });   // Zügel
    drawReindeer(c, rx, ry, d, m, gallop + n * 0.8, n === deer.length - 1);
  });
  drawSleigh(c, x, y, d, m);
}

function drawReindeer(c, x, y, d, m, phase, rudolph) {
  const body = "#8B5A2B";
  [-9, -5, 6, 10].forEach((off, j) => {                                 // Beine im Galopp
    const sw = Math.sin(phase + j * 1.6) * 7 * m;
    c.line([[x + d * off * m, y + 4 * m], [x + d * off * m + d * sw, y + 15 * m]], { fill: "#5E3A17", width: Math.max(1, 2.2 * m) });
  });
  c.oval(x - 14 * m, y - 6 * m, x + 14 * m, y + 7 * m, { fill: body });
  const hx = x + d * 16 * m, hy = y - 9 * m;
  c.line([[x + d * 10 * m, y - 2 * m], [hx, hy]], { fill: body, width: Math.max(1, 6 * m) });   // Hals
  c.oval(hx - 6 * m, hy - 5 * m, hx + 6 * m, hy + 4 * m, { fill: body });
  for (const a of [-1, 1]) {                                            // Geweih
    const bx = hx - d * 2 * m + a * 2 * m;
    c.line([[bx, hy - 4 * m], [bx - d * 4 * m, hy - 14 * m]], { fill: "#C9A26B", width: Math.max(1, 1.6 * m) });
    c.line([[bx - d * 2 * m, hy - 9 * m], [bx + d * 3 * m, hy - 13 * m]], { fill: "#C9A26B", width: Math.max(1, 1.4 * m) });
  }
  const nx = hx + d * 6 * m;
  if (rudolph) c.oval(nx - 3.5 * m, hy - 2 * m, nx + 3.5 * m, hy + 5 * m, { fill: "#FF2A2A", outline: "#FFB0B0" });
  else c.oval(nx - 2 * m, hy, nx + 2 * m, hy + 3 * m, { fill: "#2A1A0A" });
}

function drawSleigh(c, x, y, d, m) {
  c.line([[x - d * 34 * m, y + 16 * m], [x + d * 30 * m, y + 16 * m], [x + d * 38 * m, y + 8 * m]],   // Kufen
    { fill: "#E8B830", width: Math.max(1, 3 * m), cap: "round" });
  // Sack mit Geschenken, Weihnachtsmann, Schlitten
  c.oval(x - d * 34 * m - 13 * m, y - 22 * m, x - d * 34 * m + 13 * m, y + 2 * m, { fill: "#8A5A2E" });
  c.rect(x - d * 30 * m - 4 * m, y - 26 * m, x - d * 30 * m + 6 * m, y - 18 * m, "#3BAA5C");
  c.oval(x - d * 6 * m - 9 * m, y - 24 * m, x - d * 6 * m + 9 * m, y - 2 * m, { fill: "#D62828" });
  const hx = x - d * 4 * m, hy = y - 30 * m;
  c.oval(hx - 6 * m, hy - 6 * m, hx + 6 * m, hy + 6 * m, { fill: "#F6CBA8" });
  c.oval(hx - 6 * m + d * 2 * m, hy, hx + 6 * m + d * 2 * m, hy + 9 * m, { fill: "white" });
  c.polygon([[hx - 7 * m, hy - 3 * m], [hx + 7 * m, hy - 3 * m], [hx - d * 9 * m, hy - 15 * m]], { fill: "#D62828" });
  c.oval(hx - d * 9 * m - 3 * m, hy - 18 * m, hx - d * 9 * m + 3 * m, hy - 12 * m, { fill: "white" });
  c.polygon([[x - d * 30 * m, y - 8 * m], [x + d * 24 * m, y - 8 * m], [x + d * 32 * m, y - 18 * m],
    [x + d * 28 * m, y + 12 * m], [x - d * 26 * m, y + 12 * m]], { fill: "#B3121F" });
  c.line([[x - d * 28 * m, y - 2 * m], [x + d * 26 * m, y - 2 * m]], { fill: "#E8B830", width: Math.max(1, 2 * m) });
}


function drawCockpit(ride, c, w, h) {
  const app = ride.app, s = app.s, st = app.data.stations;
  const line = ride.line, kind = ride.kind, stops = ride.stops;
  const last = ride.index === stops.length - 1;
  const frame = "#2B2F36", accent = readable(line.color);

  const topH = 112 * s, dashTop = h * 0.6, pillar = 30 * s;
  const wx1 = pillar, wy1 = topH, wx2 = w - pillar, wy2 = dashTop + 30 * s;
  if (ride.washing) drawWash(ride, c, app, wx1, wy1, wx2, wy2, ride.washTime);
  else {
    drawScene(ride, c, app, wx1, wy1, wx2, wy2);
    drawWeather(ride, c, app, wx1, wy1, wx2, wy2);
    if (kind === "faehre" && !ride.depot) drawSeaBadge(c, app, wx1 + 30 * s, wy1 + 26 * s, ride.sea());
  }

  // Fensterrahmen (deckt alles ab, was über das Fenster hinausragt)
  c.rect(0, 0, w, wy1, frame);
  c.rect(0, 0, wx1, h, frame);
  c.rect(wx2, 0, w, h, frame);
  c.roundRect(wx1 - 10 * s, wy1 - 10 * s, wx2 + 10 * s, wy2 + 10 * s, 30 * s, { outline: frame, width: 22 * s });
  c.rect(0, topH - 8 * s, w, topH - 2 * s, accent);
  // Scheibenwischer (beim Trocknen in der Waschanlage bewegt er sich, bei Regen und Schnee wischt er hin und her)
  if (!(ride.washing && washPhase(ride.washTime) === "Trocknen")) {
    const bx = wx1 + (wx2 - wx1) * 0.32, by = wy2 - 6 * s;
    const length = Math.hypot((wx2 - wx1) * 0.2, 64 * s), rest = Math.atan2(-64 * s, -(wx2 - wx1) * 0.2);
    let ang = rest;
    if (PRECIPITATION.includes(ride.weather) && outdoors(ride)) ang = rest + 1.9 * (0.5 - 0.5 * Math.cos(now() * (ride.weather === "gewitter" ? 3.2 : 2.2)));
    c.line([[bx, by], [bx + length * Math.cos(ang), by + length * Math.sin(ang)]], { fill: "#1B1E23", width: Math.max(2, 5 * s), cap: "round" });
  }

  // --- Zielanzeige an der Decke ---
  const dx1 = 220 * s, dx2 = w - 220 * s, dy1 = 12 * s, dy2 = topH - 20 * s;
  c.roundRect(dx1, dy1, dx2, dy2, 10 * s, { fill: "#0B0B0B", outline: "#45494F", width: 3 * s });
  const bw = drawBadge(c, dx1 + 16 * s, (dy1 + dy2) / 2, line.name, line.color, kind, 46 * s, app.font(24, "bold"));
  const ledBig = app.font(26, "bold"), ledSmall = app.font(19, "bold");
  const tx = dx1 + 16 * s + bw + 18 * s, tw = dx2 - tx - 14 * s;
  const dest = ride.ring ? "Ringfahrt ↻" : st[stops[stops.length - 1]];
  c.text(tx, dy1 + 24 * s, fitText(ledBig, dest, tw), ledBig, LED, "w");
  const [text, until] = ride.message;
  const [depotName, depotKey] = depotInfo(kind);
  let second;
  if (ride.washing) second = washPhase(ride.washTime);
  else if (text && now() < until) second = text;
  else if (ride.depot) second = `${depotName} – Pause. Zurück: Taste ${depotKey} · Waschen: W`;
  else if (ride.rtNext()) {
    const [nxt, secs] = ride.rtNext();
    second = `Nächster Halt: ${st[stops[nxt]]} · noch ${clockText(secs)}`;
  }
  else if (last) second = ride.ring ? "Einmal rund um die Stadt!" : "Endstation – bitte alle aussteigen";
  else {
    second = "Nächster Halt: " + st[stops[ride.index + 1]];
    const minutes = ride.travelTime(ride.index);
    if (minutes !== null) second += " · " + minutesText(minutes);
  }
  c.text(tx, dy2 - 20 * s, fitText(ledSmall, second, tw), ledSmall, "#FFD27A", "w");

  // Kleine Knöpfe oben: Zurück und Ansicht wechseln
  const smallButton = (x1, label, cb) => {
    const bw2 = 180 * s, bh2 = 50 * s, by = (topH - 8 * s - bh2) / 2;
    c.roundRect(x1, by, x1 + bw2, by + bh2, 25 * s, { fill: "#454A53" });
    c.text(x1 + bw2 / 2, by + bh2 / 2, label, app.font(18, "bold"), "white");
    app.hit(x1, by, x1 + bw2, by + bh2, cb);
  };
  smallButton(20 * s, "◀  Zurück", () => ride.back());
  smallButton(w - 200 * s, "F  Normale Ansicht", () => ride.toggleCockpit());

  // --- Armaturenbrett ---
  c.polygon([[0, dashTop + 40 * s], [w * 0.12, dashTop], [w * 0.88, dashTop], [w, dashTop + 40 * s], [w, h], [0, h]], { fill: "#3A3F48" });
  c.line([[w * 0.12, dashTop], [w * 0.88, dashTop]], { fill: accent, width: Math.max(2, 4 * s) });
  const pad = 22 * s, py1 = dashTop + 28 * s, py2 = h - 18 * s, ph = py2 - py1;
  const innerW = w - 2 * pad, gap = 18 * s;
  const mapW = innerW * 0.25, gaugeW = innerW * 0.14, listW = innerW * 0.25;
  const btnW = innerW - mapW - gaugeW - listW - 3 * gap;
  let x = pad;

  // Bildschirm mit Netzplan
  c.roundRect(x, py1, x + mapW, py2, 14 * s, { fill: "#15181C", outline: "#8B9099", width: 2 * s });
  const coords = app.data.coords || {};
  const path = stops.filter(k => coords[k]).map(k => coords[k]);
  app.networkMap(kind).draw(c, x + 8 * s, py1 + 8 * s, x + mapW - 8 * s, py2 - 8 * s, s, line.name, path, ride.pos,
    MODE[kind][1], app.font(11, "bold"));
  x += mapW + gap;

  // Tacho
  const radius = Math.min(gaugeW / 2 - 10 * s, ph / 2 - 10 * s);
  drawGauge(app, c, x + gaugeW / 2, py1 + ph / 2 + 4 * s, radius, ride.speed * VMAX[kind], VMAX[kind]);
  x += gaugeW + gap;

  // Stationsanzeige
  c.roundRect(x, py1, x + listW, py2, 14 * s, { fill: "#0B0B0B", outline: "#8B9099", width: 2 * s });
  c.text(x + 14 * s, py1 + 18 * s, "STATIONEN", app.font(12, "bold"), LED, "w");
  c.text(x + listW - 14 * s, py1 + 18 * s, `${ride.index + 1} / ${stops.length}`, app.font(12, "bold"), LED, "e");
  const rowH = (ph - 40 * s) / 5;
  let ry = py1 + 34 * s;
  const mini = app.font(11, "bold");
  if (ride.depot) {
    c.text(x + listW / 2, py1 + ph * 0.4, depotName.toUpperCase(), app.font(22, "bold"), LED);
    c.text(x + listW / 2, py1 + ph * 0.6, `Pause · Taste ${depotKey}: zurück`, app.font(14, "bold"), "#FFD27A");
    if (!ride.washing) {
      // Knopf für die Waschanlage (auch zum Antippen)
      const bw2 = Math.min(listW - 30 * s, 190 * s), bh2 = 34 * s;
      const bx1 = x + (listW - bw2) / 2, by1 = py1 + ph * 0.72;
      c.roundRect(bx1, by1, bx1 + bw2, by1 + bh2, bh2 / 2, { fill: "#2B7BB9" });
      c.text(bx1 + bw2 / 2, by1 + bh2 / 2, "W  Waschanlage", app.font(14, "bold"), "white");
      app.hit(bx1, by1, bx1 + bw2, by1 + bh2, () => ride.wash());
    }
  }
  for (let i = ride.index - 1; i < ride.index + 4; i++) {
    if (ride.depot || i < 0 || i >= stops.length) continue;
    const cur = i === ride.index;
    const font = app.font(cur ? 17 : 14, cur ? "bold" : "normal");
    const cy = ry + rowH / 2;
    if (cur) c.roundRect(x + 6 * s, ry + 2 * s, x + listW - 6 * s, ry + rowH - 2 * s, 8 * s, { fill: "#3A2A0A" });
    const fill = cur ? "#FFD27A" : (i < ride.index ? "#6E6A60" : "#E8E2D0");
    let bx = x + listW - 10 * s;
    const shown = [];
    for (const o of ride.transferOptions(i).slice(0, 3)) {
      const ww = Math.max(22 * 1.6 * s, mini.measure(o.name) + 22 * 0.6 * s);
      if (bx - ww < x + listW * 0.55) break;
      bx -= ww + 4 * s;
      shown.push([bx, o]);
    }
    const name = fitText(font, (cur ? "▶ " : "   ") + st[stops[i]], (shown.length ? bx : x + listW - 10 * s) - (x + 12 * s) - 6 * s);
    c.text(x + 12 * s, cy, name, font, fill, "w");
    for (const [bx2, o] of shown) drawBadge(c, bx2 + 4 * s, cy, o.name, o.color, o.kind, 22 * s, mini);
    app.hit(x, ry, x + listW, ry + rowH, () => ride.goTo(i));
    ry += rowH;
  }
  x += listW + gap;

  // Knöpfe
  const canChange = (ride.transferOptions().length > 0 || !!(app.journey && app.journey.state(ride)[0] === "umsteigen")) && !ride.depot;
  const buttons = [
    ["▲", "Zurück", () => ride.prev(), (ride.index > 0 || ride.ring) && !ride.depot, "#F7D117"],
    ["▼", "Weiter", () => ride.next(), !last || ride.ring, "#F7D117"],
    ["U", "Umsteigen", () => ride.change(), canChange, "#2F9E5B"],
    ["Türen", "Türen", () => ride.doors(), true, "#E8483B"],
    ["V", "Ansage", () => ride.announce(), true, "#3D8BD4"],
    ["⇄", "Richtung", () => ride.switchDirection(), !ride.depot, "#E8E8E8"],
    [depotKey, depotName, () => ride.toggleDepot(), ride.depot || ride.atTerminus(), "#8E6BBF"],
    ["Ö", "Türen auf", () => ride.toggleOpen(), !ride.depot && !ride.washing, "#2BA59B"],
  ];
  const cellW = btnW / 4, cellH = ph / 2;
  const r = Math.max(14 * s, Math.min(cellW * 0.3, cellH * 0.3));
  buttons.forEach(([sym, label, cb, enabled, color], n) => {
    const glow = (sym === "U" && canChange) || (sym === depotKey && (ride.depot || last) && enabled);
    roundButton(app, c, x + cellW * (n % 4 + 0.5), py1 + cellH * Math.floor(n / 4) + cellH * 0.42, r, color, sym, label,
      enabled, cb, glow);
  });
  if (app.journey) drawRouteBar(app, c, wx1 + 12 * s, topH + 8 * s, wx2 - 12 * s, topH + 64 * s, ride);   // geplante Fahrt oben im Fenster
  if (!ride.washing) drawWeatherButton(ride, c, app, wx2 - 18 * s, topH + (app.journey ? 76 : 18) * s);
}

/** In die Linie opt (aus Transfers.options) einsteigen, an der passenden Haltestelle. */
function board(app, opt, message) {
  const linesScreen = new LinesScreen(app, opt.kind, opt.index);
  if (opt.kind === "schiff") {
    const cruise = new CruiseScreen(app, opt.index, opt.direction, linesScreen, opt.stop);
    cruise.say(message, 2.5);
    app.sound.stop();
    app.show(cruise);
    app.animate();
    return;
  }
  if (opt.kind === "flug") {
    const flight = new FlightScreen(app, opt.index, opt.direction, linesScreen);
    flight.say(message, 2.5);
    app.sound.stop();
    app.show(flight);
    app.animate();
    return;
  }
  const ride = new RideScreen(app, opt.kind, opt.index, linesScreen);
  ride.direction = opt.direction;
  ride.index = opt.stop;
  ride.pos = opt.stop;
  ride.say(message, 2.5);
  app.sound.stop();
  app.show(ride);
  app.animate();
}

/** Großer Kasten über dem ganzen Fenster; Klick daneben = abbrechen. Gibt die Ecken zurück. */
function dialogCard(app, c, w, h, cancel) {
  const s = app.s;
  c.rect(0, 0, w, h, "#2B3440");
  app.hit(0, 0, w, h, cancel);
  const x1 = 40 * s, y1 = 40 * s, x2 = w - 40 * s, y2 = h - 40 * s;
  c.roundRect(x1, y1, x2, y2, 30 * s, { fill: BG });
  app.hit(x1, y1, x2, y2, () => {});   // Klick auf den Kasten selbst schließt nicht
  return [x1, y1, x2, y2];
}

function bigButton(app, c, cx, cy, text, selected, callback, color = "#2B6CB0", width = 260) {
  const s = app.s;
  const bw = width * s, bh = 60 * s, x1 = cx - bw / 2, y1 = cy - bh / 2;
  c.roundRect(x1, y1, x1 + bw, y1 + bh, 30 * s, { fill: selected ? color : "white", outline: color, width: (selected ? 5 : 2) * s });
  c.text(cx, cy, text, app.font(20, "bold"), selected ? "white" : TEXT);
  app.hit(x1, y1, x1 + bw, y1 + bh, callback);
  return [x1, y1, x1 + bw, y1 + bh];
}

/** Auswahl der Linie beim Umsteigen (und beim Start am Startbahnhof). */
class ChangeScreen extends Screen {
  constructor(app, title, options, back, message = "Umgestiegen in {}!") {
    super(app);
    this.title = title;
    this.options = options;
    this.back = back;
    this.message = message;
    this.pick = 0;
    this.cols = 1;
    this.tiles = [];
    this.firstRow = 0;        // oberste sichtbare Reihe
    this.followPick = true;   // nach Tastendruck die Auswahl sichtbar halten
    this.rowStep = 1;
    this.dragAcc = 0;
  }

  draw(c, w, h) {
    const app = this.app, s = app.s;
    const st = app.data.stations;
    const [x1, y1, x2, y2] = dialogCard(app, c, w, h, this.back);
    const titleFont = app.font(34, "bold");
    c.text(w / 2, y1 + 50 * s, fitText(titleFont, this.title, x2 - x1 - 60 * s), titleFont, TEXT);
    c.text(w / 2, y1 + 92 * s, "Wähle mit den Pfeiltasten und drücke Enter", app.font(18), MUTED);
    const by = bigButton(app, c, w / 2, y2 - 54 * s, "✕  Doch nicht", false, this.back)[1];

    // Kacheln mit Verkehrsmittel, Linienschild und Ziel
    const tileW = 230 * s, tileH = 150 * s, gap = 18 * s;
    const areaX1 = x1 + 30 * s, areaX2 = x2 - 30 * s;
    const areaY1 = y1 + 140 * s, areaY2 = by - 20 * s;
    const cols = this.cols = Math.max(1, Math.floor((areaX2 - areaX1 + gap) / (tileW + gap)));
    const rowsVisible = Math.max(1, Math.floor((areaY2 - areaY1 + gap) / (tileH + gap)));
    const totalRows = Math.ceil(this.options.length / cols);
    const pickRow = Math.floor(this.pick / cols);
    if (this.followPick) {
      if (pickRow < this.firstRow) this.firstRow = pickRow;
      if (pickRow >= this.firstRow + rowsVisible) this.firstRow = pickRow - rowsVisible + 1;
      this.followPick = false;
    }
    this.firstRow = Math.max(0, Math.min(this.firstRow, totalRows - rowsVisible));
    const firstRow = this.firstRow;
    this.rowStep = tileH + gap;
    const usedCols = Math.min(cols, this.options.length);
    const left = (x1 + x2) / 2 - (usedCols * tileW + (usedCols - 1) * gap) / 2;

    const badgeFont = app.font(30, "bold"), destFont = app.font(16, "bold"), smallFont = app.font(14);
    this.tiles = [];
    this.options.forEach((opt, n) => {
      const row = Math.floor(n / cols), col = n % cols;
      if (row < firstRow || row >= firstRow + rowsVisible) return;
      const tx = left + col * (tileW + gap);
      const ty = areaY1 + (row - firstRow) * (tileH + gap);
      const sel = n === this.pick;
      c.roundRect(tx + 4 * s, ty + 6 * s, tx + tileW + 4 * s, ty + tileH + 6 * s, 20 * s, { fill: SHADOW });
      c.roundRect(tx, ty, tx + tileW, ty + tileH, 20 * s,
        { fill: sel ? HIGHLIGHT : CARD, outline: sel ? MODE[opt.kind][2] : "#EEE6D2", width: sel ? 7 * s : 2 * s });
      drawModeSign(c, app, opt.kind, tx + 30 * s, ty + 30 * s, 32 * s);
      const bwid = Math.max(56 * 1.6 * s, badgeFont.measure(opt.name) + 56 * 0.6 * s);
      drawBadge(c, tx + tileW / 2 - bwid / 2, ty + 66 * s, opt.name, opt.color, opt.kind, 56 * s, badgeFont);
      const stops = app.data.lines[opt.kind][opt.index].directions[opt.direction];
      const dest = stops[0] === stops[stops.length - 1] ? "Ringfahrt ↻" : "nach " + st[stops[stops.length - 1]];
      c.text(tx + tileW / 2, ty + 118 * s, fitText(destFont, dest, tileW - 20 * s), destFont, TEXT);
      this.tiles.push([n, tx, ty, tx + tileW, ty + tileH]);
      app.hit(tx, ty, tx + tileW, ty + tileH, () => this.choose(n));
    });
    if (firstRow > 0) c.text(w / 2, areaY1 - 12 * s, "▲ mehr", smallFont, MUTED);
    if (firstRow + rowsVisible < totalRows) c.text(w / 2, areaY2 + 4 * s, "▼ mehr", smallFont, MUTED);
  }

  choose(n) {
    const opt = this.options[n];
    board(this.app, opt, this.message.replace("{}", opt.name));
  }

  key(k, char) {
    const n = this.options.length, cols = this.cols;
    if (k === "Right") this.pick = Math.min(n - 1, this.pick + 1);
    else if (k === "Left") this.pick = Math.max(0, this.pick - 1);
    else if (k === "Down") this.pick = Math.min(n - 1, this.pick + cols);
    else if (k === "Up") this.pick = Math.max(0, this.pick - cols);
    else if (KEYS_OK.has(k)) return this.choose(this.pick);
    else if (KEYS_BACK.has(k) || (char || "").toLowerCase() === "u") return this.back();
    this.followPick = true;
    this.app.redraw();
  }

  /** Wischen blättert reihenweise durch die Kacheln. */
  drag(dy) {
    this.dragAcc += dy;
    let changed = false;
    while (this.dragAcc <= -this.rowStep * 0.6) { this.dragAcc += this.rowStep; this.firstRow++; changed = true; }
    while (this.dragAcc >= this.rowStep * 0.6) { this.dragAcc -= this.rowStep; this.firstRow--; changed = true; }
    if (changed) this.app.redraw();
  }

  dragEnd() {
    this.dragAcc = 0;
  }

  motion(x, y) {
    for (const [n, x1, y1, x2, y2] of this.tiles) {
      if (x1 <= x && x <= x2 && y1 <= y && y <= y2 && n !== this.pick) {
        this.pick = n;
        this.app.redraw();
      }
    }
  }
}

/** Rückfrage für Eltern. „Abbrechen“ ist vorausgewählt, damit Kinder nichts aus Versehen ändern. */
class ConfirmScreen extends Screen {
  constructor(app, title, lines, yesText, onYes, onNo) {
    super(app);
    Object.assign(this, { title, lines, yesText, onYes, onNo });
    this.yes = false;
  }

  draw(c, w, h) {
    const app = this.app, s = app.s;
    const [x1, y1, x2, y2] = dialogCard(app, c, w, h, this.onNo);
    const cx = w / 2;
    let y = y1 + 70 * s;
    c.text(cx, y, this.title, app.font(32, "bold"), TEXT);
    y += 70 * s;
    const font = app.font(22);
    for (const text of this.lines) {
      for (const ln of wrapText(font, text, x2 - x1 - 100 * s, 3)) {
        c.text(cx, y, ln, font, TEXT);
        y += font.linespace();
      }
      y += 14 * s;
    }
    const by = Math.min(y + 90 * s, y2 - 110 * s);
    bigButton(app, c, cx - 160 * s, by, "Abbrechen", !this.yes, this.onNo, "#6B7280");
    bigButton(app, c, cx + 160 * s, by, this.yesText, this.yes, this.onYes, "#2F855A");
    c.text(cx, by + 60 * s, "← → wählen, Enter bestätigen, Esc bricht ab", app.font(15), MUTED);
  }

  key(k) {
    if (k === "Left" || k === "Right" || k === "Tab") {
      this.yes = !this.yes;
      this.app.redraw();
    } else if (k === "Return") {
      (this.yes ? this.onYes : this.onNo)();
    } else if (KEYS_BACK.has(k)) {
      this.onNo();
    }
  }
}

// --------------------------------------------------------------------------
// Anwendung
// --------------------------------------------------------------------------

// Browser-Tastennamen -> Namen wie im Tk-Original
const KEY_NAMES = {
  ArrowDown: "Down", ArrowUp: "Up", ArrowLeft: "Left", ArrowRight: "Right", Enter: "Return", " ": "space",
  Escape: "Escape", Backspace: "BackSpace", Home: "Home", End: "End", PageDown: "Next", PageUp: "Prior",
  Tab: "Tab", F1: "F1", F10: "F10",
};

// --------------------------------------------------------------------------
// Fliegen ab dem BER
// --------------------------------------------------------------------------

const TAKEOFF_T = 9.0;        // Sekunden vom Losrollen bis zur Reiseflughöhe
const LANDING_T = 10.0;       // Sekunden vom Sinkflug bis zum Stillstand
const TOUCHDOWN_T = 6.5;      // nach so vielen Sekunden setzt das Flugzeug auf
const FLY_V = 1.4;            // Tempo in der Luft (Fensterbreiten pro Sekunde)
const CRUISE_A = 1.9;         // Reiseflughöhe (in Bildhöhen)
const CLOUDS_A = [1.0, 1.6];  // Wolkendecke (in Bildhöhen)
const PLANE_X = 0.3;          // hier steht das Flugzeug im Bild (Anteil der Breite)
const SCENE_X = 0.64;         // hier steht das Wahrzeichen, wenn das Flugzeug am Boden ist
const FAR = 0.06;             // so langsam zieht der weit entfernte Hintergrund vorbei
const CAM_LIMIT = 0.36;       // höher steigt das Flugzeug im Bild nicht – dann sinkt stattdessen der Boden
const LANDING_X = FLY_V * TOUCHDOWN_T + FLY_V * (LANDING_T - TOUCHDOWN_T) / 2;
const SCENE_SCALE = 0.0042;   // Wahrzeichen: Bildhöhen pro Einheit
const PLANE_COLORS = ["#FFFFFF", "#1C6DD0"];

/** Flüge aus data.flights als Linien „BER → Ziel“ und zurück eintragen. */
function addFlights(data) {
  if (data.lines.flug) return;
  const flights = data.flights || { home: null, flights: [], land: [] };
  data.flights = flights;
  const stations = data.stations;
  let ber = Object.keys(stations).find(k => stations[k] === "Flughafen BER");
  if (!ber) { ber = "BER"; stations[ber] = "Flughafen BER"; }
  data.airport = ber;
  data.lines.flug = flights.flights.map(f => {
    const key = "AP:" + f.code;
    stations[key] = f.name;
    return { name: f.code, color: f.color, directions: [[ber, key], [key, ber]] };
  });
}

function smooth(u) {
  u = Math.max(0, Math.min(1, u));
  return u * u * (3 - 2 * u);
}

/** Farbe zwischen c1 (t = 0) und c2 (t = 1). */
function mix(c1, c2, t) {
  t = Math.max(0, Math.min(1, t));
  const a = [1, 3, 5].map(i => parseInt(c1.slice(i, i + 2), 16));
  const b = [1, 3, 5].map(i => parseInt(c2.slice(i, i + 2), 16));
  return "#" + a.map((x, i) => Math.round(x + (b[i] - x) * t).toString(16).padStart(2, "0")).join("").toUpperCase();
}

function takeoffX(t) {
  const tr = FLY_V / 0.32;
  return t < tr ? 0.16 * t * t : 0.16 * tr * tr + FLY_V * (t - tr);
}

const deg = r => r * 180 / Math.PI;

/** [Weg, Höhe, Neigung in Grad, Tempo] – Weg in Fensterbreiten, Höhe in Bildhöhen. */
const FLIGHT_WEATHER_TEXT = { klar: "", sonne: "In {name} scheint die Sonne.", regen: "In {name} regnet es.",
  gewitter: "In {name} gibt es ein Gewitter – es kann ein bisschen wackeln.",
  schnee: "In {name} schneit es.", regenbogen: "In {name} gibt es sogar einen Regenbogen." };
const FLIGHT_WEATHER_HERE = { klar: "", sonne: "Die Sonne scheint!", regen: "Es regnet – Regenschirm nicht vergessen!",
  gewitter: "Es gewittert!", schnee: "Es schneit!", regenbogen: "Schau mal, ein Regenbogen!" };

/** Wetter an einem Flughafen auslosen; in warmen Ländern schneit es nicht. */
function flightWeather(place, today) {
  const weather = WEATHERS[rollSea(weatherWeights(today.getMonth() + 1))];
  return weather === "schnee" && Math.abs(place.lat !== undefined ? place.lat : 52) < 35 ? "regen" : weather;
}

function flightState(phase, t) {
  if (phase === "takeoff") {
    const alt = u => (u < 4 ? 0 : CRUISE_A * smooth((u - 4) / 5));
    const x = takeoffX(t), a = alt(t), v = Math.min(FLY_V, 0.32 * t);
    let pitch = deg(Math.atan2((alt(t + 0.05) - a) / 0.05 * 0.6, Math.max(v, 0.1)));
    if (t >= 3.4 && t < 4.6) pitch = Math.max(pitch, 7 * Math.min(1, (t - 3.4) / 0.6));   // „Rotieren“
    return [x, a, Math.min(15, pitch), v];
  }
  if (phase === "cruise") return [takeoffX(TAKEOFF_T) + FLY_V * t, CRUISE_A + 0.015 * Math.sin(1.3 * t), 0, FLY_V];
  if (phase === "landing") {
    if (t < TOUCHDOWN_T) {
      const alt = u => CRUISE_A * (1 - smooth(u / TOUCHDOWN_T));
      const a = alt(t);
      let pitch = Math.max(-4, 0.5 * deg(Math.atan2((alt(t + 0.05) - a) / 0.05 * 0.6, FLY_V)));
      if (t > TOUCHDOWN_T - 0.9) pitch = Math.max(pitch, 3 * (t - TOUCHDOWN_T + 0.9) / 0.9);   // abfangen
      return [FLY_V * t, a, pitch, FLY_V];
    }
    const b = LANDING_T - TOUCHDOWN_T, d = Math.min(t, LANDING_T) - TOUCHDOWN_T;
    return [FLY_V * TOUCHDOWN_T + FLY_V * (d - d * d / (2 * b)), 0, Math.max(0, 3 * (1 - d / 0.6)), FLY_V * (1 - d / b)];
  }
  if (phase === "arrived") return [LANDING_X, 0, 0, 0];
  return [0, 0, 0, 0];
}

function hoursText(hours, spoken = false) {
  let h = Math.floor(hours), m = Math.round((hours - h) * 60 / 5) * 5;
  if (m === 60) { h += 1; m = 0; }
  const [uh, um] = spoken ? [h === 1 ? "Stunde" : "Stunden", "Minuten"] : ["Std.", "Min."];
  const parts = (h ? [`${h} ${uh}`] : []).concat(m || !h ? [`${m} ${um}`] : []);
  return parts.join(" ");
}

const rad = d => d * Math.PI / 180;

/** Punkte [Breite, Länge] auf dem kürzesten Weg über die Erdkugel. */
function greatCircle(a, b, n = 48) {
  const [la1, lo1, la2, lo2] = [a[0], a[1], b[0], b[1]].map(rad);
  const p1 = [Math.cos(la1) * Math.cos(lo1), Math.cos(la1) * Math.sin(lo1), Math.sin(la1)];
  const p2 = [Math.cos(la2) * Math.cos(lo2), Math.cos(la2) * Math.sin(lo2), Math.sin(la2)];
  const om = Math.acos(Math.max(-1, Math.min(1, p1[0] * p2[0] + p1[1] * p2[1] + p1[2] * p2[2])));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    let q = p1;
    if (om >= 1e-9) {
      const k1 = Math.sin((1 - f) * om) / Math.sin(om), k2 = Math.sin(f * om) / Math.sin(om);
      q = p1.map((x, j) => k1 * x + k2 * p2[j]);
    }
    out.push([deg(Math.atan2(q[2], Math.hypot(q[0], q[1]))), deg(Math.atan2(q[1], q[0]))]);
  }
  return out;
}

function earthKm(a, b) {
  const [la1, lo1, la2, lo2] = [a[0], a[1], b[0], b[1]].map(rad);
  const h = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Schneidet ein Vieleck auf ein Rechteck zu (Sutherland-Hodgman). */
function clipPolygon(pts, x1, y1, x2, y2) {
  const clip = (points, inside, cut) => {
    const out = [];
    points.forEach((p, i) => {
      const q = points[(i + points.length - 1) % points.length];
      if (inside(p)) {
        if (!inside(q)) out.push(cut(q, p));
        out.push(p);
      } else if (inside(q)) out.push(cut(q, p));
    });
    return out;
  };
  const atX = x => (q, p) => [x, q[1] + (p[1] - q[1]) * (x - q[0]) / (p[0] - q[0])];
  const atY = y => (q, p) => [q[0] + (p[0] - q[0]) * (y - q[1]) / (p[1] - q[1]), y];
  for (const [inside, cut] of [[p => p[0] >= x1, atX(x1)], [p => p[0] <= x2, atX(x2)],
    [p => p[1] >= y1, atY(y1)], [p => p[1] <= y2, atY(y2)]]) {
    pts = clip(pts, inside, cut);
    if (!pts.length) break;
  }
  return pts;
}

/** Flugzeug von oben (für Schilder und die Karte); angle im Uhrzeigersinn ab „nach oben“. */
function planeTopPoints(cx, cy, size, angle) {
  const half = [[0, -0.5], [0.05, -0.44], [0.055, -0.12], [0.46, 0.08], [0.46, 0.15], [0.055, 0.05], [0.045, 0.3],
    [0.17, 0.4], [0.17, 0.46], [0, 0.42]];
  const pts = half.concat(half.slice(1, -1).reverse().map(([x, y]) => [-x, y]));
  const ca = Math.cos(angle), sa = Math.sin(angle);
  return pts.map(([x, y]) => [cx + (x * ca - y * sa) * size, cy + (x * sa + y * ca) * size]);
}

/** Verkehrsflugzeug von der Seite, Nase rechts (flip: links); pitch > 0 = Nase hoch. */
function drawPlane(c, cx, cy, length, pitch = 0, flip = false, gear = true, colors = PLANE_COLORS) {
  const [body, accent] = colors;
  const a = rad(pitch), ca = Math.cos(a), sa = Math.sin(a), mx = flip ? -1 : 1;
  const T = pts => pts.map(([x, y]) => [cx + mx * (x * ca + y * sa) * length, cy + (-x * sa + y * ca) * length]);
  const poly = (pts, fill, outline) => c.polygon(T(pts), { fill, outline, width: Math.max(1, length / 160) });
  const lineW = Math.max(1, length / 70);
  if (gear) {
    for (const x of [0.37, -0.06]) c.line(T([[x, 0.05], [x, 0.1]]), { fill: "#5A6370", width: lineW });
    for (const x of [0.37, -0.075, -0.045]) poly(circlePoints(x, 0.105, 0.016, 10), "#2B2F36");
  }
  poly([[-0.36, -0.04], [-0.45, -0.21], [-0.5, -0.21], [-0.49, -0.03]], accent);                    // Seitenleitwerk
  poly([[-0.5, -0.045], [0.34, -0.055], [0.44, -0.045], [0.495, -0.015], [0.51, 0.01], [0.49, 0.035],
    [0.43, 0.055], [-0.28, 0.055], [-0.44, 0.025], [-0.51, -0.02]], body, "#9AA4AD");               // Rumpf
  poly([[-0.47, 0.004], [0.5, 0.004], [0.5, 0.016], [-0.45, 0.016]], accent);                       // Zierstreifen
  for (let i = 0; i < 20; i++) poly(circlePoints(-0.34 + i * 0.034, -0.018, 0.0085, 8), "#2B3A4A"); // Fenster
  poly([[0.43, -0.034], [0.468, -0.034], [0.492, -0.012], [0.44, -0.012]], "#2B3A4A");              // Cockpit
  poly([[0.35, -0.042], [0.38, -0.042], [0.38, 0.032], [0.35, 0.032]], body, "#9AA4AD");             // Tür
  poly([[-0.38, -0.005], [-0.49, -0.035], [-0.52, -0.03], [-0.44, 0.006]], darker(accent, 0.8));     // Höhenleitwerk
  poly([[0.1, 0.03], [-0.1, 0.075], [-0.16, 0.075], [0, 0.03]], "#B8C2CC");                         // Flügel
  poly(roundRectPoints(-0.04, 0.055, 0.11, 0.105, 0.02), "#D5DBE1", "#9AA4AD");                     // Triebwerk
  poly([[0.1, 0.06], [0.115, 0.06], [0.115, 0.1], [0.1, 0.1]], "#3A4450");
}

/** Wahrzeichen aus flights.json zeichnen: Ursprung (ox, oy) am Boden, k Pixel pro Einheit. */
function drawShapes(c, shapes, ox, oy, k, clamp = null) {
  const P = pts => { const out = []; for (let i = 0; i + 1 < pts.length; i += 2) out.push([ox + pts[i] * k, oy - pts[i + 1] * k]); return out; };
  for (const sh of shapes) {
    const [kind, fill] = sh;
    if (kind === "p") c.polygon(P(sh[2]), { fill });
    else if (kind === "r") {
      // clamp = [links, rechts] in Einheiten: breite Flächen (Wasser, Strand) enden dort
      const rx1 = clamp ? Math.max(sh[2], clamp[0]) : sh[2], rx2 = clamp ? Math.min(sh[4], clamp[1]) : sh[4];
      if (rx1 < rx2) c.rect(ox + rx1 * k, oy - sh[5] * k, ox + rx2 * k, oy - sh[3] * k, fill);
    }
    else if (kind === "o") {
      const [, , cx, cy, rx, ry] = sh;
      c.oval(ox + (cx - rx) * k, oy - (cy + ry) * k, ox + (cx + rx) * k, oy - (cy - ry) * k, { fill });
    } else if (kind === "l") c.line(P(sh[3]), { fill, width: Math.max(1, sh[2] * k), cap: "round", join: "round" });
  }
}

function drawCloud(c, x, y, r, top, bottom) {
  c.oval(x - r * 1.6, y - r * 0.55, x + r * 1.6, y + r * 0.55, { fill: bottom });
  c.oval(x - r * 1.1, y - r * 0.9, x + r * 0.3, y + r * 0.3, { fill: top });
  c.oval(x - r * 0.3, y - r * 1.15, x + r * 1.1, y + r * 0.25, { fill: top });
}

/** Ausschnitt der Weltkarte mit der Flugroute; zugeschnittene Landflächen werden gemerkt. */
class WorldMap {
  constructor(land) {
    this.land = land.map(r => { const out = []; for (let i = 0; i + 1 < r.length; i += 2) out.push([r[i], r[i + 1]]); return out; });
    this.key = null;
    this.polys = [];
  }

  frame(a, b, x1, y1, x2, y2) {
    const route = greatCircle(a, b);
    const lats = route.map(p => p[0]), lons = route.map(p => p[1]);
    const span = Math.max(Math.max(...lats) - Math.min(...lats), Math.max(...lons) - Math.min(...lons));
    const pad = Math.max(8, 0.2 * span);
    const la1 = Math.min(...lats) - pad, la2 = Math.max(...lats) + pad;
    const lo1 = Math.min(...lons) - pad, lo2 = Math.max(...lons) + pad;
    const cosM = Math.cos(rad((la1 + la2) / 2));
    const scale = Math.min((x2 - x1) / ((lo2 - lo1) * cosM), (y2 - y1) / (la2 - la1));
    const latC = (la1 + la2) / 2, lonC = (lo1 + lo2) / 2, cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
    return [route, (lat, lon) => [cx + (lon - lonC) * cosM * scale, cy - (lat - latC) * scale]];
  }

  draw(c, a, b, x1, y1, x2, y2, s, progress, labels, font) {
    const [route, proj] = this.frame(a, b, x1, y1, x2, y2);
    const key = [a, b, x1, y1, x2, y2].map(v => (Array.isArray(v) ? v.join(",") : Math.round(v))).join("|");
    if (key !== this.key) {
      this.polys = this.land.map(ring => clipPolygon(ring.map(([lon, lat]) => proj(lat, lon)), x1, y1, x2, y2))
        .filter(p => p.length >= 3);
      this.key = key;
    }
    c.rect(x1, y1, x2, y2, "#AFD7EE");
    for (const p of this.polys) c.polygon(p, { fill: "#F1E9D2", outline: "#D2C6A5", width: 1 });
    const pts = route.map(([lat, lon]) => proj(lat, lon));
    const n = pts.length - 1, done = progress * n;
    for (let i = 0; i < n; i++) {                      // Route: geflogen durchgezogen, sonst Punkte
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      if (i + 1 <= done) c.line([[ax, ay], [bx, by]], { fill: "#1C6DD0", width: Math.max(2, 3 * s), cap: "round" });
      else if (i % 2 === 0) c.oval(ax - 1.8 * s, ay - 1.8 * s, ax + 1.8 * s, ay + 1.8 * s, { fill: "#1C6DD0" });
    }
    [[pts[0], labels[0]], [pts[n], labels[1]]].forEach(([[x, y], label]) => {
      c.oval(x - 5 * s, y - 5 * s, x + 5 * s, y + 5 * s, { fill: "#E8483B", outline: "white", width: 2 * s });
      const tw = font.measure(label);
      const lx = Math.min(Math.max(x, x1 + tw / 2 + 4 * s), x2 - tw / 2 - 4 * s);
      const ly = y - 24 * s > y1 ? y - 16 * s : y + 16 * s;
      c.text(lx, ly, label, font, "#1E2A38");
    });
    const i = Math.min(n - 1, Math.floor(done)), f = done - i;
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const px = ax + (bx - ax) * f, py = ay + (by - ay) * f;
    const angle = Math.atan2(bx - ax, -(by - ay));
    c.polygon(planeTopPoints(px + 1.5 * s, py + 2 * s, 30 * s, angle), { fill: "#5E7A93" });
    c.polygon(planeTopPoints(px, py, 30 * s, angle), { fill: "white", outline: "#1C6DD0", width: Math.max(1, 1.5 * s) });
  }
}

const HANGAR_T = 2.8;          // Sekunden zum Hinein- bzw. Hinausrollen
// Erfundene Flugzeug-Waschanlage: Ende jedes Schritts in Sekunden
const PLANE_WASH = [[3.5, "Einschäumen"], [7.0, "Bürsten"], [9.5, "Abspülen"], [12.0, "Trocknen"], [14.0, "Blitzblank!"]];
const PLANE_WASH_T = PLANE_WASH[PLANE_WASH.length - 1][0];

/** [Schritt, Fortschritt 0…1] der Flugzeugwäsche nach t Sekunden. */
function planeWashPhase(t) {
  let start = 0;
  for (const [end, name] of PLANE_WASH) {
    if (t < end || end === PLANE_WASH_T) return [name, Math.min(1, Math.max(0, (t - start) / (end - start)))];
    start = end;
  }
}

/** Ein Flug vom BER zum Ziel (Richtung 0) oder zurück (Richtung 1): Boarding, Start, Reiseflug, Landung. */
class FlightScreen extends Screen {
  constructor(app, index, direction = 0, linesScreen = null) {
    super(app);
    this.kind = "flug";
    this.index = index;
    this.direction = direction;
    this.linesScreen = linesScreen;
    this.line = app.data.lines.flug[index];
    this.flight = app.data.flights.flights[index];
    this.home = app.data.flights.home;
    this.clean = false;      // nach dem Waschen glänzt das Flugzeug, nach dem nächsten Flug ist es wieder schmutzig
    this.weathers = {};      // Wetter je Flughafen (Taste G wechselt es)
    this.wxSaid = new Set(); // Wolken-Ansagen, die auf diesem Flug schon kamen
    this.startGate();
  }

  startGate() {
    this.phase = "gate";
    this.t0 = now();
    this.boost = 0;
    this.door = null;        // offene Flugzeugtür mit Fluggästen auf der Treppe (Taste Ö)
    this.hangar = null;      // im Hangar (Taste H), dort auch die Waschanlage (Taste W)
    this.wxSaid = new Set();
    for (const place of [this.origin, this.target]) {
      if (!(place.code in this.weathers)) this.weathers[place.code] = flightWeather(place, this.app.today);
    }
    this.message = [`Boarding nach ${this.target.name}! Drücke ▼ zum Abflug.`, now() + 4];
  }

  // --- Zustand ---
  get origin() { return this.direction === 0 ? this.home : this.flight; }
  get target() { return this.direction === 0 ? this.flight : this.home; }
  get t() { return now() - this.t0 + (this.phase === "cruise" ? this.boost : 0); }
  cruiseLen() { return Math.max(6, Math.min(18, 5 + 0.6 * this.flight.hours)); }

  /** Anteil der Strecke für die Karte (0 … 1). */
  progress() {
    const t = this.t;
    if (this.phase === "takeoff") return 0.05 * Math.min(1, t / TAKEOFF_T);
    if (this.phase === "cruise") return 0.05 + 0.9 * Math.min(1, t / this.cruiseLen());
    if (this.phase === "landing") return 0.95 + 0.05 * Math.min(1, t / LANDING_T);
    return this.phase === "arrived" ? 1 : 0;
  }

  /** Lange Flüge gehen durch die Nacht. */
  night() {
    if (this.phase !== "cruise" || this.flight.hours < 8) return 0;
    return 0.85 * Math.sin(Math.PI * Math.min(1, this.t / this.cruiseLen())) ** 2;
  }

  /** Steht das Flugzeug am BER (dann kann man in Bahn und Bus umsteigen)? */
  /** Wessen Wetter gerade zählt: am Start der Abflughafen, ab dem Reiseflug das Ziel. */
  wxPlace() { return this.phase === "gate" || this.phase === "takeoff" ? this.origin : this.target; }
  get weather() { return this.weathers[this.wxPlace().code] || "klar"; }

  /** Taste G: anderes Wetter am Flughafen (im Reiseflug: am Ziel). */
  changeWeather() {
    const place = this.wxPlace(), options = PHENOMENA.filter(w => w !== this.weather);
    this.weathers[place.code] = options[Math.floor(Math.random() * options.length)];
    this.say(`Wetter in ${place.name}: ${WEATHER_NAMES[this.weather]}${this.phase === "cruise" ? " – zu sehen bei der Landung" : ""}`, 2.5);
    this.app.redraw();
    this.app.animate();
  }

  /** Wie stark Regenwetter zu sehen ist: 1 unter den Wolken, 0 darüber. */
  lowWeather() {
    const A = flightState(this.phase, this.t)[1];
    return 1 - smooth((A - CLOUDS_A[0]) / (CLOUDS_A[1] - CLOUDS_A[0]));
  }

  atAirport() {
    return (this.phase === "gate" && this.direction === 0) || (this.phase === "arrived" && this.direction === 1);
  }

  say(text, seconds = 2.5) { this.message = [text, now() + seconds]; }

  setPhase(phase) {
    this.phase = phase;
    this.t0 = now();
    this.boost = 0;
  }

  // --- Aktionen ---
  /** ▼ / Leertaste: abfliegen; im Reiseflug schneller fliegen. */
  go() {
    const app = this.app;
    if (this.hangar) {
      this.say("Erst aus dem Hangar rollen: Taste H", 2);
    } else if (this.door) {
      this.say("Erst die Tür schließen: Taste Ö", 2);
    } else if (this.phase === "gate") {
      this.setPhase("takeoff");
      this.say("Startfreigabe! Volle Kraft voraus!", 3);
      app.sound.play("jet");
    } else if (this.phase === "cruise") {
      this.boost += 0.15 * this.cruiseLen();
      this.say("Schneller! Rückenwind!", 1.5);
    } else if (this.phase === "arrived") {
      this.say(this.direction === 0 ? "Rückflug? Drücke R." : "Umsteigen in Bahn und Bus? Drücke U.", 2.5);
    }
    app.animate();
  }

  /** Taste Ö: Flugzeugtür auf – Fluggäste steigen über die Treppe ein (am Start) bzw. aus (am Ziel). */
  toggleOpen() {
    const t = now();
    if (this.hangar) {
      this.say("Im Hangar steigt niemand ein.", 2);
    } else if (this.phase !== "gate" && this.phase !== "arrived") {
      this.say("In der Luft bleibt die Tür zu!", 2);
    } else if (this.door) {
      if (this.door.closing !== null) return;
      if (t < this.door.done) this.say("Moment – es steigen noch Leute ein und aus!", 2);
      else {
        this.door.closing = t;
        this.doors();
      }
    } else {
      const way = this.phase === "gate" ? "in" : "out";
      const rng = seededRandom(`${this.flight.code}-${this.direction}-${way}`);
      const people = Array.from({ length: 6 }, (_, k) => [randomLook(rng), 0.7 * k]);
      this.door = { t0: t, closing: null, way, people, done: t + 0.8 + 0.7 * 5 + 3.4 };
      this.say(way === "in" ? "Boarding! Die Fluggäste steigen ein." : "Aussteigen! Alle gehen von Bord.", 3);
    }
    this.app.animate();
  }

  // --- Hangar (Taste H) und Flugzeug-Waschanlage (Taste W) ---
  /** null, ["rein", 0…1], ["drin", null] oder ["raus", 0…1]. */
  hangarState() {
    const hg = this.hangar;
    if (!hg) return null;
    const t = now();
    if (hg.out !== null) return ["raus", Math.min(1, (t - hg.out) / HANGAR_T)];
    if (t - hg.t0 < HANGAR_T) return ["rein", (t - hg.t0) / HANGAR_T];
    return ["drin", null];
  }

  planeWashT() {
    const hg = this.hangar;
    return !hg || hg.wash === null ? null : now() - hg.wash;
  }

  /** Taste H: am Boden in den großen Hangar rollen – und wieder hinaus. */
  toggleHangar() {
    const app = this.app, t = now(), state = this.hangarState();
    if (this.phase !== "gate" && this.phase !== "arrived") this.say("In der Luft gibt es keinen Hangar!", 2);
    else if (this.door) this.say("Erst die Tür schließen: Taste Ö", 2);
    else if (!state) {
      this.hangar = { t0: t, out: null, wash: null, said: null };
      this.say("Ab in den Hangar!", 2.5);
      app.sound.play("jet");
    } else if (state[0] !== "drin") return;
    else if (this.planeWashT() !== null) this.say("Erst fertig waschen!", 2);
    else {
      this.hangar.out = t;
      this.say("Wir rollen hinaus.", 2.5);
      app.sound.play("jet");
    }
    app.animate();
  }

  /** Taste W: im Hangar durch die (erfundene) Flugzeug-Waschanlage. */
  washPlane() {
    const state = this.hangarState();
    if (!state || state[0] !== "drin") this.say("Gewaschen wird im Hangar – erst Taste H!", 2.5);
    else if (this.planeWashT() === null) {
      this.hangar.wash = now();
      this.app.sound.play("bus");
      this.say("Die Waschanlage startet!", 2);
    }
    this.app.animate();
  }

  /** Hangar von außen beim Hinein- und Hinausrollen; part: "hinten" (vor dem Flugzeug) oder "vorn". */
  drawHangarOutside(c, x1, gy, H, W, fullX2, slide, part) {
    const s = this.app.s;
    const hx = x1 + (0.62 + slide) * W, top = gy - 0.64 * H, doorTop = gy - 0.46 * H;
    const right = Math.max(fullX2, hx + 1.4 * W);
    if (part === "hinten") {
      const arc = Array.from({ length: 21 }, (_, k) => [hx + (right - hx) * k / 20, top - 0.08 * H * Math.sin(Math.PI * k / 20)]);
      c.polygon([[hx, gy]].concat(arc, [[right, gy]]), { fill: "#B9C1CA" });
      c.rect(hx + 0.05 * W, doorTop, right, gy, "#3A4048");
      for (let k = 0; k < 6; k++) {                                   // Lampen in der Halle
        const lx = hx + 0.15 * W + k * 0.18 * W;
        c.oval(lx - 6 * s, doorTop + 0.05 * H - 4 * s, lx + 6 * s, doorTop + 0.05 * H + 4 * s, { fill: "#FFE9A8" });
      }
      c.rect(hx + 0.05 * W, gy - 0.015 * H, right, gy, "#5A616B");
    } else {
      c.rect(hx, top, right, doorTop, "#C9D0D8");
      for (let k = 0; hx + k * 0.03 * W <= right; k++) {              // Wellblech
        const lx = hx + k * 0.03 * W;
        c.line([[lx, top], [lx, doorTop]], { fill: "#AFB8C2", width: Math.max(1, s) });
      }
      c.polygon([[hx, top], [hx + 0.05 * W, top], [hx + 0.05 * W, gy], [hx, gy]], { fill: "#C9D0D8", outline: "#AFB8C2" });
      c.rect(hx + 0.05 * W, doorTop - 3 * s, right, doorTop + 3 * s, "#F2B233");
      c.text(hx + 0.32 * W, (top + doorTop) / 2, "HANGAR", this.app.font(28, "bold"), "#1E2A38");
    }
  }

  /** Im Hangar: große Halle, das Flugzeug – und die Flugzeug-Waschanlage. */
  drawHangar(c, x1, y1, x2, y2, fullX2) {
    const app = this.app, s = app.s;
    const W = x2 - x1, H = y2 - y1, X = f => x1 + f * W, Y = f => y1 + f * H;
    const gy = Y(0.82), wt = this.planeWashT();
    const [phase, f] = wt !== null ? planeWashPhase(wt) : [null, 0];

    // Halle: Rückwand, Fensterband, Dachbinder, Lampen
    c.rect(x1, y1, fullX2, gy, "#D5DAE0");
    for (let k = 0; X(k * 0.06) < fullX2; k++) c.line([[X(k * 0.06), Y(0.2)], [X(k * 0.06), gy]], { fill: "#C3C9D0", width: Math.max(1, 2 * s) });
    c.rect(x1, Y(0.08), fullX2, Y(0.2), "#CFE6F7");
    for (let k = 0; X(k * 0.08) < fullX2; k++) c.rect(X(k * 0.08) - 3 * s, Y(0.08), X(k * 0.08) + 3 * s, Y(0.2), "#8B949E");
    c.rect(x1, y1, fullX2, Y(0.04), "#6F7882");
    for (let k = 0; X(k * 0.05) < fullX2; k++) {                      // Fachwerk unter dem Dach
      c.line([[X(k * 0.05), Y(0.04)], [X(k * 0.05 + 0.025), Y(0.08)], [X(k * 0.05 + 0.05), Y(0.04)]], { fill: "#8B949E", width: Math.max(1, 2 * s) });
    }
    for (let k = 0; k < 5; k++) {
      const lx = X(0.1 + k * 0.2);
      c.line([[lx, Y(0.04)], [lx, Y(0.2)]], { fill: "#5A616B", width: Math.max(1, 2 * s) });
      c.polygon([[lx - 14 * s, Y(0.2) + 12 * s], [lx + 14 * s, Y(0.2) + 12 * s], [lx + 6 * s, Y(0.2)], [lx - 6 * s, Y(0.2)]], { fill: "#3A4048" });
      c.oval(lx - 12 * s, Y(0.2) + 8 * s, lx + 12 * s, Y(0.2) + 18 * s, { fill: "#FFF3C4" });
    }
    const code = (this.phase === "gate" ? this.origin : this.target).code;
    c.roundRect(X(0.36), Y(0.36), X(0.64), Y(0.46), 8 * s, { fill: "#1E2A38" });
    c.text(X(0.5), Y(0.41), `HANGAR ${code}`, app.font(20, "bold"), "white");
    // Boden mit Markierungen und Spiegelung
    c.rect(x1, gy, fullX2, y2, "#AEB5BD");
    c.rect(x1, gy + 0.03 * H, fullX2, gy + 0.05 * H, "#BCC2C9");
    c.rect(x1, gy + 0.09 * H, fullX2, gy + 0.105 * H, "#F2D21B");
    for (let k = 0; k < 8; k++) {
      c.polygon([[X(0.02 + k * 0.03), y2], [X(0.035 + k * 0.03), y2], [X(0.05 + k * 0.03), y2 - 0.05 * H], [X(0.035 + k * 0.03), y2 - 0.05 * H]], { fill: "#2B2B2B" });
    }

    // Waschanlage: Schiene an der Decke, große Ventilatoren am Boden
    const rail = Y(0.27);
    c.rect(X(0.04), rail - 5 * s, X(0.96), rail + 5 * s, "#4A525C");
    const drying = phase === "Trocknen";
    for (const fx of [0.08, 0.92]) {
      const fcx = X(fx), fcy = gy - 0.2 * H, fr = 0.1 * H;
      c.line([[fcx, fcy], [fcx, gy]], { fill: "#5A616B", width: Math.max(2, 6 * s) });
      c.oval(fcx - fr, fcy - fr, fcx + fr, fcy + fr, { fill: "#E6E9ED", outline: "#5A616B", width: Math.max(1, 3 * s) });
      const spin = (wt || 0) * (drying ? 14 : 0);
      for (let b = 0; b < 4; b++) {
        const a = spin + b * Math.PI / 2;
        c.polygon([[fcx, fcy], [fcx + Math.cos(a - 0.3) * fr * 0.9, fcy + Math.sin(a - 0.3) * fr * 0.9],
          [fcx + Math.cos(a + 0.3) * fr * 0.9, fcy + Math.sin(a + 0.3) * fr * 0.9]], { fill: "#3D8BD4" });
      }
      c.oval(fcx - 6 * s, fcy - 6 * s, fcx + 6 * s, fcy + 6 * s, { fill: "#5A616B" });
    }

    // Flugzeug
    const length = Math.min(0.62 * W, 1.05 * H), cx = X(0.5), py = gy - 0.121 * length;
    const tail = cx - 0.56 * length, nose = cx + 0.56 * length, park = cx - 0.66 * length;
    const gx = phase === "Einschäumen" ? tail + (nose - tail) * f : phase === "Bürsten" ? nose + (tail - nose) * f : park;
    c.rect(gx - 0.012 * W, rail, gx + 0.012 * W, gy, "#E0A21B");    // Mast des Waschroboters
    drawPlane(c, cx, py, length);
    // Schmutz (vor dem Waschen) und Schaum
    if (!this.clean) {
      for (let i = 0; i < 16; i++) {
        const lx = -0.42 + 0.84 * rnd(i, 51), ly = -0.04 + 0.08 * rnd(i, 52), x = cx + lx * length;
        if (["Abspülen", "Trocknen", "Blitzblank!"].includes(phase) || (phase === "Bürsten" && x > gx)) continue;
        const r = (0.008 + 0.012 * rnd(i, 53)) * length;
        c.oval(x - r, py + ly * length - r * 0.7, x + r, py + ly * length + r * 0.7, { fill: "#8A7457" });
      }
    }
    if (["Einschäumen", "Bürsten", "Abspülen"].includes(phase)) {
      for (let i = 0; i < 60; i++) {
        const lx = -0.5 + rnd(i, 61), ly = -0.07 + 0.14 * rnd(i, 62), x = cx + lx * length;
        if ((phase === "Einschäumen" && x > gx) || (phase === "Abspülen" && rnd(i, 63) < f)) continue;
        const r = (0.012 + 0.016 * rnd(i, 64)) * length;
        c.oval(x - r, py + ly * length - r, x + r, py + ly * length + r, { fill: "#FBFDFF", outline: "#D8E6F2" });
      }
    }
    // Bürsten am Waschroboter
    const spin = (wt || 0) * (phase === "Bürsten" ? 16 : 5);
    for (const [by, br] of [[py - 0.115 * length, 0.06 * length], [py + 0.095 * length, 0.04 * length]]) {
      c.line([[gx, by < py ? rail : gy], [gx, by]], { fill: "#E0A21B", width: Math.max(2, 6 * s) });
      c.oval(gx - br, by - br, gx + br, by + br, { fill: "#3D8BD4", outline: "#2B6CB0", width: Math.max(1, 2 * s) });
      for (let b = 0; b < 6; b++) {
        const a = spin + b * Math.PI / 3;
        c.line([[gx, by], [gx + Math.cos(a) * br, by + Math.sin(a) * br]], { fill: "#CFE6F7", width: Math.max(1, 2 * s) });
      }
      for (let b = 0; b < 16; b++) {
        const a = spin + b * Math.PI / 8, bx = gx + Math.cos(a) * br, byy = by + Math.sin(a) * br;
        c.oval(bx - 2 * s, byy - 2 * s, bx + 2 * s, byy + 2 * s, { fill: "#7FB2FF" });
      }
    }
    // Wagen mit freundlichem Gesicht
    c.roundRect(gx - 0.04 * W, rail - 0.05 * H, gx + 0.04 * W, rail + 0.03 * H, 10 * s, { fill: "#F2B233", outline: "#C98A12", width: Math.max(1, 2 * s) });
    for (const ex of [-0.014, 0.014]) {
      const ox = gx + ex * W, oy = rail - 0.03 * H;
      c.oval(ox - 7 * s, oy - 7 * s, ox + 7 * s, oy + 7 * s, { fill: "white" });
      c.oval(ox - 3 * s, oy - 3 * s, ox + 3 * s, oy + 3 * s, { fill: "#1E2A38" });
    }
    const smileR = 0.014 * W, smileY = rail - 0.0075 * H;
    c.line(Array.from({ length: 9 }, (_, k) => { const a = Math.PI * (0.2 + 0.6 * k / 8); return [gx + Math.cos(a) * smileR, smileY + Math.sin(a) * smileR * 0.8]; }),
      { fill: "#1E2A38", width: Math.max(1, 2 * s), cap: "round" });
    const t = wt || 0;
    if (phase === "Einschäumen" || phase === "Bürsten") {              // Düsen sprühen Schaum bzw. Wasser
      const col = phase === "Einschäumen" ? "#FFFFFF" : "#9CCBF0", r = (phase === "Einschäumen" ? 3 : 2) * s;
      for (let i = 0; i < 14; i++) {
        const a = rnd(i, 71) * 2 * Math.PI, d = ((t * 3 + rnd(i, 72)) % 1) * 0.12 * length;
        const x = gx + Math.cos(a) * d, y = py + (rnd(i, 73) - 0.5) * 0.25 * length + Math.sin(a) * d * 0.3;
        c.oval(x - r, y - r, x + r, y + r, { fill: col });
      }
    }
    if (phase === "Abspülen") {                                         // Regen aus der Decke
      c.rect(X(0.04), Y(0.3), X(0.96), Y(0.3) + 6 * s, "#7D8794");
      for (let i = 0; i < 90; i++) {
        const x = X(0.05 + 0.9 * rnd(i, 81)), y = Y(0.31) + ((rnd(i, 82) + t * 1.6) % 1) * (gy - Y(0.31));
        c.line([[x, y], [x, y + 0.035 * H]], { fill: "#7FB8E6", width: Math.max(1, 2 * s) });
      }
    }
    if (drying) {                                                       // Wind von den Ventilatoren
      for (let i = 0; i < 26; i++) {
        const y = py + (rnd(i, 91) - 0.5) * 0.3 * length, side = i % 2 ? 1 : -1, prog = (rnd(i, 92) + t * 1.3) % 1;
        const x = side > 0 ? X(0.08) + prog * 0.45 * W : X(0.92) - prog * 0.45 * W;
        c.line([[x, y], [x + side * 0.05 * W, y]], { fill: "#FFFFFF", width: Math.max(1, 2 * s) });
      }
    }
    if (phase === "Blitzblank!") {                                      // Glitzern
      for (let i = 0; i < 14; i++) {
        const x = cx + (-0.45 + 0.9 * rnd(i, 101)) * length, y = py + (-0.06 + 0.1 * rnd(i, 102)) * length;
        const r = (8 + 12 * Math.abs(Math.sin(t * 6 + i))) * s;
        c.polygon([[x, y - r], [x + r * 0.25, y - r * 0.25], [x + r, y], [x + r * 0.25, y + r * 0.25], [x, y + r],
          [x - r * 0.25, y + r * 0.25], [x - r, y], [x - r * 0.25, y - r * 0.25]], { fill: "#FFE27A" });
      }
    }
  }

  /** Vergrößerung beim Ein- und Aussteigen (1 = normale Ansicht). */
  zoom() {
    const d = this.door;
    if (!d || (this.phase !== "gate" && this.phase !== "arrived")) return 1;
    if (d.closing !== null) return 1 + 1.4 * (1 - smooth((now() - d.closing) / 0.8));
    return 1 + 1.4 * smooth((now() - d.t0) / 0.8);
  }

  /** Lage des Flugzeugs am Boden: [Mitte x, Mitte y, Boden, Länge, Breite]. */
  groundGeo(x1, y1, x2, y2) {
    const W = x2 - x1, H = y2 - y1, length = Math.min(0.36 * W, 0.7 * H), gy = y1 + 0.8 * H;
    return [x1 + PLANE_X * W, gy - 0.121 * length, gy, length, W];
  }

  /** Offene Tür und Fluggäste auf der Treppe; T rechnet Szene- in Bildschirmpunkte um. */
  drawBoarding(c, geo, T, z) {
    const d = this.door, [px, py, gy, length, W] = geo;
    if (d.closing === null) {
      const [ax, ay] = T(px + 0.35 * length, py - 0.042 * length), [bx, by] = T(px + 0.38 * length, py + 0.032 * length);
      c.polygon([[ax, ay], [bx, ay], [bx, by], [ax, by]], { fill: "#2B3440", outline: "#9AA4AD" });
    }
    const xTop = px + 0.38 * length, yTop = gy - 0.091 * length, xBot = xTop + 0.16 * length;
    const far = xBot + 0.3 * W;           // von dort kommen die Leute (bzw. gehen sie hin)
    const tAll = now() - d.t0 - 0.8;
    for (const [look, start] of d.people) {
      const t = tAll - start;
      if (t < 0) continue;
      const bottom = [xBot + 0.02 * length, gy, 1], top = [xTop, yTop, 1], away = [far, gy, 1];
      const segs = d.way === "in" ? [[2.0, away, bottom, "walk"], [1.0, bottom, top, "walk"]]
        : [[1.0, top, bottom, "walk"], [2.2, bottom, away, "walk"]];
      const pos = follow(segs, t);
      if (pos) {
        const [x, y] = T(pos[0], pos[1]);
        drawPerson(c, x, y, 0.085 * length * z, look, "walk", t * 9 + start);
      }
    }
  }

  doors() {
    const text = this.phase === "gate" ? "Boarding abgeschlossen. Bitte anschnallen!" : "Bitte anschnallen!";
    this.app.sound.play("flug", text);
    this.say("Ding-Dong! " + text, 2.5);
    this.app.animate();
  }

  announce() {
    const name = this.target.name;
    let text, show;
    if (this.hangar) {
      text = show = "Wir sind im Hangar. Hier wird das Flugzeug geprüft und gewaschen.";
    } else if (this.phase === "gate") {
      text = (`Willkommen an Bord! Flug nach ${name}. Flugzeit etwa ${hoursText(this.flight.hours, true)}. `
        + FLIGHT_WEATHER_TEXT[this.weathers[this.target.code]].replace("{name}", name)).trim();
      show = `Flug nach ${name}`;
    } else if (this.phase === "takeoff") {
      text = show = "Wir starten! Bitte bleiben Sie angeschnallt.";
    } else if (this.phase === "cruise") {
      const rest = Math.max(1 / 12, this.flight.hours * (1 - Math.min(1, this.t / this.cruiseLen())));
      text = `Hier spricht Ihr Kapitän. Wir fliegen in elftausend Metern Höhe. Noch etwa ${hoursText(rest, true)} bis ${name}.`;
      show = `Noch ${hoursText(rest)} bis ${name}`;
    } else if (this.phase === "landing") {
      show = `Wir landen gleich in ${name}. Bitte anschnallen!`;
      text = (show + " " + FLIGHT_WEATHER_TEXT[this.weather].replace("{name}", name)).trim();
    } else {
      text = this.welcomeText();
      show = `Willkommen in ${name}!`;
    }
    this.app.sound.speak(text);
    this.say(show, 3);
    this.app.animate();
  }

  welcomeText() {
    const tg = this.target;
    if (this.direction === 1) return ("Willkommen zurück in Berlin! " + FLIGHT_WEATHER_HERE[this.weather] + " " + tg.fact).replace("  ", " ");
    return `Willkommen in ${tg.name}! ${tg.hello} ${FLIGHT_WEATHER_HERE[this.weather]} ${tg.fact}`.replace("  ", " ");
  }

  /** Taste R: am Ziel wieder zurück (bzw. in Berlin noch einmal hin). */
  returnFlight() {
    if (this.phase !== "arrived") {
      this.say("Erst landen – dann geht es zurück.", 2);
      this.app.animate();
      return;
    }
    this.app.sound.stop();
    this.direction = 1 - this.direction;
    this.startGate();
    this.app.redraw();
    this.app.animate();
  }

  /** Taste U: am BER in Bahn oder Bus umsteigen. */
  change() {
    const app = this.app;
    if (!this.atAirport()) {
      this.say("Umsteigen geht nur am Boden am BER.", 2);
      app.animate();
      return;
    }
    const kinds = (app.transferKinds("flug") || MODE_ORDER).filter(k => k !== "flug");
    const options = app.transfers.options(app.data.airport, null, kinds);
    if (options.length) {
      app.sound.stop();
      app.show(new ChangeScreen(app, "Am Flughafen BER umsteigen", options, () => app.show(this)));
    }
  }

  back() {
    this.app.sound.stop();
    this.app.show(this.linesScreen || new LinesScreen(this.app, "flug", this.index));
  }

  key(k, char) {
    const ch = (char || "").toLowerCase();
    if (ch === "h") this.toggleHangar();
    else if (ch === "w") this.washPlane();
    else if (this.hangar && !(KEYS_BACK.has(k) || ch === "v" || ch === "t")) {
      this.say("Wir sind im Hangar – W: waschen, H: hinausrollen", 2.5);
      this.app.animate();
    } else if (DOOR_KEYS.has(char)) this.toggleOpen();
    else if (ch === "g") this.changeWeather();
    else if (KEYS_NEXT.has(k) || KEYS_OK.has(k)) this.go();
    else if (KEYS_BACK.has(k)) this.back();
    else if (ch === "t") this.doors();
    else if (ch === "v") this.announce();
    else if (ch === "r") this.returnFlight();
    else if (ch === "u") this.change();
  }

  tick() {
    const t = this.t;
    if (this.hangar) {
      const hg = this.hangar, tn = now();
      if (hg.out !== null && tn - hg.out >= HANGAR_T) {
        this.hangar = null;
        return true;
      }
      const wt = this.planeWashT();
      if (wt !== null) {
        const name = planeWashPhase(wt)[0];
        if (name !== hg.said) {
          hg.said = name;
          this.say(name === "Blitzblank!" ? "Blitzblank! Das Flugzeug glänzt." : name + " …", 3);
        }
        if (wt >= PLANE_WASH_T) {
          hg.wash = null;
          this.clean = true;
        }
        return true;
      }
      return this.hangarState()[0] !== "drin" || tn < this.message[1];
    }
    if (this.door) {
      if (this.door.closing !== null && now() - this.door.closing > 0.85) this.door = null;
      return true;
    }
    if (this.phase === "takeoff" || this.phase === "landing") {
      const A = flightState(this.phase, t)[1], bad = PRECIPITATION.includes(this.weather);
      if (this.weather === "gewitter" && CLOUDS_A[0] - 0.3 < A && A < CLOUDS_A[1] && !this.wxSaid.has("wackel" + this.phase)) {
        this.wxSaid.add("wackel" + this.phase);
        this.say("Turbulenzen! Es wackelt – bitte angeschnallt bleiben!", 3);
        this.app.sound.speak("Turbulenzen! Bitte angeschnallt bleiben.");
      } else if (this.phase === "takeoff" && bad && A > CLOUDS_A[1] + 0.05 && !this.wxSaid.has("sonne")) {
        this.wxSaid.add("sonne");
        this.say("Über den Wolken scheint immer die Sonne!", 3.5);
        this.app.sound.speak("Über den Wolken scheint immer die Sonne!");
      }
    }
    if (this.phase === "takeoff" && t >= TAKEOFF_T) {
      this.setPhase("cruise");
      this.say("Reiseflughöhe erreicht. Gute Reise!", 3);
    } else if (this.phase === "cruise" && t >= this.cruiseLen()) {
      this.setPhase("landing");
      this.say(`Landeanflug auf ${this.target.name}!`, 3);
    } else if (this.phase === "landing" && t >= LANDING_T) {
      this.setPhase("arrived");
      this.clean = false;
      this.say(`Willkommen in ${this.target.name}!`, 4);
      this.app.sound.speak(this.welcomeText());
    }
    return ["takeoff", "cruise", "landing"].includes(this.phase) || now() < this.message[1] || PRECIPITATION.includes(this.weather);
  }

  // --- Zeichnen ---
  draw(c, w, h) {
    const app = this.app, s = app.s;
    const hh0 = HEADER_H * s;
    const panelW = Math.min(430 * s, w * 0.38);
    const z = this.zoom(), state = this.hangarState();
    if (state && state[0] === "drin") {
      this.drawHangar(c, 0, hh0, w - panelW, h, w);
    } else if (state) {
      const u = smooth(state[1]);
      const [dx, slide] = state[0] === "rein" ? [0.65 * u, 0.6 * (1 - smooth(state[1] / 0.35))]
        : [0.65 * (1 - u), 0.6 * smooth((state[1] - 0.65) / 0.35)];
      this.drawScene(c, 0, hh0, w - panelW, h, w, dx, slide);
    } else if (z > 1.001) {
      // beim Ein- und Aussteigen rückt die Kamera an die Tür heran
      const geo = this.groundGeo(0, hh0, w - panelW, h), [px, , gy, length] = geo;
      const cx = px + 0.45 * length, cy = gy - 0.05 * length, ctx = c.ctx;
      ctx.save();
      ctx.translate(cx, cy); ctx.scale(z, z); ctx.translate(-cx, -cy);
      this.drawScene(c, 0, hh0, w - panelW, h, w);
      ctx.restore();
      this.drawBoarding(c, geo, (x, y) => [cx + (x - cx) * z, cy + (y - cy) * z], z);
    } else {
      this.drawScene(c, 0, hh0, w - panelW, h, w);
    }

    // Kopfzeile
    const color = this.line.color;
    const [hh, left] = header(app, c, w, color, () => this.back());
    const bx = left + 30 * s;
    const bw = drawBadge(c, bx, hh / 2, this.target.code, color, "flug", 64 * s, app.font(34, "bold"), 5 * s);
    const tf = app.font(28, "bold");
    c.text(bx + bw + 30 * s, hh / 2, fitText(tf, `${this.origin.name} → ${this.target.name}`, w - (bx + bw + 60 * s)),
      tf, textColorFor(color), "w");
    if (!(state && state[0] === "drin")) drawWeatherButton(this, c, app, w - panelW - 20 * s, hh + 18 * s);
    this.drawPanel(c, w, h, w - panelW, hh);
  }

  drawScene(c, x1, y1, x2, y2, fullX2, planeDx = 0, hangar = null) {
    const app = this.app, s = app.s;
    const W = x2 - x1, H = y2 - y1;
    let [X, A, pitch, v] = flightState(this.phase, this.t);
    const gs = ["gate", "takeoff", "cruise"].includes(this.phase) ? this.origin : this.target;
    const cam = Math.max(0, A - CAM_LIMIT);
    const gy0 = y1 + 0.8 * H;
    const gy = gy0 + cam * H;                 // Boden (wandert beim Steigen nach unten aus dem Bild)
    let night = this.night();
    if (gs.night && this.phase !== "cruise") night = Math.max(night, 0.9);   // z. B. Polarlichter in Rovaniemi

    // Himmel: oben dunkler, in großer Höhe tiefblau, auf langen Flügen nachts
    const hi = Math.min(1, A / CRUISE_A);
    const weather = this.weather, low = this.lowWeather(), tint = WEATHER_TINT[weather];
    let [sky0, sky1] = gs.sky;
    if (tint) [sky0, sky1] = [sky0, sky1].map(col => mix(col, tint[0], tint[1] * low));   // unter den Wolken grau, darüber blau
    const top = mix(mix(sky0, "#2F6FC4", hi), "#0B1633", night);
    const bottom = mix(mix(sky1, "#9CCBF0", hi), "#3B3F6E", night);
    const bands = 10;
    for (let i = 0; i < bands; i++) c.rect(x1, y1 + H * i / bands, fullX2, y1 + H * (i + 1) / bands + 1, mix(top, bottom, i / (bands - 1)));
    if (night > 0.35) {
      for (let i = 0; i < 50; i++) {
        const sx = x1 + (fullX2 - x1) * rnd(i, 41), sy = y1 + H * 0.6 * rnd(i, 42), r = (1 + 1.5 * rnd(i, 43)) * s;
        c.oval(sx - r, sy - r, sx + r, sy + r, { fill: "#FFF7D6" });
      }
      const mx = x1 + W * 0.82, my = y1 + H * 0.16;
      c.oval(mx - 26 * s, my - 26 * s, mx + 26 * s, my + 26 * s, { fill: "#F4EFD2" });
      c.oval(mx - 12 * s, my - 30 * s, mx + 36 * s, my + 18 * s, { fill: mix(top, bottom, 0.15) });
    } else if (!(tint && low > 0.5)) {
      const sx = x1 + W * 0.86, sy = y1 + H * 0.14 + cam * H * 0.05;
      if (weather === "sonne" && low > 0.5) drawSun(c, sx, sy, 34 * s);
      else c.oval(sx - 30 * s, sy - 30 * s, sx + 30 * s, sy + 30 * s, { fill: "#FFE27A" });
    }
    const deckTop = gy - CLOUDS_A[1] * H, deckBottom = gy - CLOUDS_A[0] * H;
    if (night < 0.35 && weather === "regenbogen" && deckBottom < y2) drawRainbow(c, x1, gy - 0.75 * H, x1 + 1.3 * W, gy);
    if (weather === "gewitter" && deckBottom < gy) drawLightning(c, s, x1, Math.max(y1, deckBottom), x2, gy, now());

    // Boden: weiter Hintergrund mit Wahrzeichen, davor Wiese und Startbahn
    const farY = gy - 0.07 * H;
    const length = Math.min(0.36 * W, 0.7 * H);
    if (farY < y2) {
      c.rect(x1, farY, fullX2, y2, gs.far);
      const sx = ["gate", "takeoff", "cruise"].includes(this.phase) ? SCENE_X - X * FAR : SCENE_X + (LANDING_X - X) * FAR;
      drawShapes(c, gs.scene, x1 + sx * W, farY, SCENE_SCALE * H);
      c.rect(x1, gy - 0.012 * H, fullX2, y2, gs.ground);
      c.rect(x1, gy - 0.012 * H, fullX2, gy + 0.03 * H, "#4E555C");
      const first = Math.floor((X - PLANE_X) / 0.25) - 1;
      const count = Math.floor((fullX2 - x1) / W / 0.25) + 3;
      for (let i = first; i < first + count; i++) {
        const dx = x1 + (PLANE_X + i * 0.25 - X) * W;
        c.rect(dx, gy + 0.006 * H, dx + 0.1 * W, gy + 0.013 * H, "#F2F2F2");
        c.oval(dx - 2 * s, gy - 0.012 * H - 2 * s, dx + 2 * s, gy - 0.012 * H + 2 * s, { fill: "#FFE27A" });
      }
      if ((this.phase === "gate" || this.phase === "arrived") && !this.hangar) this.drawStairs(c, x1 + PLANE_X * W, gy, length);
    }

    // Wolken: einzelne Wolken und die Wolkendecke, durch die man beim Steigen fliegt
    const clTop = mix("#FFFFFF", "#6B7398", night), clBottom = mix("#E2E9F0", "#4E5679", night);
    const grey = { regen: 0.35, schnee: 0.15, gewitter: 0.6 }[weather] || 0;
    const deckFill = mix(mix("#F4F7FA", "#6E7684", grey * 0.6), "#5D6588", night), clUnder = mix(clBottom, "#59606C", grey);
    let first = Math.floor((X * 0.7 - PLANE_X - 0.4) / 0.3);
    for (let i = first; i < first + Math.floor((fullX2 - x1) / W / 0.3) + 4; i++) {
      if (rnd(i, 7) < 0.35) continue;
      const cy = gy - (0.55 + 0.4 * rnd(i, 5)) * H;
      if (cy > y1 - 0.1 * H && cy < y2 + 0.1 * H) {
        drawCloud(c, x1 + (PLANE_X + i * 0.3 - X * 0.7) * W, cy, (0.035 + 0.03 * rnd(i, 6)) * H, mix(clTop, "#8A919C", grey * 0.7), clUnder);
      }
    }
    if (deckBottom > y1 && deckTop < y2) {
      c.rect(x1, deckTop, fullX2, deckBottom, deckFill);
      const r = 0.06 * H;
      first = Math.floor(X * 0.85 / 0.12) - 2;
      for (let i = first; i < first + Math.floor((fullX2 - x1) / W / 0.12) + 4; i++) {
        const px = x1 + (i * 0.12 - X * 0.85) * W;
        c.oval(px - r * 1.3, deckTop - r * (0.6 + 0.4 * rnd(i, 9)), px + r * 1.3, deckTop + r * 0.6, { fill: clTop });
        c.oval(px - r * 1.3, deckBottom - r * 0.6, px + r * 1.3, deckBottom + r * (0.5 + 0.4 * rnd(i, 8)), { fill: clUnder });
      }
    }

    // Flugzeug
    let py = gy0 - Math.min(A, CAM_LIMIT) * H - 0.121 * length;
    if (weather === "gewitter" && A > 0.05 && (this.phase === "takeoff" || this.phase === "landing")) {
      const shake = Math.exp(-(((A - (CLOUDS_A[0] + CLOUDS_A[1]) / 2) / 0.45) ** 2)), tt = now();   // in den Gewitterwolken wackelt es
      py += shake * 0.025 * length * (Math.sin(tt * 17) + 0.6 * Math.sin(tt * 29 + 1));
      pitch += shake * 3.5 * Math.sin(tt * 13);
    }
    if (A > 1.2) {
      // Kondensstreifen hinter den Triebwerken
      const trail = mix(bottom, "#FFFFFF", 0.75);
      const ex = x1 + PLANE_X * W - 0.06 * length, ey = py + 0.08 * length;
      for (const dy of [-3 * s, 3 * s]) c.line([[x1, ey + dy], [ex, ey + dy]], { fill: trail, width: Math.max(2, 4 * s) });
    }
    if (hangar !== null) this.drawHangarOutside(c, x1, gy, H, W, fullX2, hangar, "hinten");
    drawPlane(c, x1 + (PLANE_X + planeDx) * W, py, length, pitch, false, A < 0.6);
    if (hangar !== null) this.drawHangarOutside(c, x1, gy, H, W, fullX2, hangar, "vorn");
    if (PRECIPITATION.includes(weather)) {     // Regen und Schnee fallen nur unter den Wolken
      drawPrecipitation(c, s, weather, x1, Math.max(y1, deckBottom), fullX2, y2, Math.min(1, v / FLY_V));
    }

    // Höhe und Tempo
    if (["takeoff", "cruise", "landing"].includes(this.phase)) {
      const altM = Math.round(A / CRUISE_A * 110) * 100;
      const kmh = Math.round(v / FLY_V * (280 + 590 * Math.min(1, A / CRUISE_A)) / 10) * 10;
      const text = `Höhe ${altM.toLocaleString("de-DE")} m   ·   ${kmh} km/h`;
      const f = app.font(17, "bold");
      const tw = f.measure(text) + 30 * s;
      c.roundRect(x1 + 20 * s, y1 + 18 * s, x1 + 20 * s + tw, y1 + 58 * s, 20 * s, { fill: "#1E2A38" });
      c.text(x1 + 20 * s + tw / 2, y1 + 38 * s, text, f, LED);
    }
  }

  /** Fluggasttreppe an der vorderen Tür. */
  drawStairs(c, planeX, gy, length) {
    const s = this.app.s;
    const xTop = planeX + 0.365 * length, yTop = gy - 0.121 * length + 0.03 * length;
    const xBot = xTop + 0.16 * length;
    c.polygon([[xTop, yTop], [xTop + 0.03 * length, yTop], [xBot + 0.03 * length, gy], [xBot, gy]], { fill: "#C9CED6", outline: "#7D8794" });
    for (let k = 1; k < 6; k++) {
      const f = k / 6, yy = yTop + (gy - yTop) * f, xx = xTop + (xBot - xTop) * f;
      c.line([[xx, yy], [xx + 0.03 * length, yy]], { fill: "#7D8794", width: Math.max(1, 2 * s) });
    }
    c.line([[xTop + 0.03 * length, yTop - 0.04 * length], [xBot + 0.03 * length, gy - 0.04 * length]], { fill: "#7D8794", width: Math.max(1, 2 * s) });
    c.rect(xBot - 0.02 * length, gy - 0.05 * length, xBot + 0.14 * length, gy, "#F2B233");
  }

  drawPanel(c, w, h, px1, top) {
    const app = this.app, s = app.s;
    const px2 = w - 24 * s, py = top + 24 * s, pw = px2 - px1 - 48 * s;
    c.roundRect(px1 + 5 * s, py + 7 * s, px2 + 5 * s, h - 24 * s + 7 * s, 26 * s, { fill: SHADOW });
    c.roundRect(px1, py, px2, h - 24 * s, 26 * s, { fill: PANEL });
    const ix = px1 + 24 * s;
    const labelFont = app.font(14, "bold"), bigFont = app.font(26, "bold"), midFont = app.font(17, "bold");

    // Weltkarte mit der Route
    if (!app.worldMap) app.worldMap = new WorldMap(app.data.flights.land);
    const og = this.origin, tg = this.target;
    const mapH = Math.min(pw * 0.68, (h - top) * 0.3);
    const mx1 = ix - 8 * s, my1 = py + 16 * s, mx2 = ix + pw + 8 * s, my2 = py + 16 * s + mapH;
    app.worldMap.draw(c, [og.lat, og.lon], [tg.lat, tg.lon], mx1, my1, mx2, my2, s, this.progress(), [og.code, tg.code], app.font(11, "bold"));
    let y = my2 + 24 * s;

    c.text(ix, y, "FLUG NACH", labelFont, "#F7D117", "w");
    c.text(ix + pw, y, `${og.code} → ${tg.code}`, app.font(14), "#B8C4D0", "e");
    y += 22 * s;
    c.text(ix, y, fitText(bigFont, tg.name, pw), bigFont, "white", "nw");
    y += bigFont.linespace();
    const km = Math.round(earthKm([og.lat, og.lon], [tg.lat, tg.lon]) / 100) * 100;
    c.text(ix, y, fitText(midFont, `${tg.country} · ${km.toLocaleString("de-DE")} km`, pw), midFont, "#CFE8FF", "nw");
    y += midFont.linespace();
    c.text(ix, y, `Flugzeit ca. ${hoursText(this.flight.hours)}`, midFont, "#9FE3B0", "nw");
    y += midFont.linespace() + 10 * s;
    const barW = px2 - px1 - 48 * s;
    c.roundRect(ix, y, ix + barW, y + 14 * s, 7 * s, { fill: "#3A4A5C" });
    const frac = this.progress();
    if (frac > 0) c.roundRect(ix, y, ix + Math.max(14 * s, barW * frac), y + 14 * s, 7 * s, { fill: this.line.color });

    // Knöpfe
    const ground = this.phase === "gate" || this.phase === "arrived";
    const state = this.hangarState(), washing = this.planeWashT() !== null;
    const inside = state && state[0] === "drin";
    const buttons = state ? [["W", () => this.washPlane(), inside && !washing, "#3D8BD4", "white", 30],
      ["H", () => this.toggleHangar(), inside && !washing, "#6B7C93", "white", 30],
      ["Ansage", () => this.announce(), true, "#3D8BD4", "white", 17]]
      : [[this.phase === "cruise" ? "▶▶" : "▼", () => this.go(), this.phase === "gate" || this.phase === "cruise", "#F7D117", PANEL, 30],
        ["Ansage", () => this.announce(), true, "#3D8BD4", "white", 17],
        ["R", () => this.returnFlight(), this.phase === "arrived", "#8E6BBF", "white", 30],
        ["U", () => this.change(), this.atAirport(), "#2F855A", "white", 30],
        ["Ö", () => this.toggleOpen(), ground, "#2BA59B", "white", 30],
        ["H", () => this.toggleHangar(), ground && !this.door, "#6B7C93", "white", 30]];
    const bgap = 12 * s;
    const bsize = Math.min(84 * s, (pw - (buttons.length - 1) * bgap) / buttons.length);
    const by2 = h - 50 * s, btnY = by2 - bsize - 76 * s;
    let bx1 = (px1 + px2) / 2 - (buttons.length * bsize + (buttons.length - 1) * bgap) / 2;
    for (const [sym, cb, enabled, bg, fg, size] of buttons) {
      c.roundRect(bx1, btnY, bx1 + bsize, btnY + bsize, 24 * s, { fill: enabled ? bg : "#3A4A5C" });
      c.text(bx1 + bsize / 2, btnY + bsize / 2, sym, app.font(size, "bold"), enabled ? fg : "#5A6A7C");
      if (enabled) app.hit(bx1, btnY, bx1 + bsize, btnY + bsize, cb);
      bx1 += bsize + bgap;
    }
    // großer Knopf unten
    let label, cb = null;
    if (state) {
      if (washing) label = "Waschanlage läuft …";
      else [label, cb] = ["H  Raus aus dem Hangar", inside ? () => this.toggleHangar() : null];
    } else if (this.phase === "gate") [label, cb] = ["✈  Abflug!", () => this.go()];
    else if (this.phase === "arrived") {
      label = this.direction === 0 ? "⟲  Rückflug nach Berlin" : `✈  Nochmal nach ${this.flight.name}`;
      cb = () => this.returnFlight();
    } else label = "Guten Flug!";
    const rbw = px2 - px1 - 48 * s, rbh = 56 * s, rby = by2 - rbh;
    c.roundRect(ix, rby, ix + rbw, rby + rbh, 28 * s, { fill: cb ? "white" : "#3A4A5C" });
    const bf = app.font(20, "bold");
    c.text(ix + rbw / 2, rby + rbh / 2, fitText(bf, label, rbw - 20 * s), bf, cb ? PANEL : "#8A9AAC");
    if (cb) app.hit(ix, rby, ix + rbw, rby + rbh, cb);

    // Leuchtanzeige
    let [text, until] = this.message;
    if (!(text && now() < until)) {
      text = {
        gate: "Ö: Fluggäste einsteigen · ▼: Abflug", takeoff: "Start!", cruise: "Reiseflug – ▼ fliegt schneller",
        landing: "Landeanflug", arrived: `${this.target.hello} Willkommen in ${this.target.name}!`,
      }[this.phase];
      if (this.door) text = "Tür offen – Ö schließt sie";
      if (state) text = washing ? planeWashPhase(this.planeWashT())[0] : inside ? "W: waschen · H: hinausrollen" : "Das Flugzeug rollt …";
    }
    const boxY1 = y + 30 * s, boxY2 = btnY - 14 * s;
    if (boxY2 - boxY1 >= 40 * s) {
      c.roundRect(ix, boxY1, ix + pw, boxY2, 14 * s, { fill: "#11181F", outline: "#3A4A5C", width: 2 * s });
      const mf = app.font(boxY2 - boxY1 > 70 * s ? 22 : 19, "bold");
      const lines = wrapText(mf, text, pw - 24 * s, 2);
      const lh = mf.linespace();
      let ty = (boxY1 + boxY2) / 2 - lh * (lines.length - 1) / 2;
      for (const ln of lines) { c.text((px1 + px2) / 2, ty, ln, mf, "#FFB000"); ty += lh; }
    }
  }
}

// --------------------------------------------------------------------------
// Rakete: mit Starship und Super Heavy zu den Planeten und Monden
// --------------------------------------------------------------------------

const ROCKET_COUNT_T = [5.0, 3.0];   // Countdown auf der Erde / anderswo (Sekunden)
const ROCKET_LAUNCH_T = 10.0;        // Start mit Booster bis zur Stufentrennung
const SHIP_LAUNCH_T = 7.0;           // Start des Raumschiffs allein (vom Mond, Mars …)
const ORBIT_LEAVE_T = 4.5;           // aus der Umlaufbahn um einen Gasplaneten heraus
const STAGING_T = 4.5;               // Stufentrennung, Booster dreht um
const CATCH_T = 8.5;                 // Booster fliegt zurück und wird am Fangturm aufgefangen
const CATCH_AT = 5.6;                // … in diesem Moment greifen die Arme zu
const ROCKET_LAND_T = 9.0;           // Landung (oder Auffangen) am Ziel
const TOUCH_T = 8.2;                 // … hier steht das Raumschiff
const ORBIT_T = 7.0;                 // Einschwenken in eine Umlaufbahn um einen Gasplaneten
const BOOSTER_H = 71.5, SHIP_H = 50.0;   // Meter; Starship steht auf dem Booster
const MOUNT_H = 21.0;                // Startrampe: so hoch steht der Booster
const CATCH_BASE = 25.0;             // Unterkante des aufgefangenen Boosters bzw. Raumschiffs
const BOOSTER_PIN = 64.0, SHIP_PIN = 41.0;   // hier greifen die Arme zu (von unten gemessen)
const TOWER_X = [11.0, 21.0];        // Fangturm neben der Rakete (Meter)
const TOWER_TOP = 146.0;
const GROUND_SCALE = 0.62;           // auf Mond, Mars … (ohne Fangturm) ist die Ansicht so viel näher dran
const LEG_DROP = 3.0;                // Landebeine ragen so weit unter das Raumschiff
const HATCH_Y = 28.0;                // Luke (von unten gemessen)
const STEEL = "#C9CED6", STEEL_LIGHT = "#E9EDF1", STEEL_DARK = "#A1A9B3";
const TILE = "#2A2B30";              // schwarze Hitzeschutzkacheln
const SPACE_SKY = ["#03040A", "#0B1026"];
const CREW_T = 0.8;                  // Abstand zwischen zwei Astronauten
const SURFACE_OUT_T = 5.2;           // Aufzug hinunter und ein paar Schritte
const SOLAR_AU = { merkur: 0.39, venus: 0.72, erde: 1.0, mars: 1.52, jupiter: 5.2, saturn: 9.5, uranus: 19.2, neptun: 30.0, pluto: 39.5 };
const SOLAR_ANGLE = { merkur: 40, venus: -35, erde: 18, mars: -12, jupiter: 26, saturn: -20, uranus: 10, neptun: -6, pluto: 16 };
const BODY_COLORS = {
  erde: "#2F74C8", mond: "#B5B5B2", mars: "#C1440E", phobos: "#8A7666", venus: "#E3BB76", merkur: "#9C948B",
  jupiter: "#D8B48A", io: "#E3C34B", europa: "#E4DCCD", ganymed: "#A89E92", saturn: "#E3C98A", titan: "#D99A3D",
  enceladus: "#F4F8FA", uranus: "#9FE0E4", neptun: "#3F6FD8", triton: "#DCCFC8", pluto: "#D9BFA0", charon: "#A9A39C",
  sonne: "#FFD54A",
};

/** Raketenflüge aus data.space: von der Erde zu jedem Ziel und zurück. */
function addSpace(data) {
  if (data.lines.rakete) return;
  const space = data.space || { home: null, targets: [] };
  data.space = space;
  const stations = data.stations, lines = [];
  if (space.home) {
    const home = "SPACE:" + space.home.code;
    stations[home] = "Weltraumbahnhof Erde";
    for (const tg of space.targets) {
      const key = "SPACE:" + tg.code;
      stations[key] = tg.name;
      lines.push({ name: tg.name, color: tg.color, directions: [[home, key], [key, home]] });
    }
  }
  data.lines.rakete = lines;
}

function travelText(days) {
  if (days < 21) return `${days} Tag${days !== 1 ? "e" : ""}`;
  if (days < 700) return `${Math.round(days / 30.4)} Monate`;
  return `${Math.round(days / 365)} Jahre`;
}

function kmText(km, spoken = false) {
  if (km < 1e6) {
    const n = (Math.round(km / 1000) * 1000).toLocaleString("de-DE");
    return spoken ? `${n} Kilometer` : `${n} km`;
  }
  if (km < 1e9) {
    const n = Math.round(km / 1e6);
    return spoken ? `${n} Millionen Kilometer` : `${n} Mio. km`;
  }
  const n = (km / 1e9).toFixed(1).replace(".", ",").replace(",0", "");
  return spoken ? `${n} Milliarden Kilometer` : `${n} Mrd. km`;
}

function gravityText(g) {
  if (g < 0.02) return "fast null";
  if (g < 0.995) return `${Math.round(g * 100)} % der Erde`;
  if (g < 1.005) return "wie auf der Erde";
  return `${g.toFixed(1).replace(".", ",")}-fach`;
}

/** Fahrzeug-Koordinaten in Metern (Ursprung unten in der Mitte, y nach oben) → Bildschirm.
 *  angle: Neigung in Grad, positiv = Spitze nach rechts. */
class Frame {
  constructor(bx, by, u, angle = 0) {
    const a = rad(angle);
    this.bx = bx; this.by = by; this.u = u; this.ca = Math.cos(a); this.sa = Math.sin(a);
  }
  p(x, y) { return [this.bx + this.u * (x * this.ca + y * this.sa), this.by + this.u * (x * this.sa - y * this.ca)]; }
  pts(pts) { return pts.map(([x, y]) => this.p(x, y)); }
  angle() { return Math.atan2(this.sa, this.ca) * 180 / Math.PI; }
}

/** Welt in Metern (x nach rechts, y = Höhe über dem Boden) → Bildschirm; (fx, fy) liegt bei (ax, ay). */
class View {
  constructor(ax, ay, u, fx = 0, fy = 0) { this.ax = ax; this.ay = ay; this.u = u; this.fx = fx; this.fy = fy; }
  x(x) { return this.ax + (x - this.fx) * this.u; }
  y(y) { return this.ay - (y - this.fy) * this.u; }
  p(x, y) { return [this.x(x), this.y(y)]; }
  frame(x, y, angle = 0) { return new Frame(this.x(x), this.y(y), this.u, angle); }
}

const fpoly = (c, pts, fill, outline = null, width = 1) => c.polygon(pts, { fill, outline, width });
const fline = (c, pts, fill, width = 1) => c.line(pts, { fill, width: Math.max(1, width) });

/** Feuerstrahl der Triebwerke unter y0 (Fahrzeug-Koordinaten). */
function drawFlame(c, F, half, y0, length, t, seed = 0) {
  if (length <= 0.3) return;
  const L = length * (1 + 0.08 * Math.sin(t * 37 + seed) + 0.05 * Math.sin(t * 61 + 2 * seed));
  for (const [k, col] of [[1.0, "#FF7A1A"], [0.72, "#FFB52E"], [0.42, "#FFF1B8"]]) {
    const w = half * (0.55 + 0.45 * k), side = w * 1.25 * k + 0.5;
    fpoly(c, F.pts([[-w, y0], [w, y0], [side, y0 - L * k * 0.35], [0, y0 - L * k], [-side, y0 - L * k * 0.35]]), col);
  }
}

/** Super Heavy: Edelstahl, 33 Triebwerke, Gitterflossen oben, Ring für die heiße Stufentrennung. */
function drawBooster(c, F, flame = 0, t = 0) {
  const lw = Math.max(1, 0.25 * F.u);
  drawFlame(c, F, 4.0, -2.2, flame, t);
  for (let k = -3; k <= 3; k++) {
    const x = k * 1.25;
    fpoly(c, F.pts([[x - 0.45, 0], [x + 0.45, 0], [x + 0.6, -2.2], [x - 0.6, -2.2]]), "#4A4F57");
  }
  fpoly(c, F.pts([[-4.6, 0], [4.6, 0], [4.5, 69], [-4.5, 69]]), STEEL);
  fpoly(c, F.pts([[-3.4, 0.5], [-2.2, 0.5], [-2.2, 68.5], [-3.4, 68.5]]), STEEL_LIGHT);
  fpoly(c, F.pts([[3.0, 0], [4.6, 0], [4.5, 69], [2.9, 69]]), STEEL_DARK);
  for (let y = 8; y < 68; y += 6) fline(c, F.pts([[-4.5, y], [4.5, y]]), "#B3BAC3", lw);
  fpoly(c, F.pts([[-4.6, 0], [4.6, 0], [4.6, 5], [-4.6, 5]]), "#B4BBC4");
  fpoly(c, F.pts([[-4.5, 69], [4.5, 69], [4.5, 71.5], [-4.5, 71.5]]), "#41464E");
  for (let k = -3; k <= 3; k++) fpoly(c, F.pts([[k * 1.2 - 0.3, 69.5], [k * 1.2 + 0.3, 69.5], [k * 1.2 + 0.3, 71], [k * 1.2 - 0.3, 71]]), "#8C949E");
  for (const side of [-1, 1]) {
    const a = 4.5 * side, b = 7.2 * side;
    fpoly(c, F.pts([[a, 63], [b, 63.4], [b, 67.6], [a, 68]]), "#5A616B", "#3A3F46", lw);
    for (const k of [1, 2]) fline(c, F.pts([[a + (b - a) * k / 3, 63.2], [a + (b - a) * k / 3, 67.8]]), "#2E3238", lw);
    fline(c, F.pts([[a, 65.5], [b, 65.5]]), "#2E3238", lw);
  }
}

/** Halbe Breite der Raumschiffspitze in der Höhe y (34 … 50 m). */
function noseR(y) {
  const k = Math.max(0, Math.min(1, (y - 34) / 16));
  return Math.max(0, 4.5 * Math.sqrt(Math.max(0, 1 - k ** 2.4)));
}

/** Starship: Edelstahl mit schwarzem Hitzeschild, Klappen vorn und hinten, Fenster und Luke. */
function drawShip(c, F, flame = 0, t = 0, door = 0, legs = false) {
  const lw = Math.max(1, 0.25 * F.u);
  drawFlame(c, F, 3.2, -2.4, flame, t, 1.7);
  for (const [x, w] of [[-2.6, 0.9], [0, 0.6], [2.6, 0.9]]) {
    fpoly(c, F.pts([[x - w * 0.6, 0], [x + w * 0.6, 0], [x + w, -2.4], [x - w, -2.4]]), "#4A4F57");
  }
  if (legs) {
    for (const side of [-1, 1]) {
      fline(c, F.pts([[side * 3.6, 6], [side * 6.6, -LEG_DROP]]), "#5A616B", 0.7 * F.u);
      fline(c, F.pts([[side * 4.4, 1], [side * 6.6, -LEG_DROP]]), "#5A616B", 0.5 * F.u);
      fpoly(c, F.pts([[side * 6.6 - 1.2, -LEG_DROP], [side * 6.6 + 1.2, -LEG_DROP], [side * 6.6 + 0.8, -LEG_DROP + 0.6],
        [side * 6.6 - 0.8, -LEG_DROP + 0.6]]), "#3A3F46");
    }
  }
  for (const side of [-1, 1]) fpoly(c, F.pts([[side * 4.4, 2], [side * 7.6, 3.2], [side * 7.6, 12], [side * 4.4, 14]]), TILE);   // hintere Klappen
  fpoly(c, F.pts([[-4.5, 0], [4.5, 0], [4.5, 34], [-4.5, 34]]), STEEL);
  fpoly(c, F.pts([[0.6, 0.5], [1.8, 0.5], [1.8, 33.5], [0.6, 33.5]]), STEEL_LIGHT);
  fpoly(c, F.pts([[3.2, 0], [4.5, 0], [4.5, 34], [3.2, 34]]), STEEL_DARK);
  for (let y = 6; y < 34; y += 6) fline(c, F.pts([[-1.0, y], [4.5, y]]), "#B3BAC3", lw);
  fpoly(c, F.pts([[-4.5, 0], [-1.0, 0], [-1.0, 34], [-4.5, 34]]), TILE);      // Hitzeschild
  const right = [];
  for (let k = 0; k < 15; k++) { const y = 34 + 16 * k / 14; right.push([noseR(y), y]); }
  const rev = right.slice().reverse();
  fpoly(c, F.pts(right.concat(rev.map(([x, y]) => [-x, y]))), STEEL);
  fpoly(c, F.pts(right.map(([x, y]) => [x * 0.55, y]).concat(rev.map(([x, y]) => [x * 0.95, y]))), STEEL_DARK);
  fpoly(c, F.pts(right.map(([x, y]) => [-x, y]).concat(rev.map(([x, y]) => [-x * 0.22, y]))), TILE);
  for (const side of [-1, 1]) {                                                 // vordere Klappen
    const r1 = noseR(39.5), r2 = noseR(45.5);
    fpoly(c, F.pts([[side * (r1 - 0.3), 39.5], [side * (r1 + 2.2), 40.6], [side * (r2 + 1.6), 44.6], [side * (r2 - 0.3), 45.5]]), TILE);
  }
  for (let k = 0; k < 3; k++) {                                                 // Fenster
    const x = -0.2 + k * 1.25;
    fpoly(c, F.pts([[x, 37.6], [x + 0.8, 37.6], [x + 0.8, 38.8], [x, 38.8]]), "#1C2D4A", "#E6EAEE", lw);
  }
  fpoly(c, F.pts([[2.6, HATCH_Y], [4.5, HATCH_Y], [4.5, HATCH_Y + 3.6], [2.6, HATCH_Y + 3.6]]),
    mix(STEEL_DARK, "#1E2630", door), "#7D8794", lw);
}

function drawStack(c, F, flame = 0, t = 0, door = 0) {
  drawBooster(c, F, flame, t);
  const [x, y] = F.p(0, BOOSTER_H);
  drawShip(c, new Frame(x, y, F.u, F.angle()), 0, t, door);
}

/** Starship auf Super Heavy, waagerecht nach rechts fliegend (für Kacheln). */
function drawRocketIcon(c, cx, cy, length) {
  const u = length / 125, F = new Frame(cx - 61 * u, cy, u, 90);
  drawFlame(c, F, 4.0, -2.2, 22, 0.3);
  drawStack(c, F);
}

/** Startrampe: Tisch auf vier Beinen, darunter der Flammenschutz. */
function drawMount(c, V) {
  for (const [a, b] of [[-9.5, -7.0], [7.0, 9.5]]) fpoly(c, [V.p(a, 0), V.p(b, 0), V.p(b, MOUNT_H - 3), V.p(a, MOUNT_H - 3)], "#4A5058");
  fpoly(c, [V.p(-3, 0), V.p(3, 0), V.p(1.5, 4), V.p(-1.5, 4)], "#3A3F46");
  fpoly(c, [V.p(-10.5, MOUNT_H - 4), V.p(10.5, MOUNT_H - 4), V.p(10.5, MOUNT_H), V.p(-10.5, MOUNT_H)], "#5A616B");
  fpoly(c, [V.p(-5.5, MOUNT_H - 4), V.p(5.5, MOUNT_H - 4), V.p(5.5, MOUNT_H - 1), V.p(-5.5, MOUNT_H - 1)], "#2E3238");
}

/** Fangturm mit den beiden Greifarmen (hinterer Arm hinter, vorderer vor der Rakete) und dem Zugangsarm. */
function drawTower(c, V, part, armH, armOpen, crewH = null) {
  const lw = Math.max(1, 0.35 * V.u);
  const [x0, x1] = TOWER_X;
  const arm = (h, color, dark) => {
    const tip = x0 - 18.5 * Math.cos(rad(armOpen));
    fpoly(c, [V.p(x0, h), V.p(tip, h + 0.4), V.p(tip, h + 2.6), V.p(x0, h + 3.4)], color);
    const n = Math.max(2, Math.floor((x0 - tip) / 3));
    for (let k = 0; k < n; k++) {
      const a = x0 - (x0 - tip) * k / n, b = x0 - (x0 - tip) * (k + 1) / n;
      fline(c, [V.p(a, h + 0.3), V.p(b, h + 2.8)], dark, lw);
    }
    fpoly(c, [V.p(tip - 0.6, h - 0.4), V.p(tip + 1.2, h - 0.4), V.p(tip + 1.2, h + 3.2), V.p(tip - 0.6, h + 3.2)], dark);
  };
  if (part === "back") {
    fpoly(c, [V.p(x0, 0), V.p(x1, 0), V.p(x1, TOWER_TOP), V.p(x0, TOWER_TOP)], "#565D66");
    for (const x of [x0, (x0 + x1) / 2, x1]) fline(c, [V.p(x, 0), V.p(x, TOWER_TOP)], "#2E3238", 0.9 * V.u);
    let y = 0;
    while (y < TOWER_TOP - 1) {
      const y2 = Math.min(TOWER_TOP, y + 9);
      fline(c, [V.p(x0, y), V.p(x1, y2)], "#3A3F46", lw);
      fline(c, [V.p(x1, y), V.p(x0, y2)], "#3A3F46", lw);
      fline(c, [V.p(x0, y), V.p(x1, y)], "#2E3238", lw);
      y = y2;
    }
    fline(c, [V.p(16, TOWER_TOP), V.p(16, TOWER_TOP + 14)], "#2E3238", 0.6 * V.u);
    fpoly(c, [V.p(15, TOWER_TOP + 13), V.p(17, TOWER_TOP + 13), V.p(17, TOWER_TOP + 15), V.p(15, TOWER_TOP + 15)], "#E53E3E");
    fpoly(c, [V.p(x0 - 1, armH - 1.5), V.p(x1 + 1, armH - 1.5), V.p(x1 + 1, armH + 6), V.p(x0 - 1, armH + 6)], "#3F454D");
    arm(armH + 2.2, "#353A41", "#24282D");
  } else {
    arm(armH, "#6B737D", "#3A3F46");
    if (crewH !== null) {                                                       // Zugangsarm zur Luke
      fpoly(c, [V.p(4.4, crewH - 0.8), V.p(x0, crewH - 0.8), V.p(x0, crewH + 3.9), V.p(4.4, crewH + 3.9)], "#4A5058");
      fpoly(c, [V.p(4.6, crewH - 0.2), V.p(x0, crewH - 0.2), V.p(x0, crewH + 3.6), V.p(4.6, crewH + 3.6)], "#DCE1E7");
      fpoly(c, [V.p(5.2, crewH + 1.6), V.p(x0 - 0.6, crewH + 1.6), V.p(x0 - 0.6, crewH + 2.8), V.p(5.2, crewH + 2.8)], "#8FB6DA");
    }
  }
}

/** Fläche einer Kreisscheibe zwischen den Höhen ya und yb (−1 … 1, nach unten positiv). */
function diskBand(cx, cy, r, ya, yb, n = 10) {
  ya = Math.max(-1, ya); yb = Math.min(1, yb);
  if (yb <= ya) return [];
  const right = [];
  for (let k = 0; k <= n; k++) { const y = ya + (yb - ya) * k / n; right.push([cx + r * Math.sqrt(Math.max(0, 1 - y * y)), cy + r * y]); }
  return right.concat(right.slice().reverse().map(([x, y]) => [2 * cx - x, y]));
}

const ellipsePts = (cx, cy, rx, ry, a0, a1, step = 10) => {
  const pts = [];
  if (a1 >= a0) for (let a = a0; a <= a1; a += step) pts.push([cx + rx * Math.cos(rad(a)), cy + ry * Math.sin(rad(a))]);
  else for (let a = a0; a >= a1; a -= step) pts.push([cx + rx * Math.cos(rad(a)), cy + ry * Math.sin(rad(a))]);
  return pts;
};

/** Planet, Mond oder Sonne als Kugel mit typischen Merkmalen. */
function drawBody(c, look, cx, cy, r, shade = true, t = 0) {
  const base = BODY_COLORS[look] || "#AAAAAA", lw = Math.max(1, r * 0.04);
  const oval = (dx, dy, rx, ry, fill) => c.oval(cx + (dx - rx) * r, cy + (dy - ry) * r, cx + (dx + rx) * r, cy + (dy + ry) * r, { fill });
  const band = (ya, yb, fill) => { const pts = diskBand(cx, cy, r, ya, yb); if (pts.length) fpoly(c, pts, fill); };
  if (look === "sonne") {
    for (const [k, col] of [[1.8, "#FFF3B0"], [1.4, "#FFE680"]]) oval(0, 0, k, k, mix(col, "#03040A", 0.35));
    oval(0, 0, 1, 1, base);
    oval(-0.25, -0.25, 0.45, 0.45, "#FFE680");
    return;
  }
  if (look === "saturn") fpoly(c, ellipsePts(cx, cy, 2.1 * r, 0.42 * r, 180, 360).concat(ellipsePts(cx, cy, 1.35 * r, 0.27 * r, 360, 180)), "#CDB88E");
  if (look === "uranus") c.oval(cx - 0.35 * r, cy - 1.6 * r, cx + 0.35 * r, cy + 1.6 * r, { outline: "#C8F0F2", width: lw });
  oval(0, 0, 1, 1, base);
  if (look === "erde") {
    for (const [dx, dy, rx, ry] of [[-0.35, -0.25, 0.3, 0.22], [-0.2, 0.25, 0.18, 0.3], [0.35, -0.1, 0.25, 0.35], [0.45, 0.45, 0.15, 0.12]]) oval(dx, dy, rx, ry, "#4E9A4A");
    band(-1, -0.86, "#F4F8FA");
    band(0.88, 1, "#F4F8FA");
    for (const [dx, dy] of [[-0.1, -0.5], [0.2, 0.15], [-0.45, 0.5]]) oval(dx, dy, 0.32, 0.06, "#F4F8FA");
  } else if (look === "mars") {
    for (const [dx, dy, rx, ry] of [[-0.3, 0.1, 0.35, 0.15], [0.3, -0.25, 0.22, 0.12], [0.1, 0.45, 0.3, 0.1]]) oval(dx, dy, rx, ry, "#8E2F0A");
    band(-1, -0.82, "#F4F0EA");
  } else if (look === "venus") {
    [-0.7, -0.3, 0.1, 0.5].forEach((ya, k) => band(ya, ya + 0.18, k % 2 === 0 ? "#F0D49A" : "#D9A85E"));
  } else if (look === "jupiter") {
    ["#E9D3B0", "#B07850", "#E9D3B0", "#C08A5A", "#F0DEC0", "#B07850", "#E9D3B0", "#C08A5A"]
      .forEach((col, k) => band(-0.9 + k * 0.23, -0.9 + k * 0.23 + 0.12, col));
    oval(0.3 - 0.6 * ((t * 0.02) % 1), 0.3, 0.2, 0.11, "#C0502E");
  } else if (look === "saturn") {
    ["#F0DCA8", "#CDAE6E", "#F0DCA8", "#D8BC7C", "#F0DCA8"].forEach((col, k) => band(-0.8 + k * 0.34, -0.8 + k * 0.34 + 0.16, col));
  } else if (look === "neptun") {
    band(-0.5, -0.35, "#5A8AE8");
    band(0.3, 0.42, "#2E57B8");
    oval(-0.25, 0.1, 0.22, 0.12, "#27449A");
    oval(0.3, -0.15, 0.12, 0.04, "#DDE8FF");
  } else if (look === "uranus") {
    band(-0.2, 0.2, "#B4E9EC");
  } else if (look === "io") {
    for (let i = 0; i < 9; i++) oval(-0.6 + 1.2 * rnd(i, 801), -0.6 + 1.2 * rnd(i, 802), 0.06 + 0.08 * rnd(i, 803), 0.05 + 0.06 * rnd(i, 804),
      ["#C96A1E", "#4A3A2A", "#F2E6A0", "#A0331E"][i % 4]);
  } else if (look === "europa") {
    for (let i = 0; i < 7; i++) {
      const y = -0.8 + 0.25 * i, w = Math.sqrt(Math.max(0, 1 - y * y)) * 0.9;
      c.line([[cx - w * r, cy + (y + 0.1 * rnd(i, 811)) * r], [cx + w * r, cy + (y - 0.1 * rnd(i, 812)) * r]], { fill: "#A0764F", width: lw });
    }
  } else if (look === "enceladus") {
    for (let i = 0; i < 4; i++) c.line([[cx + (-0.4 + 0.2 * i) * r, cy + 0.55 * r], [cx + (-0.25 + 0.2 * i) * r, cy + 0.85 * r]], { fill: "#6FA9C9", width: lw * 1.5 });
  } else if (look === "titan") {
    band(-1, -0.6, "#E8B868");
  } else if (look === "pluto") {
    oval(0.12, 0.12, 0.24, 0.22, "#F4EEE6");
    oval(0.38, 0.16, 0.16, 0.16, "#F4EEE6");
    fpoly(c, [[cx - 0.08 * r, cy + 0.2 * r], [cx + 0.5 * r, cy + 0.22 * r], [cx + 0.25 * r, cy + 0.62 * r]], "#F4EEE6");
    oval(-0.5, 0.25, 0.25, 0.18, "#7A4A32");
  } else {                                                                     // Krater
    for (let i = 0; i < 8; i++) {
      const rr = 0.08 + 0.12 * rnd(i, 821), d = (0.85 - rr) * Math.sqrt(rnd(i, 822)), a = 2 * Math.PI * rnd(i, 823);
      oval(d * Math.cos(a), d * Math.sin(a), rr, rr, darker(base, 0.82));
    }
  }
  if (look === "saturn") fpoly(c, ellipsePts(cx, cy, 2.1 * r, 0.42 * r, 0, 180).concat(ellipsePts(cx, cy, 1.35 * r, 0.27 * r, 180, 0)), "#D9C49A");
  if (shade) {                                                                 // Nachtseite
    const pts = ellipsePts(cx, cy, r, r, -90, 90).concat(ellipsePts(cx, cy, 0.45 * r, r, 90, -90));
    fpoly(c, pts, darker(base, 0.55));
  }
}

const SATURN_RINGS = [[1.55, "#CDB88E", 0.1], [1.4, "#D9C49A", 0.12], [1.27, "#B8A27A", 0.05]];
const GIANT_BANDS = {
  jupiter: ["#E9D3B0", "#B07850", "#F0DEC0", "#C08A5A", "#E9D3B0", "#A86E48"],
  saturn: ["#F0DCA8", "#CDAE6E", "#F4E4B8", "#D8BC7C", "#F0DCA8", "#C9A866"],
  uranus: ["#A8E4E8", "#94D8DD", "#B4E9EC", "#9FE0E4", "#A8E4E8", "#8FD3D8"],
  neptun: ["#4A7BE0", "#3560C8", "#5A8AE8", "#2E57B8", "#4A7BE0", "#3F6FD8"],
};

/** Gasplanet aus der Nähe (Umlaufbahn): Wolkenbänder laufen parallel zum Rand, darüber ein heller Dunstsaum. */
function drawGiant(c, look, cx, cy, R, tt) {
  const bands = GIANT_BANDS[look] || GIANT_BANDS.jupiter;
  if (look === "saturn") {                                                     // Ringe hinter dem Planeten
    for (const [rr, col, w] of SATURN_RINGS) c.oval(cx - rr * R, cy - rr * R * 0.8, cx + rr * R, cy + rr * R * 0.8, { outline: col, width: w * R * 0.3 });
  }
  c.oval(cx - 1.012 * R, cy - 1.012 * R, cx + 1.012 * R, cy + 1.012 * R, { fill: mix(bands[0], "#FFFFFF", 0.5) });
  let k = 0, r = R;
  while (r > R * 0.55) {
    c.oval(cx - r, cy - r, cx + r, cy + r, { fill: bands[k % bands.length] });
    r -= R * (0.018 + 0.012 * rnd(k, 611));
    k++;
  }
  if (look === "jupiter") {                                                    // Großer Roter Fleck zieht vorbei
    const a = rad(-90 + 40 * Math.sin(tt * 0.05)), rx = cx + Math.cos(a) * R * 0.93, ry = cy + Math.sin(a) * R * 0.93;
    c.oval(rx - 0.09 * R, ry - 0.025 * R, rx + 0.09 * R, ry + 0.025 * R, { fill: "#C0502E", outline: "#E9D3B0", width: Math.max(1, 0.004 * R) });
  } else if (look === "neptun") {
    const a = rad(-90 + 30 * Math.sin(tt * 0.07 + 1)), rx = cx + Math.cos(a) * R * 0.95, ry = cy + Math.sin(a) * R * 0.95;
    c.oval(rx - 0.07 * R, ry - 0.016 * R, rx + 0.07 * R, ry + 0.016 * R, { fill: "#22388A" });
  }
  if (look === "saturn") {                                                     // vorderer Teil der Ringe
    for (const [rr, col, w] of SATURN_RINGS) c.line(ellipsePts(cx, cy, rr * R, rr * R * 0.8, 0, 180, 3), { fill: col, width: w * R * 0.3 });
  }
}

/** Astronaut im weißen Raumanzug mit goldenem Visier; yf = Füße, h = Größe in Pixeln. */
function drawAstronaut(c, x, yf, h, phase = 0, walking = false, flip = false) {
  const m = flip ? -1 : 1, lw = Math.max(1, h * 0.13);
  const swing = walking ? Math.sin(phase) * 0.12 * h : 0;
  const hip = yf - 0.42 * h, top = yf - 0.78 * h;
  c.rect(Math.min(x - m * 0.24 * h, x - m * 0.08 * h), top + 0.02 * h, Math.max(x - m * 0.24 * h, x - m * 0.08 * h), hip - 0.02 * h, "#B9C1CA");
  for (const [dx, sw] of [[-0.07, swing], [0.07, -swing]]) {
    c.line([[x + dx * h, hip], [x + dx * h + sw, yf - 0.04 * h]], { fill: "#E9ECEF", width: lw, cap: "round" });
    c.oval(x + dx * h + sw - 0.07 * h, yf - 0.07 * h, x + dx * h + sw + 0.07 * h, yf, { fill: "#7D8794" });
  }
  for (const [dx, sw] of [[-0.17, -swing * 0.8], [0.17, swing * 0.8]]) {
    c.line([[x + dx * h, top + 0.08 * h], [x + dx * h * 1.15 + sw, top + 0.34 * h]], { fill: "#E9ECEF", width: lw, cap: "round" });
  }
  c.roundRect(x - 0.16 * h, top, x + 0.16 * h, hip + 0.04 * h, 0.06 * h, { fill: "#F4F6F8", outline: "#9AA4AD" });
  c.rect(x - 0.06 * h, top + 0.1 * h, x + 0.06 * h, top + 0.18 * h, "#3D8BD4");
  const hy = top - 0.1 * h;
  c.oval(x - 0.14 * h, hy - 0.13 * h, x + 0.14 * h, hy + 0.12 * h, { fill: "#F4F6F8", outline: "#9AA4AD" });
  c.oval(x - 0.1 * h + m * 0.02 * h, hy - 0.08 * h, x + 0.1 * h + m * 0.02 * h, hy + 0.06 * h, { fill: "#D9A21B" });
  c.oval(x - 0.05 * h + m * 0.02 * h, hy - 0.06 * h, x - 0.01 * h + m * 0.02 * h, hy - 0.02 * h, { fill: "#FFF3C4" });
}

/** Raketenflug: Startrampe mit Fangturm, Countdown, Start, Stufentrennung, Booster wird aufgefangen,
 *  Flug durchs All und Landung (bzw. Umlaufbahn um einen Gasplaneten). */
const ROCKET_WASH = [["Die Putzkolonne rückt an!", 3.5], ["Hebebühnen hoch, Seile runter!", 2.0], ["Einschäumen", 3.5],
  ["Schrubben", 4.0], ["Abspülen", 2.5], ["Blitzblank!", 3.0], ["Die Putzkolonne fährt ab", 2.5]];
const ROCKET_WASH_T = ROCKET_WASH.reduce((a, [, d]) => a + d, 0);
const WASH_LIFTS = [-16, -24, -32, -40];       // Hebebühnen-Wagen links neben der Rakete
const WASH_VANS = [-56, -68, -82];             // Busse der Putzkolonne und der Schaumwagen
const CLEANER_LOOK = { shirt: "#F2B233", pants: "#2B6CB0", size: 1.0, hat: true };

/** [Name, Fortschritt 0…1, Index] der Raketenwäsche zur Zeit t. */
function rocketWashPhase(t) {
  let start = 0;
  for (let i = 0; i < ROCKET_WASH.length; i++) {
    const [name, d] = ROCKET_WASH[i];
    if (t < start + d) return [name, (t - start) / d, i];
    start += d;
  }
  return [ROCKET_WASH[ROCKET_WASH.length - 1][0], 1, ROCKET_WASH.length - 1];
}

function cleanerLook(i) {
  return { ...CLEANER_LOOK, skin: SKIN[Math.floor(rnd(i, 901) * SKIN.length) % SKIN.length], hair: HAIR[Math.floor(rnd(i, 902) * HAIR.length) % HAIR.length] };
}

/** Reinigungskraft in gelber Weste mit langer Bürste; side: Richtung der Bürste, reach: Bürste nach oben. */
function drawCleaner(c, x, yf, h, i, t, scrub = true, walking = false, side = -1, reach = 0) {
  drawPerson(c, x, yf, h, cleanerLook(i), walking ? "walk" : "stand", t * 9 + i);
  const hx = x + side * 0.16 * h, hy = yf - 0.62 * h;
  const wob = scrub ? Math.sin(t * 11 + i * 1.3) * 0.12 * h : 0;
  const bx = hx + side * (0.55 - 0.3 * reach) * h, by = hy - (0.35 + 0.9 * reach) * h + wob;
  c.line([[hx, hy], [bx, by]], { fill: "#8B5A2B", width: Math.max(1, 0.05 * h) });
  c.oval(bx - 0.1 * h, by - 0.1 * h, bx + 0.1 * h, by + 0.1 * h, { fill: "#3D8BD4", outline: "#2B6CB0" });
}

/** Bus der Putzkolonne bzw. Schaumwagen; Fahrtrichtung rechts. */
function drawWashVan(c, V, x, kind) {
  if (kind === "tank") {
    fpoly(c, [V.p(x - 5, 1.2), V.p(x + 2.5, 1.2), V.p(x + 2.5, 4.6), V.p(x - 5, 4.6)], "#FFFFFF");
    c.oval(V.x(x - 5.4), V.y(4.9), V.x(x + 2.9), V.y(1.0), { fill: "#7FC8F2", outline: "#3D8BD4", width: Math.max(1, 0.2 * V.u) });
  } else {
    fpoly(c, [V.p(x - 5, 1.2), V.p(x + 2.5, 1.2), V.p(x + 2.5, 4.4), V.p(x - 5, 4.4)], "#F2B233");
    for (let k = 0; k < 3; k++) {
      const [bx, by] = V.p(x - 3.8 + k * 1.6, 3.0), r = (0.45 + 0.15 * k) * V.u;
      c.oval(bx - r, by - r, bx + r, by + r, { fill: "#FFFFFF", outline: "#7FB2D0" });
    }
  }
  fpoly(c, [V.p(x + 2.5, 1.2), V.p(x + 5, 1.2), V.p(x + 5, 3.4), V.p(x + 4, 4.4), V.p(x + 2.5, 4.4)], "#E6E9EC");
  fpoly(c, [V.p(x + 3.2, 2.8), V.p(x + 4.6, 2.8), V.p(x + 4.0, 3.9), V.p(x + 3.2, 3.9)], "#2B3A4A");
  for (const wx of [x - 3.2, x + 3.4]) {
    const [cx, cy] = V.p(wx, 0.7), r = 0.75 * V.u;
    c.oval(cx - r, cy - r, cx + r, cy + r, { fill: "#2B2B2B" });
  }
}


class RocketScreen extends Screen {
  constructor(app, index, direction = 0, linesScreen = null) {
    super(app);
    this.kind = "rakete";
    this.index = index;
    this.linesScreen = linesScreen;
    this.line = app.data.lines.rakete[index];
    this.dest = app.data.space.targets[index];
    this.home = app.data.space.home;
    this.direction = direction;
    this.clean = false;        // nach dem Putzen glänzt die Rakete, nach dem nächsten Start ist sie wieder schmutzig
    this.wash = null;          // Putzkolonne bei der Arbeit (Taste W)
    this.startPad();
  }

  startPad() {
    this.phase = "pad";
    this.t0 = now();
    this.boost = 0;
    this.burn = 0;             // bis dahin feuern die Triebwerke im All (nach ▶▶)
    this.door = null;          // Luke offen: Astronauten steigen ein/aus, gehen hinaus oder schweben
    this.zoomF = 0;
    this.fact = 0;
    this.crewOut = false;      // Astronauten draußen (auf dem Boden bzw. beim Weltraumspaziergang)
    this.caught = false;
    const what = this.inOrbit() ? "Triebwerke" : "Countdown";
    this.message = [`Starship fliegt ${this.target.to}! Ö: Astronauten · ▼: ${what}`, now() + 4];
  }

  // --- Zustand ---
  get origin() { return this.direction === 0 ? this.home : this.dest; }
  get target() { return this.direction === 0 ? this.dest : this.home; }
  /** Startet die ganze Rakete (mit Booster)? Nur auf der Erde. */
  stack() { return this.direction === 0; }
  /** Steht das Raumschiff gerade in einer Umlaufbahn um einen Gasplaneten? */
  inOrbit() {
    const early = ["pad", "countdown", "launch"].includes(this.phase);
    const body = early ? this.origin : this.target;
    return !body.land && ["pad", "countdown", "launch", "landing", "arrived"].includes(this.phase);
  }
  get t() { return now() - this.t0 + (this.phase === "cruise" ? this.boost : 0); }
  countLen() { return ROCKET_COUNT_T[this.stack() ? 0 : 1]; }
  launchLen() {
    if (this.stack()) return ROCKET_LAUNCH_T;
    return !this.origin.land ? ORBIT_LEAVE_T : SHIP_LAUNCH_T;
  }
  cruiseLen() { return Math.max(6, Math.min(18, 6 + 2.4 * Math.log10(Math.max(1, this.dest.days)))); }
  landLen() { return this.target.land ? ROCKET_LAND_T : ORBIT_T; }
  progress() {
    const t = this.t;
    if (["launch", "staging", "catch"].includes(this.phase)) return 0.03;
    if (this.phase === "cruise") return 0.03 + 0.94 * Math.min(1, t / this.cruiseLen());
    if (this.phase === "landing") return 0.97 + 0.03 * Math.min(1, t / this.landLen());
    return this.phase === "arrived" ? 1 : 0;
  }
  say(text, seconds = 2.5) { this.message = [text, now() + seconds]; }
  setPhase(phase) { this.phase = phase; this.t0 = now(); this.boost = 0; }
  onGround() { return this.phase === "pad" || this.phase === "arrived"; }
  atEarth() { return (this.phase === "pad" && this.direction === 0) || (this.phase === "arrived" && this.direction === 1); }

  // --- Aktionen ---
  /** ▼ / Leertaste: Countdown starten; im All schneller fliegen. */
  go() {
    const app = this.app;
    if (this.wash) this.say("Erst fertig putzen!", 2);
    else if (this.door) this.say("Erst die Luke schließen: Taste Ö", 2);
    else if (this.phase === "pad") {
      if (this.crewOut) this.say("Erst müssen alle Astronauten zurück an Bord: Taste Ö", 2.5);
      else {
        this.setPhase("countdown");
        const n = Math.floor(this.countLen());
        const words = ["eins", "zwei", "drei", "vier", "fünf"].slice(0, n).reverse().join(", ");
        this.say("Countdown!", 1.5);
        app.sound.speak(words[0].toUpperCase() + words.slice(1) + " – Zündung!");
      }
    } else if (this.phase === "cruise") {
      this.boost += 0.15 * this.cruiseLen();
      this.burn = now() + 0.8;
      this.say("Triebwerke an – schneller!", 1.5);
    } else if (this.phase === "arrived") {
      this.say(this.direction === 0 ? "Rückflug zur Erde? Drücke R." : `Nochmal ${this.dest.to}? Drücke R.`, 2.5);
    }
    app.animate();
  }

  doorMode() {
    if (this.inOrbit()) return "space";
    if (this.atEarth()) return "tower";
    return "surface";
  }

  /** Taste Ö: Luke auf – Astronauten steigen ein und aus, gehen auf dem Boden spazieren oder ins All. */
  toggleOpen() {
    const app = this.app, tn = now();
    if (this.wash) this.say("Während die Putzkolonne putzt, bleibt die Luke zu!", 2);
    else if (!this.onGround()) this.say("Während des Flugs bleibt die Luke zu!", 2);
    else if (this.door) {
      const d = this.door;
      if (d.closing !== null) return;
      if (tn < d.done) this.say("Moment – die Astronauten sind noch unterwegs!", 2);
      else {
        d.closing = tn;
        if (d.mode === "tower") d.doneClose = tn + 0.6;
        else {
          d.doneClose = tn + d.span;
          this.say("Alle wieder an Bord!", 2.5);
        }
      }
    } else {
      const mode = this.doorMode();
      let way, span;
      if (mode === "tower") {
        way = this.phase === "pad" ? "in" : "out";
        span = 0.6 + CREW_T * 3 + 2.2;
        this.say(way === "in" ? "Die Astronauten steigen über den Zugangsarm ein." : "Die Astronauten steigen über den Turm aus.", 3);
      } else if (mode === "space") {
        way = "space"; span = 3.5;
        this.say("Weltraumspaziergang! Die Astronautin ist mit einer Leine gesichert.", 3);
      } else {
        way = "surface"; span = SURFACE_OUT_T;
        this.say("Die Astronauten fahren mit dem Aufzug hinunter.", 3);
      }
      this.door = { t0: tn, closing: null, mode, way, span, done: tn + span };
    }
    app.animate();
  }

  zoomTarget() { return this.door && this.door.mode !== "space" && this.door.closing === null ? 1 : 0; }

  announce() {
    const tg = this.target, name = tg.name, ph = this.phase;
    let text, show;
    if (this.wash) text = show = "Die Putzkolonne putzt die Rakete von oben bis unten blitzeblank!";
    else if (ph === "pad") {
      text = this.stack()
        ? `Willkommen an Bord von Starship! Heute fliegen wir ${tg.to}, ${tg.kind}. Die Reise dauert etwa ${travelText(this.dest.days)}. ` +
          "Unten schiebt der Booster Super Heavy mit 33 Triebwerken, oben sitzt das Raumschiff Starship. Bitte anschnallen!"
        : `Bereit zum Rückflug zur Erde! Die Reise dauert etwa ${travelText(this.dest.days)}.`;
      show = `Flug ${tg.to}`;
    } else if (ph === "countdown") text = show = "Countdown läuft – gleich zünden die Triebwerke!";
    else if (ph === "launch") text = show = this.stack() ? "33 Triebwerke schieben uns ins All!" : "Abheben! Wir starten zurück zur Erde.";
    else if (ph === "staging") text = show = "Stufentrennung! Das Raumschiff fliegt allein weiter, der Booster kehrt um.";
    else if (ph === "catch") text = show = "Der Booster fliegt zurück zum Fangturm. Die Greifarme fangen ihn auf!";
    else if (ph === "cruise") {
      const p = Math.min(1, this.t / this.cruiseLen());
      const rest = Math.max(1, Math.round(this.dest.days * (1 - p)));
      const far = Math.max(1000, this.dest.km * (this.direction === 0 ? p : 1 - p));
      const toName = tg.to.includes(" ") ? tg.to.slice(tg.to.indexOf(" ") + 1) : name;
      text = `Hier spricht eure Kommandantin. Wir sind ${kmText(far, true)} von der Erde entfernt. Noch etwa ${travelText(rest)} bis ${toName}.`;
      const facts = this.dest.facts;
      if (this.direction === 0 && facts.length) {
        text += " Wusstest du schon? " + facts[this.fact % facts.length];
        this.fact++;
      }
      show = `Noch ${travelText(rest)} – ${kmText(far)} von der Erde`;
    } else if (ph === "landing") {
      text = show = !tg.land ? `Wir schwenken in eine Umlaufbahn um den ${name} ein.`
        : this.direction === 1 ? "Gleich landen wir auf der Erde. Der Fangturm fängt uns auf!" : `Wir landen gleich ${tg.at}. Festhalten!`;
    } else {
      const facts = tg.facts.concat([tg.gravity_text, `Die Temperatur: ${tg.temp}.`]);
      text = show = facts[this.fact % facts.length];
      this.fact++;
    }
    this.app.sound.speak(text);
    this.say(show, 4);
    this.app.animate();
  }

  welcomeText() {
    const tg = this.target;
    if (this.direction === 1) return "Willkommen zurück auf der Erde! Der Fangturm hat Starship sicher aufgefangen.";
    if (!tg.land) return `Wir kreisen jetzt um den ${tg.name}! ${tg.facts[0]}`;
    return `Willkommen ${tg.at}! ${tg.facts[0]} ${tg.gravity_text}`;
  }

  /** Taste R: vom Ziel zurück zur Erde (bzw. auf der Erde nochmal hin). */
  returnFlight() {
    if (this.phase !== "arrived") {
      this.say("Erst ankommen – dann geht es zurück.", 2);
      this.app.animate();
      return;
    }
    if (this.wash) {
      this.say("Erst fertig putzen!", 2);
      this.app.animate();
      return;
    }
    if (this.door || this.crewOut) {
      this.say("Erst müssen alle Astronauten an Bord: Taste Ö", 2.5);
      this.app.animate();
      return;
    }
    this.app.sound.stop();
    this.direction = 1 - this.direction;
    this.startPad();
    this.app.redraw();
    this.app.animate();
  }

  back() {
    this.app.sound.stop();
    this.app.show(this.linesScreen || new LinesScreen(this.app, "rakete", this.index));
  }

  key(k, char) {
    const ch = (char || "").toLowerCase();
    if (DOOR_KEYS.has(char)) this.toggleOpen();
    else if (KEYS_NEXT.has(k) || KEYS_OK.has(k)) this.go();
    else if (KEYS_BACK.has(k)) this.back();
    else if (ch === "v") this.announce();
    else if (ch === "r") this.returnFlight();
    else if (ch === "w") this.washRocket();
  }

  tick() {
    const tn = now(), t = this.t;
    if (this.wash) {
      const wt = this.washT(), name = rocketWashPhase(wt)[0];
      if (name !== this.wash.said) {
        this.wash.said = name;
        this.say(name.endsWith("!") ? name : name + " …", 3);
        if (name === "Die Putzkolonne rückt an!") this.app.sound.speak("Die Putzkolonne rückt an und putzt die Rakete blitzeblank!");
        else if (name === "Blitzblank!") this.app.sound.speak("Blitzblank! Die Rakete glänzt wie neu.");
      }
      if (wt >= ROCKET_WASH_T) {
        this.wash = null;
        this.clean = true;
        this.say("Blitzblank! Die Rakete glänzt wie neu.", 3);
      }
      return true;
    }
    const z = this.zoomTarget();
    if (Math.abs(this.zoomF - z) > 1e-3) this.zoomF += Math.max(-0.06, Math.min(0.06, z - this.zoomF));
    const d = this.door;
    if (d) {
      if (d.closing !== null && tn >= d.doneClose) {
        this.door = null;
        this.crewOut = false;
      } else if (d.closing === null && tn >= d.done && d.mode !== "tower") this.crewOut = true;
      return true;
    }
    if (this.phase === "countdown" && t >= this.countLen()) {
      this.setPhase("launch");
      this.clean = false;
      this.app.sound.play("jet");
      this.say(this.stack() ? "Abheben!" : "Zündung – wir starten!", 2.5);
    } else if (this.phase === "launch" && t >= this.launchLen()) {
      if (this.stack()) {
        this.setPhase("staging");
        this.say("Stufentrennung!", 3);
      } else {
        this.setPhase("cruise");
        this.burn = now() + 1.5;
        this.say("Kurs auf die Erde!", 3);
      }
    } else if (this.phase === "staging" && t >= STAGING_T) {
      this.setPhase("catch");
      this.say("Der Booster fliegt zurück zum Fangturm …", 3);
    } else if (this.phase === "catch") {
      if (t >= CATCH_AT && !this.caught) {
        this.caught = true;
        this.say("Gefangen! Der Fangturm hat Super Heavy aufgefangen.", 3.5);
        this.app.sound.speak("Gefangen! Der Fangturm hat den Booster aufgefangen.");
      }
      if (t >= CATCH_T) {
        this.caught = false;
        this.setPhase("cruise");
        this.burn = now() + 1.5;
        this.say(`Starship fliegt weiter ${this.target.to}!`, 3);
      }
    } else if (this.phase === "cruise" && t >= this.cruiseLen()) {
      this.setPhase("landing");
      this.say(this.target.land ? `Anflug ${this.target.to}!` : `Ankunft am ${this.target.name}!`, 3);
    } else if (this.phase === "landing" && t >= this.landLen()) {
      this.setPhase("arrived");
      this.fact = 1;
      this.say(this.direction === 1 ? "Willkommen zurück auf der Erde!" : this.target.land ? `Willkommen ${this.target.at}!`
        : `Umlaufbahn um den ${this.target.name} erreicht!`, 4);
      this.app.sound.speak(this.welcomeText());
    }
    if (["countdown", "launch", "staging", "catch", "cruise", "landing"].includes(this.phase)) return true;
    const body = this.phase === "arrived" ? this.target : this.origin;
    const anim = (body.features || []).some(f => ["staubteufel", "ausbruch", "geysir", "nieselregen"].includes(f)) || this.inOrbit();
    return anim || tn < this.message[1] || Math.abs(this.zoomF - z) > 1e-3;
  }

  // --- Putzkolonne (Taste W, am Weltraumbahnhof) ---
  washT() { return this.wash ? now() - this.wash.t0 : null; }

  /** Taste W: Am Weltraumbahnhof rückt die Putzkolonne an und putzt die Rakete blitzeblank. */
  washRocket() {
    if (this.wash) this.say("Die Putzkolonne ist schon bei der Arbeit!", 2);
    else if (!this.atEarth()) this.say("Die Putzkolonne gibt es nur am Weltraumbahnhof auf der Erde.", 2.5);
    else if (this.door) this.say("Erst die Luke schließen: Taste Ö", 2);
    else {
      this.wash = { t0: now(), said: null };
      this.app.sound.play("bus");
    }
    this.app.animate();
  }

  /** Stelle auf der Rakete (für Schmutz, Schaum und Glitzern), in Weltkoordinaten. */
  washSpot(i, salt, base, top) {
    const y = base + 2 + (top - base - 6) * rnd(i, salt);
    let half = 4.2;
    if (y > top - 16) half = 0.9 * noseR(34 + (y - (top - 16)));
    return [(-1 + 2 * rnd(i, salt + 1)) * half, y];
  }

  /** Schmutz und Ruß auf der Rakete, beim Waschen Schaum. */
  drawRocketDirt(c, V, st) {
    const base = st.base, top = st.top;
    if (base === null || !["pad", "countdown", "arrived"].includes(this.phase)) return;
    const wt = this.washT();
    const [, f, step] = wt !== null ? rocketWashPhase(wt) : ["", 0, -1];
    if (!this.clean) {
      const gone = step < 3 ? 0 : step === 3 ? f : 1;
      for (let i = 0; i < 40; i++) {
        if (rnd(i, 913) < gone) continue;
        const [x, y] = this.washSpot(i, 911, base, top), r = (0.6 + 0.9 * rnd(i, 914)) * V.u, [px, py] = V.p(x, y);
        c.oval(px - r, py - r * 0.8, px + r, py + r * 0.8, { fill: "#6B5A48" });
      }
      for (let k = 0; k < 10; k++) {                                         // Ruß über den Triebwerken
        if (rnd(k, 915) < gone) continue;
        const [px, py] = V.p(-3.6 + 0.8 * k, base + 1.5 + 2.5 * rnd(k, 916)), r = (1.0 + 0.8 * rnd(k, 917)) * V.u;
        c.oval(px - r, py - r, px + r, py + r, { fill: "#3A332C" });
      }
    }
    const amount = step === 2 ? f : step === 3 ? 1 : step === 4 ? 1 - f : 0;
    for (let i = 0; i < 80; i++) {
      if (rnd(i, 923) >= amount) continue;
      const [x, y] = this.washSpot(i, 921, base, top), r = (1.1 + 1.3 * rnd(i, 924)) * V.u, [px, py] = V.p(x, y);
      c.oval(px - r, py - r, px + r, py + r, { fill: "#FBFDFF", outline: "#D8E6F2" });
    }
    if (step === 5) {                                                        // Glitzern
      for (let i = 0; i < 22; i++) {
        const [x, y] = this.washSpot(i, 931, base, top), [px, py] = V.p(x, y);
        const r = (1.2 + 1.8 * Math.abs(Math.sin(wt * 6 + i))) * V.u;
        fpoly(c, [[px, py - r], [px + r * 0.25, py - r * 0.25], [px + r, py], [px + r * 0.25, py + r * 0.25],
          [px, py + r], [px - r * 0.25, py + r * 0.25], [px - r, py], [px - r * 0.25, py - r * 0.25]], "#FFE27A");
      }
    }
  }

  /** Putzkolonne: Busse, Hebebühnen, Reinigungskräfte am Seil und am Boden. */
  drawWashCrew(c, V, st) {
    const wt = this.washT();
    if (wt === null || st.base === null) return;
    const base = st.base, top = st.top;
    const [, , step] = rocketWashPhase(wt);
    const working = step >= 2 && step <= 4;
    const drive = -150 * (1 - smooth(wt / 3.5)) - 150 * smooth((wt - 18.5) / 2.5);
    const h = 3.2 * V.u;
    WASH_VANS.forEach((x, k) => drawWashVan(c, V, x + drive, k === 2 ? "tank" : "van"));
    if (step === 2) {                                                        // Schaumkanone
      const sx = WASH_VANS[2] + drive + 1, sy = 5.0;
      for (let i = 0; i < 40; i++) {
        const u = (rnd(i, 941) + wt * 0.8) % 1, ty = base + (top - base) * (0.1 + 0.5 * rnd(i, 942));
        const [qx, qy] = V.p(sx + (-5 - sx) * u, sy + (ty - sy) * u + 25 * u * (1 - u)), r = (0.6 + 0.8 * rnd(i, 943)) * V.u;
        c.oval(qx - r, qy - r, qx + r, qy + r, { fill: "#FBFDFF", outline: "#D8E6F2" });
      }
    }
    const e = smooth((wt - 3.5) / 2.0) * (1 - smooth((wt - 15.5) / 2.0));   // Hebebühnen
    WASH_LIFTS.forEach((tx, i) => {
      const x = tx + drive, hi = base + (top - base) * (0.1 + 0.22 * i);
      const bx = x + 1.5 + (-7.6 - x - 1.5) * e, by = 4.6 + (hi - 4.6) * e;
      fline(c, [V.p(x - 1, 3.6), V.p(bx - 0.4, by)], "#F2B233", 0.9 * V.u);
      fline(c, [V.p(x - 1, 3.6), V.p(bx - 0.4, by)], "#C98A12", 0.3 * V.u);
      fpoly(c, [V.p(x - 4, 1.2), V.p(x + 2.4, 1.2), V.p(x + 2.4, 3.6), V.p(x - 4, 3.6)], "#E05A2B");
      fpoly(c, [V.p(x + 2.4, 1.2), V.p(x + 4.6, 1.2), V.p(x + 4.6, 3.2), V.p(x + 3.6, 4.2), V.p(x + 2.4, 4.2)], "#E6E9EC");
      fpoly(c, [V.p(x + 3.0, 2.7), V.p(x + 4.3, 2.7), V.p(x + 3.7, 3.7), V.p(x + 3.0, 3.7)], "#2B3A4A");
      for (const wx of [x - 2.8, x + 3.2]) {
        const [cx, cy] = V.p(wx, 0.7);
        c.oval(cx - 0.75 * V.u, cy - 0.75 * V.u, cx + 0.75 * V.u, cy + 0.75 * V.u, { fill: "#2B2B2B" });
      }
      fpoly(c, [V.p(bx - 1.7, by - 0.2), V.p(bx + 1.7, by - 0.2), V.p(bx + 1.7, by + 0.2), V.p(bx - 1.7, by + 0.2)], "#C46A1E");
      for (let k = 0; k < 2; k++) {
        const [px, py] = V.p(bx - 0.75 + 1.5 * k, by + 0.2);
        drawCleaner(c, px, py, h, 10 + 2 * i + k, wt, working, false, 1, 0.25 + 0.3 * k);
      }
      fpoly(c, [V.p(bx - 1.7, by + 0.2), V.p(bx + 1.7, by + 0.2), V.p(bx + 1.7, by + 1.2), V.p(bx - 1.7, by + 1.2)], "#F28C28",
        "#C46A1E", Math.max(1, 0.15 * V.u));
      if (step === 4) {                                                      // Wasserstrahl
        for (let d = 0; d < 10; d++) {
          const u = (d / 10 + wt * 1.5) % 1, [px, py] = V.p(bx + 1.7 + (-4.5 - bx - 1.7) * u, by + 1.8 + 0.8 * u * (1 - u)), r = 0.35 * V.u;
          c.oval(px - r, py - r, px + r, py + r, { fill: "#7FC8F2" });
        }
      }
    });
    if (wt >= 3.5 && wt < 17.5) {                                            // Reinigungskräfte am Seil
      const down = smooth((wt - 3.5) / 2.5) * (1 - smooth((wt - 15.5) / 2.0));
      for (let j = 0; j < 5; j++) {
        const y = top - 1 - (top - base - 12) * (0.12 + 0.17 * j) * down, x = 6.2 + 0.25 * Math.sin(wt * 2 + j);
        const anchor = Math.min(top + 6, TOWER_TOP);
        fline(c, [V.p(6.4, anchor), V.p(x, y + 2.2)], "#E53E3E", 0.12 * V.u);
        const [px, py] = V.p(x, y);
        drawCleaner(c, px, py, h, 30 + j, wt, working, false, -1, 0.1);
      }
    }
    if (wt < 2.0 || wt > 19.5) return;
    for (let k = 0; k < 7; k++) {                                            // Reinigungskräfte am Boden
      const home = WASH_VANS[k % 3] + 2 + drive, work = -11 + 3.4 * k;
      const goIn = smooth((wt - 2.5 - 0.15 * k) / 2.0), goOut = smooth((wt - 16 - 0.15 * k) / 2.0);
      const x = goOut > 0 ? work + (home - work) * goOut : home + (work - home) * goIn;
      const walking = (goIn > 0 && goIn < 1) || (goOut > 0 && goOut < 1);
      const [px, py0] = V.p(x, 0), py = py0 + (0.8 + 0.8 * (k % 2)) * V.u;
      drawCleaner(c, px, py, h, k, wt, working && !walking, walking, work < 0 ? 1 : -1, 0.7);
    }
  }

  // --- Zeichnen ---
  draw(c, w, h) {
    const app = this.app, s = app.s;
    const hh0 = HEADER_H * s, panelW = Math.min(430 * s, w * 0.38);
    const x1 = 0, y1 = hh0, x2 = w - panelW, y2 = h, ph = this.phase;
    if (ph === "cruise") this.drawCruise(c, x1, y1, x2, y2, w);
    else if (ph === "staging") this.drawStaging(c, x1, y1, x2, y2, w);
    else if (this.inOrbit()) this.drawOrbit(c, x1, y1, x2, y2, w);
    else this.drawGround(c, x1, y1, x2, y2, w);
    const color = this.line.color;
    const [hh, left] = header(app, c, w, color, () => this.back());
    const bx = left + 30 * s;
    const bw = drawBadge(c, bx, hh / 2, this.dest.name, color, "rakete", 64 * s, app.font(30, "bold"), 5 * s);
    const tf = app.font(28, "bold");
    c.text(bx + bw + 30 * s, hh / 2, fitText(tf, `${this.origin.name} → ${this.target.name}`, w - (bx + bw + 60 * s)),
      tf, textColorFor(color), "w");
    this.drawPanel(c, w, h, w - panelW, hh);
  }

  sky(c, x1, y1, x2, y2, top, bottom, stars) {
    const bands = 12;
    for (let i = 0; i < bands; i++) {
      c.rect(x1, y1 + (y2 - y1) * i / bands, x2, y1 + (y2 - y1) * (i + 1) / bands + 1, mix(top, bottom, i / (bands - 1)));
    }
    if (stars > 0) {
      const s = this.app.s;
      for (let i = 0; i < Math.floor(90 * stars); i++) {
        const sx = x1 + (x2 - x1) * rnd(i, 41), sy = y1 + (y2 - y1) * rnd(i, 42), r = (0.8 + 1.4 * rnd(i, 43)) * s;
        c.oval(sx - r, sy - r, sx + r, sy + r, { fill: i % 5 ? "#FFF7D6" : "#CFE0FF" });
      }
    }
  }

  /** Was am Boden zu sehen ist (Himmelskörper, Rakete, Arme, Rauch …) je nach Phase. */
  groundState() {
    const ph = this.phase, t = this.t;
    const st = { body: this.origin, stack: false, ship: null, booster: null, space: 0, arm: null, crewArm: null,
      dust: 0, smoke: 0, cam: 0, camx: 0, alt: null, glow: 0 };
    const earth = b => b === this.home;
    if (["pad", "countdown", "launch"].includes(ph)) {
      const body = this.origin;
      st.body = body;
      if (this.stack()) {
        let lift = 0, fl = 0;
        if (ph === "launch") {
          lift = t < 1 ? 0 : 3.5 * (t - 1) ** 2.7;
          st.smoke = Math.min(1, t / 1.5);
          st.space = smooth((t - 3.5) / 6.5);
          const f = Math.max(0, (t - 1) / 9);
          st.alt = [65 * f ** 2, 5800 * f ** 1.3];
          fl = 40 + 25 * smooth(t / 4);
        } else if (ph === "countdown") {
          st.smoke = smooth((t - (this.countLen() - 1.2)) / 1.2) * 0.6;
          fl = 30 * smooth((t - (this.countLen() - 0.8)) / 0.8);
        }
        const ang = ph === "launch" ? 20 * smooth((t - 4.5) / 5.5) : 0;
        const x = lift * Math.tan(rad(ang)) * 0.5;
        st.booster = [x, MOUNT_H + lift, ang, fl];
        st.stack = true;
        st.cam = Math.max(0, lift - 35);
        st.camx = x;
        st.arm = [MOUNT_H + BOOSTER_PIN + 14, 62];
        st.crewArm = ph === "pad" ? MOUNT_H + BOOSTER_H + HATCH_Y - 0.6 : null;
      } else {
        let lift = 0, fl = 0;
        if (ph === "launch") {
          lift = t < 0.8 ? 0 : 4 * (t - 0.8) ** 2.7;
          fl = 26;
          if (body.atmo) st.space = smooth((t - 2) / 5);
          st.dust = Math.min(1, t / 1) * Math.max(0, 1 - lift / 120);
          const f = Math.max(0, (t - 0.8) / 6.2);
          st.alt = [40 * f ** 2, 4000 * f ** 1.3];
        } else if (ph === "countdown") {
          fl = 18 * smooth((t - (this.countLen() - 0.6)) / 0.6);
        }
        st.ship = [0, LEG_DROP + lift, 0, fl, true];
        st.cam = Math.max(0, lift - 30);
      }
    } else if (ph === "catch") {
      st.body = this.home;
      const y = t < CATCH_AT ? CATCH_BASE + 900 * (1 - t / CATCH_AT) ** 2 : CATCH_BASE;
      const sway = t < CATCH_AT ? 0 : 1.2 * Math.sin((t - CATCH_AT) * 5) * Math.exp(-(t - CATCH_AT) * 1.6);
      const fl = t < 2 || t > CATCH_AT + 0.05 ? 0 : 18 + 10 * (1 - t / CATCH_AT);
      st.booster = [0, y, sway, fl];
      st.arm = [CATCH_BASE + BOOSTER_PIN, 55 * (1 - smooth((t - (CATCH_AT - 0.7)) / 0.8))];
      st.smoke = 0.4 * smooth((t - 4) / 1.2) * (1 - smooth((t - CATCH_AT - 0.5) / 2));
    } else {                                                                   // Landung oder angekommen
      const body = this.target, earthy = earth(body);
      st.body = body;
      const final = earthy ? CATCH_BASE : LEG_DROP;
      const k = earthy ? 1 : GROUND_SCALE;                                     // ohne Turm ist die Ansicht näher dran
      if (ph === "landing") {
        st.cam = 260 * k * (1 - smooth(t / 5));
        let x, y, ang;
        // Bauchlandung: waagerecht, Hitzeschild nach unten – dann aufrichten und auf den Triebwerken landen
        if (t < 5) [x, y, ang] = [70 * k * (1 - smooth(t / 5.5)), k * (370 - 210 * smooth(t / 5)), -90];
        else if (t < 6.6) {
          const u = smooth((t - 5) / 1.6);
          [x, y, ang] = [70 * k * (1 - smooth(t / 5.5)), k * (160 - 40 * u), -90 * (1 - u)];
        } else {
          const u = Math.min(1, (t - 6.6) / (TOUCH_T - 6.6));
          [x, y, ang] = [0, final + (120 * k - final) * (1 - u) ** 2, 0];
        }
        const fl = t >= 5 && t < TOUCH_T ? 22 * (1 - 0.5 * smooth((t - 6.6) / 1.6)) : 0;
        if (body.atmo && t < 3.8) st.glow = smooth(t / 0.6) * (1 - smooth((t - 2.8) / 1));
        st.ship = [x, y, ang, fl, !earthy];
        if (!earthy) st.dust = smooth((t - 6.9) / 0.8) * (1 - smooth((t - TOUCH_T) / 0.8));
        else st.arm = [CATCH_BASE + SHIP_PIN, 55 * (1 - smooth((t - (TOUCH_T - 0.6)) / 0.7))];
      } else {
        st.ship = [0, final, 0, 0, !earthy];
        if (earthy) {
          st.arm = [CATCH_BASE + SHIP_PIN, 0];
          st.crewArm = CATCH_BASE + HATCH_Y - 0.6;
        }
      }
    }
    if (earth(st.body) && st.arm === null) st.arm = [MOUNT_H + BOOSTER_PIN + 14, 62];
    st.base = st.top = null;                                                 // Rakete von unten bis oben (zum Putzen)
    if (st.stack) { st.base = st.booster[1]; st.top = st.base + BOOSTER_H + SHIP_H; }
    else if (st.ship) { st.base = st.ship[1]; st.top = st.base + SHIP_H; }
    return st;
  }

  view(x1, y1, x2, y2, st) {
    const W = x2 - x1, H = y2 - y1;
    const u = Math.min(W / 150, 0.8 * H / 165) / (st.body === this.home ? 1 : GROUND_SCALE);
    let V = new View(x1 + 0.4 * W, y1 + 0.88 * H, u, st.camx, st.cam);
    const z = smooth(this.zoomF);
    if (z > 0 && this.door) {
      let fx, fy, ax, ay, uz;
      if (this.door.mode === "tower") {
        fy = (st.crewArm === null ? 60 : st.crewArm) + 2;
        uz = Math.min(W / 28, H / 20);
        [fx, ax, ay] = [8, x1 + 0.5 * W, y1 + 0.55 * H];
      } else {
        uz = Math.min(W / 52, 0.85 * H / 40);
        [fx, fy, ax, ay] = [14, 0, x1 + 0.42 * W, y1 + 0.9 * H];
      }
      V = new View(V.ax + (ax - V.ax) * z, V.ay + (ay - V.ay) * z, u + (uz - u) * z, V.fx + (fx - V.fx) * z, V.fy + (fy - V.fy) * z);
    }
    const wt = this.washT();
    if (wt !== null && st.top !== null) {
      // beim Putzen nah heran, langsam an der Rakete hinauf und wieder hinunter, zum Glitzern ganz heraus
      const z = smooth(wt / 1.5) * (1 - smooth((wt - 15.5) / 1.5));
      const pan = smooth((wt - 5) / 3) * (1 - smooth((wt - 11.5) / 3));
      const uz = Math.min(0.85 * H / 72, W / 105);
      const fx = -24, fy = Math.max(0, st.top - 0.8 * H / uz) * pan, ax = x1 + 0.56 * W, ay = y1 + 0.92 * H;
      V = new View(V.ax + (ax - V.ax) * z, V.ay + (ay - V.ay) * z, V.u + (uz - V.u) * z, V.fx + (fx - V.fx) * z, V.fy + (fy - V.fy) * z);
    }
    return V;
  }

  drawGround(c, x1, y1, x2, y2, fullX2) {
    const app = this.app, s = app.s, W = x2 - x1, H = y2 - y1;
    const st = this.groundState(), body = st.body, V = this.view(x1, y1, x2, y2, st);
    const tt = now() % 1000, earthy = body === this.home;
    const sky = body.sky || SPACE_SKY;
    const top = mix(sky[0], "#02030A", st.space), bottom = mix(sky[1], "#0A1430", st.space);
    const dark = parseInt(top.slice(1, 3), 16) + parseInt(top.slice(3, 5), 16) + parseInt(top.slice(5, 7), 16) < 120;
    this.sky(c, x1, y1, fullX2, y2, top, bottom, dark ? 1 : 0);
    const gy = V.y(0), sb = body.sky_body;
    if (sb && gy > y1) drawBody(c, sb.look, x1 + sb.x * W, y1 + sb.y * H + (gy - (y1 + 0.88 * H)) * 0.1, sb.r * H, sb.look !== "sonne", tt);
    const feats = body.features || [];
    if (earthy) {                                    // Wolken über dem Weltraumbahnhof (beim Start fliegt man hindurch)
      for (let i = 0; i < 10; i++) {
        const cy = V.y(260 + 520 * rnd(i, 501)), cx = x1 + W * (-0.1 + 1.3 * rnd(i, 502));
        if (y1 - 60 * s < cy && cy < y2 + 60 * s) drawCloud(c, cx, cy, (0.04 + 0.03 * rnd(i, 503)) * H, mix("#FFFFFF", top, st.space), mix("#E2E9F0", top, st.space));
      }
    }
    if (gy < y2 + 2 * H) {
      // Hintergrund am Horizont
      if (earthy) {
        c.rect(x1, gy - 0.025 * H, fullX2, gy, "#3E8FC9");
        c.line([[x1, gy - 0.025 * H], [fullX2, gy - 0.025 * H]], { fill: "#7FB8E6", width: Math.max(1, s) });
      } else {
        const n = 24, pts = [[x1, gy]];
        for (let k = 0; k <= n; k++) pts.push([x1 + (fullX2 - x1) * k / n, gy - (0.015 + 0.05 * rnd(k, 511 + body.code.length)) * H]);
        pts.push([fullX2, gy]);
        fpoly(c, pts, body.far);
        if (feats.includes("vulkan")) {
          const vx = x1 + 0.12 * W;
          fpoly(c, [[vx - 0.3 * W, gy], [vx - 0.06 * W, gy - 0.13 * H], [vx + 0.06 * W, gy - 0.13 * H], [vx + 0.3 * W, gy]], mix(body.far, body.rock, 0.3));
          fpoly(c, [[vx - 0.05 * W, gy - 0.125 * H], [vx + 0.05 * W, gy - 0.125 * H], [vx + 0.04 * W, gy - 0.13 * H], [vx - 0.04 * W, gy - 0.13 * H]], body.rock);
        }
        if (feats.includes("eisberge")) {
          for (let k = 0; k < 5; k++) {
            const bx = x1 + W * (0.05 + 0.2 * k), bh = (0.08 + 0.06 * rnd(k, 521)) * H;
            fpoly(c, [[bx - 0.1 * W, gy], [bx - 0.02 * W, gy - bh], [bx + 0.03 * W, gy - bh * 0.8], [bx + 0.11 * W, gy]], "#F4F0EA");
            fpoly(c, [[bx + 0.005 * W, gy - bh * 0.9], [bx + 0.03 * W, gy - bh * 0.8], [bx + 0.11 * W, gy], [bx + 0.03 * W, gy]], "#CFC4B6");
          }
        }
        if (feats.includes("ausbruch")) {
          const vx = x1 + 0.15 * W, vy = gy - 0.05 * H;
          fpoly(c, [[vx - 0.12 * W, gy], [vx - 0.02 * W, vy], [vx + 0.02 * W, vy], [vx + 0.12 * W, gy]], body.rock);
          for (let i = 0; i < 40; i++) {                                         // Schwefelfontäne
            const u = (rnd(i, 531) + tt * 0.35) % 1, a = rad(-90 + (rnd(i, 532) - 0.5) * 70), sp = 0.55 * H;
            const px = vx + Math.cos(a) * sp * u * 0.6, py = vy + Math.sin(a) * sp * u + 0.9 * H * u * u * 0.6;
            const r = (2 + 3 * rnd(i, 533)) * s;
            c.oval(px - r, py - r, px + r, py + r, { fill: mix("#F2E6A0", "#7FA8E0", u) });
          }
        }
        if (feats.includes("duenen")) {
          const pts2 = [[x1, gy + 0.004 * H]];
          for (let k = 0; k <= 40; k++) pts2.push([x1 + (fullX2 - x1) * k / 40, gy - 0.012 * H * (1 + Math.sin(k * 0.9 + 1.3))]);
          pts2.push([fullX2, gy + 0.004 * H]);
          fpoly(c, pts2, mix(body.ground, body.far, 0.4));
        }
      }
      c.rect(x1, gy, fullX2, y2 + 1, body.ground);
      const D = d => gy + d * 30 * V.u;                                          // Tiefe auf dem Boden
      if (earthy) this.drawSpaceport(c, V);
      for (const f of feats) this.drawFeature(c, f, body, V, D, gy, x1, fullX2, W, H, tt);
    }
    // Fangturm, Rakete, Greifarme
    if (earthy) {                                    // Turm steht auch, wenn der Boden aus dem Bild ist
      drawTower(c, V, "back", st.arm[0], st.arm[1]);
      drawMount(c, V);
    }
    if (st.smoke > 0 && earthy) {
      for (let i = 0; i < 26; i++) {
        const spread = (8 + 55 * rnd(i, 541)) * st.smoke;
        const sx = V.x(i % 2 ? spread : -spread), sy = V.y(2 + 10 * rnd(i, 542) * st.smoke);
        const r = (6 + 10 * rnd(i, 543)) * V.u * (0.4 + 0.6 * st.smoke);
        c.oval(sx - r, sy - r * 0.7, sx + r, sy + r * 0.7, { fill: mix("#F2F2F0", "#BFC4C9", rnd(i, 544)) });
      }
    }
    if (st.booster) {
      const [bx, by, ang, fl] = st.booster, F = V.frame(bx, by, ang);
      if (st.stack) drawStack(c, F, fl, tt, this.door ? 1 : 0);
      else drawBooster(c, F, fl, tt);
    }
    if (st.ship) {
      const [sx, sy, ang, fl, legs] = st.ship, F = V.frame(sx, sy, ang);
      if (st.glow > 0) {                                                         // Glühen beim Eintritt in die Atmosphäre
        for (const [k, col] of [[1.0, "#FF6B3D"], [0.7, "#FFB36B"], [0.4, "#FFE2B8"]]) {
          const L = (14 + 6 * Math.sin(tt * 23)) * st.glow * k;
          fpoly(c, F.pts([[-4.5, -1], [-4.5 - L, 6], [-4.5 - L * 1.2, 25], [-4.5 - L, 46], [-4.5, 50]]), col);
        }
      }
      const door = this.door ? 1 : 0;
      drawShip(c, F, fl, tt, door, legs);
    }
    this.drawRocketDirt(c, V, st);
    if (st.ship && this.door && this.door.mode === "surface") this.drawSurfaceCrew(c, V, body);
    if (st.dust > 0) {
      for (let i = 0; i < 22; i++) {
        const side = i % 2 ? 1 : -1, d = (6 + 34 * rnd(i, 551)) * st.dust, r = (3 + 5 * rnd(i, 552)) * V.u * st.dust;
        const px = V.x(side * d), py = V.y(1.5 + 4 * rnd(i, 553));
        c.oval(px - r, py - r * 0.6, px + r, py + r * 0.6, { fill: mix(body.ground, "#FFFFFF", 0.3) });
      }
    }
    if (earthy) {                                    // Turm steht auch, wenn der Boden aus dem Bild ist
      drawTower(c, V, "front", st.arm[0], st.arm[1], st.crewArm);
      if (this.door && this.door.mode === "tower") this.drawTowerCrew(c, V, st.crewArm);
      this.drawWashCrew(c, V, st);
    }
    if (feats.includes("nieselregen")) {
      for (let i = 0; i < 70; i++) {
        const x = x1 + (fullX2 - x1) * ((rnd(i, 561) + tt * 0.05) % 1), y = y1 + (y2 - y1) * ((rnd(i, 562) + tt * 0.5) % 1);
        c.line([[x, y], [x - 4 * s, y + 14 * s]], { fill: "#E8C690", width: Math.max(1, s) });
      }
    }
    this.drawCountdown(c, x1, y1, x2, y2);
    this.drawReadout(c, x1, y1, st.alt);
  }

  /** Weltraumbahnhof: Tanklager, Halle mit Schild. */
  drawSpaceport(c, V) {
    const app = this.app, s = app.s;
    for (const [x, r, h] of [[-95, 5, 26], [-83, 5, 22], [-71, 4, 30], [-60, 6, 20]]) {
      fpoly(c, [V.p(x - r, 0), V.p(x + r, 0), V.p(x + r, h), V.p(x - r, h)], "#E6E9EC");
      fpoly(c, [V.p(x + r * 0.4, 0), V.p(x + r, 0), V.p(x + r, h), V.p(x + r * 0.4, h)], "#C3C9D0");
      c.oval(V.x(x - r), V.y(h + r * 0.4), V.x(x + r), V.y(h - r * 0.4), { fill: "#F4F6F8" });
    }
    const [cx, cy] = V.p(-44, 7);
    c.oval(cx - 7 * V.u, cy - 7 * V.u, cx + 7 * V.u, cy + 7 * V.u, { fill: "#E6E9EC", outline: "#B9C1CA" });
    fpoly(c, [V.p(-130, 0), V.p(-104, 0), V.p(-104, 34), V.p(-130, 34)], "#B9C1CA");
    fpoly(c, [V.p(-127, 0), V.p(-107, 0), V.p(-107, 26), V.p(-127, 26)], "#7D8794");
    if (V.u * 26 > 70 * s) c.text(V.x(-117), V.y(30), "STARBASE", app.font(Math.max(9, Math.floor(V.u * 3.2 / s)), "bold"), "#1E2A38");
    fpoly(c, [V.p(30, 0), V.p(70, 0), V.p(70, 1.2), V.p(30, 1.2)], "#8C949E");
  }

  drawFeature(c, f, body, V, D, gy, x1, x2, W, H, tt) {
    const s = this.app.s, g = body.ground, rock = body.rock, u = V.u;
    const X0 = (x1 - V.ax) / u + V.fx - 30, span = (x2 - x1) / u + 60;
    let seed = 0;
    for (const ch of body.code) seed += ch.charCodeAt(0);
    if (f === "krater") {
      for (let i = 0; i < 9; i++) {
        const d = rnd(i, seed + 1), x = V.x(X0 + span * rnd(i, seed + 2)), y = D(0.1 + 0.9 * d);
        const r = (4 + 9 * rnd(i, seed + 3)) * u * (0.5 + 0.7 * d);
        c.oval(x - r, y - r * 0.22, x + r, y + r * 0.22, { fill: mix(g, "#FFFFFF", 0.18) });
        c.oval(x - r * 0.85, y - r * 0.15, x + r * 0.85, y + r * 0.2, { fill: darker(g, 0.78) });
      }
    } else if (f === "felsen") {
      for (let i = 0; i < 12; i++) {
        const d = rnd(i, seed + 11), x = V.x(X0 + span * rnd(i, seed + 12)), y = D(0.05 + 0.95 * d);
        const r = (0.8 + 2.2 * rnd(i, seed + 13)) * u * (0.6 + 0.6 * d);
        fpoly(c, [[x - r, y], [x - r * 0.6, y - r * 0.8], [x + r * 0.3, y - r], [x + r, y - r * 0.3], [x + r * 0.9, y]], rock);
        fpoly(c, [[x - r * 0.6, y - r * 0.8], [x + r * 0.3, y - r], [x + r * 0.1, y - r * 0.5]], mix(rock, "#FFFFFF", 0.25));
      }
    } else if (f === "spuren") {
      for (let i = 0; i < 14; i++) {
        const x = V.x(8 + i * 2.2), y = D(0.25 + 0.012 * i) + (i % 2 ? 2 * u : 0);
        c.oval(x - 0.5 * u, y - 0.2 * u, x + 0.5 * u, y + 0.2 * u, { fill: darker(g, 0.8) });
      }
    } else if (f === "staubteufel") {
      const x = V.x(X0 + span * ((0.7 + tt * 0.01) % 1));
      for (let k = 0; k < 8; k++) {
        const y = gy - k * 0.03 * H, r = (3 + k * 1.6 + Math.sin(tt * 6 + k) * 0.8) * u, dx = Math.sin(tt * 3 + k * 0.7) * 2 * u;
        c.oval(x - r + dx, y - r * 0.25, x + r + dx, y + r * 0.25, { fill: mix(g, "#F2D3B0", 0.5 + 0.05 * k) });
      }
    } else if (f === "flecken") {
      const cols = { IO: ["#C96A1E", "#4A3A2A", "#A0331E", "#F2E6A0"], TRIT: ["#9C7F78", "#6B5550"], PLUT: ["#B98A6A", "#8C5A40"] }[body.code] || [rock];
      for (let i = 0; i < 10; i++) {
        const d = rnd(i, seed + 21), x = V.x(X0 + span * rnd(i, seed + 22)), y = D(0.1 + 0.9 * d);
        const r = (5 + 10 * rnd(i, seed + 23)) * u * (0.5 + 0.6 * d);
        c.oval(x - r, y - r * 0.2, x + r, y + r * 0.2, { fill: cols[i % cols.length] });
      }
    } else if (f === "risse") {
      const col = body.code === "EURO" ? "#A0764F" : "#7FB2D0";
      for (let i = 0; i < 7; i++) {
        const ya = D(rnd(i, seed + 31)), yb = D(rnd(i, seed + 32)), xa = V.x(X0 + span * rnd(i, seed + 33));
        const pts = [];
        for (let k = 0; k < 7; k++) pts.push([xa + k * 0.06 * W, ya + (yb - ya) * k / 6 + Math.sin(k * 2.1 + i) * 3 * s]);
        fline(c, pts, col, 0.5 * u);
      }
    } else if (f === "rillen") {
      for (let i = 0; i < 6; i++) {
        const y = D(0.15 + 0.14 * i);
        c.line([[x1, y], [x2, y + 0.02 * H]], { fill: darker(g, 0.86), width: Math.max(1, 0.4 * u) });
      }
    } else if (f === "eis") {
      for (let i = 0; i < 10; i++) {
        const d = rnd(i, seed + 41), x = V.x(X0 + span * rnd(i, seed + 42)), y = D(0.1 + 0.9 * d);
        c.line([[x, y], [x + (4 + 8 * d) * u, y]], { fill: "#FFFFFF", width: Math.max(1, 0.4 * u) });
      }
    } else if (f === "seen") {
      for (let i = 0; i < 3; i++) {
        const x = V.x(X0 + span * (0.15 + 0.3 * i + 0.1 * rnd(i, seed + 51))), y = D(0.35 + 0.4 * rnd(i, seed + 52));
        const r = (16 + 14 * rnd(i, seed + 53)) * u;
        c.oval(x - r, y - r * 0.16, x + r, y + r * 0.16, { fill: "#3B3524" });
        c.oval(x - r * 0.6, y - r * 0.05, x + r * 0.2, y + r * 0.02, { fill: "#6B5E3E" });
      }
    } else if (f === "platten") {
      for (let i = 0; i < 8; i++) {
        const y = D(0.1 + 0.12 * i);
        c.line([[x1, y], [x2, y + (rnd(i, seed + 61) - 0.5) * 0.04 * H]], { fill: darker(g, 0.8), width: Math.max(1, 0.3 * u) });
      }
    } else if (f === "geysir") {
      const col = body.code === "TRIT" ? "#4A3F3C" : "#E8F4FF";
      for (let j = 0; j < 3; j++) {
        const gx = V.x(X0 + span * (0.55 + 0.15 * j)), gyy = D(0.2 + 0.2 * j), hgt = (0.35 + 0.15 * j) * H;
        for (let i = 0; i < 26; i++) {
          const uu = (rnd(i, seed + 71 + j) + tt * 0.6) % 1;
          const px = gx + (rnd(i, seed + 72) - 0.5) * 0.04 * W * uu + (body.code === "TRIT" ? uu * 0.06 * W : 0);
          const py = gyy - hgt * uu * (1.2 - 0.5 * uu), r = (1.5 + 3 * uu) * s;
          c.oval(px - r, py - r, px + r, py + r, { fill: col });
        }
      }
    }
  }

  /** Aufzug von der Luke hinunter, Astronauten hüpfen auf dem Boden herum. */
  drawSurfaceCrew(c, V, body) {
    const d = this.door, tn = now(), span = d.span;
    const tau = d.closing === null ? Math.min(tn - d.t0, span) : Math.max(0, span - (tn - d.closing));
    const lift = smooth(Math.min(1, tau / 2.5)), hatch = LEG_DROP + HATCH_Y, py = hatch - (hatch - 0.2) * lift;
    const x0 = 4.6, x1 = 9.4;
    fline(c, [V.p(x0 + 0.2, hatch + 3.6), V.p(x0 + 0.2, py + 0.4)], "#5A616B", 0.15 * V.u);
    fline(c, [V.p(x1 - 0.2, hatch + 3.6), V.p(x1 - 0.2, py + 0.4)], "#5A616B", 0.15 * V.u);
    fpoly(c, [V.p(x0, py), V.p(x1, py), V.p(x1, py + 0.5), V.p(x0, py + 0.5)], "#F2B233");
    const g = body.gravity, hopH = g < 0.9 ? Math.min(2.4, 0.35 / Math.max(g, 0.05)) : 0;
    const wander = d.closing === null && tn - d.t0 > span ? tn - d.t0 - span : 0;
    const H = 3.2 * V.u;
    for (let k = 0; k < 3; k++) {
      const walk = Math.max(0, Math.min(1, (tau - 2.5 - 0.5 * k) / 2));
      const spot = 14 + 7 * k;
      let x = 5.5 + 1.4 * k + (spot - 5.5 - 1.4 * k) * smooth(walk);
      const ph = tn * 3 + k * 1.7, moving = (walk > 0 && walk < 1) || wander > 0;
      if (wander > 0) x += 3 * Math.sin(wander * 0.6 + k * 2);
      let y = walk <= 0 ? py + 0.5 : 0;
      if (moving && walk > 0) y += hopH * Math.abs(Math.sin(ph * 0.8));
      drawAstronaut(c, V.x(x), V.y(y), H, ph * 2, moving && walk > 0, wander > 0 && Math.cos(wander * 0.6 + k * 2) < 0);
    }
  }

  /** Astronauten gehen über den Zugangsarm zwischen Turm und Luke. */
  drawTowerCrew(c, V, crewH) {
    const d = this.door;
    if (crewH === null) return;
    const tAll = now() - d.t0 - 0.6, H = 2.6 * V.u;
    let a = TOWER_X[0] - 0.5, b = 4.8;
    if (d.way === "out") [a, b] = [b, a];
    for (let k = 0; k < 4; k++) {
      const t = tAll - k * CREW_T;
      if (t < 0 || t > 2.2) continue;
      drawAstronaut(c, V.x(a + (b - a) * t / 2.2), V.y(crewH - 0.2), H, t * 9, true, b < a);
    }
  }

  drawCountdown(c, x1, y1, x2, y2) {
    if (this.phase !== "countdown") return;
    const t = this.t, n = Math.ceil(this.countLen() - t);
    if (n <= 0) return;
    const f = this.app.font(140, "bold"), k = 1 + 0.3 * (1 - ((this.countLen() - t) % 1));
    const cx = x1 + 0.72 * (x2 - x1), cy = y1 + 0.35 * (y2 - y1), s = this.app.s;
    c.text(cx + 6 * s, cy + 8 * s, String(n), f, "#1E2A38");
    c.text(cx, cy, String(n), f, k < 1.15 ? "#FFD54A" : "#FFFFFF");
  }

  drawReadout(c, x1, y1, alt) {
    if (!alt) return;
    const app = this.app, s = app.s;
    const text = `Höhe ${Math.round(alt[0])} km   ·   ${(Math.round(alt[1] / 100) * 100).toLocaleString("de-DE")} km/h`;
    const f = app.font(17, "bold"), tw = f.measure(text) + 30 * s;
    c.roundRect(x1 + 20 * s, y1 + 18 * s, x1 + 20 * s + tw, y1 + 58 * s, 20 * s, { fill: "#1E2A38" });
    c.text(x1 + 20 * s + tw / 2, y1 + 38 * s, text, f, LED);
  }

  /** Stufentrennung hoch über der Erde: Starship zündet, Super Heavy dreht um. */
  drawStaging(c, x1, y1, x2, y2, fullX2) {
    const W = x2 - x1, H = y2 - y1, t = this.t, tt = now() % 1000;
    this.sky(c, x1, y1, fullX2, y2, "#02030A", "#14306A", 0.8);
    const R = 3.2 * W, cx = x1 + 0.5 * W, cy = y1 + 0.9 * H + R;                // Erde unten im Bild
    c.oval(cx - R - 0.02 * H, cy - R - 0.02 * H, cx + R + 0.02 * H, cy + R + 0.02 * H, { fill: "#6FB6F0" });
    c.oval(cx - R, cy - R, cx + R, cy + R, { fill: "#2F74C8" });
    for (let i = 0; i < 6; i++) drawCloud(c, x1 + W * (0.1 + 0.18 * i), y1 + 0.93 * H + 0.02 * H * rnd(i, 571), 0.025 * H, "#F4F8FA", "#DCE6EE");
    const u = 0.72 * H / 125, ang = 20, a = rad(ang), upx = Math.sin(a), upy = -Math.cos(a);
    const bx0 = x1 + 0.42 * W, by0 = y1 + 0.82 * H;
    const sep = Math.max(0, t - 0.6), ds = 26 * sep * sep, db = -3 * sep * sep;
    const flip = 180 * smooth((t - 1.2) / 2.3);
    const cxb = bx0 + upx * (db + 35) * u, cyb = by0 + upy * (db + 35) * u, ab = rad(ang + flip);
    drawBooster(c, new Frame(cxb - Math.sin(ab) * 35 * u, cyb + Math.cos(ab) * 35 * u, u, ang + flip), t > 3.4 ? 16 : 0, tt);
    drawShip(c, new Frame(bx0 + upx * (BOOSTER_H + ds) * u, by0 + upy * (BOOSTER_H + ds) * u, u, ang), 24 * smooth(t / 0.4), tt);
    if (t < 1.2) {                                                               // Feuer aus dem Ring
      const ring = new Frame(bx0 + upx * (db + BOOSTER_H) * u, by0 + upy * (db + BOOSTER_H) * u, u, ang);
      for (const side of [-1, 1]) {
        const L = (6 + 4 * Math.sin(tt * 40)) * (1 - t / 1.2);
        fpoly(c, ring.pts([[side * 4.5, -1.2], [side * (4.5 + L), 0.6], [side * (4.5 + L * 0.7), -2.4]]), "#FFB52E");
      }
    }
  }

  /** Flug durchs All: Sterne ziehen vorbei, hinten wird die Erde kleiner, vorne wächst das Ziel. */
  drawCruise(c, x1, y1, x2, y2, fullX2) {
    const s = this.app.s, W = x2 - x1, H = y2 - y1, t = this.t, tt = now() % 1000;
    const p = Math.min(1, t / this.cruiseLen());
    this.sky(c, x1, y1, fullX2, y2, SPACE_SKY[0], SPACE_SKY[1], 0);
    [[0.01, 0.8, 60], [0.03, 1.3, 35], [0.08, 1.8, 14]].forEach(([speed, size, count], layer) => {
      for (let i = 0; i < count; i++) {
        const sx = x1 + pmod(rnd(i, 581 + layer) - t * speed, 1) * (fullX2 - x1), sy = y1 + rnd(i, 591 + layer) * H, r = size * s;
        c.oval(sx - r, sy - r, sx + r, sy + r, { fill: i % 4 ? "#FFF7D6" : "#CFE0FF" });
      }
    });
    drawBody(c, "sonne", x1 + 0.9 * W, y1 + 0.12 * H, 0.03 * H, false);
    const og = this.origin, tg = this.target;
    drawBody(c, og.look, x1 + (0.02 - 0.15 * p) * W, y1 + 0.72 * H, 0.55 * H * (1 - p) ** 3 + 0.02 * H, true, tt);
    drawBody(c, tg.look, x1 + 0.86 * W, y1 + 0.45 * H, 0.02 * H + 0.26 * H * smooth(p) ** 2, true, tt);
    const outer = (SOLAR_AU[this.dest.planet] || 1) > 2;
    if (outer && p > 0.2 && p < 0.55) {                                          // Asteroidengürtel
      for (let i = 0; i < 18; i++) {
        const ax = x1 + W * (1.2 - ((p - 0.2) / 0.35) * 1.5 - 0.6 * rnd(i, 601) + 0.6), ay = y1 + H * rnd(i, 602);
        const r = (4 + 10 * rnd(i, 603)) * s;
        fpoly(c, [[ax - r, ay], [ax - r * 0.4, ay - r * 0.8], [ax + r * 0.6, ay - r * 0.6], [ax + r, ay + r * 0.2],
          [ax + r * 0.2, ay + r * 0.8], [ax - r * 0.7, ay + r * 0.6]], "#7A6E62");
      }
    }
    const u = 0.36 * W / 52, bob = Math.sin(tt * 1.3) * 0.01 * H;
    drawShip(c, new Frame(x1 + 0.22 * W, y1 + 0.42 * H + bob, u, 90), now() < this.burn ? 18 : 0, tt);
  }

  /** Umlaufbahn um einen Gasplaneten (Jupiter, Saturn, Uranus, Neptun): der Riese füllt den unteren Bildteil. */
  drawOrbit(c, x1, y1, x2, y2, fullX2) {
    const s = this.app.s, W = x2 - x1, H = y2 - y1, tt = now() % 1000, ph = this.phase, t = this.t;
    const body = ph === "landing" || ph === "arrived" ? this.target : this.origin;
    this.sky(c, x1, y1, fullX2, y2, SPACE_SKY[0], SPACE_SKY[1], 1);
    drawBody(c, "sonne", x1 + 0.9 * W, y1 + 0.1 * H, 0.02 * H, false);
    const g = ph === "landing" ? smooth(t / ORBIT_T) : ph === "launch" ? 1 - smooth(t / ORBIT_LEAVE_T) : 1;
    const R = (0.25 + 1.35 * g) * W, cy = y1 + 0.62 * H + R - 0.1 * H * (1 - g) + (1 - g) * 0.2 * H;
    drawGiant(c, body.look, x1 + 0.55 * W, cy, R, tt);
    const moons = { jupiter: ["io", "europa", "ganymed"], saturn: ["titan", "enceladus"], neptun: ["triton"], uranus: ["mond"] }[body.look] || [];
    moons.forEach((m, k) => drawBody(c, m, x1 + W * (0.12 + 0.3 * k), y1 + H * (0.12 + 0.08 * (k % 2)), 0.025 * H, true, tt));
    const u = 0.5 * W / 52;
    let ang = 90, fl = 0;
    if (ph === "landing") {
      ang = 90 + 180 * smooth((t - 1) / 1.2) * (1 - smooth((t - 4.6) / 1.2));
      fl = t > 2.2 && t < 4.5 ? 20 : 0;
    } else if (ph === "launch") fl = 20;
    else if (ph === "countdown") fl = 14 * smooth((t - (this.countLen() - 0.5)) / 0.5);
    const bob = Math.sin(tt * 0.9) * 0.01 * H, a = rad(ang);                    // um die Mitte drehen
    const F = new Frame(x1 + 0.34 * W - Math.sin(a) * 25 * u, y1 + 0.34 * H + bob + Math.cos(a) * 25 * u, u, ang);
    drawShip(c, F, fl, tt, this.door ? 1 : 0);
    if (this.door) {                                                             // Weltraumspaziergang
      const d = this.door, tn = now();
      const tau = d.closing === null ? Math.min(tn - d.t0, d.span) : Math.max(0, d.span - (tn - d.closing));
      const k = smooth(tau / d.span);
      const [hx, hy] = F.p(4.5, HATCH_Y + 1.8);
      const ax = hx + (0.1 * W + Math.sin(tn * 0.7) * 0.02 * W) * k, ay = hy - (0.12 * H + Math.cos(tn * 0.9) * 0.02 * H) * k;
      const mx = (hx + ax) / 2, my = (hy + ay) / 2 + 0.05 * H * k, pts = [];
      for (let i = 0; i <= 12; i++) {
        const q = i / 12;
        pts.push([(1 - q) ** 2 * hx + 2 * (1 - q) * q * mx + q * q * ax, (1 - q) ** 2 * hy + 2 * (1 - q) * q * my + q * q * ay]);
      }
      c.line(pts, { fill: "#F2B233", width: Math.max(1, 2 * s) });
      drawAstronaut(c, ax, ay + 1.3 * u, 2.6 * u, tn * 2, false);
    }
    this.drawCountdown(c, x1, y1, x2, y2);
  }

  /** Kleine Karte des Sonnensystems mit dem Weg der Rakete. */
  drawSolarMap(c, x1, y1, x2, y2) {
    const s = this.app.s;
    c.roundRect(x1, y1, x2, y2, 12 * s, { fill: "#0B1026", outline: "#3A4A5C", width: 2 * s });
    const p = this.progress(), planet = this.dest.planet;
    let a, b;
    if (planet === "erde") {                                                    // Mond: Erde und Mondbahn
      const ex = x1 + 0.3 * (x2 - x1), ey = (y1 + y2) / 2, R = 0.36 * (y2 - y1);
      c.oval(ex + R * 1.6 - R, ey - R, ex + R * 1.6 + R, ey + R, { outline: "#3A4A5C", width: Math.max(1, s) });
      drawBody(c, "erde", ex, ey, 0.12 * (y2 - y1), true);
      const mx = ex + R * 2.6, my = ey;
      drawBody(c, "mond", mx, my, 0.06 * (y2 - y1), true);
      [a, b] = [[ex + 0.12 * (y2 - y1), ey], [mx - 0.06 * (y2 - y1), my]];
    } else {
      const sx = x1 + 14 * s, sy = (y1 + y2) / 2, Rmax = (x2 - x1) - 30 * s, pos = {};
      for (const [name, au] of Object.entries(SOLAR_AU)) {
        const r = Rmax * Math.sqrt(au / 40);
        const pts = ellipsePts(sx, sy, r, r, -80, 80, 4);
        for (const piece of clipPolyline(pts, x1 + 3 * s, y1 + 3 * s, x2 - 3 * s, y2 - 3 * s)) c.line(piece, { fill: "#26324A", width: Math.max(1, s) });
        const an = rad(SOLAR_ANGLE[name]);
        pos[name] = [sx + r * Math.cos(an), sy + r * Math.sin(an) * 0.8];
        drawBody(c, name, pos[name][0], pos[name][1], (name === "jupiter" || name === "saturn" ? 5 : 3.5) * s, false);
      }
      drawBody(c, "sonne", sx, sy, 7 * s, false);
      [a, b] = [pos.erde, pos[planet]];
    }
    if (this.direction === 1) [a, b] = [b, a];
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2 - 0.25 * Math.abs(b[0] - a[0]) - 6 * s;
    const q = k => [(1 - k) ** 2 * a[0] + 2 * (1 - k) * k * mx + k * k * b[0], (1 - k) ** 2 * a[1] + 2 * (1 - k) * k * my + k * k * b[1]];
    const curve = [];
    for (let i = 0; i <= 30; i++) curve.push(q(i / 30));
    c.line(curve, { fill: this.line.color, width: Math.max(1, 2 * s), dash: [4 * s, 3 * s] });
    const [qx, qy] = q(p);
    c.oval(qx - 5 * s, qy - 5 * s, qx + 5 * s, qy + 5 * s, { fill: "#FFFFFF", outline: this.line.color, width: 2 * s });
  }

  drawPanel(c, w, h, px1, top) {
    const app = this.app, s = app.s;
    const px2 = w - 24 * s, py = top + 24 * s, pw = px2 - px1 - 48 * s;
    c.roundRect(px1 + 5 * s, py + 7 * s, px2 + 5 * s, h - 24 * s + 7 * s, 26 * s, { fill: SHADOW });
    c.roundRect(px1, py, px2, h - 24 * s, 26 * s, { fill: PANEL });
    const ix = px1 + 24 * s;
    const labelFont = app.font(14, "bold"), bigFont = app.font(26, "bold"), midFont = app.font(17, "bold");
    const mapH = Math.min(pw * 0.55, (h - top) * 0.24);
    this.drawSolarMap(c, ix - 8 * s, py + 16 * s, ix + pw + 8 * s, py + 16 * s + mapH);
    let y = py + 16 * s + mapH + 24 * s;
    const tg = this.target, dest = this.dest;
    c.text(ix, y, "REISEZIEL", labelFont, "#F7D117", "w");
    c.text(ix + pw, y, `${this.origin.name} → ${tg.name}`, app.font(14), "#B8C4D0", "e");
    y += 22 * s;
    c.text(ix, y, fitText(bigFont, tg.name, pw), bigFont, "white", "nw");
    y += bigFont.linespace();
    c.text(ix, y, fitText(midFont, tg.kind[0].toUpperCase() + tg.kind.slice(1), pw), midFont, "#CFE8FF", "nw");
    y += midFont.linespace();
    c.text(ix, y, fitText(midFont, `${kmText(dest.km)} · Reise ca. ${travelText(dest.days)}`, pw), midFont, "#9FE3B0", "nw");
    y += midFont.linespace();
    c.text(ix, y, fitText(midFont, `Schwerkraft ${gravityText(tg.gravity)} · ${tg.temp}`, pw), midFont, "#F2C38B", "nw");
    y += midFont.linespace() + 10 * s;
    c.roundRect(ix, y, ix + pw, y + 14 * s, 7 * s, { fill: "#3A4A5C" });
    const frac = this.progress();
    if (frac > 0) c.roundRect(ix, y, ix + Math.max(14 * s, pw * frac), y + 14 * s, 7 * s, { fill: this.line.color });
    const ground = this.onGround();
    const buttons = [[this.phase === "cruise" ? "▶▶" : "▼", () => this.go(), this.phase === "pad" || this.phase === "cruise", "#F7D117", PANEL, 30],
      ["Ansage", () => this.announce(), true, "#3D8BD4", "white", 17],
      ["R", () => this.returnFlight(), this.phase === "arrived", "#8E6BBF", "white", 30],
      ["Ö", () => this.toggleOpen(), ground && !this.wash, "#2BA59B", "white", 30],
      ["W", () => this.washRocket(), this.atEarth() && !this.door && !this.wash, "#3D8BD4", "white", 30]];
    const bgap = 12 * s, bsize = Math.min(84 * s, (pw - (buttons.length - 1) * bgap) / buttons.length);
    const by2 = h - 50 * s, btnY = by2 - bsize - 76 * s;
    let bx1 = (px1 + px2) / 2 - (buttons.length * bsize + (buttons.length - 1) * bgap) / 2;
    for (const [sym, cb, enabled, bg, fg, size] of buttons) {
      c.roundRect(bx1, btnY, bx1 + bsize, btnY + bsize, 24 * s, { fill: enabled ? bg : "#3A4A5C" });
      c.text(bx1 + bsize / 2, btnY + bsize / 2, sym, app.font(size, "bold"), enabled ? fg : "#5A6A7C");
      if (enabled) app.hit(bx1, btnY, bx1 + bsize, btnY + bsize, cb);
      bx1 += bsize + bgap;
    }
    let label, cb = null;
    if (this.wash) label = "Die Putzkolonne putzt …";
    else if (this.phase === "pad") [label, cb] = [this.inOrbit() ? "🚀  Triebwerke zünden" : "🚀  Countdown starten", () => this.go()];
    else if (this.phase === "arrived") [label, cb] = [this.direction === 0 ? "⟲  Rückflug zur Erde" : `🚀  Nochmal ${dest.to}`, () => this.returnFlight()];
    else label = "Guten Flug!";
    const rbw = px2 - px1 - 48 * s, rbh = 56 * s, rby = by2 - rbh;
    c.roundRect(ix, rby, ix + rbw, rby + rbh, 28 * s, { fill: cb ? "white" : "#3A4A5C" });
    const bf = app.font(20, "bold");
    c.text(ix + rbw / 2, rby + rbh / 2, fitText(bf, label, rbw - 20 * s), bf, cb ? PANEL : "#8A9AAC");
    if (cb) app.hit(ix, rby, ix + rbw, rby + rbh, cb);
    let [text, until] = this.message;
    if (!(text && now() < until)) {
      text = {
        pad: "Ö: Astronauten · ▼: Countdown", countdown: "Countdown …", launch: "Abheben!", staging: "Stufentrennung",
        catch: "Der Fangturm fängt den Booster", cruise: "Flug durchs All – ▼ fliegt schneller",
        landing: tg.land ? "Landeanflug" : "Einschwenken in die Umlaufbahn",
        arrived: tg.land ? `Willkommen ${tg.at}!` : `In der Umlaufbahn um den ${tg.name}`,
      }[this.phase];
      if (this.wash) text = rocketWashPhase(this.washT())[0];
      else if (this.door) text = "Luke offen – Ö schließt sie";
      else if (this.phase === "arrived") text += " V: Wissenswertes";
      if (this.atEarth() && !this.wash && !this.door && !this.clean) text += " · W: Putzkolonne";
    }
    const boxY1 = y + 30 * s, boxY2 = btnY - 14 * s;
    if (boxY2 - boxY1 >= 40 * s) {
      c.roundRect(ix, boxY1, ix + pw, boxY2, 14 * s, { fill: "#11181F", outline: "#3A4A5C", width: 2 * s });
      const mf = app.font(boxY2 - boxY1 > 70 * s ? 22 : 19, "bold"), lh = mf.linespace();
      const lines = wrapText(mf, text, pw - 24 * s, Math.max(2, Math.floor((boxY2 - boxY1) / lh))).slice(0, Math.max(1, Math.floor((boxY2 - boxY1 - 8 * s) / lh)));
      let ty = (boxY1 + boxY2) / 2 - lh * (lines.length - 1) / 2;
      for (const ln of lines) { c.text((px1 + px2) / 2, ty, ln, mf, "#FFB000"); ty += lh; }
    }
  }
}

// --------------------------------------------------------------------------
// U-Boot: gelbes Forschungs-U-Boot ab Kiel zu Riffen, Wracks und in die Tiefsee
// --------------------------------------------------------------------------

const SUB_START_T = 6;        // Abtauchen bzw. Losfahren am Ziel
const SUB_ARRIVE_T = 6;       // Ankommen bzw. Auftauchen in Kiel
const SUB_L = 12;             // Länge des U-Boots in Bild-Einheiten (1 Einheit ≈ 1 m)
const VIEW_UNITS = 30;        // so viele Einheiten ist das Bild hoch
const SUB_KMH = 30;           // Reisetempo
const DIVE_MAX = 60;          // bis hierhin steigen Taucher aus, tiefer fährt der Tauchroboter hinaus
const DEPTH_COLORS = [[0, "#5AB8D6"], [30, "#2E86B0"], [150, "#1B5584"], [500, "#0E2D55"], [1500, "#06142A"],
  [5000, "#030A16"], [11000, "#01040A"]];
const SEA_SKY = ["#7CC4EE", "#D6EEF9"];
const DIVER_SUIT = "#1F2A36", DIVER_TANK = "#F2B233";
const SUB_YELLOW = "#F7C325", SUB_DARK = "#D9930A", SUB_GLASS = "#9FD8F2";
const BIG_ANIMALS = new Set(["wal", "pottwal", "hai", "hammerhai", "delfin", "kalmar", "schildkroete", "narwal", "anglerfisch", "manta", "orca", "blauwal", "walhai"]);
const SUB_HULL = [[0.5, 0.0], [0.48, -0.06], [0.42, -0.1], [0.3, -0.115], [-0.2, -0.115], [-0.36, -0.08], [-0.46, -0.03],
  [-0.46, 0.03], [-0.36, 0.08], [-0.2, 0.115], [0.3, 0.115], [0.42, 0.1], [0.48, 0.06]];
const SUB_TOWER = [[0.02, -0.11], [0.05, -0.23], [0.22, -0.23], [0.25, -0.11]];
const SUB_WINDOWS = [-0.22, -0.08, 0.06, 0.2];
const SUB_HATCH = [0.135, -0.23];          // Turmluke
const SUB_LOCK = [-0.1, 0.115];            // Taucherschleuse unten
const subFonts = new Map();

function ovalPts(x1, y1, x2, y2, n = 16) {
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = (x2 - x1) / 2, ry = (y2 - y1) / 2;
  return Array.from({ length: n }, (_, i) => [cx + rx * Math.cos(2 * Math.PI * i / n), cy + ry * Math.sin(2 * Math.PI * i / n)]);
}

/** U-Boot-Fahrten aus data/sea.json: von Kiel zu jedem Ziel und zurück. Formen werden vorbereitet. */
function addSea(data) {
  if (data.lines.uboot) return;
  const sea = data.sea || { home: null, targets: [], shapes: {}, cruise: {} };
  for (const shp of Object.values(sea.shapes)) {
    if (shp.prepared) continue;
    const recolor = shp.recolor || {};
    shp.parts = shp.parts.map(p => ({
      fill: recolor[p.fill] || p.fill, glow: !!p.glow, line: "line" in p, w: p.w || 0,
      pts: p.oval ? ovalPts(...p.oval) : (p.pts || p.line),
    }));
    shp.prepared = true;
  }
  data.sea = sea;
  const lines = [];
  if (sea.home) {
    const home = "SEA:" + sea.home.code;
    data.stations[home] = "U-Boot-Hafen Kiel";
    for (const tg of sea.targets) {
      const key = "SEA:" + tg.code;
      data.stations[key] = tg.name;
      lines.push({ name: tg.name, color: tg.color, directions: [[home, key], [key, home]] });
    }
  }
  data.lines.uboot = lines;
}

function seaTravelText(km) {
  const hours = km / SUB_KMH;
  if (hours < 20) { const n = Math.max(1, Math.round(hours)); return `${n} Stunde${n !== 1 ? "n" : ""}`; }
  const days = Math.max(1, Math.round(hours / 24));
  return `${days} Tag${days !== 1 ? "e" : ""}`;
}

function seaKmText(km) { return km < 1000 ? `${km} km` : kmText(km); }

function depthText(m, spoken = false) {
  return Math.round(m).toLocaleString("de-DE") + (spoken ? " Meter" : " m");
}

function depthColor(d) {
  for (let i = 0; i + 1 < DEPTH_COLORS.length; i++) {
    const [d1, c1] = DEPTH_COLORS[i], [d2, c2] = DEPTH_COLORS[i + 1];
    if (d <= d2) return mix(c1, c2, Math.max(0, (d - d1) / (d2 - d1)));
  }
  return DEPTH_COLORS[DEPTH_COLORS.length - 1][1];
}

/** Form aus sea.json: Teile in Einheiten der Länge L (nach rechts, y nach unten), schwankt nach sway. */
function drawShape(c, shp, x, y, L, flip = false, t = 0, phase = 0, dark = 0, bg = "#000000") {
  const sw = shp.sway, sgn = flip ? -1 : 1;
  for (const p of shp.parts) {
    const pts = p.pts.map(([px, py]) => {
      if (sw) {
        if (sw.axis === "x") {
          const d = (px - sw.frm) * sw.dir;
          if (d > 0) py += sw.amp * d * Math.sin(t * sw.speed + phase + sw.k * d);
        } else {
          const d = (py - sw.frm) * sw.dir;
          if (d > 0) px += sw.amp * d * Math.sin(t * sw.speed + phase + sw.k * d);
        }
      }
      return [x + sgn * px * L, y + py * L];
    });
    let col;
    if (p.glow) {
      col = p.fill;
      if (dark > 0.3 && !p.line) {
        const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
        const cx = xs.reduce((a, b) => a + b, 0) / xs.length, cy = ys.reduce((a, b) => a + b, 0) / ys.length;
        const r = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 0.9 + 2;
        for (const [k, f] of [[1.0, 0.88], [0.65, 0.72]]) c.oval(cx - r * k, cy - r * k, cx + r * k, cy + r * k, { fill: mix(col, bg, f) });
      }
    } else col = dark > 0 ? mix(p.fill, bg, dark * 0.85) : p.fill;
    if (p.line) c.line(pts, { fill: col, width: Math.max(1, p.w * L), cap: "round", join: "round" });
    else c.polygon(pts, { fill: col });
  }
}

/** U-Boot-Koordinaten: Länge 1, nach rechts, y nach unten, gedreht um angle Grad (positiv: Bug nach unten). */
class SubFrame {
  constructor(x, y, L, angle = 0) {
    this.x = x; this.y = y; this.L = L;
    this.ca = Math.cos(rad(angle)); this.sa = Math.sin(rad(angle));
  }
  p(px, py) { return [this.x + (px * this.ca - py * this.sa) * this.L, this.y + (px * this.sa + py * this.ca) * this.L]; }
  pts(list) { return list.map(([px, py]) => this.p(px, py)); }
}

/** Gelbes Forschungs-U-Boot, Bug rechts; (x, y) = Mitte des Rumpfs. */
function drawSub(c, x, y, L, t = 0, prop = 0, lights = false, crew = true, hatch = 0, lock = 0, angle = 0) {
  const F = new SubFrame(x, y, L, angle), w = Math.max(1, L / 160);
  c.polygon(F.pts([[-0.36, -0.07], [-0.47, -0.17], [-0.48, -0.03]]), { fill: SUB_DARK });
  c.polygon(F.pts([[-0.36, 0.07], [-0.47, 0.17], [-0.48, 0.03]]), { fill: SUB_DARK });
  let [hx, hy] = F.p(-0.49, 0);
  const a = t * prop * 14;
  for (let k = 0; k < 3; k++) {
    const h = 0.11 * Math.cos(a + k * 2.094);
    c.polygon(F.pts([[-0.5, 0], [-0.52, h * 0.5], [-0.505, h], [-0.49, h * 0.5]]), { fill: "#9AA4AE" });
  }
  c.oval(hx - 0.02 * L, hy - 0.02 * L, hx + 0.02 * L, hy + 0.02 * L, { fill: "#6E7780" });
  c.line(F.pts([[0.18, -0.23], [0.18, -0.33], [0.22, -0.33]]), { fill: "#5A636C", width: Math.max(2, L * 0.012) });
  c.polygon(F.pts(SUB_TOWER), { fill: SUB_YELLOW, outline: SUB_DARK, width: w });
  c.polygon(F.pts([[0.09, -0.2], [0.19, -0.2], [0.19, -0.16], [0.09, -0.16]]), { fill: SUB_GLASS, outline: "#5A636C", width: w });
  if (hatch > 0) {
    c.polygon(F.pts([[0.095, -0.23], [0.095 - 0.03 * hatch, -0.23 - 0.05 * hatch], [0.105 - 0.03 * hatch, -0.235 - 0.05 * hatch],
      [0.105, -0.23]]), { fill: "#8A939C" });
  }
  c.line(F.pts([[0.1, -0.232], [0.17, -0.232]]), { fill: hatch <= 0 ? "#5A636C" : "#1A1A1A", width: Math.max(2, L * 0.01) });
  c.polygon(F.pts(SUB_HULL), { fill: SUB_YELLOW, outline: SUB_DARK, width: w });
  c.polygon(F.pts([[0.44, 0.08], [0.3, 0.115], [-0.2, 0.115], [-0.36, 0.08], [-0.4, 0.06], [0.47, 0.05]]), { fill: SUB_DARK });
  c.line(F.pts([[-0.32, -0.085], [0.36, -0.085]]), { fill: "#FFE27A", width: Math.max(1, L * 0.008) });
  SUB_WINDOWS.forEach((wx, i) => {
    const [cx, cy] = F.p(wx, -0.01), r = 0.04 * L;
    c.oval(cx - r * 1.25, cy - r * 1.25, cx + r * 1.25, cy + r * 1.25, { fill: "#6E7780" });
    c.oval(cx - r, cy - r, cx + r, cy + r, { fill: SUB_GLASS });
    if (crew && (i % 2 === 0 || i === 3)) {
      const look = cleanerLook(70 + i), fr = 0.55 * r;
      c.oval(cx - fr, cy - fr * 0.6, cx + fr, cy + fr * 1.3, { fill: look.skin });
      c.oval(cx - fr, cy - fr * 0.8, cx + fr, cy + fr * 0.1, { fill: look.hair });
      for (const ex of [-0.35, 0.35]) c.oval(cx + ex * fr - 0.12 * fr, cy + 0.25 * fr, cx + ex * fr + 0.12 * fr, cy + 0.5 * fr, { fill: "#1A1A1A" });
    }
    c.oval(cx - r * 0.55, cy - r * 0.7, cx - r * 0.15, cy - r * 0.35, { fill: "#E6F6FD" });
  });
  c.polygon(F.pts([[0.42, -0.1], [0.48, -0.06], [0.5, 0.0], [0.48, 0.04], [0.4, 0.04], [0.38, -0.04]]), { fill: SUB_GLASS, outline: "#5A636C", width: w });
  for (const ly of [-0.07, 0.07]) {
    const [lx, lyy] = F.p(ly < 0 ? 0.44 : 0.43, ly), r = 0.018 * L;
    c.oval(lx - r, lyy - r, lx + r, lyy + r, { fill: lights ? "#FFF3B0" : "#C9CED6", outline: "#5A636C" });
  }
  c.line(F.pts([[0.3, 0.11], [0.36, 0.17], [0.44, 0.16]]), { fill: "#7A848E", width: Math.max(2, L * 0.014) });
  c.line(F.pts([[0.44, 0.16], [0.47, 0.14]]), { fill: "#5A636C", width: Math.max(1, L * 0.008) });
  c.line(F.pts([[0.44, 0.16], [0.47, 0.18]]), { fill: "#5A636C", width: Math.max(1, L * 0.008) });
  if (lock > 0) c.polygon(F.pts([[-0.14, 0.112], [-0.06, 0.112], [-0.06, 0.112 + 0.03 * lock], [-0.14, 0.112 + 0.03 * lock]]), { fill: "#1A1A1A" });
  if (L > 120 && Math.abs(angle) < 1) {
    const px = Math.max(6, Math.floor(L * 0.028));
    if (!subFonts.has(px)) subFonts.set(px, new Font(px, "bold"));
    const [tx, ty] = F.p(-0.27, 0.06);
    c.text(tx, ty, "U-BERLIN", subFonts.get(px), "#5A3E00");
  }
}

function drawSubIcon(c, cx, cy, length) {
  drawSub(c, cx, cy + 0.04 * length, length * 0.95, 0, 0, false, false);
}

/** Taucher waagerecht (Kopf vorne), h = Körperlänge. */
function drawDiver(c, x, y, h, t, flip = false, i = 0) {
  const F = new SubFrame(x, y, h, 0), sg = flip ? -1 : 1;
  const P = pts => F.pts(pts.map(([px, py]) => [sg * px, py]));
  const kick = Math.sin(t * 7 + i) * 0.12;
  for (const [k, ph] of [[0, kick], [1, -kick]]) {
    c.line(P([[-0.15, 0.02 * k], [-0.38, 0.03 + ph * 0.5]]), { fill: DIVER_SUIT, width: Math.max(2, h * 0.07) });
    c.polygon(P([[-0.38, 0.0 + ph * 0.5], [-0.56, -0.04 + ph], [-0.56, 0.1 + ph], [-0.38, 0.07 + ph * 0.5]]), { fill: "#F28C28" });
  }
  c.polygon(P([[-0.18, -0.07], [0.2, -0.08], [0.28, -0.03], [0.2, 0.06], [-0.18, 0.05]]), { fill: DIVER_SUIT });
  c.polygon(P([[-0.12, -0.12], [0.14, -0.12], [0.14, -0.06], [-0.12, -0.06]]), { fill: DIVER_TANK });
  const [hx, hy] = F.p(sg * 0.33, -0.03), r = 0.08 * h;
  c.oval(hx - r, hy - r, hx + r, hy + r, { fill: DIVER_SUIT });
  const [mx, my] = F.p(sg * 0.38, -0.03);
  c.oval(mx - r * 0.5, my - r * 0.6, mx + r * 0.6, my + r * 0.5, { fill: "#9FD8F2", outline: "#F2B233" });
  const arm = Math.sin(t * 3 + i) * 0.06;
  c.line(P([[0.2, 0.0], [0.4, 0.06 + arm]]), { fill: DIVER_SUIT, width: Math.max(2, h * 0.05) });
  const [lx, ly] = F.p(sg * 0.42, 0.06 + arm);
  c.oval(lx - r * 0.35, ly - r * 0.35, lx + r * 0.35, ly + r * 0.35, { fill: "#FFF3B0" });
}

/** Tauchroboter: gelber Rahmen mit Kamera, Licht und Propellern. */
function drawRov(c, x, y, size, t, light = true, bg = "#000000") {
  if (light) c.polygon([[x + 0.2 * size, y + 0.25 * size], [x - 0.6 * size, y + 2.2 * size], [x + 1.4 * size, y + 2.2 * size]], { fill: mix(bg, "#FFF3B0", 0.18) });
  c.roundRect(x - 0.5 * size, y - 0.35 * size, x + 0.5 * size, y + 0.35 * size, 0.08 * size, { fill: "#F2B233", outline: "#B07E14", width: Math.max(1, size * 0.03) });
  c.rect(x - 0.38 * size, y - 0.22 * size, x + 0.1 * size, y + 0.2 * size, "#3A4A5C");
  c.oval(x + 0.18 * size, y - 0.12 * size, x + 0.42 * size, y + 0.12 * size, { fill: "#1A1A1A", outline: "#9AA4AE" });
  c.oval(x + 0.25 * size, y - 0.05 * size, x + 0.33 * size, y + 0.03 * size, { fill: "#7FC8F2" });
  for (const sx of [-0.5, 0.5]) {
    const h = 0.18 * size * Math.abs(Math.cos(t * 20 + sx));
    c.rect(x + sx * size - 0.06 * size, y - 0.1 * size, x + sx * size + 0.06 * size, y + 0.1 * size, "#5A636C");
    c.line([[x + sx * size * 1.18, y - h], [x + sx * size * 1.18, y + h]], { fill: "#9AA4AE", width: Math.max(1, size * 0.04) });
  }
  c.oval(x - 0.45 * size, y - 0.48 * size, x - 0.33 * size, y - 0.36 * size, { fill: Math.floor(t * 2) % 2 ? "#FF4D4D" : "#7A1A1A" });
}

/** U-Boot-Fahrt: Hafen in Kiel, Abtauchen, Tauchfahrt, Ankunft am Ziel – und zurück mit Auftauchen. */
class SubmarineScreen extends Screen {
  constructor(app, index, direction = 0, linesScreen = null) {
    super(app);
    this.kind = "uboot";
    this.index = index;
    this.linesScreen = linesScreen;
    this.line = app.data.lines.uboot[index];
    this.dest = app.data.sea.targets[index];
    this.home = app.data.sea.home;
    this.shapes = app.data.sea.shapes;
    this.direction = direction;
    this.lights = false;
    this.autoLit = false;
    this.startPad();
  }

  startPad() {
    this.phase = "pad";
    this.t0 = now();
    this.boost = 0;
    this.door = null;          // Ö: Mannschaft steigt ein/aus, Taucher oder Tauchroboter draußen
    this.sonar = null;         // Zeitpunkt des letzten Sonar-Pings
    this.fact = 0;
    this.seen = new Set();     // große Tiere, die unterwegs schon angesagt wurden
    const what = this.direction === 0 ? `taucht ${this.target.to}` : "fährt zurück nach Kiel";
    this.message = [`Das U-Boot ${what}! Ö: ${this.doorLabel()} · ▼: Los`, now() + 4];
  }

  // --- Zustand ---
  get origin() { return this.direction === 0 ? this.home : this.dest; }
  get target() { return this.direction === 0 ? this.dest : this.home; }
  get t() { return now() - this.t0 + (this.phase === "cruise" ? this.boost : 0); }
  /** Wo das U-Boot gerade ist (am Start oder am Ziel) – oder null unterwegs. */
  place() { return this.phase === "pad" ? this.origin : this.phase === "arrived" ? this.target : null; }
  cruiseLen() { return Math.max(6, Math.min(14, 6 + 2.2 * Math.log10(Math.max(1, this.dest.km / 50)))); }

  progress() {
    const t = this.t;
    if (this.phase === "start") return 0.03 * Math.min(1, t / SUB_START_T);
    if (this.phase === "cruise") return 0.03 + 0.94 * Math.min(1, t / this.cruiseLen());
    if (this.phase === "arrive") return 0.97 + 0.03 * Math.min(1, t / SUB_ARRIVE_T);
    return this.phase === "arrived" ? 1 : 0;
  }

  transitDepth() { return Math.max(80, Math.min(250, this.dest.depth)); }

  /** Tiefe auf der Strecke (p = 0 … 1 vom Start zum Ziel): unterwegs mindestens in Reisetiefe. */
  depthAt(p) {
    const a = this.origin.depth, b = this.target.depth;
    const base = a + (b - a) * smooth(Math.max(0, Math.min(1, (p - 0.15) / 0.75)));
    const m = this.transitDepth();
    return Math.max(base, Math.min(m, 1.6 * m * Math.sin(Math.PI * Math.max(0, Math.min(1, p)))));
  }

  depthNow() {
    const t = this.t;
    if (this.phase === "pad") return this.direction === 1 ? this.origin.depth : 0;
    if (this.phase === "start") return this.direction === 0 ? this.depthAt(0) * smooth(t / SUB_START_T) : this.origin.depth;
    if (this.phase === "cruise") return this.depthAt(Math.min(1, t / this.cruiseLen()));
    if (this.phase === "arrive") return this.direction === 1 ? this.depthAt(1) * (1 - smooth(t / SUB_ARRIVE_T)) : this.target.depth;
    return this.direction === 0 ? this.target.depth : 0;
  }

  say(text, seconds = 2.5) { this.message = [text, now() + seconds]; }
  setPhase(phase) { this.phase = phase; this.t0 = now(); this.boost = 0; }
  atHome() { return (this.phase === "pad" && this.direction === 0) || (this.phase === "arrived" && this.direction === 1); }
  doorMode() { return this.atHome() ? "crew" : this.dest.depth <= DIVE_MAX ? "diver" : "rov"; }
  doorLabel() { return { crew: "Mannschaft", diver: "Taucher", rov: "Tauchroboter" }[this.doorMode()]; }

  // --- Aktionen ---
  /** ▼ / Leertaste: Abtauchen bzw. losfahren; unterwegs schneller. */
  go() {
    const app = this.app;
    if (this.door) this.say("Erst die Luke schließen: Taste Ö", 2);
    else if (this.phase === "pad") {
      this.setPhase("start");
      if (this.direction === 0) {
        this.say("Luken dicht! Fluten!", 2.5);
        app.sound.play("tauchen");
        app.sound.speak("Luken dicht! Fluten! Wir tauchen ab.");
      } else {
        this.say("Volle Fahrt voraus – zurück nach Kiel!", 2.5);
        app.sound.speak("Volle Fahrt voraus – zurück nach Kiel!");
      }
    } else if (this.phase === "cruise") {
      this.boost += 0.15 * this.cruiseLen();
      this.say("Volle Kraft voraus – schneller!", 1.5);
    } else if (this.phase === "arrived") {
      this.say(this.direction === 0 ? "Zurück nach Kiel? Drücke R." : `Nochmal ${this.dest.to}? Drücke R.`, 2.5);
    }
    app.animate();
  }

  /** Taste Ö: im Hafen steigt die Mannschaft ein oder aus; am Ziel schwimmen Taucher hinaus bzw. der Tauchroboter fährt hinaus. */
  toggleOpen() {
    const tn = now();
    if (this.phase !== "pad" && this.phase !== "arrived") this.say("Während der Fahrt bleiben die Luken zu!", 2);
    else if (this.door) {
      const d = this.door;
      if (d.closing === null) {
        if (tn < d.done) this.say("Moment – gleich!", 1.5);
        else {
          d.closing = tn;
          d.doneClose = tn + d.back;
          this.say({ crew: "Luke zu!", diver: "Die Taucher schwimmen zurück in die Schleuse.", rov: "Der Tauchroboter kommt zurück." }[d.mode], 2.5);
        }
      }
    } else {
      const mode = this.doorMode();
      let way, span, back;
      if (mode === "crew") {
        way = this.phase === "pad" ? "in" : "out";
        [span, back] = [7.2, 0.6];
        this.say(way === "in" ? "Die Mannschaft klettert über den Steg in den Turm." : "Die Mannschaft klettert aus dem Turm auf den Steg.", 3);
      } else if (mode === "diver") {
        [way, span, back] = ["diver", 2.5, 2.5];
        this.say("Die Taucher schwimmen durch die Taucherschleuse hinaus!", 3);
        this.app.sound.speak("Die Taucher schwimmen durch die Taucherschleuse hinaus!");
      } else {
        [way, span, back] = ["rov", 3, 3];
        this.say("Hier ist es zu tief für Taucher. Der Tauchroboter fährt hinaus!", 3);
        this.app.sound.speak("Hier ist es zu tief für Taucher. Der Tauchroboter fährt hinaus!");
      }
      this.door = { t0: tn, closing: null, mode, way, done: tn + span, back };
    }
    this.app.animate();
  }

  toggleLights() {
    this.lights = !this.lights;
    this.say(this.lights ? "Scheinwerfer an!" : this.depthNow() > 500 ? "Scheinwerfer aus – schau mal, was im Dunkeln leuchtet!" : "Scheinwerfer aus.", 2.5);
    this.app.animate();
  }

  /** Taste S: Sonar – ein Ping, und das Echo verrät, was im Wasser ist. */
  ping() {
    this.sonar = now();
    this.app.sound.play("sonar");
    const place = this.place();
    let text;
    if (place && place !== this.home) {
      const names = [...place.swim, ...place.static].map(it => this.shapes[it.shape].name).filter(n => n);
      const what = names.length ? names[this.fact % names.length] : null;
      this.fact++;
      text = what ? `Ping! Das Sonar hat ${what} entdeckt.` : "Ping! Hier ist nur Wasser.";
    } else if (place) text = "Ping! Das Echo kommt von der Kaimauer zurück.";
    else text = `Ping! Wir sind ${depthText(this.depthNow(), true)} tief.`;
    this.say(text, 3.5);
    this.app.animate();
  }

  announce() {
    const tg = this.target, ph = this.phase;
    let text, show;
    if (ph === "pad") {
      text = this.direction === 0
        ? `Willkommen an Bord des U-Boots! Heute tauchen wir ${tg.to}, ${tg.kind}. Die Fahrt dauert etwa ${seaTravelText(this.dest.km)}. Luken dicht – gleich geht es abwärts!`
        : `Bereit für die Rückfahrt nach Kiel! Die Fahrt dauert etwa ${seaTravelText(this.dest.km)}.`;
      show = `Tauchfahrt ${tg.to}`;
    } else if (ph === "start") {
      text = show = this.direction === 0 ? "Fluten! Die Tanks füllen sich mit Wasser – darum sinkt das U-Boot." : "Volle Fahrt voraus – zurück nach Kiel!";
    } else if (ph === "cruise") {
      const p = Math.min(1, this.t / this.cruiseLen()), rest = this.dest.km * (1 - p), d = this.depthNow();
      text = `Hier spricht euer Kapitän. Wir sind ${depthText(d, true)} tief. Noch etwa ${seaTravelText(Math.max(rest, 30))} bis ${tg.name}.`;
      const facts = this.dest.facts;
      if (this.direction === 0 && facts.length) text += " Wusstest du schon? " + facts[this.fact++ % facts.length];
      show = `${depthText(d)} tief – noch ${seaTravelText(Math.max(rest, 30))}`;
    } else if (ph === "arrive") {
      text = show = this.direction === 1 ? "Anblasen! Wir pressen Luft in die Tanks – das U-Boot steigt nach oben." : `Gleich sind wir da – ${tg.at}!`;
    } else {
      const facts = [...tg.facts], d = tg.depth;
      if (d >= 20) facts.push(`Hier unten drückt das Wasser ${Math.round(d / 10) + 1}-mal so stark wie die Luft an Land.`);
      if (d >= 368) {
        const n = d / 368;
        facts.push(n >= 1.5 ? `So tief – da würden ${Math.round(n)} Berliner Fernsehtürme übereinander hineinpassen!`
          : "So tief – da würde der Berliner Fernsehturm ganz hineinpassen!");
      }
      facts.push(`Das Wasser hat hier ${tg.temp}.`);
      text = show = facts[this.fact++ % facts.length];
    }
    this.app.sound.speak(text);
    this.say(show, 4);
    this.app.animate();
  }

  welcomeText() {
    const tg = this.target;
    if (this.direction === 1) return "Aufgetaucht! Willkommen zurück im Hafen von Kiel.";
    const dark = tg.light < 0.2 ? " Es ist stockdunkel – drück L für die Scheinwerfer!" : "";
    return `Willkommen ${tg.at}! ${tg.facts[0]}${dark}`;
  }

  returnTrip() {
    if (this.phase !== "arrived") this.say("Erst ankommen – dann geht es zurück.", 2);
    else if (this.door) this.say("Erst müssen alle wieder an Bord: Taste Ö", 2.5);
    else {
      this.app.sound.stop();
      this.direction = 1 - this.direction;
      this.startPad();
      this.app.redraw();
    }
    this.app.animate();
  }

  back() {
    this.app.sound.stop();
    this.app.show(this.linesScreen || new LinesScreen(this.app, "uboot", this.index));
  }

  key(k, char) {
    const ch = (char || "").toLowerCase();
    if (char === "ö" || char === "Ö") this.toggleOpen();
    else if (KEYS_NEXT.has(k) || KEYS_OK.has(k)) this.go();
    else if (KEYS_BACK.has(k)) this.back();
    else if (ch === "v") this.announce();
    else if (ch === "r") this.returnTrip();
    else if (ch === "l") this.toggleLights();
    else if (ch === "s") this.ping();
    else if (DOOR_KEYS.has(char)) this.toggleOpen();
  }

  tick() {
    const tn = now(), t = this.t, d = this.door;
    if (d && d.closing !== null && tn >= d.doneClose) this.door = null;
    if (this.phase === "start" && t >= SUB_START_T) {
      this.setPhase("cruise");
      this.say(`Tauchfahrt ${this.target.to}!`, 3);
    } else if (this.phase === "cruise") {
      if (this.depthNow() > 300 && !this.lights && !this.autoLit) {
        this.lights = true;
        this.autoLit = true;
        this.say("Es wird dunkel – Scheinwerfer an!", 3);
      }
      if (t >= this.cruiseLen()) {
        this.setPhase("arrive");
        this.say(this.direction === 1 ? "Anblasen – wir tauchen auf!" : `Gleich sind wir ${this.target.at}!`, 3);
        if (this.direction === 1) this.app.sound.play("tauchen");
      }
    } else if (this.phase === "arrive" && t >= SUB_ARRIVE_T) {
      this.setPhase("arrived");
      this.fact = 1;
      this.autoLit = false;
      if (this.direction === 1) this.lights = false;
      this.say(this.direction === 1 ? "Aufgetaucht! Willkommen in Kiel!" : `Willkommen ${this.target.at}!`, 4);
      this.app.sound.speak(this.welcomeText());
    }
    return true;
  }

  // --- Zeichnen ---
  draw(c, w, h) {
    const app = this.app, s = app.s;
    const hh0 = HEADER_H * s, panelW = Math.min(430 * s, w * 0.38);
    this.drawScene(c, 0, hh0, w - panelW, h);
    const color = this.line.color;
    const [hh, left] = header(app, c, w, color, () => this.back());
    const bx = left + 30 * s;
    const bw = drawBadge(c, bx, hh / 2, this.dest.name, color, "uboot", 64 * s, app.font(30, "bold"), 5 * s);
    const tf = app.font(28, "bold");
    c.text(bx + bw + 30 * s, hh / 2, fitText(tf, `${this.origin.name} → ${this.target.name}`, w - (bx + bw + 60 * s)), tf, textColorFor(color), "w");
    this.drawPanel(c, w, h, w - panelW, hh);
  }

  restV(place) {
    return place === this.home ? place.top + 0.6 : (place.sub_v !== undefined ? place.sub_v : this.floorV(place, 0.36) - 8);
  }

  /** Was zu sehen ist: Orte mit Verschiebung, Lage des U-Boots, Wasserfarbe. */
  sceneState(W, H, U) {
    const ph = this.phase, t = this.t, d = this.depthNow();
    const st = { places: [], depth: d, subX: 0.36 * W, subV: 14, angle: 0, prop: 1, bubbles: 0, scroll: 0,
      water: [depthColor(d * 0.6), depthColor(d * 1.3 + 20)], light: Math.max(0, Math.min(1, 1 - (d - 30) / 500)) };
    const at = (place, dx = 0, voff = 0, f = 1) => {
      st.places.push([place, dx, voff]);
      st.water = st.water.map((a, i) => mix(a, place.water[i], f));
      st.light += ((place.light !== undefined ? place.light : 1) - st.light) * f;
    };
    if (ph === "pad" || ph === "arrived") {
      const place = this.place();
      at(place);
      st.prop = place === this.home ? 0 : 0.3;
      if (place === this.home) st.subX = 0.5 * W;
      st.subV = this.restV(place);
    } else if (ph === "start") {
      const f = smooth(t / SUB_START_T);
      if (this.direction === 0) {
        const v0 = this.restV(this.home), voff = 9 * smooth((t - 0.8) / (SUB_START_T - 0.8));
        at(this.home, -W * smooth((t - 1.5) / 4.5), voff, f);
        st.subV = v0 + (14 - v0) * smooth(t / SUB_START_T);
        st.subX = (0.5 - 0.14 * smooth((t - 1) / 4)) * W;
        st.angle = 6 * Math.sin(Math.PI * Math.min(1, t / SUB_START_T));
        st.bubbles = 1 - smooth((t - 3) / 2);
        st.prop = smooth(t / 2);
      } else {
        const v0 = this.restV(this.dest);
        at(this.dest, -W * 1.1 * smooth(t / SUB_START_T), 0, f);
        st.subV = v0 + (14 - v0) * smooth(t / SUB_START_T);
      }
    } else if (ph === "cruise") st.scroll = t * 0.35 * W;
    else if (ph === "arrive") {
      const f = smooth(t / SUB_ARRIVE_T);
      if (this.direction === 0) {
        const v1 = this.restV(this.dest);
        at(this.dest, W * 1.1 * (1 - f), 0, f);
        st.subV = 14 + (v1 - 14) * f;
      } else {
        const v1 = this.restV(this.home), f2 = smooth(t / (SUB_ARRIVE_T - 0.8)), voff = 9 * (1 - f2);
        at(this.home, W * (1 - smooth(t / 4.5)), voff, f);
        st.subV = 14 + (v1 - 14) * f2;
        st.subX = (0.36 + 0.14 * smooth((t - 1) / 4)) * W;
        st.angle = -6 * Math.sin(Math.PI * f);
        st.bubbles = smooth(t / 1.5) * (1 - smooth((t - 4) / 2));
      }
    }
    return st;
  }

  floorV(place, xf) {
    const pts = place.floor;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [xa, va] = pts[i], [xb, vb] = pts[i + 1];
      if (xa <= xf && xf <= xb) return va + (vb - va) * (xf - xa) / Math.max(1e-6, xb - xa);
    }
    return xf > pts[pts.length - 1][0] ? pts[pts.length - 1][1] : pts[0][1];
  }

  surfaceAbove(st, y, y1, U) {
    return st.places.some(([place, dx, voff]) => place.top != null && y < y1 + (place.top - voff) * U && dx === 0);
  }

  drawScene(c, x1, y1, x2, y2) {
    const s = this.app.s, tt = now() % 10000, W = x2 - x1, H = y2 - y1, U = H / VIEW_UNITS;
    const st = this.sceneState(W, H, U);
    const [top, bottom] = st.water, bands = 14;
    for (let i = 0; i < bands; i++) c.rect(x1, y1 + H * i / bands, x2, y1 + H * (i + 1) / bands + 1, mix(top, bottom, i / (bands - 1)));
    let dark = 1 - st.light;
    if (this.lights) dark *= 0.25;
    const subX = x1 + st.subX, subY = y1 + st.subV * U, L = SUB_L * U;
    if (this.lights) {
      const [nx, ny] = new SubFrame(subX, subY, L, st.angle).p(0.5, 0.02);
      for (const [spread, k] of [[0.42, 0.16], [0.24, 0.3]]) {
        c.polygon([[nx, ny - 0.03 * L], [x2 + W * 0.2, ny - spread * H], [x2 + W * 0.2, ny + spread * H], [nx, ny + 0.03 * L]],
          { fill: mix(mix(top, bottom, 0.5), "#FFF3B0", k * (0.4 + 0.6 * (1 - st.light))) });
      }
    }
    for (const [place, dx, voff] of st.places) this.drawPlace(c, place, x1, y1, x2, y2, U, dx, voff, tt, dark, bottom);
    if (this.phase === "cruise") this.drawCruiseLife(c, x1, y1, x2, y2, U, st, tt, dark, bottom);
    const snow = mix(bottom, "#FFFFFF", 0.3);                                  // Schwebeteilchen
    for (let i = 0; i < 36; i++) {
      const px = x1 + pmod(rnd(i, 801) * W - st.scroll * (0.6 + 0.4 * rnd(i, 803)), W);
      const py = y1 + pmod(rnd(i, 802) * H + tt * U * 0.15 * (0.5 + rnd(i, 804)), H);
      if (!this.surfaceAbove(st, py, y1, U)) {
        const r = (0.8 + 1.2 * rnd(i, 805)) * s;
        c.oval(px - r, py - r, px + r, py + r, { fill: snow });
      }
    }
    const moving = ["start", "cruise", "arrive"].includes(this.phase);
    for (let i = 0; i < (moving ? 14 : 4); i++) {
      const age = (tt * (moving ? 1.2 : 0.4) + rnd(i, 811)) % 1;
      let [bx, by] = new SubFrame(subX, subY, L, st.angle).p(-0.52, 0);
      bx -= age * (moving ? 0.5 : 0.1) * W * 0.4;
      by += (rnd(i, 812) - 0.5) * 0.1 * L - age * 2 * U;
      const r = (1.5 + 3 * rnd(i, 813)) * s * (0.5 + age);
      if (!this.surfaceAbove(st, by, y1, U)) c.oval(bx - r, by - r, bx + r, by + r, { outline: mix("#FFFFFF", bottom, 0.3), width: Math.max(1, s) });
    }
    const door = this.door, tn = now();
    const crewIn = !(door && door.mode === "crew" && (door.way === "out" || tn < door.done));
    if (door && door.mode === "rov") this.drawRovOut(c, subX, subY, L, U, tt, tn, x1, y1, W, dark, bottom);
    drawSub(c, subX, subY, L, tt, st.prop, this.lights, crewIn, door && door.mode === "crew" ? 1 : 0, door && door.mode === "diver" ? 1 : 0, st.angle);
    if (st.bubbles > 0) {
      const F = new SubFrame(subX, subY, L, st.angle);
      for (let i = 0; i < Math.floor(40 * st.bubbles); i++) {
        const age = (tt * 0.9 + rnd(i, 821)) % 1;
        let [bx, by] = F.p(-0.35 + 0.75 * rnd(i, 822), -0.1);
        by -= age * 7 * U;
        bx += Math.sin(tt * 3 + i) * 0.4 * U;
        const r = (2 + 4 * rnd(i, 823)) * s;
        if (!this.surfaceAbove(st, by, y1, U)) c.oval(bx - r, by - r, bx + r, by + r, { fill: mix("#FFFFFF", top, 0.4), outline: "#FFFFFF" });
      }
    }
    if (door && door.mode === "diver") this.drawDivers(c, subX, subY, L, U, tt, tn, top);
    if (door && door.mode === "crew") this.drawCrew(c, st, x1, y1, W, U, subX, subY, L, tt, tn);
    if (this.sonar !== null && tn - this.sonar < 2.4) {                        // Sonar
      const [nx, ny] = new SubFrame(subX, subY, L, st.angle).p(0.5, 0);
      for (let k = 0; k < 3; k++) {
        const a = (tn - this.sonar - 0.3 * k) / 2;
        if (a > 0 && a < 1) {
          const r = a * W * 0.9;
          const pts = Array.from({ length: 13 }, (_, j) => [nx + r * Math.cos(rad(-40 + j * 80 / 12)), ny + r * Math.sin(rad(-40 + j * 80 / 12))]);
          c.line(pts, { fill: mix("#7FF7C8", bottom, a), width: Math.max(2, 3 * s * (1 - a)), cap: "round" });
        }
      }
    }
    this.drawReadout(c, x1, y1, st);
  }

  drawPlace(c, place, x1, y1, x2, y2, U, dx, voff, tt, dark, bg) {
    const s = this.app.s, W = x2 - x1;
    const X = xf => x1 + dx + xf * W, Y = v => y1 + (v - voff) * U;
    const px1 = Math.max(x1, X(0)), px2 = Math.min(x2, X(1));
    if (px2 <= px1) return;
    const top = place.top, home = place === this.home;
    if (top != null) {
      const sy = Y(top);
      if (sy > y1) {
        const sky = place.ice || place.code === "ANTARKTIS" ? ["#A9C8DE", "#E6F0F5"] : SEA_SKY, n = 6;
        for (let i = 0; i < n; i++) c.rect(px1, y1 + (sy - y1) * i / n, px2, y1 + (sy - y1) * (i + 1) / n + 1, mix(sky[0], sky[1], i / (n - 1)));
        for (let k = 0; k < 2; k++) {
          const cx = X(0.15 + 0.5 * k), cy = y1 + (sy - y1) * 0.3;
          if (y1 < cy && cy < sy - 10 * s) {
            for (const [ox, r] of [[-1, 0.9], [0, 1.3], [1.1, 0.8]]) c.oval(cx + ox * U * 1.4 - r * U, cy - r * U, cx + ox * U * 1.4 + r * U, cy + r * U * 0.6, { fill: "#FFFFFF" });
          }
        }
      }
      if (!place.ice && sy < y2) {                                             // Lichtstrahlen von oben
        const ray = mix(place.water[0], "#FFFFFF", 0.1);
        for (let k = 0; k < 5; k++) {
          const rx = X(0.08 + 0.2 * k + 0.02 * Math.sin(tt * 0.5 + k));
          c.polygon([[rx, Math.max(sy, y1)], [rx + 1.2 * U, Math.max(sy, y1)], [rx + 5 * U, y2], [rx + 2.5 * U, y2]], { fill: ray });
        }
      }
    }
    const pts = place.floor.map(([xf, v]) => [X(xf), Y(v)]);                  // Meeresboden
    const gcol = mix(place.ground, bg, dark * 0.8);
    c.polygon([[pts[0][0], y2 + 10], ...pts, [pts[pts.length - 1][0], y2 + 10]], { fill: gcol });
    c.line(pts, { fill: mix(gcol, "#FFFFFF", 0.15), width: Math.max(2, 3 * s) });
    for (let i = 0; i < 40; i++) {
      const xf = rnd(i, 831), gy = Y(this.floorV(place, xf)) + (0.5 + 4 * rnd(i, 832)) * U;
      if (gy < y2) {
        const r = (0.15 + 0.25 * rnd(i, 833)) * U;
        c.oval(X(xf) - r, gy - r * 0.6, X(xf) + r, gy + r * 0.6, { fill: mix(gcol, "#000000", 0.15) });
      }
    }
    if (home) this.drawHarbor(c, place, X, Y, U);
    if (place.ice) {
      const iy = Y(top);
      const edge = Array.from({ length: 21 }, (_, k) => [X(k / 20), iy + (1.2 + 0.8 * rnd(k, 841)) * U]);
      c.polygon([[X(0), iy - 1.2 * U], ...edge, [X(1), iy - 1.2 * U]], { fill: "#E6F4FA" });
      c.line(edge, { fill: "#A9D4E8", width: Math.max(2, 3 * s) });
      c.rect(X(0), iy - 1.3 * U, X(1), iy - 1.1 * U, "#FFFFFF");
    }
    for (const it of place.static) {
      const shp = this.shapes[it.shape], xf = it.x;
      const v = it.y !== undefined ? it.y : this.floorV(place, xf) + 0.3;
      drawShape(c, shp, X(xf), Y(v), it.size * U, !!it.flip, tt, xf * 7, dark, bg);
      if (shp.emit) {
        const e = shp.emit, ex = X(xf) + e.x * it.size * U, ey = Y(v) + e.y * it.size * U;
        for (let i = 0; i < 18; i++) {
          const age = (tt * 0.3 + rnd(i, 851)) % 1, r = (0.4 + 2.2 * age) * U * it.size / 10;
          const px = ex + Math.sin(tt * 1.3 + i) * age * 1.5 * U + age * 2 * U, py = ey - age * it.size * 1.2 * U;
          c.oval(px - r, py - r, px + r, py + r, { fill: mix(e.color || "#2A2522", bg, 0.15 + 0.7 * age) });
        }
        c.oval(ex - 0.6 * U, ey - 0.4 * U, ex + 0.6 * U, ey + 0.2 * U, { fill: "#E2752E" });
      }
    }
    const span = W * 1.4;
    place.swim.forEach((sw, j) => {
      const shp = this.shapes[sw.shape], L = sw.size * U;
      const base = pmod(sw.x * W + sw.speed * U * tt + 0.2 * W, span) - 0.2 * W;
      for (let k = 0; k < (sw.n || 1); k++) {
        const ox = k ? (rnd(k, 861 + j) - 0.5) * (sw.spread || 0) * U * 2 : 0;
        const oy = k ? (rnd(k, 871 + j) - 0.5) * (sw.spread || 0) * U : 0;
        const bob = Math.sin(tt * 1.3 + k + j) * 0.3 * U;
        drawShape(c, shp, X(0) + base + ox, Y(sw.y) + oy + bob, L, sw.speed < 0, tt, k * 1.7 + j, dark, bg);
      }
    });
    if (top != null && !place.ice) {
      const sy = Y(top);
      if (y1 - 10 < sy && sy < y2) {
        c.line(Array.from({ length: 41 }, (_, k) => [px1 + (px2 - px1) * k / 40, sy + Math.sin(k * 0.9 + tt * 2) * 0.25 * U]),
          { fill: "#E6F6FD", width: Math.max(2, 3 * s), cap: "round", join: "round" });
      }
    }
  }

  /** Kaimauer mit Steg, Kran und Hafengebäude in Kiel. */
  drawHarbor(c, place, X, Y, U) {
    const s = this.app.s, top = place.top, qy = Y(top - 2.3);
    c.polygon([[X(0.74), qy], [X(1.0), qy], [X(1.0), Y(26)], [X(0.74), Y(26)]], { fill: "#8A8F96" });
    for (let k = 0; k < 8; k++) c.line([[X(0.74), Y(top - 2.3 + 3 * k)], [X(1.0), Y(top - 2.3 + 3 * k)]], { fill: "#7A7F86", width: Math.max(1, s) });
    c.rect(X(0.74), qy - 0.3 * U, X(1.0), qy, "#6E737A");
    for (const xf of [0.77, 0.83]) c.rect(X(xf) - 0.3 * U, qy - 1.0 * U, X(xf) + 0.3 * U, qy - 0.3 * U, "#3A3F46");
    const bx1 = X(0.86), bx2 = X(1.0) + 2 * U;
    c.rect(bx1, Y(top - 10), bx2, qy - 0.3 * U, "#B5452B");
    c.rect(bx1, Y(top - 10.6), bx2, Y(top - 10), "#7A2A1C");
    for (let r = 0; r < 2; r++) {
      for (let k = 0; k < 3; k++) {
        const wx = bx1 + (1 + 2 * k) * U, wy = Y(top - 8.5 + 3 * r);
        c.rect(wx, wy, wx + 1.2 * U, wy + 1.4 * U, "#F2E6B0");
      }
    }
    c.rect(X(0.875), qy - 3 * U, X(0.875) + 1.6 * U, qy - 0.3 * U, "#5A2A1C");
    const f = this.app.font(Math.max(8, U * 0.55 / s), "bold");
    c.text((bx1 + X(1.0)) / 2, Y(top - 9.6), "U-BOOT-HAFEN KIEL", f, "#FFFFFF");
    const kx = X(0.79);                                                        // Kran
    c.line([[kx, qy - 0.3 * U], [kx, Y(top - 13)]], { fill: "#F2B233", width: Math.max(3, 0.5 * U) });
    c.line([[kx - 3 * U, Y(top - 12.5)], [kx + 9 * U, Y(top - 12.5)]], { fill: "#F2B233", width: Math.max(3, 0.45 * U) });
    c.line([[kx, Y(top - 12.5)], [kx - 6 * U, Y(top - 7)]], { fill: "#5A5A5A", width: Math.max(1, s) });
    c.rect(kx - 3.4 * U, Y(top - 12.9), kx - 1.6 * U, Y(top - 11.6), "#5A5A5A");
  }

  /** Mannschaft in orangen Overalls: vom Hafengebäude über den Steg in die Turmluke (oder umgekehrt). */
  drawCrew(c, st, x1, y1, W, U, subX, subY, L, tt, tn) {
    const d = this.door;
    if (d.closing !== null) return;
    const [hx, hy] = new SubFrame(subX, subY, L, st.angle).p(...SUB_HATCH), qx = x1 + 0.74 * W;
    c.line([[hx + 0.4 * U, hy], [qx, hy]], { fill: "#5A4632", width: Math.max(3, 0.35 * U) });
    c.line([[hx + 0.4 * U, hy - 1.0 * U], [qx, hy - 1.0 * U]], { fill: "#9AA4AE", width: Math.max(1, 0.12 * U) });
    const far = x1 + 0.9 * W;
    const path = d.way === "out"
      ? [[0, hx, hy + 1.5 * U, 0.3], [0.8, hx, hy, 1.0], [2.6, qx, hy, 1.0], [4.4, far, hy, 1.0]]
      : [[0, far, hy, 1.0], [1.8, qx, hy, 1.0], [3.6, hx, hy, 1.0], [4.4, hx, hy + 1.5 * U, 0.3]];
    for (let i = 0; i < 4; i++) {
      const u = tn - d.t0 - 0.9 * i;
      if (u < 0 || u >= path[path.length - 1][0]) continue;
      let x, y, sz;
      for (let k = 0; k + 1 < path.length; k++) {
        const [ta, xa, ya, sa] = path[k], [tb, xb, yb, sb] = path[k + 1];
        if (u <= tb) { const f = (u - ta) / (tb - ta); [x, y, sz] = [xa + (xb - xa) * f, ya + (yb - ya) * f, sa + (sb - sa) * f]; break; }
      }
      const look = { ...cleanerLook(60 + i), shirt: "#F28C28", pants: "#2B3A4A", hat: true };
      drawPerson(c, x, y, 1.8 * U * sz, look, "walk", tt * 9 + i);
    }
  }

  drawDivers(c, subX, subY, L, U, tt, tn, top) {
    const d = this.door, lx = subX + SUB_LOCK[0] * L, ly = subY + SUB_LOCK[1] * L;
    const kOut = d.closing === null ? smooth((tn - d.t0) / 2.5) : 1 - smooth((tn - d.closing) / d.back);
    for (let i = 0; i < 2; i++) {
      const a = tt * 0.45 + i * Math.PI;
      const ex = subX + 0.15 * L + Math.cos(a) * 0.55 * L, ey = subY + 0.36 * L + Math.sin(a) * 0.12 * L;
      const x = lx + (ex - lx) * kOut, y = ly + (ey - ly) * kOut;
      drawDiver(c, x, y, 2.2 * U, tt, Math.sin(a) > 0, i);
      for (let b = 0; b < 4; b++) {
        const age = (tt * 0.8 + b * 0.25 + i * 0.1) % 1;
        const bx = x + Math.sin(tt * 4 + b) * 0.2 * U, by = y - 0.5 * U - age * 5 * U, r = (0.12 + 0.12 * age) * U;
        c.oval(bx - r, by - r, bx + r, by + r, { outline: mix("#FFFFFF", top, 0.2), width: Math.max(1, this.app.s) });
      }
    }
  }

  drawRovOut(c, subX, subY, L, U, tt, tn, x1, y1, W, dark, bg) {
    const d = this.door, place = this.place();
    const lx = subX + 0.05 * L, ly = subY + 0.11 * L;
    const floorY = place ? y1 + (this.floorV(place, 0.55) - 2.2) * U : ly + 6 * U;
    const k = d.closing === null ? smooth((tn - d.t0) / 3) : 1 - smooth((tn - d.closing) / d.back);
    const ex = subX + 0.45 * L + Math.sin(tt * 0.4) * 0.3 * L;
    const x = lx + (ex - lx) * k, y = ly + 1.2 * U + (floorY - ly - 1.2 * U) * k;
    const mx = (lx + x) / 2 - 1.5 * U, my = (ly + y) / 2 + 2 * U;
    const curve = Array.from({ length: 13 }, (_, j) => {
      const u = j / 12;
      return [(1 - u) ** 2 * lx + 2 * u * (1 - u) * mx + u * u * x, (1 - u) ** 2 * ly + 2 * u * (1 - u) * my + u * u * y];
    });
    c.line(curve, { fill: "#F28C28", width: Math.max(1, 0.12 * U) });
    drawRov(c, x, y, 2.2 * U, tt, true, bg);
  }

  /** Unterwegs: Tiere ziehen vorbei – oben im Meer andere als in der Tiefsee. */
  drawCruiseLife(c, x1, y1, x2, y2, U, st, tt, dark, bg) {
    const W = x2 - x1, gap = 0.42 * W, s0 = st.scroll, pools = this.app.data.sea.cruise;
    const total = this.cruiseLen() * 0.35 * W, k0 = Math.floor(s0 / gap);
    for (let k = k0 - 1; k < k0 + 4; k++) {
      if (k < 1) continue;
      const p = Math.min(1, Math.max(0, (k * gap - 0.6 * W) / Math.max(1, total)));
      const dk = this.depthAt(p);
      const pool = dk < 150 ? pools.flach : dk < 1200 ? pools.mittel : pools.tief;
      const it = pool[Math.floor(rnd(k, 777) * pool.length) % pool.length], shp = this.shapes[it.shape];
      const toward = rnd(k, 779) < 0.35;
      const x = x1 + 0.6 * W + k * gap - s0 + (0.3 * rnd(k, 780) - 0.15) * W, y = y1 + (5 + 19 * rnd(k, 778)) * U, L = it.size * U;
      if (x < x1 - L * 2 || x > x2 + L * 2) continue;
      for (let j = 0; j < (it.n || 1); j++) {
        const ox = j ? (rnd(j, 881) - 0.5) * (it.spread || 0) * U * 2 : 0, oy = j ? (rnd(j, 882) - 0.5) * (it.spread || 0) * U : 0;
        drawShape(c, shp, x + ox, y + oy, L, toward, tt, j * 1.3 + k, dark, bg);
      }
      if (BIG_ANIMALS.has(it.shape) && !this.seen.has(k) && Math.abs(x - (x1 + 0.55 * W)) < 0.1 * W) {
        this.seen.add(k);
        if (shp.name) this.say(`Ich sehe ${shp.name}!`, 2.5);
      }
    }
  }

  drawReadout(c, x1, y1, st) {
    const app = this.app, s = app.s, f1 = app.font(22, "bold"), f2 = app.font(15, "bold");
    const lines = [[`Tiefe ${depthText(st.depth)}`, f1, "#FFFFFF"]];
    const place = this.place();
    if (place) lines.push([`Wasser ${place.temp.split(" –")[0]}`, f2, "#BFE2F7"]);
    else if (this.phase === "cruise") lines.push([this.boost === 0 ? `Tempo ${SUB_KMH} km/h` : `Tempo ${SUB_KMH} km/h · Zeitraffer`, f2, "#BFE2F7"]);
    const bw = Math.max(...lines.map(([t, f]) => f.measure(t))) + 30 * s;
    const bh = lines.reduce((a, [, f]) => a + f.linespace(), 0) + 18 * s;
    c.roundRect(x1 + 16 * s, y1 + 16 * s, x1 + 16 * s + bw, y1 + 16 * s + bh, 12 * s, { fill: "#0B1E33", outline: "#2E86B0", width: Math.max(1, 2 * s) });
    let y = y1 + 25 * s;
    for (const [t, f, col] of lines) { c.text(x1 + 31 * s, y, t, f, col, "nw"); y += f.linespace(); }
  }

  /** Querschnitt der Strecke: wie tief es unterwegs hinuntergeht. */
  drawProfile(c, x1, y1, x2, y2) {
    const app = this.app, s = app.s, pad = 12 * s;
    c.roundRect(x1, y1, x2, y2, 14 * s, { fill: "#0B1E33" });
    const lx1 = x1 + 64 * s, lx2 = x2 - pad, ly1 = y1 + pad + 6 * s, ly2 = y2 - pad;
    const sy = d => ly1 + (ly2 - ly1) * Math.sqrt(Math.max(0, d) / 11000);
    c.rect(x1 + 6 * s, y1 + 6 * s, x2 - 6 * s, ly1, "#7CC4EE");
    const f = app.font(11);
    for (const d of [100, 1000, 4000, 11000]) {
      const yy = sy(d);
      c.line([[lx1 - 4 * s, yy], [lx2, yy]], { fill: "#1E3A57", dash: [2, 4] });
      c.text(lx1 - 8 * s, yy, depthText(d), f, "#7FA6C8", "e");
    }
    const pts = Array.from({ length: 41 }, (_, i) => {
      const p = i / 40;
      return [lx1 + (lx2 - lx1) * p, sy(this.direction === 0 ? this.depthAt(p) : this.depthAt(1 - p))];
    });
    c.line(pts, { fill: "#FFE27A", width: Math.max(1, 2 * s), dash: [5, 4] });
    const prog = this.progress(), p = this.direction === 0 ? prog : 1 - prog;
    drawSub(c, lx1 + (lx2 - lx1) * p, sy(this.depthNow()), 34 * s, now() % 10000, ["start", "cruise", "arrive"].includes(this.phase) ? 1 : 0, false, false);
    c.text(lx1, y1 + pad - 2 * s, "Kiel", app.font(11, "bold"), "#0B1E33", "w");
    c.text(lx2, y1 + pad - 2 * s, this.dest.name, app.font(11, "bold"), "#0B1E33", "e");
  }

  drawPanel(c, w, h, px1, top) {
    const app = this.app, s = app.s;
    const px2 = w - 24 * s, py = top + 24 * s, pw = px2 - px1 - 48 * s;
    c.roundRect(px1 + 5 * s, py + 7 * s, px2 + 5 * s, h - 24 * s + 7 * s, 26 * s, { fill: SHADOW });
    c.roundRect(px1, py, px2, h - 24 * s, 26 * s, { fill: PANEL });
    const ix = px1 + 24 * s;
    const labelFont = app.font(14, "bold"), bigFont = app.font(26, "bold"), midFont = app.font(17, "bold");
    const mapH = Math.min(pw * 0.55, (h - top) * 0.24);
    this.drawProfile(c, ix - 8 * s, py + 16 * s, ix + pw + 8 * s, py + 16 * s + mapH);
    let y = py + 16 * s + mapH + 24 * s;
    const tg = this.target, dest = this.dest;
    c.text(ix, y, "TAUCHZIEL", labelFont, "#F7D117", "w");
    c.text(ix + pw, y, `${this.origin.name} → ${tg.name}`, app.font(14), "#B8C4D0", "e");
    y += 22 * s;
    c.text(ix, y, fitText(bigFont, tg.name, pw), bigFont, "white", "nw");
    y += bigFont.linespace();
    c.text(ix, y, fitText(midFont, tg.kind[0].toUpperCase() + tg.kind.slice(1), pw), midFont, "#CFE8FF", "nw");
    y += midFont.linespace();
    c.text(ix, y, fitText(midFont, `${seaKmText(dest.km)} · Fahrt ca. ${seaTravelText(dest.km)}`, pw), midFont, "#9FE3B0", "nw");
    y += midFont.linespace();
    c.text(ix, y, fitText(midFont, `Tiefe ${depthText(tg.depth)} · Wasser ${tg.temp.split(" –")[0]}`, pw), midFont, "#F2C38B", "nw");
    y += midFont.linespace() + 10 * s;
    c.roundRect(ix, y, ix + pw, y + 14 * s, 7 * s, { fill: "#3A4A5C" });
    const frac = this.progress();
    if (frac > 0) c.roundRect(ix, y, ix + Math.max(14 * s, pw * frac), y + 14 * s, 7 * s, { fill: this.line.color });
    const still = this.phase === "pad" || this.phase === "arrived";
    const buttons = [[this.phase === "cruise" ? "▶▶" : "▼", () => this.go(), this.phase === "pad" || this.phase === "cruise", "#F7D117", PANEL, 30],
      ["Ansage", () => this.announce(), true, "#3D8BD4", "white", 17],
      ["R", () => this.returnTrip(), this.phase === "arrived", "#8E6BBF", "white", 30],
      ["Ö", () => this.toggleOpen(), still, "#2BA59B", "white", 30],
      ["L", () => this.toggleLights(), true, this.lights ? "#F2B233" : "#5A6A7C", "white", 30],
      ["S", () => this.ping(), true, "#2E86B0", "white", 30]];
    const bgap = 10 * s, bsize = Math.min(84 * s, (pw - (buttons.length - 1) * bgap) / buttons.length);
    const by2 = h - 50 * s, btnY = by2 - bsize - 76 * s;
    let bx1 = (px1 + px2) / 2 - (buttons.length * bsize + (buttons.length - 1) * bgap) / 2;
    for (const [sym, cb, enabled, bg, fg, size] of buttons) {
      c.roundRect(bx1, btnY, bx1 + bsize, btnY + bsize, 20 * s, { fill: enabled ? bg : "#3A4A5C" });
      c.text(bx1 + bsize / 2, btnY + bsize / 2, sym, app.font(bsize > 70 * s ? size : size * 0.8, "bold"), enabled ? fg : "#5A6A7C");
      if (enabled) app.hit(bx1, btnY, bx1 + bsize, btnY + bsize, cb);
      bx1 += bsize + bgap;
    }
    let label, cb = null;
    if (this.phase === "pad") [label, cb] = [this.direction === 0 ? "⬇  Abtauchen" : "▶  Losfahren", () => this.go()];
    else if (this.phase === "arrived") [label, cb] = [this.direction === 0 ? "⟲  Zurück nach Kiel" : `⬇  Nochmal ${dest.to}`, () => this.returnTrip()];
    else label = "Gute Fahrt!";
    const rbw = px2 - px1 - 48 * s, rbh = 56 * s, rby = by2 - rbh;
    c.roundRect(ix, rby, ix + rbw, rby + rbh, 28 * s, { fill: cb ? "white" : "#3A4A5C" });
    const bf = app.font(20, "bold");
    c.text(ix + rbw / 2, rby + rbh / 2, fitText(bf, label, rbw - 20 * s), bf, cb ? PANEL : "#8A9AAC");
    if (cb) app.hit(ix, rby, ix + rbw, rby + rbh, cb);
    let [text, until] = this.message;
    if (!(text && now() < until)) {
      text = {
        pad: `Ö: ${this.doorLabel()} · ▼: Los`,
        start: this.direction === 0 ? "Abtauchen …" : "Losfahren …",
        cruise: "Tauchfahrt – ▼ fährt schneller · S: Sonar · L: Licht",
        arrive: this.direction === 1 ? "Auftauchen …" : "Gleich da …",
        arrived: this.direction === 0 ? `Willkommen ${tg.at}! V: Wissenswertes · Ö: ${this.doorLabel()}` : "Willkommen in Kiel! Ö: Mannschaft",
      }[this.phase];
      if (this.door) text = "Ö: alle wieder an Bord holen";
    }
    const boxY1 = y + 30 * s, boxY2 = btnY - 14 * s;
    if (boxY2 - boxY1 >= 40 * s) {
      c.roundRect(ix, boxY1, ix + pw, boxY2, 14 * s, { fill: "#11181F", outline: "#3A4A5C", width: 2 * s });
      const mf = app.font(boxY2 - boxY1 > 70 * s ? 22 : 19, "bold"), lh = mf.linespace();
      const lines = wrapText(mf, text, pw - 24 * s, Math.max(2, Math.floor((boxY2 - boxY1) / lh))).slice(0, Math.max(1, Math.floor((boxY2 - boxY1 - 8 * s) / lh)));
      let ty = (boxY1 + boxY2) / 2 - lh * (lines.length - 1) / 2;
      for (const ln of lines) { c.text((px1 + px2) / 2, ty, ln, mf, "#FFB000"); ty += lh; }
    }
  }
}

// --------------------------------------------------------------------------
// Reisebus ab Berlin ZOB: lange Fahrt über die Autobahn, die Landschaft wechselt
// --------------------------------------------------------------------------

const COACH_V = 0.6;           // Tempo bei 100 km/h (Fensterbreiten pro Sekunde)
const COACH_A = COACH_V / 3.0; // Anfahren und Bremsen
const BUS_X = 0.3;             // hier steht der Bus im Bild (Anteil der Breite)
const F_FAR = 0.2, F_MID = 0.35, F_NEAR = 0.65;     // Parallaxe: Berge, Mittelgrund, Straßenrand
const LM_F = 0.3, LM_DX = 0.33, LM_K = 0.0034;      // Wahrzeichen am Start und Ziel: Ebene, Lage, Größe
const HOLD_T = 0.6;            // Gepäckklappe auf- bzw. zuklappen
const CASE_COLORS = ["#E8483B", "#3D8BD4", "#F2B233", "#2F9E5B", "#8E6BBF", "#F07FA8"];
const TULIP_COLORS = ["#E8483B", "#F2D43A", "#F07FA8"];

// Landschaften: Himmel, Berge (Art, Farbe), Boden hinten und vorn, Dinge im Mittelgrund und am Straßenrand
const BIOMES = {
  stadt: { name: "Stadt", sky: ["#78B2E0", "#DCE9F2"], far: ["city", "#A7B4C0"], band: ["#9DA79C", "#A9B0A4"], near: ["#8FA286", "#97A88C"],
    mid: ["block", "block", "tower", "tree"], side: ["tree", "bush", "lamp"], say: "Wir fahren noch durch die Stadt – viele Häuser und Autos." },
  kiefern: { name: "Kiefernwald", sky: ["#74B0E0", "#DDEBF2"], far: ["forest", "#5F8466"], band: ["#CDBB86", "#B9B07A"], near: ["#C9B781", "#BFAF78"],
    mid: ["pines", "pines", "pines", "stand"], side: ["pine", "pine", "birch"],
    say: "Brandenburg hat ganz viel Kiefernwald. Der Boden ist sandig – fast wie am Strand!" },
  felder: { name: "Felder und Windräder", sky: ["#6FAEE2", "#DFEDF5"], far: ["flat", "#7FA07A"], band: ["#9CC46A", "#C9B45E", "#8DB85E", "#B7C86E"],
    near: ["#A3C86E", "#D3BE66", "#94BD62"], mid: ["wind", "wind", "village", "trees", "wind"], side: ["bush", "tree", "stand"],
    say: "Felder, so weit man schauen kann! Die großen Windräder machen aus Wind Strom." },
  raps: { name: "Rapsfelder", sky: ["#6AACE4", "#E2EEF6"], far: ["flat", "#80A07A"], band: ["#F2D43A", "#9CC46A", "#F0CF2E"], near: ["#F4D83E", "#A3C86E", "#F2D232"],
    mid: ["wind", "village", "trees", "wind"], side: ["bush", "tree"], say: "Das leuchtend gelbe Feld ist Raps. Aus den kleinen Samen presst man Öl." },
  seen: { name: "Seenland", sky: ["#6FB0E4", "#DDEEF6"], far: ["forest", "#5E8A66"], band: ["#8DBB6E", "#4F93C8", "#8DBB6E", "#4F93C8", "#7FB063"],
    near: ["#8DBB6E", "#86B566"], mid: ["lake", "trees", "reeds", "lake", "village"], side: ["tree", "birch", "reeds"],
    say: "Hier gibt es ganz viele Seen. Vielleicht siehst du ein Segelboot oder einen Kranich?" },
  kueste: { name: "Ostseeküste", sky: ["#5FA8E2", "#DDF0F9"], far: ["sea", "#3F8FC6"], band: ["#3F8FC6"], near: ["#E3D39E", "#D9C891"],
    mid: ["lighthouse", "thatch", "dune", "dune", "thatch"], side: ["grass", "grass", "bush"], say: "Riechst du das Meer? Hinter den Dünen liegt die Ostsee." },
  heide: { name: "Heide", sky: ["#74AEDF", "#E3E8F0"], far: ["flat", "#7E8A6A"], band: ["#9A7AA6", "#8D9A6A", "#A583AE"], near: ["#A07EA8", "#8F9C6C"],
    mid: ["sheep", "juniper", "birches", "sheep"], side: ["juniper", "birch"],
    say: "Das ist Heide. Im Spätsommer blüht sie lila, und Heidschnucken – das sind Schafe – fressen hier." },
  mittelgebirge: { name: "Mittelgebirge", sky: ["#78B0DA", "#E2EBEE"], far: ["hills", "#4E7A56"], band: ["#6F9E58", "#5A8A4E", "#7DAA5E"], near: ["#7DAA5E", "#6E9E54"],
    mid: ["firs", "timber", "castle", "firs", "timber"], side: ["fir", "fir", "tree"],
    say: "Jetzt wird es bergig! Auf den Hügeln wachsen dunkle Fichten, unten stehen Fachwerkhäuser." },
  elbsandstein: { name: "Sandsteinfelsen", sky: ["#70ACDF", "#E3EDF0"], far: ["mesa", "#B89A74"], band: ["#7FAE5E", "#6E9E54"], near: ["#7FAE5E", "#74A556"],
    mid: ["rocks", "firs", "rocks", "steamer"], side: ["fir", "pine", "tree"],
    say: "Schau mal, die Felsen! Sie sind aus Sandstein, den Wind und Wasser in Millionen Jahren geformt haben." },
  weinberge: { name: "Weinberge", sky: ["#6CAAE0", "#E6EEF0"], far: ["hills", "#8AA070"], band: ["#9DB56A", "#8CAA5E"], near: ["#9DB56A", "#93AE62"],
    mid: ["vines", "vines", "village", "vines"], side: ["vine", "vine", "tree"], say: "An den sonnigen Hängen wachsen Weintrauben. Die Reihen heißen Weinberge." },
  voralpen: { name: "Alpenvorland", sky: ["#5FA2DE", "#E2EEF8"], far: ["alps", "#8696B0"], band: ["#7DBB5E", "#6FAF52"], near: ["#80BE60", "#74B356"],
    mid: ["cows", "onion", "farm", "cows", "firs"], side: ["fir", "tree", "bush"], say: "Ganz hinten siehst du schon die Alpen. Hier grasen Kühe auf saftigen Wiesen." },
  alpen: { name: "Alpen", sky: ["#559CDC", "#E4F0FA"], far: ["alps", "#6E7E98"], band: ["#6FAF52", "#5E9E48"], near: ["#74B356", "#68A84C"],
    mid: ["firs", "farm", "cows", "firs", "onion"], side: ["fir", "fir", "bush"], say: "Die Alpen! Die höchsten Gipfel haben sogar im Sommer Schnee." },
  polder: { name: "Polder und Windmühlen", sky: ["#6FA8DE", "#E4ECF4"], far: ["flat", "#7EA07A"],
    band: ["#7EC86A", "#4F93C8", "#7EC86A", "#E8483B", "#7EC86A", "#F2D43A", "#F07FA8"], near: ["#86CC6E", "#7EC468"],
    mid: ["mill", "mill", "cows", "mill", "village"], side: ["tulips", "tulips", "bush"],
    say: "Die Niederlande sind flach wie ein Pfannkuchen. Früher pumpten Windmühlen das Wasser aus dem Land." },
  spreewald: { name: "Spreewald", sky: ["#72B0E0", "#DFEDE4"], far: ["forest", "#4F7A52"], band: ["#6FA05A", "#4C8FB5", "#6FA05A", "#62965A"], near: ["#6FA05A", "#66995A"],
    mid: ["punt", "alders", "log", "alders", "punt"], side: ["tree", "reeds", "tree"],
    say: "Der Spreewald: Hier gibt es mehr Kanäle als Straßen. Sogar die Post kommt manchmal mit dem Kahn!" },
  faehre: { name: "Fähre über die Ostsee", sky: ["#5FA8E2", "#DDF0F9"], far: ["sea", "#3F8FC6"], band: ["#3F8FC6"], near: ["#2F7FB8"],
    mid: ["ship", "gulls", "gulls"], side: [], say: "Der Bus fährt auf die Fähre! Jetzt geht es übers Meer nach Dänemark." },
};

/** Reisebus-Fahrten aus data/coach.json: vom ZOB in Berlin zu jedem Ziel und zurück. */
function addCoach(data) {
  if (data.lines.reisebus) return;
  const coach = data.coach || { home: null, targets: [] };
  data.coach = coach;
  const lines = [];
  if (coach.home) {
    const home = "COACH:" + coach.home.code;
    data.stations[home] = coach.home.stop;
    for (const tg of coach.targets) {
      const key = "COACH:" + tg.code;
      data.stations[key] = tg.name;
      lines.push({ name: tg.name, color: tg.color, directions: [[home, key], [key, home]] });
    }
  }
  data.lines.reisebus = lines;
}

/** Fahrzeit: „1½ Std.“ bzw. gesprochen „eineinhalb Stunden“ (auf halbe Stunden gerundet). */
function coachTimeText(hours, spoken = false) {
  const h = Math.max(0.5, Math.round(hours * 2) / 2);
  const whole = Math.floor(h), half = h % 1 >= 0.5;
  if (spoken) {
    if (whole === 0) return "eine halbe Stunde";
    const words = { 1: "ein", 2: "zwei", 3: "drei", 4: "vier", 5: "fünf", 6: "sechs", 7: "sieben", 8: "acht", 9: "neun", 10: "zehn" };
    if (half) return (whole === 1 ? "eineinhalb" : `${words[whole] || whole}einhalb`) + " Stunden";
    return whole === 1 ? "eine Stunde" : `${words[whole] || whole} Stunden`;
  }
  return (half ? `${whole}½` : String(whole)) + " Std.";
}

/** Landschaften der Strecke als [[Art, von, bis]] in Anteilen der Strecke, in Fahrtrichtung. */
function coachSegments(target, direction) {
  let segs = [], a = 0;
  for (const [key, end] of target.biomes) { segs.push([key, a, end]); a = end; }
  if (direction === 1) segs = segs.reverse().map(([k, a0, b0]) => [k, 1 - b0, 1 - a0]);
  return segs;
}

/** Schilder an der Strecke: [Anteil, Art, Text, …]. Blaue Entfernungstafeln kommen dazu. */
function coachSigns(target, home, direction) {
  const dest = direction === 0 ? target : home;
  const km = target.km;
  const signs = [];
  for (const sg of target.signs) {
    const [kind, frac] = sg;
    if (direction === 0) signs.push([frac, kind, ...sg.slice(2)]);
    else if (kind === "brown") signs.push([1 - frac, kind, sg[2]]);
    else if (kind === "border") signs.push([1 - frac, "border", "Deutschland", "Deutschland", "Guten Tag"]);
  }
  if (direction === 1) signs.push([0.94, "land", "Berlin"]);
  for (const frac of [0.12, 0.5, 0.82]) {
    if (signs.every(sg => Math.abs(frac - sg[0]) > 0.05)) {
      const rest = km * (1 - frac);
      signs.push([frac, "blue", dest.name, `${rest > 30 ? Math.round(rest / 10) * 10 : Math.round(rest)} km`]);
    }
  }
  return signs.sort((p, q) => p[0] - q[0] || String(p[1]).localeCompare(String(q[1])));
}

function boxShape(c, x1, y1, x2, y2, fill, outline, width = 1) {
  c.polygon([[x1, y1], [x2, y1], [x2, y2], [x1, y2]], { fill, outline, width });
}

/** Doppelstock-Reisebus von der Seite: yb = Straße, L = Länge, hold = Gepäckklappe 0…1 offen. */
function drawCoach(c, cx, yb, L, color = "#00838F", accent = "#FF8F00", wheel = 0, hold = 0, faces = [], dest = null, font = null, flip = false) {
  const mx = flip ? -1 : 1;
  const X = x => cx + mx * x * L;
  const P = pts => pts.map(([x, y]) => [X(x), yb - y * L]);
  const R = (xa, ya, xb, yb2, fill, outline, width) => boxShape(c, Math.min(X(xa), X(xb)), yb - yb2 * L, Math.max(X(xa), X(xb)), yb - ya * L, fill, outline, width);
  const top = 0.33, bot = 0.045;
  const dark = "#22303C", glass = "#2E4656";
  c.oval(X(-0.52), yb - 0.012 * L, X(0.52), yb + 0.012 * L, { fill: "#3C4248" });
  const body = [[-0.5, bot + 0.01], [-0.5, top - 0.03], [-0.49, top - 0.005], [-0.46, top], [0.43, top], [0.47, top - 0.01],
    [0.495, top - 0.05], [0.505, bot + 0.03], [0.5, bot], [-0.49, bot]];
  c.polygon(P(body), { fill: "#F7F8F8", outline: "#9AA3AB", width: Math.max(1, L / 300) });
  c.polygon(P([[-0.5, bot + 0.01], [-0.5, 0.15], [-0.3, 0.12], [0.05, 0.085], [0.3, 0.07], [0.505, 0.066], [0.505, bot + 0.03], [0.5, bot], [-0.49, bot]]), { fill: color });
  c.polygon(P([[-0.5, 0.165], [-0.3, 0.135], [0.05, 0.1], [0.3, 0.085], [0.505, 0.08], [0.505, 0.073], [0.3, 0.078], [0.05, 0.092], [-0.3, 0.127], [-0.5, 0.157]]), { fill: accent });
  c.polygon(P([[-0.47, top - 0.025], [0.4, top - 0.025], [0.44, top - 0.03], [0.47, top - 0.085], [-0.47, top - 0.085]]), { fill: glass });
  for (const [xa, xb] of [[-0.47, -0.3], [-0.28, -0.1], [0.1, 0.31]]) R(xa, top - 0.19, xb, top - 0.125, glass);
  for (const [fx, deck, skin, hair] of faces) {
    const hy = top - (deck ? 0.06 : 0.16), r = 0.018;
    c.oval(X(fx) - r * L, yb - (hy + r) * L, X(fx) + r * L, yb - (hy - r) * L, { fill: skin });
    c.oval(X(fx) - r * L, yb - (hy + r * 1.1) * L, X(fx) + r * L, yb - (hy + r * 0.1) * L, { fill: hair });
  }
  for (const x of [-0.3, -0.12, 0.06, 0.24]) c.line([X(x), yb - (top - 0.025) * L, X(x), yb - (top - 0.085) * L], { fill: "#F7F8F8", width: Math.max(1, L / 160) });
  c.polygon(P([[0.44, top - 0.012], [0.475, top - 0.02], [0.5, top - 0.07], [0.507, bot + 0.07], [0.45, bot + 0.07]]), { fill: "#3B5568" });
  c.line(P([[0.46, top - 0.02], [0.49, top - 0.11]]), { fill: "#7D98AB", width: Math.max(1, L / 250) });
  c.oval(X(0.465) - 0.018 * L, yb - 0.19 * L, X(0.465) + 0.018 * L, yb - 0.154 * L, { fill: "#E0AC85" });
  c.rect(X(0.465) - 0.02 * L, yb - 0.192 * L, X(0.465) + 0.02 * L, yb - 0.182 * L, "#1F3A68");
  R(0.33, bot + 0.005, 0.42, 0.215, "#2E4656", "#9AA3AB");
  c.line([X(0.375), yb - 0.215 * L, X(0.375), yb - (bot + 0.005) * L], { fill: "#9AA3AB", width: Math.max(1, L / 250) });
  if (dest && font) {
    R(0.31, 0.228, 0.44, 0.26, "#111111");
    c.text(X(0.375), yb - 0.244 * L, dest, font, LED);
  }
  const hx1 = -0.2, hx2 = 0.27, hy1 = bot + 0.005, hy2 = bot + 0.065;
  c.line([X(hx1), yb - hy2 * L, X(hx2), yb - hy2 * L], { fill: "#5A6670", width: Math.max(1, L / 400) });
  if (hold > 0) {
    R(hx1, hy1, hx2, hy2, "#1E252C");
    const fy = hy1 + (hy2 - hy1) * hold;
    c.polygon(P([[hx1, hy2], [hx2, hy2], [hx2, fy + 0.012 * hold], [hx1, fy + 0.012 * hold]]), { fill: color, outline: "#5A6670" });
  } else {
    for (const x of [-0.04, 0.12]) c.line([X(x), yb - hy2 * L, X(x), yb - hy1 * L], { fill: darker(color, 0.75), width: Math.max(1, L / 300) });
  }
  c.oval(X(0.49) - 0.01 * L, yb - 0.08 * L, X(0.49) + 0.01 * L, yb - 0.06 * L, { fill: "#FFF6B0" });
  R(-0.5, 0.08, -0.492, 0.13, "#D7263D");
  c.line(P([[0.495, top - 0.03], [0.53, top - 0.02], [0.535, top - 0.09]]), { fill: dark, width: Math.max(1, L / 180), join: "round" });
  R(0.527, top - 0.12, 0.543, top - 0.08, dark);
  for (const wx of [0.34, -0.27, -0.38]) {
    const r = 0.052;
    c.oval(X(wx) - r * L, yb - 2 * r * L, X(wx) + r * L, yb, { fill: "#2B2B2B" });
    c.oval(X(wx) - r * 0.55 * L, yb - r * 1.55 * L, X(wx) + r * 0.55 * L, yb - r * 0.45 * L, { fill: "#A8AEB5" });
    for (let k = 0; k < 3; k++) {
      const a = wheel * mx + k * 2 * Math.PI / 3;
      c.line([X(wx), yb - r * L, X(wx) + Math.cos(a) * r * 0.5 * L, yb - r * L + Math.sin(a) * r * 0.5 * L], { fill: "#5A6068", width: Math.max(1, L / 250) });
    }
  }
}

function drawCoachIcon(c, cx, cy, length, flip = false) {
  drawCoach(c, cx, cy + 0.17 * length, length, MODE.reisebus[3][1], "#FF8F00", 0, 0, [], null, null, flip);
}

/** Höhe der Berge am Horizont (Anteil der Bildhöhe) für eine Landschaft an der Stelle u. */
function coachFarH(kind, u) {
  if (kind === "flat") return 0.012 + 0.006 * Math.sin(u * 7.1) + 0.004 * Math.sin(u * 23.0);
  if (kind === "forest") return 0.03 + 0.008 * Math.sin(u * 5.3) + 0.012 * Math.abs(Math.sin(u * 61.0));
  if (kind === "hills") return 0.075 + 0.04 * Math.sin(u * 3.1) + 0.02 * Math.sin(u * 7.3 + 1) + 0.006 * Math.abs(Math.sin(u * 53.0));
  if (kind === "alps") {
    const tri = v => 1 - 2 * Math.abs(v - Math.floor(v) - 0.5);
    return 0.15 + 0.1 * tri(u * 2.7) + 0.05 * tri(u * 7.9 + 0.3) + 0.02 * tri(u * 19.0);
  }
  if (kind === "mesa") {
    const top = Math.max(0, Math.min(1, (Math.sin(u * 4.3) + Math.sin(u * 1.7) * 0.5 - 0.1) * 6));
    return 0.03 + 0.07 * top + 0.01 * Math.sin(u * 17.0);
  }
  if (kind === "city") return 0.02 + 0.06 * rnd(Math.floor(u * 22), 331) ** 2;
  return 0;
}

// --- Dinge in der Landschaft (Fuß bei x, y; q = Pixel pro Einheit, 1 Einheit ≈ 1 % der Bildhöhe) ---

function clPine(c, x, y, q, i) {
  const h = (11 + 5 * rnd(i, 401)) * q;
  c.line([x, y, x + 0.3 * q, y - h], { fill: "#A0603A", width: Math.max(1, 0.8 * q) });
  c.oval(x - 3.2 * q, y - h - 2.2 * q, x + 2.8 * q, y - h + 1.8 * q, { fill: "#2F5E3A" });
  c.oval(x - 1.2 * q, y - h - 3.4 * q, x + 3.8 * q, y - h + 0.4 * q, { fill: "#3A6E44" });
}
function clFir(c, x, y, q, i) {
  const h = (12 + 6 * rnd(i, 402)) * q;
  c.rect(x - 0.5 * q, y - 1.5 * q, x + 0.5 * q, y, "#5A3A22");
  c.polygon([[x - 3.5 * q, y - 1.5 * q], [x + 3.5 * q, y - 1.5 * q], [x, y - h]], { fill: "#24502F" });
}
function clTree(c, x, y, q, i, col = "#4E8C4E") {
  const h = (9 + 4 * rnd(i, 403)) * q;
  c.rect(x - 0.6 * q, y - h * 0.5, x + 0.6 * q, y, "#6B4A2E");
  c.oval(x - 4 * q, y - h - 1.5 * q, x + 4 * q, y - h * 0.4, { fill: col });
  c.oval(x - 2.5 * q, y - h - 2.5 * q, x + 3 * q, y - h * 0.7, { fill: mix(col, "#FFFFFF", 0.12) });
}
function clBirch(c, x, y, q, i) {
  const h = (10 + 4 * rnd(i, 404)) * q;
  c.rect(x - 0.5 * q, y - h * 0.8, x + 0.5 * q, y, "#F2F2EE");
  for (let k = 0; k < 3; k++) {
    const yy = y - (2 + k * 2.5) * q;
    c.line([x - 0.5 * q, yy, x + 0.2 * q, yy], { fill: "#2B2B2B", width: Math.max(1, 0.4 * q) });
  }
  c.oval(x - 2.8 * q, y - h - 1.5 * q, x + 2.8 * q, y - h * 0.45, { fill: "#8CBF5A" });
}
function clBush(c, x, y, q) {
  c.oval(x - 3 * q, y - 3.2 * q, x + 3 * q, y + 0.3 * q, { fill: "#5E9A4E" });
  c.oval(x - 1 * q, y - 4 * q, x + 3.5 * q, y, { fill: "#6AA85A" });
}
function clReeds(c, x, y, q, i) {
  for (let k = 0; k < 6; k++) {
    const dx = (k - 2.5) * 0.8 * q;
    c.line([x + dx, y, x + dx * 1.4, y - (4 + 2 * rnd(i, 410 + k)) * q], { fill: "#8A8A3A", width: Math.max(1, 0.4 * q) });
  }
  c.oval(x - 0.4 * q, y - 6.4 * q, x + 0.4 * q, y - 4.6 * q, { fill: "#6B4A2E" });
}
function clGrass(c, x, y, q, i) {
  for (let k = 0; k < 5; k++) {
    const dx = (k - 2) * 0.9 * q;
    c.line([x + dx, y, x + dx * 1.8, y - (2.5 + 1.5 * rnd(i, 420 + k)) * q], { fill: "#9AA05A", width: Math.max(1, 0.35 * q) });
  }
}
function clLamp(c, x, y, q) {
  c.line([x, y, x, y - 12 * q, x + 2 * q, y - 12.5 * q], { fill: "#6E7378", width: Math.max(1, 0.5 * q) });
  c.oval(x + 1.2 * q, y - 13 * q, x + 3 * q, y - 12 * q, { fill: "#F4E6A0" });
}
/** Hochsitz für Jäger am Waldrand. */
function clStand(c, x, y, q) {
  const col = "#7A5A3A";
  for (const dx of [-1.5, 1.5]) c.line([x + dx * q, y, x + dx * 0.6 * q, y - 8 * q], { fill: col, width: Math.max(1, 0.5 * q) });
  for (let k = 0; k < 4; k++) {
    const yy = y - (1.5 + k * 1.7) * q;
    c.line([x - 1.3 * q, yy, x + 1.3 * q, yy], { fill: col, width: Math.max(1, 0.3 * q) });
  }
  c.rect(x - 1.8 * q, y - 11 * q, x + 1.8 * q, y - 8 * q, col);
  c.polygon([[x - 2.4 * q, y - 11 * q], [x + 2.4 * q, y - 11 * q], [x, y - 13 * q]], { fill: "#5A4030" });
}
function clVine(c, x, y, q) {
  c.line([x, y, x, y - 4 * q], { fill: "#6B4A2E", width: Math.max(1, 0.4 * q) });
  c.oval(x - 1.6 * q, y - 5 * q, x + 1.6 * q, y - 2 * q, { fill: "#5E9A3E" });
  c.oval(x - 0.6 * q, y - 2.6 * q, x + 0.6 * q, y - 1.4 * q, { fill: "#6E3A6E" });
}
function clJuniper(c, x, y, q) {
  c.oval(x - 1.6 * q, y - 7 * q, x + 1.6 * q, y + 0.2 * q, { fill: "#2F5A3A" });
}
function clTulips(c, x, y, q, i) {
  const cols = ["#E8483B", "#F2D43A", "#F07FA8", "#FFFFFF"];
  for (let k = 0; k < 7; k++) {
    const dx = (k - 3) * 1.3 * q;
    const col = cols[Math.floor(rnd(i, 430) * 4 + Math.floor(k / 3)) % 4];
    c.line([x + dx, y, x + dx, y - 2 * q], { fill: "#4E8C3E", width: Math.max(1, 0.3 * q) });
    c.oval(x + dx - 0.6 * q, y - 2.8 * q, x + dx + 0.6 * q, y - 1.6 * q, { fill: col });
  }
}

const SIDE_DRAW = { pine: clPine, fir: clFir, tree: clTree, birch: clBirch, bush: clBush, reeds: clReeds, grass: clGrass, lamp: clLamp,
  stand: clStand, vine: clVine, juniper: clJuniper, tulips: clTulips };

function clHouse(c, x, y, q, w, h, wall, roof, timber = false) {
  c.rect(x - w / 2 * q, y - h * q, x + w / 2 * q, y, wall);
  c.polygon([[x - (w / 2 + 0.8) * q, y - h * q], [x + (w / 2 + 0.8) * q, y - h * q], [x, y - (h + w * 0.5) * q]], { fill: roof });
  if (timber) {
    for (let k = 0; k <= Math.floor(w / 2); k++) {
      const xx = x + (-w / 2 + k * 2) * q;
      c.line([xx, y, xx, y - h * q], { fill: "#5A3A22", width: Math.max(1, 0.3 * q) });
    }
    c.line([x - w / 2 * q, y - h / 2 * q, x + w / 2 * q, y - h / 2 * q], { fill: "#5A3A22", width: Math.max(1, 0.3 * q) });
  } else {
    c.rect(x - 0.25 * w * q, y - h * 0.65 * q, x - 0.05 * w * q, y - h * 0.35 * q, "#CFE3F2");
    c.rect(x + 0.05 * w * q, y - h * 0.65 * q, x + 0.25 * w * q, y - h * 0.35 * q, "#CFE3F2");
  }
}

function clChurch(c, x, y, q, onion = false) {
  c.rect(x - 4 * q, y - 6 * q, x + 4 * q, y, "#F2EEE4");
  c.polygon([[x - 4.5 * q, y - 6 * q], [x + 4.5 * q, y - 6 * q], [x + 2 * q, y - 9 * q], [x - 2 * q, y - 9 * q]], { fill: "#B04A35" });
  c.rect(x + 2 * q, y - 13 * q, x + 5 * q, y, "#F2EEE4");
  if (onion) {
    c.oval(x + 1.6 * q, y - 16.5 * q, x + 5.4 * q, y - 12.5 * q, { fill: "#4E7A5E" });
    c.polygon([[x + 2.6 * q, y - 16 * q], [x + 4.4 * q, y - 16 * q], [x + 3.5 * q, y - 19 * q]], { fill: "#4E7A5E" });
  } else {
    c.polygon([[x + 1.6 * q, y - 13 * q], [x + 5.4 * q, y - 13 * q], [x + 3.5 * q, y - 20 * q]], { fill: "#3E4A54" });
  }
}

/** Ein Ding im Mittelgrund der Landschaft. */
function midObject(c, kind, x, y, q, i, t) {
  const Q = (pts) => pts.map(([px, py]) => [x + px * q, y + py * q]);
  if (kind === "wind") {
    const h = 26 * q;
    c.polygon([[x - 0.9 * q, y], [x + 0.9 * q, y], [x + 0.4 * q, y - h], [x - 0.4 * q, y - h]], { fill: "#F2F4F5" });
    c.rect(x - 0.8 * q, y - h - 0.8 * q, x + 1.8 * q, y - h + 0.8 * q, "#E6EAEC");
    const a0 = t * 1.6 + i;
    for (let k = 0; k < 3; k++) {
      const a = a0 + k * 2 * Math.PI / 3;
      c.line([x, y - h, x + Math.cos(a) * 11 * q, y - h + Math.sin(a) * 11 * q], { fill: "#F7F8F8", width: Math.max(1, 0.9 * q) });
    }
  } else if (kind === "village") {
    [[-9, "#F2E4C8"], [-3, "#E8D6B0"], [9, "#F0E8DC"]].forEach(([dx, col], k) => clHouse(c, x + dx * q, y, q, 5, 4 + rnd(i, 440 + k) * 2, col, "#B04A35"));
    clChurch(c, x + 2 * q, y, q);
  } else if (kind === "trees") {
    for (let k = 0; k < 4; k++) clTree(c, x + (k - 1.5) * 5 * q, y, q * 0.9, i * 7 + k, "#4E8C4E");
  } else if (kind === "pines") {
    for (let k = 0; k < 6; k++) clPine(c, x + (k - 2.5) * 3.8 * q, y, q * (0.85 + 0.3 * rnd(i, 450 + k)), i * 9 + k);
  } else if (kind === "firs") {
    for (let k = 0; k < 5; k++) clFir(c, x + (k - 2) * 4.2 * q, y, q * (0.8 + 0.4 * rnd(i, 455 + k)), i * 9 + k);
  } else if (kind === "birches") {
    for (let k = 0; k < 3; k++) clBirch(c, x + (k - 1) * 4.5 * q, y, q, i * 5 + k);
  } else if (kind === "alders") {
    for (let k = 0; k < 3; k++) clTree(c, x + (k - 1) * 6 * q, y, q * 1.1, i * 5 + k, "#3F7A3C");
  } else if (kind === "block") {
    for (let k = 0; k < 3; k++) {
      const w = (6 + 4 * rnd(i, 460 + k)) * q, h = (8 + 14 * rnd(i, 463 + k)) * q;
      const bx = x + (k - 1) * 8 * q;
      const col = ["#C9CED6", "#E3D9C6", "#B8C4CE", "#E8C9A0"][Math.floor(rnd(i, 466 + k) * 4)];
      c.rect(bx - w / 2, y - h, bx + w / 2, y, col);
      for (let yy = 0; yy < Math.floor(h / q / 3); yy++) {
        c.line([bx - w / 2 + q, y - (yy * 3 + 2) * q, bx + w / 2 - q, y - (yy * 3 + 2) * q], { fill: "#8FA3B5", width: Math.max(1, q), dash: [Math.max(1, q), Math.max(1, q)] });
      }
    }
  } else if (kind === "tower") {
    const w = 7 * q, h = 30 * q;
    c.rect(x - w / 2, y - h, x + w / 2, y, "#9FB3C4");
    for (let yy = 0; yy < 9; yy++) c.line([x - w / 2 + q, y - (yy * 3 + 2) * q, x + w / 2 - q, y - (yy * 3 + 2) * q], { fill: "#D6E4EE", width: Math.max(1, q) });
  } else if (kind === "tree") {
    clTree(c, x, y, q, i);
  } else if (kind === "lake") {
    c.oval(x - 14 * q, y - 1.5 * q, x + 14 * q, y + 1.5 * q, { fill: "#4F93C8" });
    c.polygon(Q([[-2, -0.6], [3, -0.6], [2.4, 0.4], [-1.4, 0.4]]), { fill: "#FFFFFF" });
    c.polygon(Q([[0.4, -0.8], [0.4, -7], [3.4, -1]]), { fill: "#FFFFFF" });
  } else if (kind === "reeds") {
    for (let k = 0; k < 3; k++) clReeds(c, x + (k - 1) * 3 * q, y, q * 0.8, i * 3 + k);
  } else if (kind === "lighthouse") {
    const h = 22 * q;
    for (let k = 0; k < 5; k++) {
      const ya = y - h * k / 5, yb = y - h * (k + 1) / 5, wa = 2.6 - 1.0 * k / 5, wb = 2.6 - 1.0 * (k + 1) / 5;
      c.polygon([[x - wa * q, ya], [x + wa * q, ya], [x + wb * q, yb], [x - wb * q, yb]], { fill: k % 2 === 0 ? "#D7263D" : "#FFFFFF" });
    }
    boxShape(c, x - 1.8 * q, y - h - 3 * q, x + 1.8 * q, y - h, "#FFF3B0", "#3A3A3A");
    c.polygon([[x - 2.2 * q, y - h - 3 * q], [x + 2.2 * q, y - h - 3 * q], [x, y - h - 5.5 * q]], { fill: "#D7263D" });
    if (Math.floor(t * 1.2) % 2 === 0) c.polygon([[x, y - h - 1.5 * q], [x + 14 * q, y - h - 4 * q], [x + 14 * q, y - h + 1 * q]], { fill: "#FFF7C8" });
  } else if (kind === "thatch") {
    c.rect(x - 6 * q, y - 4.5 * q, x + 6 * q, y, "#FFFFFF");
    c.polygon(Q([[-7.5, -4], [7.5, -4], [3, -10], [-3, -10]]), { fill: "#8A7A52" });
    c.rect(x - 3 * q, y - 3 * q, x - 1 * q, y - 1.2 * q, "#3D8BD4");
    c.rect(x + 1.5 * q, y - 3 * q, x + 3.5 * q, y - 1.2 * q, "#3D8BD4");
  } else if (kind === "dune") {
    c.polygon(Q([[-14, 0], [-10, -3], [-6, -5], [-2, -5.8], [2, -6], [7, -4.5], [11, -2], [14, 0]]), { fill: "#E8D9A8" });
    for (let k = 0; k < 5; k++) clGrass(c, x + (k - 2) * 4 * q, y - (Math.abs(k - 2) < 2 ? 3 : 1) * q, q, i * 5 + k);
  } else if (kind === "sheep") {
    for (let k = 0; k < 3; k++) {
      const sx = x + (k - 1) * 5 * q;
      c.oval(sx - 2 * q, y - 3 * q, sx + 2 * q, y - 0.8 * q, { fill: "#F2F0EA" });
      c.oval(sx + 1.4 * q, y - 3.2 * q, sx + 2.8 * q, y - 1.8 * q, { fill: "#2B2B2B" });
      for (const dx of [-1.2, 1.0]) c.line([sx + dx * q, y - q, sx + dx * q, y], { fill: "#2B2B2B", width: Math.max(1, 0.35 * q) });
    }
  } else if (kind === "juniper") {
    for (let k = 0; k < 3; k++) clJuniper(c, x + (k - 1) * 4 * q, y, q * (0.8 + 0.4 * rnd(i, 470 + k)));
  } else if (kind === "timber") {
    clHouse(c, x - 5 * q, y, q, 7, 6, "#F2E4C8", "#B04A35", true);
    clHouse(c, x + 4 * q, y, q, 6, 5, "#F6EBD6", "#8C3A2A", true);
  } else if (kind === "castle") {
    c.polygon(Q([[-14, 0], [-10, -5], [-6, -8], [0, -9], [6, -9], [10, -6], [14, 0]]), { fill: "#5E8A4E" });
    c.rect(x - 5 * q, y - 14 * q, x + 5 * q, y - 8 * q, "#C9B59A");
    c.rect(x + 3 * q, y - 19 * q, x + 6 * q, y - 8 * q, "#C9B59A");
    c.polygon(Q([[2.5, -19], [6.5, -19], [4.5, -23]]), { fill: "#5A6E7A" });
    for (let k = 0; k < 5; k++) c.rect(x - 5 * q + k * 2 * q, y - 15 * q, x - 4 * q + k * 2 * q, y - 14 * q, "#C9B59A");
  } else if (kind === "rocks") {
    for (let k = 0; k < 3; k++) {
      const rx = x + (k - 1) * 6 * q, rh = (12 + 10 * rnd(i, 475 + k)) * q, rw = (3 + 2 * rnd(i, 478 + k)) * q;
      c.polygon([[rx - rw, y], [rx + rw, y], [rx + rw * 0.8, y - rh], [rx - rw * 0.7, y - rh]], { fill: "#C9A27A" });
      c.line([rx - rw * 0.2, y, rx - rw * 0.1, y - rh], { fill: "#A9825C", width: Math.max(1, 0.5 * q) });
      c.polygon([[rx - 2 * q, y - rh], [rx + 2 * q, y - rh], [rx, y - rh - 4 * q]], { fill: "#2F5E3A" });
    }
  } else if (kind === "steamer") {
    c.rect(x - 18 * q, y - 0.5 * q, x + 18 * q, y + 1.5 * q, "#4F8FB0");
    c.polygon(Q([[-8, -0.5], [8, -0.5], [7, -2.5], [-7, -2.5]]), { fill: "#FFFFFF" });
    c.rect(x - 5 * q, y - 4.5 * q, x + 5 * q, y - 2.5 * q, "#FFFFFF");
    c.rect(x - 0.6 * q, y - 8 * q, x + 0.6 * q, y - 4.5 * q, "#2B2B2B");
    c.oval(x + 2 * q, y - 4 * q, x + 5 * q, y - 0.8 * q, { fill: "#C9302C" });
  } else if (kind === "vines") {
    c.polygon(Q([[-16, 0], [-11, -5], [-6, -9], [1, -11], [8, -11], [12, -7], [16, 0]]), { fill: "#8CAA5E" });
    for (let k = 0; k < 6; k++) {
      const yy = y - (1.2 + k * 1.4) * q, span = 14 - k * 1.8;
      c.line([x - span * q, yy, x + span * q * 0.9, yy - 0.6 * q], { fill: "#4E7A34", width: Math.max(1, 0.7 * q), dash: [Math.max(1, q), Math.max(1, q * 0.6)] });
    }
  } else if (kind === "cows") {
    for (let k = 0; k < 2; k++) {
      const kx = x + (k - 0.5) * 7 * q;
      c.rect(kx - 2.5 * q, y - 3.5 * q, kx + 2.5 * q, y - 1.2 * q, "#FFFFFF");
      c.oval(kx - 1.6 * q, y - 3.5 * q, kx + 0.2 * q, y - 2.2 * q, { fill: "#2B2B2B" });
      c.rect(kx + 2.3 * q, y - 4 * q, kx + 3.8 * q, y - 2.4 * q, "#FFFFFF");
      for (const dx of [-2, -1, 1.4, 2.2]) c.line([kx + dx * q, y - 1.2 * q, kx + dx * q, y], { fill: "#5A5A5A", width: Math.max(1, 0.35 * q) });
    }
  } else if (kind === "onion") {
    clChurch(c, x, y, q, true);
    clHouse(c, x - 8 * q, y, q, 5, 4, "#F4EEE2", "#8C4A2A");
  } else if (kind === "farm") {
    c.rect(x - 7 * q, y - 5 * q, x + 7 * q, y, "#F4EEE2");
    c.rect(x - 7 * q, y - 8 * q, x + 7 * q, y - 5 * q, "#9A6A3A");
    c.polygon(Q([[-9, -8], [9, -8], [0, -12]]), { fill: "#6E4A2E" });
    for (let k = 0; k < 4; k++) c.rect(x + (-5.5 + k * 3) * q, y - 7.5 * q, x + (-4 + k * 3) * q, y - 6.6 * q, "#E8483B");
  } else if (kind === "mill") {
    c.polygon(Q([[-3, 0], [3, 0], [1.8, -12], [-1.8, -12]]), { fill: "#6E4A3A" });
    c.polygon(Q([[-2.2, -12], [2.2, -12], [0, -15]]), { fill: "#3A3A3A" });
    const a0 = t * 0.9 + i, hx = x, hy = y - 12.5 * q;
    for (let k = 0; k < 4; k++) {
      const a = a0 + k * Math.PI / 2;
      const ex = hx + Math.cos(a) * 10 * q, ey = hy + Math.sin(a) * 10 * q, nx = -Math.sin(a) * 1.3 * q, ny = Math.cos(a) * 1.3 * q;
      const bx = hx + Math.cos(a) * 2 * q, by = hy + Math.sin(a) * 2 * q;
      c.polygon([[bx, by], [ex, ey], [ex + nx, ey + ny], [bx + nx, by + ny]], { fill: "#F2EEE4", outline: "#5A4A3A" });
    }
  } else if (kind === "punt") {
    c.rect(x - 16 * q, y - 0.5 * q, x + 16 * q, y + 1.5 * q, "#4C8FB5");
    c.polygon(Q([[-8, -0.5], [8, -0.5], [9, -1.6], [-9, -1.6]]), { fill: "#5A3A22" });
    for (let k = 0; k < 3; k++) {
      c.oval(x + (-5 + k * 3) * q, y - 4 * q, x + (-3.6 + k * 3) * q, y - 2.6 * q, { fill: SKIN[k] });
      c.rect(x + (-5.2 + k * 3) * q, y - 2.6 * q, x + (-3.4 + k * 3) * q, y - 1.6 * q, SHIRT[k + 1]);
    }
    c.line([x + 6 * q, y - 6 * q, x + 9 * q, y + 1.5 * q], { fill: "#8A6A3A", width: Math.max(1, 0.4 * q) });
    c.oval(x + 5.3 * q, y - 6.6 * q, x + 6.7 * q, y - 5.2 * q, { fill: SKIN[0] });
  } else if (kind === "log") {
    c.rect(x - 5 * q, y - 5 * q, x + 5 * q, y, "#8A5A34");
    c.polygon(Q([[-7, -5], [7, -5], [0, -10]]), { fill: "#7A6A4A" });
    c.rect(x - 1 * q, y - 3.5 * q, x + 1.4 * q, y - 1.5 * q, "#2E5A7A");
  } else if (kind === "ship") {
    c.polygon(Q([[-14, -3], [14, -3], [11, 0], [-12, 0]]), { fill: "#F4F4F4" });
    c.rect(x - 9 * q, y - 6 * q, x + 7 * q, y - 3 * q, "#FFFFFF");
    c.rect(x + 2 * q, y - 9 * q, x + 5 * q, y - 6 * q, "#C8102E");
    c.line([x - 12 * q, y - 1.5 * q, x + 12 * q, y - 1.5 * q], { fill: "#1F3A68", width: Math.max(1, 0.8 * q) });
  } else if (kind === "gulls") {
    for (let k = 0; k < 3; k++) {
      const gx = x + (k - 1) * 6 * q, gy = y - (14 + 5 * rnd(i, 480 + k)) * q + Math.sin(t * 2 + k) * q;
      const wing = 2.5 * q * (0.8 + 0.4 * Math.abs(Math.sin(t * 6 + k + i)));
      c.line([gx - wing, gy - wing * 0.4, gx, gy, gx + wing, gy - wing * 0.4], { fill: "#F4F4F4", width: Math.max(1, 0.5 * q), join: "round" });
    }
  }
}

/** Schild am Straßenrand: blau (Entfernung), braun (Sehenswürdigkeit), weiß (Bundesland), Europa (Grenze). */
function drawRoadSign(c, app, x, yGround, s, sign, H) {
  const kind = sign[1];
  const f = app.font(15, "bold"), f2 = app.font(12, "bold");
  let lines, fill, ink;
  if (kind === "blue") [lines, fill, ink] = [[sign[2] + "  " + sign[3]], "#1D5FA8", "white"];
  else if (kind === "brown") [lines, fill, ink] = [[sign[2]], "#7A4A28", "white"];
  else if (kind === "land") [lines, fill, ink] = [["Willkommen in", sign[2]], "#FFFFFF", "#2B2B2B"];
  else [lines, fill, ink] = [[sign[2]], "#1D4FA8", "white"];
  const tw = Math.max(...lines.map(t => f.measure(t))) + 24 * s + (kind === "border" ? 40 * s : 0);
  const th = 30 * s * lines.length + 8 * s;
  const top = yGround - 0.3 * H;
  for (const dx of [-tw * 0.3, tw * 0.3]) c.rect(x + dx - 2 * s, top + th, x + dx + 2 * s, yGround, "#8E969E");
  c.roundRect(x - tw / 2, top, x + tw / 2, top + th, 6 * s, { fill, outline: kind !== "land" ? "white" : "#2B2B2B", width: Math.max(1, 2 * s) });
  const tx = x + (kind === "border" ? 20 * s : 0);
  lines.forEach((t, k) => c.text(tx, top + 19 * s + k * 30 * s, t, k === lines.length - 1 ? f : f2, ink));
  if (kind === "border") {
    const ex = x - tw / 2 + 24 * s, ey = top + th / 2, er = 12 * s;
    for (let k = 0; k < 12; k++) {
      const a = 2 * Math.PI * k / 12, sx = ex + Math.cos(a) * er, sy = ey + Math.sin(a) * er;
      c.oval(sx - 1.8 * s, sy - 1.8 * s, sx + 1.8 * s, sy + 1.8 * s, { fill: "#FFD617" });
    }
  }
}

class CoachScreen extends Screen {
  /** Reisebus-Fahrt: am ZOB einsteigen (Gepäck mit Ö einladen), über die Autobahn durch wechselnde Landschaften,
   *  Pause an der Raststätte (P), Ankunft am Ziel – und zurück (R). */
  constructor(app, index, direction = 0, linesScreen = null) {
    super(app);
    this.kind = "reisebus";
    this.index = index;
    this.linesScreen = linesScreen;
    this.line = app.data.lines.reisebus[index];
    this.dest = app.data.coach.targets[index];
    this.home = app.data.coach.home;
    this.direction = direction;
    const rng = seededRandom(this.dest.code);
    const seats = [];
    for (let k = 0; k < 9; k++) seats.push([-0.43 + k * 0.1, true]);
    seats.push([-0.42, false], [-0.2, false], [0.15, false], [0.25, false]);
    this.faces = [];
    for (const [fx, deck] of seats) { const sk = rng.choice(SKIN), ha = rng.choice(HAIR); if (rng.random() < 0.75) this.faces.push([fx, deck, sk, ha]); }
    this.walkers = [0, 1, 2, 3].map(() => randomLook(rng));
    this.weathers = {};
    for (const p of [this.home, this.dest]) this.weathers[p.code] = flightWeather(p, app.today);
    this.startStop();
  }

  startStop() {
    this.phase = "stop";
    this.X = 0;
    this.v = 0;
    this.boostUntil = 0;
    this.last = now();
    this.wheel = 0;
    this.hold = null;
    this.restAt = null;
    this.restSpot = null;      // wo die Raststätte steht (bleibt sichtbar, bis sie aus dem Bild ist)
    this.restT0 = null;
    this.fact = 0;
    this.passed = new Set();
    this.biomeNow = null;
    this.segs = coachSegments(this.dest, this.direction);
    this.signs = coachSigns(this.dest, this.home, this.direction);
    this.total = COACH_V * (14 + 3.5 * this.dest.hours);
    this.say(`Reisebus ${this.direction === 0 ? this.target.to : "nach Berlin"}! Ö: Gepäck · ▼: Los`, 4);
  }

  // --- Zustand ---
  get origin() { return this.direction === 0 ? this.home : this.dest; }
  get target() { return this.direction === 0 ? this.dest : Object.assign({}, this.home, { to: "nach Berlin", at: "in Berlin" }); }
  say(text, seconds = 2.5) { this.message = [text, now() + seconds]; }
  progress() { return Math.max(0, Math.min(1, this.X / this.total)); }

  /** [[Landschaft, Gewicht]] an der Stelle Xr der Strecke – an den Grenzen gehen zwei ineinander über. */
  biomeMix(Xr) {
    const f = Math.max(0, Math.min(1, Xr / this.total)), tw = 0.7 / this.total, segs = this.segs;
    for (let k = 0; k < segs.length; k++) {
      const [key, a, b] = segs[k];
      if (f <= b || k === segs.length - 1) {
        if (k + 1 < segs.length && f > b - tw / 2) {
          const w = (f - (b - tw / 2)) / tw;
          return [[key, 1 - w], [segs[k + 1][0], w]];
        }
        if (k > 0 && f < a + tw / 2) {
          const w = ((a + tw / 2) - f) / tw;
          return [[key, 1 - w], [segs[k - 1][0], w]];
        }
        return [[key, 1]];
      }
    }
    return [[segs[segs.length - 1][0], 1]];
  }
  biomePick(Xr, r) {
    const m = this.biomeMix(Xr);
    return m.length > 1 && r < m[1][1] ? m[1][0] : m[0][0];
  }
  biomeAtBus() {
    const m = this.biomeMix(this.X);
    return m.reduce((p, q) => (q[1] > p[1] ? q : p))[0];
  }
  wxPlace() { return this.progress() < 0.5 ? this.origin : this.target; }
  get weather() { return this.weathers[this.wxPlace().code] || "klar"; }
  kmLeft() { return this.dest.km * (1 - this.progress()); }

  // --- Bewegung ---
  /** Bus ein Stück weiterfahren lassen (Anfahren, Reisetempo, Bremsen vor der Raststätte und am Ziel). */
  advance(dt) {
    while (dt > 0) {
      const step = Math.min(dt, 0.05);
      dt -= step;
      if (!["drive", "rest_in", "arrive"].includes(this.phase)) continue;
      if (this.phase === "drive") {
        const goal = COACH_V * (now() < this.boostUntil ? 1.8 : 1.0);
        this.v = this.v < goal ? Math.min(goal, this.v + COACH_A * step) : Math.max(goal, this.v - COACH_A * step);
        const brake = this.v * this.v / (2 * COACH_A);
        if (this.total - this.X <= brake) {
          this.phase = "arrive";
          this.say(`Gleich sind wir da – ${this.target.at}!`, 3);
        }
      } else {
        const goalX = this.phase === "arrive" ? this.total : this.restAt;
        this.v = Math.sqrt(Math.max(0, 2 * COACH_A * (goalX - this.X)));
        if (goalX - this.X < 0.002 || this.v < 0.01) {
          this.X = goalX;
          this.v = 0;
          if (this.phase === "arrive") {
            this.phase = "arrived";
            this.fact = 0;
            this.say(`Willkommen ${this.target.at}!`, 4);
            this.app.sound.speak(this.welcomeText());
          } else {
            this.phase = "rest";
            this.restT0 = now();
            this.say("Pause an der Raststätte! Beine vertreten, Eis essen … ▼: weiter", 4);
            this.app.sound.speak("Pause an der Raststätte! Alle dürfen kurz aussteigen.");
          }
          return;
        }
      }
      this.X += this.v * step;
      this.wheel += this.v * step * 40;
    }
  }

  /** Schilder und neue Landschaften ansagen, wenn der Bus daran vorbeikommt. */
  events() {
    this.signs.forEach((sg, k) => {
      if (this.passed.has(k) || this.X < sg[0] * this.total) return;
      this.passed.add(k);
      if (sg[1] === "border") {
        const text = `Wir fahren über die Grenze – willkommen in ${sg[3]}! Hier sagt man „${sg[4]}“.`;
        this.say(text, 4);
        this.app.sound.speak(text);
      } else if (sg[1] === "land") this.say(`Willkommen in ${sg[2]}!`, 3);
      else if (sg[1] === "brown") this.say(`Braunes Schild: ${sg[2]} – hier gibt es etwas Schönes zu sehen!`, 3);
    });
    const b = this.biomeAtBus();
    if (b !== this.biomeNow) {
      if (this.biomeNow !== null && (this.phase === "drive" || this.phase === "arrive")) {
        if (b === "faehre") { this.say(BIOMES[b].say, 4); this.app.sound.speak(BIOMES[b].say); }
        else if (this.biomeNow === "faehre") this.say("Der Bus rollt wieder von der Fähre an Land.", 3);
        else this.say(`Die Landschaft ändert sich: ${BIOMES[b].name}`, 3);
      }
      this.biomeNow = b;
    }
  }

  // --- Aktionen ---
  go() {
    const app = this.app;
    if (this.hold) this.say("Erst die Gepäckklappe schließen: Taste Ö", 2);
    else if (this.phase === "stop") {
      this.phase = "drive";
      const text = `Alle eingestiegen? Anschnallen, bitte – es geht los ${this.target.to}!`;
      this.say(text, 3);
      app.sound.speak(text);
    } else if (this.phase === "drive") {
      this.boostUntil = now() + 2.5;
      this.say("Schneller! (Aber nur auf der Autobahn …)", 1.5);
    } else if (this.phase === "rest") {
      this.phase = "drive";
      this.restAt = null;
      this.say("Alle wieder an Bord? Weiter geht's!", 2.5);
    } else if (this.phase === "arrived") {
      this.say(this.direction === 0 ? "Zurück nach Berlin? Drücke R." : `Nochmal ${this.dest.to}? Drücke R.`, 2.5);
    }
    app.animate();
  }

  /** Taste P: an der nächsten Raststätte anhalten. */
  pause() {
    if (this.phase === "drive" && this.total - this.X > 2.5) {
      this.phase = "rest_in";
      this.restAt = this.restSpot = this.X + this.v * this.v / (2 * COACH_A) + 0.4;
      this.say("Blinker rechts – wir fahren auf die Raststätte.", 3);
    } else if (this.phase === "rest") this.go();
    else if (this.phase === "stop" || this.phase === "arrived") this.say("Eine Pause gibt es unterwegs – auf der Autobahn an der Raststätte.", 2.5);
    else this.say("Jetzt nicht – wir sind gleich da!", 2);
    this.app.animate();
  }

  /** Taste Ö: Gepäckklappe auf, die Koffer werden ein- bzw. ausgeladen; nochmal Ö: Klappe zu. */
  toggleHold() {
    const t = now();
    if (this.phase !== "stop" && this.phase !== "arrived") this.say("Die Gepäckklappe bleibt während der Fahrt zu!", 2);
    else if (this.hold) {
      const h = this.hold;
      if (h.closing === null) {
        if (t < h.done) this.say("Moment – gleich sind alle Koffer verstaut!", 1.5);
        else { h.closing = t; this.say("Klappe zu!", 1.5); }
      }
    } else {
      const way = this.phase === "stop" ? "in" : "out";
      this.hold = { t0: t, closing: null, way, done: t + HOLD_T + 0.45 * CASE_COLORS.length + 0.8 };
      this.say(way === "in" ? "Der Fahrer lädt die Koffer in den Gepäckraum." : "Der Fahrer holt die Koffer aus dem Gepäckraum.", 3);
      this.app.sound.play("bus");
    }
    this.app.animate();
  }

  changeWeather() {
    const place = this.wxPlace(), options = PHENOMENA.filter(w => w !== this.weather);
    this.weathers[place.code] = options[Math.floor(Math.random() * options.length)];
    this.say(`Wetter: ${WEATHER_NAMES[this.weather]}`, 2.5);
    this.app.redraw();
    this.app.animate();
  }

  /** Taste V: Die Reiseleitung erzählt etwas. */
  announce() {
    const tg = this.target, ph = this.phase;
    let text, show;
    if (ph === "stop") {
      text = `Herzlich willkommen im Reisebus ${tg.to}! Die Fahrt dauert etwa ${coachTimeText(this.dest.hours, true)}. Bitte anschnallen!`;
      if (this.direction === 0 && this.dest.country !== "Deutschland") text += ` Wir fahren ins Ausland, nach ${this.dest.country}.`;
      show = `${this.origin.name} → ${tg.name} · ca. ${coachTimeText(this.dest.hours)}`;
    } else if (["drive", "rest_in", "arrive"].includes(ph)) {
      const b = BIOMES[this.biomeAtBus()], rest = this.kmLeft();
      let facts = [b.say, `Noch etwa ${rest > 30 ? Math.round(rest / 10) * 10 : Math.round(rest)} Kilometer bis ${tg.name}.`];
      if (this.direction === 0) facts = facts.concat(this.dest.facts);
      text = show = facts[this.fact % facts.length];
      this.fact += 1;
    } else if (ph === "rest") {
      text = show = "Hier an der Raststätte gibt es Toiletten, Essen und Eis. Gleich geht es weiter!";
    } else {
      const facts = this.direction === 0 ? this.dest.facts : this.home.facts;
      text = show = facts[this.fact % facts.length];
      this.fact += 1;
    }
    this.app.sound.speak(text);
    this.say(show, 4);
    this.app.animate();
  }

  welcomeText() {
    if (this.direction === 1) return "Willkommen zurück in Berlin am ZOB! Bitte das Gepäck nicht vergessen.";
    const tg = this.dest;
    return `Willkommen ${tg.at}! ${tg.hello} ${FLIGHT_WEATHER_HERE[this.weather]} ${tg.facts[0]}`.replace("  ", " ");
  }

  returnTrip() {
    if (this.phase !== "arrived") this.say("Erst ankommen – dann geht es zurück.", 2);
    else if (this.hold) this.say("Erst die Gepäckklappe schließen: Taste Ö", 2.5);
    else {
      this.app.sound.stop();
      this.direction = 1 - this.direction;
      this.startStop();
      this.app.redraw();
    }
    this.app.animate();
  }

  back() {
    this.app.sound.stop();
    this.app.show(this.linesScreen || new LinesScreen(this.app, "reisebus", this.index));
  }

  key(k, char) {
    const ch = (char || "").toLowerCase();
    if (DOOR_KEYS.has(char)) this.toggleHold();
    else if (KEYS_NEXT.has(k) || KEYS_OK.has(k)) this.go();
    else if (KEYS_BACK.has(k)) this.back();
    else if (ch === "v") this.announce();
    else if (ch === "r") this.returnTrip();
    else if (ch === "p") this.pause();
    else if (ch === "g") this.changeWeather();
  }

  tick() {
    const t = now();
    const dt = Math.min(0.25, t - this.last);
    this.last = t;
    this.advance(dt);
    this.events();
    if (this.hold && this.hold.closing !== null && t - this.hold.closing > HOLD_T) this.hold = null;
    return true;
  }

  // --- Zeichnen ---
  draw(c, w, h) {
    const app = this.app, s = app.s;
    const panelW = Math.min(430 * s, w * 0.38);
    this.drawScene(c, 0, HEADER_H * s, w - panelW, h, w);
    const color = this.line.color;
    const [hh, left] = header(app, c, w, color, () => this.back());
    const bx = left + 30 * s;
    const bw = drawBadge(c, bx, hh / 2, this.dest.name, color, "reisebus", 64 * s, app.font(30, "bold"), 5 * s);
    const tf = app.font(28, "bold");
    c.text(bx + bw + 30 * s, hh / 2, fitText(tf, `${this.origin.name} → ${this.target.name}`, w - (bx + bw + 60 * s)), tf, textColorFor(color), "w");
    drawWeatherButton(this, c, app, w - panelW - 20 * s, hh + 18 * s);
    this.drawPanel(c, w, h, w - panelW, hh);
  }

  /** Bildlage des Wahrzeichens am Start bzw. Ziel (Mitte). */
  lmX(x1, W, atEnd) {
    return x1 + W * (BUS_X + LM_DX + ((atEnd ? this.total : 0) - this.X) * LM_F);
  }

  drawScene(c, x1, y1, x2, y2, fullX2) {
    const app = this.app, s = app.s;
    const W = x2 - x1, H = y2 - y1, X = this.X, tNow = now();
    const busX = x1 + BUS_X * W;
    const here = this.biomeMix(X);
    const weather = this.weather, tint = WEATHER_TINT[weather];
    const grey = { regen: 0.35, schnee: 0.15, gewitter: 0.6 }[weather] || 0;
    const blend = (fn, m) => { let col = fn(BIOMES[m[0][0]]); for (const [k, wgt] of m.slice(1)) col = mix(col, fn(BIOMES[k]), wgt); return col; };

    // Himmel
    let sky = [0, 1].map(i => blend(b => b.sky[i], here));
    if (tint) sky = sky.map(col => mix(col, tint[0], tint[1]));
    const hy = y1 + 0.5 * H, bands = 8;
    for (let i = 0; i < bands; i++) c.rect(x1, y1 + (hy - y1) * i / bands, fullX2, y1 + (hy - y1) * (i + 1) / bands + 1, mix(sky[0], sky[1], i / (bands - 1)));
    if (!tint) {
      if (weather === "sonne") drawSun(c, x1 + 0.84 * W, y1 + 0.13 * H, 34 * s);
      else c.oval(x1 + 0.84 * W - 28 * s, y1 + 0.13 * H - 28 * s, x1 + 0.84 * W + 28 * s, y1 + 0.13 * H + 28 * s, { fill: "#FFE27A" });
    }
    if (weather === "regenbogen") drawRainbow(c, x1, y1, x2, hy);
    if (weather === "gewitter") drawLightning(c, s, x1, y1, x2, hy, tNow);
    const clTop = mix("#FFFFFF", "#8A919C", grey * 0.7), clBottom = mix("#E2E9F0", "#59606C", grey);
    let first = Math.floor((X * 0.08 - 0.4) / 0.33);
    for (let i = first; i < first + Math.floor((fullX2 - x1) / W / 0.33) + 4; i++) {
      if (rnd(i, 7) < 0.45) continue;
      drawCloud(c, x1 + (i * 0.33 - X * 0.08 + 0.02 * tNow) * W, y1 + (0.06 + 0.18 * rnd(i, 5)) * H, (0.03 + 0.025 * rnd(i, 6)) * H, clTop, clBottom);
    }

    // Berge am Horizont: Streifen für Streifen, damit die Landschaften ineinander übergehen
    const n = 64, sw = (fullX2 - x1) / n;
    let prev = null;
    for (let k = 0; k <= n; k++) {
      const xs = x1 + k * sw, dx = (xs - busX) / W, u = X * F_FAR + dx;
      const m = this.biomeMix(X + dx / F_FAR);
      const hgt = m.reduce((acc, [key, wgt]) => acc + coachFarH(BIOMES[key].far[0], u) * wgt, 0);
      const snow = m.reduce((acc, [key, wgt]) => acc + (BIOMES[key].far[0] === "alps" ? wgt : 0), 0);
      const sea = m.reduce((acc, [key, wgt]) => acc + (BIOMES[key].far[0] === "sea" ? wgt : 0), 0);
      const col = mix(blend(b => b.far[1], m), sky[1], (0.35 - 0.2 * snow) + 0.3 * grey);
      const cur = [xs, hy - hgt * H, col, snow, hgt, sea];
      if (prev) {
        const [px, py, pcol, psnow, phgt, psea] = prev;
        if (phgt > 0.002 || hgt > 0.002) c.polygon([[px, hy + 1], [px, py], [xs + 1, cur[1]], [xs + 1, hy + 1]], { fill: pcol });
        const line = hy - 0.24 * H;                              // Schneegrenze: nur die Gipfel sind weiß
        if (psnow > 0.5 && (py < line || cur[1] < line)) {
          c.polygon([[px, py], [xs + 1, cur[1]], [xs + 1, Math.max(cur[1], line)], [px, Math.max(py, line)]], { fill: mix("#FFFFFF", sky[1], 0.1) });
        }
        if (psea > 0.5) c.rect(px, hy - 1, xs + 1, hy + 0.03 * H, mix("#3F8FC6", sky[1], 0.25));
      }
      prev = cur;
    }

    // Boden: hinten (langsam) und vorn (schneller), in Feldern
    const ground = (ya, yb, f, seg, palKey, salt) => {
      const a = Math.floor((X * f + (x1 - busX) / W) / seg) - 1, b = Math.floor((X * f + (fullX2 - busX) / W) / seg) + 1;
      for (let i = a; i <= b; i++) {
        const u = (i + 0.5) * seg;
        const pal = BIOMES[this.biomePick(u / f, rnd(i, salt + 1))][palKey];
        const col = pal[Math.floor(rnd(i, salt) * pal.length)];
        const sx1 = busX + (i * seg - X * f) * W;
        if (TULIP_COLORS.includes(col)) {                       // Tulpenfeld: bunte Streifen im Grün
          for (let r = 0; r < 5; r++) c.rect(sx1, ya + (yb - ya) * r / 5, sx1 + seg * W + 1, ya + (yb - ya) * (r + 1) / 5 + 1, mix(r % 2 === 0 ? col : "#7EC86A", "#7A828C", grey * 0.35));
          continue;
        }
        c.rect(sx1, ya, sx1 + seg * W + 1, yb, mix(col, "#7A828C", grey * 0.35));
      }
    };
    const seaHere = here.reduce((acc, [k, wgt]) => acc + (BIOMES[k].far[0] === "sea" ? wgt : 0), 0);
    ground(hy + (seaHere > 0.5 ? 0.03 * H : 0), y1 + 0.585 * H, F_MID, 0.11, "band", 301);
    ground(y1 + 0.585 * H, y1 + 0.705 * H, F_NEAR, 0.17, "near", 311);

    // Wahrzeichen am Start und am Ziel
    const lms = [];
    for (const [atEnd, place] of [[false, this.origin], [true, this.target]]) {
      const lx = this.lmX(x1, W, atEnd);
      if (-0.8 * W < lx - x1 && lx - x1 < 1.9 * W) {
        lms.push(lx);
        const k = LM_K * H, gy = y1 + 0.63 * H, half = 0.75 * W;
        c.rect(lx - half, y1 + 0.585 * H, lx + half, y1 + 0.705 * H, place.ground);
        c.rect(lx - half, gy - 0.02 * H, lx + half, y1 + 0.585 * H + 1, place.far);
        drawShapes(c, place.scene, lx, gy, k, [-half / k, half / k]);
      }
    }
    const nearLandmark = x => lms.some(lx => Math.abs(x - lx) < 0.8 * W);

    // Mittelgrund: Windräder, Dörfer, Wälder, Burgen …
    let seg = 0.16;
    first = Math.floor((X * F_MID + (x1 - busX) / W) / seg) - 2;
    let last = Math.floor((X * F_MID + (fullX2 - busX) / W) / seg) + 2;
    for (let i = first; i <= last; i++) {
      const u = i * seg + rnd(i, 321) * seg * 0.5;
      const opts = BIOMES[this.biomePick(u / F_MID, rnd(i, 322))].mid;
      if (!opts.length || rnd(i, 323) < 0.25) continue;
      const ox = busX + (u - X * F_MID) * W;
      if (nearLandmark(ox)) continue;
      midObject(c, opts[Math.floor(rnd(i, 324) * opts.length)], ox, y1 + 0.585 * H, 0.0055 * H, i, tNow);
    }

    // Straßenrand: Bäume und Büsche
    seg = 0.09;
    first = Math.floor((X * F_NEAR + (x1 - busX) / W) / seg) - 2;
    last = Math.floor((X * F_NEAR + (fullX2 - busX) / W) / seg) + 2;
    for (let i = first; i <= last; i++) {
      const u = i * seg + rnd(i, 331) * seg * 0.6;
      const opts = BIOMES[this.biomePick(u / F_NEAR, rnd(i, 332))].side;
      if (!opts.length || rnd(i, 333) < 0.2) continue;
      const ox = busX + (u - X * F_NEAR) * W;
      if (nearLandmark(ox) && rnd(i, 334) < 0.7) continue;
      SIDE_DRAW[opts[Math.floor(rnd(i, 335) * opts.length)]](c, ox, y1 + (0.69 + 0.012 * rnd(i, 336)) * H, 0.0095 * H, i);
    }

    // Autobahn – oder auf der Fähre das Autodeck mitten auf dem Meer
    const ferry = here.reduce((acc, [k, wgt]) => acc + (k === "faehre" ? wgt : 0), 0) > 0.5;
    const roadY = y1 + 0.925 * H, L = Math.min(0.5 * W, 1.0 * H);
    if (ferry) {
      for (let i = 0; i < 6; i++) c.rect(x1, y1 + 0.705 * H + i * 0.05 * H, fullX2, y1 + 0.705 * H + (i + 1) * 0.05 * H + 1, mix("#2F7FB8", "#1B4F7A", i / 5));
      for (let i = Math.floor(X / 0.15) - 1; i < Math.floor(X / 0.15) + Math.floor((fullX2 - x1) / W / 0.15) + 3; i++) {
        const wx = busX + (i * 0.15 + rnd(i, 341) * 0.06 - X) * W, yy = y1 + (0.72 + 0.2 * rnd(i, 342)) * H;
        c.line([wx, yy, wx + 0.04 * W, yy], { fill: "#8FC3E6", width: Math.max(1, 2 * s) });
      }
      // Aufbau der Fähre hinter dem Bus: Fensterreihe, Brücke, roter Schornstein; darunter das Autodeck
      const sx1 = busX - 0.72 * L, sx2 = busX + 0.7 * L;
      c.rect(sx1 + 0.12 * L, roadY - 0.78 * L, sx1 + 0.24 * L, roadY - 0.6 * L, "#C8102E");
      c.rect(sx1 + 0.12 * L, roadY - 0.8 * L, sx1 + 0.24 * L, roadY - 0.76 * L, "#2B2B2B");
      boxShape(c, sx1 + 0.02 * L, roadY - 0.6 * L, busX + 0.2 * L, roadY - 0.36 * L, "#FFFFFF", "#C9CED6");
      boxShape(c, busX - 0.02 * L, roadY - 0.72 * L, busX + 0.2 * L, roadY - 0.6 * L, "#FFFFFF", "#C9CED6");
      c.rect(busX + 0.01 * L, roadY - 0.69 * L, busX + 0.19 * L, roadY - 0.64 * L, "#2E4656");
      for (let k = 0; k < 11; k++) {
        const wx = sx1 + (0.06 + k * 0.075) * L;
        c.rect(wx, roadY - 0.54 * L, wx + 0.045 * L, roadY - 0.48 * L, "#9FD8F2");
      }
      c.rect(sx1, roadY - 0.36 * L, sx2, roadY, "#5A6068");
      c.rect(sx1, roadY - 0.36 * L, sx2, roadY - 0.34 * L, "#C9CED6");
      c.rect(sx1, roadY - 0.01 * L, sx2, roadY, "#3A3F45");
    } else {
      const sideCol = blend(b => b.near[0], here);
      c.rect(x1, y1 + 0.705 * H, fullX2, y1 + 0.745 * H, "#6E7378");
      c.rect(x1, y1 + 0.745 * H, fullX2, y1 + 0.76 * H, mix(sideCol, "#7A828C", 0.4));
      c.rect(x1, y1 + 0.76 * H, fullX2, y1 + 0.94 * H, "#80858A");
      c.rect(x1, y1 + 0.94 * H, fullX2, y2, mix(sideCol, "#7A828C", grey * 0.35));
      c.line([x1, y1 + 0.935 * H, fullX2, y1 + 0.935 * H], { fill: "#F4F4F4", width: Math.max(1, 3 * s) });
      for (const [laneY, dash] of [[0.725, 0.09], [0.8, 0.12]]) {
        const f0 = Math.floor((X - (busX - x1) / W) / dash) - 1;
        for (let i = f0; i < f0 + Math.floor((fullX2 - x1) / W / dash) + 3; i++) {
          const dx1 = busX + (i * dash - X) * W;
          c.line([dx1, y1 + laneY * H, dx1 + dash * 0.45 * W, y1 + laneY * H], { fill: "#F4F4F4", width: Math.max(1, 2 * s) });
        }
      }
      // Leitplanke in der Mitte
      c.line([x1, y1 + 0.748 * H, fullX2, y1 + 0.748 * H], { fill: "#C9CED6", width: Math.max(2, 4 * s) });
      let f0 = Math.floor((X - (busX - x1) / W) / 0.05) - 1;
      for (let i = f0; i < f0 + Math.floor((fullX2 - x1) / W / 0.05) + 3; i++) {
        const px = busX + (i * 0.05 - X) * W;
        c.line([px, y1 + 0.746 * H, px, y1 + 0.762 * H], { fill: "#8E969E", width: Math.max(1, 2 * s) });
      }
      // Gegenverkehr und Überholer (nicht im Stand)
      if (["drive", "rest_in", "arrive"].includes(this.phase)) {
        const vrel = this.v / COACH_V;
        const wrap = (v, m) => ((v % m) + m) % m;
        for (let i = 0; i < 6; i++) {
          const xx = wrap(i * 0.6 + rnd(i, 351) * 0.3 - X - tNow * 0.5, 3.6) - 0.6;
          this.drawCar(c, x1 + xx * W, y1 + 0.742 * H, 0.055 * W, CASE_COLORS[i % 6], true, i);
        }
        for (let i = 0; i < 2; i++) {
          const xx = wrap(i * 1.7 + rnd(i, 352) + tNow * 0.13 * (0.3 + vrel), 3.4) - 0.6;
          this.drawCar(c, x1 + xx * W, y1 + 0.79 * H, 0.075 * W, ["#5A6E8A", "#E8E4DC"][i], false, i + 7);
        }
      }
      // Bushaltestelle am Start und am Ziel: Bordstein und Bussteig
      for (const base of [0, this.total]) {
        const bx1 = busX + (base - 0.55 - X) * W, bx2 = busX + (base + 0.75 - X) * W;
        if (bx2 < x1 || bx1 > fullX2) continue;
        c.rect(bx1, y1 + 0.94 * H, bx2, y2, "#C9CED2");
        c.rect(bx1, y1 + 0.94 * H, bx2, y1 + 0.955 * H, "#E6E8EA");
        const px = busX + (base + 0.62 - X) * W;
        c.line([px, y2 - 2 * s, px, y1 + 0.78 * H], { fill: "#6E7378", width: Math.max(2, 4 * s) });
        c.oval(px - 16 * s, y1 + 0.75 * H, px + 16 * s, y1 + 0.75 * H + 32 * s, { fill: "#F2D21B", outline: "#2E7D32", width: Math.max(1, 3 * s) });
        c.text(px, y1 + 0.75 * H + 16 * s, "H", app.font(18, "bold"), "#2E7D32");
      }
      // Leitpfosten vorn am Rand
      f0 = Math.floor((X * 1.08 - (busX - x1) / W) / 0.25) - 1;
      for (let i = f0; i < f0 + Math.floor((fullX2 - x1) / W / 0.25) + 3; i++) {
        const px = busX + (i * 0.25 - X * 1.08) * W;
        if ([0, this.total].some(b => busX + (b - 0.55 - X) * W < px && px < busX + (b + 0.75 - X) * W)) continue;
        c.rect(px - 3 * s, y1 + 0.955 * H, px + 3 * s, y1 + 0.99 * H, "#F4F4F4");
        c.rect(px - 3 * s, y1 + 0.962 * H, px + 3 * s, y1 + 0.97 * H, "#2B2B2B");
      }
    }

    // Schilder am Straßenrand
    for (const sg of this.signs) {
      const sx = busX + (sg[0] * this.total + 0.9 - X) * W;
      if (x1 - 0.3 * W < sx && sx < fullX2 + 0.3 * W && !ferry) drawRoadSign(c, app, sx, y1 + 0.705 * H, s, sg, H);
    }

    // Raststätte
    if (this.restSpot !== null && Math.abs(this.restSpot - X) < 2.0) {
      const rx = busX + (this.restSpot - X) * W + 0.25 * W, gy = y1 + 0.705 * H;
      c.rect(rx - 0.2 * W, gy - 0.12 * H, rx + 0.12 * W, gy, "#E8E2D4");
      c.rect(rx - 0.21 * W, gy - 0.13 * H, rx + 0.13 * W, gy - 0.115 * H, "#1D5FA8");
      c.rect(rx - 0.18 * W, gy - 0.1 * H, rx + 0.1 * W, gy - 0.04 * H, "#9FD8F2");
      c.rect(rx + 0.15 * W, gy - 0.14 * H, rx + 0.42 * W, gy - 0.125 * H, "#F4F4F4");
      for (const px of [rx + 0.17 * W, rx + 0.4 * W]) c.rect(px - 2 * s, gy - 0.125 * H, px + 2 * s, gy, "#A8AEB5");
      for (const px of [rx + 0.24 * W, rx + 0.33 * W]) c.rect(px - 7 * s, gy - 0.05 * H, px + 7 * s, gy, "#E8483B");
      c.roundRect(rx - 0.08 * W, gy - 0.26 * H, rx + 0.08 * W, gy - 0.16 * H, 6 * s, { fill: "#1D5FA8", outline: "white", width: Math.max(1, 2 * s) });
      c.text(rx, gy - 0.21 * H, "Raststätte", app.font(15, "bold"), "white");
      c.line([rx, gy - 0.16 * H, rx, gy - 0.13 * H], { fill: "#8E969E", width: Math.max(2, 3 * s) });
    }

    // Der Reisebus
    const bob = !ferry ? Math.sin(tNow * 9) * 0.8 * s * Math.min(1, this.v / COACH_V) : Math.sin(tNow * 1.3) * 2 * s;
    let holdOpen = 0;
    if (this.hold) {
      holdOpen = Math.min(1, (tNow - this.hold.t0) / HOLD_T);
      if (this.hold.closing !== null) holdOpen = Math.max(0, 1 - (tNow - this.hold.closing) / HOLD_T);
    }
    drawCoach(c, busX, roadY + bob, L, MODE.reisebus[3][1], "#FF8F00", this.wheel, holdOpen, this.faces, this.target.name,
      app.font(Math.max(7, L / s * 0.022), "bold"));
    if (ferry) {
      // Rumpf vor dem Bus mit Bug nach rechts, davor Wasser mit Wellen
      const sx1 = busX - 0.72 * L, sx2 = busX + 0.7 * L, wl = roadY + 0.07 * L;
      c.polygon([[sx1, roadY - 0.05 * L], [sx2, roadY - 0.05 * L], [sx2 + 0.14 * L, roadY - 0.36 * L], [sx2 + 0.2 * L, roadY - 0.36 * L],
        [sx2 + 0.08 * L, wl], [sx1 + 0.03 * L, wl]], { fill: "#F4F4F4", outline: "#C9CED6" });
      c.polygon([[sx1, roadY - 0.005 * L], [sx2 + 0.1 * L, roadY - 0.005 * L], [sx2 + 0.095 * L, roadY + 0.02 * L], [sx1 + 0.01 * L, roadY + 0.02 * L]], { fill: "#1F3A68" });
      c.rect(x1, wl, fullX2, y2, "#2A74AA");
      for (let i = Math.floor(X / 0.11) - 1; i < Math.floor(X / 0.11) + Math.floor((fullX2 - x1) / W / 0.11) + 3; i++) {
        const wx = busX + (i * 0.11 + rnd(i, 343) * 0.05 - X) * W;
        c.line([wx, wl + 3 * s, wx + 0.05 * W, wl + 3 * s], { fill: "#CFE8F6", width: Math.max(1, 3 * s) });
      }
    }
    if (this.hold) this.drawLuggage(c, busX, roadY, L, y1, H, tNow);
    if (this.phase === "rest" && this.restT0) this.drawBreak(c, busX, roadY, L, y1, H, tNow - this.restT0);
    if (PRECIPITATION.includes(weather)) drawPrecipitation(c, s, weather, x1, y1, fullX2, y2, this.v / COACH_V, tNow);

    // Anzeige oben links
    if (["drive", "rest_in", "arrive"].includes(this.phase)) {
      const kmh = Math.round(100 * this.v / COACH_V);
      const text = `${kmh} km/h  ·  noch ${Math.round(this.kmLeft())} km  ·  ${BIOMES[this.biomeAtBus()].name}`;
      const f = app.font(17, "bold"), tw = f.measure(text) + 30 * s;
      c.roundRect(x1 + 20 * s, y1 + 18 * s, x1 + 20 * s + tw, y1 + 58 * s, 20 * s, { fill: "#1E2A38" });
      c.text(x1 + 20 * s + tw / 2, y1 + 38 * s, text, f, LED);
    }
  }

  /** Kleines Auto (Gegenverkehr fährt nach links); y = Straße. */
  drawCar(c, x, y, length, color, left, i) {
    const m = left ? -1 : 1, h = 0.32 * length;
    if (rnd(i, 360) < 0.25) {
      const [tx1, tx2] = m > 0 ? [x - 0.5 * length, x + 0.28 * length] : [x - 0.28 * length, x + 0.5 * length];
      const [cx1, cx2] = m > 0 ? [x + 0.3 * length, x + 0.5 * length] : [x - 0.5 * length, x - 0.3 * length];
      boxShape(c, tx1, y - 0.55 * length, tx2, y - 0.1 * length, "#E6E8EA", "#9AA3AB");
      c.rect(cx1, y - 0.4 * length, cx2, y - 0.1 * length, color);
    } else {
      c.polygon([[x - 0.5 * length, y - 0.1 * length], [x - 0.5 * length, y - h * 0.6], [x - 0.2 * m * length, y - h], [x + 0.2 * m * length, y - h],
        [x + 0.5 * length, y - h * 0.55], [x + 0.5 * length, y - 0.1 * length]], { fill: color });
      c.polygon([[x - 0.14 * m * length, y - h * 0.92], [x + 0.16 * m * length, y - h * 0.92], [x + 0.26 * m * length, y - h * 0.6], [x - 0.24 * m * length, y - h * 0.6]], { fill: "#CFE3F2" });
    }
    for (const wx of [-0.3, 0.3]) c.oval(x + wx * length - 0.08 * length, y - 0.17 * length, x + wx * length + 0.08 * length, y - 0.01 * length, { fill: "#2B2B2B" });
  }

  /** Koffer wandern zwischen Bussteig und Gepäckraum; der Fahrer hilft. */
  drawLuggage(c, busX, roadY, L, y1, H, tNow) {
    const h = this.hold, t = tNow - h.t0 - HOLD_T, closing = h.closing !== null;
    const sideY = y1 + 0.985 * H;
    drawPerson(c, busX + 0.33 * L, sideY, 0.2 * H, { skin: "#E0AC85", hair: "#5A3A22", shirt: "#1F3A68", pants: "#2F3E5C", size: 1.0, hat: true }, "stand");
    CASE_COLORS.forEach((col, k) => {
      const sx = busX + (-0.32 + k * 0.085) * L, sy = sideY;
      const hx = busX + (-0.17 + k * 0.07) * L, hy = roadY - 0.06 * L;
      let f = t < 0 ? 0 : Math.max(0, Math.min(1, (t - k * 0.45) / 0.6));
      if (h.way === "out") f = 1 - f;
      if (closing || (h.way === "in" && f >= 1)) return;
      const x = sx + (hx - sx) * f, y = sy + (hy - sy) * f - Math.sin(Math.PI * f) * 0.08 * L;
      const cw = 0.055 * L, ch = 0.07 * L;
      c.roundRect(x - cw / 2, y - ch, x + cw / 2, y, 0.01 * L, { fill: col, outline: darker(col, 0.6) });
      c.line([x - cw * 0.2, y - ch, x - cw * 0.2, y - ch - 0.015 * L, x + cw * 0.2, y - ch - 0.015 * L, x + cw * 0.2, y - ch], { fill: "#3A3A3A", width: Math.max(1, L / 250) });
    });
  }

  /** Pause an der Raststätte: ein paar Fahrgäste steigen aus und vertreten sich die Beine. */
  drawBreak(c, busX, roadY, L, y1, H, t) {
    const s = this.app.s, sideY = y1 + 0.99 * H, doorX = busX + 0.375 * L;
    this.walkers.forEach((look, k) => {
      const tk = t - 0.8 - k * 0.6;
      if (tk < 0) return;
      const goal = busX + (-0.35 + k * 0.22) * L + (k >= 2 ? 0.5 * L : 0);
      const f = Math.min(1, tk / 1.4), x = doorX + (goal - doorX) * f;
      drawPerson(c, x, sideY - (1 - f) * 0.06 * L, 0.2 * H, look, f < 1 ? "walk" : "stand", tk * 8);
      if (f >= 1 && k % 2 === 0) {
        const ix = x + 0.15 * 0.2 * H * look.size, iy = sideY - 0.3 * 0.2 * H * look.size;
        c.polygon([[ix - 4 * s, iy], [ix + 4 * s, iy], [ix, iy + 11 * s]], { fill: "#D9A85A" });
        c.oval(ix - 5 * s, iy - 8 * s, ix + 5 * s, iy + 2 * s, { fill: ["#F07FA8", "#FFF3C4"][Math.floor(k / 2) % 2] });
      }
    });
  }

  drawPanel(c, w, h, px1, top) {
    const app = this.app, s = app.s;
    const px2 = w - 24 * s, py = top + 24 * s, pw = px2 - px1 - 48 * s;
    c.roundRect(px1 + 5 * s, py + 7 * s, px2 + 5 * s, h - 24 * s + 7 * s, 26 * s, { fill: SHADOW });
    c.roundRect(px1, py, px2, h - 24 * s, 26 * s, { fill: PANEL });
    const ix = px1 + 24 * s;
    const labelFont = app.font(14, "bold"), bigFont = app.font(26, "bold"), midFont = app.font(17, "bold");
    // Karte mit der Strecke
    if (!app.seaMap) app.seaMap = new SeaMap(app.data.flights.land);
    let route = this.dest.route.map(p => [p[0], p[1]]);
    if (this.direction === 1) route = route.reverse();
    const mapH = Math.min(pw * 0.6, (h - top) * 0.25);
    const mx1 = ix - 8 * s, my1 = py + 16 * s, mx2 = ix + pw + 8 * s, my2 = py + 16 * s + mapH;
    const ports = [[this.origin.lat, this.origin.lon, this.origin.name], [this.target.lat, this.target.lon, this.target.name]];
    app.seaMap.draw(c, [route], mx1, my1, mx2, my2, s, 0, this.progress(), ports, app.font(11, "bold"),
      (cc, x, y, flip) => drawCoach(cc, x, y + 5 * s, 34 * s, MODE.reisebus[3][1], "#FF8F00", 0, 0, [], null, null, flip), 0.9);
    let y = my2 + 24 * s;
    const tg = this.target;
    c.text(ix, y, "REISEBUS", labelFont, "#F7D117", "w");
    c.text(ix + pw, y, `${this.origin.name} → ${tg.name}`, app.font(14), "#B8C4D0", "e");
    y += 22 * s;
    c.text(ix, y, fitText(bigFont, tg.name, pw), bigFont, "white", "nw");
    y += bigFont.linespace();
    const sub = this.direction === 0 ? `${this.dest.country} · ${this.dest.region}` : "Deutschland · Zentraler Omnibusbahnhof";
    c.text(ix, y, fitText(midFont, sub, pw), midFont, "#CFE8FF", "nw");
    y += midFont.linespace();
    c.text(ix, y, fitText(midFont, `${this.dest.km} km · Fahrt ca. ${coachTimeText(this.dest.hours)}`, pw), midFont, "#9FE3B0", "nw");
    y += midFont.linespace() + 8 * s;
    // Streifen mit allen Landschaften der Strecke, der Bus darauf
    const barH = 16 * s;
    for (const [key, a, b] of this.segs) {
      const col = key !== "kueste" && key !== "faehre" ? BIOMES[key].near[0] : BIOMES[key].band[0];
      c.rect(ix + pw * a, y, ix + pw * b, y + barH, col);
    }
    for (const sg of this.signs) if (sg[1] === "border") c.line([ix + pw * sg[0], y - 3 * s, ix + pw * sg[0], y + barH + 3 * s], { fill: "#1D4FA8", width: Math.max(2, 3 * s) });
    const bxp = ix + pw * this.progress();
    c.polygon([[bxp - 7 * s, y - 8 * s], [bxp + 7 * s, y - 8 * s], [bxp, y + 2 * s]], { fill: "#FFFFFF" });
    y += barH + 6 * s;
    const lf = app.font(14, "bold");
    c.text(ix, y, fitText(lf, "Landschaft: " + BIOMES[this.biomeAtBus()].name, pw), lf, "#F2C38B", "nw");
    y += 20 * s;
    const still = this.phase === "stop" || this.phase === "arrived";
    const buttons = [[this.phase === "drive" ? "▶▶" : "▼", () => this.go(), ["stop", "drive", "rest"].includes(this.phase), "#F7D117", PANEL, 30],
      ["Ansage", () => this.announce(), true, "#3D8BD4", "white", 17],
      ["P", () => this.pause(), this.phase === "drive" || this.phase === "rest", "#1D5FA8", "white", 30],
      ["Ö", () => this.toggleHold(), still, "#2BA59B", "white", 30],
      ["R", () => this.returnTrip(), this.phase === "arrived", "#8E6BBF", "white", 30]];
    const bgap = 10 * s, bsize = Math.min(84 * s, (pw - (buttons.length - 1) * bgap) / buttons.length);
    const by2 = h - 50 * s, btnY = by2 - bsize - 76 * s;
    let bx1 = (px1 + px2) / 2 - (buttons.length * bsize + (buttons.length - 1) * bgap) / 2;
    for (const [sym, cb, enabled, bg, fg, size] of buttons) {
      c.roundRect(bx1, btnY, bx1 + bsize, btnY + bsize, 20 * s, { fill: enabled ? bg : "#3A4A5C" });
      c.text(bx1 + bsize / 2, btnY + bsize / 2, sym, app.font(bsize > 70 * s ? size : size * 0.8, "bold"), enabled ? fg : "#5A6A7C");
      if (enabled) app.hit(bx1, btnY, bx1 + bsize, btnY + bsize, cb);
      bx1 += bsize + bgap;
    }
    let label, cb = null;
    if (this.phase === "stop") [label, cb] = ["▶  Losfahren", () => this.go()];
    else if (this.phase === "rest") [label, cb] = ["▶  Weiterfahren", () => this.go()];
    else if (this.phase === "arrived") [label, cb] = [this.direction === 0 ? "⟲  Zurück nach Berlin" : `▶  Nochmal ${this.dest.to}`, () => this.returnTrip()];
    else label = "Gute Fahrt!";
    const rbw = px2 - px1 - 48 * s, rbh = 56 * s, rby = by2 - rbh;
    c.roundRect(ix, rby, ix + rbw, rby + rbh, 28 * s, { fill: cb ? "white" : "#3A4A5C" });
    const bf = app.font(20, "bold");
    c.text(ix + rbw / 2, rby + rbh / 2, fitText(bf, label, rbw - 20 * s), bf, cb ? PANEL : "#8A9AAC");
    if (cb) app.hit(ix, rby, ix + rbw, rby + rbh, cb);
    let [text, until] = this.message;
    if (!(text && now() < until)) {
      text = {
        stop: "Ö: Gepäck einladen · ▼: Los",
        drive: "Autobahn – ▼ schneller · P: Raststätte · V: Reiseleitung",
        rest_in: "Wir fahren auf die Raststätte …",
        rest: "Pause! ▼ oder P: weiterfahren",
        arrive: "Gleich da …",
        arrived: `Willkommen ${tg.at}! Ö: Gepäck · V: Wissenswertes · R: Rückfahrt`,
      }[this.phase];
      if (this.hold) text = "Ö: Gepäckklappe schließen";
    }
    const boxY1 = y + 14 * s, boxY2 = btnY - 14 * s;
    if (boxY2 - boxY1 >= 40 * s) {
      c.roundRect(ix, boxY1, ix + pw, boxY2, 14 * s, { fill: "#11181F", outline: "#3A4A5C", width: 2 * s });
      const mf = app.font(boxY2 - boxY1 > 70 * s ? 22 : 19, "bold"), lh = mf.linespace();
      const lines = wrapText(mf, text, pw - 24 * s, Math.max(2, Math.floor((boxY2 - boxY1) / lh))).slice(0, Math.max(1, Math.floor((boxY2 - boxY1 - 8 * s) / lh)));
      let ty = (boxY1 + boxY2) / 2 - lh * (lines.length - 1) / 2;
      for (const ln of lines) { c.text((px1 + px2) / 2, ty, ln, mf, "#FFB000"); ty += lh; }
    }
  }
}

// --------------------------------------------------------------------------
// Kreuzfahrt ab Hamburg, Kiel oder Warnemünde
// --------------------------------------------------------------------------

const LEAVE_T = 5.0;           // Sekunden zum Ablegen (das Schiff fährt an, der Hafen gleitet aus dem Bild)
const ARRIVE_T = 6.0;          // Sekunden zum Einlaufen und Anlegen
const SAIL_V = 0.6;            // Tempo auf See (Fensterbreiten pro Sekunde)
const ARRIVE_X = SAIL_V * ARRIVE_T / 2;
const SHIP_X = 0.3;            // hier liegt das Schiff im Bild (Anteil der Breite)
const SEA_Y = 0.6;             // Horizont bzw. Uferlinie (Anteil der Höhe)
const WL_Y = 0.84;             // Wasserlinie des Schiffs
const LAND_W = 0.95;           // so weit reicht das Ufer links und rechts vom Wahrzeichen (Fensterbreiten)
const SHIP_COLORS = ["#FFFFFF", "#1F3A68"];

/** Kreuzfahrten aus data.cruises als Linien eintragen (Häfen als Haltestellen). Ein Hafen mit Bahnhof
 *  (Hamburg: Hamburg-Altona) bekommt dessen Schlüssel – so kann man dort zwischen ICE und Schiff umsteigen. */
function addCruises(data) {
  if (data.lines.schiff) return;
  const cruises = data.cruises || { ports: {}, cruises: [] };
  data.cruises = cruises;
  const stations = data.stations;
  const byName = {};
  for (const [k, n] of Object.entries(stations)) byName[n] = k;
  const keys = {};
  for (const [code, port] of Object.entries(cruises.ports)) {
    let key = port.station ? byName[port.station] : undefined;
    if (!key) {
      key = "PORT:" + code;
      stations[key] = port.name;
    }
    keys[code] = key;
  }
  data.portKeys = keys;
  data.lines.schiff = cruises.cruises.map(cr => ({
    name: cr.name, color: cr.color,
    directions: [cr.ports.map(p => keys[p]), cr.ports.slice().reverse().map(p => keys[p])],
  }));
}

/** Fahrzeit auf See: „5 Std.“ oder „3 Tage 4 Std.“. */
function daysText(hours, spoken = false) {
  let h = Math.round(hours);
  const d = Math.floor(h / 24);
  h -= d * 24;
  if (!d) return spoken ? `${h} Stunde${h === 1 ? "" : "n"}` : `${h} Std.`;
  const day = d === 1 ? "Tag" : "Tage";
  if (!h) return `${d} ${day}`;
  return spoken ? `${d} ${day} und ${h} Stunden` : `${d} ${day} ${h} Std.`;
}

/** Kreuzfahrtschiff von der Seite, Bug rechts (flip: links); wy = Wasserlinie. */
/** Kreuzfahrtschiff von der Seite, Bug rechts (flip: links); wy = Wasserlinie. tilt: Neigung im Seegang
 *  (Bogenmaß, positiv = Bug hoch). */
function drawCruiseShip(c, cx, wy, length, funnel = SHIP_COLORS[1], night = 0, flip = false, tilt = 0) {
  const mx = flip ? -1 : 1, ca = Math.cos(tilt), sa = Math.sin(tilt);
  const T = pts => pts.map(([x, y]) => [cx + mx * (x * ca + y * sa) * length, wy + (-x * sa + y * ca) * length]);
  const poly = (pts, fill, outline) => c.polygon(T(pts), { fill, outline, width: Math.max(1, length / 260) });
  const lit = night > 0.35;
  const win = lit ? "#FFE08A" : "#2B3A4A";
  // Flagge am Heck
  c.line(T([[-0.485, -0.1], [-0.485, -0.16]]), { fill: "#5A5A5A", width: Math.max(1, length / 300) });
  ["#1E1E1E", "#DD0000", "#FFCE00"].forEach((col, k) => poly([[-0.485, -0.16 + k * 0.01], [-0.445, -0.16 + k * 0.01],
    [-0.445, -0.15 + k * 0.01], [-0.485, -0.15 + k * 0.01]], col));
  // Schornstein, Mast und Wasserrutsche auf dem Oberdeck
  poly([[-0.31, -0.24], [-0.19, -0.24], [-0.21, -0.32], [-0.32, -0.32]], funnel);
  poly([[-0.32, -0.32], [-0.21, -0.32], [-0.212, -0.31], [-0.318, -0.31]], "#1E1E1E");
  c.line(T([[0.2, -0.24], [0.2, -0.31]]), { fill: "#7A808A", width: Math.max(1, length / 260) });
  c.line(T([[0.17, -0.29], [0.23, -0.29]]), { fill: "#7A808A", width: Math.max(1, length / 300) });
  const slide = [];
  for (let a = 0; a < 17; a++) slide.push([-0.12 + 0.05 * Math.cos(a / 8 * 2 * Math.PI) + a * 0.012, -0.275 + 0.025 * Math.sin(a / 8 * 2 * Math.PI)]);
  c.line(T(slide), { fill: "#F2C230", width: Math.max(2, length / 110), cap: "round", join: "round" });
  c.line(T([[-0.12, -0.24], [-0.12, -0.3]]), { fill: "#7A808A", width: Math.max(1, length / 260) });
  // Decks: jedes etwas kürzer, vorn schräg
  const decks = [[-0.47, 0.41, -0.1, -0.14], [-0.45, 0.37, -0.14, -0.175], [-0.42, 0.33, -0.175, -0.21], [-0.36, 0.27, -0.21, -0.24]];
  decks.forEach(([a, b, yb, yt], i) => {
    poly([[a, yb], [b + 0.03, yb], [b, yt], [a, yt]], "#F7F8FA", "#C9CED6");
    poly([[a + 0.01, yb - 0.012], [b + 0.012, yb - 0.012], [b + 0.006, yt + 0.01], [a + 0.01, yt + 0.01]], lit ? "#6B5A3A" : "#5E7A93");
    const n = Math.floor((b - a) / 0.022);
    for (let k = 0; k < n; k++) {
      const x = a + 0.016 + k * 0.022;
      if (lit && rnd(k, 140 + i) < 0.25) continue;
      poly([[x, yb - 0.01], [x + 0.012, yb - 0.01], [x + 0.012, yt + 0.012], [x, yt + 0.012]], win);
    }
  });
  poly([[0.19, -0.237], [0.27, -0.237], [0.275, -0.226], [0.19, -0.226]], "#2B3440");    // Brücke
  for (let k = 0; k < 9; k++) {                                                         // Rettungsboote
    const x = -0.38 + k * 0.085;
    poly(roundRectPoints(x, -0.136, x + 0.06, -0.114, 0.008), "#F28C28", "#C96A12");
  }
  // Rumpf mit Bullaugen, Zierstreifen und dunklem Unterwasserschiff
  poly([[-0.5, -0.1], [0.46, -0.1], [0.53, -0.13], [0.47, 0.03], [-0.46, 0.03], [-0.5, -0.03]], "#FFFFFF", "#9AA4AD");
  poly([[-0.5, -0.032], [0.495, -0.032], [0.492, -0.02], [-0.499, -0.02]], funnel);
  poly([[-0.497, -0.004], [0.485, -0.004], [0.47, 0.03], [-0.46, 0.03]], "#1F3A68");
  for (let k = 0; k < 27; k++) poly(circlePoints(-0.44 + k * 0.034, -0.065, 0.0075, 8), win);
  poly(circlePoints(0.48, -0.075, 0.012, 10), "#3A3A3A");                               // Anker
}

/** Anker für das Schild der Kreuzfahrt. */
function drawAnchor(c, cx, cy, r, color, width) {
  c.oval(cx - 0.13 * r, cy - 0.68 * r, cx + 0.13 * r, cy - 0.42 * r, { outline: color, width });
  c.line([[cx, cy - 0.42 * r], [cx, cy + 0.6 * r]], { fill: color, width });
  c.line([[cx - 0.3 * r, cy - 0.26 * r], [cx + 0.3 * r, cy - 0.26 * r]], { fill: color, width, cap: "round" });
  const arc = [];
  for (let a = 10; a <= 170; a += 10) arc.push([cx + 0.55 * r * Math.cos(a * Math.PI / 180), cy + 0.05 * r + 0.55 * r * Math.sin(a * Math.PI / 180)]);
  c.line(arc, { fill: color, width, join: "round" });
  for (const sx of [-1, 1]) {
    const ex = cx + sx * 0.55 * r * Math.cos(10 * Math.PI / 180), ey = cy + 0.05 * r + 0.55 * r * Math.sin(10 * Math.PI / 180);
    c.polygon([[ex - 0.12 * r, ey + 0.02 * r], [ex + 0.12 * r, ey + 0.02 * r], [ex + sx * 0.05 * r, ey - 0.2 * r]], { fill: color });
  }
}

/** Springender Delfin: Körper als Bogen, phase 0…1 durch den Sprung. */
function drawDolphin(c, x, y, size, phase, color = "#6E8496") {
  const top = [], bot = [];
  for (let k = 0; k <= 10; k++) {
    const u = k / 10, a = Math.PI * (0.15 + 0.7 * u);
    const px = x + (u - 0.5) * size;
    const py = y - Math.sin(a) * size * 0.35 * Math.sin(Math.PI * phase) - size * 0.05;
    const th = size * 0.07 * Math.sin(Math.PI * u) + size * 0.01;
    top.push([px, py - th]);
    bot.push([px, py + th]);
  }
  c.polygon(top.concat(bot.slice().reverse()), { fill: color });
  const [hx, hy] = top[5];
  c.polygon([[hx - size * 0.04, hy + size * 0.02], [hx + size * 0.04, hy + size * 0.02], [hx - size * 0.02, hy - size * 0.1]], { fill: color });
  const [tx, ty] = top[0];
  c.polygon([[tx, ty], [tx - size * 0.08, ty - size * 0.05], [tx - size * 0.06, ty + size * 0.06]], { fill: color });
}

/** Anfang der Linie xy bis zum Anteil frac der Länge. */
function partOfLine(xy, frac) {
  const lens = [];
  for (let i = 0; i + 1 < xy.length; i++) lens.push(Math.hypot(xy[i + 1][0] - xy[i][0], xy[i + 1][1] - xy[i][1]));
  let goal = lens.reduce((a, b) => a + b, 0) * frac;
  const out = [xy[0]];
  for (let i = 0; i < lens.length; i++) {
    const a = xy[i], b = xy[i + 1], d = lens[i];
    if (goal >= d) { out.push(b); goal -= d; } else {
      const f = d ? goal / d : 0;
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
      break;
    }
  }
  return out;
}

/** Karte mit der ganzen Seeroute einer Kreuzfahrt (Landflächen wie bei den Flügen). */
class SeaMap {
  constructor(land) {
    this.land = land.map(r => { const out = []; for (let i = 0; i + 1 < r.length; i += 2) out.push([r[i], r[i + 1]]); return out; });
    this.cacheKey = null;
    this.cacheItems = [];
  }

  /** marker(c, x, y, flip) zeichnet das Fahrzeug (sonst ein Kreuzfahrtschiff). */
  draw(c, legs, x1, y1, x2, y2, s, leg, frac, ports, font, marker = null, padMin = 2.5) {
    const pts = legs.flat();
    const lats = pts.map(p => p[0]), lons = pts.map(p => p[1]);
    const pad = Math.max(padMin, 0.15 * Math.max(Math.max(...lats) - Math.min(...lats), Math.max(...lons) - Math.min(...lons)));
    const la1 = Math.min(...lats) - pad, la2 = Math.max(...lats) + pad, lo1 = Math.min(...lons) - pad, lo2 = Math.max(...lons) + pad;
    const cosM = Math.cos((la1 + la2) / 2 * Math.PI / 180);
    const scale = Math.min((x2 - x1) / ((lo2 - lo1) * cosM), (y2 - y1) / (la2 - la1));
    const latC = (la1 + la2) / 2, lonC = (lo1 + lo2) / 2, cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
    const proj = (lat, lon) => [cx + (lon - lonC) * cosM * scale, cy - (lat - latC) * scale];
    const key = [pts[0].join(), pts.length, Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2), pad].join("|");
    if (this.cacheKey !== key) {
      this.cacheItems = [];
      for (const ring of this.land) {
        const p = clipPolygon(ring.map(([lon, lat]) => proj(lat, lon)), x1, y1, x2, y2);
        if (p.length >= 3) this.cacheItems.push(p);
      }
      this.cacheKey = key;
    }
    c.rect(x1, y1, x2, y2, "#AFD7EE");
    for (const p of this.cacheItems) c.polygon(p, { fill: "#F1E9D2", outline: "#D2C6A5", width: 1 });
    legs.forEach((lg, k) => {                                // gefahrene Abschnitte durchgezogen, sonst Punkte
      const xy = lg.map(p => proj(p[0], p[1]));
      if (k < leg || (k === leg && frac >= 1)) {
        c.line(xy, { fill: "#1F3A68", width: Math.max(2, 3 * s), cap: "round", join: "round" });
        return;
      }
      for (let j = 0; j + 1 < xy.length; j++) {
        const a = xy[j], b = xy[j + 1];
        const n = Math.max(1, Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / (6 * s)));
        for (let i = 0; i < n; i++) {
          const x = a[0] + (b[0] - a[0]) * i / n, y = a[1] + (b[1] - a[1]) * i / n;
          c.oval(x - 1.6 * s, y - 1.6 * s, x + 1.6 * s, y + 1.6 * s, { fill: "#1F3A68" });
        }
      }
      if (k === leg && frac > 0) c.line(partOfLine(xy, frac), { fill: "#1F3A68", width: Math.max(2, 3 * s), cap: "round", join: "round" });
    });
    ports.forEach(([lat, lon, label], i) => {
      const [x, y] = proj(lat, lon);
      c.oval(x - 5 * s, y - 5 * s, x + 5 * s, y + 5 * s, { fill: "#E8483B", outline: "white", width: 2 * s });
      const tw = font.measure(label);
      const lx = Math.min(Math.max(x, x1 + tw / 2 + 4 * s), x2 - tw / 2 - 4 * s);
      const ly = (i % 2 === 0 && y - 22 * s > y1) || y + 22 * s > y2 ? y - 14 * s : y + 14 * s;
      c.text(lx, ly, label, font, "#1E2A38");
    });
    const xy = legs[Math.min(leg, legs.length - 1)].map(p => proj(p[0], p[1]));
    const part = partOfLine(xy, Math.min(1, frac));
    const [px, py] = part[part.length - 1];
    let [ax, ay] = part.length >= 2 ? part[part.length - 2] : xy[0];
    if (part.length < 2 || (Math.abs(px - ax) < 0.01 && Math.abs(py - ay) < 0.01)) [ax, ay] = xy[0];
    if (marker) marker(c, px, py, px < ax);
    else drawCruiseShip(c, px, py + 2 * s, 30 * s, SHIP_COLORS[1], 0, px < ax);
  }
}

class CruiseScreen extends Screen {
  constructor(app, index, direction = 0, linesScreen = null, start = 0) {
    super(app);
    this.kind = "schiff";
    this.index = index;
    this.linesScreen = linesScreen;
    this.line = app.data.lines.schiff[index];
    this.cruise = app.data.cruises.cruises[index];
    this.portsInfo = app.data.cruises.ports;
    this.direction = direction;
    this.stop = start;
    this.seaAmp = SEA_STATES[0][1];     // Seegang der aktuellen Etappe (wird beim Ablegen ausgelost)
    this.weathers = {};                 // Wetter je Hafen (Taste G wechselt es)
    for (const code of this.cruise.ports) if (!(code in this.weathers)) this.weathers[code] = flightWeather(this.portsInfo[code], app.today);
    this.startPort("Willkommen an Bord! Drücke ▼ zum Ablegen.");
  }

  startPort(message) {
    this.phase = "port";
    this.t0 = now();
    this.boost = 0;
    this.gangway = null;
    this.message = [message, now() + 4];
  }

  // --- Route ---
  get codes() { return this.direction === 0 ? this.cruise.ports : this.cruise.ports.slice().reverse(); }
  port(i) { return this.portsInfo[this.codes[i]]; }
  leg(k) {
    const n = this.cruise.legs.length;
    const raw = this.cruise.legs[this.direction === 0 ? k : n - 1 - k];
    const pts = [];
    for (let i = 0; i + 1 < raw.length; i += 2) pts.push([raw[i], raw[i + 1]]);
    return this.direction === 0 ? pts : pts.reverse();
  }
  hours(k) { const n = this.cruise.hours.length; return this.cruise.hours[this.direction === 0 ? k : n - 1 - k]; }
  get last() { return this.stop === this.codes.length - 1; }
  get roundTrip() { const p = this.codes; return p[0] === p[p.length - 1]; }
  /** Hafen, an dem das Schiff liegt bzw. von dem es gerade kommt. */
  get here() { return this.port(this.stop); }
  get target() { return ["leave", "sea", "arrive"].includes(this.phase) ? this.port(this.stop + 1) : null; }
  get t() { return now() - this.t0 + (this.phase === "sea" ? this.boost : 0); }
  seaLen() { return Math.max(6, Math.min(18, 5 + 0.06 * this.hours(this.stop))); }

  hopProgress() {
    const t = this.t;
    if (this.phase === "leave") return 0.05 * Math.min(1, t / LEAVE_T);
    if (this.phase === "sea") return 0.05 + 0.9 * Math.min(1, t / this.seaLen());
    if (this.phase === "arrive") return 0.95 + 0.05 * Math.min(1, t / ARRIVE_T);
    return 0;
  }

  /** [Weg in Fensterbreiten seit dem Ablegen, Tempo 0…1]. */
  sail() {
    let t = this.t;
    if (this.phase === "leave") return [SAIL_V * t * t / (2 * LEAVE_T), Math.min(1, t / LEAVE_T)];
    if (this.phase === "sea") return [SAIL_V * LEAVE_T / 2 + SAIL_V * t, 1];
    if (this.phase === "arrive") {
      t = Math.min(t, ARRIVE_T);
      return [SAIL_V * (t - t * t / (2 * ARRIVE_T)), 1 - t / ARRIVE_T];
    }
    return [0, 0];
  }

  /** [Lage des Ufers mit Wahrzeichen (Anteil der Breite), Hafen] oder null auf hoher See. */
  shore() {
    const [X] = this.sail();
    const [sx, port] = ["port", "leave", "sea"].includes(this.phase) ? [SCENE_X - X, this.here] : [SCENE_X + ARRIVE_X - X, this.target];
    return sx - LAND_W < 1.6 && sx + LAND_W > -0.2 ? [sx, port] : null;
  }

  night() {
    if (this.phase !== "sea" || this.hours(this.stop) < 20) return 0;
    return 0.85 * Math.sin(Math.PI * Math.min(1, this.t / this.seaLen())) ** 2;
  }

  say(text, seconds = 2.5) { this.message = [text, now() + seconds]; }

  setPhase(phase) {
    this.phase = phase;
    this.t0 = now();
    this.boost = 0;
    if (phase === "leave") this.seaAmp = SEA_STATES[rollSea(CRUISE_SEA_WEIGHTS)][1];
  }

  /** Wessen Wetter gerade zählt: im Hafen und beim Ablegen dort, ab der Hälfte der Seefahrt am Ziel. */
  wxPlace() {
    if (this.phase === "port" || this.phase === "leave" || (this.phase === "sea" && this.t < this.seaLen() / 2)) return this.here;
    return this.target;
  }
  get weather() { return this.weathers[this.wxPlace().code] || "klar"; }

  /** Taste G: anderes Wetter – im Hafen dort, unterwegs auf dem Meer. */
  changeWeather() {
    const place = this.wxPlace(), options = PHENOMENA.filter(w => w !== this.weather);
    this.weathers[place.code] = options[Math.floor(Math.random() * options.length)];
    this.say(`Wetter ${this.phase === "port" ? "in " + place.name : "auf See"}: ${WEATHER_NAMES[this.weather]}`, 2.5);
    this.app.redraw();
    this.app.animate();
  }

  /** Seegang der Etappe; bei Gewitter auf See mindestens mäßig bis hoch. */
  amp() { return this.weather === "gewitter" ? Math.max(this.seaAmp, 0.85) : this.seaAmp; }

  /** Wellenhöhe 0…1: im Hafen glatt, beim Ablegen und Einlaufen übergeblendet. */
  sea() {
    const t = this.t, amp = this.amp();
    if (this.phase === "leave") return amp * Math.min(1, t / LEAVE_T);
    if (this.phase === "sea") return amp;
    if (this.phase === "arrive") return amp * Math.max(0, 1 - t / ARRIVE_T);
    return 0;
  }

  /** Bahnhof am Hafen (zum Umsteigen), sonst null. */
  stationKey() {
    if (this.phase !== "port" || !this.here.station) return null;
    return this.app.data.portKeys[this.here.code] || null;
  }

  // --- Aktionen ---
  /** ▼ / Leertaste: ablegen; auf See schneller fahren. */
  go() {
    if (this.gangway) this.say("Erst die Gangway einholen: Taste Ö", 2);
    else if (this.phase === "port") {
      if (this.last) this.say("Die Reise ist zu Ende. Nochmal? Drücke R.", 2.5);
      else {
        this.setPhase("leave");
        this.say(`Leinen los! Kurs auf ${this.target.name}.`, 3);
        this.app.sound.play("schiff");
      }
    } else if (this.phase === "sea") {
      this.boost += 0.15 * this.seaLen();
      this.say("Volle Fahrt voraus!", 1.5);
    }
    this.app.animate();
  }

  horn() {
    this.app.sound.play("schiff");
    this.say("Tuuuuut!", 2);
    this.app.animate();
  }

  /** Taste Ö: Gangway ausfahren – Passagiere gehen an bzw. von Bord – und wieder einholen. */
  toggleOpen() {
    const t = now();
    if (this.phase !== "port") this.say("Auf See bleibt die Gangway eingeholt!", 2);
    else if (this.gangway) {
      if (this.gangway.closing !== null) return;
      if (t < this.gangway.done) this.say("Moment – es gehen noch Leute an und von Bord!", 2);
      else {
        this.gangway.closing = t;
        this.say("Gangway eingeholt.", 2);
      }
    } else {
      const rng = seededRandom(`${this.cruise.name}-${this.direction}-${this.stop}`);
      let ways, text;
      if (this.stop === 0) [ways, text] = [Array(6).fill("in"), "Einschiffung! Die Passagiere kommen an Bord."];
      else if (this.last) [ways, text] = [Array(6).fill("out"), "Ausschiffung! Alle gehen von Bord."];
      else [ways, text] = [["out", "out", "out", "in", "in", "in"], "Landgang! Einige gehen an Land, andere kommen zurück."];
      const people = ways.map((way, k) => [randomLook(rng), 0.8 * k, way]);
      this.gangway = { t0: t, closing: null, people, done: t + 0.8 + 0.8 * 5 + 3.6 };
      this.say(text, 3);
    }
    this.app.animate();
  }

  announce() {
    const tg = this.target;
    let text, show;
    if (this.phase === "port") {
      if (this.stop === 0) {
        let rest = [];
        for (let i = 1; i < this.codes.length; i++) rest.push(this.port(i).name);
        if (this.roundTrip) rest = rest.slice(0, -1);
        const list = rest.length > 1 ? rest.slice(0, -1).join(", ") + " und " + rest[rest.length - 1] : rest[0];
        text = `Willkommen an Bord! Unsere Kreuzfahrt ${this.cruise.title} geht nach ${list}.`;
        show = this.cruise.title;
      } else {
        text = this.welcomeText();
        show = `Willkommen in ${this.here.name}!`;
      }
    } else if (this.phase === "leave") {
      show = `Leinen los! Wir legen ab und fahren nach ${tg.name}.`;
      text = (show + " " + FLIGHT_WEATHER_TEXT[this.weathers[tg.code] || "klar"].replace("{name}", tg.name)).trim();
    }
    else if (this.phase === "sea") {
      const rest = this.hours(this.stop) * (1 - Math.min(1, this.t / this.seaLen()));
      text = `Hier spricht Ihr Kapitän. Noch etwa ${daysText(Math.max(rest, 1), true)} bis ${tg.name}.`;
      show = `Noch ${daysText(Math.max(rest, 1))} bis ${tg.name}`;
    } else text = show = `Wir laufen gleich in ${tg.name} ein. Bitte nicht über die Reling lehnen!`;
    this.app.sound.speak(text);
    this.say(show, 3);
    this.app.animate();
  }

  welcomeText() {
    const p = this.here;
    if (this.last && this.roundTrip) return `Willkommen zurück in ${p.name}! Die Kreuzfahrt ist zu Ende. Bitte alle von Bord gehen.`;
    return `Willkommen in ${p.name}! ${p.hello} ${FLIGHT_WEATHER_HERE[this.weather]} ${p.fact}`.replace("  ", " ") + (this.last ? " Hier endet die Kreuzfahrt." : "");
  }

  /** Taste R: am Ende der Reise noch einmal (Rundreise) bzw. zurück (Reise in eine Richtung). */
  again() {
    if (!(this.phase === "port" && this.last)) {
      this.say("Erst am Ende der Reise – dann geht es noch einmal los.", 2.5);
      this.app.animate();
      return;
    }
    this.app.sound.stop();
    if (!this.roundTrip) this.direction = 1 - this.direction;
    this.stop = 0;
    this.startPort("Neue Reise! Drücke ▼ zum Ablegen.");
    this.app.redraw();
    this.app.animate();
  }

  /** Taste U: im Hafen mit Bahnhof (Hamburg) in die Bahn umsteigen. */
  change() {
    const app = this.app, key = this.stationKey();
    if (!key) {
      this.say("Umsteigen in die Bahn geht nur im Hafen Hamburg.", 2.5);
      app.animate();
      return;
    }
    const kinds = (app.transferKinds("schiff") || MODE_ORDER).filter(k => k !== "schiff");
    const options = app.transfers.options(key, null, kinds);
    if (options.length) {
      app.sound.stop();
      app.show(new ChangeScreen(app, `Im Hafen ${this.here.name} umsteigen`, options, () => app.show(this)));
    }
  }

  back() {
    this.app.sound.stop();
    this.app.show(this.linesScreen || new LinesScreen(this.app, "schiff", this.index));
  }

  key(k, char) {
    const ch = (char || "").toLowerCase();
    if (DOOR_KEYS.has(char)) this.toggleOpen();
    else if (KEYS_NEXT.has(k) || KEYS_OK.has(k)) this.go();
    else if (KEYS_BACK.has(k)) this.back();
    else if (ch === "t") this.horn();
    else if (ch === "v") this.announce();
    else if (ch === "r") this.again();
    else if (ch === "u") this.change();
    else if (ch === "g") this.changeWeather();
  }

  tick() {
    const t = this.t;
    if (this.gangway) {
      if (this.gangway.closing !== null && now() - this.gangway.closing > 0.85) this.gangway = null;
      return true;
    }
    if (this.phase === "leave" && t >= LEAVE_T) {
      this.setPhase("sea");
      if (this.weather === "gewitter") this.say(`Gewitter auf See! Bitte gut festhalten – wir fahren nach ${this.target.name}.`, 3.5);
      else if (this.seaAmp >= 1) this.say(`Hoher Seegang! Bitte gut festhalten – wir fahren nach ${this.target.name}.`, 3.5);
      else this.say(`Auf hoher See, Seegang ${seaName(this.seaAmp)}. Gute Fahrt nach ${this.target.name}!`, 3);
    } else if (this.phase === "sea" && t >= this.seaLen()) {
      this.setPhase("arrive");
      this.say(`Land in Sicht! Wir laufen in ${this.target.name} ein.`, 3);
    } else if (this.phase === "arrive" && t >= ARRIVE_T) {
      this.stop += 1;
      this.startPort(`Willkommen in ${this.here.name}!`);
      this.app.sound.speak(this.welcomeText());
    }
    return ["leave", "sea", "arrive"].includes(this.phase) || now() < this.message[1] || PRECIPITATION.includes(this.weather);
  }

  // --- Zeichnen ---
  draw(c, w, h) {
    const app = this.app, s = app.s;
    const panelW = Math.min(430 * s, w * 0.38);
    this.drawScene(c, 0, HEADER_H * s, w - panelW, h, w);
    const color = this.line.color;
    const [hh, left] = header(app, c, w, color, () => this.back());
    const bx = left + 30 * s;
    const bw = drawBadge(c, bx, hh / 2, this.line.name, color, "schiff", 64 * s, app.font(34, "bold"), 5 * s);
    const tf = app.font(28, "bold");
    const title = this.phase === "port" ? this.cruise.title : `${this.here.name} → ${this.target.name}`;
    c.text(bx + bw + 30 * s, hh / 2, fitText(tf, title, w - (bx + bw + 60 * s)), tf, textColorFor(color), "w");
    if (!this.gangway) drawWeatherButton(this, c, app, w - panelW - 20 * s, hh + 18 * s);
    this.drawPanel(c, w, h, w - panelW, hh);
  }

  drawScene(c, x1, y1, x2, y2, fullX2) {
    const app = this.app, s = app.s;
    const W = x2 - x1, H = y2 - y1;
    const [X, v] = this.sail();
    const tNow = now();
    const night = this.night();
    const frac = this.hopProgress();
    const here = this.here, tg = this.target;
    let skyA = tg === null ? here.sky : [0, 1].map(i => mix(here.sky[i], tg.sky[i], frac));
    const weather = this.weather, tint = WEATHER_TINT[weather];
    const grey = { regen: 0.35, schnee: 0.15, gewitter: 0.6 }[weather] || 0;
    if (tint) skyA = skyA.map(col => mix(col, tint[0], tint[1]));
    const top = mix(skyA[0], "#0B1633", night), bottom = mix(skyA[1], "#3B3F6E", night);
    const hy = y1 + SEA_Y * H;
    const bands = 8;
    for (let i = 0; i < bands; i++) {
      c.rect(x1, y1 + (hy - y1) * i / bands, fullX2, y1 + (hy - y1) * (i + 1) / bands + 1, mix(top, bottom, i / (bands - 1)));
    }
    if (night > 0.35) {
      for (let i = 0; i < 50; i++) {
        const sx = x1 + (fullX2 - x1) * rnd(i, 41), sy = y1 + (hy - y1) * 0.85 * rnd(i, 42), r = (1 + 1.5 * rnd(i, 43)) * s;
        c.oval(sx - r, sy - r, sx + r, sy + r, { fill: "#FFF7D6" });
      }
      const mx = x1 + W * 0.82, my = y1 + H * 0.14;
      c.oval(mx - 26 * s, my - 26 * s, mx + 26 * s, my + 26 * s, { fill: "#F4EFD2" });
      c.oval(mx - 12 * s, my - 30 * s, mx + 36 * s, my + 18 * s, { fill: mix(top, bottom, 0.15) });
    } else if (!tint) {
      const sx = x1 + W * 0.86, sy = y1 + H * 0.13;
      if (weather === "sonne") drawSun(c, sx, sy, 34 * s);
      else c.oval(sx - 30 * s, sy - 30 * s, sx + 30 * s, sy + 30 * s, { fill: "#FFE27A" });
    }
    if (night < 0.35 && weather === "regenbogen") drawRainbow(c, x1, y1, x2, hy);
    if (weather === "gewitter") drawLightning(c, s, x1, y1, x2, hy, tNow);
    const clTop = mix(mix("#FFFFFF", "#6B7398", night), "#8A919C", grey * 0.7), clBottom = mix(mix("#E2E9F0", "#4E5679", night), "#59606C", grey);
    let first = Math.floor((X * 0.2 - 0.4) / 0.35);
    for (let i = first; i < first + Math.floor((fullX2 - x1) / W / 0.35) + 4; i++) {
      if (rnd(i, 7) < 0.4) continue;
      drawCloud(c, x1 + (i * 0.35 - X * 0.2) * W, y1 + (0.08 + 0.2 * rnd(i, 5)) * H, (0.03 + 0.025 * rnd(i, 6)) * H, clTop, clBottom);
    }

    // Meer bis zum Horizont
    const seaTop = mix(mix("#7FB6DA", "#1E2E52", night), "#6E7F8C", grey * 0.6), seaBottom = mix(mix("#1F5F8E", "#0B1633", night), "#34414E", grey * 0.5);
    const wl = y1 + WL_Y * H;
    for (let i = 0; i < bands; i++) c.rect(x1, hy + (y2 - hy) * i / bands, fullX2, hy + (y2 - hy) * (i + 1) / bands + 1, mix(seaTop, seaBottom, i / (bands - 1)));
    const k = SCENE_SCALE * H;
    const sh = this.shore();
    if (sh === null && this.phase === "sea") {
      // weit draußen: Inseln und andere Schiffe am Horizont
      first = Math.floor(X * 0.15 / 0.9) - 1;
      for (let i = first; i < first + 4; i++) {
        if (rnd(i, 120) < 0.45) continue;
        const ix = x1 + (i * 0.9 + 0.3 - X * 0.15) * W, iw = (0.12 + 0.15 * rnd(i, 121)) * W, ih = (0.02 + 0.03 * rnd(i, 122)) * H;
        c.polygon([[ix, hy + 1], [ix + iw * 0.3, hy - ih], [ix + iw * 0.7, hy - ih * 0.8], [ix + iw, hy + 1]], { fill: mix("#7E9A86", "#2A3550", night) });
      }
      first = Math.floor(X * 0.3 / 1.3) - 1;
      for (let i = first; i < first + 3; i++) {
        if (rnd(i, 125) < 0.5) continue;
        const bx = x1 + (i * 1.3 + 0.5 - X * 0.3) * W, u = 0.022 * H;
        c.polygon([[bx, hy - u * 0.2], [bx + u * 3, hy - u * 0.2], [bx + u * 2.7, hy + u * 0.3], [bx + u * 0.2, hy + u * 0.3]], { fill: mix("#5A6470", "#1E2533", night) });
        c.rect(bx + u * 0.3, hy - u * 0.9, bx + u * 2.2, hy - u * 0.2, mix("#C8442F", "#3A2A33", night));
      }
    }
    if (sh !== null) {
      const [sx, port] = sh;
      const lx1 = x1 + (sx - LAND_W) * W, lx2 = x1 + (sx + LAND_W) * W;
      c.rect(lx1, hy - 0.05 * H, lx2, hy + 0.012 * H, port.far);
      drawShapes(c, port.scene, x1 + sx * W, hy, k, [-LAND_W * W / k, LAND_W * W / k]);
      c.rect(lx1, hy - 0.004 * H, lx2, hy + 0.012 * H, port.ground);
      c.polygon([[lx1, hy + 0.012 * H], [lx1 - 0.04 * W, hy + 0.012 * H], [lx1, hy - 0.05 * H]], { fill: port.far });
      c.polygon([[lx2, hy + 0.012 * H], [lx2 + 0.04 * W, hy + 0.012 * H], [lx2, hy - 0.05 * H]], { fill: port.far });
    }
    // Wellen: weiter hinten langsamer und kleiner; im Seegang als Bögen, bei hohem Seegang mit Schaumkronen
    const sea = this.sea();
    const wave = mix("#A9D3EE", "#4A5A80", night), foam = mix("#FFFFFF", "#8090B0", night);
    for (let j = 0; j < 6; j++) {
      const f = (j + 1) / 7, y = hy + (wl - hy) * f * f, speed = 0.15 + 0.85 * f * f, sp = 0.12 + 0.1 * f;
      first = Math.floor(X * speed / sp) - 1;
      for (let i = first; i < first + Math.floor((fullX2 - x1) / W / sp) + 3; i++) {
        const wx = x1 + (i * sp + rnd(i, 130 + j) * sp * 0.6 - X * speed) * W;
        const ww = (0.02 + 0.03 * f) * W * (1 + 0.6 * sea);
        const hh = sea * (2 + 12 * f) * s * (0.6 + 0.4 * Math.sin(tNow * 1.7 + i * 1.3 + j));
        const width = Math.max(1, (1 + 2 * f) * s);
        if (hh > 1) {
          c.line(Array.from({ length: 9 }, (_, k) => [wx + ww * k / 8, y - hh * Math.sin(Math.PI * k / 8)]), { fill: wave, width, join: "round" });
          if (sea > 0.6 && rnd(i, 135 + j) < 0.35) {
            const r = (1.5 + 3 * f) * s;
            c.oval(wx + ww * 0.5 - 2 * r, y - hh * 0.55 - r * 0.7, wx + ww * 0.5 + 2 * r, y - hh * 0.55 + r * 0.5, { fill: foam });
          }
        } else c.line([[wx, y], [wx + ww, y]], { fill: wave, width });
      }
    }

    // Möwen in Hafennähe
    if (sh !== null && night < 0.3) {
      for (let i = 0; i < 5; i++) {
        const gx = x1 + (((rnd(i, 150) + tNow * 0.03 * (0.6 + rnd(i, 151))) % 1.2) - 0.1) * W;
        const gy = y1 + (0.12 + 0.25 * rnd(i, 152)) * H + Math.sin(tNow * 2 + i) * 4 * s;
        const wing = 8 * s * (0.8 + 0.4 * Math.abs(Math.sin(tNow * 6 + i)));
        c.line([[gx - wing, gy - wing * 0.4], [gx, gy], [gx + wing, gy - wing * 0.4]], { fill: "#F4F4F4", width: Math.max(1, 2 * s), join: "round" });
      }
    }

    // Delfine auf hoher See
    if (this.phase === "sea" && night < 0.5) {
      first = Math.floor(X / 1.7) - 1;
      for (let i = first; i < first + 3; i++) {
        if (rnd(i, 160) < 0.4) continue;
        const dx = x1 + (i * 1.7 + 0.6 - X) * W, u = (dx - x1) / W;
        if (u > 0.5 && u < 1.0) {
          const phase = (u - 0.5) / 0.5;
          for (let kk = 0; kk < 2; kk++) drawDolphin(c, dx + kk * 0.07 * W, hy + (wl - hy) * (0.55 + 0.1 * kk), 0.07 * W, (phase * 2 + kk * 0.3) % 1);
        }
      }
    }

    // Schiff mit Bugwelle und Kielwasser
    const length = Math.min(0.46 * W, 0.95 * H);
    const bob = this.phase !== "port" ? Math.sin(tNow * 1.3) * (2.5 + 14 * sea) * s : 0;
    const tilt = sea * (2.2 * Math.sin(tNow * 1.3 + 1.2) + 0.8 * Math.sin(tNow * 2.1)) * Math.PI / 180;   // stampfen
    const sxp = x1 + SHIP_X * W;
    if (v > 0.02) {
      const foam = mix("#FFFFFF", "#8090B0", night);
      for (let kk = 0; kk < 3; kk++) c.line([[x1, wl + (2 + kk * 5) * s], [sxp - 0.48 * length, wl + (2 + kk * 3) * s]], { fill: foam, width: Math.max(1, (3 - kk) * s) });
      const bx = sxp + 0.5 * length;
      c.polygon([[bx - 0.04 * length, wl], [bx + 0.03 * length, wl - 0.025 * length * v], [bx + 0.08 * length, wl + 3 * s]], { fill: foam });
      // Gischt am Bug, wenn das Schiff bei hohem Seegang in die Welle eintaucht
      const dip = Math.sin(tNow * 1.3 + 1.2);
      if (sea > 0.6 && dip < -0.3) {
        for (let kk = 0; kk < 10; kk++) {
          const r = (2 + 4 * rnd(kk, 176)) * s * sea;
          const gx = bx + (0.02 + 0.08 * rnd(kk, 175)) * length, gy = wl - (0.02 + 0.12 * rnd(kk, 177)) * length * (-dip) * sea;
          c.oval(gx - r, gy - r, gx + r, gy + r, { fill: foam });
        }
      }
    }
    drawCruiseShip(c, sxp, wl + bob, length, this.line.color, night, false, tilt);
    // Wasser vor dem Rumpf
    const nearTop = mix("#2F78A8", "#152247", night);
    for (let i = 0; i < 3; i++) c.rect(x1, wl + 0.004 * H + (y2 - wl) * i / 3, fullX2, wl + 0.004 * H + (y2 - wl) * (i + 1) / 3 + 1, mix(nearTop, seaBottom, i / 2));
    if (sea > 0.05) {                                                    // die vorderste Welle läuft am Rumpf vorbei
      const top = wl + 0.004 * H, pts = [[x1, top + 20 * s]];
      for (let k = 0; k <= 80; k++) {
        const px = x1 + (fullX2 - x1) * k / 80;
        pts.push([px, top - sea * 9 * s * (1 + Math.sin((px - x1) / W * 9 + X * 12 + tNow * 1.6))]);
      }
      pts.push([fullX2, top + 20 * s]);
      c.polygon(pts, { fill: nearTop });
    }
    for (let i = Math.floor(X / 0.18) - 1; i < Math.floor(X / 0.18) + Math.floor((fullX2 - x1) / W / 0.18) + 3; i++) {
      const wx = x1 + (i * 0.18 + rnd(i, 170) * 0.08 - X) * W, yy = wl + (0.02 + 0.08 * rnd(i, 171)) * H;
      c.line([[wx, yy], [wx + 0.05 * W, yy]], { fill: wave, width: Math.max(1, 3 * s) });
    }
    this.geo = [sxp, wl, length, W, H];

    // Kai im Vordergrund (im Hafen), mit Pollern
    if (sh !== null) {
      const qx1 = x1 + Math.max(sh[0] - SCENE_X + SHIP_X - 1.1, sh[0] - LAND_W) * W;     // der Kai endet mit dem Ufer
      const qx2 = x1 + (sh[0] - SCENE_X + SHIP_X + 1.0) * W;
      const qy = wl + 0.03 * H;
      if (qx2 > x1 && qx1 < fullX2) {
        c.rect(qx1, qy, qx2, y2, "#A3A8AE");
        c.rect(qx1, qy, qx2, qy + 0.012 * H, "#C9CED6");
        c.rect(qx1, qy + 0.012 * H, qx2, qy + 0.018 * H, "#F2D21B");
        for (let bx = qx1 + 0.05 * W; bx < qx2; bx += 0.22 * W) {
          c.rect(bx - 5 * s, qy - 6 * s, bx + 5 * s, qy + 2 * s, "#3A3A3A");
          c.oval(bx - 7 * s, qy - 9 * s, bx + 7 * s, qy - 4 * s, { fill: "#3A3A3A" });
        }
        if (this.phase === "port") {                                    // Leinen zum Poller
          for (const fx of [-0.42, 0.42]) {
            c.line([[sxp + fx * length, wl - 0.1 * length], [sxp + fx * length + 0.05 * W, qy - 6 * s]], { fill: "#E9DCC0", width: Math.max(1, 2 * s) });
          }
        }
      }
    }
    if (this.gangway) this.drawGangway(c, wl + 0.03 * H);
    if (PRECIPITATION.includes(weather)) drawPrecipitation(c, s, weather, x1, y1, fullX2, y2, v, tNow);

    // Fahrt-Anzeige oben links
    if (["leave", "sea", "arrive"].includes(this.phase)) {
      const kn = Math.round(18 * v);
      const text = `${kn} Knoten  ·  ${Math.round(kn * 1.852)} km/h  ·  Seegang: ${seaName(this.amp())}`;
      const f = app.font(17, "bold"), tw = f.measure(text) + 30 * s;
      c.roundRect(x1 + 20 * s, y1 + 18 * s, x1 + 20 * s + tw, y1 + 58 * s, 20 * s, { fill: "#1E2A38" });
      c.text(x1 + 20 * s + tw / 2, y1 + 38 * s, text, f, LED);
    }
  }

  /** Gangway von der Tür im Rumpf hinunter auf den Kai, mit Passagieren. */
  drawGangway(c, qy) {
    const s = this.app.s;
    const [sxp, wl, length, W] = this.geo;
    const g = this.gangway, t = now();
    let out = 1 - (g.closing !== null ? Math.min(1, (t - g.closing) / 0.8) : 0);
    out *= Math.min(1, (t - g.t0) / 0.8);
    const dx = sxp + 0.2 * length, dy = wl - 0.07 * length;
    c.rect(dx - 0.012 * length, dy - 0.025 * length, dx + 0.012 * length, dy + 0.012 * length, "#2B3440");
    const ex = dx + 0.16 * length * out, ey = dy + (qy - dy) * out;
    c.polygon([[dx, dy + 0.012 * length], [ex, ey], [ex, ey - 4 * s], [dx, dy + 0.012 * length - 4 * s]], { fill: "#C9CED6", outline: "#7D8794" });
    c.line([[dx, dy - 0.02 * length], [ex, ey - 0.03 * length]], { fill: "#7D8794", width: Math.max(1, 2 * s) });
    if (out < 1) return;
    const far = ex + 0.35 * W, tAll = t - g.t0 - 0.8;
    for (const [look, start, way] of g.people) {
      const tt = tAll - start;
      if (tt < 0) continue;
      const deck = [dx, dy + 0.012 * length, 1];
      const segs = way === "in"
        ? [[2.0, [far, qy, 1], [ex, qy, 1], "walk"], [1.2, [ex, qy, 1], deck, "walk"]]
        : [[1.2, deck, [ex, qy, 1], "walk"], [2.2, [ex, qy, 1], [far, qy, 1], "walk"]];
      const pos = follow(segs, tt);
      if (pos) drawPerson(c, pos[0], pos[1], 0.07 * length, look, "walk", tt * 9 + start);
    }
  }

  drawPanel(c, w, h, px1, top) {
    const app = this.app, s = app.s;
    const px2 = w - 24 * s, py = top + 24 * s, pw = px2 - px1 - 48 * s;
    c.roundRect(px1 + 5 * s, py + 7 * s, px2 + 5 * s, h - 24 * s + 7 * s, 26 * s, { fill: SHADOW });
    c.roundRect(px1, py, px2, h - 24 * s, 26 * s, { fill: PANEL });
    const ix = px1 + 24 * s;
    const labelFont = app.font(14, "bold"), bigFont = app.font(26, "bold"), midFont = app.font(17, "bold");

    // Karte mit der Seeroute
    if (!app.seaMap) app.seaMap = new SeaMap(app.data.flights.land);
    const n = this.codes.length;
    const legs = [];
    for (let kk = 0; kk < n - 1; kk++) legs.push(this.leg(kk));
    const ports = [];
    for (let i = 0; i < n - (this.roundTrip ? 1 : 0); i++) { const p = this.port(i); ports.push([p.lat, p.lon, p.name]); }
    const mapH = Math.min(pw * 0.68, (h - top) * 0.3);
    const mx1 = ix - 8 * s, my1 = py + 16 * s, mx2 = ix + pw + 8 * s, my2 = py + 16 * s + mapH;
    const cur = Math.min(this.stop, n - 2);
    const frac = this.phase !== "port" ? this.hopProgress() : (this.stop > cur ? 1 : 0);
    app.seaMap.draw(c, legs, mx1, my1, mx2, my2, s, cur, frac, ports, app.font(11, "bold"));
    let y = my2 + 24 * s;

    c.text(ix, y, "KREUZFAHRT", labelFont, "#F7D117", "w");
    c.text(ix + pw, y, `Hafen ${this.stop + 1} von ${n}`, app.font(14), "#B8C4D0", "e");
    y += 22 * s;
    const tg = this.target;
    let info;
    if (this.phase === "port") {
      c.text(ix, y, fitText(bigFont, this.here.name, pw), bigFont, "white", "nw");
      y += bigFont.linespace();
      c.text(ix, y, fitText(midFont, this.here.country, pw), midFont, "#CFE8FF", "nw");
      y += midFont.linespace();
      info = this.last ? "Ende der Reise" : `Nächster Hafen: ${this.port(this.stop + 1).name} · ${daysText(this.hours(this.stop))}`;
    } else {
      c.text(ix, y, fitText(bigFont, "Nach " + tg.name, pw), bigFont, "white", "nw");
      y += bigFont.linespace();
      const km = this.cruise.km[this.direction === 0 ? this.stop : this.cruise.km.length - 1 - this.stop];
      c.text(ix, y, fitText(midFont, `${tg.country} · ${km.toLocaleString("de-DE")} km`, pw), midFont, "#CFE8FF", "nw");
      y += midFont.linespace();
      info = `Auf See ca. ${daysText(this.hours(this.stop))}`;
    }
    c.text(ix, y, fitText(midFont, info, pw), midFont, "#9FE3B0", "nw");
    y += midFont.linespace() + 10 * s;
    const barW = px2 - px1 - 48 * s;
    c.roundRect(ix, y, ix + barW, y + 14 * s, 7 * s, { fill: "#3A4A5C" });
    const total = (this.stop + (this.phase !== "port" ? this.hopProgress() : 0)) / Math.max(1, n - 1);
    if (total > 0) c.roundRect(ix, y, ix + Math.max(14 * s, barW * total), y + 14 * s, 7 * s, { fill: this.line.color });

    // Knöpfe
    const inPort = this.phase === "port";
    const buttons = [[this.phase === "sea" ? "▶▶" : "▼", () => this.go(), (inPort && !this.last) || this.phase === "sea", "#F7D117", PANEL, 30],
      ["Ansage", () => this.announce(), true, "#3D8BD4", "white", 17],
      ["T", () => this.horn(), true, "#E8483B", "white", 30],
      ["Ö", () => this.toggleOpen(), inPort, "#2BA59B", "white", 30],
      ["U", () => this.change(), !!this.stationKey(), "#2F855A", "white", 30],
      ["R", () => this.again(), inPort && this.last, "#8E6BBF", "white", 30]];
    const bgap = 12 * s;
    const bsize = Math.min(84 * s, (pw - (buttons.length - 1) * bgap) / buttons.length);
    const by2 = h - 50 * s, btnY = by2 - bsize - 76 * s;
    let bx1 = (px1 + px2) / 2 - (buttons.length * bsize + (buttons.length - 1) * bgap) / 2;
    for (const [sym, cb, enabled, bg, fg, size] of buttons) {
      c.roundRect(bx1, btnY, bx1 + bsize, btnY + bsize, 24 * s, { fill: enabled ? bg : "#3A4A5C" });
      c.text(bx1 + bsize / 2, btnY + bsize / 2, sym, app.font(size, "bold"), enabled ? fg : "#5A6A7C");
      if (enabled) app.hit(bx1, btnY, bx1 + bsize, btnY + bsize, cb);
      bx1 += bsize + bgap;
    }
    // großer Knopf unten
    let label, cb = null;
    if (inPort && !this.last) [label, cb] = [`⚓  Leinen los – nach ${this.port(this.stop + 1).name}`, () => this.go()];
    else if (inPort) [label, cb] = [this.roundTrip ? "⟲  Nochmal: " + this.cruise.title : `⟲  Zurück nach ${this.port(0).name}`, () => this.again()];
    else label = "Gute Fahrt!";
    const rbw = px2 - px1 - 48 * s, rbh = 56 * s, rby = by2 - rbh;
    c.roundRect(ix, rby, ix + rbw, rby + rbh, 28 * s, { fill: cb ? "white" : "#3A4A5C" });
    const bf = app.font(20, "bold");
    c.text(ix + rbw / 2, rby + rbh / 2, fitText(bf, label, rbw - 20 * s), bf, cb ? PANEL : "#8A9AAC");
    if (cb) app.hit(ix, rby, ix + rbw, rby + rbh, cb);

    // Leuchtanzeige
    let [text, until] = this.message;
    if (!(text && now() < until)) {
      if (this.gangway) text = "Gangway draußen – Ö holt sie ein";
      else if (inPort) text = this.last ? "Ö: Gangway · R: nochmal" : "Ö: Gangway · ▼: Ablegen";
      else text = { leave: "Ablegen …", sea: "Auf hoher See – ▼ fährt schneller", arrive: `Einlaufen in ${tg.name}` }[this.phase];
    }
    const boxY1 = y + 30 * s, boxY2 = btnY - 14 * s;
    if (boxY2 - boxY1 >= 40 * s) {
      c.roundRect(ix, boxY1, ix + pw, boxY2, 14 * s, { fill: "#11181F", outline: "#3A4A5C", width: 2 * s });
      const mf = app.font(boxY2 - boxY1 > 70 * s ? 22 : 19, "bold");
      const lines = wrapText(mf, text, pw - 24 * s, 2);
      const lh = mf.linespace();
      let ty = (boxY1 + boxY2) / 2 - lh * (lines.length - 1) / 2;
      for (const ln of lines) { c.text((px1 + px2) / 2, ty, ln, mf, "#FFB000"); ty += lh; }
    }
  }
}

// --------------------------------------------------------------------------
// Suche (Hauptmenü): Linien, Haltestellen, Flugziele und Kreuzfahrten
// --------------------------------------------------------------------------

const SEARCH_COLOR = "#2B6CB0";
const SEARCH_MAX = 80;              // so viele Treffer werden höchstens gezeigt

/** Für den Vergleich: klein, ohne Akzente und Satzzeichen („S+U Alexanderplatz“ -> „sualexanderplatz“). */
function searchNorm(text) {
  return text.replace(/ß/g, "ss").replace(/ẞ/g, "ss").normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Haltestellenname ohne „S+U “ usw. davor, für die Suche am Wortanfang. */
function stationBase(name) {
  return searchNorm(name.replace(/^(S\+U|S|U)\s+/, ""));
}

/** Alles, was man suchen kann, einmal aufbereitet. */
class SearchIndex {
  constructor(data) {
    this.lines = [];          // [Verkehrsmittel, Nr., Namen zum Vergleichen, weitere Texte]
    for (const [kind, label] of MODES) {
      const lab = searchNorm(label);
      (data.lines[kind] || []).forEach((line, gi) => {
        const name = searchNorm(line.name);
        let extra = [];
        if (kind === "flug") {
          const d0 = line.directions[0];
          extra = [searchNorm(data.stations[d0[d0.length - 1]])];
        } else if (kind === "rakete") {
          extra = [searchNorm(data.space.targets[gi].kind), searchNorm("Weltraum Starship Planet")];
        } else if (kind === "uboot") {
          extra = [searchNorm(data.sea.targets[gi].kind), searchNorm("Meer Tauchen Tiefsee Unterwasser")];
        } else if (kind === "reisebus") {
          const tg = data.coach.targets[gi];
          extra = [searchNorm(tg.region), searchNorm(tg.country), searchNorm("Fernbus Urlaub Ausflug Reise")];
        } else if (kind === "schiff") {
          const cr = data.cruises.cruises[gi];
          extra = [searchNorm(cr.title)].concat(cr.ports.map(p => searchNorm(data.cruises.ports[p].name)));
        }
        this.lines.push([kind, gi, [name, lab + name], extra]);
      });
    }
    // Haltestellen: gleicher Name nur einmal; große Umsteigebahnhöfe (viele Linien) kommen zuerst
    const served = {};
    for (const lines of Object.values(data.lines)) {
      for (const line of lines) for (const key of new Set(line.directions[0])) served[key] = (served[key] || 0) + 1;
    }
    this.stations = [];
    const seen = new Set();
    const entries = Object.entries(data.stations).sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
    for (const [key, name] of entries) {
      if (key.startsWith("AP:") || key.startsWith("PORT:") || key.startsWith("SPACE:") || key.startsWith("SEA:") || key.startsWith("COACH:") || seen.has(name)) continue;
      seen.add(name);
      this.stations.push([key, name, searchNorm(name), stationBase(name), served[key] || 0]);
    }
  }

  /** Treffer als ["linie", Verkehrsmittel, Nr.] bzw. ["halt", Schlüssel, Name], die besten zuerst. */
  find(query) {
    const q = searchNorm(query);
    if (!q) return [];
    const ranked = [];
    const order = Object.fromEntries(MODES.map((m, i) => [m[0], i]));
    for (const [kind, gi, names, extra] of this.lines) {
      let rank;
      if (names.includes(q)) rank = 0;
      else if (names.some(n => n.startsWith(q))) rank = 1;
      else if (q.length >= 3 && extra.some(e => e.includes(q))) rank = 3;
      else continue;
      ranked.push([rank, order[kind], gi, "", ["linie", kind, gi]]);
    }
    if (q.length >= 2) {
      for (const [key, name, full, base, pop] of this.stations) {
        if (base.startsWith(q) || full.startsWith(q)) ranked.push([2, -pop, name.length, name, ["halt", key, name]]);
        else if (q.length >= 3 && full.includes(q)) ranked.push([4, -pop, name.length, name, ["halt", key, name]]);
      }
    }
    ranked.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || (a[3] < b[3] ? -1 : a[3] > b[3] ? 1 : 0));
    return ranked.slice(0, SEARCH_MAX).map(r => r[4]);
  }
}

function drawMagnifier(c, cx, cy, size, color, width) {
  const r = size * 0.32;
  c.oval(cx - r - size * 0.1, cy - r - size * 0.1, cx + r - size * 0.1, cy + r - size * 0.1, { outline: color, width });
  c.line([[cx + r * 0.55, cy + r * 0.55], [cx + size * 0.45, cy + size * 0.45]], { fill: color, width: width * 1.4, cap: "round" });
}

/** Linie aus der Suche öffnen (am Anfang der Linie); „Zurück“ führt wieder zu backScreen. */
function openLine(app, kind, gi, backScreen = null) {
  const back = backScreen || new LinesScreen(app, kind, gi);
  if (kind === "flug") app.show(new FlightScreen(app, gi, 0, back));
  else if (kind === "rakete") app.show(new RocketScreen(app, gi, 0, back));
  else if (kind === "uboot") app.show(new SubmarineScreen(app, gi, 0, back));
  else if (kind === "reisebus") app.show(new CoachScreen(app, gi, 0, back));
  else if (kind === "schiff") app.show(new CruiseScreen(app, gi, 0, back));
  else app.show(new RideScreen(app, kind, gi, back));
  app.animate();
}

/** Echtes Eingabefeld über dem Canvas – so erscheint am Tablet die Bildschirmtastatur. */
function searchInput(app) {
  if (!app.searchInput) {
    const el = document.createElement("input");
    el.id = "suche";
    el.type = "search";
    el.autocomplete = "off";
    el.spellcheck = false;
    el.setAttribute("autocapitalize", "off");
    el.placeholder = "Linie oder Haltestelle …";
    Object.assign(el.style, { position: "fixed", display: "none", border: "none", outline: "none", background: "transparent",
      color: TEXT, fontFamily: FONT_FAMILY, fontWeight: "bold", padding: "0", margin: "0" });
    el.addEventListener("input", () => { if (app.screen instanceof SearchScreen) app.screen.setQuery(el.value); });
    document.body.appendChild(el);
    app.searchInput = el;
  }
  return app.searchInput;
}

/** Suchfeld mit Trefferliste: Liniennummer oder Haltestelle eintippen. */
class SearchScreen extends Screen {
  /** pick = [Zweck, bei Auswahl, bei Zurück]: nur Haltestellen, z. B. das Ziel für „Fahrt nach …“. */
  constructor(app, query = "", pick = null) {
    super(app);
    if (!app.searchIndex) app.searchIndex = new SearchIndex(app.data);
    this.pick = pick;
    this.query = "";
    this.results = [];
    this.selected = 0;
    this.scroll = 0;
    this.rows = [];
    const el = searchInput(app);
    el.value = query;
    el.placeholder = pick ? "Haltestelle …" : "Linie oder Haltestelle …";
    this.setQuery(query, false);
    this.focusLater = true;
  }

  setQuery(query, redraw = true) {
    this.query = query;
    this.results = this.app.searchIndex.find(query);
    if (this.pick) this.results = this.results.filter(r => r[0] === "halt");
    this.selected = 0;
    this.scroll = 0;
    if (redraw) this.app.redraw();
  }

  /** [Titel, Untertitel] eines Treffers. */
  rowText(res) {
    const app = this.app, st = app.data.stations;
    if (res[0] === "halt") {
      const n = app.transfers.options(res[1]).length;
      const what = { ziel: "hierhin fahren", start: "hier losfahren", heim: "von hier nach Hause" }[this.pick ? this.pick[0] : ""] || "hier einsteigen";
      return [res[2], `Haltestelle · ${n} Linie${n !== 1 ? "n" : ""} – ${what}`];
    }
    const [, kind, gi] = res;
    const line = app.data.lines[kind][gi], stops = line.directions[0];
    if (kind === "flug") return [`Flughafen BER → ${st[stops[stops.length - 1]]}`, "Flugzeug"];
    if (kind === "rakete") return [`Erde → ${st[stops[stops.length - 1]]}`, "Rakete"];
    if (kind === "uboot") return [`Kiel → ${st[stops[stops.length - 1]]}`, "U-Boot"];
    if (kind === "reisebus") return [`Berlin → ${st[stops[stops.length - 1]]}`, "Reisebus"];
    if (kind === "schiff") {
      const cr = app.data.cruises.cruises[gi];
      return [cr.title, "Kreuzfahrt ab " + app.data.cruises.ports[cr.ports[0]].name];
    }
    const title = stops[0] === stops[stops.length - 1] ? `${st[stops[0]]}  ↻  Ringfahrt` : `${st[stops[0]]}  ⇄  ${st[stops[stops.length - 1]]}`;
    let sub = MODE[kind][1];
    if (kind === "bbus") sub += " · " + app.data.regions[line.region].name;
    return [title, sub];
  }

  draw(c, w, h) {
    const app = this.app, s = app.s;
    const hh0 = HEADER_H * s;
    const fx1 = 30 * s, fx2 = w - 30 * s, fy1 = hh0 + 22 * s, fy2 = fy1 + 72 * s;
    const top = fy2 + 22 * s, rowH = 74 * s, viewH = h - top;
    const maxScroll = Math.max(0, this.results.length * rowH + 20 * s - viewH);
    if (this.follow) {                                               // Auswahl im Bild halten
      const ySel = this.selected * rowH;
      if (ySel < this.scroll) this.scroll = ySel;
      else if (ySel + rowH > this.scroll + viewH) this.scroll = ySel + rowH - viewH;
      this.follow = false;
    }
    this.scroll = Math.max(0, Math.min(maxScroll, this.scroll));

    // Trefferliste
    const titleFont = app.font(21, "bold"), subFont = app.font(15), badgeFont = app.font(24, "bold");
    this.rows = [];
    this.results.forEach((res, n) => {
      const y1 = top + n * rowH - this.scroll;
      if (y1 + rowH < top || y1 > h) return;
      const y2 = y1 + rowH - 8 * s, sel = n === this.selected, cy = (y1 + y2) / 2;
      c.roundRect(fx1, y1, fx2, y2, 18 * s, { fill: sel ? HIGHLIGHT : CARD, outline: sel ? SEARCH_COLOR : "#EEE6D2", width: (sel ? 5 : 2) * s });
      let tx;
      if (res[0] === "halt") {
        const r = 20 * s;
        c.oval(fx1 + 40 * s - r, cy - r, fx1 + 40 * s + r, cy + r, { fill: "#F7D117", outline: "#2F8F4E", width: 3 * s });
        c.text(fx1 + 40 * s, cy, "H", app.font(20, "bold"), "#2F8F4E");
        tx = fx1 + 80 * s;
      } else {
        const [, kind, gi] = res, line = app.data.lines[kind][gi];
        drawModeSign(c, app, kind, fx1 + 40 * s, cy, 42 * s);
        const bw = drawBadge(c, fx1 + 76 * s, cy, line.name, line.color, kind, 44 * s, badgeFont);
        tx = fx1 + 76 * s + bw + 18 * s;
      }
      const [title, sub] = this.rowText(res);
      c.text(tx, cy - 12 * s, fitText(titleFont, title, fx2 - tx - 20 * s), titleFont, TEXT, "w");
      c.text(tx, cy + 15 * s, fitText(subFont, sub, fx2 - tx - 20 * s), subFont, MUTED, "w");
      this.rows.push([n, fx1, Math.max(y1, top), fx2, y2]);
      if (y2 > top) app.hit(fx1, Math.max(y1, top), fx2, y2, () => this.choose(n));
    });
    if (this.query && !this.results.length) c.text(w / 2, top + 60 * s, "Nichts gefunden – versuch es mit weniger Buchstaben.", app.font(22), MUTED);
    if (!this.query) {
      (this.pick ? ["Tippe den Namen einer Haltestelle oder eines Bahnhofs,",
        "z. B. Alexanderplatz, Zoologischer Garten, Potsdam Hauptbahnhof oder Strausberg.",
        "Das Programm sucht dann die schnellste Verbindung."]
        : ["Tippe eine Liniennummer, z. B. 100, M10, U8, RE1, ICE 10 oder 873,",
          "eine Haltestelle, z. B. Alexanderplatz oder Strausberg,",
          "ein Flugziel wie Tokio oder eine Kreuzfahrt wie Fjorde."]).forEach((ln, k) => c.text(w / 2, top + 50 * s + k * 34 * s, ln, app.font(19), MUTED));
    }

    // Kopf und Suchfeld zuletzt, damit die Liste darunter verschwindet
    c.rect(0, hh0, w, top - 4 * s, BG);
    const title = { ziel: "Fahrt nach … Wohin möchtest du?", start: "Von wo fährst du los?", heim: "Nach Hause von … Wo bist du gerade?" }[this.pick ? this.pick[0] : ""]
      || "Suchen: Linie oder Haltestelle";
    const heim = this.pick && this.pick[0] === "heim";
    const [hh, left] = header(app, c, w, heim ? HOMEWARD_COLOR : this.pick ? ROUTE_COLOR : SEARCH_COLOR, () => this.back());
    if (heim) drawHouse(c, left + 55 * s, hh / 2, 46 * s, "white");
    else if (this.pick) drawRouteIcon(c, left + 55 * s, hh / 2, 50 * s, "white");
    else drawMagnifier(c, left + 55 * s, hh / 2, 50 * s, "white", Math.max(2, 5 * s));
    c.text(left + 100 * s, hh / 2, title, app.font(30, "bold"), "white", "w");
    c.roundRect(fx1, fy1, fx2, fy2, 36 * s, { fill: "white", outline: SEARCH_COLOR, width: 4 * s });
    drawMagnifier(c, fx1 + 40 * s, (fy1 + fy2) / 2, 34 * s, SEARCH_COLOR, Math.max(2, 4 * s));
    let right = fx2 - 30 * s;
    if (this.query) {
      const count = `${this.results.length}${this.results.length >= SEARCH_MAX ? "+" : ""} Treffer`, cf = app.font(16);
      c.text(right, (fy1 + fy2) / 2, count, cf, MUTED, "e");
      right -= cf.measure(count) + 20 * s;
    }
    // das echte Eingabefeld liegt genau im gezeichneten Feld
    const el = searchInput(app), f = app.font(30, "bold");
    Object.assign(el.style, { display: "block", left: `${fx1 + 75 * s}px`, top: `${fy1 + 10 * s}px`, width: `${right - fx1 - 75 * s}px`,
      height: `${fy2 - fy1 - 20 * s}px`, fontSize: `${f.px}px` });
    if (this.focusLater) {
      this.focusLater = false;
      el.focus();
      try { el.setSelectionRange(el.value.length, el.value.length); } catch (err) { /* egal */ }
    }
  }

  choose(n) {
    if (n < 0 || n >= this.results.length) return;
    this.selected = n;
    const res = this.results[n], app = this.app;
    if (this.pick) return this.pick[1](res[1]);
    if (res[0] === "linie") return openLine(app, res[1], res[2], this);
    const options = app.transfers.options(res[1]);
    if (options.length) app.show(new ChangeScreen(app, `${res[2]}: Womit fährst du los?`, options, () => app.show(this), "Los geht's mit {}!"));
  }

  back() {
    if (this.pick && this.pick[2]) return this.pick[2]();
    this.app.show(new HomeScreen(this.app, this.pick ? HomeScreen.ROUTE : HomeScreen.SEARCH));
  }

  /** Vom Eingabefeld kommen nur die Steuertasten hierher; die Buchstaben tippt der Browser selbst ins Feld. */
  key(k, char) {
    const n = this.results.length;
    if (k === "Escape") return this.back();
    if (k === "Down") this.selected = n ? Math.min(n - 1, this.selected + 1) : 0;
    else if (k === "Up") this.selected = Math.max(0, this.selected - 1);
    else if (k === "Next") this.selected = n ? Math.min(n - 1, this.selected + 6) : 0;
    else if (k === "Prior") this.selected = Math.max(0, this.selected - 6);
    else if (k === "Return") return this.choose(this.selected);
    else if (k === "BackSpace" || char) {
      // Taste kam nicht aus dem Feld (z. B. nach einem Klick in die Liste): selbst eintragen
      const el = searchInput(this.app);
      el.value = k === "BackSpace" ? el.value.slice(0, -1) : el.value + char;
      this.setQuery(el.value, false);
      el.focus();
    } else return;
    this.follow = true;
    this.app.redraw();
  }

  wheel(delta) {
    this.scroll -= delta;
    this.app.redraw();
  }

  drag(dy) {
    this.scroll -= dy;
    this.app.redraw();
  }

  motion(x, y) {
    for (const [n, x1, y1, x2, y2] of this.rows) {
      if (x1 <= x && x <= x2 && y1 <= y && y <= y2 && n !== this.selected) {
        this.selected = n;
        this.app.redraw();
      }
    }
  }
}

// --------------------------------------------------------------------------
// „Fahrt nach …“: Route zu einem Zielbahnhof planen und abfahren
// --------------------------------------------------------------------------

const ROUTE_KINDS = ["sbahn", "ubahn", "regio", "ice", "tram", "bus", "bbus", "faehre"];
const ROUTE_COLOR = "#D9822B";
const CHANGE_MIN = 5;          // Aufschlag je Einstieg (Umsteigen und Warten), damit nicht unnötig oft umgestiegen wird
const WALK_M_PER_MIN = 70;     // Gehtempo für Fußwege zwischen nahen Haltestellen
const WALK_MAX_M = 400;        // so weit wird höchstens zu Fuß gegangen (wie beim Umsteigen: 200 m, gleicher Name 400 m)
const NIGHT_LINE = /^N\d/;     // Nachtbusse fahren nur nachts – nicht einplanen

/** Kleiner Binär-Heap für den Dijkstra: Einträge [Kosten, Knoten]. */
class MinHeap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(item) {
    const a = this.a;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

/** Schnellste Verbindung zwischen zwei Haltestellen über alle Linien (Dijkstra). Knoten: Haltestelle (mit dem
 *  Fahrzeug bzw. zu Fuß angekommen) und „im Fahrzeug an Station i einer Linie“. Einsteigen kostet CHANGE_MIN,
 *  Fahren die Fahrzeit laut Fahrplan, ein Fußweg 1 Minute plus Gehzeit; zweimal hintereinander zu Fuß geht nicht. */
class Router {
  constructor(data, kinds) {
    this.data = data;
    this.coords = data.coords || {};
    this.kinds = kinds.join(",");
    this.served = new Map();             // Haltestelle -> [[Verkehrsmittel, Nr., Richtung, i]]
    const keys = new Set();
    for (const kind of kinds) {
      (data.lines[kind] || []).forEach((line, li) => {
        if (NIGHT_LINE.test(line.name) || notRunning(line)) return;   // Nachtbusse fahren nur nachts, U11 noch nicht, S45 und S6 nicht mehr
        line.directions.forEach((stops, d) => {
          stops.forEach((key, i) => {
            keys.add(key);
            if (i < stops.length - 1) {
              if (!this.served.has(key)) this.served.set(key, []);
              this.served.get(key).push([kind, li, d, i]);
            }
          });
        });
      });
    }
    this.grid = new Map();
    for (const key of keys) {
      const p = this.coords[key];
      if (!p) continue;
      const g = `${Math.floor(p[0] / 0.004)},${Math.floor(p[1] / 0.006)}`;
      if (!this.grid.has(g)) this.grid.set(g, []);
      this.grid.get(g).push(key);
    }
    this.nearCache = new Map();
  }

  /** Haltestellen zu Fuß erreichbar: bis 200 m, gleichnamige bis 400 m. [[Schlüssel, Meter]] */
  near(key) {
    if (!this.nearCache.has(key)) {
      const out = [], p = this.coords[key];
      if (p) {
        const name = baseName(this.data.stations[key]);
        const gx = Math.floor(p[0] / 0.004), gy = Math.floor(p[1] / 0.006);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (const other of this.grid.get(`${gx + dx},${gy + dy}`) || []) {
              if (other === key) continue;
              const d = distanceM(p, this.coords[other]);
              if (d <= NEAR_M || (d <= WALK_MAX_M && baseName(this.data.stations[other]) === name)) out.push([other, d]);
            }
          }
        }
      }
      this.nearCache.set(key, out);
    }
    return this.nearCache.get(key);
  }

  segTime(kind, li, d, i) {
    const times = this.data.lines[kind][li].times || [];
    const t = times[d] && i < times[d].length ? times[d][i] : null;
    if (t === null || t === undefined) return { ice: 30, regio: 6 }[kind] || 2;
    return Math.max(0.5, t);                                  // „< 1 Min.“ zählt als halbe Minute
  }

  /** [Schritte {typ: "fahrt"|"fuss", …}, Gesamtdauer in Minuten] – oder [null, 0]. changeMin: Aufschlag je Einstieg
   *  bei der Suche (groß = möglichst wenig umsteigen); skip: Verkehrsmittel, die nicht benutzt werden. Die
   *  Gesamtdauer rechnet immer mit CHANGE_MIN. */
  plan(start, goal, changeMin = CHANGE_MIN, skip = []) {
    const targets = new Set([goal, ...this.near(goal).map(n => n[0])]);
    const id = n => n.join("|");
    const dist = new Map(), prev = new Map();
    const heap = new MinHeap();
    const startNode = ["S", start];
    dist.set(id(startNode), 0);
    heap.push([0, startNode]);
    let found = null;
    while (heap.size) {
      const [cost, node] = heap.pop();
      if (cost > (dist.get(id(node)) ?? Infinity)) continue;
      const edges = [];
      if (node[0] === "S" || node[0] === "W") {
        const key = node[1];
        if (targets.has(key)) { found = node; break; }
        if (node[0] === "S") for (const [other, m] of this.near(key)) edges.push([["W", other], 1 + m / WALK_M_PER_MIN, ["fuss", m]]);
        for (const sv of this.served.get(key) || []) if (!skip.includes(sv[0])) edges.push([["L", ...sv], changeMin, ["ein"]]);
      } else {
        const [, kind, li, d, i] = node;
        const stops = this.data.lines[kind][li].directions[d];
        if (i + 1 < stops.length) edges.push([["L", kind, li, d, i + 1], this.segTime(kind, li, d, i), ["fahrt"]]);
        edges.push([["S", stops[i]], 0, ["aus"]]);
      }
      for (const [nxt, w, how] of edges) {
        const c = cost + w, k = id(nxt);
        if (c < (dist.get(k) ?? Infinity)) {
          dist.set(k, c);
          prev.set(k, [node, how]);
          heap.push([c, nxt]);
        }
      }
    }
    if (!found) return [null, 0];
    const path = [[found, null]];
    while (prev.has(id(path[path.length - 1][0]))) path.push(prev.get(id(path[path.length - 1][0])));
    path.reverse();                                           // [[Knoten, wie man zum nächsten kam]]
    const steps = [];
    for (let n = 0; n + 1 < path.length; n++) {
      const [node, how] = path[n], nxt = path[n + 1][0];
      if (how[0] === "ein") steps.push({ typ: "fahrt", kind: nxt[1], li: nxt[2], d: nxt[3], von: nxt[4], bis: nxt[4], min: 0 });
      else if (how[0] === "fahrt") {
        const r = steps[steps.length - 1];
        r.bis = nxt[4];
        r.min += this.segTime(nxt[1], nxt[2], nxt[3], nxt[4] - 1);
      } else if (how[0] === "fuss") steps.push({ typ: "fuss", von: node[1], nach: nxt[1], min: 1 + how[1] / WALK_M_PER_MIN, m: how[1] });
    }
    if (found[1] !== goal) {                                  // das letzte Stück zum Ziel zu Fuß
      const m = distanceM(this.coords[found[1]], this.coords[goal]);
      steps.push({ typ: "fuss", von: found[1], nach: goal, min: 1 + m / WALK_M_PER_MIN, m });
    }
    const rides = steps.filter(st => st.typ === "fahrt").length;
    return [steps, steps.reduce((a, st) => a + st.min, 0) + CHANGE_MIN * Math.max(0, rides - 1)];
  }
}

/** Der Planer (einmal aufgebaut; ICE nur, wenn ICE-Umstiege gezeigt werden). */
function routeRouter(app) {
  const kinds = ROUTE_KINDS.filter(k => k !== "ice" || app.showIce());
  if (!app.router || app.router.kinds !== kinds.join(",")) app.router = new Router(app.data, kinds);
  return app.router;
}

function minutesLong(m) {
  m = Math.round(m);
  if (m < 60) return `${m} Min.`;
  return m % 60 ? `${Math.floor(m / 60)} Std. ${m % 60} Min.` : `${Math.floor(m / 60)} Std.`;
}

function spokenKind(kind) {
  return { tram: "Tram ", bus: "Bus ", bbus: "Bus ", faehre: "Fähre " }[kind] || "";
}

/** Eine geplante Fahrt, die gerade abgefahren wird. */
class Journey {
  constructor(app, start, goal, steps, total) {
    Object.assign(this, { app, start, goal, steps, total });
    this.rides = steps.filter(st => st.typ === "fahrt");
    this.leg = 0;
    this.done = false;
    this.planScreen = null;
    this.rideScreen = null;
  }

  line(r) { return this.app.data.lines[r.kind][r.li]; }
  stops(r) { return this.line(r).directions[r.d]; }
  stopName(r, i) { return this.app.data.stations[this.stops(r)[i]]; }

  /** Fußweg nach Teilstrecke k (oder null). */
  walkAfter(k) {
    let n = -1;
    for (const st of this.steps) {
      if (st.typ === "fahrt") n++;
      else if (n === k) return st;
    }
    return null;
  }

  /** ["vorher"|"unterwegs"|"umsteigen"|"ziel"|"daneben", Stationen bis zum Ausstieg]. */
  state(ride) {
    if (!this.rides.length) return ["ziel", 0];
    const r = this.rides[this.leg];
    if (ride.kind !== r.kind || ride.lineIndex !== r.li || ride.direction !== r.d || ride.line !== ride.fullLine) return ["daneben", 0];
    if (ride.index > r.bis || ride.depot) return ["daneben", 0];
    if (ride.index === r.bis) return [this.leg === this.rides.length - 1 ? "ziel" : "umsteigen", 0];
    if (ride.index < r.von) return ["vorher", r.bis - ride.index];
    return ["unterwegs", r.bis - ride.index];
  }

  minutesDone(ride) {
    let done = 0;
    this.rides.slice(0, this.leg).forEach((r, k) => { done += r.min + CHANGE_MIN + ((this.walkAfter(k) || {}).min || 0); });
    const r = this.rides[this.leg];
    if (r && ["unterwegs", "umsteigen", "ziel"].includes(this.state(ride)[0])) {
      const router = routeRouter(this.app), pos = Math.min(ride.pos, r.bis);
      for (let i = r.von; i < r.bis; i++) {
        if (pos >= i + 1) done += router.segTime(r.kind, r.li, r.d, i);
        else if (pos > i) done += router.segTime(r.kind, r.li, r.d, i) * (pos - i);
      }
    }
    return Math.min(done, this.total);
  }

  /** „U7 Richtung Rudow“ für die nächste Teilstrecke. */
  nextText() {
    const r = this.rides[this.leg + 1], stops = this.stops(r);
    return `${spokenKind(r.kind)}${this.line(r).name} Richtung ${this.app.data.stations[stops[stops.length - 1]]}`;
  }

  /** Beim Erreichen einer Station: Hinweise zum Umsteigen und am Ziel. */
  onArrive(ride) {
    const [state, left] = this.state(ride), st = this.app.data.stations;
    if (state === "umsteigen") {
      const walk = this.walkAfter(this.leg);
      const where = walk ? ` Fußweg ${minutesText(Math.round(walk.min))} nach ${st[walk.nach]}.` : "";
      const text = `Hier umsteigen in ${this.nextText()}!${where}`;
      ride.say(text + " Drücke U.", 8);
      this.app.sound.speak(spokenName(text.replace(/!/g, ".")));
    } else if (state === "ziel") {
      this.done = true;
      ride.say(`Ziel erreicht: ${st[this.goal]}! Gut gemacht!`, 8);
      this.app.sound.speak(`Ziel erreicht: ${spokenName(st[this.goal])}. Gut gemacht!`);
    } else if (state === "unterwegs" && left === 1) {
      const r = this.rides[this.leg];
      ride.say(`Nächster Halt: ${this.stopName(r, r.bis)} – ${this.leg === this.rides.length - 1 ? "Ziel" : "Umsteigen"}!`, 4);
    }
  }

  /** An der Umsteigestelle in die nächste Linie. */
  boardNext() {
    const app = this.app;
    this.leg += 1;
    const r = this.rides[this.leg];
    const ride = new RideScreen(app, r.kind, r.li, this.planScreen);
    ride.direction = r.d;
    ride.index = r.von;
    ride.pos = r.von;
    const stops = this.stops(r);
    ride.say(`Umgestiegen in ${this.line(r).name}! Richtung ${app.data.stations[stops[stops.length - 1]]}`, 3);
    this.rideScreen = ride;
    app.sound.stop();
    app.show(ride);
    app.animate();
  }

  /** Losfahren mit der ersten Teilstrecke (bzw. zurück in die laufende Fahrt). */
  startRide() {
    if (this.rideScreen) return this.app.show(this.rideScreen);
    this.leg = -1;
    this.boardNext();
  }
}

/** Symbol für „Fahrt nach …“: Fähnchen am Ziel. */
function drawRouteIcon(c, cx, cy, size, color) {
  const w = Math.max(2, size * 0.08);
  c.line([[cx - size * 0.2, cy + size * 0.42], [cx - size * 0.2, cy - size * 0.42]], { fill: color, width: w });
  c.polygon([[cx - size * 0.2, cy - size * 0.42], [cx + size * 0.32, cy - size * 0.26], [cx - size * 0.2, cy - size * 0.08]], { fill: color });
  c.oval(cx - size * 0.42, cy + size * 0.3, cx + size * 0.02, cy + size * 0.46, { outline: color, width: w });
}

/** Routenleiste: alle Teilstrecken, die aktuelle hervorgehoben, Fortschritt, Restzeit und Hinweis. */
function drawRouteBar(app, c, x1, y1, x2, y2, ride) {
  const jr = app.journey, s = app.s, st = app.data.stations;
  c.roundRect(x1, y1, x2, y2, 14 * s, { fill: "#1B2430", outline: ROUTE_COLOR, width: Math.max(2, 3 * s) });
  const [state, left] = jr.state(ride);
  const done = jr.minutesDone(ride), rest = Math.max(0, jr.total - done);
  // rechts: Knopf je nach Lage
  const bf = app.font(15, "bold");
  let label = null, cb = null;
  if (state === "umsteigen") [label, cb] = [`U  Umsteigen in ${jr.line(jr.rides[jr.leg + 1]).name} ▶`, () => jr.boardNext()];
  else if (state === "daneben") [label, cb] = ["P  Neu planen", () => ride.replan()];
  else if (state === "ziel") [label, cb] = ["✓  Geschafft!", () => app.show(new HomeScreen(app, jr.planScreen ? jr.planScreen.homeButton : HomeScreen.ROUTE))];
  let bx2 = x2 - 8 * s;
  if (label) {
    const bw = bf.measure(label) + 30 * s, bx1 = bx2 - bw;
    c.roundRect(bx1, y1 + 8 * s, bx2, y2 - 8 * s, (y2 - y1 - 16 * s) / 2, { fill: ROUTE_COLOR });
    c.text((bx1 + bx2) / 2, (y1 + y2) / 2, label, bf, "white");
    app.hit(bx1, y1, bx2, y2, cb);
    bx2 = bx1 - 10 * s;
  }
  // links: Ziel und Linienschilder der Teilstrecken
  c.text(x1 + 14 * s, y1 + 14 * s, "FAHRT NACH", app.font(11, "bold"), ROUTE_COLOR, "w");
  const nf = app.font(15, "bold");
  c.text(x1 + 14 * s, y1 + 33 * s, fitText(nf, st[jr.goal], 170 * s), nf, "white", "w");
  let x = x1 + 200 * s;
  const cy = y1 + 22 * s, mini = app.font(12, "bold");
  for (let k = 0; k < jr.rides.length; k++) {
    const r = jr.rides[k], line = jr.line(r);
    const w = Math.max(22 * 1.6 * s, mini.measure(line.name) + 22 * 0.6 * s);
    if (x + w > bx2 - 150 * s) { c.text(x, cy, "…", mini, "#B8C4D0", "w"); break; }
    if (k === jr.leg && !jr.done) c.roundRect(x - 4 * s, cy - 15 * s, x + w + 4 * s, cy + 15 * s, 8 * s, { outline: "#FFE58A", width: Math.max(2, 3 * s) });
    drawBadge(c, x, cy, line.name, k >= jr.leg || jr.done ? line.color : "#5A6A7C", r.kind, 22 * s, mini);
    x += w + 6 * s;
    if (k < jr.rides.length - 1) { c.text(x + 2 * s, cy, "›", mini, "#B8C4D0", "w"); x += 14 * s; }
  }
  // Fortschrittsbalken
  const px1 = x1 + 200 * s;
  let px2 = bx2 - 150 * s;
  if (px2 < x + 10 * s) px2 = Math.max(px1 + 40 * s, bx2 - 10 * s);
  px2 = Math.max(px1 + 40 * s, px2);
  const py = y2 - 13 * s;
  c.roundRect(px1, py - 4 * s, px2, py + 4 * s, 4 * s, { fill: "#3A4A5C" });
  const frac = jr.done ? 1 : jr.total ? done / jr.total : 0;
  if (frac > 0) c.roundRect(px1, py - 4 * s, px1 + Math.max(8 * s, (px2 - px1) * frac), py + 4 * s, 4 * s, { fill: ROUTE_COLOR });
  // Hinweis
  const r = jr.rides[jr.leg];
  let hint;
  if (state === "ziel") hint = "Ziel erreicht!";
  else if (state === "umsteigen") hint = "Hier umsteigen!";
  else if (state === "daneben") hint = "Nicht auf deiner Route";
  else if (state === "vorher") hint = `Fahre bis ${jr.stopName(r, r.von)}`;
  else hint = `${jr.leg === jr.rides.length - 1 ? "Ziel" : "Umsteigen"} in ${left} Station${left !== 1 ? "en" : ""}`;
  c.text(bx2, y1 + 15 * s, hint, app.font(13, "bold"), "#FFE58A", "e");
  c.text(bx2, y1 + 32 * s, `noch ca. ${minutesLong(rest)}`, app.font(12), "#B8C4D0", "e");
}

// Routen zur Auswahl: Name, Aufschlag je Einstieg bei der Suche, Verkehrsmittel, die nicht benutzt werden
const ROUTE_OPTIONS = [["Schnellste", CHANGE_MIN, []], ["Wenig umsteigen", 25, []], ["Ohne RE und ICE", CHANGE_MIN, ["regio", "ice"]]];

/** Übersicht der geplanten Fahrt: mehrere Routen zur Auswahl, Teilstrecken, Umstiege, Gesamtdauer. */
class RoutePlanScreen extends Screen {
  constructor(app, start, goal, homeButton = HomeScreen.ROUTE) {
    super(app);
    this.start = start;
    this.goal = goal;
    this.homeButton = homeButton;    // von welchem Knopf im Hauptmenü die Fahrt kommt („Fahrt nach …“ oder „Nach Hause von …“)
    this.scroll = 0;
    this.maxScroll = 0;
    this.journey = null;
    // Routen nach den verschiedenen Kriterien; kommt dieselbe Route mehrmals heraus, steht sie nur einmal da
    this.options = [];                                     // {names, steps, total, sig}
    if (start !== goal) {
      const router = routeRouter(app);
      for (const [name, changeMin, skip] of ROUTE_OPTIONS) {
        const [steps, total] = router.plan(start, goal, changeMin, skip);
        if (!steps) continue;
        const sig = steps.filter(r => r.typ === "fahrt").map(r => [r.kind, r.li, r.d, r.von, r.bis].join(",")).join("|");
        const same = this.options.find(o => o.sig === sig);
        if (same) same.names.push(name);
        else this.options.push({ names: [name], steps, total, sig });
      }
    }
    this.choice = 0;
    this.select(0);
  }

  /** Route n aus der Auswahl übernehmen (eine schon laufende Fahrt bleibt, bis man neu losfährt). */
  select(n) {
    const o = this.options[n];
    if (o) { this.choice = n; this.steps = o.steps; this.total = o.total; } else { this.steps = []; this.total = 0; }
    this.scroll = 0;
    const cur = this.journey;
    if (cur && this.app.journey === cur && cur.steps === this.steps) return;
    this.journey = this.steps.length ? new Journey(this.app, this.start, this.goal, this.steps, this.total) : null;
    if (this.journey) this.journey.planScreen = this;
  }

  choose(n) {
    this.select(n);
    this.app.redraw();
  }

  active() { return this.journey !== null && this.app.journey === this.journey; }

  draw(c, w, h) {
    const app = this.app, s = app.s, st = app.data.stations;
    const hh0 = HEADER_H * s, x1 = 30 * s, x2 = w - 30 * s;
    // Zusammenfassung
    const y = hh0 + 20 * s;
    c.roundRect(x1, y, x2, y + 150 * s, 22 * s, { fill: CARD, outline: ROUTE_COLOR, width: 3 * s });
    const lf = app.font(15, "bold"), bf = app.font(24, "bold");
    c.text(x1 + 24 * s, y + 26 * s, "VON", lf, MUTED, "w");
    c.text(x1 + 80 * s, y + 26 * s, fitText(bf, st[this.start], (x2 - x1) * 0.5), bf, TEXT, "w");
    c.text(x1 + 24 * s, y + 64 * s, "NACH", lf, MUTED, "w");
    c.text(x1 + 80 * s, y + 64 * s, fitText(bf, st[this.goal], (x2 - x1) * 0.5), bf, TEXT, "w");
    let summary, sub = "";
    if (this.journey) {
      const changes = this.journey.rides.length - 1;
      summary = `ca. ${minutesLong(this.total)}`;
      sub = changes === 0 ? "ohne Umsteigen" : `${changes}× umsteigen`;
    } else summary = this.start === this.goal ? "Du bist schon da!" : "Keine Verbindung gefunden";
    const sf30 = app.font(30, "bold");
    c.text(x1 + 24 * s, y + 112 * s, summary, sf30, ROUTE_COLOR, "w");
    c.text(x1 + 30 * s + sf30.measure(summary), y + 116 * s, "  " + sub, app.font(20), TEXT, "w");
    // Knöpfe rechts
    let bx = x2 - 24 * s;
    if (this.journey) {
      const label = this.active() ? "▶  Weiterfahren" : "▶  Los geht's!", mf = app.font(22, "bold");
      const bw = Math.max(mf.measure(label) + 40 * s, 220 * s), bh = 70 * s, by = y + 40 * s;
      c.roundRect(bx - bw, by, bx, by + bh, 35 * s, { fill: ROUTE_COLOR });
      c.text(bx - bw / 2, by + bh / 2, label, mf, "white");
      app.hit(bx - bw, by, bx, by + bh, () => this.go());
      bx -= bw + 20 * s;
    }
    const f = app.font(18, "bold");
    [["Ziel ändern", () => this.changeGoal()], ["Start ändern", () => this.changeStart()]].forEach(([label, cb], k) => {
      const bw = f.measure(label) + 40 * s, bh = 44 * s, by = y + 20 * s + k * 58 * s;
      c.roundRect(bx - bw, by, bx, by + bh, 22 * s, { fill: "white", outline: ROUTE_COLOR, width: 2 * s });
      c.text(bx - bw / 2, by + bh / 2, label, f, ROUTE_COLOR);
      app.hit(bx - bw, by, bx, by + bh, cb);
    });
    // Routen zur Auswahl
    let oy = y + 166 * s;
    if (this.options.length > 1) {
      const gap = 16 * s, n = this.options.length, ow = (x2 - x1 - gap * (n - 1)) / n, mini = app.font(12, "bold");
      this.options.forEach((o, k) => {
        const ox = x1 + k * (ow + gap), sel = k === this.choice;
        c.roundRect(ox, oy, ox + ow, oy + 96 * s, 18 * s, { fill: sel ? HIGHLIGHT : CARD, outline: sel ? ROUTE_COLOR : "#EEE6D2", width: (sel ? 5 : 2) * s });
        const f16 = app.font(16, "bold"), f17 = app.font(17, "bold");
        c.text(ox + 16 * s, oy + 20 * s, fitText(f16, `${k + 1}  ` + o.names.join(" · "), ow - 30 * s), f16, ROUTE_COLOR, "w");
        const rides = o.steps.filter(r => r.typ === "fahrt"), ch = rides.length - 1;
        c.text(ox + 16 * s, oy + 46 * s, fitText(f17, `ca. ${minutesLong(o.total)} · ` + (ch === 0 ? "ohne Umsteigen" : `${ch}× umsteigen`), ow - 30 * s), f17, TEXT, "w");
        let bx2 = ox + 16 * s;
        for (const r of rides) {
          const line = app.data.lines[r.kind][r.li], bw2 = Math.max(22 * 1.6 * s, mini.measure(line.name) + 22 * 0.6 * s);
          if (bx2 + bw2 > ox + ow - 30 * s) { c.text(bx2, oy + 76 * s, "…", mini, MUTED, "w"); break; }
          drawBadge(c, bx2, oy + 76 * s, line.name, line.color, r.kind, 22 * s, mini);
          bx2 += bw2 + 5 * s;
        }
        app.hit(ox, oy, ox + ow, oy + 96 * s, () => this.choose(k));
      });
      oy += 110 * s;
    }
    // Teilstrecken
    const top = oy + 4 * s;
    let rowY = top - this.scroll;
    const tf = app.font(21, "bold"), sf = app.font(16), badgeFont = app.font(24, "bold");
    const jr = this.journey, items = [];
    this.steps.forEach((step, k) => {
      items.push(step);
      const nxt = this.steps[k + 1];
      if (step.typ === "fahrt" && nxt && nxt.typ === "fahrt") items.push({ typ: "um" });
    });
    let contentH = 0;
    for (const it of items) {
      const hgt = (it.typ === "fahrt" ? 86 : 44) * s;
      if (rowY >= top - 1 && rowY < h) {                    // nur unterhalb der Auswahl zeichnen
        if (it.typ === "fahrt") {
          const line = app.data.lines[it.kind][it.li], stops = line.directions[it.d];
          const k = jr ? jr.rides.indexOf(it) : 0;
          const cur = this.active() && k === jr.leg && !jr.done, past = this.active() && (k < jr.leg || jr.done);
          c.roundRect(x1, rowY, x2, rowY + hgt - 10 * s, 18 * s, { fill: cur ? HIGHLIGHT : CARD, outline: cur ? ROUTE_COLOR : "#EEE6D2", width: (cur ? 4 : 2) * s });
          const cy = rowY + (hgt - 10 * s) / 2;
          drawModeSign(c, app, it.kind, x1 + 40 * s, cy, 44 * s);
          const bw = drawBadge(c, x1 + 78 * s, cy, line.name, past ? "#B8B2A6" : line.color, it.kind, 46 * s, badgeFont);
          const tx = x1 + 78 * s + bw + 20 * s, n = it.bis - it.von;
          c.text(tx, cy - 14 * s, fitText(tf, `${st[stops[it.von]]}  →  ${st[stops[it.bis]]}`, x2 - tx - 170 * s), tf, past ? MUTED : TEXT, "w");
          c.text(tx, cy + 16 * s, fitText(sf, `Richtung ${st[stops[stops.length - 1]]} · ${n} Station${n !== 1 ? "en" : ""}`, x2 - tx - 170 * s), sf, MUTED, "w");
          c.text(x2 - 24 * s, cy, (past ? "✓ " : "") + minutesLong(it.min), app.font(20, "bold"), past ? MUTED : TEXT, "e");
        } else if (it.typ === "fuss") {
          c.text(x1 + 40 * s, rowY + 17 * s, `Zu Fuß ${Math.round(it.m)} m nach ${st[it.nach]} · ca. ${minutesText(Math.round(it.min))}`, sf, TEXT, "w");
        } else c.text(x1 + 40 * s, rowY + 17 * s, "⇄  Umsteigen (ca. 5 Min.)", sf, MUTED, "w");
      }
      rowY += hgt;
      contentH += hgt;
    }
    this.maxScroll = Math.max(0, contentH - (h - top) + 20 * s);
    // Kopf zuletzt
    c.rect(0, hh0, w, y - 2 * s, BG);
    const homeward = this.homeward();
    const [hh, left] = header(app, c, w, homeward ? HOMEWARD_COLOR : ROUTE_COLOR, () => this.back());
    if (homeward) drawHouse(c, left + 55 * s, hh / 2, 46 * s, "white");
    else drawRouteIcon(c, left + 55 * s, hh / 2, 50 * s, "white");
    const tf30 = app.font(30, "bold");
    const title = homeward ? "Nach Hause von " + st[this.start] : "Fahrt nach " + st[this.goal];
    c.text(left + 100 * s, hh / 2, fitText(tf30, title, w - left - 130 * s), tf30, "white", "w");
  }

  /** Fahrt zum Startbahnhof über „Nach Hause von …“? */
  homeward() {
    return this.homeButton === HomeScreen.HOMEWARD && this.goal === this.app.homeStation();
  }

  go() {
    if (!this.journey) return;
    if (!this.active()) this.app.journey = this.journey;
    this.journey.startRide();
  }

  changeGoal() {
    this.app.show(new SearchScreen(this.app, "", ["ziel", key => this.app.show(new RoutePlanScreen(this.app, this.start, key, this.homeButton)), () => this.app.show(this)]));
  }

  changeStart() {
    this.app.show(new SearchScreen(this.app, "", ["start", key => this.app.show(new RoutePlanScreen(this.app, key, this.goal, this.homeButton)), () => this.app.show(this)]));
  }

  back() {
    this.app.sound.stop();
    this.app.show(new HomeScreen(this.app, this.homeButton));
  }

  key(k, char) {
    if (KEYS_BACK.has(k)) this.back();
    else if (k === "Return" || k === "space") this.go();
    else if ((k === "Left" || k === "Right") && this.options.length) this.choose((this.choice + (k === "Right" ? 1 : this.options.length - 1)) % this.options.length);
    else if (char && "123".slice(0, this.options.length).includes(char)) this.choose(+char - 1);
    else if (char === "z" || char === "Z") this.changeGoal();
    else if (char === "s" || char === "S") this.changeStart();
    else if (k === "Down") this.wheel(-60 * this.app.s);
    else if (k === "Up") this.wheel(60 * this.app.s);
  }

  wheel(delta) {
    this.scroll = Math.max(0, Math.min(this.maxScroll, this.scroll - delta));
    this.app.redraw();
  }

  drag(dy) { this.wheel(dy); }
}

// --------------------------------------------------------------------------
// Türen auf (Taste Ö): Blick in den Innenraum, Fahrgäste steigen ein und aus
// --------------------------------------------------------------------------

const DOOR_KEYS = new Set(["ö", "Ö", "o", "O"]);
const ROT_T = 0.8;             // Sekunden für das Umdrehen in den Innenraum
const DOOR_T = 0.7;            // Sekunden zum Öffnen bzw. Schließen der Türen
const DOORS_X = [0.22, 0.70];  // Türmitten (Anteil der Breite)
const DOOR_W = 0.16;
// Plätze im Innenraum: Sitzplätze und zwei Stehplätze an den Haltestangen
const SLOTS = [[0.05, "sit"], [0.38, "sit"], [0.46, "sit"], [0.54, "sit"], [0.86, "sit"], [0.94, "sit"],
  [0.33, "stand"], [0.59, "stand"]];
const IN_Y = 0.95, OUT_Y = 0.80, OUT_S = 0.72;   // Fußhöhe drinnen/draußen, Größe draußen (weiter weg)
const SKIN = ["#F2C9A8", "#E0AC85", "#C68B5E", "#8D5A3B", "#F5D6BC"];
const HAIR = ["#2B1E16", "#5A3A22", "#C9A15A", "#8C8C8C", "#B5442A", "#111111"];
const SHIRT = ["#E8483B", "#3D8BD4", "#F2B233", "#2F9E5B", "#8E6BBF", "#F07FA8", "#FFFFFF", "#2BA59B", "#F28C28"];
const PANTS = ["#2F3E5C", "#3A3A3A", "#6B5A4A", "#4F6D8A", "#7A4E8C"];
const INTERIOR = {   // Wand, Sitze, Haltestangen, Türflügel
  sbahn: ["#ECE7DC", "#B5121B", "#F2B233", "#C9CED6"],
  ubahn: ["#EFEAE0", "#2F5597", "#F7D117", "#F7D117"],
  tram: ["#F2EEE6", "#C9302C", "#F7D117", "#D5D9DE"],
  bus: ["#EEEEEE", "#2F4E8C", "#F7D117", "#D5D9DE"],
  bbus: ["#EEEEEE", "#8C1C2C", "#C9CED6", "#D5D9DE"],
  regio: ["#ECECEC", "#2F5A9E", "#A8AEB5", "#D7001D"],
  ice: ["#F4F4F4", "#59636F", "#A8AEB5", "#D5D9DE"],
  faehre: ["#EFE9DC", "#1F6FA8", "#B8BEC6", "#F7D117"],
};

/** Zufallszahlen, die bei gleichem Startwert immer gleich ausfallen. */
function seededRandom(seed) {
  let h = 1779033703;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 3432918353), h = (h << 13) | (h >>> 19);
  let a = h >>> 0;
  const random = () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    random,
    choice: arr => arr[Math.floor(random() * arr.length)],
    randint: (lo, hi) => lo + Math.floor(random() * (hi - lo + 1)),
    uniform: (lo, hi) => lo + (hi - lo) * random(),
    shuffle: arr => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; },
  };
}

function randomLook(rng) {
  return { skin: rng.choice(SKIN), hair: rng.choice(HAIR), shirt: rng.choice(SHIRT), pants: rng.choice(PANTS),
    size: rng.choice([0.68, 0.74, 0.95, 1.0, 1.0, 1.05]), hat: rng.random() < 0.2 };
}

/** Mensch von vorn; yf = Füße (beim Sitzen: Sitzfläche), u = Größe eines Erwachsenen in Pixeln. */
function drawPerson(c, x, yf, u, look, pose = "stand", phase = 0) {
  u *= look.size;
  const lw = Math.max(1, u * 0.075);
  let hip, top;
  if (pose === "sit") {
    hip = yf;
    for (const dx of [-0.06, 0.06]) {
      c.line([[x + dx * u, hip], [x + dx * u, hip + 0.24 * u]], { fill: look.pants, width: lw, cap: "round" });
      c.oval(x + dx * u - 0.05 * u, hip + 0.22 * u, x + dx * u + 0.05 * u, hip + 0.27 * u, { fill: "#2B2B2B" });
    }
  } else {
    hip = yf - 0.44 * u;
    const swing = pose === "walk" ? Math.sin(phase) * 0.07 * u : 0;
    for (const [dx, sw] of [[-0.06, swing], [0.06, -swing]]) {
      c.line([[x + dx * u, hip], [x + dx * u + sw, yf - 0.03 * u]], { fill: look.pants, width: lw, cap: "round" });
      c.oval(x + dx * u + sw - 0.05 * u, yf - 0.05 * u, x + dx * u + sw + 0.05 * u, yf, { fill: "#2B2B2B" });
    }
  }
  top = hip - 0.36 * u;
  const arm = pose === "walk" ? Math.sin(phase) * 0.06 * u : 0;
  for (const [dx, sw] of [[-0.15, -arm], [0.15, arm]]) {
    c.line([[x + dx * u, top + 0.06 * u], [x + dx * u * 1.1 + sw, top + 0.32 * u]], { fill: look.shirt, width: lw, cap: "round" });
  }
  c.roundRect(x - 0.14 * u, top, x + 0.14 * u, hip + 0.03 * u, 0.06 * u, { fill: look.shirt });
  const hy = top - 0.11 * u;
  c.oval(x - 0.1 * u, hy - 0.11 * u, x + 0.1 * u, hy + 0.11 * u, { fill: look.skin });
  if (look.hat) {
    c.rect(x - 0.12 * u, hy - 0.08 * u, x + 0.12 * u, hy - 0.04 * u, look.pants);
    c.oval(x - 0.09 * u, hy - 0.17 * u, x + 0.09 * u, hy - 0.04 * u, { fill: look.pants });
  } else {
    c.oval(x - 0.105 * u, hy - 0.125 * u, x + 0.105 * u, hy - 0.01 * u, { fill: look.hair });
  }
  c.oval(x - 0.045 * u, hy - 0.01 * u, x - 0.02 * u, hy + 0.015 * u, { fill: "#2B2B2B" });
  c.oval(x + 0.02 * u, hy - 0.01 * u, x + 0.045 * u, hy + 0.015 * u, { fill: "#2B2B2B" });
}

/** Weg aus Abschnitten [Dauer, von, nach, Haltung]: [x, y, Größe, Haltung] zur Zeit t – oder null. */
function follow(segments, t) {
  for (const [dur, a, b, pose] of segments) {
    if (t < dur || dur === Infinity) {
      const f = dur === 0 || dur === Infinity ? 0 : Math.max(0, t / dur);
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, pose];
    }
    t -= dur;
  }
  return null;
}

/** Türen eines Fahrzeugs an einer Station: umdrehen, Türen auf, Leute steigen ein und aus. */
class Doors {
  constructor(ride) {
    this.ride = ride;
    this.t0 = now();
    this.closingAt = null;
    const key = ride.stops[ride.index];
    const rng = seededRandom(`${key}-${ride.line.name}-${ride.doorCount}`);
    ride.doorCount += 1;
    const last = ride.index === ride.stops.length - 1 && !ride.ring;
    const busy = Math.min(3, Math.floor(ride.transferOptions().length / 3));
    // wer aussteigt (an der Endstation alle), wer bleibt
    const leaving = ride.riders.filter(() => last || rng.random() < 0.4);
    this.stay = ride.riders.filter(r => !leaving.includes(r));
    const taken = new Set(this.stay.map(r => r.slot));
    const free = rng.shuffle(SLOTS.map((_, i) => i).filter(i => !taken.has(i)));
    const nIn = last ? 0 : Math.min(free.length, rng.randint(1, 3) + busy);
    const entering = free.slice(0, nIn).map(slot => ({ look: randomLook(rng), slot }));
    const start = ROT_T + DOOR_T;
    this.movers = leaving.map((r, k) => this.path(r, "out", start + 0.7 * k, rng))
      .concat(entering.map((r, k) => this.path(r, "in", start + 0.6 + 0.8 * k, rng)));
    this.doneAt = Math.max(start, ...this.movers.map(m => m.segs.reduce((sum, sg) => sum + (sg[0] === Infinity ? 0 : sg[0]), 0)));
    ride.riders = this.stay.concat(entering);
    // Leute, die auf dem Bahnsteig warten und nicht einsteigen
    this.crowd = Array.from({ length: rng.randint(1, 3) }, () => [rng.uniform(0.02, 0.98), randomLook(rng)]);
  }

  path(rider, way, start, rng) {
    const [sx, pose] = SLOTS[rider.slot];
    const dx = DOORS_X.reduce((best, d) => (Math.abs(d - sx) < Math.abs(best - sx) ? d : best));
    const side = rng.choice([-1, 1]);
    const outside = [dx + side * 0.09, OUT_Y, OUT_S], doorOut = [dx, OUT_Y, OUT_S], doorIn = [dx, IN_Y, 1], seat = [sx, IN_Y, 1];
    const walkIn = 0.3 + Math.abs(sx - dx) * 2.5;
    let segs;
    if (way === "in") {
      segs = [[start, outside, outside, "stand"], [0.6, outside, doorOut, "walk"], [0.5, doorOut, doorIn, "walk"],
        [walkIn, doorIn, seat, "walk"], [Infinity, seat, seat, pose]];
    } else {
      const away = [dx + side * 0.3, OUT_Y, OUT_S];
      segs = [[start, seat, seat, pose], [walkIn, seat, doorIn, "walk"], [0.5, doorIn, doorOut, "walk"], [1.2, doorOut, away, "walk"]];
    }
    return { look: rider.look, segs, way, seed: rng.random() * 6 };
  }

  get t() { return now() - this.t0; }

  /** 0 = Ansicht von vorher, 1 = Innenraum. */
  rotation() {
    if (this.closingAt !== null) return 1 - smooth((this.t - this.closingAt - DOOR_T) / ROT_T);
    return smooth(this.t / ROT_T);
  }

  /** 0 = Türen zu, 1 = ganz offen. */
  opening() {
    if (this.closingAt !== null) return 1 - Math.min(1, (this.t - this.closingAt) / DOOR_T);
    return Math.min(1, Math.max(0, (this.t - ROT_T) / DOOR_T));
  }

  busy() { return this.closingAt === null && this.t < this.doneAt; }
  finished() { return this.closingAt !== null && this.t >= this.closingAt + DOOR_T + ROT_T; }
  close() { this.closingAt = this.t; }
  animating() { return this.closingAt !== null || this.t < this.doneAt + 0.2; }

  draw(c, w, h) {
    const app = this.ride.app, p = this.rotation(), ctx = c.ctx;
    if (p < 1) {
      // Umdrehen: die bisherige Ansicht schiebt sich zur Seite, der Innenraum kommt nach
      ctx.save(); ctx.translate(-p * w, 0); this.ride.drawView(c, w, h); ctx.restore();
      ctx.save(); ctx.translate((1 - p) * w, 0); this.drawInside(c, w, h); ctx.restore();
      app.hits = [];
    } else {
      this.drawInside(c, w, h);
    }
  }

  drawInside(c, w, h) {
    const ride = this.ride, app = ride.app, s = app.s, kind = ride.kind;
    const name = app.data.stations[ride.stops[ride.index]];
    const topH = 112 * s, bottomH = 120 * s;
    const x1 = 0, y1 = topH, x2 = w, y2 = h - bottomH, W = x2 - x1, H = y2 - y1;
    const X = f => x1 + f * W, Y = f => y1 + f * H;
    const [wall, seatCol, pole, leaf] = INTERIOR[kind] || INTERIOR.sbahn;
    const t = this.t;

    this.drawOutside(c, x1, y1, x2, y2, name);
    const u = 0.55 * H;
    // Leute draußen (nur durch Fenster und Türen zu sehen)
    for (const [fx, look] of this.crowd) drawPerson(c, X(fx), Y(OUT_Y), u * OUT_S, look);
    const peopleIn = [];
    for (const m of this.movers) {
      const pos = follow(m.segs, t);
      if (!pos) continue;
      const [fx, fy, sc, pose] = pos;
      if (sc < 0.86) drawPerson(c, X(fx), Y(fy), u * sc, m.look, pose, t * 9 + m.seed);
      else peopleIn.push([fx, fy, sc, pose, m.look, m.seed]);
    }

    // Wand mit Fenstern und Türöffnungen
    const winTop = 0.16, winBot = 0.48, doorTop = 0.14;
    const doors = DOORS_X.map(d => [X(d - DOOR_W / 2), X(d + DOOR_W / 2)]);
    c.rect(x1, y1, x2, Y(winTop), wall);
    const cols = [x1].concat(...doors, [x2]);
    for (let i = 0; i < cols.length; i += 2) {                     // Wandstücke zwischen den Türen
      const a = cols[i], b = cols[i + 1];
      c.rect(a, Y(winBot), b, Y(0.82), wall);
      const n = a > x1 && b < x2 ? 1 : Math.max(1, Math.round((b - a) / (0.13 * W)));
      for (let k = 0; k <= n; k++) {                               // Fensterpfosten
        const px = a + (b - a) * k / n;
        c.rect(px - 0.008 * W, Y(winTop), px + 0.008 * W, Y(winBot), wall);
      }
      c.rect(a, Y(winTop) - 2 * s, b, Y(winTop) + 3 * s, darker(wall, 0.85));
    }
    const o = this.opening();
    for (const [a, b] of doors) {                                  // Türrahmen
      c.rect(a - 0.012 * W, Y(doorTop) - 0.012 * W, b + 0.012 * W, Y(doorTop), "#5F6670");
      c.rect(a - 0.012 * W, Y(doorTop), a, Y(0.82), "#5F6670");
      c.rect(b, Y(doorTop), b + 0.012 * W, Y(0.82), "#5F6670");
      // Türflügel gleiten zur Seite
      const half = (b - a) / 2;
      for (const [lx1, lx2] of [[a - o * half * 0.95, a + half - o * half * 0.95], [a + half + o * half * 0.95, b + o * half * 0.95]]) {
        c.polygon([[lx1, Y(doorTop)], [lx2, Y(doorTop)], [lx2, Y(0.82)], [lx1, Y(0.82)]], { fill: leaf, outline: darker(leaf, 0.7), width: Math.max(1, 2 * s) });
        c.polygon([[lx1 + half * 0.18, Y(doorTop + 0.05)], [lx2 - half * 0.18, Y(doorTop + 0.05)], [lx2 - half * 0.18, Y(0.5)], [lx1 + half * 0.18, Y(0.5)]],
          { fill: "#BFD9EE", outline: darker(leaf, 0.7) });
      }
      // Lampe über der Tür: blinkt beim Öffnen und Schließen
      const lamp = o > 0 && o < 1 && Math.floor(t * 6) % 2 === 0 ? "#FF9A1F" : "#7A5A2A";
      const cx = (a + b) / 2;
      c.oval(cx - 7 * s, Y(doorTop) - 0.012 * W - 14 * s, cx + 7 * s, Y(doorTop) - 0.012 * W, { fill: lamp });
    }
    // Decke: Haltestange und Griffe, Werbeflächen
    c.line([[x1, Y(0.09)], [x2, Y(0.09)]], { fill: pole, width: Math.max(2, 5 * s) });
    for (let k = 0; k < 14; k++) {
      const gx = X((k + 0.5) / 14);
      c.line([[gx, Y(0.09)], [gx, Y(0.13)]], { fill: "#6B7079", width: Math.max(1, 2 * s) });
      c.oval(gx - 6 * s, Y(0.13), gx + 6 * s, Y(0.13) + 12 * s, { outline: "#6B7079", width: Math.max(1, 2 * s) });
    }
    for (const fx of [0.04, 0.36, 0.84]) {
      c.polygon([[X(fx), Y(0.015)], [X(fx + 0.12), Y(0.015)], [X(fx + 0.12), Y(0.065)], [X(fx), Y(0.065)]], { fill: "#FFFFFF", outline: darker(wall, 0.8) });
      c.rect(X(fx + 0.01), Y(0.025), X(fx + 0.05), Y(0.055), MODE[kind][2]);
    }
    // Boden
    c.rect(x1, Y(0.82), x2, y2, "#5C5F66");
    for (let k = 1; k < 4; k++) c.line([[x1, Y(0.82 + k * 0.045)], [x2, Y(0.82 + k * 0.045)]], { fill: "#52555C", width: Math.max(1, s) });
    // Sitze
    for (const [fx, pose] of SLOTS) {
      if (pose !== "sit") continue;
      c.roundRect(X(fx - 0.035), Y(0.5), X(fx + 0.035), Y(0.72), 8 * s, { fill: seatCol, outline: darker(seatCol, 0.7) });
      for (let k = 0; k < 3; k++) {                                // Muster im Sitzbezug
        const mx = X(fx - 0.02 + k * 0.02);
        c.oval(mx - 2 * s, Y(0.58) - 2 * s, mx + 2 * s, Y(0.58) + 2 * s, { fill: tint(seatCol, 0.5) });
      }
      c.roundRect(X(fx - 0.04), Y(0.7), X(fx + 0.04), Y(0.75), 6 * s, { fill: darker(seatCol, 0.85) });
    }
    // Haltestangen neben den Türen
    for (const [a, b] of doors) {
      for (const px of [a - 0.03 * W, b + 0.03 * W]) c.line([[px, Y(0.09)], [px, y2]], { fill: pole, width: Math.max(3, 7 * s) });
    }
    // Fahrgäste drinnen: sitzend, stehend, gehend
    for (const r of this.stay) {
      const [fx, pose] = SLOTS[r.slot];
      drawPerson(c, X(fx), pose === "sit" ? Y(0.71) : Y(IN_Y), u, r.look, pose);
    }
    peopleIn.sort((p, q) => p[1] - q[1]);
    for (const [fx, fy, sc, pose, look, seed] of peopleIn) {
      drawPerson(c, X(fx), pose === "sit" ? Y(0.71) : Y(fy), u * sc, look, pose, t * 9 + seed);
    }
    this.drawBars(c, w, h, topH, bottomH, name);
  }

  /** Was man durch Fenster und Türen sieht: Bahnsteig, Haltestelle oder Straße. */
  drawOutside(c, x1, y1, x2, y2, name) {
    const ride = this.ride, app = ride.app, s = app.s, kind = ride.kind;
    const W = x2 - x1, H = y2 - y1, X = f => x1 + f * W, Y = f => y1 + f * H;
    const level = !["tram", "bus", "faehre", "bbus"].includes(kind) ? ride.levels[ride.index] : "ground";
    let signBg, signFg;
    if (level === "tunnel") {
      c.rect(x1, y1, x2, Y(0.82), "#E6DFC8");
      for (let k = 0; k < 60; k++) c.line([[X(k / 60), y1], [X(k / 60), Y(0.7)]], { fill: "#D6CEB4" });
      for (let k = 0; k < 14; k++) c.line([[x1, Y(k * 0.05)], [x2, Y(k * 0.05)]], { fill: "#D6CEB4" });
      c.rect(x1, Y(0.34), x2, Y(0.38), ride.line.color);
      [signBg, signFg] = ["#0A3E7A", "white"];
    } else {
      ["#8EC3EC", "#A9D2F1", "#C4E1F6"].forEach((col, i) => c.rect(x1, Y(i * 0.15), x2, Y((i + 1) * 0.15) + 1, col));
      if (kind === "tram" || kind === "bus") {
        for (let k = 0; k < 8; k++) {                              // Häuser auf der anderen Straßenseite
          const hx = X(k / 8);
          c.rect(hx, Y(0.12 + 0.04 * (k % 3)), hx + W / 8 + 1, Y(0.7), ["#E8C9A0", "#D9A68C", "#C7D3DD", "#E6DDB8"][k % 4]);
          for (const wy of [0.24, 0.38, 0.52]) for (const wx of [0.2, 0.6]) c.rect(hx + W / 8 * wx, Y(wy), hx + W / 8 * (wx + 0.2), Y(wy + 0.07), "#7E97AD");
        }
        [signBg, signFg] = ["#F2D21B", "#0F6B3A"];
      } else if (kind === "bbus") {
        c.rect(x1, Y(0.42), x2, Y(0.58), "#9CC17F");                 // Wiese
        c.rect(x1, Y(0.42), x2, Y(0.46), "#E8D44D");                 // Rapsfeld dahinter
        for (let k = 0; k < 3; k++) {                                // Dorfhäuser mit roten Dächern
          const hx = X(0.06 + k * 0.34), hw = 0.15 * W;
          c.rect(hx, Y(0.36), hx + hw, Y(0.58), ["#F2EEE6", "#E8C9A0", "#D9A68C"][k]);
          c.polygon([[hx - 0.01 * W, Y(0.36)], [hx + hw / 2, Y(0.2)], [hx + hw + 0.01 * W, Y(0.36)]], { fill: "#B5432F" });
          for (const wx of [0.15, 0.6]) c.rect(hx + hw * wx, Y(0.42), hx + hw * (wx + 0.22), Y(0.5), "#7E97AD");
        }
        for (let k = 0; k < 4; k++) {                                // Bäume der Allee
          const tx = X(0.23 + k * 0.34);
          c.rect(tx - 3 * s, Y(0.4), tx + 3 * s, Y(0.58), "#6B4A2E");
          c.oval(tx - 0.05 * W, Y(0.18), tx + 0.05 * W, Y(0.44), { fill: "#5E9C46" });
        }
        [signBg, signFg] = ["#F2D21B", "#0F6B3A"];
      } else if (kind === "faehre") {
        for (let k = 0; k < 12; k++) {                             // Bäume am anderen Ufer
          const tx = X((k + 0.3) / 12);
          c.oval(tx - 0.05 * W, Y(0.3), tx + 0.05 * W, Y(0.54), { fill: ["#5E9C46", "#4F8F3F"][k % 2] });
        }
        c.rect(x1, Y(0.5), x2, Y(0.56), "#7FAF62");
        [signBg, signFg] = ["#F2D21B", "#0F6B3A"];
      } else {
        for (let k = 0; k < 12; k++) {                             // Bäume hinter dem Bahnsteig
          const tx = X((k + 0.3) / 12);
          c.oval(tx - 0.05 * W, Y(0.36), tx + 0.05 * W, Y(0.6), { fill: "#6E9E58" });
        }
        c.rect(x1, Y(0), x2, Y(0.05), "#6B7079");                   // Bahnsteigdach
        [signBg, signFg] = kind === "sbahn" ? ["#00703C", "white"] : ["#0A1E6E", "white"];
      }
      if (kind === "faehre") {                                     // Wasser mit Wellen
        c.rect(x1, Y(0.56), x2, Y(0.7), "#4C95C5");
        for (let k = 0; k < 16; k++) {
          const wx = X(rnd(k, 24)), wy = Y(0.58 + 0.1 * rnd(k, 25));
          c.line([[wx, wy], [wx + 0.05 * W, wy]], { fill: "#8CC6E8", width: Math.max(1, 3 * s) });
        }
      } else {
        c.rect(x1, Y(0.58), x2, Y(0.7), "#B9B4AA");
      }
    }
    if (kind === "faehre") {                                       // Anleger aus Holzbohlen
      c.rect(x1, Y(0.7), x2, Y(0.82), PIER);
      for (let k = 1; k < 40; k++) c.line([[X(k / 40), Y(0.7)], [X(k / 40), Y(0.8)]], { fill: "#8A6542", width: Math.max(1, 2 * s) });
      c.rect(x1, Y(0.8), x2, Y(0.82), PIER_SIDE);
    } else {
      c.rect(x1, Y(0.7), x2, Y(0.82), "#A9A49A");                     // Bahnsteig / Gehweg
      c.rect(x1, Y(0.8), x2, Y(0.82), level === "tunnel" || ["sbahn", "ubahn", "regio", "ice"].includes(kind) ? "#F2D21B" : "#8C877D");
    }
    // Stationsschild, durch das große Fenster zwischen den Türen zu sehen
    const f = app.font(22, "bold"), text = fitText(f, name, 0.14 * W), tw = f.measure(text) + 24 * s, cx = X(0.46);
    c.roundRect(cx - tw / 2, Y(0.2), cx + tw / 2, Y(0.2) + 50 * s, 8 * s, { fill: signBg, outline: "white", width: 3 * s });
    c.text(cx, Y(0.2) + 25 * s, text, f, signFg);
    if (["tram", "bus", "faehre", "bbus"].includes(kind)) {           // Haltestellenschild mit „H“
      const hx = X(0.86);
      c.line([[hx, Y(0.24)], [hx, Y(0.8)]], { fill: "#8C877D", width: Math.max(2, 4 * s) });
      c.oval(hx - 22 * s, Y(0.2) - 22 * s, hx + 22 * s, Y(0.2) + 22 * s, { fill: "#F2D21B", outline: "#0F6B3A", width: 3 * s });
      c.text(hx, Y(0.2), "H", app.font(24, "bold"), "#0F6B3A");
    }
  }

  drawBars(c, w, h, topH, bottomH, name) {
    const ride = this.ride, app = ride.app, s = app.s, frame = "#2B2F36";
    c.rect(0, 0, w, topH, frame);
    c.rect(0, h - bottomH, w, h, frame);
    // Anzeige oben wie im Führerstand
    const dx1 = 220 * s, dx2 = w - 220 * s, dy1 = 12 * s, dy2 = topH - 20 * s;
    c.roundRect(dx1, dy1, dx2, dy2, 10 * s, { fill: "#0B0B0B", outline: "#45494F", width: 3 * s });
    const bw = drawBadge(c, dx1 + 16 * s, (dy1 + dy2) / 2, ride.line.name, ride.line.color, ride.kind, 46 * s, app.font(24, "bold"));
    const tx = dx1 + 16 * s + bw + 18 * s, tw = dx2 - tx - 14 * s;
    const big = app.font(26, "bold"), small = app.font(19, "bold");
    c.text(tx, dy1 + 24 * s, fitText(big, "Hier ist: " + name, tw), big, LED, "w");
    const [text, until] = ride.message;
    let second;
    if (this.closingAt !== null) second = "Türen schließen – Vorsicht!";
    else if (text && now() < until) second = text;
    else if (this.busy()) second = "Bitte ein- und aussteigen …";
    else second = `Fahrgäste: ${ride.riders.length} · Türen schließen: Ö`;
    c.text(tx, dy2 - 20 * s, fitText(small, second, tw), small, "#FFD27A", "w");
    const bw2 = 180 * s, bh2 = 50 * s, by = (topH - 8 * s - bh2) / 2;
    c.roundRect(20 * s, by, 20 * s + bw2, by + bh2, 25 * s, { fill: "#454A53" });
    c.text(20 * s + bw2 / 2, by + bh2 / 2, "◀  Zurück", app.font(18, "bold"), "white");
    app.hit(20 * s, by, 20 * s + bw2, by + bh2, () => ride.back());
    // Knöpfe unten
    const cy = h - bottomH / 2 - 8 * s, r = Math.min(38 * s, bottomH * 0.32), closing = this.closingAt !== null;
    [["Ö", "Türen zu", () => ride.toggleOpen(), "#2BA59B"], ["T", "Signal", () => ride.doors(), "#E8483B"],
      ["V", "Ansage", () => ride.announce(), "#3D8BD4"]].forEach(([sym, label, cb, color], k) => {
      roundButton(app, c, w / 2 + (k - 1) * 160 * s, cy, r, color, sym, label, !closing, cb, k === 0 && !this.busy() && !closing);
    });
  }
}

class App {
  constructor(canvas, data) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.painter = new Painter(this.ctx);
    addFlights(data);
    addCruises(data);
    addSpace(data);
    addSea(data);
    addCoach(data);
    this.data = data;
    this.s = 1;
    this.width = 1280;
    this.height = 800;
    this.hits = [];
    this.fonts = new Map();
    this.animating = false;
    this.transfers = new Transfers(data);
    this.maps = {};
    this.timeCache = new Map();
    this.settings = this.loadSettings();
    this.today = new Date();   // für Weihnachtsschlitten und Silvester-Feuerwerk im Cockpit
    this.cockpit = false;    // Cockpit-Ansicht beim Fahren (Taste F), bleibt beim Umsteigen erhalten
    this.journey = null;     // geplante Fahrt („Fahrt nach …“), die gerade abgefahren wird
    this.sound = new SoundPlayer();
    this.screen = new HomeScreen(this);

    window.addEventListener("resize", () => this.redraw());
    window.addEventListener("keydown", e => this.onKey(e));
    // Tippen/Klicken löst erst beim Loslassen aus – wer den Finger bewegt, scrollt stattdessen
    this.press = null;
    canvas.addEventListener("pointerdown", e => this.onPointerDown(e));
    canvas.addEventListener("pointermove", e => this.onPointerMove(e));
    canvas.addEventListener("pointerup", e => this.onPointerUp(e));
    canvas.addEventListener("pointercancel", () => { this.press = null; });
    // Nach dem Antippen schickt der Browser noch ein „mousedown“, das dem Suchfeld den Fokus (und damit am
    // Tablet die Bildschirmtastatur) wegnehmen würde
    canvas.addEventListener("mousedown", e => { if (this.screen instanceof SearchScreen) e.preventDefault(); });
    canvas.addEventListener("wheel", e => { e.preventDefault(); this.screen.wheel(-e.deltaY); }, { passive: false });
    canvas.focus();
    // Die Stimmen werden in manchen Browsern erst nach dem Start geladen
    if ("speechSynthesis" in window) speechSynthesis.getVoices();
  }

  loadSettings() {
    try {
      return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
    } catch (e) {
      return {};
    }
  }

  saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch (e) {
      console.warn("Einstellungen konnten nicht gespeichert werden:", e);
    }
  }

  separateModes() {
    return this.settings.separate_modes !== undefined ? this.settings.separate_modes : true;
  }

  /** Ankreuzfeld „Zeige ICE-Umstiege“, standardmäßig an. */
  /** Fahrten zwischen den Stationen dauern so lange wie laut Fahrplan (Minuten statt Sekunden). */
  realTime() { return !!this.settings.real_time; }

  showIce() {
    return this.settings.show_ice !== undefined ? this.settings.show_ice : true;
  }

  /** Verkehrsmittel, in die man von kind aus umsteigen kann (null = alle). */
  transferKinds(kind) {
    // alle Gruppen, zu denen das Verkehrsmittel gehört (die Fähre gehört zu beiden)
    let kinds = this.separateModes() ? MODE_ORDER.filter(k => MODE_GROUPS.some(g => g.includes(kind) && g.includes(k))) : MODE_ORDER;
    if (!this.showIce()) kinds = kinds.filter(k => k !== "ice");
    return kinds.length === MODE_ORDER.length ? null : kinds;
  }

  /** Gespeicherter Startbahnhof, sonst Lichterfelde Ost. */
  homeStation() {
    const stations = this.data.stations;
    const key = this.settings.home_station;
    if (key && key in stations) return key;
    for (const [k, name] of Object.entries(stations)) if (name === DEFAULT_HOME) return k;
    return Object.keys(stations)[0];
  }

  /** "von>nach" -> Minuten für eine Linie, aus beiden Richtungen. */
  travelTimes(line) {
    if (!this.timeCache.has(line)) {
      const pairs = new Map();
      (line.times || []).forEach((row, d) => {
        const stops = line.directions[d];
        row.forEach((v, i) => { if (v !== null) pairs.set(stops[i] + ">" + stops[i + 1], v); });
      });
      this.timeCache.set(line, pairs);
    }
    return this.timeCache.get(line);
  }

  networkMap(kind) {
    if (!this.maps[kind]) this.maps[kind] = new NetworkMap(this.data, kind);
    return this.maps[kind];
  }

  font(size, weight = "normal") {
    const px = Math.max(8, Math.round(size * this.s));
    const key = px + weight;
    if (!this.fonts.has(key)) this.fonts.set(key, new Font(px, weight));
    return this.fonts.get(key);
  }

  hit(x1, y1, x2, y2, callback) {
    this.hits.push([x1, y1, x2, y2, callback]);
  }

  show(screen) {
    this.screen = screen;
    if (screen instanceof SearchScreen) {
      searchInput(this).value = screen.query;        // zurück zur Suche: Text und Schreibmarke wieder ins Feld
      screen.focusLater = true;
    } else if (this.searchInput) {
      this.searchInput.style.display = "none";
      this.searchInput.blur();
      this.canvas.focus();
    }
    this.redraw();
  }

  redraw() {
    const w = Math.max(window.innerWidth, 300), h = Math.max(window.innerHeight, 300);
    const dpr = window.devicePixelRatio || 1;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.width = w;
    this.height = h;
    this.s = Math.max(0.55, Math.min(w / 1280, h / 800));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.hits = [];
    this.painter.rect(0, 0, w, h, BG);
    this.screen.draw(this.painter, w, h);
  }

  animate() {
    if (this.animating) return;
    this.animating = true;
    requestAnimationFrame(() => this.frame());
  }

  frame() {
    this.animating = false;
    const running = this.screen.tick();
    this.redraw();
    if (running) this.animate();
  }

  onKey(e) {
    const k = KEY_NAMES[e.key] || e.key;
    const char = e.key.length === 1 ? e.key : "";
    if (e.metaKey || e.ctrlKey || e.altKey) return;   // Browser-Kürzel (Neu laden, Zoom …) nicht stören
    // Im Suchfeld tippt der Browser die Buchstaben selbst; nur die Steuertasten gehen an die Suche
    if (e.target && e.target.id === "suche" && !["Down", "Up", "Next", "Prior", "Return", "Escape"].includes(k)) return;
    if (KEY_NAMES[e.key] || char) e.preventDefault();
    this.screen.key(k, char);
  }

  onPointerDown(e) {
    if (e.button > 0) return;
    if (!(this.screen instanceof SearchScreen)) this.canvas.focus();
    try { this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* egal */ }
    this.press = { id: e.pointerId, x: e.offsetX, y: e.offsetY, lastY: e.offsetY, moved: false, samples: [] };
  }

  onPointerMove(e) {
    const p = this.press;
    if (!p || p.id !== e.pointerId) {
      if (e.pointerType === "mouse") this.screen.motion(e.offsetX, e.offsetY);
      return;
    }
    // Ab 10 Pixel Bewegung ist es kein Tippen mehr, sondern Wischen
    if (!p.moved && Math.hypot(e.offsetX - p.x, e.offsetY - p.y) > 10) p.moved = true;
    if (!p.moved) return;
    const dy = e.offsetY - p.lastY;
    p.lastY = e.offsetY;
    p.samples.push([performance.now(), dy]);
    while (p.samples.length && performance.now() - p.samples[0][0] > 100) p.samples.shift();
    if (dy) this.screen.drag(dy);
  }

  onPointerUp(e) {
    const p = this.press;
    this.press = null;
    if (!p || p.id !== e.pointerId) return;
    if (p.moved) {
      // Geschwindigkeit der letzten 100 ms für den Schwung
      const recent = p.samples.filter(([t]) => performance.now() - t < 100);
      const dist = recent.reduce((a, [, dy]) => a + dy, 0);
      const span = recent.length ? Math.max(16, performance.now() - recent[0][0]) : 1;
      this.screen.dragEnd(recent.length ? dist / span : 0);
      return;
    }
    this.click(p.x, p.y);
  }

  click(x, y) {
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const [x1, y1, x2, y2, cb] = this.hits[i];
      if (x1 <= x && x <= x2 && y1 <= y && y <= y2) {
        cb();
        return;
      }
    }
  }
}

window.addEventListener("load", () => {
  const canvas = document.getElementById("spiel");
  if (!window.BERLIN_DATA) {
    document.body.innerHTML = '<p id="fehler">Die Datei <b>data.js</b> fehlt. Bitte zuerst ' +
      "<code>python3 tools/build_web.py</code> ausführen.</p>";
    return;
  }
  window.app = new App(canvas, window.BERLIN_DATA);
  window.app.redraw();
});
