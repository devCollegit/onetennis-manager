"use strict";
const STATUS={pending:"미기록",present:"출석",absent:"결석",member_cancel:"회원 취소",coach_cancel:"코치 취소",makeup:"보강"};
// 원장 답변(2026-12-14): 출석과 보강 날짜는 횟수를 차감, 결석·당일 취소는 대부분 차감하지 않음. 저장 전 수동 변경 가능.
const DEDUCT_DEFAULT={pending:false,present:true,absent:false,member_cancel:false,coach_cancel:false,makeup:true};
const DEDUCT_POLICY_NOTE="차감 기본값(원장 기준): 출석·보강은 1회 차감, 결석·취소는 차감 없음. 예외는 저장 전 체크를 바꾸세요.";
const COACH={"coach-a":"코치 A","coach-b":"코치 B",admin:"운영자"};
function applyCoachLabels(labels){
 if(!labels)return;
 for(const [k,v] of Object.entries(labels)){if(Object.hasOwn(COACH,k)&&typeof v==="string"&&v)COACH[k]=v;}
 for(const o of document.querySelectorAll("#staffRole option, #role option")){if(COACH[o.value])o.textContent=COACH[o.value];}
}
let DAYS=["월","화","수","목","금"].map((label,i)=>({label,date:"2026-12-"+(14+i)}));
// 서버가 state.days(월~금 ISO)를 주면 시범 주간을 그걸로 바꾼다. 내장 가상 샘플은 12/14 주, 명단 이관은 오늘이 속한 주.
function applyDays(days){
 if(!Array.isArray(days)||days.length!==5||!days.every(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)))return false;
 if(days.every((d,i)=>DAYS[i]&&DAYS[i].date===d))return false;
 DAYS=["월","화","수","목","금"].map((label,i)=>({label,date:days[i]}));
 return true;
}
function dateParts(iso){const [year,month,day]=iso.split("-").map(Number);return {year,month,day};}
function dayLabel(iso){const d=DAYS.find(x=>x.date===iso);return d?dateParts(iso).month+"/"+dateParts(iso).day+"("+d.label+")":iso;}
function fullDate(iso,label){const {year,month,day}=dateParts(iso);return year+"년 "+month+"월 "+day+"일 "+label+"요일";}
function dateRange(first,last){
 const a=dateParts(first),b=dateParts(last);
 const prefix=a.year+"년 "+a.month+"월 ";
 if(a.year===b.year&&a.month===b.month) return prefix+a.day+"~"+b.day+"일";
 const tail=(a.year!==b.year?b.year+"년 ":"")+b.month+"월 "+b.day+"일";
 return prefix+a.day+"일 ~ "+tail;
}
function endTime(time,duration){
 const [h,m]=time.split(":").map(Number);
 const end=h*60+m+duration;
 return [Math.floor(end/60),end%60].map(n=>String(n).padStart(2,"0")).join(":");
}
function daySlots(slots,date){return slots.filter(s=>s.date===date).slice().sort((a,b)=>a.time.localeCompare(b.time)||a.court.localeCompare(b.court));}
const KEY="one-tennis-demo-v1";
const SCHEDULE_PENDING_KEY="one-tennis-pending-member-schedule-v1";
function seed(){ return {
  "members": [
    {
      "id": "m1",
      "name": "가상회원 가람",
      "coach": "coach-a",
      "remaining": 4,
      "nextRenewal": "2026-12-28",
      "paid": true,
      "weekly": 1,
      "passStart": "2026-11-23",
      "lessonMinutes": 40
    },
    {
      "id": "m2",
      "name": "가상회원 나래",
      "coach": "coach-a",
      "remaining": 2,
      "nextRenewal": "2026-12-18",
      "paid": false,
      "weekly": 2,
      "passStart": "2026-11-13",
      "lessonMinutes": 30
    },
    {
      "id": "m3",
      "name": "가상회원 다온",
      "coach": "coach-b",
      "remaining": 5,
      "nextRenewal": "2027-01-05",
      "paid": true,
      "weekly": 2,
      "passStart": "2026-12-01",
      "lessonMinutes": 20
    },
    {
      "id": "m4",
      "name": "가상회원 라온",
      "coach": "coach-b",
      "remaining": 0,
      "nextRenewal": "2026-12-18",
      "paid": false,
      "weekly": 1,
      "passStart": "2026-11-02",
      "lessonMinutes": 20
    },
    {
      "id": "m5",
      "name": "가상회원 마루",
      "coach": "coach-a",
      "remaining": 1,
      "nextRenewal": "2026-12-21",
      "paid": true,
      "weekly": 3,
      "passStart": "2026-11-16",
      "lessonMinutes": 20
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
const STALE_ATTENDANCE="다른 화면에서 이 출결이 먼저 바뀌었습니다. 새로 불러온 값을 확인한 뒤 다시 저장해 주세요.";
function applyAttendance(data,role,{slotId,memberId,status,deducted,expected}){
  const slot=data.slots.find(s=>s.id===slotId);
  const person=data.members.find(m=>m.id===memberId);
  const row=slot?.members.find(m=>m.id===memberId);
  if(!slot||!person||!row||(role!=="admin"&&(slot.coach!==role||person.coach!==role))) throw new Error("이 수업의 회원을 수정할 수 없습니다.");
  if(expected&&(expected.status!==row.status||expected.deducted!==row.deducted)){const e=new Error(STALE_ATTENDANCE);e.status=409;throw e;}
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
const STALE_NOTE="다른 화면에서 이 메모가 먼저 바뀌었습니다. 현재 저장된 메모를 확인한 뒤 다시 저장해 주세요.";
function applyMemberNote(data,role,{memberId,lessonNote,expected}){
  const member=data.members.find(m=>m.id===memberId);
  if(!member||(role!=="admin"&&member.coach!==role))throw new Error("이 회원의 메모를 수정할 수 없습니다.");
  if(typeof expected==="string"&&expected!==(member.lessonNote||"")){const e=new Error(STALE_NOTE);e.status=409;throw e;}
  member.lessonNote=normalizeLessonNote(lessonNote);
  return scope(data,role);
}
// 원장 답변(2026-12-14): 주1회=4회, 주2회=8회, 주3회=12회. 소진 기간 5주는 안내만(잘 지켜지지 않음).
const PASS_PER_WEEKLY=4, PASS_WINDOW_DAYS=35;
// 김수현 전달: 주1회 20·30·40분, 주2회 20·30분, 주3회 20분. 선택지는 모두 열어 두고 안내만 함.
const LESSON_MINUTES=[20,30,40];
function addDays(iso,days){const d=new Date(iso+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
const validISODate=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+"T00:00:00Z"))&&addDays(v,0)===v;
const WEEKDAYS=["월요일","화요일","수요일","목요일","금요일","토요일","일요일"];
function scheduleDateDisplay(iso){
 if(!validISODate(iso))return iso;
 const weekday=(new Date(iso+"T00:00:00Z").getUTCDay()+6)%7;
 return fullDate(iso,WEEKDAYS[weekday].charAt(0))+" ("+iso+")";
}
function scheduleDates(startDate,days,totalSessions){
 if(!validISODate(startDate)||!Array.isArray(days)||!Number.isInteger(totalSessions)||totalSessions<1)return [];
 const weekdays=new Set(days.map(d=>d.weekday));
 const result=[];
 for(let offset=0;result.length<totalSessions&&offset<3660;offset++){
  const date=addDays(startDate,offset), weekday=(new Date(date+"T00:00:00Z").getUTCDay()+6)%7;
  if(weekdays.has(weekday))result.push(date);
 }
 return result;
}
function calendarDaysFor(iso){
 if(DAYS.some(day=>day.date===iso))return DAYS;
 if(!validISODate(iso))return DAYS;
 const offset=(new Date(iso+"T00:00:00Z").getUTCDay()+6)%7, monday=addDays(iso,-offset);
 return Array.from({length:7},(_,i)=>{
  const date=addDays(monday,i),weekday=(new Date(date+"T00:00:00Z").getUTCDay()+6)%7;
  return {date,label:WEEKDAYS[weekday].charAt(0)};
 });
}
function newMemberId(members=[]){
 let id;
 do{id="m-"+Date.now().toString(36)+Math.random().toString(36).slice(2,10);}while(members.some(m=>m.id===id));
 return id.slice(0,32);
}
function passInfo(m){
  const weekly=[1,2,3].includes(m.weekly)?m.weekly:1, start=typeof m.passStart==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(m.passStart)?m.passStart:null;
  const minutes=LESSON_MINUTES.includes(m.lessonMinutes)?m.lessonMinutes:20;
  return {weekly,minutes,size:weekly*PASS_PER_WEEKLY,start,deadline:start?addDays(start,PASS_WINDOW_DAYS):null};
}
function applyMemberPass(data,role,{memberId,startDate,weekly,minutes,added,paid}){
  if(role!=="admin")throw new Error("운영자만 수강권을 시작할 수 있습니다.");
  const member=data.members.find(m=>m.id===memberId);
  if(!member)throw new Error("가상 회원을 찾을 수 없습니다.");
  if(!validISODate(startDate))throw new Error("시작일을 YYYY-MM-DD 형식으로 입력해 주세요.");
  if(![1,2,3].includes(weekly))throw new Error("주당 횟수는 1~3회 중에서 고르세요.");
  if(!LESSON_MINUTES.includes(minutes))throw new Error("레슨 시간은 20·30·40분 중에서 고르세요.");
  if(!Number.isInteger(added)||added<0||added>3*PASS_PER_WEEKLY)throw new Error("추가 횟수는 0~"+(3*PASS_PER_WEEKLY)+"회 사이여야 합니다.");
  if(typeof paid!=="boolean")throw new Error("결제 여부를 확인해 주세요.");
  member.remaining+=added; member.weekly=weekly; member.lessonMinutes=minutes; member.passStart=startDate; member.paid=paid; member.nextRenewal=addDays(startDate,PASS_WINDOW_DAYS);
  return scope(data,role);
}
if(typeof module!=="undefined"&&module.exports){module.exports={seed,scope,applyAttendance,applyMemberNote,applyMemberPass,passInfo,normalizeLessonNote,endTime,daySlots,fullDate,dateRange};}
if(typeof document!=="undefined"){
const browserMode=document.documentElement.dataset.mode==="browser";
const $=id=>document.getElementById(id);
const role=$("role");
const staffSignIn=$("staffSignIn"), staffFeature=!browserMode&&!!staffSignIn;
let staffMode=false, staffChecking=false;
let date=DAYS[0].date, view="dashboard", state=null, busy=false, revision=0, memory=seed();
// 주간 보기·대시보드에서 레슨 하나를 골라 들어오면 그 레슨만 먼저 보여 준다(#4). 날짜를 바꾸거나 "하루 전체 보기"를 누르면 해제.
let focusSlot=null;
const wideQuery=typeof window!=="undefined"&&typeof window.matchMedia==="function"?window.matchMedia("(min-width: 850px)"):null;
let calendarMode=wideQuery?.matches?"week":"day", calendarModeChosen=false;
let memberFilter="all", memberSort="name";
const MEMBER_FILTERS=[["all","전체"],["pending","출결 미기록"],["zero","잔여 0회"],["low","잔여 1회 이하"],["unpaid","결제 확인 필요"],["due","재등록 예정"],["coach-a","코치 A"],["coach-b","코치 B"]];
function memberFacts(m){
 const slots=state?.slots??[];
 const pending=slots.reduce((n,s)=>n+s.members.filter(x=>x.id===m.id&&x.status==="pending").length,0);
 const due=!!(dueData?.members??[]).some(x=>x.id===m.id)||(typeof m.nextRenewal==="string"&&!!m.nextRenewal&&m.nextRenewal<=DAYS.at(-1).date);
 return {pending,due,zero:m.remaining===0,low:m.remaining<=1,unpaid:m.paid===false};
}
function memberMatchesFilter(m,f){
 if(f==="all")return true;
 if(f==="coach-a"||f==="coach-b")return m.coach===f;
 return !!memberFacts(m)[f];
}
function sortMembers(list){
 const by={name:(a,b)=>a.name.localeCompare(b.name,"ko"),remaining:(a,b)=>a.remaining-b.remaining||a.name.localeCompare(b.name,"ko"),
  renewal:(a,b)=>String(a.nextRenewal||"9999").localeCompare(String(b.nextRenewal||"9999"))||a.name.localeCompare(b.name,"ko"),
  coach:(a,b)=>a.coach.localeCompare(b.coach)||a.name.localeCompare(b.name,"ko")};
 return list.slice().sort(by[memberSort]||by.name);
}
// Follow rotation/resize until the user picks a view explicitly.
wideQuery?.addEventListener?.("change",e=>{if(calendarModeChosen||busy)return;calendarMode=e.matches?"week":"day";render();});
const drafts=new Map();
let memberEdit=null, assignmentEdit=null, passEdit=null, memberScheduleEdit=null, staffAccessData=null, staffIssued=null;
let weekOpen=false, weekData=null, weekError=false, weekEpoch=0;
let importPhase="idle", importData=null, importEpoch=0;
let exportReport=null, exportStatus="", exportEpoch=0, exportPhase="idle";
let renewalPhase="idle", renewalData=null, renewalEpoch=0, renewalDays=null, renewalUndoToken=null, renewalUndoOpen=false;
let dueEpoch=0, duePhase="idle", dueData=null;
let renewalHistoryEpoch=0, renewalHistoryPhase="idle", renewalHistoryEntries=[];
const rowKey=(slot,member)=>JSON.stringify([slot,member]);
function readRow(form){
 return {slotId:form.dataset.slot,memberId:form.dataset.member,status:form.elements.status.value,deducted:form.elements.deducted.checked};
}
function attendancePayload(data,before){
 return before?{...data,expected:{status:before.status,deducted:before.deducted}}:data;
}
function storedRow(data){return state?.slots.find(s=>s.id===data.slotId)?.members.find(m=>m.id===data.memberId);}
function draftNote(saved,draft){
 if(!draft)return "";
 if(draft.deducted&&draft.status==="pending")return "저장 전 변경 · 차감하려면 출결을 먼저 선택하세요";
 const next=saved.remaining+Number(saved.deducted)-Number(draft.deducted);
 if(next<0)return "저장 전 변경 · 잔여 0회 (차감할 수 없음)";
 const tag=draft.deducted===DEDUCT_DEFAULT[draft.status]?"":" · 기본값과 다름("+(draft.deducted?"차감":"미차감")+")";
 return "저장 전 변경 · 저장 후 예상 잔여 "+next+"회"+tag;
}
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"})[c]);
function stateError(e){$("error").textContent=e?.message||"다시 시도해 주세요.";$("error").hidden=false;if(typeof $("error").scrollIntoView==="function")$("error").scrollIntoView({block:"nearest"});}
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
    const updated=kind==="member-note"?applyMemberNote(data,selected,body):kind==="member-pass"?applyMemberPass(data,selected,body):applyAttendance(data,selected,body); toBrowser(data); return updated;
  }
  const options=body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{cache:"no-store"};
  const res=await fetch("api/"+kind+(staffMode?"":"?role="+encodeURIComponent(selected)),options);
  if(staffMode&&res.status===401){
    lockStaff("접속이 끝났습니다. 필요하면 운영자에게 새 코드를 요청해 주세요.",true,false);
    throw new Error("접속이 끝났습니다. 필요하면 운영자에게 새 코드를 요청해 주세요.");
  }
  let data;
  try{data=await res.json();}catch{throw new Error("데모 서버 응답을 읽지 못했습니다.");}
  if(!res.ok){const err=new Error(data.error||"저장하지 못했습니다.");err.status=res.status;err.data=data;throw err;}
  return data;
}
function show(id,visible){const node=$(id);if(node)node.hidden=!visible;if(id==="workArea"){const nav=$("mainTabs");if(nav)nav.hidden=!visible;if(typeof document!=="undefined")document.body?.classList?.toggle("working",!!visible);}}
function showLocalStaff(){
 staffMode=true;show("demoRole",false);
 const banner=$("demoNote");
 if(banner)banner.textContent="가상 데이터 전용 · 이 컴퓨터에서만 쓰는 직원 로그인 시범입니다.";
 $("modeLabel").textContent="SQLite 가상 데이터를 사용하는 로컬 로그인 시범입니다.";
}
function lockStaff(message="",canSignIn=true,clearPendingSchedule=true){
 if(clearPendingSchedule)clearPendingMemberSchedule();showLocalStaff();++revision;state=null;view="dashboard";date=DAYS[0].date;focusSlot=null;memberEdit=null;assignmentEdit=null;passEdit=null;memberScheduleEdit=null;staffAccessData=null;staffIssued=null;closeWeekPreview();closeImportPreview();clearAttendanceExport(true);closeRenewalPreview();clearRenewalDue();clearRenewalHistory();renewalDays=null;renewalUndoToken=null;drafts.clear();
 if($("memberSearch"))$("memberSearch").value="";
 memberFilter="all";memberSort="name";if($("memberSort"))$("memberSort").value="name";
 show("workArea",false);show("staffBar",false);show("staffGate",true);show("staffSignIn",canSignIn);show("staffRetry",!canSignIn);
 if($("staffIdentity"))$("staffIdentity").textContent="";
 if($("staffCode"))$("staffCode").value="";
 if(typeof fillQuickCode==="function")fillQuickCode();
 render();clear();
 if(message)stateError(new Error(message));
}
function acceptStaff(data){
 if(!data||!Object.hasOwn(COACH,data.role)||!Array.isArray(data.slots)||!Array.isArray(data.members))throw new Error("직원 화면을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
 showLocalStaff();state=data;applyCoachLabels(data.coachLabels);role.value=data.role;restorePendingMemberSchedule(data);
 if($("staffIdentity"))$("staffIdentity").textContent=COACH[data.role]+" 체험 로그인";
 show("workArea",true);show("staffBar",true);show("staffGate",false);show("staffRetry",false);
 clear();switchView(restoreView());
}
async function checkStaff(){
 if(staffChecking||busy)return;
 staffChecking=true;
 lockStaff("",false,false);show("staffRetry",false);
 try{
  const res=await fetch("api/session",{cache:"no-store"});
  if(res.status===404){
   staffMode=false;show("staffGate",false);show("staffBar",false);show("demoRole",true);show("workArea",true);
   if($("demoNote"))$("demoNote").textContent="가상 데이터 전용. 역할 선택은 로그인이 아닙니다. 실제 회원·결제 정보나 기존 구글 시트에는 연결되지 않습니다.";
   $("modeLabel").textContent="SQLite 가상 데이터에 저장합니다. 역할 선택은 실제 로그인 기능이 아닙니다.";
   await refresh();
  }else if(res.status===401){
   let body=null;try{body=await res.json();}catch{}
   quickCodes=body&&body.quickCodes&&typeof body.quickCodes==="object"?body.quickCodes:null;
   applyCoachLabels(body&&body.coachLabels);
   lockStaff("",true,false);
  }
  else if(res.ok)acceptStaff(await res.json());
  else lockStaff("직원 로그인 상태를 확인하지 못했습니다. 다시 확인해 주세요.",false,false);
 }catch{lockStaff("직원 로그인 상태를 확인하지 못했습니다. 다시 확인해 주세요.",false,false);}
 finally{staffChecking=false;}
}
let quickCodes=null;
function fillQuickCode(){
 const code=$("staffCode"), loginRole=$("staffRole");
 if(!quickCodes||!code||!loginRole)return;
 code.value=quickCodes[loginRole.value]??"";
 if($("staffQuickHint"))$("staffQuickHint").hidden=!code.value;
}
if(staffFeature){
 $("staffRole")?.addEventListener("change",fillQuickCode);
 staffSignIn.addEventListener("submit",async e=>{
  e.preventDefault();if(busy||staffChecking)return;clear();
  const code=$("staffCode"), loginRole=$("staffRole");
  if(!code.value)return;
  busy=true;
  const data={role:loginRole.value,code:code.value};
  code.value="";
  for(const control of Array.from(staffSignIn.elements??[]))control.disabled=true;
  try{
   const res=await fetch("api/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
   if(!res.ok)throw new Error(res.status===429?"시도 횟수가 많습니다. 잠시 후 다시 시도해 주세요.":"체험 계정이나 코드가 맞지 않거나 로그인할 수 없습니다.");
   acceptStaff(await res.json());
  }catch(err){stateError(err);}
  finally{busy=false;for(const control of Array.from(staffSignIn.elements??[]))control.disabled=false;fillQuickCode();}
 });
 $("staffSignOut")?.addEventListener("click",async()=>{
  if(busy||staffChecking||!state)return;
  if((memberEdit||assignmentEdit||memberScheduleEdit||drafts.size)&&!window.confirm("저장하지 않은 변경을 버리고 로그아웃할까요?"))return;
  busy=true;clear();
  try{
   const res=await fetch("api/logout",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
   if(!res.ok&&res.status!==401)throw new Error("서버에서 로그아웃을 확인하지 못했습니다. 다시 시도해 주세요.");
   try{localStorage.removeItem(VIEW_KEY);}catch{}
   lockStaff();
   $("notice").textContent="로그아웃했습니다.";
  }catch(err){stateError(err);}
  finally{busy=false;}
 });
 $("staffRetry")?.addEventListener("click",checkStaff);
}
const canManageStaff=()=>staffMode&&state?.role==="admin"&&!!$("staffAccess");
function staffWhen(value){
 const at=new Date(value||"");
 return Number.isNaN(at.valueOf())?"":new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(at);
}
function renderStaffAccess(){
 const manage=canManageStaff(), visible=manage&&view==="staff-access";
 show("staffAccessTab",manage);show("staffAccess",visible);
 const controls=$("staffAccessControls"), audit=$("staffAccessAudit"), issued=$("staffIssuedCode");
 if(!controls||!audit||!issued)return;
 if(!visible){controls.replaceChildren();audit.replaceChildren();issued.replaceChildren();issued.hidden=true;return;}
 const labels={invited:"코드 발급됨",active:"접속 중",inactive:"접속 없음"};
 const coachLabel=r=>COACH[r]||"가상 코치";
 controls.innerHTML='<button type="button" class="secondary" data-access-action="reload">상태 새로 확인</button>'+
  (staffAccessData?.coaches||[]).map(c=>'<div class="staff-access-row"><div><strong>'+esc(coachLabel(c.role))+'</strong><br><small>'+esc(labels[c.status]||"확인 필요")+(c.expiresAt?' · 코드 만료 '+esc(staffWhen(c.expiresAt)):'')+'</small></div><div class="member-actions"><button type="button" class="save" data-access-action="invite" data-coach="'+esc(c.role)+'">코드 발급</button><button type="button" class="secondary" data-access-action="revoke" data-coach="'+esc(c.role)+'"'+(c.status==="inactive"?' disabled':'')+'>접속 회수</button></div></div>').join("");
 audit.innerHTML=!staffAccessData?.audit?.length?'<p class="empty">표시할 관리 이력이 없습니다.</p>':'<ol class="history-list">'+staffAccessData.audit.map(e=>{
   const who=state.members.find(m=>m.id===e.memberId)?.name||"가상 회원";
   const change=e.action==="reassignment"?who+" 담당 변경: "+coachLabel(e.fromCoach)+" → "+coachLabel(e.toCoach):
    coachLabel(e.role)+(e.action==="revoke"?" 접속 회수":" 초대 코드 발급");
   const diff=e.beforeStatus&&e.afterStatus?(labels[e.beforeStatus]||"확인 필요")+" → "+(labels[e.afterStatus]||"확인 필요"):"";
   return '<li><div><strong>'+esc(change)+'</strong></div><small>'+esc(COACH[e.actorRole]||"운영자")+' · '+esc(staffWhen(e.at))+(diff?" · "+esc(diff):"")+'</small></li>';
  }).join("")+'</ol>';
 issued.hidden=!staffIssued;
 issued.innerHTML=staffIssued?'<div><strong>'+esc(coachLabel(staffIssued.role))+(staffIssued.expiresAt?' 일회용 코드':' 로컬 시범용 고정 코드')+'</strong><p><code class="staff-code">'+esc(staffIssued.code)+'</code></p><small>'+(staffIssued.expiresAt?esc(staffWhen(staffIssued.expiresAt))+'까지 · 화면을 벗어나면 다시 표시되지 않습니다.':'만료 없음 · 로그인 화면에 자동 입력됩니다. 실제 직원 계정이 아닙니다.')+'</small></div><button type="button" class="secondary" data-access-action="hide-code">코드 가리기</button>':"";
}
async function changeStaffAccess(action="reload",coach){
 if(!canManageStaff()||view!=="staff-access"||busy||staffChecking)return;
 if(action==="hide-code"){staffIssued=null;renderStaffAccess();return;}
 if(action!=="reload"&&!["coach-a","coach-b"].includes(coach))return;
 if(action==="revoke"&&!window.confirm(COACH[coach]+"의 접속을 회수할까요? 사용 중인 접속과 아직 쓰지 않은 코드가 종료됩니다."))return;
 if(action==="invite"&&staffAccessData?.coaches?.some(c=>c.role===coach&&c.expiresAt)&&!window.confirm("새 코드를 발급하면 이 코치의 이전 코드는 쓸 수 없습니다. 발급할까요?"))return;
 const rev=revision;busy=true;clear();staffIssued=null;renderStaffAccess();
 const controls=$("staffAccess").querySelectorAll("button:not([disabled])");
 for(const b of controls)b.disabled=true;
 try{
  const data=action==="reload"?await request("staff-access"):await request("staff-"+action,{role:coach});
  if(rev!==revision||!canManageStaff()||view!=="staff-access")return;
  const {invitation,...snapshot}=data;
  staffAccessData=snapshot;staffIssued=invitation||null;
  if(action!=="reload")$("notice").textContent=action==="invite"?"가상 코치 코드를 발급했습니다.":"코치 접속을 회수했습니다.";
 }catch(e){if(rev===revision)stateError(e);}
 finally{busy=false;renderStaffAccess();}
}
$("staffAccess")?.addEventListener("click",e=>{
 const b=e.target.closest("[data-access-action]");
 if(b)void changeStaffAccess(b.dataset.accessAction,b.dataset.coach);
});
function closeWeekPreview(){
 weekEpoch++;weekOpen=false;weekData=null;weekError=false;
}
function weekDay(iso,withYear){
 const d=new Date(iso+"T00:00:00Z");
 return Number.isNaN(d.valueOf())?iso:new Intl.DateTimeFormat("ko-KR",{timeZone:"UTC",...(withYear?{year:"numeric"}:{}),month:"numeric",day:"numeric",weekday:"short"}).format(d);
}
// 미리보기 기간은 연도까지. 연도가 넘어가면 양쪽 모두 연도를 쓴다.
function previewRange(start,end){
 const a=dateParts(start),b=dateParts(end);
 return weekDay(start,true)+" ~ "+weekDay(end,a.year!==b.year);
}
function weekEnd(time,duration){
 const [h,m]=time.split(":").map(Number), end=60*h+m+duration;
 return String(Math.floor(end/60)).padStart(2,"0")+":"+String(end%60).padStart(2,"0");
}
function renderWeekPreview(){
 const toggle=$("weekPreviewToggle"), status=$("weekPreviewStatus"), rows=$("weekPreviewRows");
 if(!toggle||!status||!rows)return;
 const allowed=canManageStaff()&&view==="schedule";
 toggle.hidden=!allowed;toggle.setAttribute("aria-expanded",String(allowed&&weekOpen));
 toggle.textContent=weekOpen?"미리보기 닫기":"다음 주 미리보기";
 show("weekPreview",allowed&&weekOpen);
 if(!allowed||!weekOpen){status.textContent="";rows.replaceChildren();return;}
 if(weekError){status.textContent="미리보기를 불러오지 못했습니다. 닫은 뒤 다시 열어 주세요.";rows.replaceChildren();return;}
 if(!weekData){status.textContent="다음 주 가상 일정을 불러오는 중입니다.";rows.replaceChildren();return;}
 const entries=weekData.entries, count=entries.filter(e=>e.conflicts.length).length;
 status.textContent=previewRange(weekData.weekStart,weekData.weekEnd)+" · 가상 일정 "+entries.length+"건 · 겹치는 일정 "+count+"건";
 const index=new Map(entries.map(e=>[e.id,e]));
 rows.innerHTML=entries.length?'<ol class="week-preview-list">'+entries.map(e=>{
   const notes=e.conflicts.map(c=>{
    const saved=c.otherSource==="saved";
    const other=saved?null:index.get(c.otherId);
    let target=other?"미리보기 "+other.time+"–"+weekEnd(other.time,other.duration)+" "+other.title:"이미 등록된 수업";
    if(saved&&typeof c.otherTime==="string"&&Number.isInteger(c.otherDuration)){
     target+=" "+c.otherTime+"–"+weekEnd(c.otherTime,c.otherDuration)+" · "+c.otherCourt+" · "+(COACH[c.otherCoach]||"가상 코치");
    }
    return '<li>'+esc((c.resource==="coach"?"코치":"코트")+" 겹침 · "+target)+'</li>';
   });
   return '<li class="week-preview-entry"><strong>'+esc(weekDay(e.date)+" "+e.time+"–"+weekEnd(e.time,e.duration)+" · "+e.title)+'</strong><span>'+esc(e.court+" · "+(COACH[e.coach]||"가상 코치")+' · '+e.duration+'분')+'</span>'+
    (notes.length?'<ul class="week-conflicts">'+notes.join("")+'</ul>':'')+'</li>';
 }).join("")+'</ol>':'<p class="empty">이 주에 표시할 기본 일정이 없습니다.</p>';
}
$("weekPreviewToggle")?.addEventListener("click",async()=>{
 if(!canManageStaff()||view!=="schedule"||busy)return;
 if(weekOpen){closeWeekPreview();renderWeekPreview();return;}
 weekOpen=true;const epoch=++weekEpoch;renderWeekPreview();
 try {
  const data=await request("week-preview");
  if(epoch!==weekEpoch||!canManageStaff()||view!=="schedule")return;
  if(!Array.isArray(data?.entries))throw new Error("미리보기 데이터가 올바르지 않습니다.");
  weekData=data;
 } catch {
  if(epoch!==weekEpoch)return;
  weekError=true;
 }
 renderWeekPreview();
});
function closeImportPreview(){
 importEpoch++;importPhase="idle";importData=null;
}
function renderImportPreview(){
 const run=$("importPreviewRun"), rows=$("importPreviewRows"), status=$("importPreviewStatus");
 if(!run||!rows||!status)return;
 const allowed=canManageStaff(), visible=allowed&&view==="import-preview";
 show("importPreviewTab",allowed);show("importPreview",visible);
 show("importPreviewClear",visible&&importPhase!=="idle");
 run.disabled=visible&&importPhase==="loading";
 if(!visible||importPhase==="idle"){status.textContent="";rows.replaceChildren();return;}
 if(importPhase!=="done"){
  status.textContent=importPhase==="loading"?"가상 CSV를 검사하는 중입니다.":"검사를 마치지 못했습니다. 다시 시도해 주세요.";
  rows.replaceChildren();return;
 }
 const {summary,rows:items,source,weekly,fileName,public:isPublic,expectedFile}=importData;
 const fileMode=source==="file";
 status.textContent=(fileMode?"시트 사본 "+(fileName||"")+(isPublic?" · 공개 체험판: 메모 비표시":"")+" · ":"")+"정상 "+summary.valid+"건 · "+(fileMode?"재등록 이력(같은 이름) ":"중복 ")+summary.duplicate+"건 · "+(fileMode?"확인 필요 ":"오류 ")+summary.invalid+"건"
  +(fileMode&&weekly?" · 주1회 "+weekly["1"]+" / 주2회 "+weekly["2"]+" / 주3회 "+weekly["3"]+(weekly.other?" / 쿠폰·미정 "+weekly.other:""):"");
 const labels={valid:"정상",duplicate:fileMode?"재등록 이력":"중복",invalid:fileMode?"확인 필요":"오류"};
 const issues={required:"필수 값 누락",member_id:"회원 번호 형식 오류",coach:"등록되지 않은 담당 코치",weekly:"주당 횟수는 1·2·3 중 하나(→4/8/12회권)",minutes:"레슨 시간은 20·30·40분 중 하나",start_date:"레슨 시작일 형식 또는 날짜 오류(YYYY-MM-DD)",remaining:"잔여 횟수는 0 이상의 정수여야 함",paid:"결제 안내 여부는 Y 또는 N",existing_id:"기존 회원과 같은 번호",duplicate_id:"가상 CSV 안에서 같은 번호 반복",
  name_missing:"이름 없음",slot_missing:"레슨 요일·시간 없음(비활성 회원인지 확인)",slot_format:"요일을 읽지 못함",time_missing:"요일만 있고 시각 없음",coupon:"쿠폰 회원(고정 요일 없음)",start_no_year:"등록일에 연도 없음",renewal_no_year:"재등록일에 연도 없음",renewal_date:"재등록일 형식 오류",payment_missing:"결제방식 비어 있음",duplicate_name:"같은 이름 여러 행 · 최근 재등록일 행이 현재 수강권"};
 const detail=row=>{
  if(!fileMode)return esc(row.id||"회원 번호 없음");
  const parts=[];
  if(row.coupon)parts.push("쿠폰");
  else if(row.days?.length)parts.push(row.days.join("")+(row.time?" "+row.time:"")+(row.weekly?" · 주"+row.weekly+"회":""));
  else if(row.slotText)parts.push(row.slotText);
  if(row.start)parts.push("등록 "+row.start);else if(row.startText)parts.push("등록 "+row.startText);
  if(row.renewal)parts.push("재등록 "+row.renewal);else if(row.renewalText)parts.push("재등록 "+row.renewalText);
  parts.push(row.payment?"결제 "+row.payment:"결제 미기재");
  return esc(parts.join(" · "));
 };
 rows.innerHTML='<ol class="week-preview-list">'+items.map(row=>{
   const note=row.issues.map(k=>issues[k]||"확인이 필요한 값").join(" · ");
   return '<li class="import-preview-row" data-status="'+esc(row.status)+'"><strong>'+esc(row.line+'행 · '+(row.name||"이름 없음"))+'</strong><span>'+detail(row)+' · '+esc(labels[row.status]||"확인 필요")+'</span>'+
    (note?'<small>'+esc(note)+'</small>':'')+(fileMode&&row.note?'<small class="import-note">'+esc(row.note)+'</small>':'')+'</li>';
  }).join("")+'</ol>';
 if(!fileMode&&expectedFile)rows.insertAdjacentHTML("afterbegin",'<p class="import-note-sample">내장 가상 샘플입니다. 가명 처리한 회원명단을 <code>'+esc(expectedFile)+'</code>에 두면(Render: Secret File <code>roster.csv</code>) 그 자료를 해석합니다.</p>');
}
$("importPreviewRun")?.addEventListener("click",async()=>{
 if(!canManageStaff()||view!=="import-preview"||busy||importPhase==="loading")return;
 const epoch=++importEpoch;importPhase="loading";importData=null;renderImportPreview();
 try{
  const data=await request("import-preview");
  if(epoch!==importEpoch||!canManageStaff()||view!=="import-preview")return;
  if(!Array.isArray(data?.rows)||!data.summary)throw new Error("검사 결과를 읽지 못했습니다.");
  importData=data;importPhase="done";
 }catch{
  if(epoch!==importEpoch)return;
  importPhase="error";
 }
 renderImportPreview();
});
$("importPreviewClear")?.addEventListener("click",()=>{
 if(!canManageStaff()||view!=="import-preview")return;
 closeImportPreview();renderImportPreview();$("importPreviewRun")?.focus();
});
function clearRenewalHistory(){
 ++renewalHistoryEpoch;renewalHistoryPhase="idle";renewalHistoryEntries=[];
}
function renderRenewalHistory(){
 const status=$("renewalHistoryStatus"), rows=$("renewalHistoryRows");
 if(!status||!rows)return;
 const visible=canManageStaff()&&view==="renewal-preview";
 show("renewalHistory",visible);
 show("renewalHistoryRows",visible&&renewalHistoryEntries.length>0);
 show("renewalHistoryRetry",visible&&renewalHistoryPhase==="error");
 rows.innerHTML="";
 if(!visible){status.textContent="";return;}
 status.textContent=renewalHistoryPhase==="error"?"이력을 불러오지 못했습니다.":renewalHistoryPhase!=="ready"?"표시 변경 이력을 확인하는 중입니다.":renewalHistoryEntries.length?"최근 "+renewalHistoryEntries.length+"건":"아직 표시 범위를 바꾼 이력이 없습니다.";
 rows.innerHTML=renewalHistoryEntries.map(e=>{
  const date=new Date(e.at);
  const at=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(date);
  return '<li><strong>'+ (e.action==="apply"?"적용":"되돌리기") +'</strong> <span>'+esc(e.beforeDays)+'일 → '+esc(e.afterDays)+'일</span><br><time datetime="'+esc(e.at)+'">'+esc(at)+'</time></li>';
 }).join("");
}
async function loadRenewalHistory(){
 if(!canManageStaff()||view!=="renewal-preview"||!$("renewalHistory"))return;
 const epoch=++renewalHistoryEpoch;
 renewalHistoryPhase="loading";renewalHistoryEntries=[];renderRenewalHistory();
 try{
  const data=await request("renewal-history");
  if(epoch!==renewalHistoryEpoch||!canManageStaff()||view!=="renewal-preview")return;
  if(!Array.isArray(data?.entries)||data.entries.length>20||!data.entries.every(e=>["apply","undo"].includes(e?.action)&&[7,14].includes(e.beforeDays)&&[7,14].includes(e.afterDays)&&e.beforeDays!==e.afterDays&&typeof e.at==="string"&&Number.isFinite(Date.parse(e.at))))throw new Error("이력 형식 오류");
  renewalHistoryEntries=data.entries;renewalHistoryPhase="ready";
 }catch{
  if(epoch!==renewalHistoryEpoch||!canManageStaff()||view!=="renewal-preview")return;
  renewalHistoryPhase="error";
 }
 renderRenewalHistory();
}
$("renewalHistoryRetry")?.addEventListener("click",()=>{void loadRenewalHistory();});
function renewalExample(days){return "재등록 예정 회원을 "+days+"일 전부터 보여줘";}
function closeRenewalPreview(clearInput=true){
 renewalEpoch++;renewalPhase="idle";renewalData=null;renewalUndoOpen=false;
 if(clearInput&&$("renewalRequest"))$("renewalRequest").value="";
}
function renderRenewalPreview(){
 const run=$("renewalPreviewRun"), status=$("renewalPreviewStatus"), results=$("renewalPreviewResults"), apply=$("renewalApply");
 if(!run||!status||!results)return;
 const allowed=canManageStaff(), visible=allowed&&view==="renewal-preview";
 show("renewalPreviewTab",allowed);show("renewalPreview",visible);
 const applying=renewalPhase==="applying", undoing=renewalPhase==="undoing", writing=applying||undoing;
 const canUndo=visible&&renewalDays!==null&&!!renewalUndoToken&&!writing&&renewalPhase!=="loading";
 show("renewalUndo",canUndo&&!renewalUndoOpen);
 show("renewalUndoPanel",visible&&renewalUndoOpen&&(canUndo||undoing));
 if($("renewalUndoPrompt"))$("renewalUndoPrompt").textContent="현재 "+renewalDays+"일에서 직전 "+(renewalDays===7?14:7)+"일 범위로 되돌립니다. 회원과 결제 기록은 바뀌지 않습니다.";
 for(const id of ["renewalUndoConfirm","renewalUndoCancel"])if($(id))$(id).disabled=undoing;
 show("renewalPreviewClear",visible&&!writing&&!renewalUndoOpen&&(renewalPhase!=="idle"||!!$("renewalRequest")?.value));
 show("renewalApply",visible&&!renewalUndoOpen&&(renewalPhase==="done"||applying)&&!!renewalData?.previewToken&&renewalData.current.days!==renewalData.proposed.days);
 if(apply)apply.disabled=applying;
 if($("renewalActiveDays"))$("renewalActiveDays").textContent=!visible?"":renewalDays===null?"현재 표시 범위를 불러오지 못했습니다. 미리보기에서 다시 확인할 수 있습니다.":"현재 적용된 범위: "+renewalDays+"일 (가상)";
 if($("renewalRequest"))$("renewalRequest").disabled=writing||renewalUndoOpen;
 if($("renewalExamples"))for(const option of $("renewalExamples").querySelectorAll("button"))option.disabled=writing||renewalUndoOpen;
 run.disabled=visible&&(renewalPhase==="loading"||writing||renewalUndoOpen);
 if(!visible||renewalPhase==="idle"){status.textContent="";results.replaceChildren();return;}
 if(renewalPhase!=="done"&&!applying){
  status.textContent=renewalPhase==="loading"?"표시 결과를 비교하는 중입니다.":renewalPhase==="unsupported"?"지원하는 요청은 7일 또는 14일 전부터 보여 달라는 예시 두 가지입니다.":renewalPhase==="applied"?"가상 표시 범위에 적용했습니다.":renewalPhase==="undoing"?"직전 범위를 복원하는 중입니다.":renewalPhase==="undone"?"직전 가상 표시 범위로 되돌렸습니다.":renewalPhase==="undoError"?"되돌린 결과를 확인하지 못했습니다. 현재 범위를 다시 확인해 주세요.":renewalPhase==="applyError"?"적용을 확인하지 못했습니다. 현재 범위를 확인한 뒤 다시 비교해 주세요.":"비교를 완료하지 못했습니다. 다시 시도해 주세요.";
  results.replaceChildren();return;
 }
 const {referenceDate,current,proposed}=renewalData;
 status.textContent=applying?"가상 표시 범위를 적용하는 중입니다.":"가상 기준일 "+referenceDate+(current.days===proposed.days?" · 현재 범위와 같아 적용할 변경이 없습니다.":" · 아직 적용 전입니다.");
 const ids=new Set(current.members.map(m=>m.id));
 const proposedIds=new Set(proposed.members.map(m=>m.id));
 function column(title,block,proposal){
  return '<article class="staff-panel"><h3>'+title+'</h3><p>'+esc(block.days)+'일 범위 · '+esc(block.members.length)+'명</p>'+
   (block.members.length?'<ul>'+block.members.map(m=>'<li><strong>'+esc(m.name)+'</strong> <span>'+esc(m.renewalDate)+'</span>'+
    (proposal&&!ids.has(m.id)?' <small>추가 표시</small>':!proposal&&!proposedIds.has(m.id)?' <small>표시 제외 예정</small>':'')+'</li>').join("")+'</ul>':'<p>이 범위에 표시할 회원이 없습니다.</p>')+'</article>';
 }
 results.innerHTML='<div class="renewal-preview-grid">'+column("현재 표시",current,false)+column("바꾸면 표시",proposed,true)+'</div>';
}
async function loadRenewalSetting(){
 const epoch=renewalEpoch;
 try{
  const data=await request("renewal-setting");
  if(epoch!==renewalEpoch||!canManageStaff()||view!=="renewal-preview")return;
  renewalDays=[7,14].includes(data?.days)?data.days:null;
  renewalUndoToken=typeof data?.undoToken==="string"?data.undoToken:null;
 }catch{
  if(epoch!==renewalEpoch||!canManageStaff()||view!=="renewal-preview")return;
  renewalDays=null;renewalUndoToken=null;
 }
 renderRenewalPreview();
}
$("renewalRequest")?.addEventListener("input",()=>{
 if(busy||renewalUndoOpen)return;
 closeRenewalPreview(false);renderRenewalPreview();
});
$("renewalExamples")?.addEventListener("click",e=>{
 const example=e.target.closest("[data-days]");
 if(!example||!canManageStaff()||view!=="renewal-preview"||busy||renewalUndoOpen)return;
 $("renewalRequest").value=renewalExample(example.dataset.days);
 closeRenewalPreview(false);renderRenewalPreview();$("renewalRequest").focus();
});
$("renewalPreviewForm")?.addEventListener("submit",async e=>{
 e.preventDefault();
 if(!canManageStaff()||view!=="renewal-preview"||busy||renewalUndoOpen||renewalPhase==="loading")return;
 const phrase=$("renewalRequest").value.trim().replace(/\s+/g," ");
 const days=[7,14].find(n=>phrase===renewalExample(n));
 if(!days){renewalData=null;renewalPhase="unsupported";renderRenewalPreview();return;}
 const epoch=++renewalEpoch;renewalPhase="loading";renewalData=null;renderRenewalPreview();
 try{
  const data=await request("renewal-preview?days="+days);
  if(epoch!==renewalEpoch||!canManageStaff()||view!=="renewal-preview")return;
  if(!Array.isArray(data?.current?.members)||!Array.isArray(data?.proposed?.members)||typeof data.previewToken!=="string")throw new Error("비교 데이터가 올바르지 않습니다.");
  if(renewalDays!==data.current.days)renewalUndoToken=null;
  renewalDays=data.current.days;renewalData=data;renewalPhase="done";
 }catch{
  if(epoch!==renewalEpoch)return;
  renewalPhase="error";
 }
 renderRenewalPreview();
});
$("renewalApply")?.addEventListener("click",async ()=>{
 if(!canManageStaff()||view!=="renewal-preview"||busy||renewalUndoOpen||renewalPhase!=="done"||!renewalData?.previewToken||renewalData.current.days===renewalData.proposed.days)return;
 const {previewToken}=renewalData, epoch=++renewalEpoch;
 busy=true;renewalPhase="applying";renderRenewalPreview();
 try{
  const data=await request("renewal-setting",{previewToken,confirm:true});
  if(epoch!==renewalEpoch||!canManageStaff()||view!=="renewal-preview")return;
  if(![7,14].includes(data?.days))throw new Error("현재 범위를 확인할 수 없습니다.");
  renewalDays=data.days;renewalUndoToken=typeof data.undoToken==="string"?data.undoToken:null;renewalData=null;renewalPhase="applied";
 }catch{
  if(epoch!==renewalEpoch||!canManageStaff()||view!=="renewal-preview")return;
  renewalData=null;renewalPhase="applyError";renewalDays=null;renewalUndoToken=null;
  void loadRenewalSetting();
 }finally{busy=false;}
 renderRenewalPreview();void loadRenewalHistory();
});
$("renewalUndo")?.addEventListener("click",()=>{
 if(!canManageStaff()||view!=="renewal-preview"||busy||!renewalUndoToken||renewalDays===null||renewalPhase==="loading")return;
 renewalUndoOpen=true;renderRenewalPreview();$("renewalUndoCancel")?.focus();
});
$("renewalUndoCancel")?.addEventListener("click",()=>{
 if(busy||!renewalUndoOpen)return;
 renewalUndoOpen=false;renderRenewalPreview();$("renewalUndo")?.focus();
});
$("renewalUndoConfirm")?.addEventListener("click",async ()=>{
 if(!canManageStaff()||view!=="renewal-preview"||busy||!renewalUndoOpen||!renewalUndoToken)return;
 const epoch=++renewalEpoch, undoToken=renewalUndoToken;
 busy=true;renewalPhase="undoing";renewalData=null;renderRenewalPreview();
 try{
  const data=await request("renewal-undo",{undoToken,confirm:true});
  if(epoch!==renewalEpoch||!canManageStaff()||view!=="renewal-preview")return;
  if(![7,14].includes(data?.days)||data.undoToken!==null)throw new Error("복원 결과를 확인할 수 없습니다.");
  renewalDays=data.days;renewalUndoToken=null;renewalPhase="undone";
  if($("renewalRequest"))$("renewalRequest").value="";
 }catch{
  if(epoch!==renewalEpoch||!canManageStaff()||view!=="renewal-preview")return;
  renewalUndoToken=null;renewalDays=null;renewalPhase="undoError";
  void loadRenewalSetting();
 }finally{busy=false;renewalUndoOpen=false;}
 renderRenewalPreview();void loadRenewalHistory();$("renewalPreviewRun")?.focus();
});
$("renewalPreviewClear")?.addEventListener("click",()=>{
 if(!canManageStaff()||view!=="renewal-preview"||busy||renewalUndoOpen)return;
 closeRenewalPreview();renderRenewalPreview();$("renewalRequest")?.focus();
});
function clearAttendanceExport(reset=false){
 ++exportEpoch;exportReport=null;exportStatus="";exportPhase="idle";
 if(reset){
  if($("exportStart"))$("exportStart").value=$("exportStart").defaultValue;
  if($("exportEnd"))$("exportEnd").value=$("exportEnd").defaultValue;
 }
}
const canExportAttendance=()=>canManageStaff()&&view==="attendance-export";
function checkExportAccess(response){
 if(response.status===401){lockStaff("접속이 끝났습니다. 다시 로그인해 주세요.");return false;}
 if(response.status===403){lockStaff("출결 내보내기 권한이 없습니다. 운영자 계정으로 다시 로그인해 주세요.");return false;}
 return true;
}
function renderAttendanceExport(){
 const status=$("exportStatus"), rows=$("exportRows"), preview=$("exportPreview"), download=$("exportDownload");
 if(!status||!rows||!preview||!download)return;
 const visible=canExportAttendance();
 show("exportTab",canManageStaff());show("attendanceExport",visible);
 const active=exportPhase==="loading"||exportPhase==="downloading";
 preview.disabled=active;download.disabled=!visible||!exportReport||active;
 status.textContent=visible?exportStatus:"";
 rows.innerHTML=!visible||!exportReport?"":!exportReport.rows.length
  ?'<p class="empty">선택한 기간에 등록된 레슨 기록이 없습니다.</p>'
  :'<ol class="week-preview-list export-list">'+exportReport.rows.map(row=>
    '<li class="week-preview-entry"><strong>'+esc(row.memberName)+'</strong><span>'+
    esc(row.date+" "+row.time+" · "+row.court+" · "+(COACH[row.coach]||row.coach))+
    '</span><span>'+esc((STATUS[row.status]||row.status)+" · "+(row.deducted?"1회 차감":"차감 없음"))+'</span></li>'
   ).join("")+'</ol>';
}
function attendanceRange(){
 const start=$("exportStart").value,end=$("exportEnd").value;
 const iso=/^\d{4}-\d{2}-\d{2}$/;
 const days=(Date.parse(end)-Date.parse(start))/86400000;
 if(!iso.test(start)||!iso.test(end)||!Number.isInteger(days))
  throw new Error("시작일과 종료일을 모두 선택해 주세요.");
 if(days<0)
  throw new Error("종료일은 시작일과 같거나 뒤여야 합니다. 날짜 순서를 확인해 주세요.");
 if(days>=31)
  throw new Error("시작일부터 종료일까지 최대 31일을 선택해 주세요.");
 return {start,end,query:new URLSearchParams({start,end}).toString()};
}
function changeExportRange(){
 clearAttendanceExport();exportStatus="기간이 변경됐습니다. 미리보기를 다시 확인해 주세요.";
 renderAttendanceExport();
}
for(const field of [$("exportStart"),$("exportEnd")]){
 field?.addEventListener("input",changeExportRange);
 field?.addEventListener("change",changeExportRange);
}
$("exportForm")?.addEventListener("submit",async e=>{
 e.preventDefault();
 if(!canExportAttendance()||exportPhase==="loading"||exportPhase==="downloading")return;
 clearAttendanceExport();
 const epoch=exportEpoch;
 try{
  const range=attendanceRange();
  exportPhase="loading";exportStatus="출결 기록을 확인하는 중입니다.";renderAttendanceExport();
  const res=await fetch("api/attendance-export-preview?"+range.query,{cache:"no-store"});
  if(epoch!==exportEpoch||!canExportAttendance())return;
  if(!checkExportAccess(res))return;
  if(!res.ok)throw new Error("미리보기를 불러오지 못했습니다. 다시 시도해 주세요.");
  const result=await res.json();
  if(epoch!==exportEpoch||!canExportAttendance())return;
  if(result?.start!==range.start||result?.end!==range.end||!Array.isArray(result.rows)||result.rowCount!==result.rows.length)
   throw new Error("미리보기 내용을 확인하지 못했습니다.");
  exportReport=result;exportStatus=range.start+" ~ "+range.end+" · "+result.rowCount+"행";
 }catch(err){
  if(epoch!==exportEpoch||!canExportAttendance())return;
  exportStatus=exportPhase==="loading"?"미리보기를 불러오지 못했습니다. 다시 시도해 주세요.":err.message;
 }
 exportPhase="idle";renderAttendanceExport();
});
$("exportDownload")?.addEventListener("click",async()=>{
 if(!canExportAttendance()||!exportReport||exportPhase!=="idle")return;
 const epoch=exportEpoch;
 try{
  const range=attendanceRange();
  if(range.start!==exportReport.start||range.end!==exportReport.end){changeExportRange();return;}
  exportPhase="downloading";exportStatus="엑셀 파일을 준비하는 중입니다.";renderAttendanceExport();
  const res=await fetch("api/attendance-export.xlsx?"+range.query,{cache:"no-store"});
  if(epoch!==exportEpoch||!canExportAttendance())return;
  if(!checkExportAccess(res))return;
  if(!res.ok||res.headers.get("Content-Type")?.split(";")[0]!=="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
   throw new Error("엑셀 파일을 받지 못했습니다. 다시 시도해 주세요.");
  const blob=await res.blob();
  if(epoch!==exportEpoch||!canExportAttendance())return;
  const url=URL.createObjectURL(blob), link=document.createElement("a");
  link.href=url;link.download="onetennis-attendance_"+range.start+"_"+range.end+".xlsx";
  document.body.append(link);link.click();link.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),60_000);
  exportStatus=range.start+" ~ "+range.end+" · 엑셀 다운로드를 시작했습니다.";
 }catch{
  if(epoch!==exportEpoch||!canExportAttendance())return;
  exportStatus="엑셀 파일을 받지 못했습니다. 다시 시도해 주세요.";
 }
 exportPhase="idle";renderAttendanceExport();
});
const VIEW_KEY="onetennis.view", VIEWS=["dashboard","schedule","members","staff-access","import-preview","attendance-export","renewal-preview"];
function restoreView(){let v=null;try{v=localStorage.getItem(VIEW_KEY);}catch{}return VIEWS.includes(v)?v:"dashboard";}
function switchView(v){
  if((v==="staff-access"||v==="import-preview"||v==="renewal-preview"||v==="attendance-export")&&!canManageStaff())v="dashboard";
  if(v!=="staff-access"){staffAccessData=null;staffIssued=null;}
  if(v!=="schedule")closeWeekPreview();
  if(v!=="import-preview")closeImportPreview();
  if(v!=="attendance-export")clearAttendanceExport();
  if(v!=="renewal-preview"){closeRenewalPreview();clearRenewalHistory();}
  if(v!=="members")clearRenewalDue();
  view=v;try{localStorage.setItem(VIEW_KEY,v);}catch{}
  for(const b of document.querySelectorAll("[data-view]"))b.setAttribute("aria-pressed",String(b.dataset.view===v));
  if($("dashboard"))$("dashboard").hidden=v!=="dashboard"; $("schedule").hidden=v!=="schedule"; $("members").hidden=v!=="members";
  clear();render();
  if(v==="staff-access")void changeStaffAccess();
  if(v==="renewal-preview"){void loadRenewalSetting();void loadRenewalHistory();}
  if(v==="members"&&canManageStaff()&&duePhase==="idle")void loadRenewalDue();
}
function clearRenewalDue(){++dueEpoch;duePhase="idle";dueData=null;}
function renderRenewalDue(){
 const stat=$("renewalDueStatus"), rows=$("renewalDueRows"), retry=$("renewalDueRefresh");
 if(!stat||!rows||!retry)return;
 // 미기록 처리 목록으로 들어왔을 때는 재등록 명단이 먼저 나오지 않게 숨긴다(#1).
 const visible=canManageStaff()&&view==="members"&&memberFilter!=="pending";
 show("renewalDue",visible);show("renewalDueRows",visible&&!!dueData?.members.length);
 retry.disabled=duePhase==="loading";
 rows.innerHTML="";
 if(!visible){stat.textContent="";return;}
 if(duePhase==="error"){stat.textContent="명단을 불러오지 못했습니다. 명단 새로고침을 눌러 주세요.";return;}
 if(!dueData){stat.textContent="재등록 예정 명단을 확인하는 중입니다.";return;}
 const {referenceDate,days,members}=dueData;
 stat.textContent="가상 기준일 "+referenceDate+" · "+days+"일 이내 "+members.length+"명";
 rows.innerHTML=members.map(m=>'<li><strong>'+esc(m.name)+'</strong> <time datetime="'+esc(m.renewalDate)+'">'+esc(m.renewalDate)+'</time></li>').join("");
}
async function loadRenewalDue(){
 if(!canManageStaff()||view!=="members"||duePhase==="loading")return;
 const epoch=++dueEpoch;duePhase="loading";dueData=null;renderRenewalDue();
 try{
  const data=await request("renewal-due");
  if(epoch!==dueEpoch||!canManageStaff()||view!=="members")return;
  if(![7,14].includes(data?.days)||typeof data.referenceDate!=="string"||!Array.isArray(data.members)||
      !data.members.every(m=>typeof m?.name==="string"&&typeof m.renewalDate==="string"))throw new Error("명단 형식 오류");
  dueData=data;duePhase="ready";
 }catch{
  if(epoch!==dueEpoch||!canManageStaff()||view!=="members")return;
  duePhase="error";
 }
 renderRenewalDue();
}
$("renewalDueRefresh")?.addEventListener("click",()=>{void loadRenewalDue();});
function renderAssignment(member){
 if(!staffMode||state?.role!=="admin"||typeof member.assignmentEditable!=="boolean")return "";
 const coach=esc(COACH[member.coach]||member.coach);
 return '<div class="member-coach"><p><strong>담당 코치</strong> <span>'+coach+'</span></p>'+(member.assignmentEditable?'':'<small>수업 연결 · 변경 불가</small>')+'</div>';
}
function renderAssignmentForm(member){
 if(assignmentEdit?.id!==member.id)return "";
 const coach=esc(COACH[member.coach]||member.coach), id=esc("member-coach-"+member.id);
 const options=["coach-a","coach-b"].map(c=>'<option value="'+c+'"'+(assignmentEdit.coach===c?' selected':'')+'>'+COACH[c]+'</option>').join("");
 return '<form class="member-form member-assignment" data-member-assignment="'+esc(member.id)+'"><p class="form-title"><strong>담당 코치 변경</strong> <span>현재 담당 '+coach+'</span></p><div class="form-grid"><div class="field"><label for="'+id+'">변경할 담당 코치</label><select id="'+id+'" name="coach"><option value="">코치를 선택하세요</option>'+options+'</select></div></div><small>저장하면 이 회원은 새 담당 코치의 목록에 표시됩니다. 잔여 횟수는 변경되지 않습니다.</small><div class="member-actions"><button type="submit" class="save">담당 변경 저장</button><button type="button" class="secondary" data-edit-assignment="cancel">변경 취소</button></div></form>';
}
function renderMembers(){
 const query=$("memberSearch")?.value?.trim().toLocaleLowerCase("ko")||"";
 const scopeLabel=$("memberScope");
 if(scopeLabel)scopeLabel.textContent=!state?"표시 범위를 불러오는 중입니다.":state.role==="admin"?"운영자 체험 · 전체 회원 · 결제 여부 표시":(COACH[state.role]||"코치")+" 체험 · 담당 회원만 표시";
 const admin=!!state&&state.role==="admin";
 if($("memberSortWrap"))$("memberSortWrap").hidden=!admin;
 if($("memberTableHead"))$("memberTableHead").hidden=!admin;
 if($("memberScheduleActions"))$("memberScheduleActions").hidden=!admin;
 if($("memberRegister"))$("memberRegister").disabled=!admin||browserMode||!!(memberEdit||assignmentEdit||passEdit||memberScheduleEdit);
 if($("memberScheduleServerRequired"))$("memberScheduleServerRequired").hidden=!admin||!browserMode;
 $("memberList")?.classList?.toggle("dense",admin);
 if(!admin)memberFilter="all";
 const filters=$("memberFilters");
 if(filters){filters.hidden=!admin;if(admin)filters.innerHTML=MEMBER_FILTERS.map(([k,l])=>{const n=(state.members??[]).filter(m=>memberMatchesFilter(m,k)).length;return '<button type="button" data-member-filter="'+k+'" aria-pressed="'+(memberFilter===k)+'">'+l+' <b>'+n+'</b></button>';}).join("");}
 const matches=sortMembers((state?.members??[]).filter(m=>m.id===memberEdit?.id||m.id===assignmentEdit?.id||(m.name.toLocaleLowerCase("ko").includes(query)&&memberMatchesFilter(m,memberFilter))));
 if(scopeLabel&&admin){
  const pendingEntries=(state.slots??[]).reduce((n,s)=>n+s.members.filter(m=>m.status==="pending").length,0);
  scopeLabel.textContent=memberFilter==="pending"&&!query
   ?"출결 미기록 "+pendingEntries+"건 · 회원 "+matches.length+"명 · "+dateRange(DAYS[0].date,DAYS.at(-1).date)+" · 전체 코치 · 날짜·시각을 누르면 그 수업으로 이동"
   :"운영자 체험 · 전체 회원 "+(state.members??[]).length+"명 중 "+matches.length+"명 표시 · 결제 여부 표시";
 }
 $("memberList").innerHTML=!state?'<p class="empty">회원 목록을 불러오는 중입니다.</p>':!matches.length?'<p class="empty">'+(query?"검색에 맞는 회원이 없습니다.":memberFilter!=="all"?"이 조건에 맞는 회원이 없습니다.":"표시할 회원이 없습니다.")+'</p>':matches.map(m=>{
  const editing=memberEdit?.id===m.id, id=esc("member-note-"+m.id);
  const current=typeof m.lessonNote==="string"?m.lessonNote:"";
  const facts=memberFacts(m), pass=passInfo(m), overdue=!!pass.deadline&&pass.deadline<DAYS[0].date;
  const busy=!!(memberEdit||assignmentEdit||passEdit||memberScheduleEdit), admin=state?.role==="admin";
  const tools='<button class="secondary" type="button" data-edit-note="open" data-member="'+esc(m.id)+'"'+(busy?' disabled':'')+'>메모 수정</button>'+
   (admin?'<button class="secondary" type="button" data-edit-pass="open" data-member="'+esc(m.id)+'"'+(busy?' disabled':'')+'>새 수강권 시작</button>':'')+
   (admin?'<button class="secondary" type="button" data-edit-schedule="open" data-member="'+esc(m.id)+'"'+(busy?' disabled':'')+'>반복 일정 수정</button>':'')+
   (staffMode&&admin&&m.assignmentEditable===true?'<button class="secondary" type="button" data-edit-assignment="open" data-member="'+esc(m.id)+'"'+(busy?' disabled':'')+'>담당 코치 변경</button>':'');
  const lessons=Array.isArray(m.lessons)?m.lessons.filter(l=>admin||l.coach===state.role).slice().sort((a,b)=>String(a.date).localeCompare(String(b.date))||String(a.time).localeCompare(String(b.time))):[];
  const lessonRows=lessons.length?'<div class="member-lessons"><strong>예정 레슨</strong><ol>'+lessons.map(l=>'<li><button type="button" class="link-btn" data-member-lesson="'+esc(l.slotId||"")+'" data-date="'+esc(l.date)+'">레슨 '+esc(l.number)+' · '+esc(l.date)+' '+esc(l.time)+'</button><small>'+esc(l.duration)+'분 · '+esc(l.court)+' · '+esc(COACH[l.coach]||l.coach)+' · '+esc(l.status||"예정")+'</small></li>').join("")+'</ol></div>':"";
  return '<article class="member'+(facts.zero?' member-zero':'')+'"><div class="member-id"><strong>'+esc(m.name)+'</strong><p>'+esc(COACH[m.coach]||m.coach)+' · 재등록 예정 '+esc(m.nextRenewal||"미정")+(facts.pending?' · <em class="flag">미기록 '+facts.pending+'건</em> '+(state?.slots??[]).filter(s=>s.members.some(x=>x.id===m.id&&x.status==="pending")).map(s=>'<button type="button" class="link-btn" data-member-lesson="'+esc(s.id)+'" data-date="'+esc(s.date)+'">'+esc(dayLabel(s.date)+' '+s.time)+'</button>').join(" "):'')+'</p><p class="pass-line">주'+pass.weekly+'회 '+pass.minutes+'분 · '+pass.size+'회권'+(pass.start?' · 시작 '+esc(pass.start.slice(5))+' · 5주 기한 '+esc(pass.deadline.slice(5))+(overdue?' <em class="flag">지남</em>':''):' · 시작일 미입력')+'</p></div><div class="member-data"><span class="pill'+(facts.zero?' pill-alert':'')+'">잔여 '+esc(m.remaining)+'회</span>'+(typeof m.paid==='boolean'?'<span class="pill'+(m.paid?'':' pill-alert')+'">'+(m.paid?'결제 기록 있음':'결제 확인 필요')+'</span>':'')+'</div>'+
   '<div class="member-note"><p><strong>레슨 메모</strong> <span>'+esc(current||"등록된 메모 없음")+'</span></p></div>'+lessonRows+renderAssignment(m)+'<div class="member-tools">'+tools+'</div>'+
   (editing?'<form class="member-form member-note" data-member-note="'+esc(m.id)+'"><label for="'+id+'">레슨 메모 수정</label><textarea id="'+id+'" name="lessonNote" rows="3" aria-describedby="memberNoteHint">'+esc(memberEdit.text)+'</textarea><small id="memberNoteHint">120자까지. 비운 채 저장하면 메모가 지워집니다. 실제 개인정보는 입력하지 마세요.</small>'+(typeof memberEdit.conflict==="string"?'<p class="note-conflict" role="status"><strong>현재 저장된 메모</strong> <span>'+esc(memberEdit.conflict||"등록된 메모 없음")+'</span></p>':'')+'<div class="member-actions"><button type="submit" class="save">메모 저장</button><button type="button" class="secondary" data-edit-note="cancel">편집 취소</button></div></form>':'')+
   renderPass(m)+renderAssignmentForm(m)+'</article>';
 }).join("");
 renderMemberScheduleEditor();
}
function initialMemberSchedule(member){
 const schedule=member?.schedule||null, weekly=[1,2,3].includes(schedule?.weekly)?schedule.weekly:([1,2,3].includes(member?.weekly)?member.weekly:1);
 const days=Array.isArray(schedule?.days)?schedule.days.map(d=>typeof d==="number"?{weekday:d,time:"18:00"}:d).filter(d=>Number.isInteger(d?.weekday)&&d.weekday>=0&&d.weekday<=6):[];
 const selectedDays=days.length?days.slice(0,7):Array.from({length:weekly},(_,i)=>({weekday:i,time:"18:00"}));
 return {
  memberId:member?.id||newMemberId(state?.members||[]),isNew:!member,name:member?.name||"",coach:member?.coach||"coach-a",
  startDate:schedule?.startDate||"",weekly,minutes:LESSON_MINUTES.includes(schedule?.minutes)?schedule.minutes:(LESSON_MINUTES.includes(member?.lessonMinutes)?member.lessonMinutes:20),
  court:schedule?.court||"1코트",totalSessions:[4,8,12].includes(schedule?.totalSessions)?schedule.totalSessions:weekly*4,
  days:selectedDays,timeByWeekday:Object.fromEntries(Array.from({length:7},(_,i)=>[i,selectedDays.find(d=>d.weekday===i)?.time||"18:00"])),
  groupSlots:{},
  expectedRevision:typeof member?.scheduleRevision==="string"?member.scheduleRevision:null,
  preview:null,previewFingerprint:null,requestId:null
 };
}
function scheduleBody(edit){
 const days=edit.days.slice().sort((a,b)=>a.weekday-b.weekday).map(d=>({weekday:d.weekday,time:d.time}));
 const groupSlots=Object.fromEntries(Object.entries(edit.groupSlots||{}).filter(([,slotId])=>!!slotId));
 return {memberId:edit.memberId,name:edit.name.trim(),coach:edit.coach,startDate:edit.startDate,weekly:edit.weekly,minutes:edit.minutes,court:edit.court,days,totalSessions:edit.totalSessions,groupSlots,expectedRevision:edit.expectedRevision};
}
function readMemberScheduleForm(form){
 const field=name=>form.elements[name], days=[], timeByWeekday={};
 for(let weekday=0;weekday<7;weekday++){
  timeByWeekday[weekday]=field("time"+weekday)?.value||"18:00";
  if(field("weekday"+weekday)?.checked)days.push({weekday,time:timeByWeekday[weekday]});
 }
 return {
  memberId:memberScheduleEdit.memberId,isNew:memberScheduleEdit.isNew,name:field("name")?.value||"",coach:field("coach")?.value||"",
  startDate:field("startDate")?.value||"",weekly:Number(field("weekly")?.value),minutes:Number(field("minutes")?.value),
  court:field("court")?.value||"",totalSessions:Number(field("totalSessions")?.value),days,timeByWeekday,
  groupSlots:{...memberScheduleEdit.groupSlots},expectedRevision:memberScheduleEdit.expectedRevision,
  preview:memberScheduleEdit.preview,previewFingerprint:memberScheduleEdit.previewFingerprint,requestId:memberScheduleEdit.requestId
 };
}
function validateScheduleBody(body){
 if(typeof body.memberId!=="string"||!/^[-_A-Za-z0-9]{1,32}$/.test(body.memberId))return "회원 식별자를 만들지 못했습니다. 다시 열어 주세요.";
 if(!body.name.trim())return "회원 이름을 입력해 주세요.";
 if(!["coach-a","coach-b"].includes(body.coach))return "담당 코치를 선택해 주세요.";
 if(!validISODate(body.startDate))return "시작일을 YYYY-MM-DD 형식으로 입력해 주세요.";
 if(![1,2,3].includes(body.weekly))return "주당 횟수는 1~3회 중에서 고르세요.";
 if(!LESSON_MINUTES.includes(body.minutes))return "레슨 시간은 20·30·40분 중에서 고르세요.";
 if(!["1코트","2코트"].includes(body.court))return "1코트 또는 2코트를 선택해 주세요.";
 if(![4,8,12].includes(body.totalSessions))return "총 레슨 횟수는 4·8·12회 중에서 고르세요.";
 if(body.days.length!==body.weekly)return "선택한 요일 수를 주당 횟수와 맞춰 주세요.";
 if(new Set(body.days.map(d=>d.weekday)).size!==body.days.length||body.days.some(d=>!Number.isInteger(d.weekday)||d.weekday<0||d.weekday>6||!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time)))return "요일마다 서로 다른 레슨 시각을 선택해 주세요.";
 return "";
}
function groupSlotChoices(occurrence,selected){
 const choices=(state?.slots||[]).filter(s=>s.date===occurrence.date&&s.time===occurrence.time&&Number(s.duration)===Number(occurrence.duration)&&s.court===occurrence.court&&s.coach===occurrence.coach&&String(s.title||"").includes("그룹"));
 return '<option value="">그룹 레슨에 참여하지 않음</option>'+choices.map(s=>'<option value="'+esc(s.id)+'"'+(s.id===selected?' selected':'')+'>'+esc(s.time+" · "+s.court+" · "+(COACH[s.coach]||s.coach)+(s.title?" · "+s.title:""))+'</option>').join("");
}
function renderScheduleChanges(items,label){
 const rows=Array.isArray(items)?items:[];
 return '<section><h4>'+label+' ('+rows.length+')</h4>'+(rows.length?'<ul>'+rows.map(item=>{
  if(typeof item==="string")return '<li>'+esc(item)+'</li>';
  const protectedRecord=item?.protected===true||item?.preserved===true||item?.recorded===true||item?.locked===true;
  const summary=[item?.date,item?.time,item?.court,item?.coach?(COACH[item.coach]||item.coach):"",item?.status].filter(Boolean).join(" · ")||item?.slotId||"일정 변경";
  return '<li>'+esc(summary)+(protectedRecord?' <strong>기록 보호</strong>':'')+'</li>';
 }).join("")+'</ul>':'<p>없음</p>')+'</section>';
}
function renderSchedulePreview(preview){
 const occurrences=Array.isArray(preview?.occurrences)?preview.occurrences.slice().sort((a,b)=>String(a.date).localeCompare(String(b.date))||String(a.time).localeCompare(String(b.time))):[];
 const conflicts=Array.isArray(preview?.conflicts)?preview.conflicts:[];
 const conflictRows=conflicts.map(c=>{
  const reasons=Array.isArray(c.reasons)?c.reasons.map(r=>typeof r==="string"?r:(r?.reason||r?.type||r?.message||"충돌")).join(", "):"";
  return '<li>'+esc(scheduleDateDisplay(c.date)||"날짜 미정")+' '+esc(c.time||"")+': '+esc(reasons||"시간표 충돌")+(c.slotId?' · '+esc(c.slotId):"")+'</li>';
 }).join("");
 return '<section class="schedule-preview"><h3>반복 일정 미리보기</h3><p>KST 날짜순으로 정렬했습니다. 저장 전에 회차·날짜·시각과 충돌을 확인하세요.</p><ol>'+occurrences.map(o=>'<li><strong>'+esc(o.number)+'회 · '+esc(scheduleDateDisplay(o.date))+' '+esc(o.time)+'</strong><small>'+esc(o.duration)+'분 · '+esc(o.court)+' · '+esc(COACH[o.coach]||o.coach)+(o.slotId?' · 그룹 '+esc(o.slotId):"")+(o.preserved?' · 기존 기록 유지':"")+'</small></li>').join("")+'</ol>'+
  (conflicts.length?'<div class="schedule-conflicts"><strong>충돌 '+conflicts.length+'건 · 충돌이 해결될 때까지 저장할 수 없습니다.</strong><ul>'+conflictRows+'</ul></div>':'<p class="schedule-clear">시간 충돌이 없습니다.</p>')+
  '<div class="schedule-changes"><h3>변경 내역</h3><p>보호 표시된 출결·기록은 변경하지 않습니다.</p>'+renderScheduleChanges(preview?.changes?.removed,"제거 예정")+
  renderScheduleChanges(preview?.changes?.added,"추가 예정")+'</div>'+
  '<div class="member-actions"><button type="button" class="save" data-schedule-save'+(conflicts.length?" disabled":"")+'>일정 저장</button><button type="button" class="secondary" data-schedule-preview>미리보기 다시 계산</button></div></section>';
}
function renderMemberScheduleEditor(){
 const root=$("memberScheduleEditor");if(!root)return;
 if(!memberScheduleEdit){root.hidden=true;root.innerHTML="";return;}
 root.hidden=false;
 const e=memberScheduleEdit, serverRequired=browserMode, occurrences=e.preview?.occurrences||e.staleOccurrences||[];
 if(e.pendingRequest){
  const pending=e.pendingRequest.requestBody;
  root.innerHTML='<div class="member-form member-schedule"><div class="form-title"><strong>저장 응답 미확인</strong><span>서버 응답을 확인하지 못했습니다. 같은 요청 ID와 저장 내용을 재전송해 결과를 확인하세요.</span></div><p><strong>'+esc(pending.name)+'</strong> · '+esc(pending.startDate)+' 시작 · 주'+esc(pending.weekly)+'회 · 총 '+esc(pending.totalSessions)+'회 · '+esc(pending.days.map(d=>WEEKDAYS[d.weekday]+" "+d.time).join(", "))+'</p><p class="schedule-help">새 회원 ID와 원래 일정 버전을 그대로 사용합니다. 다른 내용을 등록하거나 수정하지 마세요.</p><div class="member-actions"><button type="button" class="save" data-schedule-save>같은 요청으로 저장 재시도</button><button type="button" class="secondary" data-schedule-cancel>요청 취소</button></div></div>';
  return;
 }
 const dayRows=WEEKDAYS.map((day,weekday)=>{
  const entry=e.days.find(d=>d.weekday===weekday);
  return '<label class="schedule-day"><input type="checkbox" name="weekday'+weekday+'"'+(entry?' checked':'')+'><span>'+day+'</span><input type="time" name="time'+weekday+'" value="'+esc(e.timeByWeekday[weekday]||entry?.time||"18:00")+'" aria-label="'+day+' 레슨 시각"'+(entry?"":" disabled")+'></label>';
 }).join("");
 const selectableOccurrences=occurrences.filter(o=>!o.preserved);
 const groups=selectableOccurrences.length?'<fieldset class="schedule-groups"><legend>회차별 그룹 선택 (선택 사항)</legend><p>미리보기에서 생성된 회차별 선택입니다. 정확히 같은 날짜·시각·코트·코치·레슨 시간의 그룹만 선택할 수 있습니다. 선택하지 않으면 별도 레슨입니다.</p>'+selectableOccurrences.map(o=>'<label>'+esc(o.number)+'회 · '+esc(scheduleDateDisplay(o.date))+' '+esc(o.time)+'<select data-group-date="'+esc(o.date)+'">'+groupSlotChoices(o,e.groupSlots[o.date]||"")+'</select></label>').join("")+'</fieldset>':'<p class="schedule-help">'+(occurrences.length?"보호된 기존 회차는 변경하거나 다른 그룹에 연결할 수 없습니다.":"먼저 서버 미리보기를 실행하면 실제 생성 회차별 그룹 선택이 표시됩니다.")+'</p>';
 const preview=e.preview?renderSchedulePreview(e.preview):"";
 root.innerHTML='<form class="member-form member-schedule" data-member-schedule><div class="form-title"><strong>'+(e.isNew?'회원 등록 및 반복 일정':'회원 반복 일정 수정')+'</strong><span>수강권 잔여 횟수와 결제 상태는 변경하지 않습니다.</span></div>'+
  (serverRequired?'<p class="error" role="status">반복 일정 저장에는 서버 연결이 필요합니다. 단독 브라우저 모드에서는 등록·수정할 수 없습니다.</p>':'')+
  '<div class="form-grid"><div class="field"><label>회원 이름<input name="name" maxlength="80" required value="'+esc(e.name)+'"></label></div>'+
  '<div class="field"><label>담당 코치<select name="coach"><option value="coach-a"'+(e.coach==="coach-a"?' selected':'')+'>'+esc(COACH["coach-a"])+'</option><option value="coach-b"'+(e.coach==="coach-b"?' selected':'')+'>'+esc(COACH["coach-b"])+'</option></select></label></div>'+
  '<div class="field"><label>시작일<input name="startDate" type="date" required value="'+esc(e.startDate)+'"></label></div>'+
  '<div class="field"><label>주당 횟수<select name="weekly">'+[1,2,3].map(n=>'<option value="'+n+'"'+(n===e.weekly?' selected':'')+'>주'+n+'회</option>').join("")+'</select></label></div>'+
  '<div class="field"><label>총 레슨 횟수<select name="totalSessions">'+[4,8,12].map(n=>'<option value="'+n+'"'+(n===e.totalSessions?' selected':'')+'>'+n+'회</option>').join("")+'</select></label></div>'+
  '<div class="field"><label>레슨 시간<select name="minutes">'+LESSON_MINUTES.map(n=>'<option value="'+n+'"'+(n===e.minutes?' selected':'')+'>'+n+'분</option>').join("")+'</select></label></div>'+
  '<div class="field"><label>코트<select name="court"><option value="1코트"'+(e.court==="1코트"?' selected':'')+'>1코트</option><option value="2코트"'+(e.court==="2코트"?' selected':'')+'>2코트</option></select></label></div></div>'+
  '<fieldset class="schedule-weekdays"><legend>요일별 시작 시각 · 주당 횟수와 같은 수의 요일을 선택하세요</legend>'+dayRows+
  '<div class="schedule-copy"><label>복사할 요일<select name="copyFrom">'+WEEKDAYS.map((d,i)=>'<option value="'+i+'">'+d+'</option>').join("")+'</select></label><button type="button" class="secondary" data-schedule-copy-time>선택 요일 시각을 다른 선택 요일에 복사</button></div></fieldset>'+
  groups+
  '<p class="schedule-help">'+(e.isNew?'회원 등록만으로 수강권 잔여 횟수나 결제 상태는 바뀌지 않습니다.':'일정 변경은 이미 저장된 수강권·결제 정보를 유지합니다.')+'</p>'+
  '<div class="member-actions"><button type="button" class="secondary" data-schedule-preview'+(serverRequired?' disabled':'')+'>일정 미리보기</button><button type="button" class="secondary" data-schedule-cancel>취소</button></div></form>'+
  '<div id="memberSchedulePreview">'+preview+'</div>';
 if(e.preview)root.querySelector?.("[data-schedule-save]")?.focus?.();
}
function clearPendingMemberSchedule(){
 try{if(typeof sessionStorage!=="undefined")sessionStorage.removeItem(SCHEDULE_PENDING_KEY);}catch{}
}
function savePendingMemberSchedule(edit,requestBody){
 const payload={memberId:edit.memberId,isNew:edit.isNew,name:edit.name,coach:edit.coach,startDate:edit.startDate,weekly:edit.weekly,minutes:edit.minutes,court:edit.court,totalSessions:edit.totalSessions,days:edit.days,timeByWeekday:edit.timeByWeekday,groupSlots:edit.groupSlots,expectedRevision:edit.expectedRevision};
 edit.pendingRequest={requestBody:{...requestBody},draft:payload};
 try{if(typeof sessionStorage!=="undefined")sessionStorage.setItem(SCHEDULE_PENDING_KEY,JSON.stringify(edit.pendingRequest));}catch{}
}
function restorePendingMemberSchedule(data){
 if(browserMode||data?.role!=="admin"||memberScheduleEdit)return;
 try{
  if(typeof sessionStorage==="undefined")return;
  const saved=JSON.parse(sessionStorage.getItem(SCHEDULE_PENDING_KEY)||"null");
  if(!saved||!saved.requestBody||!saved.draft||saved.requestBody.memberId!==saved.draft.memberId||typeof saved.requestBody.requestId!=="string")return;
  const draft=saved.draft;
  if(typeof draft.name!=="string"||!Array.isArray(draft.days)||!Number.isInteger(draft.totalSessions))return;
  memberScheduleEdit={...initialMemberSchedule(data.members?.find(m=>m.id===draft.memberId)||null),...draft,isNew:!!draft.isNew,preview:null,previewFingerprint:null,requestId:saved.requestBody.requestId,pendingRequest:saved};
  renderMemberScheduleEditor();
  $("notice").textContent="이전에 보낸 일정 저장의 응답을 확인하지 못했습니다. 같은 요청 ID로 재시도해 저장 결과를 확인하세요.";
 }catch{}
}
function renderPass(m){
 if(state?.role!=="admin"||passEdit?.id!==m.id)return "";
 const id=esc("member-pass-"+m.id), e=passEdit;
 return '<form class="member-form member-pass" data-member-pass="'+esc(m.id)+'"><p class="form-title"><strong>새 수강권 시작</strong> <span>현재 잔여 '+esc(m.remaining)+'회에 더합니다. 재등록 결제는 1회차에 확인합니다.</span></p><div class="form-grid">'+
  '<div class="field"><label for="'+id+'-start">시작일(1회차)</label><input id="'+id+'-start" name="startDate" type="date" value="'+esc(e.startDate)+'" required></div>'+
  '<div class="field"><label for="'+id+'-weekly">주당 횟수</label><select id="'+id+'-weekly" name="weekly">'+[1,2,3].map(n=>'<option value="'+n+'"'+(e.weekly===n?' selected':'')+'>주'+n+'회 → '+(n*PASS_PER_WEEKLY)+'회권</option>').join("")+'</select></div>'+
  '<div class="field"><label for="'+id+'-minutes">레슨 시간</label><select id="'+id+'-minutes" name="minutes">'+LESSON_MINUTES.map(n=>'<option value="'+n+'"'+(e.minutes===n?' selected':'')+'>'+n+'분</option>').join("")+'</select></div>'+
  '<div class="field"><label for="'+id+'-added">추가 횟수</label><input id="'+id+'-added" name="added" type="number" min="0" max="'+(3*PASS_PER_WEEKLY)+'" inputmode="numeric" value="'+esc(e.added)+'" required></div></div>'+
  '<div class="form-foot"><label for="'+id+'-paid" class="check"><input id="'+id+'-paid" name="paid" type="checkbox"'+(e.paid?' checked':'')+'> 결제 확인함</label>'+
  '<small>저장 후 잔여 '+esc(m.remaining+(Number.isInteger(e.added)?e.added:0))+'회 · 5주 기한 '+esc(/^\d{4}-\d{2}-\d{2}$/.test(e.startDate)?addDays(e.startDate,PASS_WINDOW_DAYS):"—")+'</small></div>'+
  '<div class="member-actions"><button type="submit" class="save">수강권 시작 저장</button><button type="button" class="secondary" data-edit-pass="cancel">취소</button></div></form>';
}
function dashboardCounts(members){
 const c={pending:0,zero:0,low:0,unpaid:0,due:0};
 for(const m of members){const f=memberFacts(m);if(f.pending)c.pending++;if(f.zero)c.zero++;if(f.low)c.low++;if(f.unpaid)c.unpaid++;if(f.due)c.due++;}
 return c;
}
function renderDashboard(){
 const box=$("dashboardBody");if(!box)return;
 const scope=$("dashboardScope");
 if(!state){box.innerHTML='<p class="empty">현황을 불러오는 중입니다.</p>';if(scope)scope.textContent="";return;}
 const admin=state.role==="admin", members=state.members??[], slots=state.slots??[];
 const today=DAYS[0], todays=daySlots(slots,today.date), c=dashboardCounts(members);
 const todayPending=todays.reduce((n,s)=>n+s.members.filter(m=>m.status==="pending").length,0);
 if(scope)scope.textContent=(admin?"운영자 · 전체 회원 "+members.length+"명":(COACH[state.role]||"코치")+" · 담당 회원 "+members.length+"명")+" · 기준일 "+fullDate(today.date,today.label)+" (가상 데이터)";
 const pendingEntries=slots.reduce((n,s)=>n+s.members.filter(m=>m.status==="pending").length,0);
 const kpis=[["pending","출결 미기록",pendingEntries,"건",pendingEntries>0,"회원 "+c.pending+"명 · "+dateRange(DAYS[0].date,DAYS.at(-1).date)+(admin?" · 전체":" · 담당")],["due","재등록 예정",c.due,"명",c.due>0],["zero","잔여 0회",c.zero,"명",c.zero>0],["low","잔여 1회 이하",c.low,"명",false]];
 if(admin)kpis.splice(2,0,["unpaid","결제 확인 필요",c.unpaid,"명",c.unpaid>0]);
 const week=DAYS.map(d=>{const l=daySlots(slots,d.date);const p=l.reduce((n,s)=>n+s.members.filter(m=>m.status==="pending").length,0);return '<button type="button" data-dash-date="'+d.date+'"'+(d.date===today.date?' aria-current="date"':'')+'><span>'+d.label+'</span><strong>'+dateParts(d.date).day+'</strong><small>'+(l.length?'수업 '+l.length+(p?'<br>미기록 '+p:''):'없음')+'</small></button>';}).join("");
 const lessons=todays.length?todays.map(s=>{const p=s.members.filter(m=>m.status==="pending").length;return '<button type="button" class="dash-lesson" data-dash-slot="'+esc(s.id)+'" data-date="'+today.date+'"><strong>'+esc(s.time)+'–'+esc(endTime(s.time,s.duration))+'</strong><span>'+esc(s.title)+' <small>'+esc(s.court)+' · '+esc(COACH[s.coach]||s.coach)+'</small></span><em class="'+(p?'flag':'ok')+'">'+(p?'미기록 '+p+'건':'출결 완료')+'</em></button>';}).join(""):'<p class="empty">오늘 수업이 없습니다.</p>';
 const watch=sortMembers(members.filter(m=>{const f=memberFacts(m);return f.zero||f.low||f.unpaid||f.due;})).slice(0,6);
 const watchRows=watch.length?watch.map(m=>{const f=memberFacts(m), pass=passInfo(m), tags=[f.zero?'잔여 0회':f.low?'잔여 '+m.remaining+'회':'',f.unpaid?'결제 확인 필요':'',f.due?'재등록 '+(m.nextRenewal||'').slice(5):''].filter(Boolean);return '<button type="button" class="dash-member" data-dash-member="'+esc(m.name)+'"><strong>'+esc(m.name)+'</strong><span>'+esc(COACH[m.coach]||m.coach)+' · 주'+pass.weekly+'회 '+pass.minutes+'분</span><em>'+tags.map(esc).join(' · ')+'</em></button>';}).join(""):'<p class="empty">주의가 필요한 회원이 없습니다.</p>';
 box.innerHTML='<div class="dash-kpis">'+kpis.map(([k,l,n,u,hot,sub])=>'<button type="button" data-ops-filter="'+k+'" class="'+(hot?'alert':'')+'"><strong>'+n+'<small>'+u+'</small></strong><span>'+l+'</span>'+(sub?'<small class="kpi-sub">'+esc(sub)+'</small>':'')+'</button>').join("")+'</div>'+
  '<div class="dash-grid"><section class="dash-card"><h3>오늘 수업 <small>'+todays.length+'건'+(todayPending?' · 미기록 '+todayPending+'건':'')+'</small></h3><div class="dash-lessons">'+lessons+'</div><button type="button" class="secondary" data-dash-view="schedule">시간표 전체 보기</button></section>'+
  '<section class="dash-card"><h3>이번 주 <small>'+dateRange(DAYS[0].date,DAYS.at(-1).date)+'</small></h3><div class="dash-week">'+week+'</div></section>'+
  '<section class="dash-card"><h3>주의 회원 <small>잔여·결제·재등록</small></h3><div class="dash-members">'+watchRows+'</div><button type="button" class="secondary" data-dash-view="members">회원 전체 보기</button></section></div>';
}
function render(){
 if(state&&applyDays(state.days)&&!DAYS.some(d=>d.date===date))date=DAYS[0].date;
 const slots=state?.slots??[];
 const active=daySlots(slots,date);
 const calendarDays=calendarDaysFor(date),selectedDay=calendarDays.find(d=>d.date===date)??calendarDays[0];
 const week=calendarMode==="week";
 const range=dateRange(calendarDays[0].date,calendarDays.at(-1).date);
 const heading=week?range:fullDate(date,selectedDay.label);
 const context=$("calendarDate");
 if(context&&context.textContent!==heading)context.textContent=heading;
 if($("sampleRange"))$("sampleRange").textContent=week?(calendarDays.length===5?"시범 운영 기간 · 월~금":"선택 주간 · 월~일"):(calendarDays.length===5?"시범 주간: ":"선택 주간: ")+range;
 if($("scheduleDatePicker"))$("scheduleDatePicker").value=date;
 renderDashboard();
 if($("weekBoard"))$("weekBoard").hidden=!week;
 if($("dayBoard"))$("dayBoard").hidden=week;
 if($("calendarMode"))for(const b of $("calendarMode").querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.dataset.modeView===calendarMode));
 if($("weekBoard"))$("weekBoard").innerHTML=!state?'<p class="empty">시간표를 불러오는 중입니다.</p>':calendarDays.map(d=>{
  const lessons=daySlots(slots,d.date);
  return '<section class="week-day"><h3><span>'+d.label+'</span> '+dateParts(d.date).day+'일 <small>'+lessons.length+'건</small></h3>'+
   (lessons.length?lessons.map(s=>{
    const pending=s.members.filter(m=>m.status==="pending").length;
    // 컴팩트: 시각 + 회원 이름을 바로 보여 준다. 제목·코트·코치는 하루 보기에서 확인.
    const names=s.members.map(m=>esc(m.name)).join(", ")||"등록 회원 없음";
    const meta=s.members.length+'명'+(pending?' · 미기록 '+pending:' · 완료')+(s.duration!==20?' · '+s.duration+'분':'');
    return '<button type="button" class="week-lesson" data-slot-open="'+esc(s.id)+'" data-date="'+d.date+'" title="'+esc(s.title)+' · '+esc(s.court)+' · '+esc(COACH[s.coach]||s.coach)+'"><strong>'+esc(s.time)+'</strong><span class="week-names">'+names+'</span><small>'+meta+'</small></button>';
   }).join(""):'<p class="week-empty">수업 없음</p>')+'</section>';
 }).join("");
 $("dates").innerHTML=calendarDays.map(d=>{
  const count=daySlots(slots,d.date).length;
  return '<button type="button" data-date="'+d.date+'" aria-pressed="'+(date===d.date)+'" aria-label="'+fullDate(d.date,d.label)+' · '+(count?'레슨 '+count+'건':'레슨 없음')+'"><span>'+d.label+'</span><strong>'+dateParts(d.date).day+'일</strong><small>'+(count?count+'건':'없음')+'</small></button>';
 }).join("");
 const stats=active.flatMap(s=>s.members);
 if($("deductPolicy"))$("deductPolicy").textContent=DEDUCT_POLICY_NOTE;
 $("metrics").innerHTML=[["수업",active.length],["미기록",stats.filter(m=>m.status==="pending").length],["차감 처리",stats.filter(m=>m.deducted).length]].map(([a,b])=>'<div class="metric">'+a+'<strong>'+b+'건</strong></div>').join("");
 if(focusSlot&&!active.some(s=>s.id===focusSlot))focusSlot=null;
 const shown=focusSlot?active.filter(s=>s.id===focusSlot):active;
 const focusBar=focusSlot?(()=>{const s=shown[0];return '<div class="focus-bar" role="status"><div><strong>'+esc(fullDate(date,selectedDay.label))+'</strong><span>'+esc(s.time+'–'+endTime(s.time,s.duration)+' · '+s.court+' · '+(COACH[s.coach]||s.coach))+'</span></div><button type="button" class="secondary" data-show-day>하루 전체 보기 ('+active.length+'건)</button></div>';})():"";
 $("slots").innerHTML=!state ? '<p class="empty">시간표를 불러오는 중입니다.</p>' : !active.length?'<p class="empty">이 날짜에 표시할 수업이 없습니다.</p>': focusBar+shown.map(s=>'<article class="slot" id="lesson-'+esc(s.id)+'" tabindex="-1"><div class="slot-head"><div><h3>'+esc(s.time)+'–'+esc(endTime(s.time,s.duration))+' · '+esc(s.title)+'</h3><p>'+esc(s.court)+' · '+esc(COACH[s.coach]||s.coach)+'</p></div><span class="pill">'+esc(s.duration)+'분</span></div>'+s.members.map(m=>{
   const id=esc(s.id+"-"+m.id);
   const draft=drafts.get(rowKey(s.id,m.id)), edit=draft??m;
   return '<form class="person" data-attendance data-slot="'+esc(s.id)+'" data-member="'+esc(m.id)+'"><div><strong>'+esc(m.name)+'</strong><p>잔여 <b>'+esc(m.remaining)+'</b>회 · '+(m.deducted?'1회 차감됨':'차감 없음')+'</p><small class="draft-note" aria-live="polite" aria-atomic="true">'+esc(draftNote(m,draft))+'</small></div><select aria-label="'+esc(m.name)+' 출결" name="status">'+Object.entries(STATUS).map(([k,v])=>'<option value="'+k+'" '+(k===edit.status?'selected':'')+'>'+v+'</option>').join("")+'</select><label for="'+id+'"><input id="'+id+'" type="checkbox" name="deducted" '+(edit.deducted?'checked':'')+'> 1회 차감</label><button type="submit" class="save">저장</button></form>';
 }).join("")+'</article>').join("");
 renderMembers();
 renderRenewalDue();
 renderStaffAccess();
 renderWeekPreview();
 renderAttendanceExport();
 renderImportPreview();
 renderRenewalPreview();
 renderRenewalHistory();
 const history=$("attendanceHistory"), list=$("historyList");
 if(history&&list){
  history.hidden=view!=="schedule"||!Array.isArray(state?.history);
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
 try{const data=await request("state");if(rev!==revision)return;state=data;restorePendingMemberSchedule(data);render();}
 catch(e){if(rev===revision){if($("weekBoard"))$("weekBoard").innerHTML='<p class="empty">시간표를 불러오지 못했습니다.</p>';$("slots").innerHTML='<p class="empty">시간표를 불러오지 못했습니다.</p>';stateError(e);}}
}
role.addEventListener("change",()=>{
 if(staffMode||busy||memberEdit||assignmentEdit||passEdit||memberScheduleEdit){
  if(state)role.value=state.role;
  if(memberEdit||assignmentEdit||passEdit||memberScheduleEdit)stateError(new Error("열린 편집을 저장하거나 취소한 뒤 역할을 바꿔 주세요."));
  return;
 }
 drafts.clear();if($("memberSearch"))$("memberSearch").value="";refresh();
});
const memberList=$("memberList");
if($("memberSearch"))$("memberSearch").addEventListener("input",()=>{if(!busy)renderMembers();});
$("memberSort")?.addEventListener("change",e=>{memberSort=e.target.value;if(!busy)renderMembers();});
$("memberFilters")?.addEventListener("click",e=>{const b=e.target.closest("[data-member-filter]");if(!b||busy)return;memberFilter=b.dataset.memberFilter;renderMembers();renderRenewalDue();});
function openMembersFiltered(filter,search){memberFilter=filter||"all";if($("memberSearch"))$("memberSearch").value=search||"";switchView("members");if(!search)$("memberFilters")?.querySelector("[aria-pressed=true]")?.focus();}
function invalidateMemberSchedulePreview(keepOccurrences=false){
 if(!memberScheduleEdit)return;
 if(keepOccurrences&&memberScheduleEdit.preview)memberScheduleEdit.staleOccurrences=memberScheduleEdit.preview.occurrences||[];
 if(!keepOccurrences)memberScheduleEdit.staleOccurrences=[];
 memberScheduleEdit.preview=null;memberScheduleEdit.previewFingerprint=null;memberScheduleEdit.requestId=null;
 const preview=$("memberSchedulePreview");if(preview)preview.innerHTML="";
}
function syncMemberScheduleDraft(form,keepGroups=false){
 if(!memberScheduleEdit||!form)return;
 const before=memberScheduleEdit,updated=readMemberScheduleForm(form);
 if(!keepGroups&&Object.keys(before.groupSlots||{}).length&&$("notice"))$("notice").textContent="일정 정보를 바꾸어 기존 회차별 그룹 선택을 해제했습니다. 새 미리보기에서 다시 선택해 주세요.";
 updated.groupSlots=keepGroups?{...before.groupSlots}:{};
 updated.staleOccurrences=keepGroups?(before.preview?.occurrences||before.staleOccurrences||[]):[];
 updated.preview=null;updated.previewFingerprint=null;updated.requestId=null;
 memberScheduleEdit=updated;
 const preview=$("memberSchedulePreview");if(preview)preview.innerHTML="";
}
async function previewMemberSchedule(form){
 if(busy||browserMode||state?.role!=="admin"||!memberScheduleEdit)return;
 syncMemberScheduleDraft(form,true);
 const body=scheduleBody(memberScheduleEdit),problem=validateScheduleBody(body);
 clear();if(problem){stateError(new Error(problem));return;}
 if(scheduleDates(body.startDate,body.days,body.totalSessions).length!==body.totalSessions){stateError(new Error("선택한 요일로 요청한 레슨 횟수를 만들 수 없습니다."));return;}
 const editing=memberScheduleEdit;
 busy=true;role.disabled=true;for(const control of form.elements)control.disabled=true;
 try{
  const preview=await request("member-schedule-preview",body);
  if(memberScheduleEdit!==editing)return;
  if(!preview||!Array.isArray(preview.occurrences)||!Array.isArray(preview.conflicts))throw new Error("일정 미리보기 응답 형식을 확인해 주세요.");
  if(typeof preview.revision==="string"||preview.revision===null)editing.expectedRevision=preview.revision;
  editing.preview=preview;editing.staleOccurrences=preview.occurrences;editing.previewFingerprint=JSON.stringify(scheduleBody(editing));editing.requestId=null;
  renderMemberScheduleEditor();
 }catch(err){
  stateError(err);
  if(err?.data?.code==="STALE_SCHEDULE")await refreshMemberScheduleRevision(editing,true);
  for(const control of form.elements)control.disabled=false;
 }finally{busy=false;role.disabled=false;}
}
async function refreshMemberScheduleRevision(editing,preserveChoices=false){
 try{
  const latest=await request("state");
  if(memberScheduleEdit!==editing)return;
  state=latest;
  const member=state.members?.find(m=>m.id===editing.memberId);
  if(member&&typeof member.scheduleRevision==="string")editing.expectedRevision=member.scheduleRevision;
  const occurrences=editing.preview?.occurrences||editing.staleOccurrences||[];
  editing.preview=null;editing.previewFingerprint=null;editing.staleOccurrences=preserveChoices?occurrences:[];editing.requestId=null;
  if(!preserveChoices)editing.groupSlots={};
  renderMemberScheduleEditor();
 }catch{}
}
async function saveMemberSchedule(){
 if(busy||browserMode||state?.role!=="admin"||!memberScheduleEdit)return;
 const e=memberScheduleEdit,pendingRetry=!!e.pendingRequest,body=pendingRetry?e.pendingRequest.requestBody:scheduleBody(e),fingerprint=JSON.stringify(scheduleBody(e));
 if(!pendingRetry&&(!e.preview||e.previewFingerprint!==fingerprint)){invalidateMemberSchedulePreview();stateError(new Error("입력이 바뀌었습니다. 먼저 일정을 다시 미리보기 하세요."));return;}
 if(!pendingRetry&&(e.preview.conflicts||[]).length){stateError(new Error("충돌을 해결한 뒤 다시 미리보기 하세요."));return;}
 if(!window.confirm((pendingRetry?"같은 저장 요청을 재시도합니다. ":"")+(e.isNew?"새 회원 ":"")+body.name+" · 주"+body.weekly+"회 · "+body.totalSessions+"회 · "+body.days.map(d=>WEEKDAYS[d.weekday]+" "+d.time).join(", ")+" 일정으로 저장할까요? 수강권·결제 상태는 변경하지 않습니다."))return;
 let requestBody;
 if(pendingRetry)requestBody={...e.pendingRequest.requestBody};
 else{
  if(!e.requestId)e.requestId="schedule-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,12);
  requestBody={...body,requestId:e.requestId,previewToken:e.preview.previewToken};
  savePendingMemberSchedule(e,requestBody);
 }
 const root=$("memberScheduleEditor"),form=root?.querySelector?.("[data-member-schedule]");
 busy=true;role.disabled=true;if(form)for(const control of form.elements)control.disabled=true;
 try{
  state=await request("member-schedule",requestBody);
  clearPendingMemberSchedule();
  const name=body.name;memberScheduleEdit=null;render();
  $("notice").textContent=(e.isNew?"회원 등록 및 반복 일정을 저장했습니다. ":"반복 일정을 저장했습니다. ")+name+" · 수강권 잔여와 결제 상태는 변경하지 않았습니다.";
 }catch(err){
  if(err?.status===409){
   clearPendingMemberSchedule();e.pendingRequest=null;e.requestId=null;
   if(err?.data?.code==="STALE_PREVIEW"){
    e.preview=null;e.previewFingerprint=null;renderMemberScheduleEditor();
   }else{
    const conflicts=Array.isArray(err?.data?.conflicts)?err.data.conflicts:[{date:"",time:"",reasons:[err.message||"저장 충돌"]}];
    e.preview={...e.preview,conflicts};e.previewFingerprint=null;renderMemberScheduleEditor();
   }
   if(["STALE_SCHEDULE","STALE_PREVIEW"].includes(err?.data?.code))await refreshMemberScheduleRevision(e,true);
  }else if(Array.isArray(err?.data?.conflicts)){
   e.preview={...e.preview,conflicts:err.data.conflicts};e.previewFingerprint=null;renderMemberScheduleEditor();
  }
  stateError(err);
  if(err?.status!==409&&e.pendingRequest)renderMemberScheduleEditor();
  const current=$("memberScheduleEditor")?.querySelector?.("[data-member-schedule]");
  if(current)for(const control of current.elements)control.disabled=false;
 }finally{busy=false;role.disabled=false;}
}
const scheduleEditor=$("memberScheduleEditor");
if(scheduleEditor){
 $("memberRegister")?.addEventListener("click",()=>{
  if(busy||browserMode||state?.role!=="admin"||memberEdit||assignmentEdit||passEdit||memberScheduleEdit)return;
  memberScheduleEdit=initialMemberSchedule(null);memberScheduleEdit.staleOccurrences=[];clear();renderMemberScheduleEditor();$("memberScheduleEditor")?.scrollIntoView?.({block:"nearest"});
 });
 scheduleEditor.addEventListener("click",e=>{
  if(busy)return;
  if(e.target.closest("[data-schedule-cancel]")){
   if(memberScheduleEdit?.pendingRequest&&!window.confirm("저장 결과가 확인되지 않았습니다. 요청 기록을 지우면 저장이 끝났는지 확인하기 어려워 중복 등록 위험이 있습니다. 계속 취소할까요?"))return;
   clearPendingMemberSchedule();memberScheduleEdit=null;clear();renderMembers();return;
  }
  const form=e.target.closest("[data-member-schedule]");
  if(e.target.closest("[data-schedule-copy-time]")&&form&&memberScheduleEdit){
   syncMemberScheduleDraft(form);
   const source=Number(form.elements.copyFrom.value),selected=memberScheduleEdit.days,sourceDay=selected.find(d=>d.weekday===source);
   if(!sourceDay){stateError(new Error("복사할 요일을 먼저 선택해 주세요."));return;}
   for(const day of selected){day.time=sourceDay.time;memberScheduleEdit.timeByWeekday[day.weekday]=sourceDay.time;}
   memberScheduleEdit.preview=null;memberScheduleEdit.previewFingerprint=null;memberScheduleEdit.requestId=null;
   renderMemberScheduleEditor();return;
  }
  if(e.target.closest("[data-schedule-preview]")){if(form)void previewMemberSchedule(form);return;}
  if(e.target.closest("[data-schedule-save]"))void saveMemberSchedule();
 });
 const updateScheduleDraft=e=>{
  const form=e.target.closest("[data-member-schedule]");if(!form||!memberScheduleEdit)return;
  if(e.target.dataset?.groupDate){
   syncMemberScheduleDraft(form,true);
   memberScheduleEdit.groupSlots[e.target.dataset.groupDate]=e.target.value;
   invalidateMemberSchedulePreview(true);
   renderMemberScheduleEditor();
   return;
  }
  syncMemberScheduleDraft(form,false);
  invalidateMemberSchedulePreview();
  if(e.type==="change"){
   for(let weekday=0;weekday<7;weekday++){
    const enabled=form.elements["weekday"+weekday],time=form.elements["time"+weekday];
    if(enabled&&time)time.disabled=!enabled.checked;
   }
   renderMemberScheduleEditor();
  }
 };
 scheduleEditor.addEventListener("input",updateScheduleDraft);
 scheduleEditor.addEventListener("change",updateScheduleDraft);
}
$("memberList")?.addEventListener("click",e=>{
 const b=e.target.closest("[data-member-lesson]");
 if(!b||busy)return;
 date=b.dataset.date;calendarMode="day";calendarModeChosen=true;focusSlot=b.dataset.memberLesson;switchView("schedule");$("lesson-"+focusSlot)?.focus();
});
$("dashboardBody")?.addEventListener("click",e=>{
 if(busy)return;
 const t=e.target;
 const f=t.closest("[data-ops-filter]");if(f?.dataset?.opsFilter){
  if(f.dataset.opsFilter==="pending"&&state?.role!=="admin"){
   // 코치는 회원 필터가 없으므로 미기록이 있는 첫 날짜의 시간표로 보낸다.
   const first=DAYS.find(d=>daySlots(state?.slots??[],d.date).some(s=>s.members.some(m=>m.status==="pending")));
   date=(first??DAYS[0]).date;calendarMode="day";calendarModeChosen=true;focusSlot=null;switchView("schedule");return;
  }
  openMembersFiltered(f.dataset.opsFilter);return;}
 const d=t.closest("[data-dash-date]");if(d?.dataset?.dashDate){date=d.dataset.dashDate;calendarMode="day";calendarModeChosen=true;switchView("schedule");return;}
 const l=t.closest("[data-dash-slot]");if(l?.dataset?.dashSlot){date=l.dataset.date;calendarMode="day";calendarModeChosen=true;focusSlot=l.dataset.dashSlot;switchView("schedule");$("lesson-"+l.dataset.dashSlot)?.focus();return;}
 const m=t.closest("[data-dash-member]");if(m?.dataset?.dashMember){openMembersFiltered("all",m.dataset.dashMember);return;}
 const v=t.closest("[data-dash-view]");if(v?.dataset?.dashView)switchView(v.dataset.dashView);
});
if(memberList){
 memberList.addEventListener("click",e=>{
  if(busy)return;
  const scheduleButton=e.target.closest("[data-edit-schedule]");
  if(scheduleButton?.dataset.editSchedule==="open"&&state?.role==="admin"){
   const member=state.members.find(m=>m.id===scheduleButton.dataset.member);
   if(!member||memberEdit||assignmentEdit||passEdit||memberScheduleEdit)return;
   memberScheduleEdit=initialMemberSchedule(member);memberScheduleEdit.staleOccurrences=[];
   clear();renderMemberScheduleEditor();$("memberScheduleEditor")?.scrollIntoView?.({block:"nearest"});return;
  }
  const assignment=e.target.closest("[data-edit-assignment]");
  if(staffMode&&state?.role==="admin"&&assignment?.dataset.editAssignment){
   if(assignment.dataset.editAssignment==="cancel"&&assignmentEdit){assignmentEdit=null;clear();renderMembers();return;}
   const m=state.members.find(m=>m.id===assignment.dataset.member);
   if(assignment.dataset.editAssignment!=="open"||m?.assignmentEditable!==true||memberEdit||assignmentEdit)return;
   assignmentEdit={id:m.id,coach:""};clear();renderMembers();$("member-coach-"+m.id)?.focus();return;
  }
  const passBtn=e.target.closest("[data-edit-pass]");
  if(passBtn?.dataset?.editPass&&state?.role==="admin"){
   if(passBtn.dataset.editPass==="cancel"&&passEdit){passEdit=null;clear();renderMembers();return;}
   const m=state.members.find(m=>m.id===passBtn.dataset.member);
   if(passBtn.dataset.editPass!=="open"||!m||memberEdit||assignmentEdit||passEdit||memberScheduleEdit)return;
   const info=passInfo(m);
   passEdit={id:m.id,startDate:DAYS[0].date,weekly:info.weekly,minutes:info.minutes,added:info.weekly*PASS_PER_WEEKLY,paid:false};clear();renderMembers();$("member-pass-"+m.id+"-start")?.focus();return;
  }
  const button=e.target.closest("[data-edit-note]");if(!button)return;
  if(button.dataset.editNote==="cancel"&&memberEdit){
   memberEdit=null;clear();renderMembers();return;
  }
  const m=state?.members?.find(m=>m.id===button.dataset.member);
  if(button.dataset.editNote!=="open"||!m||memberEdit||assignmentEdit)return;
  memberEdit={id:m.id,text:m.lessonNote||"",base:m.lessonNote||""};clear();renderMembers();
  $("member-note-"+m.id)?.focus();
 });
 const trackPass=e=>{
  const f=e.target.closest("[data-member-pass]");if(!f||!passEdit||!f.dataset?.memberPass||passEdit.id!==f.dataset.memberPass)return;
  const el=e.target;
  if(el.name==="startDate")passEdit.startDate=el.value;
  else if(el.name==="weekly"){passEdit.weekly=Number(el.value);passEdit.added=passEdit.weekly*PASS_PER_WEEKLY;f.elements.added.value=passEdit.added;}
  else if(el.name==="minutes")passEdit.minutes=Number(el.value);
  else if(el.name==="added")passEdit.added=el.value===""?NaN:Number(el.value);
  else if(el.name==="paid")passEdit.paid=!!el.checked;
  const hint=f.querySelector("small");const m=state?.members.find(m=>m.id===passEdit.id);
  if(hint&&m)hint.textContent="저장 후 잔여 "+(m.remaining+(Number.isInteger(passEdit.added)?passEdit.added:0))+"회 · 5주 기한 "+(/^\d{4}-\d{2}-\d{2}$/.test(passEdit.startDate)?addDays(passEdit.startDate,PASS_WINDOW_DAYS):"—");
 };
 memberList.addEventListener("input",e=>{
  trackPass(e);
  const assignment=e.target.closest("[data-member-assignment]");
  if(assignmentEdit&&assignment?.dataset.memberAssignment===assignmentEdit.id&&e.target.name==="coach")assignmentEdit.coach=e.target.value;
  const f=e.target.closest("[data-member-note]");
  if(f&&memberEdit?.id===f.dataset.memberNote&&e.target.name==="lessonNote")memberEdit.text=e.target.value;
 });
 memberList.addEventListener("change",e=>{
  trackPass(e);
  const f=e.target.closest("[data-member-assignment]");
  if(assignmentEdit&&f?.dataset.memberAssignment===assignmentEdit.id&&e.target.name==="coach")assignmentEdit.coach=e.target.value;
 });
 memberList.addEventListener("submit",async e=>{
  const passForm=e.target.closest("[data-member-pass]");
  if(passForm?.dataset.memberPass){
   e.preventDefault();
   if(busy||state?.role!=="admin"||passEdit?.id!==passForm.dataset.memberPass)return;
   const m=state.members.find(m=>m.id===passEdit.id);if(!m)return;
   const body={memberId:m.id,startDate:passForm.elements.startDate.value,weekly:Number(passForm.elements.weekly.value),minutes:Number(passForm.elements.minutes.value),added:Number(passForm.elements.added.value),paid:!!passForm.elements.paid.checked};
   clear();
   if(!validISODate(body.startDate)){stateError(new Error("시작일(1회차)을 입력해 주세요."));return;}
   if(!Number.isInteger(body.added)||body.added<0||body.added>3*PASS_PER_WEEKLY){stateError(new Error("추가 횟수는 0~"+(3*PASS_PER_WEEKLY)+"회 사이로 입력해 주세요."));return;}
   if(!window.confirm(m.name+" · 주"+body.weekly+"회 "+body.minutes+"분 · "+body.added+"회 추가 · 시작 "+body.startDate+(body.paid?" · 결제 확인":" · 결제 미확인")+" 으로 저장할까요?"))return;
   busy=true;role.disabled=true;
   if($("memberSearch"))$("memberSearch").disabled=true;
   for(const control of passForm.elements)control.disabled=true;
   try{state=await request("member-pass",body);passEdit=null;render();$("notice").textContent=m.name+" 새 수강권을 시작했습니다. 잔여 "+(state.members.find(x=>x.id===m.id)?.remaining)+"회"+(body.paid?" · 결제 확인됨":" · 결제 확인 필요");}
   catch(err){stateError(err);for(const control of passForm.elements)control.disabled=false;}
   finally{busy=false;role.disabled=false;if($("memberSearch"))$("memberSearch").disabled=false;}
   return;
  }
  const assignment=e.target.closest("[data-member-assignment]");
  if(assignment?.dataset.memberAssignment){
   e.preventDefault();
   if(busy||!staffMode||state?.role!=="admin"||assignmentEdit?.id!==assignment.dataset.memberAssignment)return;
   const m=state.members.find(m=>m.id===assignmentEdit.id), coach=assignment.elements.coach.value;
   if(m?.assignmentEditable!==true)return;
   assignmentEdit.coach=coach;clear();
   if(!["coach-a","coach-b"].includes(coach)||coach===m.coach){stateError(new Error("현재와 다른 담당 코치를 선택해 주세요."));return;}
   if(!window.confirm(m.name+"의 담당을 "+COACH[m.coach]+"에서 "+COACH[coach]+"로 바꿀까요?"))return;
   busy=true;
   if($("memberSearch"))$("memberSearch").disabled=true;
   for(const control of assignment.elements)control.disabled=true;
   try{state=await request("member-assignment",{memberId:m.id,coach});assignmentEdit=null;render();$("notice").textContent="담당 코치를 "+COACH[coach]+"로 변경했습니다.";}
   catch(err){stateError(err);for(const control of assignment.elements)control.disabled=false;}
   finally{busy=false;if($("memberSearch"))$("memberSearch").disabled=false;}
   return;
  }
  const f=e.target.closest("[data-member-note]");if(!f)return;e.preventDefault();
  if(busy||memberEdit?.id!==f.dataset.memberNote)return;
  memberEdit.text=f.elements.lessonNote.value;clear();
  let lessonNote;
  try{lessonNote=normalizeLessonNote(memberEdit.text);}catch(err){stateError(err);return;}
  busy=true;role.disabled=true;
  if($("memberSearch"))$("memberSearch").disabled=true;
  for(const control of f.elements)control.disabled=true;
  try{state=await request("member-note",{memberId:memberEdit.id,lessonNote,expected:memberEdit.base});memberEdit=null;render();$("notice").textContent=lessonNote?"레슨 메모를 저장했습니다.":"레슨 메모를 지웠습니다.";}
  catch(err){
   stateError(err);
   if(err?.status===409&&err.message===STALE_NOTE&&memberEdit){
    // Reload the saved note so the next save compares against it; the typed text stays in the editor.
    try{
     const rev=revision,latest=await request("state");
     if(rev===revision&&memberEdit){
      state=latest;const current=state.members.find(m=>m.id===memberEdit.id)?.lessonNote||"";
      memberEdit.base=current;memberEdit.conflict=current;render();stateError(err);return;
     }
    }catch{}
   }
   for(const control of f.elements)control.disabled=false;
  }
  finally{busy=false;role.disabled=false;if($("memberSearch"))$("memberSearch").disabled=false;}
 });
}
document.querySelector(".tabs").addEventListener("click",e=>{if(busy)return;const b=e.target.closest("[data-view]");if(b)switchView(b.dataset.view);});
$("scheduleDatePicker")?.addEventListener("change",e=>{
 if(busy||!validISODate(e.target.value))return;
 date=e.target.value;focusSlot=null;calendarMode="day";calendarModeChosen=true;clear();render();
});
$("calendarMode")?.addEventListener("click",e=>{
 const button=e.target.closest("[data-mode-view]");
 if(!button||busy)return;
 calendarMode=button.dataset.modeView;calendarModeChosen=true;clear();render();
});
$("weekBoard")?.addEventListener("click",e=>{
 const button=e.target.closest("[data-slot-open]");
 if(!button||busy)return;
 date=button.dataset.date;calendarMode="day";focusSlot=button.dataset.slotOpen;clear();render();
 $("lesson-"+button.dataset.slotOpen)?.focus();
});
$("dates").addEventListener("click",e=>{if(busy)return;const b=e.target.closest("[data-date]");if(b){date=b.dataset.date;focusSlot=null;clear();render();$("dates").querySelector("[aria-pressed=true]")?.focus();}});
$("slots").addEventListener("click",e=>{
 const b=e.target.closest("[data-show-day]");
 if(!b||busy)return;
 const was=focusSlot;focusSlot=null;render();
 $("lesson-"+was)?.focus();
});
$("slots").addEventListener("change",e=>{
 const form=e.target.closest("[data-attendance]");if(!form)return;
 if(e.target.name==="status"&&Object.prototype.hasOwnProperty.call(DEDUCT_DEFAULT,e.target.value))form.elements.deducted.checked=DEDUCT_DEFAULT[e.target.value];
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
 try{state=await request("attendance",attendancePayload(data,before));drafts.delete(rowKey(data.slotId,data.memberId));render();$("notice").textContent=before?.deducted&&!data.deducted?"저장했습니다. 이전 차감 1회를 되돌렸습니다.":data.deducted&&!before?.deducted?"출결을 저장하고 수강권 1회를 차감했습니다.":"출결을 저장했습니다."; }
 catch(e){
  stateError(e);
  if(e?.status===409&&e.message===STALE_ATTENDANCE){
   // Keep the operator's input as a draft and reload the saved values so the preview compares against the current record.
   drafts.set(rowKey(data.slotId,data.memberId),data);
   try{
    const rev=revision,latest=await request("state");
    if(rev===revision){
     state=latest;const now=storedRow(data);
     if(now&&now.status===data.status&&now.deducted===data.deducted)drafts.delete(rowKey(data.slotId,data.memberId));
     render();stateError(e);
    }
   }catch{}
  }
  for(const control of form.elements)control.disabled=false;
 }
 finally{busy=false;role.disabled=false;}
});
$("modeLabel").textContent=browserMode?"저장은 지금 사용 중인 브라우저에만 반영됩니다.":"SQLite 가상 데이터에 저장합니다. 역할 선택은 실제 로그인 기능이 아닙니다.";
if(browserMode){
 $("reset").hidden=false;$("reset").addEventListener("click",()=>{
   if(busy||!window.confirm("이 브라우저의 가상 출결과 레슨 메모를 초기화할까요?"))return;
   drafts.clear();memberEdit=null;toBrowser(seed());refresh();
 });
}
if(staffFeature)checkStaff();else{show("workArea",true);refresh();}
}
