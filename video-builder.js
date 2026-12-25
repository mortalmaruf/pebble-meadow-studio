/* =========================================================
   Pebble Meadow Studio — Part 4 Browser Video Builder
   Joins scenes, voice audio, optional clip sound, optional
   music, rounded voice-timed captions, and 2s end card into
   a 1080x1920 30fps H.264/AAC MP4 using WebCodecs + mp4-muxer.
   Processes one scene at a time to stay within phone memory.
   ========================================================= */

(function (global) {
  "use strict";

  const OUT_WIDTH = 1080;
  const OUT_HEIGHT = 1920;
  const FPS = 30;
  const END_CARD_SECONDS = 2.0;
  const MAX_TOTAL_SECONDS = 60.0;

  const VOICE_GAIN = 1.0;
  const CLIP_SOUND_GAIN = 0.08; // Very low underneath voice (when enabled)
  const MUSIC_GAIN = 0.16;      // Soft underneath voice with fade-out

  function yieldTick(ms) {
    return new Promise(function (resolve) {
      window.setTimeout(resolve, ms || 0);
    });
  }

  function makeAbortError() {
    const err = new Error("Video build was cancelled.");
    err.isCancelled = true;
    return err;
  }

  function checkAborted(signal) {
    if (signal && signal.aborted) {
      throw makeAbortError();
    }
  }

  // ---------- 1. Timeline Plan & 60-Second Limit Check ----------

  function planEpisodeTimeline(episode, mediaMap) {
    const scenes = Array.isArray(episode && episode.scenes) ? episode.scenes : [];
    if (scenes.length === 0) {
      return {
        ok: false,
        overLimit: false,
        message: "This episode has no scenes to build."
      };
    }

    const items = [];
    let scenesTotal = 0;

    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i];
      const clipRec = mediaMap && mediaMap.clips ? mediaMap.clips[i] : null;
      const voiceRec = mediaMap && mediaMap.voices ? mediaMap.voices[i] : null;
      const sceneNumber = scene.sceneNumber || i + 1;

      if (!clipRec || !voiceRec) {
        return {
          ok: false,
          overLimit: false,
          message: "Scene " + sceneNumber + " needs both a video clip and a voice before building."
        };
      }

      const clipDuration = Number(clipRec.duration) || 0;
      const voiceDuration = Number(voiceRec.duration) || 0;
      const plannedDuration = Number(scene.durationSeconds) || 6;
      const outputDuration = Math.max(clipDuration, voiceDuration);

      if (outputDuration <= 0.1) {
        return {
          ok: false,
          overLimit: false,
          message:
            "Scene " +
            sceneNumber +
            " has an unreadable clip or voice length. Try replacing that file and try again."
        };
      }

      items.push({
        sceneIndex: i,
        sceneNumber: sceneNumber,
        plannedDuration: plannedDuration,
        clipDuration: clipDuration,
        voiceDuration: voiceDuration,
        outputDuration: outputDuration,
        holdLastFrameSeconds: Math.max(0, voiceDuration - clipDuration),
        startTime: scenesTotal,
        narration: String(scene.narration || "").trim()
      });

      scenesTotal += outputDuration;
    }

    const totalDuration = scenesTotal + END_CARD_SECONDS;

    if (totalDuration > MAX_TOTAL_SECONDS + 0.05) {
      const overBy = totalDuration - MAX_TOTAL_SECONDS;

      // Recommend scenes that ran over their planned time first, then longest scenes overall
      const ranked = items
        .map(function (item) {
          const overPlanned = Math.max(0, item.outputDuration - item.plannedDuration);
          let reason = "";
          if (item.voiceDuration > item.clipDuration + 0.1) {
            reason =
              "voice is " +
              item.voiceDuration.toFixed(1) +
              "s, clip is " +
              item.clipDuration.toFixed(1) +
              "s";
          } else if (overPlanned > 0.2) {
            reason =
              "clip is " +
              item.clipDuration.toFixed(1) +
              "s, planned " +
              item.plannedDuration +
              "s";
          } else {
            reason = item.outputDuration.toFixed(1) + "s long";
          }
          return {
            sceneNumber: item.sceneNumber,
            outputDuration: item.outputDuration,
            plannedDuration: item.plannedDuration,
            overPlanned: overPlanned,
            reason: reason
          };
        })
        .sort(function (a, b) {
          if (Math.abs(b.overPlanned - a.overPlanned) > 0.25) {
            return b.overPlanned - a.overPlanned;
          }
          return b.outputDuration - a.outputDuration;
        });

      const suggestions = ranked.slice(0, Math.min(3, ranked.length)).map(function (s) {
        return (
          "Scene " +
          s.sceneNumber +
          " — " +
          s.outputDuration.toFixed(1) +
          "s (" +
          s.reason +
          ")"
        );
      });

      return {
        ok: false,
        overLimit: true,
        totalDuration: totalDuration,
        overBy: overBy,
        scenes: items,
        suggestions: suggestions,
        message:
          "This video would be " +
          totalDuration.toFixed(1) +
          " seconds long (including the 2-second end card), which is " +
          overBy.toFixed(1) +
          " seconds over the 60-second limit. Please shorten at least " +
          overBy.toFixed(1) +
          " seconds across these scenes:"
      };
    }

    return {
      ok: true,
      overLimit: false,
      scenes: items,
      endCardStart: scenesTotal,
      endCardDuration: END_CARD_SECONDS,
      totalDuration: totalDuration
    };
  }

  // ---------- 2. WebCodecs H.264 & AAC Support Probe ----------

  async function checkWebCodecsSupport() {
    if (typeof global.Mp4Muxer === "undefined") {
      return {
        supported: false,
        reason: "The MP4 muxer library failed to load.",
        fallback: "Refresh the page with an internet connection and try again."
      };
    }

    if (
      typeof VideoEncoder === "undefined" ||
      typeof VideoFrame === "undefined" ||
      typeof AudioEncoder === "undefined" ||
      typeof AudioData === "undefined"
    ) {
      return {
        supported: false,
        reason: "This browser does not support WebCodecs video and audio encoding.",
        fallback:
          "Update Chrome on Android to the latest version, try Chrome on a computer, or join your saved clips and voices in a free app like CapCut or YouTube Create."
      };
    }

    // Probe H.264 profiles/levels suitable for 1080x1920 @ 30fps
    const videoCodecs = [
      "avc1.64002A", // High L4.2
      "avc1.640028", // High L4.0
      "avc1.4D402A", // Main L4.2
      "avc1.4D4028", // Main L4.0
      "avc1.42E02A", // Constrained Baseline L4.2
      "avc1.42E028", // Constrained Baseline L4.0
      "avc1.42002A",
      "avc1.420028"
    ];
    const hwModes = ["prefer-hardware", "no-preference", "prefer-software"];

    let chosenVideoConfig = null;
    for (let h = 0; h < hwModes.length && !chosenVideoConfig; h++) {
      for (let c = 0; c < videoCodecs.length && !chosenVideoConfig; c++) {
        const candidate = {
          codec: videoCodecs[c],
          width: OUT_WIDTH,
          height: OUT_HEIGHT,
          bitrate: 5000000,
          framerate: FPS,
          hardwareAcceleration: hwModes[h],
          avc: { format: "avc" }
        };
        try {
          const res = await VideoEncoder.isConfigSupported(candidate);
          if (res && res.supported) {
            chosenVideoConfig = res.config || candidate;
          }
        } catch (_err) {
          // Try next codec candidate
        }
      }
    }

    // Probe AAC audio configs
    const audioCandidates = [
      { codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 },
      { codec: "mp4a.40.2", sampleRate: 44100, numberOfChannels: 2, bitrate: 128000 },
      { codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 1, bitrate: 96000 },
      { codec: "mp4a.40.2", sampleRate: 44100, numberOfChannels: 1, bitrate: 96000 }
    ];

    let chosenAudioConfig = null;
    for (let a = 0; a < audioCandidates.length && !chosenAudioConfig; a++) {
      try {
        const res = await AudioEncoder.isConfigSupported(audioCandidates[a]);
        if (res && res.supported) {
          chosenAudioConfig = res.config || audioCandidates[a];
        }
      } catch (_err) {
        // Try next candidate
      }
    }

    if (!chosenVideoConfig || !chosenAudioConfig) {
      const missing = [];
      if (!chosenVideoConfig) missing.push("H.264 video");
      if (!chosenAudioConfig) missing.push("AAC audio");
      return {
        supported: false,
        missing: missing,
        reason:
          "This phone's browser cannot encode " +
          missing.join(" or ") +
          " for MP4 right now, so a valid video with sound cannot be built here.",
        fallback:
          "Fallback: update Chrome on Android, try building the video in Chrome on a computer (using Export/Import or your clips), or join the clips and voice files in a free editor like CapCut or YouTube Create."
      };
    }

    return {
      supported: true,
      videoConfig: chosenVideoConfig,
      audioConfig: chosenAudioConfig
    };
  }

  // ---------- 3. Captions: 2–5 Words at a Time, Timed to Voice ----------

  function splitIntoCaptionChunks(narration) {
    const words = String(narration || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (words.length === 0) return [];
    if (words.length <= 5) return [words.join(" ")];

    const groups = [];
    let current = [];

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      current.push(w);

      const endsSentence = /[.!?]["']?$/.test(w);
      const endsClause = /[,;:]["']?$/.test(w);
      const remaining = words.length - 1 - i;

      if (current.length >= 5) {
        groups.push(current);
        current = [];
      } else if (endsSentence && current.length >= 2) {
        groups.push(current);
        current = [];
      } else if (endsClause && current.length >= 3 && remaining >= 2) {
        groups.push(current);
        current = [];
      } else if (current.length === 4 && remaining >= 2 && remaining <= 4) {
        groups.push(current);
        current = [];
      } else if (current.length === 3 && remaining === 3) {
        groups.push(current);
        current = [];
      }
    }

    if (current.length > 0) {
      groups.push(current);
    }

    // Rebalance if last chunk is a single orphan word and previous chunk has >= 3 words
    if (groups.length >= 2) {
      const last = groups[groups.length - 1];
      const prev = groups[groups.length - 2];
      if (last.length === 1 && prev.length >= 3) {
        last.unshift(prev.pop());
      } else if (last.length === 1 && prev.length + last.length <= 5) {
        prev.push(last.pop());
        groups.pop();
      }
    }

    return groups.map(function (g) {
      return g.join(" ");
    });
  }

  function computeVoiceEnvelope(audioBuffer) {
    if (!audioBuffer || audioBuffer.length === 0 || audioBuffer.sampleRate <= 0) {
      return { rms: [], hopSec: 0.02, speechStart: 0, speechEnd: 0, peakRms: 0 };
    }

    const sr = audioBuffer.sampleRate;
    const hopSec = 0.02; // 20ms analysis window
    const hopSamples = Math.max(1, Math.floor(sr * hopSec));
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;
    const total = audioBuffer.length;

    const rms = [];
    let peakRms = 0;

    for (let pos = 0; pos < total; pos += hopSamples) {
      const end = Math.min(total, pos + hopSamples);
      let sumSq = 0;
      for (let i = pos; i < end; i++) {
        const s = ch1 ? 0.5 * (ch0[i] + ch1[i]) : ch0[i];
        sumSq += s * s;
      }
      const val = Math.sqrt(sumSq / Math.max(1, end - pos));
      rms.push(val);
      if (val > peakRms) peakRms = val;
    }

    const threshold = Math.max(peakRms * 0.08, 0.008);
    let firstIdx = 0;
    let lastIdx = Math.max(0, rms.length - 1);

    if (peakRms >= 0.005) {
      for (let i = 0; i < rms.length; i++) {
        if (rms[i] >= threshold) {
          firstIdx = i;
          break;
        }
      }
      for (let i = rms.length - 1; i >= 0; i--) {
        if (rms[i] >= threshold) {
          lastIdx = i;
          break;
        }
      }
    }

    const speechStart = Math.max(0, firstIdx * hopSec - 0.04);
    const speechEnd = Math.min(audioBuffer.duration, (lastIdx + 1) * hopSec + 0.08);
    return {
      rms: rms,
      hopSec: hopSec,
      speechStart: speechStart,
      speechEnd: speechEnd > speechStart + 0.2 ? speechEnd : audioBuffer.duration,
      peakRms: peakRms
    };
  }

  function timeCaptionsToVoice(chunks, voiceBuffer, sceneDuration) {
    if (!chunks || chunks.length === 0) return [];

    const env = computeVoiceEnvelope(voiceBuffer);
    const startT = Math.min(env.speechStart, Math.max(0, sceneDuration - 0.5));
    const rawEndT = Math.min(sceneDuration, Math.max(env.speechEnd, startT + 0.5));
    const span = Math.max(0.4, rawEndT - startT);

    // Weight chunks by spoken length (character count + small pause weight)
    const weights = chunks.map(function (txt) {
      const cleaned = txt.replace(/[^a-zA-Z0-9]/g, "");
      const punctBonus = /[.!?]$/.test(txt) ? 4 : /[,;:]$/.test(txt) ? 2 : 0;
      return Math.max(4, cleaned.length + 3 + punctBonus);
    });
    const totalWeight = weights.reduce(function (a, b) {
      return a + b;
    }, 0);

    // Initial proportional boundaries
    const boundaries = [startT];
    let acc = 0;
    for (let i = 0; i < chunks.length - 1; i++) {
      acc += weights[i];
      let targetT = startT + (acc / totalWeight) * span;

      // Gently snap boundary to the quietest nearby voice valley (+/- 0.16s)
      if (env.rms.length > 0 && env.peakRms >= 0.005) {
        const centerIdx = Math.round(targetT / env.hopSec);
        const radius = Math.round(0.16 / env.hopSec);
        let bestIdx = centerIdx;
        let bestVal = Infinity;
        for (
          let j = Math.max(0, centerIdx - radius);
          j <= Math.min(env.rms.length - 1, centerIdx + radius);
          j++
        ) {
          if (env.rms[j] < bestVal) {
            bestVal = env.rms[j];
            bestIdx = j;
          }
        }
        if (bestVal < env.peakRms * 0.35) {
          targetT = bestIdx * env.hopSec;
        }
      }
      boundaries.push(targetT);
    }

    // Hold final caption slightly past speech end (never past scene end) for smooth reading
    const finalEnd = Math.min(sceneDuration - 0.04, rawEndT + 0.35);
    boundaries.push(Math.max(rawEndT, finalEnd));

    // Enforce minimum duration per caption chunk to prevent flashing
    const minChunkDur = Math.min(0.65, (boundaries[boundaries.length - 1] - startT) / chunks.length);
    for (let i = 1; i < boundaries.length - 1; i++) {
      const minAllowed = boundaries[i - 1] + minChunkDur;
      const maxAllowed = boundaries[boundaries.length - 1] - minChunkDur * (boundaries.length - 1 - i);
      if (boundaries[i] < minAllowed) boundaries[i] = minAllowed;
      if (boundaries[i] > maxAllowed) boundaries[i] = maxAllowed;
    }

    // Build contiguous (zero-gap) caption intervals so captions never flash or blink
    const schedule = [];
    for (let i = 0; i < chunks.length; i++) {
      schedule.push({
        text: chunks[i],
        start: boundaries[i],
        end: boundaries[i + 1]
      });
    }
    return schedule;
  }

  function findActiveCaption(schedule, localTime) {
    if (!schedule || schedule.length === 0) return "";
    for (let i = 0; i < schedule.length; i++) {
      if (localTime >= schedule[i].start && localTime < schedule[i].end) {
        return schedule[i].text;
      }
    }
    return "";
  }

  // ---------- 4. Audio Decoding & Anti-Distortion Mixing ----------

  async function decodeAudioBlob(blob, targetSampleRate) {
    const OfflineCtx = global.OfflineAudioContext || global.webkitOfflineAudioContext;
    if (!OfflineCtx) {
      throw new Error("Audio decoding is not available in this browser.");
    }
    const arrayBuf = await blob.arrayBuffer();
    const decoderCtx = new OfflineCtx(2, 1, targetSampleRate);
    const decoded = await decoderCtx.decodeAudioData(arrayBuf.slice(0));

    if (decoded.sampleRate === targetSampleRate) {
      return decoded;
    }

    // Resample cleanly to encoder sample rate using OfflineAudioContext
    const outLength = Math.max(1, Math.ceil(decoded.duration * targetSampleRate));
    const resampleCtx = new OfflineCtx(
      Math.min(2, Math.max(1, decoded.numberOfChannels)),
      outLength,
      targetSampleRate
    );
    const src = resampleCtx.createBufferSource();
    src.buffer = decoded;
    src.connect(resampleCtx.destination);
    src.start(0);
    return await resampleCtx.startRendering();
  }

  function mixBufferIntoStereo(srcBuf, mixL, mixR, startSample, maxSamples, gain, fadeInSamples, fadeOutSamples) {
    if (!srcBuf || srcBuf.length === 0) return;
    const ch0 = srcBuf.getChannelData(0);
    const ch1 = srcBuf.numberOfChannels > 1 ? srcBuf.getChannelData(1) : ch0;
    const copyLen = Math.min(srcBuf.length, maxSamples, mixL.length - startSample);
    if (copyLen <= 0) return;

    for (let i = 0; i < copyLen; i++) {
      let env = 1.0;
      if (fadeInSamples > 0 && i < fadeInSamples) {
        env *= i / fadeInSamples;
      }
      if (fadeOutSamples > 0 && i >= copyLen - fadeOutSamples) {
        env *= Math.max(0, (copyLen - 1 - i) / fadeOutSamples);
      }
      const g = gain * env;
      const dst = startSample + i;
      mixL[dst] += ch0[i] * g;
      mixR[dst] += ch1[i] * g;
    }
  }

  function applySoftLimiter(mixL, mixR) {
    let peak = 0;
    const threshold = 0.85;
    const headroom = 0.10; // Ceiling approaches 0.95 smoothly with zero clipping

    for (let i = 0; i < mixL.length; i++) {
      let l = mixL[i];
      let r = mixR[i];
      const al = Math.abs(l);
      const ar = Math.abs(r);

      if (al > threshold) {
        l = Math.sign(l) * (threshold + headroom * Math.tanh((al - threshold) / headroom));
        mixL[i] = l;
      }
      if (ar > threshold) {
        r = Math.sign(r) * (threshold + headroom * Math.tanh((ar - threshold) / headroom));
        mixR[i] = r;
      }

      const m = Math.max(Math.abs(l), Math.abs(r));
      if (m > peak) peak = m;
    }

    return peak;
  }

  function computeVoiceAutoGain(audioBuffer) {
    if (!audioBuffer || audioBuffer.length === 0) return VOICE_GAIN;
    let peak = 0;
    for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
      const data = audioBuffer.getChannelData(c);
      for (let i = 0; i < data.length; i++) {
        const a = Math.abs(data[i]);
        if (a > peak) peak = a;
      }
    }
    if (peak < 0.001) return VOICE_GAIN;
    // Gently boost quiet voice recordings (up to 2x), or tame hot voice to 0.88 peak
    const targetPeak = 0.86;
    const factor = targetPeak / peak;
    return Math.min(2.0, Math.max(0.5, factor)) * VOICE_GAIN;
  }

  // ---------- 5. Canvas Drawing: Crop, Captions, & 2s End Card ----------

  function drawRoundedRectPath(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  function wrapCanvasLines(ctx, text, maxWidth) {
    const words = String(text || "").trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const lines = [];
    let current = words[0];

    for (let i = 1; i < words.length; i++) {
      const test = current + " " + words[i];
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
    return lines;
  }

  function drawVideoCover(ctx, videoEl) {
    const vw = videoEl.videoWidth || OUT_WIDTH;
    const vh = videoEl.videoHeight || OUT_HEIGHT;
    const scale = Math.max(OUT_WIDTH / vw, OUT_HEIGHT / vh);
    const drawW = vw * scale;
    const drawH = vh * scale;
    const dx = (OUT_WIDTH - drawW) / 2;
    const dy = (OUT_HEIGHT - drawH) / 2;

    ctx.fillStyle = "#1F1915";
    ctx.fillRect(0, 0, OUT_WIDTH, OUT_HEIGHT);
    ctx.drawImage(videoEl, dx, dy, drawW, drawH);
  }

  function drawCaption(ctx, text) {
    if (!text) return;

    ctx.save();
    ctx.font = '700 58px "Fredoka", "Nunito", ui-rounded, system-ui, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // YouTube Shorts safe zone:
    // Keep right edge <= 880px (clear of Like/Comment/Share buttons on right)
    // Keep bottom edge <= 1420px (well above channel/title/subscribe overlay at bottom)
    const centerX = 490;
    const maxTextWidth = 680;
    const lines = wrapCanvasLines(ctx, text, maxTextWidth);
    const lineHeight = 72;

    let widest = 0;
    for (let i = 0; i < lines.length; i++) {
      const m = ctx.measureText(lines[i]).width;
      if (m > widest) widest = m;
    }

    const padX = 42;
    const padY = 26;
    const boxW = Math.min(760, widest + padX * 2);
    const boxH = lines.length * lineHeight + padY * 2;
    const boxX = Math.max(60, centerX - boxW / 2);
    const boxBottomY = 1410;
    const boxY = boxBottomY - boxH;

    // Soft rounded cocoa pill with subtle warm rim
    ctx.shadowColor = "rgba(30, 20, 12, 0.35)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, 34);
    ctx.fillStyle = "rgba(44, 31, 22, 0.82)";
    ctx.fill();

    ctx.shadowColor = "transparent";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(255, 244, 219, 0.55)";
    ctx.stroke();

    // Crisp warm cream rounded caption text
    ctx.fillStyle = "#FFFDF8";
    const startTextY = boxY + padY + lineHeight / 2;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], boxX + boxW / 2, startTextY + i * lineHeight);
    }

    ctx.restore();
  }

  function loadImageAsset(src) {
    return new Promise(function (resolve) {
      if (!src) {
        resolve(null);
        return;
      }
      const img = new Image();
      img.onload = function () {
        resolve(img);
      };
      img.onerror = function () {
        resolve(null);
      };
      img.src = src;
    });
  }

  function drawCirclePortrait(ctx, img, cx, cy, radius, ringColor) {
    ctx.save();
    // Outer soft ring
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 12, 0, Math.PI * 2);
    ctx.fillStyle = ringColor;
    ctx.shadowColor = "rgba(108, 82, 52, 0.18)";
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 8;
    ctx.fill();

    ctx.shadowColor = "transparent";
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = "#FFFBF2";
    ctx.fill();

    if (img) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius - 4, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, cx - radius, cy - radius, radius * 2, radius * 2);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawLessonJarLeaf(ctx, cx, cy) {
    ctx.save();
    ctx.translate(cx, cy);

    // Warm glow behind the Lesson Jar leaf
    const glow = ctx.createRadialGradient(0, 0, 12, 0, 0, 118);
    glow.addColorStop(0, "rgba(255, 222, 118, 0.72)");
    glow.addColorStop(1, "rgba(255, 222, 118, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, 118, 0, Math.PI * 2);
    ctx.fill();

    // Cute rounded glass Lesson Jar
    drawRoundedRectPath(ctx, -64, -56, 128, 134, 34);
    ctx.fillStyle = "rgba(255, 253, 245, 0.90)";
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#8AC7A3";
    ctx.stroke();

    // Wooden jar lid
    drawRoundedRectPath(ctx, -48, -78, 96, 28, 12);
    ctx.fillStyle = "#E6B17A";
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#B87A42";
    ctx.stroke();

    // Glowing golden-green Lesson Jar leaf inside
    ctx.save();
    ctx.translate(0, 12);
    ctx.rotate(-0.22);
    ctx.beginPath();
    ctx.moveTo(0, -42);
    ctx.bezierCurveTo(36, -24, 40, 22, 0, 42);
    ctx.bezierCurveTo(-40, 22, -36, -24, 0, -42);
    ctx.closePath();
    const leafGrad = ctx.createLinearGradient(-25, -40, 25, 40);
    leafGrad.addColorStop(0, "#A9E58B");
    leafGrad.addColorStop(1, "#52B788");
    ctx.fillStyle = leafGrad;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#2D6A4F";
    ctx.stroke();

    // Leaf vein
    ctx.beginPath();
    ctx.moveTo(0, -28);
    ctx.lineTo(0, 34);
    ctx.moveTo(0, -6);
    ctx.lineTo(14, -14);
    ctx.moveTo(0, 10);
    ctx.lineTo(-14, 2);
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#E9F9E1";
    ctx.stroke();
    ctx.restore();

    // Two gentle sparkles
    ctx.fillStyle = "#FFD166";
    ctx.beginPath();
    ctx.arc(-84, -36, 9, 0, Math.PI * 2);
    ctx.arc(86, -18, 7, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function renderEndCardBaseCanvas(episode, mimiImg, totoImg) {
    const c = document.createElement("canvas");
    c.width = OUT_WIDTH;
    c.height = OUT_HEIGHT;
    const ctx = c.getContext("2d");

    // Soft sunlit meadow sky-to-cream gradient
    const bg = ctx.createLinearGradient(0, 0, 0, OUT_HEIGHT);
    bg.addColorStop(0, "#FFF6DE");
    bg.addColorStop(0.55, "#FFFDF5");
    bg.addColorStop(1, "#DCF6E6");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, OUT_WIDTH, OUT_HEIGHT);

    // Warm sun glow top-right
    const sun = ctx.createRadialGradient(880, 220, 30, 880, 220, 320);
    sun.addColorStop(0, "rgba(255, 218, 117, 0.55)");
    sun.addColorStop(1, "rgba(255, 218, 117, 0)");
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, OUT_WIDTH, OUT_HEIGHT);

    // Gentle rounded hills at bottom
    ctx.fillStyle = "#B9E8CA";
    ctx.beginPath();
    ctx.ellipse(240, 1860, 560, 240, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#9EDBB5";
    ctx.beginPath();
    ctx.ellipse(860, 1880, 540, 220, 0, 0, Math.PI * 2);
    ctx.fill();

    // Mimi & Toto circular portraits side by side
    drawCirclePortrait(ctx, mimiImg, 360, 440, 138, "#FFD68A");
    drawCirclePortrait(ctx, totoImg, 720, 440, 138, "#9CE2B7");

    // "Mimi & Toto" title
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = '700 88px "Fredoka", "Nunito", ui-rounded, system-ui, sans-serif';
    ctx.fillStyle = "#3A2D24";
    ctx.fillText("Mimi & Toto", OUT_WIDTH / 2, 680);

    // Subtitle
    ctx.font = '700 36px "Nunito", ui-rounded, system-ui, sans-serif';
    ctx.fillStyle = "#6C5849";
    ctx.fillText("Pebble Meadow", OUT_WIDTH / 2, 752);

    // Lesson Jar leaf
    drawLessonJarLeaf(ctx, OUT_WIDTH / 2, 925);

    // Grandpa Oak's lesson card (kept clear of YouTube Shorts right & bottom buttons)
    const cardW = 820;
    const cardX = (OUT_WIDTH - cardW) / 2;
    const cardY = 1065;

    ctx.font = '700 50px "Fredoka", "Nunito", ui-rounded, system-ui, sans-serif';
    const lessonText =
      (episode && episode.grandpaOakLesson) ||
      (episode && episode.lesson ? "Today's lesson: " + episode.lesson : "Be kind in Pebble Meadow.");
    const lines = wrapCanvasLines(ctx, lessonText, cardW - 110);
    const lineHeight = 66;
    const cardH = Math.max(250, 135 + lines.length * lineHeight + 48);

    ctx.save();
    ctx.shadowColor = "rgba(108, 82, 52, 0.14)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, 42);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.restore();

    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, 42);
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#F0CFA0";
    ctx.stroke();

    // Label pill inside card
    drawRoundedRectPath(ctx, OUT_WIDTH / 2 - 220, cardY + 34, 440, 56, 28);
    ctx.fillStyle = "#FFF1BD";
    ctx.fill();

    ctx.font = '700 30px "Fredoka", "Nunito", ui-rounded, system-ui, sans-serif';
    ctx.fillStyle = "#5D4204";
    ctx.fillText("GRANDPA OAK'S LESSON", OUT_WIDTH / 2, cardY + 63);

    // Lesson lines
    ctx.font = '600 50px "Fredoka", "Nunito", ui-rounded, system-ui, sans-serif';
    ctx.fillStyle = "#3A2D24";
    const textStartY = cardY + 135 + lineHeight / 2;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], OUT_WIDTH / 2, textStartY + i * lineHeight);
    }

    return c;
  }

  // ---------- 6. Deterministic Video Seeking Helper ----------

  function loadVideoElement(blob) {
    return new Promise(function (resolve, reject) {
      const url = URL.createObjectURL(blob);
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";

      let settled = false;
      function cleanupListeners() {
        window.clearTimeout(timer);
        video.onloadeddata = null;
        video.onerror = null;
      }

      const timer = window.setTimeout(function () {
        if (settled) return;
        settled = true;
        cleanupListeners();
        URL.revokeObjectURL(url);
        reject(new Error("Timed out opening a scene video clip."));
      }, 20000);

      video.onloadeddata = function () {
        if (settled) return;
        settled = true;
        cleanupListeners();
        resolve({ video: video, url: url });
      };

      video.onerror = function () {
        if (settled) return;
        settled = true;
        cleanupListeners();
        URL.revokeObjectURL(url);
        reject(new Error("Could not decode one of the video clips."));
      };

      video.src = url;
      video.load();
    });
  }

  function releaseVideoElement(handle) {
    if (!handle) return;
    try {
      handle.video.pause();
      handle.video.removeAttribute("src");
      handle.video.load();
    } catch (_err) {
      // Ignore
    }
    try {
      URL.revokeObjectURL(handle.url);
    } catch (_err) {
      // Ignore
    }
  }

  function seekVideoTo(video, targetSec) {
    return new Promise(function (resolve) {
      const safeTarget = Math.max(0, Math.min(targetSec, Math.max(0, (video.duration || targetSec) - 0.015)));
      if (Math.abs(video.currentTime - safeTarget) < 0.008 && video.readyState >= 2) {
        resolve();
        return;
      }

      let done = false;
      function finish() {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        video.removeEventListener("seeked", onSeeked);
        resolve();
      }
      function onSeeked() {
        finish();
      }

      const timer = window.setTimeout(finish, 1200);
      video.addEventListener("seeked", onSeeked, { once: true });
      try {
        video.currentTime = safeTarget;
      } catch (_err) {
        finish();
      }
    });
  }

  // ---------- 7. Main Build Pipeline (One Scene at a Time) ----------

  async function buildEpisodeMp4(options) {
    const episode = options.episode;
    const mediaMap = options.mediaMap;
    const store = options.store || global.PebbleMediaStore;
    const includeClipSound = Boolean(options.includeClipSound);
    const signal = options.signal || null;
    const onProgress = typeof options.onProgress === "function" ? options.onProgress : function () {};

    onProgress(1, "Checking video & audio support...");
    checkAborted(signal);

    // 1. Validate timeline & 60s limit
    const plan = planEpisodeTimeline(episode, mediaMap);
    if (!plan.ok) {
      const err = new Error(plan.message);
      err.overLimit = Boolean(plan.overLimit);
      err.suggestions = plan.suggestions || [];
      throw err;
    }

    // 2. Probe WebCodecs H.264 + AAC support
    const support = await checkWebCodecsSupport();
    if (!support.supported) {
      const err = new Error(support.reason);
      err.isUnsupportedCodec = true;
      err.fallback = support.fallback;
      throw err;
    }

    const videoConfig = support.videoConfig;
    const audioConfig = support.audioConfig;
    const sampleRate = audioConfig.sampleRate || 48000;
    const numChannels = audioConfig.numberOfChannels || 2;
    const totalDuration = plan.totalDuration;
    const totalSamples = Math.ceil(totalDuration * sampleRate);

    // 3. Mix audio one scene at a time + build voice-timed captions
    let mixL = new Float32Array(totalSamples);
    let mixR = new Float32Array(totalSamples);
    const captionSchedules = [];
    const totalScenes = plan.scenes.length;

    for (let i = 0; i < totalScenes; i++) {
      checkAborted(signal);
      const item = plan.scenes[i];
      onProgress(
        4 + Math.round((i / totalScenes) * 14),
        "Mixing audio for Scene " + item.sceneNumber + " of " + totalScenes + "..."
      );

      const startSample = Math.floor(item.startTime * sampleRate);
      const maxSceneSamples = Math.ceil(item.outputDuration * sampleRate);

      // Load ONE scene's voice from IndexedDB
      const voiceRec = await store.getMediaByKey(store.makeVoiceKey(episode.id, item.sceneIndex));
      if (!voiceRec || !voiceRec.blob) {
        throw new Error("Scene " + item.sceneNumber + " voice file could not be loaded.");
      }

      let voiceBuf = null;
      try {
        voiceBuf = await decodeAudioBlob(voiceRec.blob, sampleRate);
      } catch (_err) {
        throw new Error(
          "Could not decode the voice audio for Scene " +
            item.sceneNumber +
            ". Try replacing it with an MP3, WAV, or M4A file."
        );
      }

      const chunks = splitIntoCaptionChunks(item.narration);
      captionSchedules.push(timeCaptionsToVoice(chunks, voiceBuf, item.outputDuration));

      const voiceGain = computeVoiceAutoGain(voiceBuf);
      mixBufferIntoStereo(
        voiceBuf,
        mixL,
        mixR,
        startSample,
        maxSceneSamples,
        voiceGain,
        Math.floor(0.015 * sampleRate),
        Math.floor(0.025 * sampleRate)
      );
      voiceBuf = null; // Free immediately

      // Optional very low clip sound (if toggle ON and clip has an audio track)
      if (includeClipSound) {
        const clipRec = await store.getMediaByKey(store.makeClipKey(episode.id, item.sceneIndex));
        if (clipRec && clipRec.blob) {
          try {
            const clipAudioBuf = await decodeAudioBlob(clipRec.blob, sampleRate);
            const clipMaxSamples = Math.ceil(item.clipDuration * sampleRate);
            mixBufferIntoStereo(
              clipAudioBuf,
              mixL,
              mixR,
              startSample,
              Math.min(maxSceneSamples, clipMaxSamples),
              CLIP_SOUND_GAIN,
              Math.floor(0.03 * sampleRate),
              Math.floor(0.08 * sampleRate)
            );
          } catch (_silentClipErr) {
            // Normal for silent Google Flow clips (no audio track)
          }
        }
      }
      await yieldTick(0);
    }

    // Optional user-supplied background music (soft underneath with 2s fade-out across end card)
    checkAborted(signal);
    const musicRec = await store.getMediaByKey(store.makeMusicKey(episode.id));
    if (musicRec && musicRec.blob) {
      onProgress(19, "Mixing background music...");
      try {
        const musicBuf = await decodeAudioBlob(musicRec.blob, sampleRate);
        if (musicBuf && musicBuf.length > 0) {
          const mCh0 = musicBuf.getChannelData(0);
          const mCh1 = musicBuf.numberOfChannels > 1 ? musicBuf.getChannelData(1) : mCh0;
          const mLen = musicBuf.length;
          const fadeInSamples = Math.floor(0.5 * sampleRate);
          const fadeOutSamples = Math.floor(END_CARD_SECONDS * sampleRate);
          const fadeOutStart = Math.max(0, totalSamples - fadeOutSamples);

          for (let s = 0; s < totalSamples; s++) {
            const srcIdx = s % mLen;
            let env = 1.0;
            if (s < fadeInSamples) {
              env *= s / Math.max(1, fadeInSamples);
            }
            if (s >= fadeOutStart) {
              const t = (s - fadeOutStart) / Math.max(1, fadeOutSamples);
              // Smooth cosine fade-out to silence at end of end card
              env *= 0.5 * (1 + Math.cos(Math.PI * Math.min(1, t)));
            }
            const g = MUSIC_GAIN * env;
            mixL[s] += mCh0[srcIdx] * g;
            mixR[s] += mCh1[srcIdx] * g;
          }
        }
      } catch (_musicErr) {
        throw new Error(
          "Could not decode your background music file. Try replacing it with an MP3 or WAV file, or remove it."
        );
      }
    }

    // Apply soft-knee limiter (zero clipping / zero distortion) & verify non-silent audio
    const peakAudio = applySoftLimiter(mixL, mixR);
    if (peakAudio < 0.0005) {
      throw new Error(
        "The mixed audio track came out completely silent, so I stopped before creating a silent video. Please check your voice recordings and try again."
      );
    }

    // 4. Create MP4 Muxer + WebCodecs Encoders
    checkAborted(signal);
    onProgress(22, "Starting MP4 encoder...");

    const target = new global.Mp4Muxer.ArrayBufferTarget();
    const muxer = new global.Mp4Muxer.Muxer({
      target: target,
      video: {
        codec: "avc",
        width: OUT_WIDTH,
        height: OUT_HEIGHT
      },
      audio: {
        codec: "aac",
        numberOfChannels: numChannels,
        sampleRate: sampleRate
      },
      fastStart: "in-memory",
      firstTimestampBehavior: "offset"
    });

    let encodedVideoChunks = 0;
    let encodedAudioChunks = 0;
    let encoderFailure = null;

    const videoEncoder = new VideoEncoder({
      output: function (chunk, meta) {
        encodedVideoChunks++;
        muxer.addVideoChunk(chunk, meta);
      },
      error: function (err) {
        encoderFailure = err || new Error("Video encoder failed.");
      }
    });

    const audioEncoder = new AudioEncoder({
      output: function (chunk, meta) {
        encodedAudioChunks++;
        muxer.addAudioChunk(chunk, meta);
      },
      error: function (err) {
        encoderFailure = err || new Error("Audio encoder failed.");
      }
    });

    let activeVideoHandle = null;

    try {
      videoEncoder.configure(videoConfig);
      audioEncoder.configure(audioConfig);

      // 5. Encode AAC Audio First, then free PCM arrays to keep phone memory low
      onProgress(24, "Encoding AAC audio...");
      const chunkFrames = 9600; // 0.2s chunks
      for (let pos = 0; pos < totalSamples; pos += chunkFrames) {
        checkAborted(signal);
        if (encoderFailure) throw encoderFailure;

        const frames = Math.min(chunkFrames, totalSamples - pos);
        let planar;
        if (numChannels === 2) {
          planar = new Float32Array(frames * 2);
          planar.set(mixL.subarray(pos, pos + frames), 0);
          planar.set(mixR.subarray(pos, pos + frames), frames);
        } else {
          planar = new Float32Array(frames);
          for (let k = 0; k < frames; k++) {
            planar[k] = 0.5 * (mixL[pos + k] + mixR[pos + k]);
          }
        }

        const audioData = new AudioData({
          format: "f32-planar",
          sampleRate: sampleRate,
          numberOfFrames: frames,
          numberOfChannels: numChannels,
          timestamp: Math.round((pos / sampleRate) * 1e6),
          data: planar
        });

        audioEncoder.encode(audioData);
        audioData.close();

        while (audioEncoder.encodeQueueSize > 16) {
          checkAborted(signal);
          await yieldTick(8);
        }
      }

      await audioEncoder.flush();
      if (encoderFailure) throw encoderFailure;

      // Free mixed PCM buffers before heavy 1080p video encoding
      mixL = null;
      mixR = null;

      // 6. Encode Video One Scene at a Time (1080x1920 @ 30fps)
      const mainCanvas = document.createElement("canvas");
      mainCanvas.width = OUT_WIDTH;
      mainCanvas.height = OUT_HEIGHT;
      const mainCtx = mainCanvas.getContext("2d", { alpha: false });

      const lastFrameCanvas = document.createElement("canvas");
      lastFrameCanvas.width = OUT_WIDTH;
      lastFrameCanvas.height = OUT_HEIGHT;
      const lastFrameCtx = lastFrameCanvas.getContext("2d", { alpha: false });

      const totalVideoFrames = Math.round(totalDuration * FPS);
      let globalFrame = 0;

      for (let i = 0; i < totalScenes; i++) {
        checkAborted(signal);
        if (encoderFailure) throw encoderFailure;

        const item = plan.scenes[i];
        const captionSchedule = captionSchedules[i];
        const clipRec = await store.getMediaByKey(store.makeClipKey(episode.id, item.sceneIndex));
        if (!clipRec || !clipRec.blob) {
          throw new Error("Scene " + item.sceneNumber + " video clip could not be loaded.");
        }

        activeVideoHandle = await loadVideoElement(clipRec.blob);
        const videoEl = activeVideoHandle.video;
        const realClipDur = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : item.clipDuration;

        const sceneEndGlobalFrame = Math.round((item.startTime + item.outputDuration) * FPS);
        const sceneFrameCount = Math.max(1, sceneEndGlobalFrame - globalFrame);
        let capturedHoldFrame = false;

        for (let f = 0; f < sceneFrameCount; f++) {
          checkAborted(signal);
          if (encoderFailure) throw encoderFailure;

          const localTime = f / FPS;
          const isHoldingLastFrame = localTime >= realClipDur - 0.03;

          if (!isHoldingLastFrame) {
            await seekVideoTo(videoEl, localTime);
            drawVideoCover(mainCtx, videoEl);
            // Keep lastFrameCanvas updated so hold-last-frame & end-card crossfade are seamless
            lastFrameCtx.drawImage(mainCanvas, 0, 0);
          } else {
            if (!capturedHoldFrame) {
              await seekVideoTo(videoEl, Math.max(0, realClipDur - 0.04));
              drawVideoCover(lastFrameCtx, videoEl);
              capturedHoldFrame = true;
            }
            mainCtx.drawImage(lastFrameCanvas, 0, 0);
          }

          const captionText = findActiveCaption(captionSchedule, localTime);
          if (captionText) {
            drawCaption(mainCtx, captionText);
          }

          const tsUs = Math.round((globalFrame * 1e6) / FPS);
          const nextTsUs = Math.round(((globalFrame + 1) * 1e6) / FPS);
          const frame = new VideoFrame(mainCanvas, {
            timestamp: tsUs,
            duration: Math.max(1, nextTsUs - tsUs)
          });

          const isKeyFrame = f === 0 || globalFrame % (FPS * 2) === 0;
          videoEncoder.encode(frame, { keyFrame: isKeyFrame });
          frame.close();
          globalFrame++;

          while (videoEncoder.encodeQueueSize > 6) {
            checkAborted(signal);
            await yieldTick(8);
          }

          if (f % 5 === 0 || f === sceneFrameCount - 1) {
            const pct = 30 + Math.round((globalFrame / Math.max(1, totalVideoFrames)) * 62);
            onProgress(
              Math.min(92, pct),
              "Rendering Scene " + item.sceneNumber + " of " + totalScenes + "..."
            );
            await yieldTick(0);
          }
        }

        // Release current scene's video decoder & blob before loading the next scene
        releaseVideoElement(activeVideoHandle);
        activeVideoHandle = null;
      }

      // 7. Encode 2-Second End Card ("Mimi & Toto", Lesson Jar leaf, Grandpa Oak's lesson)
      checkAborted(signal);
      onProgress(93, "Rendering 2-second end card...");

      const images = await Promise.all([
        loadImageAsset("./assets/mimi-mascot.jpg"),
        loadImageAsset("./assets/toto-turtle.jpg")
      ]);
      const endCardCanvas = renderEndCardBaseCanvas(episode, images[0], images[1]);
      const endCardFrames = Math.max(1, totalVideoFrames - globalFrame);
      const fadeFrames = Math.min(10, endCardFrames); // Smooth 0.33s fade-in, no harsh flash

      for (let ef = 0; ef < endCardFrames; ef++) {
        checkAborted(signal);
        if (encoderFailure) throw encoderFailure;

        if (ef < fadeFrames) {
          mainCtx.drawImage(lastFrameCanvas, 0, 0);
          mainCtx.save();
          mainCtx.globalAlpha = (ef + 1) / fadeFrames;
          mainCtx.drawImage(endCardCanvas, 0, 0);
          mainCtx.restore();
        } else {
          mainCtx.drawImage(endCardCanvas, 0, 0);
        }

        const tsUs = Math.round((globalFrame * 1e6) / FPS);
        const nextTsUs = Math.round(((globalFrame + 1) * 1e6) / FPS);
        const frame = new VideoFrame(mainCanvas, {
          timestamp: tsUs,
          duration: Math.max(1, nextTsUs - tsUs)
        });

        videoEncoder.encode(frame, { keyFrame: ef === 0 });
        frame.close();
        globalFrame++;

        while (videoEncoder.encodeQueueSize > 6) {
          checkAborted(signal);
          await yieldTick(8);
        }
      }

      // 8. Finalize MP4
      onProgress(97, "Finishing MP4 file...");
      await videoEncoder.flush();
      if (encoderFailure) throw encoderFailure;

      muxer.finalize();

      if (encodedVideoChunks === 0 || encodedAudioChunks === 0) {
        throw new Error(
          "The browser did not output both H.264 video and AAC audio chunks. Try Chrome on another device or join your clips in CapCut or YouTube Create."
        );
      }

      const buffer = target.buffer;
      if (!buffer || buffer.byteLength < 1024) {
        throw new Error("The generated MP4 file was empty or broken.");
      }

      const finalBlob = new Blob([buffer], { type: "video/mp4" });
      onProgress(100, "Video ready!");

      return {
        blob: finalBlob,
        size: finalBlob.size,
        duration: globalFrame / FPS,
        width: OUT_WIDTH,
        height: OUT_HEIGHT,
        fps: FPS,
        audioSampleRate: sampleRate,
        audioChannels: numChannels
      };
    } finally {
      releaseVideoElement(activeVideoHandle);
      activeVideoHandle = null;
      try {
        if (videoEncoder.state !== "closed") videoEncoder.close();
      } catch (_err) {
        // Ignore
      }
      try {
        if (audioEncoder.state !== "closed") audioEncoder.close();
      } catch (_err) {
        // Ignore
      }
      mixL = null;
      mixR = null;
    }
  }

  function makeSafeDownloadFilename(title) {
    const slug = String(title || "pebble-meadow-episode")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50);
    return (slug || "pebble-meadow-episode") + ".mp4";
  }

  const api = {
    OUT_WIDTH: OUT_WIDTH,
    OUT_HEIGHT: OUT_HEIGHT,
    FPS: FPS,
    END_CARD_SECONDS: END_CARD_SECONDS,
    MAX_TOTAL_SECONDS: MAX_TOTAL_SECONDS,
    planEpisodeTimeline: planEpisodeTimeline,
    checkWebCodecsSupport: checkWebCodecsSupport,
    splitIntoCaptionChunks: splitIntoCaptionChunks,
    timeCaptionsToVoice: timeCaptionsToVoice,
    applySoftLimiter: applySoftLimiter,
    buildEpisodeMp4: buildEpisodeMp4,
    makeSafeDownloadFilename: makeSafeDownloadFilename
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  global.PebbleVideoBuilder = api;
})(typeof window !== "undefined" ? window : globalThis);
