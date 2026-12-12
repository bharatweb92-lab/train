# Bharat Rail 3D — Android Packaging Guide

The game is packaged as a fully offline **Capacitor 8** Android app. All HTML, CSS, JavaScript, Three.js, JSON, audio, and icons are stored inside the APK; gameplay needs no server or CDN.

## App configuration

| Setting | Value |
|---|---|
| Display name | **Bharat Rail 3D** |
| Application ID | `com.bharatweb92.bharatrail3d` |
| Initial Android version | `1.0.0` (`versionCode 1`) |
| Minimum device | Android 7.0 / API 24 |
| Target / compile SDK | Android 16 / API 36 |
| Orientations | Portrait and landscape (existing responsive UI) |
| Wrapper | Capacitor `8.7.1` |
| Build tools | Node.js 22+, JDK 21, Android SDK 36 |
| Android permissions | **None** — no Internet, storage, location, camera, or microphone permission |

## Fastest build: GitHub Actions

`.github/workflows/android.yml` runs automatically when Android/game files change and can also be started manually from **GitHub → Actions → Test and build Android APK → Run workflow**.

The workflow:

1. Runs 130+ static packaging/offline assertions.
2. Runs the existing Playwright boot, save, offline, and world-streaming suites.
3. Builds with JDK 21 and Android SDK 36.
4. Runs Android lint and uploads `Bharat-Rail-3D-APK` as a build artifact.

The artifact contains `Bharat-Rail-3D-1.0.0-debug.apk` and its SHA-256 checksum. A debug APK is signed with the Android debug certificate and can be installed directly on a phone for testing.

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

Edit the original runtime files at the repository root (`index.html`, `core/`, `css/`, `data/`, `assets/`, `workers/`, `world/`, etc.), then run:

```bash
npm run android:sync
```

`scripts/prepare-web.mjs` creates the generated `www/` directory from an explicit runtime whitelist, validates every HTML and service-worker asset reference, and Capacitor copies it into `android/app/src/main/assets/public/`.

**Do not edit `www/` or `android/app/src/main/assets/public/` directly**—both are regenerated and Git-ignored. Documentation, tests, `node_modules`, old backups, and the Android project itself are not copied into the APK.

## Native Android behavior

`core/native-android.js` is a no-op on the web and enables these features only inside the native Android WebView:

- **Hardware Back:** closes open tools/dialogs first, returns from submenus, pauses gameplay, resumes from the pause screen, and requires a double Back on the main menu before exiting.
- **Fullscreen driving:** system bars hide while driving and return in menus. Swipe from the edge to reveal them temporarily.
- **Notches and gesture bars:** `@capacitor-community/safe-area` handles Android 16 edge-to-edge layout and polyfills safe areas on older WebViews.
- **Screen awake:** the activity keeps the screen on so a run is not interrupted by the device sleep timer.
- **Save export and screenshots:** the existing download actions open Android's native save/share sheet, where the user can choose Files/Downloads or another app. Import uses Android's file picker.
- **Offline updates:** the WebView uses the assets bundled in the installed APK and skips service-worker caching, preventing stale asset caches after app updates. The normal service worker remains enabled for the web/PWA version.
- **Lifecycle:** the existing game pauses rendering, persists progress, and suspends audio when backgrounded; it resets timing accumulators and resumes audio on return.

## Saves and progress

Career progress and settings remain in WebView `localStorage` under `bharatRail3Dsave`, just as in the web version. App updates using the **same application ID and signing key** preserve this data. Uninstalling the app normally deletes its local data, so use **Settings → Save Management → Export** for backups.

## Tests

```bash
npm run test:android   # bundle references, script syntax, permissions, SDK config
npm run test:data      # network/stations/missions/rolling stock/save/offline data
```

To run the Playwright suite exactly as CI does:

```bash
npx playwright install --with-deps chromium
mkdir -p /tmp/br3d-site
ln -s "$PWD" /tmp/br3d-site/bharat-rail-3d
python3 -m http.server 8000 --directory /tmp/br3d-site
# In another terminal:
npm test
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

CI verifies compilation and browser behavior, but frame rate depends on the phone's GPU and WebView. On a physical phone, use **Settings → Performance Panel**, test the intended graphics preset/Battery Saver, and verify touch levers, audio, rotation, save export/import, and background/resume behavior.
