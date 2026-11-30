# Tests und Prüf-Agenten

- `node tests/tank.js` – Tankanzeige (ESP32) mit nachgebildetem MQTT-Server: Kopplung, Liter, Reserve, Handy-Ansicht.
- `node tests/smoke.js` – Rauchtest im echten Browser (Chromium über Playwright): quer, hochkant, kleines iPhone. Bilder landen in `tests/out/`.
- `.claude/agents/t7-tester.md` – Agent, der den Rauchtest fährt, die Bilder ansieht und Fehler belegt meldet.
- `.claude/agents/t7-kritiker.md` – Agent, der die App aus Fahrersicht kritisch hinterfragt (Sicherheit, Handschuhe, Nutzen).

In Claude Code aufrufen mit z. B. „lass den t7-tester laufen“ oder „was sagt der t7-kritiker zum Hardenduro-Modus?“.
