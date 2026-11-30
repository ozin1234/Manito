// Build public/k-road.html from the user's design (design.html) + screen logic (app.js) + public complaint data.
// The design stays as-is; mock data/logic is swapped for the real /api/v1. Tailwind CSS and Leaflet are compiled
// and inlined, so the page loads no CDN. Run: node apps/web/k-road/build.mjs   (from apps/web: pnpm run build:k-road)
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { browserMobileHelpers } from "./mobile-helpers.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = join(HERE, "..");
const OUT = process.argv[2] || join(WEB, "public", "k-road.html");
const read = (p) => readFileSync(p, "utf8");
const require = createRequire(join(WEB, "package.json"));
const leafletDir = dirname(require.resolve("leaflet/package.json"));
// postcss is not a direct dependency of apps/web: use the copy @tailwindcss/postcss itself depends on
const twPostcss = require.resolve("@tailwindcss/postcss");
const { default: tailwind } = await import(pathToFileURL(twPostcss));
const { default: postcss } = await import(pathToFileURL(createRequire(twPostcss).resolve("postcss")));

let html = read(join(HERE, "design.html"));
let app = read(join(HERE, "app.js"));
app = app.replace('__MOBILE_REPORT_HELPERS__', browserMobileHelpers);
const count = (s, part) => s.split(part).length - 1;
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
// Replace every occurrence of `old`, which must occur exactly `n` times.
function sub(old, neu, n = 1) {
  const found = count(html, old);
  assert(found === n, `expected ${n}x, found ${found}: ${JSON.stringify(old.slice(0, 70))}`);
  html = html.split(old).join(neu);
}
// Regex replace of the first match, which must exist (replacement may use $1, $2).
function subRe(re, neu, name) {
  assert(re.test(html), name);
  html = html.replace(re, neu);
}
const all = (s, old, neu) => s.split(old).join(neu);

// Reuse the design's UI helpers without depending on their line numbers.
const commonStart = html.indexOf("    function esc(v)");
const commonEnd = html.indexOf("    /* =========================================================================", commonStart);
assert(commonStart >= 0 && commonEnd > commonStart, "design common UI helpers");
let common = html.slice(commonStart, commonEnd).trimEnd();
common = "    let toastTimer = null, modalReturn = null;\n" + all(common, "whitespace-nowrap", "max-w-[640px] text-left");
common = all(common, "if (e.target.id === 'modalOverlay' && e.target.dataset.locked !== '1') closeModal();",
  "if (e.target.id === 'modalOverlay' && e.target.dataset.locked !== '1') (pinMap ? closePinModal() : closeModal());");
// 알림은 6초 + 닫기 버튼, 모달은 열 때 포커스 이동·배경 inert, 닫을 때 포커스 복귀 (app.js modalFocus)
common = all(common, "}, 2800);", "}, 6000);");
common = all(common, "<span>${esc(msg)}</span>",
  "<span>${esc(msg)}</span><button type=\"button\" onclick=\"document.getElementById('toastArea').innerHTML=''\" aria-label=\"알림 닫기\" class=\"pointer-events-auto shrink-0 -mr-1 w-7 h-7 rounded-lg text-white/80 hover:bg-white/10 flex items-center justify-center\">✕</button>");
common = all(common, "      ov.classList.remove('hidden');\n",
  "      if (ov.classList.contains('hidden')) modalReturn = document.activeElement;\n      ov.classList.remove('hidden');\n      modalFocus(true);\n");
common = all(common, "      document.getElementById('modalPanel').innerHTML = '';\n",
  "      closeReportCamera();\n      document.getElementById('modalPanel').innerHTML = '';\n      modalFocus(false);\n");
for (const need of ["function openModal", "function handleOverlayClick", "pinMap ?", "}, 6000);", "modalFocus(true)", "modalFocus(false)", "알림 닫기"])
  assert(common.includes(need), `common block: ${need}`);
app = app.split("__COMMON_UI__").join(common);

// --- Tailwind: the Play CDN script + inline config become compiled CSS (Tailwind v4 from apps/web), Leaflet is inlined
const cfgStart = html.indexOf("tailwind.config = ") + "tailwind.config = ".length;
const cfgEnd = html.indexOf("};\n  </script>") + 1;
const cfgBlock = html.slice(html.lastIndexOf("  <script>", cfgStart), cfgEnd + ";\n  </script>\n".length);
const config = new Function(`return (${html.slice(cfgStart, cfgEnd)})`)().theme.extend;
assert(Object.keys(config).join() === "colors,fontFamily,boxShadow", "design tailwind config has new keys: map them below");
const theme = [];
for (const [name, shades] of Object.entries(config.colors))
  for (const [k, v] of Object.entries(shades)) theme.push(`--color-${name}${k === "DEFAULT" ? "" : "-" + k}: ${v};`);
for (const [k, v] of Object.entries(config.fontFamily)) theme.push(`--font-${k}: ${v.map((f) => (f.includes(" ") ? `'${f}'` : f)).join(", ")};`);
// v3 also read shadow-cobalt as a shadow COLOR (colors.cobalt), so the design rendered it in solid #315DE5: keep that look
for (const [k, v] of Object.entries(config.boxShadow)) theme.push(`--shadow-${k}: ${config.colors[k] ? v.replace(/rgba\([^)]*\)/, config.colors[k].DEFAULT) : v};`);
sub('  <!-- Tailwind CSS CDN -->\n  <script src="https://cdn.tailwindcss.com"></script>\n', "");
sub(cfgBlock, "");

// head: map styles, icons and install metadata
sub("  <style>\n    /* 기본 문서 스타일", `  <style>__TAILWIND__</style>
  <style>__LEAFLET_CSS__</style>
  <script>__LEAFLET_JS__</script>
  <link rel="icon" href="/favicon.svg" />
  <link rel="shortcut icon" href="/favicon.svg" />
  <link rel="apple-touch-icon" href="/icon-192.png" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <meta name="description" content="생활불편·도로·안전재난 공개 민원과 우왓 현장 기록을 함께 확인합니다." />
  <meta name="theme-color" content="#f5f7fb" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-title" content="K-ROAD" />
  <meta name="apple-mobile-web-app-status-bar-style" content="default" />

  <style>
    /* 지도(Leaflet): 글꼴을 맞추고 핀 기본 테두리를 없앰 */
    .leaflet-container { font-family: inherit; background: #ECEFE9; }
    .leaflet-div-icon { background: none; border: 0; }
    /* 우왓 런처 인사: 아이콘을 두 번 흔듦(safety-app.css:145-148). 움직임 줄이기는 아래 공통 블록에서 끔 */
    @keyframes uwatHello { 0%, 100% { transform: rotate(0); } 22% { transform: rotate(-10deg); } 48% { transform: rotate(9deg); } 72% { transform: rotate(-5deg); } }
    .uwat-icon--hello { transform-origin: 50% 80%; animation: uwatHello 1.4s ease-in-out 2; }
    /* 기본 문서 스타일`);
// reduced motion: after the design rules so it wins at equal specificity
sub("  </style>\n</head>", `    /* 움직임 줄이기 설정: 반복 애니메이션·이동 효과 끔 */
    @media (prefers-reduced-motion: reduce) {
      .live-blink, .spin-smooth, .toast-anim, .uwat-icon--hello { animation: none !important; }
      .danger-pulse { display: none; }
      .hover-card, .pin-node, .drawer-anim { transition: none !important; }
      .hover-card:hover { transform: none; }
    }
  </style>
</head>`);

// region selects: real data covers 춘천시·강릉시 only
const OPTS_H = `            <option value="onui">춘천시 온의동</option>
            <option value="hyoja">춘천시 효자동</option>
            <option value="toegye">춘천시 퇴계동</option>
            <option value="gyodong">강릉시 교동</option>`;
sub(OPTS_H, `            <option value="all">지역 전체</option>
            <option value="춘천시">춘천시</option>
            <option value="강릉시">강릉시</option>`);
sub(all(OPTS_H, "            <", "                  <"), `                  <option value="all">지역 전체</option>
                  <option value="춘천시">춘천시</option>
                  <option value="강릉시">강릉시</option>`);
sub('onchange="changeDistrict(this.value)"', 'onchange="changeRegion(this.value)"', 2);
sub('aria-label="행정동 선택"', 'aria-label="지역 선택"');
sub('aria-label="지도 행정동 선택"', 'aria-label="지도 지역 선택"');
sub('<span id="navMyCount" class="tabular px-1.5 py-0.5 rounded-full bg-[#EEF4FF] text-[#1E40AF] text-[11px] font-bold">2</span>',
  '<span id="navMyCount" class="hidden tabular px-1.5 py-0.5 rounded-full bg-[#EEF4FF] text-[#1E40AF] text-[11px] font-bold">0</span>');
sub(">내 민원</button>", '>내 민원<span id="mnavMyCount" class="hidden tabular ml-1 px-1.5 rounded-full bg-[#EEF4FF] text-[#1E40AF] text-[10.5px] font-bold">0</span></button>');
sub('      <!-- 우측: 행정동 선택 드롭다운 + 우왓 제보하기 버튼 -->\n      <div class="flex items-center gap-2.5 shrink-0">',
  '      <!-- 우측: 행정동 선택 드롭다운 + 우왓 제보하기 버튼 -->\n      <div class="flex items-center gap-2.5 shrink-0">' +
  '\n        <a href="/admin" class="hidden xl:inline-flex items-center h-9 px-2 text-[13px] font-semibold text-[#64748B] hover:text-[#1E40AF]">기관 관리</a>');

// home
sub('placeholder="동네 장소, 위험 제보, 안전 시설 검색"', 'placeholder="민원 제목·동네 이름 검색 (예: 풍물시장, 강릉)" aria-label="현장 자료 검색"');
sub("실시간: 온의동 풍물시장 포트홀 검토 중 · 효자동 인도 정비 완료", "최신 처리 안내를 불러오는 중이에요");
sub("얼굴/번호판 자동 모자이크", "얼굴·번호판 직접 가리기");
sub("                내 주변 위험지역 1곳 · 생활불편 3건 · 대피소·제설함 12곳", "                현장 자료를 불러오는 중이에요");
sub('<button type="button" onclick="openMapFacilities()"', '<button type="button" onclick="openMapPublic()"');
sub('<span class="text-[13px] font-bold text-[#1E293B]">대피소·제설함 위치</span>', '<span class="text-[13px] font-bold text-[#1E293B]">공개 민원 위치</span>');
sub('<button type="button" onclick="openMapVerification()"', '<a href="/admin"');
sub('<span class="text-[13px] font-bold text-[#1E293B]">이웃 해결 검증</span>\n            </button>', '<span class="text-[13px] font-bold text-[#1E293B]">기관 관리 (관리자)</span>\n            </a>');
sub('<span class="px-2 py-0.5 rounded-md bg-[#F1F5F9] text-[11px] font-semibold text-[#64748B]">실시간 연동</span>',
  '<span class="px-2 py-0.5 rounded-md bg-[#F1F5F9] text-[11px] font-semibold text-[#64748B]">서버 자료</span>');
sub(">누적 제보</div>", ">공개 민원</div>");
sub(">이웃 검증 참여</div>", ">우왓 현장 기록</div>");
sub(">현장 해결 완료</div>", ">조치 안내</div>");
for (const mid of ["metricReports", "metricVotes", "metricResolved"])
  subRe(new RegExp(`(<div id="${mid}"[^>]*>)[^<]*<span[^>]*>[^<]*</span></div>`), "$1-</div>", mid);
sub("              이웃의 공감과 해결 확인, 신규 사진 제보가 지표에 실시간으로 반영됩니다.",
  "              공개 민원 원문 목록(지역 기준), 지도에 공개된 우왓 현장 기록, K-ROAD 관리자 조치 안내를 집계해요. 공개 민원 출처: <span data-public-sources></span>");

// map: Leaflet instead of the drawn SVG map; layer popover now toggles data sources
subRe(/          <div id="mapViewport"[\s\S]*?\n          <\/div>\n\n          <!-- 우측 플로팅 지도 컨트롤/,
  '          <div id="leafletMap" class="absolute inset-0" style="z-index:0" role="region" aria-label="K-ROAD 현장 지도"></div>\n\n          <!-- 우측 플로팅 지도 컨트롤', "mapViewport");
sub('class="relative flex-1 min-h-[460px] lg:min-h-0 overflow-hidden bg-[#ECEFE9] cursor-grab select-none"', 'class="relative flex-1 min-h-[460px] lg:min-h-0 overflow-hidden bg-[#ECEFE9]"');
sub('onclick="zoomMap(0.18)"', 'onclick="zoomMap(1)" aria-label="지도 확대"');
// live GPS tracking + move to my location above the zoom buttons (report-map.tsx:179-185)
const MAP_BTN = 'class="no-select w-10 h-10 flex items-center justify-center text-[#1E293B] hover:bg-[#EEF4FF] hover:text-[#315DE5] border-b border-[#F1F5F9] transition-colors"';
sub('<button type="button" onclick="zoomMap(1)" aria-label="지도 확대"', `<button id="gpsTrackBtn" type="button" onclick="toggleGpsTracking()" aria-pressed="false" aria-label="내 위치 추적" title="내 위치 추적" ${MAP_BTN}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M3 11l19-9-9 19-2-8-8-2z"/></svg>
              </button>
              <button type="button" onclick="goToMyLocation()" aria-label="내 위치로 이동" title="내 위치로 이동" ${MAP_BTN}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 21s-6-5.35-6-10a6 6 0 1112 0c0 4.65-6 10-6 10z"/><circle cx="12" cy="11" r="2"/></svg>
              </button>
              <button type="button" onclick="zoomMap(1)" aria-label="지도 확대"`);
sub('onclick="zoomMap(-0.18)"', 'onclick="zoomMap(-1)" aria-label="지도 축소"');
sub('title="안전 시설 레이어"', 'title="지도 표시 자료" aria-label="지도 표시 자료"');
sub('onclick="recenterMap(true)" title="동네 중심으로 복귀"', 'onclick="recenterMap()" title="지역 중심으로 복귀" aria-label="지역 중심으로 복귀"');
sub('<span class="text-[13px] font-extrabold text-[#0F172A]">안전 시설 레이어</span>', '<span class="text-[13px] font-extrabold text-[#0F172A]">지도 표시 자료</span>');
sub("                공공 안전 시설 예시 위치입니다. 마커를 누르면 상세 안내를 볼 수 있습니다.",
  "                내 제보 핀은 이 브라우저의 내 지도에만 보여요. 공개 민원은 제목에 나온 장소 기준이에요. 지도를 길게 누르거나 오른쪽 클릭하면 그 위치로 사진 제보를 시작해요.<br>공개 민원 출처: <span data-public-sources></span>");
sub('placeholder="현장 장소, 민원 검색"', 'placeholder="민원 제목·장소 검색" aria-label="지도 자료 검색"');
subRe(/(<div class="pointer-events-none absolute bottom-4 right-4 z-10 hidden sm:flex[^>]*>)[\s\S]*?(\n          <\/div>)/, `$1
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-[#DC2626]"></span>위험</span>
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-[#FF5A26]"></span>아차</span>
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-[#D1A839]"></span>주의</span>
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-[#315DE5]"></span>공개 민원</span>
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-[#0F172A]"></span>내 제보</span>$2`, "legend");
sub("bottom-4 right-4 z-10 hidden sm:flex", "bottom-6 right-4 z-10 hidden sm:flex"); // clear of attribution; #leafletMap z-index:0 keeps Leaflet panes below
// control column lets map drags through its empty area (the notice/popover make it wider than the buttons)
sub('<div class="absolute top-4 right-4 z-20 flex flex-col items-end gap-2">', '<div class="absolute top-4 right-4 z-20 flex flex-col items-end gap-2 pointer-events-none [&>*]:pointer-events-auto">');
// tile/GPS message box in the right control column, clear of the lg drawer
sub("            <!-- 안전 시설 레이어 팝오버 -->", '            <div id="mapNotice" role="status" aria-live="polite" class="w-64 max-w-[calc(100vw-5rem)]"></div>\n            <div id="mapGpsChip" class="w-64 max-w-[calc(100vw-5rem)]"></div>\n\n            <!-- 안전 시설 레이어 팝오버 -->');
// below lg the 460px stage is too short to stack the popover under the buttons and notice: open it beside the buttons
sub('<div id="layerPopover" class="hidden w-60 ', '<div id="layerPopover" class="hidden absolute top-0 right-12 max-h-[428px] overflow-y-auto lg:static lg:max-h-none lg:overflow-visible w-60 ');
// drawer title follows the selected kind (renderMapDrawer); the list gets a landmark name (public-complaint-detail.tsx:7)
sub('<span class="text-[14.5px] font-extrabold text-[#0F172A]">현장 제보 상세 정보</span>', '<span id="mapDetailTitle" class="text-[14.5px] font-extrabold text-[#0F172A]">현장 제보 상세 정보</span>');
sub("inset-x-3 bottom-3 lg:inset-x-auto w-auto lg:w-[380px] max-h-[72vh]", "inset-x-3 bottom-3 lg:inset-x-auto w-auto lg:w-[380px] max-h-[45vh]");
sub('<aside class="w-full lg:w-[340px] shrink-0', '<aside aria-label="현장 자료 목록" class="w-full lg:w-[340px] shrink-0');

// my: browser receipt card instead of a sync code (the service has no cross-device sync)
sub('<div class="text-[12px] font-bold text-[#64748B]">익명 이어보기 코드</div>', '<div class="text-[12px] font-bold text-[#64748B]">이 브라우저의 접수증</div>');
sub('<span id="mySyncCodeValue" class="font-mono text-[23px] font-extrabold tracking-tight text-[#0F172A]">KROAD-4829</span>',
  '<span id="mySyncCodeValue" class="tabular text-[23px] font-extrabold tracking-tight text-[#0F172A]">접수증 0건</span>');
sub('<p class="mt-1 text-[13px] text-[#64748B]">로그인·전화번호 없이도 웹과 안드로이드 앱에서 내 민원 진행 상황을 그대로 이어볼 수 있습니다.</p>',
  '<p class="mt-1 text-[13px] text-[#64748B]">로그인 없이 이 브라우저에 보관된 접수증으로 내 제보만 조회해요. 앱과 웹, 다른 기기 사이에서는 일회용 코드로 옮길 수 있어요.</p>\n            <p id="myLoadError" role="status" class="hidden mt-2 text-[12.5px] font-semibold text-[#B91C1C]"></p>');
sub(`<button type="button" onclick="copySyncCode()" class="no-select h-10 px-4 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE8FF] text-[#1E40AF] text-[13px] font-bold transition-colors">
              코드 복사
            </button>`, '<button id="myRefreshBtn" type="button" onclick="refreshAll(true)" class="no-select h-10 px-4 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE8FF] text-[#1E40AF] text-[13px] font-bold transition-colors disabled:opacity-45">상태 새로고침</button>');
sub(`<button type="button" onclick="openSyncModal()" class="no-select h-10 px-4 rounded-xl bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] text-[#1E293B] text-[13px] font-bold transition-colors">
              다른 기기 코드 불러오기
            </button>`, `<button type="button" onclick="navigate('report')" class="no-select h-10 px-4 rounded-xl bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] text-[#1E293B] text-[13px] font-bold transition-colors">새 사진 제보</button>
            <button type="button" onclick="openTransfer()" class="no-select h-10 px-4 rounded-xl bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] text-[#1E293B] text-[13px] font-bold transition-colors">다른 기기로 옮기기</button>
            <button type="button" onclick="openRedeem()" class="no-select h-10 px-4 rounded-xl bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] text-[#1E293B] text-[13px] font-bold transition-colors">코드 불러오기</button>`);
sub('<h2 class="text-[16px] font-extrabold text-[#0F172A]">우리 동네 최근 조치 사례</h2>', '<h2 class="text-[16px] font-extrabold text-[#0F172A]">최근 K-ROAD 조치 안내</h2>');
sub('<div id="myReportDetailCard" class="', '<div id="myReportDetailCard" class="scroll-mt-28 '); // clear of the sticky header + mobile tabs (focusMyDetail)

// footer: where 우왓 reports go (kroad-app.tsx:173) + admin entry
sub('<footer id="globalFooter" class="bg-white border-t border-[#E5EAF2]">', '<footer id="globalFooter" class="bg-white border-t border-[#E5EAF2] pb-20">'); // 우왓 런처가 푸터 글·기관 관리 링크를 가리지 않게
sub("<p>K-ROAD는 공공기관 공식 포털이 아니며, 정식 행정 접수는 안전신문고에서 별도로 진행해 주세요.</p>",
  '<p>우왓에서 보낸 사진 제보는 K-ROAD 관리자 접수함에 전달됩니다. 담당 관리자가 내용을 검토하고 처리 과정을 안내합니다. K-ROAD는 공공기관 공식 포털이 아니에요. · <a href="/admin" class="font-bold text-[#315DE5] hover:underline">기관 관리</a></p>');

// report: one persistent live status line (uwat-chat.tsx:78), kept outside the re-rendered body
sub('<div id="reportStepper" class="mb-7 flex flex-wrap items-center gap-2 sm:gap-3"></div>',
  '<div class="mb-3 flex items-center gap-2"><span id="reportLiveDot" aria-hidden="true" class="w-2 h-2 rounded-full bg-[#315DE5]"></span><p id="reportLiveStatus" role="status" aria-live="polite" class="text-[12.5px] font-bold text-[#1E40AF]"></p></div>\n' +
  '        <div id="reportStepper" class="mb-7 flex flex-wrap items-center gap-2 sm:gap-3"></div>');

// floating 우왓 launcher, home/my only (app.js navigate), with a once-per-session greeting (kroad-app.tsx:176). /uwat.svg is in apps/web/public
sub("  <!-- 공통 모달 (위치 보정 지도 / 코드 불러오기 / AI 분석 진행) -->", `  <button id="uwatLauncher" type="button" onclick="openUwat()" aria-label="우왓 열기" title="우왓에서 사진을 올려 함께 확인해요" class="no-select fixed right-4 sm:right-6 bottom-6 z-40 h-14 pl-2 pr-4 rounded-2xl bg-white border border-[#CEDBFF] hover:border-[#94B1FF] hover:bg-[#F5F8FF] shadow-cobalt text-[16px] font-extrabold text-[#1E40AF] flex items-center gap-2">
    <!-- flex, not inline-flex: in v4 inline-flex sorts after hidden and would beat it -->
    <span id="uwatGreeting" aria-hidden="true" class="hidden absolute right-0 bottom-full mb-3 w-44 px-4 py-3 rounded-2xl rounded-br-md bg-white border border-[#DBE5F5] shadow-card text-left pointer-events-none"><strong class="block text-[14px] font-bold text-[#344D76]">여기 있어요!</strong><small class="block mt-0.5 text-[12.5px] font-normal text-[#62738E]">사진은 제가 확인할게요</small></span>
    <img id="uwatLauncherIcon" src="/uwat.svg" alt="" aria-hidden="true" width="40" height="40" class="w-10 h-10" onerror="this.hidden=true" />
    <span>우왓</span>
  </button>

  <!-- 공통 모달 (위치 보정 지도 / 코드 불러오기 / AI 분석 진행) -->`);

// shared UI: announced toast centered once (no double -50% shift), real modal dialog, mobile nav landmark
sub('<div id="toastArea" class="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 pointer-events-none"></div>',
  '<div id="toastArea" role="status" aria-live="polite" class="fixed inset-x-4 bottom-24 lg:bottom-6 z-50 flex justify-center pointer-events-none"></div>');
sub("      -webkit-font-smoothing: antialiased;\n      overflow-x: hidden;", "      -webkit-font-smoothing: antialiased;\n      overflow-x: clip;"); // clip makes no scroll container, so the sticky header sticks
sub("transform: translate(-50%, 10px);", "transform: translateY(10px);");
sub("transform: translate(-50%, 0);", "transform: none;");
sub('<div id="modalPanel" class="', '<div id="modalPanel" role="dialog" aria-modal="true" tabindex="-1" class="outline-none ');
sub('<div class="md:hidden border-t border-[#F1F5F9] bg-white px-3 py-1.5">', '<nav aria-label="주 메뉴" class="md:hidden border-t border-[#F1F5F9] bg-white px-3 py-1.5">');
sub("    </div>\n  </header>", "    </nav>\n  </header>");

// script: bundled public complaint data + connected logic replace the mock script
const start = html.indexOf("  <!-- ===================================================================== -->\n  <!-- 애플리케이션 전체 로직");
const end = html.indexOf("  </script>\n</body>");
assert(start > 0 && end > start, "design script block");
const pub = read(join(WEB, "data", "public-complaints.json"));
const loc = read(join(WEB, "data", "complaint-locations.json"));
JSON.parse(pub);
JSON.parse(loc);
const safe = (s) => all(s, "</", "<\\/");
html = html.slice(0, start) + `  <!-- 공개 민원 목록·위치 (apps/web/data의 JSON을 그대로 담음. 데이터가 바뀌면 다시 생성) -->
  <script type="application/json" id="publicComplaints">${safe(pub)}</script>
  <script type="application/json" id="complaintLocations">${safe(loc)}</script>

  <!-- ===================================================================== -->
  <!-- 화면 로직 · 실제 K-ROAD API 연결                                          -->
  <!-- ===================================================================== -->
  <script>
${app}
` + html.slice(end);
for (const bad of ["changeDistrict(", "openMapFacilities(", "openMapVerification(", "copySyncCode(", "openSyncModal(", "mapViewport", "cdn.tailwindcss", "unpkg.com"])
  assert(!html.includes(bad), bad);

// Compile only the classes the page uses. Tailwind v4 defaults that differ from the design's v3 Play CDN are pinned back.
const input = `@import "tailwindcss" source(none);
@source "./design.html";
@source "./app.js";
@source "./build.mjs";
@theme { ${theme.join(" ")} --shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05); }
@layer base {
  *, ::after, ::before, ::backdrop, ::file-selector-button { border-color: var(--color-gray-200, currentColor); }
  input::placeholder, textarea::placeholder { color: var(--color-gray-400); }
  button:not(:disabled), [role="button"]:not(:disabled) { cursor: pointer; }
}`;
const css = (await postcss([tailwind({ base: HERE, optimize: { minify: true } })]).process(input, { from: join(HERE, "tailwind.css") })).css;
const leafletCss = read(join(leafletDir, "dist", "leaflet.css"));
const leafletJs = read(join(leafletDir, "dist", "leaflet.js")).replace(/\n\/\/# sourceMappingURL=.*$/m, "");
assert(!/<\/(style|script)/i.test(css + leafletCss + leafletJs), "inlined asset contains a closing tag");
html = html.replace("__TAILWIND__", () => css).replace("__LEAFLET_CSS__", () => leafletCss).replace("__LEAFLET_JS__", () => leafletJs);

writeFileSync(OUT, html.replace(/\r\n/g, "\n"));
console.log("ok", html.length, OUT);
