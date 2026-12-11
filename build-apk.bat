@echo off
title AI LIFE - build APK
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the free LTS version from https://nodejs.org
  pause
  exit /b 1
)
if not defined JAVA_HOME if exist "%ProgramFiles%\Android\Android Studio\jbr\bin\java.exe" set "JAVA_HOME=%ProgramFiles%\Android\Android Studio\jbr"
if not defined JAVA_HOME (
  echo Android Studio was not found. Install it free from https://developer.android.com/studio
  echo Open it once so it downloads the Android SDK, then run this file again.
  pause
  exit /b 1
)
if not defined ANDROID_HOME if exist "%LOCALAPPDATA%\Android\Sdk" set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
if not exist node_modules call npm install
call npx cap sync android
cd android
call gradlew.bat assembleDebug
if errorlevel 1 (
  echo Build failed - scroll up for the error.
  pause
  exit /b 1
)
copy /y app\build\outputs\apk\debug\app-debug.apk ..\AI-LIFE.apk >nul
echo.
echo Done! AI-LIFE.apk is in this folder. Copy it to your phone and tap it to install.
pause
