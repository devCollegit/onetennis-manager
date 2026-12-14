// 원장 기준 차감 기본값: 출결 상태를 고르면 차감 체크가 자동 설정되고, 저장 전 수동 변경이 유지된다.
const assert=require('node:assert/strict'), fs=require('node:fs'),vm=require('node:vm');
const input=fs.readFileSync(process.argv[2]||require('node:path').join(__dirname,'web','app.js'),'utf8');
const src=input.startsWith('<!doctype html')?input.match(/<script>([\s\S]*?)<\/script>/i)[1]:input;
class E {
 constructor(){this.events={};this.forms={};}
 addEventListener(k,f){this.events[k]=f} setAttribute(){} querySelector(){return {focus(){}}}
 set innerHTML(s){
  this.valueHTML=s;this.forms={};
  for(const [_,dataset,body] of s.matchAll(/<form[^>]+data-attendance([^>]*)>([\s\S]*?)<\/form>/g)){
   const slotId=dataset.match(/data-slot="([^"]+)"/)[1], memberId=dataset.match(/data-member="([^"]+)"/)[1];
   const note={textContent:body.match(/<small class="draft-note"[^>]*>([\s\S]*?)<\/small>/)?.[1]||''};
   const form={dataset:{slot:slotId,member:memberId},querySelector(k){return k==='.draft-note'?note:{focus(){}}},classList:{toggle(){}},setAttribute(){},elements:Object.assign([{},{},{}],{status:{name:'status',value:body.match(/<option value="([^"]+)" selected/)[1]},deducted:{name:'deducted',checked:/name="deducted" checked/.test(body)}})};
   form.closest=()=>form; for(const el of [form.elements.status,form.elements.deducted])el.closest=()=>form;
   this.forms[slotId+'/'+memberId]=form;
  }
 }
 get innerHTML(){return this.valueHTML||''}
}
const store={};
const elems=Object.fromEntries(['role','dates','metrics','slots','memberList','notice','error','schedule','members','modeLabel','reset','tabs','attendanceHistory','historyList','deductPolicy'].map(k=>[k,new E()]));
elems.role.value='admin';
const document={documentElement:{dataset:{mode:'browser'}},getElementById:k=>elems[k],querySelector:()=>elems.tabs,querySelectorAll:()=>[]};
vm.runInNewContext(src,{document,localStorage:{getItem:k=>store[k],setItem:(k,v)=>store[k]=v},window:{confirm:()=>true}});
(async()=>{
 await new Promise(r=>setImmediate(r));
 const slots=elems.slots, note=f=>f.querySelector('.draft-note').textContent;
 const pick=(form,status)=>{form.elements.status.value=status;slots.events.change({target:form.elements.status});};
 assert.match(elems.deductPolicy.textContent,/출석·보강은 1회 차감/);
 const a=slots.forms['s1/m1'];
 pick(a,'present'); assert.equal(a.elements.deducted.checked,true); assert.match(note(a),/예상 잔여 3회$/);
 pick(a,'absent'); assert.equal(a.elements.deducted.checked,false); assert.match(note(a),/예상 잔여 4회$/);
 pick(a,'makeup'); assert.equal(a.elements.deducted.checked,true);
 pick(a,'member_cancel'); assert.equal(a.elements.deducted.checked,false);
 pick(a,'coach_cancel'); assert.equal(a.elements.deducted.checked,false);
 // 예외: 결석인데 차감하기로 수동 변경 → 기본값과 다름 표시, 저장 시 그대로 반영
 pick(a,'absent'); a.elements.deducted.checked=true; slots.events.change({target:a.elements.deducted});
 assert.match(note(a),/기본값과 다름\(차감\)/);
 await slots.events.submit({preventDefault(){},target:a});
 const saved=JSON.parse(Object.values(store)[0]);
 const row=saved.slots.find(s=>s.id==='s1').members.find(m=>m.id==='m1');
 assert.equal(row.status,'absent'); assert.equal(row.deducted,true);
 assert.equal(saved.members.find(m=>m.id==='m1').remaining,3);
 // 저장 뒤 같은 행에서 상태만 바꾸면 다시 기본값 적용(결석→미차감이면 1회 복구 예상)
 const a2=slots.forms['s1/m1']; pick(a2,'coach_cancel');
 assert.equal(a2.elements.deducted.checked,false); assert.match(note(a2),/예상 잔여 4회$/);
 console.log('deduct default OK');
})().catch(e=>{console.error(e);process.exit(1);});
