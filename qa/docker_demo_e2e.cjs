'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const baseUrl = process.env.DEMO_BASE_URL || 'http://127.0.0.1:8000';
const expectedDates = [
  '2027-01-05', '2027-01-07', '2027-01-12', '2027-01-14',
  '2027-01-19', '2027-01-21', '2027-01-26', '2027-01-28',
];

async function createSchedule(page, totalSessions) {
  const name = `CI 가상회원 ${totalSessions}회`;
  const coach = totalSessions === 4 ? 'coach-a' : 'coach-b';
  const court = totalSessions === 4 ? '1코트' : '2코트';
  await page.click('#memberRegister');
  const editor = page.locator('#memberScheduleEditor');
  await editor.locator('input[name="name"]').fill(name);
  await editor.locator('select[name="coach"]').selectOption(coach);
  await editor.locator('input[name="startDate"]').fill('2027-01-04');
  await editor.locator('select[name="weekly"]').selectOption('2');
  await editor.locator('select[name="totalSessions"]').selectOption(String(totalSessions));
  await editor.locator('select[name="minutes"]').selectOption('30');
  await editor.locator('select[name="court"]').selectOption(court);
  await editor.locator('input[name="weekday0"]').uncheck();
  await editor.locator('input[name="weekday1"]').check();
  await editor.locator('input[name="time1"]').fill('17:10');
  await editor.locator('input[name="weekday3"]').check();
  await editor.locator('input[name="time3"]').fill('18:30');
  const previewResponse = page.waitForResponse(response =>
    response.url().endsWith('/api/member-schedule-preview') && response.request().method() === 'POST',
  );
  await editor.locator('[data-schedule-preview]').click();
  await previewResponse;
  await page.waitForSelector('#memberSchedulePreview .schedule-clear, #memberSchedulePreview .schedule-conflicts');
  assert.equal(await page.locator('#memberSchedulePreview .schedule-clear').count(), 1,
    await page.locator('#memberSchedulePreview').innerText());
  const previewDates = await page.locator('#memberSchedulePreview .schedule-preview li strong').allTextContents();
  const dates = previewDates.map(text => text.match(/\((\d{4}-\d{2}-\d{2})\)/)?.[1]);
  const expected = expectedDates.slice(0, totalSessions);
  assert.deepEqual(dates, expected, `${totalSessions}-session preview dates`);

  await page.locator('#memberSchedulePreview [data-schedule-save]').click();
  await page.waitForFunction(memberName => {
    const member = [...document.querySelectorAll('#memberList .member')]
      .find(element => element.textContent.includes(memberName));
    return member && member.querySelectorAll('[data-member-lesson]').length > 0;
  }, name);
  const member = page.locator('#memberList .member').filter({ hasText: name });
  const savedDates = await member.locator('.member-lessons [data-member-lesson]').evaluateAll(
    buttons => buttons.map(button => button.dataset.date),
  );
  assert.deepEqual(savedDates, expected, `${totalSessions}-session saved dates`);
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('dialog', dialog => dialog.accept());

    await page.goto(baseUrl);
    await page.waitForSelector('#staffSignIn:not([hidden])');
    await page.selectOption('#staffRole', 'admin');
    await page.fill('#staffCode', 'admin-demo');
    await page.click('#staffSignIn button[type="submit"]');
    await page.waitForSelector('#workArea:not([hidden])');
    await page.click('[data-view="members"]');
    await page.waitForSelector('#members:not([hidden])');

    await page.click('#memberList [data-edit-pass][data-member="m4"]');
    const passForm = page.locator('[data-member-pass="m4"]');
    await passForm.locator('select[name="weekly"]').selectOption('2');
    await passForm.locator('button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#notice')?.textContent.includes('새 수강권을 시작했습니다.'));

    await createSchedule(page, 4);
    await createSchedule(page, 8);
    assert.deepEqual(pageErrors, []);
    console.log('Docker demo Chromium E2E PASS: operator login, member pass, and saved 4/8-session dates.');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
