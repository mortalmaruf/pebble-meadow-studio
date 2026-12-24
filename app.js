/* =========================================================
   Pebble Meadow Studio — Part 1 App Logic
   100% browser-only, localStorage persistence, JSON backup
   ========================================================= */

(function () {
  "use strict";

  const STORAGE_KEYS = {
    SERIES_BIBLE: "pms_series_bible_v1",
    EPISODES: "pms_episodes_v1"
  };

  const DEFAULT_BIBLE_URL = "./data/series-bible.json";

  // Fallback copy of the default series bible in case the app is opened directly
  // via file:// where fetch() of local JSON can be restricted by browser security.
  const FALLBACK_SERIES_BIBLE = {
    schemaVersion: 1,
    seriesTitle: "Pebble Meadow",
    world:
      "Pebble Meadow, a small green valley where animals talk and the sun always comes back after rain. No monsters, no villains, no scary moments. Storms are only gentle rain.",
    places: [
      { id: "pebble-meadow", name: "Pebble Meadow", details: "wooden bridge, round houses" },
      { id: "tiny-river", name: "Tiny River", details: "shallow water, pebbles, sunny sandbar" },
      { id: "whispering-woods", name: "Whispering Woods", details: "friendly trees, glowing mushrooms" },
      { id: "honey-hill", name: "Honey Hill", details: "blueberry bushes, bee village" },
      { id: "mill-top", name: "Mill Top", details: "old windmill, Mrs. Hedge bakes bread" }
    ],
    mainCharactersRule:
      "FIXED visual descriptions that must be copied word for word into every future prompt.",
    mainCharacters: [
      {
        id: "mimi",
        name: "Mimi",
        fixedVisualDescription:
          "curious orange bunny, big round eyes, blue scarf, asks lots of questions.",
        image: "./assets/mimi-mascot.jpg"
      },
      {
        id: "toto",
        name: "Toto",
        fixedVisualDescription:
          "slow, kind baby turtle, green shell, red cap, always keeps promises.",
        image: "./assets/toto-turtle.jpg"
      }
    ],
    supportingCharacters: [
      { id: "grandpa-oak", name: "Grandpa Oak", details: "wise old tree, keeps the Lesson Jar" },
      { id: "pip", name: "Pip", details: "fast, cheerful squirrel" },
      { id: "lolo", name: "Lolo", details: "ladybug who writes the lesson" },
      { id: "mrs-hedge", name: "Mrs. Hedge", details: "kind hedgehog" }
    ],
    lessonsRule: "Used in rotation.",
    lessons: [
      "sharing",
      "waiting your turn",
      "saying sorry",
      "asking for help",
      "trying again after a mistake",
      "being brave with a new friend",
      "listening to others",
      "being thankful",
      "keeping promises",
      "helping someone who is sad"
    ],
    narrator: "a friendly child's voice, slow and clear, short sentences, simple English words.",
    artRules:
      "rounded shapes, big eyes, soft light, pastel colours with bright accents. No sharp teeth, claws, dark shadows or scary faces.",
    musicRule: "soft, royalty-free music only, supplied by me. The app never chooses music itself."
  };

  const state = {
    seriesBible: null,
    episodes: [],
    currentScreen: "home"
  };

  let toastTimer = null;

  // ---------- Storage Helpers ----------

  function safeReadStorage(key) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_err) {
      return null;
    }
  }

  function safeWriteStorage(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_err) {
      return false;
    }
  }

  function isValidSeriesBible(obj) {
    return (
      obj &&
      typeof obj === "object" &&
      typeof obj.world === "string" &&
      Array.isArray(obj.places) &&
      Array.isArray(obj.mainCharacters) &&
      Array.isArray(obj.supportingCharacters) &&
      Array.isArray(obj.lessons) &&
      typeof obj.narrator === "string" &&
      typeof obj.artRules === "string" &&
      typeof obj.musicRule === "string"
    );
  }

  async function loadDefaultSeriesBible() {
    try {
      const response = await fetch(DEFAULT_BIBLE_URL, { cache: "no-cache" });
      if (!response.ok) {
        throw new Error("HTTP " + response.status);
      }
      const data = await response.json();
      if (isValidSeriesBible(data)) {
        return data;
      }
    } catch (_err) {
      // Fall back to embedded copy when fetch is unavailable.
    }
    return JSON.parse(JSON.stringify(FALLBACK_SERIES_BIBLE));
  }

  async function initData() {
    const savedEpisodes = safeReadStorage(STORAGE_KEYS.EPISODES);
    if (Array.isArray(savedEpisodes)) {
      state.episodes = savedEpisodes;
    } else {
      state.episodes = [];
      safeWriteStorage(STORAGE_KEYS.EPISODES, state.episodes);
    }

    const savedBible = safeReadStorage(STORAGE_KEYS.SERIES_BIBLE);
    if (isValidSeriesBible(savedBible)) {
      state.seriesBible = savedBible;
    } else {
      state.seriesBible = await loadDefaultSeriesBible();
      safeWriteStorage(STORAGE_KEYS.SERIES_BIBLE, state.seriesBible);
    }
  }

  // ---------- Toast ----------

  function showToast(message, isError) {
    const toast = document.getElementById("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.toggle("toast--error", Boolean(isError));
    toast.hidden = false;

    if (toastTimer) {
      window.clearTimeout(toastTimer);
    }
    toastTimer = window.setTimeout(function () {
      toast.hidden = true;
    }, 3200);
  }

  // ---------- Navigation ----------

  const SCREEN_MAP = {
    home: "screen-home",
    bible: "screen-bible",
    episodes: "screen-episodes",
    "new-episode": "screen-new-episode"
  };

  function showScreen(screenName, updateHash) {
    const targetName = SCREEN_MAP[screenName] ? screenName : "home";
    state.currentScreen = targetName;

    Object.keys(SCREEN_MAP).forEach(function (name) {
      const el = document.getElementById(SCREEN_MAP[name]);
      if (!el) return;
      const isTarget = name === targetName;
      el.hidden = !isTarget;
      el.classList.toggle("is-active", isTarget);
    });

    if (updateHash !== false) {
      const nextHash = targetName === "home" ? "" : "#" + targetName;
      if (window.location.hash !== nextHash) {
        if (nextHash) {
          window.location.hash = nextHash;
        } else {
          window.history.pushState(null, "", window.location.pathname + window.location.search);
        }
      }
    }

    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function syncScreenFromHash() {
    const hashName = window.location.hash.replace(/^#/, "");
    showScreen(SCREEN_MAP[hashName] ? hashName : "home", false);
  }

  // ---------- Rendering: Series Bible ----------

  function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (typeof text === "string") el.textContent = text;
    return el;
  }

  async function copyFixedDescription(characterName, text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const helper = document.createElement("textarea");
        helper.value = text;
        helper.setAttribute("readonly", "");
        helper.style.position = "fixed";
        helper.style.opacity = "0";
        document.body.appendChild(helper);
        helper.select();
        document.execCommand("copy");
        document.body.removeChild(helper);
      }
      showToast("Copied " + characterName + "'s fixed description!");
    } catch (_err) {
      showToast("Could not copy automatically.", true);
    }
  }

  function renderSeriesBible() {
    const container = document.getElementById("bible-content");
    const bible = state.seriesBible;
    if (!container || !bible) return;

    container.innerHTML = "";
    const stack = createEl("div", "bible-stack");

    // 1. World
    const worldSec = createEl("section", "bible-section bible-section--world");
    worldSec.appendChild(createEl("h2", "bible-section__heading", "World"));
    worldSec.appendChild(createEl("p", "bible-section__body", bible.world));
    stack.appendChild(worldSec);

    // 2. Main Characters (Fixed Visual Descriptions)
    const mainSec = createEl("section", "bible-section bible-section--main");
    mainSec.appendChild(createEl("h2", "bible-section__heading", "Main characters"));
    mainSec.appendChild(
      createEl(
        "p",
        "rule-banner",
        bible.mainCharactersRule ||
          "FIXED visual descriptions that must be copied word for word into every future prompt."
      )
    );

    const charList = createEl("div", "character-list");
    bible.mainCharacters.forEach(function (char) {
      const card = createEl("article", "character-card");
      const top = createEl("div", "character-card__top");

      if (char.image) {
        const img = document.createElement("img");
        img.src = char.image;
        img.alt = char.name;
        img.className = "character-avatar";
        img.width = 78;
        img.height = 78;
        top.appendChild(img);
      }

      const meta = createEl("div");
      meta.appendChild(createEl("h3", "character-name", char.name));
      meta.appendChild(createEl("span", "fixed-tag", "Fixed prompt text"));
      top.appendChild(meta);
      card.appendChild(top);

      const desc = char.fixedVisualDescription || "";
      card.appendChild(createEl("p", "fixed-quote", desc));

      const copyBtn = createEl("button", "copy-btn", "Copy " + char.name + "'s exact description");
      copyBtn.type = "button";
      copyBtn.addEventListener("click", function () {
        copyFixedDescription(char.name, desc);
      });
      card.appendChild(copyBtn);

      charList.appendChild(card);
    });
    mainSec.appendChild(charList);
    stack.appendChild(mainSec);

    // 3. Places
    const placesSec = createEl("section", "bible-section");
    placesSec.appendChild(createEl("h2", "bible-section__heading", "Places"));
    const placesList = createEl("ul", "info-list");
    bible.places.forEach(function (place) {
      const li = createEl("li", "info-item");
      li.appendChild(createEl("span", "info-item__name", place.name));
      li.appendChild(createEl("span", "info-item__desc", place.details));
      placesList.appendChild(li);
    });
    placesSec.appendChild(placesList);
    stack.appendChild(placesSec);

    // 4. Supporting Characters
    const suppSec = createEl("section", "bible-section");
    suppSec.appendChild(createEl("h2", "bible-section__heading", "Supporting characters"));
    const suppList = createEl("ul", "info-list");
    bible.supportingCharacters.forEach(function (char) {
      const li = createEl("li", "info-item");
      li.appendChild(createEl("span", "info-item__name", char.name));
      li.appendChild(createEl("span", "info-item__desc", char.details));
      suppList.appendChild(li);
    });
    suppSec.appendChild(suppList);
    stack.appendChild(suppSec);

    // 5. Lessons (in rotation)
    const lessonsSec = createEl("section", "bible-section");
    lessonsSec.appendChild(createEl("h2", "bible-section__heading", "Lessons"));
    lessonsSec.appendChild(
      createEl("p", "lessons-note", "Used in rotation across episodes:")
    );
    const lessonList = createEl("ol", "lesson-list");
    bible.lessons.forEach(function (lesson, index) {
      const li = createEl("li", "lesson-item");
      li.appendChild(createEl("span", "lesson-num", String(index + 1)));
      li.appendChild(createEl("span", "lesson-text", lesson));
      lessonList.appendChild(li);
    });
    lessonsSec.appendChild(lessonList);
    stack.appendChild(lessonsSec);

    // 6. Narrator
    const narratorSec = createEl("section", "bible-section");
    narratorSec.appendChild(createEl("h2", "bible-section__heading", "Narrator"));
    narratorSec.appendChild(createEl("p", "bible-section__body", bible.narrator));
    stack.appendChild(narratorSec);

    // 7. Art Rules
    const artSec = createEl("section", "bible-section");
    artSec.appendChild(createEl("h2", "bible-section__heading", "Art rules"));
    artSec.appendChild(createEl("p", "bible-section__body", bible.artRules));
    stack.appendChild(artSec);

    // 8. Music Rule
    const musicSec = createEl("section", "bible-section");
    musicSec.appendChild(createEl("h2", "bible-section__heading", "Music rule"));
    musicSec.appendChild(createEl("p", "bible-section__body", bible.musicRule));
    stack.appendChild(musicSec);

    container.appendChild(stack);
  }

  // ---------- Rendering: My Episodes ----------

  function renderEpisodes() {
    const container = document.getElementById("episodes-list-container");
    const countBadge = document.getElementById("home-episode-count");
    if (countBadge) {
      countBadge.textContent = String(state.episodes.length);
    }
    if (!container) return;

    container.innerHTML = "";

    if (!state.episodes.length) {
      const empty = createEl("div", "empty-card");
      const iconWrap = createEl("div", "empty-icon");
      iconWrap.setAttribute("aria-hidden", "true");
      iconWrap.innerHTML =
        '<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">' +
        '<rect x="10" y="16" width="44" height="34" rx="10" fill="#FFFFFF" stroke="#49A874" stroke-width="3.5"/>' +
        '<path d="M10 26H54" stroke="#9CE2B7" stroke-width="3.5"/>' +
        '<circle cx="32" cy="38" r="7" fill="#FFD166"/>' +
        "</svg>";

      empty.appendChild(iconWrap);
      empty.appendChild(createEl("h2", "empty-card__title", "No episodes yet."));
      empty.appendChild(
        createEl(
          "p",
          "empty-card__text",
          "Your episodes will stay saved here in your browser even after you close the app."
        )
      );
      container.appendChild(empty);
      return;
    }

    const list = createEl("ul", "episodes-list");
    state.episodes.forEach(function (ep, idx) {
      const li = createEl("li", "episode-card");
      const title =
        ep && typeof ep.title === "string" && ep.title.trim()
          ? ep.title.trim()
          : "Episode " + (idx + 1);
      li.appendChild(createEl("h2", "episode-card__title", title));

      const details = [];
      if (ep && ep.lesson) details.push("Lesson: " + ep.lesson);
      if (ep && ep.place) details.push("Place: " + ep.place);
      if (details.length) {
        li.appendChild(createEl("p", "episode-card__meta", details.join(" · ")));
      }
      list.appendChild(li);
    });
    container.appendChild(list);
  }

  // ---------- Backup Export & Import ----------

  function exportBackupJson() {
    const payload = {
      app: "Pebble Meadow Studio",
      backupVersion: 1,
      exportedAt: new Date().toISOString(),
      seriesBible: state.seriesBible,
      episodes: state.episodes
    };

    const jsonText = JSON.stringify(payload, null, 2);
    const blob = new Blob([jsonText], { type: "application/json" });
    const url = URL.createObjectURL(blob);

    const today = new Date().toISOString().slice(0, 10);
    const link = document.createElement("a");
    link.href = url;
    link.download = "pebble-meadow-backup-" + today + ".json";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    window.setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);

    showToast("Backup exported as JSON!");
  }

  function handleImportFile(file) {
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function () {
      try {
        const parsed = JSON.parse(String(reader.result || ""));
        let updatedBible = false;
        let updatedEpisodes = false;

        // Full backup file format: { seriesBible, episodes }
        if (parsed && typeof parsed === "object" && ("seriesBible" in parsed || "episodes" in parsed)) {
          if (parsed.seriesBible !== undefined) {
            if (!isValidSeriesBible(parsed.seriesBible)) {
              throw new Error("Series bible data is incomplete.");
            }
            state.seriesBible = parsed.seriesBible;
            safeWriteStorage(STORAGE_KEYS.SERIES_BIBLE, state.seriesBible);
            updatedBible = true;
          }

          if (parsed.episodes !== undefined) {
            if (!Array.isArray(parsed.episodes)) {
              throw new Error("Episodes list must be an array.");
            }
            state.episodes = parsed.episodes;
            safeWriteStorage(STORAGE_KEYS.EPISODES, state.episodes);
            updatedEpisodes = true;
          }
        } else if (isValidSeriesBible(parsed)) {
          // Also allow importing a standalone edited series-bible.json directly
          state.seriesBible = parsed;
          safeWriteStorage(STORAGE_KEYS.SERIES_BIBLE, state.seriesBible);
          updatedBible = true;
        } else {
          throw new Error("This file is not a Pebble Meadow backup.");
        }

        if (!updatedBible && !updatedEpisodes) {
          throw new Error("Nothing to import in this file.");
        }

        renderSeriesBible();
        renderEpisodes();
        showToast("Backup imported and saved!");
      } catch (err) {
        showToast("Import failed: " + (err && err.message ? err.message : "Invalid JSON file."), true);
      }
    };

    reader.onerror = function () {
      showToast("Could not read that file.", true);
    };

    reader.readAsText(file);
  }

  // ---------- Event Wiring ----------

  function bindEvents() {
    document.addEventListener("click", function (event) {
      const navTarget = event.target.closest("[data-nav]");
      if (navTarget) {
        showScreen(navTarget.getAttribute("data-nav"), true);
        return;
      }

      const actionTarget = event.target.closest("[data-action]");
      if (actionTarget) {
        const action = actionTarget.getAttribute("data-action");
        if (action === "export") {
          exportBackupJson();
        } else if (action === "import") {
          const input = document.getElementById("import-file-input");
          if (input) {
            input.value = "";
            input.click();
          }
        }
      }
    });

    const importInput = document.getElementById("import-file-input");
    if (importInput) {
      importInput.addEventListener("change", function (event) {
        const files = event.target.files;
        if (files && files[0]) {
          handleImportFile(files[0]);
        }
      });
    }

    window.addEventListener("hashchange", syncScreenFromHash);
  }

  // ---------- Startup ----------

  async function boot() {
    bindEvents();
    await initData();
    renderSeriesBible();
    renderEpisodes();
    syncScreenFromHash();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
