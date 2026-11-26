import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
for (const name of [".env", ".env.photo-ml"]) {
  if (!existsSync(path.join(root, name))) throw new Error("Run node scripts/setup.mjs, configure GEMINI_API_KEY, then node --run ml:bootstrap.");
  process.loadEnvFile(path.join(root, name));
}
const endpoint = new URL(process.env.KROAD_PHOTO_ML_URL);
if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" || endpoint.pathname !== "/") throw new Error("ml:dev starts only a loopback local ML service.");
const python = process.env.KROAD_ML_PYTHON || path.join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const model = path.join(root, ".local/photo-ml/models/public-road-v2");
if (!existsSync(path.join(model, "model.json"))) throw new Error("Run node --run ml:bootstrap first.");
const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null || !child.pid) continue;
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else child.kill();
  }
  process.exitCode = code;
}
function start(command, args) {
  const child = spawn(command, args, { cwd: root, stdio: "inherit", env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONPATH: path.join(root, "services/photo-ml") } });
  children.push(child);
  child.on("error", () => { console.error("A photo ML development process could not start."); stop(1); });
  child.on("exit", (code) => { if (!stopping) stop(code || 1); });
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
// Never attach to or stop an unrelated service already occupying the ML port.
await new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once("error", () => reject(new Error("ML port is already in use. No existing service was stopped.")));
  probe.listen(Number(endpoint.port || "80"), "127.0.0.1", () => probe.close(resolve));
});
start(python, ["-m", "kroad_photo_ml", "serve", model, "--port", endpoint.port || "80"]);
for (let attempt = 0; attempt < 60 && !stopping; attempt++) {
  try {
    const response = await fetch(new URL("/healthz", endpoint), { headers: { Authorization: "Bearer " + process.env.KROAD_PHOTO_ML_TOKEN }, signal: AbortSignal.timeout(1000) });
    if (response.ok) {
      start(process.execPath, ["scripts/dev.mjs"]);
      break;
    }
  } catch {}
  if (attempt === 59) { console.error("ML service did not become ready. No existing service was stopped."); stop(1); break; }
  await new Promise((resolve) => setTimeout(resolve, 500));
}
