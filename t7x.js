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
const APK = !!window.Android && !window.T7WEB;   // in der Android-App (WebView): keine tel:/sms:-Links, kein Datei-Download
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

// ---------------------------------------------------------------- Einstellungen & Zustand
const CFG = Object.assign({ design: "klassik", portrait: true, press: 0, zoom: 2, map: "topo" }, LS.get("t7x_cfg", {}));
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
  if ((g.spd || 0) > 3) X.vAvg = X.vAvg ? X.vAvg + (g.spd - X.vAvg) * .03 : g.spd;   // geglättetes Tempo für die Restzeit
  if (T.on) record(g, t);
  updateNav(g);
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
  const sr = t7.setRoute; t7.setRoute = function (json) { try { setRt(typeof json === "string" ? JSON.parse(json) : json); } catch (e) { console.warn("t7x", e); } return sr.apply(this, arguments); };
  const ct = t7.chooseTrack; t7.chooseTrack = function (json) {
    if (!X.view) return ct.apply(this, arguments);
    const j = typeof json === "string" ? JSON.parse(json) : json;
    sheet(`${j.file}: ${j.tracks.length} Strecken`, "", j.tracks.map((t) => ({ icon: String(t.i + 1), label: t.name, sub: de(t.km, 1) + " km", fn: () => { window.Android && window.Android.selectTrack(t.i); } })));
  };
  const lr = t7.libResult; t7.libResult = function (json) {
    try { const j = typeof json === "string" ? JSON.parse(json) : json; if (j && j.seq === LIB_SEQ) { if (libWait) libWait(j.items || []); return; } } catch (e) { console.warn("t7x", e); }
    return lr && lr.apply(this, arguments);
  };
  if (!RT) setRt(LS.get("t7web_route", null));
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
const heading = () => (X.gps && X.gps.fix && X.gps.brg != null && (X.gps.spd || 0) > 4) ? X.gps.brg : (X.head != null ? X.head : X.compass);   // im Stand die letzte Fahrtrichtung halten (Kompass am Lenker ist unruhig)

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
let wl = null;   // Bildschirm im Hardenduro-Modus anlassen (wo das Gerät es erlaubt)
async function wake(on) {
  try { if (on) { if (!wl && navigator.wakeLock) { wl = await navigator.wakeLock.request("screen"); wl.addEventListener("release", () => { wl = null; }); } } else if (wl) { const w = wl; wl = null; await w.release(); } } catch (e) { wl = null; }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && X.view === "enduro") wake(true); });
const isPortrait = () => window.matchMedia("(orientation: portrait)").matches;
function open(view) {
  ensureRoot(); X.view = view; X.sheet = null; root.classList.add("on");
  root.innerHTML = view === "enduro" ? enduroHtml() : toolsHtml();
  if (view === "enduro") { if (!needsAsk()) listenSensors(); }
  wake(view === "enduro"); X.redraw = true; paint();
}
const hasPhone = () => !!$("phone");   // die App hat auf dem Handy eine eigene Fahrer-Ansicht (auch hochkant)
const autoPortrait = () => CFG.portrait && !hasPhone();
function close() {
  if (isPortrait() && autoPortrait()) { if (X.view !== "enduro") open("enduro"); else xtoast("Für Karte & Navigation das iPhone quer drehen"); return; }
  X.view = null; wake(false); if (root) { root.classList.remove("on"); root.innerHTML = ""; }
}
function syncOrientation() {
  const p = isPortrait();
  const ap = autoPortrait();
  document.body.classList.toggle("x-pe", p && ap);
  if (p && ap && !X.view) open("enduro");
  else if (!p && X.view === "enduro" && X.auto) close();
  X.auto = p && ap;
}

// ---------------------------------------------------------------- GPX-Track (aus der App abgegriffen) & Führung
let RT = null, NAV = null, navKey = "";
function nearest(lat, lon, a, b, minD) {   // minD: nicht hinter diese Streckenmarke zurückfallen (Hin-und-zurück-Tracks)   // nächster Punkt auf den Teilstücken a..b des Tracks
  const k = Math.cos(lat * RAD) * 111320, ky = 110540, P = RT.pts; let best = null, bo = 1e18;
  for (let i = a; i < b; i++) {
    const p = P[i], q = P[i + 1], ax = (p[1] - lon) * k, ay = (p[0] - lat) * ky, dx = (q[1] - p[1]) * k, dy = (q[0] - p[0]) * ky, l2 = dx * dx + dy * dy;
    const lo = minD != null && RT.cum[i + 1] > RT.cum[i] ? clamp((minD - RT.cum[i]) / (RT.cum[i + 1] - RT.cum[i]), 0, 1) : 0, t = l2 ? clamp(-(ax * dx + ay * dy) / l2, lo, 1) : 0, x = ax + dx * t, y = ay + dy * t, o = x * x + y * y;
    if (o < bo) { bo = o; best = { i, t }; }
  }
  const p = P[best.i], q = P[best.i + 1], t = best.t;
  return { i: best.i, off: Math.sqrt(bo), d: RT.cum[best.i] + (RT.cum[best.i + 1] - RT.cum[best.i]) * t, lat: p[0] + (q[0] - p[0]) * t, lon: p[1] + (q[1] - p[1]) * t };
}
function setRt(j, keepRev) {
  NAV = null; navKey = "";
  if (!j || !j.pts || j.pts.length < 2) { RT = null; return; }
  let pts = j.pts.map((p) => [+p[0], +p[1]]).filter((p) => isFinite(p[0]) && isFinite(p[1])); if (pts.length < 2) { RT = null; return; }
  const name = j.name || "GPX-Track", rev = keepRev ? !!j.rev : LS.get("t7x_rev", "") === name + "|" + pts.length;
  if (rev) pts = pts.slice().reverse();
  const cum = new Float64Array(pts.length); for (let i = 1; i < pts.length; i++) cum[i] = cum[i - 1] + distM(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
  RT = { name, rev, src: j.pts, srcW: j.wpts || [], pts, cum, L: cum[pts.length - 1], wpts: [], turns: [] };
  for (const w of j.wpts || []) { if (!isFinite(w.lat) || !isFinite(w.lon)) continue; const n = nearest(w.lat, w.lon, 0, pts.length - 1); RT.wpts.push({ name: w.name || "Wegpunkt", lat: w.lat, lon: w.lon, d: n.off < 400 ? n.d : -1 }); }
  RT.wpts.sort((a, b) => a.d - b.d); X.navMode = "gpx";
  // scharfe Richtungswechsel vorab suchen (Richtung 30 m davor gegen 30 m danach)
  let a = 0, b = 0, lastD = -1e9; const N = pts.length;
  for (let i = 1; i < N - 1; i++) {
    while (a < i - 1 && cum[i] - cum[a + 1] >= 30) a++;
    if (b < i + 1) b = i + 1; while (b < N - 1 && cum[b] - cum[i] < 30) b++;
    if (cum[i] - cum[a] < 12 || cum[b] - cum[i] < 12) continue;
    const ang = ((bearing(pts[i][0], pts[i][1], pts[b][0], pts[b][1]) - bearing(pts[a][0], pts[a][1], pts[i][0], pts[i][1]) + 540) % 360) - 180;
    if (Math.abs(ang) < 60) continue;
    const t = RT.turns[RT.turns.length - 1];
    if (t && cum[i] - lastD < 45) { if (Math.abs(ang) > Math.abs(t.ang)) { t.d = cum[i]; t.ang = ang; } } else RT.turns.push({ d: cum[i], ang });
    lastD = cum[i];
  }
}
function reverseRt() { if (!RT) return; const rev = !RT.rev; LS.set("t7x_rev", rev ? RT.name + "|" + RT.pts.length : ""); setRt({ name: RT.name, pts: RT.src, wpts: RT.srcW, rev }, true); xtoast(rev ? "Track wird rückwärts gefahren" : "Track wieder in Originalrichtung"); }
function updateNav(g) {
  if (!RT) { NAV = null; return; }
  const key = g.lat.toFixed(6) + g.lon.toFixed(6); if (key === navKey) return; navKey = key;
  const n = RT.pts.length; let r = null;
  if (NAV && NAV.off < 120) {
    r = nearest(g.lat, g.lon, NAV.i, Math.min(n - 1, NAV.i + 160), NAV.d - 5);   // zuerst vorwärts suchen
    if (r.off > 30 && NAV.i > 0) { const k = nearest(g.lat, g.lon, Math.max(0, NAV.i - 40), NAV.i); if (k.off < r.off - 10) r = k; }
  }   // erst in der Nähe der letzten Stelle suchen (Schleifen, Hin-und-zurück)
  if (!r || r.off > 60) { const f = nearest(g.lat, g.lon, 0, n - 1); if (!r || f.off < r.off - 15) r = f; }
  let j = r.i + 1; while (j < n - 1 && RT.cum[j] < r.d + 70) j++;
  r.ahead = bearing(g.lat, g.lon, RT.pts[j][0], RT.pts[j][1]);
  r.back = bearing(g.lat, g.lon, r.lat, r.lon);
  r.left = RT.L - r.d; r.next = RT.wpts.find((w) => w.d > r.d + 25) || null;
  r.turn = RT.turns.find((t) => t.d > r.d + 8) || null;
  const dW = r.next ? r.next.d - r.d : 1e9, dT = r.turn ? r.turn.d - r.d : 1e9; r.near = Math.min(dW, dT) < 1e9 ? Math.min(dW, dT) : null;
  NAV = r;
}
const offLim = () => clamp(1.5 * ((X.gps && X.gps.acc) || 0), 35, 90);   // ungenaues GPS: später „daneben“ melden
const gpxMode = () => !!RT && X.navMode !== "back";

// ---------------------------------------------------------------- Hardenduro-Ansicht
const ZOOMS = [80, 150, 300, 600, 1200, 2500, 5000, 10000];   // Meter von der Mitte bis zum seitlichen Rand
function enduroHtml() {
  return `<div class="xe">
  <div class="xe-head"><button class="xbtn" data-a="close" aria-label="Schließen">✕</button><b>Hardenduro</b><span class="grow"></span><span class="st" id="xeGps">GPS …</span><span class="st" id="xeClock"></span><button class="xbtn" data-a="tools" aria-label="Werkzeuge">⚙</button></div>
  <div class="xcard xe-top">
    <div class="xe-sp"><span class="xnum" id="xeSpd">--</span><small>KM/H</small></div>
    <div class="c"><span class="xlbl" id="xeHeadL">Kurs</span><span class="xnum" id="xeHead">--</span></div>
    <div class="c"><span class="xlbl">Höhe</span><span class="xnum" id="xeAlt">--</span></div>
  </div>
  <div class="xcard xe-map xcv"><canvas id="xeMap"></canvas>
    <button class="xe-chip" id="xeName" data-a="gpx">Kein Track – tippen zum Laden</button>
    <div class="xe-zoom"><button data-a="zin" aria-label="Hineinzoomen">+</button><button data-a="zout" aria-label="Herauszoomen">−</button><button data-a="mapStyle" id="xeStyle" aria-label="Karte ein/aus">▦</button></div>
    <div class="xe-off" id="xeOff" hidden></div>
  </div>
  <div class="xcard xe-nav" data-a="target">
    <svg class="xe-arrow" id="xeArrow" viewBox="0 0 48 48"><path d="M24 4l14 34-14-8-14 8z" fill="currentColor"/></svg>
    <div class="d"><span class="xlbl" id="xeNavL">Rest bis Ziel</span><span class="xnum" id="xeNavD">--</span></div>
    <div class="s"><b id="xeNavS">–</b><span id="xeNavH"></span></div>
  </div>
  <div class="xcard xe-stats">
    <div><span class="xlbl">Fahrzeit</span><span class="xnum" id="xeTime">--</span></div>
    <div><span class="xlbl">Strecke</span><span class="xnum" id="xeDist">--</span></div>
    <div><span class="xlbl">Aufstieg ≈</span><span class="xnum" id="xeUp">--</span></div>
    <div data-a="sens"><span class="xlbl">Steigung ≈</span><span class="xnum" id="xePitch">--</span></div>
    <div data-a="sens"><span class="xlbl">Schräglage ≈</span><span class="xnum" id="xeRoll">--</span></div>
    <div><span class="xlbl">Sonne noch</span><span class="xnum" id="xeSun">--</span></div>
  </div>
  <div class="xe-btns">
    <button data-a="gpx" class="pri"><i>⌁</i>GPX</button>
    <button data-a="tour" id="xeTour"><i>●</i>Aufnahme</button>
    <button data-a="mark"><i>⚑</i>Punkt</button>
    <button data-a="sos" class="sos"><i>✚</i>Standort</button>
  </div></div>`;
}
function cv(id) { const c = $(id); if (!c) return null; const r = c.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1), w = Math.round(r.width * d), h = Math.round(r.height * d); if (!w || !h) return null; if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } const g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, r.width, r.height); return { g, w: r.width, h: r.height }; }
const css = (k) => getComputedStyle(root).getPropertyValue(k).trim();
const tiltCol = (deg, a, w) => Math.abs(deg) >= w ? "warn" : Math.abs(deg) >= a ? "amber" : "";
function target() {
  if (T.tgt >= 0 && T.marks[T.tgt]) { const m = T.marks[T.tgt]; return { lat: m.lat, lon: m.lon, name: MARKS[m.k][1] + (m.n ? " " + m.n : "") }; }
  if (T.pts.length) return { lat: T.pts[0][0], lon: T.pts[0][1], name: "Start" };
  return null;
}
// Kartenkacheln (Topo, wie in der App; der Service Worker hält sie für unterwegs im Speicher)
const TILE = {}; let tileN = 0, frame = 0;
// iPhone-App und Android-App: der Kachel-Speicher der App (auch ohne Netz, was schon einmal geladen war); Browser: direkt
const tileUrl = (z, x, y) => window.T7IOS ? `t7tiles://tiles/topo/${z}/${x}/${y}.png` : APK ? `https://${"abc"[(x + y) % 3]}.t7tiles.local/topo/${z}/${x}/${y}.png` : `https://tile.opentopomap.org/${z}/${x}/${y}.png`;
function tileImg(z, x, y) {
  const k = `${z}/${x}/${y}`; let t = TILE[k];
  if (t && t.err && Date.now() - t.t0 > 30000) { delete TILE[k]; tileN--; t = null; }   // fehlgeschlagene Kachel später erneut versuchen
  if (!t) { if (tileN > 260) for (const q in TILE) if (TILE[q].u < frame - 3) { delete TILE[q]; tileN--; }   // nur lange nicht gebrauchte Kacheln verwerfen
    t = TILE[k] = new Image(); tileN++; t.t0 = Date.now(); t.onerror = () => { t.err = true; }; if (window.T7WEB && !window.T7IOS) t.crossOrigin = "anonymous";   // Browser/iPhone: nur so legt der Service Worker die Kachel für unterwegs ab
    t.src = tileUrl(z, x, y); }
  t.u = frame;
  return t.err ? false : t.complete && t.naturalWidth ? t : null;
}
const mercX = (lon) => (lon + 180) / 360, mercY = (lat) => (1 - Math.log(Math.tan(lat * RAD) + 1 / Math.cos(lat * RAD)) / Math.PI) / 2;
function drawMap(hd) {
  const c = cv("xeMap"); if (!c) return; const { g, w, h } = c;
  const col = { dim: css("--x-dim"), fg: css("--x-fg"), bg: css("--x-bg"), card: css("--x-card"), acc: css("--x-acc"), line: css("--x-line"), ok: css("--x-ok"), warn: css("--x-warn") };
  const gp = X.gps && X.gps.lat != null ? X.gps : null, nT = T.pts.length;
  const me = gp || (nT ? { lat: T.pts[nT - 1][0], lon: T.pts[nT - 1][1] } : RT ? { lat: RT.pts[0][0], lon: RT.pts[0][1] } : X.lastPos ? { lat: X.lastPos[0], lon: X.lastPos[1] } : null);
  if (!me) { g.fillStyle = col.dim; g.font = "600 14px sans-serif"; g.textAlign = "center"; g.fillText("Warte auf GPS …", w / 2, h / 2); return; }
  let zi = clamp(CFG.zoom, 0, ZOOMS.length - 1);
  if (gp && NAV && gpxMode()) {   // Zoom-Automatik: abseits so weit heraus, dass der Track zu sehen ist; vor Kurve/Wegpunkt hinein
    if (NAV.off > offLim()) while (zi < ZOOMS.length - 1 && ZOOMS[zi] * .8 < NAV.off) zi++;
    else if (zi > 1 && NAV.near != null && NAV.near < 150) zi = 1;
  }
  const zoomM = ZOOMS[zi], sc = (w / 2) / zoomM, rot = -(hd || 0) * RAD, cx = w / 2, cy = h * .62;
  const mx = mercX(me.lon), my = mercY(me.lat), k = sc * 40075016.686 * Math.cos(me.lat * RAD), cr = Math.cos(rot), sr = Math.sin(rot);
  const P = (la, lo) => { const x = (mercX(lo) - mx) * k, y = (mercY(la) - my) * k; return [cx + x * cr - y * sr, cy + x * sr + y * cr]; };
  if (CFG.map !== "aus") {
    let z = clamp(Math.round(Math.log2(k / 256)), 3, 17), n = 2 ** z, ts = k / n; const R = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)); let drawn = 0, errs = 0; frame++;
    while (z > 3 && (2 * R / ts + 1) ** 2 > 42) { z--; n = 2 ** z; ts = k / n; }
    g.save(); g.translate(cx, cy); g.rotate(rot); if (root.classList.contains("x-light") === false) g.globalAlpha = .5;
    for (let tx = Math.floor(mx * n - R / ts); tx <= Math.floor(mx * n + R / ts); tx++) for (let ty = Math.floor(my * n - R / ts); ty <= Math.floor(my * n + R / ts); ty++) {
      if (ty < 0 || ty >= n) continue; const im = tileImg(z, ((tx % n) + n) % n, ty); if (im) { drawn++; g.drawImage(im, (tx / n - mx) * k, (ty / n - my) * k, ts + .6, ts + .6); } else if (im === false) errs++;
    }
    g.restore();
    if (!drawn && errs) { g.font = "700 13px sans-serif"; g.textAlign = "center"; g.fillStyle = col.dim; g.fillText("Karte offline – der Track wird trotzdem geführt", w / 2, 76); }
  }
  g.lineJoin = "round"; g.lineCap = "round";
  const path = (pts, a, b, step) => { g.beginPath(); let first = true; for (let i = a; i <= b; i += step) { const [x, y] = P(pts[i][0], pts[i][1]); if (first) { g.moveTo(x, y); first = false; } else g.lineTo(x, y); } if ((b - a) % step) { const [x, y] = P(pts[b][0], pts[b][1]); g.lineTo(x, y); } };
  if (nT > 1) { path(T.pts, 0, nT - 1, Math.max(1, Math.floor(nT / 900))); g.setLineDash([2, 7]); g.strokeStyle = col.fg; g.lineWidth = 3; g.stroke(); g.setLineDash([]); }
  if (RT) {
    const n = RT.pts.length, step = Math.max(1, Math.floor(2.5 / sc / (RT.L / n || 1))), at = NAV ? NAV.i : 0;
    path(RT.pts, 0, n - 1, step); g.strokeStyle = col.card; g.lineWidth = 9; g.stroke();
    if (at > 0) { path(RT.pts, 0, at, step); g.strokeStyle = col.dim; g.lineWidth = 5; g.stroke(); }
    path(RT.pts, at, n - 1, step); g.strokeStyle = col.acc; g.lineWidth = 5; g.stroke();
    g.font = "800 12px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    for (const wp of RT.wpts) { const [x, y] = P(wp.lat, wp.lon); if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue; g.fillStyle = col.card; g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill(); g.fillStyle = col.acc; g.beginPath(); g.arc(x, y, 4.5, 0, 7); g.fill(); if (zoomM <= 600) { g.font = "700 12px sans-serif"; g.textAlign = "left"; g.lineWidth = 3; g.strokeStyle = col.card; g.strokeText(wp.name.slice(0, 22), x + 10, y); g.fillStyle = col.fg; g.fillText(wp.name.slice(0, 22), x + 10, y); g.textAlign = "center"; g.font = "800 12px sans-serif"; } }
    const dot = (p, ch, c2) => { const [x, y] = P(p[0], p[1]); g.fillStyle = c2; g.beginPath(); g.arc(x, y, 11, 0, 7); g.fill(); g.fillStyle = "#fff"; g.fillText(ch, x, y + 1); };
    dot(RT.pts[n - 1], "Z", col.fg === "#fff" ? col.dim : "#111"); dot(RT.pts[0], "S", col.ok);
    if (gp && NAV && NAV.off > offLim() && gpxMode()) { const [x, y] = P(NAV.lat, NAV.lon); g.setLineDash([6, 6]); g.strokeStyle = col.warn; g.lineWidth = 3; g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke(); g.setLineDash([]); }
  }
  g.font = "800 12px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
  const tg = !gpxMode() ? target() : null;
  if (tg && gp) { const [x, y] = P(tg.lat, tg.lon); g.setLineDash([5, 6]); g.strokeStyle = col.acc; g.lineWidth = 2.5; g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke(); g.setLineDash([]); }
  T.marks.forEach((m, i) => { const [x, y] = P(m.lat, m.lon); g.fillStyle = i === T.tgt && !gpxMode() ? col.acc : col.fg; g.beginPath(); g.arc(x, y, 10, 0, 7); g.fill(); g.fillStyle = col.bg; g.fillText(MARKS[m.k][0], x, y + 1); });
  if (nT && !RT) { const [x, y] = P(T.pts[0][0], T.pts[0][1]); g.fillStyle = col.ok; g.beginPath(); g.arc(x, y, 11, 0, 7); g.fill(); g.fillStyle = "#fff"; g.fillText("S", x, y + 1); }
  g.textBaseline = "alphabetic";
  // eigene Position
  g.fillStyle = col.card; g.beginPath(); g.arc(cx, cy, 17, 0, 7); g.fill(); g.fillStyle = gp && gp.fix ? col.acc : col.dim; g.beginPath(); g.moveTo(cx, cy - 13); g.lineTo(cx + 9, cy + 10); g.lineTo(cx, cy + 5); g.lineTo(cx - 9, cy + 10); g.closePath(); g.fill();
  // Maßstab + Nord
  const bar = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].filter((m) => m * sc <= w * .3).pop() || 20, bx = 10, by = h - 12;
  g.strokeStyle = col.card; g.lineWidth = 6; g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + bar * sc, by); g.stroke(); g.strokeStyle = col.fg; g.lineWidth = 3; g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + bar * sc, by); g.stroke();
  g.font = "800 12px sans-serif"; g.textAlign = "left"; g.lineWidth = 3; g.strokeStyle = col.card; g.strokeText(fmtDist(bar), bx, by - 8); g.fillStyle = col.fg; g.fillText(fmtDist(bar), bx, by - 8);
  g.save(); g.translate(w - 22, h - 24); g.fillStyle = col.card; g.beginPath(); g.arc(0, 0, 15, 0, 7); g.fill(); g.rotate(rot); g.fillStyle = col.warn; g.beginPath(); g.moveTo(0, -11); g.lineTo(5, 0); g.lineTo(-5, 0); g.fill(); g.fillStyle = col.dim; g.beginPath(); g.moveTo(0, 11); g.lineTo(5, 0); g.lineTo(-5, 0); g.fill(); g.restore();
}
const set = (id, txt, c) => { const e = $(id); if (!e) return; if (e.textContent !== txt) e.textContent = txt; if (c !== undefined) { if (c) e.dataset.c = c; else delete e.dataset.c; } };
const etaTxt = (s) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? m + " min" : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} h`; };
function navHint() {
  const dW = NAV.next ? NAV.next.d - NAV.d : 1e9, dT = NAV.turn ? NAV.turn.d - NAV.d : 1e9;
  if (dT < 300 && dT <= dW) return `${Math.abs(NAV.turn.ang) >= 115 ? "Spitzkehre" : "Scharfe Kurve"} ${NAV.turn.ang > 0 ? "rechts" : "links"} in ${fmtDist(dT)}`;
  if (NAV.next) return `${NAV.next.name.slice(0, 26)} in ${fmtDist(dW)}`;
  return `${Math.round(NAV.d / RT.L * 100)} % gefahren` + (X.vAvg > 4 ? ` · noch ca. ${etaTxt(NAV.left / (X.vAvg / 3.6))}` : "");
}
function paintEnduro() {
  const g = X.gps, fresh = g && Date.now() - g.t < 6000, fix = fresh && g.fix;
  set("xeGps", fix ? `GPS ±${Math.round(g.acc || 0)} m` : X.demo ? "DEMO" : "kein GPS", fix ? (g.acc > 25 ? "amber" : "ok") : "warn");
  set("xeClock", hhmm(new Date()));
  set("xeSpd", fix && g.spd != null ? String(Math.round(g.spd)) : "--");
  const hd = heading();
  set("xeHead", hd != null ? String(Math.round(hd) % 360).padStart(3, "0") + "°" : "--"); set("xeHeadL", hd != null ? "Kurs · " + WIND[Math.round(hd / 45) % 8] : "Kurs");
  set("xeAlt", fix && g.alt != null ? de(Math.round(g.alt)) + " m" : "--");
  set("xeName", RT ? `${RT.name}${RT.rev ? " ⇄" : ""} · ${de(RT.L / 1000, 1)} km` : "Kein Track – tippen zum Laden");
  const st = $("xeStyle"); if (st) st.classList.toggle("on", CFG.map !== "aus");
  // Führung
  const ar = $("xeArrow"), off = $("xeOff"), me = fix ? g : null; let dir = null, offTxt = "";
  if (gpxMode()) {
    set("xeNavL", "Rest bis Ziel");
    if (me && NAV) {
      const away = NAV.off > offLim(), done = NAV.left < 30 && !away;
      set("xeNavD", fmtDist(NAV.left));
      set("xeNavS", done ? "Ziel erreicht" : away ? `${fmtDist(NAV.off)} daneben` : "Auf dem Track", done ? "ok" : away ? "warn" : "ok");
      set("xeNavH", away ? "Pfeil zeigt zum Track zurück" : navHint());
      dir = away ? NAV.back : NAV.ahead; if (away) offTxt = `↩ ${fmtDist(NAV.off)} zum Track`;
    } else { set("xeNavD", fmtDist(RT.L)); set("xeNavS", "Warte auf GPS …", ""); set("xeNavH", "Track ist geladen"); }
  } else {
    const tg = target(); set("xeNavL", tg ? "Zurück zu " + tg.name : "Zurück zum Start");
    if (tg && me) { const d = distM(me.lat, me.lon, tg.lat, tg.lon); dir = bearing(me.lat, me.lon, tg.lat, tg.lon); set("xeNavD", fmtDist(d)); set("xeNavS", "Luftlinie " + WINDL[Math.round(dir / 45) % 8], ""); set("xeNavH", "gepunktete Spur = dein Hinweg"); }
    else { set("xeNavD", "--"); set("xeNavS", T.on ? "Warte auf GPS …" : "Kein Track", ""); set("xeNavH", T.pts.length ? "" : "GPX laden oder Aufnahme starten"); }
  }
  if (ar) { ar.style.transform = `rotate(${dir == null ? 0 : Math.round(dir - (hd || 0))}deg)`; ar.style.opacity = dir == null ? .2 : 1; ar.dataset.c = offTxt ? "warn" : ""; }
  if (off) { off.hidden = !offTxt; if (offTxt && off.textContent !== offTxt) off.textContent = offTxt; }
  if (X.redraw || (X.tick = (X.tick | 0) + 1) % 2 === 0) { X.redraw = false; drawMap(hd); }   // Karte 2,5-mal je Sekunde reicht (Akku)
  // Werte
  const p = X.pitch, r = X.roll;
  set("xeTime", T.pts.length || T.on ? hms(T.move) : "--");
  set("xeDist", T.pts.length ? fmtDist(T.dist) : "--");
  set("xeUp", T.pts.length ? de(Math.round(T.up)) + " m" : "--");
  set("xePitch", p == null ? (needsAsk() && !listening ? "antippen" : "--") : (p > .5 ? "+" : p < -.5 ? "−" : "") + Math.abs(Math.round(p)) + "°", p == null ? "" : tiltCol(p, 20, 30));
  set("xeRoll", r == null ? "--" : Math.abs(Math.round(r)) + "°" + (Math.abs(r) < 1.5 ? "" : r > 0 ? " R" : " L"), r == null ? "" : tiltCol(r, 25, 35));
  const dl = daylight();
  set("xeSun", dl ? (dl.left > 0 ? `${Math.floor(dl.left / 3600)}:${String(Math.floor(dl.left / 60) % 60).padStart(2, "0")} h` : "dunkel") : "--", dl ? (dl.left < 0 || dl.tight ? "warn" : dl.left < 5400 ? "amber" : "") : "");
  const tb = $("xeTour"); if (tb) { const h = T.on ? "<i>■</i>Stopp" : T.pts.length ? "<i>●</i>Weiter" : "<i>●</i>Aufnahme"; if (tb.dataset.h !== h) { tb.dataset.h = h; tb.innerHTML = h; tb.className = T.on ? "recon" : ""; } }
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
    <div class="xcard"><h3>Tankanzeige</h3><div id="xtTank" style="display:flex;flex-direction:column;gap:10px">${tkCardBody()}</div></div>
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
      <div class="row"><button class="xbtn grow" data-a="gpxShare" ${T.pts.length < 2 && !T.marks.length ? "disabled style='opacity:.4'" : ""}>Als GPX teilen</button><button class="xbtn" data-a="tourNew" ${T.pts.length ? "" : "disabled style='opacity:.4'"}>Verwerfen</button></div>
    </div>
    <div class="xcard"><h3>Design &amp; Verhalten</h3>
      <div><div class="xlbl" style="margin-bottom:6px">Design der App</div><div class="xseg"><button class="${CFG.design !== "rally" ? "on" : ""}" data-a="design" data-v="klassik">Wie die APK</button><button class="${CFG.design === "rally" ? "on" : ""}" data-a="design" data-v="rally">Rally (dunkle Leiste)</button></div></div>
      <div ${hasPhone() ? "hidden" : ""}><div class="xlbl" style="margin-bottom:6px">iPhone hochkant</div><div class="xseg"><button class="${CFG.portrait ? "on" : ""}" data-a="portrait" data-v="1">Hardenduro-Modus</button><button class="${CFG.portrait ? "" : "on"}" data-a="portrait" data-v="0">Hinweis „quer halten“</button></div></div>
      <div><div class="xlbl" style="margin-bottom:6px">Ausprobieren ohne Fahren</div><div class="xseg"><button class="${X.demo ? "on" : ""}" data-a="demo" data-v="1">Demo-Fahrt an</button><button class="${X.demo ? "" : "on"}" data-a="demo" data-v="0">aus</button></div></div>
      <div><div class="xlbl" style="margin-bottom:6px">Neigungsmesser</div><div class="row"><button class="xbtn grow" data-a="zero">Jetzige Lage als „eben“ setzen</button></div></div>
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
  if (!T.pts.length) { const keep = T.marks || []; T = newTour(); T.marks = keep; T.t0 = Date.now(); }   // vorher gemerkte Punkte bleiben
  T.on = true; X.lastT = 0; X.lastAlt = null; saveTour(); xtoast(T.pts.length ? "Aufnahme läuft weiter" : "Aufnahme gestartet – Startpunkt wird gemerkt");
}
function tourMenu() {
  if (!T.on && !T.pts.length) { tourStart(); return; }
  if (!T.on) { sheet("Pausierte Tour", `<p>${fmtDist(T.dist)} · ${hms(T.move)} Fahrzeit – Startpunkt und Spur sind noch gespeichert.</p>`, [
    { icon: "●", label: "Weiter aufzeichnen", acc: true, fn: tourStart },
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
const LIB_SEQ = -7707; let libWait = null;
async function gpxMenu() {
  const A = window.Android || {}, items = [];
  if (RT) items.push({ icon: "⇄", label: "Track umkehren", sub: RT.rev ? "wird gerade rückwärts gefahren" : "vom Ziel zum Start fahren", fn: reverseRt }, { icon: "✕", label: "Track entfernen", sub: RT.name, fn: () => sheet("Track entfernen?", `<p><b>${esc(RT.name)}</b> wird aus der Führung genommen. Die Datei bleibt in der Bibliothek.</p>`, [{ icon: "✕", label: "Ja, entfernen", fn: () => { A.clearRoute && A.clearRoute(); setRt(null); LS.set("t7x_rev", ""); xtoast("Track entfernt"); } }, { icon: "←", label: "Abbrechen", acc: true, fn: () => {} }]) });
  items.push({ icon: "＋", label: "GPX-Datei importieren", sub: "aus Dateien, AirDrop, Downloads …", acc: !RT, fn: () => { A.pickGpx ? A.pickGpx() : xtoast("Import hier nicht verfügbar"); } });
  if (X.demo) items.push({ icon: "◎", label: "Beispiel-Runde laden", sub: "zum Ausprobieren mit der Demo-Fahrt", fn: sampleRoute });
  // Bibliothek über die Schnittstelle der App (Android: Dateien der App, iPhone/Browser: Browserspeicher)
  let lib = [];
  if (A.libList) lib = await new Promise((res) => { libWait = res; try { A.libList(LIB_SEQ); } catch (e) { res([]); } setTimeout(() => res([]), 2500); });
  libWait = null;
  lib = lib.filter((l) => l && l.path && !l.error).sort((a, b) => (b.date || 0) - (a.date || 0));
  for (const l of lib.slice(0, 20)) items.push({ icon: l.src === "aufnahme" ? "●" : "⌁", label: l.name || String(l.path), sub: [l.src === "aufnahme" ? "Aufnahme" : "Importiert", l.km ? de(l.km, 1) + " km" : "", l.date ? new Date(l.date).toLocaleDateString("de-DE") : ""].filter(Boolean).join(" · "), fn: () => { A.libLoad && A.libLoad(l.path); } });
  sheet("GPX-Track", `<p>${RT ? `Geladen: <b>${esc(RT.name)}</b> · ${de(RT.L / 1000, 1)} km · ${RT.wpts.length} Wegpunkte` : "Noch kein Track geladen."}${lib.length ? " Darunter deine Bibliothek, neueste zuerst." : ""}</p>`, items);
}
function sampleRoute() {
  const pts = [], c = [50.9172, 7.9415]; for (let i = 0; i <= 240; i++) { const a = i / 240 * 2 * Math.PI, r = 520 + 170 * Math.sin(a * 3) + 60 * Math.sin(a * 7); pts.push([+(c[0] + r * Math.cos(a) / 110540 - 520 / 110540).toFixed(6), +(c[1] + r * Math.sin(a) / 70200).toFixed(6)]); }
  const w = (i, name) => ({ lat: pts[i][0], lon: pts[i][1], name });
  const rt = { name: "Beispiel-Runde", pts, wpts: [w(60, "Steile Auffahrt"), w(130, "Bachquerung"), w(200, "Aussicht")] };
  LS.set("t7web_route", rt); window.T7.setRoute(rt);   // wie ein Import: bleibt nach Neuladen geladen
  if (X.demo) X.demo.d = 0;
}
function targetMenu() {
  const g = X.gps, dOf = (la, lo) => g && g.fix ? fmtDist(distM(g.lat, g.lon, la, lo)) : "";
  const items = [];
  if (RT) items.push({ icon: "⌁", label: "Dem GPX-Track folgen", sub: RT.name, acc: gpxMode(), fn: () => { X.navMode = "gpx"; } });
  const back = (fn) => () => { X.navMode = "back"; fn(); };
  if (T.pts.length) items.push({ icon: "S", label: "Zurück zum Start der Aufnahme", sub: dOf(T.pts[0][0], T.pts[0][1]), acc: !gpxMode() && T.tgt < 0, fn: back(() => { T.tgt = -1; saveTour(); }) });
  T.marks.forEach((m, i) => items.push({ icon: MARKS[m.k][0], label: `${MARKS[m.k][1]} ${m.n}`, sub: [dOf(m.lat, m.lon), hhmm(new Date(m.t))].filter(Boolean).join(" · "), acc: !gpxMode() && T.tgt === i, del: true, fn: back(() => { T.tgt = i; saveTour(); }), rm: () => sheet("Punkt löschen?", `<p>${esc(MARKS[m.k][1])} ${m.n} wird gelöscht.</p>`, [{ icon: "✕", label: "Ja, löschen", fn: () => { T.marks.splice(i, 1); if (T.tgt === i) T.tgt = -1; else if (T.tgt > i) T.tgt--; saveTour(); targetMenu(); } }, { icon: "←", label: "Abbrechen", acc: true, fn: targetMenu }]) }));
  if (!items.length) { gpxMenu(); return; }
  sheet("Wohin führen?", "<p>GPX-Track: Pfeil folgt dem Track. Zurück: Pfeil zeigt die Luftlinie, die gepunktete Spur deinen gefahrenen Weg.</p>", items);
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
  if (!p) { sheet("Standort", "<p>Noch keine Position – GPS braucht freie Sicht zum Himmel. Im Notfall: <b>112</b> wählen, das Handy übermittelt den Standort beim Notruf in der Regel automatisch (dafür braucht es irgendein Mobilfunknetz).</p>", (APK ? [] : [{ icon: "☎", label: "112 anrufen", acc: true, fn: () => { location.href = "tel:112"; } }]).concat([{ icon: "←", label: "Schließen", fn: () => {} }])); return; }
  sheet("Mein Standort", `<div class="xnum coords">${p.la}, ${p.lo}</div><p>${p.old ? "<b data-c='warn'>Achtung: letzte bekannte Position, gerade kein GPS.</b> " : ""}Dezimalgrad (Breite, Länge) – so kann sie jeder in eine Karten-App eingeben.</p>`, [
    { icon: "⇪", label: "Teilen (WhatsApp, Nachricht …)", acc: true, fn: async () => { try { if (navigator.share) await navigator.share({ text: p.txt }); else if (window.T7IOS && window.Android.shareFile) window.Android.shareFile("Standort.txt", p.txt, "text/plain", false); else { await navigator.clipboard.writeText(p.txt); xtoast("Kopiert – in eine Nachricht einfügen"); } } catch (e) { if (e && e.name !== "AbortError") xtoast("Teilen nicht möglich"); } } },
    { icon: "⧉", label: "Kopieren", fn: async () => { try { await navigator.clipboard.writeText(p.txt); xtoast("Standort kopiert"); } catch { xtoast("Kopieren nicht möglich"); } } },
  ].concat(APK ? [] : [
    { icon: "✉", label: "Als SMS schreiben", fn: () => { location.href = "sms:" + (IOS ? "&" : "?") + "body=" + encodeURIComponent(p.txt); } },
    { icon: "☎", label: "112 anrufen", sub: "Notruf – braucht irgendein Mobilfunknetz", fn: () => { location.href = "tel:112"; } },
  ]));
}
function gpxText() {
  const iso = (t) => new Date(t).toISOString(), name = "Hardenduro " + new Date(T.t0 || Date.now()).toLocaleDateString("de-DE");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="T7 Nav" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${esc(name)}</name><time>${iso(T.t0 || Date.now())}</time></metadata>\n`
    + T.marks.map((m) => `<wpt lat="${m.lat}" lon="${m.lon}">${m.alt != null ? `<ele>${m.alt}</ele>` : ""}<time>${iso(m.t)}</time><name>${esc(MARKS[m.k][1] + " " + m.n)}</name></wpt>\n`).join("")
    + (T.pts.length ? `<trk><name>${esc(name)}</name><trkseg>\n` + T.pts.map((p) => `<trkpt lat="${p[0]}" lon="${p[1]}"><ele>${p[2]}</ele><time>${iso(p[3])}</time></trkpt>\n`).join("") + `</trkseg></trk>\n` : "") + `</gpx>\n`;
}
async function shareGpx() {
  if (T.pts.length < 2 && !T.marks.length) { xtoast("Noch keine Spur und keine Punkte"); return; }
  const d = new Date(T.t0 || Date.now()), fn = `hardenduro-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.gpx`;
  if (window.T7IOS && window.Android && window.Android.shareFile) { window.Android.shareFile(fn, gpxText(), "application/gpx+xml", false); return; }   // iPhone-App: Teilen-Dialog des Systems
  const file = new File([gpxText()], fn, { type: "application/gpx+xml" });
  try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: fn }); return; } } catch (e) { if (e && e.name === "AbortError") return; }
  if (APK) { xtoast("In der Android-App: Aufnahme über „Menü“ der App speichern und teilen"); return; }
  const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = fn; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); xtoast("GPX gespeichert: " + fn);
}
// Demo-Fahrt: simulierte Geländerunde zum Ausprobieren am Schreibtisch
function demo(on) {
  if (!on) { if (X.demo) clearInterval(X.demo.h); X.demo = null; X.pitch = X.roll = null; X.gps = null; return; }
  if (X.demo) return;
  const s = { lat: 50.9172, lon: 7.9415, alt: 420, hd: 40, i: 0 };
  s.h = setInterval(() => {
    s.i++; const spd = 14 + 10 * Math.sin(s.i / 9) + 6 * Math.sin(s.i / 3.1);
    const d = Math.max(0, spd) / 3.6 * .5, slope = 14 * Math.sin(s.i / 16) + 6 * Math.sin(s.i / 5);
    if (RT) {   // geladenen Track abfahren, zwischendurch kurz daneben (zeigt die Rückführung)
      s.d = ((s.d || 0) + d) % RT.L; let j = 1; while (j < RT.pts.length - 1 && RT.cum[j] < s.d) j++;
      const a = RT.pts[j - 1], b = RT.pts[j], t = (s.d - RT.cum[j - 1]) / ((RT.cum[j] - RT.cum[j - 1]) || 1), side = Math.max(0, Math.sin(s.i / 40) - .8) * 400;
      s.hd = bearing(a[0], a[1], b[0], b[1]); s.lat = a[0] + (b[0] - a[0]) * t + Math.cos((s.hd + 90) * RAD) * side / 110540; s.lon = a[1] + (b[1] - a[1]) * t + Math.sin((s.hd + 90) * RAD) * side / 70200;
    } else { s.hd = (s.hd + 9 * Math.sin(s.i / 7) + 3 + 360) % 360; s.lat += Math.cos(s.hd * RAD) * d / 110540; s.lon += Math.sin(s.hd * RAD) * d / (111320 * Math.cos(s.lat * RAD)); }
    s.alt += d * Math.tan(slope * RAD);
    X.pitch = slope; X.roll = 9 * Math.sin(s.i / 4.3) + 4 * Math.sin(s.i / 1.7);
    if (T.on && spd > 2) { if (slope > T.maxUp) T.maxUp = slope; if (-slope > T.maxDn) T.maxDn = -slope; }
    onGps({ sim: true, fix: true, lat: s.lat, lon: s.lon, acc: 4, alt: s.alt, spd: Math.max(0, spd), brg: s.hd });
  }, 500);
  X.demo = s;
}
window.T7X = { open, close, demo, state: () => ({ X, T, SW, CFG, RT, NAV }), sunTimes, gpxText, sampleRoute };

function onClick(e) {
  const el = e.target.closest("[data-a]"); if (!el) return;
  const a = el.dataset.a, i = +el.dataset.i;
  if (X.view === "enduro" && !X.sensAsked && needsAsk() && a !== "sens") askSensors();   // erste Berührung: Sensorfreigabe (iPhone)
  if ((a === "target" || a === "gpx") && !X.demo && X.gps && X.gps.fix && Date.now() - X.gps.t < 6000 && (X.gps.spd || 0) > 20) { xtoast("Erst anhalten – Listen sind während der Fahrt gesperrt"); return; }
  switch (a) {
    case "close": close(); break;
    case "tools": open("tools"); break;
    case "enduro": open("enduro"); if (needsAsk() && !listening) askSensors(); break;
    case "sens": if (needsAsk() && !listening) askSensors(); break;
    case "gpx": gpxMenu(); break;
    case "zin": X.redraw = true; CFG.zoom = clamp(CFG.zoom - 1, 0, ZOOMS.length - 1); saveCfg(); paint(); break;
    case "zout": X.redraw = true; CFG.zoom = clamp(CFG.zoom + 1, 0, ZOOMS.length - 1); saveCfg(); paint(); break;
    case "mapStyle": X.redraw = true; CFG.map = CFG.map === "aus" ? "topo" : "aus"; saveCfg(); xtoast(CFG.map === "aus" ? "Karte aus – nur Track" : "Topo-Karte an"); break;
    case "zero": if (X.demo || !X.sens) { xtoast("Kein Neigungssensor aktiv"); break; } X.zero = { p: X.rawP, r: X.rawR }; LS.set("t7x_zero", X.zero); xtoast("Genullt – jetzige Lage gilt als eben"); break;
    case "tour": tourMenu(); break;
    case "mark": markMenu(); break;
    case "target": if (!e.target.closest(".xsheet")) targetMenu(); break;
    case "lap": lap(); break;
    case "lapClear": SW = { t0: 0, laps: [] }; LS.set("t7x_sw", SW); open("tools"); break;
    case "sos": sosMenu(); break;
    case "tankPair": tkPair(); break;
    case "tankOff": TK.id = ""; TK.d = null; LS.set("t7x_tank", ""); LS.set("t7x_tankLast", null); tkStart(); document.querySelectorAll(".xtank").forEach((e) => e.remove()); keepScroll(() => open("tools")); break;
    case "gpxShare": shareGpx(); break;
    case "tourNew": if (T.pts.length) confirmNew(); break;
    case "press": CFG.press = i; saveCfg(); open("tools"); break;
    case "pr": { const p = PRESS[i], k = el.dataset.k; p[k] = clamp(Math.round((p[k] + .05 * +el.dataset.d) * 100) / 100, .8, 3.5); LS.set("t7x_press", PRESS); keepScroll(() => open("tools")); break; }
    case "prReset": PRESS = JSON.parse(JSON.stringify(PRESS_DEF)); LS.set("t7x_press", PRESS); keepScroll(() => open("tools")); break;
    case "chk": checked[i] = !checked[i]; LS.set("t7x_check", checked); keepScroll(() => open("tools")); break;
    case "chkReset": checked = {}; LS.set("t7x_check", checked); keepScroll(() => open("tools")); break;
    case "design": if ((CFG.design === "rally" ? "rally" : "klassik") !== el.dataset.v) { CFG.design = el.dataset.v; saveCfg(); saveTour(); location.reload(); } break;
    case "portrait": CFG.portrait = el.dataset.v === "1"; saveCfg(); syncOrientation(); if (X.view === "tools") keepScroll(() => open("tools")); break;
    case "demo": demo(el.dataset.v === "1"); keepScroll(() => open("tools")); if (X.demo) xtoast("Demo-Fahrt läuft – unter GPX die Beispiel-Runde laden"); break;
    case "sheetDel": { const it = X.sheet && X.sheet[i]; e.stopPropagation(); if (it && it.rm) it.rm(); break; }
    case "sheetIt": { const it = X.sheet && X.sheet[i]; closeSheet(); if (it && it.fn) it.fn(); break; }
    case "sheetBg": if (e.target === el) closeSheet(); break;
  }
}
function keepScroll(fn) { const b = root.querySelector(".xt-body"), y = b ? b.scrollTop : 0; fn(); const n = root.querySelector(".xt-body"); if (n) n.scrollTop = y; }


// ---------------------------------------------------------------- Tankanzeige (ESP32 am Serien-Tankgeber, hardware/tank-esp32)
// Der ESP32 schickt Liter über den iPhone-Hotspot an öffentliche MQTT-Server (wie die Gruppenfahrt).
// Hier: kleiner MQTT-über-WebSocket-Empfänger (nur abonnieren), läuft in Safari ohne Bluetooth.
const TK_BROKERS = ["wss://broker.emqx.io:8084/mqtt", "wss://broker.hivemq.com:8884/mqtt"];
const TK = { id: LS.get("t7x_tank", ""), d: LS.get("t7x_tankLast", null), rx: 0, ws: [], warned: false };
function tkCons() { try { const a = JSON.parse(localStorage.getItem("t7app") || "{}"), o = a.profiles && a.profiles[a.profile]; return o && o.cons > 1 ? o.cons : 4.3; } catch { return 4.3; } }
function tkAge() { if (!TK.d) return Infinity; return (Date.now() - (TK.d.ts ? TK.d.ts * 1000 : TK.d.rx || 0)) / 1000; }   // Zeit vom ESP32 (über den Hotspot gestellt), sonst Empfangszeit
function tkLive() { return TK.d && TK.d.l != null && tkAge() < 120; }
function tkLvl() { if (!tkLive()) return "stale"; const d = TK.d; return d.l <= 2 ? "low" : d.l <= (d.res || 4.3) ? "warn" : "ok"; }
function tkTxt() { return tkLive() ? "⛽ " + de(TK.d.l, 1) + " l" : TK.d && TK.d.l == null && tkAge() < 120 ? "⛽ kalibrieren" : "⛽ –"; }
function tkEnc(str) { return new TextEncoder().encode(str); }
function tkPkt(type, body) {   // MQTT-Paket: Kopf + Restlänge (varint) + Inhalt
  const len = []; let n = body.length; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; len.push(b); } while (n);
  const out = new Uint8Array(1 + len.length + body.length); out[0] = type; out.set(len, 1); out.set(body, 1 + len.length); return out;
}
function tkStr(str) { const b = tkEnc(str); return [b.length >> 8, b.length & 255, ...b]; }
function tkConnect(url) {
  let ws; try { ws = new WebSocket(url, "mqtt"); } catch { return; }
  ws.binaryType = "arraybuffer"; TK.ws.push(ws);
  let buf = new Uint8Array(0), ping = 0;
  ws.onopen = () => {
    const cid = "t7nav-" + Math.random().toString(36).slice(2, 10);
    ws.send(tkPkt(0x10, new Uint8Array([...tkStr("MQTT"), 4, 2, 0, 60, ...tkStr(cid)])));
    ws.send(tkPkt(0x82, new Uint8Array([0, 1, ...tkStr("t7nav1/tank/" + TK.id), 0])));
    ping = setInterval(() => { try { ws.send(new Uint8Array([0xc0, 0])); } catch {} }, 30000);
  };
  ws.onmessage = (e) => {
    const add = new Uint8Array(e.data), nb = new Uint8Array(buf.length + add.length); nb.set(buf); nb.set(add, buf.length); buf = nb;
    for (;;) {
      let i = 1, mul = 1, len = 0, b; do { if (i >= buf.length) return; b = buf[i++]; len += (b & 127) * mul; mul *= 128; } while (b & 128);
      if (buf.length < i + len) return;
      const pk = buf.subarray(0, i + len), body = pk.subarray(i); buf = buf.slice(i + len);
      if ((pk[0] >> 4) === 3) {   // PUBLISH
        const tl = (body[0] << 8) | body[1], qos = (pk[0] >> 1) & 3, off = 2 + tl + (qos ? 2 : 0);
        try { tkMsg(JSON.parse(new TextDecoder().decode(body.subarray(off)))); } catch {}
      }
    }
  };
  ws.onclose = () => { clearInterval(ping); TK.ws = TK.ws.filter((w) => w !== ws); if (TK.id) setTimeout(() => { if (TK.id && !TK.ws.some((w) => w.url === ws.url)) tkConnect(url); }, 8000); };
  ws.onerror = () => { try { ws.close(); } catch {} };
}
function tkStart() {
  TK.ws.forEach((w) => { w.onclose = null; try { w.close(); } catch {} }); TK.ws = [];
  if (!TK.id) return;
  if (/[?&]tankdemo=1/.test(location.search)) { let l = 5.2; setInterval(() => { l = Math.max(.5, l - .1); tkMsg({ v: 1, l, p: Math.round(l / 16 * 100), r: l <= 4.3 ? 1 : 0, mv: 900, tank: 16, res: 4.3, kal: 9, ts: Math.floor(Date.now() / 1000) }); }, 1500); return; }
  TK_BROKERS.forEach(tkConnect);
}
function tkMsg(d) {
  if (!d || d.v !== 1) return;
  if (TK.d && d.ts && TK.d.ts && d.ts < TK.d.ts) return;   // zwei Server: ältere Nachricht verwerfen
  d.rx = Date.now(); TK.d = d; LS.set("t7x_tankLast", d);
  if (tkLvl() === "ok") TK.warned = false;
  else if (!TK.warned && (tkLvl() === "warn" || tkLvl() === "low")) { TK.warned = true; xtoast(`Tank: noch ${de(d.l, 1)} l – etwa ${Math.round(d.l / tkCons() * 100)} km`); }
  tkPaint();
}
function tkPaint() {
  const t = tkTxt(), lv = tkLvl();
  for (const e of document.querySelectorAll(".xtank")) { if (e.textContent !== t) e.textContent = t; e.dataset.lv = lv; }
  if (X.view === "tools") { const c = $("xtTank"); if (c) c.innerHTML = tkCardBody(); }
}
function tkCardBody() {
  if (!TK.id) return `<p>Genaue Literanzeige statt der 6 Balken: ein ESP32 (ca. 15 €) am verbauten Tankgeber schickt den Füllstand über den iPhone-Hotspot hierher. Bauanleitung: <b>hardware/tank-esp32</b> im Projekt.</p>
    <div class="row"><button class="xbtn acc grow" data-a="tankPair">Tank-Code eingeben</button></div>`;
  const d = TK.d, live = tkLive(), age = tkAge();
  const head = d && d.l != null
    ? `<div class="kv"><div><span class="xlbl">Im Tank</span><span class="xnum" ${tkLvl() === "low" ? 'data-c="warn"' : tkLvl() === "warn" ? 'data-c="amber"' : ""}>${de(d.l, 1)} l</span></div><div><span class="xlbl">Füllstand</span><span class="xnum">${d.p} %</span></div><div><span class="xlbl">Reichweite</span><span class="xnum">${Math.round(d.l / tkCons() * 100)} km</span></div></div>
      <div class="xtbar"><i style="width:${clamp(d.p, 0, 100)}%"></i><b style="left:${clamp(100 * (d.res || 4.3) / (d.tank || 16), 0, 100)}%"></b></div>`
    : d ? `<p><b>Sensor meldet sich, ist aber noch nicht kalibriert.</b> Im WLAN „T7-Tank-…“ die Seite 192.168.4.1 öffnen und die Kalibrierfahrt an der Tankstelle machen.</p>` : "";
  const st = !d ? "Noch keine Daten – Zündung an und iPhone-Hotspot eingeschaltet?" : live ? `Live · Reichweite mit ${de(tkCons(), 1)} l/100 km aus deinem Profil` : `Letzter Stand vor ${age < 3600 ? Math.round(age / 60) + " min" : Math.round(age / 3600) + " h"} – kein Empfang (Zündung aus oder Hotspot aus?)`;
  return `${head}<p>${st}</p><div class="row"><span class="grow xlbl">Code ${esc(TK.id)}</span><button class="xbtn" data-a="tankPair">Ändern</button><button class="xbtn" data-a="tankOff">Entkoppeln</button></div>`;
}
function tkPair() {
  const v = (prompt("Kopplungs-Code von der ESP32-Seite (8 Zeichen):", TK.id) || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!v) return; if (v.length !== 8) { xtoast("Der Code hat 8 Zeichen"); return; }
  TK.id = v; TK.d = null; LS.set("t7x_tank", v); LS.set("t7x_tankLast", null); tkStart(); tkPaint(); xtoast("Tankanzeige gekoppelt");
}
function tkInit() {
  const h = location.hash.match(/tank=([a-z0-9]{8})/i);
  if (h) { TK.id = h[1].toLowerCase(); LS.set("t7x_tank", TK.id); }
  tkStart();
  setInterval(tkPaint, 5000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && TK.id && !TK.ws.length) tkStart(); });
}
function tkPills() {
  if (!TK.id) return;
  const tools = document.querySelector(".xpill:not(.go)");
  if (tools && !document.querySelector(".xpill.xtank")) { const b = document.createElement("button"); b.className = "xpill xtank"; b.addEventListener("click", () => open("tools")); tools.after(b); }
  const pg = $("phGps");
  if (pg && !$("xPhTank")) { const s = document.createElement("span"); s.id = "xPhTank"; s.className = "pgps xtank"; s.addEventListener("click", (e) => { e.stopPropagation(); open("tools"); }); pg.after(s); }
  tkPaint();
}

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
  setTimeout(phoneButton, 60); setTimeout(phoneButton, 800);
  window.matchMedia("(orientation: portrait)").addEventListener("change", syncOrientation);
  window.addEventListener("resize", () => { if (X.view) { X.redraw = true; paint(); } });
  syncOrientation();
  if (/[?&]xdemo=1/.test(location.search)) demo(true);
  tkInit(); tkPills(); setTimeout(tkPills, 800);
}
// Fahrer-Ansicht der App (Handy): fünfter Knopf „Enduro“ neben Menü, Ziel, Aufnahme, Mehr
function phoneButton() {
  const row = document.querySelector("#phone .pbtns"); if (!row || $("phBEnduro")) return;
  const b = document.createElement("button"); b.id = "phBEnduro"; b.innerHTML = "<span>⛰</span>Enduro";
  b.addEventListener("click", (e) => { e.stopPropagation(); open("enduro"); if (needsAsk() && !listening) askSensors(); });
  row.insertBefore(b, $("phBMore")); row.classList.add("x5");
  tkPills();
  if (X.view === "enduro" && X.auto) { X.view = null; root.classList.remove("on"); root.innerHTML = ""; }   // Fahrer-Ansicht hat Vorrang vor dem automatischen Öffnen
  syncOrientation();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
