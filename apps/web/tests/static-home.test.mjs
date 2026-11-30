import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { browserMobileHelpers } from '../k-road/mobile-helpers.mjs';

const source = readFileSync(new URL('../k-road/app.js', import.meta.url), 'utf8').replace('__MOBILE_REPORT_HELPERS__', browserMobileHelpers).replace('__COMMON_UI__', '');
function app(fetcher = async () => Response.json({ reports: [], unavailable: [] })) {
  const storage = new Map(), nodes = new Map(), listeners = {};
  const document = { addEventListener() {}, getElementById(id) { if (!nodes.has(id)) nodes.set(id, { textContent: id === 'publicComplaints' ? '{"records":[]}' : '{"locations":[]}' }); return nodes.get(id); } };
  const context = vm.createContext({ document, navigator: {}, window: { addEventListener(name, fn) { listeners[name] = fn; } }, localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) }, fetch: fetcher, AbortController, AbortSignal, Response, File, Blob, console, setTimeout, clearTimeout });
  vm.runInContext(source + '\nrenderActiveScreen = () => {}; renderReport = () => {}; showToast = () => {}; openModal = () => {}; globalThis.qa = { state, mobileReport, freshReport, setPhotoConsent, refreshMyPage, cancelMyTracking, openReportCamera, closeReportCamera };', context);
  return { ...context.qa, context, storage, nodes, listeners };
}
const receipts = Array.from({ length: 12 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, title: '제보 ' + i, topic: 'road', category: 'caution', receiptToken: 'a'.repeat(43), createdAt: new Date(Date.UTC(2026, 10, 30, 0, 0, i)).toISOString() }));

test('new home requests only the visible five receipts and preserves the other pages', async () => {
  const counts = [], a = app(async (_, options) => { const sent = JSON.parse(options.body).receipts; counts.push(sent.length); return Response.json({ reports: [], unavailable: [] }); });
  a.state.receipts = receipts;
  await a.refreshMyPage(); a.state.myPage = 2; await a.refreshMyPage(); a.state.myPage = 3; await a.refreshMyPage();
  assert.deepEqual(counts, [5, 5, 2]); assert.equal(a.state.receipts.length, 12);
  assert.equal(a.mobileReport.myReportPage(a.state.receipts, 3).receipts.length, 2);
});

test('a late old-page response cannot replace a newer page or a new receipt', async () => {
  const pending = [], a = app((_, options) => new Promise(resolve => pending.push({ resolve, options })));
  a.state.receipts = receipts;
  const first = a.refreshMyPage(); a.state.myPage = 2; const second = a.refreshMyPage();
  assert.equal(pending[0].options.signal.aborted, true);
  pending[1].resolve(Response.json({ reports: [], unavailable: [] })); await second;
  pending[0].resolve(Response.json({ reports: [], unavailable: [receipts[11].id] })); await first;
  assert.equal(a.state.myPage, 2); assert.equal(a.state.unavailable.length, 0); assert.equal(a.state.receipts.length, 12);
});

test('new home persists explicit consent and observes withdrawal from another tab', () => {
  const a = app(); assert.equal(a.freshReport().consent, false);
  a.setPhotoConsent(true); assert.equal(a.freshReport().consent, true);
  a.storage.delete(a.mobileReport.PHOTO_CONSENT_KEY); a.listeners.storage({ key: a.mobileReport.PHOTO_CONSENT_KEY });
  assert.equal(a.state.report.consent, false); assert.equal(a.freshReport().consent, false);
});

test('closing the camera before permission resolves releases the late stream without opening a preview', async () => {
  const a = app(); let resolve, stopped = 0, constraints;
  a.context.window.isSecureContext = true;
  a.context.navigator.mediaDevices = { getUserMedia(value) { constraints = value; return new Promise(done => { resolve = done; }); } };
  const opening = a.openReportCamera(); a.closeReportCamera();
  resolve({ getTracks: () => [{ stop() { stopped++; } }] }); await opening;
  assert.equal(stopped, 1); assert.equal(constraints.audio, false); assert.equal(constraints.video.facingMode.ideal, 'environment');
  assert.equal(a.nodes.has('reportCameraVideo'), false);
});
