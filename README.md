# Pebble Meadow Studio (Part 1 + Part 2)

A mobile-friendly, browser-only web app for the **Pebble Meadow** animated series, optimised for Chrome on Android.

- Runs 100% in the browser — no paid APIs, no API keys, no server required.
- Stores the Series bible and My episodes list in browser `localStorage`, with one-tap JSON Export and Import backup.
- Uses relative file paths so it works cleanly on GitHub Pages under `/pebble-meadow-studio/`.

## What's included

- **Part 1:** Home screen with Mimi mascot and three big buttons, read-only Series bible screen from `data/series-bible.json`, My episodes list in `localStorage`, and JSON Export/Import backup.
- **Part 2:** Complete **New episode** flow:
  1. Picks an unused (or least-used) lesson and least-used place, and builds a full Gemini story prompt with past episode titles/summaries and exact fixed character descriptions.
  2. Pastes and validates Gemini's JSON answer (even with extra words or code fences), explaining any problems in simple English with a **Copy fix request** button.
  3. Episode screen with Mimi & Toto reference image prompts, per-scene length, narration & Google Flow prompt copy buttons, saved **Clip done** ticks, and copy buttons for title, description, and hashtags. Reopen or delete saved episodes anytime from **My episodes**.

## Files

- `index.html` — The main web page holding Home, Series bible, My episodes, New episode, and Episode screens.
- `styles.css` — Bright, rounded, one-hand mobile design with large (56 px+) buttons.
- `episode-builder.js` — Picks the next lesson & place, builds Gemini story and character reference prompts, extracts and checks pasted JSON answers, and builds plain-English fix requests.
- `app.js` — Screen navigation, `localStorage` persistence, episode rendering, clip checkboxes, delete confirmation, and JSON backup export/import.
- `data/series-bible.json` — Editable JSON file containing the Pebble Meadow world, places, fixed main character descriptions, supporting characters, rotating lessons, narrator, art rules, and music rule.
- `manifest.webmanifest` — Lets Chrome on Android install the app to your Home screen.
- `assets/` — Storybook artwork for Mimi and Toto plus app icons.
- `.nojekyll` — Tells GitHub Pages to serve all static files directly.
