import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { describeTruncation, summarizeAudit, truncationStatus } from '../web/js/core/context.js';

const load = name => JSON.parse(fs.readFileSync(new URL(`../data/${name}.json`, import.meta.url)));

test('partial and failed truncations retain their actual count and status', () => {
  const compareTruncated = { files: 2, comparedTrips: 5, diffTrips: 3 };
  const v13 = {
    summary: { meanSavingsRate: 0.03 },
    certification: { compareTruncated, checkAllocation: { passed: 2, total: 2 } },
  };
  const audit = summarizeAudit({ v13 });
  assert.equal(audit.truncFiles, 2);
  assert.equal(audit.truncAllPassed, false);
  assert.equal(audit.primaryPolicy, 'adaptive');
  assert.equal(describeTruncation(compareTruncated), '3 趟有差异');
  assert.equal(truncationStatus({ ...compareTruncated, passed: true }).passed, false);
});

test('recorded V13 and legacy official logs aggregate using actual counts', () => {
  const v13 = load('v13-neural-or');
  const heuristics = load('heuristics');
  const sim = load('simulations');
  const audit = summarizeAudit({ sim, heuristics, v13 });
  assert.equal(audit.truncFiles, 36);
  assert.equal(audit.truncAllPassed, true);
  assert.equal(audit.primaryPolicy, 'neural_or_v13');
});
test('historical V13 exposes the fixed-policy gain without an estimated bound', () => {
  const v13 = load('v13-neural-or');
  assert.equal(v13.meta.resultScope, 'historical');
  assert.equal(v13.meta.resultEngineCommit, '77b44e7');
  const study = v13.ceilingStudy;
  assert.equal(study.scope, 'fixed_policy_oracle_replay');
  assert.ok(Math.abs(study.devW3OracleGapRate - (study.devW3OracleRate - study.devW3V13Rate)) < 1e-10);
  assert.equal((study.devW3OracleGapRate * 100).toFixed(4), '0.5652');
  assert.equal(study.v13CaptureRatioPct, undefined);
  assert.equal(study.evpiIrreducibleSharePct, undefined);
});
