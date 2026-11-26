import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { photoClassifierConfig } from "../services/api/src/photo-classifier.mjs";

export function initializePhotoMl(root) {
  const filename = path.join(root, ".env.photo-ml");
  if (!existsSync(filename)) {
    writeFileSync(filename, `KROAD_PHOTO_ML_MODE=shadow\nKROAD_PHOTO_ML_URL=http://127.0.0.1:8791\nKROAD_PHOTO_ML_TOKEN=${randomBytes(32).toString("base64url")}\nKROAD_PHOTO_ML_TIMEOUT_MS=1500\n`, { flag: "wx", mode: 0o600 });
  }
  const env = parseEnv(readFileSync(filename, "utf8"));
  const settings = photoClassifierConfig({ photoMlMode: env.KROAD_PHOTO_ML_MODE, photoMlUrl: env.KROAD_PHOTO_ML_URL, photoMlToken: env.KROAD_PHOTO_ML_TOKEN, photoMlTimeoutMs: env.KROAD_PHOTO_ML_TIMEOUT_MS });
  if (!settings.configured) throw new Error("Local photo ML settings are incomplete. Check .env.photo-ml; no existing values were overwritten.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  initializePhotoMl(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
  console.log("Private local photo ML settings are ready. No secrets were printed.");
}
