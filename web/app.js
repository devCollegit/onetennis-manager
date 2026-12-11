"use strict";
const STATUS={pending:"미기록",present:"출석",absent:"결석",member_cancel:"회원 취소",coach_cancel:"코치 취소",makeup:"보강"};
const COACH={"coach-a":"코치 A","coach-b":"코치 B",admin:"운영자"};
const DAYS=["월","화","수","목","금"].map((label,i)=>({label,date:"2026-12-"+(14+i)}));
const KEY="one-tennis-demo-v1";
function seed(){ return {
  "members": [
    {
      "id": "m1",
      "name": "가상회원 가람",
      "coach": "coach-a",
      "remaining": 4,
      "nextRenewal": "2026-12-28",
      "paid": true
    },
    {
      "id": "m2",
      "name": "가상회원 나래",
      "coach": "coach-a",
      "remaining": 2,
      "nextRenewal": "2026-12-18",
      "paid": false
    },
    {
      "id": "m3",
      "name": "가상회원 다온",
      "coach": "coach-b",
      "remaining": 5,
      "nextRenewal": "2027-01-05",
      "paid": true
    },
    {
      "id": "m4",
      "name": "가상회원 라온",
      "coach": "coach-b",
      "remaining": 0,
      "nextRenewal": "2026-12-18",
      "paid": false
    },
    {
      "id": "m5",
      "name": "가상회원 마루",
      "coach": "coach-a",
      "remaining": 1,
      "nextRenewal": "2026-12-21",
      "paid": true
    }
  ],
  "slots": [
    {
      "id": "s1",
      "date": "2026-12-14",
      "time": "18:00",
      "duration": 40,
      "court": "1코트",
      "coach": "coach-a",
      "title": "입문 그룹 레슨",
      "members": [
        {
          "id": "m1",
          "status": "pending",
          "deducted": false
        },
        {
          "id": "m2",
          "status": "pending",
          "deducted": false
        }
      ]
    },
    {
      "id": "s2",
      "date": "2026-12-14",
      "time": "19:00",
      "duration": 40,
      "court": "2코트",
      "coach": "coach-b",
      "title": "저녁 그룹 레슨",
      "members": [
        {
          "id": "m3",
          "status": "pending",
          "deducted": false
        },
        {
          "id": "m4",
          "status": "pending",
          "deducted": false
        }
      ]
    },
    {
      "id": "s3",
      "date": "2026-12-16",
      "time": "18:00",
      "duration": 20,
      "court": "1코트",
      "coach": "coach-a",
      "title": "개인 레슨",
      "members": [
        {
          "id": "m1",
          "status": "pending",
          "deducted": false
        }
      ]
    },
    {
      "id": "s4",
      "date": "2026-12-16",
      "time": "19:00",
      "duration": 40,
      "court": "2코트",
      "coach": "coach-b",
      "title": "저녁 그룹 레슨",
      "members": [
        {
          "id": "m3",
          "status": "pending",
          "deducted": false
        },
        {
          "id": "m4",
          "status": "pending",
          "deducted": false
        }
      ]
    }
  ]
}; }
function scope(data,role){
  const allowed=c=>role==="admin"||role===c;
  const byId=Object.fromEntries(data.members.map(m=>[m.id,m]));
  return {role,slots:data.slots.filter(s=>allowed(s.coach)).map(s=>({...s,members:s.members.map(m=>({...m,name:byId[m.id].name,remaining:byId[m.id].remaining}))})),
    members:data.members.filter(m=>allowed(m.coach)).map(({paid,...m})=>{const member={...m,lessonNote:typeof m.lessonNote==="string"?m.lessonNote:""};return role==="admin"?{...member,paid}:member;}),
    ...(role==="admin"?{history:Array.isArray(data.history)?data.history.slice(0,20):[]}:{})};
}
function applyAttendance(data,role,{slotId,memberId,status,deducted}){
  const slot=data.slots.find(s=>s.id===slotId);
  const person=data.members.find(m=>m.id===memberId);
  const row=slot?.members.find(m=>m.id===memberId);
  if(!slot||!person||!row||(role!=="admin"&&(slot.coach!==role||person.coach!==role))) throw new Error("이 수업의 회원을 수정할 수 없습니다.");
  if(!Object.prototype.hasOwnProperty.call(STATUS,status)||typeof deducted!=="boolean") throw new Error("출결과 차감 값을 확인해 주세요.");
  if(deducted&&status==="pending") throw new Error("출결을 먼저 정해 주세요.");
  const next=person.remaining+Number(row.deducted)-Number(deducted);
  if(next<0) throw new Error("남은 수강권이 없어 차감할 수 없습니다.");
  if(row.status!==status||row.deducted!==deducted){
    const event={slotId,memberId,beforeStatus:row.status,afterStatus:status,beforeDeducted:row.deducted,afterDeducted:deducted,balanceDelta:next-person.remaining,at:new Date().toISOString()};
    data.history=[event,...(Array.isArray(data.history)?data.history:[])].slice(0,20);
  }
  person.remaining=next; row.status=status; row.deducted=deducted;
  return scope(data,role);
}
function normalizeLessonNote(value){
  if(typeof value!=="string")throw new Error("레슨 메모는 문자로 입력해 주세요.");
  const note=value.trim();
  if([...note].length>120)throw new Error("레슨 메모는 120자 이내로 입력해 주세요.");
  return note;
}
function applyMemberNote(data,role,{memberId,lessonNote}){
  const member=data.members.find(m=>m.id===memberId);
  if(!member||(role!=="admin"&&member.coach!==role))throw new Error("이 회원의 메모를 수정할 수 없습니다.");
  member.lessonNote=normalizeLessonNote(lessonNote);
  return scope(data,role);
}
if(typeof module!=="undefined"&&module.exports){module.exports={seed,scope,applyAttendance,applyMemberNote,normalizeLessonNote};}
if(typeof document!=="undefined"){
const browserMode=document.documentElement.dataset.mode==="browser";
const $=id=>document.getElementById(id);
const role=$("role");
let date=DAYS[0].date, view="schedule", state=null, busy=false, revision=0, memory=seed();
const drafts=new Map();
let memberEdit=null;
const rowKey=(slot,member)=>JSON.stringify([slot,member]);
function readRow(form){
 return {slotId:form.dataset.slot,memberId:form.dataset.member,status:form.elements.status.value,deducted:form.elements.deducted.checked};
}
function storedRow(data){return state?.slots.find(s=>s.id===data.slotId)?.members.find(m=>m.id===data.memberId);}
function draftNote(saved,draft){
 if(!draft)return "";
 if(draft.deducted&&draft.status==="pending")return "저장 전 변경 · 차감하려면 출결을 먼저 선택하세요";
 const next=saved.remaining+Number(saved.deducted)-Number(draft.deducted);
 if(next<0)return "저장 전 변경 · 잔여 0회 (차감할 수 없음)";
 return "저장 전 변경 · 저장 후 예상 잔여 "+next+"회";
}
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"})[c]);
function stateError(e){$("error").textContent=e?.message||"다시 시도해 주세요.";$("error").hidden=false;}
function clear(){ $("error").hidden=true;$("notice").textContent="";}
function fromBrowser(){
  let raw=null;try{raw=localStorage.getItem(KEY);}catch{}
  if(raw){try{const parsed=JSON.parse(raw);if(Array.isArray(parsed.members)&&Array.isArray(parsed.slots))return parsed;}catch{}}
  return memory;
}
function toBrowser(data){memory=data;try{localStorage.setItem(KEY,JSON.stringify(data));}catch{}}
async function request(kind,body){
  const selected=role.value;
  if(browserMode){
    const data=fromBrowser();
    if(kind==="state") return scope(data,selected);
    const updated=kind==="member-note"?applyMemberNote(data,selected,body):applyAttendance(data,selected,body); toBrowser(data); return updated;
  }
  const options=body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{cache:"no-store"};
  const res=await fetch("api/"+kind+"?role="+encodeURIComponent(selected),options);
  let data;
  try{data=await res.json();}catch{throw new Error("데모 서버 응답을 읽지 못했습니다.");}
  if(!res.ok) throw new Error(data.error||"저장하지 못했습니다.");
  return data;
}
function switchView(v){
  view=v;
  for(const b of document.querySelectorAll("[data-view]"))b.setAttribute("aria-pressed",String(b.dataset.view===v));
  $("schedule").hidden=v!=="schedule"; $("members").hidden=v!=="members";
  clear();render();
}
function renderMembers(){
 const query=$("memberSearch")?.value?.trim().toLocaleLowerCase("ko")||"";
 const scopeLabel=$("memberScope");
 if(scopeLabel)scopeLabel.textContent=!state?"표시 범위를 불러오는 중입니다.":state.role==="admin"?"운영자 체험 · 전체 회원 · 결제 여부 표시":(COACH[state.role]||"코치")+" 체험 · 담당 회원만 표시";
 const matches=(state?.members??[]).filter(m=>m.id===memberEdit?.id||m.name.toLocaleLowerCase("ko").includes(query));
 $("memberList").innerHTML=!state?'<p class="empty">회원 목록을 불러오는 중입니다.</p>':!matches.length?'<p class="empty">'+(query?"검색에 맞는 회원이 없습니다.":"표시할 회원이 없습니다.")+'</p>':matches.map(m=>{
  const editing=memberEdit?.id===m.id, id=esc("member-note-"+m.id);
  const current=typeof m.lessonNote==="string"?m.lessonNote:"";
  return '<article class="member"><div><strong>'+esc(m.name)+'</strong><p>'+esc(COACH[m.coach]||m.coach)+' · 재등록 예정 '+esc(m.nextRenewal||"미정")+'</p></div><div class="member-data"><span class="pill">잔여 '+esc(m.remaining)+'회</span>'+(typeof m.paid==='boolean'?'<span class="pill">'+(m.paid?'결제 기록 있음':'결제 확인 필요')+'</span>':'')+'</div>'+
   (editing?'<form class="member-note" data-member-note="'+esc(m.id)+'"><label for="'+id+'">레슨 메모 수정</label><textarea id="'+id+'" name="lessonNote" rows="3" aria-describedby="memberNoteHint">'+esc(memberEdit.text)+'</textarea><small id="memberNoteHint">120자까지. 비운 채 저장하면 메모가 지워집니다. 실제 개인정보는 입력하지 마세요.</small><div class="member-actions"><button type="submit" class="save">메모 저장</button><button type="button" class="secondary" data-edit-note="cancel">편집 취소</button></div></form>':
   '<div class="member-note"><p><strong>레슨 메모</strong> <span>'+esc(current||"등록된 메모 없음")+'</span></p><button class="secondary" type="button" data-edit-note="open" data-member="'+esc(m.id)+'"'+(memberEdit?' disabled':'')+'>메모 수정</button></div>')+'</article>';
 }).join("");
}
function render(){
 const active=(state?.slots??[]).filter(x=>x.date===date);
 $("dates").innerHTML=DAYS.map(d=>'<button type="button" data-date="'+d.date+'" aria-pressed="'+(date===d.date)+'">'+Number(d.date.slice(-2))+'일 '+d.label+'</button>').join("");
 const stats=active.flatMap(s=>s.members);
 $("metrics").innerHTML=[["수업",active.length],["미기록",stats.filter(m=>m.status==="pending").length],["차감 처리",stats.filter(m=>m.deducted).length]].map(([a,b])=>'<div class="metric">'+a+'<strong>'+b+'건</strong></div>').join("");
 $("slots").innerHTML=!state ? '<p class="empty">시간표를 불러오는 중입니다.</p>' : !active.length?'<p class="empty">이 날짜에 표시할 수업이 없습니다.</p>': active.map(s=>'<article class="slot"><div class="slot-head"><div><h3>'+esc(s.time)+' · '+esc(s.title)+'</h3><p>'+esc(s.court)+' · '+esc(COACH[s.coach]||s.coach)+'</p></div><span class="pill">'+esc(s.duration)+'분</span></div>'+s.members.map(m=>{
   const id=esc(s.id+"-"+m.id);
   const draft=drafts.get(rowKey(s.id,m.id)), edit=draft??m;
   return '<form class="person" data-attendance data-slot="'+esc(s.id)+'" data-member="'+esc(m.id)+'"><div><strong>'+esc(m.name)+'</strong><p>잔여 <b>'+esc(m.remaining)+'</b>회 · '+(m.deducted?'1회 차감됨':'차감 없음')+'</p><small class="draft-note" aria-live="polite" aria-atomic="true">'+esc(draftNote(m,draft))+'</small></div><select aria-label="'+esc(m.name)+' 출결" name="status">'+Object.entries(STATUS).map(([k,v])=>'<option value="'+k+'" '+(k===edit.status?'selected':'')+'>'+v+'</option>').join("")+'</select><label for="'+id+'"><input id="'+id+'" type="checkbox" name="deducted" '+(edit.deducted?'checked':'')+'> 1회 차감</label><button type="submit" class="save">저장</button></form>';
 }).join("")+'</article>').join("");
 renderMembers();
 const history=$("attendanceHistory"), list=$("historyList");
 if(history&&list){
  history.hidden=!Array.isArray(state?.history);
  list.innerHTML=history.hidden?"":!state.history.length?'<p class="empty">아직 변경 이력이 없습니다.</p>':'<ol class="history-list">'+state.history.map(h=>{
   const member=state.members.find(m=>m.id===h.memberId), slot=state.slots.find(s=>s.id===h.slotId);
   const at=new Date(h.at);
   const when=Number.isNaN(at.valueOf())?"":new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}).format(at);
   const delta=h.balanceDelta<0?"1회 차감":h.balanceDelta>0?"1회 복구":"잔여 변동 없음";
   return '<li><div><strong>'+esc(member?.name||"가상 회원")+'</strong> <span>'+esc(slot?slot.date.slice(5)+' '+slot.time:"")+'</span></div><div>'+esc(STATUS[h.beforeStatus]||"미기록")+' → '+esc(STATUS[h.afterStatus]||"미기록")+' · '+delta+'</div><small>'+esc(when)+'</small></li>';
  }).join("")+'</ol>';
 }
}
async function refresh(){
 const rev=++revision;clear();state=null;render();
 try{const data=await request("state");if(rev!==revision)return;state=data;render();}
 catch(e){if(rev===revision){$("slots").innerHTML='<p class="empty">시간표를 불러오지 못했습니다.</p>';stateError(e);}}
}
role.addEventListener("change",()=>{
 if(busy||memberEdit){
  if(state)role.value=state.role;
  if(memberEdit)stateError(new Error("레슨 메모를 저장하거나 편집을 취소한 뒤 역할을 바꿔 주세요."));
  return;
 }
 drafts.clear();if($("memberSearch"))$("memberSearch").value="";refresh();
});
const memberList=$("memberList");
if($("memberSearch"))$("memberSearch").addEventListener("input",()=>{if(!busy)renderMembers();});
if(memberList){
 memberList.addEventListener("click",e=>{
  const button=e.target.closest("[data-edit-note]");if(!button||busy)return;
  if(button.dataset.editNote==="cancel"&&memberEdit){
   memberEdit=null;clear();renderMembers();return;
  }
  const m=state?.members?.find(m=>m.id===button.dataset.member);
  if(button.dataset.editNote!=="open"||!m||memberEdit)return;
  memberEdit={id:m.id,text:m.lessonNote||""};clear();renderMembers();
  $("member-note-"+m.id)?.focus();
 });
 memberList.addEventListener("input",e=>{
  const f=e.target.closest("[data-member-note]");
  if(f&&memberEdit?.id===f.dataset.memberNote&&e.target.name==="lessonNote")memberEdit.text=e.target.value;
 });
 memberList.addEventListener("submit",async e=>{
  const f=e.target.closest("[data-member-note]");if(!f)return;e.preventDefault();
  if(busy||memberEdit?.id!==f.dataset.memberNote)return;
  memberEdit.text=f.elements.lessonNote.value;clear();
  let lessonNote;
  try{lessonNote=normalizeLessonNote(memberEdit.text);}catch(err){stateError(err);return;}
  busy=true;role.disabled=true;
  if($("memberSearch"))$("memberSearch").disabled=true;
  for(const control of f.elements)control.disabled=true;
  try{state=await request("member-note",{memberId:memberEdit.id,lessonNote});memberEdit=null;render();$("notice").textContent=lessonNote?"레슨 메모를 저장했습니다.":"레슨 메모를 지웠습니다.";}
  catch(err){stateError(err);for(const control of f.elements)control.disabled=false;}
  finally{busy=false;role.disabled=false;if($("memberSearch"))$("memberSearch").disabled=false;}
 });
}
document.querySelector(".tabs").addEventListener("click",e=>{if(busy)return;const b=e.target.closest("[data-view]");if(b)switchView(b.dataset.view);});
$("dates").addEventListener("click",e=>{if(busy)return;const b=e.target.closest("[data-date]");if(b){date=b.dataset.date;clear();render();$("dates").querySelector("[aria-pressed=true]").focus();}});
$("slots").addEventListener("change",e=>{
 const form=e.target.closest("[data-attendance]");if(!form)return;
 const data=readRow(form), before=storedRow(data);
 if(!before)return;
 const key=rowKey(data.slotId,data.memberId);
 const changed=data.status!==before.status||data.deducted!==before.deducted;
 if(changed)drafts.set(key,data);else drafts.delete(key);
 form.querySelector(".draft-note").textContent=draftNote(before,changed?data:null);
});
$("slots").addEventListener("submit",async e=>{
 const form=e.target.closest("[data-attendance]");if(!form)return;e.preventDefault();
 if(busy)return;
 const data=readRow(form), before=storedRow(data);
 clear();
 if(data.deducted&&data.status==="pending"){stateError(new Error("먼저 출결을 선택해 주세요."));return;}
 busy=true;role.disabled=true;
 for(const control of form.elements)control.disabled=true;
 try{state=await request("attendance",data);drafts.delete(rowKey(data.slotId,data.memberId));render();$("notice").textContent=before?.deducted&&!data.deducted?"저장했습니다. 이전 차감 1회를 되돌렸습니다.":data.deducted&&!before?.deducted?"출결을 저장하고 수강권 1회를 차감했습니다.":"출결을 저장했습니다."; }
 catch(e){stateError(e);for(const control of form.elements)control.disabled=false;}
 finally{busy=false;role.disabled=false;}
});
$("modeLabel").textContent=browserMode?"저장은 지금 사용 중인 브라우저에만 반영됩니다.":"SQLite 가상 데이터에 저장합니다. 역할 선택은 실제 로그인 기능이 아닙니다.";
if(browserMode){
 $("reset").hidden=false;$("reset").addEventListener("click",()=>{
   if(busy||!window.confirm("이 브라우저의 가상 출결과 레슨 메모를 초기화할까요?"))return;
   drafts.clear();memberEdit=null;toBrowser(seed());refresh();
 });
}
refresh();
}
