// =============================================================================================
//  T7 Nav – Erweiterungen (t7x): Hardenduro-Modus (hochkant), Werkzeuge, Design-Umschalter.
//  Eigenständig: hängt sich nur an window.T7.update (GPS) und fügt zwei Knöpfe in die Statuszeile ein.
//  app.js und web-bridge.js bleiben unverändert. Alles wird nur auf dem Gerät gespeichert (t7x_*).
// =============================================================================================
(() => {
"use strict";
const $ = (id) => document.getElementById(id);
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const de = (v, d = 0) => Number(v).toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const RAD = Math.PI / 180, R6 = 6371000;
const distM = (a, b, c, d) => { const dLa = (c - a) * RAD, dLo = (d - b) * RAD, h = Math.sin(dLa / 2) ** 2 + Math.cos(a * RAD) * Math.cos(c * RAD) * Math.sin(dLo / 2) ** 2; return 2 * R6 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)); };
const bearing = (a, b, c, d) => { const y = Math.sin((d - b) * RAD) * Math.cos(c * RAD), x = Math.cos(a * RAD) * Math.sin(c * RAD) - Math.sin(a * RAD) * Math.cos(c * RAD) * Math.cos((d - b) * RAD); return (Math.atan2(y, x) / RAD + 360) % 360; };
const fmtDist = (m) => m < 950 ? de(Math.round(m / 10) * 10) + " m" : de(m / 1000, m < 9950 ? 1 : 0) + " km";
const hms = (s) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return h ? `${h}:${String(m).padStart(2, "0")} h` : `${m}:${String(s % 60).padStart(2, "0")}`; };
const hhmm = (d) => d ? d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : "--:--";
const lapTxt = (ms) => { const s = ms / 1000; return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")},${Math.floor(s * 10 % 10)}`; };
const WIND = ["N", "NO", "O", "SO", "S", "SW", "W", "NW"], WINDL = ["Nord", "Nordost", "Ost", "Südost", "Süd", "Südwest", "West", "Nordwest"];
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

// ---------------------------------------------------------------- Einstellungen & Zustand
const CFG = Object.assign({ design: "rally", portrait: true, press: 0 }, LS.get("t7x_cfg", {}));
const saveCfg = () => LS.set("t7x_cfg", CFG);
const PRESS_DEF = [   // Reifendruck-Merker: Richtwerte, frei änderbar
  { n: "Straße", f: 2.25, r: 2.5 },
  { n: "Schotter", f: 1.8, r: 2.0 },
  { n: "Hardenduro", f: 1.5, r: 1.6 },
];
let PRESS = LS.get("t7x_press", null) || JSON.parse(JSON.stringify(PRESS_DEF));
const CHECK = ["Reifendruck passend zum Gelände", "Kette: Spannung & Schmierung", "Bremsen & Hebel frei", "Sprit reicht für hin und zurück", "Wasser dabei", "Werkzeug, Schlauch / Flickzeug, Pumpe", "Erste-Hilfe-Set", "Handy geladen, Powerbank", "Jemand kennt Gebiet & Rückkehrzeit", "Protektoren, Handschuhe, Brille"];
let checked = LS.get("t7x_check", {});
const newTour = () => ({ on: false, t0: 0, tEnd: 0, pts: [], dist: 0, up: 0, down: 0, move: 0, vmax: 0, maxUp: 0, maxDn: 0, maxRoll: 0, marks: [], tgt: -1 });
let T = Object.assign(newTour(), LS.get("t7x_tour", {}));
let SW = Object.assign({ t0: 0, laps: [] }, LS.get("t7x_sw", {}));   // Sektions-Stoppuhr
const X = { view: null, gps: null, lastPos: LS.get("t7x_pos", null), head: null, compass: null, pitch: null, roll: null, sens: false, sensAsked: false, zero: LS.get("t7x_zero", { p: 0, r: 0 }), rawP: 0, rawR: 0, demo: null, lastRec: null, lastAlt: null, lastT: 0, sheet: null, dirty: false };
const MARKS = { key: ["◆", "Schlüsselstelle"], danger: ["⚠", "Gefahr"], nice: ["★", "Schöne Stelle"], park: ["P", "Parkplatz / Treffpunkt"] };

// ---------------------------------------------------------------- GPS (aus der App abgegriffen)
function onGps(g) {
  if (!g || g.lat == null) return;
  if (X.demo && !g.sim) return;
  const t = Date.now();
  X.gps = { lat: g.lat, lon: g.lon, acc: g.acc, alt: g.alt, spd: g.spd, brg: g.brg, fix: !!g.fix, t };
  if (!g.fix) return;
  if (g.brg != null && (g.spd || 0) > 4) X.head = g.brg;
  if (!X.lastPos || distM(X.lastPos[0], X.lastPos[1], g.lat, g.lon) > 200) { X.lastPos = [+g.lat.toFixed(5), +g.lon.toFixed(5)]; LS.set("t7x_pos", X.lastPos); }
  if (T.on) record(g, t);
}
function record(g, t) {
  const dt = X.lastT ? Math.min(5, (t - X.lastT) / 1000) : 0; X.lastT = t;
  if ((g.spd || 0) > 2) T.move += dt;
  if (g.spd != null && g.spd > T.vmax && g.spd < 200) T.vmax = g.spd;
  if (g.acc > 40) return;
  const last = T.pts[T.pts.length - 1];
  if (!last) { T.pts.push([+g.lat.toFixed(6), +g.lon.toFixed(6), Math.round(g.alt ?? 0), t]); X.lastAlt = g.alt ?? null; X.dirty = true; return; }
  const d = distM(last[0], last[1], g.lat, g.lon);
  if (d < 8) return;
  if (d <= 2000) T.dist += d;   // größerer Sprung = Lücke (App war im Hintergrund): Punkt übernehmen, Strecke nicht zählen
  if (g.alt != null) { if (X.lastAlt == null) X.lastAlt = g.alt; const dh = g.alt - X.lastAlt; if (Math.abs(dh) >= 3) { if (dh > 0) T.up += dh; else T.down -= dh; X.lastAlt = g.alt; } }
  T.pts.push([+g.lat.toFixed(6), +g.lon.toFixed(6), Math.round(g.alt ?? last[2]), t]);
  if (T.pts.length > 6000) T.pts = T.pts.filter((_, i) => i % 2 === 0 || i === T.pts.length - 1);   // sehr lange Tour: ausdünnen
  X.dirty = true;
}
const saveTour = () => { LS.set("t7x_tour", T); X.dirty = false; };
setInterval(() => { if (X.dirty) saveTour(); }, 15000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState !== "visible") saveTour(); });
window.addEventListener("pagehide", saveTour);
function hookApp() {
  const t7 = window.T7; if (!t7 || t7.__x) return !!t7;
  const up = t7.update; t7.__x = true;
  t7.update = function (json) { try { const j = typeof json === "string" ? JSON.parse(json) : json; if (j && j.gps) onGps(j.gps); } catch (e) { console.warn("t7x", e); } return up.apply(this, arguments); };
  return true;
}

// ---------------------------------------------------------------- Sensoren: Neigung (Schwerkraft) & Kompass
let gF = null;
const scrAngle = () => { const a = (screen.orientation && typeof screen.orientation.angle === "number") ? screen.orientation.angle : (typeof window.orientation === "number" ? window.orientation : 0); return ((a % 360) + 360) % 360; };
function onMotion(e) {
  const a = e.accelerationIncludingGravity; if (!a || a.x == null) return;
  const s = IOS ? -1 : 1, v = [a.x * s, a.y * s, a.z * s];   // iOS liefert das Vorzeichen umgekehrt
  if (!gF) gF = v; else for (let i = 0; i < 3; i++) gF[i] += (v[i] - gF[i]) * .06;   // träge filtern (Vibration, Beschleunigung)
  const n = Math.hypot(gF[0], gF[1], gF[2]); if (n < 3) return;
  const ang = scrAngle(); let up, right;
  if (ang === 90) { up = gF[0]; right = -gF[1]; } else if (ang === 270) { up = -gF[0]; right = gF[1]; } else if (ang === 180) { up = -gF[1]; right = -gF[0]; } else { up = gF[1]; right = gF[0]; }
  X.rawP = Math.atan2(gF[2], up) / RAD; X.rawR = -Math.asin(clamp(right / n, -1, 1)) / RAD;
  let p = X.rawP - X.zero.p; if (p > 180) p -= 360; if (p < -180) p += 360;
  X.pitch = p; X.roll = X.rawR - X.zero.r; X.sens = true;
  if (T.on && (X.gps && (X.gps.spd || 0) > 2)) { if (p > T.maxUp) T.maxUp = p; if (-p > T.maxDn) T.maxDn = -p; if (Math.abs(X.roll) > T.maxRoll) T.maxRoll = Math.abs(X.roll); }
}
function onOrient(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === "number" && e.webkitCompassHeading >= 0) h = e.webkitCompassHeading + scrAngle();
  else if (e.absolute && e.alpha != null) h = 360 - e.alpha + scrAngle();
  if (h != null) X.compass = ((h % 360) + 360) % 360;
}
async function askSensors() {
  X.sensAsked = true;
  try { if (window.DeviceMotionEvent && typeof DeviceMotionEvent.requestPermission === "function") { if (await DeviceMotionEvent.requestPermission() !== "granted") { xtoast("Bewegungssensor nicht erlaubt"); return; } } } catch (e) { console.warn("t7x motion", e); }
  try { if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === "function") await DeviceOrientationEvent.requestPermission(); } catch (e) { console.warn("t7x orient", e); }
  listenSensors();
}
let listening = false;
function listenSensors() { if (listening) return; listening = true; window.addEventListener("devicemotion", onMotion); window.addEventListener("deviceorientation", onOrient); window.addEventListener("deviceorientationabsolute", onOrient); }
const needsAsk = () => window.DeviceMotionEvent && typeof DeviceMotionEvent.requestPermission === "function";
const heading = () => (X.gps && X.gps.fix && X.gps.brg != null && (X.gps.spd || 0) > 4) ? X.gps.brg : (X.compass != null ? X.compass : X.head);

// ---------------------------------------------------------------- Tageslicht (Sonnenauf-/untergang, ohne Netz)
function sunTimes(lat, lon, date = new Date()) {
  const J2000 = 2451545, noon = new Date(date); noon.setHours(12, 0, 0, 0);
  const J = noon.getTime() / 86400000 + 2440587.5, lw = -lon;
  const n = Math.round(J - J2000 - .0009 - lw / 360), Js = J2000 + .0009 + lw / 360 + n;
  const M = ((357.5291 + .98560028 * (Js - J2000)) % 360) * RAD;
  const C = 1.9148 * Math.sin(M) + .02 * Math.sin(2 * M) + .0003 * Math.sin(3 * M);
  const L = ((M / RAD + C + 180 + 102.9372) % 360) * RAD;
  const Jt = Js + .0053 * Math.sin(M) - .0069 * Math.sin(2 * L);
  const dec = Math.asin(Math.sin(L) * Math.sin(23.4397 * RAD));
  const cosW = (Math.sin(-.833 * RAD) - Math.sin(lat * RAD) * Math.sin(dec)) / (Math.cos(lat * RAD) * Math.cos(dec));
  if (cosW < -1 || cosW > 1) return null;
  const w = Math.acos(cosW) / RAD / 360, toD = (j) => new Date((j - 2440587.5) * 86400000);
  return { rise: toD(Jt - w), set: toD(Jt + w) };
}
function daylight() {
  const p = X.gps && X.gps.fix ? [X.gps.lat, X.gps.lon] : X.lastPos; if (!p) return null;
  const s = sunTimes(p[0], p[1]); if (!s) return null;
  const left = (s.set - Date.now()) / 1000, back = T.on ? (Date.now() - T.t0) / 1000 : 0;
  return { rise: s.rise, set: s.set, left, turn: T.on ? new Date(s.set.getTime() - back * 1000) : null, tight: T.on && left < back + 1800 };
}

// ---------------------------------------------------------------- Oberfläche: Grundgerüst
let root = null, toastH = 0;
function ensureRoot() {
  if (root) return root;
  root = document.createElement("div"); root.id = "xroot"; document.body.appendChild(root);
  root.addEventListener("click", onClick);
  return root;
}
function xtoast(m) {
  if (!X.view) { try { window.T7 && window.T7.toast && window.T7.toast(m); } catch {} return; }
  let t = root.querySelector(".xtoast"); if (!t) { t = document.createElement("div"); t.className = "xtoast"; root.appendChild(t); }
  t.textContent = m; t.classList.add("on"); clearTimeout(toastH); toastH = setTimeout(() => t.classList.remove("on"), 2400);
}
const isPortrait = () => window.matchMedia("(orientation: portrait)").matches;
function open(view) {
  ensureRoot(); X.view = view; X.sheet = null; root.classList.add("on");
  root.innerHTML = view === "enduro" ? enduroHtml() : toolsHtml();
  if (view === "enduro") { if (!needsAsk()) listenSensors(); }
  paint();
}
function close() {
  if (isPortrait() && CFG.portrait) { if (X.view !== "enduro") open("enduro"); else xtoast("Für Karte & Navigation das iPhone quer drehen"); return; }
  X.view = null; if (root) { root.classList.remove("on"); root.innerHTML = ""; }
}
function syncOrientation() {
  const p = isPortrait();
  document.body.classList.toggle("x-pe", p && CFG.portrait);
  if (p && CFG.portrait && !X.view) open("enduro");
  else if (!p && X.view === "enduro" && X.auto) close();
  X.auto = p && CFG.portrait;
}

// ---------------------------------------------------------------- Hardenduro-Ansicht
function enduroHtml() {
  return `<div class="xe">
  <div class="xe-head"><button class="xbtn" data-a="close" aria-label="Schließen">✕</button><b>Hardenduro</b><span class="grow"></span><span class="st" id="xeGps">GPS …</span><span class="st" id="xeClock"></span><button class="xbtn" data-a="tools" aria-label="Werkzeuge">⚙</button></div>
  <div class="xcard xe-speed">
    <div class="xe-sp"><span class="xnum" id="xeSpd">--</span><small>KM/H</small></div>
    <div class="xe-side"><div><span class="xlbl" id="xeHeadL">Kurs</span><span class="xnum" id="xeHead">--</span></div><div><span class="xlbl">Höhe</span><span class="xnum" id="xeAlt">--</span></div></div>
  </div>
  <div class="xcard xe-tilt">
    <div><div class="xlbl">Steigung</div><div class="xcv"><canvas id="xePitchC"></canvas></div><div class="val"><span class="xnum" id="xePitch">--</span><small id="xePitchP"></small></div></div>
    <div><div class="xlbl">Schräglage</div><div class="xcv"><canvas id="xeRollC"></canvas></div><div class="val"><span class="xnum" id="xeRoll">--</span><small id="xeRollS"></small></div></div>
    <button class="xe-zero" data-a="zero">NULLEN</button>
    <div class="xe-sens" id="xeSens" hidden><div><button data-a="sens">Neigung &amp; Kompass einschalten</button><small>Einmal antippen – das iPhone fragt nach dem Bewegungssensor.</small></div></div>
  </div>
  <div class="xcard xe-back" data-a="target">
    <div class="info"><div><div class="xlbl">Zurück zu</div><div class="tgt" id="xeTgt">Start</div></div>
      <svg class="xe-arrow" id="xeArrow" viewBox="0 0 48 48"><path d="M24 4l14 34-14-8-14 8z" fill="currentColor"/></svg>
      <div><div class="xnum" id="xeTgtD">--</div><div class="hint" id="xeTgtH">Tour starten, dann führt der Pfeil zurück</div></div></div>
    <div class="mapc xcv"><canvas id="xeMap"></canvas></div>
  </div>
  <div class="xcard xe-stats">
    <div><span class="xlbl">Fahrzeit</span><span class="xnum" id="xeTime">--</span></div>
    <div><span class="xlbl">Strecke</span><span class="xnum" id="xeDist">--</span></div>
    <div><span class="xlbl">Aufstieg</span><span class="xnum" id="xeUp">--</span></div>
    <div><span class="xlbl">Max. Steigung</span><span class="xnum" id="xeMaxP">--</span></div>
    <div><span class="xlbl">Tageslicht</span><span class="xnum" id="xeSun">--</span></div>
    <div><span class="xlbl" id="xeSwL">Sektion</span><span class="xnum" id="xeSw">--</span></div>
  </div>
  <div class="xe-btns">
    <button data-a="tour" id="xeTour"><i>▶</i>Tour</button>
    <button data-a="mark"><i>⚑</i>Punkt</button>
    <button data-a="lap" id="xeLap"><i>⏱</i>Sektion</button>
    <button data-a="sos" class="sos"><i>✚</i>Standort</button>
  </div></div>`;
}
function cv(id) { const c = $(id); if (!c) return null; const r = c.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1), w = Math.round(r.width * d), h = Math.round(r.height * d); if (!w || !h) return null; if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } const g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, r.width, r.height); return { g, w: r.width, h: r.height }; }
const css = (k) => getComputedStyle(root).getPropertyValue(k).trim();
const tiltCol = (deg, a, w) => Math.abs(deg) >= w ? "warn" : Math.abs(deg) >= a ? "amber" : "";
function drawTilt(id, deg, kind) {
  const c = cv(id); if (!c) return; const { g, w, h } = c, r = Math.max(10, Math.min(w / 2, h) - 6), cx = w / 2, cy = h / 2 + r * .32;
  const col = { line: css("--x-line"), fg: css("--x-fg"), dim: css("--x-dim"), acc: css("--x-acc"), amber: css("--x-amber"), warn: css("--x-warn") };
  g.lineCap = "round";
  for (let a = -60; a <= 60; a += 10) { const t = (a - 90) * RAD, big = a % 30 === 0; g.strokeStyle = Math.abs(a) >= 40 ? col.warn : Math.abs(a) >= 30 ? col.amber : col.dim; g.lineWidth = big ? 3 : 1.5; g.beginPath(); g.moveTo(cx + Math.cos(t) * r, cy + Math.sin(t) * r); g.lineTo(cx + Math.cos(t) * (r - (big ? 10 : 6)), cy + Math.sin(t) * (r - (big ? 10 : 6))); g.stroke(); }
  if (deg == null) return;
  const d = clamp(deg, -70, 70), lvl = kind === "p" ? tiltCol(deg, 20, 30) : tiltCol(deg, 25, 35), c2 = lvl ? col[lvl] : col.acc;
  g.save(); g.translate(cx, cy); g.rotate((kind === "p" ? -d : d) * RAD);
  g.strokeStyle = c2; g.lineWidth = 5; g.beginPath(); g.moveTo(-r * .78, 0); g.lineTo(r * .78, 0); g.stroke();
  g.fillStyle = c2;
  if (kind === "p") { g.beginPath(); g.arc(-r * .42, -r * .12, r * .12, 0, 7); g.arc(r * .42, -r * .12, r * .12, 0, 7); g.fill(); g.lineWidth = 4; g.beginPath(); g.moveTo(-r * .42, -r * .12); g.lineTo(-r * .05, -r * .34); g.lineTo(r * .42, -r * .12); g.moveTo(-r * .05, -r * .34); g.lineTo(r * .25, -r * .4); g.stroke(); }
  else { g.lineWidth = 6; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -r * .7); g.stroke(); g.beginPath(); g.arc(0, -r * .7, r * .1, 0, 7); g.fill(); g.lineWidth = 4; g.beginPath(); g.moveTo(-r * .3, -r * .52); g.lineTo(r * .3, -r * .52); g.stroke(); }
  g.restore();
}
function target() {
  if (T.tgt >= 0 && T.marks[T.tgt]) { const m = T.marks[T.tgt]; return { lat: m.lat, lon: m.lon, name: MARKS[m.k][1] + (m.n ? " " + m.n : "") }; }
  if (T.pts.length) return { lat: T.pts[0][0], lon: T.pts[0][1], name: "Start" };
  return null;
}
function drawMap(tg, hd) {
  const c = cv("xeMap"); if (!c) return; const { g, w, h } = c, me = X.gps || (T.pts.length ? { lat: T.pts[T.pts.length - 1][0], lon: T.pts[T.pts.length - 1][1] } : null);
  const col = { dim: css("--x-dim"), fg: css("--x-fg"), acc: css("--x-acc"), blue: css("--x-blue"), line: css("--x-line"), ok: css("--x-ok") };
  if (!me) { g.fillStyle = col.dim; g.font = "600 13px sans-serif"; g.textAlign = "center"; g.fillText("Warte auf GPS …", w / 2, h / 2); return; }
  const k = Math.cos(me.lat * RAD) * 111320, rot = -(hd || 0) * RAD, cx = w / 2, cy = h * .6;
  let far = 60; if (tg) far = Math.max(far, distM(me.lat, me.lon, tg.lat, tg.lon)); const n = T.pts.length; for (let i = Math.max(0, n - 60); i < n; i++) far = Math.max(far, Math.min(400, distM(me.lat, me.lon, T.pts[i][0], T.pts[i][1])));
  const sc = (Math.min(cx, cy, h - cy) - 14) / far;
  const P = (la, lo) => { const x = (lo - me.lon) * k * sc, y = -(la - me.lat) * 110540 * sc; return [cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)]; };
  // Maßstabsring
  const ring = [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000].find((m) => m * sc > Math.min(w, h) * .22) || 50000;
  g.strokeStyle = col.line; g.lineWidth = 1; g.beginPath(); g.arc(cx, cy, ring * sc, 0, 7); g.stroke(); g.fillStyle = col.dim; g.font = "700 11px sans-serif"; g.textAlign = "left"; g.fillText(fmtDist(ring), 6, h - 6);
  // Nordmarke
  const np = [cx + Math.sin(rot) * 1e-9, 0]; g.save(); g.translate(w - 16, 16); g.rotate(rot); g.fillStyle = col.dim; g.beginPath(); g.moveTo(0, -9); g.lineTo(5, 6); g.lineTo(-5, 6); g.fill(); g.restore(); void np;
  if (n > 1) { g.strokeStyle = col.blue; g.lineWidth = 3; g.lineJoin = "round"; g.beginPath(); const step = Math.max(1, Math.floor(n / 800)); for (let i = 0; i < n; i += step) { const [x, y] = P(T.pts[i][0], T.pts[i][1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); } const [lx, ly] = P(T.pts[n - 1][0], T.pts[n - 1][1]); g.lineTo(lx, ly); g.stroke(); }
  if (tg) { const [tx, ty] = P(tg.lat, tg.lon); g.setLineDash([5, 6]); g.strokeStyle = col.acc; g.lineWidth = 2; g.beginPath(); g.moveTo(cx, cy); g.lineTo(tx, ty); g.stroke(); g.setLineDash([]); }
  g.font = "800 12px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
  T.marks.forEach((m, i) => { const [x, y] = P(m.lat, m.lon); g.fillStyle = i === T.tgt ? col.acc : col.fg; g.beginPath(); g.arc(x, y, 9, 0, 7); g.fill(); g.fillStyle = css("--x-bg"); g.fillText(MARKS[m.k][0], x, y + 1); });
  if (n) { const [x, y] = P(T.pts[0][0], T.pts[0][1]); g.fillStyle = T.tgt < 0 ? col.acc : col.ok; g.beginPath(); g.arc(x, y, 10, 0, 7); g.fill(); g.fillStyle = "#fff"; g.fillText("S", x, y + 1); }
  g.textBaseline = "alphabetic";
  g.fillStyle = col.fg; g.beginPath(); g.moveTo(cx, cy - 11); g.lineTo(cx + 8, cy + 9); g.lineTo(cx, cy + 4); g.lineTo(cx - 8, cy + 9); g.closePath(); g.fill();
}
const set = (id, txt, c) => { const e = $(id); if (!e) return; if (e.textContent !== txt) e.textContent = txt; if (c !== undefined) { if (c) e.dataset.c = c; else delete e.dataset.c; } };
function paintEnduro() {
  const g = X.gps, fresh = g && Date.now() - g.t < 6000, fix = fresh && g.fix;
  set("xeGps", fix ? `GPS ±${Math.round(g.acc || 0)} m` : X.demo ? "DEMO" : "kein GPS", fix ? (g.acc > 25 ? "amber" : "ok") : "warn");
  set("xeClock", hhmm(new Date()));
  set("xeSpd", fix && g.spd != null ? String(Math.round(g.spd)) : "--");
  const hd = heading();
  set("xeHead", hd != null ? String(Math.round(hd) % 360).padStart(3, "0") + "°" : "--"); set("xeHeadL", hd != null ? "Kurs · " + WINDL[Math.round(hd / 45) % 8] : "Kurs");
  set("xeAlt", fix && g.alt != null ? de(Math.round(g.alt)) + " m" : "--");
  // Neigung
  const sb = $("xeSens"); if (sb) sb.hidden = X.sens || !!X.demo || !needsAsk() || listening;
  const p = X.pitch, r = X.roll;
  set("xePitch", p == null ? "--" : (p > .5 ? "+" : p < -.5 ? "−" : "") + Math.abs(Math.round(p)) + "°", p == null ? "" : tiltCol(p, 20, 30));
  set("xePitchP", p == null ? (X.sens ? "" : "kein Sensor") : Math.abs(p) < 60 ? de(Math.abs(Math.tan(p * RAD) * 100)) + " %" + (p > .5 ? " bergauf" : p < -.5 ? " bergab" : "") : "");
  set("xeRoll", r == null ? "--" : Math.abs(Math.round(r)) + "°", r == null ? "" : tiltCol(r, 25, 35));
  set("xeRollS", r == null ? "" : Math.abs(r) < 1.5 ? "gerade" : r > 0 ? "rechts" : "links");
  drawTilt("xePitchC", p, "p"); drawTilt("xeRollC", r, "r");
  // Zurück zu …
  const tg = target(), me = fix ? g : null;
  set("xeTgt", tg ? tg.name : "Start");
  if (tg && me) {
    const d = distM(me.lat, me.lon, tg.lat, tg.lon), b = bearing(me.lat, me.lon, tg.lat, tg.lon);
    set("xeTgtD", fmtDist(d)); set("xeTgtH", `Luftlinie ${WIND[Math.round(b / 45) % 8]} · blaue Spur = dein Hinweg`);
    const ar = $("xeArrow"); if (ar) { ar.style.transform = `rotate(${Math.round(b - (hd || 0))}deg)`; ar.style.opacity = d < 15 ? .25 : 1; }
  } else { set("xeTgtD", "--"); set("xeTgtH", T.on ? "Warte auf GPS …" : "Tour starten, dann führt der Pfeil zurück"); }
  drawMap(tg, hd);
  // Werte
  set("xeTime", T.pts.length || T.on ? hms(T.move) : "--");
  set("xeDist", T.pts.length ? fmtDist(T.dist) : "--");
  set("xeUp", T.pts.length ? de(Math.round(T.up)) + " m" : "--");
  set("xeMaxP", T.maxUp || T.maxDn ? `+${Math.round(T.maxUp)}° / −${Math.round(T.maxDn)}°` : "--");
  const dl = daylight();
  set("xeSun", dl ? (dl.left > 0 ? `${Math.floor(dl.left / 3600)}:${String(Math.floor(dl.left / 60) % 60).padStart(2, "0")} h` : "dunkel") : "--", dl ? (dl.left < 0 || dl.tight ? "warn" : dl.left < 5400 ? "amber" : "") : "");
  const run = !!SW.t0; set("xeSwL", run ? "Sektion läuft" : SW.laps.length ? "Letzte Sektion" : "Sektion");
  set("xeSw", run ? lapTxt(Date.now() - SW.t0) : SW.laps.length ? lapTxt(SW.laps[SW.laps.length - 1]) : "--", run ? "ok" : "");
  const tb = $("xeTour"); if (tb) { const h = T.on ? "<i>■</i>Stopp" : T.pts.length ? "<i>▶</i>Weiter" : "<i>▶</i>Tour"; if (tb.dataset.h !== h) { tb.dataset.h = h; tb.innerHTML = h; tb.className = T.on ? "recon" : "rec"; } }
  const lb = $("xeLap"); if (lb) lb.className = run ? "run" : "";
}

// ---------------------------------------------------------------- Werkzeuge
function toolsHtml() {
  const dl = daylight(), act = PRESS[CFG.press] || PRESS[0];
  const best = SW.laps.length ? Math.min(...SW.laps) : 0;
  return `<div class="xt">
  <div class="xe-head"><button class="xbtn" data-a="close" aria-label="Schließen">✕</button><b>Werkzeuge</b><span class="grow"></span><button class="xbtn acc" data-a="enduro">Hardenduro ›</button></div>
  <div class="xt-body">
    <div class="xcard"><h3>Tageslicht</h3>
      ${dl ? `<div class="kv"><div><span class="xlbl">Aufgang</span><span class="xnum">${hhmm(dl.rise)}</span></div><div><span class="xlbl">Untergang</span><span class="xnum">${hhmm(dl.set)}</span></div><div><span class="xlbl">Noch hell</span><span class="xnum" ${dl.left < 5400 ? 'data-c="amber"' : ""}>${dl.left > 0 ? hms(dl.left) : "–"}</span></div></div>
      <p>${dl.turn ? `Rückweg so lang wie der Hinweg: <b ${dl.tight ? 'data-c="warn"' : ""}>spätestens ${hhmm(dl.turn)} umkehren</b>, damit du bei Sonnenuntergang zurück bist.` : "Mit laufender Tour zeigt die App, wann du spätestens umkehren solltest."}</p>` : `<p>Noch keine Position bekannt – GPS erlauben, dann erscheinen Sonnenauf- und -untergang für deinen Standort (funktioniert ohne Netz).</p>`}
    </div>
    <div class="xcard"><h3>Standort teilen</h3><p>Koordinaten und Kartenlink als Nachricht – für Treffpunkt, Panne oder Notfall.</p><div class="row"><button class="xbtn acc grow" data-a="sos">Standort anzeigen &amp; teilen</button></div></div>
    <div class="xcard"><h3>Reifendruck-Merker</h3>
      <div class="xpr"><span class="xlbl">Aktiv</span><span class="xlbl">Vorne</span><span class="xlbl">Hinten</span>
      ${PRESS.map((p, i) => `<button class="nm${i === CFG.press ? " on" : ""}" data-a="press" data-i="${i}" style="border:0;background:none;padding:6px 0;text-align:left"><i></i>${esc(p.n)}</button>
        <div class="xstep"><button data-a="pr" data-i="${i}" data-k="f" data-d="-1" aria-label="weniger">−</button><span class="xnum">${de(p.f, 2)}</span><button data-a="pr" data-i="${i}" data-k="f" data-d="1" aria-label="mehr">+</button></div>
        <div class="xstep"><button data-a="pr" data-i="${i}" data-k="r" data-d="-1" aria-label="weniger">−</button><span class="xnum">${de(p.r, 2)}</span><button data-a="pr" data-i="${i}" data-k="r" data-d="1" aria-label="mehr">+</button></div>`).join("")}</div>
      <p>${CFG.press > 0 ? `<b data-c="amber">Du fährst „${esc(act.n)}“ (${de(act.f, 2)} / ${de(act.r, 2)} bar) – vor der Straße wieder aufpumpen.</b> ` : ""}Werte in bar, kalt gemessen. Das sind Richtwerte zum Anpassen: Beladung, Reifen und Schlauch/Tubeless entscheiden. Zu wenig Druck = Durchschlag- und Felgenschaden-Gefahr.</p>
      <div class="row"><button class="xbtn" data-a="prReset">Richtwerte zurücksetzen</button></div>
    </div>
    <div class="xcard"><h3>Sektions-Stoppuhr</h3>
      <div class="row"><span class="xnum big grow" id="xtSw">${SW.t0 ? lapTxt(Date.now() - SW.t0) : "0:00,0"}</span><button class="xbtn acc" data-a="lap">${SW.t0 ? "Stopp" : "Start"}</button><button class="xbtn" data-a="lapClear">Löschen</button></div>
      <div>${SW.laps.length ? SW.laps.map((l, i) => `<div class="xlap${l === best && SW.laps.length > 1 ? " best" : ""}"><span>Versuch ${i + 1}</span><span>${lapTxt(l)}${l === best && SW.laps.length > 1 ? " · Bestzeit" : ""}</span></div>`).reverse().join("") : `<p>Zeit für eine Auffahrt oder Sektion stoppen und Versuche vergleichen.</p>`}</div>
    </div>
    <div class="xcard"><h3>Check vor der Tour</h3>
      ${CHECK.map((c, i) => `<button class="xchk${checked[i] ? " on" : ""}" data-a="chk" data-i="${i}"><i>✓</i>${esc(c)}</button>`).join("")}
      <div class="row"><span class="grow xlbl">${CHECK.filter((_, i) => checked[i]).length} / ${CHECK.length} erledigt</span><button class="xbtn" data-a="chkReset">Zurücksetzen</button></div>
    </div>
    <div class="xcard"><h3>Tour &amp; Punkte</h3>
      <p>${T.pts.length ? `${T.on ? "Läuft seit" : "Aufgezeichnet:"} ${hhmm(new Date(T.t0))} · ${de(T.dist / 1000, 1)} km · ${hms(T.move)} Fahrzeit · ↑ ${de(Math.round(T.up))} m · ${T.marks.length} Punkt${T.marks.length === 1 ? "" : "e"} · Vmax ${Math.round(T.vmax)} km/h` : "Noch keine Hardenduro-Tour aufgezeichnet."}</p>
      <div class="row"><button class="xbtn grow" data-a="gpx" ${T.pts.length < 2 ? "disabled style='opacity:.4'" : ""}>Als GPX teilen</button><button class="xbtn" data-a="tourNew" ${T.pts.length ? "" : "disabled style='opacity:.4'"}>Verwerfen</button></div>
    </div>
    <div class="xcard"><h3>Design &amp; Verhalten</h3>
      <div><div class="xlbl" style="margin-bottom:6px">Design der App</div><div class="xseg"><button class="${CFG.design !== "klassik" ? "on" : ""}" data-a="design" data-v="rally">Rally (neu)</button><button class="${CFG.design === "klassik" ? "on" : ""}" data-a="design" data-v="klassik">Klassisch (bisher)</button></div></div>
      <div><div class="xlbl" style="margin-bottom:6px">iPhone hochkant</div><div class="xseg"><button class="${CFG.portrait ? "on" : ""}" data-a="portrait" data-v="1">Hardenduro-Modus</button><button class="${CFG.portrait ? "" : "on"}" data-a="portrait" data-v="0">Hinweis „quer halten“</button></div></div>
      <div><div class="xlbl" style="margin-bottom:6px">Ausprobieren ohne Fahren</div><div class="xseg"><button class="${X.demo ? "on" : ""}" data-a="demo" data-v="1">Demo-Fahrt an</button><button class="${X.demo ? "" : "on"}" data-a="demo" data-v="0">aus</button></div></div>
      <p>Tag-/Nachtfarben, Rotlicht und alles Weitere stellst du wie gewohnt im Setup ein.</p>
    </div>
  </div></div>`;
}
function paint() {
  if (!X.view) return;
  root.classList.toggle("x-light", !$("app").classList.contains("night"));
  if (X.view === "enduro") paintEnduro();
  else { const e = $("xtSw"); if (e && SW.t0) e.textContent = lapTxt(Date.now() - SW.t0); }
}
setInterval(paint, 200);

// ---------------------------------------------------------------- Auswahlblatt
function sheet(title, text, items) {
  closeSheet(); X.sheet = items;
  const el = document.createElement("div"); el.className = "xsheet"; el.dataset.a = "sheetBg";
  el.innerHTML = `<div><h3>${esc(title)}</h3>${text || ""}${items.map((it, i) => `<button class="it${it.acc ? " acc" : ""}" data-a="sheetIt" data-i="${i}"><i>${it.icon || ""}</i><span>${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ""}</span>${it.del ? `<em data-a="sheetDel" data-i="${i}" aria-label="Löschen">✕</em>` : ""}</button>`).join("")}</div>`;
  root.appendChild(el);
}
function closeSheet() { const s = root && root.querySelector(".xsheet"); if (s) s.remove(); X.sheet = null; }

// ---------------------------------------------------------------- Aktionen
function tourStart() {
  if (!T.pts.length) { T = newTour(); T.t0 = Date.now(); }
  T.on = true; X.lastT = 0; X.lastAlt = null; saveTour(); xtoast(T.pts.length ? "Aufzeichnung läuft weiter" : "Tour gestartet – Startpunkt wird gemerkt");
}
function tourMenu() {
  if (!T.on && !T.pts.length) { tourStart(); return; }
  if (!T.on) { sheet("Pausierte Tour", `<p>${fmtDist(T.dist)} · ${hms(T.move)} Fahrzeit – Startpunkt und Spur sind noch gespeichert.</p>`, [
    { icon: "▶", label: "Weiter aufzeichnen", acc: true, fn: tourStart },
    { icon: "⇪", label: "Als GPX teilen", fn: shareGpx },
    { icon: "✚", label: "Neue Tour beginnen", sub: "verwirft die alte Spur und ihre Punkte", fn: confirmNew },
  ]); return; }
  sheet("Tour", `<p>${de(T.dist / 1000, 1)} km · ${hms(T.move)} Fahrzeit · ↑ ${de(Math.round(T.up))} m</p>`, [
    { icon: "▶", label: "Weiter aufzeichnen", acc: true, fn: () => {} },
    { icon: "⏸", label: "Pause", sub: "Spur und Startpunkt bleiben erhalten", fn: () => { T.on = false; T.tEnd = Date.now(); saveTour(); xtoast("Pausiert"); } },
    { icon: "⇪", label: "Beenden und als GPX teilen", sub: "Spur + markierte Punkte", fn: () => { T.on = false; T.tEnd = Date.now(); saveTour(); shareGpx(); } },
    { icon: "✕", label: "Tour verwerfen", sub: "löscht Spur und Punkte", fn: () => confirmNew() },
  ]);
}
function confirmNew() { sheet("Wirklich verwerfen?", "<p>Spur, Startpunkt und markierte Punkte dieser Tour werden gelöscht.</p>", [{ icon: "✕", label: "Ja, verwerfen", fn: () => { T = newTour(); saveTour(); xtoast("Tour verworfen"); if (X.view === "tools") open("tools"); } }, { icon: "←", label: "Abbrechen", acc: true, fn: () => {} }]); }
function markMenu() {
  const g = X.gps; if (!g || !g.fix || Date.now() - g.t > 8000) { xtoast("Kein GPS – Punkt kann nicht gesetzt werden"); return; }
  sheet("Punkt merken", "", Object.keys(MARKS).map((k) => ({ icon: MARKS[k][0], label: MARKS[k][1], fn: () => {
    const n = T.marks.filter((m) => m.k === k).length + 1; T.marks.push({ k, n, lat: +g.lat.toFixed(6), lon: +g.lon.toFixed(6), alt: g.alt != null ? Math.round(g.alt) : null, t: Date.now() }); saveTour(); xtoast(`${MARKS[k][1]} ${n} gemerkt`); } })));
}
function targetMenu() {
  const g = X.gps, dOf = (la, lo) => g && g.fix ? fmtDist(distM(g.lat, g.lon, la, lo)) : "";
  const items = [];
  if (T.pts.length) items.push({ icon: "S", label: "Start", sub: dOf(T.pts[0][0], T.pts[0][1]), acc: T.tgt < 0, fn: () => { T.tgt = -1; saveTour(); } });
  T.marks.forEach((m, i) => items.push({ icon: MARKS[m.k][0], label: `${MARKS[m.k][1]} ${m.n}`, sub: [dOf(m.lat, m.lon), hhmm(new Date(m.t))].filter(Boolean).join(" · "), acc: T.tgt === i, del: true, fn: () => { T.tgt = i; saveTour(); }, rm: () => { T.marks.splice(i, 1); if (T.tgt === i) T.tgt = -1; else if (T.tgt > i) T.tgt--; saveTour(); targetMenu(); } }));
  if (!items.length) { xtoast("Erst „Tour“ starten oder einen Punkt merken"); return; }
  sheet("Wohin zurück?", "<p>Der Pfeil zeigt die Luftlinie zum Ziel, die blaue Spur deinen gefahrenen Weg.</p>", items);
}
function lap() {
  if (SW.t0) { const ms = Date.now() - SW.t0; SW.t0 = 0; SW.laps.push(ms); if (SW.laps.length > 12) SW.laps.shift(); const best = Math.min(...SW.laps); xtoast(`Sektion ${lapTxt(ms)}${SW.laps.length > 1 && ms === best ? " – Bestzeit!" : ""}`); }
  else { SW.t0 = Date.now(); xtoast("Sektion läuft – nochmal tippen stoppt"); }
  LS.set("t7x_sw", SW); if (X.view === "tools") open("tools");
}
function posText() {
  const g = X.gps; if (!g || g.lat == null) return null;
  const la = g.lat.toFixed(5), lo = g.lon.toFixed(5), old = Date.now() - g.t > 15000 || !g.fix;
  return { la, lo, old, url: `https://maps.google.com/?q=${la},${lo}`, txt: `Mein Standort (T7 Nav, ${hhmm(new Date(g.t))}${g.acc ? ", ±" + Math.round(g.acc) + " m" : ""}${g.alt != null ? ", " + Math.round(g.alt) + " m ü. NN" : ""}): ${la}, ${lo}\nhttps://maps.google.com/?q=${la},${lo}` };
}
function sosMenu() {
  const p = posText();
  if (!p) { sheet("Standort", "<p>Noch keine Position – GPS braucht freie Sicht zum Himmel. Im Notfall: <b>112</b> wählen, das iPhone übermittelt den Standort beim Notruf in der Regel automatisch.</p>", [{ icon: "☎", label: "112 anrufen", acc: true, fn: () => { location.href = "tel:112"; } }, { icon: "←", label: "Schließen", fn: () => {} }]); return; }
  sheet("Mein Standort", `<div class="xnum coords">${p.la}, ${p.lo}</div><p>${p.old ? "<b data-c='warn'>Achtung: letzte bekannte Position, gerade kein GPS.</b> " : ""}Dezimalgrad (Breite, Länge) – so kann sie jeder in eine Karten-App eingeben.</p>`, [
    { icon: "⇪", label: "Teilen (WhatsApp, Nachricht …)", acc: true, fn: async () => { try { if (navigator.share) await navigator.share({ text: p.txt }); else { await navigator.clipboard.writeText(p.txt); xtoast("Kopiert – in eine Nachricht einfügen"); } } catch (e) { if (e && e.name !== "AbortError") xtoast("Teilen nicht möglich"); } } },
    { icon: "✉", label: "Als SMS schreiben", fn: () => { location.href = "sms:" + (IOS ? "&" : "?") + "body=" + encodeURIComponent(p.txt); } },
    { icon: "⧉", label: "Kopieren", fn: async () => { try { await navigator.clipboard.writeText(p.txt); xtoast("Standort kopiert"); } catch { xtoast("Kopieren nicht möglich"); } } },
    { icon: "☎", label: "112 anrufen", sub: "Notruf – übermittelt den Standort in der Regel automatisch", fn: () => { location.href = "tel:112"; } },
  ]);
}
function gpxText() {
  const iso = (t) => new Date(t).toISOString(), name = "Hardenduro " + new Date(T.t0 || Date.now()).toLocaleDateString("de-DE");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="T7 Nav" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${esc(name)}</name><time>${iso(T.t0 || Date.now())}</time></metadata>\n`
    + T.marks.map((m) => `<wpt lat="${m.lat}" lon="${m.lon}">${m.alt != null ? `<ele>${m.alt}</ele>` : ""}<time>${iso(m.t)}</time><name>${esc(MARKS[m.k][1] + " " + m.n)}</name></wpt>\n`).join("")
    + `<trk><name>${esc(name)}</name><trkseg>\n` + T.pts.map((p) => `<trkpt lat="${p[0]}" lon="${p[1]}"><ele>${p[2]}</ele><time>${iso(p[3])}</time></trkpt>\n`).join("") + `</trkseg></trk>\n</gpx>\n`;
}
async function shareGpx() {
  if (T.pts.length < 2) { xtoast("Noch keine Spur aufgezeichnet"); return; }
  const d = new Date(T.t0 || Date.now()), fn = `hardenduro-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.gpx`;
  const file = new File([gpxText()], fn, { type: "application/gpx+xml" });
  try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: fn }); return; } } catch (e) { if (e && e.name === "AbortError") return; }
  const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = fn; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); xtoast("GPX gespeichert: " + fn);
}
// Demo-Fahrt: simulierte Geländerunde zum Ausprobieren am Schreibtisch
function demo(on) {
  if (!on) { if (X.demo) clearInterval(X.demo.h); X.demo = null; X.pitch = X.roll = null; X.gps = null; return; }
  if (X.demo) return;
  const s = { lat: 50.9172, lon: 7.9415, alt: 420, hd: 40, i: 0 };
  s.h = setInterval(() => {
    s.i++; const spd = 14 + 10 * Math.sin(s.i / 9) + 6 * Math.sin(s.i / 3.1); s.hd = (s.hd + 9 * Math.sin(s.i / 7) + 3 + 360) % 360;
    const d = Math.max(0, spd) / 3.6 * .5, slope = 14 * Math.sin(s.i / 16) + 6 * Math.sin(s.i / 5);
    s.lat += Math.cos(s.hd * RAD) * d / 110540; s.lon += Math.sin(s.hd * RAD) * d / (111320 * Math.cos(s.lat * RAD)); s.alt += d * Math.tan(slope * RAD);
    X.pitch = slope; X.roll = 9 * Math.sin(s.i / 4.3) + 4 * Math.sin(s.i / 1.7);
    if (T.on && spd > 2) { if (slope > T.maxUp) T.maxUp = slope; if (-slope > T.maxDn) T.maxDn = -slope; }
    onGps({ sim: true, fix: true, lat: s.lat, lon: s.lon, acc: 4, alt: s.alt, spd: Math.max(0, spd), brg: s.hd });
  }, 500);
  X.demo = s;
}
window.T7X = { open, close, demo, state: () => ({ X, T, SW, CFG }), sunTimes, gpxText };

function onClick(e) {
  const el = e.target.closest("[data-a]"); if (!el) return;
  const a = el.dataset.a, i = +el.dataset.i;
  if (X.view === "enduro" && !X.sensAsked && needsAsk() && a !== "sens") askSensors();   // erste Berührung: Sensorfreigabe (iPhone)
  switch (a) {
    case "close": close(); break;
    case "tools": open("tools"); break;
    case "enduro": open("enduro"); if (needsAsk() && !listening) askSensors(); break;
    case "sens": askSensors(); break;
    case "zero": if (X.demo || !X.sens) { xtoast("Kein Neigungssensor aktiv"); break; } X.zero = { p: X.rawP, r: X.rawR }; LS.set("t7x_zero", X.zero); xtoast("Genullt – jetzige Lage gilt als eben"); break;
    case "tour": tourMenu(); break;
    case "mark": markMenu(); break;
    case "target": if (!e.target.closest(".xsheet")) targetMenu(); break;
    case "lap": lap(); break;
    case "lapClear": SW = { t0: 0, laps: [] }; LS.set("t7x_sw", SW); open("tools"); break;
    case "sos": sosMenu(); break;
    case "gpx": shareGpx(); break;
    case "tourNew": if (T.pts.length) confirmNew(); break;
    case "press": CFG.press = i; saveCfg(); open("tools"); break;
    case "pr": { const p = PRESS[i], k = el.dataset.k; p[k] = clamp(Math.round((p[k] + .05 * +el.dataset.d) * 100) / 100, .8, 3.5); LS.set("t7x_press", PRESS); keepScroll(() => open("tools")); break; }
    case "prReset": PRESS = JSON.parse(JSON.stringify(PRESS_DEF)); LS.set("t7x_press", PRESS); keepScroll(() => open("tools")); break;
    case "chk": checked[i] = !checked[i]; LS.set("t7x_check", checked); keepScroll(() => open("tools")); break;
    case "chkReset": checked = {}; LS.set("t7x_check", checked); keepScroll(() => open("tools")); break;
    case "design": if ((CFG.design === "klassik" ? "klassik" : "rally") !== el.dataset.v) { CFG.design = el.dataset.v; saveCfg(); saveTour(); location.reload(); } break;
    case "portrait": CFG.portrait = el.dataset.v === "1"; saveCfg(); syncOrientation(); if (X.view === "tools") keepScroll(() => open("tools")); break;
    case "demo": demo(el.dataset.v === "1"); keepScroll(() => open("tools")); if (X.demo) xtoast("Demo-Fahrt läuft – jetzt „Hardenduro“ öffnen"); break;
    case "sheetDel": { const it = X.sheet && X.sheet[i]; e.stopPropagation(); if (it && it.rm) it.rm(); break; }
    case "sheetIt": { const it = X.sheet && X.sheet[i]; closeSheet(); if (it && it.fn) it.fn(); break; }
    case "sheetBg": if (e.target === el) closeSheet(); break;
  }
}
function keepScroll(fn) { const b = root.querySelector(".xt-body"), y = b ? b.scrollTop : 0; fn(); const n = root.querySelector(".xt-body"); if (n) n.scrollTop = y; }

// ---------------------------------------------------------------- Start
function init() {
  hookApp() || setTimeout(hookApp, 500);
  const gps = $("stGps");
  if (gps && !document.querySelector(".xpill")) {
    const mk = (txt, a, cls) => { const b = document.createElement("button"); b.className = "xpill" + (cls ? " " + cls : ""); b.textContent = txt; b.addEventListener("click", () => { open(a); if (a === "enduro" && needsAsk() && !listening) askSensors(); }); return b; };
    gps.after(mk("Enduro", "enduro", "go"), mk("Tools", "tools"));
  }
  const rot = $("t7rotate");
  if (rot && !rot.querySelector(".xrot")) { const b = document.createElement("button"); b.className = "xrot"; b.textContent = "Hardenduro-Modus öffnen"; b.addEventListener("click", () => { CFG.portrait = true; saveCfg(); syncOrientation(); askSensors(); }); rot.appendChild(b); }
  window.matchMedia("(orientation: portrait)").addEventListener("change", syncOrientation);
  window.addEventListener("resize", () => { if (X.view) paint(); });
  syncOrientation();
  if (/[?&]xdemo=1/.test(location.search)) demo(true);
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
