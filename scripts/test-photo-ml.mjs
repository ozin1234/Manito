import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const python = process.env.KROAD_ML_PYTHON || path.join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const child = spawn(python, ["-m", "unittest", "discover", "-s", "services/photo-ml/tests", "-v"], {
  cwd: root, stdio: "inherit", env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONPATH: path.join(root, "services/photo-ml") },
});
child.on("error", () => { console.error("Python test environment is missing. Run node --run ml -- setup."); process.exitCode = 1; });
child.on("exit", (code) => { process.exitCode = code ?? 1; });
