import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID, randomBytes } from "node:crypto";
import { handle } from "../src/api.mjs";
import { hashAdminPassword } from "../src/admin-auth.mjs";

const photo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII=";
const key = "receipt-transfer-test-key-32-characters";
const ready = { intent: "road_report", suggestedTopic: "road", issueType: "pothole", reply: "도로 파손을 확인했어요.", uncertainty: "clear", observations: ["노면이 파였습니다."], category: "danger", title: "도로 파손 점검 요청", summary: "도로 표면 파손으로 점검이 필요합니다.", description: "사진에서 도로 표면이 움푹 파인 상태를 관찰했습니다.", reason: "노면 파손 단서로 분류했습니다.", question: "", options: [], sourceIds: ["manito-photo-uncertainty"], ready: true };
const input = () => ({ requestId: randomUUID(), requestToken: randomBytes(32).toString("base64url"), topic: "road", photoDataUrl: photo, allowAiProcessing: true, submitToAdmin: true, allowAdminSubmission: true });
async function call(config, route, body, { method, session } = {}) {
  return handle(new Request("http://test.local/v1/" + route, { method: method ?? (body === undefined ? "GET" : "POST"), headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", ...(session ? { "X-KROAD-Admin-Session": session } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), config);
}
async function fixture(run) {
  const reportsDir = await mkdtemp(path.join(os.tmpdir(), "kroad-transfer-")), fetch = globalThis.fetch;
  const config = { reportsDir, key, geminiApiKey: "test-provider-key", adminUsername: "test-admin", adminPasswordHash: hashAdminPassword("test-password-only"), adminSessionSecret: "test-session-secret-with-at-least32chars" };
  try {
    globalThis.fetch = async () => Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(ready) }] } }] });
    await run(config, reportsDir);
  } finally { globalThis.fetch = fetch; if (reportsDir.startsWith(os.tmpdir() + path.sep)) await rm(reportsDir, { recursive: true, force: true }); }
}

test("a one-time code moves verified receipts to another device without storing the code or tokens in clear", async () => fixture(async (config, dir) => {
  const a = (await (await call(config, "assistant/chat", input())).json()).report, b = (await (await call(config, "assistant/chat", input())).json()).report;
  const receipts = [{ id: a.id, receiptToken: a.receiptToken }, { id: b.id, receiptToken: b.receiptToken }, { id: randomUUID(), receiptToken: randomBytes(32).toString("base64url") }];
  const created = await call(config, "receipts/transfer", { receipts });
  assert.equal(created.status, 201);
  const { code, count } = await created.json();
  assert.match(code, /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{2}$/); assert.equal(count, 2); // the unknown receipt is dropped
  const stored = await readdir(path.join(dir, "_transfer"));
  assert.equal(stored.length, 1);
  const raw = await readFile(path.join(dir, "_transfer", stored[0]), "utf8");
  for (const secret of [a.receiptToken, b.receiptToken, code.replace(/-/g, "")]) assert.ok(!raw.includes(secret) && !stored[0].includes(secret));
  assert.equal((await call(config, "receipts/redeem", { code: "AAAA-AAAA-AA" })).status, 404);
  assert.equal((await call(config, "receipts/redeem", { code: "nope" })).status, 400);
  const responses = await Promise.all([
    call(config, "receipts/redeem", { code: code.toLowerCase().replace(/-/g, " ") }),
    call(config, "receipts/redeem", { code }),
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 404]);
  const redeemed = await responses.find((response) => response.ok).json();
  assert.deepEqual(redeemed.reports.map((r) => r.id).sort(), [a.id, b.id].sort());
  assert.ok(redeemed.reports.every((r) => /^[A-Za-z0-9_-]{43}$/.test(r.receiptToken) && !("receiptHash" in r)));
  assert.equal((await call(config, "receipts/redeem", { code })).status, 404); // single use
}));

test("an expired code is refused and removed", async () => fixture(async (config, dir) => {
  const a = (await (await call(config, "assistant/chat", input())).json()).report;
  const { code } = await (await call(config, "receipts/transfer", { receipts: [{ id: a.id, receiptToken: a.receiptToken }] })).json();
  const [name] = await readdir(path.join(dir, "_transfer")), file = path.join(dir, "_transfer", name);
  await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, "utf8")), expiresAt: Date.now() - 1 }));
  assert.equal((await call(config, "receipts/redeem", { code })).status, 404);
  assert.deepEqual(await readdir(path.join(dir, "_transfer")), []);
  assert.equal((await call(config, "receipts/transfer", { receipts: [{ id: randomUUID(), receiptToken: randomBytes(32).toString("base64url") }] })).status, 400);
}));

test("the reporter can leave a classification note that only admins see", async () => fixture(async (config) => {
  const a = (await (await call(config, "assistant/chat", input())).json()).report;
  const patch = (body) => call(config, `reports/${a.id}/correction`, body, { method: "PATCH" });
  assert.equal((await patch({ receiptToken: randomBytes(32).toString("base64url"), topic: "living", note: "생활불편이에요" })).status, 404);
  assert.equal((await patch({ receiptToken: a.receiptToken, note: "x".repeat(201) })).status, 400);
  assert.equal((await patch({ receiptToken: a.receiptToken })).status, 400);
  const location = { lat: 37.8813, lng: 127.7299, locationSource: "map" };
  const [correction, locationUpdate] = await Promise.all([
    patch({ receiptToken: a.receiptToken, topic: "living", note: "  도로가 아니라 인도 문제예요  " }),
    call(config, `reports/${a.id}/location`, { receiptToken: a.receiptToken, location }, { method: "PATCH" }),
  ]);
  assert.equal(locationUpdate.status, 200);
  const saved = await correction.json();
  assert.equal(saved.report.reporterCorrection.topic, "living"); assert.equal(saved.report.reporterCorrection.note, "도로가 아니라 인도 문제예요");
  const token = (await (await call(config, "admin/login", { username: "test-admin", password: "test-password-only" })).json()).token;
  const row = (await (await call(config, "admin/cases", undefined, { session: token })).json()).cases.find((c) => c.id === a.id);
  assert.equal(row.reporterCorrection.note, "도로가 아니라 인도 문제예요");
  assert.deepEqual(row.location, { lat: location.lat, lng: location.lng, source: "map" });
  assert.equal((await (await call(config, "reports")).json()).reports.length, 0);
}));
