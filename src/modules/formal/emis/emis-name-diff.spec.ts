import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EmisService } from './emis.service.js';

describe('EmisService - Name Punctuation & Space Difference Detection', () => {
  const service = new EmisService({} as any, {} as any);

  it('detects difference when apostrophe is present in one name but not the other (alphabet identical)', () => {
    const diff = service.checkNamePunctuationDiff("MUHAMMAD SYAFI'I", 'MUHAMMAD SYAFII');
    assert.equal(diff.hasDiff, true);
    assert.equal(diff.cleanMatches, true);
  });

  it('detects difference when hyphen is present in one name vs space in the other', () => {
    const diff = service.checkNamePunctuationDiff('NUR-AINI', 'NUR AINI');
    assert.equal(diff.hasDiff, true);
    assert.equal(diff.cleanMatches, true);
  });

  it('detects difference when one name has double space vs single space', () => {
    const diff = service.checkNamePunctuationDiff('AHMAD  FAUZI', 'AHMAD FAUZI');
    assert.equal(diff.hasDiff, true);
    assert.equal(diff.cleanMatches, true);
  });

  it('detects difference when dot / abbreviation punctuation differs', () => {
    const diff = service.checkNamePunctuationDiff('M. ALIF FIRDAUS', 'M ALIF FIRDAUS');
    assert.equal(diff.hasDiff, true);
    assert.equal(diff.cleanMatches, true);
  });

  it('returns false when names are completely identical', () => {
    const diff = service.checkNamePunctuationDiff('AHMAD FAUZI', 'AHMAD FAUZI');
    assert.equal(diff.hasDiff, false);
  });

  it('returns false when names are identical ignoring case (pure casing is not considered punctuation diff)', () => {
    const diff = service.checkNamePunctuationDiff('Ahmad Fauzi', 'AHMAD FAUZI');
    assert.equal(diff.hasDiff, false);
  });

  it('returns false when alphabet is completely different (e.g. matched via NIK/NISN)', () => {
    const diff = service.checkNamePunctuationDiff('AHMAD', 'ZULFIKAR');
    assert.equal(diff.hasDiff, false);
    assert.equal(diff.cleanMatches, false);
  });

  it('returns false when target name is empty or null', () => {
    assert.equal(service.checkNamePunctuationDiff('AHMAD', null).hasDiff, false);
    assert.equal(service.checkNamePunctuationDiff('AHMAD', undefined).hasDiff, false);
    assert.equal(service.checkNamePunctuationDiff('', 'AHMAD').hasDiff, false);
  });
});
