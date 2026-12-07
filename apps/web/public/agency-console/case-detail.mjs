const statuses = {
  unassigned: '미배정', reviewing: '검토 중', assigned: '담당 배정',
  in_progress: '처리 중', resolved: '조치 기록', closed: '관리 종료'
};
const transitions = {
  unassigned: ['reviewing', 'assigned'], reviewing: ['assigned', 'in_progress', 'closed'],
  assigned: ['reviewing', 'in_progress'], in_progress: ['reviewing', 'resolved'],
  resolved: ['in_progress', 'closed'], closed: ['reviewing']
};
const topics = { living: '생활불편', road: '도로', safety: '안전재난' };
const issues = {
  trash_scattered: '흩어진 쓰레기', trash_pile: '쓰레기 봉투·폐기물 더미',
  streetlight_fault: '가로등 고장', facility_damage: '생활 시설물 파손', pothole: '포트홀',
  road_damage: '노면·보도 파손', road_obstruction: '통행 장애물', vehicle_incident: '차량 사고·파손 정황',
  flooding: '침수', ice_risk: '결빙 의심', rockfall: '낙석·토사', safety_facility: '안전 시설 이상',
  other_living: '기타 생활불편', other_road: '기타 도로 불편', other_safety: '기타 안전 우려', none: '확인된 불편 없음'
};
const labels = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, character => labels[character]);
const statusName = (code) => statuses[code] || '상태 확인 필요';
const date = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
function prettyTime(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.replaceAll('-', '. ') + '.';
  return date.format(new Date(value));
}
const icons = {
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.4"/>',
  camera: '<path d="m8 5 1-2h6l1 2h4a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/><circle cx="12" cy="12.5" r="4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  external: '<path d="M14 4h6v6m0-6L9 15"/><path d="M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5"/>',
  chevron: '<path d="m8 10 4 4 4-4"/>'
};
function icon(name) {
  return `<svg class="detail-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
}
function sourceUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}
function photoBlock(row, demo) {
  if (demo && Number.isInteger(row.demoPhoto) && row.demoPhoto >= 0 && row.demoPhoto < 6) {
    return `<div class="detail-photo detail-sprite detail-sprite-${row.demoPhoto}" role="img" aria-label="${esc(row.title)} 예시 현장 사진"></div>`;
  }
  const privatePath = '/api/admin/cases/' + encodeURIComponent(row.id) + '/photo';
  const publicPath = '/api/v1/reports/' + encodeURIComponent(row.id) + '/photo';
  if (row.photoUrl === privatePath || (row.visibility !== 'private' && row.photoUrl === publicPath)) {
    return `<img class="detail-photo" src="${esc(row.photoUrl)}" alt="${esc(row.title)} 현장 사진">`;
  }
  return '';
}
export function locationPresentation(row) {
  const location = row.location;
  if (row.locationStatus === 'pending' || !location || !Number.isFinite(location.lat)
    || !Number.isFinite(location.lng) || location.lat < 33 || location.lat > 39
    || location.lng < 124 || location.lng > 132) {
    return { label: row.origin === 'public_board' ? row.region || '지역 미표시' : '위치 확인 필요', url: null, details: [] };
  }
  const lat = location.lat.toFixed(6), lng = location.lng.toFixed(6);
  const details = [];
  if (location.source === 'gps') {
    details.push('기기 GPS');
    if (Number.isFinite(location.accuracyM) && location.accuracyM >= 0) details.push(`기기 추정 오차 약 ${Math.ceil(location.accuracyM)}m`);
    if (prettyTime(location.capturedAt)) details.push(`${prettyTime(location.capturedAt)} 측정`);
  } else if (location.source === 'map') {
    details.push('제보자가 지도에서 선택');
  } else {
    details.push('위치 출처 정보 없음');
  }
  return { label: `${lat}, ${lng}`, url: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}`, details };
}
function evidenceBlock(row, demo) {
  const photo = photoBlock(row, demo);
  const source = sourceUrl(row.sourceUrl);
  const submission = row.submission;
  const location = locationPresentation(row);
  const details = [row.summary, row.description].filter((text, index, all) => text && all.indexOf(text) === index);
  return `<section class="detail-evidence" aria-label="제보 내용">
    ${photo ? `<figure class="detail-figure">${photo}<figcaption>${icon('camera')}${demo ? '예시 현장 사진' : '현장 사진'}</figcaption></figure>` : ''}
    <div class="detail-meta">
      <span>${icon('pin')} ${esc(location.label)}</span>
      ${prettyTime(row.receivedAt || row.postedAt) ? `<span>${icon('clock')} ${esc(prettyTime(row.receivedAt || row.postedAt))}${submission ? ' 접수' : ' 게시'}</span>` : ''}
    </div>
    ${location.url ? `<div class="detail-location"><span>${esc(location.details.join(' · '))}</span><a href="${esc(location.url)}" target="_blank" rel="noopener noreferrer">현장 지도 열기 ${icon('external')}</a></div>` : ''}
    ${!location.url && submission && row.visibility === 'private' ? '<div class="detail-location"><button type="button" class="button detail-request-location">시민 대화에서 현장 위치 확인</button></div>' : ''}
    <div class="detail-evidence-copy">
      <div class="detail-section-heading"><h3>${submission ? 'AI 사진 분석' : '자료 내용'}</h3>
        ${submission ? `<span class="detail-mode">${submission.confirmation === 'multiple_choice' ? '객관식 확인 후 접수' : '사진 자동 판단'}</span>` : ''}
      </div>
      ${row.issueType ? `<b class="detail-issue">${esc(issues[row.issueType] || row.issueType)}</b>` : ''}
      ${details.map(text => `<p>${esc(text)}</p>`).join('')}
      ${row.assistant?.reason ? `<div class="detail-reason"><b>AI 판단 근거</b><p>${esc(row.assistant.reason)}</p></div>` : ''}
      ${row.assistant?.answers?.length ? `<dl class="detail-answers">${row.assistant.answers.map(answer => `<dt>${esc(answer.question)}</dt><dd>제보자 선택 · ${esc(answer.answer)}</dd>`).join('')}</dl>` : ''}
      ${row.reporterCorrection ? `<div class="detail-correction"><b>제보자 정정 의견</b>${row.reporterCorrection.topic ? `<p>제보자가 선택한 분야 · ${esc(topics[row.reporterCorrection.topic] || row.reporterCorrection.topic)}</p>` : ''}<p>${esc(row.reporterCorrection.note)}</p><small>${esc(prettyTime(row.reporterCorrection.at))}</small></div>` : ''}
      ${!submission ? `<div class="detail-source"><span>${esc([row.sourceName, row.sourceStatus].filter(Boolean).join(' · '))}</span>${source ? `<a href="${esc(source)}" target="_blank" rel="noopener noreferrer">원문 보기 ${icon('external')}</a>` : ''}</div>` : ''}
    </div>
  </section>`;
}
function historyBlock(row) {
  const history = row.management.history || [];
  const latest = row.management.publicUpdate;
  const caption = row.visibility === 'private' ? '제보자에게 전달한 안내' : '앱에 공개한 안내';
  return `<section class="detail-history"><details>
    <summary>${icon('clock')} 처리 이력 <span class="detail-count">${history.length}</span>${icon('chevron')}</summary>
    ${history.length ? `<ol>${[...history].reverse().map(event => `<li>
      <strong>${esc(statusName(event.from))}${event.from !== event.to ? ' → ' + esc(statusName(event.to)) : ' · 기록 추가'}</strong>
      <small>${esc([prettyTime(event.at), event.actor, event.department, event.assignee].filter(Boolean).join(' · '))}</small>
      <p>${esc(event.note)}</p>${event.published && event.publicMessage ? `<p><b>${caption}</b><br>${esc(event.publicMessage)}</p>` : ''}
    </li>`).join('')}</ol>` : '<p class="detail-muted">등록된 처리 이력이 없습니다.</p>'}
  </details>
  ${latest ? `<div class="detail-latest"><b>${caption}</b><p>${esc(latest.message)}</p><small>${esc(statusName(latest.status))} · ${esc(prettyTime(latest.updatedAt))}</small></div>` : ''}
  </section>`;
}
function formBlock(row) {
  const state = row.management;
  const privateCase = row.visibility === 'private';
  return `<form class="detail-form">
    <div class="detail-section-heading"><h3>업무 처리</h3><span class="detail-private">${icon('lock')} 관리자 전용</span></div>
    <label>처리 상태<select name="status">${[state.status, ...(transitions[state.status] || [])].map(value => `<option value="${esc(value)}">${esc(statusName(value))}</option>`).join('')}</select></label>
    <div class="detail-pair">
      <label>담당 부서<input name="department" maxlength="80" value="${esc(state.department)}" placeholder="부서명" autocomplete="off">${!state.department && row.topic === 'road' ? '<small>배정 전 도로의 관리 주체와 담당 부서를 확인해 주세요.</small>' : ''}</label>
      <label>담당자<input name="assignee" maxlength="80" value="${esc(state.assignee)}" placeholder="담당자 이름" autocomplete="off"></label>
    </div>
    <label>내부 처리 메모<textarea name="note" maxlength="2000" required rows="4" placeholder="검토 내용과 변경 사유를 기록하세요."></textarea><small>관리자만 확인할 수 있습니다.</small></label>
    <div class="detail-publish"><label><input type="checkbox" name="publish"> ${privateCase ? '제보자에게 처리 안내 전달' : '앱에 처리 안내 공개'}</label>
    <label class="detail-announcement" hidden>${privateCase ? '제보자에게 보낼 안내' : '앱에 공개할 안내'}<textarea name="publicMessage" minlength="10" maxlength="500" rows="3" placeholder="전달할 내용을 10자 이상 작성하세요."></textarea></label></div>
    <div class="detail-result" role="status" aria-live="polite"></div>
    <button type="button" class="detail-refresh" hidden>최신 내용 불러오기</button>
    <button type="submit" class="detail-submit">${icon('check')} 처리 이력 저장</button>
  </form>`;
}
function validate(form, row) {
  const { status, department, assignee, note, publish, publicMessage } = form.elements;
  const body = {
    revision: row.management.revision, status: status.value, department: department.value.trim(),
    assignee: assignee.value.trim(), note: note.value.trim(), publish: publish.checked,
    publicMessage: publish.checked ? publicMessage.value.trim() : ''
  };
  if (['assigned', 'in_progress', 'resolved'].includes(body.status) && !body.department) {
    department.setCustomValidity('이 처리 상태에는 담당 부서가 필요합니다.');
  }
  const minNote = body.status === 'resolved' ? 10 : 2;
  if (body.note.length < minNote) note.setCustomValidity(`처리 메모를 ${minNote}자 이상 입력해 주세요.`);
  if (body.publish && body.publicMessage.length < 10) publicMessage.setCustomValidity('안내 내용을 10자 이상 입력해 주세요.');
  for (const field of [department, assignee, note, publicMessage]) {
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(field.value)) field.setCustomValidity('사용할 수 없는 제어 문자를 지워 주세요.');
  }
  return form.reportValidity() ? body : null;
}
export function showCaseDialog({ row, demo = false, onSave, onOpen, priority, onConversation }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'detail-dialog';
  dialog.setAttribute('aria-labelledby', 'detail-title');
  let busy = false;
  let current = row;
  const trigger = document.activeElement;
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
  }, { once: true });
  function render(successMessage = '', draft) {
    const { management } = current;
    const category = topics[current.topic] || current.topic || '분류 확인 중';
    const source = current.test ? '테스트 제보' : current.submission ? '사진 제보' : current.origin === 'public_board' ? '공개 민원 자료' : '이전 공개 기록';
    const signal = typeof priority === 'function' ? priority(current) : priority;
    const level = typeof signal === 'string' ? signal : signal?.priority;
    const priorityText = ({ high: '우선 확인', medium: '관심', normal: '일반' })[level] || (typeof level === 'string' ? level : '');
    const priorityReasons = Array.isArray(signal?.reasons) ? signal.reasons.map(reason => reason.label).filter(Boolean).join(' · ') : '';
    dialog.innerHTML = `<div class="detail-shell">
      <header class="detail-header"><div class="detail-heading">
        <div class="detail-kicker"><span>${esc(source)}</span><span>${esc(category)}</span>${current.submission?.reference ? `<span class="detail-reference">${esc(current.submission.reference)}</span>` : ''}</div>
        <h2 id="detail-title">${esc(current.title)}</h2>
        <div class="detail-badges"><span class="detail-status detail-status-${esc(management.status)}">${esc(statusName(management.status))}</span>
          ${priorityText ? `<span class="detail-priority">${esc(priorityText)}</span>` : ''}
          ${priorityReasons ? `<span class="detail-reasons">${esc(priorityReasons)}</span>` : ''}</div>
      </div><button type="button" class="button detail-talk">시민 대화 열기</button><button type="button" class="detail-close" aria-label="민원 상세 닫기" autofocus>${icon('close')}</button></header>
      <div class="detail-body"><div class="detail-left">${evidenceBlock(current, demo)}${historyBlock(current)}</div>${formBlock(current)}</div>
    </div>`;
    for (const button of dialog.querySelectorAll('.detail-talk, .detail-request-location')) {
      button.onclick = () => { dialog.close(); onConversation?.(); };
    }
    const form = dialog.querySelector('form');
    const fields = form.elements;
    const close = dialog.querySelector('.detail-close');
    const refresh = form.querySelector('.detail-refresh');
    const save = form.querySelector('.detail-submit');
    const result = form.querySelector('.detail-result');
    const photo = dialog.querySelector('img.detail-photo');
    function notice(message, error = false) {
      result.textContent = message;
      result.classList.toggle('detail-error', error);
    }
    function updateAnnounceField() {
      form.querySelector('.detail-announcement').hidden = !fields.publish.checked;
      fields.publicMessage.required = fields.publish.checked;
      fields.publicMessage.disabled = !fields.publish.checked;
    }
    if (draft) {
      fields.note.value = draft.note;
      fields.publish.checked = draft.publish;
      fields.publicMessage.value = draft.publicMessage;
    }
    updateAnnounceField();
    notice(successMessage);
    if (photo) photo.addEventListener('error', () => {
      const caption = photo.closest('figure').querySelector('figcaption');
      photo.remove();
      caption.className = 'detail-photo-error';
      caption.textContent = '현장 사진을 불러오지 못했습니다.';
    }, { once: true });
    close.addEventListener('click', () => dialog.close());
    fields.publish.addEventListener('change', updateAnnounceField);
    form.addEventListener('input', () => {
      for (const field of [fields.department, fields.assignee, fields.note, fields.publicMessage]) field.setCustomValidity('');
    });
    if (management.history?.length >= 500) {
      save.disabled = true;
      notice('처리 이력 보관 한도에 도달했습니다.', true);
    }
    refresh.addEventListener('click', async () => {
      if (busy || typeof onOpen !== 'function') return;
      busy = true;
      refresh.disabled = true;
      try {
        const updated = await onOpen(current);
        if (!dialog.isConnected) return;
        if (!updated?.management || updated.id !== current.id) throw new Error('상세 화면을 닫고 목록에서 다시 선택해 주세요.');
        current = updated;
        render('최신 내용을 불러왔습니다. 처리 상태와 담당 정보를 확인해 주세요.', {
          note: fields.note.value, publish: fields.publish.checked, publicMessage: fields.publicMessage.value
        });
      } catch (error) { notice(error.message || '최신 내용을 불러오지 못했습니다.', true); }
      finally { busy = false; refresh.disabled = false; }
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy || save.disabled) return;
      const payload = validate(form, current);
      if (!payload) return;
      busy = true;
      save.disabled = true;
      let conflict = false;
      notice('처리 이력을 저장하는 중입니다.');
      try {
        const updated = await onSave(current, payload);
        if (!dialog.isConnected) return;
        if (!updated?.management || updated.id !== current.id) throw new Error('저장 결과를 확인하지 못했습니다. 최신 내용을 다시 열어 주세요.');
        current = updated;
        render(payload.publish ? '처리 이력과 안내를 저장했습니다.' : '내부 처리 이력을 저장했습니다.');
        dialog.querySelector('.detail-result').scrollIntoView({ block: 'nearest' });
        dialog.querySelector('.detail-submit').focus({ preventScroll: true });
      } catch (error) {
        conflict = error.code === 'CASE_VERSION_CONFLICT' || /다른 담당자가 변경/.test(error.message || '');
        notice(error.message || '처리 이력을 저장하지 못했습니다.', true);
        if (conflict && typeof onOpen === 'function') refresh.hidden = false;
      } finally { busy = false; save.disabled = conflict; }
    });
  }
  render();
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
