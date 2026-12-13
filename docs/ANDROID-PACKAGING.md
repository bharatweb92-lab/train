# Bharat Rail 3D — Android Packaging Guide

The game is packaged as a fully offline **Capacitor 8** Android app. All HTML, CSS, JavaScript, Three.js, JSON, audio, and icons are stored inside the APK; gameplay needs no server or CDN.

## App configuration

| Setting | Value |
|---|---|
| Display name | **Bharat Rail 3D** |
| Application ID | `com.bharatweb92.bharatrail3d` |
| Game / Android version | Game `4.9.0` / Android `1.1.0` (`versionCode 2`) |
| Minimum device | Android 7.0 / API 24 |
| Target / compile SDK | Android 16 / API 36 |
| Orientation | Landscape from launch; either sideways orientation (`sensorLandscape`) |
| Wrapper | Capacitor `8.7.1` |
| Build tools | Node.js 22+, JDK 21, Android SDK 36 |
| Android permissions | **None** — no Internet, storage, location, camera, or microphone permission |

## Fastest build: GitHub Actions

`.github/workflows/android.yml` runs automatically when Android/game files change and can also be started manually from **GitHub → Actions → Test and build Android APK → Run workflow**.

The workflow:

1. Runs 200+ static packaging/offline assertions.
2. Runs data and coupling/passenger unit checks plus Playwright boot, native Android, save, offline, world-streaming, and 4.9.0 mobile Lite/performance suites.
3. Builds with JDK 21 and Android SDK 36.
4. Runs Android lint and uploads `Bharat-Rail-3D-APK` as a build artifact.

The artifact contains `Bharat-Rail-3D-1.1.0-debug.apk` and its SHA-256 checksum. A debug APK is signed with the Android debug certificate and can be installed directly on a phone for testing.

## Build locally

### Prerequisites

- Node.js **22 or newer**
- JDK **21**
- Android Studio with **Android SDK Platform 36** and **Android SDK Build-Tools 36.0.0**

### Installable test APK

From the repository root:

```bash
npm ci
npm run android:apk
```

Output:

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

Copy it to an Android phone, open it, and allow **Install unknown apps** for the file manager/browser if Android asks. Keep **Android System WebView** updated for WebGL 3D rendering.

### Open in Android Studio

```bash
npm ci
npm run android:open
```

Then use **Build → Build APK(s)** or run on a connected device/emulator.

## Editing and syncing the game

Edit the original runtime files at the repository root (`index.html`, `core/`, `gameplay/`, `css/`, `data/`, `assets/`, `workers/`, `world/`, etc.), then run:

```bash
npm run android:sync
```

`scripts/prepare-web.mjs` creates the generated `www/` directory from an explicit runtime whitelist, validates every HTML and service-worker asset reference, and Capacitor copies it into `android/app/src/main/assets/public/`.

**Do not edit `www/` or `android/app/src/main/assets/public/` directly**—both are regenerated and Git-ignored. Documentation, tests, `node_modules`, old backups, and the Android project itself are not copied into the APK.

## Native Android behavior

`core/native-android.js` is a no-op on the web and enables these features only inside the native Android WebView:

- **Hardware Back:** folds Lite journey details and closes shunting, passenger, map, chart, and tool panels first; returns from submenus, pauses/resumes gameplay, and requires a double Back on the main menu before exiting.
- **Landscape launch:** the launcher activity and splash open in landscape, and either sideways phone orientation remains available while holding the device. Installed PWA launches also prefer landscape.
- **Fullscreen driving:** system bars hide while driving and return in menus. Swipe from the edge to reveal them temporarily.
- **Notches and gesture bars:** `@capacitor-community/safe-area` handles Android 16 edge-to-edge layout and polyfills safe areas on older WebViews.
- **Screen awake:** the activity keeps the screen on so a run is not interrupted by the device sleep timer.
- **Save export and screenshots:** the existing download actions open Android's native save/share sheet, where the user can choose Files/Downloads or another app. Import uses Android's file picker.
- **Offline updates:** the WebView uses the assets bundled in the installed APK and skips service-worker caching, preventing stale asset caches after app updates. The normal service worker remains enabled for the web/PWA version.
- **Lifecycle:** the existing game pauses rendering, persists progress, and suspends audio when backgrounded; it resets timing accumulators and resumes audio on return.
- **Mobile rendering:** native Android always selects the 4.9.0 touch/Lite path even if a WebView reports a fine primary pointer. Medium graphics, adaptive quality, mobile DPR/shadow caps, half-rate crowds/interiors, and the no-minimap HUD remain intact.

### Android 1.1.0 performance audit

The 4.9.0 update already caps pixel work, uses PCF shadows, budgets nearest-first chunk builds, keeps mobile AI LODs consistent, avoids mid-drive mobile preset/shadow reallocations, and uses refresh-aware frame pacing. This Android integration adds two targeted fixes without removing scene detail:

- `.glass` was missing from the coarse-pointer blur override. Moving panels such as the speedometer could therefore run a 12 px `backdrop-filter` over the animated WebGL canvas. Touch, Lite, and native Android layouts now use their existing translucent fills with no backdrop-filter GPU pass; the Lite info button and NTES overlay are covered too. Desktop glass visuals are unchanged.
- Native Android explicitly enables touch/Lite detection, preventing an attached mouse/keyboard or unusual WebView pointer report from selecting desktop DPR and full-HUD work.

The native bridge test emulates a fine-pointer, 3×-DPR WebView and asserts Medium defaults, capped DPR/shadows, zero backdrop filters, zero minimap draws over 240 driving ticks, stable preset/shadow allocation, and no system-bar plugin churn. `tests/u7/mobile-lite.js` separately checks all mobile presets, vsync pacing, AI LOD draw-call reductions, silent adaptation, and mobile-vs-desktop pixel/shadow work.

## Saves and progress

Career progress and settings remain in WebView `localStorage` under `bharatRail3Dsave`, just as in the web version. App updates using the **same application ID and signing key** preserve this data. Uninstalling the app normally deletes its local data, so use **Settings → Save Management → Export** for backups.

**Updating from the v1.0.0 CI debug APK:** GitHub-hosted runners can generate different debug certificates on different builds. If Android reports a signature/update conflict, export progress from v1.0.0 first, uninstall it, install v1.1.0, and import the backup. Configure the same release keystore through protected signing secrets for seamless future updates.

## Tests

```bash
npm run test:android   # 200+ bundle/offline/native/version/performance assertions
npm run test:data      # network/stations/missions/rolling stock/save/offline data
npm run test:gameplay  # coupling, shunting, checkpoint, passenger unit checks
```

To run the Playwright suite exactly as CI does:

```bash
npx playwright install --with-deps chromium
mkdir -p /tmp/br3d-site
ln -s "$PWD" /tmp/br3d-site/bharat-rail-3d
python3 -m http.server 8000 --directory /tmp/br3d-site
# In another terminal:
npm test               # includes native bridge and tests/u7/mobile-lite.js
npm run test:mobile    # run the 4.9.0 mobile performance/HUD suite alone
```

## Signed release APK / Play Store AAB

For public distribution, create and protect your own upload keystore. **The same key is required for future updates.** Never commit the keystore or passwords.

1. Generate a key (the tool prompts for passwords securely):

   ```bash
   keytool -genkeypair -v \
     -keystore "$HOME/bharat-rail-upload.jks" \
     -alias bharat-rail-upload \
     -keyalg RSA -keysize 2048 -validity 10000
   ```

2. Create the ignored signing config:

   ```bash
   cp android/keystore.properties.example android/keystore.properties
   ```

   Edit `android/keystore.properties` with the keystore path, alias, and passwords.

3. For each release, increment `versionCode` (and normally `versionName`) in `android/app/build.gradle`, then build:

   ```bash
   npm run android:sync
   cd android
   ./gradlew assembleRelease bundleRelease
   ```

Outputs:

```text
android/app/build/outputs/apk/release/app-release.apk
android/app/build/outputs/bundle/release/app-release.aab
```

Use the **AAB** for Google Play upload. Back up the upload key and passwords in a secure password manager; losing them can prevent updating an existing listing unless Google Play's key-reset process is used.

## Branding and attribution

Launcher and splash resources are generated from the existing game icons. To regenerate after changing `icons/icon-512.png` or `icons/icon-maskable-512.png`:

```bash
python3 -m pip install Pillow
python3 scripts/generate-android-resources.py
```

Sound credits are visible in the in-game Help screen and the complete licences are bundled at `assets/audio/LICENSES.md` and `assets/rolling-stock/LICENSES.md`.

## Device performance check

CI verifies compilation, structural render-work limits, and browser behavior, but headless SwiftShader timings do **not** predict a phone GPU. On a physical phone, update Android System WebView, use **Settings → Performance Panel**, and run at least 20–30 minutes on the default Medium/Auto setup. Check average/1%-low FPS, thermal throttling, memory, touch levers, audio, rotation, save export/import, and background/resume. If the device heats up or cannot hold its target, use Battery Saver (30 fps) or a lower preset rather than sacrificing gameplay systems.
