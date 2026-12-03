import { accidentMeta } from './accident-data.mjs';

// Outline of the union of 2025-12-31 Daegu administrative neighborhoods (source below).
const footprint = "M164.92,150.17L165.89,152.02L165.73,154.02L166.40,154.63L165.71,156.02L166.09,157.35L164.16,157.46L161.33,159.31L161.18,164.62L161.90,165.64L161.07,167.03L157.12,167.97L156.04,166.85L154.36,167.77L152.76,166.79L151.58,167.57L150.06,167.30L147.37,170.67L145.66,171.46L144.50,171.11L143.52,172.55L141.38,172.41L138.14,174.50L136.28,173.85L139.28,172.85L141.80,168.74L142.04,166.49L137.92,163.28L134.26,159.16L133.07,157.13L132.49,152.56L134.06,151.56L144.56,154.85L147.61,152.58L147.91,150.51L147.36,147.29L144.55,144.93L140.14,142.90L138.88,140.62L138.85,139.19L141.32,135.53L142.93,131.16L145.31,128.31L154.23,128.58L155.72,127.62L156.42,125.87L155.72,124.24L151.87,120.71L145.69,118.83L139.67,119.03L138.82,115.72L139.15,114.23L140.34,111.60L142.11,110.22L144.83,102.90L147.29,100.68L151.17,99.53L151.40,97.91L152.88,99.08L155.44,99.54L155.12,103.92L153.82,106.10L154.02,107.78L155.34,108.83L155.92,108.24L157.01,108.93L158.18,108.25L160.24,110.90L161.24,106.23L165.39,102.36L165.37,101.23L166.19,100.08L166.30,94.43L165.53,93.50L164.89,90.60L165.23,89.42L167.70,90.69L168.62,93.05L169.75,93.90L170.40,91.57L173.20,90.03L176.64,89.75L178.91,88.12L178.89,87.37L181.53,83.80L185.83,82.56L185.21,81.07L182.27,79.08L183.76,73.30L183.77,67.17L182.79,66.38L180.19,67.62L177.95,67.71L172.79,71.20L171.63,68.90L172.59,64.52L171.63,61.69L171.77,58.78L171.34,57.80L170.05,57.36L169.69,55.77L168.88,55.13L169.61,53.44L168.80,52.87L169.22,50.64L167.75,49.72L167.38,48.19L168.12,47.13L169.76,47.39L170.51,44.43L168.97,44.40L167.10,40.87L164.35,39.25L162.98,39.41L162.24,41.43L160.72,42.84L160.59,41.08L158.95,39.95L158.91,38.23L157.80,36.22L157.92,34.94L157.39,33.98L156.15,33.85L157.33,32.42L157.19,31.66L152.94,32.94L149.01,35.33L147.69,31.42L145.88,31.08L145.06,29.06L145.37,27.65L144.54,26.32L145.35,25.67L145.46,23.80L146.47,22.09L144.00,20.41L143.57,19.50L144.10,18.90L143.89,18.09L144.67,16.85L146.61,16.86L147.70,15.42L148.43,15.65L148.52,13.47L151.01,10.51L154.61,12.10L155.09,13.97L159.24,15.83L163.21,16.20L164.64,16.78L165.32,18.05L166.58,17.80L168.31,18.57L169.76,22.60L171.52,21.93L173.05,22.37L173.94,21.29L177.33,21.77L178.07,23.31L180.11,23.23L185.05,25.50L185.84,26.32L185.40,28.69L184.41,29.39L184.07,30.60L185.11,31.90L184.92,34.58L184.20,35.73L184.61,37.32L185.71,37.58L187.45,35.40L190.03,34.55L191.48,37.47L193.40,36.03L195.75,36.22L196.75,37.43L196.17,38.88L197.68,39.62L203.26,39.28L205.26,40.70L206.49,38.82L207.48,38.85L209.67,40.91L212.71,40.27L214.47,40.84L215.76,39.29L215.97,37.11L217.68,36.99L220.74,35.41L221.47,35.93L222.99,35.43L224.76,36.04L228.69,39.48L230.40,39.65L230.17,41.68L231.90,43.58L232.00,44.84L232.91,45.47L232.56,46.41L233.65,47.95L232.25,49.55L232.00,52.35L226.06,51.90L224.53,53.64L224.99,55.73L224.45,57.90L222.18,59.26L221.89,60.71L220.89,61.60L218.68,62.61L218.22,63.95L215.78,65.34L213.55,65.22L211.44,63.60L209.80,63.28L208.75,62.06L206.68,64.08L206.31,61.39L205.09,60.11L204.46,62.08L201.42,64.39L202.20,66.49L201.73,67.47L200.97,68.28L199.38,67.75L198.88,68.19L198.48,70.37L197.25,72.29L197.64,74.57L196.20,76.91L196.98,78.70L195.90,81.25L196.87,82.41L201.52,83.90L203.26,86.58L202.56,87.89L202.83,88.86L205.20,91.09L203.97,95.14L205.18,97.63L203.75,101.02L207.47,104.86L207.92,106.14L207.30,107.78L208.19,111.55L207.51,112.70L207.84,115.60L206.72,115.93L206.29,117.40L203.83,118.95L201.38,117.34L200.74,117.69L201.44,118.32L201.41,122.28L200.13,122.46L198.36,124.67L200.04,128.97L198.75,129.39L196.78,131.61L195.48,131.29L193.57,132.80L193.41,134.22L194.40,135.85L194.23,137.45L196.08,140.39L195.42,142.34L195.74,143.28L194.69,144.73L195.12,146.29L193.65,147.46L193.62,148.42L189.63,148.70L186.39,151.62L184.06,151.67L182.60,152.50L180.93,150.88L181.52,149.21L180.23,147.47L181.19,146.34L181.42,144.82L177.65,144.83L176.40,146.02L174.67,144.37L172.99,145.47L171.78,145.01L171.12,146.56L168.01,148.91L164.92,150.17Z";
const shapeSource = 'https://github.com/vuski/admdongkor/tree/master/ver20251231';
const shapeCredits = '경계 · 행정동 경계지도 (2025-12-31)';
const dictionary = {
  trash_scattered: '흩어진 쓰레기', trash_pile: '폐기물 더미', streetlight_fault: '가로등 고장',
  facility_damage: '생활 시설물 파손', pothole: '포트홀', road_damage: '노면·보도 파손',
  road_obstruction: '통행 장애물', vehicle_incident: '차량 사고·파손 정황', flooding: '침수',
  ice_risk: '결빙 의심', rockfall: '낙석·토사', safety_facility: '안전 시설 이상'
};
const entities = { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => entities[c]);
const number = value => Number.isFinite(value) ? value.toLocaleString('ko-KR') : '—';

// The same centered equirectangular projection is used for the outline and TAAS points.
function project(lng, lat) { return [183 + (lng - 128.625229125) * 184.281547759, 92.5 - (lat - 35.966906139) * 227.689008626]; }
function zoneTitle(z) {
  const name = String(z.name || '');
  const matched = name.match(/\((.+)\)$/);
  return matched ? matched[1].replace(/ (부근|인근)$/, '') : name.replace(/^대구(?:광역시)?\s*/, '');
}
function zoneLocality(z) {
  return String(z.name || z.region || '').replace(/^대구(?:광역시)?\s*/, '').split('(')[0].trim();
}
const severityColors = {
  low: 'var(--muted,#64748B)', middle: 'var(--cobalt,#315DE5)', high: 'var(--coral,#FF5A26)'
};
function severityColor(zone) {
  return zone.count >= 20 ? severityColors.high : zone.count >= 10 ? severityColors.middle : severityColors.low;
}
function sortZones(zones) {
  return [...zones].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ko'));
}

function regionMap(zones, selected, expanded = false) {
  const plotted = zones.filter(z => Number.isFinite(z.lat) && Number.isFinite(z.lng));
  const anchors = [
    ['군위군',128.57,36.24,-10,-1,'end'],
    ['달성군',128.43,35.77,-12,2,'end'],
    ['중구',128.61,35.87,12,2,'start']
  ];
  const labels = anchors.map(([name,lng,lat,dx,dy,align]) => {
    const [x,y] = project(lng,lat);
    return `<text class="rgn-label" x="${(x+dx).toFixed(1)}" y="${(y+dy).toFixed(1)}" text-anchor="${align}">${name}</text>`;
  }).join('');
  const points = [...plotted].sort((a,b) => a.count-b.count).map(zone => {
    const [x,y] = project(zone.lng, zone.lat).map(n => n.toFixed(2));
    const hitArea = expanded ? `<circle cx="${x}" cy="${y}" r="4.2" fill="transparent"/>` : '';
    const radius = zone.count >= 20 ? 3.5 : zone.count >= 10 ? 2.8 : 2.3;
    return `<g data-zone="${esc(zone.id)}" class="rgn-point"><title>${esc(zone.name)} · ${number(zone.count)}건</title>${hitArea}
      <circle cx="${x}" cy="${y}" r="${radius}" fill="${severityColor(zone)}" stroke="${zone.count >= 20 ? 'var(--coral-ink,#9A3412)' : '#fff'}" stroke-width=".55"/></g>`;
  }).join('');
  let marker = '';
  if (selected && Number.isFinite(selected.lng) && Number.isFinite(selected.lat)) {
    const [x,y] = project(selected.lng, selected.lat).map(n => n.toFixed(2));
    marker = `<circle cx="${x}" cy="${y}" r="6" fill="none" stroke="var(--ink,#0F172A)" stroke-width="1.45" pointer-events="none"/>`;
  }
  return `<figure class="rgn-map${expanded ? ' rgn-map-large':''}">
    <svg viewBox="0 0 366 185" role="img" aria-label="대구 2025년 사고다발지역 ${plotted.length}곳의 분포. 주황색은 사고 20건 이상, 파란색은 10~19건, 회색은 10건 미만입니다.">
      <path class="rgn-outline" d="${footprint}"/>${points}${marker}${labels}
      <g class="rgn-north" aria-hidden="true"><path d="M339 32l3-10 3 10-3-2Z" fill="currentColor"/><text x="342" y="18" text-anchor="middle">N</text></g>
    </svg>
    <figcaption class="rgn-key"><span><i style="--dot:${severityColors.low}"></i>10건 미만</span><span><i style="--dot:${severityColors.middle}"></i>10~19건</span><span><i style="--dot:${severityColors.high}"></i>20건 이상</span></figcaption>
  </figure>`;
}

function rankList(zones) {
  return `<ol class="rgn-top">${sortZones(zones).slice(0,3).map((z,index) => `<li>
    <button type="button" data-zone="${esc(z.id)}" aria-label="${esc(z.name)} · ${number(z.count)}건 상세">
      <span class="rgn-rank">${index+1}</span><span class="rgn-name">${esc(zoneTitle(z))}<small>${esc(zoneLocality(z))}</small></span>
      <span class="rgn-value">${number(z.count)}<small>건</small></span>
    </button></li>`).join('')}</ol>`;
}
export function regionOverview(zones = [], regions = []) {
  return `<section class="panel rgn-panel rgn-compact">
    <header class="rgn-head"><div><h2>사고다발지역</h2><p>${accidentMeta.year}년 · 대구 ${number(zones.length)}곳</p></div>
    <button class="rgn-all" type="button" data-view="regions">전체 보기 <span aria-hidden="true">↗</span></button></header>
    ${zones.length ? regionMap(zones, null) + rankList(zones) : '<p class="rgn-empty">표시할 공식 사고다발지역 자료가 없습니다.</p>'}
  </section>`;
}

function selectedDetails(zone) {
  if (!zone) return '<p class="rgn-select-prompt">지도 또는 목록에서 지점을 선택하면 사고 건수와 위치를 볼 수 있습니다.</p>';
  return `<section class="rgn-details" aria-label="선택한 사고다발지점"><span class="rgn-year">${esc(zone.region)} · ${esc(zone.year)}년</span>
    <h3>${esc(zoneTitle(zone))}</h3><p>${esc(zone.name)}</p>
    <dl class="rgn-metrics"><div><dt>사고</dt><dd>${number(zone.count)}<small>건</small></dd></div>
    <div><dt>사망자</dt><dd>${number(zone.fatalities)}<small>명</small></dd></div>
    <div><dt>중상자</dt><dd>${number(zone.seriousInjuries)}<small>명</small></dd></div></dl>
    <p class="rgn-coord">중심 좌표 <b>${zone.lat.toFixed(5)}, ${zone.lng.toFixed(5)}</b></p></section>`;
}
function officialData(zones, selectedId) {
  const selected = zones.find(z => z.id === selectedId) ?? null;
  const ordered = sortZones(zones);
  return `<div class="rgn-grid"><section class="panel rgn-panel rgn-geo">
      <div class="rgn-head"><div><h2>대구 사고다발지역</h2><p>${accidentMeta.year}년 · ${number(zones.length)}개 지점</p></div></div>
      ${regionMap(zones,selected,true)}${selectedDetails(selected)}
      <div class="rgn-sources"><p>${esc(accidentMeta.definition)}</p><a href="${accidentMeta.sourceUrl}" target="_blank" rel="noopener noreferrer">한국도로교통공단 TAAS ↗</a><a href="${shapeSource}" target="_blank" rel="noopener noreferrer">${shapeCredits} ↗</a></div>
    </section><section class="panel rgn-panel rgn-locations">
    <div class="rgn-head"><div><h2>사고다발지점 목록</h2><p>${accidentMeta.year}년 사고 건수순</p></div><span class="rgn-circle-count">${number(zones.length)}곳</span></div>
    <div class="rgn-scroll" tabindex="0" aria-label="전체 사고다발지점 목록">
    ${ordered.map(z => `<button class="rgn-location" type="button" data-zone="${esc(z.id)}" aria-pressed="${z.id === selectedId}">
      <span class="rgn-name">${esc(zoneTitle(z))}<small>${esc(zoneLocality(z))}</small></span><span class="rgn-value">${number(z.count)}<small>건</small></span><span aria-hidden="true">›</span></button>`).join('') || '<p class="rgn-empty">공식 사고다발지역 자료가 없습니다.</p>'}
    </div></section></div>`;
}
function repeatData(regions) {
  const sorted = [...regions].sort((a,b) => b.score - a.score || b.activeCount - a.activeCount || a.label.localeCompare(b.label, 'ko'));
  return `<section class="panel rgn-panel"><div class="rgn-head"><div><h2>같은 현장에 모인 제보</h2>
    <p>최근 7일간 같은 유형 제보가 3건 이상 접수된 곳입니다.</p></div><span class="rgn-circle-count">${number(regions.length)}곳</span></div>
    ${sorted.length ? `<div class="rgn-repeat-head"><span>현장 · 유형</span><span>접수</span><span>미종결</span><span></span></div>
    ${sorted.map(g => `<button class="rgn-repeat" type="button" data-related="${esc(g.id)}">
      <span class="rgn-name">${esc(g.label)}<small>${esc(dictionary[g.issueType] || g.issueType)}${g.hazard ? ' · 사고·재난 유형' : ''}</small></span>
      <span class="rgn-value">${number(g.count)}<small>건</small></span><span class="rgn-active-count">${number(g.activeCount)}건</span><span aria-hidden="true">›</span></button>`).join('')}` : '<p class="rgn-empty">최근 7일간 기준에 해당하는 반복 제보 지역이 없습니다.</p>'}
    <div class="rgn-sources"><p>서로 250m 이내의 좌표 또는 일치하는 상세 주소로 묶습니다. 접수번호를 기준으로 집계합니다.</p></div></section>`;
}
export function regionsPage(zones = [], regions = [], tab = 'accidents', selectedZone = null) {
  const repeated = tab === 'repeat';
  return `<div class="rgn-section"><nav class="rgn-tabs" aria-label="지역 자료">
    <button type="button" data-region-tab="accidents" aria-pressed="${!repeated}">사고다발지역 <span>${number(zones.length)}</span></button>
    <button type="button" data-region-tab="repeat" aria-pressed="${repeated}">반복 제보 지역 <span>${number(regions.length)}</span></button>
    </nav>${repeated ? repeatData(regions) : officialData(zones,selectedZone)}</div>`;
}
