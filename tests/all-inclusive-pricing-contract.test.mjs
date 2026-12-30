import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sql = readFileSync(new URL('../schema-v68-all-inclusive-pricing-contract.sql', import.meta.url), 'utf8');
const seeded = [...sql.matchAll(/\('(domestic|international)','(IN|GLOBAL)','(painting_unframed|painting_framed|photography)','(small|medium|large)',(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),([\d.]+)\)/g)]
  .map(([, market, destination, kind, tier, side, weight, safety, packing, courier, exportHandling, gateway]) => ({
    market, destination, kind, tier, side: Number(side), weight: Number(weight), safety: Number(safety),
    packing: Number(packing), courier: Number(courier), exportHandling: Number(exportHandling), gateway: Number(gateway),
  }));

test('every market and artwork kind has increasing, conservative default size tiers', () => {
  assert.equal(seeded.length, 18);
  for (const market of ['domestic', 'international']) for (const kind of ['painting_unframed', 'painting_framed', 'photography']) {
    const tiers = seeded.filter((row) => row.market === market && row.kind === kind);
    assert.deepEqual(tiers.map((row) => row.tier), ['small', 'medium', 'large']);
    assert.ok(tiers.every((row, index) => index === 0 ||
      (row.side > tiers[index - 1].side && row.weight > tiers[index - 1].weight && row.courier >= tiers[index - 1].courier)));
    assert.ok(tiers.every((row) => row.safety >= 20 && row.gateway === 2.36));
  }
  assert.ok(seeded.filter((row) => row.kind === 'photography').every((row) => row.packing === 0));
  assert.ok(seeded.filter((row) => row.market === 'domestic').every((row) => row.destination === 'IN' && row.exportHandling === 0));
});

test('new tables preserve payout rules and require an explicit quote beyond a slab', () => {
  assert.match(sql, /require_quote_if_exceeded boolean not null default true check \(require_quote_if_exceeded\)/);
  assert.match(sql, /artist_payout_rupees numeric\(12,2\) not null/);
  assert.match(sql, /final_mrp_rupees = artwork_base_rupees \+ artist_packing_payable_rupees/);
  assert.doesNotMatch(sql, /alter table public\.(?:paintings|orders|artist_payouts)\b/i);
  assert.doesNotMatch(sql, /grant\s+(?:update|delete)\s+on public\.artwork_inclusive_price_records/i);
});
