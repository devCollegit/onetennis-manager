const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const {seed,scope}=require("./web/app.js");
const script=fs.readFileSync(path.join(__dirname,"web/app.js"),"utf8");
class El {
 constructor(){this.events={};this.hidden=false;this.innerHTML="";this.textContent="";this.value="";}
 addEventListener(k,fn){this.events[k]=fn;}
 setAttribute(){} querySelector(){return {focus(){}};}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function boot(mode,role,cap=200){
 const ui=Object.fromEntries("role dates metrics slots memberList memberScope memberSearch notice error schedule members modeLabel reset tabs attendanceHistory historyList staffSignIn staffBar staffIdentity staffSignOut demoRole demoNote staffGate staffGateHelp staffCode staffRole staffRetry workArea".split(" ").map(id=>[id,new El()]));
 const db=seed(), calls=[];let confirm=true, fail=false;
 const state=()=>{const result=scope(db,role);result.members.forEach(m=>{m.assignmentEditable=m.id==="m5";});return result;};
 const answer=(status,body)=>({ok:status>=200&&status<300,status,json:async()=>body});
 const fetch=async(url,options)=>{
  calls.push([url,options]);
  if(url==="api/session")return answer(cap,state());
  if(url.startsWith("api/state?role="))return answer(200,state());
  if(url==="api/member-assignment"){
   if(fail)return answer(409,{error:"변경할 수 없습니다."});
   const {memberId,coach}=JSON.parse(options.body);
   db.members.find(m=>m.id===memberId).coach=coach;
   return answer(200,state());
  }
  assert.fail("unexpected request: "+url);
 };
 const document={documentElement:{dataset:{mode}},getElementById:id=>ui[id],querySelector:()=>ui.tabs,querySelectorAll:()=>[]};
 ui.role.value=role;
 vm.runInNewContext(script,{document,fetch,localStorage:{getItem:()=>null,setItem(){}},window:{confirm:()=>confirm}});
 return {ui,db,calls,setConfirm(v){confirm=v;},setFail(v){fail=v;}};
}
const click=(ui,action,member)=>ui.memberList.events.click({target:{closest:s=>s==="[data-edit-assignment]"?{dataset:{editAssignment:action,member}}:null}});
const pick=(ui,member,coach)=>{
 const form={dataset:{memberAssignment:member},elements:Object.assign([{},{},{}],{coach:{value:coach}})};
 const target={name:"coach",value:coach,closest:s=>s==="[data-member-assignment]"?form:null};
 ui.memberList.events.change({target});
 return ()=>ui.memberList.events.submit({target,preventDefault(){}});
};
(async()=>{
 let x=boot("browser","admin");await tick();
 assert.doesNotMatch(x.ui.memberList.innerHTML,/담당 변경 저장|담당 코치 변경/);assert.equal(x.calls.length,0);
 x=boot("server","admin",404);await tick();assert.doesNotMatch(x.ui.memberList.innerHTML,/담당 코치 변경/);
 x=boot("server","coach-a");await tick();assert.doesNotMatch(x.ui.memberList.innerHTML,/담당 코치 변경/);
 x=boot("server","admin");await tick();const {ui,db,calls}=x;
 assert.equal((ui.memberList.innerHTML.match(/data-edit-assignment="open"/g)||[]).length,1);
 assert.match(ui.memberList.innerHTML,/연결된 수업이 있어/);
 click(ui,"open","m1");assert.doesNotMatch(ui.memberList.innerHTML,/담당 변경 저장/);
 click(ui,"open","m5");assert.match(ui.memberList.innerHTML,/현재 담당:<\/strong> 코치 A/);
 await pick(ui,"m5","coach-a")();assert.match(ui.error.textContent,/다른 담당/);assert.equal(calls.length,1);
 const save=pick(ui,"m5","coach-b");
 ui.memberSearch.value="가람";ui.memberSearch.events.input();
 assert.match(ui.memberList.innerHTML,/data-member-assignment="m5"/);assert.match(ui.memberList.innerHTML,/option value="coach-b" selected/);
 x.setConfirm(false);await save();assert.equal(calls.length,1);
 x.setConfirm(true);x.setFail(true);await save();assert.match(ui.error.textContent,/변경할 수 없습니다/);
 assert.equal(db.members.find(m=>m.id==="m5").coach,"coach-a");assert.match(ui.memberList.innerHTML,/data-member-assignment="m5"/);
 x.setFail(false);await save();assert.equal(calls.at(-1)[0],"api/member-assignment");
 assert.deepEqual(JSON.parse(calls.at(-1)[1].body),{memberId:"m5",coach:"coach-b"});
 assert.equal(db.members.find(m=>m.id==="m5").coach,"coach-b");
 assert.equal(db.members.find(m=>m.id==="m5").remaining,1);
 assert.match(ui.notice.textContent,/코치 B로 변경/);assert.doesNotMatch(ui.memberList.innerHTML,/담당 변경 저장/);
 console.log("Coach reassignment UI PASS: staff operator only, blocked linked member, same-coach rejection, deliberate confirm, search/failure draft retention, no role query, confirmed save.");
})().catch(e=>{console.error(e);process.exitCode=1});
