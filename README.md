# VDC TV
![VDC Tv banner](images/vdc_tv_banner.png)
VDC TV is a VdC Studios Android application for Jellyfin that provides a native user interface to browse and play movies and series.

This project is a customized fork of findroid focusing on a clean, native experience for both phone and Android TV.

## Features
- **Completely native interface**
- **Dual Engine Support**: Choose between ExoPlayer and MPV for the best playback compatibility.
- **Android TV Support**: Fully optimized UI for big screens with remote control navigation.
- **Next Episode Binge-Watch Pop-up**: Subtle overlay appearing 20s before the end with a countdown and "Play Now" button for seamless binge-watching.
- **Smart Audio & Subtitle Selection**: Remembers language preferences per profile (e.g., Dutch audio for kids, Original audio for adults) and applies them automatically.
- **TV PIN Code Login**: Optimized 4-digit PIN input for password-protected profiles on Android TV, designed for remote control use.
- **Live Subtitle Downloads**: Download subtitles mid-playback and see them appear instantly in the selection menu.
- **Thumbnail View**: Support for high-quality server-side thumbnails in library views.
- **Offline playback / downloads**
- **Picture-in-picture mode**
- **Media chapters & segments** (Skip buttons, auto-skip)

## Installation & Architecture Selection

When installing VDC TV, make sure to choose the correct APK for your device and screen type:

### App Module Selection
- **Android TV / Google TV / TV Box**: Download the **TV APK** (`VdC-TV-tv-v...apk`).
- **Mobile Phone / Tablet**: Download the **Phone APK** (`VdC-TV-v...apk`).

### Choosing the Right Architecture (ABI)
- **`armeabi-v7a` (32-bit ARM)** – **Recommended for most Android TV devices**:
  - Popular devices such as **Chromecast with Google TV (4K and HD)**, Xiaomi Mi Box / Stick, Fire TV Stick 4K, and most Smart TVs (TCL, Hisense, Sony, Philips) use 64-bit ARM processors but run a **32-bit Android OS**. Installing `arm64-v8a` on these devices will fail with `"App is not suited for your device"`.
- **`arm64-v8a` (64-bit ARM)**:
  - For devices running a true 64-bit Android OS (e.g., Nvidia Shield TV Pro 2019, modern 64-bit smartphones/tablets).
- **`universal`**:
  - Compatible with all device architectures (includes native libraries for `armeabi-v7a`, `arm64-v8a`, `x86`, and `x86_64`). Use this if you are unsure which architecture your device supports.

### Troubleshooting Installation Errors
- **"App not installed as package appears to be invalid"**:
  1. **Uninstall Pre-existing Version**: If an older version of VDC TV or Findroid is already installed on the TV, Android will block the update due to a signature mismatch. Uninstall the existing app from your device (Settings -> Apps -> VDC TV -> Uninstall) and then install the new APK.
  2. **Ensure Correct Architecture**: Make sure you are installing `armeabi-v7a` or `universal` if your Android TV device runs a 32-bit OS (such as Chromecast with Google TV).

## Playback Engines
### ExoPlayer
- Supported codecs: H.264, H.265, VP9, AV1, AC-3, DTS, etc.
- Seamless integration with Android system features.

### MPV
- High-performance engine with broad container support (mkv, mov, mp4, avi).
- Software decoding fallback for problematic hardware.
- Advanced subtitle rendering.

## Development
This application is built with Kotlin and Jetpack Compose.

## License
This project is licensed under the GPLv3 License.

VdC Tv is a project of VdC Studios
![VDC Studios banner](images/vdcstudios-banner-transparant.png)
