const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const app=fs.readFileSync(path.join(__dirname,"web/app.js"),"utf8");
const {scope,seed}=require("./web/app.js");
class Element {
 constructor(){this.events={};this.hidden=false;this.innerHTML="";this.textContent="";this.value="";this.elements=[];}
 addEventListener(k,fn){this.events[k]=fn;}
 setAttribute(){} querySelector(){return {focus(){}};}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function boot(mode,cap,{initialRole="coach-a"}={}){
 const ids="role dates metrics slots memberList memberScope memberSearch notice error schedule members modeLabel reset tabs attendanceHistory historyList staffSignIn staffBar staffIdentity staffSignOut demoRole demoNote staffGate staffGateHelp staffCode staffRole staffRetry workArea".split(" ");
 const ui=Object.fromEntries(ids.map(id=>[id,new Element()]));
 ui.role.value="admin";ui.staffRole.value="coach-a";ui.staffSignIn.elements=[ui.staffRole,ui.staffCode];
 const calls=[];let noteExpires=false;
 const answer=(status,body)=>({ok:status>=200&&status<300,status,json:async()=>body});
 const fetch=async(url,opt)=>{
  calls.push([url,opt]);
  if(url==="api/session")return answer(cap,scope(seed(),initialRole));
  if(url==="api/login")return JSON.parse(opt.body).code==="TEST-ONLY"?answer(200,scope(seed(),JSON.parse(opt.body).role)):answer(401,{});
  if(url==="api/logout")return answer(204,null);
  if(url==="api/member-note"&&noteExpires)return answer(401,{});
  if(url.startsWith("api/state?role="))return answer(200,scope(seed(),url.split("=")[1]));
  assert.fail("unexpected request: "+url);
 };
 const document={documentElement:{dataset:{mode}},getElementById:id=>ui[id],querySelector:()=>ui.tabs,querySelectorAll:()=>[]};
 vm.runInNewContext(app,{document,fetch,localStorage:{getItem:()=>null,setItem(){}},window:{confirm:()=>true}});
 return {ui,calls,beginExpiry(){noteExpires=true;}};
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
 assert.equal(ui.schedule.hidden,false);assert.equal(ui.members.hidden,true);
 shell.beginExpiry();
 ui.memberList.events.click({target:{closest:()=>({dataset:{editNote:"open",member:"m1"}})}});
 const f={dataset:{memberNote:"m1"},elements:Object.assign([{},{},{}],{lessonNote:{value:"가상 변경"}})};
 await ui.memberList.events.submit({target:{closest:()=>f},preventDefault(){}});
 assert.equal(calls.at(-1)[0],"api/member-note");assert.equal(ui.workArea.hidden,true);assert.equal(ui.staffSignIn.hidden,false);
 assert.match(ui.error.textContent,/만료/);assert.doesNotMatch(ui.memberList.innerHTML,/가람|가상 변경/);
 console.log("Staff UI: static/legacy fallback, fail closed, existing session, sign-in and clearing code, logout/re-login, scoped no-role request, expiry lock and DOM cleanup PASS.");
})().catch(err=>{console.error(err);process.exitCode=1});
