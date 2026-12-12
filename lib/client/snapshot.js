const FALLBACK_JPEG_DATA_URL =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";

/**
 * Render a simulated 160x120 JPEG monitoring frame with the server timestamp drawn on it.
 */
export function captureSimulatedSnapshot(
  serverNow,
  { doc = typeof document !== "undefined" ? document : null } = {}
) {
  if (!doc || typeof doc.createElement !== "function") {
    return FALLBACK_JPEG_DATA_URL;
  }

  try {
    const canvas = doc.createElement("canvas");
    canvas.width = 160;
    canvas.height = 120;
    const ctx = canvas.getContext?.("2d");

    if (!ctx) {
      return FALLBACK_JPEG_DATA_URL;
    }

    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, 160, 120);

    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, 152, 112);

    ctx.fillStyle = "#22c55e";
    ctx.beginPath();
    ctx.arc(16, 18, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#e2e8f0";
    ctx.font = "bold 10px monospace";
    ctx.fillText("TESTX SIM CAM", 26, 22);

    ctx.fillStyle = "#94a3b8";
    ctx.font = "10px monospace";
    ctx.fillText("160x120 SIMULATED", 14, 52);

    const date = new Date(Number.isFinite(serverNow) ? serverNow : Date.now());
    const timeText = date.toISOString().slice(11, 19) + " UTC";
    const dateText = date.toISOString().slice(0, 10);

    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 12px monospace";
    ctx.fillText(timeText, 14, 80);

    ctx.fillStyle = "#cbd5e1";
    ctx.font = "10px monospace";
    ctx.fillText(dateText, 14, 98);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.65);
    if (
      typeof dataUrl === "string" &&
      dataUrl.startsWith("data:image/jpeg;base64,")
    ) {
      return dataUrl;
    }
  } catch {
    // Fall back to minimal valid JPEG data URL if canvas rendering is unavailable
  }

  return FALLBACK_JPEG_DATA_URL;
}
