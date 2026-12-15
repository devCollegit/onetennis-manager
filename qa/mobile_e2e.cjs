// Run: node qa/mobile_e2e.cjs (Playwright with Chromium installed).
// Optional: CHROMIUM_EXECUTABLE=/path/to/chromium PYTHON=/path/to/python3 node …
'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

function getPlaywright() {
  try {
    return require('playwright');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    throw new Error('Playwright is required. Install it in your test environment before running this suite.');
  }
}

async function startServer() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'onetennis-mobile-'));
  let child;
  let handle;
  async function cleanup() {
    if (child && child.exitCode === null && child.signalCode === null && child.pid) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    await fs.rm(directory, { recursive: true, force: true });
  }
  try {
    child = spawn(process.env.PYTHON || 'python3', [
      path.join(__dirname, '..', 'server.py'), '--port', '0', '--db', path.join(directory, 'demo.sqlite3'), '--staff-demo',
    ], { stdio: ['ignore', 'pipe', 'ignore'] });
    const endpoints = await new Promise((resolve, reject) => {
      let startup = '';
      handle = setTimeout(() => reject(new Error('Local staff demo did not become ready in 10 seconds.')), 10000);
      child.once('error', reject);
      child.once('exit', () => reject(new Error('Local staff demo exited before becoming ready.')));
      child.stdout.setEncoding('utf8').on('data', chunk => {
        startup += chunk;
        const address = startup.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        const coachCode = startup.match(/^\s*coach-a:\s*(\S+)\s*$/m)?.[1];
        const coachBCode = startup.match(/^\s*coach-b:\s*(\S+)\s*$/m)?.[1];
        const adminCode = startup.match(/^\s*admin:\s*(\S+)\s*$/m)?.[1];
        if (address && coachCode && coachBCode && adminCode) resolve({ address, coachCode, coachBCode, adminCode });
      });
    });
    return { ...endpoints, dbPath: path.join(directory, 'demo.sqlite3'), cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  } finally {
    clearTimeout(handle);
  }
}

async function noHorizontalOverflow(page, width, stage) {
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    html: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  assert.equal(dimensions.viewport, width, stage + ': mobile viewport width');
  assert.ok(dimensions.html <= width && dimensions.body <= width,
    stage + ': horizontal overflow: ' + JSON.stringify(dimensions));
}

async function inViewport(locator, page, width, label) {
  await locator.waitFor({ state: 'visible' });
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0 &&
    box.x >= -1 && box.x + box.width <= width + 1 && box.y < page.viewportSize().height &&
    box.y + box.height > 0, label + ': control clipped or outside the viewport: ' + JSON.stringify(box));
}

async function runCase(browser, width) {
  const server = await startServer();
  let context;
  try {
    context = await browser.newContext({
      viewport: { width, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(server.address);
    const login = page.locator('#staffSignIn');
    const loginButton = login.getByRole('button', { name: '로그인', exact: true });
    const codeInput = login.getByLabel('체험 코드');
    await login.waitFor({ state: 'visible' });
    assert.ok(await page.locator('#workArea').isHidden());
    await noHorizontalOverflow(page, width, 'sign-in');
    await inViewport(codeInput, page, width, 'code input');
    await inViewport(loginButton, page, width, 'login button');
    await login.getByLabel('체험 계정').selectOption('coach-a');
    await codeInput.fill(server.coachCode);
    await loginButton.tap();
    await page.locator('#workArea').waitFor({ state: 'visible' });
    assert.match(await page.locator('#staffIdentity').textContent(), /코치 A/);
    await page.locator('#dashboard').waitFor({ state: 'visible' });
    await noHorizontalOverflow(page, width, 'dashboard');
    await page.getByRole('button', { name: '레슨 시간표', exact: true }).tap();

    await page.getByRole('button', { name: '회원·수강권', exact: true }).tap();
    const members = page.locator('#memberList');
    await members.getByText('가상회원 가람', { exact: true }).waitFor({ state: 'visible' });
    assert.match(await members.textContent(), /가상회원 나래/);
    assert.match(await members.textContent(), /가상회원 마루/);
    assert.equal(await members.locator('article.member').count(), 3);
    assert.doesNotMatch(await members.textContent(), /다온|라온|결제/);
    await noHorizontalOverflow(page, width, 'coach roster');
    await inViewport(page.getByLabel('회원 이름 검색'), page, width, 'member search');

    await page.getByRole('button', { name: '레슨 시간표', exact: true }).tap();
    const target = page.locator('form[data-slot="s1"][data-member="m1"]');
    const other = page.locator('form[data-slot="s1"][data-member="m2"]');
    const status = row => row.locator('select[name="status"]');
    const deducted = row => row.locator('input[name="deducted"]');
    await target.waitFor({ state: 'visible' });
    assert.equal(await target.locator('b').textContent(), '4');
    assert.equal(await other.locator('b').textContent(), '2');
    assert.equal(await status(other).inputValue(), 'pending');
    await noHorizontalOverflow(page, width, 'group schedule');

    // Club Desk calendar: full date title follows the selected day, hero stays hidden on phones,
    // the date title stays pinned while scrolling, and the week board opens a lesson's day detail.
    const calendarDate = page.locator('#calendarDate');
    assert.equal((await calendarDate.textContent()).trim(), '2026년 12월 14일 월요일');
    assert.ok(await page.locator('.hero').isHidden(), 'hero banner must stay hidden on phones');
    const scrollProbe = await page.evaluate(() => {
      const context = document.querySelector('.calendar-context');
      const contextTop = context.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(0, contextTop + 120);
      const rect = document.querySelector('#calendarDate').getBoundingClientRect();
      return { scrollY: window.scrollY, contextTop, y: rect.y, scheduleBottom: document.querySelector('#schedule').getBoundingClientRect().bottom };
    });
    assert.ok(scrollProbe.scrollY > 0, 'the coach schedule must be scrollable: ' + JSON.stringify(scrollProbe));
    // 컴팩트 시간표에서는 코치 하루 분량이 짧아 끝까지 못 내려갈 수 있다. 그 경우 제목이 화면 안에 있기만 하면 된다.
    const reachedTarget = scrollProbe.scrollY >= scrollProbe.contextTop + 119;
    assert.ok(reachedTarget ? (scrollProbe.y >= 0 && scrollProbe.y < 80) : (scrollProbe.y >= 0 && scrollProbe.y < 844),
      'date title must stay pinned at the top while scrolling: ' + JSON.stringify(scrollProbe));
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('#dates button[data-date="2026-12-16"]').tap();
    assert.equal((await calendarDate.textContent()).trim(), '2026년 12월 16일 수요일');
    await noHorizontalOverflow(page, width, 'selected date');
    await page.locator('form[data-slot="s3"][data-member="m1"]').waitFor({ state: 'visible' });
    assert.ok(await target.isHidden(), 'changing the day must swap the lesson list');
    assert.match(await page.locator('#slots h3').first().textContent(), /18:00–18:20/);
    await page.locator('#calendarMode button[data-mode-view="week"]').tap();
    assert.ok(await page.locator('#dayBoard').isHidden());
    assert.equal((await calendarDate.textContent()).trim(), '2026년 12월 14~18일');
    await noHorizontalOverflow(page, width, 'week board');
    const groupLesson = page.locator('#weekBoard button[data-slot-open="s1"]');
    await groupLesson.focus();
    await groupLesson.press('Enter');
    assert.equal((await calendarDate.textContent()).trim(), '2026년 12월 14일 월요일');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'lesson-s1');
    await target.waitFor({ state: 'visible' });
    assert.ok(await page.locator('#weekBoard').isHidden());
    await inViewport(status(target), page, width, 'attendance dropdown');
    await inViewport(deducted(target), page, width, 'debit checkbox');
    await status(target).selectOption('present');
    assert.ok(await deducted(target).isChecked(), 'choosing 출석 pre-checks the debit box (owner policy default)');
    await deducted(target).tap();
    assert.equal(await deducted(target).isChecked(), false, 'coach may still override the default');
    await deducted(target).tap();
    assert.ok(await deducted(target).isChecked());
    await target.getByText(/예상 잔여 3회/).waitFor({ state: 'visible' });
    await noHorizontalOverflow(page, width, 'mobile debit preview');
    const save = target.getByRole('button', { name: '저장', exact: true });
    await inViewport(save, page, width, 'row save');
    await save.tap();
    await page.waitForFunction(() => document.querySelector("#notice")?.textContent.includes("차감했습니다"));

    await page.reload();
    await target.waitFor({ state: 'visible' });
    assert.equal(await target.locator('b').textContent(), '3');
    assert.equal(await status(target).inputValue(), 'present');
    assert.ok(await deducted(target).isChecked());
    assert.equal(await other.locator('b').textContent(), '2');
    assert.equal(await status(other).inputValue(), 'pending');
    assert.equal(await deducted(other).isChecked(), false);
    await noHorizontalOverflow(page, width, 'reloaded group schedule');
    assert.deepEqual(pageErrors, [], 'no browser runtime errors');
    console.log(`${width}px PASS: coach sign-in, member scope, Club Desk date title/week board/pinned date, fit/taps, single debit and isolated reload.`);
  } finally {
    try { await context?.close(); } finally { await server.cleanup(); }
  }
}

async function runOperatorPreviewCase(browser, width) {
  const server = await startServer();
  const contexts = [];
  try {
    async function login(role, code) {
      const context = await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true});
      contexts.push(context);
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      await page.goto(server.address);
      const gate = page.locator('#staffSignIn');
      await gate.waitFor({state:'visible'});
      await gate.getByLabel('체험 계정').selectOption(role);
      await gate.getByLabel('체험 코드').fill(code);
      await gate.getByRole('button',{name:'로그인',exact:true}).tap();
      await page.locator('#workArea').waitFor({state:'visible'});
      await page.getByRole('button',{name:'레슨 시간표',exact:true}).tap();
      return page;
    }
    const admin = await login('admin', server.adminCode);
    // #4: 주간 보기에서 레슨 하나를 고르면 그 레슨만 먼저 보이고, "하루 전체 보기"로 나머지를 연다.
    await admin.locator('#calendarMode button[data-mode-view="week"]').tap();
    await admin.locator('#weekBoard button[data-slot-open="s1"]').tap();
    const focusBar = admin.locator('#slots .focus-bar');
    await focusBar.waitFor({state:'visible'});
    assert.match(await focusBar.textContent(), /2026년 12월 14일 월요일.*18:00–18:40 · 1코트 · 코치 A/);
    assert.equal(await admin.locator('#slots article.slot').count(), 1, 'only the chosen lesson first');
    assert.ok(await admin.locator('#lesson-s2').isHidden(), 'other lesson forms are not on screen');
    await noHorizontalOverflow(admin, width, 'focused lesson');
    await admin.locator('#slots form[data-slot="s1"][data-member="m2"] select[name=status]').selectOption('absent');
    await admin.locator('#slots [data-show-day]').tap();
    assert.equal(await admin.locator('#slots article.slot').count(), 2, '하루 전체 보기 restores the full day');
    assert.equal(await admin.locator('#slots form[data-slot="s1"][data-member="m2"] select[name=status]').inputValue(), 'absent', 'unsaved draft survives the switch');
    assert.equal(await admin.locator('#slots form[data-slot="s2"][data-member="m3"] select[name=status]').inputValue(), 'pending', 'other lesson untouched');
    assert.equal(await admin.locator('#slots .focus-bar').count(), 0);
    await admin.locator('#dates button[data-date="2026-12-16"]').tap();
    await admin.locator('#lesson-s3').waitFor({state:'visible'});
    assert.equal(await admin.locator('#slots .focus-bar').count(), 0, 'changing the day clears the focus');
    await admin.locator('#dates button[data-date="2026-12-14"]').tap();
    const requests = [];
    admin.on('request',r=>{
      const pathname = new URL(r.url()).pathname;
      if(pathname.startsWith('/api/')) requests.push([r.method(),pathname]);
    });
    const membersTab=admin.getByRole('button',{name:'회원·수강권',exact:true});
    const scheduleTab=admin.getByRole('button',{name:'레슨 시간표',exact:true});
    const due=admin.locator('#renewalDue');
    const dueRows=due.locator('#renewalDueRows li');
    const regularRoster=admin.locator('#memberList');
    async function checkDue(days, count, includesGaram) {
      await membersTab.tap();
      await due.getByRole('heading',{name:'재등록 예정 명단',exact:true}).waitFor({state:'visible'});
      await due.getByText(`가상 기준일 2026-12-14 · ${days}일 이내 ${count}명`,{exact:true}).waitFor({state:'visible'});
      assert.equal(await dueRows.count(),count);
      assert.equal((await dueRows.allTextContents()).some(t=>t.includes('가상회원 가람')),includesGaram);
      await regularRoster.getByText('가상회원 가람',{exact:true}).waitFor({state:'visible'});
      await noHorizontalOverflow(admin,width,`renewal due ${days} days`);
    }
    await checkDue(7,3,false);
    const memberSearch=admin.getByLabel('회원 이름 검색');
    await memberSearch.fill('가람');
    assert.match(await regularRoster.textContent(),/가상회원 가람/);
    assert.doesNotMatch(await regularRoster.textContent(),/가상회원 나래/);
    assert.equal(await dueRows.count(),3);
    await memberSearch.clear();
    await regularRoster.getByText('가상회원 나래',{exact:true}).waitFor({state:'visible'});
    await scheduleTab.tap();
    assert.deepEqual(requests,[['GET','/api/renewal-due']]);
    requests.length=0;
    const toggle = admin.getByRole('button',{name:'다음 주 미리보기',exact:true});
    const panel = admin.locator('#weekPreview');
    await inViewport(toggle,admin,width,'preview opener');
    await toggle.tap();
    await panel.getByText(/겹치는 일정 2건/).waitFor({state:'visible'});
    assert.equal(await panel.locator('.week-preview-entry').count(),6);
    assert.equal(await panel.locator('button,input,select,form').count(),0);
    const overlap = panel.locator('.week-preview-entry').filter({has:admin.locator('strong').filter({hasText:'18:20–18:40'})});
    assert.match(await overlap.textContent(),/코치 겹침/);
    assert.match(await overlap.textContent(),/코트 겹침/);
    await noHorizontalOverflow(admin,width,'week preview');
    await admin.getByRole('button',{name:'미리보기 닫기',exact:true}).tap();
    await panel.waitFor({state:'hidden'});
    const persisted = admin.locator('form[data-slot="s1"][data-member="m1"]');
    assert.ok(await persisted.isVisible());
    assert.equal(await persisted.locator('b').textContent(),'4');
    assert.equal(await persisted.locator('select').inputValue(),'pending');
    assert.deepEqual(requests,[['GET','/api/week-preview']]);
    await admin.getByRole('button',{name:'이관 미리보기',exact:true}).tap();
    const importer = admin.locator('#importPreview');
    assert.equal(await importer.locator('input,form').count(),0);
    await importer.getByRole('button',{name:'가상 CSV 검사',exact:true}).tap();
    await importer.getByText('정상 2건 · 중복 3건 · 오류 2건',{exact:true}).waitFor({state:'visible'});
    assert.equal(await importer.locator('.import-preview-row').count(),7);
    assert.match(await importer.textContent(),/기존 회원과 같은 번호/);
    assert.match(await importer.textContent(),/필수 값 누락/);
    await noHorizontalOverflow(admin,width,'CSV preview');
    await importer.getByRole('button',{name:'검사 취소',exact:true}).tap();
    assert.equal(await importer.locator('.import-preview-row').count(),0);
    await admin.getByRole('button',{name:'표시 설정',exact:true}).tap();
    const renewal = admin.locator('#renewalPreview');
    const requestInput = renewal.getByLabel('가상 표시 요청');
    const approve = renewal.getByRole('button',{name:'이 범위로 승인·적용',exact:true});
    const active = renewal.locator('#renewalActiveDays');
    const renewalHistory = renewal.locator('#renewalHistory');
    const renewalHistoryRows = renewalHistory.locator('#renewalHistoryRows li');
    const undo = renewal.getByRole('button',{name:'직전 표시 변경 되돌리기',exact:true});
    const cancelUndo = renewal.getByRole('button',{name:'되돌리기 취소',exact:true});
    const restore = renewal.getByRole('button',{name:'직전 범위로 복원',exact:true});
    await renewal.getByText('현재 적용된 범위: 7일 (가상)',{exact:true}).waitFor({state:'visible'});
    assert.ok(await admin.locator('#renewalApply').isHidden());
    assert.equal(await undo.count(),0);
    await renewalHistory.getByText('아직 표시 범위를 바꾼 이력이 없습니다.',{exact:true}).waitFor({state:'visible'});
    assert.equal(await renewalHistoryRows.count(),0);
    assert.deepEqual(requests.filter(([,pathname])=>pathname==='/api/renewal-history'),[['GET','/api/renewal-history']]);
    const otherRequests=()=>requests.filter(([,pathname])=>pathname!=='/api/renewal-history');
    await requestInput.fill('결제 금액을 변경해 줘');
    await renewal.getByRole('button',{name:'비교 미리보기',exact:true}).tap();
    await renewal.getByText(/지원하는 요청은/).waitFor({state:'visible'});
    assert.deepEqual(otherRequests(),[['GET','/api/week-preview'],['GET','/api/import-preview'],['GET','/api/renewal-setting']]);
    await renewal.getByRole('button',{name:'14일 전부터',exact:true}).tap();
    await renewal.getByRole('button',{name:'비교 미리보기',exact:true}).tap();
    await renewal.getByText('14일 범위 · 4명',{exact:true}).waitFor({state:'visible'});
    assert.match(await renewal.locator('#renewalPreviewResults').textContent(),/7일 범위 · 3명/);
    assert.equal(await renewal.getByText('추가 표시',{exact:true}).count(),1);
    assert.equal(await active.textContent(),'현재 적용된 범위: 7일 (가상)');
    await inViewport(approve,admin,width,'renewal approval');
    await noHorizontalOverflow(admin,width,'renewal preview');
    await renewal.getByRole('button',{name:'미리보기 취소',exact:true}).tap();
    assert.equal(await renewal.locator('.renewal-preview-grid').count(),0);
    assert.equal(await requestInput.inputValue(),'');
    assert.ok(await admin.locator('#renewalApply').isHidden());
    assert.equal(await active.textContent(),'현재 적용된 범위: 7일 (가상)');
    assert.deepEqual(otherRequests(),[['GET','/api/week-preview'],['GET','/api/import-preview'],['GET','/api/renewal-setting'],['GET','/api/renewal-preview']]);

    await renewal.getByRole('button',{name:'14일 전부터',exact:true}).tap();
    await renewal.getByRole('button',{name:'비교 미리보기',exact:true}).tap();
    await approve.waitFor({state:'visible'});
    const approval = admin.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname==='/api/renewal-setting');
    await approve.tap();
    const approvalPayload=(await approval).postDataJSON();
    assert.equal(typeof approvalPayload.previewToken,'string');
    assert.ok(approvalPayload.previewToken.length);
    assert.equal(approvalPayload.confirm,true);
    await renewal.getByText('가상 표시 범위에 적용했습니다.',{exact:true}).waitFor({state:'visible'});
    assert.equal(await active.textContent(),'현재 적용된 범위: 14일 (가상)');
    assert.ok(await admin.locator('#renewalApply').isHidden());
    assert.deepEqual(requests.filter(([method])=>method==='POST'),[['POST','/api/renewal-setting']]);
    await noHorizontalOverflow(admin,width,'applied renewal setting');
    await checkDue(14,4,true);

    await admin.reload();
    await admin.getByRole('button',{name:'표시 설정',exact:true}).tap();
    await renewal.getByText('현재 적용된 범위: 14일 (가상)',{exact:true}).waitFor({state:'visible'});
    assert.equal(requests.filter(([method,pathname])=>method==='GET'&&pathname==='/api/renewal-setting').length,2);
    assert.deepEqual(requests.filter(([method])=>method==='POST'),[['POST','/api/renewal-setting']]);
    await noHorizontalOverflow(admin,width,'reloaded renewal setting');
    await inViewport(undo,admin,width,'renewal undo control');
    await undo.tap();
    await inViewport(cancelUndo,admin,width,'renewal undo cancel');
    await inViewport(restore,admin,width,'renewal restore control');
    await noHorizontalOverflow(admin,width,'undo confirmation');
    await cancelUndo.tap();
    await restore.waitFor({state:'hidden'});
    assert.equal(await active.textContent(),'현재 적용된 범위: 14일 (가상)');
    assert.deepEqual(requests.filter(([method])=>method==='POST'),[['POST','/api/renewal-setting']]);

    await undo.tap();await restore.waitFor({state:'visible'});
    const restoring=admin.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname==='/api/renewal-undo');
    await restore.tap();
    const restorePayload=(await restoring).postDataJSON();
    assert.equal(typeof restorePayload.undoToken,'string');
    assert.ok(restorePayload.undoToken.length);
    assert.equal(restorePayload.confirm,true);
    await renewal.getByText('직전 가상 표시 범위로 되돌렸습니다.',{exact:true}).waitFor({state:'visible'});
    assert.equal(await active.textContent(),'현재 적용된 범위: 7일 (가상)');
    await undo.waitFor({state:'hidden'});
    assert.deepEqual(requests.filter(([method])=>method==='POST'),[['POST','/api/renewal-setting'],['POST','/api/renewal-undo']]);
    await noHorizontalOverflow(admin,width,'restored renewal setting');
    await checkDue(7,3,false);
    // reload restores the last view (members), which refreshes the due list once more
    assert.ok(requests.filter(([method,pathname])=>method==='GET'&&pathname==='/api/renewal-due').length>=3);

    await admin.reload();
    await admin.getByRole('button',{name:'표시 설정',exact:true}).tap();
    await renewal.getByText('현재 적용된 범위: 7일 (가상)',{exact:true}).waitFor({state:'visible'});
    assert.equal(await undo.count(),0);
    await renewalHistoryRows.filter({hasText:'14일 → 7일'}).waitFor({state:'visible'});
    const logged=await renewalHistoryRows.allTextContents();
    assert.equal(logged.length,2);
    assert.match(logged[0],/되돌리기/);assert.match(logged[0],/14일 → 7일/);
    assert.match(logged[1],/적용/);assert.match(logged[1],/7일 → 14일/);
    assert.ok(requests.filter(([,pathname])=>pathname==='/api/renewal-history').every(([method])=>method==='GET'));
    await noHorizontalOverflow(admin,width,'owner renewal history');
    assert.deepEqual(requests.filter(([method])=>method==='POST'),[['POST','/api/renewal-setting'],['POST','/api/renewal-undo']]);
    await admin.getByRole('button',{name:'출결 내보내기',exact:true}).tap();
    const exportPanel=admin.locator('#attendanceExport');
    const preview=exportPanel.getByRole('button',{name:'미리보기',exact:true});
    const download=exportPanel.getByRole('button',{name:'엑셀 다운로드',exact:true});
    assert.ok(await download.isDisabled());
    await preview.tap();
    await exportPanel.getByText('2026-12-14 ~ 2026-12-18 · 7행',{exact:true}).waitFor({state:'visible'});
    assert.equal(await exportPanel.locator('#exportRows li').count(),7);
    await noHorizontalOverflow(admin,width,'export preview');
    const downloaded=admin.waitForEvent('download');
    await download.tap();
    const file=await downloaded;
    assert.equal(file.suggestedFilename(),'onetennis-attendance_2026-12-14_2026-12-18.xlsx');
    assert.equal((await fs.readFile(await file.path())).subarray(0,4).toString('hex'),'504b0304');
    await exportPanel.getByLabel('시작일').fill('2026-12-15');
    await exportPanel.getByLabel('종료일').fill('2026-12-15');
    assert.ok(await download.isDisabled());
    assert.equal(await exportPanel.locator('#exportRows li').count(),0);
    await preview.tap();
    await exportPanel.getByText('2026-12-15 ~ 2026-12-15 · 0행',{exact:true}).waitFor({state:'visible'});
    await noHorizontalOverflow(admin,width,'export empty preview');
    await exportPanel.getByLabel('시작일').fill('2026-12-16');
    await exportPanel.getByLabel('종료일').fill('2026-12-14');
    await preview.tap();
    await exportPanel.getByText(/종료일은 시작일과 같거나 뒤여야/).waitFor({state:'visible'});
    assert.doesNotMatch(await exportPanel.locator('#exportStatus').textContent(),/31일/);
    assert.ok(await download.isDisabled());
    assert.equal(await exportPanel.locator('#exportRows li').count(),0);
    await noHorizontalOverflow(admin,width,'export reversed range');
    assert.deepEqual(requests.filter(([,p])=>p.includes('/api/attendance-export')),[
      ['GET','/api/attendance-export-preview'],['GET','/api/attendance-export.xlsx'],['GET','/api/attendance-export-preview']
    ]);
    await scheduleTab.tap();
    assert.ok(await exportPanel.isHidden());
    assert.equal(await exportPanel.locator('#exportRows li').count(),0);
    const coach = await login('coach-a',server.coachCode);
    assert.ok(await coach.locator('#weekPreviewToggle').isHidden());
    assert.ok(await coach.locator('#weekPreview').isHidden());
    assert.ok(await coach.locator('#importPreviewTab').isHidden());
    assert.ok(await coach.locator('#exportTab').isHidden());
    assert.ok(await coach.locator('#renewalPreviewTab').isHidden());
    assert.ok(await coach.locator('#staffAccessTab').isHidden());
    const coachDueRequests=[];
    coach.on('request',r=>{const requestPath=new URL(r.url()).pathname;if(['/api/renewal-due','/api/renewal-history'].includes(requestPath))coachDueRequests.push(requestPath);});
    await coach.getByRole('button',{name:'회원·수강권',exact:true}).tap();
    await coach.locator('#memberList').getByText('가상회원 가람',{exact:true}).waitFor({state:'visible'});
    assert.ok(await coach.locator('#renewalDue').isHidden());
    assert.ok(await coach.locator('#renewalHistory').isHidden());
    assert.deepEqual(coachDueRequests,[]);

    await membersTab.tap();
    const transferable = admin.locator('#memberList article.member').filter({hasText:'가상회원 마루'});
    await transferable.waitFor({state:'visible'});
    const beforeMove = await transferable.textContent();
    assert.match(beforeMove,/잔여 1회/);
    assert.match(beforeMove,/결제 기록 있음/);
    await transferable.getByRole('button',{name:'담당 코치 변경',exact:true}).tap();
    const assignment = transferable.locator('form[data-member-assignment="m5"]');
    await assignment.locator('select[name="coach"]').selectOption('coach-b');
    admin.on('dialog',dialog=>dialog.accept());
    await assignment.getByRole('button',{name:'담당 변경 저장',exact:true}).tap();
    await admin.getByText('담당 코치를 코치 B로 변경했습니다.',{exact:true}).waitFor({state:'visible'});
    const afterMove = await transferable.textContent();
    assert.match(afterMove,/잔여 1회/);
    assert.match(afterMove,/결제 기록 있음/);

    await coach.reload();
    await coach.getByRole('button',{name:'회원·수강권',exact:true}).tap();
    await coach.locator('#memberList').getByText('가상회원 마루',{exact:true}).waitFor({state:'detached'});
    const movedCoach = await login('coach-b',server.coachBCode);
    await movedCoach.getByRole('button',{name:'회원·수강권',exact:true}).tap();
    const movedMember = movedCoach.locator('#memberList article.member').filter({hasText:'가상회원 마루'});
    await movedMember.waitFor({state:'visible'});
    assert.match(await movedMember.textContent(),/잔여 1회/);
    assert.doesNotMatch(await movedMember.textContent(),/결제 기록 있음|담당 코치 변경/);
    console.log(`${width}px PASS: operator-only reviews and export, renewal preview/approval/undo, owner due-list 3→4→3, history scope, and member reassignment across coach rosters with balance/payment unchanged; no overflow.`);
  } finally {
    try { await Promise.all(contexts.map(c=>c.close())); } finally { await server.cleanup(); }
  }
}

async function runUnassignedCoachCase(browser) {
  const server = await startServer();
  let context;
  try {
    execFileSync(process.env.PYTHON || 'python3', [
      '-c',
      'import sqlite3,sys; db=sqlite3.connect(sys.argv[1]); db.execute("UPDATE members SET coach=\'coach-a\'"); db.execute("UPDATE slots SET coach=\'coach-a\'"); db.commit(); db.close()',
      server.dbPath,
    ]);
    context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(server.address);
    const login = page.locator('#staffSignIn');
    await login.getByLabel('체험 계정').selectOption('coach-b');
    await login.getByLabel('체험 코드').fill(server.coachBCode);
    await login.getByRole('button', { name: '로그인', exact: true }).tap();
    await page.locator('#workArea').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '레슨 시간표', exact: true }).tap();
    await page.locator('#slots .empty').getByText('이 날짜에 표시할 수업이 없습니다.', { exact: true }).waitFor();
    await page.getByRole('button', { name: '회원·수강권', exact: true }).tap();
    assert.match(await page.locator('#dashboardScope').textContent(), /코치 B .*담당 회원 0명/);
    await page.locator('#memberList .empty').getByText('표시할 회원이 없습니다.', { exact: true }).waitFor();
    assert.deepEqual(pageErrors, [], 'no browser runtime errors for an unassigned coach');
    console.log('390px PASS: unassigned coach receives an empty schedule and member roster.');
  } finally {
    try { await context?.close(); } finally { await server.cleanup(); }
  }
}

async function runStaleCorrectionCase(browser, width) {
  // Owner's screen is stale after the coach reverted a deduction; saving must not silently re-deduct.
  const server = await startServer();
  const contexts = [];
  try {
    async function login(role, code) {
      const context = await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true});
      contexts.push(context);
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      await page.goto(server.address);
      const gate = page.locator('#staffSignIn');
      await gate.getByLabel('체험 계정').selectOption(role);
      await gate.getByLabel('체험 코드').fill(code);
      await gate.getByRole('button',{name:'로그인',exact:true}).tap();
      await page.locator('#workArea').waitFor({state:'visible'});
      await page.getByRole('button',{name:'레슨 시간표',exact:true}).tap();
      return page;
    }
    const coach = await login('coach-a', server.coachCode);
    const owner = await login('admin', server.adminCode);
    const row = page => page.locator('form[data-slot="s1"][data-member="m1"]');
    const other = page => page.locator('form[data-slot="s1"][data-member="m2"]');
    async function save(page, status, deducted) {
      const form = row(page);
      await form.locator('select[name="status"]').selectOption(status);
      if (await form.locator('input[name="deducted"]').isChecked() !== deducted) await form.locator('input[name="deducted"]').tap();
      await form.getByRole('button',{name:'저장',exact:true}).tap();
    }
    await row(owner).waitFor({state:'visible'});
    await save(coach, 'present', true);
    await coach.waitForFunction(() => document.querySelector('#notice')?.textContent.includes('차감했습니다'));
    await owner.reload();
    await row(owner).waitFor({state:'visible'});
    assert.equal(await row(owner).locator('b').textContent(), '3');
    await save(coach, 'absent', false);
    await coach.waitForFunction(() => document.querySelector('#notice')?.textContent.includes('되돌렸습니다'));
    assert.equal(await row(coach).locator('b').textContent(), '4');

    assert.equal(await row(owner).locator('b').textContent(), '3', 'owner screen is intentionally stale');
    await row(owner).getByRole('button',{name:'저장',exact:true}).tap();
    const error = owner.locator('#error');
    await error.getByText(/다른 화면에서 이 출결이 먼저 바뀌었습니다/).waitFor({state:'visible'});
    await inViewport(error, owner, width, 'stale conflict message');
    assert.equal(await owner.locator('#notice').textContent(), '');
    await owner.waitForFunction(() => document.querySelector('form[data-slot="s1"][data-member="m1"] b')?.textContent === '4');
    assert.equal(await row(owner).locator('select[name="status"]').inputValue(), 'present');
    assert.ok(await row(owner).locator('input[name="deducted"]').isChecked());
    await row(owner).getByText(/저장 전 변경 · 저장 후 예상 잔여 3회/).waitFor({state:'visible'});
    assert.equal(await row(coach).locator('b').textContent(), '4');
    assert.equal(await other(owner).locator('b').textContent(), '2');
    await noHorizontalOverflow(owner, width, 'stale conflict');

    await row(owner).getByRole('button',{name:'저장',exact:true}).tap();
    await owner.waitForFunction(() => document.querySelector('#notice')?.textContent.includes('차감했습니다'));
    assert.equal(await row(owner).locator('b').textContent(), '3');
    await coach.reload();
    await row(coach).waitFor({state:'visible'});
    assert.equal(await row(coach).locator('b').textContent(), '3');
    assert.equal(await row(coach).locator('select[name="status"]').inputValue(), 'present');
    const history = await owner.locator('#historyList li').allTextContents();
    assert.equal(history.length, 3);
    assert.match(history[0], /결석 → 출석 · 1회 차감/);
    assert.match(history[1], /출석 → 결석 · 1회 복구/);
    assert.match(history[2], /미기록 → 출석 · 1회 차감/);

    // Lesson note: the coach saves first; the owner's already-open editor must not overwrite it silently.
    for (const page of [coach, owner]) {
      await page.getByRole('button',{name:'회원·수강권',exact:true}).tap();
      await page.locator('#memberList').getByText('가상회원 가람',{exact:true}).waitFor({state:'visible'});
    }
    const card = page => page.locator('#memberList article.member').filter({hasText:'가상회원 가람'});
    await card(coach).getByRole('button',{name:'메모 수정',exact:true}).tap();
    await card(owner).getByRole('button',{name:'메모 수정',exact:true}).tap();
    await card(coach).locator('textarea').fill('코치: 포핸드 그립 교정 중');
    await card(coach).getByRole('button',{name:'메모 저장',exact:true}).tap();
    await coach.waitForFunction(() => document.querySelector('#notice')?.textContent.includes('메모를 저장'));
    await card(owner).locator('textarea').fill('원장: 12월 재등록 상담 예정');
    await card(owner).getByRole('button',{name:'메모 저장',exact:true}).tap();
    await error.getByText(/다른 화면에서 이 메모가 먼저 바뀌었습니다/).waitFor({state:'visible'});
    const conflict = card(owner).locator('.note-conflict');
    await conflict.getByText('코치: 포핸드 그립 교정 중',{exact:true}).waitFor({state:'visible'});
    await inViewport(conflict, owner, width, 'current saved note');
    assert.equal(await card(owner).locator('textarea').inputValue(), '원장: 12월 재등록 상담 예정');
    assert.equal(await card(owner).locator('textarea').isDisabled(), false);
    await coach.reload();
    await coach.getByRole('button',{name:'회원·수강권',exact:true}).tap();
    await card(coach).getByText('코치: 포핸드 그립 교정 중',{exact:true}).waitFor({state:'visible'});
    await noHorizontalOverflow(owner, width, 'note conflict');
    await card(owner).locator('textarea').fill('코치: 포핸드 그립 교정 중 / 원장: 12월 재등록 상담 예정');
    await card(owner).getByRole('button',{name:'메모 저장',exact:true}).tap();
    await owner.waitForFunction(() => document.querySelector('#notice')?.textContent.includes('메모를 저장'));
    assert.equal(await card(owner).locator('.note-conflict').count(), 0);
    await coach.reload();
    await coach.getByRole('button',{name:'회원·수강권',exact:true}).tap();
    await card(coach).getByText('코치: 포핸드 그립 교정 중 / 원장: 12월 재등록 상담 예정',{exact:true}).waitFor({state:'visible'});
    assert.equal(await card(coach).locator('.pill').first().textContent(), '잔여 3회', 'note save leaves balance alone');
    console.log(`${width}px PASS: stale owner save is refused with a visible explanation, reloads the coach's correction, and only an informed re-save deducts; stale note editor shows the saved note and keeps typed text until an informed re-save.`);
  } finally {
    try { await Promise.all(contexts.map(c=>c.close())); } finally { await server.cleanup(); }
  }
}

(async () => {
  const { chromium } = getPlaywright();
  let browser;
  try {
    const executablePath = process.env.CHROMIUM_EXECUTABLE;
    browser = await chromium.launch(executablePath ? { executablePath } : {});
    await runUnassignedCoachCase(browser);
    for (const width of [320, 390]) {
      await runCase(browser, width);
      await runOperatorPreviewCase(browser, width);
      await runStaleCorrectionCase(browser, width);
    }
  } finally {
    await browser?.close();
  }
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
