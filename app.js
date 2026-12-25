/* =========================================================
   Pebble Meadow Studio — App Logic (Part 1 + Part 2 + Part 3)
   100% browser-only, localStorage for stories/bible,
   IndexedDB for video clips, voices & music, JSON backup
   ========================================================= */

(function () {
  "use strict";

  const STORAGE_KEYS = {
    SERIES_BIBLE: "pms_series_bible_v1",
    EPISODES: "pms_episodes_v1"
  };

  const DEFAULT_BIBLE_URL = "./data/series-bible.json";

  // Fallback copy of the default series bible in case fetch() is unavailable.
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
    currentScreen: "home",
    activeEpisodeId: null,
    activeEpisodeMedia: { clips: {}, voices: {}, music: null, totalBytes: 0, count: 0 },
    mediaSummary: { totalBytes: 0, byEpisode: {} },
    storageEstimate: { usage: null, quota: null },
    quotaErrorMessage: "",
    currentPick: null,
    currentStoryPrompt: "",
    currentFixRequest: "",
    pendingMediaPick: null,
    pendingConfirm: null,
    recording: null,
    isRequestingMic: false,
    isSavingEpisode: false,
    isHandlingConfirm: false,
    includeClipSound: true,
    videoBuild: null,
    buildError: null,
    builtVideo: null,
    wakeLock: null
  };

  let toastTimer = null;
  let activeObjectUrls = [];
  let navSeq = 0;
  let episodeRenderSeq = 0;
  let recordingRequestSeq = 0;

  function clearBuiltVideo() {
    if (state.builtVideo && state.builtVideo.url) {
      try {
        URL.revokeObjectURL(state.builtVideo.url);
      } catch (_err) {
        // Ignore
      }
    }
    state.builtVideo = null;
  }

  async function acquireScreenWakeLock() {
    try {
      if (navigator.wakeLock && typeof navigator.wakeLock.request === "function") {
        if (state.wakeLock) return;
        const lock = await navigator.wakeLock.request("screen");
        state.wakeLock = lock;
        lock.addEventListener("release", function () {
          if (state.wakeLock === lock) {
            state.wakeLock = null;
          }
        });
      }
    } catch (_err) {
      // Wake Lock may be unavailable or denied; continue building cleanly
    }
  }

  async function releaseScreenWakeLock() {
    const lock = state.wakeLock;
    state.wakeLock = null;
    if (lock && typeof lock.release === "function") {
      try {
        await lock.release();
      } catch (_err) {
        // Ignore
      }
    }
  }

  function isSafeRelativeAssetUrl(url) {
    if (typeof url !== "string") return false;
    const trimmed = url.trim();
    if (!trimmed) return false;
    // Allow only local relative paths inside ./assets/ with no path traversal or protocols
    return /^\.\/assets\/[a-zA-Z0-9._-]+$/.test(trimmed);
  }

  // ---------- Object URL Hygiene ----------

  function createManagedObjectUrl(blob) {
    const url = URL.createObjectURL(blob);
    activeObjectUrls.push(url);
    return url;
  }

  function revokeAllObjectUrls() {
    activeObjectUrls.forEach(function (url) {
      try {
        URL.revokeObjectURL(url);
      } catch (_err) {
        // Ignore
      }
    });
    activeObjectUrls = [];
  }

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
    } catch (err) {
      if (window.PebbleMediaStore && window.PebbleMediaStore.isQuotaError(err)) {
        state.quotaErrorMessage =
          "Your phone is out of browser storage space! Please delete media from an older episode or free up space on your phone.";
        showToast("Phone storage is full!", true);
      }
      return false;
    }
  }

  function saveEpisodes() {
    return safeWriteStorage(STORAGE_KEYS.EPISODES, state.episodes);
  }

  function isValidSeriesBible(obj) {
    if (
      !obj ||
      typeof obj !== "object" ||
      typeof obj.world !== "string" ||
      !Array.isArray(obj.places) ||
      !Array.isArray(obj.mainCharacters) ||
      !Array.isArray(obj.supportingCharacters) ||
      !Array.isArray(obj.lessons) ||
      typeof obj.narrator !== "string" ||
      typeof obj.artRules !== "string" ||
      typeof obj.musicRule !== "string"
    ) {
      return false;
    }

    const placesOk = obj.places.every(function (p) {
      return p && typeof p === "object" && typeof p.name === "string" && p.name.trim().length > 0;
    });
    const mainOk = obj.mainCharacters.every(function (c) {
      return (
        c &&
        typeof c === "object" &&
        typeof c.name === "string" &&
        c.name.trim().length > 0 &&
        typeof c.fixedVisualDescription === "string"
      );
    });
    const suppOk = obj.supportingCharacters.every(function (c) {
      return c && typeof c === "object" && typeof c.name === "string" && c.name.trim().length > 0;
    });
    const lessonsOk = obj.lessons.every(function (l) {
      return typeof l === "string" && l.trim().length > 0;
    });

    return placesOk && mainOk && suppOk && lessonsOk;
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

  function normalizeStoredEpisodes(list) {
    if (!Array.isArray(list)) return [];
    const seenIds = {};
    return list
      .filter(function (ep) {
        return ep && typeof ep === "object" && !Array.isArray(ep);
      })
      .map(function (ep, idx) {
        const copy = Object.assign({}, ep);
        if (!copy.id || typeof copy.id !== "string" || seenIds[copy.id]) {
          copy.id = "ep-legacy-" + idx + "-" + Date.now() + "-" + Math.random().toString(36).slice(2, 5);
        }
        seenIds[copy.id] = true;
        if (!Array.isArray(copy.scenes)) {
          copy.scenes = [];
        } else {
          copy.scenes = copy.scenes
            .filter(function (scene) {
              return scene && typeof scene === "object";
            })
            .map(function (scene, sIdx) {
              return Object.assign(
                {
                  sceneNumber: sIdx + 1,
                  durationSeconds: 6,
                  narration: "",
                  flowPrompt: "",
                  clipDone: false
                },
                scene,
                { clipDone: Boolean(scene && scene.clipDone) }
              );
            });
        }
        if (!copy.totalSeconds && copy.scenes.length) {
          copy.totalSeconds = copy.scenes.reduce(function (sum, s) {
            return sum + (Number(s.durationSeconds) || 0);
          }, 0);
        }
        return copy;
      });
  }

  async function refreshMediaSummary() {
    const store = window.PebbleMediaStore;
    if (!store) return;
    try {
      const results = await Promise.all([
        store.getAllMediaSummary(),
        store.getStorageEstimate()
      ]);
      state.mediaSummary = results[0] || { totalBytes: 0, byEpisode: {} };
      state.storageEstimate = results[1] || { usage: null, quota: null };
    } catch (_err) {
      // Keep previous summary if IndexedDB is temporarily unavailable
    }
  }

  async function refreshActiveEpisodeMedia(episodeId) {
    const store = window.PebbleMediaStore;
    if (!store || !episodeId) {
      state.activeEpisodeMedia = { clips: {}, voices: {}, music: null, totalBytes: 0, count: 0 };
      return;
    }
    try {
      const results = await Promise.all([
        store.getEpisodeMediaMap(episodeId),
        store.getAllMediaSummary(),
        store.getStorageEstimate()
      ]);
      state.activeEpisodeMedia = results[0];
      state.mediaSummary = results[1];
      state.storageEstimate = results[2];
    } catch (_err) {
      state.activeEpisodeMedia = { clips: {}, voices: {}, music: null, totalBytes: 0, count: 0 };
    }
  }

  async function initData() {
    const savedEpisodes = safeReadStorage(STORAGE_KEYS.EPISODES);
    if (Array.isArray(savedEpisodes)) {
      state.episodes = normalizeStoredEpisodes(savedEpisodes);
    } else {
      state.episodes = [];
      saveEpisodes();
    }

    const savedBible = safeReadStorage(STORAGE_KEYS.SERIES_BIBLE);
    if (isValidSeriesBible(savedBible)) {
      state.seriesBible = savedBible;
    } else {
      state.seriesBible = await loadDefaultSeriesBible();
      safeWriteStorage(STORAGE_KEYS.SERIES_BIBLE, state.seriesBible);
    }

    await refreshMediaSummary();
  }

  // ---------- Toast & Clipboard ----------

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
    }, 3400);
  }

  async function copyTextToClipboard(text, successMessage) {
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
      showToast(successMessage || "Copied!");
    } catch (_err) {
      showToast("Could not copy automatically.", true);
    }
  }

  function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (typeof text === "string") el.textContent = text;
    return el;
  }

  function getEpisodeById(id) {
    return state.episodes.find(function (ep) {
      return ep.id === id;
    });
  }

  function getEpisodeMediaProgress(ep, mediaMap) {
    const total = Array.isArray(ep && ep.scenes) ? ep.scenes.length : 0;
    let clipsCount = 0;
    let voicesCount = 0;

    for (let i = 0; i < total; i++) {
      if (mediaMap && mediaMap.clips && mediaMap.clips[i]) clipsCount++;
      if (mediaMap && mediaMap.voices && mediaMap.voices[i]) voicesCount++;
    }

    const ready = total > 0 && clipsCount === total && voicesCount === total;
    return {
      total: total,
      clipsCount: clipsCount,
      voicesCount: voicesCount,
      ready: ready,
      label: "Clips " + clipsCount + "/" + total + ", voices " + voicesCount + "/" + total
    };
  }

  // ---------- Navigation ----------

  const SCREEN_MAP = {
    home: "screen-home",
    bible: "screen-bible",
    episodes: "screen-episodes",
    "new-episode": "screen-new-episode",
    episode: "screen-episode"
  };

  async function showScreen(screenName, updateHash, episodeId) {
    const myNavToken = ++navSeq;
    const targetName = SCREEN_MAP[screenName] ? screenName : "home";

    // Always close any open confirmation modal when navigating (e.g. phone Back button)
    closeConfirmModal();

    // Stop any active or pending mic recording or video build when leaving the Episode screen
    if (targetName !== "episode") {
      recordingRequestSeq++;
      state.isRequestingMic = false;
      if (state.recording) {
        cancelVoiceRecording(true);
      }
      if (state.videoBuild) {
        cancelVideoBuild(true);
      }
      clearBuiltVideo();
      state.buildError = null;
      revokeAllObjectUrls();
    } else if (episodeId && state.activeEpisodeId && state.activeEpisodeId !== episodeId) {
      recordingRequestSeq++;
      state.isRequestingMic = false;
      if (state.recording) {
        cancelVoiceRecording(true);
      }
      if (state.videoBuild) {
        cancelVideoBuild(true);
      }
      clearBuiltVideo();
      state.buildError = null;
    }

    state.currentScreen = targetName;

    if (targetName === "new-episode") {
      prepareNewEpisodeScreen();
    } else if (targetName === "episodes") {
      await refreshMediaSummary();
      if (myNavToken !== navSeq) return;
      renderEpisodes();
    } else if (targetName === "episode") {
      if (episodeId) {
        state.activeEpisodeId = episodeId;
      }
      const ep = getEpisodeById(state.activeEpisodeId);
      if (!ep) {
        showScreen("episodes", updateHash);
        return;
      }
      state.quotaErrorMessage = "";
      await refreshActiveEpisodeMedia(ep.id);
      if (myNavToken !== navSeq) return;
      const stillExists = getEpisodeById(ep.id);
      if (!stillExists) {
        showScreen("episodes", updateHash);
        return;
      }
      renderEpisodeDetail(stillExists);
    }

    if (myNavToken !== navSeq) return;

    Object.keys(SCREEN_MAP).forEach(function (name) {
      const el = document.getElementById(SCREEN_MAP[name]);
      if (!el) return;
      const isTarget = name === targetName;
      el.hidden = !isTarget;
      el.classList.toggle("is-active", isTarget);
    });

    if (updateHash !== false) {
      let nextHash = "";
      if (targetName === "episode" && state.activeEpisodeId) {
        nextHash = "#episode/" + encodeURIComponent(state.activeEpisodeId);
      } else if (targetName !== "home") {
        nextHash = "#" + targetName;
      }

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
    const rawHash = window.location.hash.replace(/^#/, "");
    if (rawHash.startsWith("episode/")) {
      let epId = "";
      try {
        epId = decodeURIComponent(rawHash.slice("episode/".length));
      } catch (_err) {
        epId = "";
      }
      if (epId && getEpisodeById(epId)) {
        if (state.currentScreen === "episode" && state.activeEpisodeId === epId) {
          closeConfirmModal();
          return;
        }
        showScreen("episode", false, epId);
        return;
      }
      showScreen("episodes", false);
      return;
    }
    const target = SCREEN_MAP[rawHash] ? rawHash : "home";
    if (state.currentScreen === target) {
      closeConfirmModal();
      return;
    }
    showScreen(target, false);
  }

  // ---------- Rendering: Series Bible (Part 1) ----------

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

      if (isSafeRelativeAssetUrl(char.image)) {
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
        copyTextToClipboard(desc, "Copied " + char.name + "'s fixed description!");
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
    lessonsSec.appendChild(createEl("p", "lessons-note", "Used in rotation across episodes:"));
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
    const storageSub = document.getElementById("episodes-storage-subtitle");
    const store = window.PebbleMediaStore;

    if (countBadge) {
      countBadge.textContent = String(state.episodes.length);
    }
    if (storageSub && store) {
      const totalBytes = (state.mediaSummary && state.mediaSummary.totalBytes) || 0;
      storageSub.textContent =
        totalBytes > 0
          ? "Saved on browser · Media: " + store.formatBytes(totalBytes)
          : "Saved on this browser";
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
    const ordered = state.episodes.slice().reverse();

    ordered.forEach(function (ep, idx) {
      const li = createEl("li", "episode-card");
      const title =
        ep && typeof ep.title === "string" && ep.title.trim()
          ? ep.title.trim()
          : "Episode " + (state.episodes.length - idx);

      li.appendChild(createEl("h2", "episode-card__title", title));

      const pills = createEl("div", "pill-row");
      if (ep.lesson) {
        pills.appendChild(createEl("span", "meta-pill meta-pill--apricot", ep.lesson));
      }
      if (ep.place) {
        pills.appendChild(createEl("span", "meta-pill meta-pill--sky", ep.place));
      }
      if (ep.totalSeconds) {
        pills.appendChild(createEl("span", "meta-pill meta-pill--butter", ep.totalSeconds + "s"));
      }

      const epMedia =
        state.mediaSummary && state.mediaSummary.byEpisode && state.mediaSummary.byEpisode[ep.id];
      const totalScenes = Array.isArray(ep.scenes) ? ep.scenes.length : 0;
      const clipCount = epMedia ? Object.keys(epMedia.clipScenes || {}).length : 0;
      const voiceCount = epMedia ? Object.keys(epMedia.voiceScenes || {}).length : 0;

      if (totalScenes > 0) {
        pills.appendChild(
          createEl(
            "span",
            "meta-pill meta-pill--mint",
            "Clips " + clipCount + "/" + totalScenes + ", voices " + voiceCount + "/" + totalScenes
          )
        );
        if (clipCount === totalScenes && voiceCount === totalScenes) {
          pills.appendChild(createEl("span", "meta-pill meta-pill--ok", "Ready to build video"));
        }
      }
      if (epMedia && epMedia.totalBytes > 0 && store) {
        pills.appendChild(
          createEl("span", "meta-pill meta-pill--neutral", store.formatBytes(epMedia.totalBytes))
        );
      }

      li.appendChild(pills);

      if (ep.summary) {
        li.appendChild(createEl("p", "episode-card__summary", ep.summary));
      }

      const actions = createEl("div", "episode-card__actions");
      const openBtn = createEl("button", "soft-btn soft-btn--sky", "Open episode");
      openBtn.type = "button";
      openBtn.addEventListener("click", function () {
        showScreen("episode", true, ep.id);
      });

      const deleteBtn = createEl("button", "soft-btn soft-btn--berry episode-card__delete-btn", "Delete");
      deleteBtn.type = "button";
      deleteBtn.addEventListener("click", function () {
        openDeleteEpisodeModal(ep.id);
      });

      actions.appendChild(openBtn);
      actions.appendChild(deleteBtn);
      li.appendChild(actions);

      list.appendChild(li);
    });

    container.appendChild(list);
  }

  // ---------- Part 2: New Episode Screen (Step 1 & Step 2) ----------

  function formatUsageLabel(count) {
    if (count === 0) return "Not used yet";
    return count === 1 ? "Used 1 time (least used)" : "Used " + count + " times (least used)";
  }

  function prepareNewEpisodeScreen() {
    const builder = window.PebbleEpisodeBuilder;
    if (!builder || !state.seriesBible) return;

    const pick = builder.pickNextLessonAndPlace(state.seriesBible, state.episodes);
    state.currentPick = pick;
    state.currentStoryPrompt = builder.buildStoryPrompt(state.seriesBible, state.episodes, pick);

    const picksEl = document.getElementById("new-episode-picks");
    if (picksEl) {
      picksEl.innerHTML = "";

      const lessonBox = createEl("div", "pick-box");
      lessonBox.appendChild(createEl("span", "pick-box__label", "Chosen lesson"));
      lessonBox.appendChild(createEl("span", "pick-box__value", pick.lesson));
      lessonBox.appendChild(createEl("span", "pick-box__sub", formatUsageLabel(pick.lessonUsedCount)));

      const placeBox = createEl("div", "pick-box");
      placeBox.appendChild(createEl("span", "pick-box__label", "Chosen place"));
      placeBox.appendChild(createEl("span", "pick-box__value", pick.place.name));
      placeBox.appendChild(createEl("span", "pick-box__sub", formatUsageLabel(pick.placeUsedCount)));

      picksEl.appendChild(lessonBox);
      picksEl.appendChild(placeBox);
    }

    const previewEl = document.getElementById("story-prompt-preview");
    if (previewEl) {
      previewEl.textContent = state.currentStoryPrompt;
    }

    hideValidationErrors();
  }

  function hideValidationErrors() {
    const box = document.getElementById("validation-error-box");
    const list = document.getElementById("validation-error-list");
    if (box) box.hidden = true;
    if (list) list.innerHTML = "";
    state.currentFixRequest = "";
  }

  function showValidationErrors(errors, fixRequest) {
    const box = document.getElementById("validation-error-box");
    const list = document.getElementById("validation-error-list");
    if (!box || !list) return;

    list.innerHTML = "";
    errors.forEach(function (msg) {
      list.appendChild(createEl("li", "", msg));
    });
    state.currentFixRequest = fixRequest || "";
    box.hidden = false;
    box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function handleCheckAndSaveAnswer() {
    if (state.isSavingEpisode) return;
    const builder = window.PebbleEpisodeBuilder;
    const input = document.getElementById("gemini-answer-input");
    if (!builder || !input) return;

    if (!state.currentPick && state.seriesBible) {
      state.currentPick = builder.pickNextLessonAndPlace(state.seriesBible, state.episodes);
    }

    const result = builder.validateEpisodeAnswer(input.value, state.currentPick);
    if (!result.ok) {
      showValidationErrors(result.errors, result.fixRequest);
      showToast("Please check the highlighted issues.", true);
      return;
    }

    state.isSavingEpisode = true;
    try {
      hideValidationErrors();
      state.episodes.push(result.episode);
      const saved = saveEpisodes();
      if (!saved) {
        state.episodes.pop();
        return;
      }
      renderEpisodes();

      input.value = "";
      showToast("Episode saved!");
      showScreen("episode", true, result.episode.id);
    } finally {
      window.setTimeout(function () {
        state.isSavingEpisode = false;
      }, 350);
    }
  }

  // ---------- Part 3: Media Actions (Clips, Voices, Recording, Music) ----------

  async function rerenderActiveEpisodeKeepingScroll(expectedEpisodeId) {
    const myRenderToken = ++episodeRenderSeq;
    const targetId = expectedEpisodeId || state.activeEpisodeId;
    if (state.builtVideo && state.builtVideo.episodeId === targetId) {
      clearBuiltVideo();
    }
    if (state.buildError && state.buildError.episodeId === targetId) {
      state.buildError = null;
    }
    if (state.currentScreen !== "episode" || !targetId || state.activeEpisodeId !== targetId) {
      await refreshMediaSummary();
      renderEpisodes();
      return;
    }

    const ep = getEpisodeById(targetId);
    if (!ep) return;
    const scrollY = window.scrollY;
    await refreshActiveEpisodeMedia(ep.id);

    if (
      myRenderToken !== episodeRenderSeq ||
      state.currentScreen !== "episode" ||
      state.activeEpisodeId !== ep.id
    ) {
      return;
    }

    const stillExists = getEpisodeById(ep.id);
    if (!stillExists) return;
    renderEpisodeDetail(stillExists);
    renderEpisodes();
    window.scrollTo(0, scrollY);
  }

  function handleStorageError(err, fallbackMsg) {
    const store = window.PebbleMediaStore;
    if ((err && err.isQuotaError) || (store && store.isQuotaError(err))) {
      state.quotaErrorMessage =
        "Your phone is out of browser storage space! Please delete media from an older episode or free up space on your phone, then try again.";
      showToast("Phone is out of storage space!", true);
      if (state.currentScreen === "episode") {
        const ep = getEpisodeById(state.activeEpisodeId);
        if (ep) {
          renderEpisodeDetail(ep);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      }
      return;
    }
    showToast((err && err.message) || fallbackMsg || "Could not save media.", true);
  }

  function triggerClipPick(episodeId, sceneIndex) {
    state.pendingMediaPick = { kind: "clip", episodeId: episodeId, sceneIndex: sceneIndex };
    const input = document.getElementById("clip-file-input");
    if (input) {
      input.value = "";
      input.click();
    }
  }

  async function handleClipFileSelected(file) {
    const pick = state.pendingMediaPick;
    state.pendingMediaPick = null;
    const store = window.PebbleMediaStore;
    if (!file || !pick || pick.kind !== "clip" || !store) return;

    const ep = getEpisodeById(pick.episodeId);
    if (!ep || !ep.scenes[pick.sceneIndex]) return;

    try {
      const meta = await store.inspectVideoFile(file);
      // Re-check episode still exists after async metadata load so deleted episodes get zero orphan blobs
      const liveEp = getEpisodeById(pick.episodeId);
      if (!liveEp || !liveEp.scenes[pick.sceneIndex]) return;

      const record = {
        key: store.makeClipKey(liveEp.id, pick.sceneIndex),
        episodeId: liveEp.id,
        kind: "clip",
        sceneIndex: pick.sceneIndex,
        blob: file,
        fileName: file.name || "clip.mp4",
        mimeType: file.type || "video/mp4",
        size: file.size || 0,
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        isVertical916: meta.isVertical916,
        updatedAt: new Date().toISOString()
      };

      await store.saveMediaRecord(record);
      state.quotaErrorMessage = "";

      // Automatically tick "Clip done" when a clip is added
      liveEp.scenes[pick.sceneIndex].clipDone = true;
      saveEpisodes();

      await rerenderActiveEpisodeKeepingScroll(liveEp.id);
      if (state.currentScreen === "episode" && state.activeEpisodeId === liveEp.id) {
        showToast("Scene " + (pick.sceneIndex + 1) + " clip saved!");
      }
    } catch (err) {
      handleStorageError(err, "Could not add that video clip.");
    }
  }

  async function removeSceneClip(episodeId, sceneIndex) {
    const store = window.PebbleMediaStore;
    const ep = getEpisodeById(episodeId);
    if (!store || !ep || !ep.scenes[sceneIndex]) return;

    try {
      await store.deleteMediaByKey(store.makeClipKey(ep.id, sceneIndex));
      ep.scenes[sceneIndex].clipDone = false;
      saveEpisodes();
      await rerenderActiveEpisodeKeepingScroll(ep.id);
      showToast("Scene " + (sceneIndex + 1) + " clip removed.");
    } catch (_err) {
      showToast("Could not remove clip.", true);
    }
  }

  function triggerVoicePick(episodeId, sceneIndex) {
    state.pendingMediaPick = { kind: "voice", episodeId: episodeId, sceneIndex: sceneIndex };
    const input = document.getElementById("voice-file-input");
    if (input) {
      input.value = "";
      input.click();
    }
  }

  async function handleVoiceFileSelected(file) {
    const pick = state.pendingMediaPick;
    state.pendingMediaPick = null;
    const store = window.PebbleMediaStore;
    if (!file || !pick || pick.kind !== "voice" || !store) return;

    const ep = getEpisodeById(pick.episodeId);
    if (!ep || !ep.scenes[pick.sceneIndex]) return;

    try {
      const meta = await store.inspectAudioBlob(file);
      const liveEp = getEpisodeById(pick.episodeId);
      if (!liveEp || !liveEp.scenes[pick.sceneIndex]) return;

      const record = {
        key: store.makeVoiceKey(liveEp.id, pick.sceneIndex),
        episodeId: liveEp.id,
        kind: "voice",
        sceneIndex: pick.sceneIndex,
        blob: file,
        fileName: file.name || "voice.mp3",
        mimeType: file.type || "audio/mpeg",
        size: file.size || 0,
        duration: meta.duration,
        source: "file",
        updatedAt: new Date().toISOString()
      };

      await store.saveMediaRecord(record);
      state.quotaErrorMessage = "";
      await rerenderActiveEpisodeKeepingScroll(liveEp.id);
      if (state.currentScreen === "episode" && state.activeEpisodeId === liveEp.id) {
        showToast("Scene " + (pick.sceneIndex + 1) + " voice saved!");
      }
    } catch (err) {
      handleStorageError(err, "Could not add that voice file.");
    }
  }

  async function removeSceneVoice(episodeId, sceneIndex) {
    const store = window.PebbleMediaStore;
    const ep = getEpisodeById(episodeId);
    if (!store || !ep || !ep.scenes[sceneIndex]) return;

    try {
      await store.deleteMediaByKey(store.makeVoiceKey(ep.id, sceneIndex));
      await rerenderActiveEpisodeKeepingScroll(ep.id);
      showToast("Scene " + (sceneIndex + 1) + " voice removed.");
    } catch (_err) {
      showToast("Could not remove voice.", true);
    }
  }

  // ---------- Microphone Voice Recording ----------

  function pickRecorderMimeType() {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
      return "";
    }
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4",
      "audio/ogg;codecs=opus"
    ];
    for (let i = 0; i < candidates.length; i++) {
      if (MediaRecorder.isTypeSupported(candidates[i])) {
        return candidates[i];
      }
    }
    return "";
  }

  function formatTimerSeconds(sec) {
    const whole = Math.max(0, Math.floor(sec));
    const mins = Math.floor(whole / 60);
    const rem = whole % 60;
    return mins + ":" + (rem < 10 ? "0" + rem : String(rem));
  }

  function stopStreamTracks(stream) {
    if (!stream || typeof stream.getTracks !== "function") return;
    stream.getTracks().forEach(function (track) {
      try {
        track.stop();
      } catch (_err) {
        // Ignore
      }
    });
  }

  async function startVoiceRecording(episodeId, sceneIndex) {
    if (state.isRequestingMic) return;
    if (state.recording) {
      cancelVoiceRecording(true);
    }

    if (
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function" ||
      typeof MediaRecorder === "undefined"
    ) {
      showToast("Microphone recording is not available in this browser.", true);
      return;
    }

    const myReqSeq = ++recordingRequestSeq;
    state.isRequestingMic = true;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      state.isRequestingMic = false;

      // If user navigated away or triggered a newer recording while permission prompt was open, release mic immediately
      if (
        myReqSeq !== recordingRequestSeq ||
        state.currentScreen !== "episode" ||
        state.activeEpisodeId !== episodeId ||
        !getEpisodeById(episodeId)
      ) {
        stopStreamTracks(stream);
        return;
      }

      const mimeType = pickRecorderMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType: mimeType }) : new MediaRecorder(stream);

      const recState = {
        episodeId: episodeId,
        sceneIndex: sceneIndex,
        mediaRecorder: recorder,
        stream: stream,
        chunks: [],
        startedAt: performance.now(),
        timerId: null,
        cancelled: false
      };

      recorder.ondataavailable = function (event) {
        if (event.data && event.data.size > 0) {
          recState.chunks.push(event.data);
        }
      };

      recorder.onerror = function () {
        if (recState.timerId) {
          window.clearInterval(recState.timerId);
          recState.timerId = null;
        }
        stopStreamTracks(recState.stream);
        if (state.recording === recState) {
          state.recording = null;
        }
        showToast("Recording stopped due to a microphone error.", true);
        rerenderActiveEpisodeKeepingScroll(recState.episodeId);
      };

      recorder.onstop = async function () {
        if (recState.timerId) {
          window.clearInterval(recState.timerId);
          recState.timerId = null;
        }
        stopStreamTracks(recState.stream);

        const wasCancelled = recState.cancelled;
        const elapsedSec = Math.max(0.1, (performance.now() - recState.startedAt) / 1000);
        if (state.recording === recState) {
          state.recording = null;
        }

        if (wasCancelled) {
          // Only re-render if still viewing the same episode and no new recording replaced this one
          if (
            state.currentScreen === "episode" &&
            state.activeEpisodeId === recState.episodeId &&
            !state.recording
          ) {
            await rerenderActiveEpisodeKeepingScroll(recState.episodeId);
          }
          return;
        }

        const blobType = recorder.mimeType || mimeType || "audio/webm";
        const audioBlob = new Blob(recState.chunks, { type: blobType });
        const store = window.PebbleMediaStore;
        if (!store) return;

        if (!audioBlob || audioBlob.size === 0) {
          showToast("Recording was too short. Please try again.", true);
          await rerenderActiveEpisodeKeepingScroll(recState.episodeId);
          return;
        }

        try {
          const meta = await store.inspectAudioBlob(audioBlob, elapsedSec);
          const liveEp = getEpisodeById(recState.episodeId);
          if (!liveEp || !liveEp.scenes[recState.sceneIndex]) return;

          const finalDuration = meta.duration > 0 ? meta.duration : elapsedSec;
          const record = {
            key: store.makeVoiceKey(liveEp.id, recState.sceneIndex),
            episodeId: liveEp.id,
            kind: "voice",
            sceneIndex: recState.sceneIndex,
            blob: audioBlob,
            fileName: "Scene " + (recState.sceneIndex + 1) + " recording",
            mimeType: blobType,
            size: audioBlob.size || 0,
            duration: finalDuration,
            source: "mic",
            updatedAt: new Date().toISOString()
          };

          await store.saveMediaRecord(record);
          state.quotaErrorMessage = "";
          await rerenderActiveEpisodeKeepingScroll(liveEp.id);
          if (state.currentScreen === "episode" && state.activeEpisodeId === liveEp.id) {
            showToast("Scene " + (recState.sceneIndex + 1) + " voice recorded!");
          }
        } catch (err) {
          handleStorageError(err, "Could not save voice recording.");
        }
      };

      state.recording = recState;
      recorder.start();

      const ep = getEpisodeById(episodeId);
      if (ep) {
        const scrollY = window.scrollY;
        renderEpisodeDetail(ep);
        window.scrollTo(0, scrollY);
      }

      recState.timerId = window.setInterval(function () {
        const timerEl = document.getElementById("recorder-timer-" + sceneIndex);
        if (timerEl) {
          const sec = (performance.now() - recState.startedAt) / 1000;
          timerEl.textContent = "Recording... " + formatTimerSeconds(sec);
        }
      }, 250);
    } catch (err) {
      state.isRequestingMic = false;
      const msg =
        err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")
          ? "Microphone permission was blocked. Allow mic access in Chrome to record."
          : "Could not start microphone recording.";
      showToast(msg, true);
    }
  }

  function stopAndSaveVoiceRecording() {
    if (!state.recording) return;
    state.recording.cancelled = false;
    if (state.recording.mediaRecorder.state !== "inactive") {
      state.recording.mediaRecorder.stop();
    }
  }

  function cancelVoiceRecording(silent) {
    if (!state.recording) return;
    const rec = state.recording;
    rec.cancelled = true;
    if (rec.timerId) {
      window.clearInterval(rec.timerId);
      rec.timerId = null;
    }
    if (rec.mediaRecorder.state !== "inactive") {
      rec.mediaRecorder.stop();
    } else {
      stopStreamTracks(rec.stream);
      state.recording = null;
    }
    if (!silent) {
      showToast("Recording cancelled.");
    }
  }

  // ---------- Episode Music ----------

  function triggerMusicPick(episodeId) {
    state.pendingMediaPick = { kind: "music", episodeId: episodeId, sceneIndex: null };
    const input = document.getElementById("music-file-input");
    if (input) {
      input.value = "";
      input.click();
    }
  }

  async function handleMusicFileSelected(file) {
    const pick = state.pendingMediaPick;
    state.pendingMediaPick = null;
    const store = window.PebbleMediaStore;
    if (!file || !pick || pick.kind !== "music" || !store) return;

    const ep = getEpisodeById(pick.episodeId);
    if (!ep) return;

    try {
      const meta = await store.inspectAudioBlob(file);
      const liveEp = getEpisodeById(pick.episodeId);
      if (!liveEp) return;

      const record = {
        key: store.makeMusicKey(liveEp.id),
        episodeId: liveEp.id,
        kind: "music",
        sceneIndex: null,
        blob: file,
        fileName: file.name || "music.mp3",
        mimeType: file.type || "audio/mpeg",
        size: file.size || 0,
        duration: meta.duration,
        updatedAt: new Date().toISOString()
      };

      await store.saveMediaRecord(record);
      state.quotaErrorMessage = "";
      await rerenderActiveEpisodeKeepingScroll(liveEp.id);
      if (state.currentScreen === "episode" && state.activeEpisodeId === liveEp.id) {
        showToast("Music file added!");
      }
    } catch (err) {
      handleStorageError(err, "Could not add that music file.");
    }
  }

  async function removeEpisodeMusic(episodeId) {
    const store = window.PebbleMediaStore;
    if (!store) return;
    try {
      await store.deleteMediaByKey(store.makeMusicKey(episodeId));
      await rerenderActiveEpisodeKeepingScroll(episodeId);
      showToast("Music removed.");
    } catch (_err) {
      showToast("Could not remove music.", true);
    }
  }

  // ---------- Part 4: Build Video (WebCodecs MP4 + Wake Lock) ----------

  function cancelVideoBuild(silent) {
    if (!state.videoBuild) return;
    const active = state.videoBuild;
    state.videoBuild = null;
    try {
      active.abortController.abort();
    } catch (_err) {
      // Ignore
    }
    releaseScreenWakeLock();
    if (!silent) {
      showToast("Video build cancelled.");
      if (state.currentScreen === "episode" && state.activeEpisodeId === active.episodeId) {
        const ep = getEpisodeById(active.episodeId);
        if (ep) renderEpisodeDetail(ep);
      }
    }
  }

  function downloadBuiltVideo(ep) {
    const built = state.builtVideo;
    const vb = window.PebbleVideoBuilder;
    if (!built || !built.blob || built.episodeId !== ep.id) return;

    const filename = vb ? vb.makeSafeDownloadFilename(ep.title) : "pebble-meadow-episode.mp4";
    const link = document.createElement("a");
    link.href = built.url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast("Downloading " + filename + "!");
  }

  async function startBuildVideo(ep) {
    const vb = window.PebbleVideoBuilder;
    const store = window.PebbleMediaStore;
    if (!ep || !vb || !store) return;
    if (state.videoBuild) return;

    // Stop any active mic recording before building
    if (state.recording) {
      cancelVoiceRecording(true);
    }

    state.buildError = null;
    clearBuiltVideo();

    const controller = new AbortController();
    const buildSession = {
      episodeId: ep.id,
      abortController: controller,
      percent: 0,
      status: "Checking device support..."
    };
    state.videoBuild = buildSession;

    // Release preview video Object URLs to free mobile RAM while rendering
    renderEpisodeDetail(ep);
    await acquireScreenWakeLock();

    try {
      const result = await vb.buildEpisodeMp4({
        episode: ep,
        mediaMap: state.activeEpisodeMedia,
        store: store,
        includeClipSound: state.includeClipSound,
        signal: controller.signal,
        onProgress: function (pct, statusText) {
          if (state.videoBuild !== buildSession) return;
          buildSession.percent = Math.max(0, Math.min(100, Math.round(pct || 0)));
          buildSession.status = statusText || "Building video...";

          const fillEl = document.getElementById("build-progress-fill");
          const pctEl = document.getElementById("build-progress-pct");
          const statusEl = document.getElementById("build-progress-status");
          if (fillEl) fillEl.style.width = buildSession.percent + "%";
          if (pctEl) pctEl.textContent = buildSession.percent + "%";
          if (statusEl) statusEl.textContent = buildSession.status;
        }
      });

      if (state.videoBuild !== buildSession) return;
      state.videoBuild = null;

      const builtUrl = URL.createObjectURL(result.blob);
      state.builtVideo = {
        episodeId: ep.id,
        blob: result.blob,
        url: builtUrl,
        size: result.size,
        duration: result.duration,
        width: result.width,
        height: result.height,
        fps: result.fps
      };

      if (state.currentScreen === "episode" && state.activeEpisodeId === ep.id) {
        renderEpisodeDetail(ep);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
      showToast("MP4 video ready (" + store.formatBytes(result.size) + ")!");
    } catch (err) {
      if (state.videoBuild === buildSession) {
        state.videoBuild = null;
      }

      if (err && err.isCancelled) {
        if (state.currentScreen === "episode" && state.activeEpisodeId === ep.id) {
          renderEpisodeDetail(ep);
        }
        return;
      }

      let errorTitle = "Could not build video";
      if (err && err.overLimit) {
        errorTitle = "Video is over 60 seconds";
      } else if (err && err.isUnsupportedCodec) {
        errorTitle = "Phone browser cannot encode MP4 here";
      }

      state.buildError = {
        episodeId: ep.id,
        title: errorTitle,
        message: (err && err.message) || "Something went wrong while building the video.",
        suggestions: (err && Array.isArray(err.suggestions) && err.suggestions) || [],
        fallback: (err && err.fallback) || ""
      };

      if (state.currentScreen === "episode" && state.activeEpisodeId === ep.id) {
        renderEpisodeDetail(ep);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
      showToast(errorTitle, true);
    } finally {
      await releaseScreenWakeLock();
    }
  }

  // ---------- Episode Detail Screen (Part 2 + Part 3 + Part 4) ----------

  function updateEpisodeHeaderMeta(ep) {
    const titleEl = document.getElementById("episode-screen-title");
    const metaEl = document.getElementById("episode-screen-meta");
    const progress = getEpisodeMediaProgress(ep, state.activeEpisodeMedia);

    if (titleEl) {
      titleEl.textContent = ep.title || "Episode";
    }
    if (metaEl) {
      metaEl.textContent = progress.label;
    }
  }

  function renderEpisodeDetail(ep) {
    const container = document.getElementById("episode-detail-content");
    const builder = window.PebbleEpisodeBuilder;
    const store = window.PebbleMediaStore;
    const vb = window.PebbleVideoBuilder;
    if (!container || !ep) return;

    revokeAllObjectUrls();
    updateEpisodeHeaderMeta(ep);
    container.innerHTML = "";

    const media = state.activeEpisodeMedia || { clips: {}, voices: {}, music: null, totalBytes: 0, count: 0 };
    const progress = getEpisodeMediaProgress(ep, media);
    const isBuildingThis = Boolean(state.videoBuild && state.videoBuild.episodeId === ep.id);
    const activeBuildError =
      state.buildError && state.buildError.episodeId === ep.id ? state.buildError : null;
    const activeBuiltVideo =
      state.builtVideo && state.builtVideo.episodeId === ep.id ? state.builtVideo : null;

    const stack = createEl("div", "episode-stack");

    // 0. Out-of-space warning banner (shown if storage quota exceeded)
    if (state.quotaErrorMessage) {
      const alertBox = createEl("section", "quota-alert");
      alertBox.setAttribute("role", "alert");
      alertBox.appendChild(createEl("h2", "quota-alert__title", "Phone storage is full"));
      alertBox.appendChild(createEl("p", "quota-alert__text", state.quotaErrorMessage));
      const dismissBtn = createEl("button", "soft-btn soft-btn--import", "Dismiss");
      dismissBtn.type = "button";
      dismissBtn.addEventListener("click", function () {
        state.quotaErrorMessage = "";
        renderEpisodeDetail(ep);
      });
      alertBox.appendChild(dismissBtn);
      stack.appendChild(alertBox);
    }

    // 1. Top Progress, Ready Banner & Build Video Panel
    const progressCard = createEl("section", "progress-bar-card");
    progressCard.id = "episode-progress-card";
    progressCard.appendChild(createEl("p", "progress-bar-card__text", progress.label));

    if (progress.ready) {
      const readyBanner = createEl("div", "ready-banner");
      readyBanner.id = "ready-to-build-banner";
      readyBanner.appendChild(createEl("p", "ready-banner__title", "Ready to build video"));
      readyBanner.appendChild(
        createEl(
          "p",
          "ready-banner__sub",
          "Every scene has a clip and a voice. Builds a 1080×1920 30 fps MP4 with captions and end card."
        )
      );
      progressCard.appendChild(readyBanner);

      // Build controls (Clip sound switch + Build video button OR live progress bar + Cancel)
      if (isBuildingThis) {
        const progBox = createEl("div", "build-progress-box");
        progBox.id = "build-progress-box";

        const topRow = createEl("div", "build-progress-top");
        const statusEl = createEl("span", "", state.videoBuild.status || "Building video...");
        statusEl.id = "build-progress-status";
        const pctEl = createEl("span", "", (state.videoBuild.percent || 0) + "%");
        pctEl.id = "build-progress-pct";
        topRow.appendChild(statusEl);
        topRow.appendChild(pctEl);
        progBox.appendChild(topRow);

        const track = createEl("div", "build-progress-track");
        const fill = createEl("div", "build-progress-fill");
        fill.id = "build-progress-fill";
        fill.style.width = (state.videoBuild.percent || 0) + "%";
        track.appendChild(fill);
        progBox.appendChild(track);

        progBox.appendChild(
          createEl(
            "p",
            "build-progress-note",
            "Processing one scene at a time and keeping your screen awake..."
          )
        );

        const cancelBuildBtn = createEl("button", "primary-action-btn primary-action-btn--berry", "Cancel");
        cancelBuildBtn.type = "button";
        cancelBuildBtn.id = "btn-cancel-build";
        cancelBuildBtn.addEventListener("click", function () {
          cancelVideoBuild(false);
        });
        progBox.appendChild(cancelBuildBtn);
        progressCard.appendChild(progBox);
      } else {
        const buildPanel = createEl("div", "build-panel");
        buildPanel.id = "build-video-panel";

        // Clip sound off switch (very low when ON, muted when OFF)
        const clipSoundSwitch = createEl("button", "switch-btn");
        clipSoundSwitch.type = "button";
        clipSoundSwitch.id = "btn-toggle-clip-sound";
        clipSoundSwitch.setAttribute("role", "switch");
        clipSoundSwitch.setAttribute("aria-checked", state.includeClipSound ? "true" : "false");
        clipSoundSwitch.appendChild(
          createEl(
            "span",
            "",
            state.includeClipSound ? "Clip sound (very low)" : "Clip sound (off)"
          )
        );
        clipSoundSwitch.appendChild(
          createEl("span", "switch-pill", state.includeClipSound ? "ON" : "OFF")
        );
        clipSoundSwitch.addEventListener("click", function () {
          state.includeClipSound = !state.includeClipSound;
          renderEpisodeDetail(ep);
        });
        buildPanel.appendChild(clipSoundSwitch);

        // Big Build video button
        const buildBtn = createEl("button", "primary-action-btn primary-action-btn--apricot");
        buildBtn.type = "button";
        buildBtn.id = "btn-build-video";
        buildBtn.textContent = activeBuiltVideo ? "Rebuild video" : "Build video";
        buildBtn.addEventListener("click", function () {
          startBuildVideo(ep);
        });
        buildPanel.appendChild(buildBtn);

        progressCard.appendChild(buildPanel);
      }
    }

    // Build Error Box (Over 60 seconds / Unsupported H.264 or AAC / Silent audio)
    if (activeBuildError) {
      const errBox = createEl("div", "build-error-box");
      errBox.id = "build-error-box";
      errBox.setAttribute("role", "alert");
      errBox.appendChild(createEl("h3", "build-error-box__title", activeBuildError.title));
      errBox.appendChild(createEl("p", "build-error-box__text", activeBuildError.message));

      if (activeBuildError.suggestions && activeBuildError.suggestions.length > 0) {
        const ul = createEl("ul", "build-error-box__list");
        activeBuildError.suggestions.forEach(function (line) {
          ul.appendChild(createEl("li", "", line));
        });
        errBox.appendChild(ul);
      }

      if (activeBuildError.fallback) {
        errBox.appendChild(createEl("p", "build-error-box__fallback", activeBuildError.fallback));
      }

      progressCard.appendChild(errBox);
    }

    // Finished MP4 Video Preview + Download MP4 + File Size
    if (activeBuiltVideo && !isBuildingThis) {
      const builtCard = createEl("div", "built-video-card");
      builtCard.id = "built-video-card";
      builtCard.appendChild(createEl("h3", "built-video-card__title", "Final MP4 ready!"));

      const vidWrap = createEl("div", "video-preview-wrap");
      const previewVid = document.createElement("video");
      previewVid.id = "built-video-preview";
      previewVid.controls = true;
      previewVid.playsInline = true;
      previewVid.preload = "metadata";
      previewVid.className = "video-preview";
      previewVid.src = activeBuiltVideo.url;
      vidWrap.appendChild(previewVid);
      builtCard.appendChild(vidWrap);

      const builtPills = createEl("div", "pill-row");
      if (store) {
        builtPills.appendChild(
          createEl("span", "meta-pill meta-pill--butter", "Length: " + store.formatSeconds(activeBuiltVideo.duration))
        );
        builtPills.appendChild(
          createEl("span", "meta-pill meta-pill--ok", "Size: " + store.formatBytes(activeBuiltVideo.size))
        );
      }
      builtPills.appendChild(
        createEl(
          "span",
          "meta-pill meta-pill--sky",
          activeBuiltVideo.width + "×" + activeBuiltVideo.height + " · " + activeBuiltVideo.fps + " fps"
        )
      );
      builtCard.appendChild(builtPills);

      const dlBtn = createEl("button", "primary-action-btn primary-action-btn--mint", "Download MP4");
      dlBtn.type = "button";
      dlBtn.id = "btn-download-mp4";
      dlBtn.addEventListener("click", function () {
        downloadBuiltVideo(ep);
      });
      builtCard.appendChild(dlBtn);

      progressCard.appendChild(builtCard);
    }

    const pills = createEl("div", "pill-row");
    if (ep.lesson) pills.appendChild(createEl("span", "meta-pill meta-pill--apricot", "Lesson: " + ep.lesson));
    if (ep.place) pills.appendChild(createEl("span", "meta-pill meta-pill--sky", "Place: " + ep.place));
    if (ep.totalSeconds) pills.appendChild(createEl("span", "meta-pill meta-pill--butter", "Planned: " + ep.totalSeconds + "s"));
    if (media.music) {
      pills.appendChild(createEl("span", "meta-pill meta-pill--ok", "Music added"));
    }
    progressCard.appendChild(pills);

    if (ep.summary) {
      progressCard.appendChild(createEl("p", "bible-section__body", ep.summary));
    }

    if (ep.grandpaOakLesson) {
      const oak = createEl("p", "oak-quote");
      oak.appendChild(createEl("strong", "", "Grandpa Oak's lesson"));
      oak.appendChild(document.createTextNode(ep.grandpaOakLesson));
      progressCard.appendChild(oak);
    }
    stack.appendChild(progressCard);

    // 2. Storage Used & Delete Episode Media (Keep Story) Card
    if (store) {
      const storageCard = createEl("section", "storage-card");
      storageCard.id = "episode-storage-card";
      storageCard.appendChild(createEl("h2", "bible-section__heading", "Storage on this phone"));

      const stats = createEl("div", "storage-stats");
      const epStat = createEl("div", "storage-stat");
      epStat.appendChild(createEl("span", "storage-stat__label", "This episode"));
      epStat.appendChild(createEl("span", "storage-stat__value", store.formatBytes(media.totalBytes)));

      const allStat = createEl("div", "storage-stat");
      allStat.appendChild(createEl("span", "storage-stat__label", "All episodes"));
      allStat.appendChild(
        createEl("span", "storage-stat__value", store.formatBytes((state.mediaSummary && state.mediaSummary.totalBytes) || 0))
      );

      stats.appendChild(epStat);
      stats.appendChild(allStat);
      storageCard.appendChild(stats);

      const est = state.storageEstimate;
      if (est && typeof est.quota === "number" && typeof est.usage === "number") {
        const freeBytes = Math.max(0, est.quota - est.usage);
        storageCard.appendChild(
          createEl(
            "p",
            "storage-note",
            "Saved safely in IndexedDB (survives closing Chrome). Estimated free space: " +
              store.formatBytes(freeBytes) +
              "."
          )
        );
      } else {
        storageCard.appendChild(
          createEl("p", "storage-note", "Clips, voices, and music are saved in IndexedDB so they stay after closing Chrome.")
        );
      }

      const deleteMediaBtn = createEl(
        "button",
        "soft-btn soft-btn--berry",
        "Delete episode media (keep story)"
      );
      deleteMediaBtn.type = "button";
      deleteMediaBtn.id = "btn-delete-episode-media";
      deleteMediaBtn.disabled = media.count === 0;
      deleteMediaBtn.addEventListener("click", function () {
        openDeleteEpisodeMediaModal(ep.id);
      });
      storageCard.appendChild(deleteMediaBtn);

      stack.appendChild(storageCard);
    }

    // 3. Episode Music Card (Optional, User-Supplied Only)
    const musicCard = createEl("section", "music-card");
    musicCard.id = "episode-music-card";
    musicCard.appendChild(createEl("h2", "bible-section__heading", "Background music"));
    musicCard.appendChild(
      createEl(
        "p",
        "lessons-note",
        "Optional: add one soft, royalty-free music file that you supply. The app never chooses music itself."
      )
    );

    if (!media.music) {
      const addMusicBtn = createEl("button", "primary-action-btn primary-action-btn--apricot", "Add music");
      addMusicBtn.type = "button";
      addMusicBtn.id = "btn-add-music";
      addMusicBtn.addEventListener("click", function () {
        triggerMusicPick(ep.id);
      });
      musicCard.appendChild(addMusicBtn);
    } else {
      const musicPills = createEl("div", "pill-row");
      musicPills.appendChild(
        createEl("span", "meta-pill meta-pill--ok", media.music.fileName || "Music file")
      );
      if (store && media.music.duration > 0) {
        musicPills.appendChild(
          createEl("span", "meta-pill meta-pill--butter", store.formatSeconds(media.music.duration))
        );
      }
      if (store && media.music.size > 0) {
        musicPills.appendChild(
          createEl("span", "meta-pill meta-pill--neutral", store.formatBytes(media.music.size))
        );
      }
      musicCard.appendChild(musicPills);

      if (media.music.blob) {
        const audioEl = document.createElement("audio");
        audioEl.controls = true;
        audioEl.preload = "metadata";
        audioEl.className = "audio-preview";
        audioEl.src = createManagedObjectUrl(media.music.blob);
        if (store && (!media.music.duration || media.music.duration <= 0)) {
          audioEl.addEventListener("loadedmetadata", function () {
            if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
              media.music.duration = audioEl.duration;
              store.saveMediaRecord(media.music).catch(function () {});
              rerenderActiveEpisodeKeepingScroll(ep.id);
            }
          });
        }
        musicCard.appendChild(audioEl);
      }

      const musicBtns = createEl("div", "media-btn-row");
      const replaceMusicBtn = createEl("button", "soft-btn soft-btn--sky", "Replace music");
      replaceMusicBtn.type = "button";
      replaceMusicBtn.id = "btn-replace-music";
      replaceMusicBtn.addEventListener("click", function () {
        triggerMusicPick(ep.id);
      });

      const removeMusicBtn = createEl("button", "soft-btn soft-btn--berry", "Remove music");
      removeMusicBtn.type = "button";
      removeMusicBtn.id = "btn-remove-music";
      removeMusicBtn.addEventListener("click", function () {
        removeEpisodeMusic(ep.id);
      });

      musicBtns.appendChild(replaceMusicBtn);
      musicBtns.appendChild(removeMusicBtn);
      musicCard.appendChild(musicBtns);
    }
    stack.appendChild(musicCard);

    // 4. Scenes (Clip + Voice + Narration + Voice Prompt + Flow Prompt + Clip Done)
    stack.appendChild(createEl("h2", "section-heading", "Scenes (" + ep.scenes.length + ")"));

    ep.scenes.forEach(function (scene, idx) {
      const sceneNum = scene.sceneNumber || idx + 1;
      const clipRec = media.clips ? media.clips[idx] : null;
      const voiceRec = media.voices ? media.voices[idx] : null;
      const isRecordingThis =
        state.recording &&
        state.recording.episodeId === ep.id &&
        state.recording.sceneIndex === idx;

      const card = createEl("article", "scene-card" + (scene.clipDone ? " is-done" : ""));
      card.id = "scene-card-" + sceneNum;

      const header = createEl("div", "scene-card__header");
      const titleGroup = createEl("div", "scene-title-group");
      titleGroup.appendChild(createEl("h3", "scene-number", "Scene " + sceneNum));
      titleGroup.appendChild(
        createEl("span", "scene-length-pill", (scene.durationSeconds || 6) + "s")
      );
      header.appendChild(titleGroup);

      // Clip done tick button (>= 56px)
      const doneBtn = createEl("button", "clip-done-btn");
      doneBtn.type = "button";
      doneBtn.id = "btn-clip-done-" + sceneNum;
      doneBtn.setAttribute("role", "checkbox");
      doneBtn.setAttribute("aria-checked", scene.clipDone ? "true" : "false");

      const checkBox = createEl("span", "clip-check-box");
      checkBox.setAttribute("aria-hidden", "true");
      checkBox.innerHTML = scene.clipDone
        ? '<svg viewBox="0 0 24 24" fill="none"><path d="M5 13L9.5 17.5L19 7" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        : "";
      doneBtn.appendChild(checkBox);
      doneBtn.appendChild(createEl("span", "", "Clip done"));

      doneBtn.addEventListener("click", function () {
        scene.clipDone = !scene.clipDone;
        saveEpisodes();
        card.classList.toggle("is-done", scene.clipDone);
        doneBtn.setAttribute("aria-checked", scene.clipDone ? "true" : "false");
        checkBox.innerHTML = scene.clipDone
          ? '<svg viewBox="0 0 24 24" fill="none"><path d="M5 13L9.5 17.5L19 7" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>'
          : "";
        showToast(
          scene.clipDone
            ? "Scene " + sceneNum + " marked done!"
            : "Scene " + sceneNum + " unmarked."
        );
      });

      header.appendChild(doneBtn);
      card.appendChild(header);

      // Warning if voice is longer than the clip
      if (
        store &&
        clipRec &&
        voiceRec &&
        clipRec.duration > 0 &&
        voiceRec.duration > clipRec.duration + 0.05
      ) {
        const warn = createEl(
          "div",
          "media-warning",
          "Voice is longer than the clip (voice is " +
            store.formatSeconds(voiceRec.duration) +
            ", clip is " +
            store.formatSeconds(clipRec.duration) +
            "). Try a shorter voice or a longer clip so nothing gets cut off."
        );
        warn.id = "scene-warning-" + sceneNum;
        warn.setAttribute("role", "alert");
        card.appendChild(warn);
      }

      // ---- Video Clip Subsection ----
      const clipSec = createEl("div", "media-subsection media-subsection--clip");
      clipSec.appendChild(createEl("h4", "media-subsection__title", "Video clip"));

      if (!clipRec) {
        const addClipBtn = createEl("button", "soft-btn soft-btn--sky", "Add clip");
        addClipBtn.type = "button";
        addClipBtn.id = "btn-add-clip-" + sceneNum;
        addClipBtn.addEventListener("click", function () {
          triggerClipPick(ep.id, idx);
        });
        clipSec.appendChild(addClipBtn);
      } else {
        if (clipRec.blob) {
          const vidWrap = createEl("div", "video-preview-wrap");
          const vidEl = document.createElement("video");
          vidEl.controls = true;
          vidEl.playsInline = true;
          vidEl.preload = "metadata";
          vidEl.className = "video-preview";
          vidEl.src = createManagedObjectUrl(clipRec.blob);
          vidWrap.appendChild(vidEl);
          clipSec.appendChild(vidWrap);
        }

        const clipPills = createEl("div", "pill-row");
        if (store) {
          clipPills.appendChild(
            createEl("span", "meta-pill meta-pill--butter", "Real length: " + store.formatSeconds(clipRec.duration))
          );
        }

        const dims =
          clipRec.width && clipRec.height ? " (" + clipRec.width + "×" + clipRec.height + ")" : "";
        if (clipRec.isVertical916) {
          clipPills.appendChild(
            createEl("span", "meta-pill meta-pill--ok", "Vertical 9:16" + dims)
          );
        } else {
          clipPills.appendChild(
            createEl("span", "meta-pill meta-pill--warn", "Not vertical 9:16" + dims)
          );
        }
        clipSec.appendChild(clipPills);

        const clipBtns = createEl("div", "media-btn-row");
        const replaceClipBtn = createEl("button", "soft-btn soft-btn--sky", "Replace clip");
        replaceClipBtn.type = "button";
        replaceClipBtn.id = "btn-replace-clip-" + sceneNum;
        replaceClipBtn.addEventListener("click", function () {
          triggerClipPick(ep.id, idx);
        });

        const removeClipBtn = createEl("button", "soft-btn soft-btn--berry", "Remove clip");
        removeClipBtn.type = "button";
        removeClipBtn.id = "btn-remove-clip-" + sceneNum;
        removeClipBtn.addEventListener("click", function () {
          removeSceneClip(ep.id, idx);
        });

        clipBtns.appendChild(replaceClipBtn);
        clipBtns.appendChild(removeClipBtn);
        clipSec.appendChild(clipBtns);
      }
      card.appendChild(clipSec);

      // ---- Voice & Narration Subsection ----
      const voiceSec = createEl("div", "media-subsection media-subsection--voice");
      voiceSec.appendChild(createEl("h4", "media-subsection__title", "Narration & voice"));
      voiceSec.appendChild(createEl("p", "prompt-block__text", scene.narration || ""));

      const narrCopyRow = createEl("div", "media-btn-row");
      const copyNarrBtn = createEl("button", "copy-btn copy-btn--mint", "Copy narration");
      copyNarrBtn.type = "button";
      copyNarrBtn.addEventListener("click", function () {
        copyTextToClipboard(scene.narration || "", "Copied Scene " + sceneNum + " narration!");
      });

      const copyVoicePromptBtn = createEl("button", "copy-btn", "Copy voice prompt");
      copyVoicePromptBtn.type = "button";
      copyVoicePromptBtn.id = "btn-copy-voice-prompt-" + sceneNum;
      copyVoicePromptBtn.addEventListener("click", function () {
        const promptText = builder
          ? builder.buildVoicePrompt(scene.narration || "")
          : "Read aloud in a cheerful, friendly, child-like narrator voice, slow and clear:\n\n" +
            (scene.narration || "");
        copyTextToClipboard(promptText, "Copied Scene " + sceneNum + " voice prompt!");
      });

      narrCopyRow.appendChild(copyNarrBtn);
      narrCopyRow.appendChild(copyVoicePromptBtn);
      voiceSec.appendChild(narrCopyRow);

      if (isRecordingThis) {
        const recPanel = createEl("div", "recorder-panel");
        const recStatus = createEl("div", "recorder-status");
        recStatus.appendChild(createEl("span", "recorder-dot"));
        const recTimer = createEl("span", "", "Recording... 0:00");
        recTimer.id = "recorder-timer-" + idx;
        recStatus.appendChild(recTimer);
        recPanel.appendChild(recStatus);

        const recBtns = createEl("div", "media-btn-row");
        const stopRecBtn = createEl("button", "primary-action-btn primary-action-btn--mint", "Stop & save");
        stopRecBtn.type = "button";
        stopRecBtn.id = "btn-stop-record-" + sceneNum;
        stopRecBtn.addEventListener("click", stopAndSaveVoiceRecording);

        const cancelRecBtn = createEl("button", "soft-btn soft-btn--import", "Cancel");
        cancelRecBtn.type = "button";
        cancelRecBtn.addEventListener("click", function () {
          cancelVoiceRecording(false);
        });

        recBtns.appendChild(stopRecBtn);
        recBtns.appendChild(cancelRecBtn);
        recPanel.appendChild(recBtns);
        voiceSec.appendChild(recPanel);
      } else if (!voiceRec) {
        const voicePickRow = createEl("div", "media-btn-row");
        const addVoiceBtn = createEl("button", "soft-btn soft-btn--export", "Add voice");
        addVoiceBtn.type = "button";
        addVoiceBtn.id = "btn-add-voice-" + sceneNum;
        addVoiceBtn.addEventListener("click", function () {
          triggerVoicePick(ep.id, idx);
        });

        const recordBtn = createEl("button", "soft-btn soft-btn--import", "Record voice");
        recordBtn.type = "button";
        recordBtn.id = "btn-record-voice-" + sceneNum;
        recordBtn.addEventListener("click", function () {
          startVoiceRecording(ep.id, idx);
        });

        voicePickRow.appendChild(addVoiceBtn);
        voicePickRow.appendChild(recordBtn);
        voiceSec.appendChild(voicePickRow);
      } else {
        const voicePills = createEl("div", "pill-row");
        if (store) {
          voicePills.appendChild(
            createEl("span", "meta-pill meta-pill--ok", "Voice length: " + store.formatSeconds(voiceRec.duration))
          );
        }
        voicePills.appendChild(
          createEl(
            "span",
            "meta-pill meta-pill--neutral",
            voiceRec.source === "mic" ? "Mic recording" : voiceRec.fileName || "Audio file"
          )
        );
        voiceSec.appendChild(voicePills);

        if (voiceRec.blob) {
          const audioEl = document.createElement("audio");
          audioEl.controls = true;
          audioEl.preload = "metadata";
          audioEl.className = "audio-preview";
          audioEl.src = createManagedObjectUrl(voiceRec.blob);
          if (store && (!voiceRec.duration || voiceRec.duration <= 0)) {
            audioEl.addEventListener("loadedmetadata", function () {
              if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
                voiceRec.duration = audioEl.duration;
                store.saveMediaRecord(voiceRec).catch(function () {});
                rerenderActiveEpisodeKeepingScroll(ep.id);
              }
            });
          }
          voiceSec.appendChild(audioEl);
        }

        const voiceBtns = createEl("div", "media-btn-row media-btn-row--three");
        const replaceVoiceBtn = createEl("button", "soft-btn soft-btn--export", "Replace file");
        replaceVoiceBtn.type = "button";
        replaceVoiceBtn.id = "btn-replace-voice-" + sceneNum;
        replaceVoiceBtn.addEventListener("click", function () {
          triggerVoicePick(ep.id, idx);
        });

        const rerecordBtn = createEl("button", "soft-btn soft-btn--import", "Re-record");
        rerecordBtn.type = "button";
        rerecordBtn.id = "btn-rerecord-voice-" + sceneNum;
        rerecordBtn.addEventListener("click", function () {
          startVoiceRecording(ep.id, idx);
        });

        const removeVoiceBtn = createEl("button", "soft-btn soft-btn--berry", "Remove voice");
        removeVoiceBtn.type = "button";
        removeVoiceBtn.id = "btn-remove-voice-" + sceneNum;
        removeVoiceBtn.addEventListener("click", function () {
          removeSceneVoice(ep.id, idx);
        });

        voiceBtns.appendChild(replaceVoiceBtn);
        voiceBtns.appendChild(rerecordBtn);
        voiceBtns.appendChild(removeVoiceBtn);
        voiceSec.appendChild(voiceBtns);
      }
      card.appendChild(voiceSec);

      // ---- Google Flow Prompt ----
      const flowBlock = createEl("div", "prompt-block");
      flowBlock.appendChild(createEl("span", "prompt-block__label", "Google Flow video prompt"));
      flowBlock.appendChild(
        createEl("p", "prompt-block__text prompt-block__text--flow", scene.flowPrompt || "")
      );
      const copyFlowBtn = createEl("button", "copy-btn copy-btn--sky", "Copy Flow prompt");
      copyFlowBtn.type = "button";
      copyFlowBtn.addEventListener("click", function () {
        copyTextToClipboard(scene.flowPrompt || "", "Copied Scene " + sceneNum + " Flow prompt!");
      });
      flowBlock.appendChild(copyFlowBtn);
      card.appendChild(flowBlock);

      stack.appendChild(card);
    });

    // 5. Mimi & Toto Reference Picture Prompts (Part 2)
    if (builder && state.seriesBible) {
      const refPrompts = builder.buildReferenceImagePrompts(state.seriesBible);
      const refSec = createEl("section", "bible-section bible-section--main");
      refSec.appendChild(createEl("h2", "bible-section__heading", "Reference picture prompts"));
      refSec.appendChild(
        createEl(
          "p",
          "lessons-note",
          "Use these prompts to generate matching Mimi and Toto reference images:"
        )
      );

      const refList = createEl("div", "character-list");
      refPrompts.forEach(function (item) {
        const card = createEl("article", "character-card");
        const top = createEl("div", "character-card__top");
        if (isSafeRelativeAssetUrl(item.image)) {
          const img = document.createElement("img");
          img.src = item.image;
          img.alt = item.name;
          img.className = "character-avatar";
          img.width = 78;
          img.height = 78;
          top.appendChild(img);
        }
        const meta = createEl("div");
        meta.appendChild(createEl("h3", "character-name", item.name + " reference"));
        meta.appendChild(createEl("span", "fixed-tag", "Reference image prompt"));
        top.appendChild(meta);
        card.appendChild(top);

        card.appendChild(createEl("p", "prompt-block__text", item.prompt));

        const copyBtn = createEl("button", "copy-btn", "Copy " + item.name + " image prompt");
        copyBtn.type = "button";
        copyBtn.id = "btn-copy-ref-" + item.id;
        copyBtn.addEventListener("click", function () {
          copyTextToClipboard(item.prompt, "Copied " + item.name + " reference prompt!");
        });
        card.appendChild(copyBtn);
        refList.appendChild(card);
      });

      refSec.appendChild(refList);
      stack.appendChild(refSec);
    }

    // 6. Title, Description & Hashtags with copy buttons (Part 2)
    const metaCard = createEl("section", "meta-copy-card");
    metaCard.appendChild(createEl("h2", "bible-section__heading", "Title, description & hashtags"));

    const titleField = createEl("div", "meta-field");
    titleField.appendChild(createEl("span", "prompt-block__label", "Title"));
    titleField.appendChild(createEl("p", "prompt-block__text", ep.title || ""));
    const copyTitleBtn = createEl("button", "copy-btn", "Copy title");
    copyTitleBtn.type = "button";
    copyTitleBtn.id = "btn-copy-ep-title";
    copyTitleBtn.addEventListener("click", function () {
      copyTextToClipboard(ep.title || "", "Copied title!");
    });
    titleField.appendChild(copyTitleBtn);
    metaCard.appendChild(titleField);

    const descField = createEl("div", "meta-field");
    descField.appendChild(createEl("span", "prompt-block__label", "Description"));
    descField.appendChild(createEl("p", "prompt-block__text", ep.description || ""));
    const copyDescBtn = createEl("button", "copy-btn", "Copy description");
    copyDescBtn.type = "button";
    copyDescBtn.id = "btn-copy-ep-description";
    copyDescBtn.addEventListener("click", function () {
      copyTextToClipboard(ep.description || "", "Copied description!");
    });
    descField.appendChild(copyDescBtn);
    metaCard.appendChild(descField);

    const hashtagsText = Array.isArray(ep.hashtags) ? ep.hashtags.join(" ") : String(ep.hashtags || "");
    const hashField = createEl("div", "meta-field");
    hashField.appendChild(createEl("span", "prompt-block__label", "Hashtags"));
    hashField.appendChild(createEl("p", "prompt-block__text", hashtagsText));
    const copyHashBtn = createEl("button", "copy-btn", "Copy hashtags");
    copyHashBtn.type = "button";
    copyHashBtn.id = "btn-copy-ep-hashtags";
    copyHashBtn.addEventListener("click", function () {
      copyTextToClipboard(hashtagsText, "Copied hashtags!");
    });
    hashField.appendChild(copyHashBtn);
    metaCard.appendChild(hashField);

    stack.appendChild(metaCard);

    // 7. Delete entire episode button
    const deleteBtn = createEl("button", "primary-action-btn primary-action-btn--berry", "Delete this episode");
    deleteBtn.type = "button";
    deleteBtn.id = "btn-delete-active-episode";
    deleteBtn.addEventListener("click", function () {
      openDeleteEpisodeModal(ep.id);
    });
    stack.appendChild(deleteBtn);

    container.appendChild(stack);
  }

  // ---------- Confirmation Modal (Delete Episode, Delete Media, OR Safe Import) ----------

  function openConfirmModal(options) {
    const modal = document.getElementById("confirm-modal");
    const titleEl = document.getElementById("confirm-modal-title");
    const textEl = document.getElementById("confirm-modal-text");
    const acceptBtn = document.getElementById("btn-accept-confirm");
    if (!modal) return;

    state.pendingConfirm = options;
    if (titleEl) titleEl.textContent = options.title || "Are you sure?";
    if (textEl) textEl.textContent = options.text || "";
    if (acceptBtn) acceptBtn.textContent = options.confirmLabel || "Yes, delete";
    modal.hidden = false;
  }

  function closeConfirmModal() {
    const modal = document.getElementById("confirm-modal");
    if (modal) modal.hidden = true;
    state.pendingConfirm = null;
  }

  function openDeleteEpisodeModal(episodeId) {
    const ep = getEpisodeById(episodeId);
    if (!ep) return;
    openConfirmModal({
      type: "delete-episode",
      episodeId: episodeId,
      title: "Delete this episode?",
      text:
        'Remove "' +
        (ep.title || "this episode") +
        '" and all its saved clips, voices, and music from this browser?',
      confirmLabel: "Yes, delete"
    });
  }

  function openDeleteEpisodeMediaModal(episodeId) {
    const ep = getEpisodeById(episodeId);
    if (!ep) return;
    openConfirmModal({
      type: "delete-media",
      episodeId: episodeId,
      title: "Delete episode media?",
      text:
        'This deletes all video clips, voices, and music for "' +
        (ep.title || "this episode") +
        '" to free up space, while keeping your story, scenes, and prompts.',
      confirmLabel: "Yes, delete media"
    });
  }

  function mergeEpisodesSafely(existingList, incomingList) {
    const merged = existingList.slice();
    const indexById = {};
    merged.forEach(function (ep, idx) {
      if (ep && ep.id) indexById[ep.id] = idx;
    });

    let added = 0;
    let updated = 0;
    incomingList.forEach(function (ep) {
      if (ep && ep.id && Object.prototype.hasOwnProperty.call(indexById, ep.id)) {
        merged[indexById[ep.id]] = ep;
        updated++;
      } else if (ep) {
        indexById[ep.id] = merged.length;
        merged.push(ep);
        added++;
      }
    });

    return { merged: merged, added: added, updated: updated };
  }

  async function applyValidatedImport(importPayload) {
    let summaryParts = [];

    if (importPayload.seriesBible) {
      const ok = safeWriteStorage(STORAGE_KEYS.SERIES_BIBLE, importPayload.seriesBible);
      if (!ok) return;
      state.seriesBible = importPayload.seriesBible;
      summaryParts.push("series bible updated");
    }

    if (importPayload.episodes) {
      const result = mergeEpisodesSafely(state.episodes, importPayload.episodes);
      const prevEpisodes = state.episodes;
      state.episodes = result.merged;
      const ok = saveEpisodes();
      if (!ok) {
        state.episodes = prevEpisodes;
        return;
      }
      if (result.added > 0 || result.updated > 0) {
        summaryParts.push(
          result.added + " added, " + result.updated + " updated (existing episodes kept)"
        );
      } else {
        summaryParts.push("all existing episodes kept");
      }
    }

    renderSeriesBible();
    await refreshMediaSummary();
    renderEpisodes();
    if (state.currentScreen === "new-episode") {
      prepareNewEpisodeScreen();
    } else if (state.currentScreen === "episode") {
      const ep = getEpisodeById(state.activeEpisodeId);
      if (ep) {
        await refreshActiveEpisodeMedia(ep.id);
        renderEpisodeDetail(ep);
      } else {
        showScreen("episodes", true);
      }
    }
    showToast(
      summaryParts.length
        ? "Backup imported: " + summaryParts.join("; ") + "!"
        : "Backup imported and saved!"
    );
  }

  async function handleConfirmAccept() {
    if (state.isHandlingConfirm) return;
    const action = state.pendingConfirm;
    closeConfirmModal();
    if (!action) return;

    state.isHandlingConfirm = true;
    const store = window.PebbleMediaStore;

    try {
      if (action.type === "import-backup") {
        await applyValidatedImport(action.payload);
        return;
      }

      if (action.type === "delete-episode") {
        if (state.recording && state.recording.episodeId === action.episodeId) {
          recordingRequestSeq++;
          cancelVoiceRecording(true);
        }
        if (state.videoBuild && state.videoBuild.episodeId === action.episodeId) {
          cancelVideoBuild(true);
        }
        if (state.builtVideo && state.builtVideo.episodeId === action.episodeId) {
          clearBuiltVideo();
        }
        if (state.buildError && state.buildError.episodeId === action.episodeId) {
          state.buildError = null;
        }
        state.episodes = state.episodes.filter(function (ep) {
          return ep.id !== action.episodeId;
        });
        saveEpisodes();

        if (store) {
          try {
            await store.deleteEpisodeMedia(action.episodeId);
          } catch (_err) {
            // Story already removed
          }
        }
        await refreshMediaSummary();
        renderEpisodes();
        showToast("Episode deleted.");

        if (state.currentScreen === "episode" && state.activeEpisodeId === action.episodeId) {
          state.activeEpisodeId = null;
          showScreen("episodes", true);
        }
        return;
      }

      if (action.type === "delete-media") {
        const ep = getEpisodeById(action.episodeId);
        if (state.recording && state.recording.episodeId === action.episodeId) {
          recordingRequestSeq++;
          cancelVoiceRecording(true);
        }
        if (state.videoBuild && state.videoBuild.episodeId === action.episodeId) {
          cancelVideoBuild(true);
        }
        if (state.builtVideo && state.builtVideo.episodeId === action.episodeId) {
          clearBuiltVideo();
        }
        if (state.buildError && state.buildError.episodeId === action.episodeId) {
          state.buildError = null;
        }
        if (store) {
          try {
            await store.deleteEpisodeMedia(action.episodeId);
          } catch (_err) {
            showToast("Could not delete episode media.", true);
            return;
          }
        }
        if (ep && Array.isArray(ep.scenes)) {
          ep.scenes.forEach(function (scene) {
            scene.clipDone = false;
          });
          saveEpisodes();
        }
        state.quotaErrorMessage = "";
        await rerenderActiveEpisodeKeepingScroll(action.episodeId);
        showToast("Episode media deleted. Story kept!");
      }
    } finally {
      state.isHandlingConfirm = false;
    }
  }

  // ---------- Backup Export & Import (Part 1 + Part 2 stories/bible) ----------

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
    reader.onload = async function () {
      try {
        const parsed = JSON.parse(String(reader.result || ""));
        let incomingBible = null;
        let incomingEpisodes = null;

        if (parsed && typeof parsed === "object" && ("seriesBible" in parsed || "episodes" in parsed)) {
          if (parsed.seriesBible !== undefined) {
            if (!isValidSeriesBible(parsed.seriesBible)) {
              throw new Error("Series bible data is incomplete.");
            }
            incomingBible = parsed.seriesBible;
          }

          if (parsed.episodes !== undefined) {
            if (!Array.isArray(parsed.episodes)) {
              throw new Error("Episodes list must be an array.");
            }
            incomingEpisodes = normalizeStoredEpisodes(parsed.episodes);
          }
        } else if (isValidSeriesBible(parsed)) {
          incomingBible = parsed;
        } else {
          throw new Error("This file is not a Pebble Meadow backup.");
        }

        if (!incomingBible && !incomingEpisodes) {
          throw new Error("Nothing to import in this file.");
        }

        const importPayload = {
          seriesBible: incomingBible,
          episodes: incomingEpisodes
        };

        // Never silently overwrite existing episodes or bible without asking
        if (state.episodes.length > 0 && (incomingEpisodes || incomingBible)) {
          const incomingCount = incomingEpisodes ? incomingEpisodes.length : 0;
          const desc = incomingEpisodes
            ? "This backup has " +
              incomingCount +
              " episode" +
              (incomingCount === 1 ? "" : "s") +
              ". Importing will merge them with your " +
              state.episodes.length +
              " saved episode" +
              (state.episodes.length === 1 ? "" : "s") +
              " so none of your current episodes are deleted."
            : "This file will update your saved Series bible. Your " +
              state.episodes.length +
              " saved episode" +
              (state.episodes.length === 1 ? "" : "s") +
              " will stay untouched.";

          openConfirmModal({
            type: "import-backup",
            payload: importPayload,
            title: "Import backup?",
            text: desc,
            confirmLabel: "Yes, import"
          });
          return;
        }

        await applyValidatedImport(importPayload);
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

    const copyStoryBtn = document.getElementById("btn-copy-story-prompt");
    if (copyStoryBtn) {
      copyStoryBtn.addEventListener("click", function () {
        if (!state.currentStoryPrompt) {
          prepareNewEpisodeScreen();
        }
        copyTextToClipboard(
          state.currentStoryPrompt,
          "Prompt copied! Paste it into the Gemini app."
        );
      });
    }

    const checkAnswerBtn = document.getElementById("btn-check-answer");
    if (checkAnswerBtn) {
      checkAnswerBtn.addEventListener("click", handleCheckAndSaveAnswer);
    }

    const clearAnswerBtn = document.getElementById("btn-clear-answer");
    if (clearAnswerBtn) {
      clearAnswerBtn.addEventListener("click", function () {
        const input = document.getElementById("gemini-answer-input");
        if (input) {
          input.value = "";
          input.focus();
        }
        hideValidationErrors();
      });
    }

    const copyFixBtn = document.getElementById("btn-copy-fix-request");
    if (copyFixBtn) {
      copyFixBtn.addEventListener("click", function () {
        if (state.currentFixRequest) {
          copyTextToClipboard(
            state.currentFixRequest,
            "Fix request copied! Paste it into Gemini."
          );
        }
      });
    }

    const cancelConfirmBtn = document.getElementById("btn-cancel-confirm");
    if (cancelConfirmBtn) {
      cancelConfirmBtn.addEventListener("click", closeConfirmModal);
    }

    const acceptConfirmBtn = document.getElementById("btn-accept-confirm");
    if (acceptConfirmBtn) {
      acceptConfirmBtn.addEventListener("click", handleConfirmAccept);
    }

    const confirmModal = document.getElementById("confirm-modal");
    if (confirmModal) {
      confirmModal.addEventListener("click", function (event) {
        if (event.target === confirmModal) {
          closeConfirmModal();
        }
      });
    }

    const importInput = document.getElementById("import-file-input");
    if (importInput) {
      importInput.addEventListener("change", function (event) {
        const files = event.target.files;
        if (files && files[0]) {
          handleImportFile(files[0]);
        }
      });
    }

    const clipInput = document.getElementById("clip-file-input");
    if (clipInput) {
      clipInput.addEventListener("change", function (event) {
        const files = event.target.files;
        if (files && files[0]) {
          handleClipFileSelected(files[0]);
        }
      });
    }

    const voiceInput = document.getElementById("voice-file-input");
    if (voiceInput) {
      voiceInput.addEventListener("change", function (event) {
        const files = event.target.files;
        if (files && files[0]) {
          handleVoiceFileSelected(files[0]);
        }
      });
    }

    const musicInput = document.getElementById("music-file-input");
    if (musicInput) {
      musicInput.addEventListener("change", function (event) {
        const files = event.target.files;
        if (files && files[0]) {
          handleMusicFileSelected(files[0]);
        }
      });
    }

    window.addEventListener("hashchange", syncScreenFromHash);
    window.addEventListener("popstate", syncScreenFromHash);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible" && state.videoBuild) {
        acquireScreenWakeLock();
      }
    });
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
