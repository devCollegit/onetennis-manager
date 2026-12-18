// 회귀: 서버 state.days(명단 이관 주간)를 받으면 화면 DAYS·날짜 탭·대시보드 "이번 주"가 그 주로 바뀌고,
// days가 없는(내장 가상 샘플) 응답은 12/14 고정 주간을 유지한다.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const app=fs.readFileSync(path.join(__dirname,"web/app.js"),"utf8");
const {scope,seed}=require("./web/app.js");
class Element {
 constructor(){this.events={};this.hidden=false;this.innerHTML="";this.textContent="";this.value="";this.elements=[];this.dataset={};}
 addEventListener(k,fn){this.events[k]=fn;}
 replaceChildren(){this.innerHTML="";} querySelectorAll(){return [];} setAttribute(){} focus(){} querySelector(){return {focus(){}};}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function boot(days){
 const ui=new Proxy({},{get:(t,k)=>t[k]??(t[k]=new Element())});
 const shift=iso=>days?days[["2026-12-14","2026-12-15","2026-12-16","2026-12-17","2026-12-18"].indexOf(iso)]??iso:iso;
 const state=()=>{const s=scope(seed(),"admin");s.slots.forEach(x=>{x.date=shift(x.date);});if(days)s.days=days;return s;};
 const fetch=async(url)=>{
  const answer=(status,body)=>({ok:true,status,json:async()=>body});
  if(url==="api/session"||url.startsWith("api/state?"))return answer(200,state());
  return answer(200,{});
 };
 const document={documentElement:{dataset:{mode:"staff"}},getElementById:id=>ui[id],querySelector:()=>ui.tabs,querySelectorAll:()=>[],body:{append(){}},createElement:()=>({click(){},remove(){}})};
 const ctx={document,fetch,URLSearchParams,URL,localStorage:{getItem:()=>null,setItem(){}},window:{confirm:()=>true,setTimeout(fn){fn();}}};
 vm.runInNewContext(app,ctx);
 return {ui,ctx};
}
(async()=>{
 const fixed=boot(null);await tick();await tick();
 assert.match(fixed.ui.dates.innerHTML,/2026-12-14/,"내장 샘플은 12/14 주");
 assert.match(fixed.ui.dashboardBody.innerHTML,/이번 주 <small>2026년 12월 14~18일/);

 const rolled=boot(["2027-01-04","2027-01-05","2027-01-06","2027-01-07","2027-01-08"]);await tick();await tick();
 assert.match(rolled.ui.dates.innerHTML,/2027-01-04/,"이관 주간 날짜 탭");
 assert.doesNotMatch(rolled.ui.dates.innerHTML,/2026-12-1/,"옛 고정 주간이 남지 않는다");
 assert.match(rolled.ui.dashboardBody.innerHTML,/이번 주 <small>2027년 1월 4~8일/);
 assert.match(rolled.ui.slots.innerHTML,/가상/,"선택 날짜가 새 주 첫날로 옮겨져 수업이 보인다");

 // 잘못된 days는 무시한다.
 const bad=boot(["2027-01-04","x"]);await tick();await tick();
 assert.match(bad.ui.dates.innerHTML,/2026-12-14/);
 console.log("WEEK DAYS OK");
})().catch(e=>{console.error(e);process.exit(1);});
