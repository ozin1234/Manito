// One-time codes that move receipts (report id + secret token) to another device or between the app and the web.
// The code travels only in POST bodies and is never stored: the record is named by a hash of the code and encrypted
// with a key derived from it, so the stored data alone cannot reveal the tokens. Codes expire after 10 minutes and
// are deleted on first use.
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt } from "node:crypto";
import path from "node:path";
import { mkdir, readFile, readdir, unlink, writeFile } from "./storage.mjs";
import { ApiError } from "./errors.mjs";
import { getTrackedReport } from "./reports.mjs";

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // no 0/O, 1/I: 10 chars = 50 bits
const TTL_MS = 10 * 60_000;
const folder = (config) => path.join(config.reportsDir, "_transfer");
const digest = (label, code) => createHash("sha256").update(`kroad-transfer-${label}:${code}`).digest();
const fileFor = (config, code) => path.join(folder(config), `${digest("id", code).toString("hex")}.json`);
const normalize = (value) => (typeof value === "string" ? value.toUpperCase().replace(/[\s-]/g, "") : "");
const gone = async (file) => { try { await unlink(file); } catch (error) { if (error.code !== "ENOENT") throw error; } };
const notFound = () => new ApiError("TRANSFER_NOT_FOUND", "코드를 찾지 못했거나 만료됐어요. 보내는 기기에서 새 코드를 만들어 주세요.", 404);

function receiptsOf(body) {
  if (!Array.isArray(body?.receipts) || body.receipts.length < 1 || body.receipts.length > 100) throw new ApiError("INVALID_RECEIPTS", "옮길 접수증을 확인해 주세요.", 400);
  return body.receipts.filter((r) => /^[0-9a-f-]{36}$/.test(r?.id ?? "") && /^[A-Za-z0-9_-]{43}$/.test(r?.receiptToken ?? "")).map((r) => ({ id: r.id, receiptToken: r.receiptToken }));
}

export async function createTransfer(config, body) {
  const candidates = receiptsOf(body);
  // only receipts the server can verify are carried over
  const receipts = (await Promise.all(candidates.map(async (r) => ((await getTrackedReport(config, r.id, r.receiptToken)) ? r : null)))).filter(Boolean);
  if (!receipts.length) throw new ApiError("NO_VALID_RECEIPTS", "옮길 수 있는 접수증이 없어요.", 400);
  await mkdir(folder(config), { recursive: true, mode: 0o700 });
  const now = Date.now();
  for (const name of await readdir(folder(config))) { // drop expired codes
    if (!name.endsWith(".json")) continue;
    try { if (JSON.parse(await readFile(path.join(folder(config), name), "utf8")).expiresAt < now) await gone(path.join(folder(config), name)); } catch { /* concurrent delete */ }
  }
  const code = Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", digest("key", code), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(receipts), "utf8"), cipher.final()]);
  const expiresAt = now + TTL_MS;
  await writeFile(fileFor(config, code), JSON.stringify({ iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64"), expiresAt }), { flag: "wx", mode: 0o600 });
  return { code: `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`, count: receipts.length, expiresAt: new Date(expiresAt).toISOString() };
}

export async function redeemTransfer(config, body) {
  const code = normalize(body?.code);
  if (!new RegExp(`^[${ALPHABET}]{10}$`).test(code)) throw new ApiError("INVALID_TRANSFER_CODE", "코드 10자리를 확인해 주세요.", 400);
  const file = fileFor(config, code);
  let record;
  try { record = JSON.parse(await readFile(file, "utf8")); } catch (error) { if (error.code === "ENOENT") throw notFound(); throw error; }
  if (!(record.expiresAt >= Date.now())) {
    await gone(file);
    throw notFound();
  }
  const decipher = createDecipheriv("aes-256-gcm", digest("key", code), Buffer.from(record.iv, "base64"));
  decipher.setAuthTag(Buffer.from(record.tag, "base64"));
  const receipts = JSON.parse(Buffer.concat([decipher.update(Buffer.from(record.data, "base64")), decipher.final()]).toString("utf8"));
  const reports = (await Promise.all(receipts.map(async (r) => {
    const report = await getTrackedReport(config, r.id, r.receiptToken);
    return report ? { ...report, receiptToken: r.receiptToken } : null;
  }))).filter(Boolean);
  // Release receipts only to the request that successfully consumes the code.
  try { await unlink(file); } catch (error) { if (error.code === "ENOENT") throw notFound(); throw error; }
  return { reports };
}
