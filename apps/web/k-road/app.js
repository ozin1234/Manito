    /* =========================================================================
       K-ROAD 사이트 화면 로직 · 실제 K-ROAD API(/api/v1)와 연결됩니다.
       같은 주소(origin)에서 열어야 접수·조회가 동작합니다(apps/web/public/k-road.html).
       사진 접수 흐름은 components/uwat-chat.tsx, 접수증은 lib/my-reports.ts와 같은 규칙입니다.
       ========================================================================= */
__MOBILE_REPORT_HELPERS__
    function savedPhotoConsent() { try { return mobileReport.hasPhotoConsent(localStorage.getItem(mobileReport.PHOTO_CONSENT_KEY)); } catch { return false; } }
    const TOPICS = {
      road:   { id: 'road',   label: '도로',     short: '도로',     desc: '포트홀, 노면·보도 파손, 통행 장애물',    color: '#1E40AF', bg: '#EEF4FF' },
      living: { id: 'living', label: '생활불편', short: '생활불편', desc: '쓰레기 방치, 가로등 고장, 생활 시설물 파손', color: '#0D9488', bg: '#F0FDFA' },
      safety: { id: 'safety', label: '안전재난', short: '안전재난', desc: '침수, 결빙, 낙석, 안전 시설 이상',       color: '#EA580C', bg: '#FFF4EE' }
    };
    const RISK = { danger: { label: '위험지역', color: '#DC2626' }, near_miss: { label: '아차!지역', color: '#FF5A26' }, caution: { label: '단순주의지역', color: '#D1A839' } };
    const ISSUE = { trash_scattered: '흩어진 쓰레기', trash_pile: '쓰레기 봉투·폐기물 더미', streetlight_fault: '가로등 고장', facility_damage: '생활 시설물 파손', pothole: '포트홀', road_damage: '노면·보도 파손', road_obstruction: '통행 장애물', vehicle_incident: '차량 사고·파손 정황', flooding: '침수', ice_risk: '결빙 의심', rockfall: '낙석·토사', safety_facility: '안전 시설 이상', other_living: '기타 생활불편', other_road: '기타 도로 불편', other_safety: '기타 안전 우려', none: '확인된 불편 없음' };
    const STATUS = { unassigned: '미배정', reviewing: '검토 중', assigned: '담당 배정', in_progress: '처리 중', resolved: '조치 기록', closed: '관리 종료' };
    const MY_KEY = 'kroad-my-reports-v1';
    const REGION_CENTER = { '춘천시': [37.8813, 127.7299], '강릉시': [37.752, 128.8756] };
    const PUBLIC = JSON.parse(document.getElementById('publicComplaints').textContent);
    const LOCATIONS = JSON.parse(document.getElementById('complaintLocations').textContent).locations;

    const issueLabel = (v) => (v ? ISSUE[v] || '유형 확인 중' : '유형 확인 중');
    const topicOf = (v) => TOPICS[v] || TOPICS.road;
    const ko = (s) => String(s || '').toLocaleLowerCase('ko-KR');
    const fmtDate = (iso) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? d.toLocaleDateString('ko-KR') : ''; };
    const fmtDateTime = (iso) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? d.toLocaleString('ko-KR') : ''; };
    const motion = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
    const regionCenter = () => REGION_CENTER[state.region] || REGION_CENTER['춘천시'];
    const regionName = (r) => (r === 'all' ? '지역 전체' : r);

    function freshReport() {
      return { topic: 'road', base: null, strokes: [], brushOn: false, point: null, locBusy: false, consent: savedPhotoConsent(), busy: false, preparing: false,
        reply: null, result: null, error: '', requestId: null, requestToken: null, sentPhoto: null, paused: false, messages: [], checks: [false, false, false] };
    }
    const state = {
      screen: 'home', region: '춘천시', reports: [], updates: [], receipts: [], unavailable: [], loaded: false, loadError: '', refreshing: false, status: null, statusError: false, soundReady: false, soundNote: '',
      map: { topic: 'all', query: '', show: { public: true, community: true, mine: true }, selected: null, layerOpen: false, focusPending: 'own' },
      report: freshReport(), selectedMyId: null, myPage: 1, myRefreshing: false, myLoadError: ''
    };

    /* ---------------- 공통 UI (토스트·복사·모달) ---------------- */
__COMMON_UI__
    // 모달이 열린 동안 배경을 inert로 막고 포커스를 패널로, 닫으면 연 버튼으로 되돌립니다.
    function modalFocus(open) {
      document.querySelectorAll('body > header, body > main, body > footer, #uwatLauncher').forEach((el) => { el.inert = open; });
      const panel = document.getElementById('modalPanel');
      if (open) {
        panel.setAttribute('aria-label', panel.querySelector('h3')?.textContent.trim() || 'K-ROAD 안내');
        (panel.querySelector('button:not([disabled])') || panel).focus({ preventScroll: true });
      } else {
        if (document.activeElement === panel) panel.blur(); // 숨긴 패널에 포커스가 남으면 setHtml이 원래 컨트롤로 못 되돌림
        if (modalReturn?.isConnected) modalReturn.focus({ preventScroll: true });
        modalReturn = null;
      }
    }
    // innerHTML로 다시 그려도 쓰던 컨트롤(data-fk)에 포커스를 되돌림. 잠깐 비활성이던 컨트롤은 다음 그리기에서 되돌림
    function setHtml(el, html, keepSame = false) {
      if (keepSame && el._html === html) return;
      const a = document.activeElement, fk = (el.contains(a) && a.dataset.fk) || (a === document.body && el._fk) || null;
      el.innerHTML = html; el._html = html;
      const t = fk ? el.querySelector(`[data-fk="${CSS.escape(fk)}"]`) : null;
      el._fk = t?.disabled ? fk : null;
      if (t && !t.disabled) t.focus({ preventScroll: true });
    }

    /* ---------------- 접수증 보관 (lib/my-reports.ts 규칙 그대로) ---------------- */
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    function hasLoc(v) { return !!v && Number.isFinite(v.lat) && Number.isFinite(v.lng) && v.lat >= 33 && v.lat <= 39 && v.lng >= 124 && v.lng <= 132; }
    function readMyReports(raw) {
      try {
        const rows = JSON.parse(raw ?? '[]'); if (!Array.isArray(rows)) return [];
        const seen = new Set(), result = [];
        for (const row of rows) {
          if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !UUID.test(row.id) || seen.has(row.id) || typeof row.title !== 'string' || !row.title || row.title.length > 150 || !['danger', 'near_miss', 'caution'].includes(row.category) || !['living', 'road', 'safety'].includes(row.topic ?? 'road') || typeof row.createdAt !== 'string' || !Number.isFinite(Date.parse(row.createdAt))) continue;
          if (row.receiptToken !== undefined && !/^[A-Za-z0-9_-]{43}$/.test(row.receiptToken)) continue;
          const item = { id: row.id, title: row.title, topic: row.topic ?? 'road', category: row.category, createdAt: row.createdAt };
          if (row.receiptToken) item.receiptToken = row.receiptToken;
          if (typeof row.summary === 'string' && row.summary.length <= 500) item.summary = row.summary;
          if (typeof row.description === 'string' && row.description.length <= 2000) item.description = row.description;
          if (typeof row.issueType === 'string' && row.issueType.length <= 80) item.issueType = row.issueType;
          if (['pending', 'provided'].includes(row.locationStatus)) item.locationStatus = row.locationStatus;
          if (hasLoc(row) && ['gps', 'map'].includes(row.locationSource)) {
            item.lat = row.lat; item.lng = row.lng; item.locationSource = row.locationSource; item.locationStatus = 'provided';
            item.locationAccuracyM = row.locationSource === 'gps' && Number.isFinite(row.locationAccuracyM) && row.locationAccuracyM >= 0 ? row.locationAccuracyM : null;
            item.locationCapturedAt = row.locationSource === 'gps' && typeof row.locationCapturedAt === 'string' && Number.isFinite(Date.parse(row.locationCapturedAt)) ? row.locationCapturedAt : null;
          } else item.locationStatus = 'pending';
          if (row.submission?.destination === 'kroad_admin' && row.submission.method === 'photo_ai' && ['photo', 'multiple_choice'].includes(row.submission.confirmation) && /^KR-[A-F0-9]{8}$/.test(row.submission.reference)) item.submission = { destination: 'kroad_admin', method: 'photo_ai', confirmation: row.submission.confirmation, reference: row.submission.reference };
          if (row.assistant && typeof row.assistant.reason === 'string') item.assistant = { reason: row.assistant.reason.slice(0, 400), answers: Array.isArray(row.assistant.answers) ? row.assistant.answers.filter((a) => typeof a?.question === 'string' && typeof a.answer === 'string').slice(0, 20).map((a) => ({ question: a.question.slice(0, 300), answer: a.answer.slice(0, 100) })) : [] };
          if (row.reporterCorrection && typeof row.reporterCorrection.note === 'string' && typeof row.reporterCorrection.at === 'string') item.reporterCorrection = { topic: ['living', 'road', 'safety'].includes(row.reporterCorrection.topic) ? row.reporterCorrection.topic : null, note: row.reporterCorrection.note.slice(0, 200), at: row.reporterCorrection.at };
          seen.add(row.id); result.push(item); if (result.length >= 500) break;
        }
        return result;
      } catch { return []; }
    }
    const rememberMyReport = (list, report) => readMyReports(JSON.stringify([report, ...list.filter((i) => i.id !== report.id)]));
    function loadReceipts() { try { state.receipts = readMyReports(localStorage.getItem(MY_KEY)); } catch { /* 메모리의 접수증만 사용 */ } }
    function storeReceipts(list) { state.receipts = list; try { localStorage.setItem(MY_KEY, JSON.stringify(list)); return true; } catch { return false; } }
    function progressOf(receiptId) {
      if (state.unavailable.includes(receiptId)) return { label: '조회 확인 필요', resolution: '접수증으로 최신 현황을 확인할 수 없어요', step: -1, tone: 'waiting', message: '기존 접수증은 보관 중입니다. 새로고침을 다시 시도하거나 접수 번호로 관리자에게 확인해 주세요.' };
      const u = state.updates.find((row) => row.caseId === receiptId);
      if (!u) return { label: '접수 확인 대기', resolution: '처리 안내를 기다리고 있어요', step: 0, tone: 'waiting', message: '등록된 접수증의 최신 처리 안내를 기다리고 있습니다.' };
      const s = {
        unassigned: { label: '접수 완료', resolution: '관리자 확인 대기', step: 0, tone: 'waiting' },
        reviewing: { label: '검토 중', resolution: '해결 전 · 검토 중', step: 1, tone: 'active' },
        assigned: { label: '담당 배정', resolution: '해결 전 · 담당 배정', step: 2, tone: 'active' },
        in_progress: { label: '처리 중', resolution: '해결 전 · 처리 중', step: 2, tone: 'active' },
        resolved: { label: '조치 완료 안내', resolution: '관리자 조치 완료 안내 있음', step: 3, tone: 'resolved' },
        closed: { label: '관리 종료', resolution: '관리 종료 · 해결 여부 별도 확인', step: -1, tone: 'closed' }
      };
      return { ...(s[u.status] || s.unassigned), message: u.message, update: u };
    }

    /* ---------------- 서버 자료 ---------------- */
    async function getJson(url, options = {}) {
      const response = await fetch(url, { cache: 'no-store', ...options });
      let value = null; try { value = await response.json(); } catch { /* 본문 없음 */ }
      if (!response.ok) throw new Error(value?.error?.message || '서버 응답을 확인하지 못했습니다.');
      return value;
    }
    async function trackMyReports(receipts, signal) {
      const own = receipts.filter((i) => i.receiptToken), reports = new Map(), updates = [], unavailable = [];
      for (let offset = 0; offset < own.length; offset += 100) {
        const chunk = own.slice(offset, offset + 100);
        const data = await getJson('/api/v1/reports/tracking', { method: 'POST', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ receipts: chunk.map(({ id, receiptToken }) => ({ id, receiptToken })) }) });
        if (!Array.isArray(data?.reports) || !Array.isArray(data.unavailable)) throw new Error('제보 현황을 확인하지 못했습니다.');
        for (const value of data.reports) {
          const receipt = chunk.find((i) => i.id === value.report?.id);
          if (!receipt || value.progress?.caseId !== receipt.id) continue;
          const normalized = rememberMyReport([], { ...value.report, receiptToken: receipt.receiptToken })[0];
          if (normalized) { reports.set(receipt.id, normalized); updates.push(value.progress); }
        }
        unavailable.push(...data.unavailable.filter((id) => chunk.some((i) => i.id === id)));
      }
      return { receipts: receipts.map((r) => reports.get(r.id) ?? r), updates, unavailable };
    }
    let myTrackingController = null, myTrackingEpoch = 0;
    function cancelMyTracking() { myTrackingEpoch++; myTrackingController?.abort(); state.myRefreshing = false; }
    async function refreshMyPage() {
      cancelMyTracking();
      const epoch = myTrackingEpoch, controller = new AbortController(); myTrackingController = controller;
      const page = mobileReport.myReportPage(state.receipts, state.myPage), snapshot = page.receipts, ids = new Set(snapshot.map(r => r.id));
      state.myPage = page.page; state.myRefreshing = true; state.myLoadError = ''; renderActiveScreen(true);
      try {
        const tracked = await trackMyReports(snapshot, controller.signal);
        if (epoch !== myTrackingEpoch) return;
        const updated = new Map(tracked.receipts.map(r => [r.id, r])), before = new Map(snapshot.map(r => [r.id, r]));
        storeReceipts(state.receipts.map(r => r === before.get(r.id) ? updated.get(r.id) ?? r : r));
        const trackedIds = new Set(tracked.updates.map(u => u.caseId));
        state.updates = [...state.updates.filter(u => !trackedIds.has(u.caseId)), ...tracked.updates];
        state.unavailable = [...state.unavailable.filter(id => !ids.has(id)), ...tracked.unavailable];
      } catch (err) {
        if (epoch !== myTrackingEpoch || controller.signal.aborted) return;
        state.myLoadError = '내 제보 현황을 불러오지 못했어요. 잠시 후 새로고침해 주세요.';
      } finally { if (epoch === myTrackingEpoch) { state.myRefreshing = false; renderActiveScreen(true); } }
    }
    function changeMyPage(requested) {
      const page = mobileReport.myReportPage(state.receipts, requested); state.myPage = page.page; state.selectedMyId = page.receipts[0]?.id ?? null;
      renderMy(); void refreshMyPage();
      document.getElementById('myListHeading')?.scrollIntoView({ behavior: motion(), block: 'start' });
    }
    async function refreshAll(manual = false) {
      if (state.refreshing) return;
      state.refreshing = true; renderActiveScreen(true);
      const privateRefresh = refreshMyPage();
      const [rec, prog] = await Promise.allSettled([getJson('/api/v1/reports?limit=200'), getJson('/api/v1/case-progress')]);
      const failed = [];
      if (rec.status === 'fulfilled' && Array.isArray(rec.value?.reports)) state.reports = rec.value.reports; else failed.push('우왓 현장 기록');
      // 접수증(토큰) 줄만 조회 결과로 바꿈. 토큰 없는 이전 공개 기록 접수증은 공개 처리 안내 줄을 그대로 씀
      const ownRow = (u) => state.receipts.some((r) => r.id === u.caseId && r.receiptToken);
      const pub = prog.status === 'fulfilled' && Array.isArray(prog.value?.updates) ? prog.value.updates : (failed.push('처리 안내'), state.updates.filter((u) => !ownRow(u)));
      state.updates = [...pub.filter(u => !ownRow(u)), ...state.updates.filter(ownRow)];
      await privateRefresh;
      state.loadError = failed.length ? `${failed.join('·')} 자료를 불러오지 못했어요. 잠시 후 새로고침해 주세요.` : '';
      state.loaded = true; state.refreshing = false;
      if (manual) showToast(state.loadError || state.myLoadError || '최신 자료로 새로고침했어요.');
      renderActiveScreen(true);
    }
    /* ---------------- 실기기 테스트 모드: 로고 5번 → 서버 테스트 키 입력. 키가 맞는 제보만 테스트로 접수(/admin 기본 목록 제외) ---------------- */
    const TEST_STORE = 'kroad-test-key';
    function testKey() { try { return localStorage.getItem(TEST_STORE) || ''; } catch { return ''; } }
    const testHeaders = () => (testKey() ? { 'X-KROAD-Test-Key': testKey() } : {});
    function renderTestBadge() {
      let el = document.getElementById('testBadge');
      if (!el) { document.body.insertAdjacentHTML('beforeend', '<div id="testBadge" role="status" class="hidden fixed top-2 left-1/2 -translate-x-1/2 z-50 px-3 py-1 rounded-full bg-[#9A3412] text-white text-[12px] font-bold shadow-card pointer-events-none">테스트 모드 · 접수가 테스트 제보로 표시돼요</div>'); el = document.getElementById('testBadge'); }
      el.classList.toggle('hidden', !testKey());
    }
    let logoTaps = [];
    function tapLogo() {
      const now = Date.now();
      logoTaps = logoTaps.filter((t) => now - t < 3000).concat(now);
      if (logoTaps.length < 5) return;
      logoTaps = [];
      if (state.report.busy) return;
      try {
        if (testKey()) { if (window.confirm('테스트 모드를 끌까요? 이후 제보는 실제 접수로 처리돼요.')) localStorage.removeItem(TEST_STORE); }
        else { const k = (window.prompt('테스트 키를 입력해 주세요. 관리자에게 받은 값이에요.') || '').trim(); if (k.length >= 16) localStorage.setItem(TEST_STORE, k); else if (k) showToast('테스트 키는 16자 이상이에요.'); }
      } catch { showToast('이 브라우저에서는 테스트 모드를 저장할 수 없어요.'); }
      renderTestBadge();
      if (state.screen === 'report') loadStatus().then(() => { if (state.screen === 'report') renderReport(); });
    }

    async function loadStatus() {
      try { state.status = await getJson('/api/v1/assistant/status', { headers: testHeaders() }); state.statusError = false; }
      catch { state.status = null; state.statusError = true; }
      return state.status;
    }

    /* ---------------- 공개 민원 (lib/public-complaints.ts · lib/complaint-map.ts 규칙) ---------------- */
    function filterPublic(topic, region, query) {
      const q = ko(query).trim();
      return PUBLIC.records.filter((r) => (topic === 'all' || r.topic === topic) && (region === 'all' || r.region === region) && (!q || ko(`${r.title} ${r.region}`).includes(q)));
    }
    function mappedPublic(topic, region, query) {
      return filterPublic(topic, region, query).flatMap((row) => {
        const l = LOCATIONS.find((i) => i.complaintId === row.id);
        if (!l || !l.matchedText || !row.title.includes(l.matchedText) || !hasLoc(l) || !/^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/\d+$/.test(l.sourceUrl)) return [];
        return [{ ...row, location: l }];
      });
    }
    const myPins = (topic) => state.receipts.filter((r) => (topic === 'all' || r.topic === topic) && r.receiptToken && r.submission?.destination === 'kroad_admin' && r.locationStatus === 'provided' && ['gps', 'map'].includes(r.locationSource) && !state.unavailable.includes(r.id) && hasLoc(r));
    function titleOfCase(id) {
      return PUBLIC.records.find((r) => r.id === id)?.title || state.reports.find((r) => r.id === id)?.title || state.receipts.find((r) => r.id === id)?.title || '접수 건';
    }

    /* ---------------- 위치 (lib/report-location.ts · location-diagnostics.ts 규칙) ---------------- */
    const geoPolicyBlocked = () => (document.permissionsPolicy ?? document.featurePolicy)?.allowsFeature('geolocation') === false;
    const embeddedPage = () => { try { return window.self !== window.top; } catch { return true; } };
    function locationPreflight() {
      if (!window.isSecureContext) return '현재 주소는 안전한 HTTPS 연결이 아닙니다. 휴대폰에서 PC의 http:// 주소로 열면 GPS가 차단됩니다. HTTPS 주소로 Chrome 또는 Safari에서 열어 주세요.';
      if (geoPolicyBlocked()) return '앱 안의 브라우저가 위치 기능을 차단했습니다. 주소를 복사해 휴대폰 Chrome 또는 Safari에서 직접 열어 주세요.';
      if (!('geolocation' in navigator)) return '이 브라우저에서 위치 기능을 사용할 수 없습니다. Chrome 또는 Safari로 열고 휴대폰 위치 서비스를 켜 주세요.';
      return null;
    }
    function locationErrorMessage(error) {
      if (error.code === 1) return geoPolicyBlocked() || embeddedPage()
        ? '앱 안의 브라우저가 GPS를 차단했을 수 있습니다. 주소를 복사해 Chrome 또는 Safari에서 직접 열고 위치를 허용해 주세요.'
        : "위치 권한이 거부되었습니다. 휴대폰 위치 서비스와 이 사이트의 위치 권한을 '허용'으로 바꿔 주세요. 앱 안 브라우저라면 Chrome 또는 Safari에서 직접 열어 주세요.";
      if (error.code === 3) return '정해진 시간 안에 GPS 위치를 받지 못했습니다. 창가나 야외에서 잠시 기다린 뒤 다시 눌러 주세요.';
      return 'GPS 위치를 확인할 수 없습니다. 휴대폰 위치 서비스와 네트워크 연결을 확인해 주세요.';
    }
    function currentLocation() {
      const issue = locationPreflight();
      if (issue) return Promise.reject(new Error(issue));
      return new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(({ coords, timestamp }) => {
          const point = { lat: coords.latitude, lng: coords.longitude };
          if (!hasLoc(point) || !Number.isFinite(coords.accuracy) || coords.accuracy < 0 || !Number.isFinite(timestamp) || coords.accuracy > 10000 || Math.abs(Date.now() - timestamp) > 300000) { reject(new Error('현장 위치를 정확히 확인하지 못했습니다. 지도에서 직접 골라 주세요.')); return; }
          resolve({ ...point, locationSource: 'gps', locationAccuracyM: coords.accuracy, locationCapturedAt: new Date(timestamp).toISOString() });
        }, (error) => reject(new Error(locationErrorMessage(error))), { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
      });
    }
    // 고른 현장 반경 150m 안의 처리 중 공개 민원·우왓 기록: 중복 제보일 수 있다고 안내만 함(막지 않음)
    const NEARBY_M = 150;
    function distanceM(a, b) {
      const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r;
      return Math.sqrt(x * x + y * y) * 6371000;
    }
    function nearbyCases(p) {
      if (!hasLoc(p)) return [];
      const pub = mappedPublic('all', 'all', '').filter((r) => r.sourceStatus !== '답변완료').map((r) => ({ kind: 'public', id: r.id, title: r.title, lat: r.location.lat, lng: r.location.lng, label: '공개 민원' }));
      const rep = state.reports.filter((r) => hasLoc(r) && !['resolved', 'closed'].includes(state.updates.find((u) => u.caseId === r.id)?.status)).map((r) => ({ kind: 'report', id: r.id, title: r.title, lat: r.lat, lng: r.lng, label: '우왓 현장 기록' }));
      return pub.concat(rep).map((c) => ({ ...c, d: distanceM(p, c) })).filter((c) => c.d <= NEARBY_M).sort((a, b) => a.d - b.d);
    }
    function nearbyHtml(p) {
      const list = nearbyCases(p);
      if (!list.length) return '';
      return `<div role="status" class="p-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] space-y-1.5">
        <div class="text-[12.5px] font-bold text-[#92400E]">근처 ${NEARBY_M}m 안에 비슷한 민원이 있을 수 있어요 · ${list.length}건</div>
        ${list.slice(0, 3).map((c) => `<button type="button" onclick="jumpToMap('${c.kind}', '${esc(c.id)}')" class="block w-full text-left text-[12px] text-[#78350F] hover:underline">${c.label} · ${esc(c.title)} <span class="text-[#A16207]">(약 ${Math.round(c.d)}m)</span></button>`).join('')}
        <p class="text-[11.5px] text-[#92400E]">같은 문제라면 이미 접수됐을 수 있어요. 다른 문제이거나 상황이 바뀌었다면 그대로 제보해 주세요. 공개 민원 위치는 제목의 장소 기준이라 정확하지 않을 수 있어요.</p>
      </div>`;
    }
    // 시연용 데모 위치: 테스트 모드에서만. 그 지역 공개 민원 장소를 '지도에서 고름'으로 정함(GPS로 꾸미지 않음)
    function useDemoLocation(region) {
      if (!testKey() || state.report.busy) return;
      const c = mappedPublic('all', region, '').find((r) => r.sourceStatus !== '답변완료') || mappedPublic('all', region, '')[0];
      const p = c ? c.location : { lat: REGION_CENTER[region][0], lng: REGION_CENTER[region][1] };
      state.report.point = { lat: p.lat, lng: p.lng, locationSource: 'map', locationAccuracyM: null, locationCapturedAt: null };
      state.report.error = ''; renderReport();
    }
    // 안드로이드 앱의 '공유하기'로 받은 사진: 일반 사진 선택과 같은 경로(1280px 축소·EXIF 제거·가리기·동의)로 넣음
    async function receiveSharedPhoto(dataUrl) {
      if (state.report.busy || state.report.preparing || !/^data:image\/(jpeg|png|webp);base64,/.test(dataUrl)) return false;
      if (state.report.result) resetForNewReport();
      navigate('report');
      const blob = await (await fetch(dataUrl)).blob();
      await handlePhotoUpload({ target: { files: [new File([blob], 'shared.jpg', { type: blob.type })], value: '' } });
      showToast('공유한 사진을 올렸어요. 얼굴·번호판을 가리고 동의한 뒤 보내 주세요.');
      return true;
    }
    const describePoint = (p) => p.locationSource === 'gps' ? `현장 GPS · 오차 ±${Math.round(p.locationAccuracyM ?? 0)}m` : '지도에서 고른 현장 위치';

    let pinMap = null, pinMarker = null, pinPoint = null, pinDone = null;
    function openPinModal(title, start, onPick) {
      pinDone = onPick; pinPoint = start && hasLoc(start) ? { lat: start.lat, lng: start.lng } : null;
      openModal(`
        <div class="space-y-4">
          <div class="flex items-start justify-between gap-3">
            <div><h3 class="text-[16px] font-extrabold text-[#0F172A]">${esc(title)}</h3><p class="mt-1 text-[12.5px] text-[#64748B]">사진을 찍은 현장 위치를 지도에서 눌러 주세요.</p></div>
            <button type="button" onclick="closePinModal()" aria-label="닫기" class="no-select w-8 h-8 rounded-lg text-[#64748B] hover:bg-[#F1F5F9] flex items-center justify-center">✕</button>
          </div>
          <div id="modalPinMap" class="relative w-full h-72 rounded-xl overflow-hidden border border-[#CBD5E1]" style="z-index:0"></div>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span id="modalPinText" class="text-[12px] text-[#64748B]">${pinPoint ? `${pinPoint.lat.toFixed(5)}, ${pinPoint.lng.toFixed(5)}` : '아직 고른 위치가 없어요'}</span>
            <div class="flex gap-2">
              <button type="button" onclick="centerPinMapOnMe()" class="no-select h-10 px-3 rounded-xl bg-white border border-[#CBD5E1] hover:border-[#315DE5] text-[12.5px] font-bold text-[#1E293B]">내 위치로 이동</button>
              <button id="modalPinOk" type="button" ${pinPoint ? '' : 'disabled'} onclick="confirmPinModal()" class="no-select h-10 px-5 rounded-xl bg-[#1E40AF] hover:bg-[#315DE5] text-white text-[13px] font-bold disabled:opacity-45">이 위치로 정하기</button>
            </div>
          </div>
        </div>`);
      if (pinMap) pinMap.remove();
      if (!window.L) { pinMap = null; document.getElementById('modalPinMap').innerHTML = `<div class="h-full flex items-center justify-center p-4 text-center text-[12.5px] font-semibold text-[#64748B]">${MAP_FAIL} ‘현장의 현재 위치 사용’을 눌러 주세요.</div>`; return; }
      const [c, z] = pinPoint ? [pinPoint, 17] : gps.watch !== null && gps.fix ? [[gps.fix.lat, gps.fix.lng], 16] : [regionCenter(), 14];
      pinMap = L.map('modalPinMap').setView(c, z);
      pinMap.attributionControl.setPrefix(LEAFLET_PREFIX);
      pinMap.getContainer().style.cursor = 'crosshair'; // 누를 곳을 고르는 중임을 보여 줌(report-map.tsx:124)
      baseTiles(() => { const t = document.getElementById('modalPinText'); if (t && !pinPoint) t.textContent = MAP_FAIL; }, () => {}).addTo(pinMap);
      pinMarker = pinPoint ? L.marker([pinPoint.lat, pinPoint.lng], { icon: pinIcon('#FF5A26', '•', false), keyboard: false }).addTo(pinMap) : null; // 표시용 핀(고른 좌표는 아래 글자로 읽힘)
      pinMap.on('click', (e) => {
        const p = { lat: e.latlng.lat, lng: e.latlng.lng };
        if (!hasLoc(p)) { showToast('국내 현장 위치만 고를 수 있어요.'); return; }
        pinPoint = p;
        if (pinMarker) pinMarker.setLatLng(e.latlng); else pinMarker = L.marker(e.latlng, { icon: pinIcon('#FF5A26', '•', false), keyboard: false }).addTo(pinMap);
        document.getElementById('modalPinText').textContent = `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;
        document.getElementById('modalPinOk').disabled = false;
      });
      setTimeout(() => pinMap && pinMap.invalidateSize(), 60);
    }
    // 내 위치로 지도만 옮김. 현장은 직접 눌러 고르고 위치 출처는 'map'으로 남음
    function centerPinMapOnMe() {
      const go = (p, acc) => { if (!pinMap) return; pinMap.setView([p.lat, p.lng], 17); L.circle([p.lat, p.lng], { radius: acc, color: '#315DE5', weight: 1, fillOpacity: 0.08, interactive: false }).addTo(pinMap); };
      if (gps.watch !== null && gps.fix) return go(gps.fix, gps.fix.accuracy); // 추적 중일 때만 최신 위치
      currentLocation().then((p) => go(p, p.locationAccuracyM)).catch((e) => { const t = document.getElementById('modalPinText'); if (t) t.textContent = e.message; });
    }
    function closePinModal() { if (pinMap) { pinMap.remove(); pinMap = null; } closeModal(); }
    function confirmPinModal() {
      if (!pinPoint || !pinDone) return;
      const value = { ...pinPoint, locationSource: 'map', locationAccuracyM: null, locationCapturedAt: null }, done = pinDone;
      closePinModal(); done(value);
    }

    /* ---------------- 알림음 (lib/alert-sound.ts와 같은 짧은 신호) ---------------- */
    let audioCtx = null;
    // 안내 문구는 hooks/use-alert-sound.ts와 같음. 실패해도 결과 화면은 그대로 보여 줍니다.
    async function unlockSound() {
      try {
        audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
        if (audioCtx.state !== 'running') await audioCtx.resume();
        const ok = audioCtx.state === 'running';
        state.soundReady = ok; state.soundNote = ok ? '' : '알림음을 재생하려면 알림음 확인을 눌러 주세요.';
        return ok;
      } catch { state.soundReady = false; state.soundNote = '알림음을 준비하지 못했습니다. 브라우저 소리 설정을 확인해 주세요.'; return false; }
    }
    function notifySound() {
      try {
        if (audioCtx && audioCtx.state === 'running') {
          const o = audioCtx.createOscillator(), g = audioCtx.createGain();
          o.connect(g); g.connect(audioCtx.destination); o.frequency.value = 660;
          g.gain.setValueAtTime(0.04, audioCtx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.2);
          o.start(); o.stop(audioCtx.currentTime + 0.21);
          return true;
        }
      } catch { /* 아래 안내로 대신 */ }
      state.soundReady = false; state.soundNote = '결과가 준비됐습니다. 알림음은 브라우저 소리 설정을 확인해 주세요.';
      return false;
    }

    /* ---------------- 화면 전환 ---------------- */
    // 주소 해시는 A의 섹션 id와 같아서 /#my-reports 같은 기존 링크도 그대로 열립니다.
    const HASH = { home: '', map: 'field-map', report: 'report', my: 'my-reports' };
    const screenFromHash = () => Object.keys(HASH).find((k) => HASH[k] && HASH[k] === location.hash.slice(1)) || 'home';
    // 우왓 런처 인사(kroad-app.tsx:68-73,100). 한 번 숨기면 이 탭 세션에서는 다시 보이지 않음
    function uwatGreeting(show) {
      document.getElementById('uwatGreeting').classList.toggle('hidden', !show);
      document.getElementById('uwatLauncherIcon').classList.toggle('uwat-icon--hello', show);
      if (!show) try { sessionStorage.setItem('kroad-uwat-greeting', 'seen'); } catch { /* 선택 저장 */ }
    }
    function navigate(screenId, push = true) {
      if (screenId !== 'report') { if (reportCameraOpen) closeModal(); else closeReportCamera(); }
      if (state.screen === 'map' && screenId !== 'map') stopGps(); // 지도를 떠나면 추적 끔·옛 위치 지움(A의 언마운트와 같음)
      state.screen = screenId;
      if (push && location.hash.slice(1) !== HASH[screenId]) history.pushState(null, '', HASH[screenId] ? '#' + HASH[screenId] : location.pathname + location.search);
      ['home', 'report', 'map', 'my'].forEach((id) => {
        document.getElementById(`screen-${id}`).classList.toggle('hidden', id !== screenId);
        const dBtn = document.getElementById(`dnav-${id}`), mBtn = document.getElementById(`mnav-${id}`), on = id === screenId;
        dBtn.classList.toggle('text-[#1E40AF]', on); dBtn.classList.toggle('font-bold', on);
        dBtn.classList.toggle('text-[#475569]', !on); dBtn.classList.toggle('font-semibold', !on);
        dBtn.querySelector('.nav-underline').classList.toggle('hidden', !on);
        on ? dBtn.setAttribute('aria-current', 'page') : dBtn.removeAttribute('aria-current');
        mBtn.classList.toggle('bg-[#EEF4FF]', on); mBtn.classList.toggle('text-[#1E40AF]', on);
        mBtn.classList.toggle('font-bold', on); mBtn.classList.toggle('text-[#64748B]', !on);
        on ? mBtn.setAttribute('aria-current', 'page') : mBtn.removeAttribute('aria-current');
      });
      document.getElementById('globalFooter').classList.toggle('hidden', screenId === 'map');
      document.getElementById('uwatLauncher').classList.toggle('hidden', !['home', 'my'].includes(screenId)); // 지도 컨트롤·제보 화면은 가리지 않게
      if (screenId === 'report') uwatGreeting(false);
      renderActiveScreen();
      if (screenId === 'my') void refreshMyPage();
      if (screenId === 'report') loadStatus().then(() => { if (state.screen === 'report' && !state.report.busy) renderReport(); });
      if (screenId === 'map') setTimeout(() => lmap && lmap.invalidateSize(), 30);
      else window.scrollTo({ top: 0, behavior: motion() });
    }
    function openUwat() { navigate('report'); document.querySelector('#screen-report [data-fk="camera"]:not([disabled])')?.focus(); }
    function changeRegion(region) {
      if (region !== 'all' && !REGION_CENTER[region]) return;
      state.region = region;
      document.getElementById('headerDistrict').value = region;
      document.getElementById('mapDistrictSelect').value = region;
      state.map.selected = null; state.map.focusPending = true;
      renderActiveScreen();
      showToast(`${regionName(region)} 기준으로 현장 자료를 바꿨어요.`);
    }
    // background: 새로고침·다른 탭 변경 때는 제보 화면을 다시 그리지 않음(열린 근거·포커스·사진 유지)
    function renderActiveScreen(background = false) {
      const n = state.receipts.length;
      for (const id of ['navMyCount', 'mnavMyCount']) { const b = document.getElementById(id); b.textContent = n; b.classList.toggle('hidden', n === 0); }
      if (state.screen === 'home') renderHome();
      if (state.screen === 'report' && !background) renderReport();
      if (state.screen === 'map') renderMap();
      if (state.screen === 'my') renderMy();
    }

    /* ---------------- SCREEN 1: 안전 레이더 홈 ---------------- */
    function submitHomeSearch(e) {
      e.preventDefault();
      const q = (document.getElementById('homeSearchInput').value || '').trim();
      if (q.includes('강릉')) changeRegion('강릉시'); else if (q.includes('춘천')) changeRegion('춘천시');
      state.map.query = q; state.map.topic = 'all'; state.map.selected = null; state.map.focusPending = true;
      document.getElementById('mapSearchInput').value = q;
      document.getElementById('mapSearchClear').classList.toggle('hidden', !q);
      navigate('map');
    }
    function openMapCategory(topic) { state.map.topic = topic; state.map.selected = null; state.map.focusPending = 'own'; navigate('map'); }
    function openMapPublic() { state.map.show = { public: true, community: false, mine: false }; state.map.topic = 'all'; state.map.selected = null; state.map.focusPending = true; navigate('map'); showToast('공개 민원 위치만 보여 드려요. 지도 표시 자료에서 바꿀 수 있어요.'); }
    function jumpToMap(kind, id) {
      if (kind === 'report' && !state.reports.some((r) => r.id === id && hasLoc(r))) { showToast('지도에 표시할 위치가 없는 기록이에요.'); return; }
      if (kind === 'mine' && !myPins('all').some((r) => r.id === id)) { // 핀이 아닌 접수증은 좌표로만 옮김(A의 focusReceipt)
        const r = state.receipts.find((x) => x.id === id);
        if (!r || !hasLoc(r)) { showToast('지도에 표시할 위치가 없는 기록이에요.'); return; }
        state.map.selected = null; navigate('map'); if (lmap) lmap.setView([r.lat, r.lng], 16); showToast('이 제보는 지금 내 지도 핀으로 표시할 수 없어요.'); return;
      }
      state.map.topic = 'all'; state.map.query = ''; state.map.show[kind === 'report' ? 'community' : kind] = true;
      document.getElementById('mapSearchInput').value = ''; document.getElementById('mapSearchClear').classList.add('hidden');
      if (kind === 'public') { const r = PUBLIC.records.find((x) => x.id === id); if (r && state.region !== 'all' && r.region !== state.region) changeRegion(r.region); }
      state.map.selected = { kind, id };
      navigate('map');
      const it = mapItems().find((x) => x.kind === kind && x.id === id);
      if (it && lmap) lmap.setView([it.lat, it.lng], 16);
      if (matchMedia('(max-width: 1023px)').matches) document.getElementById('mapDetailDrawer').scrollIntoView({ behavior: motion(), block: 'nearest' }); // 휴대폰에서는 상세가 지도 아래에 열림
    }
    function renderHome() {
      const region = state.region, pubAll = filterPublic('all', region, ''), pubMapped = mappedPublic('all', region, '');
      // 내 접수증은 제보자용 단계 이름으로(my-reports.ts:65-76), 공개 민원은 지도 핀 여부를 함께 보여 줌
      const mine = (id) => state.receipts.some((r) => r.id === id), pinned = new Set(pubMapped.map((c) => c.id));
      const danger = state.reports.filter((r) => r.category === 'danger' && hasLoc(r)).length;
      document.getElementById('homeMapLiveSummary').textContent = state.loaded
        ? `${regionName(region)} 공개 민원 위치 ${pubMapped.length}곳(${PUBLIC.collectedAt.slice(5, 10).replace('-', '.')} 수집) · 우왓 현장 기록 ${state.reports.length}건 · 위험지역 ${danger}곳`
        : '현장 자료를 불러오는 중이에요';
      document.getElementById('homeDistrictSub').textContent = `${regionName(region)} 기준 바로가기`;
      document.getElementById('homeMetricHeading').textContent = `K-ROAD 현장 지표 (${regionName(region)})`;
      const latest = [...state.updates].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
      document.getElementById('homeLiveTicker').textContent = latest
        ? `최근 처리 안내: ${titleOfCase(latest.caseId)} · ${mine(latest.caseId) ? progressOf(latest.caseId).label : (STATUS[latest.status] || '접수')}`
        : (state.loaded ? `공개 민원 ${pubAll.length}건(지도 위치 ${pubMapped.length}곳) · 우왓 현장 기록 ${state.reports.length}건을 지도에서 볼 수 있어요` : '최신 처리 안내를 불러오는 중이에요');
      const unit = (v, u) => `${v.toLocaleString()}<span class="text-[11.5px] font-semibold text-[#64748B] ml-0.5">${u}</span>`;
      document.getElementById('metricReports').innerHTML = unit(pubAll.length, '건');
      document.getElementById('metricVotes').innerHTML = unit(state.reports.length, '건');
      document.getElementById('metricResolved').innerHTML = unit(state.updates.filter((u) => u.status === 'resolved').length, '건');

      const cards = [...state.updates].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 3).map((u) => ({
        kind: PUBLIC.records.some((r) => r.id === u.caseId) ? 'public' : state.receipts.some((r) => r.id === u.caseId) ? 'mine' : 'report',
        id: u.caseId, title: titleOfCase(u.caseId), done: mine(u.caseId) ? progressOf(u.caseId).tone === 'resolved' : u.status === 'resolved',
        badge: mine(u.caseId) ? progressOf(u.caseId).label : (STATUS[u.status] || '접수'), meta: `${u.department || '담당 확인 중'} · ${fmtDate(u.updatedAt)}`
      }));
      // 원문 게시판 상태는 K-ROAD 조치가 아니라서 중립 색으로
      if (cards.length < 3) [...pubAll].sort((a, b) => String(b.postedAt).localeCompare(String(a.postedAt))).slice(0, 3 - cards.length)
        .forEach((r) => cards.push({ kind: 'public', id: r.id, title: r.title, done: false, neutral: true, badge: r.sourceStatus ? '원문 ' + r.sourceStatus : '공개 민원', meta: `${r.region} · ${r.postedAt}${pinned.has(r.id) ? '' : ' · 위치 확인 전'}` }));
      document.getElementById('homeRecentCards').innerHTML = cards.length ? cards.map((c) => `
        <button type="button" onclick="${c.kind === 'mine' ? `openMy('${c.id}')` : `jumpToMap('${c.kind}','${esc(c.id)}')`}" class="no-select hover-card text-left rounded-xl border border-[#E5EAF2] bg-[#FAFBFD] hover:bg-white p-4 flex flex-col justify-between gap-3">
          <div>
            <span class="inline-block px-2 py-0.5 rounded-md text-[11px] font-bold ${c.done ? 'bg-[#ECFDF5] text-[#16A34A]' : c.neutral ? 'bg-[#F1F5F9] text-[#475569]' : 'bg-[#FFF4EE] text-[#EA580C]'}">${esc(c.badge)}</span>
            <div class="mt-2 text-[13.5px] font-extrabold text-[#0F172A] leading-snug">${esc(c.title)}</div>
          </div>
          <div class="text-[11.5px] text-[#64748B]">${esc(c.meta)}</div>
        </button>`).join('') : `<div class="sm:col-span-3 p-6 text-center text-[13px] text-[#64748B]">${state.loaded ? '아직 표시할 처리 안내가 없어요.' : '불러오는 중이에요…'}</div>`;
    }
    // 공개 민원 출처 게시판과 수집 시점(public-complaints.tsx:35-37). 페이지에 묶인 자료라 처음 한 번만 그림
    function renderPublicSources() {
      const stamp = `${PUBLIC.collectedAt.slice(0, 10).replaceAll('-', '.')} 수집 · ${PUBLIC.records.length}건`;
      const links = PUBLIC.sources.map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" class="font-semibold text-[#315DE5] hover:underline">${esc(s.name)}<span class="sr-only"> · 새 창</span></a>`).join(' · ');
      document.querySelectorAll('[data-public-sources]').forEach((el) => { el.innerHTML = `${links} (${esc(stamp)})`; });
    }

    /* ---------------- SCREEN 2: 우왓 사진 제보 (components/uwat-chat.tsx 흐름) ---------------- */
    function reportStep() {
      const rp = state.report;
      if (rp.result) return 4;
      if (!rp.base) return 1;
      if (!rp.topic) return 2;
      return rp.busy || rp.reply ? 4 : 3;
    }
    function renderReport() {
      const rp = state.report, cur = reportStep();
      const q = rp.reply?.question, working = rp.busy || rp.preparing || rp.locBusy;
      const live = rp.preparing ? '사진을 준비하고 있어요' : rp.busy ? '사진을 판단하고 관리자 접수를 준비하고 있어요' : rp.result ? '관리자 접수함에 접수됐어요'
        : rp.paused ? '답변을 기다리고 있어요' : q?.kind === 'clarify' ? '답변을 고르면 제보를 이어갑니다' : '사진을 올리고 분석·접수를 누르면 AI 판단 후 바로 접수해요';
      const el = document.getElementById('reportLiveStatus');
      if (el.textContent !== live) el.textContent = live; // 바뀔 때만 써서 같은 안내를 되풀이해 읽지 않게
      document.getElementById('reportLiveDot').className = working ? 'spin-smooth w-3.5 h-3.5 rounded-full border-2 border-[#315DE5] border-t-transparent' : 'w-2 h-2 rounded-full bg-[#315DE5]';
      const steps = ['사진 올리기 & 가림', '제보 분야 확인', '현장 위치 (선택)', 'AI 분석 및 접수'];
      document.getElementById('reportStepper').innerHTML = steps.map((t, idx) => {
        const n = idx + 1, active = n === cur, done = n < cur || (rp.result && n === 4);
        return `
          <div class="flex items-center gap-2 sm:gap-3" ${active ? 'aria-current="step"' : ''}>
            <div class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border text-[12.5px] font-bold ${active ? 'bg-[#1E40AF] text-white border-[#1E40AF]' : (done ? 'bg-[#EEF4FF] text-[#1E40AF] border-[#D4E2FF]' : 'bg-white text-[#64748B] border-[#E5EAF2]')}">
              <span class="tabular w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-extrabold ${active ? 'bg-white text-[#1E40AF]' : (done ? 'bg-[#315DE5] text-white' : 'bg-[#F1F5F9] text-[#64748B]')}">0${n}</span>
              <span>${t}</span>
            </div>
            ${idx < 3 ? `<div class="hidden md:block w-8 h-px ${done ? 'bg-[#315DE5]' : 'bg-[#CBD5E1]'}"></div>` : ''}
          </div>`;
      }).join('');
      const body = document.getElementById('reportBody');
      if (rp.result) renderReportResult(body); else renderReportStudio(body);
    }
    const catIconSvg = (id) => id === 'road'
      ? `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path stroke-linecap="round" d="M7 20L9.5 4M17 20L14.5 4M12 6.5V9M12 12V14.5M12 17.5V20"/></svg>`
      : id === 'living'
        ? `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path stroke-linecap="round" stroke-linejoin="round" d="M3 10.5L12 3l9 7.5V20a1 1 0 01-1 1h-5.5v-6h-5v6H4a1 1 0 01-1-1v-9.5z"/></svg>`
        : `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path stroke-linecap="round" stroke-linejoin="round" d="M12 4L20.5 19H3.5L12 4zM12 10v4m0 3h.01"/></svg>`;

    function setPhotoConsent(granted) {
      state.report.consent = granted;
      try { if (granted) localStorage.setItem(mobileReport.PHOTO_CONSENT_KEY, mobileReport.photoConsentRecord()); else localStorage.removeItem(mobileReport.PHOTO_CONSENT_KEY); }
      catch { showToast('동의 설정을 저장하지 못해 이 화면에서만 유지돼요.'); }
      if (!granted && reportCameraOpen) closeModal();
      renderReport();
    }
    function photoConsentHtml(lock) {
      return state.report.consent
        ? `<div class="flex items-center justify-between gap-2 text-[12px] text-[#475569]"><span>✓ 사진 AI 분석·관리자 접수 동의됨</span><button type="button" data-fk="consent-settings" ${lock ? 'disabled' : ''} onclick="openPhotoConsent()" class="min-h-11 px-2 font-bold text-[#1E40AF] underline disabled:opacity-45">동의 설정</button></div>`
        : `<div class="rounded-xl border border-[#E5EAF2] p-3 space-y-2"><label class="flex items-center gap-2.5 cursor-pointer min-h-11"><input type="checkbox" data-fk="consent" ${lock ? 'disabled' : ''} onchange="setPhotoConsent(this.checked)" class="w-5 h-5 shrink-0 accent-[#1E40AF]" /><span class="text-[13px] font-semibold text-[#1E293B]">사진 AI 분석·관리자 접수에 동의해요</span></label><details class="text-[12px] text-[#64748B]"><summary class="cursor-pointer">처음 한 번 동의 · 내용 보기</summary><p class="mt-2 leading-relaxed">사진과 AI 작성 내용을 Google Gemini로 분석하고 K-ROAD 관리자 접수함에 보내요. 얼굴·번호판은 가려 주세요. 동의는 이 브라우저에 저장되며 동의 설정에서 철회할 수 있어요.</p></details></div>`;
    }
    function openPhotoConsent() {
      openModal(`${modalHead('사진 처리 동의 설정')}<p class="text-[13px] text-[#475569] leading-relaxed">사진과 AI 작성 내용을 Google Gemini로 분석하고 K-ROAD 관리자가 확인합니다. 동의는 이 브라우저에 저장돼요. 철회하면 다음 분석·접수가 중단되며 이미 보낸 제보는 삭제되지 않아요.</p><button type="button" onclick="closeModal(); setPhotoConsent(false)" class="mt-4 min-h-11 w-full px-4 rounded-xl border border-[#CBD5E1] text-[13px] font-bold">동의 철회</button>`);
    }
    let reportCameraStream = null, reportCameraEpoch = 0, reportCameraOpen = false;
    function closeReportCamera() { reportCameraEpoch++; reportCameraOpen = false; mobileReport.stopReportCamera(reportCameraStream); reportCameraStream = null; }
    function cameraStatus(text) { const el = document.getElementById('cameraStatus'); if (el) el.textContent = text; }
    async function openReportCamera() {
      if (state.report.busy || state.report.preparing) return;
      closeReportCamera(); reportCameraOpen = true; const epoch = reportCameraEpoch;
      openModal(`${modalHead('현장 사진 찍기')}<video id="reportCameraVideo" autoplay muted playsinline class="w-full max-h-[45dvh] rounded-xl bg-[#0F172A] object-contain" aria-label="카메라 미리보기"></video><p id="cameraStatus" role="status" class="my-3 text-[13px] text-[#475569]">카메라 권한을 허용해 주세요.</p><div class="grid grid-cols-2 gap-2"><button id="cameraTake" type="button" disabled onclick="captureReportCamera()" class="min-h-11 rounded-xl bg-[#1E40AF] text-white text-[13px] font-bold disabled:opacity-45">촬영하기</button><button type="button" onclick="closeModal(); document.getElementById('nativeReportCamera').click()" class="min-h-11 rounded-xl border border-[#CBD5E1] text-[13px] font-bold">기본 카메라로 촬영</button></div>`);
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) return cameraStatus('이 브라우저에서는 기본 카메라로 촬영을 선택해 주세요.');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
        if (epoch !== reportCameraEpoch || !reportCameraOpen) { mobileReport.stopReportCamera(stream); return; }
        reportCameraStream = stream;
        const video = document.getElementById('reportCameraVideo'); video.srcObject = stream;
        const ready = () => { if (epoch !== reportCameraEpoch) return; const button = document.getElementById('cameraTake'); if (button) button.disabled = !video.videoWidth; cameraStatus('현장을 비춘 뒤 촬영하기를 눌러 주세요.'); };
        video.addEventListener('loadedmetadata', ready, { once: true }); await video.play(); ready();
      } catch {
        if (epoch !== reportCameraEpoch) return;
        mobileReport.stopReportCamera(reportCameraStream); reportCameraStream = null;
        cameraStatus('카메라를 열지 못했어요. 권한을 확인하거나 기본 카메라로 촬영을 선택해 주세요.');
      }
    }
    async function captureReportCamera() {
      const epoch = reportCameraEpoch, video = document.getElementById('reportCameraVideo'), button = document.getElementById('cameraTake');
      if (!reportCameraOpen || !video || !button || button.disabled) return;
      button.disabled = true;
      try {
        const photo = await mobileReport.cameraPhoto(video);
        if (epoch !== reportCameraEpoch) return;
        closeModal(); await handlePhotoUpload({ target: { files: [photo], value: '' } });
      } catch (err) { if (epoch === reportCameraEpoch) { cameraStatus(err.message); button.disabled = false; } }
    }
    function photoInputButtons(lock) {
      return `<div class="grid grid-cols-2 gap-2"><button type="button" data-fk="camera" ${lock ? 'disabled' : ''} onclick="openReportCamera()" class="min-h-11 px-3 rounded-xl bg-[#1E40AF] text-white text-[13px] font-bold disabled:opacity-45">사진 찍기</button><button type="button" data-fk="gallery" ${lock ? 'disabled' : ''} onclick="document.getElementById('reportGallery').click()" class="min-h-11 px-3 rounded-xl border border-[#CBD5E1] text-[#1E293B] text-[13px] font-bold disabled:opacity-45">갤러리에서 선택</button></div><input id="reportGallery" type="file" accept="image/*" aria-label="갤러리 사진" class="hidden" onchange="handlePhotoUpload(event)" /><input id="nativeReportCamera" type="file" accept="image/*" capture="environment" aria-label="카메라 촬영 사진" class="hidden" onchange="handlePhotoUpload(event)" />`;
    }
    function renderReportStudio(container) {
      const rp = state.report, reply = rp.reply, q = reply?.question, lock = rp.busy || rp.locBusy || rp.preparing;
      const statusWarn = state.status && (!state.status.configured || state.status.analysisMode !== 'photo_only');
      const ready = rp.consent && rp.base && rp.topic && !lock && !statusWarn;
      setHtml(container, `
        ${reply ? renderReplyBlock(reply, q, lock) : ''}
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <details ${reply ? '' : 'open'} class="lg:col-span-6 bg-white border border-[#E5EAF2] rounded-2xl p-4 sm:p-6 shadow-card">
            <summary class="cursor-pointer text-[14px] font-bold text-[#475569]">${rp.base ? '첨부 사진 확인·개인정보 가리기' : '현장 사진 준비'}</summary><div class="space-y-4 pt-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-[16px] font-extrabold text-[#0F172A]">현장 사진 & 개인정보 가림</h2>
              ${rp.base ? `<label class="no-select cursor-pointer px-2.5 py-1 rounded-full text-[11.5px] font-bold border border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#EEF4FF] hover:text-[#1E40AF] text-[#334155] focus-within:ring-2 focus-within:ring-[#315DE5] ${lock ? 'pointer-events-none opacity-45' : ''}">다른 사진 고르기<input type="file" data-fk="photo2" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" class="sr-only" ${lock ? 'disabled' : ''} onchange="handlePhotoUpload(event)" /></label>` : ''}
            </div>
            ${rp.base ? `
              <div class="relative w-full rounded-xl overflow-hidden border border-[#E5EAF2] bg-[#0F172A]">
                <canvas id="mosaicCanvas" role="img" class="max-w-full max-h-[300px] w-auto h-auto mx-auto block ${rp.brushOn ? 'mosaic-cursor' : ''}" aria-label="제보할 현장 사진. 브러시를 켜고 문지르면 그 부분이 모자이크됩니다."></canvas>
                <div class="pointer-events-none absolute bottom-3 inset-x-3 flex flex-wrap items-center justify-center gap-2">
                  <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/95 shadow-sm border border-[#E5EAF2] text-[11.5px] font-bold text-[#0F172A]"><span class="w-4 h-4 rounded-full bg-[#16A34A] text-white flex items-center justify-center text-[10px]">✓</span>EXIF 위치정보 제거됨</span>
                  <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/95 shadow-sm border border-[#E5EAF2] text-[11.5px] font-bold text-[#0F172A]">${rp.strokes.length ? `가린 곳 ${rp.strokes.length}군데` : '얼굴·번호판은 직접 가려 주세요'}</span>
                </div>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" data-fk="brush" onclick="toggleMosaicBrush()" ${lock ? 'disabled' : ''} aria-pressed="${rp.brushOn}" class="no-select flex-1 sm:flex-none h-9 px-3.5 rounded-xl border text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45 ${rp.brushOn ? 'bg-[#1E40AF] border-[#1E40AF] text-white' : 'bg-white border-[#CBD5E1] text-[#1E293B] hover:border-[#315DE5] hover:text-[#1E40AF]'}">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path stroke-linecap="round" stroke-linejoin="round" d="M15.232 5.232l3.536 3.536M4 20h4.586a1 1 0 00.707-.293l9.414-9.414a2 2 0 000-2.828l-2.172-2.172a2 2 0 00-2.828 0L4.293 14.707A1 1 0 004 15.414V20z"/></svg>
                  <span>${rp.brushOn ? '브러시 켜짐 (사진 위를 문지르세요)' : '문질러 모자이크 (얼굴·번호판 등)'}</span>
                </button>
                <button type="button" data-fk="undo" onclick="undoMosaic()" ${rp.strokes.length === 0 || lock ? 'disabled' : ''} class="no-select h-9 px-3 rounded-xl border border-[#E5EAF2] bg-white hover:bg-[#F8FAFC] text-[12.5px] font-bold text-[#475569] disabled:opacity-45">되돌리기</button>
                <button type="button" data-fk="resetphoto" onclick="resetMosaicPhoto()" ${lock ? 'disabled' : ''} class="no-select h-9 px-3 rounded-xl border border-[#E5EAF2] bg-white hover:bg-[#F8FAFC] text-[12.5px] font-bold text-[#475569] disabled:opacity-45">사진 빼기</button>
              </div>` : `
              <div class="w-full rounded-xl border-2 border-dashed border-[#CBD5E1] bg-[#F8FAFC] flex flex-col items-center justify-center gap-2 py-4 text-center">
                <span class="w-14 h-14 rounded-2xl bg-white border border-[#E5EAF2] text-[#315DE5] flex items-center justify-center shadow-sm">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path stroke-linecap="round" stroke-linejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.66-.89l.82-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.66.89l.82 1.22a2 2 0 001.66.89H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"/><circle cx="12" cy="13" r="3"/></svg>
                </span>
                <span class="text-[14.5px] font-extrabold text-[#0F172A]">현장 사진 올리기</span>
                <span class="text-[12px] text-[#64748B]">직접 촬영하거나 갤러리에서 골라 주세요 · 12MB 이하</span>
              </div>`}
            ${photoInputButtons(lock)}
            <details class="text-[12px] text-[#64748B]"><summary class="cursor-pointer">사진 처리 안내</summary><p class="mt-2">사진 크기를 줄이고 위치 메타데이터(EXIF)를 지워 보내요. 일반 지도에 자동 공개하지 않아요.</p></details>
          </div></details>

          <div class="lg:col-span-6 bg-white border border-[#E5EAF2] rounded-2xl p-5 sm:p-6 shadow-card space-y-5">
            <h2 class="text-[16px] font-extrabold text-[#0F172A]">제보 세부 정보</h2>
            <div>
              <div class="text-[12.5px] font-bold text-[#475569] mb-2.5">제보 분야 선택 <span class="font-medium text-[#94A3B8]">· AI가 사진을 보고 다시 확인해요</span></div>
              <div class="grid grid-cols-3 gap-2" role="radiogroup" aria-label="제보 분야">
                ${Object.values(TOPICS).map((t) => { const on = rp.topic === t.id; return `
                  <button type="button" role="radio" aria-checked="${on}" data-fk="topic-${t.id}" ${lock ? 'disabled' : ''} onclick="selectTopic('${t.id}')" class="no-select text-left p-3.5 rounded-xl border transition-all space-y-2 disabled:opacity-60 ${on ? 'bg-[#EEF4FF]/70 border-[#315DE5] ring-2 ring-[#315DE5]/15' : 'bg-white border-[#E5EAF2] hover:border-[#CBD5E1]'}">
                    <div class="w-8 h-8 rounded-lg flex items-center justify-center" style="background:${t.bg}; color:${t.color};">${catIconSvg(t.id)}</div>
                    <div><div class="text-[13.5px] font-extrabold text-[#0F172A]">${t.label}</div><div class="hidden sm:block text-[11px] text-[#64748B] mt-0.5 leading-snug">${t.desc}</div></div>
                  </button>`; }).join('')}
              </div>
            </div>

            <div class="space-y-2.5">
              <div class="text-[12.5px] font-bold text-[#475569]">현장 위치 <span class="font-medium text-[#94A3B8]">· 선택</span></div>
              <div class="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E5EAF2] space-y-2.5">
                <div class="flex items-center gap-1.5 text-[13.5px] font-bold text-[#0F172A]">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#315DE5" stroke-width="2" class="shrink-0"><path stroke-linecap="round" stroke-linejoin="round" d="M12 21s-6-5.35-6-10a6 6 0 1112 0c0 4.65-6 10-6 10z"/><circle cx="12" cy="11" r="2"/></svg>
                  <span>${rp.point ? `${describePoint(rp.point)} · ${rp.point.lat.toFixed(5)}, ${rp.point.lng.toFixed(5)}` : '위치 없이 보내면 ‘위치 확인 필요’로 접수돼요'}</span>
                </div>
                <div class="flex flex-wrap gap-2">
                  <button type="button" data-fk="gps" ${lock ? 'disabled' : ''} onclick="useGpsForReport()" class="no-select h-8 px-3 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#315DE5] text-[12px] font-bold text-[#1E293B] disabled:opacity-45">${rp.locBusy ? '위치 확인 중…' : '현장의 현재 위치 사용'}</button>
                  <button type="button" data-fk="mappick" ${lock ? 'disabled' : ''} onclick="pickReportLocation()" class="no-select h-8 px-3 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#315DE5] text-[12px] font-bold text-[#1E293B] disabled:opacity-45">지도에서 현장 선택</button>
                  ${rp.point ? `<button type="button" data-fk="clearloc" ${lock ? 'disabled' : ''} onclick="state.report.point=null; renderReport();" class="no-select h-8 px-3 rounded-lg text-[12px] font-bold text-[#64748B] hover:bg-[#F1F5F9]">위치 선택 해제</button>` : ''}
                </div>
                ${testKey() ? `<div class="flex flex-wrap items-center gap-2"><span class="text-[11.5px] font-bold text-[#9A3412]">데모 위치</span>${['춘천시', '강릉시'].map((r) => `<button type="button" data-fk="demo-${r}" ${lock ? 'disabled' : ''} onclick="useDemoLocation('${r}')" class="no-select h-8 px-3 rounded-lg bg-[#FFF4EE] border border-[#FFD2BC] text-[12px] font-bold text-[#9A3412] disabled:opacity-45">${r.slice(0, 2)}</button>`).join('')}</div>` : ''}
                ${nearbyHtml(rp.point)}
                <p class="text-[11.5px] text-[#64748B]">현장에 있을 때만 현재 위치를 사용해 주세요. 다른 곳에서 찍은 사진은 지도에서 골라 주세요.</p>
              </div>
            </div>

            ${photoConsentHtml(lock)}
            ${statusWarn || state.statusError ? `<div class="p-3 rounded-xl bg-[#FFF4EE] border border-[#FFD2BC] flex flex-wrap items-center justify-between gap-2 text-[12.5px] font-semibold text-[#9A3412]"><span>${state.statusError ? '사진 분석 서버에 연결하지 못했습니다. 잠시 후 다시 확인해 주세요.' : '사진 분석 연결을 확인해 주세요'}</span><button type="button" data-fk="statusretry" onclick="loadStatus().then(() => renderReport())" class="no-select h-8 px-3 rounded-lg bg-white border border-[#FFD2BC] text-[12px] font-bold text-[#9A3412] hover:bg-[#FFF8F4]">연결 다시 확인</button></div>` : ''}
            ${rp.error ? `<div role="alert" class="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[12.5px] font-semibold text-[#B91C1C]">${esc(rp.error)}</div>` : ''}

            <div class="space-y-2.5 pt-1">
              <button type="button" data-fk="submit" ${ready ? '' : 'disabled'} onclick="submitPhotoReport()" class="no-select w-full h-11 px-5 rounded-xl bg-[#1E40AF] hover:bg-[#315DE5] text-white text-[14px] font-extrabold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-45">
                <span>${rp.busy ? '우왓 AI가 판단하고 있어요…' : (rp.paused && q?.kind === 'clarify') ? '선택지 다시 확인' : (reply || rp.requestId) ? '같은 요청 다시 확인' : '우왓 AI로 분석 · 접수하기'}</span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path stroke-linecap="round" stroke-linejoin="round" d="M5 12h14m-6-6l6 6-6 6"/></svg>
              </button>
              <p class="text-[11.5px] text-[#64748B]">${!rp.base ? '먼저 현장 사진을 올려 주세요.' : !rp.topic ? '제보 분야를 골라 주세요.' : !rp.consent ? '동의해야 접수할 수 있어요.' : '판단이 분명하면 바로 관리자 접수함에 접수돼요. 모호하면 짧은 질문을 드려요.'} 안전한 장소에서 제보해 주세요. AI 판단은 현장 확인을 대신하지 않아요. 확인이 필요하면 알림음으로 알려요.</p>
              <div class="flex flex-wrap items-center gap-2"><button type="button" data-fk="sound" ${lock ? 'disabled' : ''} onclick="unlockSound().then((ok) => { if (ok) notifySound(); renderReport(); })" class="no-select h-9 px-3 rounded-xl border border-[#E5EAF2] bg-white hover:bg-[#F8FAFC] text-[12.5px] font-bold text-[#475569] disabled:opacity-45">${state.soundReady ? '알림음 확인' : '알림음 준비'}</button>${state.soundNote ? `<p role="status" class="text-[11.5px] font-semibold text-[#926F32]">${esc(state.soundNote)}</p>` : ''}</div>
            </div>
          </div>
        </div>`);
      if (rp.base) { paintMosaicCanvas(); bindMosaicEvents(); }
    }
    function renderReplyBlock(reply, q, lock) {
      const rp = state.report;
      return `
        <div id="reportReply" tabindex="-1" class="p-4 rounded-xl bg-[#F3F6FC] border border-[#E2EAF7] space-y-3 outline-none scroll-mt-28">
          ${(rp.messages.length ? rp.messages : [{ role: 'assistant', text: reply.reply }]).map((m) => m.role === 'user'
            ? `<p class="ml-auto w-fit max-w-[85%] px-3 py-2 rounded-xl bg-[#EEF4FF] text-[#1E40AF] text-[12.5px] font-semibold whitespace-pre-wrap">${esc(m.text)}</p>`
            : `<div class="flex items-start gap-2.5">
            <span aria-hidden="true" class="w-7 h-7 rounded-full bg-[#315DE5] text-white text-[12px] font-extrabold flex items-center justify-center shrink-0">우</span>
            <p class="text-[13px] text-[#1E293B] leading-relaxed whitespace-pre-wrap">${esc(m.text)}</p>
          </div>`).join('')}
          ${reply.analysis?.observations?.length ? `<div><div class="text-[12px] font-bold text-[#475569] mb-1">사진에서 확인한 단서</div><ul class="list-disc pl-5 text-[12.5px] text-[#334155] space-y-0.5">${reply.analysis.observations.map((o) => `<li>${esc(o)}</li>`).join('')}</ul></div>` : ''}
          ${q?.kind === 'clarify' && !rp.paused ? `
            <div role="group" aria-label="우왓 확인 질문" class="space-y-2">
              <div class="text-[13px] font-extrabold text-[#0F172A] whitespace-pre-wrap">${esc(q.text)}</div>
              <p class="text-[12px] text-[#64748B]">알맞은 답을 고르면 판단을 마무리해 관리자에게 접수해요.</p>
              <div class="grid gap-2">${q.options.map((o) => `<button type="button" data-fk="opt-${esc(o.id)}" ${lock || !rp.consent ? 'disabled' : ''} onclick="chooseOption('${esc(o.id)}')" class="no-select w-full min-h-[44px] py-2.5 px-3.5 text-left leading-snug rounded-xl bg-white border border-[#315DE5] text-[#1E40AF] hover:bg-[#EEF4FF] text-[13px] font-bold disabled:opacity-45">${esc(o.label)}</button>`).join('')}</div>
              <button type="button" data-fk="pause" ${lock ? 'disabled' : ''} onclick="state.report.paused=true; renderReport();" class="no-select min-h-[44px] px-1 text-[12px] font-bold text-[#64748B] hover:underline disabled:opacity-45">나중에 답하기</button>
            </div>` : ''}
          ${reply.analysis?.intent === 'no_issue' ? `<p class="text-[12.5px] font-semibold text-[#475569]">사진에서 제보할 문제가 확인되지 않아 접수하지 않았어요. 다른 사진으로 다시 제보할 수 있어요.</p>` : ''}
          ${reply.analysis?.intent === 'out_of_scope' ? `
            <div class="p-3 rounded-xl bg-white border border-[#E5EAF2] space-y-2">
              <p class="text-[12.5px] font-semibold text-[#475569]">K-ROAD 접수 범위 밖이라 관리자 접수함에 보내지 않았어요. 공식 신고가 필요하면 안전신문고에 직접 제출할 수 있어요.</p>
              <button type="button" data-fk="copyscope" onclick="copyOutOfScopeText()" class="no-select h-9 px-3.5 rounded-xl border border-[#315DE5] bg-white hover:bg-[#EEF4FF] text-[#1E40AF] text-[12.5px] font-bold">안전신문고 제출용 문구 복사</button>
            </div>` : ''}
          ${sourcesBlock(reply)}
        </div>`;
    }
    function sourcesBlock(reply) {
      return `
        ${reply.sources?.length ? `<details class="text-[12px]"><summary class="cursor-pointer font-bold text-[#475569]">판단에 참고한 근거 ${reply.sources.length}개</summary><div class="mt-1.5 space-y-1">${reply.sources.map((s) => `<div>${s.url ? `<a class="text-[#315DE5] hover:underline" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>` : esc(s.title)} <span class="text-[#94A3B8]">· ${s.authority === 'official' ? '공식 안내' : 'K-ROAD 내부 기준'} · ${esc(s.checkedAt)} 확인</span></div>`).join('')}</div></details>` : ''}
        ${reply.legalReferences?.length ? `<details class="text-[12px]"><summary class="cursor-pointer font-bold text-[#475569]">관련 법령 참고 ${reply.legalReferences.length}개</summary><div class="mt-1.5 space-y-1">${reply.legalReferences.map((s) => `<div><a class="text-[#315DE5] hover:underline" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a><div class="text-[#94A3B8]">적용 조건: ${esc(s.appliesWhen)}</div></div>`).join('')}</div></details>` : ''}`;
    }

    // 사진: 이 브라우저에서 1280px로 줄이고 다시 그려 EXIF를 없앱니다(lib/report-photo.ts와 같은 기준).
    async function handlePhotoUpload(e) {
      const file = e.target.files?.[0]; e.target.value = '';
      const rp = state.report;
      if (!file || rp.busy || rp.preparing) return;
      rp.error = ''; rp.preparing = true; renderReport();
      try {
        if (!file.type.startsWith('image/')) throw new Error('사진 파일을 선택해 주세요.');
        if (file.size > 12 * 1024 * 1024) throw new Error('원본 사진은 12MB 이하로 선택해 주세요.');
        const bmp = await createImageBitmap(file);
        const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
        const c = document.createElement('canvas');
        c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
        Object.assign(rp, { base: c, strokes: [], brushOn: false, reply: null, sentPhoto: null, requestId: null, requestToken: null, paused: false, messages: [], unsure: false });
      } catch (err) { rp.error = err?.message || '사진을 읽지 못했습니다. 다른 사진을 골라 주세요.'; }
      finally { rp.preparing = false; }
      renderReport();
    }
    function selectTopic(id) {
      const rp = state.report;
      if (rp.busy || rp.preparing || rp.topic === id) return;
      if (rp.unsure) { rp.error = UNSURE_MSG; return renderReport(); } // 이미 접수됐을 수 있는 요청을 조용히 버리지 않게
      rp.topic = id;
      if (rp.reply || rp.requestId) Object.assign(rp, { reply: null, sentPhoto: null, requestId: null, requestToken: null, paused: false, error: '', messages: [] }); // 분야가 바뀌면 새 대화(서버가 요청을 분야에 묶음)
      renderReport();
    }
    function toggleMosaicBrush() { state.report.brushOn = !state.report.brushOn; renderReport(); }
    function undoMosaic() { state.report.strokes.pop(); renderReport(); }
    function resetMosaicPhoto() { Object.assign(state.report, { base: null, strokes: [], brushOn: false, reply: null, sentPhoto: null, requestId: null, requestToken: null, paused: false, error: '', messages: [], unsure: false }); renderReport(); }
    function composePhoto(target) {
      const rp = state.report, c = target || document.createElement('canvas'), base = rp.base;
      c.width = base.width; c.height = base.height;
      const g = c.getContext('2d'); g.drawImage(base, 0, 0);
      const src = base.getContext('2d'), block = Math.max(10, Math.round(base.width / 40)), r = Math.round(base.width * 0.05);
      for (const stroke of rp.strokes) for (const p of stroke) {
        for (let y = Math.floor((p.y - r) / block) * block; y < p.y + r; y += block) for (let x = Math.floor((p.x - r) / block) * block; x < p.x + r; x += block) {
          if (x < 0 || y < 0 || x >= c.width || y >= c.height) continue;
          const d = src.getImageData(Math.min(c.width - 1, x + block / 2), Math.min(c.height - 1, y + block / 2), 1, 1).data;
          g.fillStyle = `rgb(${d[0]},${d[1]},${d[2]})`; g.fillRect(x, y, block, block);
        }
      }
      return c;
    }
    function paintMosaicCanvas() { const cv = document.getElementById('mosaicCanvas'); if (cv && state.report.base) composePhoto(cv); }
    function bindMosaicEvents() {
      const cv = document.getElementById('mosaicCanvas'); if (!cv) return;
      let stroke = null;
      const at = (e) => { const b = cv.getBoundingClientRect(); return { x: (e.clientX - b.left) * cv.width / b.width, y: (e.clientY - b.top) * cv.height / b.height }; };
      cv.addEventListener('pointerdown', (e) => { if (!state.report.brushOn || state.report.busy || state.report.preparing) return; cv.setPointerCapture(e.pointerId); stroke = [at(e)]; state.report.strokes.push(stroke); paintMosaicCanvas(); });
      cv.addEventListener('pointermove', (e) => { if (!stroke) return; const p = at(e), last = stroke[stroke.length - 1]; if (Math.hypot(p.x - last.x, p.y - last.y) < cv.width / 80) return; stroke.push(p); paintMosaicCanvas(); });
      const end = () => { if (stroke) { stroke = null; renderReport(); } };
      cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    }
    async function useGpsForReport() {
      const rp = state.report; if (rp.busy || rp.locBusy) return;
      rp.locBusy = true; rp.error = ''; renderReport();
      try { rp.point = await currentLocation(); showToast(`현장 GPS 위치를 제보에 포함해요. 오차 ±${Math.round(rp.point.locationAccuracyM ?? 0)}m`); }
      catch (err) { rp.error = err.message; } // 다음 사진·접수 전까지 알림 상자에 남김
      finally { rp.locBusy = false; renderReport(); }
    }
    function pickReportLocation() { openPinModal('제보 현장 위치 고르기', state.report.point, (p) => { state.report.point = p; state.report.error = ''; renderReport(); }); }
    const netMessage = (err) => err instanceof TypeError ? '연결이 끊겨 결과를 확인하지 못했어요. 연결을 확인한 뒤 ‘같은 요청 다시 확인’을 눌러 주세요.' : err?.message;
    const randomToken = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
    const UNSURE_MSG = '앞선 요청이 이미 접수됐을 수 있어요. 먼저 ‘같은 요청 다시 확인’으로 접수 여부를 확인해 주세요.';
    function chooseOption(id) { const q = state.report.reply?.question; if (q?.kind === 'clarify') return submitPhotoReport({ questionId: q.id, optionId: id }); }

    async function submitPhotoReport(selection) {
      const rp = state.report;
      if (rp.busy || rp.preparing) return;
      rp.error = '';
      if (!rp.consent) { rp.error = '사진의 AI 분석과 관리자 접수함 제보에 먼저 동의해 주세요.'; renderReport(); return; }
      if (!rp.base || !rp.topic) { rp.error = '현장 사진과 제보 분야를 먼저 골라 주세요.'; renderReport(); return; }
      if (rp.point?.locationSource === 'gps' && (!rp.point.locationCapturedAt || Math.abs(Date.now() - Date.parse(rp.point.locationCapturedAt)) > 300000)) { rp.error = 'GPS 위치가 오래됐어요. 현장 위치를 다시 확인하거나 지도에서 골라 주세요.'; renderReport(); return; }
      rp.busy = true; renderReport(); // await 전에 잠가 연타·선택지 연속 누름으로 요청이 겹치지 않게
      void unlockSound();
      const stop = (msg) => { rp.busy = false; rp.error = msg; renderReport(); };
      const status = await loadStatus();
      if (!status?.configured || status.analysisMode !== 'photo_only') return stop('사진 분석 서버 연결을 확인해 주세요.');
      if (testKey() && status.testRun !== true) return stop('테스트 키가 서버와 맞지 않아 보내지 않았어요. 로고를 5번 눌러 테스트 모드를 끄거나 키를 다시 넣어 주세요.'); // 틀린 키로 실제 접수함에 섞이지 않게
      const photo = composePhoto().toDataURL('image/jpeg', 0.75);
      // 답변 뒤 가림을 바꿨으면 화면보다 덜 가린 사진이 가지 않게 새 요청으로(서버도 다른 사진은 거절)
      if (rp.unsure && rp.sentPhoto && photo !== rp.sentPhoto) return stop(`${UNSURE_MSG} 가림을 바꿨다면 되돌린 뒤 눌러 주세요.`);
      if (selection && photo !== rp.sentPhoto) { Object.assign(rp, { reply: null, sentPhoto: null, requestId: null, requestToken: null, paused: false }); return stop('가림을 바꿔서 새 요청으로 다시 분석해야 해요. ‘우왓 AI로 분석 · 접수하기’를 눌러 주세요.'); }
      if (photo.length > 4000000) return stop('사진이 너무 큽니다. 크기를 줄여 다시 선택해 주세요.');
      if (!selection && photo !== rp.sentPhoto) { rp.reply = null; rp.requestId = null; rp.requestToken = null; rp.messages = []; } // 다른 사진(가림 포함)은 새 요청
      let ok = false, httpStatus = 0;
      try { // 여기부터 예외가 나도 finally가 잠금을 풂(http 주소에서는 crypto.randomUUID가 없음)
        const fresh = !rp.requestId;
        rp.requestId ??= crypto.randomUUID(); rp.requestToken ??= randomToken();
        rp.sentPhoto = photo; rp.paused = false;
        const topic = rp.topic, session = rp.reply;
        openModal(`
          <div class="py-4 text-center space-y-4" role="status">
            <div class="w-12 h-12 rounded-2xl bg-[#EEF4FF] text-[#315DE5] mx-auto flex items-center justify-center"><svg class="spin-smooth" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path stroke-linecap="round" d="M12 3a9 9 0 109 9"/></svg></div>
            <div><h3 class="text-[16px] font-extrabold text-[#0F172A]">우왓 AI가 사진을 판단하고 있어요</h3>
            <p class="mt-1 text-[13px] text-[#64748B]">분류 기준과 관련 법령을 찾아 정리한 뒤, 판단이 분명하면 관리자 접수함에 바로 접수해요. 최대 1분 정도 걸릴 수 있어요.</p></div>
          </div>`, true);
        const response = await fetch('/api/v1/assistant/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', ...testHeaders() }, body: JSON.stringify({
          topic, requestId: rp.requestId, requestToken: rp.requestToken, sessionId: session?.topic === topic ? session.sessionId : undefined,
          selection, photoDataUrl: photo, location: rp.point, allowAiProcessing: true, submitToAdmin: true, allowAdminSubmission: true }) });
        httpStatus = response.status;
        let value = null; try { value = await response.json(); } catch { /* 본문 없음 */ }
        if (!response.ok) {
          const error = new Error(value?.error?.message || '접수 결과를 확인하지 못했습니다. 같은 사진으로 다시 확인해 주세요.');
          error.code = value?.error?.code;
          throw error;
        }
        if (value?.topic !== topic || (!value.hasPhoto && !value.report)) throw new Error('사진 판단 응답을 확인하지 못했습니다.');
        ok = true; rp.unsure = false;
        const said = selection ? session?.question?.options.find((o) => o.id === selection.optionId)?.label : fresh ? '사진으로 제보합니다.' : '접수 결과를 다시 확인해 주세요.';
        rp.messages = [...(fresh ? [] : rp.messages), { role: 'user', text: said || '답변을 골랐어요.' }, { role: 'assistant', text: value.reply }];
        notifySound();
        if (value.phase === 'submitted' && value.report?.receiptToken && value.report.submission?.destination === 'kroad_admin') saveSubmitted(value);
        else { rp.reply = value; showToast(value.question ? '확인할 내용이 있어요. 답변을 골라 주세요.' : '사진 판단이 끝났어요. 결과를 확인해 주세요.'); }
      } catch (err) {
        rp.unsure = !httpStatus || httpStatus >= 500 || (httpStatus === 409 && err.code !== 'TEST_MODE_CHANGED'); // 연결 끊김·서버 오류: 서버가 이미 접수했을 수 있음
        rp.error = netMessage(err) || '접수 결과를 확인하지 못했습니다. 사진은 유지했어요.'; notifySound();
      }
      finally { // 응답이 오면 새 내용으로 포커스를 옮겨 화면에 보이고 읽히게 함(오류는 role=alert가 알림)
        rp.busy = false; closeModal(); renderActiveScreen();
        if (ok && state.screen === 'report') { const result = document.getElementById(rp.result ? 'reportResultTitle' : 'reportReply'); result?.focus({ preventScroll: true }); result?.scrollIntoView({ behavior: motion(), block: 'start' }); }
      }
    }
    function saveSubmitted(value) {
      cancelMyTracking(); state.myPage = 1;
      const report = value.report;
      let next = rememberMyReport(state.receipts, report), kept = true;
      try { next = rememberMyReport(readMyReports(localStorage.getItem(MY_KEY)), report); localStorage.setItem(MY_KEY, JSON.stringify(next)); } catch { kept = false; }
      state.receipts = next; state.unavailable = state.unavailable.filter((id) => id !== report.id);
      state.updates = [{ caseId: report.id, status: 'unassigned', department: '', message: '관리자 접수함에 접수됐습니다. 담당자 확인을 기다리고 있어요.', updatedAt: report.createdAt }, ...state.updates.filter((u) => u.caseId !== report.id)];
      Object.assign(state.report, { result: value, reply: null, base: null, strokes: [], brushOn: false, requestId: null, requestToken: null, sentPhoto: null, point: null });
      state.selectedMyId = report.id;
      showToast(kept ? '관리자 접수함에 접수됐어요. 내 민원에서 처리 현황을 볼 수 있어요.' : `접수는 완료됐지만 브라우저 보관이 차단됐어요. 접수 번호를 따로 보관해 주세요: ${report.submission?.reference}`);
    }
    function renderReportResult(container) {
      const rp = state.report, value = rp.result, rec = value.report, t = topicOf(value.analysis?.suggestedTopic || rec.topic);
      setHtml(container, `
        <div class="max-w-[780px] mx-auto space-y-5">
          ${rec.topic === 'safety' ? `
            <div class="rounded-2xl bg-[#DC2626] text-white p-5 shadow-card flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div><div class="text-[11.5px] font-bold text-white/85">긴급 안전 안내</div>
                <div class="mt-0.5 text-[15px] font-extrabold">침수·결빙·붕괴 위험이 있으면 먼저 안전한 곳으로 대피한 뒤 119에 신고하세요.</div></div>
              <a href="tel:119" class="no-select shrink-0 h-9 px-3.5 rounded-xl bg-white text-[#DC2626] text-[12.5px] font-extrabold inline-flex items-center">119 전화</a>
            </div>` : ''}
          <div class="bg-white border border-[#E5EAF2] rounded-2xl p-6 shadow-card space-y-5">
            <div class="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#F1F5F9]">
              <div class="flex items-center gap-3.5">
                <div class="w-11 h-11 rounded-full bg-[#ECFDF5] text-[#16A34A] flex items-center justify-center shrink-0"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg></div>
                <div><h2 id="reportResultTitle" tabindex="-1" class="text-[18px] font-extrabold text-[#0F172A] outline-none scroll-mt-28">K-ROAD 관리자 접수함에 접수됐어요</h2>
                  <div class="text-[13px] text-[#64748B] mt-0.5">접수번호 <span class="font-mono font-bold text-[#1E40AF]">${esc(rec.submission?.reference)}</span> · ${rec.submission?.confirmation === 'multiple_choice' ? '객관식 확인 후 접수' : '사진 AI 자동 접수'}</div></div>
              </div>
              <span class="px-2.5 py-1 rounded-lg text-[12px] font-bold" style="background:${t.bg}; color:${t.color};">AI 분류 · ${t.label} · ${esc(issueLabel(value.analysis?.issueType || rec.issueType))}</span>
            </div>
            <div class="space-y-2">
              <div class="text-[16px] font-extrabold text-[#0F172A]">${esc(rec.title)}</div>
              <p class="text-[13px] text-[#475569] leading-relaxed">${esc(rec.summary)}</p>
              ${value.analysis?.observations?.length ? `<ul class="list-disc pl-5 text-[12.5px] text-[#334155] space-y-0.5">${value.analysis.observations.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}
              <div class="pt-2 border-t border-[#F1F5F9] text-[12.5px] text-[#475569]">현장 위치: ${hasLoc(rec) ? `${rec.lat.toFixed(5)}, ${rec.lng.toFixed(5)} (내 지도에만 표시)` : '위치 확인 필요 · 내 민원에서 위치를 등록할 수 있어요'}</div>
              ${sourcesBlock(value)}
            </div>
            <div class="p-4 rounded-xl bg-[#F8FAFC] border border-[#E5EAF2] text-[12.5px] text-[#475569] leading-relaxed">
              <strong class="text-[#0F172A]">AI 참고용 사전 분류예요.</strong> 분야·유형과 요약은 사진만 보고 AI가 먼저 정리한 것이고, 법적 판단이 아니에요. 최종 분류와 처리는 담당 관리자가 확인해요. 분류가 다르면 내 민원에서 의견을 남길 수 있어요.
            </div>
            <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button type="button" data-fk="new" onclick="resetForNewReport()" class="no-select h-10 px-4 rounded-xl border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[13px] font-bold text-[#475569]">새 사진 제보하기</button>
              <div class="flex flex-wrap gap-2">
                ${hasLoc(rec) ? `<button type="button" data-fk="mymap" onclick="jumpToMap('mine','${rec.id}')" class="no-select h-10 px-4 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE8FF] text-[#1E40AF] text-[13px] font-bold">내 지도에서 보기</button>` : ''}
                <button type="button" data-fk="my" onclick="openMy('${rec.id}')" class="no-select h-10 px-5 rounded-xl bg-[#1E40AF] hover:bg-[#315DE5] text-white text-[13px] font-bold">내 민원에서 확인하기</button>
              </div>
            </div>
          </div>
        </div>`);
    }
    function resetForNewReport() { const { consent, topic } = state.report; state.report = freshReport(); Object.assign(state.report, { consent, topic }); renderReport(); }
    function copyOutOfScopeText() {
      const rp = state.report, obs = rp.reply?.analysis?.observations || [];
      const text = ['[현장 신고 참고]', ...obs.map((o) => `- ${o}`), `위치: ${hasLoc(rp.point) ? `${rp.point.lat.toFixed(5)}, ${rp.point.lng.toFixed(5)}` : '현장 위치를 적어 주세요'}`, '(사진은 직접 첨부해 주세요 · K-ROAD 우왓 AI가 정리한 참고 문구)'].join('\n');
      copyToClipboard(text, (ok) => showToast(ok ? '안전신문고 제출용 문구를 복사했어요.' : '복사하지 못했어요. 문구를 직접 선택해 복사해 주세요.'));
    }

    /* ---------------- 접수증 옮기기: 일회용 코드(10분, 한 번만). 토큰은 POST 본문으로만 오가고 화면에는 코드만 보임 ---------------- */
    const modalHead = (title) => `<div class="flex items-center justify-between mb-3"><h3 class="text-[16px] font-extrabold text-[#0F172A]">${title}</h3><button type="button" onclick="closeModal()" class="text-[#94A3B8] hover:text-[#0F172A]" aria-label="닫기"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" d="M6 18L18 6M6 6l12 12"/></svg></button></div>`;
    const plainError = (err) => (err instanceof TypeError ? '연결을 확인한 뒤 다시 시도해 주세요.' : err.message);
    async function openTransfer() {
      const receipts = state.receipts.filter((r) => r.receiptToken).map((r) => ({ id: r.id, receiptToken: r.receiptToken }));
      if (!receipts.length) return showToast('옮길 접수증이 없어요. 사진 제보를 접수하면 생겨요.');
      openModal(`${modalHead('다른 기기로 옮기기')}<p class="text-[13px] text-[#64748B]">코드를 만들고 있어요…</p>`);
      try {
        const v = await getJson('/api/v1/receipts/transfer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ receipts }) });
        openModal(`${modalHead('다른 기기로 옮기기')}
          <p class="text-[13px] text-[#64748B] leading-relaxed mb-3">다른 기기(앱 또는 웹)의 내 민원에서 <strong>코드 불러오기</strong>를 누르고 아래 코드를 입력하세요. 접수증 ${v.count}건이 옮겨져요.</p>
          <div class="text-center py-4 rounded-xl bg-[#EEF4FF] font-mono text-[26px] font-extrabold tracking-[0.12em] text-[#1E40AF] select-all">${esc(v.code)}</div>
          <p class="mt-3 text-[12px] text-[#64748B]">${fmtDateTime(v.expiresAt)}까지 10분 동안, 한 번만 쓸 수 있어요. 코드를 다른 사람에게 보여 주지 마세요.</p>
          <button type="button" onclick="closeModal()" class="no-select mt-4 w-full h-10 rounded-xl bg-[#1E40AF] hover:bg-[#315DE5] text-white text-[13px] font-bold">닫기</button>`);
      } catch (err) { closeModal(); showToast(plainError(err)); }
    }
    function openRedeem() {
      openModal(`${modalHead('코드 불러오기')}
        <p class="text-[13px] text-[#64748B] leading-relaxed mb-4">다른 기기의 내 민원에서 <strong>다른 기기로 옮기기</strong>로 만든 코드 10자리를 입력하면 내 민원 목록에 합쳐져요.</p>
        <div class="space-y-3">
          <input id="syncCodeField" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" maxlength="14" placeholder="예: KR7Q-M4XP-2D" aria-label="옮기기 코드" class="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] focus:border-[#315DE5] focus:outline-none font-mono text-[14px] uppercase" onkeydown="if (event.key === 'Enter') redeemCode()" />
          <p id="syncCodeError" role="alert" class="hidden text-[12px] font-semibold text-[#B91C1C]"></p>
          <div class="flex gap-2 pt-1">
            <button type="button" onclick="closeModal()" class="no-select flex-1 h-10 rounded-xl border border-[#CBD5E1] text-[13px] font-bold text-[#475569]">취소</button>
            <button id="syncCodeBtn" type="button" onclick="redeemCode()" class="no-select flex-1 h-10 rounded-xl bg-[#1E40AF] hover:bg-[#315DE5] text-white text-[13px] font-bold disabled:opacity-45">불러오기</button>
          </div>
        </div>`);
      document.getElementById('syncCodeField').focus();
    }
    async function redeemCode() {
      const field = document.getElementById('syncCodeField'), btn = document.getElementById('syncCodeBtn'), errEl = document.getElementById('syncCodeError');
      const code = field.value.trim();
      if (!code) return field.focus();
      btn.disabled = true;
      try {
        const v = await getJson('/api/v1/receipts/redeem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
        let list = state.receipts;
        for (const r of v.reports || []) list = rememberMyReport(list, r);
        const kept = storeReceipts(list);
        cancelMyTracking(); state.myPage = 1;
        closeModal();
        showToast(kept ? `접수증 ${(v.reports || []).length}건을 불러왔어요.` : '불러왔지만 이 브라우저에 보관하지 못했어요.');
        renderActiveScreen(); refreshAll();
      } catch (err) { errEl.textContent = plainError(err); errEl.classList.remove('hidden'); btn.disabled = false; }
    }
    async function sendCorrection(id) {
      const receipt = state.receipts.find((r) => r.id === id), topic = document.getElementById('corrTopic').value || null, note = document.getElementById('corrNote').value.trim();
      if (!receipt?.receiptToken) return showToast('이 브라우저의 접수증을 찾지 못했어요.');
      if (!topic && note.length < 2) return showToast('맞는 분야를 고르거나 의견을 적어 주세요.');
      try {
        const v = await getJson(`/api/v1/reports/${encodeURIComponent(id)}/correction`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ receiptToken: receipt.receiptToken, topic, note }) });
        storeReceipts(rememberMyReport(state.receipts, { ...receipt, reporterCorrection: v.report.reporterCorrection }));
        showToast('의견을 담당 관리자에게 전달했어요.'); renderMy();
      } catch (err) { showToast(plainError(err)); }
    }

    /* ---------------- SCREEN 3: 실시간 현장 지도 (Leaflet + /api/v1/tiles) ---------------- */
    let lmap = null, markerLayer = null, mapTileError = '';
    const LEAFLET_PREFIX = '<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>';
    const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>', MAP_FAIL = '지도를 불러오지 못했습니다. 연결을 확인해 주세요.';
    // 'load'는 실패한 타일 뒤에도 오므로(Leaflet 1.9.4) 성공한 'tileload'에서만 오류를 지움
    const baseTiles = (onFail, onOk) => L.tileLayer('/api/v1/tiles/{z}/{x}/{y}.png', { maxZoom: 19, attribution: OSM_ATTR }).on('tileerror', onFail).on('tileload', onOk);
    function pinIcon(color, glyph, active, pulse = false) {
      return L.divIcon({ className: '', iconSize: [40, 40], iconAnchor: [20, 20], html: `
        <div class="relative w-10 h-10" aria-hidden="true">
          ${pulse ? '<span class="danger-pulse absolute left-1/2 top-1/2 w-20 h-20 rounded-full bg-[#DC2626]/20 border border-[#DC2626]/40 pointer-events-none"></span>' : ''}
          <span class="pin-node ${active ? 'is-active' : ''} absolute left-1/2 top-1/2 w-9 h-9 rounded-full border-[3px] border-white shadow-lift text-white text-[13px] font-extrabold flex items-center justify-center" style="background:${color}; transform:translate(-50%,-50%)">${glyph}</span>
        </div>` });
    }
    function ensureMap() {
      if (lmap) return true;
      if (!window.L) return false; // Leaflet을 못 받아도 목록·상세는 그대로 보여 줌
      lmap = L.map('leafletMap', { zoomControl: false }).setView(regionCenter(), 14);
      lmap.attributionControl.setPrefix(LEAFLET_PREFIX);
      baseTiles(() => { if (!mapTileError) { mapTileError = MAP_FAIL; renderMapNotice(); } }, () => { if (mapTileError) { mapTileError = ''; renderMapNotice(); } }).addTo(lmap);
      markerLayer = L.layerGroup().addTo(lmap);
      // 오른쪽 클릭·길게 누르기: 그 지점으로 새 사진 제보 시작(report-map.tsx:81)
      lmap.on('contextmenu', (e) => {
        const p = { lat: e.latlng.lat, lng: e.latlng.lng }, rp = state.report;
        if (rp.busy || rp.locBusy || rp.preparing) return;
        if (!hasLoc(p)) { showToast('국내 현장 위치만 고를 수 있어요.'); return; }
        if (rp.result) resetForNewReport();
        state.report.point = { ...p, locationSource: 'map', locationAccuracyM: null, locationCapturedAt: null }; // 초기화로 객체가 바뀌므로 state.report에 씀
        navigate('report');
        showToast('이 위치를 제보 현장으로 정했어요. 현장 사진을 올려 주세요.');
      });
      return true;
    }
    function mapItems() {
      const m = state.map, q = ko(m.query).trim(), items = [];
      if (m.show.public) mappedPublic(m.topic, state.region, m.query).forEach((c) => items.push({ kind: 'public', id: c.id, topic: c.topic, title: c.title, lat: c.location.lat, lng: c.location.lng, data: c }));
      if (m.show.community) state.reports.filter((r) => hasLoc(r) && (m.topic === 'all' || (r.topic ?? 'road') === m.topic) && (!q || ko(`${r.title} ${r.summary}`).includes(q)))
        .forEach((r) => items.push({ kind: 'report', id: r.id, topic: r.topic ?? 'road', title: r.title, lat: r.lat, lng: r.lng, data: r }));
      if (m.show.mine) myPins(m.topic).filter((r) => !q || ko(`${r.title} ${r.summary}`).includes(q))
        .forEach((r) => items.push({ kind: 'mine', id: r.id, topic: r.topic, title: r.title, lat: r.lat, lng: r.lng, data: r }));
      return items;
    }
    // 제목의 장소를 찾지 못한 공개 민원: 지도 핀은 없이 목록·상세로만 보여 줌(public-complaints.tsx '위치 확인 전')
    function unlocatedPublic() {
      const m = state.map; if (!m.show.public) return [];
      const pinned = new Set(mappedPublic(m.topic, state.region, m.query).map((c) => c.id));
      return filterPublic(m.topic, state.region, m.query).filter((r) => !pinned.has(r.id)).map((r) => ({ kind: 'public', id: r.id, topic: r.topic, title: r.title, data: r }));
    }
    const KIND_LABEL = { public: '공개 민원', report: '우왓 현장 기록', mine: '내 제보' };
    function itemColor(it) { return it.kind === 'public' ? '#315DE5' : it.kind === 'mine' ? '#0F172A' : (RISK[it.data.category]?.color || '#FF5A26'); }
    function onMapSearch(val) { state.map.query = val; state.map.selected = null; state.map.focusPending = true; document.getElementById('mapSearchClear').classList.toggle('hidden', !val); renderMap(); }
    function clearMapSearch() { document.getElementById('mapSearchInput').value = ''; onMapSearch(''); }
    function setMapFilter(topic) { state.map.topic = topic; state.map.selected = null; state.map.focusPending = 'own'; renderMap(); }
    function toggleLayerPopover(force) { state.map.layerOpen = typeof force === 'boolean' ? force : !state.map.layerOpen; renderMap(); }
    function toggleSource(key) {
      state.map.show[key] = !state.map.show[key]; state.map.selected = null; renderMap();
      if (key === 'mine' && state.map.show.mine && lmap) { const p = myPins(state.map.topic)[0]; if (p) lmap.setView([p.lat, p.lng], 16); }
    }
    function closeDetailDrawer() { state.map.selected = null; renderMap(); }
    function selectMapTarget(kind, id) {
      state.map.selected = { kind, id }; renderMap();
      const it = mapItems().find((x) => x.kind === kind && x.id === id);
      if (it && lmap) {
        lmap.setView([it.lat, it.lng], kind === 'public' ? Math.max(lmap.getZoom(), 15) : lmap.getZoom(), { animate: false });
        const m = lmap.getContainer().getBoundingClientRect(), d = document.getElementById('mapDetailDrawer').getBoundingClientRect();
        const hidden = d.height ? Math.max(0, m.bottom - d.top) : 0; // 아래쪽 상세 창이 가린 높이(휴대폰)
        if (hidden && hidden < m.height) lmap.panBy([0, hidden / 2], { animate: false });
      }
      if (matchMedia('(max-width: 1023px)').matches) document.getElementById('mapDetailDrawer').scrollIntoView({ behavior: motion(), block: 'nearest' });
    }
    function zoomMap(delta) { if (lmap) delta > 0 ? lmap.zoomIn() : lmap.zoomOut(); }
    function recenterMap() { if (!lmap) return; state.region === 'all' ? focusItems(mapItems()) : lmap.setView(regionCenter(), 14); }
    // 보이는 자료에 맞춰 지도를 옮김. 공개 민원은 지역으로 걸러져 있어 그것만 맞추면 도시 안에 머묾(complaint-map.ts neighborhoodView)
    // animate: false: 뒤이은 setView(jumpToMap)나 빠른 검색 입력이 진행 중인 확대 애니메이션에 묻히지 않게
    function focusItems(items) {
      if (!lmap) return;
      const pub = items.filter((i) => i.kind === 'public'), pts = pub.length ? pub : items;
      if (pts.length) lmap.fitBounds(pts.map((i) => [i.lat, i.lng]), { padding: [48, 48], maxZoom: 15, animate: false });
      else lmap.setView(regionCenter(), 14, { animate: false });
    }
    // 내 위치 추적(report-map.tsx:147-185). 점·정확도 원은 lmap에 바로 올려 renderMap의 clearLayers에도 남김
    let gps = { watch: null, fix: null, pending: false, dot: null, ring: null, centered: false, error: '' };
    // 추적을 멈추면 마지막 위치도 버림: 멈춘 뒤의 옛 위치를 '내 위치'로 쓰지 않게
    function stopGps() {
      if (gps.watch !== null) navigator.geolocation.clearWatch(gps.watch);
      gps.dot?.remove(); gps.ring?.remove();
      Object.assign(gps, { watch: null, pending: false, fix: null, dot: null, ring: null, centered: false });
    }
    function toggleGpsTracking() {
      const b = locationPreflight();
      if (b) { gps.error = b; return renderMapNotice(); }
      if (gps.watch !== null) { stopGps(); showToast('위치 추적을 종료했습니다.'); return renderMapNotice(); }
      gps.error = ''; gps.pending = true;
      try {
        const id = navigator.geolocation.watchPosition(onGpsFix, onGpsFail, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
        if (gps.error) navigator.geolocation.clearWatch(id); else gps.watch = id; // 오류 콜백이 반환 전에 불렸으면 추적 안 함
      } catch { gps.pending = false; gps.error = '브라우저가 위치 요청을 막았습니다. HTTPS 주소를 Chrome 또는 Safari에서 직접 열어 주세요.'; }
      renderMapNotice();
    }
    function onGpsFix({ coords }) {
      gps.pending = false; gps.fix = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy };
      if (!lmap) return renderMapNotice(); // 지도 없이도 연결 중 안내는 끝냄
      const ll = [gps.fix.lat, gps.fix.lng];
      if (gps.dot) gps.dot.setLatLng(ll);
      else gps.dot = L.marker(ll, { icon: L.divIcon({ className: '', iconSize: [22, 22], iconAnchor: [11, 11], html: '<span aria-hidden="true" class="block w-[22px] h-[22px] rounded-full bg-[#315DE5] border-4 border-white shadow-[0_0_0_6px_rgba(49,93,229,0.2)]"></span>' }), title: '내 위치', zIndexOffset: 2000 }).addTo(lmap);
      if (gps.ring) gps.ring.setLatLng(ll).setRadius(gps.fix.accuracy);
      else gps.ring = L.circle(ll, { radius: gps.fix.accuracy, color: '#315DE5', weight: 1, fillOpacity: 0.08, interactive: false }).addTo(lmap);
      if (!gps.centered) { lmap.setView(ll, 13); gps.centered = true; }
      renderMapNotice();
    }
    function onGpsFail(e) {
      stopGps(); gps.error = locationErrorMessage(e); renderMapNotice();
    }
    function goToMyLocation() { if (gps.fix && lmap) lmap.setView([gps.fix.lat, gps.fix.lng], 14); else if (gps.watch === null) toggleGpsTracking(); }
    function renderMap() {
      const ready = ensureMap();
      const m = state.map, items = mapItems(), extra = unlocatedPublic(), all = items.concat(extra);
      document.getElementById('mapDistrictSelect').value = state.region;
      document.getElementById('layerPopover').classList.toggle('hidden', !m.layerOpen);
      const keep = m.show; m.show = { public: true, community: true, mine: true }; // 꺼 둔 자료도 몇 건인지 보이게
      const byKind = mapItems().reduce((a, i) => ((a[i.kind] = (a[i.kind] || 0) + 1), a), {});
      m.show = keep;
      setHtml(document.getElementById('layerToggleList'), Object.entries(KIND_LABEL).map(([key, label]) => {
        const k = key === 'report' ? 'community' : key, on = m.show[k], color = key === 'public' ? '#315DE5' : key === 'mine' ? '#0F172A' : '#FF5A26';
        return `
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2"><span class="w-5 h-5 rounded-full text-white text-[10.5px] font-extrabold flex items-center justify-center" style="background:${color};">${key === 'mine' ? '내' : '!'}</span><span class="text-[12.5px] font-semibold text-[#1E293B]">${label}</span><span class="tabular text-[11px] font-bold text-[#64748B]">${byKind[key] || 0}</span></div>
            <button type="button" data-fk="layer-${k}" role="switch" aria-checked="${on}" onclick="toggleSource('${k}')" aria-label="${label} 표시" class="no-select w-9 h-5 rounded-full p-0.5 flex items-center transition-colors ${on ? 'bg-[#315DE5] justify-end' : 'bg-[#CBD5E1] justify-start'}"><span class="w-4 h-4 rounded-full bg-white shadow-sm block"></span></button>
          </div>`;
      }).join(''));
      const countAll = (topic) => { const keep = m.topic; m.topic = topic; const n = mapItems().length; m.topic = keep; return n; };
      document.getElementById('mapResultBadge').textContent = `${items.length}곳${extra.length ? ` · 목록 ${all.length}건` : ''}`;
      setHtml(document.getElementById('mapFilterPills'), [['all', '전체'], ['road', '도로'], ['living', '생활불편'], ['safety', '안전재난']].map(([id, label]) => {
        const on = m.topic === id;
        return `<button type="button" data-fk="pill-${id}" aria-pressed="${on}" onclick="setMapFilter('${id}')" class="no-select px-2.5 py-1 rounded-full text-[11.5px] font-bold border transition-colors ${on ? 'bg-[#1E40AF] text-white border-[#1E40AF]' : 'bg-white text-[#64748B] border-[#E5EAF2] hover:border-[#CBD5E1]'}">${label} ${countAll(id)}</button>`;
      }).join(''));
      const danger = items.filter((i) => i.kind === 'report' && i.data.category === 'danger').length;
      document.getElementById('mapRiskStrip').innerHTML = `
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#FF5A26" stroke-width="2" class="shrink-0"><path stroke-linecap="round" stroke-linejoin="round" d="M12 4L20.5 19H3.5L12 4zM12 10v3.5m0 3h.01"/></svg>
        <span>${state.loadError ? esc(state.loadError) : `위험지역 ${danger}곳 · 느낌표 핀을 누르면 내용을 볼 수 있어요. 공개 민원은 관련 장소 기준이며 실제 사고·현재 위험을 뜻하지 않아요. 내 제보 핀은 내 지도에만 보여요.`}</span>`;
      if (m.selected && !all.some((i) => i.kind === m.selected.kind && i.id === m.selected.id)) m.selected = null;

      const row = (it) => {
        const t = topicOf(it.topic), d = it.data, on = m.selected?.kind === it.kind && m.selected.id === it.id;
        const u = it.kind !== 'mine' && state.updates.find((x) => x.caseId === it.id); // 내 제보는 아래 줄에 진행 상태가 이미 있음
        const sub = it.kind === 'public' ? `${d.location ? d.location.label : d.region} · ${d.postedAt} · 원문 ${d.sourceStatus}` : it.kind === 'report' ? `${RISK[d.category]?.label || ''} · ${fmtDate(d.createdAt)}` : progressOf(it.id).label;
        return `
            <button type="button" data-fk="map-${it.kind}-${esc(it.id)}" onclick="selectMapTarget('${it.kind}','${esc(it.id)}')" class="no-select w-full text-left p-3.5 rounded-xl border transition-all space-y-1.5 ${on ? 'bg-[#F8FAFF] border-[#315DE5] ring-2 ring-[#315DE5]/12' : 'bg-white border-[#E5EAF2] hover:border-[#CBD5E1]'}">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="px-2 py-0.5 rounded-md text-[10.5px] font-bold ${it.kind === 'mine' ? 'bg-[#0F172A] text-white' : 'bg-[#EEF4FF] text-[#1E40AF]'}">${KIND_LABEL[it.kind]}</span>
                <span class="px-2 py-0.5 rounded-md text-[10.5px] font-bold" style="background:${t.bg}; color:${t.color};">${t.short}</span>
                ${it.kind === 'public' && !d.location ? '<span class="px-2 py-0.5 rounded-md bg-[#F1F5F9] text-[#475569] text-[10.5px] font-bold">위치 확인 전</span>' : ''}
                ${u ? `<span class="px-2 py-0.5 rounded-md bg-[#EEF4FF] text-[#1E40AF] text-[10.5px] font-bold">K-ROAD 관리 · ${STATUS[u.status] || '확인 중'}</span>` : ''}
              </div>
              <div class="text-[13.5px] font-extrabold text-[#0F172A] leading-snug">${esc(it.title)}</div>
              <div class="text-[11.5px] text-[#64748B]">${esc(sub)}</div>
            </button>`;
      };
      setHtml(document.getElementById('mapSidebarList'), all.length === 0
        ? `<div class="p-6 text-center text-[13px] text-[#64748B]">${state.loaded ? '조건에 맞는 현장 자료가 없어요.' : '현장 자료를 불러오는 중이에요…'}</div>`
        : items.map(row).join('')
          + (extra.length ? `<div class="pt-3 pb-1 text-[11.5px] font-bold text-[#64748B]">위치 확인 전 공개 민원 ${extra.length}건 · 제목의 장소를 확인하지 못해 지도에 표시하지 않아요</div>` + extra.map(row).join('') : '')
          + (all.some((i) => i.kind === 'public') ? '<p class="px-1 pt-2 text-[11.5px] text-[#64748B]">공개 목록의 수집 당시 상태입니다. ‘답변완료’는 현장 문제의 해결을 뜻하지 않아요.</p>' : ''));

      if (ready) {
        markerLayer.clearLayers();
        items.forEach((it) => {
          const on = m.selected?.kind === it.kind && m.selected.id === it.id, d = it.data;
          const name = `${it.kind === 'report' ? (RISK[d.category]?.label || KIND_LABEL.report) : KIND_LABEL[it.kind]} · ${it.title}`; // 핀 글자는 숨기고 이 제목이 이름이 됨
          // 지점 제보로 본 대략의 주의 범위(190m)일 뿐, 실측한 통제 구역이 아님
          if (it.kind === 'report' && d.category === 'danger') L.circle([it.lat, it.lng], { radius: 190, color: '#DC2626', weight: 2, dashArray: '8 7', fillColor: '#DC2626', fillOpacity: 0.12, interactive: false }).addTo(markerLayer);
          if (it.kind === 'mine' && d.locationSource === 'gps' && d.locationAccuracyM) L.circle([it.lat, it.lng], { radius: d.locationAccuracyM, color: '#0F172A', weight: 1, fillOpacity: 0.06, interactive: false }).addTo(markerLayer);
          const mk = L.marker([it.lat, it.lng], { icon: pinIcon(itemColor(it), it.kind === 'mine' ? '내' : '!', on, it.kind === 'report' && d.category === 'danger'), title: name, keyboard: true, zIndexOffset: on ? 1000 : it.kind === 'mine' ? 500 : 0 })
            .on('click', () => selectMapTarget(it.kind, it.id)).addTo(markerLayer);
          if (it.kind !== 'report') mk.bindTooltip(Object.assign(document.createElement('span'), { textContent: it.kind === 'public' ? d.location.label : it.title }), { direction: 'top', offset: [0, -18] }); // 글자만 넣음(HTML 아님)
        });
      } else document.getElementById('leafletMap').innerHTML = `<div class="h-full flex items-center justify-center p-6 text-center text-[13px] font-semibold text-[#64748B]">${MAP_FAIL}</div>`;
      renderMapDrawer(all);
      renderMapNotice();
      // 보기 전환(처음 열기·지역·분야·검색) 때만 옮김. 새로고침 같은 배경 그리기에서는 지도를 그대로 둠
      if (m.focusPending && lmap && state.screen === 'map') {
        const own = m.focusPending === 'own' && m.show.mine && !m.selected && !m.query ? myPins(m.topic)[0] : null;
        m.focusPending = false; lmap.invalidateSize(); // 숨어 있던 동안의 옛 크기로 맞추지 않게
        own ? lmap.setView([own.lat, own.lng], 15, { animate: false }) : focusItems(items);
      }
    }
    function renderMapNotice() {
      const el = document.getElementById('mapNotice'), chip = document.getElementById('mapGpsChip'), bad = mapTileError || gps.error, on = gps.watch !== null;
      // 알림 영역(role=status)에는 오류·연결 중만. 바뀌는 정확도는 읽어 주지 않는 칩에(report-map.tsx:185-186)
      const box = (text, red) => text ? `<div class="px-3 py-2 rounded-xl bg-white border ${red ? 'border-[#FECACA] text-[#B91C1C]' : 'border-[#E5EAF2] text-[#1E293B]'} shadow-card text-[12px] font-semibold leading-relaxed space-y-2"><p>${esc(text)}</p>${red && !mapTileError && gps.error ? gpsHintHtml() : ''}</div>` : '';
      if (el) setHtml(el, box(bad || (gps.pending ? 'GPS 연결 중 · 권한 요청을 확인해 주세요' : ''), !!bad), true);
      if (chip) setHtml(chip, box(!bad && !gps.pending && gps.fix ? `내 위치 · 정확도 ±${Math.round(gps.fix.accuracy)}m` : '', false), true);
      const b = document.getElementById('gpsTrackBtn');
      if (!b) return;
      b.title = gps.pending ? 'GPS 연결 중' : on ? '위치 추적 끄기' : '내 위치 추적'; // 이름은 '내 위치 추적'으로 두고 상태는 aria-pressed로
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('text-[#315DE5]', on); b.classList.toggle('text-[#1E293B]', !on);
    }
    // 앱 안 브라우저에서 GPS가 막히면 주소를 복사해 Chrome·Safari로 열도록(gps-access-hint.tsx)
    const gpsHintHtml = () => `<div class="flex items-end gap-2"><label class="flex-1 min-w-0 text-[11px] font-bold text-[#475569]">현재 주소<input readonly value="${esc(location.href)}" onfocus="this.select()" class="block w-full mt-0.5 px-2 py-1 rounded-md border border-[#CBD5E1] bg-white text-[11px] font-normal text-[#0F172A]"></label><button type="button" onclick="copyPageAddress(this)" class="no-select shrink-0 h-7 px-2.5 rounded-md bg-[#1E40AF] text-white text-[11px] font-bold">주소 복사</button></div>`;
    function copyPageAddress(btn) {
      const done = (ok) => { btn.textContent = ok ? '복사됨' : '복사 실패'; };
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(location.href).then(() => done(true), () => copyToClipboard(location.href, done));
      else copyToClipboard(location.href, done);
    }
    function renderMapDrawer(items) {
      const dr = document.getElementById('mapDetailDrawer'), ct = document.getElementById('mapDetailContent'), sel = state.map.selected;
      const it = sel && items.find((i) => i.kind === sel.kind && i.id === sel.id);
      dr.classList.toggle('hidden', !it);
      if (!it) return;
      const t = topicOf(it.topic), d = it.data, title = { public: '공개 민원 상세', report: '우왓 현장 기록 상세', mine: '내 제보 상세' }[it.kind];
      document.getElementById('mapDetailTitle').textContent = title; dr.setAttribute('aria-label', title);
      const badges = `<div class="flex flex-wrap items-center gap-1.5 mb-2"><span class="px-2 py-0.5 rounded-md text-[11px] font-bold ${it.kind === 'mine' ? 'bg-[#0F172A] text-white' : 'bg-[#EEF4FF] text-[#1E40AF]'}">${it.kind === 'public' && d.location ? '공개 민원 · 관련 장소' : KIND_LABEL[it.kind]}</span><span class="px-2 py-0.5 rounded-md text-[11px] font-bold" style="background:${t.bg}; color:${t.color};">${t.short}</span>${it.kind === 'report' && RISK[d.category] ? `<span class="px-2 py-0.5 rounded-md bg-[#FEF2F2] text-[#DC2626] text-[11px] font-bold">${RISK[d.category].label}</span>` : ''}</div>`;
      const mgmt = (u) => u ? `<div class="p-3 rounded-xl bg-[#F3F6FC] border border-[#E2EAF7] text-[12px] text-[#334155] leading-relaxed"><strong class="text-[#1E40AF]">K-ROAD 관리 · ${STATUS[u.status] || '확인 중'}</strong><div class="mt-1 whitespace-pre-wrap">${esc(u.message)}</div><div class="mt-1 text-[#64748B]">${esc(u.department || '담당 부서 미표시')} · ${fmtDate(u.updatedAt)}</div></div>` : '';
      if (it.kind === 'public') {
        setHtml(ct, `
          <div>${badges}<h3 class="text-[16.5px] font-extrabold text-[#0F172A] leading-snug">${esc(d.title)}</h3><p class="mt-1 text-[12px] text-[#64748B]">${esc(d.region)} · ${esc(d.postedAt)} · ${esc(d.sourceName)}</p></div>
          ${d.location ? `<div class="p-3 rounded-xl bg-[#F8FAFC] border border-[#E5EAF2] text-[12px] text-[#475569] leading-relaxed"><strong class="text-[#0F172A]">${esc(d.location.label)}</strong><br>제목에 언급된 ${d.location.precision === 'area' ? '동네의 대표 위치' : '장소'}를 표시했어요. 실제 불편 지점이나 사고 발생 위치를 확정한 표시는 아닙니다.</div>`
            : '<div class="p-3 rounded-xl bg-[#F8FAFC] border border-[#E5EAF2] text-[12px] text-[#475569] leading-relaxed"><strong class="text-[#0F172A]">위치 확인 전</strong><br>제목의 장소를 확인하지 못해 지도에 표시하지 않은 공개 민원이에요.</div>'}
          <div class="text-[12.5px] text-[#334155]">원문 상태 <strong>${esc(d.sourceStatus)}</strong><div class="text-[11.5px] text-[#64748B]">수집 당시 상태예요. 답변완료가 현장 해결을 뜻하지는 않아요.</div></div>
          ${mgmt(state.updates.find((u) => u.caseId === d.id))}
          <div class="pt-2 border-t border-[#F1F5F9] flex flex-col gap-2">
            <a href="${esc(d.sourceUrl)}" target="_blank" rel="noopener noreferrer" class="no-select h-10 rounded-xl bg-[#1E40AF] hover:bg-[#315DE5] text-white text-[12.5px] font-bold inline-flex items-center justify-center">민원 원문 보기<span aria-hidden="true" class="ml-1">↗</span><span class="sr-only"> · 새 창</span></a>
            ${d.location ? `<a href="${esc(d.location.sourceUrl)}" target="_blank" rel="noopener noreferrer" class="text-center text-[11.5px] font-semibold text-[#64748B] hover:underline">위치 출처 · OpenStreetMap<span class="sr-only"> · 새 창</span></a>` : ''}
          </div>`);
      } else if (it.kind === 'report') {
        setHtml(ct, `
          ${d.photoUrl ? `<img src="${esc(d.photoUrl)}" alt="${esc(d.title)} 현장 사진" class="w-full aspect-[16/9] object-cover rounded-xl border border-[#E5EAF2]" loading="lazy">` : `<div class="w-full aspect-[16/9] rounded-xl border border-[#E5EAF2] bg-[#F8FAFC] flex items-center justify-center text-[12px] text-[#94A3B8]">등록된 현장 사진 없음</div>`}
          <div>${badges}<h3 class="text-[16.5px] font-extrabold text-[#0F172A] leading-snug">${esc(d.title)}</h3><p class="mt-1 text-[12px] text-[#64748B]">${fmtDateTime(d.createdAt)}${d.issueType ? ` · ${esc(issueLabel(d.issueType))}` : ''}</p></div>
          ${d.summary ? `<p class="text-[13px] font-semibold text-[#1E293B] leading-relaxed">${esc(d.summary)}</p>` : ''}
          ${d.description ? `<p class="text-[12.5px] text-[#475569] leading-relaxed">${esc(d.description)}</p>` : ''}
          <div class="text-[12px] text-[#64748B]">${d.lat.toFixed(5)}, ${d.lng.toFixed(5)} · ${d.locationSource === 'gps' ? `휴대폰 GPS ±${Math.round(d.locationAccuracyM ?? 0)}m` : '지도 선택 위치'}</div>
          ${mgmt(d.managementProgress)}
          <p class="text-[11.5px] text-[#64748B]">이전 공개 현장 기록이에요. 새 사진 제보는 우왓에서 관리자 접수함으로 바로 전달돼요.</p>`);
      } else {
        const p = progressOf(d.id), lb = state.report.locBusy || state.report.busy;
        setHtml(ct, `
          <div>${badges}<h3 class="text-[16.5px] font-extrabold text-[#0F172A] leading-snug">${esc(d.title)}</h3><p class="mt-1 text-[12px] text-[#64748B]">${fmtDateTime(d.createdAt)} · ${esc(issueLabel(d.issueType))}</p></div>
          ${d.summary ? `<p class="text-[13px] text-[#1E293B] leading-relaxed">${esc(d.summary)}</p>` : ''}
          <div class="p-3 rounded-xl bg-[#F3F6FC] border border-[#E2EAF7] text-[12px] text-[#334155]"><strong class="text-[#1E40AF]">${esc(p.label)}</strong> · ${esc(p.resolution)}<div class="mt-1 whitespace-pre-wrap">${esc(p.message)}</div></div>
          <div class="text-[12px] text-[#64748B]">${d.lat.toFixed(5)}, ${d.lng.toFixed(5)} · ${esc(describePoint(d))}</div>
          <div class="flex flex-wrap gap-2">
            <button type="button" data-fk="drawer-pick" ${lb ? 'disabled' : ''} onclick="pickReceiptLocation('${d.id}')" class="no-select h-9 px-3.5 rounded-xl border border-[#CBD5E1] bg-white text-[12.5px] font-bold text-[#1E293B] disabled:opacity-45">지도에서 현장 수정</button>
            <button type="button" data-fk="drawer-gps" ${lb ? 'disabled' : ''} onclick="useGpsForReceipt('${d.id}')" class="no-select h-9 px-3.5 rounded-xl border border-[#CBD5E1] bg-white text-[12.5px] font-bold text-[#1E293B] disabled:opacity-45">${state.report.locBusy ? '위치 확인 중…' : '현장의 현재 위치 사용'}</button>
          </div>
          <p class="text-[11.5px] text-[#64748B]">내 제보 핀은 이 브라우저의 내 지도에만 표시돼요.</p>
          <button type="button" data-fk="drawer-my" onclick="openMy('${d.id}')" class="no-select w-full h-10 rounded-xl bg-[#1E40AF] hover:bg-[#315DE5] text-white text-[12.5px] font-bold">내 민원에서 처리 현황 보기</button>`);
      }
    }

    /* ---------------- SCREEN 4: 내 민원 추적 ---------------- */
    // 고른 제보의 상세로 포커스를 옮김. 한 줄 배치(휴대폰)에서는 목록 아래 상세까지 스크롤
    function focusMyDetail() {
      const card = document.getElementById('myReportDetailCard');
      if (!matchMedia('(min-width: 1024px)').matches) card.scrollIntoView({ behavior: motion(), block: 'start' });
      card.querySelector('h3')?.focus({ preventScroll: true });
    }
    function selectMy(id) { state.selectedMyId = id; renderMy(); focusMyDetail(); }
    function openMy(id) { if (id) { state.myPage = mobileReport.myReportPageForId(state.receipts, id); state.selectedMyId = id; } navigate('my'); if (id) setTimeout(focusMyDetail, 0); }
    async function useGpsForReceipt(id) {
      if (state.report.busy || state.report.locBusy) return;
      state.report.locBusy = true; renderActiveScreen();
      try { await saveReceiptLocation(id, await currentLocation()); }
      catch (err) { showToast(netMessage(err)); }
      finally { state.report.locBusy = false; renderActiveScreen(); }
    }
    function pickReceiptLocation(id) {
      const r = state.receipts.find((x) => x.id === id);
      openPinModal('내 제보 현장 위치 등록', r, async (p) => { state.report.locBusy = true; renderActiveScreen(); try { await saveReceiptLocation(id, p); } catch (err) { showToast(netMessage(err)); } finally { state.report.locBusy = false; renderActiveScreen(); } });
    }
    async function saveReceiptLocation(id, location) {
      const receipt = state.receipts.find((r) => r.id === id);
      if (!receipt?.receiptToken) throw new Error('이 브라우저의 접수증을 찾지 못했어요.');
      const value = await getJson(`/api/v1/reports/${encodeURIComponent(id)}/location`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ receiptToken: receipt.receiptToken, location }) });
      if (value?.report?.id !== id) throw new Error('현장 위치를 저장하지 못했습니다.');
      const saved = rememberMyReport([], { ...value.report, receiptToken: receipt.receiptToken })[0];
      if (!saved || !hasLoc(saved)) throw new Error('저장한 현장 위치를 확인하지 못했습니다.');
      const kept = storeReceipts(rememberMyReport(state.receipts, saved));
      state.unavailable = state.unavailable.filter((x) => x !== id);
      showToast(kept ? '현장 위치를 저장했어요. 내 지도에 제보 핀이 표시됩니다.' : '위치는 저장됐지만 브라우저 보관이 차단됐어요.');
      jumpToMap('mine', id); // 저장한 핀으로 바로 이동(A의 focusReceipt)
    }
    function renderMy() {
      const page = mobileReport.myReportPage(state.receipts, state.myPage), list = page.receipts, busy = state.report.locBusy || state.report.busy;
      state.myPage = page.page;
      document.getElementById('mySyncCodeValue').textContent = `접수증 ${state.receipts.length}건`;
      const loadError = [state.loadError, state.myLoadError].filter(Boolean).join(' ');
      const le = document.getElementById('myLoadError'); le.textContent = loadError; le.classList.toggle('hidden', !loadError);
      const rb = document.getElementById('myRefreshBtn'); rb.disabled = state.refreshing || state.myRefreshing; rb.textContent = rb.disabled ? '확인 중…' : '상태 새로고침';
      document.getElementById('myListHeading').textContent = `내가 보낸 민원 (${state.receipts.length}건) · 한 페이지에 5건`;
      if (!list.some((r) => r.id === state.selectedMyId)) state.selectedMyId = list[0]?.id ?? null;
      const nodes = ['접수', '검토 중', '담당·처리', '조치 안내'];
      // 처리 단계: 카드에서는 그림(aria-hidden), 상세에서는 현재 단계가 표시된 목록(my-reports.tsx:39)
      const stepsHtml = (p, asList) => {
        const fill = p.tone === 'resolved' ? '#16A34A' : '#315DE5', step = Math.max(p.step, 0), li = asList ? 'li' : 'div';
        return `
              <div class="pt-1"${asList ? '' : ' aria-hidden="true"'}>
                <div class="relative">
                  <div aria-hidden="true" class="absolute left-3 right-3 top-2 h-0.5 bg-[#E5EAF2]"></div>
                  <div aria-hidden="true" class="absolute left-3 top-2 h-0.5" style="width:calc(${p.step < 0 ? 0 : (step / 3) * 100}% - 12px); background:${fill};"></div>
                  <${asList ? 'ol aria-label="처리 단계"' : 'div'} class="relative flex items-center justify-between">
                    ${nodes.map((lbl, idx) => { const done = p.step >= 0 && idx <= step, current = idx === p.step; return `
                    <${li} class="relative z-10 flex flex-col items-center gap-1.5"${asList && current ? ' aria-current="step"' : ''}>
                      <span class="w-4 h-4 rounded-full border-2 ${current ? 'ring-4 ring-[#315DE5]/15' : ''}" style="background:${done ? fill : '#FFFFFF'}; border-color:${done ? fill : '#CBD5E1'};"></span>
                      <span class="text-[11px] ${done ? 'font-bold text-[#0F172A]' : 'font-medium text-[#94A3B8]'}">${lbl}</span>
                    </${li}>`; }).join('')}
                  </${asList ? 'ol' : 'div'}>
                </div>
              </div>`;
      };
      // 같은 내용이면 다시 쓰지 않아 새로고침 뒤에도 열린 <details>와 포커스가 그대로 남음
      setHtml(document.getElementById('myReportsCards'), list.length === 0
        ? `<div class="bg-white border border-[#E5EAF2] rounded-2xl p-8 text-center space-y-3">
             <div class="text-[14.5px] font-extrabold text-[#0F172A]">아직 보낸 제보가 없어요</div>
             <p class="text-[12.5px] text-[#64748B]">사진을 올리면 AI가 내용을 정리해 관리자에게 접수하고, 이곳에 처리 현황이 표시돼요.</p>
             <button type="button" onclick="navigate('report')" class="no-select h-9 px-4 rounded-xl bg-[#1E40AF] text-white text-[12.5px] font-bold">우왓 사진 제보하기</button>
           </div>`
        : list.map((r) => {
          const t = topicOf(r.topic), sel = r.id === state.selectedMyId, p = progressOf(r.id), green = p.tone === 'resolved';
          return `
            <button type="button" data-fk="my-${r.id}" onclick="selectMy('${r.id}')" aria-pressed="${sel}" class="no-select w-full text-left bg-white rounded-2xl p-5 border transition-all space-y-3.5 ${sel ? 'border-[#315DE5] ring-2 ring-[#315DE5]/12 shadow-card' : 'border-[#E5EAF2] hover:border-[#CBD5E1]'}">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-1.5">
                  <span class="px-2 py-0.5 rounded-md text-[11px] font-bold ${green ? 'bg-[#ECFDF5] text-[#16A34A]' : p.tone === 'closed' ? 'bg-[#F1F5F9] text-[#475569]' : 'bg-[#EEF4FF] text-[#1E40AF]'}">${esc(p.label)}</span>
                  <span class="px-2 py-0.5 rounded-md text-[11px] font-bold" style="background:${t.bg}; color:${t.color};">${t.short}</span>
                </div>
                <span class="font-mono text-[11.5px] text-[#64748B]">${esc(r.submission?.reference || '')}</span>
              </div>
              <div>
                <div class="text-[15px] font-extrabold text-[#0F172A]">${esc(r.title)}</div>
                ${r.summary ? `<div class="mt-1 text-[12.5px] text-[#475569] leading-relaxed line-clamp-2">${esc(r.summary)}</div>` : ''}
                <div class="mt-1 text-[12px] text-[#64748B]">${r.submission ? `${esc(issueLabel(r.issueType))} · ${r.submission.confirmation === 'multiple_choice' ? '객관식 확인 후 접수' : '사진 AI 자동 접수'}` : '이전 공개 기록'}</div>
                <div class="mt-1 text-[12px] text-[#64748B]">${fmtDate(r.createdAt)} · ${r.submission && !hasLoc(r) ? '위치 미등록 · 지도 표시 대기' : esc(p.resolution)}</div>
              </div>
              ${stepsHtml(p, false)}
            </button>`;
        }).join('') + (page.totalPages > 1 ? `<nav aria-label="내 제보 페이지" class="flex items-center justify-between gap-2 py-3">
          <button data-fk="my-prev" type="button" ${page.page === 1 ? 'disabled' : ''} onclick="changeMyPage(${page.page - 1})" class="min-h-11 px-4 rounded-xl border border-[#CBD5E1] bg-white text-[13px] font-bold disabled:opacity-40">이전</button>
          <span role="status" class="text-[12.5px] font-semibold text-[#475569]">${page.page} / ${page.totalPages} 페이지 · 총 ${state.receipts.length}건</span>
          <button data-fk="my-next" type="button" ${page.page === page.totalPages ? 'disabled' : ''} onclick="changeMyPage(${page.page + 1})" class="min-h-11 px-4 rounded-xl border border-[#CBD5E1] bg-white text-[13px] font-bold disabled:opacity-40">다음</button>
        </nav>` : ''), true);

      const detail = document.getElementById('myReportDetailCard'), cur = list.find((r) => r.id === state.selectedMyId);
      if (!cur) setHtml(detail, `<div class="py-12 text-center text-[13px] text-[#64748B]">아직 확인할 제보가 없어요.</div>`, true);
      else {
        const t = topicOf(cur.topic), p = progressOf(cur.id), u = p.update;
        const row = (k, v) => `<div class="flex gap-3 py-1.5 border-b border-[#F1F5F9] last:border-0"><dt class="w-20 shrink-0 text-[#64748B]">${k}</dt><dd class="text-[#0F172A] font-semibold">${esc(v)}</dd></div>`;
        setHtml(detail, `
          <div class="space-y-5">
            <div class="pb-5 border-b border-[#F1F5F9] space-y-2">
              <div class="flex items-center gap-1.5"><span class="px-2 py-0.5 rounded-md text-[11px] font-bold ${p.tone === 'resolved' ? 'bg-[#ECFDF5] text-[#16A34A]' : 'bg-[#EEF4FF] text-[#1E40AF]'}">${esc(p.label)}</span><span class="px-2 py-0.5 rounded-md text-[11px] font-bold" style="background:${t.bg}; color:${t.color};">${t.short}</span></div>
              <h3 tabindex="-1" class="text-[18px] font-extrabold text-[#0F172A] outline-none">${esc(cur.title)}</h3>
              <p class="text-[12.5px] text-[#64748B]">등록 ${fmtDateTime(cur.createdAt)}</p>
            </div>
            <div class="p-4 rounded-xl bg-[#F6F8FC] border border-[#E5EAF2]">
              <div class="text-[13.5px] font-extrabold text-[#0F172A]">현재 안내 · ${esc(p.resolution)}</div>
              <p class="mt-1 text-[12.5px] text-[#334155] leading-relaxed whitespace-pre-wrap">${esc(p.message)}</p>
              ${u ? `<p class="mt-1 text-[11.5px] text-[#64748B]">${esc(u.department || '담당 부서 미표시')} · ${fmtDateTime(u.updatedAt)}</p>` : ''}
            </div>
            ${stepsHtml(p, true)}
            <section aria-label="처리 이력" class="space-y-2 text-[12.5px]">
              <h4 class="font-extrabold text-[#0F172A]">처리 이력</h4>
              <ol class="space-y-2 border-l-2 border-[#E5EAF2] pl-3">
                <li><strong>접수 기록</strong><p class="text-[#64748B]">${fmtDateTime(cur.createdAt)}</p></li>
                ${(u?.timeline || []).map(h => `<li><strong>${esc(STATUS[h.status] || '처리 안내')}</strong><p class="whitespace-pre-wrap text-[#334155]">${esc(h.message)}</p><p class="text-[#64748B]">${esc(h.department || '담당 부서 미표시')} · ${fmtDateTime(h.updatedAt)}</p></li>`).join('')}
              </ol>
            </section>
            <dl class="text-[12.5px]">
              ${row('접수처', cur.submission ? 'K-ROAD 관리자 접수함' : '이전 공개 기록')}
              ${row('접수 번호', cur.submission?.reference || cur.id)}
              ${row('분야·유형', `${t.label} · ${issueLabel(cur.issueType)}${cur.submission ? ' (AI 참고 분류)' : ''}`)}
              ${row('접수 방식', cur.submission?.confirmation === 'multiple_choice' ? '사진 AI 판단 + 객관식 답변' : cur.submission ? '사진 AI 자동 판단' : '이전 버전 기록')}
              ${row('현장 위치', hasLoc(cur) ? `${cur.lat.toFixed(5)}, ${cur.lng.toFixed(5)} · ${describePoint(cur)}` : '위치 확인 필요')}
            </dl>
            ${cur.description ? `<p class="text-[12.5px] text-[#475569] leading-relaxed">${esc(cur.description)}</p>` : ''}
            ${cur.assistant?.reason ? `<details class="text-[12.5px]"><summary class="cursor-pointer font-bold text-[#475569]">AI가 이렇게 판단한 이유</summary><p class="mt-1 text-[#334155]">${esc(cur.assistant.reason)}</p></details>` : ''}
            ${cur.assistant?.answers?.length ? `<details class="text-[12.5px]"><summary class="cursor-pointer font-bold text-[#475569]">내가 선택한 답변</summary>${cur.assistant.answers.map((a) => `<p class="mt-1"><strong>${esc(a.question)}</strong><br>${esc(a.answer)}</p>`).join('')}</details>` : ''}
            ${cur.receiptToken ? `
              <div class="p-4 rounded-xl border border-[#E5EAF2] space-y-2.5">
                <div class="text-[13px] font-extrabold text-[#0F172A]">내 지도에 표시할 현장 위치</div>
                <p class="text-[11.5px] text-[#64748B]">현장에 있을 때만 현재 위치를 사용해 주세요. 위치는 본인 지도에만 표시돼요.</p>
                <div class="flex flex-wrap gap-2">
                  ${hasLoc(cur) ? `<button type="button" data-fk="rmap" onclick="jumpToMap('mine','${cur.id}')" class="no-select h-9 px-3.5 rounded-xl bg-[#EEF4FF] text-[#1E40AF] text-[12.5px] font-bold">지도에서 보기</button>` : ''}
                  <button type="button" data-fk="rpick" ${busy ? 'disabled' : ''} onclick="pickReceiptLocation('${cur.id}')" class="no-select h-9 px-3.5 rounded-xl border border-[#CBD5E1] bg-white text-[12.5px] font-bold text-[#1E293B] disabled:opacity-45">지도에서 현장 ${hasLoc(cur) ? '수정' : '등록'}</button>
                  <button type="button" data-fk="rgps" ${busy ? 'disabled' : ''} onclick="useGpsForReceipt('${cur.id}')" class="no-select h-9 px-3.5 rounded-xl border border-[#CBD5E1] bg-white text-[12.5px] font-bold text-[#1E293B] disabled:opacity-45">${state.report.locBusy ? '위치 확인 중…' : '현장의 현재 위치 사용'}</button>
                </div>
              </div>` : ''}
            <div class="pt-3 border-t border-[#F1F5F9]">
              ${cur.receiptToken && cur.submission ? `
                <div class="mb-3 p-4 rounded-xl border border-[#E5EAF2] space-y-2.5">
                  <div class="text-[13px] font-extrabold text-[#0F172A]">AI 분류가 다르다면</div>
                  <p class="text-[11.5px] text-[#64748B]">AI 분류는 참고용 사전 분류예요. 맞는 분야나 짧은 의견을 남기면 담당 관리자에게만 전달돼요.</p>
                  ${cur.reporterCorrection ? `<p class="text-[12px] text-[#1E40AF] font-semibold">보낸 의견 · ${fmtDateTime(cur.reporterCorrection.at)}${cur.reporterCorrection.topic ? ` · 맞는 분야: ${topicOf(cur.reporterCorrection.topic).label}` : ''}${cur.reporterCorrection.note ? ` · ${esc(cur.reporterCorrection.note)}` : ''}</p>` : ''}
                  <div class="flex flex-col sm:flex-row gap-2">
                    <select id="corrTopic" data-fk="ctopic" aria-label="맞는 분야" class="h-10 px-3 rounded-xl border border-[#CBD5E1] bg-white text-[12.5px]"><option value="">분야는 그대로</option>${Object.values(TOPICS).map((x) => `<option value="${x.id}">${x.label}</option>`).join('')}</select>
                    <input id="corrNote" data-fk="cnote" maxlength="200" aria-label="정정 의견" placeholder="예: 도로가 아니라 인도 파손이에요" class="flex-1 min-w-0 h-10 px-3 rounded-xl border border-[#CBD5E1] text-[12.5px]" />
                    <button type="button" data-fk="csend" onclick="sendCorrection('${cur.id}')" class="no-select h-10 px-4 rounded-xl bg-[#1E40AF] hover:bg-[#315DE5] text-white text-[12.5px] font-bold">의견 보내기</button>
                  </div>
                </div>` : ''}
              <p class="text-[11.5px] text-[#64748B]">${cur.submission ? '사진과 AI 작성 내용이 K-ROAD 관리자 접수함에 전달됩니다. 담당자가 검토·배정·조치 결과를 관리하며, 관리 종료만으로 해결 완료를 뜻하지는 않아요.' : '관리 종료만으로 해결 완료를 뜻하지는 않아요.'} 이 브라우저의 접수증으로 조회해요. 기기를 바꾸거나 데이터를 지우기 전에 '다른 기기로 옮기기'로 옮겨 두세요.</p>
            </div>
          </div>`, true);
      }

      const resolved = [...state.updates].filter((u) => u.status === 'resolved').sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 3);
      setHtml(document.getElementById('recentResolvedCases'), resolved.length ? resolved.map((u) => {
        const rec = PUBLIC.records.find((r) => r.id === u.caseId) || state.reports.find((r) => r.id === u.caseId) || state.receipts.find((r) => r.id === u.caseId), t = topicOf(rec?.topic);
        return `
          <article class="hover-card bg-white border border-[#E5EAF2] rounded-2xl p-4 space-y-1.5">
            <div class="flex items-center gap-1.5"><span class="px-2 py-0.5 rounded-md bg-[#ECFDF5] text-[#16A34A] text-[10.5px] font-bold">조치 안내</span><span class="px-2 py-0.5 rounded-md text-[10.5px] font-bold" style="background:${t.bg}; color:${t.color};">${t.short}</span></div>
            <h3 class="text-[14px] font-extrabold text-[#0F172A] leading-snug">${esc(titleOfCase(u.caseId))}</h3>
            <p class="text-[12px] text-[#475569] leading-snug whitespace-pre-wrap">${esc(u.message)}</p>
            <p class="text-[11.5px] text-[#64748B]">${esc(u.department || '담당 부서 미표시')} · ${fmtDate(u.updatedAt)}</p>
          </article>`;
      }).join('') : `<div class="md:col-span-3 bg-white border border-[#E5EAF2] rounded-2xl p-6 text-center text-[13px] text-[#64748B]">${state.loaded ? '아직 공개된 조치 안내가 없어요.' : '불러오는 중이에요…'}</div>`, true);
    }

    /* ---------------- 초기화 ---------------- */
    window.addEventListener('DOMContentLoaded', () => {
      loadReceipts();
      document.getElementById('headerDistrict').value = state.region; // 첫 선택지는 '지역 전체'라 기본 지역을 맞춰 둠
      renderPublicSources();
      renderTestBadge();
      document.querySelector('header .group')?.addEventListener('click', tapLogo);
      let seen = false;
      try { seen = !!sessionStorage.getItem('kroad-uwat-greeting'); } catch { /* 선택 저장 */ }
      if (!seen) { uwatGreeting(true); setTimeout(() => uwatGreeting(false), 9000); }
      navigate(screenFromHash(), false);
      refreshAll();
    });
    window.addEventListener('popstate', () => {
      const ov = document.getElementById('modalOverlay');
      if (!ov.classList.contains('hidden') && ov.dataset.locked !== '1') pinMap ? closePinModal() : closeModal();
      navigate(screenFromHash(), false);
    });
    window.addEventListener('beforeunload', (e) => { if (state.report.busy) e.preventDefault(); }); // 분석 중 떠나면 접수증을 못 받음
    window.addEventListener('focus', () => { if (state.loaded) refreshAll(); });
    window.addEventListener('storage', (e) => {
      if (e.key === mobileReport.PHOTO_CONSENT_KEY || e.key === null) { state.report.consent = savedPhotoConsent(); if (!state.report.consent && reportCameraOpen) closeModal(); if (state.screen === 'report') renderReport(); }
      if (e.key === MY_KEY || e.key === null) { cancelMyTracking(); loadReceipts(); renderActiveScreen(true); void refreshMyPage(); }
    });
    window.addEventListener('pagehide', () => { closeReportCamera(); cancelMyTracking(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && reportCameraOpen) closeModal(); });
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const ov = document.getElementById('modalOverlay');
      if (!ov.classList.contains('hidden') && ov.dataset.locked !== '1') pinMap ? closePinModal() : closeModal();
      else if (state.screen === 'map' && state.map.selected) closeDetailDrawer();
      else if (state.screen === 'map' && state.map.layerOpen) toggleLayerPopover(false);
    });
