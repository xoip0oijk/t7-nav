#!/usr/bin/env node
// T7 Nav – Test der Tankanzeige (ESP32) ohne echten Server: WebSocket wird im Browser nachgebildet und
// liefert MQTT-Pakete wie broker.emqx.io. Aufruf:  node tests/tank.js [Ausgabeordner]
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, ".."), OUT = path.resolve(process.argv[2] || path.join(ROOT, "tests", "out"));
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png", ".webmanifest": "application/manifest+json" };
let failed = 0; const check = (n, ok, i = "") => { console.log(`${ok ? "OK  " : "FAIL"} ${n}${i ? " – " + i : ""}`); if (!ok) failed++; };

const FAKE = () => {
  window.__tkSent = []; window.__tkSock = [];
  const enc = (s) => new TextEncoder().encode(s);
  const pub = (topic, obj) => { const t = enc(topic), p = enc(JSON.stringify(obj)), body = [t.length >> 8, t.length & 255, ...t, ...p];
    const len = []; let n = body.length; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; len.push(b); } while (n);
    return new Uint8Array([0x31, ...len, ...body]); };   // PUBLISH, retained
  class WS { constructor(url, proto) { this.url = url; this.proto = proto; window.__tkSock.push(this); setTimeout(() => this.onopen && this.onopen(), 20); }
    send(d) { const a = new Uint8Array(d); window.__tkSent.push([this.url, a[0]]);
      if (a[0] === 0x82) { const tl = (a[4] << 8) | a[5], topic = new TextDecoder().decode(a.subarray(6, 6 + tl)); this.topic = topic; } }
    close() { this.onclose && this.onclose(); } }
  window.WebSocket = WS;
  window.__tkPush = (obj, split) => { for (const s of window.__tkSock) { if (!s.topic) continue; const pk = pub(s.topic, obj);
    if (split) { s.onmessage({ data: pk.slice(0, 7).buffer }); s.onmessage({ data: pk.slice(7).buffer }); } else s.onmessage({ data: pk.buffer }); } };
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split("?")[0]).replace(/^\/$/, "/index.html")); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r); });
  await new Promise((r) => srv.listen(0, r)); const url = `http://localhost:${srv.address().port}/index.html`;
  const b = await chromium.launch();
  const mk = async (w, h) => { const ctx = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block", hasTouch: true, locale: "de-DE" }); await ctx.addInitScript(FAKE); const p = await ctx.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); return p; };
  const now = () => Math.floor(Date.now() / 1000);

  let p = await mk(1180, 720); await p.goto(url + "?phone=0#tank=ab23cd45"); await p.waitForTimeout(1200);
  check("quer: startet ohne Skriptfehler", p.errs.length === 0, p.errs.join(" | "));
  const subs = await p.evaluate(() => window.__tkSock.map((s) => s.url + " " + s.topic + " " + s.proto));
  check("abonniert bei beiden Servern t7nav1/tank/<code>", subs.length === 2 && subs.every((s) => s.includes("t7nav1/tank/ab23cd45 mqtt")), subs.join(" | "));
  check("Tank-Knopf in der Statuszeile", (await p.locator(".xpill.xtank").count()) === 1);
  await p.evaluate((ts) => window.__tkPush({ v: 1, l: 9.4, p: 59, r: 0, mv: 1834, tank: 16, res: 4.3, kal: 9, ts }, true), now()); await p.waitForTimeout(200);
  check("Liter erscheinen (Paket auf zwei Rahmen verteilt)", (await p.textContent(".xpill.xtank")) === "⛽ 9,4 l", await p.textContent(".xpill.xtank"));
  check("Statuszeile läuft nicht über", await p.evaluate(() => { const s = document.querySelector(".status"); return s.scrollWidth <= s.clientWidth + 1; }));
  await p.screenshot({ path: path.join(OUT, "tank-quer.png") });
  await p.click(".xpill.xtank"); await p.waitForTimeout(300);
  const card = await p.textContent("#xtTank");
  check("Tools-Karte zeigt Liter, Prozent, Reichweite", /9,4 l/.test(card) && /59 %/.test(card) && /219 km/.test(card), card.slice(0, 160));
  await p.screenshot({ path: path.join(OUT, "tank-tools.png") });
  await p.evaluate((ts) => window.__tkPush({ v: 1, l: 3.1, p: 19, r: 1, mv: 700, tank: 16, res: 4.3, kal: 9, ts }), now() + 1); await p.waitForTimeout(200);
  check("Reserve: Knopf wird gelb", (await p.getAttribute(".xpill.xtank", "data-lv")) === "warn");
  await p.evaluate((ts) => window.__tkPush({ v: 1, l: 9, p: 56, ts }), now() - 3600); await p.waitForTimeout(200);
  check("ältere Nachricht vom zweiten Server wird verworfen", (await p.textContent(".xpill.xtank")) === "⛽ 3,1 l");
  await p.close();

  p = await mk(390, 844); await p.goto(url + "?phone=1#tank=ab23cd45"); await p.waitForTimeout(1500);
  await p.evaluate((ts) => window.__tkPush({ v: 1, l: 1.6, p: 10, r: 1, mv: 600, tank: 16, res: 4.3, kal: 9, ts }), now()); await p.waitForTimeout(300);
  check("Handy-Ansicht: Tank in der Kopfzeile, rot unter 2 l", (await p.textContent("#xPhTank")) === "⛽ 1,6 l" && (await p.getAttribute("#xPhTank", "data-lv")) === "low");
  check("Handy-Ansicht: keine Skriptfehler", p.errs.length === 0, p.errs.join(" | "));
  await p.screenshot({ path: path.join(OUT, "tank-handy.png") });
  await p.close();

  p = await mk(1180, 720); await p.goto(url + "?phone=0"); await p.waitForTimeout(1000);
  check("ohne Kopplung: kein Tank-Knopf, keine Verbindung", (await p.locator(".xtank").count()) === 0 && (await p.evaluate(() => window.__tkSock.length)) === 0);
  await b.close(); srv.close();
  console.log(failed ? `${failed} Prüfung(en) fehlgeschlagen` : "Alles OK"); process.exit(failed ? 1 : 0);
})();
