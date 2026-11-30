// Real public-photo inference; optional provider calls use isolated private QA storage.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { parseArgs } from "node:util";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handle } from "../services/api/src/api.mjs";
import { loadPhotoMlEnvironment } from "./photo-ml-env.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { values } = parseArgs({ options: { manifest: { type: "string" }, output: { type: "string" }, "with-gemini": { type: "boolean", default: false } } });
if (!values.manifest || !values.output) throw new Error("Supply --manifest PUBLIC_VERIFIED_MANIFEST --output NEW_RESULT_JSON [--with-gemini].");
const manifest = path.resolve(root, values.manifest), output = path.resolve(root, values.output);
const env = loadPhotoMlEnvironment(root, { env: { ...process.env }, includeGeneral: true });
const ml = env;
const endpoint = new URL(ml.KROAD_PHOTO_ML_URL);
if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" || endpoint.pathname !== "/") throw new Error("This verifier uses a task-owned loopback ML server only.");
try { await readFile(output); throw new Error("Verification output already exists; choose a new file."); } catch (error) { if (error.code !== "ENOENT") throw error; }
const headers = { Authorization: "Bearer " + ml.KROAD_PHOTO_ML_TOKEN };
const healthResponse = await fetch(new URL("/healthz", endpoint), { headers, signal: AbortSignal.timeout(5000) });
if (!healthResponse.ok) throw new Error("ML service is not ready.");
const health = await healthResponse.json();
const unauthorized = (await fetch(new URL("/healthz", endpoint))).status;
const invalidImage = (await fetch(new URL("/v1/classify", endpoint), { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ photoDataUrl: "data:image/jpeg;base64,aW52YWxpZA==" }) })).status;
const rows = (await readFile(manifest, "utf8")).trim().split(/\r?\n/).map(JSON.parse);
const wanted = ["trash_scattered", "trash_pile", "flooding", "pothole", "road_damage"];
const selected = wanted.flatMap((issue) => rows.filter((row) => row.split === "test" && row.issueType === issue && row.humanVerified && row.trainingAllowed).slice(0, 3));
if (!selected.length) throw new Error("No verified held-out public photos were supplied.");
async function photo(row) {
  const filename = path.resolve(path.dirname(manifest), row.file);
  if (path.isAbsolute(row.file) || path.relative(path.dirname(manifest), filename).startsWith("..")) throw new Error("Photo path escapes the supplied dataset.");
  const bytes = await readFile(filename);
  if (bytes.length > 3 * 1024 * 1024 || createHash("sha256").update(bytes).digest("hex") !== row.photoSha256) throw new Error("Photo differs from its verified manifest.");
  return "data:image/jpeg;base64," + bytes.toString("base64");
}
const predictions = [];
for (const row of selected) {
  const started = performance.now();
  const response = await fetch(new URL("/v1/classify", endpoint), { method: "POST", headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ photoDataUrl: await photo(row) }), signal: AbortSignal.timeout(10000) });
  const result = await response.json();
  predictions.push({ publicSampleId: row.id, publisherType: row.issueType, httpStatus: response.status, modelId: result.modelId,
    primaryCandidate: result.candidates?.[0]?.issueType, evidence: result.evidence, durationMs: Math.round(performance.now() - started) });
}
const flows = [];
if (values["with-gemini"]) {
  if (!env.GEMINI_API_KEY || !env.KROAD_API_KEY) throw new Error("Configure this project's server provider settings first. No key values are printed.");
  const reportsDir = path.join(root, ".local/photo-ml/runtime-qa/" + randomUUID());
  await mkdir(reportsDir, { recursive: true });
  for (const issue of ["trash_scattered", "trash_pile", "flooding", "pothole"]) {
    const row = selected.find((item) => item.issueType === issue);
    if (!row) continue;
    const started = performance.now();
    const response = await handle(new Request("http://isolated-ml-qa.test/v1/assistant/chat", { method: "POST", headers: { Authorization: "Bearer " + env.KROAD_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ topic: issue.startsWith("trash_") ? "living" : issue === "flooding" ? "safety" : "road", photoDataUrl: await photo(row),
        allowAiProcessing: true, submitToAdmin: true, allowAdminSubmission: true, requestId: randomUUID(), requestToken: randomBytes(32).toString("base64url") }) }),
    { key: env.KROAD_API_KEY, geminiApiKey: env.GEMINI_API_KEY, uwatModel: env.UWAT_MODEL, reportsDir,
      photoMlMode: ml.KROAD_PHOTO_ML_MODE, photoMlUrl: ml.KROAD_PHOTO_ML_URL, photoMlToken: ml.KROAD_PHOTO_ML_TOKEN, photoMlTimeoutMs: ml.KROAD_PHOTO_ML_TIMEOUT_MS });
    const body = await response.json();
    let classifier = null;
    if (body.sessionId) {
      const session = JSON.parse(await readFile(path.join(reportsDir, "_assistant", body.sessionId + ".json"), "utf8"));
      classifier = { status: session.photoClassifier?.status, usedInPrompt: session.photoClassifier?.usedInPrompt, evidenceTypes: session.photoClassifier?.evidence?.map((item) => item.issueType) };
    }
    flows.push({ publicSampleId: row.id, httpStatus: response.status, phase: body.phase, issueType: body.analysis?.issueType,
      referenceCount: body.analysis?.sourceIds?.length, clarificationOptions: body.question?.options?.length ?? 0, privateIntake: body.report?.visibility === "private",
      classifier, errorCode: body.error?.code, durationMs: Math.round(performance.now() - started) });
  }
}
const summary = { checkedAt: new Date().toISOString(), health, healthStatus: healthResponse.status, unauthorizedStatus: unauthorized, invalidImageStatus: invalidImage,
  predictions, realProviderFlows: flows, scope: "Real public-image CPU inference and optional real Gemini/RAG calls; isolated QA intake only, not field accuracy or a device test" };
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(summary, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify({ healthStatus: summary.healthStatus, unauthorized, invalidImage, predictions: predictions.length, flows }));
if (unauthorized !== 401 || invalidImage !== 400 || predictions.some((result) => result.httpStatus !== 200) ||
    (values["with-gemini"] && (flows.length !== 4 || flows.some((result) => result.httpStatus !== 200 || result.errorCode ||
      !result.phase || !result.referenceCount || result.classifier?.status !== "predicted" || result.classifier?.usedInPrompt !== false)))) process.exitCode = 1;
