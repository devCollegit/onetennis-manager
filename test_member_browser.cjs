const assert=require("node:assert/strict"), fs=require("node:fs"), vm=require("node:vm");
const {seed,scope,applyMemberNote,normalizeLessonNote}=require("./web/app.js");
const data=seed();
assert.equal(scope(data,"admin").members[0].lessonNote,"");
assert.equal(normalizeLessonNote("  "+"🎾".repeat(120)+"  "),"🎾".repeat(120));
assert.throws(()=>normalizeLessonNote("🎾".repeat(121)),/120/);
assert.throws(()=>normalizeLessonNote(null),/문자/);
assert.equal(applyMemberNote(data,"coach-a",{memberId:"m1",lessonNote:"  기본 서브  "}).members[0].lessonNote,"기본 서브");
assert.throws(()=>applyMemberNote(data,"coach-a",{memberId:"m3",lessonNote:"교차"}),/수정할 수 없습니다/);
assert.equal(applyMemberNote(data,"admin",{memberId:"m3",lessonNote:"가상 메모"}).members.find(m=>m.id==="m3").lessonNote,"가상 메모");
assert.equal(applyMemberNote(data,"admin",{memberId:"m3",lessonNote:" "}).members.find(m=>m.id==="m3").lessonNote,"");

class Element {
 constructor(){this.events={};this.attrs={};this.hidden=false;this.innerHTML="";this.textContent="";this.value="";}
 addEventListener(name,fn){this.events[name]=fn;}
 setAttribute(k,v){this.attrs[k]=v;}
 querySelector(){return {focus(){}};}
}
const app=fs.readFileSync(require("node:path").join(__dirname,"web/app.js"),"utf8");
const storage=new Map();
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function boot({server=false}={}){
 const ids="role dates metrics slots memberList memberScope memberSearch notice error schedule members modeLabel reset tabs attendanceHistory historyList".split(" ");
 const ui=Object.fromEntries(ids.map(x=>[x,new Element()]));
 ui.role.value="admin";
 const document={documentElement:{dataset:{mode:server?"server":"browser"}},getElementById:id=>ui[id],querySelector:()=>ui.tabs,querySelectorAll:()=>[]};
 let request;
 const fetch=async(url,options)=>{
  request={url,options};
  return options.method==="POST"?{ok:false,json:async()=>({error:"일시적 저장 실패"})}:{ok:true,json:async()=>scope(seed(),"admin")};
 };
 vm.runInNewContext(app,{document,fetch,localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},window:{confirm:()=>true}});
 return {ui,lastRequest:()=>request};
}
const choose=(ui,value)=>{ui.role.value=value;return ui.role.events.change();};
const search=(ui,value)=>{ui.memberSearch.value=value;ui.memberSearch.events.input();};
const open=(ui,member)=>ui.memberList.events.click({target:{closest:()=>({dataset:{editNote:"open",member}})}});
const cancel=ui=>ui.memberList.events.click({target:{closest:()=>({dataset:{editNote:"cancel"}})}});
function form(ui,member,value){
 const f={dataset:{memberNote:member},elements:Object.assign([{},{},{}],{lessonNote:{value}})};
 ui.memberList.events.input({target:{closest:()=>f,name:"lessonNote",value}});
 return {save:()=>ui.memberList.events.submit({target:{closest:()=>f},preventDefault(){}})};
}

(async()=>{
 let {ui}=boot(); await tick();
 assert.match(ui.memberScope.textContent,/전체 회원/);
 assert.match(ui.memberList.innerHTML,/가람[\s\S]*재등록 예정[\s\S]*결제/);
 choose(ui,"coach-a");await tick();
 assert.match(ui.memberScope.textContent,/담당 회원/);
 assert.doesNotMatch(ui.memberList.innerHTML,/다온|결제/);
 search(ui,"나래");assert.match(ui.memberList.innerHTML,/나래/);assert.doesNotMatch(ui.memberList.innerHTML,/가람/);
 search(ui,"없는 이름");assert.match(ui.memberList.innerHTML,/검색에 맞는 회원이 없습니다/);
 search(ui,"");open(ui,"m1");
 const text="  <가상>&레슨 🎾  ";
 const draft=form(ui,"m1",text);
 open(ui,"m2");choose(ui,"coach-b");
 assert.equal(ui.role.value,"coach-a");assert.match(ui.error.textContent,/취소한 뒤/);
 search(ui,"나래");assert.match(ui.memberList.innerHTML,/가람[\s\S]*&lt;가상&gt;&amp;레슨 🎾/);
 assert.equal(storage.size,0);
 await draft.save();assert.match(ui.notice.textContent,/저장했습니다/);
 ;({ui}=boot()); await tick();
 assert.match(ui.memberList.innerHTML,/&lt;가상&gt;&amp;레슨 🎾/);
 assert.doesNotMatch(ui.memberList.innerHTML,/<가상>/);
 open(ui,"m1");form(ui,"m1","저장하지 않음");cancel(ui);assert.doesNotMatch(ui.memberList.innerHTML,/저장하지 않음/);
 open(ui,"m1");await form(ui,"m1","  ").save();assert.match(ui.notice.textContent,/지웠습니다/);
 assert.equal(JSON.parse([...storage.values()][0]).members[0].lessonNote,"");
 const failing=boot({server:true});await tick();open(failing.ui,"m1");
 await form(failing.ui,"m1","다시 시도할 가상 메모").save();
 const request=failing.lastRequest();
 assert.equal(request.url,"api/member-note?role=admin");
 assert.deepEqual(JSON.parse(request.options.body),{memberId:"m1",lessonNote:"다시 시도할 가상 메모",expected:""});
 assert.match(failing.ui.error.textContent,/일시적 저장 실패/);
 search(failing.ui,"가람");
 assert.match(failing.ui.memberList.innerHTML,/다시 시도할 가상 메모/);
 const stale=seed();
applyMemberNote(stale,"coach-a",{memberId:"m1",lessonNote:"코치가 먼저 저장",expected:""});
assert.throws(()=>applyMemberNote(stale,"admin",{memberId:"m1",lessonNote:"원장의 오래된 편집",expected:""}),e=>e.status===409&&/다른 화면에서/.test(e.message));
assert.equal(stale.members[0].lessonNote,"코치가 먼저 저장");
assert.equal(applyMemberNote(stale,"admin",{memberId:"m1",lessonNote:"합친 메모",expected:"코치가 먼저 저장"}).members[0].lessonNote,"합친 메모");
assert.equal(applyMemberNote(stale,"admin",{memberId:"m1",lessonNote:"옛 방식"}).members[0].lessonNote,"옛 방식");
console.log("Member UI: role scope, search, Unicode length, editor isolation, escaped save/reload/clear, server route, failed-save draft and stale-note refusal PASS.");
})().catch(e=>{console.error(e);process.exitCode=1});
