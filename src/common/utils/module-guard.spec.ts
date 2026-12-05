import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import {
  isCctvEnabled,
  assertCctvEnabled,
  assertModuleEnabled,
  clearCachedModuleSettings,
  getLjkActiveMode,
  isLjkBulkPdfEnabled,
  setCachedModuleSettings,
} from './module-guard.js';

describe('module-guard — isCctvEnabled & assertCctvEnabled', () => {
  const originalEnv = { ...process.env };

  const restoreEnv = () => {
    delete process.env.CCTV;
    delete (process.env as any).cctv;
    delete process.env.ENABLE_CCTV;
    delete process.env.CCTV_ENABLED;
  };

  it('defaults to true when no env var is set', () => {
    restoreEnv();
    assert.equal(isCctvEnabled(), true);
    assert.doesNotThrow(() => assertCctvEnabled());
  });

  it('returns true when CCTV="true" or CCTV="1"', () => {
    restoreEnv();
    process.env.CCTV = 'true';
    assert.equal(isCctvEnabled(), true);

    process.env.CCTV = '1';
    assert.equal(isCctvEnabled(), true);
  });

  it('returns false when CCTV="false", "0", "off", "no"', () => {
    restoreEnv();
    process.env.CCTV = 'false';
    assert.equal(isCctvEnabled(), false);
    assert.throws(() => assertCctvEnabled(), /Fitur CCTV sedang dinonaktifkan/);

    process.env.CCTV = '0';
    assert.equal(isCctvEnabled(), false);

    process.env.CCTV = 'off';
    assert.equal(isCctvEnabled(), false);

    process.env.CCTV = 'no';
    assert.equal(isCctvEnabled(), false);
  });

  it('supports lowercase cctv, ENABLE_CCTV, and CCTV_ENABLED aliases', () => {
    restoreEnv();
    (process.env as any).cctv = 'false';
    assert.equal(isCctvEnabled(), false);

    restoreEnv();
    process.env.ENABLE_CCTV = 'false';
    assert.equal(isCctvEnabled(), false);

    restoreEnv();
    process.env.CCTV_ENABLED = 'false';
    assert.equal(isCctvEnabled(), false);

    restoreEnv();
    process.env.CCTV = originalEnv.CCTV;
  });
});

describe('module-guard (DB-backed cache)', () => {
  afterEach(() => {
    clearCachedModuleSettings();
  });

  it('uses cached DB ljkActiveMode over local fallback file', () => {
    setCachedModuleSettings({ ljkActiveMode: 'UJIAN_ASLI', ljkBulkPdfEnabled: true });
    assert.equal(getLjkActiveMode(), 'UJIAN_ASLI');
    assert.equal(isLjkBulkPdfEnabled(), true);
  });

  it('defaults to TRY_OUT and bulk PDF disabled when cached settings omit keys', () => {
    setCachedModuleSettings({});
    assert.equal(getLjkActiveMode(), 'TRY_OUT');
    assert.equal(isLjkBulkPdfEnabled(), false);
  });

  it('enforces assertModuleEnabled from cached DB settings', () => {
    setCachedModuleSettings({ portalWalsanEnabled: false, raporMuadalahEnabled: true });
    assert.throws(() => assertModuleEnabled('portalWalsanEnabled'), ForbiddenException);
    assert.doesNotThrow(() => assertModuleEnabled('raporMuadalahEnabled'));
  });
});
