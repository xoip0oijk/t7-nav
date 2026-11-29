#!/bin/bash
# Baut die Erweiterung t7x (Hardenduro-Modus, Tools) in die Android-App ein, baut die APK und installiert sie im Emulator.
# Aufruf im Ordner t7-nav-android:  bash t7x-in-apk.sh
set -e
[ -f app/src/main/assets/app.html ] || { echo "Bitte im Ordner t7-nav-android starten."; exit 1; }
B=https://raw.githubusercontent.com/xoip0oijk/t7-nav/claude/project-thread-rsn0ee
cd app/src/main/assets
curl -fsSLO $B/t7x.js && curl -fsSLO $B/t7x.css
python3 - <<'PY'
p = "app.html"; h = open(p, encoding="utf-8").read()
if "t7x.js" not in h:
    h = h.replace("<title>", '<link rel="stylesheet" href="t7x.css">\n<title>', 1)
    h = h.replace('<script src="app.js"></script>', '<script src="app.js"></script>\n<script src="t7x.js"></script>', 1)
    open(p, "w", encoding="utf-8").write(h)
assert "t7x.js" in h and "t7x.css" in h, "app.html konnte nicht ergänzt werden"
print("app.html: t7x eingebunden")
PY
cd ../../../..
JH=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home; [ -d "$JH" ] && export JAVA_HOME="$JH"
./gradlew assembleDebug
ADB=~/Library/Android/sdk/platform-tools/adb; [ -x "$ADB" ] || ADB=adb
APK=$(ls -t app/build/outputs/apk/debug/*.apk | head -1)
"$ADB" install -r "$APK"
PKG=$(grep -o 'applicationId *=* *"[^"]*"' app/build.gradle* 2>/dev/null | head -1 | grep -o '"[^"]*"' | tr -d '"')
[ -n "$PKG" ] && "$ADB" shell monkey -p "$PKG" 1 >/dev/null 2>&1 && echo "App gestartet: $PKG"
echo "Fertig. In der Statuszeile der App stehen jetzt die Knöpfe Enduro und Tools."
