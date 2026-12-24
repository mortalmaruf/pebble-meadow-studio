# Pebble Meadow Studio (Part 1)

A mobile-friendly, browser-only web app for the **Pebble Meadow** animated series, optimised for Chrome on Android.

- Runs 100% in the browser — no paid APIs, no API keys, no server required.
- Stores the Series bible and My episodes list in browser `localStorage`, with one-tap JSON Export and Import backup.
- Uses relative file paths so it works cleanly on GitHub Pages under `/pebble-meadow-studio/`.

## Files

- `index.html` — The main web page holding the Home, Series bible, My episodes, and Part 2 placeholder screens.
- `styles.css` — Bright, rounded, one-hand mobile design with large (56 px+) buttons.
- `app.js` — Screen switching, local storage persistence, and JSON backup export/import.
- `data/series-bible.json` — Editable JSON file containing the Pebble Meadow world, places, fixed main character descriptions, supporting characters, rotating lessons, narrator, art rules, and music rule.
- `manifest.webmanifest` — Lets Chrome on Android install the app to your Home screen.
- `assets/` — Storybook artwork for Mimi and Toto plus app icons.
- `.nojekyll` — Tells GitHub Pages to serve all static files directly.
