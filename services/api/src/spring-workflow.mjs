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
  let stage = "configuration";
  let decision;
  try {
    if (!["test", "active", "required"].includes(mode) || (!config.springWorkflowSigningKey && (config.springWorkflowKey?.length ?? 0) < 24)) throw unavailable();
    const origin = new URL(config.springWorkflowOrigin);
    if (origin.protocol !== "https:" || origin.username || origin.password ||
        origin.pathname !== "/" || origin.search || origin.hash) throw unavailable();
    const endpoint = new URL(`/internal/workflow/${operation}`, origin);
    const headers = { "Content-Type": "application/json" };
    if (config.springWorkflowSigningKey) {
      const time = Math.floor(Date.now() / 1_000);
      stage = "sign";
      const pem = config.springWorkflowSigningKey.replace(/-----[^-]+-----|\s/g, "");
      const key = await crypto.subtle.importKey("pkcs8", Buffer.from(pem, "base64"),
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
      const signed = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key,
        new TextEncoder().encode(`${endpoint.pathname}\n${time}`));
      const signature = Buffer.from(signed).toString("base64url");
      headers["X-Kroad-Signature"] = `${time}.${signature}`;
    } else {
      headers["X-Kroad-Connector"] = config.springWorkflowKey;
    }
    stage = "fetch";
    const response = await fetch(endpoint.href, {
      method: "POST",
      headers,
      body: JSON.stringify(fields),
      redirect: "manual",
      signal: AbortSignal.timeout(4_000),
    });
    stage = `response_${response.status}`;
    if (response.status !== 200) throw unavailable();
    decision = (await response.json()).approved;
    if (typeof decision !== "boolean") throw unavailable();
  } catch (error) {
    console.warn("spring_workflow_unavailable", { operation, stage, errorType: error?.name,
      ...(stage === "fetch" && error instanceof TypeError ? { detail: error.message.slice(0, 200) } : {}) });
    if (mode === "active") return;
    throw unavailable();
  }
  if (!decision) throw new ApiError("SPRING_WORKFLOW_REJECTED", "처리 규칙에 맞지 않아 접수 또는 변경을 완료하지 못했습니다.", 409);
  console.info("spring_workflow_approved", { operation, test });
}
