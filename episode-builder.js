/* =========================================================
   Pebble Meadow Studio — Part 2 Episode Builder & Validator
   Picks next lesson/place, builds Gemini prompts, parses
   pasted JSON answers, validates rules, builds fix requests
   ========================================================= */

(function (global) {
  "use strict";

  const ALLOWED_SCENE_SECONDS = [4, 6, 8];
  const MIN_TOTAL_SECONDS = 30;
  const MAX_TOTAL_SECONDS = 60;
  const MAX_TITLE_CHARS = 60;

  function normalizeKey(str) {
    return String(str || "").trim().toLowerCase();
  }

  function countWords(text) {
    const cleaned = String(text || "").trim();
    if (!cleaned) return 0;
    return cleaned.split(/\s+/).length;
  }

  function countSentences(text) {
    // Protect common titles like "Mrs. Hedge" or "Mr. Oak" before counting sentence endings.
    const cleaned = String(text || "")
      .trim()
      .replace(/\b(Mrs|Mr|Ms|Dr|St)\./gi, "$1");
    if (!cleaned) return 0;
    const parts = cleaned
      .split(/[.!?]+/)
      .map(function (s) {
        return s.trim();
      })
      .filter(Boolean);
    return parts.length;
  }

  // ---------- Step 1: Pick Least-Used Lesson & Place ----------

  function pickNextLessonAndPlace(seriesBible, episodes) {
    const list = Array.isArray(episodes) ? episodes : [];
    const lessons = Array.isArray(seriesBible && seriesBible.lessons) ? seriesBible.lessons : [];
    const places = Array.isArray(seriesBible && seriesBible.places) ? seriesBible.places : [];

    // Count how many times each lesson was used across saved episodes
    const lessonCounts = {};
    list.forEach(function (ep) {
      const key = normalizeKey(ep && ep.lesson);
      if (key) {
        lessonCounts[key] = (lessonCounts[key] || 0) + 1;
      }
    });

    let chosenLesson = lessons[0] || "sharing";
    let chosenLessonCount = Infinity;
    lessons.forEach(function (lesson) {
      const c = lessonCounts[normalizeKey(lesson)] || 0;
      if (c < chosenLessonCount) {
        chosenLessonCount = c;
        chosenLesson = lesson;
      }
    });
    if (!Number.isFinite(chosenLessonCount)) {
      chosenLessonCount = 0;
    }

    // Count how many times each place was used across saved episodes
    const placeCounts = {};
    list.forEach(function (ep) {
      const key = normalizeKey(ep && ep.place);
      if (key) {
        placeCounts[key] = (placeCounts[key] || 0) + 1;
      }
    });

    let chosenPlace = places[0] || { id: "pebble-meadow", name: "Pebble Meadow", details: "" };
    let chosenPlaceCount = Infinity;
    places.forEach(function (place) {
      const c = placeCounts[normalizeKey(place && place.name)] || 0;
      if (c < chosenPlaceCount) {
        chosenPlaceCount = c;
        chosenPlace = place;
      }
    });
    if (!Number.isFinite(chosenPlaceCount)) {
      chosenPlaceCount = 0;
    }

    return {
      lesson: chosenLesson,
      lessonUsedCount: chosenLessonCount,
      place: chosenPlace,
      placeUsedCount: chosenPlaceCount
    };
  }

  // ---------- Step 1: Build Gemini Story Prompt ----------

  function getJsonTemplateText(pick) {
    const lessonText = (pick && pick.lesson) || "sharing";
    const placeName = (pick && pick.place && pick.place.name) || "Pebble Meadow";

    return JSON.stringify(
      {
        title: "Short episode title under 60 characters",
        summary: "One-line summary of the story plot.",
        description: "First simple sentence about what happens. Second simple sentence about the gentle lesson.",
        hashtags: ["#PebbleMeadow", "#KidsStories", "#Kindness", "#BedtimeStory"],
        lesson: lessonText,
        place: placeName,
        grandpaOakLesson: "One warm, simple lesson line spoken by Grandpa Oak.",
        scenes: [
          {
            sceneNumber: 1,
            durationSeconds: 4,
            narration: "Short friendly line, at most 2 words per second.",
            flowPrompt:
              "Vertical 9:16, soft 3D cartoon, Mimi (curious orange bunny, big round eyes, blue scarf, asks lots of questions.) hops onto the wooden bridge in Pebble Meadow, gentle close-up camera pan, rounded shapes, big eyes, soft light, pastel colours with bright accents, no sharp teeth, claws, dark shadows or scary faces, no speech, no music, no on-screen text."
          }
        ]
      },
      null,
      2
    );
  }

  function buildStoryPrompt(seriesBible, episodes, pick) {
    const list = Array.isArray(episodes) ? episodes : [];
    const mainChars = Array.isArray(seriesBible.mainCharacters) ? seriesBible.mainCharacters : [];
    const suppChars = Array.isArray(seriesBible.supportingCharacters)
      ? seriesBible.supportingCharacters
      : [];

    const mainCharLines = mainChars
      .map(function (c) {
        return "- " + c.name + ": " + c.fixedVisualDescription;
      })
      .join("\n");

    const suppCharLines = suppChars
      .map(function (c) {
        return "- " + c.name + ": " + c.details;
      })
      .join("\n");

    const pastEpisodesBlock =
      list.length === 0
        ? "None yet."
        : list
            .map(function (ep, idx) {
              const title = (ep && ep.title) || "Untitled episode";
              const summary = (ep && ep.summary) || "(no summary saved)";
              return idx + 1 + '. "' + title + '" — ' + summary;
            })
            .join("\n");

    const placeLine = pick.place.details
      ? pick.place.name + " (" + pick.place.details + ")"
      : pick.place.name;

    return [
      "You are writing a new short animated episode for the kids series \"Pebble Meadow\".",
      "",
      "=== SERIES BIBLE ===",
      "World: " + seriesBible.world,
      "Episode place to use: " + placeLine,
      "Episode lesson to teach: " + pick.lesson,
      "",
      "Main characters (COPY THESE FIXED VISUAL DESCRIPTIONS WORD FOR WORD into every scene prompt where the character appears):",
      mainCharLines,
      "",
      "Supporting characters (include Grandpa Oak for the lesson; use others if helpful):",
      suppCharLines,
      "",
      "Narrator voice: " + seriesBible.narrator,
      "Art rules: " + seriesBible.artRules,
      "Music rule: " + seriesBible.musicRule,
      "",
      "=== PAST EPISODES (DO NOT REPEAT ANY PLOT) ===",
      pastEpisodesBlock,
      "",
      "=== STORY REQUIREMENTS ===",
      "1. Write a brand-new gentle story with these 5 beats in order:",
      "   - A 2-second hook at the very start",
      "   - A small, kid-friendly problem (no villains, no monsters, no scary moments)",
      "   - A try (Mimi and/or Toto try to fix it)",
      "   - A kind solution",
      "   - A one-line lesson from Grandpa Oak",
      "2. Use as many scenes as the story needs (usually 4 to 8 scenes).",
      "3. Every scene MUST have durationSeconds of 4, 6, or 8 ONLY.",
      "4. Total duration of all scenes combined MUST be between 30 and 60 seconds.",
      "5. Narration: simple English for a friendly child narrator, short enough to be spoken within each scene (about 2 words per second at most: max 8 words for 4s, max 12 words for 6s, max 16 words for 8s).",
      "6. One Google Flow video prompt (flowPrompt) per scene that includes:",
      "   - Vertical 9:16",
      "   - Soft 3D cartoon style following the Art rules above",
      "   - The FULL FIXED visual description copied word for word for every main character in that scene",
      "   - Clear camera framing/movement and character action",
      "   - Explicitly end with: no speech, no music, no on-screen text",
      "7. Also include:",
      "   - title: under 60 characters",
      "   - description: exactly 2 simple sentences",
      "   - hashtags: 3 to 5 hashtags",
      "   - summary: a one-line story summary",
      "   - grandpaOakLesson: Grandpa Oak's one-line lesson",
      "",
      "=== OUTPUT FORMAT ===",
      "Reply with JSON ONLY (no extra text before or after), using this exact structure:",
      getJsonTemplateText(pick)
    ].join("\n");
  }

  // ---------- Step 3: Character Reference Image Prompts ----------

  function buildReferenceImagePrompts(seriesBible) {
    const mainChars = Array.isArray(seriesBible && seriesBible.mainCharacters)
      ? seriesBible.mainCharacters
      : [];
    const artRules =
      (seriesBible && seriesBible.artRules) ||
      "rounded shapes, big eyes, soft light, pastel colours with bright accents. No sharp teeth, claws, dark shadows or scary faces.";

    return mainChars.map(function (char) {
      return {
        id: char.id || normalizeKey(char.name),
        name: char.name,
        image: char.image || "",
        prompt:
          "Vertical 9:16 character reference image of " +
          char.name +
          ": " +
          char.fixedVisualDescription +
          " Soft 3D cartoon character sheet showing friendly front view and slight side view on a clean soft pastel cream background, " +
          artRules +
          " No speech, no music, no on-screen text."
      };
    });
  }

  // ---------- Part 3: Google AI Studio Voice Prompt ----------

  const VOICE_STYLE_PREFIX =
    "Read aloud in a cheerful, friendly, child-like narrator voice, slow and clear:";

  function buildVoicePrompt(narration) {
    const line = String(narration || "").trim();
    return VOICE_STYLE_PREFIX + "\n\n" + line;
  }

  // ---------- Step 2: Extract & Validate Gemini Answer ----------

  function extractBalancedJsonObjects(text) {
    const results = [];
    let inString = false;
    let escape = false;
    let depth = 0;
    let start = -1;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];

      if (inString) {
        if (escape) {
          escape = false;
        } else if (ch === "\\") {
          escape = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
        continue;
      }

      if (ch === "{") {
        if (depth === 0) {
          start = i;
        }
        depth++;
      } else if (ch === "}") {
        if (depth > 0) {
          depth--;
          if (depth === 0 && start !== -1) {
            results.push(text.slice(start, i + 1));
            start = -1;
          }
        }
      }
    }

    return results;
  }

  function extractJsonFromText(rawText) {
    const text = String(rawText || "").trim();
    if (!text) {
      return {
        ok: false,
        error: "The box is empty. Paste Gemini's answer first."
      };
    }

    // 1. Direct JSON attempt
    try {
      const direct = JSON.parse(text);
      if (direct && typeof direct === "object" && !Array.isArray(direct)) {
        return { ok: true, data: direct };
      }
    } catch (_err) {
      // Continue to fenced / embedded extraction
    }

    // 2. Check inside markdown code fences first (```json ... ``` or ``` ... ```)
    const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
    let match;
    while ((match = fenceRegex.exec(text)) !== null) {
      const block = match[1].trim();
      try {
        const parsed = JSON.parse(block);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return { ok: true, data: parsed };
        }
      } catch (_err) {
        // Try balanced objects inside the fence block
        const nested = extractBalancedJsonObjects(block);
        for (let i = 0; i < nested.length; i++) {
          try {
            const candidate = JSON.parse(nested[i]);
            if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
              return { ok: true, data: candidate };
            }
          } catch (_nestedErr) {
            // Keep trying
          }
        }
      }
    }

    // 3. Scan the full text for any balanced JSON object {...}
    const candidates = extractBalancedJsonObjects(text);
    for (let i = 0; i < candidates.length; i++) {
      try {
        const parsed = JSON.parse(candidates[i]);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return { ok: true, data: parsed };
        }
      } catch (_err) {
        // Keep searching
      }
    }

    // 4. Fallback: handle an unmatched '{' in surrounding prose before the real JSON object
    let searchFrom = 0;
    while (searchFrom < text.length) {
      const braceIdx = text.indexOf("{", searchFrom);
      if (braceIdx === -1) break;
      const subCandidates = extractBalancedJsonObjects(text.slice(braceIdx));
      for (let j = 0; j < subCandidates.length; j++) {
        try {
          const parsed = JSON.parse(subCandidates[j]);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return { ok: true, data: parsed };
          }
        } catch (_subErr) {
          // Keep searching
        }
      }
      searchFrom = braceIdx + 1;
    }

    return {
      ok: false,
      error:
        "I couldn't read valid JSON from that answer. Ask Gemini to send the episode as JSON only."
    };
  }

  function buildFixRequest(errors, pick) {
    const bulletList = errors
      .map(function (msg) {
        return "- " + msg;
      })
      .join("\n");

    return [
      "Please fix the Pebble Meadow episode JSON you just wrote and reply with JSON ONLY (no extra text).",
      "",
      "Please fix these problems:",
      bulletList,
      "",
      "Keep the same story, characters, and fixed character descriptions.",
      "Make sure every scene is 4, 6, or 8 seconds, total time is 30 to 60 seconds, and use this exact JSON format:",
      getJsonTemplateText(pick)
    ].join("\n");
  }

  function validateEpisodeAnswer(rawText, fallbackPick) {
    const extracted = extractJsonFromText(rawText);
    if (!extracted.ok) {
      const errors = [extracted.error];
      return {
        ok: false,
        errors: errors,
        fixRequest: buildFixRequest(errors, fallbackPick)
      };
    }

    const data = extracted.data;
    const errors = [];

    // Title
    const title = typeof data.title === "string" ? data.title.trim() : "";
    if (!title) {
      errors.push("Missing the episode title.");
    } else if (title.length >= MAX_TITLE_CHARS) {
      errors.push(
        "The title is " +
          title.length +
          " characters long. It needs to be under " +
          MAX_TITLE_CHARS +
          " characters."
      );
    }

    // Summary
    const summary = typeof data.summary === "string" ? data.summary.trim() : "";
    if (!summary) {
      errors.push("Missing the one-line story summary.");
    }

    // Description
    const description = typeof data.description === "string" ? data.description.trim() : "";
    if (!description) {
      errors.push("Missing the 2-sentence description.");
    } else {
      const sentenceCount = countSentences(description);
      if (sentenceCount < 2 || sentenceCount > 3) {
        errors.push(
          "The description should be 2 sentences (right now it looks like " +
            sentenceCount +
            " sentence" +
            (sentenceCount === 1 ? "" : "s") +
            ")."
        );
      }
    }

    // Hashtags
    let rawHashtags = [];
    if (Array.isArray(data.hashtags)) {
      rawHashtags = data.hashtags;
    } else if (typeof data.hashtags === "string" && data.hashtags.trim()) {
      rawHashtags = data.hashtags.trim().split(/\s+/);
    }
    const hashtags = rawHashtags
      .map(function (tag) {
        const cleaned = String(tag || "").trim();
        if (!cleaned) return "";
        return cleaned.startsWith("#") ? cleaned : "#" + cleaned;
      })
      .filter(Boolean);

    if (hashtags.length < 3 || hashtags.length > 5) {
      errors.push(
        "Need 3 to 5 hashtags (found " + hashtags.length + ")."
      );
    }

    // Grandpa Oak lesson (optional fallback if missing? Prompt explicitly asks for it)
    const grandpaOakLesson =
      typeof data.grandpaOakLesson === "string" ? data.grandpaOakLesson.trim() : "";
    if (!grandpaOakLesson) {
      errors.push("Missing Grandpa Oak's one-line lesson (grandpaOakLesson).");
    }

    // Scenes
    const rawScenes = Array.isArray(data.scenes) ? data.scenes : null;
    const normalizedScenes = [];
    let totalSeconds = 0;
    let numericTotalSeconds = 0;
    let numericSceneCount = 0;
    let allDurationsValid = true;

    if (!rawScenes || rawScenes.length === 0) {
      errors.push("Missing the scenes list. Add 4 to 8 scenes.");
      allDurationsValid = false;
    } else {
      rawScenes.forEach(function (scene, idx) {
        const num = idx + 1;
        if (!scene || typeof scene !== "object") {
          errors.push("Scene " + num + " is empty or broken.");
          allDurationsValid = false;
          return;
        }

        const rawDuration =
          scene.durationSeconds !== undefined
            ? scene.durationSeconds
            : scene.duration !== undefined
              ? scene.duration
              : scene.lengthSeconds;
        const durationNum = Number(rawDuration);

        if (rawDuration === undefined || rawDuration === null || rawDuration === "" || Number.isNaN(durationNum)) {
          errors.push("Scene " + num + " is missing its length (must be 4, 6, or 8 seconds).");
          allDurationsValid = false;
        } else if (ALLOWED_SCENE_SECONDS.indexOf(durationNum) === -1) {
          errors.push(
            "Scene " + num + " is " + durationNum + " seconds long. Every scene must be 4, 6, or 8 seconds."
          );
          allDurationsValid = false;
          if (durationNum > 0 && Number.isFinite(durationNum)) {
            numericTotalSeconds += durationNum;
            numericSceneCount++;
          }
        } else {
          totalSeconds += durationNum;
          numericTotalSeconds += durationNum;
          numericSceneCount++;
        }

        const narration = typeof scene.narration === "string" ? scene.narration.trim() : "";
        if (!narration) {
          errors.push("Scene " + num + " is missing its narration.");
        } else if (ALLOWED_SCENE_SECONDS.indexOf(durationNum) !== -1) {
          const words = countWords(narration);
          const maxFriendlyWords = durationNum * 2 + 2;
          if (words > maxFriendlyWords) {
            errors.push(
              "Scene " +
                num +
                " narration has " +
                words +
                " words, which is too long for a " +
                durationNum +
                "-second scene (keep it to about " +
                durationNum * 2 +
                " words)."
            );
          }
        }

        const flowPrompt =
          typeof scene.flowPrompt === "string"
            ? scene.flowPrompt.trim()
            : typeof scene.videoPrompt === "string"
              ? scene.videoPrompt.trim()
              : "";
        if (!flowPrompt) {
          errors.push("Scene " + num + " is missing its Google Flow video prompt (flowPrompt).");
        }

        normalizedScenes.push({
          sceneNumber: num,
          durationSeconds: ALLOWED_SCENE_SECONDS.indexOf(durationNum) !== -1 ? durationNum : 6,
          narration: narration,
          flowPrompt: flowPrompt,
          clipDone: false
        });
      });

      const checkedTotal = allDurationsValid ? totalSeconds : numericTotalSeconds;
      if (
        numericSceneCount > 0 &&
        (checkedTotal < MIN_TOTAL_SECONDS || checkedTotal > MAX_TOTAL_SECONDS)
      ) {
        errors.push(
          "Total episode time is " +
            checkedTotal +
            " seconds. It must be between " +
            MIN_TOTAL_SECONDS +
            " and " +
            MAX_TOTAL_SECONDS +
            " seconds."
        );
      }
    }

    if (errors.length > 0) {
      return {
        ok: false,
        errors: errors,
        fixRequest: buildFixRequest(errors, fallbackPick)
      };
    }

    const lesson =
      typeof data.lesson === "string" && data.lesson.trim()
        ? data.lesson.trim()
        : (fallbackPick && fallbackPick.lesson) || "sharing";

    const place =
      typeof data.place === "string" && data.place.trim()
        ? data.place.trim()
        : (fallbackPick && fallbackPick.place && fallbackPick.place.name) || "Pebble Meadow";

    const episode = {
      id: "ep-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
      createdAt: new Date().toISOString(),
      title: title,
      summary: summary,
      description: description,
      hashtags: hashtags,
      lesson: lesson,
      place: place,
      grandpaOakLesson: grandpaOakLesson,
      totalSeconds: totalSeconds,
      scenes: normalizedScenes
    };

    return {
      ok: true,
      episode: episode
    };
  }

  const api = {
    ALLOWED_SCENE_SECONDS: ALLOWED_SCENE_SECONDS,
    MIN_TOTAL_SECONDS: MIN_TOTAL_SECONDS,
    MAX_TOTAL_SECONDS: MAX_TOTAL_SECONDS,
    pickNextLessonAndPlace: pickNextLessonAndPlace,
    buildStoryPrompt: buildStoryPrompt,
    buildReferenceImagePrompts: buildReferenceImagePrompts,
    buildVoicePrompt: buildVoicePrompt,
    extractJsonFromText: extractJsonFromText,
    validateEpisodeAnswer: validateEpisodeAnswer,
    buildFixRequest: buildFixRequest
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  global.PebbleEpisodeBuilder = api;
})(typeof window !== "undefined" ? window : globalThis);
