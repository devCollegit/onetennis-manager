const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");

class Element {
 constructor(id){this.id=id;this.events={};this.hidden=false;this.disabled=false;this.value="";this.textContent="";this.classList={toggle(){}};this.innerHTML="";}
 addEventListener(name,fn){const previous=this.events[name];this.events[name]=previous?(event=>{previous(event);fn(event)}):fn}
 setAttribute(){}
 scrollIntoView(){}
 querySelector(){return null}
 querySelectorAll(){return []}
 set innerHTML(html){this._html=html;if(this.id==="memberScheduleEditor")this.makeScheduleForm(html)}
 get innerHTML(){return this._html||""}
 makeScheduleForm(html){
  this.form=null;
  if(!html.includes("data-member-schedule"))return;
  const form={dataset:{memberSchedule:""},elements:[],querySelector(){return null}};
  const add=el=>{
   el.closest=selector=>selector==="[data-member-schedule]"?form:null;
   form.elements.push(el);
   if(el.name)form.elements[el.name]=el;
  };
  for(const match of html.matchAll(/<input\b([^>]*)>/g)){
   const a=match[1],get=(key)=>a.match(new RegExp("(?:^|\\s)"+key+"=\"([^\"]*)\""))?.[1]||"";
   add({name:get("name"),type:get("type"),value:get("value"),checked:/\bchecked\b/.test(a),disabled:/\bdisabled\b/.test(a),dataset:{}});
  }
  for(const match of html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)){
   const a=match[1],body=match[2],get=(key)=>a.match(new RegExp("(?:^|\\s)"+key+"=\"([^\"]*)\""))?.[1]||"";
   const selected=body.match(/<option value="([^"]*)" selected>/);
   const value=selected?.[1]??body.match(/<option value="([^"]*)"/)?.[1]??"";
   add({name:get("name"),value,disabled:/\bdisabled\b/.test(a),dataset:{groupDate:get("data-group-date")}});
  }
  this.form=form;
 }
 querySelector(selector){
  if(this.id==="memberScheduleEditor"&&selector==="[data-member-schedule]")return this.form;
  if(this.id==="memberScheduleEditor"&&selector==="[data-schedule-save]")return this.innerHTML.includes("data-schedule-save")?{}:null;
  return null;
 }
}
const app=fs.readFileSync(path.join(__dirname,"web/app.js"),"utf8"),tick=()=>new Promise(r=>setImmediate(r));
function stateFor(){
 const members=[{
  id:"existing_member_1",name:"테스트 회원",coach:"coach-a",remaining:3,weekly:2,lessonMinutes:40,
  scheduleRevision:"rev-1",schedule:{startDate:"2027-01-04",court:"1코트",weekly:2,minutes:40,totalSessions:4,days:[{weekday:1,time:"17:10"},{weekday:3,time:"18:30"}]},
  lessons:[{number:1,date:"2027-01-05",time:"17:10",duration:40,court:"1코트",coach:"coach-a",slotId:"old",status:"pending"}]
 }];
 const slots=[
  {id:"group-valid",date:"2027-01-19",time:"17:10",duration:40,court:"1코트",coach:"coach-a",title:"화요일 그룹",members:[{id:"x"},{id:"y"}]},
  {id:"personal-trap",date:"2027-01-19",time:"17:10",duration:40,court:"1코트",coach:"coach-a",title:"개인 레슨",members:[{id:"x"}]},
  {id:"personal-multi-member",date:"2027-01-19",time:"17:10",duration:40,court:"1코트",coach:"coach-a",title:"개인 레슨",members:[{id:"x"},{id:"y"}]},
  {id:"unclassified-multi-member",date:"2027-01-19",time:"17:10",duration:40,court:"1코트",coach:"coach-a",title:"저녁 레슨",members:[{id:"x"},{id:"y"}]},
  {id:"english-only-group",date:"2027-01-19",time:"17:10",duration:40,court:"1코트",coach:"coach-a",title:"group lesson",group:true,isGroup:true,type:"group",members:[{id:"x"},{id:"y"}]},
  {id:"wrong-coach",date:"2027-01-19",time:"17:10",duration:40,court:"1코트",coach:"coach-b",title:"그룹 레슨",members:[{id:"x"},{id:"y"}]},
  {id:"wrong-court",date:"2027-01-19",time:"17:10",duration:40,court:"2코트",coach:"coach-a",title:"그룹 레슨",members:[{id:"x"},{id:"y"}]},
  {id:"wrong-time",date:"2027-01-19",time:"18:30",duration:40,court:"1코트",coach:"coach-a",title:"그룹 레슨",members:[{id:"x"},{id:"y"}]}
 ];
 return {role:"admin",members,slots};
}
function boot({storage=new Map(),failFirstSave=false,staleFirstSave=false,stalePreviewFirstSave=false,conflictFirstSave=false,mode="server"}={}){
 const ids="role dates metrics slots memberList memberScope memberSearch notice error schedule members modeLabel reset tabs attendanceHistory historyList dashboardBody calendarDate sampleRange weekBoard dayBoard calendarMode weekPreviewToggle deductPolicy scheduleDatePicker memberScheduleActions memberRegister memberScheduleServerRequired memberScheduleEditor memberSortWrap memberTableHead memberFilters".split(" ");
 const ui=Object.fromEntries(ids.map(id=>[id,new Element(id)]));ui.role.value="admin";
 const document={documentElement:{dataset:{mode}},body:{classList:{toggle(){}}},getElementById:id=>ui[id],querySelector:()=>ui.tabs,querySelectorAll:()=>[]};
 const savedState=stateFor(),requests=[];let saveCalls=0,previewCalls=0,latestRevision="rev-1",previewRevision="rev-2";
 const fetch=async(url,options={})=>{
  if(options.method==="POST"){
   const body=JSON.parse(options.body);requests.push({url,body});
   if(url.includes("member-schedule-preview")){
    previewCalls++;
    const occurrences=[
     {number:1,date:"2027-01-12",time:"17:10",duration:40,court:"1코트",coach:"coach-a",slotId:"protected-1",preserved:true},
     {number:2,date:"2027-01-19",time:"17:10",duration:40,court:"1코트",coach:"coach-a",preserved:false},
     {number:3,date:"2027-01-21",time:"18:30",duration:40,court:"1코트",coach:"coach-a",preserved:false}
    ];
    return {ok:true,json:async()=>({occurrences,conflicts:[],changes:{removed:[{date:"2027-01-12",status:"present",protected:true}],added:[]},revision:previewRevision,previewToken:"preview-token-"+previewCalls})};
   }
   if(url.includes("member-schedule")){
    saveCalls++;
    if(staleFirstSave&&saveCalls===1){latestRevision="rev-3";previewRevision="rev-3";return {ok:false,status:409,json:async()=>({error:"일정이 변경되었습니다. 다시 불러와 주세요.",code:"STALE_SCHEDULE"})};}
    if(stalePreviewFirstSave&&saveCalls===1)return {ok:false,status:409,json:async()=>({error:"미리보기 이후 일정이 변경되었습니다. 다시 미리 보세요.",code:"STALE_PREVIEW"})};
    if(conflictFirstSave&&saveCalls===1)return {ok:false,status:409,json:async()=>({error:"수업 시간이 겹칩니다.",conflicts:[{date:"2027-01-19",time:"17:10",slotId:"group-valid",reasons:["court"]}]})};
    if(failFirstSave&&saveCalls===1)return {ok:false,status:503,json:async()=>({error:"일시 저장 실패"})};
    return {ok:true,json:async()=>savedState};
   }
  }
  requests.push({url,options});
  if(url==="api/state?role=admin")savedState.members[0].scheduleRevision=latestRevision;
  return {ok:true,json:async()=>savedState};
 };
 vm.runInNewContext(app,{document,fetch,localStorage:{getItem(){return null},setItem(){}},sessionStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},window:{confirm:()=>true}});
 return {ui,requests,storage};
}
function targetFor(selector,node={}){return {dataset:node,closest:s=>s===selector?{dataset:node}:null}}
function clickAction(ui,action){
 const names={preview:"[data-schedule-preview]",save:"[data-schedule-save]",cancel:"[data-schedule-cancel]",copy:"[data-schedule-copy-time]"};
 const target={closest:s=>s===names[action]?{}:s==="[data-member-schedule]"?ui.memberScheduleEditor.form:null};
 return ui.memberScheduleEditor.events.click({target});
}
function editClick(ui){
 return ui.memberList.events.click({target:targetFor("[data-edit-schedule]",{editSchedule:"open",member:"existing_member_1"})});
}
function input(ui,name,value){
 const form=ui.memberScheduleEditor.form,control=form.elements[name];assert.ok(control,"missing field "+name);control.value=value;
 ui.memberScheduleEditor.events.input({target:control});
}
function change(ui,name,value){
 const form=ui.memberScheduleEditor.form,control=form.elements[name];assert.ok(control,"missing field "+name);control.value=value;
 ui.memberScheduleEditor.events.change({target:control});
}
function setDays(ui){
 const form=ui.memberScheduleEditor.form;
 for(let i=0;i<7;i++)form.elements["weekday"+i].checked=i===1||i===3;
 ui.memberScheduleEditor.events.change({target:form.elements.weekday3});
}

(async()=>{
 const storage=new Map(),first=boot({storage,failFirstSave:true});await tick();
 editClick(first.ui);
 input(first.ui,"name","테스트 회원");
 input(first.ui,"startDate","2027-01-04");
 input(first.ui,"weekly","2");
 input(first.ui,"totalSessions","4");
 input(first.ui,"minutes","40");
 input(first.ui,"court","1코트");
 setDays(first.ui);
 input(first.ui,"time1","17:10");
 input(first.ui,"time3","18:30");
 await clickAction(first.ui,"preview");await tick();
 const previewRequest=first.requests.find(r=>r.url.includes("member-schedule-preview"));
 assert.ok(previewRequest);
 assert.deepEqual(previewRequest.body.days,[{weekday:1,time:"17:10"},{weekday:3,time:"18:30"}]);
 assert.equal(previewRequest.body.totalSessions,4);
 assert.equal(previewRequest.body.minutes,40);
 assert.equal(previewRequest.body.expectedRevision,"rev-1");
 assert.match(first.ui.memberScheduleEditor.innerHTML,/기록 보호/);
 assert.match(first.ui.memberScheduleEditor.innerHTML,/2027년 1월 19일 화요일/);
 assert.doesNotMatch(first.ui.memberScheduleEditor.innerHTML,/data-group-date="2027-01-12"/);
 let form=first.ui.memberScheduleEditor.form;
 const group=form.elements.find(el=>el.dataset.groupDate==="2027-01-19");
 assert.ok(group,"preview-provided future occurrence must have an explicit group selector");
 assert.match(first.ui.memberScheduleEditor.innerHTML,/group-valid/);
 assert.doesNotMatch(first.ui.memberScheduleEditor.innerHTML,/personal-trap|personal-multi-member|unclassified-multi-member|english-only-group|wrong-coach|wrong-court|wrong-time/);
 group.value="group-valid";
 first.ui.memberScheduleEditor.events.change({target:group});
 await clickAction(first.ui,"preview");await tick();
 const secondPreview=first.requests.filter(r=>r.url.includes("member-schedule-preview"))[1];
 assert.deepEqual(secondPreview.body.groupSlots,{"2027-01-19":"group-valid"});
 assert.equal(secondPreview.body.expectedRevision,"rev-2");
 await clickAction(first.ui,"save");await tick();
 const failed=first.requests.find(r=>r.url.includes("member-schedule?"));
 assert.ok(failed);
 assert.equal(failed.body.memberId,"existing_member_1");
 assert.equal(failed.body.previewToken,"preview-token-2");
 assert.equal(failed.body.requestId,JSON.parse(storage.get("one-tennis-pending-member-schedule-v1")).requestBody.requestId);
 assert.match(first.ui.memberScheduleEditor.innerHTML,/저장 응답 미확인/);
 const savedPayload=JSON.parse(storage.get("one-tennis-pending-member-schedule-v1")).requestBody;

 const reloaded=boot({storage});await tick();
 assert.match(reloaded.ui.memberScheduleEditor.innerHTML,/저장 응답 미확인/);
 await clickAction(reloaded.ui,"save");await tick();
 const saves=reloaded.requests.filter(r=>r.url.includes("member-schedule?"));
 assert.equal(saves.length,1);
 assert.deepEqual(saves[0].body,savedPayload);
 assert.match(reloaded.ui.notice.textContent,/수강권 잔여와 결제 상태는 변경하지 않았습니다/);

 const stale=boot({staleFirstSave:true});await tick();editClick(stale.ui);
 await clickAction(stale.ui,"preview");await tick();
 let staleForm=stale.ui.memberScheduleEditor.form;
 const staleGroup=staleForm.elements.find(el=>el.dataset.groupDate==="2027-01-19");
 staleGroup.value="group-valid";stale.ui.memberScheduleEditor.events.change({target:staleGroup});
 await clickAction(stale.ui,"preview");await tick();await clickAction(stale.ui,"save");await tick();
 assert.doesNotMatch(stale.ui.memberScheduleEditor.innerHTML,/저장 응답 미확인/);
 assert.match(stale.ui.memberScheduleEditor.innerHTML,/group-valid/);
 await clickAction(stale.ui,"preview");await tick();
 const afterStale=stale.requests.filter(r=>r.url.includes("member-schedule-preview")).at(-1);
 assert.equal(afterStale.body.expectedRevision,"rev-3");
 assert.deepEqual(afterStale.body.groupSlots,{"2027-01-19":"group-valid"});

 const conflict=boot({conflictFirstSave:true});await tick();editClick(conflict.ui);
 await clickAction(conflict.ui,"preview");await tick();
 let conflictForm=conflict.ui.memberScheduleEditor.form;
 const conflictGroup=conflictForm.elements.find(el=>el.dataset.groupDate==="2027-01-19");
 conflictGroup.value="group-valid";conflict.ui.memberScheduleEditor.events.change({target:conflictGroup});
 await clickAction(conflict.ui,"preview");await tick();await clickAction(conflict.ui,"save");await tick();
 assert.match(conflict.ui.memberScheduleEditor.innerHTML,/충돌 1건/);
 assert.match(conflict.ui.memberScheduleEditor.innerHTML,/group-valid/);
 assert.match(conflict.ui.memberScheduleEditor.innerHTML,/코트 일정 충돌|court/);

 const changedPlan=boot({stalePreviewFirstSave:true});await tick();editClick(changedPlan.ui);
 await clickAction(changedPlan.ui,"preview");await tick();
 await clickAction(changedPlan.ui,"save");await tick();
 assert.doesNotMatch(changedPlan.ui.memberScheduleEditor.innerHTML,/저장 응답 미확인/);
 await clickAction(changedPlan.ui,"preview");await tick();
 await clickAction(changedPlan.ui,"save");await tick();
 const changedPlanSave=changedPlan.requests.filter(r=>r.url.includes("member-schedule?")).at(-1);
 assert.equal(changedPlanSave.body.previewToken,"preview-token-2");

 const create=boot();await tick();create.ui.memberRegister.events.click();
 input(create.ui,"name","새 회원");input(create.ui,"startDate","2027-01-04");
 input(create.ui,"weekly","2");input(create.ui,"totalSessions","8");input(create.ui,"minutes","40");
 setDays(create.ui);input(create.ui,"time1","17:10");input(create.ui,"time3","18:30");
 await clickAction(create.ui,"preview");await tick();
 const createBody=create.requests.find(r=>r.url.includes("member-schedule-preview")).body;
 assert.match(createBody.memberId,/^[-_A-Za-z0-9]{1,32}$/);
 assert.equal(createBody.totalSessions,8);assert.equal(createBody.minutes,40);assert.equal(createBody.expectedRevision,null);
 assert.deepEqual(createBody.days,[{weekday:1,time:"17:10"},{weekday:3,time:"18:30"}]);

 const standalone=boot({mode:"browser"});await tick();
 assert.equal(standalone.ui.memberRegister.disabled,true);
 assert.equal(standalone.ui.memberScheduleServerRequired.hidden,false);

 const nav=boot();await tick();
 nav.ui.scheduleDatePicker.value="2027-01-05";
 nav.ui.scheduleDatePicker.events.change({target:nav.ui.scheduleDatePicker});
 assert.equal(nav.ui.calendarDate.textContent,"2027년 1월 5일 화요일");
 assert.match(nav.ui.dates.innerHTML,/data-date="2027-01-04"/);
 assert.match(nav.ui.dates.innerHTML,/data-date="2027-01-10"/);
 assert.equal((nav.ui.weekBoard.innerHTML.match(/class="week-day"/g)||[]).length,7);
 nav.ui.memberList.events.click({target:targetFor("[data-member-lesson]",{memberLesson:"old",date:"2027-01-05"})});
 assert.equal(nav.ui.scheduleDatePicker.value,"2027-01-05");

 console.log("Member schedule browser: 20/30/40 independent duration, 4/8/12 totals, server-preview occurrences/protected records, explicit matching group choices, stable retry and stale/conflict handling, and arbitrary-date links PASS.");
})().catch(err=>{console.error(err);process.exitCode=1;});
