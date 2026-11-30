import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID, randomBytes } from "node:crypto";
import { handle } from "../src/api.mjs";
import { hashAdminPassword } from "../src/admin-auth.mjs";

const photo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII=";
const key = "test-submission-test-key-32-characters";
const testKey = "device-test-key-0123456789";
const ready = { intent: "road_report", suggestedTopic: "road", issueType: "pothole", reply: "도로 파손을 확인했어요.", uncertainty: "clear", observations: ["노면이 파였습니다."], category: "danger", title: "도로 파손 점검 요청", summary: "도로 표면 파손으로 점검이 필요합니다.", description: "사진에서 도로 표면이 움푹 파인 상태를 관찰했습니다.", reason: "노면 파손 단서로 분류했습니다.", question: "", options: [], sourceIds: ["manito-photo-uncertainty"], ready: true };
const input = () => ({ requestId: randomUUID(), requestToken: randomBytes(32).toString("base64url"), topic: "road", photoDataUrl: photo, allowAiProcessing: true, submitToAdmin: true, allowAdminSubmission: true });
async function call(config, route, { body, session, method, test } = {}) {
  return handle(new Request("http://test.local/v1/" + route, { method: method ?? (body === undefined ? "GET" : "POST"), headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", ...(session ? { "X-KROAD-Admin-Session": session } : {}), ...(test ? { "X-KROAD-Test-Key": test } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), config);
}

test("only the server test key files a report as test data, hidden from the default admin list and purgeable", async () => {
  const reportsDir = await mkdtemp(path.join(os.tmpdir(), "kroad-testkey-")), fetch = globalThis.fetch;
  const config = { reportsDir, key, testKey, geminiApiKey: "test-provider-key", adminUsername: "test-admin", adminPasswordHash: hashAdminPassword("test-password-only"), adminSessionSecret: "test-session-secret-with-at-least32chars" };
  try {
    globalThis.fetch = async () => Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(ready) }] } }] });
    const real = await (await call(config, "assistant/chat", { body: input() })).json();
    const wrong = await call(config, "assistant/chat", { body: input(), test: "not-the-server-test-key" });
    const trial = await (await call(config, "assistant/chat", { body: input(), test: testKey })).json();
    const status = async (test) => (await (await call(config, "assistant/status", { test })).json()).testRun;
    assert.equal(await status(testKey), true); assert.equal(await status("not-the-server-test-key"), false); assert.equal(await status(), undefined);
    assert.equal(wrong.status, 403);
    for (const result of [real, trial]) assert.equal(result.phase, "submitted");
    const token = (await (await call(config, "admin/login", { body: { username: "test-admin", password: "test-password-only" } })).json()).token;
    const list = async (query = "") => (await (await call(config, "admin/cases" + query, { session: token })).json());
    const ids = (body) => body.cases.filter((row) => row.origin === "community").map((row) => row.id).sort();
    assert.deepEqual(ids(await list()), [real.report.id]);
    assert.equal((await list()).testCount, 1);
    assert.deepEqual(ids(await list("?test=only")), [trial.report.id]);
    assert.equal(ids(await list("?test=include")).length, 2);
    assert.equal((await call(config, "admin/cases?test=maybe", { session: token })).status, 400);
    // the reporter can still track a test receipt
    const tracked = await (await call(config, "reports/tracking", { body: { receipts: [{ id: trial.report.id, receiptToken: trial.report.receiptToken }] } })).json();
    assert.equal(tracked.reports.length, 1);
    assert.equal((await call(config, "admin/test-reports/purge", { body: {} })).status, 401);
    assert.deepEqual(await (await call(config, "admin/test-reports/purge", { body: {}, session: token })).json(), { deleted: 1 });
    assert.equal((await list("?test=include")).cases.filter((row) => row.origin === "community").length, 1);
    assert.ok(!(await readdir(reportsDir)).some((name) => name.startsWith(trial.report.id)));
    assert.ok(!(await readdir(path.join(reportsDir, "_assistant"))).some((name) => name.startsWith(trial.report.id)));
  } finally { globalThis.fetch = fetch; if (reportsDir.startsWith(os.tmpdir() + path.sep)) await rm(reportsDir, { recursive: true, force: true }); }
});
