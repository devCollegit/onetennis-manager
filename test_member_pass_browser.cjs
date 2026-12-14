// 원장 답변 기준 수강권(주1/2/3회 = 4/8/12회, 5주 기한 안내)과 운영자 전용 "새 수강권 시작" 화면 흐름.
const assert=require("node:assert/strict"), fs=require("node:fs"), vm=require("node:vm");
const {seed,scope,applyMemberPass,passInfo}=require("./web/app.js");
const data=seed();
assert.deepEqual(passInfo({weekly:3,passStart:"2026-11-16"}),{weekly:3,minutes:20,size:12,start:"2026-11-16",deadline:"2026-12-21"});
assert.deepEqual(passInfo({}),{weekly:1,minutes:20,size:4,start:null,deadline:null});
assert.throws(()=>applyMemberPass(data,"admin",{memberId:"m4",startDate:"2026-12-14",weekly:1,minutes:25,added:4,paid:false}),/20·30·40분/);
assert.throws(()=>applyMemberPass(data,"coach-b",{memberId:"m4",startDate:"2026-12-14",weekly:1,minutes:20,added:4,paid:false}),/운영자만/);
assert.throws(()=>applyMemberPass(data,"admin",{memberId:"m4",startDate:"2026-12-14",weekly:4,minutes:20,added:4,paid:false}),/1~3회/);
assert.throws(()=>applyMemberPass(data,"admin",{memberId:"m4",startDate:"2026-12-14",weekly:1,minutes:20,added:13,paid:false}),/0~12회/);
assert.throws(()=>applyMemberPass(data,"admin",{memberId:"m4",startDate:"2026-02-30",weekly:1,minutes:20,added:4,paid:false}),/YYYY-MM-DD/);
const after=applyMemberPass(data,"admin",{memberId:"m4",startDate:"2026-12-14",weekly:2,minutes:30,added:8,paid:true}).members.find(m=>m.id==="m4");
assert.deepEqual([after.remaining,after.weekly,after.lessonMinutes,after.passStart,after.nextRenewal,after.paid],[8,2,30,"2026-12-14","2027-01-18",true]);
assert.equal(scope(data,"coach-b").members.find(m=>m.id==="m4").paid,undefined);

class Element {
 constructor(){this.events={};this.hidden=false;this.innerHTML="";this.textContent="";this.value="";}
 addEventListener(name,fn){this.events[name]=fn;} setAttribute(){} querySelector(){return {focus(){}};}
}
const app=fs.readFileSync(require("node:path").join(__dirname,"web/app.js"),"utf8");
const storage=new Map(), tick=()=>new Promise(r=>setImmediate(r));
function boot(){
 const ids="role dates metrics slots memberList memberScope memberSearch notice error schedule members modeLabel reset tabs attendanceHistory historyList".split(" ");
 const ui=Object.fromEntries(ids.map(x=>[x,new Element()])); ui.role.value="admin";
 const document={documentElement:{dataset:{mode:"browser"}},getElementById:id=>ui[id],querySelector:()=>ui.tabs,querySelectorAll:()=>[]};
 let confirmed=null;
 vm.runInNewContext(app,{document,localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},window:{confirm:msg=>{confirmed=msg;return true;}}});
 return {ui,confirmed:()=>confirmed};
}
const click=(ui,dataset)=>ui.memberList.events.click({target:{closest:sel=>sel==="[data-edit-pass]"?{dataset}:null}});
(async()=>{
 const {ui,confirmed}=boot(); await tick();
 assert.match(ui.memberList.innerHTML,/라온[\s\S]*?주1회 20분 · 4회권 · 시작 11-02 · 5주 기한 12-07 <em class="flag">지남<\/em>/);
 assert.match(ui.memberList.innerHTML,/다온[\s\S]*?주2회 20분 · 8회권 · 시작 12-01 · 5주 기한 01-05</);
 assert.match(ui.memberList.innerHTML,/data-edit-pass="open" data-member="m4"/);
 click(ui,{editPass:"open",member:"m4"});
 assert.match(ui.memberList.innerHTML,/data-member-pass="m4"/);
 assert.match(ui.memberList.innerHTML,/name="startDate" type="date" value="2026-12-14"/);
 assert.match(ui.memberList.innerHTML,/name="added"[^>]*value="4"/);
 assert.match(ui.memberList.innerHTML,/저장 후 잔여 4회 · 5주 기한 2027-01-18/);
 // 주당 횟수를 바꾸면 추가 횟수가 4·8·12로 따라오고, 수동으로 다시 고칠 수 있다.
 const hint={textContent:""}, elements={startDate:{name:"startDate",value:"2026-12-14"},weekly:{name:"weekly",value:"2"},minutes:{name:"minutes",value:"30"},added:{name:"added",value:"8"},paid:{name:"paid",checked:false}};
 const form={dataset:{memberPass:"m4"},elements:Object.assign([elements.startDate,elements.weekly,elements.minutes,elements.added,elements.paid],elements),querySelector:()=>hint};
 ui.memberList.events.change({target:Object.assign(elements.weekly,{closest:()=>form})});
 assert.equal(elements.added.value,8); assert.match(hint.textContent,/저장 후 잔여 8회/);
 elements.added.value="6"; ui.memberList.events.input({target:Object.assign(elements.added,{closest:()=>form})});
 assert.match(hint.textContent,/저장 후 잔여 6회/);
 elements.paid.checked=true; ui.memberList.events.change({target:Object.assign(elements.paid,{closest:()=>form})});
 ui.memberList.events.change({target:Object.assign(elements.minutes,{closest:()=>form})});
 await ui.memberList.events.submit({target:{closest:sel=>sel==="[data-member-pass]"?form:null},preventDefault(){}});
 assert.match(confirmed(),/라온 · 주2회 30분 · 6회 추가 · 시작 2026-12-14 · 결제 확인/);
 assert.match(ui.notice.textContent,/라온 새 수강권을 시작했습니다. 잔여 6회 · 결제 확인됨/);
 const saved=JSON.parse([...storage.values()][0]).members.find(m=>m.id==="m4");
 assert.deepEqual([saved.remaining,saved.weekly,saved.lessonMinutes,saved.passStart,saved.nextRenewal,saved.paid],[6,2,30,"2026-12-14","2027-01-18",true]);
 assert.match(ui.memberList.innerHTML,/라온[\s\S]*?주2회 30분 · 8회권 · 시작 12-14 · 5주 기한 01-18</);
 assert.doesNotMatch(ui.memberList.innerHTML,/data-member-pass=/);
 // 코치 화면에는 수강권 정보는 보이지만 시작 버튼은 없다.
 ui.role.value="coach-b"; await ui.role.events.change(); await tick();
 assert.match(ui.memberList.innerHTML,/라온[\s\S]*?주2회 30분 · 8회권/);
 assert.doesNotMatch(ui.memberList.innerHTML,/data-edit-pass|결제/);
 console.log("member pass browser OK");
})().catch(e=>{console.error(e);process.exit(1);});
