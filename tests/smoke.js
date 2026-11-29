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
  let p = await mk(1180, 720); await p.goto(url + "?phone=0"); await p.waitForTimeout(1200);
  check("quer: App startet ohne Skriptfehler", p.errs.length === 0, p.errs.join(" | "));
  check("quer: Design wie die APK ist Standard", await p.evaluate(() => !document.getElementById("app").classList.contains("x-rally")));
  check("quer: Knöpfe Enduro/Tools/Gruppe in der Statuszeile", (await p.locator(".xpill").count()) === 3 && (await p.locator("#t7gPill").count()) === 1);
  check("quer: Statuszeile läuft nicht über", await p.evaluate(() => { const s = document.querySelector(".status"); return s.scrollWidth <= s.clientWidth + 1; }));
  await p.evaluate(() => window.T7webSim(50.9172, 7.9415, 23, 80)); await p.waitForTimeout(1500);
  await p.screenshot({ path: path.join(OUT, "quer-home.png") });
  for (const pg of ["karte", "road", "car", "stats", "gadgets", "lib", "setup"]) { await p.click(`[data-page="${pg}"]`); await p.waitForTimeout(350); if (pg === "setup") await p.screenshot({ path: path.join(OUT, "quer-setup.png") }); }
  check("quer: alle 8 Seiten lassen sich öffnen", await p.evaluate(() => document.getElementById("p-setup").classList.contains("on")) && p.errs.length === 0, p.errs.join(" | "));
  await p.evaluate(() => window.T7webSim(50.9173, 7.9416, 23, 80)); await p.click(".xpill.go"); await p.waitForTimeout(700);
  check("quer: Enduro öffnet und bekommt GPS aus der App", (await p.textContent("#xeGps")).includes("GPS ±"), await p.textContent("#xeGps"));
  check("quer: Tempo aus der App wird angezeigt", (await p.textContent("#xeSpd")) === "23", await p.textContent("#xeSpd"));
  await p.screenshot({ path: path.join(OUT, "quer-enduro.png") });
  await p.click('[data-a="close"]'); check("quer: Enduro schließt wieder", !(await p.evaluate(() => document.getElementById("xroot").classList.contains("on"))));
  await p.click(".xpill:not(.go)"); await p.waitForTimeout(300); await p.screenshot({ path: path.join(OUT, "quer-tools.png") });
  check("quer: Tageslicht wird berechnet", /\d\d:\d\d/.test(await p.textContent(".xt-body .xcard")));
  // Design auf Rally und wieder zurück
  await p.click('[data-a="design"][data-v="rally"]'); await p.waitForLoadState("load"); await p.waitForTimeout(900);
  check("Design: Umschalten auf Rally wirkt und bleibt nach Neuladen", await p.evaluate(() => document.getElementById("app").classList.contains("x-rally")));
  await p.screenshot({ path: path.join(OUT, "quer-home-rally.png") });
  await p.click(".xpill:not(.go)"); await p.click('[data-a="design"][data-v="klassik"]'); await p.waitForLoadState("load"); await p.waitForTimeout(600);
  check("Design: zurück auf APK-Design", await p.evaluate(() => !document.getElementById("app").classList.contains("x-rally")));
  check("quer: keine Skriptfehler am Ende", p.errs.length === 0, p.errs.join(" | "));
  await p.context().close();

  // ---------- 2) Hochkant (iPhone): Hardenduro-Modus
  p = await mk(390, 844); await p.goto(url + "?xdemo=1"); await p.waitForTimeout(1500);
  check("Handy: Fahrer-Ansicht der App ist da, mit Knopf „Enduro“", await p.evaluate(() => !document.getElementById("phone").hidden && document.querySelectorAll("#phone .pbtns button").length === 5 && !document.querySelector(".xe")));
  check("Handy: fünf Knöpfe passen nebeneinander", await p.evaluate(() => [...document.querySelectorAll("#phone .pbtns button")].every((b) => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().width >= 60)));
  await p.screenshot({ path: path.join(OUT, "hoch-fahrer.png") });
  await p.click("#phBEnduro"); await p.waitForTimeout(500);
  check("Handy: „Enduro“ öffnet den Hardenduro-Modus", await p.evaluate(() => !!document.querySelector(".xe")));
  // GPX-Track laden (über die App-Schnittstelle, wie ein Import) und abfahren
  await p.click('.xe-btns [data-a="gpx"]'); await p.waitForTimeout(400);
  check("GPX-Menü: Import und Beispiel-Runde angeboten", /importieren/.test(await p.textContent(".xsheet")) && /Beispiel-Runde/.test(await p.textContent(".xsheet")));
  await p.click('.xsheet .it:has-text("Beispiel-Runde")'); await p.waitForTimeout(500);
  await p.click('[data-a="tour"]'); await p.waitForTimeout(300);
  await p.click('[data-a="mark"]'); await p.click('.xsheet .it >> nth=0'); await p.waitForTimeout(6000);
  const st = await p.evaluate(() => { const s = window.T7X.state(); return { on: s.T.on, pts: s.T.pts.length, dist: s.T.dist, marks: s.T.marks.length, rt: s.RT && s.RT.pts.length, L: s.RT && Math.round(s.RT.L), off: s.NAV && Math.round(s.NAV.off), left: s.NAV && Math.round(s.NAV.left), w: s.RT && s.RT.wpts.length }; });
  check("GPX: Track geladen mit Wegpunkten", st.rt === 241 && st.L > 2500 && st.w === 3, JSON.stringify(st));
  check("GPX: Position wird auf dem Track geführt", st.off != null && st.off < 20 && st.left < st.L && st.left > st.L - 400, JSON.stringify(st));
  check("GPX: Anzeige „Auf dem Track“ + Rest + nächster Wegpunkt", (await p.textContent("#xeNavS")) === "Auf dem Track" && /km/.test(await p.textContent("#xeNavD")) && /Steile Auffahrt in/.test(await p.textContent("#xeNavH")), await p.textContent(".xe-nav"));
  check("hochkant: Aufnahme zeichnet Spur auf", st.on && st.pts >= 3 && st.dist > 15 && st.marks === 1, JSON.stringify(st));
  check("hochkant: Karte ist das größte Element", await p.evaluate(() => document.querySelector(".xe-map").getBoundingClientRect().height > innerHeight * .36));
  check("hochkant: nichts läuft seitlich über", (await noOverflow(p, ".xe .xnum, .xe-btns button, .xe-head")).length === 0, JSON.stringify(await noOverflow(p, ".xe .xnum, .xe-btns button, .xe-head")));
  check("hochkant: passt ohne Scrollen auf den Bildschirm", await p.evaluate(() => { const r = document.querySelector(".xe-btns").getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.height >= 60; }));
  check("hochkant: Knöpfe groß genug für Handschuhe (≥ 60 px)", await p.evaluate(() => [...document.querySelectorAll(".xe-btns button")].every((b) => b.getBoundingClientRect().height >= 60 && b.getBoundingClientRect().width >= 60) && [...document.querySelectorAll(".xe-zoom button")].every((b) => b.getBoundingClientRect().height >= 48)));
  await p.screenshot({ path: path.join(OUT, "hoch-enduro.png") });
  // neben den Track setzen: Rückführung
  await p.evaluate(() => { const s = window.T7X.state(); window.T7X.demo(false); const q = s.RT.pts[30]; window.T7.update({ gps: { fix: true, lat: q[0] + 0.0012, lon: q[1], acc: 5, alt: 400, spd: 12, brg: 90 } }); }); await p.waitForTimeout(500);
  check("GPX: neben dem Track wird gewarnt und zurückgeführt", /daneben/.test(await p.textContent("#xeNavS")) && /zum Track/.test(await p.textContent("#xeOff")) && await p.evaluate(() => { const n = window.T7X.state().NAV; return n.off > 60 && n.off < 160; }), await p.textContent(".xe-nav"));
  await p.screenshot({ path: path.join(OUT, "hoch-enduro-abseits.png") });
  await p.click(".xe-nav"); await p.waitForTimeout(200); check("Zielauswahl: Track folgen, Start, Punkt", (await p.locator(".xsheet .it").count()) === 3); await p.click('.xsheet .it:has-text("Zurück zum Start")'); await p.waitForTimeout(400);
  check("Rückweg zum Start zeigt Luftlinie", /Luftlinie/.test(await p.textContent("#xeNavS")) && /Zurück zu Start/.test(await p.textContent("#xeNavL")));
  await p.click(".xe-nav"); await p.click('.xsheet .it:has-text("Dem GPX-Track folgen")');
  await p.click('.xe-btns [data-a="gpx"]'); await p.waitForTimeout(300); await p.click('.xsheet .it:has-text("Track umkehren")'); await p.waitForTimeout(300);
  await p.evaluate(async () => { const gpx = '<gpx><trk><name>Testrunde</name><trkseg><trkpt lat="50.9" lon="7.9"/><trkpt lat="50.91" lon="7.91"/></trkseg></trk></gpx>'; await new Promise((res, rej) => { const r = indexedDB.open("t7nav"); r.onsuccess = () => { const tx = r.result.transaction("lib", "readwrite"); tx.objectStore("lib").put({ name: "Testrunde.gpx", src: "import", date: Date.now(), text: gpx }, "import/Testrunde.gpx"); tx.oncomplete = res; tx.onerror = rej; }; }); });
  await p.click('.xe-btns [data-a="gpx"]'); await p.waitForTimeout(600);
  check("GPX-Menü: Bibliothek der App wird aufgelistet", /Testrunde\.gpx/.test(await p.textContent(".xsheet")) && /Importiert · 1,3 km/.test(await p.textContent(".xsheet")), (await p.textContent(".xsheet")).slice(-120)); await p.mouse.click(195, 30);
  check("GPX: Track umkehren", await p.evaluate(() => { const s = window.T7X.state(); return s.RT.rev && s.RT.pts[0][0] === s.RT.src[s.RT.src.length - 1][0]; }));
  await p.click('[data-a="zout"]'); await p.click('[data-a="zin"]');
  await p.evaluate(() => window.T7X.demo(true)); await p.waitForTimeout(1500);

  await p.click('[data-a="sos"]'); await p.waitForTimeout(200); check("hochkant: Standort-Blatt zeigt Koordinaten", /50\.\d{5}, 7\.\d{5}/.test(await p.textContent(".xsheet .coords")));
  await p.screenshot({ path: path.join(OUT, "hoch-standort.png") }); await p.mouse.click(195, 40);
  const gpx = await p.evaluate(() => window.T7X.gpxText());
  check("GPX: enthält Spur und Wegpunkt", gpx.includes("<trkpt") && gpx.includes("<wpt") && gpx.trim().endsWith("</gpx>"));
  await p.reload(); await p.waitForTimeout(1200); await p.click("#phBEnduro"); await p.waitForTimeout(300);
  check("hochkant: Aufnahme und Track überstehen ein Neuladen", await p.evaluate(() => { const s = window.T7X.state(); return s.T.on && s.T.pts.length >= 3 && s.T.marks.length === 1 && s.RT && s.RT.rev && s.RT.pts.length === 241; }));
  await p.click('[data-a="tools"]'); await p.waitForTimeout(300); await p.screenshot({ path: path.join(OUT, "hoch-tools.png"), fullPage: false });
  await p.click('[data-a="chk"] >> nth=0'); await p.click('[data-a="pr"] >> nth=0'); await p.click('[data-a="press"] >> nth=2');
  check("Tools: Checkliste, Reifendruck, Hinweis „aufpumpen“", await p.evaluate(() => document.querySelectorAll(".xchk.on").length === 1 && /aufpumpen/.test(document.querySelector(".xt-body").textContent) && JSON.parse(localStorage.t7x_press)[0].f === 2.2));
  const sun = await p.evaluate(() => { const s = window.T7X.sunTimes(50.92, 7.94, new Date("2026-06-21T12:00:00+02:00")); return [s.rise.toISOString(), s.set.toISOString()]; });
  check("Tageslicht: 21. Juni bei Siegen ≈ 05:15–21:45 Uhr", Math.abs(new Date(sun[0]) - new Date("2026-06-21T03:15:00Z")) < 6e5 && Math.abs(new Date(sun[1]) - new Date("2026-06-21T19:45:00Z")) < 6e5, sun.join(" / "));
  check("hochkant: keine Skriptfehler", p.errs.length === 0, p.errs.join(" | "));
  await p.click('[data-a="enduro"]'); await p.click('[data-a="close"]');
  check("Handy: Schließen führt zurück zur Fahrer-Ansicht", await p.evaluate(() => !document.getElementById("xroot").classList.contains("on") && !document.getElementById("phone").hidden));
  await p.setViewportSize({ width: 844, height: 390 }); await p.waitForTimeout(400); await p.click("#phBEnduro"); await p.waitForTimeout(600);
  check("Handy quer: Hardenduro passt", (await noOverflow(p, ".xe .xnum, .xe-btns button")).length === 0 && await p.evaluate(() => document.querySelector(".xe-btns").getBoundingClientRect().bottom <= innerHeight + 1 && document.querySelector(".xe-map").getBoundingClientRect().width > innerWidth * .5));
  await p.screenshot({ path: path.join(OUT, "quer-enduro-handy.png") });
  await p.context().close();

  // ---------- 3) kleines iPhone (SE) hochkant + Tagfarben
  p = await mk(375, 667); await p.goto(url + "?xdemo=1"); await p.waitForTimeout(1500); await p.click("#phBEnduro"); await p.waitForTimeout(1200);
  check("iPhone SE: passt ohne Überlauf", (await noOverflow(p, ".xe .xnum, .xe-btns button")).length === 0 && await p.evaluate(() => document.querySelector(".xe-btns").getBoundingClientRect().bottom <= innerHeight + 1), JSON.stringify(await noOverflow(p, ".xe .xnum, .xe-btns button")));
  check("iPhone SE: Werte werden nicht abgeschnitten", await p.evaluate(() => ["xePitch", "xeRoll", "xeNavD", "xeSpd", "xeHead"].every((id) => { const e = document.getElementById(id).getBoundingClientRect(), c = document.getElementById(id).closest(".xcard").getBoundingClientRect(); return e.bottom <= c.bottom + 1 && e.top >= c.top - 1; })));
  await p.screenshot({ path: path.join(OUT, "hoch-enduro-se.png") });
  await p.click('[data-a="tools"]'); await p.waitForTimeout(200);
  check("iPhone SE: Reifendruck-Namen nicht abgeschnitten", await p.evaluate(() => [...document.querySelectorAll(".xpr .nm")].every((e) => e.scrollWidth <= e.clientWidth + 1)));
  await p.context().close();

  // ---------- Hin-und-zurück-Track: Führung muss auf dem Rückweg weiterlaufen; Kurvenhinweis; Punkte überleben den Aufnahmestart
  p = await mk(390, 844); await p.goto(url); await p.waitForTimeout(1200);
  const ob = await p.evaluate(async () => {
    const pts = []; for (let i = 0; i <= 200; i++) pts.push([50.9 + i * 0.0001, 7.9]); for (let i = 199; i >= 0; i--) pts.push([50.9 + i * 0.0001, 7.9]);
    window.T7.setRoute({ name: "Hin und zurück", pts, wpts: [] }); let mono = true, last = -1;
    for (let i = 0; i < pts.length; i += 2) { window.T7.update(JSON.stringify({ gps: { fix: true, lat: pts[i][0], lon: pts[i][1], acc: 5, alt: 600, spd: 15, brg: i <= 200 ? 0 : 180 } })); const d = window.T7X.state().NAV.d; if (d < last - 1) mono = false; last = d; }
    const S = window.T7X.state(); return { mono, left: S.NAV.left, turns: S.RT.turns.length };
  });
  check("Hin-und-zurück: Führung läuft auf dem Rückweg weiter bis zum Ziel", ob.mono && ob.left < 30, JSON.stringify(ob));
  check("Hin-und-zurück: Wendepunkt wird als Spitzkehre erkannt", ob.turns === 1, String(ob.turns));
  check("hochkant (frisch): keine Skriptfehler", p.errs.length === 0, p.errs.join(" | "));
  await p.context().close();
  await b.close(); srv.close();
  console.log(results.join("\n")); console.log(`\n${results.length - failed}/${results.length} Prüfungen bestanden · Bilder: ${OUT}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
