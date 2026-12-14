// 실제 Chromium: 운영자 로그인 → 회원·수강권 → 새 수강권 시작(주2회, 8회) 저장 → 코치 화면엔 버튼 없음. 390px와 1280px.
const { chromium } = require('playwright'); const assert=require('assert'); const {spawn}=require('child_process');
const out=process.argv[2]||'/tmp';
(async()=>{
 const servers=[];
 const start=async()=>{const s=spawn('python3',['server.py','--port','8801','--db','/tmp/ot-pass-'+Date.now()+'.sqlite3','--staff-demo','--quick-codes']);servers.push(s);await new Promise(r=>s.stdout.on('data',d=>{if(String(d).includes('coach-b'))r();}));return s;};
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
 try{
  for(const width of [390,1280]){
   // 너비마다 새 가상 DB·서버(독립 검수)
   const srv=await start();
   const page=await (await browser.newContext({viewport:{width,height:844}})).newPage();
   const errs=[];page.on('pageerror',e=>errs.push(e.message));page.on('dialog',d=>d.accept());
   await page.goto('http://127.0.0.1:8801/');
   await page.selectOption('#staffRole','admin'); await page.click('#staffSignIn button[type=submit]');
   await page.waitForSelector('#workArea:not([hidden])');
   assert.match(await page.$eval('#deductPolicy',e=>e.textContent),/출석·보강은 1회 차감/);
   await page.click('[data-view="members"]'); await page.waitForSelector('#members:not([hidden])');
   const line=await page.$eval('#memberList .member.member-zero .pass-line',e=>e.textContent);
   console.log(width,'m4 pass line:',line); assert.match(line,/주1회 20분 · 4회권 · 시작 11-02 · 5주 기한 12-07 지남/);
   await page.click('#memberList .member.member-zero [data-edit-pass="open"]');
   await page.waitForSelector('[data-member-pass="m4"]');
   await page.screenshot({path:`${out}/pass_form_${width}.png`,fullPage:true});
   await page.selectOption('#member-pass-m4-weekly','2');
   assert.equal(await page.$eval('#member-pass-m4-added',e=>e.value),'8');
   assert.match(await page.$eval('[data-member-pass="m4"] small',e=>e.textContent),/저장 후 잔여 8회 · 5주 기한 2027-01-18/);
   await page.selectOption('#member-pass-m4-minutes','30');
   await page.check('#member-pass-m4-paid');
   await page.click('[data-member-pass="m4"] button[type=submit]');
   await page.waitForSelector('[data-member-pass="m4"]',{state:'detached'});
   const notice=await page.$eval('#notice',e=>e.textContent); console.log(width,notice);
   assert.match(notice,/라온 새 수강권을 시작했습니다. 잔여 8회 · 결제 확인됨/);
   const after=await page.$eval('#memberList .member:has([data-member="m4"]) .pass-line',e=>e.textContent);
   assert.match(after,/주2회 30분 · 8회권 · 시작 12-14 · 5주 기한 01-18/);
   await page.screenshot({path:`${out}/pass_saved_${width}.png`,fullPage:true});
   // 시간표에서 라온의 잔여가 8회로 보이는지
   await page.click('[data-view="schedule"]');
   const remaining=await page.$eval('[data-attendance][data-member="m4"] b',e=>e.textContent); assert.equal(remaining,'8');
   // 코치 B: 수강권 정보는 보이고 버튼·결제는 없음
   await page.click('#staffSignOut'); await page.waitForSelector('#staffSignIn:not([hidden])');
   await page.selectOption('#staffRole','coach-b'); await page.click('#staffSignIn button[type=submit]');
   await page.waitForSelector('#workArea:not([hidden])'); await page.click('[data-view="members"]');
   const coachHtml=await page.$eval('#memberList',e=>e.innerHTML);
   assert.match(coachHtml,/주2회 30분 · 8회권/); assert.ok(!/data-edit-pass|결제/.test(coachHtml));
   assert.deepStrictEqual(errs,[]);
   await page.context().close();
   srv.kill(); await new Promise(r=>srv.on('exit',r));
  }
  console.log('MEMBER PASS E2E PASS');
 }finally{await browser.close();for(const s of servers)s.kill();}
})().catch(e=>{console.error(e);process.exit(1);});
