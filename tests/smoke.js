#!/usr/bin/env node
// T7 Nav – Rauchtest im echten Browser (Playwright/Chromium). Aufruf:  node tests/smoke.js [Ausgabeordner]
// Startet einen kleinen Webserver, öffnet die App quer und hochkant, prüft die wichtigsten Abläufe
// und legt Bildschirmfotos ab. Ende mit Code 1, wenn eine Prüfung scheitert.
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, ".."), OUT = path.resolve(process.argv[2] || path.join(ROOT, "tests", "out"));
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const results = []; let failed = 0;
const check = (name, ok, info = "") => { results.push(`${ok ? "OK  " : "FAIL"} ${name}${info ? " – " + info : ""}`); if (!ok) failed++; };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split("?")[0]).replace(/^\/$/, "/index.html")); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r); });
  await new Promise((r) => srv.listen(0, r)); const url = `http://localhost:${srv.address().port}/index.html`;
  const b = await chromium.launch();
  const mk = async (w, h) => { const ctx = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block", hasTouch: true, locale: "de-DE", timezoneId: "Europe/Berlin" }); const p = await ctx.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); return p; };
  const noOverflow = (p, sel) => p.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.offsetParent && (e.scrollWidth > e.clientWidth + 2)).map((e) => e.id || e.className).slice(0, 5), sel);

  // ---------- 1) Querformat: App wie bisher + neue Knöpfe
  let p = await mk(844, 390); await p.goto(url); await p.waitForTimeout(1200);
  check("quer: App startet ohne Skriptfehler", p.errs.length === 0, p.errs.join(" | "));
  check("quer: Design Rally ist Standard", await p.evaluate(() => document.getElementById("app").classList.contains("x-rally")));
  check("quer: Knöpfe Enduro/Tools in der Statuszeile", (await p.locator(".xpill").count()) === 2);
  check("quer: Statuszeile läuft nicht über", await p.evaluate(() => { const s = document.querySelector(".status"); return s.scrollWidth <= s.clientWidth + 1; }));
  await p.evaluate(() => window.T7webSim(50.9172, 7.9415, 23, 80)); await p.waitForTimeout(1500);
  await p.screenshot({ path: path.join(OUT, "quer-home-rally.png") });
  for (const pg of ["karte", "road", "car", "stats", "lib", "setup"]) { await p.click(`[data-page="${pg}"]`); await p.waitForTimeout(350); if (pg === "setup") await p.screenshot({ path: path.join(OUT, "quer-setup-rally.png") }); }
  check("quer: alle 7 Seiten lassen sich öffnen", await p.evaluate(() => document.getElementById("p-setup").classList.contains("on")) && p.errs.length === 0, p.errs.join(" | "));
  await p.click(".xpill.go"); await p.waitForTimeout(700);
  check("quer: Enduro öffnet und bekommt GPS aus der App", (await p.textContent("#xeGps")).includes("GPS ±"), await p.textContent("#xeGps"));
  check("quer: Tempo aus der App wird angezeigt", (await p.textContent("#xeSpd")) === "23", await p.textContent("#xeSpd"));
  await p.screenshot({ path: path.join(OUT, "quer-enduro.png") });
  await p.click('[data-a="close"]'); check("quer: Enduro schließt wieder", !(await p.evaluate(() => document.getElementById("xroot").classList.contains("on"))));
  await p.click(".xpill:not(.go)"); await p.waitForTimeout(300); await p.screenshot({ path: path.join(OUT, "quer-tools.png") });
  check("quer: Tageslicht wird berechnet", /\d\d:\d\d/.test(await p.textContent(".xt-body .xcard")));
  // Design zurück auf klassisch und wieder auf Rally
  await p.click('[data-a="design"][data-v="klassik"]'); await p.waitForLoadState("load"); await p.waitForTimeout(900);
  check("Design: Umschalten auf Klassisch wirkt und bleibt nach Neuladen", await p.evaluate(() => !document.getElementById("app").classList.contains("x-rally")));
  await p.screenshot({ path: path.join(OUT, "quer-home-klassisch.png") });
  await p.click(".xpill:not(.go)"); await p.click('[data-a="design"][data-v="rally"]'); await p.waitForLoadState("load"); await p.waitForTimeout(600);
  check("Design: zurück auf Rally", await p.evaluate(() => document.getElementById("app").classList.contains("x-rally")));
  check("quer: keine Skriptfehler am Ende", p.errs.length === 0, p.errs.join(" | "));
  await p.context().close();

  // ---------- 2) Hochkant (iPhone): Hardenduro-Modus
  p = await mk(390, 844); await p.goto(url + "?xdemo=1"); await p.waitForTimeout(1500);
  check("hochkant: Hardenduro öffnet automatisch", await p.evaluate(() => document.getElementById("xroot").classList.contains("on") && !!document.querySelector(".xe")));
  check("hochkant: Hinweis „quer halten“ ist ausgeblendet", await p.evaluate(() => getComputedStyle(document.getElementById("t7rotate")).display === "none"));
  await p.click('[data-a="tour"]'); await p.waitForTimeout(300);
  await p.click('[data-a="mark"]'); await p.click('.xsheet .it >> nth=0'); await p.waitForTimeout(6000);
  await p.click('[data-a="lap"]'); await p.waitForTimeout(1300); await p.click('[data-a="lap"]');
  const st = await p.evaluate(() => { const s = window.T7X.state(); return { on: s.T.on, pts: s.T.pts.length, dist: s.T.dist, marks: s.T.marks.length, laps: s.SW.laps.length }; });
  check("hochkant: Tour zeichnet Spur auf", st.on && st.pts >= 3 && st.dist > 15, JSON.stringify(st));
  check("hochkant: Punkt gemerkt, Sektion gestoppt", st.marks === 1 && st.laps === 1, JSON.stringify(st));
  check("hochkant: Rückweg zeigt Entfernung zum Start", /\d/.test(await p.textContent("#xeTgtD")), await p.textContent("#xeTgtD"));
  check("hochkant: Neigung wird angezeigt", /\d+°/.test(await p.textContent("#xePitch")));
  check("hochkant: nichts läuft seitlich über", (await noOverflow(p, ".xe .xnum, .xe-btns button, .xe-head")).length === 0, JSON.stringify(await noOverflow(p, ".xe .xnum, .xe-btns button, .xe-head")));
  check("hochkant: passt ohne Scrollen auf den Bildschirm", await p.evaluate(() => { const r = document.querySelector(".xe-btns").getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.height >= 60; }));
  check("hochkant: Knöpfe groß genug für Handschuhe (≥ 60 px)", await p.evaluate(() => [...document.querySelectorAll(".xe-btns button")].every((b) => b.getBoundingClientRect().height >= 60 && b.getBoundingClientRect().width >= 60)));
  await p.screenshot({ path: path.join(OUT, "hoch-enduro.png") });
  await p.click('[data-a="sos"]'); await p.waitForTimeout(200); check("hochkant: Standort-Blatt zeigt Koordinaten", /50\.\d{5}, 7\.\d{5}/.test(await p.textContent(".xsheet .coords")));
  await p.screenshot({ path: path.join(OUT, "hoch-standort.png") }); await p.mouse.click(195, 40);
  await p.click(".xe-back"); await p.waitForTimeout(200); check("hochkant: Zielauswahl listet Start + Punkt", (await p.locator(".xsheet .it").count()) === 2); await p.mouse.click(195, 40);
  const gpx = await p.evaluate(() => window.T7X.gpxText());
  check("GPX: enthält Spur und Wegpunkt", gpx.includes("<trkpt") && gpx.includes("<wpt") && gpx.trim().endsWith("</gpx>"));
  await p.reload(); await p.waitForTimeout(1200);
  check("hochkant: Tour übersteht ein Neuladen", await p.evaluate(() => { const s = window.T7X.state(); return s.T.on && s.T.pts.length >= 3 && s.T.marks.length === 1; }));
  await p.click('[data-a="tools"]'); await p.waitForTimeout(300); await p.screenshot({ path: path.join(OUT, "hoch-tools.png"), fullPage: false });
  await p.click('[data-a="chk"] >> nth=0'); await p.click('[data-a="pr"] >> nth=0'); await p.click('[data-a="press"] >> nth=2');
  check("Tools: Checkliste, Reifendruck, Hinweis „aufpumpen“", await p.evaluate(() => document.querySelectorAll(".xchk.on").length === 1 && /aufpumpen/.test(document.querySelector(".xt-body").textContent) && JSON.parse(localStorage.t7x_press)[0].f === 2.2));
  const sun = await p.evaluate(() => { const s = window.T7X.sunTimes(50.92, 7.94, new Date("2026-06-21T12:00:00+02:00")); return [s.rise.toISOString(), s.set.toISOString()]; });
  check("Tageslicht: 21. Juni bei Siegen ≈ 05:15–21:45 Uhr", Math.abs(new Date(sun[0]) - new Date("2026-06-21T03:15:00Z")) < 6e5 && Math.abs(new Date(sun[1]) - new Date("2026-06-21T19:45:00Z")) < 6e5, sun.join(" / "));
  check("hochkant: keine Skriptfehler", p.errs.length === 0, p.errs.join(" | "));
  // drehen: hochkant -> quer schließt den automatisch geöffneten Modus
  await p.click('[data-a="enduro"]'); await p.setViewportSize({ width: 844, height: 390 }); await p.waitForTimeout(500);
  check("Drehen auf quer: zurück zur normalen App", !(await p.evaluate(() => document.getElementById("xroot").classList.contains("on"))));
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(500);
  check("Drehen auf hochkant: Hardenduro wieder da", await p.evaluate(() => !!document.querySelector(".xe")));
  await p.context().close();

  // ---------- 3) kleines iPhone (SE) hochkant + Tagfarben
  p = await mk(375, 667); await p.goto(url + "?xdemo=1"); await p.waitForTimeout(2500);
  check("iPhone SE: passt ohne Überlauf", (await noOverflow(p, ".xe .xnum, .xe-btns button")).length === 0 && await p.evaluate(() => document.querySelector(".xe-btns").getBoundingClientRect().bottom <= innerHeight + 1), JSON.stringify(await noOverflow(p, ".xe .xnum, .xe-btns button")));
  check("iPhone SE: Werte werden nicht abgeschnitten", await p.evaluate(() => ["xePitch", "xeRoll", "xeTgtD", "xeSpd"].every((id) => { const e = document.getElementById(id).getBoundingClientRect(), c = document.getElementById(id).closest(".xcard").getBoundingClientRect(); return e.bottom <= c.bottom + 1 && e.top >= c.top - 1; })));
  await p.screenshot({ path: path.join(OUT, "hoch-enduro-se.png") });
  await p.click('[data-a="tools"]'); await p.waitForTimeout(200);
  check("iPhone SE: Reifendruck-Namen nicht abgeschnitten", await p.evaluate(() => [...document.querySelectorAll(".xpr .nm")].every((e) => e.scrollWidth <= e.clientWidth + 1)));
  await p.context().close();

  await b.close(); srv.close();
  console.log(results.join("\n")); console.log(`\n${results.length - failed}/${results.length} Prüfungen bestanden · Bilder: ${OUT}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
