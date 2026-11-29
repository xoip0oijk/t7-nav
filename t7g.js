// =============================================================================================
//  T7 Nav – Gruppenfahrt (t7g): Mitfahrer sehen sich gegenseitig, Warnung wenn jemand zurückfällt,
//  Schnellnachrichten, Treffpunkt, Hilfe-Ruf – und der Marc-Spaß (abschaltbar).
//  Beitritt über einen Link (WhatsApp). Standorte laufen verschlüsselt (AES-GCM, Schlüssel nur im Link)
//  über zwei öffentliche, kostenlose MQTT-Server – kein Konto, kein eigener Server nötig.
//  Eigenständig: hängt sich nur an window.T7.update (GPS). app.js / web-bridge.js bleiben unverändert.
// =============================================================================================
(() => {
"use strict";
const $ = (id) => document.getElementById(id);
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const de = (v, d = 0) => Number(v).toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const RAD = Math.PI / 180, R6 = 6371000;
const distM = (a, b, c, d) => { const dLa = (c - a) * RAD, dLo = (d - b) * RAD, h = Math.sin(dLa / 2) ** 2 + Math.cos(a * RAD) * Math.cos(c * RAD) * Math.sin(dLo / 2) ** 2; return 2 * R6 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)); };
const bearing = (a, b, c, d) => { const y = Math.sin((d - b) * RAD) * Math.cos(c * RAD), x = Math.cos(a * RAD) * Math.sin(c * RAD) - Math.sin(a * RAD) * Math.cos(c * RAD) * Math.cos((d - b) * RAD); return (Math.atan2(y, x) / RAD + 360) % 360; };
const fmtDist = (m) => m < 950 ? de(Math.round(m / 10) * 10) + " m" : de(m / 1000, m < 9950 ? 1 : 0) + " km";
const sayDist = (m) => m < 950 ? `${Math.round(m / 50) * 50} Meter` : `${de(m / 1000, 1)} Kilometer`;
const ago = (ms) => ms < 15000 ? "jetzt" : ms < 60000 ? `vor ${Math.round(ms / 1000)} s` : ms < 3600e3 ? `vor ${Math.round(ms / 60000)} min` : "vor über 1 h";
const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const WIND = ["N", "NO", "O", "SO", "S", "SW", "W", "NW"];
const rnd = (n) => { const a = crypto.getRandomValues(new Uint8Array(n)), c = "abcdefghijkmnpqrstuvwxyz23456789"; return Array.from(a, (x) => c[x % c.length]).join(""); };
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const APK = !!window.Android && !window.T7WEB;
const Q = new URLSearchParams(location.search);
const SOLO = !!window.T7G_STANDALONE;   // eigenständige Seite (supermoto.html): eigenes GPS, eigene Karte
const PAGES = "https://xoip0oijk.github.io/t7-nav/" + (SOLO ? "supermoto.html" : "");
const BROKERS = Q.get("gbroker") ? Q.get("gbroker").split(",") : ["wss://broker.emqx.io:8084/mqtt", "wss://broker.hivemq.com:8884/mqtt"];
const PFX = "t7nav1/";
const COLORS = ["#1474ff", "#e5484d", "#12a150", "#f5a524", "#9b51e0", "#00a3bf", "#e8590c", "#d6409f", "#5f6b7a", "#7cb305"];

// ---------------------------------------------------------------- Einstellungen & Zustand
const ME = Object.assign({ uid: "", name: "" }, LS.get("t7g_me", {}));
if (!ME.uid) { ME.uid = rnd(10); LS.set("t7g_me", ME); }
const CFG = Object.assign({ gap: 800, voice: true, sound: true, mark: true, markName: "Marc", gview: "sat" }, LS.get("t7g_cfg", {}));
if (CFG.markName === "Mark") CFG.markName = "Marc";   // er schreibt sich mit c
const saveCfg = () => LS.set("t7g_cfg", CFG);
let GRP = LS.get("t7g_grp", null);   // { id, key, title, t0 }
const S = { members: new Map(), my: null, conns: [], meet: null, demo: null, view: null, sheet: null, seen: new Set(), lastPub: 0, hist: [], log: [], me: { out: false }, key: null, joke: { last: 0, turn: 0, next: 0 }, groupOk: true, outCount: 0 };
const colorOf = (uid) => { let h = 0; for (const c of uid) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; };
// ---------------------------------------------------------------- Bike-Icons: Marke (Farbe) + Typ (Form), keine Original-Logos
const BRANDS = [
  ["ktm", "KTM", "#ff6a00", "#1b1b1b"], ["husq", "Husqvarna", "#f4f6fa", "#0b2a5b"], ["kawa", "Kawasaki", "#64c41f", "#111"], ["yama", "Yamaha", "#1e4bc4", "#f2f2f2"],
  ["honda", "Honda", "#d61f26", "#f4f4f4"], ["suzuki", "Suzuki", "#ffd200", "#1a3fa0"], ["bmw", "BMW", "#f4f6fa", "#1c69d4"], ["ducati", "Ducati", "#d0101b", "#111"],
  ["triumph", "Triumph", "#2a2d33", "#c9a227"], ["gasgas", "GasGas", "#e3001b", "#111"], ["beta", "Beta", "#e2231a", "#1d1d1d"], ["sherco", "Sherco", "#1b4aa8", "#d81e2a"],
  ["aprilia", "Aprilia", "#151515", "#e1251b"], ["harley", "Harley", "#ff7a00", "#111"], ["sonst", "Andere", "#8a96a5", "#2b3138"],
];
const TYPES = [["enduro", "Enduro"], ["sumo", "Supermoto"], ["sport", "Sportler"], ["naked", "Naked"], ["reise", "Reise"], ["cruiser", "Cruiser"]];
// Seitenansichten, Fahrtrichtung rechts, viewBox 0 0 64 40. c1 = Markenfarbe, c2 = Akzent, R = Fahrerfarbe (Helm)
const BODY = {
  enduro: { wr: [13, 31, 8.6], wf: [51, 31, 9], knob: 1, spoke: 1, fork: "M51 31 L45.6 11.5", bar: "M43 10.2 L48 9.4", art: (c1, c2, R, F) => `
    <path d="M13 31 L28.5 27.6" stroke="#3a3e45" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M23.5 23.5 L33.5 22.6 L35.2 29.6 L30.4 32.6 L25 31 Z" fill="#33373e"/><path d="M26 25 L32 24.5 L33 28.5 L27.5 29.5 Z" fill="#4a4f57"/>
    <path d="M34 27.5 Q29.5 20.6 21 18.6 L12 17.6" stroke="#b9c0c8" stroke-width="2" fill="none" stroke-linecap="round"/><path d="M6.5 15.6 L16.5 17.2 L16.2 20.2 L6.8 18.8 Z" fill="#8e969f"/>
    <path d="M28.5 27.6 L30.5 17 L43 13.8" stroke="#5b616a" stroke-width="1.5" fill="none"/>
    <path d="M12 13.6 L27.5 15.6 L25.4 21.2 L18.4 20.2 Z" fill="${c1}"/><path d="M2.5 11.6 L13.5 13 L13 15 L4.2 14 Z" fill="${c1}"/>
    <path d="M30.5 15 L43 13.4 L44.6 16 L40.2 23.4 L32.6 22.4 Z" fill="${c1}"/><path d="M33.4 18.3 L41.6 16.4 L40 19.6 L34.2 20.6 Z" fill="${c2}"/>
    <path d="M14.5 14.2 L34.5 13.8 L33.8 15.9 L15.4 16.4 Z" fill="#17191d"/>
    <path d="M44 17.4 Q50.4 16.2 58.4 18.8 L57.6 20.2 Q50.4 18.4 44.8 19.4 Z" fill="${c1}"/>
    <path d="M45.6 10.8 L48.6 10.2 L50.2 17.8 L47 18.4 Z" fill="${c1}"/><circle cx="48.3" cy="15" r="1" fill="#fff4c2"/>
    ${F}
    <path d="M26.5 14.8 L31.6 20.6 L29.4 26.4" stroke="#272c34" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M26.5 14.8 L32.6 7.6" stroke="#2f353e" stroke-width="4.4" stroke-linecap="round"/><path d="M32.4 8.4 L43.2 10.6" stroke="#2f353e" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="34.4" cy="5.2" r="3.7" fill="${R}"/><path d="M34.6 2.6 L40.2 3.4 L38 4.6" fill="${R}" stroke="${R}" stroke-width=".8"/><rect x="35.2" y="4.6" width="3.4" height="2" rx=".8" fill="#14181e"/>` },
  sumo: { wr: [13, 32, 7.6], wf: [51, 32, 7.6], cast: 1, fork: "M51 32 L45.6 11.8", bar: "M42.8 10.6 L48.2 9.8", art: null },
  sport: { wr: [14, 32, 8], wf: [50.5, 32, 8], cast: 1, fork: "M50.5 32 L45.2 16", bar: "M43.8 15.6 L46.6 15.2", art: (c1, c2, R, F) => `
    <path d="M14 32 L28 29" stroke="#3a3e45" stroke-width="3" stroke-linecap="round"/>
    <path d="M28.5 30.6 L20 31.6" stroke="#9aa1aa" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M9.6 12.6 L26.5 16 L24.6 20.6 L13.6 18.4 Z" fill="${c1}"/><path d="M15.6 15.6 L28.6 17 L28 18.6 L16.4 17.6 Z" fill="#17191d"/>
    <path d="M29 14.6 L42.6 12.4 L52.6 18.4 L51.4 25.6 L42 30.4 L29.6 30.4 L26.6 22.4 Z" fill="${c1}"/>
    <path d="M31 23.6 L45.6 19.6 L49.6 22.4 L40.6 26.4 L32 27.2 Z" fill="${c2}"/><path d="M47.6 19.4 L52.2 19.2 L51.6 21.4 L48.4 21.6 Z" fill="#fff4c2"/>
    <path d="M43 12.6 L47.6 8.8 L52.4 17.6 Z" fill="#a9c9e8" opacity=".75"/>
    <path d="M44.6 21.6 Q50.4 21 55 24.6 L54.4 25.6 Q50 23 45 23.4 Z" fill="${c1}"/>
    ${F}
    <path d="M24.6 15.4 L30.6 21.4 L27.6 26.6" stroke="#272c34" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M24.6 15.4 L36.4 10.4" stroke="#2f353e" stroke-width="4.4" stroke-linecap="round"/><path d="M36.4 11 L44.2 15.4" stroke="#2f353e" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="38.8" cy="8.8" r="3.7" fill="${R}"/><path d="M39.6 7.2 L42.4 8.4 L41.4 10.2 L39 9.8 Z" fill="#14181e"/>` },
  naked: { wr: [14, 32, 8], wf: [50.5, 32, 8], cast: 1, fork: "M50.5 32 L45.2 12.4", bar: "M41.8 10.8 L47.4 10", art: (c1, c2, R, F) => `
    <path d="M14 32 L28.5 28.6" stroke="#3a3e45" stroke-width="3" stroke-linecap="round"/>
    <path d="M24 22.4 L35 21.6 L37 29.4 L31 32.4 L25 30.6 Z" fill="#3a3e45"/><path d="M26.6 24 L33.6 23.6 L34.6 28.4 L28.2 29.4 Z" fill="#5a6069"/>
    <path d="M31 31 Q24 29.8 18.6 26.6" stroke="#b9c0c8" stroke-width="2.2" fill="none" stroke-linecap="round"/><path d="M12.6 24.4 L20.4 25.6 L19.8 28.4 L12.4 27.2 Z" fill="#8e969f"/>
    <path d="M13.4 13.4 L27.6 15.6 L26 19.6 L18 18.6 Z" fill="${c1}"/><path d="M16.4 14.6 L30 15.2 L29.6 17 L17 16.8 Z" fill="#17191d"/>
    <path d="M29.4 14.4 L42.6 12.8 L44.6 17.6 L39.4 22.4 L31 21.6 Z" fill="${c1}"/><path d="M32.4 18.4 L41.8 16.6 L40.2 19.8 L33 20.6 Z" fill="${c2}"/>
    <path d="M45.4 22.6 Q50.4 21.6 55 24 L54.4 25 Q50.2 23.2 46 24 Z" fill="${c1}"/>
    <circle cx="46.6" cy="15.6" r="2.6" fill="#e9edf2" stroke="#2b3038" stroke-width="1.1"/>
    ${F}
    <path d="M26.4 15.2 L31.6 21 L29.6 26.6" stroke="#272c34" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M26.4 15.2 L31.4 6.8" stroke="#2f353e" stroke-width="4.4" stroke-linecap="round"/><path d="M31.4 7.6 L42 10.6" stroke="#2f353e" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="32.6" cy="4.4" r="3.7" fill="${R}"/><path d="M33.6 3 L36.6 4 L35.8 6 L33.2 5.8 Z" fill="#14181e"/>` },
  reise: { wr: [13, 31.6, 8.4], wf: [51, 31, 9], knob: 1, spoke: 1, fork: "M51 31 L45.4 12", bar: "M42.4 9.6 L47.8 8.8", art: (c1, c2, R, F) => `
    <path d="M13 31.6 L28.6 27.8" stroke="#3a3e45" stroke-width="2.8" stroke-linecap="round"/>
    <path d="M24 22.6 L34.6 21.6 L36.4 29.4 L30.6 32.6 L25 31 Z" fill="#33373e"/><path d="M33.6 30.6 L36.4 33.4 L44 31.6 L40 28 Z" fill="#4a4f57"/>
    <path d="M30 29 Q22 27.4 16.4 22.4" stroke="#b9c0c8" stroke-width="2.2" fill="none" stroke-linecap="round"/>
    <rect x="2.6" y="16.6" width="12.4" height="10" rx="2" fill="#2b2f36"/><rect x="4" y="18" width="9.6" height="1.6" rx=".8" fill="#4b515a"/>
    <path d="M11.4 12.6 L28 14.6 L26 21 L17.6 19.6 Z" fill="${c1}"/><path d="M5 11.4 L13 12.4 L12.6 14.2 L6 13.6 Z" fill="#3a3e45"/>
    <path d="M29 13.4 L43.6 11 L46.4 16 L41.2 23.4 L31.4 22.4 Z" fill="${c1}"/><path d="M32 18.4 L42.6 15.8 L40.8 19.8 L33 20.8 Z" fill="${c2}"/>
    <path d="M14 13.4 L34 13 L33.4 15.2 L15 15.6 Z" fill="#17191d"/>
    <path d="M43.6 11.6 L50.6 13.6 L50 17 L45 16 Z" fill="${c1}"/><path d="M46.6 13.4 L49.8 14.2 L49.4 15.8 L46.4 15.2 Z" fill="#fff4c2"/>
    <path d="M44 10.4 L46.4 4 L48.6 4.6 L47.6 11 Z" fill="#a9c9e8" opacity=".8"/>
    <path d="M46.8 17.6 Q51.6 17 56.6 19.4 L55.8 20.6 Q51.4 18.8 47.4 19.4 Z" fill="${c1}"/>
    ${F}
    <path d="M25.6 14 L31 20.4 L29 26" stroke="#272c34" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M25.6 14 L30.6 5.6" stroke="#2f353e" stroke-width="4.4" stroke-linecap="round"/><path d="M30.6 6.4 L42 9.6" stroke="#2f353e" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="31.8" cy="3.4" r="3.6" fill="${R}"/><path d="M32 1 L37.4 1.6 L35.4 2.8" fill="${R}" stroke="${R}" stroke-width=".8"/><rect x="32.6" y="2.8" width="3.4" height="2" rx=".8" fill="#14181e"/>` },
  cruiser: { wr: [12, 31.6, 8.2], wf: [53, 31.6, 7.8], fat: 1, spoke: 1, fork: "M53 31.6 L44.4 12.6", bar: "M44.6 11.2 L39.4 9.6", chrome: 1, art: (c1, c2, R, F) => `
    <path d="M12 31.6 L27 29.6" stroke="#3a3e45" stroke-width="3" stroke-linecap="round"/>
    <path d="M24.4 21.6 L29.6 20.6 L33 27.6 L28 30.2 Z" fill="#9aa2ab"/><path d="M29.6 20.6 L35 21.6 L36 28.6 L33 27.6 Z" fill="#b8bfc7"/><circle cx="31" cy="28.4" r="2.6" fill="#7d858e"/>
    <path d="M30 30.6 L5 31.8" stroke="#c9cfd6" stroke-width="2.2" stroke-linecap="round"/><path d="M29 28.6 L6 29.2" stroke="#c9cfd6" stroke-width="2" stroke-linecap="round"/>
    <path d="M2.6 27 Q6 18.6 18.6 20.6 L18 23 Q8.6 21.6 5.2 27.6 Z" fill="${c1}"/>
    <path d="M14 19.4 Q20 23.6 27.4 19.8 L27 21.6 Q20 25 14.4 21.4 Z" fill="#17191d"/>
    <path d="M26 18.6 Q33 13.6 41.6 16.6 L39 21 L28 21.4 Z" fill="${c1}"/><path d="M29 18.6 Q34 16.2 39.6 17.6 L38.6 19.4 L29.6 19.8 Z" fill="${c2}"/>
    <path d="M47.6 26 Q53 21.4 59.4 25.4 L58.4 26.6 Q53 23.4 48.4 27 Z" fill="${c1}"/>
    <circle cx="46.2" cy="15.6" r="2.4" fill="#e9edf2" stroke="#8d949c" stroke-width="1.2"/>
    ${F}
    <path d="M23 19 L33.6 21.4 L39.6 25.4" stroke="#272c34" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M23 19 L25.6 9.4" stroke="#2f353e" stroke-width="4.4" stroke-linecap="round"/><path d="M25.8 10.4 L39.4 9.8" stroke="#2f353e" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="26.2" cy="6.6" r="3.6" fill="${R}"/><path d="M27.2 5.4 L30 6.2 L29.4 7.8 L27 7.6 Z" fill="#14181e"/>` },
};
BODY.sumo.art = (c1, c2, R, F) => BODY.enduro.art(c1, c2, R, F).replace(/<path d="M44 17\.4 Q50\.4 16\.2 58\.4 18\.8 L57\.6 20\.2 Q50\.4 18\.4 44\.8 19\.4 Z" fill="[^"]*"\/>/, `<path d="M45 24.4 Q51 22 57.4 25.2 L56.6 26.4 Q51 23.6 45.8 25.8 Z" fill="${c1}"/>`).replace(/translate\(0 0\)/, "");
const bikeOf = (k) => { const [b, t] = String(k || "").split("."); return { b: BRANDS.find((x) => x[0] === b) || null, t: BODY[t] ? t : "enduro" }; };
// Rad im Illustrations-Stil: Reifen (Stollen oder Straße), Felge, viele Speichen oder Gussspeichen, Nabe, Bremsscheibe/Kettenrad
function wheel2(x, y, r, o) {
  const f = (v) => v.toFixed(2), tw = r * (o.road ? .2 : .17), rim = r - tw - .2;
  let w = `<circle cx="${x}" cy="${y}" r="${f(r - tw / 2)}" fill="none" stroke="#24262a" stroke-width="${f(tw)}"/>`;
  if (!o.road) { const n = Math.round(r * 2.6); w += `<circle cx="${x}" cy="${y}" r="${f(r + .25)}" fill="none" stroke="#24262a" stroke-width="${f(r * .09)}" stroke-dasharray="${f(2 * Math.PI * r / n * .55)} ${f(2 * Math.PI * r / n * .45)}"/>`; }
  w += `<circle cx="${x}" cy="${y}" r="${f(r - tw * .95)}" fill="none" stroke="#3b3e44" stroke-width="${f(r * .025)}"/>`;
  w += `<circle cx="${x}" cy="${y}" r="${f(rim)}" fill="none" stroke="${o.rimC || "#2d3035"}" stroke-width="${f(r * .07)}"/>`;
  if (o.cast) w += [0, 72, 144, 216, 288].map((a) => { const t = (a + 10) * Math.PI / 180, t2 = t + .22; return `<path d="M${x} ${y} L${f(x + Math.cos(t) * rim)} ${f(y + Math.sin(t) * rim)} L${f(x + Math.cos(t2) * rim)} ${f(y + Math.sin(t2) * rim)} Z" fill="${o.rimC || "#2d3035"}"/>`; }).join("");
  else w += Array.from({ length: 32 }, (_, i) => { const t = i * Math.PI / 16, h = r * .16, t0 = t + (i % 2 ? .5 : -.5); return `<path d="M${f(x + Math.cos(t0) * h)} ${f(y + Math.sin(t0) * h)} L${f(x + Math.cos(t) * rim)} ${f(y + Math.sin(t) * rim)}"/>`; }).join("").replace(/<path /g, `<path stroke="#4a4e55" stroke-width="${f(r * .018)}" `);
  if (o.disc) w += `<circle cx="${x}" cy="${y}" r="${f(r * .42)}" fill="#a7adb4" stroke="#7d838b" stroke-width="${f(r * .03)}"/><circle cx="${x}" cy="${y}" r="${f(r * .36)}" fill="none" stroke="#6d737b" stroke-width="${f(r * .05)}" stroke-dasharray="${f(r * .06)} ${f(r * .07)}"/><path d="M${f(x + r * .1)} ${f(y - r * .46)} l${f(r * .26)} ${f(-r * .05)} l${f(r * .1)} ${f(r * .3)} l${f(-r * .26)} ${f(r * .05)} Z" fill="#c7262e"/>`;
  if (o.spr) w += `<circle cx="${x}" cy="${y}" r="${f(r * .38)}" fill="${o.spr}" stroke="#2b2d31" stroke-width="${f(r * .06)}" stroke-dasharray="${f(r * .05)} ${f(r * .045)}"/><circle cx="${x}" cy="${y}" r="${f(r * .22)}" fill="#3a3d42"/>`;
  w += `<circle cx="${x}" cy="${y}" r="${f(r * .17)}" fill="#c3c8ce" stroke="#6f757d" stroke-width="${f(r * .03)}"/><circle cx="${x}" cy="${y}" r="${f(r * .07)}" fill="#3a3d42"/>`;
  return w;
}
// Geländemaschine im Stil flacher Bike-Illustrationen (viewBox 0 0 120 72), Enduro und Supermoto
function dirtSvg(c1, c2, frameC, forkC, sumo, v) {
  v = v || {};
  const wr = sumo ? 15.5 : 18, wy = sumo ? 55 : 52.5, R = [26, wy], Fw = [95, wy];
  const metal = "#c9ced4", dark = "#2a2c30";
  return `
  <ellipse cx="60" cy="${wy + wr + .6}" rx="44" ry="2.2" fill="#000" opacity=".28"/>
  ${wheel2(R[0], R[1], wr, { road: sumo, spr: c2 === "#111" || c2 === "#1b1b1b" ? frameC : "#d8dde2", cast: sumo, rimC: sumo ? c2 : null })}
  ${wheel2(Fw[0], Fw[1], wr, { road: sumo, disc: 1, cast: sumo, rimC: sumo ? c2 : null })}
  <path d="M${R[0]} ${R[1]} L55 46.5 L57.5 50 L${R[0]} ${R[1] + 2.5} Z" fill="${metal}" stroke="#8f959c" stroke-width=".6"/>
  <path d="M${R[0] + 4} ${R[1] - 6.6} L52 44.6 M${R[0] + 4} ${R[1] + 6.4} L52 50" stroke="#1f2124" stroke-width=".9"/>
  <path d="M60 51 Q68 60 74 52 Q79 44 82 36 L78.5 35 Q75.5 43 71 49 Q66 54 61 47 Z" fill="${metal}" stroke="#8f959c" stroke-width=".6"/>
  <path d="M51 36 L68 34 L70.5 40 L69 53 L62 56.5 L53 55 L49 46 Z" fill="#8d939a"/>
  <path d="M53 38 L66 36.6 L67 42 L54.5 43.4 Z" fill="#5d636b"/><path d="M54 39.6 h11 M54.4 41.2 h11" stroke="#3f444b" stroke-width=".7"/>
  <circle cx="58" cy="49" r="4.6" fill="#a6acb3" stroke="#6b7179" stroke-width=".8"/><circle cx="58" cy="49" r="1.6" fill="#6b7179"/>
  <path d="M82 22 L69 47 M80 23 L62 33 L51 38" stroke="${frameC}" stroke-width="3" fill="none" stroke-linejoin="round" stroke-linecap="round"/>
  <path d="M51 38 L45 31 L36 30" stroke="${frameC}" stroke-width="2" fill="none" stroke-linecap="round"/>
  <path d="M18 27.2 L44 33 L42.6 37.8 L16.8 31.4 Z" fill="${metal}" stroke="#8f959c" stroke-width=".6"/><path d="M16 26.6 L19.4 27.4 L18.2 32.2 L14.8 31.4 Z" fill="#7d838b"/>
  <path d="M29 24.6 L56 26.4 L58 31 L47 37.4 L40 36 L34 31 Z" fill="${c1}" stroke="rgba(0,0,0,.18)" stroke-width=".5"/>
  <path d="M38 30.4 L54 30 L49 34.6 L41 34.4 Z" fill="${c2}"/><path d="M41.6 32 h6" stroke="#fff" stroke-width=".9" opacity=".7"/>
  <path d="M6 20.6 L31 25.2 L30 27.8 L9 24.4 Z" fill="${c1}" stroke="rgba(0,0,0,.18)" stroke-width=".5"/><path d="M22 23.6 L30.4 25.2 L29.8 26.6 L21.4 25.2 Z" fill="${c2}"/>
  <path d="M33 22.6 Q50 19.6 72 19.2 L72.6 22.4 Q52 23.4 34 26 Z" fill="#1d1f23"/><path d="M38 22.6 L68 20.8" stroke="#34373c" stroke-width=".6" stroke-dasharray="1.6 1.2"/>
  <path d="M62 33 L74 30.6 L77 40 L67 44 Z" fill="#3a3e45"/><path d="M64 34.4 L73 32.6 M64.8 37 L74 35 M65.6 39.6 L74.8 37.6" stroke="#262a30" stroke-width=".8"/>
  <path d="M58 21.6 L79.6 20.4 L83.4 26 L76 39 L64 41.4 L60.6 32 Z" fill="${c1}" stroke="rgba(0,0,0,.18)" stroke-width=".5"/>
  <path d="M63 31 L80.6 26 L77.4 32.6 L64.6 36.4 Z" fill="${c2}"/><path d="M66 30.6 L77 27.6" stroke="#fff" stroke-width="1" opacity=".75"/>
  <path d="M65 19.6 L77 18.6 L78.4 21 L66 22.2 Z" fill="${c2}" opacity=".9"/>
  <path d="M80.6 17 L88.2 36.6" stroke="${forkC}" stroke-width="4.6" stroke-linecap="round"/><path d="M87.6 35.6 L${Fw[0]} ${Fw[1]}" stroke="#d3d8dd" stroke-width="2.6" stroke-linecap="round"/>
  <path d="M78.6 18.4 L84 16.4 M79.6 21.6 L85.6 19.6" stroke="${dark}" stroke-width="1.8" stroke-linecap="round"/>
  <path d="M74 13.4 L83.6 11.6" stroke="${dark}" stroke-width="2" stroke-linecap="round"/><path d="M76.6 13 L79.4 17.6" stroke="${dark}" stroke-width="1.4"/><path d="M83 11.8 L86.6 13.8" stroke="#55595f" stroke-width="1.1"/>
  ${v.naked ? `<circle cx="88" cy="21" r="4.6" fill="#e8ecf0" stroke="#2a2c30" stroke-width="1.4"/><circle cx="88" cy="21" r="2.6" fill="#f6f1d0"/>`
    : v.adv ? `<path d="M80 9 L84 1.6 L88.6 2.4 L86.4 12 Z" fill="#a9c9e8" opacity=".85"/><path d="M82 11.6 L92 13 L96.6 19.4 L91 25.6 L84.6 24.6 Z" fill="${c1}" stroke="rgba(0,0,0,.2)" stroke-width=".5"/><path d="M89 17 L94.4 18.6 L92 21.6 L88.6 21 Z" fill="#f6f1d0"/><path d="M91 23 L101 26 L99 28.6 L90.4 26.6 Z" fill="${c1}"/>`
    : `<path d="M83.6 14.4 L89.6 13.6 L92.6 29.6 L87.4 30.4 Z" fill="${c1}" stroke="rgba(0,0,0,.2)" stroke-width=".5"/><path d="M86.4 19.6 L90.6 19 L91.2 22.6 L87 23.2 Z" fill="#f6f1d0"/><path d="M85 16.4 L90 15.8" stroke="${c2}" stroke-width="1.2"/>`}
  ${v.adv ? `<rect x="4" y="27" width="22" height="16" rx="3" fill="#2b2f36"/><rect x="6.4" y="29.4" width="17.2" height="2.2" rx="1.1" fill="#4b515a"/><path d="M58 18.6 L80 17.4 L84 24 L66 26 Z" fill="${c1}"/>` : ""}
  ${sumo ? `<path d="M84 ${wy - wr - 1.6} Q95 ${wy - wr - 4.6} 107 ${wy - wr + 1.4} L106 ${wy - wr + 2.8} Q95 ${wy - wr - 2.2} 85 ${wy - wr + .4} Z" fill="${c1}" stroke="rgba(0,0,0,.2)" stroke-width=".5"/>`
    : `<path d="M84.6 31.6 Q97 30.4 113.6 35.4 L112.6 37.4 Q97 33.6 85.4 34.4 Z" fill="${c1}" stroke="rgba(0,0,0,.2)" stroke-width=".5"/><path d="M98 32.6 L110 35.4" stroke="${c2}" stroke-width="1"/>`}`;
}
function sportSvg(c1, c2, forkC) {
  const wr = 15.5, wy = 55, metal = "#c9ced4";
  return `
  <ellipse cx="60" cy="${wy + wr + .6}" rx="44" ry="2.2" fill="#000" opacity=".28"/>
  ${wheel2(25, wy, wr, { road: 1, cast: 1, rimC: c2, spr: "#d8dde2" })}${wheel2(94, wy, wr, { road: 1, cast: 1, rimC: c2, disc: 1 })}
  <path d="M25 ${wy} L55 48 L57 52.4 L25 ${wy + 2.6} Z" fill="#3a3d42" stroke="#22252a" stroke-width=".6"/>
  <path d="M52 52 L40 56 L33 57" stroke="${metal}" stroke-width="3.6" stroke-linecap="round"/><path d="M30 55.6 L40 53.6 L41 58 L31 59.6 Z" fill="#8f959c"/>
  <path d="M8 24 L34 31.4 L33 37 L12 30 Z" fill="${c1}" stroke="rgba(0,0,0,.2)" stroke-width=".5"/><path d="M8 24 L13 25.6 L12.6 28.4 L8.6 27 Z" fill="#c7262e"/>
  <path d="M26 30 L44 31.6 L44 34.4 L27 33.4 Z" fill="#1d1f23"/>
  <path d="M44 27.4 Q56 21 68 22.6 L70 31 L46 34 Z" fill="${c1}" stroke="rgba(0,0,0,.2)" stroke-width=".5"/>
  <path d="M42 34 L66 30 L84 22.6 Q98 24 104 36 L100 44 L86 52 L60 56 L46 55 L40 44 Z" fill="${c1}" stroke="rgba(0,0,0,.2)" stroke-width=".5"/>
  <path d="M47 44 L84 34.6 L96 38 L84 45 L52 50 Z" fill="${c2}"/><path d="M52 46.4 L82 39.4" stroke="#fff" stroke-width="1.2" opacity=".75"/>
  <path d="M84 22.6 L92 14 Q99 19 104 34 Q96 25 84 22.6 Z" fill="#a9c9e8" opacity=".8"/>
  <path d="M96.4 30 L103 33.6 L101.6 36.4 L95.4 33.6 Z" fill="#f6f1d0"/>
  <path d="M88 32 L91.4 46" stroke="${forkC}" stroke-width="4.2" stroke-linecap="round"/><path d="M91 45 L94 ${wy}" stroke="#d3d8dd" stroke-width="2.6" stroke-linecap="round"/>
  <path d="M82 27 L88 28.4" stroke="#2a2c30" stroke-width="2" stroke-linecap="round"/>
  <path d="M84 ${wy - wr - .6} Q94 ${wy - wr - 3.6} 104 ${wy - wr + 1.6} L103 ${wy - wr + 2.8} Q94 ${wy - wr - 1.4} 85 ${wy - wr + 1.2} Z" fill="${c1}"/>`;
}
// Straßenmaschine: Motorrad-Icon aus Noto Emoji (Google, Apache-2.0, siehe lib/LICENSES.md), in Markenfarben umgefärbt
const shade = (h, f) => { const n = parseInt(h.slice(1), 16), c = (v) => Math.max(0, Math.min(255, Math.round(v * f))); return "#" + [n >> 16, (n >> 8) & 255, n & 255].map((v) => c(v).toString(16).padStart(2, "0")).join(""); };
const notoMoto = (c1, c1d) => `<path fill="#878787" d="m119.33 107.28l-5.75-2.52c-.04-.31-.09-.62-.17-.92c-.43-1.67-2.01-3.7-4.62-4.29l-.53-7.49l-5.6.32l.7 7.97c-2.08 1.14-3.04 3.15-2.97 5.46l-5.88 4.77l3.5 4.39l4.73-3.98c1.18.91 2.73 1.67 4.65 1.56c2.31-.13 3.89-1.33 4.87-2.55l5.09 2.73z"/><path fill="#4d453c" d="M105.39 85.39c-9.85.66-18.45 9.14-18.33 19.79c.13 11.2 8.72 19.15 19.6 19.15c10.63 0 19.46-7.83 19.28-19.73c-.19-12.91-10.18-19.91-20.55-19.21m1.53 31.24c-6.04-.06-10.63-4.84-11.2-10.05c-.76-6.97 3.61-12.04 9.8-12.54c6.43-.51 11.77 3.31 12.47 10.18s-4.71 12.48-11.07 12.41m-66.81-11.52C39.06 91.72 28.02 87.3 20 87.8c-9.16.58-17.65 7.28-17.5 18.71c.13 10.05 6.43 17.94 19.32 17.94c10.32.01 19.05-9.6 18.29-19.34m-18.74 12.72c-7.77.14-12.25-4.39-12.32-11.19c-.06-6.37 5.15-11.9 11.71-11.71c6.3.18 10.94 3.75 11.71 10.37s-4.23 12.41-11.1 12.53"/><path fill="#858585" d="M20.7 97.29c-5.09-.27-9.55 3.24-9.61 9.67c-.06 6.81 6.11 9.16 9.67 9.23s9.17-2.54 9.35-8.84c.2-6.69-3.43-9.75-9.41-10.06"/><path fill="${c1d}" d="M7.15 90.03c.37.65 4.52.32 7.7 1.72c2.07.91 4.33 3.31 4.01 6.62s-.95 6.36-.95 6.36l5.85 1.91s2.29-5.15 3.56-6.49s4.14-4.01 8.34-3.44c3.23.44 6.87 3.37 6.87 3.37s-2.29-13.87-2.55-14c-.25-.13-12.85.51-12.85.51s-5.73-2.35-11.58-.89c-5.86 1.47-8.66 3.89-8.4 4.33"/><path fill="#e1d9dc" d="m25.92 83.99l-6.04 18.33s-2.31.01-3.18 3.18c-.7 2.55 1.02 4.2 2.61 4.64c1.88.53 4.31-.31 4.9-2.48c.76-2.8-.76-4.07-.76-4.33s6.74-18.83 6.74-18.83z"/><path fill="#484d51" d="m112.51 71.62l7.21 6.37s1.61-2.58 1.61-2.83c0-.26-4.83-6.37-4.83-6.37z"/><path fill="#2f2f2f" d="m46.8 98.53l10.87 12.26l21.15-.1l12.95-3.86L90 99.91l-10.48-4.94s5.24-14.83 4.15-15.32s-13.34-8.7-13.34-8.7L47.1 78.76z"/><path fill="#5e6268" d="M91.1 81.84s-3.58 3.26-5.66 6.15c-1.46 2.04-1.87 4.4-1.87 4.4l3.06 1.38s1.85-4.24 6.18-6.76c4.97-2.9 8.75-2.53 9.34-1.25s-1.85 1.71-5.34 5.34c-2.57 2.67-3.95 5.24-3.95 5.24s11.57 4.74 11.57 5.34c0 .59-2.08 6.52-2.08 6.52l-13.15-3.16s-8.5-2.57-9.39 0s3.06 4.05 3.06 4.05l-3.66 2.37l-11.37-4.94s-.67-3.14 2.87-10.08c5.35-10.51 13.34-15.82 13.34-15.82z"/><path fill="${c1d}" d="M92.54 82.37s9.81-4.21 13.93-6.05c6.45-2.87 13.05-6.57 14.23-7.27c2.13-1.27 2.11-2.46 1.52-2.95s-2.17.2-2.97.3s-3.16.2-3.16.2L98.4 71.44s-11.76 7.41-11.47 7.41s5.61 3.52 5.61 3.52"/><path fill="#464c4f" d="m32.08 80.14l-12.41-2.49l6.14-11.83l6.59-6.59l3.9-1.41s-3.29 4.37-5.06 7.12c-1.1 1.71-2.26 4.52-2.26 4.52s1.37-.3 2.46-.43s2.3-.22 2.3-.22s-.36-2.34.15-3.55c.51-1.22 1.57-2.01 2.34-2.08c.77-.06 1.28.32 1.28.32s-.11-1.85.06-2.37c.32-.96 3.01-2.09 6.34-3.31c3.35-1.23 7.11-2.94 8.12-2.7c.63.15 2.11 3.01 1.34 3.84s-12.66 6.4-12.66 6.4l1.98 5.44z"/><path fill="#aee3fd" d="M20.98 64.36s7.49-8.09 11.46-11.64c2.94-2.63 5.2-4.33 6.04-4.65c.45-.17 4.8-.32 5.24-.19c.45.13.9.83.19 1.54c-.7.7-2.92 3.24-4.92 5.34c-.92.96-2.69 3.03-2.69 3.03L33.04 59l-8.19 4.09z"/><path fill="#e0e0e0" d="M79.5 110.25c.03.42.35.92 1.69.85s14.76.14 16.38-.21s23.31-9.76 23.74-10.61c.31-.62.36-2.71-.65-4.86c-1.13-2.4-2.26-3.6-3.74-3.32s-31.7 14.69-33.96 15.6c-2.26.92-3.53 1.56-3.46 2.55"/><path fill="#fefefe" d="M95.38 106.22c.24.57 2.59.49 5.32-.76s20.1-9.75 20.1-9.75s-.29-.87-.8-1.68c-.4-.63-1.07-1.29-1.07-1.29s-19.75 10.06-20.86 10.61c-1.44.72-3.14 1.8-2.69 2.87"/><path fill="#464c4f" d="M70.17 73.38s7.73 7.52 8.84 8.08c1.12.56 3.25.81 5.03.46s11.59-7.78 15.81-9.1s11.49-1.52 13.88-2.85s2.36-3.37 2.36-3.37l-20.76 1.44s-4.4 7.07-12.66 6.61c-6.35-.36-11.13-5.69-11.13-5.69z"/><path fill="#c8c8c8" d="M94.27 87.96c1.83.97 2.7-1.14 2.24-2.08c-.97-1.98-4.57-7.61-5.49-7.98c-.76-.3-4.88 2.69-5.29 3c-.41.3-.26.95.61 1.58c1.12.81 6.51 4.73 7.93 5.48"/><path fill="#464c4f" d="m53.68 78.36l16.17-.59L73 81.06l-10.58 6.57l-10.25-2.5l-.92-6.37z"/><path fill="${c1d}" d="m46.78 88.48l-8.51 9.29s3.12 5.54 3.98 7.92c.9 2.48 2.17 6.96 2.17 6.96s32.26.92 33.77.72s3.22-1.97 2.43-2.69s-13.08-5.78-13.08-5.78s-9.66.66-11.24.07s-6.73-7.69-6.45-8.23c.68-1.34 13.22-9.51 13.22-9.51l-1.05-1.12l-9.66-2.17l.59-3.94s4.34-3.48 4.86-3.48s5.72-.85 8.61-1.51s6.44-1.45 7.29-1.91s1.48-1.25 1.25-2.5c-.18-.94-2.63-1.77-2.63-1.77l-25.36-1.45l-5.21.55s-.7 2.34-4.45 4.64s-10.13 3.79-10.13 3.79z"/><path fill="${c1}" d="M36.21 57.81s-8.51 1.43-14.29 5.77s-8.02 13.08-8.15 13.93s-1.23 3.68.94 5.04c1.05.66 3.14.35 5.37.88c1.85.43 6.04 1.84 9.26 4.73s8.94 9.66 8.94 9.66l23.74-11.7s-6.85-8.01-22.69-9.06s-17.48-.66-17.48-.66s1.99-5.72 4.8-9.46c3.75-5 9.56-9.13 9.56-9.13"/><path fill="${c1}" d="M41.75 67.95s4.7 3.98 13.18 4.7s17.41-3.81 17.41-3.81s-14.3-6.62-16.03-6.5c-1.86.12-14.49 5.21-14.56 5.61"/><path fill="#d9e3df" d="M16.38 70.5s5.39-.03 5.43.19s-1.98 5.33-1.98 5.33s-6.17 3.2-6.36 3.16s-.04-2.75.76-4.95s2.15-3.73 2.15-3.73"/><path fill="#464c4f" d="M18.57 61.14c.25.9 3.99 3.72 6.42 3.5c2.23-.2 1.85-4.35 1.83-5.37c-.03-2.06-.21-3.8-.33-4.88c-.13-1.18-1.11-1.31-1.8-.75c-.69.55-6.39 6.55-6.12 7.5M59.02 97.7s-1.53-4.28 2.07-6.75c2.72-1.87 6.17-1.62 8.51 1.49s.25 6.76-.99 7.79c-4.05 3.38-7.74.18-7.74.18s.24 1.76-1.35 2.97c-1.13.86-3.96 1.11-5.13-1.04c-1.26-2.32.03-4.04 1.35-4.77c1.7-.95 3.28.13 3.28.13"/>`;
function wheelSvg(x, y, r, B, c1, c2) { return wheel2(x, y, r, { road: !B.knob, cast: B.cast, rimC: B.cast ? c2 : null, disc: x > 30, spr: x < 30 && !B.cast ? "#d8dde2" : null }); }
function bikeSvg(k, rider, flip) {
  const { b, t } = bikeOf(k), B = BODY[t], c1 = b ? b[2] : "#8a96a5", c2 = b ? b[3] : "#2b3138";
  const orange = b && (b[0] === "ktm" || b[0] === "gasgas" || b[0] === "husq");
  const forkC = B.chrome ? "#c9cfd6" : orange ? "#d4a72c" : "#2f3237";
  const fl = flip ? 'style="transform:scaleX(-1)"' : "";
  if (t === "sport" || t === "naked" || t === "cruiser") { const dk = /^#f/i.test(c1) ? (c2 === "#111" ? "#c9ced4" : c2) : shade(c1, .78); return `<svg viewBox="-2 45 132 82" ${fl} xmlns="http://www.w3.org/2000/svg"><ellipse cx="64" cy="124.6" rx="54" ry="2.4" fill="#000" opacity=".25"/><g transform="translate(128 0) scale(-1 1)">${notoMoto(c1, dk)}</g></svg>`; }
  if (t === "enduro" || t === "sumo" || t === "reise") {
    const frameC = b && b[0] === "ktm" ? "#ff6a00" : b && b[0] === "husq" ? "#1d4f91" : b && b[0] === "gasgas" ? "#e3001b" : "#2f3237";
    return `<svg viewBox="0 0 120 72" ${fl} xmlns="http://www.w3.org/2000/svg" stroke-linejoin="round">${dirtSvg(c1, c2, frameC, t === "naked" || t === "reise" ? "#2f3237" : forkC, t === "sumo" || t === "naked", { adv: t === "reise", naked: t === "naked" })}</svg>`;
  }
  const F = `<path d="${B.fork}" stroke="${forkC}" stroke-width="2.8" stroke-linecap="round"/><path d="${B.bar}" stroke="#1c1f24" stroke-width="1.8" stroke-linecap="round"/>`;
  const body = B.art(c1, c2, rider, "§F§").split("§F§")[0] + F;   // ohne Fahrer, wie in Bike-Illustrationen
  return `<svg viewBox="0 0 64 40" ${fl} xmlns="http://www.w3.org/2000/svg">
    <ellipse cx="32" cy="${B.wr[1] + B.wr[2] - .2}" rx="24" ry="1.3" fill="#000" opacity=".28"/>
    ${wheelSvg(...B.wr, B, c1, c2)}${wheelSvg(...B.wf, B, c1, c2)}${body}</svg>`;
}
// Karten-Markierung: Bike mit Namen (ohne Bike: farbiger Kreis mit Kürzel)
function riderHtml(n, k, color, cls) {   // Bewegliches (Richtung, Zeitabstand, Status) setzt decorate() direkt, ohne das Icon neu zu bauen
  if (!k) return `<div class="t7g-mk ${cls || ""}" style="background:${color}">${esc(initials(n))}<em>${esc(n)}<b class="gl"></b></em></div>`;
  return `<div class="t7g-bk ${cls || ""}"><div class="bkw">${bikeSvg(k, color)}</div><em style="background:${color}">${esc(n)}<b class="gl"></b></em></div>`;
}
function decorate(mk, m, meLike) {
  const el = mk.getElement && mk.getElement(); if (!el) return;
  const box = el.firstElementChild; if (!box) return;
  const now = Date.now();
  if (!meLike) { box.classList.toggle("out", !!m.out); box.classList.toggle("old", now - m.rx > 60000); }
  const b = m.b, s = m.s || 0;
  if (b != null && s > 6) { if (b > 200 && b < 340) mk._fl = true; else if (b > 20 && b < 160) mk._fl = false; }   // mit Totzone, damit nichts hin- und herklappt
  const w = box.querySelector(".bkw"); if (w) w.classList.toggle("fl", !!mk._fl);
  const gl = box.querySelector(".gl"); if (gl && !meLike) { const t = gapShort(m); const txt = t ? " " + t : ""; if (gl.textContent !== txt) gl.textContent = txt; }
}
const avatar = (n, k, color) => k ? `<i class="bk">${bikeSvg(k, color)}</i>` : `<i style="background:${color}">${esc(initials(n))}</i>`;
function bikePickHtml() {
  const k = ME.bike || "", { b, t } = bikeOf(k);
  return `<div class="g-bkprev">${bikeSvg(k || "sonst.enduro", colorOf(ME.uid))}<span>${b ? esc(b[1]) + " · " + esc(TYPES.find((x) => x[0] === t)[1]) : "Noch kein Bike gewählt"}</span></div>
    <div class="g-chips">${BRANDS.map((x) => `<button class="${b && b[0] === x[0] ? "on" : ""}" data-ga="bikeB" data-v="${x[0]}"><s style="background:${x[2]};box-shadow:inset 0 0 0 3px ${x[3]}"></s>${esc(x[1])}</button>`).join("")}</div>
    <div class="g-chips ty">${TYPES.map((x) => `<button class="${k && t === x[0] ? "on" : ""}" data-ga="bikeT" data-v="${x[0]}">${esc(x[1])}</button>`).join("")}</div>`;
}
const initials = (n) => (String(n || "?").trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2) || "?").toUpperCase();

// ---------------------------------------------------------------- Verschlüsselung (Schlüssel steckt nur im Einladungslink)
const b64u = {
  enc(b) { let s = ""; new Uint8Array(b).forEach((x) => (s += String.fromCharCode(x))); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); },
  dec(s) { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); },
};
const TE = new TextEncoder(), TD = new TextDecoder();
async function loadKey() {
  S.key = null;
  if (!GRP || !GRP.key || !window.crypto || !crypto.subtle) return;
  try { S.key = await crypto.subtle.importKey("raw", b64u.dec(GRP.key), "AES-GCM", false, ["encrypt", "decrypt"]); } catch (e) { console.warn("t7g key", e); }
}
async function seal(o) {
  const txt = JSON.stringify(o);
  if (!S.key) return "P" + txt;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, S.key, TE.encode(txt)));
  const all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12);
  return "E" + b64u.enc(all);
}
async function unseal(s) {
  try {
    if (s[0] === "P") return JSON.parse(s.slice(1));
    if (s[0] === "E" && S.key) { const b = b64u.dec(s.slice(1)); return JSON.parse(TD.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(0, 12) }, S.key, b.slice(12)))); }
  } catch {}
  return null;
}

// ---------------------------------------------------------------- Kleiner MQTT-Client (3.1.1 über WebSocket, QoS 0)
const u16 = (n) => [(n >> 8) & 255, n & 255];
const mstr = (s) => { const b = TE.encode(s); return [...u16(b.length), ...b]; };
function pkt(h, body) { const len = []; let n = body.length; do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; len.push(d); } while (n); return new Uint8Array([h, ...len, ...body]); }
class Mqtt {
  constructor(url, onMsg, onState) { Object.assign(this, { url, onMsg, onState, subs: [], up: false, fails: 0, pid: 1, closed: false, cid: "t7n" + rnd(12) }); this.connect(); }
  connect() {
    if (this.closed) return;
    let ws; try { ws = new WebSocket(this.url, ["mqtt"]); } catch { this.retry(); return; }
    ws.binaryType = "arraybuffer"; this.ws = ws; this.buf = new Uint8Array(0); this.up = false;
    ws.onopen = () => ws.send(pkt(0x10, [...mstr("MQTT"), 4, 0x02, ...u16(40), ...mstr(this.cid)]));
    ws.onmessage = (e) => { if (typeof e.data !== "string") this.feed(new Uint8Array(e.data)); };
    ws.onclose = ws.onerror = () => { if (this.ws !== ws) return; this.ws = null; this.up = false; clearInterval(this.ping); this.onState(); this.retry(); };
  }
  retry() { if (this.closed) return; clearTimeout(this.rt); this.rt = setTimeout(() => this.connect(), Math.min(30000, 2000 * (1 + this.fails++))); }
  feed(chunk) {
    const nb = new Uint8Array(this.buf.length + chunk.length); nb.set(this.buf); nb.set(chunk, this.buf.length); this.buf = nb;
    for (;;) {
      const b = this.buf; if (b.length < 2) return;
      let mul = 1, len = 0, i = 1, x;
      do { if (i >= b.length) return; x = b[i++]; len += (x & 127) * mul; mul *= 128; } while (x & 128);
      if (b.length < i + len) return;
      const type = b[0] >> 4, flags = b[0] & 15, body = b.slice(i, i + len); this.buf = b.slice(i + len);
      this.handle(type, flags, body);
    }
  }
  handle(type, flags, body) {
    if (type === 2) {
      if (body[1] !== 0) { try { this.ws.close(); } catch {} return; }
      this.up = true; this.fails = 0; this.subs.forEach((t) => this.sendSub(t));
      clearInterval(this.ping); this.ping = setInterval(() => this.raw(new Uint8Array([0xC0, 0])), 25000);
      this.onState(true);
    } else if (type === 3) {
      const tl = (body[0] << 8) | body[1], topic = TD.decode(body.subarray(2, 2 + tl)); let p = 2 + tl;
      if ((flags >> 1) & 3) p += 2;
      this.onMsg(topic, TD.decode(body.subarray(p)), !!(flags & 1));
    }
  }
  sub(t) { this.subs.push(t); if (this.up) this.sendSub(t); }
  sendSub(t) { this.pid = (this.pid % 65000) + 1; this.raw(pkt(0x82, [...u16(this.pid), ...mstr(t), 0])); }
  pub(topic, payload, retain) { if (!this.up) return false; this.raw(pkt(0x30 | (retain ? 1 : 0), [...mstr(topic), ...TE.encode(payload)])); return true; }
  raw(b) { try { if (this.ws && this.ws.readyState === 1) this.ws.send(b); } catch {} }
  close() { this.closed = true; clearTimeout(this.rt); clearInterval(this.ping); try { if (this.ws) { this.ws.send(new Uint8Array([0xE0, 0])); this.ws.close(); } } catch {} this.ws = null; this.up = false; }
}
const online = () => S.demo ? true : S.conns.some((c) => c.up);
function connect() {
  disconnect();
  if (!GRP || GRP.demo) return;
  const base = PFX + GRP.id + "/";
  S.conns = BROKERS.map((u) => { const c = new Mqtt(u, onMqtt, (fresh) => { if (fresh) { S.lastPub = 0; publishPos(true); if (S.meetMine) pubRaw("m", S.meetMine, true); if (S.routeMine) pubRaw("r", S.routeMine, true); } render(); }); c.sub(base + "#"); return c; });
}
function disconnect() { S.conns.forEach((c) => c.close()); S.conns = []; }
async function pubRaw(sub, obj, retain) {
  if (!GRP || GRP.demo) return;
  const topic = PFX + GRP.id + "/" + sub, payload = obj == null ? "" : await seal(obj);
  S.conns.forEach((c) => c.pub(topic, payload, retain));
}
async function onMqtt(topic, payload, retained) {
  if (!GRP || !topic.startsWith(PFX + GRP.id + "/")) return;
  const rest = topic.slice(PFX.length + GRP.id.length + 1);
  if (rest.startsWith("p/")) {
    const uid = rest.slice(2); if (uid === ME.uid) return;
    if (!payload) { const m = S.members.get(uid); if (m) { S.members.delete(uid); } render(); return; }
    const o = await unseal(payload); if (o && o.u === uid) onPos(o, retained);
  } else if (rest === "e") {
    const o = await unseal(payload); if (o) onEvent(o);
  } else if (rest === "r") {
    if (!payload) return;
    const o = await unseal(payload); if (o && Array.isArray(o.pts) && (!S.route || o.t > S.route.t)) { const neu = !S.route || S.route.t !== o.t; S.route = o; if (neu && o.u !== ME.uid) { note("info", `Route „${o.name || "ohne Namen"}“ geladen`, `geteilt von ${o.n || "der Gruppe"}`); } if (window.T7G_onRoute) try { window.T7G_onRoute(o); } catch (e) { console.warn(e); } }
  } else if (rest === "m") {
    if (!payload) { if (S.meet) { S.meet = null; note("info", "Treffpunkt aufgehoben", ""); } render(); return; }
    const o = await unseal(payload); if (o && (!S.meet || o.t > S.meet.t)) { const neu = !S.meet || S.meet.t !== o.t; S.meet = o; if (neu && !retained && o.u !== ME.uid) note("info", `${o.n}: Treffpunkt gesetzt`, distTo(o.la, o.lo)); render(); }
  }
}

// ---------------------------------------------------------------- Mitfahrer
function onPos(o, retained) {
  const now = Date.now();
  if (retained && now - o.t > 6 * 3600e3) return;   // uralter Eintrag von einer früheren Fahrt
  let m = S.members.get(o.u);
  if (!m) {
    m = { uid: o.u, t: 0, out: false, stopT: 0, stopAl: false, staleAl: false, active: false };
    S.members.set(o.u, m);
    m.isNew = !retained;
  }
  if (o.t <= m.t) return;   // schon über den anderen Server bekommen
  if (m.rx && !retained) m.dtRx = m.dtRx ? m.dtRx * 0.6 + (now - m.rx) * 0.4 : now - m.rx;
  Object.assign(m, { n: String(o.n || "?").slice(0, 24), k: /^[a-z]{2,8}\.[a-z]{2,8}$/.test(o.k || "") ? o.k : "", wb: +o.wb || 0, wt: +o.wt || 0, la: o.la, lo: o.lo, s: o.s ?? 0, b: o.b, a: o.a, t: o.t, rx: retained ? Math.min(now, o.t) : now });
  if (m.isNew) {
    m.isNew = false; if (!S.demo) note("info", `${o.n} fährt jetzt mit`, ""); if (isMark(o.n)) jokeLater("join", S.demo ? 30000 : 3500, o.n);
  }
  if (S.view === "panel") updateLive();
}
function onEvent(o) {
  const id = o.u + ":" + o.id; if (S.seen.has(id)) return; S.seen.add(id);
  if (o.u === ME.uid || Date.now() - o.t > 5 * 60e3) return;
  if (o.k === "bye") { const m = S.members.get(o.u); S.members.delete(o.u); note("info", `${o.n} hat die Gruppe verlassen`, ""); render(); return; }
  if (o.k === "whl") { alarm("msg", `🏆 ${o.n}: Wheelie ${de(o.d, 1)} s`, "neue Bestzeit in der Gruppe-Wertung", `${o.n} hat einen Wheelie von ${de(o.d, 1)} Sekunden.`); if (S.view === "panel") renderPanel(); return; }
  if (o.k === "lag") {   // der Zurückgefallene meldet sich selbst bei allen
    const m = S.members.get(o.u), now = Date.now();
    if (m && m.out && now - (m.lastT || 0) < 90000) return;   // haben wir selbst schon gemeldet
    if (m) { m.out = true; m.lastD = o.d; m.lastT = now; m.where = "hinten"; m.gapD = o.d; }
    alarm("alarm", `${o.n} hängt ${o.s ? fmtGapT(o.s) : fmtDist(o.d || 0)} hinterher`, `${fmtDist(o.d || 0)} hinter der Gruppe` + (o.la != null && S.my ? ` · ${distTo(o.la, o.lo)}` : ""), `${o.n} fällt zurück. ${o.s ? sayGapT(o.s) : sayDist(o.d || 0)}.`);
    if (isMark(o.n)) jokeLater("behind", 7000, o.n);
    return;
  }
  const q = QUICK.find((x) => x.k === o.k); if (!q) return;
  const sub = o.la != null ? distTo(o.la, o.lo) : "";
  if (o.k === "help") alarm("alarm", `🆘 ${o.n} braucht Hilfe`, sub || "Standort unbekannt", `${o.n} braucht Hilfe! ${o.la != null ? sayDist(myDist(o.la, o.lo)) + " entfernt." : ""}`, { la: o.la, lo: o.lo, n: o.n, sticky: true });
  else alarm(q.lvl || "msg", `${q.i} ${o.n}: ${q.t}`, sub, `${o.n}: ${q.say || q.t}`);
}
function myDist(la, lo) { return S.my ? distM(S.my.la, S.my.lo, la, lo) : NaN; }
function distTo(la, lo) {
  if (!S.my || la == null) return "";
  const d = distM(S.my.la, S.my.lo, la, lo), b = bearing(S.my.la, S.my.lo, la, lo);
  return `${fmtDist(d)} Richtung ${WIND[Math.round(b / 45) % 8]}`;
}

// ---------------------------------------------------------------- GPS (aus der App abgegriffen)
function onGps(g) {
  if (!g || g.lat == null || !g.fix) return;
  if (S.demo && !g.t7g) return;   // im Demo fährt „du“ mit
  if (S.demo && SOLO && window.T7G_onGps) try { window.T7G_onGps(g); } catch {}
  const t = Date.now();
  S.my = { la: g.lat, lo: g.lon, s: g.spd || 0, b: g.brg, a: g.acc, t };
  if ((g.spd || 0) > 12 && g.brg != null) { S.hist.push([t, g.brg]); while (S.hist.length && t - S.hist[0][0] > 30000) S.hist.shift(); checkTurn(); }
  if (GRP) publishPos();
}
function publishPos(force) {
  if (!GRP || !S.my || GRP.demo) return;
  const now = Date.now(), moving = S.my.s > 5;
  if (!force && now - S.lastPub < (moving ? 2000 : 15000)) return;
  S.lastPub = now;
  pubRaw("p/" + ME.uid, { u: ME.uid, n: ME.name || "Fahrer", k: ME.bike || "", wb: GRP && WH.gid === GRP.id ? Math.round(WH.best * 10) / 10 : 0, wt: GRP && WH.gid === GRP.id ? Math.round(WH.total) : 0, la: +S.my.la.toFixed(6), lo: +S.my.lo.toFixed(6), s: Math.round(S.my.s), b: S.my.b != null ? Math.round(S.my.b) : null, a: S.my.a != null ? Math.round(S.my.a) : null, t: now }, true);
}
function soloGps() {
  if (!navigator.geolocation) { note("warn", "Kein GPS in diesem Browser", ""); return; }
  let last = null;
  navigator.geolocation.watchPosition((p) => {
    const c = p.coords; let spd = c.speed != null && c.speed >= 0 ? c.speed * 3.6 : null, brg = c.heading != null && !isNaN(c.heading) ? c.heading : null;
    if (last && (spd == null || brg == null)) { const d = distM(last.la, last.lo, c.latitude, c.longitude), dt = (p.timestamp - last.t) / 1000; if (dt > 0 && spd == null) spd = d / dt * 3.6; if (brg == null && d > 5) brg = bearing(last.la, last.lo, c.latitude, c.longitude); }
    last = { la: c.latitude, lo: c.longitude, t: p.timestamp };
    const g = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, alt: c.altitude, spd: spd || 0, brg, fix: true };
    S.gps = g; onGps(g); if (!S.demo && window.T7G_onGps) try { window.T7G_onGps(g); } catch {}
  }, (e) => { if (e.code === 1) note("alarm", "GPS nicht erlaubt", IOS ? "Einstellungen → Datenschutz → Ortungsdienste → Safari-Websites: „Beim Verwenden“" : "In den Browser-Einstellungen den Standort für diese Seite erlauben"); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
function shareRoute(rt) {   // Route an die Gruppe (bleibt am Server liegen, Neue bekommen sie sofort)
  if (!rt || !rt.pts || rt.pts.length < 2) return;
  let pts = rt.pts; if (pts.length > 1500) { const st = pts.length / 1500; pts = Array.from({ length: 1500 }, (_, i) => pts[Math.min(rt.pts.length - 1, Math.round(i * st))]); pts.push(rt.pts[rt.pts.length - 1]); }
  S.route = S.routeMine = { u: ME.uid, n: ME.name || "Fahrer", name: String(rt.name || "Route").slice(0, 60), pts: pts.map((p) => [+(+p[0]).toFixed(5), +(+p[1]).toFixed(5)]), t: Date.now() };
  pubRaw("r", S.routeMine, true);
}
function hookApp() {
  const t7 = window.T7; if (!t7 || t7.__g) return !!t7;
  const up = t7.update; t7.__g = true;
  t7.update = function (json) { try { const j = typeof json === "string" ? JSON.parse(json) : json; if (j && j.gps) onGps(j.gps); } catch (e) { console.warn("t7g", e); } return up.apply(this, arguments); };
  return true;
}

// ---------------------------------------------------------------- Auswertung: Wer fällt zurück, wer steht, wer ist weg
// ---------------------------------------------------------------- Wheelie-Messung (Lagesensor des Handys in der Halterung)
const WH = Object.assign({ best: 0, total: 0, n: 0, gid: "" }, LS.get("t7g_wh", {}));
const WHS = { on: false, base: null, start: 0, last: 0, peak: 0, asked: false };
const saveWh = () => LS.set("t7g_wh", WH);
function whReset() { Object.assign(WH, { best: 0, total: 0, n: 0, gid: GRP ? GRP.id : "" }); saveWh(); }
const needsWhAsk = () => window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === "function";
async function whStart(fromTap, quiet) {
  if (WHS.on || !window.DeviceOrientationEvent) return;
  if (needsWhAsk()) {
    if (!fromTap || (quiet && WHS.denied) || WHS.asking) return;
    WHS.asking = true;
    try { if (await DeviceOrientationEvent.requestPermission() !== "granted") { WHS.denied = true; if (!quiet) note("warn", "Lagesensor nicht erlaubt", "Ohne ihn keine Wheelie-Messung"); return; } } catch { WHS.denied = true; return; } finally { WHS.asking = false; }
  }
  WHS.on = true; window.addEventListener("deviceorientation", onOri);
  if (fromTap && !quiet) note("ok", "Wheelie-Messung läuft", "Handy fest in der Halterung – gemessen wird ab 10 km/h");
  if (S.view === "panel") renderPanel();
}
function onOri(e) {
  if (e.beta == null) return;
  const ang = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  const pitch = Math.abs(ang) === 90 ? (ang === 90 ? -e.gamma : e.gamma) : e.beta;
  const now = Date.now(), moving = S.my && now - S.my.t < 5000 && S.my.s > 10;
  if (WHS.base == null) { WHS.base = pitch; return; }
  const d = pitch - WHS.base;
  if (WHS.start) {
    if (Math.abs(d) > 12 && moving) { WHS.last = now; WHS.peak = Math.max(WHS.peak, Math.abs(d)); return; }
    if (now - WHS.last > 250) {   // Vorderrad wieder unten
      const dur = (WHS.last - WHS.start) / 1000; WHS.start = 0;
      if (dur >= 1 && dur < 120) whDone(dur);
    }
    return;
  }
  if (Math.abs(d) > 18 && moving) { WHS.start = WHS.last = now; WHS.peak = Math.abs(d); return; }
  WHS.base += (pitch - WHS.base) * (moving ? 0.01 : 0.05);   // Grundlage langsam nachführen (Halterung, Hang)
}
function whDone(dur) {
  if (GRP && WH.gid !== GRP.id) whReset();
  WH.n++; WH.total += dur; const rec = dur > WH.best; if (rec) WH.best = dur; saveWh();
  S.lastPub = 0; publishPos(true);
  const t = de(dur, 1) + " s";
  if (rec && dur >= 2) {
    const o = { u: ME.uid, n: ME.name || "Fahrer", k: "whl", d: Math.round(dur * 10) / 10, id: rnd(6), t: Date.now() }; S.seen.add(o.u + ":" + o.id); pubRaw("e", o, false);
    note("ok", `🏆 Wheelie ${t} – deine Bestzeit!`, "an die Gruppe gemeldet", `Wheelie ${de(dur, 1)} Sekunden. Bestzeit!`);
  } else note("info", `Wheelie ${t}`, `Bestzeit ${de(WH.best, 1)} s · gesamt ${de(WH.total, 0)} s`);
}
function rankHtml() {
  const rows = [{ n: (ME.name || "Du") + " (du)", b: WH.gid === (GRP && GRP.id) ? WH.best : 0, t: WH.gid === (GRP && GRP.id) ? WH.total : 0, me: true }];
  for (const m of S.members.values()) rows.push({ n: m.n, b: m.wb || 0, t: m.wt || 0 });
  rows.sort((a, b) => b.b - a.b || b.t - a.t);
  const medal = ["🥇", "🥈", "🥉"];
  return `<div class="g-sec">🏆 Wheelie-Ranking</div><div class="g-rank">${rows.map((r, i) => `<div class="${r.me ? "me" : ""}"><span>${r.b ? medal[i] || i + 1 + "." : "–"}</span><b>${esc(r.n)}</b><em>${r.b ? de(r.b, 1) + " s" : "–"}</em><small>${r.t ? "gesamt " + de(r.t, 0) + " s" : ""}</small></div>`).join("")}</div>
    ${WHS.on ? `<p class="g-small">Messung läuft über den Lagesensor (ab 10 km/h, ab 1 s). Das Handy muss fest in der Halterung sitzen.</p>` : `<button class="g-big" data-ga="whOn">🏍 Wheelie-Messung starten</button>`}`;
}

// ---------------------------------------------------------------- Zeitabstand: wie lange hängt jemand hinten / ist er voraus
function routeAlong(la, lo) {   // Strecke entlang der geteilten Route bis zum nächsten Punkt (null, wenn weit weg)
  const R = S.route; if (!R || !R.pts || R.pts.length < 2) return null;
  const P = R.pts;
  if (!R._cum) { R._cum = [0]; for (let i = 1; i < P.length; i++) R._cum[i] = R._cum[i - 1] + distM(P[i - 1][0], P[i - 1][1], P[i][0], P[i][1]); }
  const k = Math.cos(la * RAD) * 111320, ky = 110540, px = lo * k, py = la * ky; let best = Infinity, along = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const ax = P[i][1] * k, ay = P[i][0] * ky, dx = P[i + 1][1] * k - ax, dy = P[i + 1][0] * ky - ay, l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(ax + t * dx - px, ay + t * dy - py); if (d < best) { best = d; along = R._cum[i] + t * (R._cum[i + 1] - R._cum[i]); }
  }
  return best < 300 ? along : null;
}
const fmtGapT = (s) => { s = Math.round(Math.abs(s)); return s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} min`; };
const sayGapT = (s) => { s = Math.round(Math.abs(s)); return s < 60 ? `${s} Sekunden` : s < 120 ? "eine Minute" : `${Math.round(s / 60)} Minuten`; };
const gapSpeed = (...v) => { const mv = v.filter((x) => x > 10); return Math.max(25, mv.length ? mv.reduce((a, b) => a + b, 0) / mv.length : 40) / 3.6; };   // m/s, mind. 25 km/h
function timeGaps(dir) {   // für jeden Mitfahrer: Abstand zu mir in Metern (+ = voraus) und Sekunden
  const my = S.my; if (!my) return;
  const aMe = routeAlong(my.la, my.lo), k = Math.cos(my.la * RAD) * 111320, ky = 110540;
  const hd = my.s > 8 && my.b != null ? { x: Math.sin(my.b * RAD), y: Math.cos(my.b * RAD) } : dir;
  for (const m of S.members.values()) {
    m.gd = null; m.gt = null; if (m.la == null) continue;
    const aM = aMe != null ? routeAlong(m.la, m.lo) : null;
    let d = null;
    if (aM != null) d = aM - aMe;
    else if (hd) d = (m.lo - my.lo) * k * hd.x + (m.la - my.la) * ky * hd.y;
    if (d == null || Math.abs(d) < 40) { m.gd = d; m.gt = d == null ? null : 0; continue; }
    m.gd = d; m.gt = d / gapSpeed(my.s, m.s);
  }
}
const gapTxt = (m) => m.gt == null ? "" : Math.abs(m.gt) < 3 ? "gleichauf" : `${fmtGapT(m.gt)} ${m.gt < 0 ? "hinter dir" : "vor dir"}`;
const gapShort = (m) => m.gt == null || Math.abs(m.gt) < 3 ? "" : `${m.gt < 0 ? "−" : "+"}${fmtGapT(m.gt).replace(" min", "").replace(" s", "s")}`;

function analyze() {
  if (!GRP) return;
  const now = Date.now(), gap = CFG.gap, act = [];
  if (S.my && now - S.my.t < 30000) act.push({ uid: ME.uid, n: ME.name || "Du", la: S.my.la, lo: S.my.lo, s: S.my.s, b: S.my.b, me: true });
  for (const m of S.members.values()) {
    const age = now - m.rx;
    if (age < 30000) { m.active = true; m.staleAl = false; }
    if (m.active && age > 75000 && age < 30 * 60e3 && !m.staleAl) { m.staleAl = true; note("warn", `Kein Signal von ${m.n}`, `seit über 1 Minute – Funkloch oder Handy gesperrt. Zuletzt ${distTo(m.la, m.lo) || "unbekannt"}`, `Kein Signal von ${m.n}.`); }
    if (age < 90000) act.push(m);
  }
  S.act = act;
  if (act.length < 2) { S.groupOk = true; S.outCount = 0; return; }
  // Gruppen bilden: wer näher als „gap“ an irgendwem ist, gehört dazu (Kette)
  const n = act.length, lab = new Array(n).fill(-1), D = [];
  for (let i = 0; i < n; i++) { D[i] = []; for (let j = 0; j < n; j++) D[i][j] = i === j ? 0 : distM(act[i].la, act[i].lo, act[j].la, act[j].lo); }
  let c = 0;
  for (let i = 0; i < n; i++) { if (lab[i] >= 0) continue; const st = [i]; lab[i] = c; while (st.length) { const k = st.pop(); for (let j = 0; j < n; j++) if (lab[j] < 0 && D[k][j] < gap) { lab[j] = c; st.push(j); } } c++; }
  // Fahrtrichtung der Gruppe (Mittel der Kurse aller, die fahren)
  let vx = 0, vy = 0; act.forEach((a) => { if (a.s > 8 && a.b != null) { vx += Math.sin(a.b * RAD); vy += Math.cos(a.b * RAD); } });
  const dir = Math.hypot(vx, vy) > 0.3 ? { x: vx / Math.hypot(vx, vy), y: vy / Math.hypot(vx, vy) } : null;
  timeGaps(dir);
  const k = Math.cos(act[0].la * RAD) * 111320, ky = 110540;
  const cl = Array.from({ length: c }, (_, ci) => { const idx = lab.map((l, i) => (l === ci ? i : -1)).filter((i) => i >= 0); const cx = idx.reduce((s, i) => s + act[i].lo, 0) / idx.length, cy = idx.reduce((s, i) => s + act[i].la, 0) / idx.length; return { ci, idx, cx, cy, front: dir ? (cx * k * dir.x + cy * ky * dir.y) : 0, me: idx.some((i) => act[i].me) }; });
  cl.sort((a, b) => b.idx.length - a.idx.length || b.front - a.front || (b.me - a.me));
  const main = cl[0];
  let outs = 0;
  act.forEach((a, i) => {
    const st = a.me ? S.me : a;
    const inMain = lab[i] === main.ci;
    let dmin = Infinity; main.idx.forEach((j) => { if (j !== i) dmin = Math.min(dmin, D[i][j]); });
    a.gapD = inMain ? 0 : dmin;
    if (!inMain) {
      outs++;
      const along = dir ? ((a.lo - main.cx) * k * dir.x + (a.la - main.cy) * ky * dir.y) : 0;
      const where = !dir ? "weg" : along < 0 ? "hinten" : "vorn";
      a.where = where;
      const ts = dmin / gapSpeed(a.s, ...main.idx.map((j) => act[j].s)); a.outT = ts;
      if (!st.out || dmin - st.lastD > 1000 || now - st.lastT > 5 * 60e3) {
        const first = !st.out; st.out = true; st.lastD = dmin; st.lastT = now;
        if (a.me && where !== "vorn" && GRP && !GRP.demo) { const o = { u: ME.uid, n: ME.name || "Fahrer", k: "lag", d: Math.round(dmin), s: Math.round(ts), id: rnd(6), t: now, la: +S.my.la.toFixed(5), lo: +S.my.lo.toFixed(5) }; S.seen.add(o.u + ":" + o.id); pubRaw("e", o, false); }
        if (a.me) alarm("alarm", where === "vorn" ? `Du bist ${fmtGapT(ts)} voraus` : `Du hängst ${fmtGapT(ts)} hinterher`, where === "vorn" ? `${fmtDist(dmin)} vor der Gruppe – kurz warten?` : `Die Gruppe ist ${fmtDist(dmin)} vor dir – alle wurden benachrichtigt`, where === "vorn" ? `Du bist ${sayGapT(ts)} vor der Gruppe.` : `Achtung, du hängst ${sayGapT(ts)} hinter der Gruppe. Die anderen wissen Bescheid.`);
        else {
          const t = where === "hinten" ? `${a.n} fällt zurück` : where === "vorn" ? `${a.n} ist vorausgefahren` : `${a.n} ist abgehängt`;
          const s = where === "hinten" ? `${fmtGapT(ts)} bzw. ${fmtDist(dmin)} hinter der Gruppe` : where === "vorn" ? `${fmtGapT(ts)} bzw. ${fmtDist(dmin)} vor der Gruppe` : `${fmtDist(dmin)} von der Gruppe entfernt`;
          alarm("alarm", t, s, `${t}. ${where === "weg" ? sayDist(dmin) : sayGapT(ts) + (where === "hinten" ? " hinter der Gruppe" : " voraus")}.`);
          if (first && where === "hinten" && isMark(a.n)) jokeLater("behind", 7000, a.n);
        }
      }
    } else if (st.out && dmin < gap * 0.8) {
      st.out = false;
      note("ok", a.me ? "Du bist wieder bei der Gruppe" : `${a.n} ist wieder bei der Gruppe`, "", a.me ? "" : `${a.n} ist wieder dran.`);
    }
    // steht jemand lange, während die anderen fahren?
    if (!a.me) {
      if (a.s < 3) { if (!a.stopT) a.stopT = now; } else if (a.s > 8) { a.stopT = 0; a.stopAl = false; }
      const othersMoving = act.filter((b) => b !== a && b.s > 15).length >= Math.max(1, Math.ceil((n - 1) / 2));
      if (a.stopT && now - a.stopT > 120000 && othersMoving && !a.stopAl) { a.stopAl = true; note("warn", `${a.n} steht seit 2 Minuten`, "Panne? Kurz nachfragen. " + distTo(a.la, a.lo), `${a.n} steht seit zwei Minuten.`); }
    }
  });
  S.outCount = outs; S.groupOk = outs === 0;
}

// ---------------------------------------------------------------- Hinweise: Banner, Ton, Sprache, Vibration
const QUICK = [
  { k: "stop", i: "✋", t: "Pause, bitte anhalten", say: "Pause, bitte anhalten" },
  { k: "fuel", i: "⛽", t: "Muss tanken" },
  { k: "wait", i: "⏳", t: "Wartet auf mich" },
  { k: "photo", i: "📷", t: "Fotostopp" },
  { k: "ok", i: "👍", t: "Alles okay, weiter", lvl: "info" },
  { k: "help", i: "🆘", t: "Panne – brauche Hilfe", lvl: "alarm" },
];
let banQ = [], banCur = null, banH = 0, actx = null;
function note(lvl, title, sub, say) { alarm(lvl, title, sub, say); }
function alarm(lvl, title, sub, say, extra) {
  S.log.unshift({ lvl, title, sub, t: Date.now() }); if (S.log.length > 30) S.log.pop();
  banQ.push({ lvl, title, sub, extra });
  if (lvl !== "info" && lvl !== "ok") beep(lvl);
  if (lvl === "alarm") try { navigator.vibrate && navigator.vibrate([300, 120, 300, 120, 300]); } catch {}
  if (say) speak(say);
  if (!banCur) nextBan();
  if (S.view === "panel") updateLive();
}
function nextBan() {
  clearTimeout(banH);
  const el = ensureBan(); banCur = banQ.shift() || null;
  if (!banCur) { el.classList.remove("on"); return; }
  const b = banCur, x = b.extra || {};
  el.className = "t7g-ban on " + b.lvl;
  el.innerHTML = (b.lvl === "joke" ? `<div class="t7g-jtag">😜 SPASS · keine Navigation</div>` : "") + `<b>${esc(b.title)}</b>${b.sub ? `<span>${esc(b.sub)}</span>` : ""}` +
    (x.la != null ? `<div class="t7g-banbtns"><button data-ga="maps" data-la="${x.la}" data-lo="${x.lo}">Route in Karten-App</button><button data-ga="banOk">Gesehen</button></div>` : "");
  if (!x.sticky) banH = setTimeout(nextBan, b.lvl === "alarm" ? 12000 : b.lvl === "joke" ? 9000 : b.lvl === "warn" ? 9000 : 5000);
}
function ensureBan() {
  let el = $("t7gBan"); if (el) return el;
  el = document.createElement("div"); el.id = "t7gBan"; el.className = "t7g-ban"; document.body.appendChild(el);
  el.addEventListener("click", (e) => { const a = e.target.closest("[data-ga]"); if (a) onAct(a, e); else nextBan(); });
  return el;
}
function unlockAudio() {
  try { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === "suspended") actx.resume(); } catch {}
  try { if (window.speechSynthesis && !S.spoke) { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; speechSynthesis.speak(u); S.spoke = true; } } catch {}
}
function beep(lvl) {
  if (!CFG.sound || !actx) return;
  try {
    const seq = lvl === "alarm" ? [880, 660, 880, 660] : lvl === "joke" ? [523, 659, 784] : lvl === "warn" ? [740, 740] : [660, 880];
    seq.forEach((f, i) => { const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + i * 0.18; o.frequency.value = f; o.type = lvl === "joke" ? "triangle" : "square"; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15); o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.16); });
  } catch {}
}
function speak(txt) {
  if (!CFG.voice || !txt || !window.speechSynthesis) return;
  try { const u = new SpeechSynthesisUtterance(txt); u.lang = "de-DE"; u.rate = 1.02; speechSynthesis.speak(u); } catch {}
}
let wl = null;
async function wake(on) {
  try { if (on && !wl && navigator.wakeLock && document.visibilityState === "visible") { wl = await navigator.wakeLock.request("screen"); wl.addEventListener("release", () => (wl = null)); } else if (!on && wl) { wl.release(); wl = null; } } catch {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && GRP) { wake(true); publishPos(true); } });

// ---------------------------------------------------------------- Der Marc-Spaß (abschaltbar, standardmäßig an)
const JOKES = {
  turn: [
    "Alle biegen jetzt ab – außer {M}. {M} biegt bitte erst 1 km später ab.",
    "Abbiegen! {M}: genau hier. Ja, hier. … Zu spät. Wenden ist erlaubt.",
    "Die Gruppe biegt ab. {M} folgt bitte nach Gefühl und Bauchgefühl.",
    "Abzweig erkannt. Für {M} wird die Route neu berechnet. Wie immer.",
  ],
  any: [
    "Achtung: Der folgende Abschnitt ist nur für Schwerlast geeignet. {M}, du darfst.",
    "Brücke voraus, Traglast 3,5 t. {M} bitte einzeln und langsam queren.",
    "Tankstopp in Sicht: Für {M} sind die Zapfsäulen 1 bis 4 reserviert.",
    "Bitte rechts ranfahren – {M} möchte überholt werden. Schon wieder.",
    "Wildwechsel voraus. {M}, die Rehe haben Vorfahrt, nicht das Schnitzel.",
    "{M}, die Gruppe wartet am Treffpunkt. Also: Du bist dann der Treffpunkt.",
    "Steigung voraus. {M}, bitte rechtzeitig Anlauf nehmen.",
    "Schotter voraus. {M}, das ist kein Kies für deinen Vorgarten.",
    "Neuer Rekord: {M} ist seit 10 Minuten nicht stehen geblieben.",
    "Hinweis der Straßenmeisterei: Bitte {M} nicht füttern.",
  ],
  behind: [
    "{M} hat den Schwerlast-Modus eingeschaltet. Bitte Geduld.",
    "{M} macht wohl wieder Sightseeing.",
    "{M} hat die Abkürzung über die Imbissbude genommen.",
  ],
  join: [
    "{M} ist dabei. Die Gruppe gilt ab sofort offiziell als Schwertransport.",
    "{M} fährt mit. Begleitfahrzeug wird angefordert.",
  ],
};
const isMark = (n) => !!CFG.markName && new RegExp("(^|\\s)" + CFG.markName.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[ck]$/i, "[ck]") + "(\\s|$)", "i").test(String(n || ""));   // Marc oder Mark
const markName = () => { if (S.demo) return CFG.markName || "Marc"; for (const m of S.members.values()) if (isMark(m.n)) return m.n; if (isMark(ME.name)) return ME.name; return null; };
function joke(kind, who) {
  if (!CFG.mark || !GRP) return false;
  const M = who || markName(); if (!M) return false;
  const now = Date.now(); if (now - S.joke.last < (kind === "turn" ? 90000 : 150000)) return false;
  const list = JOKES[kind]; let i = Math.floor(Math.random() * list.length); if (list.length > 1 && i === S.joke["i" + kind]) i = (i + 1) % list.length; S.joke["i" + kind] = i;
  const txt = list[i].replace(/\{M\}/g, M);
  S.joke.last = now;
  alarm("joke", txt, "", "Spaß-Modus: " + txt);
  return true;
}
function jokeLater(kind, ms, who) { setTimeout(() => joke(kind, who), ms); }
function checkTurn() {   // Kurswechsel über 65° innerhalb von ~12 s bei Fahrt = Abbiegen
  const h = S.hist, now = Date.now(); if (h.length < 4 || now - S.joke.turn < 6 * 60e3) return;
  const old = h.find((x) => now - x[0] < 16000 && now - x[0] > 9000); if (!old) return;
  if (angDiff(old[1], h[h.length - 1][1]) > 65 && Math.random() < 0.6) { S.joke.turn = now; joke("turn"); }
}
function jokeTimer() {   // ab und zu zwischendurch, nur bei Fahrt
  const now = Date.now();
  if (!S.joke.next) S.joke.next = now + (12 + Math.random() * 8) * 60e3;
  if (now > S.joke.next && S.my && S.my.s > 15) { S.joke.next = now + (14 + Math.random() * 10) * 60e3; joke("any"); }
}

// ---------------------------------------------------------------- Gruppe anlegen / beitreten / verlassen
const baseUrl = () => /^https?:$/.test(location.protocol) && !/^(localhost|127\.|10\.|192\.168\.)/.test(location.hostname) ? location.origin + location.pathname : PAGES;
const inviteLink = () => GRP && !GRP.demo ? `${baseUrl()}#gruppe=${GRP.id}.${GRP.key}.${encodeURIComponent(GRP.title || "")}` : "";
function parseInvite(s) {
  const m = String(s || "").match(/gruppe=([a-z0-9]{6,20})\.([A-Za-z0-9_-]{16,64})(?:\.([^&\s]*))?/); if (!m) return null;
  let title = ""; try { title = decodeURIComponent(m[3] || ""); } catch {}
  return { id: m[1], key: m[2], title: title.slice(0, 40) };
}
async function startGroup(g) {
  stopDemo(); unlockAudio();
  GRP = Object.assign(g, { t0: Date.now() }); LS.set("t7g_grp", GRP);
  S.members.clear(); S.meet = null; S.meetMine = null; S.route = null; S.me = { out: false }; S.log = []; S.joke = { last: 0, turn: 0, next: 0 };
  await loadKey(); connect(); wake(true); publishPos(true); if (WH.gid !== GRP.id) whReset(); whStart(true, true);
  render();
}
function createGroup(title) {
  return startGroup({ id: rnd(12), key: b64u.enc(crypto.getRandomValues(new Uint8Array(16))), title: (title || "").trim().slice(0, 40) || defaultTitle() })
    .then(() => { const rt = window.T7G_currentRoute && window.T7G_currentRoute(); if (rt) shareRoute(rt); });
}
const defaultTitle = () => { const rt = window.T7G_currentRoute && window.T7G_currentRoute(); return rt && rt.name ? String(rt.name).slice(0, 40) : "Ausfahrt " + new Date().toLocaleDateString("de-DE", { weekday: "long" }); };
function leaveGroup() {
  if (GRP && !GRP.demo) { pubRaw("e", { u: ME.uid, n: ME.name, k: "bye", id: rnd(6), t: Date.now() }, false); pubRaw("p/" + ME.uid, null, true); if (S.meetMine) pubRaw("m", null, true); }
  stopDemo();
  setTimeout(disconnect, 600);
  GRP = null; LS.set("t7g_grp", null); S.members.clear(); S.meet = null; S.meetMine = null; S.log = []; S.act = []; banQ = []; nextBan(); wake(false);
  render();
}
function sendQuick(k) {
  unlockAudio();
  const q = QUICK.find((x) => x.k === k); if (!q) return;
  const o = { u: ME.uid, n: ME.name || "Fahrer", k, id: rnd(6), t: Date.now() };
  if (S.my) { o.la = +S.my.la.toFixed(5); o.lo = +S.my.lo.toFixed(5); }
  S.seen.add(o.u + ":" + o.id);
  pubRaw("e", o, false);
  note("ok", `Gesendet: ${q.i} ${q.t}`, online() ? "an alle in der Gruppe" : "Keine Verbindung – wird nicht ankommen", "");
}
function setMeet(clear) {
  if (clear) { S.meet = null; S.meetMine = null; pubRaw("m", null, true); note("ok", "Treffpunkt aufgehoben", ""); render(); return; }
  if (!S.my) { note("warn", "Kein GPS", "Treffpunkt braucht deinen Standort"); return; }
  S.meet = S.meetMine = { u: ME.uid, n: ME.name || "Fahrer", la: +S.my.la.toFixed(5), lo: +S.my.lo.toFixed(5), t: Date.now() };
  pubRaw("m", S.meet, true); note("ok", "Treffpunkt hier gesetzt", "alle sehen jetzt Entfernung und Richtung"); render();
}

// ---------------------------------------------------------------- Demo (ohne Netz, zum Ausprobieren allein)
function startDemo() {
  if (GRP && !GRP.demo) leaveGroup();
  unlockAudio();
  const p = LS.get("t7x_pos", null) || [47.5, 11.1];
  GRP = { id: "demo", demo: true, title: "Demo-Ausfahrt", t0: Date.now() }; S.members.clear(); S.meet = null; S.log = []; S.me = { out: false }; S.joke = { last: 0, turn: 0, next: 0 };
  const riders = [{ u: "dm1", n: "Jens", off: 260, k: "ktm.enduro", wb: 4.2, wt: 19 }, { u: "dm2", n: CFG.markName || "Marc", off: -160, k: "harley.cruiser", wb: 0.4, wt: 0 }, { u: "dm3", n: "Steffi", off: 130, k: "husq.sumo", wb: 6.8, wt: 31 }];
  const D = { t: 0, me: { la: p[0], lo: p[1], b: 45, along: 0 }, riders: riders.map((r) => Object.assign(r, { along: r.off })) };
  S.demo = D;
  const step = () => {
    if (!S.demo) return;
    D.t++;
    const tm = D.t, v = 22;
    const heading = tm < 32 ? 45 : 135;   // nach ~30 s biegt die Gruppe ab
    const k = Math.cos(p[0] * RAD) * 111320, ky = 110540;
    const pos = (along) => { const a1 = Math.min(along, 32 * v), a2 = Math.max(0, along - 32 * v); return { la: p[0] + (a1 * Math.cos(45 * RAD) + a2 * Math.cos(135 * RAD)) / ky, lo: p[1] + (a1 * Math.sin(45 * RAD) + a2 * Math.sin(135 * RAD)) / k, b: along < 32 * v ? 45 : 135 }; };
    D.me.along += v; const mp = pos(D.me.along);
    onGps({ lat: mp.la, lon: mp.lo, spd: v * 3.6, brg: heading, acc: 5, fix: true, t7g: true });
    D.riders.forEach((r) => {
      let rv = v;
      if (r.u === "dm2") rv = tm > 10 && tm < 60 ? 4 : tm >= 75 && tm < 120 ? 40 : v;   // Mark fällt zurück und holt wieder auf
      if (r.u === "dm3" && tm > 130 && tm < 300) rv = 0;   // Steffi bleibt stehen
      r.along += rv; const q = pos(r.along);
      onPos({ u: r.u, n: r.n, k: r.k, wb: r.wb, wt: r.wt, la: q.la, lo: q.lo, s: Math.round(rv * 3.6), b: q.b, t: Date.now() }, false);
    });
    if (tm === 6) joke("any");
    if (tm === 22) onEvent({ u: "dm3", n: "Steffi", k: "fuel", id: "x" + tm, la: pos(D.riders[2].along).la, lo: pos(D.riders[2].along).lo, t: Date.now() });
    if (tm === 34) { S.joke.last = 0; joke("turn"); }
    if (tm === 50) { D.riders[0].wb = 7.3; D.riders[0].wt += 7; onEvent({ u: "dm1", n: "Jens", k: "whl", d: 7.3, id: "w" + tm, t: Date.now() }); }
    if (S.view === "panel") updateLive();
  };
  D.h = setInterval(step, 1000); step();
  render();
}
function stopDemo() { if (S.demo) { clearInterval(S.demo.h); S.demo = null; if (GRP && GRP.demo) { GRP = null; S.members.clear(); S.my = null; } } }

// ---------------------------------------------------------------- Oberfläche
let root = null;
function ensureRoot() {
  if (root) return root;
  root = document.createElement("div"); root.id = "t7g"; document.body.appendChild(root);
  root.addEventListener("click", (e) => { const a = e.target.closest("[data-ga]"); if (a) onAct(a, e); });
  root.addEventListener("input", (e) => { const t = e.target; if (t.id === "t7gName") { ME.name = t.value.trim().slice(0, 24); LS.set("t7g_me", ME); } if (t.id === "t7gMark") { CFG.markName = t.value.trim().slice(0, 24); saveCfg(); } });
  return root;
}
const dark = () => { const a = $("app"); return !!(a && a.classList.contains("night")) || (!a && matchMedia("(prefers-color-scheme: dark)").matches); };
function openPanel(view) {
  ensureRoot(); S.view = view || "panel"; S.sheet = null;
  root.className = "on" + (dark() ? " dk" : "");
  renderPanel();
}
function closePanel() { S.view = null; S.sheet = null; if (root) { root.className = ""; root.innerHTML = ""; } render(); }
function renderPanel() {
  if (!root || !S.view) return;
  const body = root.querySelector(".g-body"), y = body ? body.scrollTop : 0;
  const focus = document.activeElement && root.contains(document.activeElement) && document.activeElement.tagName === "INPUT";
  if (focus && S.view === "panel" && !S.sheet) { updateLive(); return; }   // beim Tippen nicht neu aufbauen
  if (focus && S.view !== "panel") return;
  root.innerHTML = `<div class="g-head"><button class="g-x" data-ga="close">✕</button><div class="g-ttl">${GRP ? "👥 " + esc(GRP.title || "Gruppenfahrt") : "👥 Gruppenfahrt"}</div>${GRP ? `<span class="g-net ${online() ? "ok" : ""}">${GRP.demo ? "Demo" : online() ? "verbunden" : "verbinde …"}</span>` : ""}</div>
    <div class="g-body">${S.view === "join" ? joinHtml() : GRP ? groupHtml() : startHtml()}</div>${S.sheet ? sheetHtml() : ""}`;
  const nb = root.querySelector(".g-body"); if (nb) nb.scrollTop = y;
  drawRadar(); attachMap();
}
function updateLive() {
  if (!root || S.view !== "panel") return;
  if (S.sheet) return;
  const l = root.querySelector(".g-list"); if (l) l.innerHTML = listHtml();
  const t = root.querySelector(".g-top"); if (t && GRP) { const h = topHtml(); if (t._h !== h) { t.innerHTML = h; t._h = h; } }
  const nt = root.querySelector(".g-net"); if (nt && GRP) { nt.className = "g-net" + (online() ? " ok" : ""); nt.textContent = GRP.demo ? "Demo" : online() ? "verbunden" : "verbinde …"; }
  drawRadar(); updateMap();
}

// ---------------------------------------------------------------- Flüssige Bewegung: jede Markierung rollt Bild für Bild mit Tempo und Kurs weiter
// Neue Meldung = neuer Ausgangspunkt; der Unterschied zur bisher gezeigten Position wird über ~1 s weich ausgeglichen (kein Springen, kein Zurückruckeln).
const MOV = new Set(); let movRaf = 0;
function movPos(mv, now) {
  const f = mv.fix, dt = Math.min(4, Math.max(0, (now - f.t0) / 1000)), d = f.v * dt;
  let la = f.la + d * f.cy / 110540, lo = f.lo + d * f.cx / (Math.cos(f.la * RAD) * 111320);
  const k = Math.max(0, 1 - (now - mv.e0) / 1000), e = k * k * (3 - 2 * k);   // weicher Ausgleich
  return [la + mv.ela * e, lo + mv.elo * e];
}
function moveTo(mk, la, lo, kmh, brg) {
  patchLeaflet();
  const now = performance.now(), v = kmh > 4 && brg != null ? kmh / 3.6 : 0;
  const fix = { la, lo, t0: now, v, cx: v ? Math.sin(brg * RAD) : 0, cy: v ? Math.cos(brg * RAD) : 0 };
  let mv = mk._mv;
  if (!mv) { mv = mk._mv = { mk, fix, ela: 0, elo: 0, e0: 0 }; mk.setLatLng([la, lo]); }
  else {
    const cur = movPos(mv, now);
    if (distM(cur[0], cur[1], la, lo) > 1500 || document.hidden) { mv.ela = mv.elo = 0; }
    else { mv.ela = cur[0] - la; mv.elo = cur[1] - lo; mv.e0 = now; }
    mv.fix = fix;
  }
  MOV.add(mv); if (!movRaf) movRaf = requestAnimationFrame(movStep);
}
function movStep(now) {
  movRaf = 0;
  for (const mv of MOV) {
    if (!mv.mk._map) { MOV.delete(mv); continue; }
    const p = movPos(mv, now); mv.mk.setLatLng(p); mv.pos = p;
    if (mv.onFrame) mv.onFrame(p);
  }
  if (MOV.size) movRaf = requestAnimationFrame(movStep);
}
// Leaflet rundet Markierungen auf ganze Pixel – bei langsamer Bewegung sieht das wie Zittern aus. Ohne Runden gleiten sie sauber.
function patchLeaflet() {
  const L = window.L; if (!L || !L.Marker || L.Marker.prototype.__t7g) return;
  L.Marker.prototype.__t7g = true;
  L.Marker.prototype.update = function () { if (this._icon && this._map) this._setPos(this._map.project(this._latlng)._subtract(this._map.getPixelOrigin())); return this; };   // latLngToLayerPoint rundet ebenfalls
}
function glideMember(mk, m) { if (mk._t === m.t) return; mk._t = m.t; moveTo(mk, m.la, m.lo, m.s, m.b); }
function glide(mk, ll, ms, kmh, brg) { moveTo(mk, ll[0], ll[1], kmh || 0, brg); }

// ---------------------------------------------------------------- Satellitenkarte mit allen Fahrern (Leaflet, bei Bedarf nachgeladen)
const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/";
let leafP = null;
function ensureLeaflet() {
  if (window.L && window.L.map) return Promise.resolve(true);
  if (leafP) return leafP;
  leafP = new Promise((res) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "lib/leaflet/leaflet.css"; document.head.appendChild(css);
    const sc = document.createElement("script"); sc.src = "lib/leaflet/leaflet.js"; sc.onload = () => res(!!window.L); sc.onerror = () => res(false); document.head.appendChild(sc);
  });
  return leafP;
}
const GM = { map: null, el: null, layers: null, cur: "", mks: new Map(), me: null, meet: null, fitted: false };
async function attachMap() {
  const slot = $("t7gMapSlot"); if (!slot) return;
  if (!(await ensureLeaflet())) { S.noMap = true; renderPanel(); return; }
  if (!$("t7gMapSlot")) return;
  const L = window.L;
  if (!GM.map) {
    GM.el = document.createElement("div"); GM.el.className = "g-map";
    $("t7gMapSlot").appendChild(GM.el);
    GM.map = L.map(GM.el, { zoomControl: true, attributionControl: true }).setView(S.my ? [S.my.la, S.my.lo] : (LS.get("t7x_pos", null) || [48.14, 11.58]), 14);
    const o = { maxZoom: 19, maxNativeZoom: 18 };
    GM.layers = {
      sat: L.layerGroup([L.tileLayer(ESRI + "World_Imagery/MapServer/tile/{z}/{y}/{x}", Object.assign({ attribution: "Bilder © Esri, Maxar" }, o)), L.tileLayer(ESRI + "Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}", Object.assign({ opacity: .8 }, o)), L.tileLayer(ESRI + "Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", o)]),
      map: L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }),
    };
    GM.map.on("dragstart zoomstart", (e) => { if (e.originalEvent || e.type === "dragstart") GM.fitted = true; });
  } else $("t7gMapSlot").appendChild(GM.el);
  const want = CFG.gview === "map" ? "map" : "sat";
  if (GM.cur !== want) { if (GM.cur) GM.map.removeLayer(GM.layers[GM.cur]); GM.layers[want].addTo(GM.map); GM.cur = want; }
  GM.map.invalidateSize();
  updateMap();
}
function mkIcon(n, color, cls, k) { return window.L.divIcon({ className: "", iconSize: k ? [64, 40] : [34, 34], iconAnchor: k ? [32, 34] : [17, 17], html: riderHtml(n, k, color, cls) }); }
function updateMap() {
  if (!GM.map || !GM.el || !GM.el.isConnected) return;
  const L = window.L, now = Date.now(), seen = new Set(), pts = [];
  for (const m of S.members.values()) {
    if (m.la == null || now - m.rx > 30 * 60e3) continue; seen.add(m.uid); pts.push([m.la, m.lo]);
    const cls = (m.out ? "out" : "") + (now - m.rx > 60000 ? " old" : ""), fl = m.b != null && m.b > 180, key = m.n + m.k;
    let mk = GM.mks.get(m.uid);
    if (!mk) { mk = L.marker([m.la, m.lo], { icon: mkIcon(m.n, colorOf(m.uid), "", m.k) }).addTo(GM.map); mk._t = m.t; mk.on("click", () => whoSheet(m.uid)); mk._k = key; GM.mks.set(m.uid, mk); }
    else { glideMember(mk, m); if (mk._k !== key) { mk.setIcon(mkIcon(m.n, colorOf(m.uid), "", m.k)); mk._k = key; } }
    decorate(mk, m);
  }
  for (const [u, mk] of GM.mks) if (!seen.has(u)) { mk.remove(); GM.mks.delete(u); }
  if (S.my) { pts.push([S.my.la, S.my.lo]); const mkey = (ME.bike || "") + ME.name; if (!GM.me) { GM.me = L.marker([S.my.la, S.my.lo], { icon: mkIcon(ME.name || "Du", colorOf(ME.uid), "me", ME.bike), zIndexOffset: 1000 }).addTo(GM.map); GM.me._k = mkey; } else { if (GM.me._t !== S.my.t) { GM.me._t = S.my.t; glide(GM.me, [S.my.la, S.my.lo], 1000, S.my.s, S.my.b); } if (GM.me._k !== mkey) { GM.me.setIcon(mkIcon(ME.name || "Du", colorOf(ME.uid), "me", ME.bike)); GM.me._k = mkey; } } decorate(GM.me, S.my, true); }
  if (S.meet) { if (!GM.meet) GM.meet = L.marker([S.meet.la, S.meet.lo], { icon: L.divIcon({ className: "", iconSize: [30, 30], iconAnchor: [6, 28], html: '<div style="font-size:28px">🏁</div>' }) }).addTo(GM.map); else GM.meet.setLatLng([S.meet.la, S.meet.lo]); }
  else if (GM.meet) { GM.meet.remove(); GM.meet = null; }
  if (!GM.fitted && pts.length) fitAll(pts);
}
function fitAll(pts) {
  if (!GM.map) return;
  pts = pts || [...GM.mks.values()].map((m) => m.getLatLng()).concat(GM.me ? [GM.me.getLatLng()] : []);
  if (!pts.length) return;
  if (pts.length === 1) GM.map.setView(pts[0], 16); else GM.map.fitBounds(window.L.latLngBounds(pts), { padding: [36, 36], maxZoom: 17 });
}
function startHtml() {
  return `<p class="g-p">Alle sehen sich gegenseitig, und wenn jemand mehr als <b>${fmtDist(CFG.gap)}</b> zurückfällt, gibt es eine Warnung. Mitmachen geht über einen Link – einfach in die WhatsApp-Gruppe schicken.</p>
    <label class="g-lbl">Dein Name</label><input id="t7gName" class="g-in" maxlength="24" placeholder="z. B. Arno" value="${esc(ME.name)}" autocomplete="off">
    <label class="g-lbl">Dein Bike</label>${bikePickHtml()}
    <label class="g-lbl">Name der Ausfahrt</label><input id="t7gTitle" class="g-in" maxlength="40" placeholder="${esc(defaultTitle())}" autocomplete="off">
    <button class="g-big acc" data-ga="create">＋ Neue Gruppenfahrt starten</button>
    <label class="g-lbl">Schon einen Link bekommen?</label><input id="t7gLink" class="g-in" placeholder="Link oder Code hier einfügen" autocomplete="off">
    <button class="g-big" data-ga="joinLink">Mitfahren</button>
    <button class="g-big ghost" data-ga="demo">▶ Demo ausprobieren (ohne Netz)</button>
    <p class="g-small">Standorte gehen verschlüsselt nur an die Gruppe und nur, solange du mitfährst. Kein Konto nötig. Auf dem iPhone den Bildschirm anlassen (die App hält ihn wach), sonst pausiert das GPS.</p>`;
}
function joinHtml() {
  const g = S.pending || {};
  return `<p class="g-p">Du wurdest zur Gruppenfahrt <b>${esc(g.title || "ohne Namen")}</b> eingeladen.</p>
    <label class="g-lbl">Dein Name (so sehen dich die anderen)</label><input id="t7gName" class="g-in" maxlength="24" placeholder="z. B. Mark" value="${esc(ME.name)}" autocomplete="off">
    <label class="g-lbl">Dein Bike (so siehst du auf der Karte aus)</label>${bikePickHtml()}
    <button class="g-big acc" data-ga="joinGo">🏍 Mitfahren</button>
    <button class="g-big ghost" data-ga="close">Nicht jetzt</button>
    <p class="g-small">Dein Standort geht verschlüsselt nur an diese Gruppe, solange du mitfährst. Verlassen jederzeit über „Gruppe verlassen“.</p>`;
}
function groupHtml() {
  return `<div class="g-top">${topHtml()}</div>
    ${groupRest()}`;
}
function topHtml() {
  const n = (S.act || []).length, total = S.members.size + 1;
  const stat = !online() ? `<div class="g-stat off">Keine Verbindung – Standorte werden gesendet, sobald wieder Netz da ist</div>`
    : total < 2 ? `<div class="g-stat">Noch allein – lade die anderen ein ↓</div>`
    : S.groupOk ? `<div class="g-stat ok">✓ Alle zusammen · ${n} von ${total} aktiv</div>` : `<div class="g-stat bad">⚠ ${S.outCount} nicht bei der Gruppe</div>`;
  const meet = S.meet ? `<div class="g-meet">🏁 Treffpunkt (${esc(S.meet.n)}): <b>${esc(distTo(S.meet.la, S.meet.lo) || "–")}</b><button data-ga="maps" data-la="${S.meet.la}" data-lo="${S.meet.lo}">Route</button></div>` : "";
  return stat + meet;
}
function groupRest() {
  return `${CFG.gview === "radar" || S.noMap ? `<div class="g-radarw"><canvas id="t7gRadar"></canvas></div>` : `<div class="g-mapw" id="t7gMapSlot"></div>`}
    <div class="g-seg g-views">${[["sat", "🛰 Satellit"], ["map", "🗺 Karte"], ["radar", "◎ Radar"]].map(([v, t]) => `<button class="${CFG.gview === v ? "on" : ""}" data-ga="gview" data-v="${v}">${t}</button>`).join("")}${CFG.gview !== "radar" && !S.noMap ? `<button data-ga="gfit">Alle zeigen</button>` : ""}</div>
    <div class="g-list">${listHtml()}</div>
    <div class="g-sec">Schnellnachricht an alle</div>
    <div class="g-quick">${QUICK.map((q) => `<button class="${q.k === "help" ? "sos" : ""}" data-ga="${q.k === "help" ? "helpAsk" : "quick"}" data-k="${q.k}"><span>${q.i}</span>${esc(q.t)}</button>`).join("")}</div>
    <div class="g-row2"><button class="g-big" data-ga="meet">🏁 Treffpunkt hier</button>${S.meet ? `<button class="g-big ghost" data-ga="meetClr">Treffpunkt löschen</button>` : ""}</div>
    ${GRP.demo ? `<button class="g-big acc" data-ga="leave">Demo beenden</button>` : `<button class="g-big acc" data-ga="invite">📲 Andere einladen (WhatsApp)</button>`}
    ${rankHtml()}
    <div class="g-sec">Einstellungen</div>
    <div class="g-set"><span>Warnen ab Abstand</span><div class="g-seg">${[400, 800, 1500, 3000].map((v) => `<button class="${CFG.gap === v ? "on" : ""}" data-ga="gap" data-v="${v}">${fmtDist(v)}</button>`).join("")}</div></div>
    <div class="g-set"><span>Sprachansagen</span>${tog("voice")}</div>
    <div class="g-set"><span>Warntöne</span>${tog("sound")}</div>
    <div class="g-set"><span>😜 Marc-Spaß<small>Scherz-Hinweise, deutlich als Spaß markiert</small></span>${tog("mark")}</div>
    ${CFG.mark ? `<div class="g-set"><span>Wer wird geärgert?</span><input id="t7gMark" class="g-in sm" maxlength="24" value="${esc(CFG.markName)}"></div>` : ""}
    <div class="g-set"><span>Dein Name</span><input id="t7gName" class="g-in sm" maxlength="24" value="${esc(ME.name)}"></div>
    <div class="g-sec">Dein Bike</div>${bikePickHtml()}
    ${S.log.length ? `<div class="g-sec">Letzte Meldungen</div><div class="g-log">${S.log.slice(0, 8).map((l) => `<div class="${l.lvl}"><i>${new Date(l.t).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}</i>${esc(l.title)}</div>`).join("")}</div>` : ""}
    ${GRP.demo ? "" : `<button class="g-big ghost danger" data-ga="leaveAsk">Gruppe verlassen</button>`}`;
}
const tog = (k) => `<button class="g-tog ${CFG[k] ? "on" : ""}" data-ga="tog" data-k="${k}"><i></i></button>`;
function listHtml() {
  const now = Date.now(), rows = [];
  rows.push(`<div class="g-m me">${avatar(ME.name || "Du", ME.bike, colorOf(ME.uid))}<div><b>${ME.name ? esc(ME.name) + " (du)" : "Du"}</b><small>${S.my ? `${Math.round(S.my.s)} km/h` : "warte auf GPS …"}${S.me.out ? " · nicht bei der Gruppe" : ""}</small></div></div>`);
  const arr = [...S.members.values()].map((m) => ({ m, d: S.my ? distM(S.my.la, S.my.lo, m.la, m.lo) : Infinity })).sort((a, b) => a.d - b.d);
  arr.forEach(({ m, d }) => {
    const age = now - m.rx, stale = age > 60000;
    const b = S.my ? bearing(S.my.la, S.my.lo, m.la, m.lo) - (S.my.s > 8 && S.my.b != null ? S.my.b : 0) : 0;
    const st = stale ? `<em class="st">kein Signal ${ago(age)}</em>` : m.out ? `<em class="bad">${m.where === "vorn" ? "vor" : "hinter"} der Gruppe</em>` : m.stopAl ? `<em class="warn">steht</em>` : "";
    rows.push(`<div class="g-m${stale ? " old" : ""}" data-ga="who" data-u="${m.uid}">${avatar(m.n, m.k, colorOf(m.uid))}<div><b>${esc(m.n)}</b><small>${gapTxt(m) ? `<em class="gap ${m.gt < 0 ? "bh" : "vr"}">${gapTxt(m)}</em> · ` : ""}${Math.round(m.s || 0)} km/h · ${ago(age)} ${st}</small></div><span class="g-d">${S.my ? `<s style="transform:rotate(${Math.round(b)}deg)">↑</s>${fmtDist(d)}` : ""}</span></div>`);
  });
  return rows.join("");
}
function drawRadar() {
  const c = $("t7gRadar"); if (!c) return;
  const r = c.getBoundingClientRect(); if (!r.width) return;
  const dpr = window.devicePixelRatio || 1; c.width = r.width * dpr; c.height = r.height * dpr;
  const g = c.getContext("2d"); g.scale(dpr, dpr);
  const W = r.width, H = r.height, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 14, dk = root.classList.contains("dk");
  const fg = dk ? "#e8edf3" : "#101418", dim = dk ? "#5b6672" : "#a9b3bf";
  if (!S.my) { g.fillStyle = dim; g.font = "600 15px Inter,sans-serif"; g.textAlign = "center"; g.fillText("Warte auf GPS …", cx, cy); return; }
  const up = S.my.s > 8 && S.my.b != null ? S.my.b : 0;
  const pts = [...S.members.values()].filter((m) => Date.now() - m.rx < 30 * 60e3).map((m) => ({ m, d: distM(S.my.la, S.my.lo, m.la, m.lo), b: bearing(S.my.la, S.my.lo, m.la, m.lo) }));
  if (S.meet) pts.push({ meet: true, d: distM(S.my.la, S.my.lo, S.meet.la, S.meet.lo), b: bearing(S.my.la, S.my.lo, S.meet.la, S.meet.lo) });
  const far = Math.max(300, ...pts.map((p) => p.d));
  const steps = [250, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000]; const scale = steps.find((s) => s >= far * 1.1) || far * 1.1;
  g.strokeStyle = dim; g.lineWidth = 1; g.fillStyle = dim; g.font = "600 11px Inter,sans-serif"; g.textAlign = "left";
  [0.5, 1].forEach((f) => { g.beginPath(); g.arc(cx, cy, R * f, 0, 7); g.stroke(); g.fillText(fmtDist(scale * f), cx + 4, cy - R * f + 12); });
  if (CFG.gap < scale) { g.setLineDash([5, 5]); g.strokeStyle = "#e5484d88"; g.beginPath(); g.arc(cx, cy, R * CFG.gap / scale, 0, 7); g.stroke(); g.setLineDash([]); }
  g.fillStyle = dim; g.textAlign = "center"; g.fillText(up ? "▲ Fahrtrichtung" : "N", cx, 11);
  pts.forEach((p) => {
    const a = (p.b - up) * RAD, rr = R * Math.min(1, p.d / scale), x = cx + Math.sin(a) * rr, y = cy - Math.cos(a) * rr;
    if (p.meet) { g.font = "20px sans-serif"; g.fillText("🏁", x, y + 7); return; }
    const old = Date.now() - p.m.rx > 60000;
    g.globalAlpha = old ? 0.4 : 1; g.fillStyle = colorOf(p.m.uid); g.beginPath(); g.arc(x, y, 13, 0, 7); g.fill();
    if (p.m.out) { g.strokeStyle = "#e5484d"; g.lineWidth = 3; g.beginPath(); g.arc(x, y, 17, 0, 7); g.stroke(); }
    g.fillStyle = "#fff"; g.font = "800 11px Inter,sans-serif"; g.fillText(initials(p.m.n), x, y + 4); g.globalAlpha = 1;
  });
  g.fillStyle = colorOf(ME.uid); g.strokeStyle = dk ? "#000" : "#fff"; g.lineWidth = 2;
  g.beginPath(); g.moveTo(cx, cy - 13); g.lineTo(cx + 9, cy + 10); g.lineTo(cx, cy + 5); g.lineTo(cx - 9, cy + 10); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = fg;
}
function sheetHtml() {
  const s = S.sheet;
  return `<div class="g-sheet" data-ga="sheetBg"><div class="g-sh"><h3>${esc(s.title)}</h3>${s.html || ""}${(s.items || []).map((it, i) => `<button class="g-big ${it.cls || ""}" data-ga="sheetIt" data-i="${i}">${esc(it.label)}</button>`).join("")}</div></div>`;
}
function sheet(title, html, items) { S.sheet = { title, html, items }; renderPanel(); }
function inviteSheet() {
  const link = inviteLink(), rt = S.route, txt = `🏍 Gruppenfahrt „${GRP.title}“ mit T7 ${SOLO ? "Supermoto" : "Nav"}${rt ? `\nRoute: ${rt.name} (${de(routeLen(rt.pts) / 1000, 0)} km)` : ""}\n\nLink antippen, Namen eingeben, mitfahren – die Route ist gleich dabei:\n${link}\n\nIm Browser (iPhone: Safari) öffnen. Standort geht nur verschlüsselt an die Gruppe.`;
  sheet("Andere einladen", `<p class="g-p">Schick den Link in eure WhatsApp-Gruppe. Wer ihn antippt, ist mit einem Namen sofort dabei.</p><div class="g-code">${esc(link)}</div>`, [
    { label: "💬 In WhatsApp teilen", cls: "wa", fn: () => { const u = "https://wa.me/?text=" + encodeURIComponent(txt); if (APK && window.Android && window.Android.openUrl) window.Android.openUrl(u); else window.open(u, "_blank"); } },
    { label: "⇪ Teilen …", fn: async () => { try { if (navigator.share) await navigator.share({ text: txt }); else { await navigator.clipboard.writeText(txt); note("ok", "Einladung kopiert", "in eine Nachricht einfügen"); } } catch (e) { if (e && e.name !== "AbortError") note("warn", "Teilen nicht möglich", ""); } } },
    { label: "⧉ Link kopieren", fn: async () => { try { await navigator.clipboard.writeText(link); note("ok", "Link kopiert", ""); } catch { note("warn", "Kopieren nicht möglich", "Link oben markieren und kopieren"); } } },
    { label: "Fertig", cls: "ghost", fn: () => {} },
  ]);
}
const routeLen = (p) => { let d = 0; for (let i = 1; i < p.length; i++) d += distM(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]); return d; };
function whoSheet(uid) {
  const m = S.members.get(uid); if (!m) return;
  sheet(m.n, `<p class="g-p">${esc(distTo(m.la, m.lo) || "Entfernung unbekannt (kein eigenes GPS)")}<br>${Math.round(m.s || 0)} km/h · letzte Meldung ${ago(Date.now() - m.rx)}</p>`, [
    { label: "🧭 Route in Karten-App", fn: () => openMaps(m.la, m.lo) },
    { label: "Schließen", cls: "ghost", fn: () => {} },
  ]);
}
function openMaps(la, lo) {
  const u = IOS ? `https://maps.apple.com/?daddr=${la},${lo}&dirflg=d` : `https://www.google.com/maps/dir/?api=1&destination=${la},${lo}`;
  if (APK && window.Android && window.Android.openUrl) window.Android.openUrl(u); else window.open(u, "_blank");
}
function onAct(el, e) {
  const a = el.dataset.ga;
  switch (a) {
    case "close": if (S.view === "join") S.pending = null; closePanel(); break;
    case "create": { unlockAudio(); const t = $("t7gTitle"); if (!ME.name) { note("warn", "Bitte deinen Namen eingeben", ""); $("t7gName") && $("t7gName").focus(); return; } createGroup(t && t.value).then(() => { openPanel(); inviteSheet(); }); break; }
    case "joinLink": { const v = ($("t7gLink") || {}).value, g = parseInvite(v); if (!g) { note("warn", "Link nicht erkannt", "Den ganzen Einladungslink einfügen"); return; } if (!ME.name) { note("warn", "Bitte deinen Namen eingeben", ""); return; } startGroup(g).then(() => openPanel()); break; }
    case "joinGo": { if (!ME.name) { note("warn", "Bitte deinen Namen eingeben", ""); $("t7gName") && $("t7gName").focus(); return; } const g = S.pending; S.pending = null; if (g) startGroup(g).then(() => { openPanel(); note("ok", `Du fährst mit: ${g.title || "Gruppenfahrt"}`, ""); }); break; }
    case "demo": startDemo(); openPanel(); break;
    case "invite": inviteSheet(); break;
    case "quick": sendQuick(el.dataset.k); break;
    case "helpAsk": sheet("Hilfe-Ruf an alle senden?", `<p class="g-p">Alle in der Gruppe bekommen einen lauten Alarm mit deinem Standort.</p>`, [{ label: "🆘 Ja, Hilfe rufen", cls: "sos", fn: () => sendQuick("help") }, { label: "Abbrechen", cls: "ghost", fn: () => {} }]); break;
    case "meet": setMeet(false); break;
    case "meetClr": setMeet(true); break;
    case "maps": openMaps(el.dataset.la, el.dataset.lo); if (el.closest("#t7gBan")) nextBan(); break;
    case "banOk": nextBan(); break;
    case "gap": CFG.gap = +el.dataset.v; saveCfg(); S.me.out = false; S.members.forEach((m) => (m.out = false)); renderPanel(); break;
    case "tog": CFG[el.dataset.k] = !CFG[el.dataset.k]; saveCfg(); unlockAudio(); renderPanel(); if (el.dataset.k === "mark" && CFG.mark) { S.joke.last = 0; joke("any", markName() || CFG.markName || "Marc"); } break;
    case "who": whoSheet(el.dataset.u); break;
    case "whOn": whStart(true); break;
    case "bikeB": case "bikeT": { const cur = bikeOf(ME.bike); const br = a === "bikeB" ? el.dataset.v : (cur.b ? cur.b[0] : "sonst"), ty = a === "bikeT" ? el.dataset.v : cur.t; ME.bike = br + "." + ty; LS.set("t7g_me", ME); S.lastPub = 0; publishPos(true); renderPanel(); break; }
    case "gview": CFG.gview = el.dataset.v; saveCfg(); GM.fitted = false; renderPanel(); break;
    case "gfit": GM.fitted = false; fitAll(); GM.fitted = true; break;
    case "leaveAsk": sheet("Gruppe verlassen?", `<p class="g-p">Dein Standort wird nicht mehr geteilt. Mit dem Link kannst du jederzeit wieder beitreten.</p>`, [{ label: "Ja, verlassen", cls: "danger", fn: () => { leaveGroup(); } }, { label: "Abbrechen", cls: "ghost", fn: () => {} }]); break;
    case "leave": leaveGroup(); break;
    case "sheetIt": { const it = S.sheet && S.sheet.items[+el.dataset.i]; S.sheet = null; renderPanel(); if (it && it.fn) it.fn(); break; }
    case "sheetBg": if (e.target === el) { S.sheet = null; renderPanel(); } break;
  }
}

// ---------------------------------------------------------------- Knöpfe in der App & Abzeichen
function badgeTxt() {
  if (!GRP) return "👥 Gruppe";
  const total = S.members.size + 1;
  return `👥 ${total}${!online() ? " ⋯" : S.groupOk ? " ✓" : " ⚠ " + S.outCount}`;
}
function render() {
  const cls = !GRP ? "" : !online() ? "off" : S.groupOk ? "ok" : "bad";
  const pill = $("t7gPill"); if (pill) { pill.textContent = GRP ? badgeTxt().replace("👥 ", "Gruppe ") : "Gruppe"; pill.className = "xpill t7g-pill " + cls; }
  const pb = $("t7gPh"); if (pb) { pb.textContent = badgeTxt(); pb.className = "t7g-ph " + cls; }
  // im Hardenduro-Modus (eigene Vollbild-Ansicht) ein kleines Abzeichen oben
  const xr = $("xroot"), show = GRP && xr && xr.classList.contains("on") && !S.view;
  let bd = $("t7gBadge");
  if (show && !bd) { bd = document.createElement("button"); bd.id = "t7gBadge"; bd.addEventListener("click", () => openPanel()); document.body.appendChild(bd); }
  if (bd) { bd.hidden = !show; bd.textContent = badgeTxt(); bd.className = cls; }
  if (S.view === "panel") { if (!!GRP !== !!root.querySelector(".g-top")) renderPanel(); else updateLive(); }
}
function addButtons() {
  const gps = $("stGps");
  if (gps && !$("t7gPill")) {
    const b = document.createElement("button"); b.id = "t7gPill"; b.className = "xpill t7g-pill"; b.textContent = "Gruppe";
    b.addEventListener("click", () => openPanel());
    const pills = gps.parentNode.querySelectorAll(".xpill"); (pills.length ? pills[pills.length - 1] : gps).after(b);
  }
  const pm = document.querySelector("#phone .pmap");
  if (pm && !$("t7gPh")) {
    const b = document.createElement("button"); b.id = "t7gPh"; b.className = "t7g-ph"; b.textContent = "👥 Gruppe";
    b.addEventListener("click", (e) => { e.stopPropagation(); openPanel(); });
    pm.appendChild(b);
  }
  render();
}
function checkHash() {
  const g = parseInvite(location.hash) || parseInvite(location.search);
  if (!g) return;
  try { history.replaceState(null, "", location.pathname + location.search.replace(/[?&]gruppe=[^&]*/, "")); } catch {}
  if (GRP && GRP.id === g.id) { openPanel(); return; }
  S.pending = g; openPanel("join");
  if (GRP && !GRP.demo) note("info", "Du bist noch in einer anderen Gruppe", "„Mitfahren“ wechselt in die neue Gruppe");
}
window.addEventListener("hashchange", checkHash);

function init() {
  if (SOLO) soloGps();
  else if (!hookApp()) { let n = 0; const h = setInterval(() => { if (hookApp() || ++n > 20) clearInterval(h); }, 500); }
  [100, 900, 2500].forEach((t) => setTimeout(addButtons, t));
  setInterval(() => { analyze(); jokeTimer(); render(); }, 2000);
  setInterval(() => publishPos(), 1000);
  if (GRP && !GRP.demo) { loadKey().then(connect); wake(true); }
  else if (GRP && GRP.demo) { GRP = null; LS.set("t7g_grp", null); }
  whStart(false);   // Wheelies werden immer aufgenommen (Android sofort, iPhone ab dem ersten Antippen)
  ["touchend", "click"].forEach((ev) => document.addEventListener(ev, () => { if (!WHS.on) whStart(true, true); }, { capture: true }));
  checkHash();
  if (Q.get("gdemo") === "1") { startDemo(); openPanel(); }
  ["touchend", "click"].forEach((ev) => document.addEventListener(ev, unlockAudio, { once: true, capture: true }));
}
window.T7G = { movPos, patchLeaflet, moveTo, decorate, glide, glideMember, gapShort, gapTxt, riderHtml, bikeSvg, myBike: () => ME.bike || "", shareRoute, inGroup: () => !!GRP, online, invite: () => { openPanel(); if (GRP && !GRP.demo) inviteSheet(); }, colorOf, initials, open: openPanel, close: closePanel, demo: startDemo, state: () => ({ GRP, ME, CFG, S }), parseInvite, inviteLink, joke, analyze };
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
