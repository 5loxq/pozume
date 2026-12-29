#!/usr/bin/env bash
# CI-Smoke-Test der Pozume-APK auf dem Android-Emulator (GitHub Actions, Job android-emulator-smoke).
#
# Aufruf:  scripts/ci-android-smoke.sh <pfad-zur-apk>
# Prueft:  APK installieren, MainActivity starten, 20 s warten, Prozess lebt (pidof),
#          Screenshot, logcat ohne Absturz/ANR/React-/Bundle-Fehler (nur Prozesse der App),
#          App im Vordergrund (bis 30 s), kein React-Fehler-Overlay (uiautomator).
#          Bei Crash, ANR, Fehler-Overlay oder nicht sichtbarer App: exit 1.
#          System-Dialoge (hide_error_dialogs) werden ausgeblendet, damit ein Launcher-ANR
#          des Emulators nicht ueber der App liegt.
# Ausgabe: Dateien smoke-*.png / smoke-logcat.txt / smoke-ui.xml im Ordner der APK
#          (Artifact pozume-android-smoke).
set -euo pipefail

APK="${1:?Benutzung: $0 <pfad-zur-apk>}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="$(cd "$(dirname "${APK}")" && pwd)"
WAIT_SECONDS="${SMOKE_WAIT_SECONDS:-20}"

# Package-Name aus app.json lesen (identisch mit android/app/build.gradle: applicationId).
PACKAGE="$(node -p "require('${SCRIPT_DIR}/../app.json').expo.android.package")"
ACTIVITY="${PACKAGE}/.MainActivity"

[ -f "${APK}" ] || { echo "FEHLER: APK fehlt: ${APK}"; exit 1; }
command -v adb >/dev/null 2>&1 || { echo "FEHLER: adb nicht im PATH"; exit 1; }

echo "=== Geraet ==="
adb devices -l
echo "API-Level: $(adb shell getprop ro.build.version.sdk) ($(adb shell getprop ro.product.model))"
echo "=== APK: ${APK} ==="
ls -la "${APK}"
BT="$(ls -d "${ANDROID_HOME:-$HOME/Library/Android/sdk}"/build-tools/* 2>/dev/null | sort -V | tail -n 1 || true)"
if [ -n "${BT}" ] && [ -x "${BT}/aapt" ]; then
  "${BT}/aapt" dump badging "${APK}" | grep -E "^package:" || true
fi

echo "=== System-Dialoge ausblenden (hide_error_dialogs) ==="
# Direkt nach dem Boot meldet der Pixel-Launcher auf dem 2-Kern-CI-Emulator gern eine ANR
# ("Application Not Responding"); der Dialog liegt dann ueber der App und verdraengt sie aus
# dem Vordergrund - ein Emulator-Artefakt, kein App-Befund (Run 52548497384). Die Einstellung
# blendet nur die Systemdialoge aus; eine ANR unserer App wird weiterhin erkannt: Ohne Dialog
# beendet das System den Prozess (pidof leer) und "ANR in <paket>" steht im logcat.
adb shell settings put global hide_error_dialogs 1 || true

echo "=== APK installieren ==="
adb install -r -t "${APK}"

echo "=== App starten: ${ACTIVITY} ==="
adb logcat -c
START_OUTPUT="$(adb shell am start -W -n "${ACTIVITY}" 2>&1 || true)"
echo "${START_OUTPUT}"
if echo "${START_OUTPUT}" | grep -q "Error:"; then
  echo "FEHLER: Start fehlgeschlagen (am start meldet Error)"
  exit 1
fi

echo "=== ${WAIT_SECONDS} s warten ==="
sleep "${WAIT_SECONDS}"

echo "=== Prozess lebt? (pidof ${PACKAGE}) ==="
PID="$(adb shell pidof "${PACKAGE}" 2>/dev/null | tr -d '\r' || true)"
if [ -z "${PID}" ]; then
  echo "FEHLER: Prozess ${PACKAGE} laeuft nicht mehr (pidof leer) - App ist abgestuerzt"
  adb exec-out screencap -p > "${OUT}/smoke-crash.png" 2>/dev/null || true
  adb logcat -d > "${OUT}/smoke-logcat.txt" 2>/dev/null || true
  exit 1
fi
echo "PID=${PID}"

echo "=== Screenshot + logcat ==="
adb exec-out screencap -p > "${OUT}/smoke-home.png"
adb logcat -d > "${OUT}/smoke-logcat.txt"
ls -la "${OUT}"/smoke-*

echo "=== logcat pruefen (nur Prozesse unserer App) ==="
# Abstuerze: Crash-Buffer, gefiltert auf unsere Prozesse (erfasst auch fruehere Instanzen nach
# einem Neustart). Fremde Systemabstuerze des Emulators sollen den Test nicht faerben.
adb logcat -d -b crash > "${OUT}/smoke-crash.txt" 2>/dev/null || true
if grep -q "Process: ${PACKAGE}," "${OUT}/smoke-crash.txt"; then
  echo "FEHLER: Absturz unserer App (siehe smoke-crash.txt):"
  grep -n -m 5 "Process: ${PACKAGE}," "${OUT}/smoke-crash.txt"
  exit 1
fi
# JS-/Bundle-Fehler: nur Zeilen des laufenden App-Prozesses (threadtime-Format: Spalte 3 = PID)
awk -v pid="${PID}" '$3 == pid' "${OUT}/smoke-logcat.txt" > "${OUT}/smoke-logcat-app.txt"
if grep -n -E "E ReactNativeJS|Unable to load script|Fatal signal" "${OUT}/smoke-logcat-app.txt" > "${OUT}/smoke-errors.txt"; then
  echo "FEHLER: React-/Bundle-Fehler im App-Prozess (siehe smoke-logcat-app.txt):"
  head -n 5 "${OUT}/smoke-errors.txt"
  exit 1
fi
if grep -n "ANR in ${PACKAGE}" "${OUT}/smoke-logcat.txt" > "${OUT}/smoke-errors.txt"; then
  echo "FEHLER: ANR unserer App (siehe smoke-errors.txt):"
  head -n 5 "${OUT}/smoke-errors.txt"
  exit 1
fi
echo "Kein Absturz, keine ANR, kein React-/Bundle-Fehler."

echo "=== Vordergrund-Fenster pruefen (bis 30 s warten) ==="
FOCUS=""
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  FOCUS="$(adb shell dumpsys window 2>/dev/null | grep -E "mCurrentFocus" || true)"
  if echo "${FOCUS}" | grep -q "${PACKAGE}"; then
    break
  fi
  sleep 2
done
echo "${FOCUS}"
if ! echo "${FOCUS}" | grep -q "${PACKAGE}"; then
  echo "FEHLER: ${PACKAGE} ist nicht im Vordergrund (mCurrentFocus). Sichtbar ist:"
  adb shell uiautomator dump /sdcard/pozume-smoke-ui.xml >/dev/null 2>&1 || true
  adb pull /sdcard/pozume-smoke-ui.xml "${OUT}/smoke-ui.xml" >/dev/null 2>&1 || true
  grep -o -E 'text="[^"]{2,80}"' "${OUT}/smoke-ui.xml" 2>/dev/null | grep -v 'text=""' | head -n 8 || true
  exit 1
fi

echo "=== Sichtbare Oberflaeche: kein React-Fehler-Overlay ==="
# Ein lebender Prozess reicht nicht als Beleg: Ein Debug-APK ohne Metro oder ein Bundle-Fehler
# zeigt das rote React-Overlay ("Unable to load script ...", Buttons DISMISS/RELOAD), ohne
# abzustuerzen. Die sichtbaren Texte (uiautomator) verraten das.
if adb shell uiautomator dump /sdcard/pozume-smoke-ui.xml >/dev/null 2>&1 && \
   adb pull /sdcard/pozume-smoke-ui.xml "${OUT}/smoke-ui.xml" >/dev/null 2>&1 && [ -s "${OUT}/smoke-ui.xml" ]; then
  if grep -q -E "Unable to load script|Development Exception|Invariant Violation|text=\"RELOAD\"" "${OUT}/smoke-ui.xml"; then
    echo "FEHLER: React-Fehler-Overlay sichtbar (Bundle nicht geladen oder JS-Fehler)"
    exit 1
  fi
  echo "Kein Fehler-Overlay; sichtbare Texte:"
  grep -o -E 'text="[^"]{2,80}"' "${OUT}/smoke-ui.xml" | grep -v 'text=""' | head -n 8
else
  echo "HINWEIS: uiautomator-Dump nicht verfuegbar - Overlay-Pruefung uebersprungen"
fi

echo "SMOKE OK: ${PACKAGE} laeuft (PID ${PID}) nach ${WAIT_SECONDS} s"
