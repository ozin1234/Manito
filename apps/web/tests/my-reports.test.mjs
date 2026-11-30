import test from "node:test";
import assert from "node:assert/strict";
import { readMyReports, rememberMyReport, myReportProgress, trackMyReports, myReportPins, setMyReportLocation, myReportPage, myReportPageForId } from "../lib/my-reports.ts";
const report = { id: "11111111-1111-4111-8111-111111111111", title: "확인한 보행로 파손", topic: "road", category: "danger", createdAt: "2026-11-25T00:00:00+09:00" };
test("only a saved receipt enters my list and it survives serialization without duplicating", () => {
  assert.deepEqual(readMyReports(null), []);
  const once = rememberMyReport([], report), twice = rememberMyReport(once, report);
  assert.equal(twice.length, 1); assert.equal(readMyReports(JSON.stringify(twice))[0].id, report.id);
  assert.equal(readMyReports(JSON.stringify([{ ...report, id: "public-board-other-person" }])).length, 0);
  assert.deepEqual(readMyReports("broken JSON"), []);
});

test("private receipt refresh keeps only owned reports and never stores server-only hashes", async () => {
  const original = globalThis.fetch, receiptToken = "x".repeat(43);
  const owned = rememberMyReport([], { ...report, receiptToken, submission: { destination: "kroad_admin", method: "photo_ai", confirmation: "multiple_choice", reference: "KR-11111111" }, description: "사진에서 보행로 파손을 확인했습니다.", receiptHash: "not-a-client-field" });
  assert.ok(!("receiptHash" in owned[0]));
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "/api/v1/reports/tracking"); assert.equal(JSON.parse(options.body).receipts[0].receiptToken, receiptToken);
    return Response.json({ reports: [{ report: { ...owned[0], title: "관리자에게 접수된 보행로 파손" }, progress: { caseId: report.id, status: "reviewing", message: "관리자가 내용을 검토합니다.", updatedAt: report.createdAt, department: "도로관리" } }, { report: { ...report, id: "22222222-2222-4222-8222-222222222222" }, progress: { caseId: "22222222-2222-4222-8222-222222222222" } }], unavailable: [] });
  };
  try { const tracked = await trackMyReports(owned); assert.equal(tracked.receipts.length, 1); assert.equal(tracked.receipts[0].title, "관리자에게 접수된 보행로 파손"); assert.equal(tracked.updates[0].status, "reviewing"); assert.equal(tracked.receipts[0].receiptToken, receiptToken); }
  finally { globalThis.fetch = original; }
});
test("only owned receipts with confirmed domestic locations become private map pins", () => {
  const located = { ...report, receiptToken: "x".repeat(43), lat: 37.8813, lng: 127.7299, locationSource: "map", locationStatus: "provided", submission: { destination: "kroad_admin", method: "photo_ai", confirmation: "photo", reference: "KR-11111111" } };
  const receipts = readMyReports(JSON.stringify([located]));
  assert.equal(receipts[0].lat, located.lat); assert.equal(myReportPins(receipts, "road").length, 1);
  assert.equal(myReportPins(receipts, "living").length, 0); assert.equal(myReportPins(receipts, "road", [report.id]).length, 0);
  assert.equal(myReportPins([{ ...located, receiptToken: undefined }], "road").length, 0);
  assert.equal(myReportPins(readMyReports(JSON.stringify([{ ...located, lat: null, lng: null }])), "road").length, 0);
  assert.equal(myReportPins(readMyReports(JSON.stringify([{ ...located, lat: 0 }])), "road").length, 0);
  assert.ok(!("receiptToken" in myReportPins(receipts, "road")[0]));
});

test("saved locations retain the receipt and immediately produce an owned map pin", async () => {
  const original = globalThis.fetch, receipt = { ...report, receiptToken: "x".repeat(43), submission: { destination: "kroad_admin", method: "photo_ai", confirmation: "photo", reference: "KR-11111111" } };
  const location = { lat: 37.8813, lng: 127.7299, locationSource: "map", locationAccuracyM: null, locationCapturedAt: null };
  globalThis.fetch = async (url, options) => { assert.equal(url, `/api/v1/reports/${report.id}/location`); assert.equal(options.method, "PATCH"); assert.equal(JSON.parse(options.body).receiptToken, receipt.receiptToken); return Response.json({ report: { ...receipt, ...location, locationStatus: "provided" } }); };
  try { const saved = await setMyReportLocation(receipt, location); assert.equal(saved.receiptToken, receipt.receiptToken); assert.equal(myReportPins([saved], "road").length, 1); }
  finally { globalThis.fetch = original; }
});

test("resolution display follows public management status and closed does not imply resolution", () => {
  const update = { caseId: report.id, status: "in_progress", message: "담당 부서가 현장을 확인 중입니다.", department: "도로관리", updatedAt: report.createdAt };
  assert.equal(myReportProgress().step, 0);
  assert.equal(myReportProgress(update).step, 2);
  assert.equal(myReportProgress({ ...update, status: "resolved" }).tone, "resolved");
  assert.notEqual(myReportProgress({ ...update, status: "closed" }).tone, "resolved");
  assert.match(myReportProgress({ ...update, status: "closed" }).resolution, /별도 확인/);
});

test("my receipts paginate newest first in groups of five without losing older receipts", () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({ ...report, id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, createdAt: new Date(Date.UTC(2026, 10, index + 1)).toISOString() }));
  const first = myReportPage(rows), second = myReportPage(rows, 2), last = myReportPage(rows, 99);
  assert.equal(first.receipts.length, 5); assert.equal(second.receipts.length, 5); assert.equal(last.receipts.length, 2); assert.equal(last.page, 3);
  assert.equal(first.receipts[0].id, rows[11].id); assert.equal(rows[0].id, "00000000-0000-4000-8000-000000000000", "input order is preserved");
  assert.equal(new Set([...first.receipts, ...second.receipts, ...last.receipts].map((row) => row.id)).size, 12);
  assert.equal(myReportPageForId(rows, rows[0].id), 3); assert.equal(myReportPage(rows, -1).page, 1); assert.equal(myReportPage([], 20).page, 1);
});
test("refreshing a displayed receipt page sends only its five tokens and accepts cancellation", async () => {
  const original = globalThis.fetch, controller = new AbortController();
  const rows = Array.from({ length: 12 }, (_, index) => ({ ...report, id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, receiptToken: "x".repeat(43), createdAt: new Date(Date.UTC(2026, 10, index + 1)).toISOString() }));
  let requests = 0;
  globalThis.fetch = async (url, options) => { requests++; assert.equal(url, "/api/v1/reports/tracking"); assert.deepEqual(JSON.parse(options.body).receipts.map((row) => row.id), myReportPage(rows, 2).receipts.map((row) => row.id)); assert.equal(options.signal.aborted, false); controller.abort(); assert.equal(options.signal.aborted, true); return Response.json({ reports: [], unavailable: [] }); };
  try { const result = await trackMyReports(myReportPage(rows, 2).receipts, controller.signal); assert.equal(result.receipts.length, 5); assert.equal(requests, 1); assert.equal(rows.length, 12); }
  finally { globalThis.fetch = original; }
});
