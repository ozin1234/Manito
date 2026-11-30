import test from "node:test";
import assert from "node:assert/strict";
import { PHOTO_CONSENT_VERSION, hasPhotoConsent, photoConsentRecord } from "../lib/photo-consent.ts";
import { cameraPhoto, stopReportCamera } from "../lib/report-camera.ts";

test("photo consent requires an explicit grant for the current policy and survives reload serialization", () => {
  assert.equal(hasPhotoConsent(null), false);
  assert.equal(hasPhotoConsent("true"), false);
  assert.equal(hasPhotoConsent("broken"), false);
  const saved = photoConsentRecord();
  assert.equal(hasPhotoConsent(saved), true);
  assert.equal(hasPhotoConsent(JSON.stringify({ ...JSON.parse(saved), version: "old" })), false);
  assert.equal(hasPhotoConsent(JSON.stringify({ version: PHOTO_CONSENT_VERSION, granted: false, grantedAt: new Date().toISOString() })), false);
  assert.equal(hasPhotoConsent(JSON.stringify({ version: PHOTO_CONSENT_VERSION, granted: true })), false);
  assert.equal(hasPhotoConsent(null), false, "removing the saved grant revokes future photo requests");
});
test("closing a camera stops every track and a missing stream is harmless", () => {
  const stopped = []; stopReportCamera({ getTracks: () => [{ stop: () => stopped.push("rear") }, { stop: () => stopped.push("auxiliary") }] });
  assert.deepEqual(stopped, ["rear", "auxiliary"]); stopReportCamera(null);
});
test("camera frame capture is bounded, creates a JPEG file and does not upscale", async () => {
  const calls = [], canvas = { width: 0, height: 0, getContext: () => ({ drawImage: (...args) => calls.push(args) }), toBlob: (callback, mime, quality) => { assert.equal(mime, "image/jpeg"); assert.equal(quality, .85); callback(new Blob(["fixture"], { type: mime })); } };
  const frame = { videoWidth: 4032, videoHeight: 3024 }, file = await cameraPhoto(frame, () => canvas);
  assert.equal(canvas.width, 1280); assert.equal(canvas.height, 960); assert.equal(calls[0][0], frame); assert.equal(file.type, "image/jpeg");
  assert.equal(file.name, "kroad-camera.jpg"); assert.equal(await file.text(), "fixture");
  await cameraPhoto({ videoWidth: 640, videoHeight: 480 }, () => canvas);
  assert.equal(canvas.width, 640); assert.equal(canvas.height, 480);
});
test("an unready camera or failed canvas cannot submit an empty photo", async () => {
  await assert.rejects(cameraPhoto({ videoWidth: 0, videoHeight: 0 }), /준비/);
  await assert.rejects(cameraPhoto({ videoWidth: Infinity, videoHeight: 100 }), /준비/);
  await assert.rejects(cameraPhoto({ videoWidth: 640, videoHeight: 480 }, () => ({ getContext: () => null })), /준비/);
  await assert.rejects(cameraPhoto({ videoWidth: 640, videoHeight: 480 }, () => ({ getContext: () => ({ drawImage() {} }), toBlob: (callback) => callback(null) })), /저장/);
});
