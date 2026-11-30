// Optional sidecar. ML scores are evidence to review, never consent, legal findings or readiness.
export const PHOTO_ML_PROTOCOL = "kroad-photo-classifier/v1";
const TYPES = new Set(["trash_scattered", "trash_pile", "streetlight_fault", "facility_damage", "pothole", "road_damage", "road_obstruction", "vehicle_incident", "flooding", "ice_risk", "rockfall", "safety_facility", "other_living", "other_road", "other_safety", "none", "unknown", "not_pothole"]);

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
  if (value.advisoryScope !== undefined && !["pothole_evidence_only", "civic_evidence_only"].includes(value.advisoryScope)) throw new Error();
  if (value.evaluationStage !== undefined && !["pending", "country_holdout_passed", "country_holdout_failed", "public_pilot_only"].includes(value.evaluationStage)) throw new Error();
  const evidence = value.evidence ?? [];
  const evidenceTypes = new Set();
  if (!Array.isArray(evidence) || evidence.length > 12) throw new Error();
  for (const item of evidence) {
    if (!item || !TYPES.has(item.issueType) || ["unknown", "none", "not_pothole", "other_living", "other_road", "other_safety"].includes(item.issueType) || evidenceTypes.has(item.issueType) ||
        !Number.isFinite(item.score) || item.score < 0 || item.score > 1 || !Number.isFinite(item.threshold) || item.threshold <= 0 || item.threshold >= 1 ||
        typeof item.predicted !== "boolean" || item.predicted !== (item.score >= item.threshold) || typeof item.heldOutCriteriaPassed !== "boolean") throw new Error();
    evidenceTypes.add(item.issueType);
  }
  if (value.advisoryScope === "civic_evidence_only" && (value.datasetKind !== "public_pilot" || value.assistEligible || value.evaluationStage !== "public_pilot_only" || evidence.length < 2)) throw new Error();
  const regions = value.regions ?? [];
  if (!Array.isArray(regions) || regions.length > 2 || regions.some((box) => !box || ["x", "y", "width", "height"].some((key) => !Number.isFinite(box[key]) || box[key] < 0 || box[key] > 1) || box.width <= 0 || box.height <= 0 || box.x + box.width > 1.000001 || box.y + box.height > 1.000001)) throw new Error();
  return { protocol: value.protocol, modelId: value.modelId, datasetKind: value.datasetKind, assistEligible: value.assistEligible, abstained: value.abstained, candidates,
    ...(value.advisoryScope ? { advisoryScope: value.advisoryScope, evaluationStage: value.evaluationStage, regions: regions.map(({ x, y, width, height }) => ({ x, y, width, height })) } : {}),
    ...(evidence.length ? { evidence: evidence.map(({ issueType, score, threshold, predicted, heldOutCriteriaPassed }) => ({ issueType, score, threshold, predicted, heldOutCriteriaPassed })) } : {}) };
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
    const qualifiedPublicEvidence = result.datasetKind === "public_pilot" && result.advisoryScope === "pothole_evidence_only" && result.evaluationStage === "country_holdout_passed" &&
      result.candidates.length === 2 && result.candidates.some((item) => item.issueType === "not_pothole") && result.candidates[0].issueType === "pothole";
    const usedInPrompt = settings.mode === "assist" && (result.datasetKind === "field" || qualifiedPublicEvidence) && result.assistEligible && !result.abstained &&
      !["unknown", "not_pothole", "other_living", "other_road", "other_safety"].includes(result.candidates[0].issueType);
    return { status: "predicted", mode: settings.mode, usedInPrompt, ...result };
  } catch {
    // A missing/slow/invalid optional model cannot disconnect the existing Gemini + RAG path.
    return { status: "unavailable", mode: settings.mode, usedInPrompt: false };
  }
}

export function classifierHint(result) {
  return result.usedInPrompt ? { modelId: result.modelId, candidates: result.candidates, role: "unverified_advisory_scores",
    ...(result.advisoryScope ? { advisoryScope: result.advisoryScope, regions: result.regions, regionMeaning: "search_windows_not_object_boundaries" } : {}) } : null;
}
