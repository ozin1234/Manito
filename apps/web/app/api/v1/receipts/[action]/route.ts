import { NextResponse } from "next/server";
// Receipt transfer codes (local/Next deployments; the hosted Worker routes /api/v1 straight to services/api).
export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  const base = process.env.KROAD_API_URL, key = process.env.KROAD_API_KEY;
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  const { action } = await context.params;
  if (!["transfer", "redeem"].includes(action)) return NextResponse.json({ error: { message: "지원하지 않는 요청입니다." } }, { status: 404, headers });
  if (!base || !key) return NextResponse.json({ error: { message: "접수증 서버 설정을 확인해 주세요." } }, { status: 503, headers });
  try {
    const body = await request.text();
    if (new TextEncoder().encode(body).length > 24_000) return NextResponse.json({ error: { message: "접수증 크기를 확인해 주세요." } }, { status: 413, headers });
    const result = await fetch(new URL(`/v1/receipts/${action}`, base), { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body, cache: "no-store", signal: AbortSignal.timeout(20_000) });
    return NextResponse.json(await result.json(), { status: result.status, headers });
  } catch { return NextResponse.json({ error: { message: "접수증 코드를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요." } }, { status: 503, headers }); }
}
