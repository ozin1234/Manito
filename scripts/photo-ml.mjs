import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPhotoMlEnvironment } from "./photo-ml-env.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const service = path.join(root, "services/photo-ml");
loadPhotoMlEnvironment(root);
const python = process.env.KROAD_ML_PYTHON || path.join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
function run(command, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit", env });
    child.on("error", reject);
    child.on("exit", (code, signal) => resolve(signal ? 1 : code ?? 1));
  });
}
let code;
if (process.argv[2] === "setup") {
  if (!existsSync(python)) {
    code = await run(process.env.KROAD_ML_SYSTEM_PYTHON || "python", ["-m", "venv", path.join(root, ".venv")]);
    if (code) process.exit(code);
  }
  code = await run(python, ["-m", "pip", "install", "-r", path.join(service, "requirements-cpu.txt")]);
} else {
  if (!existsSync(python)) throw new Error("Run node --run ml -- setup first (Python 3.10/3.11).");
  const args = process.argv.slice(2);
  const expanded = ".local/photo-ml/models/kroad-civic-v1";
  if (args[0] === "serve" && (args.length === 1 || args[1].startsWith("--"))) args.splice(1, 0, process.env.KROAD_PHOTO_ML_MODEL_DIR || (existsSync(path.join(root, expanded, "model.json")) ? expanded : ".local/photo-ml/models/public-road-v2"));
  code = await run(python, ["-m", "kroad_photo_ml", ...args], { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONPATH: service });
}
process.exitCode = code;
