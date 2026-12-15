'use strict';

const fs = require('node:fs');

const ALLOWED_UI_FILES = new Set(['web/styles.css']);
const FORBIDDEN_PATH = /(?:^|\/)(?:\.github|\.devcontainer|migrations?|database|billing|payments?|permissions?|auth|access|deduct|attendance)(?:\/|\.|$)|(?:workflow|action|secret|permission|billing|payment|database|migration|deduct)/i;

function evaluateCandidate(pr) {
  const reasons = [];
  if (!pr || typeof pr !== 'object' || Array.isArray(pr)) {
    return { candidate: false, reasons: ['PR snapshot must be an object.'] };
  }

  if (!pr.trustedDefaultBranch || pr.baseBranch !== pr.trustedDefaultBranch) {
    reasons.push('The PR base is not the trusted default branch.');
  }
  if (pr.state !== 'open') reasons.push('Only open PRs are candidates.');
  if (pr.mergeable !== true) reasons.push('The PR must be confirmed mergeable.');
  if (typeof pr.headSha !== 'string' || !/^[0-9a-f]{40}$/i.test(pr.headSha)) {
    reasons.push('The PR head commit SHA is missing or invalid.');
  }
  if (pr.draft !== false) reasons.push('Draft PRs are not candidates.');
  if (pr.approval !== 'approved') reasons.push('A completed approval is required.');

  if (!Array.isArray(pr.requiredChecks) || pr.requiredChecks.length === 0 ||
      pr.requiredChecks.some(name => typeof name !== 'string' || name.length === 0)) {
    reasons.push('The trusted base has no declared required checks.');
  }
  if (!Array.isArray(pr.checks)) {
    reasons.push('Check results are missing.');
  } else {
    for (const check of pr.checks) {
      if (!check || typeof check.name !== 'string' || typeof check.headSha !== 'string' ||
          typeof check.conclusion !== 'string') {
        reasons.push('A check result is malformed.');
      } else if (check.headSha !== pr.headSha || check.conclusion !== 'success') {
        reasons.push(`Check is not successful on the current head: ${check.name}.`);
      }
    }
    for (const requiredName of Array.isArray(pr.requiredChecks) ? pr.requiredChecks : []) {
      if (typeof requiredName !== 'string' || requiredName.length === 0) continue;
      const matches = pr.checks.filter(check => check && check.name === requiredName);
      if (matches.length === 0) {
        reasons.push(`Required check is missing: ${requiredName}.`);
      }
    }
  }

  if (!Array.isArray(pr.changedFiles) || pr.changedFiles.length === 0) {
    reasons.push('Changed-file list is missing or empty.');
  } else {
    for (const file of pr.changedFiles) {
      if (typeof file !== 'string' || file.includes('\\') || file.startsWith('/') || file.split('/').includes('..')) {
        reasons.push('Changed-file paths must be normalized repository-relative paths.');
        continue;
      }
      if (FORBIDDEN_PATH.test(file)) {
        reasons.push(`High-risk path is not eligible: ${file}.`);
      } else if (!ALLOWED_UI_FILES.has(file)) {
        reasons.push(`Only the reviewed low-risk UI allowlist is eligible: ${file}.`);
      }
    }
  }

  return { candidate: reasons.length === 0, reasons };
}

if (require.main === module) {
  try {
    const inputPath = process.argv[2];
    if (!inputPath || process.argv.length !== 3) {
      throw new Error('Usage: node qa/pr_candidate_gate.cjs <trusted-pr-snapshot.json>');
    }
    const result = evaluateCandidate(JSON.parse(fs.readFileSync(inputPath, 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    if (!result.candidate) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}

module.exports = { evaluateCandidate };
