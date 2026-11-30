import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initializePhotoMl } from "./init-photo-ml.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const runner = path.join(root, "scripts/photo-ml.mjs");
async function run(args) {
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [runner, ...args], { cwd: root, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => resolve(code ?? 1));
  });
  if (code) throw new Error("Photo ML preparation stopped. No existing model or environment was overwritten.");
}
await run(["setup"]);
const expanded = ".local/photo-ml/models/kroad-civic-v1";
if (existsSync(path.join(root, expanded, "model.json"))) {
  initializePhotoMl(root);
  console.log("Expanded category model bundle is present. Dependencies and private settings are ready; no legacy training was started.");
  process.exit(0);
}
console.log("No expanded model bundle found. Preparing the legacy road-only baseline; this does not train the expanded complaint categories.");
const data = ".local/photo-ml/public-road-v1";
const model = ".local/photo-ml/models/public-road-v2";
mkdirSync(path.join(root, ".local/photo-ml"), { recursive: true });
if (!existsSync(path.join(root, data, "manifest.jsonl"))) await run(["prepare-public", data]);
await run(["validate", `${data}/manifest.jsonl`]);
if (!existsSync(path.join(root, model, "model.json"))) {
  await run(["train", `${data}/manifest.jsonl`, model, "--dataset-kind", "public_pilot", "--cache-dir", ".local/photo-ml/features"]);
}
await run(["evaluate", model]);
initializePhotoMl(root);
console.log("Photo ML prepared. Start the local authenticated classifier with node --run ml:serve.");
console.log("The public road pilot is shadow-only. It cannot confirm an issue-free scene or replace Gemini.");
