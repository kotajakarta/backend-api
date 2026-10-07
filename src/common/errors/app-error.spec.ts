/** Run: npx tsx --test src/common/errors/app-error.spec.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException, BadRequestException } from '@nestjs/common';
import { appError } from './app-error.js';
import { ERROR_CODES } from './error-codes.js';

describe('appError', () => {
  it('membuat exception Nest standar dengan code & params di body', () => {
    const e = appError(ForbiddenException, 'AUTH_SCOPE_TIDAK_VALID', 'Akses ditolak: scope X', { scope: 'X' });
    assert.ok(e instanceof ForbiddenException);
    assert.equal(e.getStatus(), 403);
    assert.equal(e.message, 'Akses ditolak: scope X');
    assert.deepEqual(e.getResponse(), { message: 'Akses ditolak: scope X', code: 'AUTH_SCOPE_TIDAK_VALID', params: { scope: 'X' } });
  });

  it('params opsional', () => {
    const e = appError(BadRequestException, 'BAD_REQUEST', 'Salah');
    assert.deepEqual(e.getResponse(), { message: 'Salah', code: 'BAD_REQUEST' });
  });

  it('nilai ERROR_CODES sama dengan namanya', () => {
    for (const [k, v] of Object.entries(ERROR_CODES)) assert.equal(k, v);
  });
});
