import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { classifyPhoto, classifierHint, photoClassifierConfig } from "../src/photo-classifier.mjs";
import { handle } from "../src/api.mjs";

const photo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII=";
const config = { photoMlMode: "shadow", photoMlUrl: "http://127.0.0.1:8791", photoMlToken: "unit-test-ml-token-with-at-least32chars" };
const prediction = (changes = {}) => ({ protocol: "kroad-photo-classifier/v1", modelId: "a".repeat(64), datasetKind: "field", assistEligible: true, abstained: false, candidates: [{ issueType: "pothole", score: 0.95 }, { issueType: "none", score: 0.05 }], ...changes });
async function stub(run, fake) {
  const original = globalThis.fetch;
  globalThis.fetch = fake;
  try { await run(); } finally { globalThis.fetch = original; }
}

test("disabled or invalid optional ML does not make a network call", async () => stub(async () => {
  assert.equal((await classifyPhoto(photo, {})).status, "off");
  assert.equal((await classifyPhoto(photo, { ...config, photoMlToken: "short" })).status, "not_configured");
  assert.equal(photoClassifierConfig({ ...config, photoMlUrl: "http://192.168.1.4:8791" }).configured, false);
  assert.equal(photoClassifierConfig({ ...config, photoMlUrl: "https://user:secret@model.example/" }).configured, false);
  assert.equal(photoClassifierConfig({ ...config, photoMlTimeoutMs: "999999" }).configured, false);
}, () => { throw new Error("Must not call fetch"); }));

test("shadow records a real model response without placing it in the Gemini prompt", async () => stub(async () => {
  const result = await classifyPhoto(photo, config);
  assert.equal(result.status, "predicted"); assert.equal(result.usedInPrompt, false);
  assert.equal(classifierHint(result), null);
  assert.ok(!JSON.stringify(result).includes(config.photoMlToken));
}, async (url, options) => {
  assert.equal(String(url), "http://127.0.0.1:8791/v1/classify");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers.Authorization, "Bearer " + config.photoMlToken);
  assert.deepEqual(JSON.parse(options.body), { photoDataUrl: photo });
  return Response.json(prediction());
}));

test("assist accepts only an evaluated field model and a non-abstained prediction", async () => {
  for (const [changes, expected] of [[{}, true], [{ datasetKind: "synthetic" }, false], [{ datasetKind: "public_pilot" }, false], [{ assistEligible: false }, false], [{ abstained: true }, false], [{ candidates: [{ issueType: "unknown", score: 0.9 }, { issueType: "pothole", score: 0.1 }] }, false]]) {
    await stub(async () => {
      const result = await classifyPhoto(photo, { ...config, photoMlMode: "assist" });
      assert.equal(result.usedInPrompt, expected);
      assert.equal(Boolean(classifierHint(result)), expected);
    }, async () => Response.json(prediction(changes)));
  }
});

test("invalid model contracts and errors fail open to the existing Gemini path", async () => {
  const replies = [() => Response.json(prediction({ protocol: "wrong" })), () => Response.json(prediction({ modelId: "../path" })),
    () => Response.json(prediction({ candidates: [{ issueType: "pothole", score: 0.95 }, { issueType: "pothole", score: 0.05 }] })),
    () => Response.json(prediction({ candidates: [{ issueType: "pothole", score: 0.9 }, { issueType: "none", score: 0.8 }] })),
    () => Response.json(prediction({ candidates: [{ issueType: "execute_tool", score: 0.95 }, { issueType: "none", score: 0.05 }] })),
    () => new Response("x".repeat(33_000)), () => new Response("{}", { status: 503 }), () => { throw new Error("Offline"); }];
  for (const reply of replies) await stub(async () => {
    assert.equal((await classifyPhoto(photo, config)).status, "unavailable");
  }, reply);
});

test("an unreachable model has a bounded timeout", async () => stub(async () => {
  const start = Date.now();
  assert.equal((await classifyPhoto(photo, { ...config, photoMlTimeoutMs: 100 })).status, "unavailable");
  assert.ok(Date.now() - start < 1000);
}, async (_url, options) => new Promise((_, reject) => {
  const timer = setTimeout(() => reject(new Error("Test deadline")), 800);
  options.signal.addEventListener("abort", () => { clearTimeout(timer); reject(options.signal.reason); }, { once: true });
})));

const analysis = { intent: "road_report", suggestedTopic: "road", issueType: "pothole", uncertainty: "ambiguous", reply: "현장 상태를 확인해 주세요.", observations: ["노면에 어두운 부분이 보입니다."], category: null, title: "", summary: "", description: "", reason: "사진으로 구멍 여부를 확인하기 어렵습니다.", question: "패인 구멍인가요?", options: ["패인 구멍", "그림자", "확인 불가"], sourceIds: ["photo-pothole"], ready: false };
test("ML cannot fabricate a report when the required Gemini service is not configured", async () => stub(async () => {
  const key = "test-internal-key-with-at-least32chars";
  const response = await handle(new Request("http://test.local/v1/assistant/chat", {
    method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ topic: "road", photoDataUrl: photo, allowAiProcessing: true }),
  }), { ...config, key });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, "AI_NOT_CONFIGURED");
}, () => { throw new Error("No ML-only substitute request is allowed"); }));
test("photo -> optional ML -> Gemini + RAG -> existing clarification, with no unintended intake", async () => {
  for (const mode of ["shadow", "assist", "offline"]) {
    const folder = await mkdtemp(path.join(os.tmpdir(), "kroad-ml-flow-"));
    let ml = 0, gemini = 0;
    try {
      await stub(async () => {
        const result = await handle(new Request("http://test.local/v1/assistant/chat", {
          method: "POST", headers: { Authorization: "Bearer test-internal-key-with-at-least32chars", "Content-Type": "application/json" },
          body: JSON.stringify({ topic: "road", photoDataUrl: photo, allowAiProcessing: true }),
        }), { ...config, photoMlMode: mode === "offline" ? "assist" : mode, key: "test-internal-key-with-at-least32chars", geminiApiKey: "test-provider-key", reportsDir: folder });
        assert.equal(result.status, 200);
        const body = await result.json();
        assert.equal(body.phase, "needs_clarification"); assert.equal(body.analysis.ready, false); assert.ok(!body.report);
        assert.equal(ml, 1); assert.equal(gemini, 1);
        const saved = JSON.parse(await readFile(path.join(folder, "_assistant", body.sessionId + ".json"), "utf8"));
        assert.equal(saved.photoClassifier.status, mode === "offline" ? "unavailable" : "predicted");
        assert.equal(saved.photoClassifier.usedInPrompt, mode === "assist");
        assert.ok(!JSON.stringify(saved).includes(config.photoMlToken));
      }, async (url, options) => {
        if (String(url).includes("127.0.0.1:8791")) {
          ml++;
          if (mode === "offline") throw new Error("Model unavailable");
          return Response.json(prediction());
        }
        gemini++;
        const payload = JSON.parse(options.body), context = JSON.parse(payload.contents.at(-1).parts[0].text).context;
        assert.ok(context.references.some((source) => source.id === "photo-pothole"));
        assert.equal(Boolean(context.photoClassifier), mode === "assist");
        if (mode === "assist") assert.match(payload.systemInstruction.parts[0].text, /보조 점수/);
        return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(analysis) }] } }] });
      });
    } finally {
      if (folder.startsWith(os.tmpdir() + path.sep)) await rm(folder, { recursive: true, force: true });
    }
  }
});
