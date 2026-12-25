/* =========================================================
   Pebble Meadow Studio — Part 3 IndexedDB Media Store
   Stores video clips, voice audio, and episode music in
   IndexedDB (not localStorage), tracks storage used, and
   detects out-of-space (QuotaExceededError) cleanly.
   ========================================================= */

(function (global) {
  "use strict";

  const DB_NAME = "PebbleMeadowMediaDB";
  const DB_VERSION = 1;
  const STORE_NAME = "media";

  let dbPromise = null;

  function makeClipKey(episodeId, sceneIndex) {
    return "ep:" + episodeId + ":scene:" + sceneIndex + ":clip";
  }

  function makeVoiceKey(episodeId, sceneIndex) {
    return "ep:" + episodeId + ":scene:" + sceneIndex + ":voice";
  }

  function makeMusicKey(episodeId) {
    return "ep:" + episodeId + ":music";
  }

  function isQuotaError(err) {
    if (!err) return false;
    const name = String(err.name || "");
    const message = String(err.message || "").toLowerCase();
    return (
      name === "QuotaExceededError" ||
      name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      err.code === 22 ||
      err.code === 1014 ||
      message.indexOf("quota") !== -1 ||
      message.indexOf("disk full") !== -1 ||
      message.indexOf("no space") !== -1
    );
  }

  function openDb() {
    if (dbPromise) return dbPromise;

    dbPromise = new Promise(function (resolve, reject) {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB is not supported in this browser."));
        return;
      }

      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = function (event) {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: "key" });
          store.createIndex("by_episode", "episodeId", { unique: false });
        }
      };

      request.onsuccess = function () {
        resolve(request.result);
      };

      request.onerror = function () {
        dbPromise = null;
        reject(request.error || new Error("Could not open media database."));
      };
    });

    return dbPromise;
  }

  async function saveMediaRecord(record) {
    const db = await openDb();
    return new Promise(function (resolve, reject) {
      let settled = false;
      function finishErr(err) {
        if (settled) return;
        settled = true;
        const wrapped = new Error(
          isQuotaError(err)
            ? "Your phone is out of storage space. Delete media from an older episode or free up space on your phone, then try again."
            : (err && err.message) || "Could not save media file."
        );
        wrapped.isQuotaError = isQuotaError(err);
        reject(wrapped);
      }

      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        store.put(record);

        tx.oncomplete = function () {
          if (settled) return;
          settled = true;
          resolve(record);
        };
        tx.onabort = function () {
          finishErr(tx.error || new Error("Save was cancelled."));
        };
        tx.onerror = function () {
          finishErr(tx.error || new Error("Could not save media."));
        };
      } catch (err) {
        finishErr(err);
      }
    });
  }

  async function deleteMediaByKey(key) {
    const db = await openDb();
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = function () {
        resolve();
      };
      tx.onerror = function () {
        reject(tx.error || new Error("Could not delete media."));
      };
    });
  }

  async function getMediaByKey(key) {
    const db = await openDb();
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = function () {
        resolve(req.result || null);
      };
      req.onerror = function () {
        reject(req.error || new Error("Could not load media file."));
      };
    });
  }

  async function getEpisodeMediaList(episodeId) {
    const db = await openDb();
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(STORE_NAME, "readonly");
      const index = tx.objectStore(STORE_NAME).index("by_episode");
      const req = index.getAll(episodeId);
      req.onsuccess = function () {
        resolve(Array.isArray(req.result) ? req.result : []);
      };
      req.onerror = function () {
        reject(req.error || new Error("Could not load episode media."));
      };
    });
  }

  async function getEpisodeMediaMap(episodeId) {
    const list = await getEpisodeMediaList(episodeId);
    const clips = {};
    const voices = {};
    let music = null;
    let totalBytes = 0;

    list.forEach(function (rec) {
      if (!rec) return;
      totalBytes += Number(rec.size || (rec.blob && rec.blob.size) || 0);
      if (rec.kind === "clip" && typeof rec.sceneIndex === "number") {
        clips[rec.sceneIndex] = rec;
      } else if (rec.kind === "voice" && typeof rec.sceneIndex === "number") {
        voices[rec.sceneIndex] = rec;
      } else if (rec.kind === "music") {
        music = rec;
      }
    });

    return {
      clips: clips,
      voices: voices,
      music: music,
      totalBytes: totalBytes,
      count: list.length
    };
  }

  async function deleteEpisodeMedia(episodeId) {
    const db = await openDb();
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const index = store.index("by_episode");
      const req = index.openKeyCursor(IDBKeyRange.only(episodeId));
      let deletedCount = 0;

      req.onsuccess = function (event) {
        const cursor = event.target.result;
        if (cursor) {
          store.delete(cursor.primaryKey);
          deletedCount++;
          cursor.continue();
        }
      };

      tx.oncomplete = function () {
        resolve(deletedCount);
      };
      tx.onerror = function () {
        reject(tx.error || new Error("Could not delete episode media."));
      };
    });
  }

  async function getAllMediaSummary() {
    const db = await openDb();
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();

      let totalBytes = 0;
      const byEpisode = {};

      req.onsuccess = function (event) {
        const cursor = event.target.result;
        if (!cursor) {
          resolve({ totalBytes: totalBytes, byEpisode: byEpisode });
          return;
        }
        const rec = cursor.value;
        if (rec) {
          const sz = Number(rec.size || (rec.blob && rec.blob.size) || 0);
          totalBytes += sz;
          const epId = rec.episodeId;
          if (epId) {
            if (!byEpisode[epId]) {
              byEpisode[epId] = { clipScenes: {}, voiceScenes: {}, hasMusic: false, totalBytes: 0 };
            }
            byEpisode[epId].totalBytes += sz;
            if (rec.kind === "clip" && typeof rec.sceneIndex === "number") {
              byEpisode[epId].clipScenes[rec.sceneIndex] = true;
            } else if (rec.kind === "voice" && typeof rec.sceneIndex === "number") {
              byEpisode[epId].voiceScenes[rec.sceneIndex] = true;
            } else if (rec.kind === "music") {
              byEpisode[epId].hasMusic = true;
            }
          }
        }
        cursor.continue();
      };

      req.onerror = function () {
        reject(req.error || new Error("Could not calculate storage."));
      };
    });
  }

  async function getStorageEstimate() {
    try {
      if (navigator.storage && typeof navigator.storage.estimate === "function") {
        const est = await navigator.storage.estimate();
        return {
          usage: typeof est.usage === "number" ? est.usage : null,
          quota: typeof est.quota === "number" ? est.quota : null
        };
      }
    } catch (_err) {
      // Ignore if unsupported
    }
    return { usage: null, quota: null };
  }

  // ---------- Media Inspection Helpers ----------

  function isVertical916Dimensions(width, height) {
    if (!width || !height || height <= width) return false;
    const ratio = width / height;
    const target = 9 / 16; // 0.5625
    return Math.abs(ratio - target) <= 0.04;
  }

  function inspectVideoFile(file) {
    return new Promise(function (resolve, reject) {
      const url = URL.createObjectURL(file);
      const video = document.createElement("video");
      video.preload = "metadata";
      video.muted = true;
      video.playsInline = true;

      let settled = false;
      function cleanup() {
        window.clearTimeout(timer);
        video.onloadedmetadata = null;
        video.onerror = null;
        video.removeAttribute("src");
        try {
          video.load();
        } catch (_err) {
          // Ignore
        }
        URL.revokeObjectURL(url);
      }

      const timer = window.setTimeout(function () {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error("Could not read this video file. Please pick an MP4 or WebM video."));
      }, 20000);

      video.onloadedmetadata = function () {
        if (settled) return;
        settled = true;
        const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        const width = video.videoWidth || 0;
        const height = video.videoHeight || 0;
        cleanup();
        resolve({
          duration: duration,
          width: width,
          height: height,
          isVertical916: isVertical916Dimensions(width, height)
        });
      };

      video.onerror = function () {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error("That file could not be opened as a video."));
      };

      video.src = url;
      if (typeof video.load === "function") {
        video.load();
      }
    });
  }

  async function parseWavDurationFast(blob) {
    try {
      if (!blob || blob.size < 44) return null;
      const headSize = Math.min(blob.size, 65536);
      const buf = await blob.slice(0, headSize).arrayBuffer();
      const view = new DataView(buf);
      // Check "RIFF" ... "WAVE"
      if (
        view.getUint32(0, false) !== 0x52494646 ||
        view.getUint32(8, false) !== 0x57415645
      ) {
        return null;
      }

      let offset = 12;
      let byteRate = 0;
      let dataSize = 0;

      while (offset + 8 <= view.byteLength) {
        const chunkId = view.getUint32(offset, false);
        const chunkSize = view.getUint32(offset + 4, true);
        if (chunkId === 0x666d7420 && offset + 8 + 16 <= view.byteLength) {
          // "fmt "
          byteRate = view.getUint32(offset + 16, true);
        } else if (chunkId === 0x64617461) {
          // "data"
          dataSize = chunkSize;
          break;
        }
        offset += 8 + chunkSize + (chunkSize % 2);
      }

      if (byteRate > 0 && dataSize > 0) {
        const dur = dataSize / byteRate;
        if (Number.isFinite(dur) && dur > 0) {
          return dur;
        }
      }
    } catch (_err) {
      // Fall through to browser audio inspection
    }
    return null;
  }

  async function decodeAudioDurationFallback(blob) {
    try {
      const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = OfflineCtx ? new OfflineCtx(1, 1, 44100) : AudioCtx ? new AudioCtx() : null;
      if (!ctx) return null;
      try {
        const buf = await blob.arrayBuffer();
        const decoded = await ctx.decodeAudioData(buf.slice(0));
        return decoded && Number.isFinite(decoded.duration) && decoded.duration > 0
          ? decoded.duration
          : null;
      } finally {
        if (!OfflineCtx && ctx && typeof ctx.close === "function") {
          ctx.close().catch(function () {});
        }
      }
    } catch (_err) {
      return null;
    }
  }

  async function inspectAudioBlob(blob, fallbackDurationSec) {
    // Fast, zero-decoder path for PCM WAV files (avoids browser media-player pool limits)
    const wavDuration = await parseWavDurationFast(blob);
    if (wavDuration !== null) {
      return { duration: wavDuration };
    }

    const metaDuration = await new Promise(function (resolve) {
      const url = URL.createObjectURL(blob);
      const audio = document.createElement("audio");
      audio.preload = "metadata";

      let settled = false;
      function finish(val) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        audio.onloadedmetadata = null;
        audio.ondurationchange = null;
        audio.onerror = null;
        audio.removeAttribute("src");
        try {
          audio.load();
        } catch (_err) {
          // Ignore
        }
        URL.revokeObjectURL(url);
        resolve(val);
      }

      const timer = window.setTimeout(function () {
        finish(null);
      }, 6000);

      function tryRead() {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          finish(audio.duration);
        }
      }

      audio.onloadedmetadata = tryRead;
      audio.ondurationchange = tryRead;
      audio.onerror = function () {
        finish(null);
      };

      audio.src = url;
      if (typeof audio.load === "function") {
        audio.load();
      }
    });

    if (metaDuration !== null) {
      return { duration: metaDuration };
    }

    // Recorded WebM audio in Chrome often reports Infinity in metadata; decode accurately.
    const decodedDur = await decodeAudioDurationFallback(blob);
    if (decodedDur !== null && decodedDur > 0) {
      return { duration: decodedDur };
    }

    if (typeof fallbackDurationSec === "number" && fallbackDurationSec > 0) {
      return { duration: fallbackDurationSec };
    }

    return { duration: 0 };
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return "0 B";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + " MB";
    return (n / (1024 * 1024 * 1024)).toFixed(2) + " GB";
  }

  function formatSeconds(sec) {
    const n = Number(sec);
    if (!Number.isFinite(n) || n <= 0) return "0.0s";
    return n.toFixed(1) + "s";
  }

  const api = {
    makeClipKey: makeClipKey,
    makeVoiceKey: makeVoiceKey,
    makeMusicKey: makeMusicKey,
    isQuotaError: isQuotaError,
    saveMediaRecord: saveMediaRecord,
    deleteMediaByKey: deleteMediaByKey,
    getMediaByKey: getMediaByKey,
    getEpisodeMediaList: getEpisodeMediaList,
    getEpisodeMediaMap: getEpisodeMediaMap,
    deleteEpisodeMedia: deleteEpisodeMedia,
    getAllMediaSummary: getAllMediaSummary,
    getStorageEstimate: getStorageEstimate,
    isVertical916Dimensions: isVertical916Dimensions,
    inspectVideoFile: inspectVideoFile,
    inspectAudioBlob: inspectAudioBlob,
    formatBytes: formatBytes,
    formatSeconds: formatSeconds
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  global.PebbleMediaStore = api;
})(typeof window !== "undefined" ? window : globalThis);
