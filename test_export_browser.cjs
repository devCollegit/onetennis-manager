'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, 'web/app.js'), 'utf8');
const markup = fs.readFileSync(path.join(__dirname, 'web/index.html'), 'utf8');
const defer = () => { let resolve, reject; const promise = new Promise((r,j) => { resolve = r; reject = j; }); return { promise, resolve, reject }; };
const settle = () => new Promise(r => setImmediate(r));
const json = (status, data) => ({ status, ok: status < 400, json: async () => data });
const workbook = blob => ({status:200, ok:true, headers:new Headers({
 'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
}), blob});
const rangeA = ['2026-12-14','2026-12-18'];
const rangeB = ['2026-12-15','2026-12-15'];
const report = ([start,end], label) => ({
 start,end,rowCount:label?1:0,rows:label?[{memberName:label,date:start,time:'18:00',court:'1',coach:'coach-a',status:'pending',deducted:false}]:[]
});
async function harness() {
 const calls=[], downloads=[];
 const el = () => ({events:{}, value:'', hidden:false, innerHTML:'', textContent:'',
  addEventListener(type, listener){this.events[type]=listener}, setAttribute(){}, replaceChildren(){this.innerHTML='';}, focus(){}, querySelectorAll(){return []}, querySelector(){return el()}});
 const nodes = Object.fromEntries(Array.from(markup.matchAll(/\bid="([^"]+)"/g), m=>[m[1],el()]));
 Object.assign(nodes.exportStart,{value:rangeA[0],defaultValue:rangeA[0]});
 Object.assign(nodes.exportEnd,{value:rangeA[1],defaultValue:rangeA[1]});
 const tabs=el();
 const document={documentElement:{dataset:{mode:'server',staffDemo:'true'}},getElementById:id=>nodes[id],
  querySelector:()=>tabs,querySelectorAll:()=>[],body:{append(){}},createElement:()=>{
   const anchor={click(){downloads.push(anchor.download)},remove(){}};return anchor;
  }};
 const session = 'admin';
 const context = vm.createContext({document, URLSearchParams, window:{setTimeout(){}},
  URL:{createObjectURL:()=> 'blob:fake', revokeObjectURL(){}},
  fetch: async url => {
   if (url==='api/session') return json(200, {role:session,slots:[],members:[]});
   const request=defer(); calls.push({url,...request});return request.promise;
  }});
 vm.runInContext(source,context);
 await settle();
 const open = () => tabs.events.click({target:{closest:()=>({dataset:{view:'attendance-export'}})}});
 const submit = () => nodes.exportForm.events.submit({preventDefault(){}});
 const click = () => nodes.exportDownload.events.click();
 const changeRange = ([s,e]) => {
  nodes.exportStart.value=s; nodes.exportEnd.value=e;nodes.exportEnd.events.input();
 };
 const take = name => { const call=calls.shift(); assert.ok(call, 'missing '+name);assert.match(call.url,name);return call; };
 const startPreview = range => {
  const pending=submit();const call=take(/attendance-export-preview/);
  assert.equal(new URL(call.url,'https://local.invalid/').searchParams.get('start'),range[0]);
  assert.equal(new URL(call.url,'https://local.invalid/').searchParams.get('end'),range[1]);return {pending,...call};
 };
 const showPreview = async (range,label) => {
  const preview=startPreview(range);preview.resolve(json(200,report(range,label)));await preview.pending;
 };
 return {nodes,calls,downloads,open,click,changeRange,take,startPreview,showPreview};
}
(async()=>{
 {
  const h=await harness(); h.open();
  const old=h.startPreview(rangeA), oldBody=defer();old.resolve({...json(200),json:()=>oldBody.promise});
  await settle();
  h.changeRange(rangeB);
  await h.showPreview(rangeB,null);
  oldBody.resolve(report(rangeA,'오래된 가상회원'));await old.pending;
  assert.match(h.nodes.exportStatus.textContent,/12-15 ~ 2026-12-15 · 0행/);
  assert.doesNotMatch(h.nodes.exportRows.innerHTML,/오래된 가상회원/);
  assert.equal(h.nodes.exportDownload.disabled,false);
 }
 {
  const h=await harness(); h.open(); await h.showPreview(rangeA,'가상회원');
  const pending=h.click(), req=h.take(/attendance-export\.xlsx/), body=defer();
  req.resolve(workbook(()=>body.promise));await settle();
  h.changeRange(rangeB);await h.showPreview(rangeB,null);
  body.resolve({});await pending;
  assert.deepEqual(h.downloads,[]);
  assert.match(h.nodes.exportStatus.textContent,/12-15 ~ 2026-12-15 · 0행/);
 }
 for (const status of [401,403,503,'offline']) {
  const h=await harness(); h.open(); await h.showPreview(rangeA,'가상회원');
  const pending=h.click(), req=h.take(/attendance-export\.xlsx/);
  if(status==='offline')req.reject(new TypeError('Failed to fetch'));else req.resolve(json(status,{}));
  await pending;
  assert.deepEqual(h.downloads,[]);
  if(status===503||status==='offline'){
   assert.match(h.nodes.exportRows.innerHTML,/가상회원/);
   assert.equal(h.nodes.exportDownload.disabled,false);
   assert.match(h.nodes.exportStatus.textContent,/다시 시도/);
  }else{
   assert.equal(h.nodes.exportRows.innerHTML,'');
   assert.equal(h.nodes.exportDownload.disabled,true);
   assert.equal(h.nodes.workArea.hidden,true);
   assert.equal(h.nodes.staffSignIn.hidden,false);
  }
 }
 for(const status of [401,403]){
  const h=await harness();h.open();const denied=h.startPreview(rangeA);
  denied.resolve(json(status,{}));await denied.pending;
  assert.equal(h.nodes.workArea.hidden,true);
  assert.equal(h.nodes.exportRows.innerHTML,'');
 }
 {
  const h=await harness();h.open();const stale=h.startPreview(rangeA);
  h.changeRange(rangeB);await h.showPreview(rangeB,null);
  stale.resolve(json(401,{}));await stale.pending;
  assert.equal(h.nodes.workArea.hidden,false);
  assert.match(h.nodes.exportStatus.textContent,/0행/);
 }
 {
  const h=await harness();h.open();await h.showPreview(rangeA,'가상회원');
  const reversed=['2026-12-16','2026-12-14'], tooLong=['2026-12-01','2027-01-01'];
  for(const [range,expected,forbidden] of [[reversed,/종료일은 시작일과 같거나 뒤여야/,/31일/],[tooLong,/최대 31일/,/종료일은 시작일과/]]){
   h.changeRange(range);
   assert.equal(h.nodes.exportDownload.disabled,true);
   await h.nodes.exportForm.events.submit({preventDefault(){}});
   assert.equal(h.calls.length,0,'no request for an invalid range');
   assert.match(h.nodes.exportStatus.textContent,expected);
   assert.doesNotMatch(h.nodes.exportStatus.textContent,forbidden);
   assert.equal(h.nodes.exportRows.innerHTML,'');
   assert.equal(h.nodes.exportDownload.disabled,true);
  }
  h.changeRange(rangeB);await h.showPreview(rangeB,null);
  assert.match(h.nodes.exportStatus.textContent,/0행/);
  assert.equal(h.nodes.exportDownload.disabled,false);
 }
 console.log('PASS: late preview/download, current 401/403, recoverable 503/offline, stale 401, and reversed/over-31-day range messages without requests (DOM unit simulation).');
})().catch(err=>{console.error(err);process.exitCode=1});
