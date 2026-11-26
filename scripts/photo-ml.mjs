import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const service = path.join(root, "services/photo-ml");
if (existsSync(path.join(root, ".env.photo-ml"))) process.loadEnvFile(path.join(root, ".env.photo-ml"));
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
  code = await run(python, ["-m", "kroad_photo_ml", ...process.argv.slice(2)], { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONPATH: service });
}
process.exitCode = code;
