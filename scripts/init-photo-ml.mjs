import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { photoClassifierConfig } from "../services/api/src/photo-classifier.mjs";

export function initializePhotoMl(root, { modelDir } = {}) {
  const filename = path.join(root, ".env.photo-ml");
  if (!existsSync(filename)) {
    writeFileSync(filename, `KROAD_PHOTO_ML_MODE=shadow\nKROAD_PHOTO_ML_URL=http://127.0.0.1:8791\nKROAD_PHOTO_ML_TOKEN=${randomBytes(32).toString("base64url")}\nKROAD_PHOTO_ML_TIMEOUT_MS=1500\n`, { flag: "wx", mode: 0o600 });
  }
  let source = readFileSync(filename, "utf8"), env = parseEnv(source);
  const originalSettings = photoClassifierConfig({ photoMlMode: env.KROAD_PHOTO_ML_MODE, photoMlUrl: env.KROAD_PHOTO_ML_URL, photoMlToken: env.KROAD_PHOTO_ML_TOKEN, photoMlTimeoutMs: env.KROAD_PHOTO_ML_TIMEOUT_MS });
  if (!originalSettings.configured) throw new Error("Local photo ML settings are incomplete. No existing values were overwritten.");
  const expanded = ".local/photo-ml/models/kroad-civic-v1";
  const selected = modelDir || (!env.KROAD_PHOTO_ML_MODEL_DIR && existsSync(path.join(root, expanded, "model.json")) ? expanded : null);
  if (selected) {
    if (typeof selected !== "string" || /[\r\n\0]/.test(selected) || !existsSync(path.resolve(root, selected, "model.json"))) throw new Error("The selected model directory has no model.json.");
    const line = "KROAD_PHOTO_ML_MODEL_DIR=" + JSON.stringify(selected.replaceAll("\\", "/"));
    source = /^KROAD_PHOTO_ML_MODEL_DIR=.*$/m.test(source) ? source.replace(/^KROAD_PHOTO_ML_MODEL_DIR=.*$/m, () => line) : source.replace(/\n?$/, "\n") + line + "\n";
    writeFileSync(filename, source, { mode: 0o600 });
    env = parseEnv(source);
  }
  const settings = photoClassifierConfig({ photoMlMode: env.KROAD_PHOTO_ML_MODE, photoMlUrl: env.KROAD_PHOTO_ML_URL, photoMlToken: env.KROAD_PHOTO_ML_TOKEN, photoMlTimeoutMs: env.KROAD_PHOTO_ML_TIMEOUT_MS });
  if (!settings.configured) throw new Error("Local photo ML settings are incomplete. Check .env.photo-ml; no existing values were overwritten.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length && !(args.length === 2 && args[0] === "--model-dir")) throw new Error("Usage: init-photo-ml.mjs [--model-dir MODEL_DIRECTORY]");
  initializePhotoMl(path.dirname(path.dirname(fileURLToPath(import.meta.url))), { modelDir: args[1] });
  console.log("Private local photo ML settings are ready. No secrets were printed.");
}
