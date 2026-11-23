export interface RandomizableQuestion {
  id: string;
  groupId?: string | null;
  groupOrderIndex?: number | null;
  orderIndex?: number | null;
}

export interface QuestionUnit<T extends RandomizableQuestion> {
  key: string;
  groupId: string | null;
  items: T[];
  size: number;
}

/**
 * Mengelompokkan butir soal menjadi unit atomik:
 * - Soal tanpa groupId -> unit berukuran 1.
 * - Soal dengan groupId yang sama -> 1 unit berisi seluruh anggota grup (terurut).
 */
export function buildQuestionUnits<T extends RandomizableQuestion>(
  questions: T[],
): QuestionUnit<T>[] {
  const units: QuestionUnit<T>[] = [];
  const groupBuckets = new Map<string, T[]>();

  for (const q of questions) {
    if (q.groupId) {
      const existing = groupBuckets.get(q.groupId);
      if (existing) {
        existing.push(q);
      } else {
        groupBuckets.set(q.groupId, [q]);
      }
    } else {
      units.push({
        key: `single:${q.id}`,
        groupId: null,
        items: [q],
        size: 1,
      });
    }
  }

  for (const [groupId, items] of groupBuckets.entries()) {
    const sorted = [...items].sort(
      (a, b) =>
        (a.groupOrderIndex ?? a.orderIndex ?? 0) -
        (b.groupOrderIndex ?? b.orderIndex ?? 0),
    );
    units.push({
      key: `group:${groupId}`,
      groupId,
      items: sorted,
      size: sorted.length,
    });
  }

  return units;
}

function shuffleWithRng<T>(items: T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Memilih tepat `min(targetCount, questions.length)` soal (atau jumlah terdekat <= targetCount
 * jika secara matematis tidak mungkin tanpa memecah grup) secara acak TANPA pernah memisahkan
 * soal-soal yang berada dalam satu grup wacana (`groupId`).
 */
export function selectAtomicQuestionIds<T extends RandomizableQuestion>(
  questions: T[],
  targetCount: number,
  rng: () => number = Math.random,
): string[] {
  if (questions.length === 0 || targetCount <= 0) return [];

  const effectiveTarget = Math.min(targetCount, questions.length);
  const units = buildQuestionUnits(questions);
  const shuffled = shuffleWithRng(units, rng);

  // 1. Greedy pass pada urutan acak (cepat & menjaga keacakan alami)
  const greedyPicked: QuestionUnit<T>[] = [];
  let greedySum = 0;
  for (const unit of shuffled) {
    if (greedySum + unit.size <= effectiveTarget) {
      greedyPicked.push(unit);
      greedySum += unit.size;
      if (greedySum === effectiveTarget) {
        return greedyPicked.flatMap((u) => u.items.map((item) => item.id));
      }
    }
  }

  // 2. Fallback exact DP subset-sum pada urutan acak untuk mencapai tepat effectiveTarget
  // dp[s] menyimpan daftar indeks unit di `shuffled` yang jumlah ukurannya = s
  const dp: Array<number[] | null> = new Array(effectiveTarget + 1).fill(null);
  dp[0] = [];

  for (let idx = 0; idx < shuffled.length; idx++) {
    const size = shuffled[idx].size;
    if (size > effectiveTarget) continue;
    for (let s = effectiveTarget; s >= size; s--) {
      if (dp[s] === null && dp[s - size] !== null) {
        dp[s] = [...dp[s - size]!, idx];
      }
    }
    if (dp[effectiveTarget] !== null) break;
  }

  // Cari jumlah terbesar <= effectiveTarget yang bisa dicapai tanpa memecah grup
  for (let s = effectiveTarget; s >= 0; s--) {
    if (dp[s] !== null) {
      return dp[s]!.flatMap((idx) => shuffled[idx].items.map((item) => item.id));
    }
  }

  return [];
}
