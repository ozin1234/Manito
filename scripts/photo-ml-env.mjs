import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import path from "node:path";

// External process settings win. The dedicated ML profile overrides general
// defaults, including blank entries copied from .env.example on a fresh PC.
export function loadPhotoMlEnvironment(root, { env = process.env, includeGeneral = false } = {}) {
  const inherited = new Set(Object.keys(env));
  if (includeGeneral) {
    const general = parseEnv(readFileSync(path.join(root, ".env"), "utf8"));
    for (const [key, value] of Object.entries(general)) if (!inherited.has(key)) env[key] = value;
  }
  const profileFile = path.join(root, ".env.photo-ml");
  if (existsSync(profileFile)) {
    const profile = parseEnv(readFileSync(profileFile, "utf8"));
    for (const [key, value] of Object.entries(profile)) {
      if ((key.startsWith("KROAD_PHOTO_ML_") || key === "KROAD_ML_PYTHON") && !inherited.has(key)) env[key] = value;
    }
  }
  return env;
}
