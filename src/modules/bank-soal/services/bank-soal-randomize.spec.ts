/**
 * Run with:
 *   cd backend-api && npx tsx --test src/modules/bank-soal/services/bank-soal-randomize.spec.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildQuestionUnits,
  selectAtomicQuestionIds,
  type RandomizableQuestion,
} from './bank-soal-randomize.util.js';

describe('BankSoal Atomic Unit Randomizer (Grup Wacana)', () => {
  it('menggabungkan soal dengan groupId yang sama menjadi 1 unit terurut', () => {
    const questions: RandomizableQuestion[] = [
      { id: 'q1', groupId: null, orderIndex: 0 },
      { id: 'q2', groupId: 'g1', groupOrderIndex: 2, orderIndex: 1 },
      { id: 'q3', groupId: 'g1', groupOrderIndex: 1, orderIndex: 2 },
      { id: 'q4', groupId: 'g1', groupOrderIndex: 3, orderIndex: 3 },
    ];

    const units = buildQuestionUnits(questions);
    assert.equal(units.length, 2);
    const groupUnit = units.find((u) => u.groupId === 'g1');
    assert.ok(groupUnit);
    assert.equal(groupUnit.size, 3);
    assert.deepEqual(
      groupUnit.items.map((q) => q.id),
      ['q3', 'q2', 'q4'],
    );
  });

  it('tidak pernah memisahkan soal dalam satu grup wacana saat mengacak 25 soal', () => {
    const questions: RandomizableQuestion[] = [];
    // 5 grup masing-masing 3 soal (15 soal)
    for (let g = 1; g <= 5; g++) {
      for (let i = 1; i <= 3; i++) {
        questions.push({
          id: `g${g}-q${i}`,
          groupId: `group-${g}`,
          groupOrderIndex: i,
          orderIndex: questions.length,
        });
      }
    }
    // 25 soal tunggal (total 40 soal)
    for (let s = 1; s <= 25; s++) {
      questions.push({
        id: `single-${s}`,
        groupId: null,
        orderIndex: questions.length,
      });
    }

    for (let trial = 0; trial < 30; trial++) {
      const selected = selectAtomicQuestionIds(questions, 25);
      assert.equal(selected.length, 25, `Trial ${trial} harus tepat 25 soal`);

      const selectedSet = new Set(selected);
      for (let g = 1; g <= 5; g++) {
        const members = [`g${g}-q1`, `g${g}-q2`, `g${g}-q3`];
        const includedCount = members.filter((id) => selectedSet.has(id)).length;
        assert.ok(
          includedCount === 0 || includedCount === 3,
          `Grup ${g} terpecah! Hanya ${includedCount}/3 soal yang terpilih`,
        );
      }
    }
  });

  it('mencapai tepat targetCount menggunakan subset-sum ketika greedy tersisa slot ganjil', () => {
    // 3 grup x 3 soal (9 soal) + 1 grup x 2 soal (2 soal) = 11 soal, target 5 soal -> harus ambil 1 grup(3) + 1 grup(2)
    const questions: RandomizableQuestion[] = [
      { id: 'a1', groupId: 'gA', groupOrderIndex: 1 },
      { id: 'a2', groupId: 'gA', groupOrderIndex: 2 },
      { id: 'a3', groupId: 'gA', groupOrderIndex: 3 },
      { id: 'b1', groupId: 'gB', groupOrderIndex: 1 },
      { id: 'b2', groupId: 'gB', groupOrderIndex: 2 },
      { id: 'b3', groupId: 'gB', groupOrderIndex: 3 },
      { id: 'c1', groupId: 'gC', groupOrderIndex: 1 },
      { id: 'c2', groupId: 'gC', groupOrderIndex: 2 },
    ];

    const selected = selectAtomicQuestionIds(questions, 5);
    assert.equal(selected.length, 5);
    const set = new Set(selected);
    assert.ok(set.has('c1') && set.has('c2'));
    const hasA = ['a1', 'a2', 'a3'].every((id) => set.has(id));
    const hasB = ['b1', 'b2', 'b3'].every((id) => set.has(id));
    assert.ok(hasA !== hasB, 'Harus memilih tepat satu grup ukuran 3 utuh');
  });

  it('jika secara matematis mustahil mencapai targetCount tanpa memecah grup, tetap tidak memecah grup', () => {
    // 3 grup x 3 soal = 9 soal, target 5 soal -> maksimal tanpa pecah grup = 3 soal
    const questions: RandomizableQuestion[] = [
      { id: 'a1', groupId: 'gA', groupOrderIndex: 1 },
      { id: 'a2', groupId: 'gA', groupOrderIndex: 2 },
      { id: 'a3', groupId: 'gA', groupOrderIndex: 3 },
      { id: 'b1', groupId: 'gB', groupOrderIndex: 1 },
      { id: 'b2', groupId: 'gB', groupOrderIndex: 2 },
      { id: 'b3', groupId: 'gB', groupOrderIndex: 3 },
    ];

    const selected = selectAtomicQuestionIds(questions, 5);
    assert.equal(selected.length, 3);
  });
});
