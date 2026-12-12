# Indian Train (Bharat Rail 3D) — Android APK

Web game wrapped as an Android app using **Capacitor**.

- **App name:** Indian Train
- **Package ID:** `com.bharat.indianTrain`
- **Orientation:** Landscape
- **Game files:** `www/` (from `bharat-rail-3d-4.9.0.zip`)

## Build

APK is built automatically by GitHub Actions (`.github/workflows/build-apk.yml`)
on every push to this branch. Download the artifact from the Actions run,
or trigger manually via **Actions → Build Android APK → Run workflow**.

Local build:

```bash
npm install
npx cap sync android
cd android && ./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```
