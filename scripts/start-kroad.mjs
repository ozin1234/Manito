// Local browser app launcher. Never embeds keys or stops an occupied service.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPhotoMlEnvironment } from "./photo-ml-env.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = new Set(process.argv.slice(2));
if ([...args].some((arg) => !["--check-only", "--no-browser"].includes(arg))) throw new Error("Usage: start-kroad.mjs [--check-only] [--no-browser]");
if (Number(process.versions.node.split(".")[0]) < 24) throw new Error("Install Node.js 24 or newer first.");
const standardModel = ".local/photo-ml/models/kroad-civic-v1";
const windows = process.platform === "win32";
const pythonPath = (env) => env.KROAD_ML_PYTHON ? path.resolve(root, env.KROAD_ML_PYTHON) : path.join(root, ".venv", windows ? "Scripts/python.exe" : "bin/python");
const webRoot = path.join(root, "apps/web");
function settings() { return loadPhotoMlEnvironment(root, { env: { ...process.env }, includeGeneral: true }); }
function inspect() {
  const generalExists = existsSync(path.join(root, ".env"));
  const env = generalExists ? settings() : { ...process.env };
  const model = env.KROAD_PHOTO_ML_MODEL_DIR || standardModel;
  return { generalExists, providerConfigured: Boolean(env.GEMINI_API_KEY), modelExists: existsSync(path.resolve(root, model, "model.json")),
    pythonExists: existsSync(pythonPath(env)), webDependenciesExist: existsSync(path.join(webRoot, "node_modules/vite/bin/vite.js")),
    webPort: Number(env.MANITO_WEB_PORT || 5174), apiPort: Number(env.MANITO_API_PORT || 8790) };
}
async function run(command, commandArgs, options = {}) {
  const result = await new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, { cwd: root, stdio: "inherit", windowsHide: true, ...options });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
  if (result) throw new Error("A required setup step failed. Existing services and settings were preserved.");
}
function systemPython(env) {
  const choices = env.KROAD_ML_SYSTEM_PYTHON ? [[env.KROAD_ML_SYSTEM_PYTHON, []]] :
    [...(windows ? [["py", ["-3.12"]], ["py", ["-3.11"]], ["py", ["-3.10"]]] : []), ["python", []], ["python3", []]];
  for (const [command, prefix] of choices) {
    const result = spawnSync(command, [...prefix, "-c", "import sys; assert (3,10)<=sys.version_info[:2]<=(3,12); print(sys.executable)"], { encoding: "utf8", windowsHide: true });
    if (!result.error && result.status === 0 && existsSync(result.stdout.trim())) return result.stdout.trim();
  }
  throw new Error("Install Python 3.10, 3.11 or 3.12 first, then run KROAD-START.cmd again.");
}
function npmCli() {
  const candidates = [process.env.npm_execpath, path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"),
    path.resolve(path.dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js"),
    ...(process.env.PATH || "").split(path.delimiter).map((directory) => path.join(directory, "node_modules/npm/bin/npm-cli.js"))];
  const found = candidates.find((file) => file && path.basename(file) === "npm-cli.js" && existsSync(file));
  if (!found) throw new Error("Install Node.js with npm, or run pnpm install --frozen-lockfile in apps/web first.");
  return found;
}
async function openBrowser(url) {
  if (args.has("--no-browser")) return;
  try {
    if (windows) await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", `Start-Process -FilePath '${url}'`]);
    else await run(process.platform === "darwin" ? "open" : "xdg-open", [url]);
  } catch { console.log("Open this address in your browser: " + url); }
}
async function isRunning(env, base, modelId) {
  try {
    const ml = await fetch(new URL("/healthz", env.KROAD_PHOTO_ML_URL), { headers: { Authorization: "Bearer " + env.KROAD_PHOTO_ML_TOKEN }, signal: AbortSignal.timeout(1500) });
    if (!ml.ok || (await ml.json()).modelId !== modelId) return false;
    const api = await fetch(`http://127.0.0.1:${env.MANITO_API_PORT}/v1/assistant/status`, { headers: { Authorization: "Bearer " + env.KROAD_API_KEY }, signal: AbortSignal.timeout(1500) });
    if (!api.ok) return false;
    const active = await api.json();
    if (Boolean(env.GEMINI_API_KEY) !== active.configured || (env.UWAT_MODEL && active.model !== env.UWAT_MODEL)) return false;
    const web = await fetch(base, { redirect: "manual", signal: AbortSignal.timeout(3000) });
    return web.status === 200;
  } catch { return false; }
}
async function freePort(port) {
  await new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", () => reject(new Error(`Port ${port} is occupied by another service. No process was stopped. Check this project's port settings.`)));
    server.listen(port, "127.0.0.1", () => server.close(resolve));
  });
}
async function main() {
  if (args.has("--check-only")) { console.log(JSON.stringify(inspect())); return; }
  if (!existsSync(path.join(root, ".env")) || !existsSync(path.join(webRoot, ".env.local"))) await run(process.execPath, ["scripts/setup.mjs", "--admin"]);
  const env = settings();
  const model = env.KROAD_PHOTO_ML_MODEL_DIR || standardModel;
  if (!existsSync(path.resolve(root, model, "model.json"))) throw new Error("Extract the model-inclusive K-ROAD app ZIP first; Git source alone does not contain trained weights.");
  const profile = path.join(root, ".env.photo-ml");
  const newProfile = !existsSync(profile);
  await run(process.execPath, ["scripts/init-photo-ml.mjs", "--model-dir", model]);
  // A second extracted copy gets its own free ML port and authentication token.
  // An existing profile or an explicit external URL is never rewritten here.
  if (newProfile && !process.env.KROAD_PHOTO_ML_URL) {
    let selected = null;
    for (let port = 8791; port <= 8810; port++) {
      if ([Number(env.MANITO_WEB_PORT), Number(env.MANITO_API_PORT)].includes(port)) continue;
      try { await freePort(port); selected = port; break; } catch {}
    }
    if (selected === null) throw new Error("No free local ML port was found. Set this copy's .env.photo-ml URL manually.");
    if (selected !== 8791) {
      writeFileSync(profile, readFileSync(profile, "utf8").replace(/^KROAD_PHOTO_ML_URL=.*$/m, `KROAD_PHOTO_ML_URL=http://127.0.0.1:${selected}`), { mode: 0o600 });
      console.log("The new local model profile uses port " + selected + ".");
    }
  }
  const configured = settings();
  const python = pythonPath(configured);
  const webPort = Number(configured.MANITO_WEB_PORT), apiPort = Number(configured.MANITO_API_PORT);
  const endpoint = new URL(configured.KROAD_PHOTO_ML_URL);
  const mlPort = Number(endpoint.port || "80");
  if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" || endpoint.pathname !== "/" ||
      ![webPort, apiPort, mlPort].every((port) => Number.isInteger(port) && port >= 1024 && port <= 65535) || new Set([webPort, apiPort, mlPort]).size !== 3) throw new Error("Use three distinct local ports in .env and .env.photo-ml.");
  const base = `http://127.0.0.1:${webPort}/`;
  const modelId = JSON.parse(readFileSync(path.resolve(root, model, "model.json"), "utf8")).modelId;
  if (await isRunning(configured, base, modelId)) {
    console.log("K-ROAD is already running: " + base);
    await openBrowser(base);
    return;
  }
  for (const port of [webPort, apiPort, mlPort]) await freePort(port);
  if (!existsSync(path.join(webRoot, "node_modules/vite/bin/vite.js"))) {
    console.log("Installing pinned web dependencies for the first launch.");
    await run(process.execPath, [npmCli(), "exec", "--yes", "--package=pnpm@11.25.0", "--", "pnpm", "install", "--frozen-lockfile"], { cwd: webRoot });
  }
  let pythonReady = false;
  if (existsSync(python)) {
    const check = spawnSync(python, ["-c", "import torch,torchvision,numpy,sklearn; assert torch.__version__=='2.9.1+cpu' and torchvision.__version__=='0.24.1+cpu' and numpy.__version__=='2.2.6' and sklearn.__version__=='1.7.2'"], { stdio: "ignore", windowsHide: true });
    pythonReady = !check.error && check.status === 0;
  }
  if (!pythonReady) {
    console.log("Installing pinned CPU model dependencies for the first launch.");
    await run(process.execPath, ["scripts/photo-ml.mjs", "setup"], { env: { ...configured, KROAD_ML_SYSTEM_PYTHON: existsSync(python) ? python : systemPython(configured) } });
  }
  if (!configured.GEMINI_API_KEY) console.log("GEMINI_API_KEY is missing in .env. The screen can open; photo reporting needs your own server API key.");
  console.log("Starting K-ROAD. Initial model and page loading can take a few minutes. Keep this window open; press Ctrl+C to stop.");
  const child = spawn(process.execPath, ["scripts/dev-photo-ml.mjs"], { cwd: root, stdio: "inherit", env: { ...process.env }, windowsHide: true });
  let exited = false;
  child.once("error", () => { exited = true; process.exitCode = 1; console.error("Cannot start the local K-ROAD process."); });
  child.once("exit", (code) => { exited = true; process.exitCode = code ?? 1; });
  const stop = () => {
    if (exited || !child.pid) return;
    if (windows) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else child.kill();
  };
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
  const deadline = performance.now() + 300_000;
  while (!exited && performance.now() < deadline) {
    if (await isRunning(configured, base, modelId)) { console.log("Ready: " + base); await openBrowser(base); return; }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  if (!exited) { console.error("Startup did not finish within five minutes. See the error above; no existing service was stopped."); stop(); process.exitCode = 1; }
}
main().catch((error) => { console.error(error.message || "K-ROAD could not start. Check the local setup guide."); process.exitCode = 1; });
