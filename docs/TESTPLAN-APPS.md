# Testplan für die Pozume-Apps (Android und iOS)

**Stand:** 29.12.2026 · **Zweck:** Prüfung des Android-Fundaments (Branch `build/android-fundament`) auf Romans Mac — Android-Emulator und iOS-Simulator — gegen eine **eigene Poznote-Testinstanz** (Docker), niemals gegen den Live-Server.

> Reihenfolge: erst Abschnitt 1 (Mac-Check), dann Abschnitt 2 (Testinstanz), dann die Testfälle in Abschnitt 3. Jede Zeile bekommt einen Status und einen Beleg (Screenshot, Befehlsausgabe, Link); das Ergebnis geht zurück an Ares.

## 1. Mac vorbereiten

Im Projektordner als Erstes das Prüfskript laufen lassen (nur lesend, ändert nichts, Exit immer 0):

```bash
bash scripts/mac-dev-check.sh
```

Es listet OK/FEHLT für node/npm/watchman, JDK 17, Android-SDK (sdkmanager, adb, emulator, avdmanager, AVDs), Xcode, CocoaPods und iOS-Simulatoren — jeweils mit dem nächsten Schritt. Die vom Projekt benötigten Versionen:

| Werkzeug | Benötigt | Installieren / prüfen |
|---|---|---|
| Node.js | 22 (wie CI) | `node --version`, sonst https://nodejs.org/ |
| JDK | 17 | `brew install --cask temurin@17`, `export JAVA_HOME=$(/usr/libexec/java_home -v 17)` |
| Android-SDK | `platforms;android-35`, `build-tools;35.0.0`, `ndk;26.1.10909125`, `platform-tools`, `emulator`, `cmdline-tools/latest` | Android Studio → SDK Manager oder `sdkmanager "<paket>"`, dann `sdkmanager --licenses` |
| System-Image | `system-images;android-34;google_apis;x86_64` | `sdkmanager "system-images;android-34;google_apis;x86_64"` |
| AVD | Pixel 6, API 34 | `avdmanager create avd -n pozume_api34 -k "system-images;android-34;google_apis;x86_64" -d pixel_6` |
| Xcode | aktuell mit iOS-Simulator-Runtime | App Store, dann `xcodebuild -version` |
| CocoaPods | aktuell | `brew install cocoapods` |

Danach im Projektordner:

```bash
npm ci
npm run tsc
```

Erwartet: `npm run tsc` ohne Ausgabe und Exit 0.

## 2. Poznote-Testinstanz (Docker — nicht der Live-Server)

Warum Docker: Die Tests legen, ändern und löschen Notizen und leeren den Papierkorb. Das darf nie den echten Datenbestand berühren.

1. Docker Desktop installieren und starten.
2. Instanz in einem eigenen Ordner anlegen (Standardport 8040, Passwort sofort ändern):

   ```bash
   mkdir -p ~/pozume-test && cd ~/pozume-test
   curl -o docker-compose.yml https://raw.githubusercontent.com/timothepoznanski/poznote/main/docker-compose.yml
   curl -o .env https://raw.githubusercontent.com/timothepoznanski/poznote/main/.env.example
   docker compose up -d
   curl -s http://localhost:8040/api/health
   ```

3. Im Browser `http://localhost:8040` öffnen, mit `admin` / `admin123!` anmelden (Standard-Zugang einer frischen Instanz) und **sofort das Passwort ändern**.
4. Einen Testbenutzer anlegen (z. B. `pozume-test`) und dafür ein **App-Passwort** erstellen (Poznote ≥ 6.84). Nur dieses App-Passwort wird in der App eingetragen.
5. API-Smoke-Test der App gegen die Testinstanz (legt eine temporäre Notiz an und löscht sie wieder):

   ```bash
   POZNOTE_URL=http://localhost:8040 POZNOTE_USER=pozume-test POZNOTE_PASSWORD='<app-passwort>' npm run smoke
   ```

   Erwartet: am Ende `bestanden` für alle Prüfungen, keine `FAIL`-Zeile.

**Adressen in der App:**

| Gerät | Server-Adresse in der App |
|---|---|
| iOS-Simulator | `http://localhost:8040` |
| Android-Emulator | `http://10.0.2.2:8040` (der Emulator erreicht den Mac über 10.0.2.2) |

**Wichtig — Klartext-HTTP:** Nur ein **Debug-Build** (`./gradlew assembleDebug`) erlaubt einfaches HTTP (`usesCleartextTraffic="true"` in `android/app/src/debug/AndroidManifest.xml`). Das **Release-APK aus CI** (`pozume-android-apk`) blockiert HTTP absichtlich. Für die Login-/Sync-Tests gegen die lokale Testinstanz den Debug-Build verwenden; das Release-APK für Start, Icon, Zurück-Taste und Absturz-Tests.

## 3. Testfälle

Legende Status: `offen` / `bestanden` / `fehlgeschlagen` / `nicht geprüft`. Beleg = Dateiname des Screenshots, Befehlsausgabe oder Link.

### 3.1 Android (Emulator Pixel 6, API 34 — `emulator -avd pozume_api34`)

| Nr | Was | Schritte | Erwartet | Beleg | Status |
|---|---|---|---|---|---|
| A1 | APK installieren | CI-Artifact `pozume-android-apk` entpacken, dann `adb install -r -t pozume-android-debug-signed.apk` | `Success` | adb-Ausgabe | offen |
| A2 | App startet ohne Absturz | `adb shell am start -W -n de.inthielligent.pozume/.MainActivity`, 20 s warten | Login-Screen sichtbar; `adb shell pidof de.inthielligent.pozume` liefert eine PID | `adb exec-out screencap -p > A2-start.png` | offen |
| A3 | Adaptives Icon | Zurück zum Launcher, Pozume-Symbol ansehen; einmal Dark Mode des Systems einschalten | Elster-Vordergrund auf Elfenbein (#F7F2E8), runde Masken sauber, monochrome Variante im Dark Mode | Screenshot Launcher (hell + dunkel) | offen |
| A4 | Login gegen Testinstanz (Debug-Build) | Server `http://10.0.2.2:8040`, Benutzer `pozume-test`, App-Passwort eingeben | Notizliste erscheint; `docker compose logs` zeigt API-Anfragen | Screenshot + Logauszug | offen |
| A5 | Notiz anlegen, Autosave, wieder öffnen | Neue Notiz, Text tippen, 2 s warten, Zurück | Notiz in der Liste (auch in der Web-UI der Testinstanz sichtbar) | Screenshot App + Web-UI | offen |
| A6 | Android-Zurück-Taste | Liste → Editor → Zurück; Liste → Ordner → Ordnernotizen → Zurück → Zurück | Jedes Zurück geht eine Ebene zurück; aus der Liste beendet Zurück die App erst am Wurzel-Screen; App stürzt nicht ab | Screenshots + `pidof` | offen |
| A7 | App-Lock heißt auf Android „Biometrie" | Einstellungen → Sicherheit → App-Lock aktivieren; Emulator-PIN setzen: `adb shell locksettings set-pin 1234`; App sperren | Button zeigt „Biometrie / Codesperre verwenden" (nicht „Face ID"); Entsperrung per PIN möglich | Screenshot Sperrbildschirm | offen |
| A8 | App-Wechsel sperrt | App-Lock aktiv, Home-Taste, App wieder öffnen | Sperrbildschirm erscheint | Screenshot | offen |
| A9 | Offline-Verhalten | `adb shell cmd connectivity airplane-mode enable`, App öffnen | Zuletzt bekannte Notizen aus dem Cache sichtbar, kein Absturz; Flugmodus wieder aus | Screenshot | offen |
| A10 | Hochformat fixiert | Auto-Rotate im Emulator einschalten, Gerät drehen | App bleibt im Hochformat (`orientation: portrait`) | Screenshot | offen |
| A11 | Markdown, Mermaid, Zeichnen | Notiz mit Tabelle/Liste öffnen; Notiz mit ```` ```mermaid ````-Block öffnen; Zeichnen öffnen, zoomen und verschieben | Vorschau sauber, Diagramm gerendert, Canvas lässt sich zoomen/verschieben (Fix vom 22.11.) | Screenshots | offen |
| A12 | Berechtigungen | `adb shell dumpsys package de.inthielligent.pozume \| grep -E "INTERNET\|RECORD_AUDIO\|CAMERA"` | `INTERNET` vorhanden; `RECORD_AUDIO` **nicht** vorhanden (in app.json entfernt) | Befehlsausgabe | offen |
| A13 | Teilen | Notiz → Teilen | Android-Share-Dialog öffnet mit formatiertem Text | Screenshot | offen |
| A14 | CI-Emulator-Smoke nachvollzogen | CI-Run öffnen → Job „Android Emulator Smoke" → Artifact `pozume-android-smoke` laden | `smoke-home.png` zeigt den Login-Screen, `smoke-logcat.txt` ohne `FATAL EXCEPTION` | Run-Link | offen |

### 3.2 iOS (Simulator, iPhone)

| Nr | Was | Schritte | Erwartet | Beleg | Status |
|---|---|---|---|---|---|
| B1 | Build startet | `npm run ios` (Expo baut und öffnet den Simulator) | App startet, Login-Screen | Screenshot | offen |
| B2 | App-Lock heißt auf iOS „Face ID" | Simulator: Features → Face ID → Enrolled; App-Lock aktivieren, App sperren | Button zeigt „Face ID / Codesperre verwenden"; Face-ID-Abfrage erscheint | Screenshot | offen |
| B3 | Login gegen Testinstanz | Server `http://localhost:8040`, Testbenutzer, App-Passwort | Notizliste erscheint | Screenshot | offen |
| B4 | Notiz anlegen, Autosave, Vorschau | Neue Notiz tippen, 2 s warten, Vorschau umschalten | Markdown-Formatierung wird angezeigt; Notiz erscheint in der Web-UI | Screenshots | offen |
| B5 | Mermaid + Zeichnen (Fixe vom 22.11.) | Notiz mit Mermaid-Block öffnen; Zeichnen zoomen/verschieben | Diagramm gerendert; Canvas-Bewegung folgt dem Finger | Screenshots | offen |
| B6 | iPad-Layout | iPad-Simulator starten | Layout ohne abgeschnittene Elemente (`supportsTablet`) | Screenshot | offen |
| B7 | Dark Mode | Simulator: Features → Toggle Appearance | Keine unsichtbaren Elemente in Toolbar/Canvas/Teilen | Screenshot | offen |
| B8 | App-Wechsel sperrt | App-Lock aktiv, in den Hintergrund und zurück | Sperrbildschirm erscheint | Screenshot | offen |

### 3.3 CI und Artefakte

| Nr | Was | Schritte | Erwartet | Beleg | Status |
|---|---|---|---|---|---|
| C1 | Alle CI-Jobs grün | PR öffnen → Checks | `Checks (tsc + Smoke)`, `Android APK (Release, Debug-Signatur)`, `Android Emulator Smoke (API 34)` grün | Run-Links | offen |
| C2 | APK-Signatur prüfen | `<sdk>/build-tools/35.0.0/apksigner verify --print-certs pozume-android-debug-signed.apk` | Signer `CN=Android Debug, O=Android, C=US` | Befehlsausgabe | offen |
| C3 | Smoke-Skript lokal | siehe Abschnitt 2, Schritt 5 | alle Prüfungen `ok` | Terminalausgabe | offen |

## 4. CI in Kurzform (`.github/workflows/ci.yml`)

| Job | Inhalt | Artefakt |
|---|---|---|
| `checks` | `npm ci`, `npm run tsc`, `npm run smoke` | — |
| `android-apk` | `assembleRelease` (unsigniert), danach Signatur mit dem Standard-Android-Debug-Keystore (zipalign + apksigner) | `pozume-android-apk` (`pozume-android-debug-signed.apk`, 14 Tage) |
| `android-emulator-smoke` | API 34, x86_64, Pixel 6: APK installieren, App starten, 20 s warten, Prozess prüfen, Screenshot, logcat (`scripts/ci-android-smoke.sh`) | `pozume-android-smoke` (`smoke-home.png`, `smoke-logcat.txt`) |

**Smoke-Test in CI:** `npm run smoke` braucht einen Poznote-Server. Der Job führt ihn aus, wenn die Repo-Secrets `POZNOTE_URL`, `POZNOTE_USER`, `POZNOTE_PASSWORD` gesetzt sind (Testbenutzer der Testinstanz, nie der Live-Server); ohne sie wird der Schritt sichtbar als „übersprungen" markiert (Job-Summary). Einrichten:

```bash
gh secret set POZNOTE_URL      -R 5loxq/pozume
gh secret set POZNOTE_USER     -R 5loxq/pozume
gh secret set POZNOTE_PASSWORD -R 5loxq/pozume
```

## 5. Bekannte Grenzen des Fundaments

- Das CI-APK ist **debug-signiert** — zum Testen gedacht, nicht für den Play Store. Ein Release-Keystore gehört später in die Repo-Secrets.
- `kotlinVersion` in `android/build.gradle` steht auf 1.9.24, weil React Native 0.76.5 den Kotlin-Compiler 1.9.24 mitbringt; nach einem RN-Upgrade mit `node_modules/@react-native/gradle-plugin/gradle/libs.versions.toml` abgleichen.
- `android/` ist ein Expo-Prebuild-Auszug und liegt bewusst im Repo (CI baut ohne Prebuild). `npx expo prebuild --clean` würde lokale Änderungen an `android/` überschreiben.
