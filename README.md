# Pebble Meadow Studio (Parts 1–4)

A mobile-friendly, browser-only web app for the **Pebble Meadow** animated series, optimised for Chrome on Android.

- Runs 100% in the browser — no paid APIs, no API keys, no server required.
- Stores the Series bible and episode stories in `localStorage` (with safe JSON Export/Import backup) and stores video clips, voices, and music in **IndexedDB** so media survives closing Chrome.
- Uses relative file paths so it works cleanly on GitHub Pages under `/pebble-meadow-studio/`.

## What's included

- **Part 1:** Home screen with Mimi mascot and three big buttons, read-only Series bible screen from `data/series-bible.json`, My episodes list in `localStorage`, and JSON Export/Import backup.
- **Part 2:** **New episode** flow — picks least-used lesson & place, builds Gemini story prompt, validates pasted JSON with plain-English fix requests, and opens the Episode screen with reference prompts, scene copy buttons, and save/reopen/delete.
- **Part 3:** Adding media to an episode — per-scene **Add clip** (video preview, real length, vertical 9:16 check, replace/remove, auto-tick **Clip done**), per-scene **Add voice** (audio file or microphone recording, play/replace/remove), **Copy voice prompt** for Google AI Studio, voice-longer-than-clip warning, optional user-supplied **Add music**, top progress (`Clips X/N, voices Y/N`), IndexedDB storage usage display, out-of-space alerts, and **Delete episode media (keep story)**.
- **Part 4:** **Build video** directly in Chrome using WebCodecs (`VideoEncoder` + `AudioEncoder`) and bundled `mp4-muxer` — outputs 1080×1920 30 fps H.264/AAC MP4, crops non-9:16 clips to fill, holds the last frame when voice is longer than clip, adds a 2-second end card (*Mimi & Toto*, Lesson Jar leaf, Grandpa Oak's lesson), enforces the 60-second total limit with scene-shortening tips, mixes voice + optional very low clip sound (with off switch) + soft fading music with anti-distortion limiting, draws large rounded voice-timed captions clear of YouTube Shorts buttons, keeps the screen awake with progress bar + Cancel, processes one scene at a time for mobile memory safety, and shows a preview, file size, and **Download MP4** button.

## Files

- `index.html` — The main web page holding Home, Series bible, My episodes, New episode, and Episode screens.
- `styles.css` — Bright, rounded, one-hand mobile design with large (56 px+) buttons.
- `episode-builder.js` — Picks the next lesson & place, builds Gemini story, reference image, and Google AI Studio voice prompts, extracts and validates pasted JSON answers, and builds plain-English fix requests.
- `media-store.js` — Saves video clips, voices, and episode music in IndexedDB, inspects real video/audio durations and 9:16 dimensions, calculates storage used, and detects out-of-space errors.
- `video-builder.js` — WebCodecs H.264/AAC MP4 builder with 60s limit check, codec support probe, audio mixing & soft limiter, voice-timed captions, 2-second end card, and one-scene-at-a-time rendering.
- `vendor/mp4-muxer.js` — Bundled open-source (MIT) MP4 muxer library for browser WebCodecs.
- `app.js` — Screen navigation, `localStorage` & IndexedDB wiring, microphone recording, Build video controls, progress/Wake Lock, confirmation dialogs, and safe JSON backup export/import.
- `data/series-bible.json` — Editable JSON file containing the Pebble Meadow series bible.
- `manifest.webmanifest` — Lets Chrome on Android install the app to your Home screen.
- `assets/` — Storybook artwork for Mimi and Toto plus app icons.
- `.nojekyll` — Tells GitHub Pages to serve all static files directly.
