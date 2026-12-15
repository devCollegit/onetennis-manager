const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const app=fs.readFileSync(path.join(__dirname,"web/app.js"),"utf8");
const {scope,seed}=require("./web/app.js");
class Element {
 constructor(){this.events={};this.hidden=false;this.innerHTML="";this.textContent="";this.value="";this.elements=[];}
 addEventListener(k,fn){this.events[k]=fn;}
 replaceChildren(){this.innerHTML="";} querySelectorAll(){return [];} setAttribute(){} focus(){} querySelector(){return {focus(){}};}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function boot(mode,cap,{initialRole="coach-a",undoFixture=false}={}){
 const ids="role dashboard dashboardBody dashboardScope dates metrics slots memberList memberScope memberSearch notice error schedule members modeLabel reset tabs attendanceHistory historyList staffSignIn staffBar staffIdentity staffSignOut demoRole demoNote staffGate staffGateHelp staffCode staffRole staffRetry workArea exportTab attendanceExport exportForm exportPreview exportDownload exportStatus exportRows exportStart exportEnd staffAccessTab staffAccess staffAccessControls staffAccessAudit staffIssuedCode weekPreviewToggle weekPreviewStatus weekPreviewRows weekPreview importPreviewTab importPreview importPreviewRun importPreviewClear importPreviewStatus importPreviewRows renewalPreviewTab renewalPreview renewalRequest renewalExamples renewalPreviewRun renewalPreviewClear renewalPreviewForm renewalPreviewStatus renewalPreviewResults renewalApply renewalActiveDays renewalUndo renewalUndoPanel renewalUndoPrompt renewalUndoCancel renewalUndoConfirm renewalDue renewalDueStatus renewalDueRows renewalDueRefresh renewalHistory renewalHistoryRows renewalHistoryStatus renewalHistoryRetry".split(" ");
 const ui=Object.fromEntries(ids.map(id=>[id,new Element()]));
 ui.role.value="admin";ui.staffRole.value="coach-a";ui.staffSignIn.elements=[ui.staffRole,ui.staffCode];
 ui.exportStart.value=ui.exportStart.defaultValue="2026-12-14";ui.exportEnd.value=ui.exportEnd.defaultValue="2026-12-18";
 const downloads=[];
 const calls=[];let noteExpires=false, crossYear=false, finishPreview, finishDue, denyRenewal=false, restored=false;
 const answer=(status,body)=>({ok:status>=200&&status<300,status,json:async()=>body});
 const fetch=async(url,opt)=>{
  calls.push([url,opt]);
  if(url.startsWith("api/attendance-export-preview?")){
   const params=new URLSearchParams(url.split("?")[1]);
   const start=params.get("start"),end=params.get("end");
   const rows=start==="2026-12-15"?[]:[{memberName:"<가상 가람>",date:start,time:"18:00",court:"1코트",coach:"coach-a",status:"present",deducted:true}];
   return answer(200,{start,end,rowCount:rows.length,rows});
  }
  if(url.startsWith("api/attendance-export.xlsx?"))return {
   ok:true,status:200,headers:{get:()=>"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"},
   blob:async()=>new Blob(["simulated workbook"])
  };
  if(url==="api/session")return answer(cap,scope(seed(),initialRole));
  if(url==="api/login")return JSON.parse(opt.body).code==="TEST-ONLY"?answer(200,scope(seed(),JSON.parse(opt.body).role)):answer(401,{});
  if(url==="api/logout")return answer(204,null);
  const audit={coaches:[{role:"coach-a",status:"active",expiresAt:null}],audit:[{action:"reassignment",at:"2026-12-12T00:30:00Z",memberId:"m1",fromCoach:"coach-a",toCoach:"coach-b"}]};
  if(url==="api/staff-access")return answer(200,audit);
  if(url==="api/renewal-setting")return opt.method==="POST"&&denyRenewal?answer(409,{}):answer(200,undoFixture&&!restored?{days:14,undoToken:"TEST-UNDO"}:{days:7,undoToken:null});
  if(url==="api/renewal-history")return answer(200,{entries:undoFixture?(restored?[
   {action:"undo",beforeDays:14,afterDays:7,at:"2026-12-12T10:34:00Z"},
   {action:"apply",beforeDays:7,afterDays:14,at:"2026-12-12T10:33:00Z"},
  ]:[{action:"apply",beforeDays:7,afterDays:14,at:"2026-12-12T10:33:00Z"}]):[]});
  if(url==="api/renewal-due")return new Promise(resolve=>{finishDue=()=>resolve(answer(200,{referenceDate:"2026-12-14",days:7,members:[{id:"m2",name:"<가상 나래>",renewalDate:"2026-12-18"}]}));});
  if(url==="api/renewal-undo"){restored=true;return answer(200,{days:7,undoToken:null});}
  if(url==="api/renewal-preview?days=14")return answer(200,{referenceDate:"2026-12-14",previewToken:"TEST-PREVIEW",
   current:{days:7,members:[{id:"m2",name:"가상 나래",renewalDate:"2026-12-18"}]},
   proposed:{days:14,members:[{id:"m2",name:"가상 나래",renewalDate:"2026-12-18"},{id:"m1",name:"가상 가람",renewalDate:"2026-12-28"}]},
  });
  if(url==="api/import-preview")return new Promise(resolve=>{finishPreview=()=>resolve(answer(200,{summary:{valid:0,duplicate:1,invalid:1},rows:[
   {line:2,id:"m1",name:"가상회원 가람",status:"duplicate",issues:["existing_id"]},
   {line:3,id:"bad",name:"",status:"invalid",issues:["required"]},
  ]}));});
  if(url==="api/week-preview"&&crossYear)return answer(200,{weekStart:"2026-12-29",weekEnd:"2027-01-02",entries:[]});
  if(url==="api/week-preview")return answer(200,{weekStart:"2026-12-21",weekEnd:"2026-12-25",entries:[
   {id:"preview-1",date:"2026-12-21",time:"18:00",duration:40,court:"1코트",coach:"coach-a",title:"입문 그룹 레슨",conflicts:[
    {resource:"court",otherId:"preview-2",otherSource:"projection"},
    {resource:"coach",otherId:"preview-2",otherSource:"saved",otherTime:"18:35",otherDuration:20,otherCourt:"2코트",otherCoach:"coach-a"},
   ]},
   {id:"preview-2",date:"2026-12-21",time:"18:20",duration:20,court:"1코트",coach:"coach-a",title:"겹침 예시",conflicts:[{resource:"court",otherId:"preview-1"}]},
  ]});
  if(url==="api/staff-invite")return answer(200,{...audit,invitation:{role:"coach-a",code:"TEST-INVITE",expiresAt:"2026-12-12T00:40:00Z"}});
  if(url==="api/staff-revoke")return answer(200,{coaches:[{role:"coach-a",status:"inactive",expiresAt:null}],audit:[{action:"revoke",role:"coach-a",at:"2026-12-12T00:31:00Z"}]});
  if(url==="api/member-note"&&noteExpires)return answer(401,{});
  if(url.startsWith("api/state?role="))return answer(200,scope(seed(),url.split("=")[1]));
  assert.fail("unexpected request: "+url);
 };
 const document={documentElement:{dataset:{mode}},getElementById:id=>ui[id],querySelector:()=>ui.tabs,querySelectorAll:()=>[],body:{append(){}},createElement:()=>({click(){downloads.push(this.download);},remove(){}})};
 vm.runInNewContext(app,{document,fetch,URLSearchParams,URL,localStorage:{getItem:()=>null,setItem(){}},
  window:{confirm:()=>true,setTimeout(fn){fn();}}});
 return {ui,calls,downloads,finishPreview(){finishPreview();},finishDue(){finishDue();},beginExpiry(){noteExpires=true;},expireRenewal(){denyRenewal=true;},crossYear(v=true){crossYear=v;}};
}
const submit={preventDefault(){}};
(async()=>{
 const standalone=boot("browser",401);await tick();
 assert.equal(standalone.calls.length,0);assert.equal(standalone.ui.workArea.hidden,false);
 const legacy=boot("server",404);await tick();
 assert.deepEqual(legacy.calls.map(x=>x[0]),["api/session","api/state?role=admin"]);
 assert.equal(legacy.ui.demoRole.hidden,false);assert.equal(legacy.ui.staffGate.hidden,true);
 const unavailable=boot("server",500);await tick();
 assert.equal(unavailable.ui.workArea.hidden,true);assert.equal(unavailable.ui.staffSignIn.hidden,true);
 assert.equal(unavailable.ui.staffRetry.hidden,false);assert.equal(unavailable.calls.length,1);
 const session=boot("server",200,{initialRole:"coach-b"});await tick();
 assert.match(session.ui.staffIdentity.textContent,/코치 B/);assert.match(session.ui.memberList.innerHTML,/다온/);
 assert.doesNotMatch(session.ui.memberList.innerHTML,/가람|결제/);
 assert.deepEqual(session.calls.map(x=>x[0]),["api/session"]);
 const shell=boot("server",401);const {ui,calls}=shell;await tick();
 assert.equal(ui.workArea.hidden,true);assert.equal(ui.demoRole.hidden,true);assert.equal(ui.staffSignIn.hidden,false);
 assert.doesNotMatch(ui.memberList.innerHTML,/가람|다온/);
 ui.staffCode.value="invalid";await ui.staffSignIn.events.submit(submit);
 assert.match(ui.error.textContent,/맞지 않거나/);assert.equal(ui.staffCode.value,"");
 ui.staffCode.value="TEST-ONLY";await ui.staffSignIn.events.submit(submit);
 assert.equal(ui.workArea.hidden,false);assert.equal(ui.staffBar.hidden,false);assert.equal(ui.staffGate.hidden,true);
 assert.match(ui.memberList.innerHTML,/가람/);assert.doesNotMatch(ui.memberList.innerHTML,/다온|결제/);
 assert.equal(ui.staffCode.value,"");
 assert.deepEqual(JSON.parse(calls.at(-1)[1].body),{role:"coach-a",code:"TEST-ONLY"});
 ui.memberSearch.value="가람";
 const otherView={dataset:{view:"members"}};ui.tabs.events.click({target:{closest:()=>otherView}});
 await ui.staffSignOut.events.click();
 assert.equal(ui.workArea.hidden,true);assert.equal(ui.staffSignIn.hidden,false);assert.equal(ui.memberSearch.value,"");
 assert.doesNotMatch(ui.memberList.innerHTML,/가람|다온/);assert.equal(calls.at(-1)[0],"api/logout");
 ui.staffCode.value="TEST-ONLY";await ui.staffSignIn.events.submit(submit);
 assert.equal(ui.dashboard.hidden,false);assert.equal(ui.schedule.hidden,true);assert.equal(ui.members.hidden,true);
 ui.tabs.events.click({target:{closest:()=>({dataset:{view:"schedule"}})}});assert.equal(ui.schedule.hidden,false);assert.equal(ui.dashboard.hidden,true);
 shell.beginExpiry();
 ui.memberList.events.click({target:{closest:()=>({dataset:{editNote:"open",member:"m1"}})}});
 const f={dataset:{memberNote:"m1"},elements:Object.assign([{},{},{}],{lessonNote:{value:"가상 변경"}})};
 await ui.memberList.events.submit({target:{closest:()=>f},preventDefault(){}});
 assert.equal(calls.at(-1)[0],"api/member-note");assert.equal(ui.workArea.hidden,true);assert.equal(ui.staffSignIn.hidden,false);
 assert.match(ui.error.textContent,/접속이 끝났습니다/);assert.doesNotMatch(ui.memberList.innerHTML,/가람|가상 변경/);
 const staffView=(ui,view)=>ui.tabs.events.click({target:{closest:()=>({dataset:{view}})}});
 const accessAction=(ui,accessAction,coach)=>ui.staffAccess.events.click({target:{closest:()=>({dataset:{accessAction,coach}})}});
 assert.equal(standalone.ui.staffAccessTab.hidden,true);
 assert.equal(legacy.ui.staffAccessTab.hidden,true);
 assert.equal(session.ui.staffAccessTab.hidden,true);
 staffView(session.ui,"staff-access");await tick();
 assert.deepEqual(session.calls.map(x=>x[0]),["api/session"]);
 const owner=boot("server",200,{initialRole:"admin"});await tick();
 assert.equal(owner.ui.staffAccessTab.hidden,false);
 assert.equal(standalone.ui.weekPreviewToggle.hidden,true);
 assert.equal(legacy.ui.weekPreviewToggle.hidden,true);
 assert.equal(session.ui.weekPreviewToggle.hidden,true);
 assert.equal(owner.ui.weekPreviewToggle.hidden,true);staffView(owner.ui,"schedule");assert.equal(owner.ui.weekPreviewToggle.hidden,false);
 assert.equal(standalone.ui.exportTab.hidden,true);
 assert.equal(legacy.ui.exportTab.hidden,true);
 assert.equal(session.ui.exportTab.hidden,true);
 assert.equal(owner.ui.exportTab.hidden,false);
 staffView(owner.ui,"attendance-export");
 assert.equal(owner.ui.exportDownload.disabled,true);
 await owner.ui.exportForm.events.submit(submit);
 assert.match(owner.ui.exportRows.innerHTML,/&lt;가상 가람&gt;.*1회 차감/);
 assert.equal(owner.ui.exportDownload.disabled,false);
 await owner.ui.exportDownload.events.click();
 assert.deepEqual(owner.downloads,["onetennis-attendance_2026-12-14_2026-12-18.xlsx"]);
 owner.ui.exportStart.value=owner.ui.exportEnd.value="2026-12-15";
 owner.ui.exportStart.events.input();
 assert.equal(owner.ui.exportDownload.disabled,true);
 assert.equal(owner.ui.exportRows.innerHTML,"");
 await owner.ui.exportForm.events.submit(submit);
 assert.match(owner.ui.exportRows.innerHTML,/등록된 레슨 기록이 없습니다/);
 staffView(owner.ui,"schedule");
 assert.equal(owner.ui.attendanceExport.hidden,true);
 assert.equal(owner.ui.exportRows.innerHTML,"");
 await owner.ui.weekPreviewToggle.events.click();
 assert.equal(owner.calls.at(-1)[0],"api/week-preview");
 assert.equal(owner.calls.at(-1)[1].method,undefined);
 assert.equal(owner.ui.weekPreview.hidden,false);
 assert.match(owner.ui.weekPreviewStatus.textContent,/가상 일정 2건 · 겹치는 일정 2건/);
 // #5: 미리보기 기간은 연도까지 표시. 같은 해면 시작에만, 해가 바뀌면 양쪽 모두.
 assert.match(owner.ui.weekPreviewStatus.textContent,/^2026\. 12\. 21\. \(월\) ~ 12\. 25\. \(금\)/);
 await owner.ui.weekPreviewToggle.events.click();owner.crossYear();await owner.ui.weekPreviewToggle.events.click();await tick();
 assert.match(owner.ui.weekPreviewStatus.textContent,/^2026\. 12\. 29\. \(화\) ~ 2027\. 1\. 2\. \(토\)/);
 await owner.ui.weekPreviewToggle.events.click();owner.crossYear(false);await owner.ui.weekPreviewToggle.events.click();await tick();
 assert.match(owner.ui.weekPreviewRows.innerHTML,/코트 겹침 · 미리보기 18:20–18:40 겹침 예시/);
 assert.match(owner.ui.weekPreviewRows.innerHTML,/코치 겹침 · 이미 등록된 수업 18:35–18:55 · 2코트 · 코치 A/);
 assert.match(owner.ui.weekPreviewRows.innerHTML,/18:00–18:40/);
 await owner.ui.weekPreviewToggle.events.click();
 assert.equal(owner.ui.weekPreview.hidden,true);
 assert.equal(owner.ui.weekPreviewRows.innerHTML,"");
 assert.equal(standalone.ui.importPreviewTab.hidden,true);
 assert.equal(legacy.ui.importPreviewTab.hidden,true);
 assert.equal(session.ui.importPreviewTab.hidden,true);
 assert.equal(owner.ui.importPreviewTab.hidden,false);
 staffView(owner.ui,"import-preview");
 assert.equal(owner.ui.importPreview.hidden,false);
 let importRun=owner.ui.importPreviewRun.events.click();
 assert.equal(owner.calls.at(-1)[0],"api/import-preview");
 assert.equal(owner.calls.at(-1)[1].method,undefined);
 assert.equal(owner.ui.importPreviewRun.disabled,true);
 owner.ui.importPreviewClear.events.click();
 owner.finishPreview();await importRun;
 assert.equal(owner.ui.importPreviewRows.innerHTML,"");
 importRun=owner.ui.importPreviewRun.events.click();
 owner.finishPreview();await importRun;
 assert.match(owner.ui.importPreviewStatus.textContent,/중복 1건 · 오류 1건/);
 assert.match(owner.ui.importPreviewRows.innerHTML,/기존 회원과 같은 번호/);
 assert.match(owner.ui.importPreviewRows.innerHTML,/필수 값 누락/);
 staffView(owner.ui,"schedule");
 assert.equal(owner.ui.importPreview.hidden,true);
 assert.equal(owner.ui.importPreviewRows.innerHTML,"");
 assert.equal(standalone.ui.renewalPreviewTab.hidden,true);
 assert.equal(legacy.ui.renewalPreviewTab.hidden,true);
 assert.equal(session.ui.renewalPreviewTab.hidden,true);
 assert.equal(owner.ui.renewalPreviewTab.hidden,false);
 staffView(owner.ui,"renewal-preview");
 const renewalCallCount=owner.calls.length;
 owner.ui.renewalRequest.value="결제 금액을 바꿔줘";
 await owner.ui.renewalPreviewForm.events.submit(submit);
 assert.equal(owner.calls.length,renewalCallCount);
 assert.match(owner.ui.renewalPreviewStatus.textContent,/지원하는 요청/);
 owner.ui.renewalExamples.events.click({target:{closest:()=>({dataset:{days:"14"}})}});
 await owner.ui.renewalPreviewForm.events.submit(submit);
 assert.equal(owner.calls.at(-1)[0],"api/renewal-preview?days=14");
 assert.equal(owner.calls.at(-1)[1].method,undefined);
 assert.match(owner.ui.renewalPreviewResults.innerHTML,/가상 가람.*추가 표시/);
 owner.ui.renewalPreviewClear.events.click();
 assert.equal(owner.ui.renewalRequest.value,"");
 assert.equal(owner.ui.renewalPreviewResults.innerHTML,"");
 assert.equal(owner.ui.renewalApply.hidden,true);
 owner.ui.renewalExamples.events.click({target:{closest:()=>({dataset:{days:"14"}})}});
 await owner.ui.renewalPreviewForm.events.submit(submit);
 assert.equal(owner.ui.renewalApply.hidden,false);
 owner.expireRenewal();
 await owner.ui.renewalApply.events.click();
 await tick();
 const attempts=owner.calls.filter(([url,opts])=>url==="api/renewal-setting"&&opts.method==="POST");
 assert.equal(attempts.length,1);
 assert.deepEqual(JSON.parse(attempts[0][1].body),{previewToken:"TEST-PREVIEW",confirm:true});
 assert.equal(owner.ui.renewalApply.hidden,true);
 assert.match(owner.ui.renewalPreviewStatus.textContent,/적용을 확인하지 못했습니다/);
 assert.match(owner.ui.renewalActiveDays.textContent,/7일/);
 staffView(owner.ui,"staff-access");await tick();
 assert.equal(owner.ui.staffAccess.hidden,false);assert.equal(owner.ui.attendanceHistory.hidden,true);
 assert.match(owner.ui.staffAccessControls.innerHTML,/코치 A/);assert.match(owner.ui.staffAccessAudit.innerHTML,/가람 담당 변경: 코치 A → 코치 B/);
 assert.equal(owner.calls.at(-1)[0],"api/staff-access");
 accessAction(owner.ui,"invite","coach-a");await tick();
 assert.equal(owner.calls.at(-1)[0],"api/staff-invite");
 assert.deepEqual(JSON.parse(owner.calls.at(-1)[1].body),{role:"coach-a"});
 assert.match(owner.ui.staffIssuedCode.innerHTML,/TEST-INVITE/);
 assert.doesNotMatch(owner.ui.staffAccessAudit.innerHTML,/TEST-INVITE/);
 staffView(owner.ui,"schedule");
 assert.equal(owner.ui.staffAccess.hidden,true);assert.equal(owner.ui.staffIssuedCode.innerHTML,"");
 staffView(owner.ui,"staff-access");await tick();
 assert.equal(owner.ui.staffIssuedCode.hidden,true);
 accessAction(owner.ui,"revoke","coach-a");await tick();
 assert.equal(owner.calls.at(-1)[0],"api/staff-revoke");
 assert.match(owner.ui.staffAccessAudit.innerHTML,/코치 A 접속 회수/);
 assert.match(owner.ui.staffAccessControls.innerHTML,/접속 없음/);
 await owner.ui.staffSignOut.events.click();
 assert.equal(owner.ui.staffAccessTab.hidden,true);assert.equal(owner.ui.staffAccessAudit.innerHTML,"");
 const undoOwner=boot("server",200,{initialRole:"admin",undoFixture:true});await tick();
 staffView(undoOwner.ui,"renewal-preview");await tick();
 assert.equal(undoOwner.ui.renewalUndo.hidden,false);
 assert.match(undoOwner.ui.renewalHistoryRows.innerHTML,/적용.*7일 → 14일/);
 undoOwner.ui.renewalUndo.events.click();
 assert.equal(undoOwner.ui.renewalUndoPanel.hidden,false);
 assert.match(undoOwner.ui.renewalUndoPrompt.textContent,/현재 14일에서 직전 7일/);
 undoOwner.ui.renewalUndoCancel.events.click();
 assert.equal(undoOwner.ui.renewalUndoPanel.hidden,true);
 assert.equal(undoOwner.calls.filter(([url])=>url==="api/renewal-undo").length,0);
 undoOwner.ui.renewalUndo.events.click();
 await undoOwner.ui.renewalUndoConfirm.events.click();
 assert.equal(undoOwner.ui.renewalUndo.hidden,true);
 const undoWrite=undoOwner.calls.find(([url])=>url==="api/renewal-undo");
 assert.deepEqual(JSON.parse(undoWrite[1].body),{undoToken:"TEST-UNDO",confirm:true});
 await tick();
 assert.match(undoOwner.ui.renewalHistoryRows.innerHTML,/되돌리기.*14일 → 7일.*적용.*7일 → 14일/);
 assert.match(undoOwner.ui.renewalActiveDays.textContent,/7일/);
 staffView(undoOwner.ui,"members");
 assert.equal(undoOwner.ui.renewalDue.hidden,false);
 staffView(undoOwner.ui,"schedule");undoOwner.finishDue();await tick();
 assert.equal(undoOwner.ui.renewalDue.hidden,true);
 assert.equal(undoOwner.ui.renewalDueRows.innerHTML,"");
 staffView(undoOwner.ui,"members");undoOwner.finishDue();await tick();
 assert.match(undoOwner.ui.renewalDueStatus.textContent,/7일 이내 1명/);
 assert.match(undoOwner.ui.renewalDueRows.innerHTML,/&lt;가상 나래&gt;/);
 assert.match(undoOwner.ui.memberList.innerHTML,/가람/);
 assert.equal(shell.calls.some(([url])=>url==="api/renewal-due"),false);
 console.log("Staff UI: static/legacy fallback, fail closed, existing session, sign-in and clearing code, logout/re-login, scoped no-role request, expiry lock and DOM cleanup PASS.");
})().catch(err=>{console.error(err);process.exitCode=1});
