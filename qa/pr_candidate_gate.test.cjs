'use strict';

const assert = require('node:assert/strict');
const { evaluateCandidate } = require('./pr_candidate_gate.cjs');

const headSha = 'a'.repeat(40);
const eligibleSnapshot = () => ({
  trustedDefaultBranch: 'main',
  baseBranch: 'main',
  state: 'open',
  mergeable: true,
  headSha,
  draft: false,
  approval: 'approved',
  requiredChecks: ['unit-tests', 'browser-qa'],
  checks: [
    { name: 'unit-tests', headSha, conclusion: 'success' },
    { name: 'browser-qa', headSha, conclusion: 'success' },
  ],
  changedFiles: ['web/styles.css'],
});

assert.deepEqual(evaluateCandidate(eligibleSnapshot()), { candidate: true, reasons: [] });

for (const mutate of [
  snapshot => { snapshot.checks[0].conclusion = 'failure'; },
  snapshot => { snapshot.checks[0].headSha = 'b'.repeat(40); },
  snapshot => { snapshot.checks.pop(); },
  snapshot => { snapshot.checks.push({ name: 'other-check', headSha, conclusion: 'failure' }); },
  snapshot => { snapshot.draft = true; },
  snapshot => { snapshot.approval = 'pending'; },
  snapshot => { snapshot.baseBranch = 'untrusted'; },
  snapshot => { snapshot.state = 'closed'; },
  snapshot => { snapshot.mergeable = null; },
  snapshot => { snapshot.changedFiles = ['.github/workflows/ci.yml']; },
  snapshot => { snapshot.changedFiles = ['server.py']; },
  snapshot => { snapshot.changedFiles = ['web/app.js']; },
  snapshot => { snapshot.changedFiles = ['web/../server.py']; },
]) {
  const snapshot = eligibleSnapshot();
  mutate(snapshot);
  assert.equal(evaluateCandidate(snapshot).candidate, false);
}

console.log('PR candidate gate PASS: only fully checked, approved, non-draft allowlisted UI changes qualify.');
