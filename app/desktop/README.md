# VdC TV Desktop (Windows PC)

This app is a Compose Desktop (Kotlin/JVM) program. It has no Electron, Tauri or C# code.

## Video engine

There is one video engine: **MPV**, used as an embedded library (`libmpv`) through JNA.
MPV demuxes and decodes the file itself, so it plays MKV, HEVC/H.265, AV1, VC-1, AC3/EAC3, DTS,
TrueHD, PGS/VOBSUB subtitles and most other formats without help from the server.

Settings -> Player -> **Video engine**:
- `MPV` (default, recommended): full in-app controls, audio and subtitle track choice,
  seek, Skip Intro/Credits, subtitle sync, and progress reporting to Jellyfin.
- `System player`: opens the stream in the app Windows uses for that file type.
  Use it only as a fallback. It has no seek bar and no progress reporting.

## Runtime file: libmpv-2.dll

The app needs `libmpv-2.dll` (64-bit, built for Windows). It is not part of the build output,
so you must add it yourself.

The app looks for it in these places, in this order:
1. the folder of the running program, next to `VdC-TV.exe`
2. the app resources folder of a packaged build
3. the current working directory
4. `%USERPROFILE%\.vdc-tv`
5. the system `PATH`

If the file is missing, the player screen shows a message with the folder list instead of a black
screen, and Settings -> Player shows it in red.

Getting the file: download a Windows x64 mpv build (for example from
https://sourceforge.net/projects/mpv-player-windows/files/libmpv/) and copy `libmpv-2.dll`
next to `VdC-TV.exe`. Keep the file next to the exe when you move the folder.

## Direct play

`data/DesktopDirectPlayProfile.kt` holds the Jellyfin device profile. It reports the containers,
video codecs, audio codecs and subtitle formats that MPV supports, and it declares no transcoding
profiles. With that, Jellyfin sends the original file (Direct Play), so no audio track is lost and
no server CPU is used. An empty direct-play list made the server transcode or refuse some series.

## Build

```bash
# run from the repository root
./gradlew :app:desktop:run               # run the app
./gradlew :app:desktop:createDistributable
```

The distributable is written to `app/desktop/build/compose/binaries/main/app/VdC-TV/`.
Copy `libmpv-2.dll` into that folder.
