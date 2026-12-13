import { ApiError } from "./errors.mjs";

export function springWorkflowConfig(env) {
  return {
    springWorkflowMode: env.KROAD_SPRING_WORKFLOW_MODE,
    springWorkflowOrigin: env.KROAD_SPRING_WORKFLOW_ORIGIN,
    springWorkflowKey: env.KROAD_SPRING_WORKFLOW_KEY,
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
    if (!["test", "required"].includes(mode) || config.springWorkflowKey?.length < 24 ||
        !config.springWorkflowKey) throw unavailable();
    const origin = new URL(config.springWorkflowOrigin);
    if (origin.protocol !== "https:" || origin.username || origin.password ||
        origin.pathname !== "/" || origin.search || origin.hash) throw unavailable();
    const response = await fetch(new URL(`/internal/workflow/${operation}`, origin), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Kroad-Connector": config.springWorkflowKey },
      body: JSON.stringify(fields),
      redirect: "error",
      signal: AbortSignal.timeout(4_000),
    });
    if (response.status !== 200 || (await response.json()).approved !== true) throw unavailable();
  } catch {
    throw unavailable();
  }
}
