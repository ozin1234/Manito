// First-turn behavior of the same photo-only, direct-intake path used by the web app.
import { appendFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { assistantTurn, DEFAULT_UWAT_MODEL } from "../src/assistant.mjs";

const [manifest, imageDir, output, knowledgePath] = process.argv.slice(2);
if (!manifest || !imageDir || !output || !process.env.GEMINI_API_KEY) {
  throw new Error("Use node --env-file=.env services/api/scripts/photo-field-audit.mjs MANIFEST.json IMAGE_DIR RESULTS.jsonl [PHOTO_KNOWLEDGE.json]");
}
const cases = JSON.parse(await readFile(manifest, "utf8"));
const model = process.env.UWAT_MODEL || DEFAULT_UWAT_MODEL;
if (!cases.length || new Set(cases.map(row => row.id)).size !== cases.length ||
    new Set(cases.map(row => row.sha256)).size !== cases.length) throw new Error("Empty or duplicated photo cases");
for (const item of cases) {
  if (!/^[a-zA-Z0-9_-]+$/.test(item.id) || !/^[a-f0-9]{64}$/.test(item.sha256)) throw new Error("Invalid photo reference");
  const bytes = await readFile(path.join(imageDir, item.id + ".jpg"));
  if (createHash("sha256").update(bytes).digest("hex") !== item.sha256) throw new Error("Photo changed: " + item.id);
}
const previous = await readFile(output, "utf8").catch(e => { if (e.code !== "ENOENT") throw e; return ""; });
const done = new Set(previous.split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(row => !row.error).map(row => row.id));
const pending = cases.filter(row => !done.has(row.id));
const dir = await mkdtemp(path.join(tmpdir(), "kroad-photo-audit-"));
try {
  // Pace starts to leave quota for ordinary app traffic and second looks.
  let cursor = 0;
  let lastStart = 0;
  async function evaluate() {
    while (cursor < pending.length) {
      await delay(Math.max(0, 9000 - (Date.now() - lastStart)));
      lastStart = Date.now();
      const { id, sha256 } = pending[cursor++];
      const storage = path.join(dir, id);
      await mkdir(storage);
      const photo = await readFile(path.join(imageDir, id + ".jpg"));
      const result = { id, sha256, model };
      try {
        const response = await assistantTurn({
          topic: "auto", requestId: randomUUID(), requestToken: randomBytes(32).toString("base64url"),
          photoDataUrl: "data:image/jpeg;base64," + photo.toString("base64"),
          allowAiProcessing: true, allowAdminSubmission: true, submitToAdmin: true,
        }, { reportsDir: storage, geminiApiKey: process.env.GEMINI_API_KEY, uwatModel: model, photoKnowledgePath: knowledgePath, testRun: true });
        Object.assign(result, { phase: response.phase, intent: response.analysis.intent, type: response.analysis.issueType,
          topic: response.analysis.suggestedTopic, observations: response.analysis.observations, reply: response.reply,
          question: response.question?.text ?? null, options: response.question?.options?.map(o => o.label) ?? [] });
      } catch (e) {
        result.error = e.code || e.name;
      } finally {
        await rm(storage, { recursive: true, force: true });
      }
      await appendFile(output, JSON.stringify(result) + "\n");
      console.log(id, result.type || result.error, result.phase || "");
      if (["AI_AUTH_ERROR","AI_NOT_CONFIGURED","AI_RATE_LIMIT","AI_MODEL_ERROR"].includes(result.error)) {
        cursor = pending.length;
        process.exitCode = 1;
      }
    }
  }
  await evaluate();
} finally { await rm(dir, { recursive: true, force: true }); }
