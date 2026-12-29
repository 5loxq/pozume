#!/usr/bin/env bash
# mac-dev-check.sh — Nur-lesen-Pruefung der Entwicklungs-Umgebung auf macOS fuer Pozume
# (React Native 0.76 / Expo 52, Android + iOS).
#
# Das Skript aendert NICHTS: nichts installieren, nichts erzeugen, keine Schreibrechte noetig.
# Es prueft nur vorhandene Werkzeuge und zeigt bei jedem Punkt OK oder FEHLT sowie den
# naechsten Schritt. Exit-Code ist immer 0 (auch bei FEHLT), damit der Aufruf nie abbricht.
#
# Aufruf:  bash scripts/mac-dev-check.sh
# Hinweis: Android-Studio-Tools (sdkmanager/avdmanager/emulator/adb) liegen meist nicht im PATH,
#          sie werden deswegen zusaetzlich unter ANDROID_HOME bzw. ~/Library/Android/sdk gesucht.

set -u

ok_count=0
missing_count=0
warn_count=0

# ok "<Name>" "<Detail>"  – Werkzeug vorhanden
ok() { printf '  OK      %-22s %s\n' "$1" "$2"; ok_count=$((ok_count + 1)); }
# fehlt "<Name>" "<naechster Schritt>"  – Werkzeug fehlt
fehlt() { printf '  FEHLT   %-22s %s\n' "$1" "$2"; missing_count=$((missing_count + 1)); }
# warn "<Name>" "<Hinweis>"  – vorhanden, aber Hinweis
warn() { printf '  HINWEIS %-22s %s\n' "$1" "$2"; warn_count=$((warn_count + 1)); }
# info "<Text>"  – Installer-Info
info() { printf '          %-22s %s\n' "" "$1"; }

# erste Version "8.3.1" aus einer Versionsausgabe ziehen
version_of() { grep -o -E '[0-9]+(\.[0-9]+){1,3}' | head -n 1; }

# Pfad eines SDK-Werkzeugs erraten: PATH, $ANDROID_HOME, $ANDROID_SDK_ROOT, Standardpfad
sdk_tool() {
  local name="$1" rel="$2" dir
  if command -v "$name" >/dev/null 2>&1; then command -v "$name"; return 0; fi
  for dir in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" "$HOME/Library/Android/sdk" "/opt/homebrew/share/android-commandlinetools" "/usr/local/share/android-sdk"; do
    [ -n "$dir" ] && [ -x "$dir/$rel" ] && { echo "$dir/$rel"; return 0; }
  done
  return 1
}

ueberschrift() { printf '\n== %s ==\n' "$1"; }

printf 'Pozume — Umgebungspruefung auf %s (%s)\n' "$(uname -s)" "$(sw_vers -productVersion 2>/dev/null || echo 'macOS')"

# ---------------------------------------------------------------- 1. Node / npm / watchman
ueberschrift "1. JavaScript (React Native / Expo)"
if command -v node >/dev/null 2>&1; then
  NODE_V="$(node --version 2>/dev/null)"; ok "node" "$NODE_V"
  case "$NODE_V" in v2[0-9]|v22|v24) ;; *) warn "node" "Empfohlen: Node 22 (CI nutzt Node 22); gefunden: $NODE_V";; esac
else
  fehlt "node" "Node 22 LTS installieren: https://nodejs.org/  (oder: brew install node@22)"
fi
if command -v npm >/dev/null 2>&1; then
  ok "npm" "$(npm --version 2>/dev/null)"
else
  fehlt "npm" "kommt mit Node (https://nodejs.org/)"
fi
if command -v npx >/dev/null 2>&1; then ok "npx" "$(npx --version 2>/dev/null)"; else fehlt "npx" "kommt mit Node"; fi
if command -v watchman >/dev/null 2>&1; then
  ok "watchman" "$(watchman --version 2>/dev/null)"
else
  warn "watchman" "optional, beschleunigt Metro: brew install watchman"
fi
if [ -f package-lock.json ] && [ -d node_modules ]; then
  ok "node_modules" "vorhanden (npm ci wurde ausgefuehrt)"
elif [ -f package-lock.json ]; then
  fehlt "node_modules" "im Projektordner: npm ci"
fi

# ---------------------------------------------------------------- 2. Java
ueberschrift "2. Java (JDK 17 fuer Android)"
if [ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/java" ]; then
  JAVA_BIN="$JAVA_HOME/bin/java"
else
  JAVA_BIN="$(command -v java 2>/dev/null || true)"
fi
if [ -n "${JAVA_BIN}" ]; then
  JV="$("$JAVA_BIN" -version 2>&1 | version_of)"
  case "$JV" in
    17.*) ok "java" "$JV ($JAVA_BIN)";;
    *)    warn "java" "Gradle braucht JDK 17, gefunden: $JV ($JAVA_BIN).  Naechster Schritt: brew install --cask temurin@17  und  export JAVA_HOME=\$(/usr/libexec/java_home -v 17)";;
  esac
else
  fehlt "java" "brew install --cask temurin@17  danach: export JAVA_HOME=\$(/usr/libexec/java_home -v 17)"
fi
[ -n "${JAVA_HOME:-}" ] && info "JAVA_HOME" "$JAVA_HOME" || info "JAVA_HOME" "nicht gesetzt (optional, wenn java im PATH liegt)"

# ---------------------------------------------------------------- 3. Android SDK
ueberschrift "3. Android SDK (sdkmanager, adb, emulator, AVDs)"
SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
if [ -d "$SDK_ROOT" ]; then
  ok "ANDROID_HOME" "$SDK_ROOT"
else
  fehlt "ANDROID_HOME" "Android Studio installieren (https://developer.android.com/studio), SDK-Manager oeffnen; dann in ~/.zshrc: export ANDROID_HOME=\$HOME/Library/Android/sdk"
fi

SDKMANAGER="$(sdk_tool sdkmanager cmdline-tools/latest/bin/sdkmanager)"
if [ -n "${SDKMANAGER:-}" ]; then
  ok "sdkmanager" "$SDKMANAGER"
  INST="$(sdk_tool avdmanager cmdline-tools/latest/bin/avdmanager)"
  PLATFORMS="$(ls -d "$SDK_ROOT"/platforms/android-* 2>/dev/null | sed 's#.*/##' | tr '\n' ' ')"
  BUILD_TOOLS="$(ls -d "$SDK_ROOT"/build-tools/* 2>/dev/null | sed 's#.*/##' | tr '\n' ' ')"
  info "platforms" "${PLATFORMS:-keine}"
  info "build-tools" "${BUILD_TOOLS:-keine}"
  echo "$PLATFORMS" | grep -q "android-35" && ok "platform android-35" "compileSdk 35 vorhanden" \
    || fehlt "platform android-35" "sdkmanager \"platforms;android-35\"  (compileSdk des Projekts)"
  echo "$BUILD_TOOLS" | grep -q "35.0.0" && ok "build-tools 35.0.0" "vorhanden" \
    || fehlt "build-tools 35.0.0" "sdkmanager \"build-tools;35.0.0\""
  NDK_DIR="$(ls -d "$SDK_ROOT"/ndk/26.1.10909125 2>/dev/null || true)"
  [ -n "$NDK_DIR" ] && ok "ndk 26.1.10909125" "vorhanden" \
    || fehlt "ndk 26.1.10909125" "sdkmanager \"ndk;26.1.10909125\"  (wird beim ersten Build sonst automatisch geladen)"
  [ -f "$SDK_ROOT/licenses/android-sdk-license" ] && ok "SDK-Lizenzen" "akzeptiert" \
    || fehlt "SDK-Lizenzen" "sdkmanager --licenses  (alle mit y bestaetigen)"
else
  fehlt "sdkmanager" "Android Studio > SDK Manager > SDK Tools > 'Android SDK Command-line Tools' installieren"
  fehlt "platforms/build-tools" "siehe sdkmanager; noetig: platforms;android-35, build-tools;35.0.0, ndk;26.1.10909125"
fi

ADB="$(sdk_tool adb platform-tools/adb)"
if [ -n "${ADB:-}" ]; then
  ok "adb" "$("$ADB" --version 2>/dev/null | head -n 1)"
  echo "  adb devices -l:"
  "$ADB" devices -l 2>/dev/null | sed 's/^/    /'
else
  fehlt "adb" "sdkmanager \"platform-tools\"  und  export PATH=\$PATH:\$ANDROID_HOME/platform-tools"
fi

EMULATOR="$(sdk_tool emulator emulator/emulator)"
if [ -n "${EMULATOR:-}" ]; then
  ok "emulator" "$("$EMULATOR" -version 2>/dev/null | head -n 1)"
else
  fehlt "emulator" "sdkmanager \"emulator\""
fi

AVDMANAGER="$(sdk_tool avdmanager cmdline-tools/latest/bin/avdmanager)"
if [ -n "${AVDMANAGER:-}" ]; then
  ok "avdmanager" "$AVDMANAGER"
  if [ -n "${EMULATOR:-}" ]; then
    AVDS="$("$EMULATOR" -list-avds 2>/dev/null)"
    if [ -n "$AVDS" ]; then
      ok "AVDs" "$(echo "$AVDS" | wc -l | tr -d ' ') vorhanden:"
      echo "$AVDS" | sed 's/^/    - /'
    else
      fehlt "AVD" "kein virtuelles Geraet. Naechster Schritt: avdmanager create avd -n pozume_api34 -k \"system-images;android-34;google_apis;x86_64\" -d pixel_6"
    fi
  fi
else
  fehlt "avdmanager" "siehe sdkmanager (Command-line Tools)"
fi

# ---------------------------------------------------------------- 4. iOS: Xcode, CocoaPods, Simulatoren
ueberschrift "4. iOS (Xcode, CocoaPods, Simulator)"
if command -v xcodebuild >/dev/null 2>&1; then
  XV="$(xcodebuild -version 2>/dev/null | head -n 1)"; ok "xcodebuild" "$XV"
else
  fehlt "xcodebuild" "Xcode aus dem App Store installieren, dann: xcode-select --switch /Applications/Xcode.app/Contents/Developer"
fi
if command -v xcode-select >/dev/null 2>&1; then
  XSP="$(xcode-select -p 2>/dev/null || echo 'kein Entwicklerordner gewaehlt')"
  case "$XSP" in /Applications/Xcode*.app/Contents/Developer) ok "xcode-select" "$XSP";; *) warn "xcode-select" "$XSP — naechster Schritt: sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer";; esac
fi
if command -v pod >/dev/null 2>&1; then
  ok "pod" "$(pod --version 2>/dev/null)"
else
  fehlt "pod (CocoaPods)" "sudo gem install cocoapods  oder: brew install cocoapods"
fi
if command -v xcrun >/dev/null 2>&1 && xcrun simctl list devices available >/dev/null 2>&1; then
  SIM_COUNT="$(xcrun simctl list devices available 2>/dev/null | grep -c -E '\(Booted\)|\(Shutdown\)')"
  SIM_IOS="$(xcrun simctl list devices available 2>/dev/null | grep -E '^-- iOS' | sed 's/^-- //' | tr '\n' ' ')"
  if [ "$SIM_COUNT" -gt 0 ]; then
    ok "iOS-Simulatoren" "$SIM_COUNT verfuegbar ($SIM_IOS)"
    xcrun simctl list devices available 2>/dev/null | grep -E 'iPhone' | head -n 3 | sed 's/^/    /'
  else
    fehlt "iOS-Simulatoren" "Xcode oeffnen > Settings > Components > iOS-Simulator-Runtime herunterladen"
  fi
else
  fehlt "xcrun simctl" "xcrun braucht Xcode (siehe xcodebuild)"
fi

# ---------------------------------------------------------------- Zusammenfassung
ueberschrift "Ergebnis"
printf '  %d OK, %d FEHLT, %d Hinweise\n' "$ok_count" "$missing_count" "$warn_count"
if [ "$missing_count" -gt 0 ]; then
  printf '  Naechster Schritt: die mit FEHLT markierten Punkte oben in dieser Reihenfolge abarbeiten.\n'
  printf '  Danach den Build testen:  npm ci && npm run tsc && cd android && ./gradlew assembleDebug\n'
else
  printf '  Alles vorhanden. Naechster Schritt (Testplan docs/TESTPLAN-APPS.md):\n'
  printf '    Android:  npm ci && npm run tsc && cd android && ./gradlew assembleDebug\n'
  printf '    iOS:      npm ci && npm run ios   (= npx expo run:ios, Simulator)\n'
fi
printf '  Testplan: docs/TESTPLAN-APPS.md\n'
exit 0
