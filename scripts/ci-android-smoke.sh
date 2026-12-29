#!/usr/bin/env bash
# CI-Smoke-Test der Pozume-APK auf dem Android-Emulator (GitHub Actions, Job android-emulator-smoke).
#
# Aufruf:  scripts/ci-android-smoke.sh <pfad-zur-apk>
# Prueft:  APK installieren, MainActivity starten, 20 s warten, Prozess lebt (pidof),
#          Screenshot, logcat ohne FATAL/ReactNativeJS-Fehler. Bei Crash: exit 1.
# Ausgabe: Dateien smoke-*.png / smoke-logcat.txt im Ordner der APK (Artifact pozume-android-smoke).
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
echo "API-Level: $(adb shell getprop ro.build.version.sdk) (${adb shell getprop ro.product.model})"
echo "=== APK: ${APK} ==="
ls -la "${APK}"
BT="$(ls -d "${ANDROID_HOME:-$HOME/Library/Android/sdk}"/build-tools/* 2>/dev/null | sort -V | tail -n 1 || true)"
if [ -n "${BT}" ] && [ -x "${BT}/aapt" ]; then
  "${BT}/aapt" dump badging "${APK}" | grep -E "^package:" || true
fi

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

echo "=== logcat nach FATAL / ReactNativeJS pruefen ==="
if grep -n -E "FATAL EXCEPTION|Fatal signal|E ReactNativeJS" "${OUT}/smoke-logcat.txt"; then
  echo "FEHLER: Absturz in logcat (siehe Zeilen oben)"
  exit 1
fi
echo "Kein FATAL, kein ReactNativeJS-Fehler in logcat."

echo "=== Vordergrund-Fenster (Info) ==="
adb shell dumpsys window 2>/dev/null | grep -E "mCurrentFocus|mFocusedApp" || true

echo "SMOKE OK: ${PACKAGE} laeuft (PID ${PID}) nach ${WAIT_SECONDS} s"
