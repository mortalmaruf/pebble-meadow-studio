/* =========================================================
   Pebble Meadow Studio — App Logic (Part 1 + Part 2)
   100% browser-only, localStorage persistence, JSON backup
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
    currentPick: null,
    currentStoryPrompt: "",
    currentFixRequest: "",
    pendingDeleteEpisodeId: null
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

  function saveEpisodes() {
    safeWriteStorage(STORAGE_KEYS.EPISODES, state.episodes);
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

  function normalizeStoredEpisodes(list) {
    return list.map(function (ep, idx) {
      const copy = Object.assign({}, ep);
      if (!copy.id) {
        copy.id = "ep-legacy-" + idx + "-" + Date.now();
      }
      if (!Array.isArray(copy.scenes)) {
        copy.scenes = [];
      } else {
        copy.scenes = copy.scenes.map(function (scene, sIdx) {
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
    }, 3200);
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

  // ---------- Navigation ----------

  const SCREEN_MAP = {
    home: "screen-home",
    bible: "screen-bible",
    episodes: "screen-episodes",
    "new-episode": "screen-new-episode",
    episode: "screen-episode"
  };

  function showScreen(screenName, updateHash, episodeId) {
    const targetName = SCREEN_MAP[screenName] ? screenName : "home";
    state.currentScreen = targetName;

    if (targetName === "new-episode") {
      prepareNewEpisodeScreen();
    } else if (targetName === "episode") {
      if (episodeId) {
        state.activeEpisodeId = episodeId;
      }
      const ep = getEpisodeById(state.activeEpisodeId);
      if (!ep) {
        showScreen("episodes", updateHash);
        return;
      }
      renderEpisodeDetail(ep);
    }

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
      const epId = decodeURIComponent(rawHash.slice("episode/".length));
      if (getEpisodeById(epId)) {
        showScreen("episode", false, epId);
        return;
      }
      showScreen("episodes", false);
      return;
    }
    showScreen(SCREEN_MAP[rawHash] ? rawHash : "home", false);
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

  // ---------- Rendering: My Episodes (Part 1 + Part 2 Reopen & Delete) ----------

  function getClipsDoneCount(ep) {
    if (!ep || !Array.isArray(ep.scenes)) return 0;
    return ep.scenes.filter(function (s) {
      return Boolean(s && s.clipDone);
    }).length;
  }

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
    // Show newest episode first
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
      if (Array.isArray(ep.scenes) && ep.scenes.length) {
        const doneCount = getClipsDoneCount(ep);
        pills.appendChild(
          createEl(
            "span",
            "meta-pill meta-pill--mint",
            doneCount + "/" + ep.scenes.length + " clips done"
          )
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
        openDeleteModal(ep.id);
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

    hideValidationErrors();
    state.episodes.push(result.episode);
    saveEpisodes();
    renderEpisodes();

    input.value = "";
    showToast("Episode saved!");
    showScreen("episode", true, result.episode.id);
  }

  // ---------- Part 2: Episode Detail Screen (Step 3) ----------

  function updateEpisodeHeaderMeta(ep) {
    const titleEl = document.getElementById("episode-screen-title");
    const metaEl = document.getElementById("episode-screen-meta");
    const doneCount = getClipsDoneCount(ep);
    const totalScenes = Array.isArray(ep.scenes) ? ep.scenes.length : 0;

    if (titleEl) {
      titleEl.textContent = ep.title || "Episode";
    }
    if (metaEl) {
      const parts = [];
      if (ep.totalSeconds) parts.push(ep.totalSeconds + "s total");
      parts.push(doneCount + "/" + totalScenes + " clips done");
      metaEl.textContent = parts.join(" · ");
    }
  }

  function renderEpisodeDetail(ep) {
    const container = document.getElementById("episode-detail-content");
    const builder = window.PebbleEpisodeBuilder;
    if (!container || !ep) return;

    updateEpisodeHeaderMeta(ep);
    container.innerHTML = "";

    const stack = createEl("div", "episode-stack");

    // 1. Overview card
    const overview = createEl("section", "ep-summary-card");
    const pills = createEl("div", "pill-row");
    if (ep.lesson) pills.appendChild(createEl("span", "meta-pill meta-pill--apricot", "Lesson: " + ep.lesson));
    if (ep.place) pills.appendChild(createEl("span", "meta-pill meta-pill--sky", "Place: " + ep.place));
    if (ep.totalSeconds) pills.appendChild(createEl("span", "meta-pill meta-pill--butter", ep.totalSeconds + "s"));
    const donePill = createEl(
      "span",
      "meta-pill meta-pill--mint",
      getClipsDoneCount(ep) + "/" + ep.scenes.length + " clips done"
    );
    donePill.id = "episode-clips-done-pill";
    pills.appendChild(donePill);
    overview.appendChild(pills);

    if (ep.summary) {
      overview.appendChild(createEl("p", "bible-section__body", ep.summary));
    }

    if (ep.grandpaOakLesson) {
      const oak = createEl("p", "oak-quote");
      const oakLabel = createEl("strong", "", "Grandpa Oak's lesson");
      oak.appendChild(oakLabel);
      oak.appendChild(document.createTextNode(ep.grandpaOakLesson));
      overview.appendChild(oak);
    }
    stack.appendChild(overview);

    // 2. Mimi & Toto Reference Picture Prompts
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
        if (item.image) {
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

    // 3. Scenes
    stack.appendChild(createEl("h2", "section-heading", "Scenes (" + ep.scenes.length + ")"));

    ep.scenes.forEach(function (scene, idx) {
      const card = createEl("article", "scene-card" + (scene.clipDone ? " is-done" : ""));
      card.id = "scene-card-" + (idx + 1);

      const header = createEl("div", "scene-card__header");
      const titleGroup = createEl("div", "scene-title-group");
      titleGroup.appendChild(createEl("h3", "scene-number", "Scene " + (scene.sceneNumber || idx + 1)));
      titleGroup.appendChild(
        createEl("span", "scene-length-pill", (scene.durationSeconds || 6) + "s")
      );
      header.appendChild(titleGroup);

      // Clip done tick button (>= 56px)
      const doneBtn = createEl("button", "clip-done-btn");
      doneBtn.type = "button";
      doneBtn.id = "btn-clip-done-" + (idx + 1);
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
        renderEpisodes();
        card.classList.toggle("is-done", scene.clipDone);
        doneBtn.setAttribute("aria-checked", scene.clipDone ? "true" : "false");
        checkBox.innerHTML = scene.clipDone
          ? '<svg viewBox="0 0 24 24" fill="none"><path d="M5 13L9.5 17.5L19 7" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>'
          : "";
        const pill = document.getElementById("episode-clips-done-pill");
        if (pill) {
          pill.textContent = getClipsDoneCount(ep) + "/" + ep.scenes.length + " clips done";
        }
        updateEpisodeHeaderMeta(ep);
        showToast(
          scene.clipDone
            ? "Scene " + (idx + 1) + " marked done!"
            : "Scene " + (idx + 1) + " unmarked."
        );
      });

      header.appendChild(doneBtn);
      card.appendChild(header);

      // Narration block + copy button
      const narrBlock = createEl("div", "prompt-block");
      narrBlock.appendChild(createEl("span", "prompt-block__label", "Narration"));
      narrBlock.appendChild(createEl("p", "prompt-block__text", scene.narration || ""));
      const copyNarrBtn = createEl("button", "copy-btn copy-btn--mint", "Copy narration");
      copyNarrBtn.type = "button";
      copyNarrBtn.addEventListener("click", function () {
        copyTextToClipboard(scene.narration || "", "Copied Scene " + (idx + 1) + " narration!");
      });
      narrBlock.appendChild(copyNarrBtn);
      card.appendChild(narrBlock);

      // Google Flow prompt block + copy button
      const flowBlock = createEl("div", "prompt-block");
      flowBlock.appendChild(createEl("span", "prompt-block__label", "Google Flow video prompt"));
      flowBlock.appendChild(
        createEl("p", "prompt-block__text prompt-block__text--flow", scene.flowPrompt || "")
      );
      const copyFlowBtn = createEl("button", "copy-btn copy-btn--sky", "Copy Flow prompt");
      copyFlowBtn.type = "button";
      copyFlowBtn.addEventListener("click", function () {
        copyTextToClipboard(scene.flowPrompt || "", "Copied Scene " + (idx + 1) + " Flow prompt!");
      });
      flowBlock.appendChild(copyFlowBtn);
      card.appendChild(flowBlock);

      stack.appendChild(card);
    });

    // 4. Title, Description & Hashtags with copy buttons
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

    // 5. Delete episode button
    const deleteBtn = createEl("button", "primary-action-btn primary-action-btn--berry", "Delete this episode");
    deleteBtn.type = "button";
    deleteBtn.id = "btn-delete-active-episode";
    deleteBtn.addEventListener("click", function () {
      openDeleteModal(ep.id);
    });
    stack.appendChild(deleteBtn);

    container.appendChild(stack);
  }

  // ---------- Delete Confirmation Modal ----------

  function openDeleteModal(episodeId) {
    const ep = getEpisodeById(episodeId);
    const modal = document.getElementById("delete-modal");
    const textEl = document.getElementById("delete-modal-text");
    if (!ep || !modal) return;

    state.pendingDeleteEpisodeId = episodeId;
    if (textEl) {
      textEl.textContent =
        'Remove "' + (ep.title || "this episode") + '" from My episodes? You can always keep a backup with Export JSON first.';
    }
    modal.hidden = false;
  }

  function closeDeleteModal() {
    const modal = document.getElementById("delete-modal");
    if (modal) modal.hidden = true;
    state.pendingDeleteEpisodeId = null;
  }

  function confirmDeleteEpisode() {
    const targetId = state.pendingDeleteEpisodeId;
    if (!targetId) {
      closeDeleteModal();
      return;
    }

    state.episodes = state.episodes.filter(function (ep) {
      return ep.id !== targetId;
    });
    saveEpisodes();
    renderEpisodes();
    closeDeleteModal();
    showToast("Episode deleted.");

    if (state.currentScreen === "episode" && state.activeEpisodeId === targetId) {
      state.activeEpisodeId = null;
      showScreen("episodes", true);
    }
  }

  // ---------- Backup Export & Import (Part 1 + Part 2 episodes) ----------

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
            state.episodes = normalizeStoredEpisodes(parsed.episodes);
            saveEpisodes();
            updatedEpisodes = true;
          }
        } else if (isValidSeriesBible(parsed)) {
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
        if (state.currentScreen === "new-episode") {
          prepareNewEpisodeScreen();
        } else if (state.currentScreen === "episode") {
          const ep = getEpisodeById(state.activeEpisodeId);
          if (ep) {
            renderEpisodeDetail(ep);
          } else {
            showScreen("episodes", true);
          }
        }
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

    const cancelDeleteBtn = document.getElementById("btn-cancel-delete");
    if (cancelDeleteBtn) {
      cancelDeleteBtn.addEventListener("click", closeDeleteModal);
    }

    const confirmDeleteBtn = document.getElementById("btn-confirm-delete");
    if (confirmDeleteBtn) {
      confirmDeleteBtn.addEventListener("click", confirmDeleteEpisode);
    }

    const deleteModal = document.getElementById("delete-modal");
    if (deleteModal) {
      deleteModal.addEventListener("click", function (event) {
        if (event.target === deleteModal) {
          closeDeleteModal();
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
