import {conversation,sortedConversations,templates,labels} from './conversation-model.mjs';
export function createInbox({ic,esc,getRows,demo,render,notify,refresh,openCase,saveMessage,saveNote,formatDate,stateNames}) {
 const modes=['needs','waiting','done'];
 const icons={needs:'messages-square',waiting:'clock-3',done:'circle-check'};
 let filter='needs',query='',sort='work',active=null,channel='public',mobileOpen=false;
 const drafts=new Map();
 const find=id=>getRows().find(r=>r.id===id);
 const shortTime=at=>formatDate(at,{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const clock=at=>formatDate(at,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const day=at=>formatDate(at,{month:'long',day:'numeric'});
 const stateText=c=>c.incoming?'시민 회신 도착':c.state==='needs'?'첫 안내 필요':labels[c.state];
 const $=q=>document.querySelector(q);
 function getDraft(id){
  if(!drafts.has(id))drafts.set(id,{reply:'',note:'',kind:'reply',requestId:null,revision:null,noteRevision:null});
  return drafts.get(id);
 }
 function reset(){drafts.clear();active=null;query='';filter='needs';channel='public';mobileOpen=false;}
 function counts(){const n={needs:0,waiting:0,done:0};for(const r of getRows())n[conversation(r).state]++;return n;}
 function mark(state,text){return `<span class="ci-mark ${state}">${esc(text||labels[state])}</span>`;}
 function stats(){
  const n=counts();
  return `<div class="ci-counts" aria-label="대화 상태별 필터">${modes.map((key,i)=>`<button class="ci-count ci-count-${key} ${filter===key?'chosen':''}" aria-pressed="${filter===key}" data-cf="${key}"><span class="ci-count-icon">${ic(icons[key],21)}</span><span><b>${labels[key]}</b><small>${['첫 안내 또는 시민 회신 확인','추가 정보를 요청한 대화','마지막으로 기관이 답한 대화'][i]}</small></span><strong>${n[key]}<small>건</small></strong></button>`).join('')}</div>`;
 }
 function listItem(c){
  const d=drafts.get(c.row.id);
  return `<button class="ci-item ${active===c.row.id?'selected':''}" data-select="${esc(c.row.id)}" aria-pressed="${active===c.row.id}">
  <span class="ci-itemmeta">${mark(c.state,stateText(c))}<time>${shortTime(c.lastAt)}</time></span><b>${esc(c.row.title)}</b>
  <span class="ci-snippet">${d?.reply||d?.note?'<em>임시 작성</em> ':''}${esc(c.last?.body||c.row.summary||'접수 내용을 확인해 주세요.')}</span>
  <span class="ci-location">${ic('map-pin',12)} ${esc(c.row.region||'위치 확인 필요')}</span></button>`;
 }
 function messageBubble(m){
  const agency=m.author==='agency';
  return `<article class="ci-bubble ${agency?'agency':'citizen'}"><div><b>${agency?'기관 담당자':'제보 시민'}</b><time>${esc(shortTime(m.at))}</time>${m.kind==='request'?'<span>추가 정보 요청</span>':''}</div><p>${esc(m.body)}</p></article>`;
 }
 function thread(c){
  if(!c.messages.length)return `<div class="ci-emptychat">${ic('message-circle',21)}<div><b>첫 안내를 기다리고 있습니다.</b><p>현장 사진과 접수 요약을 확인한 뒤 시민에게 답변하세요.</p></div></div>`;
  return c.messages.map(messageBubble).join('');
 }
 function composer(c){
  const row=c.row,d=getDraft(row.id),internal=channel==='note';
  const text=internal?d.note:d.reply;
  return `<section class="ci-composer ${internal?'internal':''}">
   <div class="ci-composer-tabs" aria-label="작성 대상"><button data-channel="public" class="${!internal?'on':''}" aria-pressed="${!internal}">${ic('send',15)}시민 대화</button><button data-channel="note" class="${internal?'on':''}" aria-pressed="${internal}">${ic('lock-keyhole',15)}내부 메모</button></div>
   <div class="ci-compose-body"><div class="ci-compose-options">${internal?`<strong class="ci-privacy">${ic('lock-keyhole',15)}담당자끼리 공유하는 기관 내부 메모</strong>`:`<label class="ci-select-label">답변 유형 <select id="ci-kind" aria-label="답변 유형"><option value="reply" ${d.kind==='reply'?'selected':''}>일반 안내</option><option value="request" ${d.kind==='request'?'selected':''}>추가 정보 요청</option></select></label><label class="ci-template">${ic('book-open-text',15)}<select id="ci-template" aria-label="답변 문구 삽입"><option value="">자주 쓰는 문구</option>${templates(row).map(t=>`<option value="${t.id}">${t.title}</option>`).join('')}</select></label>`}</div>
   <textarea id="ci-text" aria-label="${internal?'내부 메모 입력':'시민 답변 입력'}" maxlength="${internal?2000:500}" placeholder="${internal?'다음 담당자가 알아야 할 확인 사항을 기록하세요.':'시민에게 전달할 진행 상황이나 질문을 10자 이상 작성하세요.'}">${esc(text)}</textarea>
   <div class="ci-sendbar"><span>${ic(internal?'shield-check':'contact-round',14)}${internal?'내부 처리 이력에만 저장':'제보자 본인 접수증에 표시'}</span><div><small id="ci-length">${text.length} / ${internal?2000:500}</small><button class="ci-primary" data-op="${internal?'note':'preview'}" ${text.trim().length<(internal?2:10)?'disabled':''}>${ic(internal?'lock-keyhole':'eye',16)}${internal?'내부 메모 저장':'미리보기 · 전달'}</button></div></div>
   </div></section>`;
 }
 function reader(c){
  if(!c)return `<div class="ci-reader ci-reader-empty"><div>${ic('inbox',31)}<h2>표시할 대화가 없습니다.</h2><p>다른 상태를 선택하거나 검색어를 바꿔 보세요.</p></div></div>`;
  const row=c.row;
  const photo=demo&&Number.isInteger(row.demoPhoto)?`<span class="ci-photo photo" style="background-position:${row.demoPhoto%3*50}% ${Math.floor(row.demoPhoto/3)*100}%"></span>`:ic('camera',21);
  const notes=[...(row.management.history||[])].filter(e=>e.note).reverse();
  const messages=channel==='note'?`<div class="ci-notes" id="ci-history"><div class="ci-note-caption">${ic('lock-keyhole',15)} 기관 내부 메모 · 시민 접수증에는 표시되지 않습니다.</div>${notes.length?notes.map(e=>`<article><div><b>${esc(e.department||'기관 담당자')}</b><time>${esc(shortTime(e.at))}</time></div><p>${esc(e.note)}</p></article>`).join(''):'<p class="ci-nonenote">첫 내부 메모를 남길 수 있습니다.</p>'}</div>`:`<div class="ci-thread" id="ci-history" tabindex="0" aria-label="시민과 기관의 대화">${thread(c)}</div>`;
  return `<div class="ci-reader"><button class="ci-back" data-op="list">${ic('list',16)}대화 목록</button>
  <div class="ci-casehead"><div class="ci-ref">${mark(c.state,stateText(c))}<span>${esc(row.submission?.reference||row.id)}</span></div>
  <div class="ci-subject"><h2>${esc(row.title)}</h2><button data-op="receipt" class="ci-quiet" title="시민 접수증의 대화 보기">${ic('contact-round',16)}접수증 보기</button></div>
  <div class="ci-casemeta"><span>${ic('map-pin',14)}${esc(row.region||'위치 확인 필요')}</span><span>${ic('building-2',14)}${esc(row.management.department||'담당 부서 미배정')}</span>${row.management.status==='unassigned'&&!row.management.department?'':`<span>${esc(stateNames[row.management.status]||'')}</span>`}</div></div>
  <button class="ci-context" data-op="detail">${photo}<span><b>현장 접수 요약</b><small>${esc(row.summary||row.description||row.title)}</small></span><em>민원 상세</em></button>
  ${messages}${composer(c)}</div>`;
 }
 function html(){
  const all=getRows(),list=sortedConversations(all,filter,query,sort);
  if(!list.some(c=>c.row.id===active)){active=list[0]?.row.id??null;channel='public';}
  const current=list.find(c=>c.row.id===active);
  return `<div class="ci-root ${mobileOpen?'show-reader':''}"><div class="page-head ci-head"><div><h1>시민 소통함</h1><p>기다리는 시민의 질문을 확인하고, 접수증으로 답변을 전달하세요.</p></div><button class="button" data-action="refresh">${ic('refresh-cw',15)}새로고침</button></div>
  ${stats()}<div class="ci-work"><aside class="ci-queue"><div class="ci-qhead"><div><h2>대화 목록 <small>${list.length}</small></h2><button class="ci-all ${filter==='all'?'on':''}" data-cf="all">전체 ${all.length}건</button></div>
  <label class="ci-search">${ic('search',15)}<input type="search" id="ci-query" aria-label="대화 검색" value="${esc(query)}" placeholder="제목, 접수번호, 대화 검색"></label>
  <div class="ci-sort"><span>${filter==='all'?'전체 대화':labels[filter]}</span><select id="ci-sort" aria-label="대화 정렬"><option value="work" ${sort==='work'?'selected':''}>회신 우선순</option><option value="recent" ${sort==='recent'?'selected':''}>최근 활동순</option></select></div></div>
  <div class="ci-items">${list.length?list.map(listItem).join(''):'<p class="ci-nonenote">검색 결과가 없습니다.</p>'}</div></aside>${reader(current)}</div></div>`;
 }
 function syncEditor(){
  const field=$('#ci-text');if(!field||!active)return;
  const c=conversation(find(active));const d=getDraft(active);const internal=channel==='note';
  if(internal){if(d.note!==field.value&&d.noteRevision===null)d.noteRevision=c.row.management.revision;d.note=field.value;}
  else if(d.reply!==field.value){if(d.revision===null)d.revision=c.threadRevision;d.reply=field.value;d.requestId=null;}
  $('#ci-length').textContent=`${field.value.length} / ${internal?2000:500}`;
  const send=$('.ci-sendbar button');if(send)send.disabled=field.value.trim().length<(internal?2:10);
 }
 function renderKeep(){
  const listScroll=$('.ci-items')?.scrollTop??0;const history=$('#ci-history');const oldScroll=history?.scrollTop??0;const atEnd=!history||history.scrollTop+history.clientHeight>=history.scrollHeight-3;
  const id=document.activeElement?.id;const field=id==='ci-text'||id==='ci-query'?document.activeElement:null;
  const start=field?.selectionStart,end=field?.selectionEnd;render();
  if($('.ci-items'))$('.ci-items').scrollTop=listScroll;
  if($('#ci-history'))$('#ci-history').scrollTop=atEnd?$('#ci-history').scrollHeight:oldScroll;
  if(field&&document.getElementById(id)){const f=document.getElementById(id);f.focus({preventScroll:true});f.setSelectionRange(start,end);}
 }
 function modal(title,inner){
  const d=document.createElement('dialog');d.className='ci-dialog';d.setAttribute('aria-label',title);
  d.innerHTML=`<header><h2>${title}</h2><button type="button" aria-label="닫기" data-dismiss>${ic('x',20)}</button></header>${inner}`;document.body.append(d);
  d.querySelector('[data-dismiss]').onclick=()=>d.close();d.addEventListener('close',()=>d.remove(),{once:true});d.showModal();return d;
 }
 function moveTo(row,chosen){filter=chosen||conversation(row).state;active=row.id;query='';mobileOpen=true;channel='public';render();}
 function preview(row){
  const d=getDraft(row.id);if(d.reply.trim().length<10)return;
  const snapshot={body:d.reply.trim(),kind:d.kind,requestId:d.requestId||(d.requestId=crypto.randomUUID()),threadRevision:d.revision??conversation(row).threadRevision};
  const win=modal('시민 답변 미리보기',`<div class="ci-dialog-body"><p class="ci-recipient">${ic('contact-round',17)} 받는 곳 <b>이 민원을 보낸 시민의 접수증</b></p>
   <div class="ci-preview-card"><div class="ci-preview-brand">${ic('shield-check',16)} K-ROAD 기관 안내</div><h3>${esc(row.title)}</h3><small>${esc(row.submission.reference)}</small><div class="ci-preview-msg"><b>${snapshot.kind==='request'?'추가 정보 요청':'기관 답변'}</b><p>${esc(snapshot.body)}</p></div></div><p class="ci-hint">${snapshot.kind==='request'?'전달 후 이 대화는 ‘시민 회신 대기’로 이동합니다.':'전달 후 이 대화는 ‘안내 완료’로 이동합니다.'}</p><p class="ci-error" role="alert"></p></div>
   <footer><button class="button" data-edit>다시 작성</button><button class="ci-primary" data-deliver>${ic('send',16)}${snapshot.kind==='request'?'요청 전달':'답변 전달'}</button></footer>`);
  win.querySelector('[data-edit]').onclick=()=>win.close();
  const confirm=win.querySelector('[data-deliver]');confirm.onclick=async()=>{
   confirm.disabled=true;
   try{
    const updated=await saveMessage(row.id,'agency',snapshot);drafts.set(row.id,{...d,reply:'',kind:'reply',revision:null,requestId:null});
    win.close();moveTo(updated);notify(demo?'예시 시민 접수증에 전달했습니다.':'제보자 접수증에 전달했습니다.');
   }catch(err){
    if(!win.isConnected)return;
    if(err.status===409){await refresh({quiet:true});d.revision=null;d.requestId=null;win.close();d.revision=conversation(find(row.id)||row).threadRevision;notify('대화가 변경됐습니다. 최신 메시지와 작성 중인 답변을 확인해 주세요.');}
    else{win.querySelector('.ci-error').textContent=err.message||'전달하지 못했습니다. 다시 시도해 주세요.';confirm.disabled=false;}
   }
  };
 }
 async function internalNote(row,button){
  const d=getDraft(row.id);if(d.note.trim().length<2)return;button.disabled=true;
  try{
   const p={revision:d.noteRevision??row.management.revision,status:row.management.status,department:row.management.department||'',assignee:row.management.assignee||'',note:d.note.trim(),publish:false,publicMessage:''};
   await saveNote(row,p);d.note='';d.noteRevision=null;render();notify('관리자 전용 메모를 저장했습니다.');
  }catch(err){if(err.status===409||err.code==='CASE_VERSION_CONFLICT'){await refresh({quiet:true});d.noteRevision=find(row.id)?.management?.revision??null;}notify(err.message||'저장하지 못했습니다.');if(button.isConnected)button.disabled=false;}
 }
 function receipt(row){
  const c=conversation(row);
  modal('시민 접수증 미리보기',`<div class="ci-dialog-body"><div class="ci-preview-card"><div class="ci-preview-brand">${ic('contact-round',17)} 내가 보낸 제보</div><h3>${esc(row.title)}</h3><small>${esc(row.submission.reference)}</small><div class="ci-receipt-log">${c.messages.length?c.messages.map(messageBubble).join(''):'<p>아직 전달받은 안내가 없습니다.</p>'}</div></div></div>`);
 }
 function bind(){
  const root=$('.ci-root');if(!root)return;
  const queue=root.querySelector('#ci-query');queue.oninput=()=>{query=queue.value;renderKeep();};
  $('#ci-sort').onchange=e=>{sort=e.target.value;renderKeep();};
  root.onclick=e=>{
   const b=e.target.closest('button');if(!b)return;
   if(b.dataset.cf){filter=b.dataset.cf;active=null;mobileOpen=false;channel='public';render();return;}
   if(b.dataset.select){active=b.dataset.select;mobileOpen=true;channel='public';render();$('#ci-history')?.scrollTo(0,$('#ci-history').scrollHeight);return;}
   if(b.dataset.channel){channel=b.dataset.channel;renderKeep();$('#ci-text')?.focus({preventScroll:true});return;}
   const row=find(active);if(!row)return;
   switch(b.dataset.op){
    case 'list':mobileOpen=false;render();break;
    case 'preview':preview(row);break;
    case 'note':void internalNote(row,b);break;
    case 'detail':openCase(row.id);break;
    case 'receipt':receipt(row);break;
   }
  };
  const text=$('#ci-text');if(!text)return;text.oninput=syncEditor;
  const kind=$('#ci-kind');if(kind)kind.onchange=()=>{const d=getDraft(active);d.kind=kind.value;d.requestId=null;};
  const template=$('#ci-template');if(template)template.onchange=()=>{
   const chosen=templates(find(active)).find(t=>t.id===template.value);if(!chosen)return;
   const next=[text.value.trimEnd(),chosen.body].filter(Boolean).join('\n\n');if(next.length>500){template.value='';return notify('문구를 추가하면 500자를 초과합니다.');}
   text.value=next;getDraft(active).kind=chosen.kind;kind.value=chosen.kind;template.value='';syncEditor();text.focus();
  };
  const log=$('#ci-history');if(log&&channel==='public')log.scrollTop=log.scrollHeight;
 }
 function keepActiveDraft(){
  const row=find(active),d=drafts.get(active);if(!row||!d||(!d.reply&&!d.note)||filter==='all')return;
  const current=conversation(row);if(current.state!==filter)filter=current.state;
 }
 return {html,bind,counts,reset,renderKeep,keepActiveDraft,openFor(id){const row=find(id);if(row)moveTo(row);}};
}
