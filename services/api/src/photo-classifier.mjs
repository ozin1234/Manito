// Optional sidecar. ML scores are evidence to review, never consent, legal findings or readiness.
export const PHOTO_ML_PROTOCOL = "kroad-photo-classifier/v1";
const TYPES = new Set(["trash_scattered", "trash_pile", "streetlight_fault", "facility_damage", "pothole", "road_damage", "road_obstruction", "vehicle_incident", "flooding", "ice_risk", "rockfall", "safety_facility", "other_living", "other_road", "other_safety", "none", "unknown"]);

export function photoClassifierConfig(config) {
  const mode = ["shadow", "assist"].includes(config.photoMlMode) ? config.photoMlMode : "off";
  if (mode === "off") return { mode, configured: false };
  try {
    const url = new URL(config.photoMlUrl);
    const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/" || !(url.protocol === "https:" || (loopback && url.protocol === "http:"))) throw new Error();
    if (typeof config.photoMlToken !== "string" || config.photoMlToken.length < 32 || !/^[\x21-\x7E]+$/.test(config.photoMlToken)) throw new Error();
    const timeoutMs = Number(config.photoMlTimeoutMs || 1500);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 5000) throw new Error();
    return { mode, configured: true, url: new URL("/v1/classify", url), timeoutMs };
  } catch { return { mode, configured: false }; }
}

function validate(value) {
  if (!value || value.protocol !== PHOTO_ML_PROTOCOL || !/^[a-f0-9]{64}$/.test(value.modelId ?? "") ||
      !["field", "public_pilot", "synthetic"].includes(value.datasetKind) || typeof value.assistEligible !== "boolean" || typeof value.abstained !== "boolean" ||
      !Array.isArray(value.candidates) || value.candidates.length < 2 || value.candidates.length > TYPES.size) throw new Error();
  const seen = new Set();
  let sum = 0, previous = Infinity;
  const candidates = value.candidates.map(({ issueType, score }) => {
    if (!TYPES.has(issueType) || seen.has(issueType) || !Number.isFinite(score) || score < 0 || score > 1 || score > previous) throw new Error();
    seen.add(issueType); sum += score; previous = score;
    return { issueType, score };
  });
  if (Math.abs(sum - 1) > 0.001) throw new Error();
  return { protocol: value.protocol, modelId: value.modelId, datasetKind: value.datasetKind, assistEligible: value.assistEligible, abstained: value.abstained, candidates };
}

export async function classifyPhoto(photoDataUrl, config) {
  const settings = photoClassifierConfig(config);
  if (settings.mode === "off") return { status: "off", mode: "off", usedInPrompt: false };
  if (!settings.configured) return { status: "not_configured", mode: settings.mode, usedInPrompt: false };
  try {
    const response = await fetch(settings.url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(settings.timeoutMs),
      headers: { Authorization: `Bearer ${config.photoMlToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ photoDataUrl }),
    });
    if (!response.ok || !response.body) throw new Error();
    const reader = response.body.getReader(), chunks = [];
    let length = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 32_000) throw new Error();
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const result = validate(JSON.parse(new TextDecoder().decode(bytes)));
    const usedInPrompt = settings.mode === "assist" && result.datasetKind === "field" && result.assistEligible && !result.abstained &&
      !["unknown", "other_living", "other_road", "other_safety"].includes(result.candidates[0].issueType);
    return { status: "predicted", mode: settings.mode, usedInPrompt, ...result };
  } catch {
    // A missing/slow/invalid optional model cannot disconnect the existing Gemini + RAG path.
    return { status: "unavailable", mode: settings.mode, usedInPrompt: false };
  }
}

export function classifierHint(result) {
  return result.usedInPrompt ? { modelId: result.modelId, candidates: result.candidates, role: "unverified_advisory_scores" } : null;
}
