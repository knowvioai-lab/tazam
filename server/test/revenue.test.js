import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitByWeights, bpsOf } from '../src/lib/finance.js';

test('PRD §17.3 example: $4.99, fees $0.29 → creator pool & user-centric split', () => {
  const N = 499 - 29; // 470¢ eligible net
  const pool = bpsOf(N, 7500); // 75% → 352.5¢ before rounding → 352¢
  const platform = N - pool;
  assert.equal(pool, 352);
  assert.equal(platform, 118);
  const parts = splitByWeights(pool, [{ key: 'A', weight: 4 * 3600 }, { key: 'B', weight: 3 * 3600 }, { key: 'C', weight: 2 * 3600 }, { key: 'D', weight: 3600 }]);
  const by = Object.fromEntries(parts.map((p) => [p.key, p.cents]));
  assert.deepEqual(by, { A: 141, B: 106, C: 70, D: 35 }); // exact 140.8/105.6/70.4/35.2, rounding diff allocated deterministically
  assert.equal(parts.reduce((s, p) => s + p.cents, 0), pool, 'no cent lost or created');
});

test('single creator receives the whole 75% pool (PRD §34)', () => {
  const parts = splitByWeights(352, [{ key: 'only', weight: 1234 }]);
  assert.equal(parts[0].cents, 352);
});

test('rounding is deterministic regardless of input order', () => {
  const a = splitByWeights(100, [{ key: 'x', weight: 1 }, { key: 'y', weight: 1 }, { key: 'z', weight: 1 }]);
  const b = splitByWeights(100, [{ key: 'z', weight: 1 }, { key: 'y', weight: 1 }, { key: 'x', weight: 1 }]);
  const m = (r) => Object.fromEntries(r.map((p) => [p.key, p.cents]));
  assert.deepEqual(m(a), m(b));
  assert.equal(a.reduce((s, p) => s + p.cents, 0), 100);
});

test('zero watch time → nothing allocated to creators (goes to reserve)', () => {
  const parts = splitByWeights(352, []);
  assert.equal(parts.length, 0);
});
