/**
 * Request microphone-only stream for background-noise monitoring.
 */
export async function requestMicrophoneStream({
  mediaDevices = typeof navigator !== "undefined" ? navigator.mediaDevices : null,
} = {}) {
  if (!mediaDevices || typeof mediaDevices.getUserMedia !== "function") {
    return {
      ok: false,
      code: "MEDIA_UNSUPPORTED",
      message: "Microphone monitoring is unavailable in this browser.",
    };
  }

  try {
    const stream = await mediaDevices.getUserMedia({ audio: true });
    if (stream.getAudioTracks().length === 0) {
      stopMediaStream(stream);
      return {
        ok: false,
        code: "MISSING_AUDIO_TRACK",
        message: "No active microphone track was detected.",
      };
    }
    return { ok: true, stream };
  } catch (err) {
    return {
      ok: false,
      code: err?.name || "MIC_UNAVAILABLE",
      message: err?.message || "Microphone access was not granted.",
    };
  }
}

/**
 * Stop all tracks in a MediaStream safely.
 */
export function stopMediaStream(stream) {
  if (!stream || typeof stream.getTracks !== "function") {
    return;
  }
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already stopped tracks
    }
  }
}

/**
 * Compute normalized audio level (0-100) and approximate dBFS from time-domain bytes (0-255).
 */
export function computeAudioMetrics(samples) {
  if (!samples || samples.length === 0) {
    return { level: 0, peakDb: -80 };
  }

  let sumSquares = 0;
  for (let i = 0; i < samples.length; i++) {
    const normalized = (samples[i] - 128) / 128;
    sumSquares += normalized * normalized;
  }

  const rms = Math.sqrt(sumSquares / samples.length);
  const level = Math.min(100, Math.round(rms * 200));
  const peakDb =
    rms <= 0.0001
      ? -80
      : Math.max(-80, Math.min(0, Math.round(20 * Math.log10(rms))));

  return { level, peakDb };
}

/**
 * Stateful background-noise detector with sustain duration and cooldown gating
 * so brief mic clicks do not flood telemetry while sustained speech/noise logs reliably.
 */
export function createNoiseDetector({
  thresholdLevel = 12,
  sustainMs = 1000,
  cooldownMs = 10_000,
  onLevel,
  onNoiseDetected,
} = {}) {
  let noiseStartMs = null;
  let maxLevel = 0;
  let maxDb = -80;
  let lastReportedMs = null;

  function evaluateSample(samples, nowMs) {
    const { level, peakDb } = computeAudioMetrics(samples);
    onLevel?.({ level, peakDb });

    if (level >= thresholdLevel) {
      if (noiseStartMs === null) {
        noiseStartMs = nowMs;
        maxLevel = level;
        maxDb = peakDb;
      } else {
        maxLevel = Math.max(maxLevel, level);
        maxDb = Math.max(maxDb, peakDb);
      }

      const elapsed = nowMs - noiseStartMs;
      const cooldownOk =
        lastReportedMs === null || nowMs - lastReportedMs >= cooldownMs;

      if (elapsed >= sustainMs && cooldownOk) {
        lastReportedMs = nowMs;
        const eventPayload = {
          level: maxLevel,
          peakDb: maxDb,
          durationMs: Math.max(sustainMs, Math.round(elapsed)),
        };
        noiseStartMs = null;
        maxLevel = 0;
        maxDb = -80;
        onNoiseDetected?.(eventPayload);
        return eventPayload;
      }
    } else {
      noiseStartMs = null;
      maxLevel = 0;
      maxDb = -80;
    }

    return null;
  }

  return {
    evaluateSample,
  };
}

/**
 * Attach a Web Audio AnalyserNode to a MediaStream's audio track and monitor
 * background noise until stop() is called.
 */
export function startMicrophoneMonitor(
  stream,
  {
    getTimestamp = () => Date.now(),
    onLevel,
    onNoiseDetected,
    sampleIntervalMs = 250,
    thresholdLevel = 12,
    sustainMs = 1000,
    cooldownMs = 10_000,
    AudioContextCtor = typeof window !== "undefined"
      ? window.AudioContext || window.webkitAudioContext
      : null,
  } = {}
) {
  if (
    !stream ||
    typeof stream.getAudioTracks !== "function" ||
    stream.getAudioTracks().length === 0 ||
    typeof AudioContextCtor !== "function"
  ) {
    return {
      stop: () => {},
      active: false,
    };
  }

  let stopped = false;
  const audioCtx = new AudioContextCtor();
  if (audioCtx.state === "suspended" && typeof audioCtx.resume === "function") {
    audioCtx.resume().catch(() => {});
  }

  const source = audioCtx.createMediaStreamSource(stream);
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);

  const buffer = new Uint8Array(analyser.fftSize);
  const detector = createNoiseDetector({
    thresholdLevel,
    sustainMs,
    cooldownMs,
    onLevel,
    onNoiseDetected,
  });

  const timerId = setInterval(() => {
    if (stopped) {
      return;
    }
    analyser.getByteTimeDomainData(buffer);
    detector.evaluateSample(buffer, getTimestamp());
  }, sampleIntervalMs);

  return {
    active: true,
    stop: () => {
      if (stopped) {
        return;
      }
      stopped = true;
      clearInterval(timerId);
      try {
        source.disconnect();
      } catch {
        // ignore
      }
      try {
        analyser.disconnect();
      } catch {
        // ignore
      }
      if (typeof audioCtx.close === "function") {
        audioCtx.close().catch(() => {});
      }
    },
  };
}
