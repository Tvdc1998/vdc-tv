# VDC TV — Samsung Tizen Web App

A modular, remote-first TV client for **Jellyfin**, built as a Samsung Tizen web application. The app is intentionally focused on a personal media library: movies, series and music videos, with no Live TV, IPTV or sample/demo channels.

---

## Features

### Jellyfin library
- Server connection by URL, username/password auth, token persistence.
- Movies, series and **music videos** loaded from every connected server.
- Continue watching, next up, recently added and per-library rows.
- Favorites (synced back to Jellyfin), watch history and resume positions stored locally.
- Full-library search across movies, series, music videos, artists and genres.

### Player
- **Dual engine**
  - **Samsung AVPlay** (`webapis.avplay`) on a Tizen TV — native `.ts`, `.mkv`, AC3/E-AC3 audio, hardware acceleration and embedded tracks.
  - **HTML5 `<video>` + HLS.js** fallback on desktop browsers.
  - Automatic **transcode fallback** if direct play fails on Jellyfin.
- Transport controls: play/pause, configurable seek steps, timeline scrubbing, chapters, intro/outro/credits skipping (Jellyfin media segments), autoplay next episode.
- Progress persistence to IndexedDB **and** Jellyfin (`/Sessions/Playing`, `/Progress`, `/Stopped`).
- Resume prompt and continue-watching integration.
- Audio track selection and a playback stats overlay.
- Full remote-key support (see below).

### In-player subtitle downloader
- **Jellyfin remote subtitles** — search by language via
  `/Items/{id}/RemoteSearch/Subtitles/{language}`, download via
  `POST /Items/{id}/RemoteSearch/Subtitles/{subtitleId}` with polling.
- **OpenSubtitles.com** — API-key or username/password login, search by title, year, season/episode, language, IMDb id, file hash and size.
- **Local file** — select `.srt` / `.vtt` from the device.
- **Format conversion** — SRT → WebVTT/timed-text parsing shared by both engines; cue shifting for sync offset.
- **Sync offset** — ±0.1 s / ±0.5 s nudges, persisted and re-applied to saved subtitles.
- **Styling** — font size, colour, outline/shadow, background.
- Downloaded subtitles are cached in IndexedDB per media item and restored automatically.

### Settings & persistence
- Playback engine (`auto` / `avplay` / `html5`), preferred transcode quality, seek steps, autoplay, progress reporting.
- Subtitle provider, API key/credentials, language, size, outline, colour, offset.
- Home screen row toggles (continue watching, next up, recently added, music videos, favorites).
- Parental controls: PIN (salted SHA-256 in localStorage), hide adult content, session unlock.
- CORS proxy and request timeout.
- Appearance: header clock, reduced motion.
- Data management: storage usage, clear local data.
- Persistence: **localStorage** for preferences, **IndexedDB** stores for `sources`, `history`, `favorites`, `meta`, `subtitles`.

### Remote / keyboard navigation
| Key | Action |
| --- | --- |
| Arrow keys | Spatial focus navigation / seek in player |
| Enter | Activate focused control |
| Return (`10009`) | Back: close modal → hide controls → go back |
| Escape | Same as Back on desktop |
| MediaPlayPause / MediaPlay / MediaPause | Play or pause |
| MediaFastForward / MediaRewind | Seek forward/back |
| MediaStop | Stop and leave player |
| Colour keys, Info, Tools, Guide | Registered for future use |

---

## Project layout

```text
app/tizen/
├─ index.html                 # app shell (#app, #portal, #boot)
├─ package.json
├─ vite.config.js
├─ public/
│  ├─ config.xml              # Tizen widget manifest
│  ├─ icon.png                # 512×512 Tizen launcher icon (official VDC TV mark)
│  └─ logo.png                # boot-screen logo
├─ src/
│  ├─ assets/vdc-tv-logo.png  # header + setup-screen logo
│  ├─ main.js                 # bootstrap, routing, global key handling
│  ├─ state.js                # catalog/user-state loading
│  ├─ styles/main.css
│  ├─ core/
│  │  ├─ util.js              # hyperscript `h`, formatting, hashing
│  │  ├─ storage.js           # localStorage prefs + IndexedDB
│  │  ├─ keys.js              # Samsung key codes + Tizen registration
│  │  ├─ focus.js             # spatial focus manager
│  │  └─ router.js            # hash router with screen lifecycle
│  ├─ data/
│  │  ├─ catalog.js           # Jellyfin catalog orchestrator + cache
│  │  └─ merge.js             # parental filtering helpers
│  ├─ api/
│  │  ├─ jellyfin.js          # Jellyfin REST client
│  │  └─ subtitles.js         # SRT/VTT, OpenSubtitles, Jellyfin subtitles
│  ├─ player/
│  │  ├─ engines.js           # AVPlay + HTML5/HLS.js engines
│  │  └─ subtitleRenderer.js  # offset + styling renderer
│  └─ ui/
│     ├─ components.js        # header, cards, modal, PIN, toasts
│     └─ screens/             # setup, home, movies, series, music,
│                             # detail, search, favorites, sources,
│                             # settings, player
└─ dist/                      # production output (generated)
```

---

## Requirements

- Node.js 18+ and npm
- Samsung Tizen Studio with the **TV Extensions** and a TV certificate profile (to build/install a `.wgt`)
- A Samsung TV with **Developer Mode** enabled (or the Tizen TV emulator)
- Optional: `sdb` (Tizen SDK) on your `PATH`

---

## Development

```bash
cd app/tizen
npm install
npm run dev
```

Open the printed URL (default `http://localhost:5173`) in a browser. With no server configured, the app starts in the **Connect Jellyfin** setup screen.

Useful scripts:

```bash
npm run build      # production bundle into dist/
npm run preview    # serve the production build locally
```

The production build is a set of ES modules with `base: './'`, so `dist/index.html` works from the widget root.

---

## Build the Tizen package (.wgt)

1. Build the web assets (copies `public/config.xml` and `public/icon.png` into `dist/`):

   ```bash
   cd app/tizen
   npm install
   npm run build
   ```

2. Create/select a TV certificate profile in Tizen Studio, then package `dist/`:

   ```bash
   tizen package -t wgt -s <YOUR_PROFILE> -- dist
   ```

   This produces `VDCTV.wgt` (or the widget name from `config.xml`) next to `dist/`.

   A convenience script is available if `TIZEN_PROFILE` is set:

   ```powershell
   $env:TIZEN_PROFILE = "MyTVProfile"
   npm run tizen
   ```

3. Install on a TV or emulator:

   ```bash
   tizen install -n VDCTV.wgt -t <TARGET_NAME>
   # or
   sdb connect <TV_IP>:26101
   sdb install VDCTV.wgt
   ```

   Launch it from the TV's app list, or with:

   ```bash
   tizen run -p vdcstudios.vdctv -t <TARGET_NAME>
   ```

> `config.xml` already declares `tv-samsung`, 1080p features, `<access origin="*" subdomains="true"/>`, and the `internet`, `tv.inputdevice`, `filesystem.read`, `filesystem.write` and `tv.audio` privileges.

---

## Configuration notes

- **Branding**: the Tizen launcher icon (`public/icon.png`), boot logo (`public/logo.png`) and in-app header/setup logo (`src/assets/vdc-tv-logo.png`) all use the official VDC TV mark from the shared phone/Android TV/desktop assets.
- **Jellyfin**: enter the server base URL (for example `http://192.168.1.10:8096`), username and password. The access token is stored locally on the device.
- **Music videos**: any Jellyfin library with the *Music Videos* collection type is loaded automatically and appears in Home, Search, Favorites and the Music Videos screen.
- **Parental controls**: enable in Settings, set a 4–8 digit PIN, then optionally hide adult content. The session unlocks after a correct PIN.
- **CORS proxy**: only needed if your Jellyfin server (or subtitle/search provider) does not allow browser requests. Use `{url}` for the encoded target URL or `{raw}` for the raw URL.

### Subtitle providers

- **Jellyfin** works out of the box when a Jellyfin source is connected and the server has an OpenSubtitles plugin configured.
- **OpenSubtitles.com** requires an API key (`api.opensubtitles.com`) and, for downloads, a username/password. Credentials are stored locally and sent only to OpenSubtitles.

> Subtitle files are parsed in the browser and converted to timed text, then rendered over the video by the app (not by the native player), which is what makes the sync offset and font styling work identically on AVPlay and HTML5.

---

## Known limitations

- DRM-protected streams (Widevine/PlayReady) are not supported by the plain `<video>` fallback and require AVPlay-specific DRM handling.
- Browsers cannot fetch arbitrary cross-origin media without CORS headers; use the built-in CORS proxy option when needed.
- AVPlay track APIs vary by TV firmware; when subtitle/audio track enumeration is unavailable the app falls back to the DOM subtitle renderer.
- Only local (device) persistence is used; there is no cloud sync of preferences or watch history.
