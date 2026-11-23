import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildKelasWhereClause,
  buildLjkWhereClause,
  computeLjkSummary,
  computeLjkAnalytics,
} from './ljk-query.helper.js';

describe('ljk-query.helper', () => {
  it('buildKelasWhereClause matches numeric grade across format variations', () => {
    const clause = buildKelasWhereClause('8') as { OR: Record<string, unknown>[] };
    assert.ok(Array.isArray(clause.OR));
    assert.ok(clause.OR.some((c) => JSON.stringify(c).includes('"Kelas 8"')));
    assert.ok(clause.OR.some((c) => JSON.stringify(c).includes('"8-"')));
    assert.ok(clause.OR.some((c) => JSON.stringify(c).includes('"tingkat":"8"')));
  });

  it('buildLjkWhereClause locks CABANG scope even if kodeCabang or cabangId param is passed', () => {
    const where = buildLjkWhereClause(
      { cabangId: 'other-cabang', kodeCabang: '999', tipeUjian: 'TRY_OUT' },
      { scope: 'CABANG', cabangId: 'my-cabang' },
    ) as { AND: Record<string, unknown>[] };

    assert.ok(Array.isArray(where.AND));
    assert.deepEqual(where.AND[0], { cabangId: 'my-cabang' });
    assert.ok(!where.AND.some((c) => c.cabangId === 'other-cabang'));
  });

  it('buildLjkWhereClause locks WILAYAH scope to user.wilayahId', () => {
    const where = buildLjkWhereClause(
      { wilayahId: 'other-wilayah', cabangId: 'cab-1' },
      { scope: 'WILAYAH', wilayahId: 'my-wilayah' },
    ) as { AND: Record<string, unknown>[] };

    assert.deepEqual(where.AND[0], { cabang: { wilayahId: 'my-wilayah' } });
    assert.ok(where.AND.some((c) => c.cabangId === 'cab-1'));
  });

  it('computeLjkSummary handles empty and null-skor rows safely', () => {
    const empty = computeLjkSummary([], []);
    assert.equal(empty.totalLjk, 0);
    assert.equal(empty.avgSkor, 0);
    assert.equal(empty.tuntasPct, 0);

    const summary = computeLjkSummary(
      [{ skor: 80 }, { skor: 70 }, { skor: null }, { skor: 100 }],
      ['Fiqih', 'Matematika'],
    );
    assert.equal(summary.totalLjk, 4);
    assert.equal(summary.avgSkor, 83.3);
    assert.equal(summary.maxSkor, 100);
    assert.equal(summary.minSkor, 70);
    assert.equal(summary.tuntasCount, 2);
    assert.equal(summary.tuntasPct, 66.7);
    assert.deepEqual(summary.availableMapels, ['Fiqih', 'Matematika']);
  });

  it('computeLjkAnalytics computes score distribution and per-question difficulty', () => {
    const rows = [
      { skor: 100, jawaban: { '1': 'A', '2': 'B' }, totalSoal: 2 },
      { skor: 50, jawaban: { '1': 'A', '2': 'C' }, totalSoal: 2 },
    ];
    const analytics = computeLjkAnalytics(rows, { '1': 'A', '2': 'B' }, {
      mapel: 'Matematika',
      kelas: '7',
      semester: 'Ganjil',
    });

    assert.equal(analytics.totalSiswa, 2);
    assert.equal(analytics.avgSkor, 75);
    assert.equal(analytics.kelulusanPct, 50);
    assert.equal(analytics.hasAnswerKey, true);
    assert.equal(analytics.perSoal.length, 2);
    assert.equal(analytics.perSoal[0].pctBenar, 100);
    assert.equal(analytics.perSoal[0].label, 'MUDAH');
    assert.equal(analytics.perSoal[1].pctBenar, 50);
    assert.equal(analytics.perSoal[1].label, 'AGAK_SULIT');
  });
});
