
function time(value){return Date.parse(value)||0;}
function publicMessages(row){
 const events=(row.thread||[]).filter(e=>['agency','citizen'].includes(e.author)&&typeof e.body==='string').map(e=>({...e,source:'thread'}));
 const published=(row.management?.history||[]).filter(e=>e.published===true&&e.publicMessage).map(e=>({id:e.id,author:'agency',kind:e.publicKind==='request'?'request':'reply',body:e.publicMessage,at:e.at,source:'progress'}));
 const last=row.management?.publicUpdate;
 if(last?.message&&!published.some(e=>e.at===last.updatedAt&&e.body===last.message))published.push({id:'legacy-last',author:'agency',kind:'reply',body:last.message,at:last.updatedAt,source:'progress'});
 const correction=row.reporterCorrection;
 const citizen=correction?.at && (correction.note || correction.topic) ? [{
   id:'correction-'+correction.at, author:'citizen', kind:'reply', at:correction.at,
   body:correction.note || '제보 분야를 수정했습니다.', source:'correction'
 }] : [];
 return [...published,...events,...citizen].sort((a,b)=>time(a.at)-time(b.at));
}
function conversation(row){
 const messages=publicMessages(row);const last=messages.at(-1);const state=!last||last.author==='citizen'?'needs':last.kind==='request'?'waiting':'done';
 let pendingSince=row.receivedAt||row.postedAt;
 if(last?.author==='citizen'){let i=messages.length-1;while(i>0&&messages[i-1].author==='citizen')i--;pendingSince=messages[i].at;}
 return {row,messages,last,state,incoming:last?.author==='citizen',pendingSince,lastAt:last?.at||row.receivedAt||row.postedAt,threadRevision:row.management?.revision??0};
}
function sortedConversations(rows,filter,query,sort){
 const term=query.trim().toLocaleLowerCase();
 return rows.map(conversation).filter(c=>(filter==='all'||filter===c.state)&&(!term||[c.row.title,c.row.region,c.row.submission?.reference,c.row.management?.department,c.last?.body].join(' ').toLocaleLowerCase().includes(term))).sort((a,b)=>{
  if(sort==='recent')return time(b.lastAt)-time(a.lastAt)||a.row.id.localeCompare(b.row.id);
  const bucket=c=>c.incoming?0:c.state==='needs'?1:c.state==='waiting'?2:3;
  return bucket(a)-bucket(b)||(a.state==='needs'&&b.state==='needs'?time(a.pendingSince)-time(b.pendingSince):time(b.lastAt)-time(a.lastAt))||a.row.id.localeCompare(b.row.id);
 });
}
const labels={needs:'답변 필요',waiting:'시민 회신 대기',done:'안내 완료'};
function templates(row){
 const issue=row.topic==='road'?'도로':row.topic==='safety'?'안전':'생활불편';
 return [{id:'receipt',title:'접수 확인',kind:'reply',body:`보내주신 ${issue} 제보와 사진을 확인했습니다. 처리 경과는 이 접수증에서 안내드리겠습니다.`},{id:'where',title:'위치 확인 요청',kind:'request',body:'현장을 찾을 수 있도록 촬영한 위치 근처의 건물이나 도로 이름을 알려주시겠어요? 기억나는 범위에서 답해 주시면 됩니다.'},{id:'more',title:'현장 상황 질문',kind:'request',body:'제보하실 때 보행이나 통행이 어려웠던 지점이 있었나요? 현장에 다시 방문하지 않으셔도 됩니다. 당시 보신 내용만 알려주세요.'},{id:'thanks',title:'회신 확인',kind:'reply',body:'추가로 알려주신 내용을 확인했습니다. 보내주신 설명을 현장 검토에 함께 참고하겠습니다.'}];
}

export {publicMessages,conversation,sortedConversations,labels,templates};
