// =============================================================================================
//  T7 Tank – genaue Tankanzeige für die Yamaha Ténéré 700 mit einem ESP32 am Serien-Tankgeber
//
//  Was es macht:
//   - misst die Spannung am Signalkabel des verbauten Tankgebers (hochohmig, die Serienanzeige
//     bleibt unverändert),
//   - glättet das Schwappen,
//   - rechnet über eine eigene Kalibrierkurve in Liter um (statt 6 ungenauer Balken),
//   - schickt Liter + Prozent alle paar Sekunden über den iPhone-Hotspot an T7 Nav
//     (MQTT, dieselben öffentlichen Server wie die Gruppenfahrt; Safari braucht kein Bluetooth),
//   - hat eine eigene Einstell-Seite im WLAN „T7-Tank-xxxx“ (http://192.168.4.1):
//     Live-Messwert, Kalibrierfahrt an der Tankstelle, Hotspot-Zugang, Kopplungs-Code.
//
//  Platine: ESP32-C3 SuperMini (oder jedes andere ESP32-Board, dann PIN_GEBER anpassen).
//  Arduino IDE: Boardpaket „esp32“ von Espressif (3.x), Bibliothek „PubSubClient“ (Nick O'Leary).
//  Board: „ESP32C3 Dev Module“, USB CDC On Boot: Enabled.
// =============================================================================================
#include <WiFi.h>
#include <WebServer.h>
#include <Preferences.h>
#include <PubSubClient.h>
#include <time.h>

// ---------------------------------------------------------------- Hardware
const int   PIN_GEBER  = 3;        // ADC-Eingang (ESP32-C3: GPIO0..4), hinter dem Spannungsteiler
const float TEILER     = (150.0 + 22.0) / 22.0;   // 150 kΩ oben, 22 kΩ unten → bis ca. 19 V messbar
const char* AP_PASS    = "t7tank700";              // Passwort der Einstell-Seite (mind. 8 Zeichen)

// ---------------------------------------------------------------- Server (wie die Gruppenfahrt in T7 Nav)
const char* BROKER[]   = { "broker.emqx.io", "broker.hivemq.com" };
const int   NBROKER    = 2;

// ---------------------------------------------------------------- Einstellungen (im Flash)
Preferences prefs;
String ssid, pass, devId;
float tankL = 16.0;     // Tankinhalt bis Unterkante Einfüllstutzen
float reserveL = 4.3;   // ab hier warnt die App
const int MAXP = 24;
struct Pkt { float mv; float l; };
Pkt kal[MAXP]; int nKal = 0;

// Kalibrierfahrt: Punkte mit „bisher getankt“, am Ende „voll“ → Liter = Tank − (gesamt − bisher)
Pkt fahrt[MAXP]; int nFahrt = 0; bool fahrtAn = false;

// ---------------------------------------------------------------- Messung
float mvRoh = 0;        // Median der letzten Sekunde (Geberspannung in mV, vor dem Teiler)
float mvRuhig = 0;      // stark geglättet (Schwappen raus)
float mv5s = 0;         // Mittel der letzten 5 s, für Kalibrierpunkte
bool  gestartet = false;
uint32_t tStart = 0;

WebServer web(80);
WiFiClient net0, net1;
PubSubClient mq0(net0), mq1(net1);
PubSubClient* mq[NBROKER] = { &mq0, &mq1 };
uint32_t tMq[NBROKER] = { 0, 0 };

// ---------------------------------------------------------------- Kalibrierkurve
void sortKal() { for (int i = 1; i < nKal; i++) for (int j = i; j > 0 && kal[j].mv < kal[j - 1].mv; j--) { Pkt t = kal[j]; kal[j] = kal[j - 1]; kal[j - 1] = t; } }
void ladeKal() {
  nKal = prefs.getBytes("kal", kal, sizeof(kal)) / sizeof(Pkt);
  sortKal();
}
void speichereKal() { sortKal(); prefs.putBytes("kal", kal, nKal * sizeof(Pkt)); }

// Liter aus mV: stückweise linear zwischen den Kalibrierpunkten (Richtung egal: steigend oder fallend)
float liter(float mv) {
  if (nKal < 2) return NAN;
  if (mv <= kal[0].mv) return kal[0].l;
  if (mv >= kal[nKal - 1].mv) return kal[nKal - 1].l;
  for (int i = 1; i < nKal; i++) if (mv <= kal[i].mv) {
    float f = (mv - kal[i - 1].mv) / max(1.0f, kal[i].mv - kal[i - 1].mv);
    return kal[i - 1].l + f * (kal[i].l - kal[i - 1].l);
  }
  return NAN;
}

// ---------------------------------------------------------------- Messen
float puffer[20]; int nPuf = 0;
float ring5[5]; int iRing = 0, nRing = 0;
void messen() {
  static uint32_t t = 0; if (millis() - t < 50) return; t = millis();
  puffer[nPuf++] = analogReadMilliVolts(PIN_GEBER) * TEILER;
  if (nPuf < 20) return;
  nPuf = 0;
  float s[20]; memcpy(s, puffer, sizeof(s));
  for (int i = 1; i < 20; i++) for (int j = i; j > 0 && s[j] < s[j - 1]; j--) { float x = s[j]; s[j] = s[j - 1]; s[j - 1] = x; }
  mvRoh = (s[9] + s[10]) / 2;                       // Median: Zündfunken und Spitzen raus
  ring5[iRing] = mvRoh; iRing = (iRing + 1) % 5; if (nRing < 5) nRing++;
  float a = 0; for (int i = 0; i < nRing; i++) a += ring5[i]; mv5s = a / nRing;
  // Glättung: in den ersten 15 s schnell (nach dem Tanken stimmt der Wert sofort), danach ~40 s Zeitkonstante
  if (!gestartet) { mvRuhig = mvRoh; gestartet = true; tStart = millis(); }
  float k = (millis() - tStart < 15000) ? 0.3 : 1.0 / 40;
  mvRuhig += k * (mvRoh - mvRuhig);
}

// ---------------------------------------------------------------- Zeit (über den Hotspot)
uint32_t epoch() { time_t n = time(nullptr); return n > 1700000000 ? (uint32_t)n : 0; }

String json() {
  float l = liter(mvRuhig);
  String s = "{\"v\":1";
  if (!isnan(l)) {
    s += ",\"l\":" + String(l, 1) + ",\"p\":" + String((int)round(100 * l / tankL)) + ",\"r\":" + String(l <= reserveL ? 1 : 0);
  }
  s += ",\"mv\":" + String((int)mvRuhig) + ",\"roh\":" + String((int)mvRoh) + ",\"tank\":" + String(tankL, 1) + ",\"res\":" + String(reserveL, 1);
  s += ",\"kal\":" + String(nKal) + ",\"ts\":" + String(epoch()) + "}";
  return s;
}

// ---------------------------------------------------------------- Senden an T7 Nav
String topic() { return "t7nav1/tank/" + devId; }
void senden() {
  if (WiFi.status() != WL_CONNECTED) return;
  static uint32_t tLast = 0; static String last;
  for (int b = 0; b < NBROKER; b++) {
    if (!mq[b]->connected() && millis() - tMq[b] > 10000) {
      tMq[b] = millis();
      mq[b]->setServer(BROKER[b], 1883);
      mq[b]->connect(("t7tank-" + devId + "-" + String(b)).c_str());
    }
    mq[b]->loop();
  }
  String j = json();
  // alle 5 s, wenn sich etwas geändert hat, sonst alle 30 s; „retained“: die App bekommt den letzten Wert sofort
  String ohneZeit = j.substring(0, j.indexOf(",\"ts\""));
  if (millis() - tLast < 5000 || (ohneZeit == last && millis() - tLast < 30000)) return;
  tLast = millis(); last = ohneZeit;
  for (int b = 0; b < NBROKER; b++) if (mq[b]->connected()) mq[b]->publish(topic().c_str(), j.c_str(), true);
}

// ---------------------------------------------------------------- Einstell-Seite
const char SEITE[] PROGMEM = R"HTML(<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>T7 Tank</title>
<style>body{font:16px system-ui,sans-serif;background:#0f1419;color:#e8edf2;margin:0;padding:16px;max-width:520px}
h1{font-size:20px;margin:0 0 12px}h2{font-size:15px;margin:0 0 8px;color:#8fb8ff;text-transform:uppercase;letter-spacing:.06em}
.c{background:#1a222c;border-radius:14px;padding:14px;margin:0 0 12px}.big{font-size:44px;font-weight:800}
.mut{color:#93a1b0;font-size:14px}input{font:inherit;width:100%;box-sizing:border-box;padding:12px;border-radius:10px;border:1px solid #33414f;background:#0f1419;color:inherit;margin:4px 0 8px}
button{font:inherit;font-weight:700;padding:14px 16px;border-radius:12px;border:0;background:#1474ff;color:#fff;margin:4px 4px 4px 0;min-height:48px}
button.g{background:#33414f}button.r{background:#b3261e}table{width:100%;border-collapse:collapse}td{padding:6px 0;border-bottom:1px solid #26313d}
.id{font:800 26px ui-monospace,monospace;letter-spacing:.12em;color:#fff}.bar{height:14px;border-radius:7px;background:#26313d;overflow:hidden}.bar i{display:block;height:100%;background:#1474ff}</style></head><body>
<h1>T7 Tank</h1>
<div class="c"><div class="big" id="l">–</div><div class="bar"><i id="b" style="width:0"></i></div>
<p class="mut" id="m">Geberspannung –</p></div>
<div class="c"><h2>Kalibrierfahrt an der Tankstelle</h2>
<p class="mut">1. Fahren, bis die Reserve blinkt. Motorrad gerade hinstellen (Seitenständer weg, Helfer oder Montageständer).<br>
2. „Start“ tippen. Dann in Schritten von ca. 2 Litern tanken. Nach jedem Schritt 20 Sekunden warten und die Liter von der Zapfsäule eintragen (Zähler läuft weiter).<br>
3. Bis zur Unterkante des Einfüllstutzens füllen, Endstand der Zapfsäule eintragen und „Tank voll“ tippen. Fertig.</p>
<div id="fz"></div>
<button onclick="a('fahrt?start=1')">Start (Tank fast leer)</button>
<input id="lit" type="number" inputmode="decimal" step="0.1" placeholder="Liter laut Zapfsäule, z. B. 2,1">
<button onclick="pkt()">Punkt speichern</button><button class="g" onclick="a('fahrt?voll=1&l='+v('lit'))">Tank voll</button></div>
<div class="c"><h2>Kalibrierkurve</h2><table id="k"></table>
<p class="mut">Einzelpunkt von Hand: aktuelle Liter wissen (z. B. randvoll = Tankgröße) und eintragen.</p>
<input id="hl" type="number" inputmode="decimal" step="0.1" placeholder="Liter jetzt im Tank"><button class="g" onclick="hand()">Als Punkt speichern</button>
<button class="r" onclick="if(confirm('Ganze Kurve löschen?'))a('kal?del=all')">Kurve löschen</button></div>
<div class="c"><h2>Hotspot (iPhone)</h2>
<p class="mut">Am iPhone: Einstellungen → Persönlicher Hotspot → „Zugriff für andere erlauben“ und „Maximale Kompatibilität“ an. Name und Passwort hier eintragen.</p>
<input id="s" placeholder="WLAN-Name (z. B. iPhone von Arno)"><input id="p" type="password" placeholder="Passwort">
<button onclick="a('wlan?s='+encodeURIComponent(v('s'))+'&p='+encodeURIComponent(v('p')))">Speichern &amp; verbinden</button>
<p class="mut" id="w"></p></div>
<div class="c"><h2>In T7 Nav koppeln</h2><p class="mut">In T7 Nav unter Tools → Tankanzeige diesen Code eingeben:</p><div class="id" id="id"></div></div>
<div class="c"><h2>Tank</h2><p class="mut">Tankgröße und Reservewarnung in Litern.</p>
<input id="tg" type="number" step="0.1" inputmode="decimal"><input id="rs" type="number" step="0.1" inputmode="decimal">
<button class="g" onclick="a('tank?t='+v('tg')+'&r='+v('rs'))">Speichern</button></div>
<script>
const v=i=>document.getElementById(i).value.replace(',','.');let first=1;
async function a(u){const r=await fetch('/'+u);const t=await r.text();if(t&&t!='ok')alert(t);tick()}
function pkt(){const x=v('lit');if(!x)return alert('Liter eintragen');a('fahrt?l='+x);document.getElementById('lit').value=''}
function hand(){const x=v('hl');if(!x)return alert('Liter eintragen');a('kal?l='+x);document.getElementById('hl').value=''}
async function tick(){try{const j=await (await fetch('/api')).json();
document.getElementById('l').textContent=j.l!=null?j.l.toFixed(1).replace('.',',')+' l · '+j.p+' %':'nicht kalibriert';
document.getElementById('b').style.width=(j.p||0)+'%';
document.getElementById('m').textContent='Geberspannung '+j.mv+' mV (roh '+j.roh+' mV) · '+j.kal+' Kalibrierpunkte';
document.getElementById('k').innerHTML=j.kurve.map((p,i)=>'<tr><td>'+p[1].toFixed(1)+' l</td><td>'+p[0]+' mV</td><td><button class="g" onclick="a(\'kal?del='+i+'\')">✕</button></td></tr>').join('');
document.getElementById('fz').innerHTML=j.fahrt?'<p><b>Kalibrierfahrt läuft</b>: '+j.fahrt.map(p=>p[1].toFixed(1)+' l → '+p[0]+' mV').join(', ')+'</p>':'';
document.getElementById('w').textContent=j.wlan;document.getElementById('id').textContent=j.id;
if(first){first=0;document.getElementById('s').value=j.ssid;document.getElementById('tg').value=j.tank;document.getElementById('rs').value=j.res}
}catch(e){}}
tick();setInterval(tick,1000);
</script></body></html>)HTML";

String esc(String s) { s.replace("\\", "\\\\"); s.replace("\"", "\\\""); return s; }
void seite() { web.send(200, "text/html; charset=utf-8", SEITE); }
void api() {
  String j = json(); j.remove(j.length() - 1);
  j += ",\"id\":\"" + devId + "\",\"ssid\":\"" + esc(ssid) + "\",\"wlan\":\"";
  if (WiFi.status() == WL_CONNECTED) j += "Verbunden mit " + esc(ssid) + " · " + String((int)mq0.connected() + (int)mq1.connected()) + "/2 Server";
  else if (ssid.length()) j += "Suche " + esc(ssid) + " …";
  else j += "Kein Hotspot eingetragen";
  j += "\",\"kurve\":[";
  for (int i = 0; i < nKal; i++) j += (i ? "," : "") + String("[") + String((int)kal[i].mv) + "," + String(kal[i].l, 2) + "]";
  j += "]";
  if (fahrtAn) { j += ",\"fahrt\":["; for (int i = 0; i < nFahrt; i++) j += (i ? "," : "") + String("[") + String((int)fahrt[i].mv) + "," + String(fahrt[i].l, 2) + "]"; j += "]"; }
  j += "}";
  web.send(200, "application/json", j);
}
float zahl(const String& n) { String s = web.arg(n); s.replace(',', '.'); return s.toFloat(); }
void kalHttp() {
  if (web.hasArg("del")) { String d = web.arg("del"); if (d == "all") nKal = 0; else { int i = d.toInt(); if (i >= 0 && i < nKal) { for (int k = i; k < nKal - 1; k++) kal[k] = kal[k + 1]; nKal--; } } speichereKal(); return web.send(200, "text/plain", "ok"); }
  if (web.hasArg("l")) {
    if (nKal >= MAXP) return web.send(200, "text/plain", "Kurve voll – erst Punkte löschen");
    kal[nKal++] = { mv5s, zahl("l") }; speichereKal(); return web.send(200, "text/plain", "ok");
  }
  web.send(400, "text/plain", "?");
}
void fahrtHttp() {
  if (web.hasArg("start")) { fahrtAn = true; nFahrt = 0; fahrt[nFahrt++] = { mv5s, 0 }; return web.send(200, "text/plain", "ok"); }
  if (!fahrtAn) return web.send(200, "text/plain", "Erst „Start“ tippen");
  if (web.hasArg("l")) { if (nFahrt < MAXP - 1) fahrt[nFahrt++] = { mv5s, zahl("l") }; return web.send(200, "text/plain", "ok"); }
  if (web.hasArg("voll")) {
    if (web.arg("l").length() && nFahrt < MAXP) fahrt[nFahrt++] = { mv5s, zahl("l") };   // Liter im Feld = Endstand
    float ges = nFahrt > 1 ? fahrt[nFahrt - 1].l : 0;
    // letzter eingetragener Stand gilt als „voll“; der Messwert jetzt ersetzt ihn (Sprit hat sich gesetzt)
    if (nFahrt > 1) fahrt[nFahrt - 1].mv = mv5s; else return web.send(200, "text/plain", "Erst Punkte speichern");
    nKal = 0;
    for (int i = 0; i < nFahrt && nKal < MAXP; i++) kal[nKal++] = { fahrt[i].mv, max(0.0f, tankL - (ges - fahrt[i].l)) };
    speichereKal(); fahrtAn = false;
    return web.send(200, "text/plain", "Kalibriert: " + String(nKal) + " Punkte, Start-Rest " + String(max(0.0f, tankL - ges), 1) + " l");
  }
  web.send(400, "text/plain", "?");
}
void wlanHttp() {
  ssid = web.arg("s"); pass = web.arg("p");
  prefs.putString("ssid", ssid); prefs.putString("pass", pass);
  WiFi.disconnect(); if (ssid.length()) WiFi.begin(ssid.c_str(), pass.c_str());
  web.send(200, "text/plain", "ok");
}
void tankHttp() {
  float t = zahl("t"), r = zahl("r");
  if (t > 5 && t < 40) { tankL = t; prefs.putFloat("tank", t); }
  if (r >= 0 && r < tankL) { reserveL = r; prefs.putFloat("res", r); }
  web.send(200, "text/plain", "ok");
}

// ---------------------------------------------------------------- Start
void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  analogSetPinAttenuation(PIN_GEBER, ADC_11db);
  prefs.begin("t7tank", false);
  ssid = prefs.getString("ssid", ""); pass = prefs.getString("pass", "");
  tankL = prefs.getFloat("tank", 16.0); reserveL = prefs.getFloat("res", 4.3);
  devId = prefs.getString("id", "");
  if (devId.length() != 8) {   // zufälliger Kopplungs-Code, bleibt für immer
    const char* z = "abcdefghjkmnpqrstuvwxyz23456789"; devId = "";
    for (int i = 0; i < 8; i++) devId += z[esp_random() % 31];
    prefs.putString("id", devId);
  }
  ladeKal();
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(("T7-Tank-" + devId.substring(0, 4)).c_str(), AP_PASS);
  if (ssid.length()) WiFi.begin(ssid.c_str(), pass.c_str());
  WiFi.setAutoReconnect(true);
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  for (int b = 0; b < NBROKER; b++) { mq[b]->setBufferSize(512); mq[b]->setKeepAlive(30); mq[b]->setSocketTimeout(3); }
  web.on("/", seite); web.on("/api", api); web.on("/kal", kalHttp); web.on("/fahrt", fahrtHttp); web.on("/wlan", wlanHttp); web.on("/tank", tankHttp);
  web.begin();
  Serial.println("T7 Tank bereit, Code " + devId);
}

void loop() {
  messen();
  web.handleClient();
  senden();
  static uint32_t tW = 0;   // Hotspot weg: alle 20 s neu versuchen (nicht, solange jemand auf der Einstell-Seite ist)
  if (ssid.length() && WiFi.status() != WL_CONNECTED && WiFi.softAPgetStationNum() == 0 && millis() - tW > 20000) { tW = millis(); WiFi.begin(ssid.c_str(), pass.c_str()); }
}
