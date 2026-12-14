import {createInbox} from './inbox.mjs';
import {analyzeCases} from './ops-engine.mjs';
import {accidentZones,findAccidentZone} from './accident-data.mjs';
import {showCaseDialog} from './case-detail.mjs';
import {regionOverview,regionsPage} from './regions.mjs';
const stateNames={unassigned:'미배정',reviewing:'검토 중',assigned:'담당 배정',in_progress:'처리 중',resolved:'조치 기록',closed:'관리 종료'};

let raw=[],session=null,view='cases',results=null,focusZone=null,regionTab='accidents',activeFilter='all',textQuery='',alertFilter='active',related=null,ack=new Set(),notified=new Set(),lastUpdate=null,fetchSerial=0,fetchBusy=false;
const demo=false;
const now=()=>new Date();
const $=q=>document.querySelector(q);
const safe=s=>String(s??'').replace(/[<>"'&]/g,ch=>({'<':'&lt;','>':'&gt;','&':'&amp;',"'":'&#39;','"':'&quot;'}[ch]));
import {iconMap} from './icons.mjs';
const ic=(name,size=18)=>`<svg class="ic" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${iconMap[name]||''}</svg>`;
const topics={road:'도로',living:'생활불편',safety:'안전재난'};
const titles={comms:'시민 소통함',overview:'현장 대응 현황',queue:'우선 처리 목록',cases:'민원 접수함',regions:'지역 위험 신호',alerts:'운영 알림',rules:'판정 기준과 출처'};
const issueNames={pothole:'포트홀',flooding:'침수',rockfall:'낙석·토사',vehicle_incident:'차량 사고·파손 정황',road_damage:'노면·보도 파손',trash_pile:'쓰레기 적치',trash_scattered:'흩어진 쓰레기'};
const flagNames={hazard:'사고·재난 유형',month:'한 달 미처리',repeat:'7일 반복',accidentZone:'사고다발구역',idle:'7일 무진행',unassigned:'미배정',location:'위치 미확인'};
const alertNames={repeat:'반복 제보',month:'한 달 미처리',idle:'7일 무진행'};
const dateString=(v,options)=>v&&!Number.isNaN(+new Date(v))?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',...options}).format(new Date(v)):'시각 미상';
const shortDate=v=>dateString(v,{month:'short',day:'numeric'});
const clock=v=>dateString(v,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}};
function persist(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;}}
const readKey=()=>`kroad-ops-ack-v3:${demo?'sample':session?.user||'guest'}`;
const prefKey=()=>`kroad-ops-device-v3:${demo?'sample':session?.user||'guest'}`;
const unread=()=>results.alerts.filter(a=>!ack.has(a.id));
function message(text){const t=$('#toast');t.textContent=text;t.classList.add('shown');clearTimeout(message.timer);message.timer=setTimeout(()=>t.classList.remove('shown'),4200);}
async function api(route,method='GET',payload){
 const res=await fetch('/api/admin/'+route,{method,cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(method==='PATCH'&&route.startsWith('cases/')?95000:18000),headers:payload===undefined?{}:{'Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
 let obj={};try{obj=await res.json();}catch{}
 if(!res.ok){const err=new Error(obj.error?.message||'관리 서버에 연결할 수 없습니다.');err.code=obj.error?.code;err.status=res.status;if(res.status===401&&route!=='login'){signedOut();}throw err;}return obj;
}
function signedOut(){desk.reset();view='cases';session=null;raw=[];results=null;ack.clear();notified.clear();fetchSerial++;document.querySelectorAll('dialog').forEach(d=>d.close());$('#frame').hidden=true;$('#login').hidden=false;$('#content').replaceChildren();$('#topActions').replaceChildren();$('#nav').replaceChildren();}
function analyze(){results=analyzeCases(raw,now(),findAccidentZone);}
function eligible(row){return row.origin==='community'&&row.visibility==='private'&&!row.test&&row.submission?.destination==='kroad_admin';}
function checkArrivals(first){
 const fresh=results.alerts.filter(a=>!notified.has(a.id)&&!ack.has(a.id));
 if(!first&&fresh.length){
  message(`새 운영 알림 ${fresh.length}건이 있습니다.`);
  if(read(prefKey(),false)&&'Notification' in window&&Notification.permission==='granted'){try{new Notification('K-ROAD 운영 알림',{body:`확인이 필요한 새 알림 ${fresh.length}건이 있습니다.`,tag:'kroad-ops-summary'});}catch{}}
 }
 notified=new Set(results.alerts.map(a=>a.id));ack=new Set([...ack].filter(id=>notified.has(id)));persist(readKey(),[...ack]);
}
async function refresh({first=false,quiet=false}={}){
 const serial=++fetchSerial;fetchBusy=true;
 const prior=new Map(raw.map(r=>[r.id,r.reporterCorrection?.at]));
 try{
  const data=await api('cases');if(serial!==fetchSerial||!session)return;raw=(data.cases||[]).filter(eligible);
  analyze();checkArrivals(first);lastUpdate=now();$('#connection').hidden=true;
  const searchActive=document.activeElement?.id==='search';const pos=searchActive?document.activeElement.selectionStart:null;
  if(!first&&lastUpdate){const count=raw.reduce((sum,r)=>sum+Number(Boolean(r.reporterCorrection?.at && prior.get(r.id)!==r.reporterCorrection.at)),0);if(count)message('시민 회신 '+count+'건이 도착했습니다.');}
  if(view==='comms'){desk.keepActiveDraft();desk.renderKeep();}else render();if(searchActive&&$('#search')){$('#search').focus();$('#search').setSelectionRange(pos,pos);}
 }catch(e){if(!demo&&!session)return;$('#connection').textContent='민원 자료를 갱신하지 못했습니다. '+(lastUpdate?'마지막으로 확인한 자료를 표시합니다. ':'')+e.message;$('#connection').hidden=false;if(!quiet)message('자료 갱신에 실패했습니다.');}
 finally{if(serial===fetchSerial)fetchBusy=false;}
}
function start(){ack=new Set(read(readKey(),[]));$('#frame').hidden=false;$('#login').hidden=true;analyze();render();refresh({first:true});}
function recentId(id){return raw.find(r=>r.id===id);}
function aPriority(row){return results.queue.find(i=>i.id===row.id);}
async function openCase(id){const row=recentId(id);if(!row)return message('접수 목록을 새로 확인해 주세요.');
 showCaseDialog({row,demo,priority:aPriority,onConversation:()=>{navigate('comms');desk.openFor(id);},onOpen:async current=>demo?recentId(current.id):(await api('cases/'+encodeURIComponent(current.id))).case,onSave:saveManagement});
}
async function saveManagement(current,p){
  const authorSession=session;
  const updated=(await api('cases/'+encodeURIComponent(current.id),'PATCH',p)).case;
  if(!session || authorSession!==session) throw new Error("관리자 세션이 변경됐습니다.");
  ++fetchSerial;fetchBusy=false;raw=raw.map(r=>r.id===updated.id?updated:r);analyze();checkArrivals(true);render();return updated;
}

async function saveThread(caseId, author, message) {
  const row = recentId(caseId);
  if (!row || author !== 'agency') throw new Error('민원을 다시 선택해 주세요.');
  const {status, department, assignee} = row.management;
  return saveManagement(row, {
    revision: message.threadRevision, status, department, assignee,
    note: '시민 접수증으로 안내를 전달했습니다.', publish: true,
    publicMessage: message.body, publicKind: message.kind, requestId: message.requestId
  });
}
function navigate(next,options={}){
 view=next;activeFilter=options.filter||'all';textQuery='';related=options.related||null;
 if(next==='regions'){regionTab=options.regionTab||'accidents';focusZone=options.zone||null;}
 if(next==='alerts')alertFilter='active';menu(false);render();window.scrollTo(0,0);$('#content').focus({preventScroll:true});
}
function menu(open){document.body.classList.toggle('nav-open',open);$('#menu-toggle').setAttribute('aria-expanded',String(open));$('#veil').hidden=!open;}
function heading(sub,buttons=''){return `<div class="page-head"><div><h1>${titles[view]}</h1><p>${sub}</p></div>${buttons}</div>`;}
function btn(label,attrs='',ico=''){return `<button class="button" ${attrs}>${ico?ic(ico,16):''}${label}</button>`;}
function navItem(key,ico,count,alert=false){return `<button class="navitem ${view===key?'current':''}" data-view="${key}" ${view===key?'aria-current="page"':''}>${ic(ico,19)}<span>${titles[key]}</span>${count?`<small class="${alert?'nav-alert':''}">${count}</small>`:''}</button>`;}
function side(){
 const n=unread().length;$('#nav').innerHTML=`<div class="nav-group"><span class="nav-label">시민 응대</span>${navItem('comms','messages-square',desk.counts().needs)}</div><div class="nav-group ci-nav-ops"><span class="nav-label">현장 관리</span>${navItem('overview','layout-dashboard')}${navItem('queue','list-ordered',results.stats.open)}${navItem('cases','inbox',raw.length)}${navItem('regions','map-pinned')}${navItem('alerts','bell',n,true)}</div><div class="nav-group nav-help"><span class="nav-label">관리</span>${navItem('rules','sliders-horizontal')}${!demo?'<a class="navitem" href="/admin/records">'+ic('archive',19)+'기존 자료 관리</a>':''}</div>`;
 $('#who').textContent=demo?'예시 관리자':session?.user||'기관 관리자';$('#mode').textContent=demo?'샘플 업무 공간':'기관 관리자 계정';
 $('#breadcrumb').textContent=titles[view];$('#topActions').innerHTML=`<span class="mode-tag">${ic(demo?'flask-conical':'shield-check',14)}${demo?'예시 민원':'인증된 관리자'}</span><button class="bell-control" data-view="alerts" aria-label="운영 알림 ${n}건">${ic('bell',20)}${n?'<i></i>':''}</button>${!demo?btn('로그아웃','data-action="logout"'):''}`;
}
function metrics(){
 const s=results.stats;
 const items=[['high','우선 확인',s.highPriority,'건','list-start','미처리 '+s.open+'건 중'],['repeat','7일 반복 지역',s.repeatRegions,'곳','layers','동일 유형 3건 이상'],['idle','7일 무진행',s.idleWeek,'건','timer','마지막 처리 기록 기준'],['month','한 달 미처리',s.monthOverdue,'건','calendar-clock','접수일부터 한 달 경과']];
 return `<div class="metric-grid">${items.map(([key,name,n,unit,ico,cap],i)=>`<button class="metric m${i}" data-metric="${key}"><span class="metric-label">${ic(ico,19)}${name}</span><strong>${n}<small>${unit}</small></strong><span class="metric-cap">${cap}</span></button>`).join('')}</div>`;
}
function badge(s){return `<span class="state st-${s}">${safe(stateNames[s]||'상태 미상')}</span>`;}
function photo(row){if(demo&&Number.isInteger(row.demoPhoto))return `<span class="thumb photo" style="background-position:${row.demoPhoto%3*50}% ${Math.floor(row.demoPhoto/3)*100}%"></span>`;return `<span class="thumb civic-icon">${ic(row.topic==='road'?'traffic-cone':row.topic==='safety'?'shield-alert':'map-pin',19)}</span>`;}
function reason(item,all=false){const arr=all?item.reasons:item.reasons.slice(0,2);return arr.length?arr.map(r=>`<span class="signal sg-${r.code}" title="${safe(r.label)}">${flagNames[r.code]||safe(r.label)}</span>`).join(''):'<span class="muted">일반 검토</span>';}
function priorityRows(list,compact=false){
 return list.length?`<div class="ranking">${list.map(entry=>{const rank=results.queue.indexOf(entry)+1;const row=entry.row;return `<button class="rank-row" data-case="${safe(row.id)}">
 <span class="ordinal ${entry.priority==='high'?'urgent':''}">${String(rank).padStart(2,'0')}</span>${photo(row)}<span class="row-title"><b>${safe(row.title)}</b><small>${safe(entry.region)} <span>·</span> ${safe(topics[row.topic]||'기타')}</small><span class="signal-list">${reason(entry,!compact)}</span></span>
 <span class="row-tail">${badge(entry.status)}<small>${entry.ageDays===null?'접수일 미상':entry.ageDays===0?'오늘 접수':`접수 후 ${entry.ageDays}일`}</small></span></button>`;}).join('')}</div>`:'<div class="empty">이 조건에 해당하는 미처리 민원이 없습니다.</div>';
}
function smallAlerts(){
 const list=[['month','한 달 미처리',results.stats.monthOverdue,'calendar-clock'],['idle','7일 무진행',results.stats.idleWeek,'timer'],['repeat','7일 반복 제보',results.stats.repeatRegions,'layers']];
 return `<section class="panel alert-summary"><div class="panel-head"><h2>운영 알림</h2><button class="more" data-view="alerts">알림함 열기</button></div><div class="alert-strip">${list.map(([id,t,n,i])=>`<button data-alert-kind="${id}"><span class="alert-icon">${ic(i,18)}</span><span>${t}</span><strong>${n}</strong></button>`).join('')}</div></section>`;
}
function weeklyRegions(){
 const groups=results.regions.slice(0,2);
 return `<section class="panel weekly"><div class="panel-head"><div><h2>이번 주 반복 제보 지역</h2><p>최근 7일 · 같은 유형의 현장 제보</p></div></div>${groups.length?groups.map(g=>{
  const row=recentId(g.caseId);const place=row?.region&&!['현장 위치 제공','위치 확인 필요'].includes(row.region)?row.region:g.label;
  return `<button data-related="${safe(g.id)}"><span class="weekly-pin">${ic('map-pin',18)}</span><span><b>${safe(place)}</b><small>${safe(issueNames[g.issueType]||'동일 유형')} · 미처리 ${g.activeCount}건</small></span><strong>${g.count}<small>건</small></strong></button>`;
 }).join(''):'<div class="empty">반복 기준에 해당하는 지역이 없습니다.</div>'}</section>`;
}
function overview(){
 return heading('민원의 처리 순서와 대구 지역의 위험 신호를 한눈에 확인하세요.',`<div class="sync">${btn('새로고침','data-action="refresh"','refresh-cw')}<small>${lastUpdate?clock(lastUpdate)+' 기준':'자료 확인 중'}</small></div>`)+metrics()+
 `<div class="work-grid"><div class="work-left"><section class="panel"><div class="panel-head"><div><div class="title-line"><h2>우선 처리 목록</h2><span class="num">${results.stats.open}</span></div><p>사고·재난 유형과 지연·반복 신호를 반영한 순서</p></div><button class="more" data-view="queue">전체 보기</button></div>${priorityRows(results.queue.slice(0,5),true)}</section>${smallAlerts()}</div><div class="work-right">${regionOverview(accidentZones,results.regions)}${weeklyRegions()}</div></div>`;
}
function queuePage(){
 const filters=[['all','전체'],['high','우선 확인'],['month','한 달 미처리'],['idle','7일 무진행'],['repeat','반복 제보'],['unassigned','미배정'],['location','위치 미확인']];
 if(related)filters.push(['related','선택한 알림']);
 return heading('순위 옆의 근거를 확인하고 민원을 열어 처리하세요.')+
 `<section class="panel"><div class="filters">${filters.map(([v,t])=>`<button data-filter="${v}" class="pill ${activeFilter===v?'selected':''}">${t}</button>`).join('')}</div>${searchBox()}<div id="row-list"></div></section>`;
}
function searchBox(){return `<div class="searchbar">${ic('search',17)}<input id="search" aria-label="민원 검색" placeholder="제목, 위치, 접수번호, 담당 부서 검색" value="${safe(textQuery)}"></div>`;}
function matches(row){const text=[row.title,row.region,row.submission?.reference,row.management?.department,row.management?.assignee].join(' ').toLowerCase();return text.includes(textQuery.trim().toLowerCase());}
function drawRows(){
 if(view==='queue'){const list=results.queue.filter(c=>matches(c.row)&&(activeFilter==='all'||activeFilter==='high'&&c.priority==='high'||activeFilter==='related'&&related?.includes(c.id)||c.reasons.some(r=>r.code===activeFilter)));$('#row-list').innerHTML=priorityRows(list)+`<div class="count-foot">총 ${list.length}건</div>`;}
 if(view==='cases'){const list=raw.filter(r=>matches(r)&&(activeFilter==='all'||activeFilter==='related'&&related?.includes(r.id)||r.management.status===activeFilter)).sort((a,b)=>Date.parse(b.receivedAt||b.postedAt)-Date.parse(a.receivedAt||a.postedAt));$('#row-list').innerHTML=list.length?`<div class="case-list">${list.map(r=>`<button data-case="${safe(r.id)}" class="case-row">${photo(r)}<span class="row-title"><b>${safe(r.title)}</b><small>${safe(r.submission.reference)} · ${safe(r.region||'위치 확인 필요')} · ${shortDate(r.receivedAt||r.postedAt)}</small></span>${badge(r.management.status)}</button>`).join('')}</div><div class="count-foot">총 ${list.length}건</div>`:'<div class="empty">조건에 맞는 민원이 없습니다.</div>';}
}
function allCases(){return heading('접수일 순으로 제보를 찾고 완료된 민원의 처리 이력까지 확인하세요.',btn('접수함 새로고침','data-action="refresh"'))+`<section class="panel"><div class="filters">${[['all','전체'],...Object.entries(stateNames),...(related?[['related','연관 민원']]:[])].map(([v,t])=>`<button data-filter="${v}" class="pill ${activeFilter===v?'selected':''}">${t}</button>`).join('')}</div>${searchBox()}<div id="row-list"></div></section>`;}
function alarms(){
 const onDevice=read(prefKey(),false)&&'Notification' in window&&Notification.permission==='granted';
 const controls=btn(onDevice?'기기 알림 끄기':'기기 알림 켜기','data-action="notify"','bell-ring');
 const list=results.alerts.filter(a=>alertFilter==='active'?!ack.has(a.id):alertFilter==='read'?ack.has(a.id):alertFilter==='all'||a.type===alertFilter);
 return heading('반복 제보와 처리 지연을 확인하고 해당 민원으로 이동하세요.',controls)+`<section class="panel"><div class="filters">${[['active','미확인 '+unread().length],['all','전체'],['read','확인한 알림'],['month','한 달 미처리'],['idle','7일 무진행'],['repeat','반복 제보']].map(([k,t])=>`<button class="pill ${k===alertFilter?'selected':''}" data-alert-filter="${k}">${t}</button>`).join('')}</div>${list.length?list.map(a=>`<article class="alarm"><div class="alarm-mark">${ic(a.type==='repeat'?'layers':a.type==='month'?'calendar-clock':'timer',20)}</div><div class="alarm-info"><small>${alertNames[a.type]} · ${shortDate(a.triggeredAt)} 발생</small><h3>${safe(a.description)}</h3><span>${a.type==='repeat'?'같은 현장의 관련 제보를 함께 검토하세요.':a.type==='month'?'담당 부서와 남은 처리를 확인하세요.':'마지막 진행 기록 이후 새 처리 기록이 없습니다.'}</span></div><div class="alarm-acts">${btn(a.type==='repeat'?'연관 민원 '+a.caseIds.length+'건':'민원 열기',`data-alert-open="${safe(a.id)}"`)}<button class="text-button" data-ack="${safe(a.id)}">${ack.has(a.id)?'미확인으로':'확인 처리'}</button></div></article>`).join(''):'<div class="empty">이 조건에 해당하는 알림이 없습니다.</div>'}</section><p class="hint">${ic('info',15)} 확인 처리는 알림함에만 반영됩니다. 기기 알림은 사이트가 열려 있는 동안 새로 발생한 알림을 표시합니다.</p>`;
}
function rules(){
 const items=[['먼저 확인할 민원','사고·재난 유형(차량 사고 정황·침수·낙석), 한 달 미처리, 7일 반복, 공식 사고다발구역 중첩, 7일 무진행, 미배정, 위치 미확인 순으로 가중합니다. 실제 현장 조치는 관리자가 근거와 사진을 검토해 결정합니다.'],['최근 7일 반복','한국 시간으로 오늘을 포함한 7일 동안 같은 유형의 서로 다른 제보 3건이 모이면 표시합니다. 좌표가 있는 지점들은 서로 250m 이내여야 합니다. 좌표가 없는 경우에는 동일한 상세 주소를 사용합니다.'],['한 달 미처리와 7일 무진행','접수일의 다음 달 같은 날(없으면 말일)에도 조치 기록·관리 종료 전이면 한 달 미처리입니다. 최근 처리 이력이나 접수일부터 한국 날짜로 7일이 지나면 무진행 알림을 표시합니다. 두 알림은 함께 발생할 수 있습니다. 내부 점검용 기준입니다.'],['사고다발지역 순위','한국도로교통공단이 2025년 1년간의 사고를 기준으로 선정한 대구 9개 구·군 27지점을 사고 건수순으로 표시합니다. 현장 좌표가 공식 경계 안에 있는 도로·안전재난 민원에만 중첩 신호를 붙입니다. 실시간 사고 발생과 발생 확률은 산출하지 않습니다.'],['접수와 알림의 범위','비공개로 직접 접수된 K-ROAD 민원만 계산합니다. 테스트 제보와 공개 게시판 자료는 제외합니다. 처리 완료 건은 과거 일주일의 반복 건수에는 포함하고 미처리 순위에서는 제외합니다.']];
 return heading('현장 대응 순서와 알림을 계산하는 기준입니다.')+`<section class="panel rule-list">${items.map(([t,p])=>`<article><h2>${t}</h2><p>${p}</p></article>`).join('')}<article><h2>참고한 운영 자료</h2><p><a href="https://opendata.koroad.or.kr/api/selectLgDataSet.do" target="_blank" rel="noreferrer">한국도로교통공단 · 지자체별 교통사고 다발지역</a><br><a href="https://www.acrc.go.kr/menu.es?mid=a10104050100" target="_blank" rel="noreferrer">국민권익위원회 · 민원 빅데이터 분석 및 예보</a><br><a href="https://portal.311.nyc.gov/article/?kanumber=KA-03116" target="_blank" rel="noreferrer">NYC311 · 접수 상태와 변경 알림</a></p></article></section>`;
}
function render(){
 if(!results)return;side();const main=$('#content');main.innerHTML=view==='comms'?desk.html():view==='overview'?overview():view==='queue'?queuePage():view==='cases'?allCases():view==='regions'?heading('공식 사고다발지점과 최근 반복 제보를 기간별로 살펴보세요.')+regionsPage(accidentZones,results.regions,regionTab,focusZone):view==='alerts'?alarms():rules();
 if(view==='comms')desk.bind();
 if(view==='cases'||view==='queue'){drawRows();$('#search').oninput=e=>{textQuery=e.target.value;drawRows();};}
 document.title=titles[view]+' · K-ROAD';$('#date').textContent=dateString(now(),{year:'numeric',month:'long',day:'numeric',weekday:'short'});$('#demo-notice').hidden=!demo;
}
async function deviceSetting(){if(!('Notification' in window)||!window.isSecureContext)return message('이 브라우저에서는 기기 알림을 지원하지 않습니다. 운영 알림함에서 확인하세요.');if(read(prefKey(),false)&&Notification.permission==='granted'){persist(prefKey(),false);render();return message('이 기기의 알림을 껐습니다.');}try{if(await Notification.requestPermission()==='granted'){persist(prefKey(),true);render();message('새 운영 알림을 이 기기에 표시합니다.');}else message('브라우저 알림 권한을 허용하면 기기 알림을 받을 수 있습니다.');}catch{message('현재 브라우저에서 알림을 설정할 수 없습니다.');}}
document.addEventListener('click',async e=>{
 const b=e.target.closest('button,[data-zone],[data-view],[data-related]');if(!b||b.closest('dialog'))return;const d=b.dataset;
 if(d.view){navigate(d.view);return;}if(d.case){openCase(d.case);return;}
 if(d.zone){if(view!=='regions')navigate('regions',{zone:d.zone});else{const y=$('.rgn-scroll')?.scrollTop||0;focusZone=d.zone;render();const scroller=$('.rgn-scroll');if(scroller)scroller.scrollTop=y;if(innerWidth<700)$('.rgn-details')?.scrollIntoView({block:'center'});}return;}
 if(d.regionTab){regionTab=d.regionTab;focusZone=null;render();return;}
 if(d.related){const r=results.regions.find(r=>r.id===d.related);if(r)navigate('cases',{filter:'related',related:r.caseIds});return;}
 if(d.metric){if(d.metric==='repeat')navigate('regions',{regionTab:'repeat'});else navigate('queue',{filter:d.metric});return;}
 if(d.filter){activeFilter=d.filter;render();return;}
 if(d.alertKind){navigate('alerts');alertFilter=d.alertKind;render();return;}
 if(d.alertFilter){alertFilter=d.alertFilter;render();return;}
 if(d.alertOpen){const a=results.alerts.find(a=>a.id===d.alertOpen);if(a){if(a.type==='repeat')navigate('cases',{filter:'related',related:a.caseIds});else openCase(a.caseId);}return;}
 if(d.ack){ack.has(d.ack)?ack.delete(d.ack):ack.add(d.ack);persist(readKey(),[...ack]);render();return;}
 if(d.action==='notify'){await deviceSetting();return;}
 if(d.action==='refresh'){await refresh();if($('#connection').hidden)message('자료를 새로 확인했습니다.');return;}
 if(d.action==='logout'){try{await api('logout','POST',{});signedOut();}catch(err){message(err.message);}return;}
 if(b.id==='menu-toggle'){menu(!document.body.classList.contains('nav-open'));return;}if(b.id==='veil'){menu(false);}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape')menu(false);});
$('#login-form').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget;form.querySelector('button').disabled=true;try{session=await api('login','POST',{username:form.elements.username.value,password:form.elements.password.value});form.reset();$('#login-msg').textContent='';start();}catch(err){$('#login-msg').textContent=err.message;}finally{form.querySelector('button').disabled=false;}});
async function init(){
 $('#menu-toggle').innerHTML=ic('menu',21);
 {try{const state=await api('session');if(state.authenticated){session=state;start();}else{signedOut();if(!state.configured)$('#login-msg').textContent='서버에서 기관 관리자 계정을 설정해 주세요.';}}catch(err){signedOut();$('#login-msg').textContent=err.message;}}
}
window.addEventListener('focus',()=>{if(!demo&&session&&!fetchBusy)refresh({quiet:true});});
window.addEventListener('storage',e=>{if(!demo&&!session)return;if(e.key===readKey()){ack=new Set(read(readKey(),[]));render();}});
setInterval(()=>{if(!demo&&session&&!fetchBusy)refresh({quiet:true});},15000);
const desk=createInbox({ic,esc:safe,getRows:()=>raw,demo,render,notify:message,refresh,openCase,saveMessage:saveThread,saveNote:saveManagement,formatDate:dateString,stateNames});
init();
