import { ApiError } from "./errors.mjs";

export function springWorkflowConfig(env) {
  return {
    springWorkflowMode: env.KROAD_SPRING_WORKFLOW_MODE,
    springWorkflowOrigin: env.KROAD_SPRING_WORKFLOW_ORIGIN,
    springWorkflowKey: env.KROAD_SPRING_WORKFLOW_KEY,
    springWorkflowSigningKey: env.KROAD_SPRING_WORKFLOW_SIGNING_KEY,
  };
}

const unavailable = () => new ApiError(
  "SPRING_WORKFLOW_UNAVAILABLE", "Spring 처리 규칙을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.", 503);

async function requestDecision(config, url, fields, timeoutMs) {
  const headers = { "Content-Type": "application/json" };
  if (config.springWorkflowSigningKey) {
    const time = Math.floor(Date.now() / 1_000);
    const pem = config.springWorkflowSigningKey.replace(/-----[^-]+-----|\s/g, "");
    const key = await crypto.subtle.importKey("pkcs8", Buffer.from(pem, "base64"),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    const signed = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key,
      new TextEncoder().encode(`${url.pathname}\n${time}`));
    headers["X-Kroad-Signature"] = `${time}.${Buffer.from(signed).toString("base64url")}`;
  } else {
    headers["X-Kroad-Connector"] = config.springWorkflowKey;
  }
  const response = await fetch(url.href, {
    method: "POST", headers, body: JSON.stringify(fields), redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if ([502, 503, 504].includes(response.status)) {
    await response.body?.cancel();
    throw new DOMException("Spring startup is pending", "TimeoutError");
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    throw unavailable();
  }
  const decision = (await response.json()).approved;
  if (typeof decision !== "boolean") throw unavailable();
  return decision;
}

// Wake Render before signing again so cold startup cannot expire the signature.
async function waitForSpring(origin) {
  const deadline = Date.now() + 65_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(new URL("/healthz", origin).href, {
        redirect: "manual", signal: AbortSignal.timeout(Math.max(1, Math.min(8_000, deadline - Date.now()))),
      });
      if (response.status === 200 && response.headers.get("content-type")?.startsWith("text/plain")) {
        if ((await response.text()).trim() === "ok") return;
      } else {
        await response.body?.cancel();
      }
    } catch (error) {
      if (!(error instanceof TypeError) && error?.name !== "TimeoutError") throw error;
    }
    if (Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, Math.min(1_000, deadline - Date.now())));
  }
  throw unavailable();
}

// The Worker owns the existing receipt, photo, and history. Spring receives only workflow values.
export async function checkSpringWorkflow(config, operation, fields, test = false) {
  const mode = config.springWorkflowMode ?? "off";
  if (mode === "off" || (mode === "test" && !test)) return;
  let decision;
  let warmed = false;
  try {
    if (!["test", "active", "required"].includes(mode) ||
        (!config.springWorkflowSigningKey && (config.springWorkflowKey?.length ?? 0) < 24)) throw unavailable();
    const origin = new URL(config.springWorkflowOrigin);
    if (origin.protocol !== "https:" || origin.username || origin.password ||
        origin.pathname !== "/" || origin.search || origin.hash) throw unavailable();
    const endpoint = new URL(`/internal/workflow/${operation}`, origin);
    try {
      decision = await requestDecision(config, endpoint, fields, 4_000);
    } catch (error) {
      if (operation !== "transition" || error?.name !== "TimeoutError") throw error;
      await waitForSpring(origin);
      warmed = true;
      decision = await requestDecision(config, endpoint, fields, 8_000);
    }
  } catch (error) {
    const fallback = mode === "active" && operation === "intake";
    console.warn("spring_workflow_unavailable", { operation, test, warmed, fallback, errorType: error?.name });
    if (fallback) return;
    throw unavailable();
  }
  if (!decision) throw new ApiError("SPRING_WORKFLOW_REJECTED", "처리 규칙에 맞지 않아 접수 또는 변경을 완료하지 못했습니다.", 409);
  console.info("spring_workflow_approved", { operation, test, warmed });
}
