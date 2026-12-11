# AI LIFE — Android app

Android app (APK) for the AI LIFE prototype. It is built with Capacitor, a free, open-source wrapper. The whole app runs offline on the phone with demo data. No paid services are involved.

## Getting the APK

**Direct download on the phone:** https://github.com/pozner27-cyber/ai-life-android/releases/latest/download/AI-LIFE.apk

- **GitHub (free):** every push to `main` builds the APK automatically. Open the **Actions** tab, select the latest run, and download **AI-LIFE-apk**.
- **On Windows:** install Android Studio (free), open it once, then double-click `build-apk.bat`.

## Installing on the phone

Copy the `.apk` to the phone and tap it. Android will ask you to allow installing apps from this source; allow it once.

## Updating the app

The web app lives in `www/index.html`. It is a single-file build of the main AI LIFE project. Replace that file and push again to get a new APK.
