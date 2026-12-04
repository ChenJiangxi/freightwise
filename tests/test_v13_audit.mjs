import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { describeGroupSavings, describeTruncation, summarizeAudit, truncationStatus } from '../web/js/core/context.js';

import { signedRate } from '../web/js/core/format.js';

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
test('V13 oracle comparison uses the difference between the two reported rates', () => {
  const v13 = load('v13-neural-or');
  const study = v13.ceilingStudy;
  assert.equal(study.scope, 'fixed_policy_oracle_replay');
  assert.ok(Math.abs(study.devW3OracleGapRate - (study.devW3OracleRate - study.devW3V13Rate)) < 1e-10);
  assert.equal(study.v13CaptureRatioPct, undefined);
  assert.equal(study.evpiIrreducibleSharePct, undefined);
  if (v13.meta.resultScope === 'replay') {
    assert.match(v13.meta.resultEngineCommit, /^[0-9a-f]{40}$/);
    assert.equal(study.engineCommit, v13.meta.resultEngineCommit);
    assert.equal(v13.holdoutOffline.engineCommit, v13.meta.resultEngineCommit);
    assert.equal(v13.holdoutOffline.tiers.length, 9);
    assert.equal(study.tiers.length, 9);
    assert.ok([...study.tiers, ...v13.holdoutOffline.tiers].every(row => row.official === true));
  }
});

test('snapshot savings, group counts and verification agree with all nine rows', () => {
  const v13 = load('v13-neural-or');
  assert.deepEqual(v13.runs.map(row => row.dt), [20, 40, 60, 80, 100, 120, 140, 160, 180]);
  const groups = v13.runs.flatMap(row => row.groups);
  const totalSavings = v13.runs.reduce((sum, row) => sum + row.savings, 0);
  const mean = v13.runs.reduce((sum, row) => sum + row.savingsRate, 0) / v13.runs.length;
  const trials = v13.runs.reduce((sum, row) => sum + row.verification.truncatedTrips, 0);
  assert.equal(v13.summary.totalSavings, totalSavings);
  assert.ok(Math.abs(mean - v13.summary.meanSavingsRate) < 1e-12);
  assert.equal(v13.summary.groupPositivity.total, groups.length);
  assert.equal(v13.summary.groupPositivity.positive, groups.filter(row => row.savings >= 0).length);
  assert.equal(v13.certification.compareTruncated.comparedTrips, trials);
  for (const row of v13.runs) {
    assert.equal(row.baselineCost - row.cost, row.savings);
    assert.equal(row.groups.reduce((sum, group) => sum + group.savings, 0), row.savings);
    assert.equal(row.verification.recheckedCost, row.cost);
    assert.equal(row.verification.recheckedTrips, row.trips);
    assert.equal(row.verification.truncatedDiffs, 0);
    if (v13.meta.resultScope === 'replay') assert.match(row.verification.allocationSha256, /^[0-9a-f]{64}$/);
  }
});

test('metrics state nonnegative groups without claiming every group is nonnegative', () => {
  assert.equal(describeGroupSavings({ groupPositivity: { positive: 169, total: 171 } }), '169/171 个分组档位非负');
  assert.equal(describeGroupSavings(null), '分组待核');
});

test('replay rates keep their sign and display missing studies without inventing zeros', () => {
  assert.equal(signedRate(0.003), '+0.300%');
  assert.equal(signedRate(-0.012345, 4), '−1.2345%');
  assert.equal(signedRate(0), '0.000%');
  assert.equal(signedRate(undefined), '待补');
});
