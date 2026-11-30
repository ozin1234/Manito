import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPhotoMlEnvironment } from "./photo-ml-env.mjs";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
for (const name of [".env", ".env.photo-ml"]) {
  if (!existsSync(path.join(root, name))) throw new Error("Run node scripts/setup.mjs, configure GEMINI_API_KEY, then node --run ml:bootstrap.");
}
loadPhotoMlEnvironment(root, { includeGeneral: true });
const endpoint = new URL(process.env.KROAD_PHOTO_ML_URL);
if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" || endpoint.pathname !== "/") throw new Error("ml:dev starts only a loopback local ML service.");
const python = process.env.KROAD_ML_PYTHON || path.join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const expanded = ".local/photo-ml/models/kroad-civic-v1";
const model = path.resolve(root, process.env.KROAD_PHOTO_ML_MODEL_DIR || (existsSync(path.join(root, expanded, "model.json")) ? expanded : ".local/photo-ml/models/public-road-v2"));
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
// Two CPU backbones can take longer than 30 seconds on a cold, low-memory PC.
// Keep startup bounded without terminating a healthy model while it is loading.
console.log("Loading the local photo model (startup limit: 120 seconds).");
const startupDeadline = performance.now() + 120_000;
while (!stopping) {
  try {
    const response = await fetch(new URL("/healthz", endpoint), { headers: { Authorization: "Bearer " + process.env.KROAD_PHOTO_ML_TOKEN }, signal: AbortSignal.timeout(1000) });
    if (response.ok) {
      start(process.execPath, ["scripts/dev.mjs"]);
      break;
    }
  } catch {}
  if (performance.now() >= startupDeadline) { console.error("ML service did not become ready within 120 seconds. No existing service was stopped."); stop(1); break; }
  await new Promise((resolve) => setTimeout(resolve, 500));
}
