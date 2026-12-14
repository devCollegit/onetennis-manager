const assert=require('node:assert/strict'), fs=require('node:fs'),vm=require('node:vm');
const input=fs.readFileSync(process.argv[2]||require('node:path').join(__dirname,'web','app.js'),'utf8');
const src=input.startsWith('<!doctype html')?input.match(/<script>([\s\S]*?)<\/script>/i)[1]:input;
class E {
 constructor(){this.events={};this.forms={};this.attrs={};}
 addEventListener(k,f){this.events[k]=f} setAttribute(k,v){this.attrs[k]=v} querySelector(){return {focus(){}}}
 set innerHTML(s){
  this.valueHTML=s;this.forms={};
  for(const [_,dataset,body] of s.matchAll(/<form[^>]+data-attendance([^>]*)>([\s\S]*?)<\/form>/g)){
   const slotId=dataset.match(/data-slot="([^"]+)"/)[1];
   const memberId=dataset.match(/data-member="([^"]+)"/)[1];
   const note={textContent:body.match(/<small class="draft-note"[^>]*>([\s\S]*?)<\/small>/)?.[1]||''};
   const form={dataset:{slot:slotId,member:memberId},querySelector(k){return k==='.draft-note'?note:{focus(){}}},classList:{toggle(){}},setAttribute(){},elements:Object.assign([{},{},{}],{status:{value:body.match(/<option value="([^"]+)" selected/)[1]},deducted:{checked:/name="deducted" checked/.test(body)}})};
   form.closest=()=>form;
   for(const el of [form.elements.status,form.elements.deducted])el.closest=()=>form;
   this.forms[slotId+'/'+memberId]=form;
  }
 }
 get innerHTML(){return this.valueHTML||''}
}
const state={};
const elems=Object.fromEntries(['role','dates','metrics','slots','memberList','notice','error','schedule','members','modeLabel','reset','tabs','attendanceHistory','historyList'].map(k=>[k,new E()]));
elems.role.value='admin';
const document={documentElement:{dataset:{mode:'browser'}},getElementById:k=>elems[k],querySelector:()=>elems.tabs,querySelectorAll:()=>[]};
vm.runInNewContext(src,{document,localStorage:{getItem:k=>state[k],setItem:(k,v)=>state[k]=v},window:{confirm:()=>true}});
(async()=>{
 await new Promise(r=>setImmediate(r));
 elems.tabs.events.click({target:{closest:()=>({dataset:{view:'schedule'}})}}); // first screen is the dashboard; attendance lives in the schedule view
 const slots=elems.slots;
 const a=slots.forms['s1/m1'],b=slots.forms['s1/m2'];
 assert.equal(b.elements.status.value,'pending');
 const edit=(form,key,value)=>{const el=form.elements[key];el[key==='deducted'?'checked':'value']=value;slots.events.change({target:el});};
 const note=form=>form.querySelector('.draft-note').textContent;
 edit(a,'deducted',true);
 assert.match(note(a),/출결을 먼저/);
 b.elements.status.value='absent';
 for(const event of ['input','change']) slots.events[event]?.({target:b.elements.status});
 assert.match(note(b),/저장 후 예상 잔여 2회/);
 edit(a,'status','present');
 assert.match(note(a),/저장 후 예상 잔여 3회/);
 assert.match(note(b),/저장 후 예상 잔여 2회/);
 assert.deepEqual(Object.keys(state).filter(k=>k!=="onetennis.view"),[]);
 await slots.events.submit({preventDefault(){},target:a});
 const after=slots.forms['s1/m2'].elements.status.value;
 const saved=JSON.parse(state['one-tennis-demo-v1']).slots.find(s=>s.id==='s1').members;
 assert.equal(saved[0].status,'present');assert.equal(saved[0].deducted,true);
 assert.equal(saved[1].status,'pending');assert.equal(saved[1].deducted,false);
 console.log('M2 UI after saving M1:',after,'; M2 storage:',saved[1].status);
 assert.equal(after,process.argv[3]||'absent');
 if(after==='absent'){
  assert.match(slots.innerHTML,/data-member="m2"[^]*?저장 전 변경/);
  const draft=slots.forms['s1/m2'];
  assert.match(note(draft),/저장 후 예상 잔여 2회/);
  await slots.events.submit({preventDefault(){},target:draft});
  const data=JSON.parse(state['one-tennis-demo-v1']), rows=data.slots.find(s=>s.id==='s1').members;
  assert.equal(rows[0].status,'present');assert.equal(rows[0].deducted,true);
  assert.equal(rows[1].status,'absent');assert.equal(rows[1].deducted,false);
  assert.equal(data.members.find(m=>m.id==='m1').remaining,3);
  assert.equal(data.members.find(m=>m.id==='m2').remaining,2);
  assert.doesNotMatch(slots.innerHTML,/저장 전 변경/);
  assert.equal(elems.attendanceHistory.hidden,false);
  assert.match(elems.historyList.innerHTML,/가상회원 가람/);
  assert.match(elems.historyList.innerHTML,/1회 차감/);
  assert.match(elems.historyList.innerHTML,/가상회원 나래/);
  const charge=slots.forms['s1/m1'];
  edit(charge,'deducted',false);
  assert.match(note(charge),/저장 후 예상 잔여 4회/);
  edit(charge,'deducted',true);
  assert.equal(note(charge),'');
  const empty=slots.forms['s2/m4'];
  edit(empty,'status','present');edit(empty,'deducted',true);
  assert.match(note(empty),/잔여 0회 \(차감할 수 없음\)/);
  assert.equal(JSON.parse(state['one-tennis-demo-v1']).members.find(m=>m.id==='m1').remaining,3);
  // A correction draft must use the latest saved member balance after a different class saves.
  edit(charge,'deducted',false);
  assert.match(note(charge),/예상 잔여 4회/);
  const pickDay=date=>elems.dates.events.click({target:{closest:()=>({dataset:{date}})}});
  pickDay('2026-12-16');
  const privateClass=slots.forms['s3/m1'];
  edit(privateClass,'status','present');edit(privateClass,'deducted',true);
  assert.match(note(privateClass),/예상 잔여 2회/);
  await slots.events.submit({preventDefault(){},target:privateClass});
  pickDay('2026-12-14');
  const updated=slots.forms['s1/m1'];
  assert.match(note(updated),/예상 잔여 3회/);
  assert.equal(updated.elements.deducted.checked,false);
  await slots.events.submit({preventDefault(){},target:updated});
  const correction=JSON.parse(state['one-tennis-demo-v1']);
  assert.equal(correction.members.find(m=>m.id==='m1').remaining,3);
  assert.equal(correction.slots.find(s=>s.id==='s3').members[0].deducted,true);
  elems.role.value='coach-a';
  elems.role.events.change();
  await new Promise(r=>setImmediate(r));
  assert.equal(elems.attendanceHistory.hidden,true);
  assert.equal(elems.historyList.innerHTML,'');
  console.log('M2 own save: absent persisted; M1/M2 balances 3/2; history shown only to admin.');
 }

})().catch(e=>{console.error(e);process.exitCode=1});
