import { sign } from "node:crypto";
import { ApiError } from "./errors.mjs";

export function springWorkflowConfig(env) {
  return {
    springWorkflowMode: env.KROAD_SPRING_WORKFLOW_MODE,
    springWorkflowOrigin: env.KROAD_SPRING_WORKFLOW_ORIGIN,
    springWorkflowKey: env.KROAD_SPRING_WORKFLOW_KEY,
    springWorkflowSigningKey: env.KROAD_SPRING_WORKFLOW_SIGNING_KEY,
  };
}

// The Worker owns the existing receipt, photo, and history. Send only workflow
// values to Spring, with no citizen identifiers, coordinates, or report text.
export async function checkSpringWorkflow(config, operation, fields, test = false) {
  const mode = config.springWorkflowMode ?? "off";
  if (mode === "off" || (mode === "test" && !test)) return;
  const unavailable = () => new ApiError(
    "SPRING_WORKFLOW_UNAVAILABLE", "처리 규칙을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.", 503);
  try {
    if (!["test", "required"].includes(mode) || (!config.springWorkflowSigningKey && (config.springWorkflowKey?.length ?? 0) < 24)) throw unavailable();
    const origin = new URL(config.springWorkflowOrigin);
    if (origin.protocol !== "https:" || origin.username || origin.password ||
        origin.pathname !== "/" || origin.search || origin.hash) throw unavailable();
    const endpoint = new URL(`/internal/workflow/${operation}`, origin);
    const headers = { "Content-Type": "application/json" };
    if (config.springWorkflowSigningKey) {
      const time = Math.floor(Date.now() / 1_000);
      const signature = sign("sha256", Buffer.from(`${endpoint.pathname}\n${time}`),
        config.springWorkflowSigningKey).toString("base64url");
      headers["X-Kroad-Signature"] = `${time}.${signature}`;
    } else {
      headers["X-Kroad-Connector"] = config.springWorkflowKey;
    }
    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(fields),
      redirect: "error",
      signal: AbortSignal.timeout(4_000),
    });
    if (response.status !== 200 || (await response.json()).approved !== true) throw unavailable();
  } catch {
    throw unavailable();
  }
}
