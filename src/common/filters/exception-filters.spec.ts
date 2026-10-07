/** Run: npx tsx --test src/common/filters/exception-filters.spec.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GlobalExceptionFilter } from './global-exception.filter.js';
import { PrismaClientExceptionFilter } from './prisma-client-exception.filter.js';
import { appError } from '../errors/app-error.js';

function host() {
  const out: { status?: number; body?: any } = {};
  const res = { status: (s: number) => ((out.status = s), { json: (b: any) => { out.body = b; } }) };
  const h: any = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ url: '/x', method: 'GET' }) }) };
  return { h, out };
}
const diam = <T>(fn: () => T) => { const o = console.error; console.error = () => {}; try { return fn(); } finally { console.error = o; } };

describe('GlobalExceptionFilter', () => {
  it('meneruskan code & params dari appError', () => {
    const { h, out } = host();
    diam(() => new GlobalExceptionFilter().catch(appError(ForbiddenException, 'AUTH_DIVISI_DITOLAK', 'Insufficient Divisi access'), h));
    assert.equal(out.status, 403);
    assert.equal(out.body.message, 'Insufficient Divisi access');
    assert.equal(out.body.code, 'AUTH_DIVISI_DITOLAK');
  });

  it('HttpException tanpa code diberi code dari status; message array validasi tetap', () => {
    const { h, out } = host();
    diam(() => new GlobalExceptionFilter().catch(new BadRequestException(['nama wajib', 'umur angka']), h));
    assert.equal(out.body.code, 'BAD_REQUEST');
    assert.deepEqual(out.body.message, ['nama wajib', 'umur angka']);
    const b = host();
    diam(() => new GlobalExceptionFilter().catch(new NotFoundException('x'), b.h));
    assert.equal(b.out.body.code, 'NOT_FOUND');
  });

  it('error non-HTTP → 500 SERVER_ERROR', () => {
    const { h, out } = host();
    diam(() => new GlobalExceptionFilter().catch(new Error('boom'), h));
    assert.equal(out.status, 500);
    assert.equal(out.body.code, 'SERVER_ERROR');
  });
});

describe('PrismaClientExceptionFilter', () => {
  const prismaErr = (code: string, meta?: any) =>
    new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: '7', meta });

  it('P2002 → DATA_DUPLIKAT dengan fields', () => {
    const { h, out } = host();
    diam(() => new PrismaClientExceptionFilter().catch(prismaErr('P2002', { target: ['nisn'] }), h));
    assert.equal(out.body.code, 'DATA_DUPLIKAT');
    assert.equal(out.body.params.fields, 'nisn');
  });

  it('P2025 → DATA_TIDAK_DITEMUKAN', () => {
    const { h, out } = host();
    diam(() => new PrismaClientExceptionFilter().catch(prismaErr('P2025'), h));
    assert.equal(out.body.code, 'DATA_TIDAK_DITEMUKAN');
  });

  it('P2002 tanpa target → DATA_DUPLIKAT_UMUM (tanpa placeholder kosong)', () => {
    const { h, out } = host();
    diam(() => new PrismaClientExceptionFilter().catch(prismaErr('P2002'), h));
    assert.equal(out.body.code, 'DATA_DUPLIKAT_UMUM');
    assert.equal(out.body.params, undefined);
  });

  it('error validasi Prisma tanpa field → DATA_TIDAK_VALID_UMUM', () => {
    const { h, out } = host();
    diam(() => new PrismaClientExceptionFilter().catch(prismaErr('P2000'), h));
    assert.equal(out.body.code, 'DATA_TIDAK_VALID_UMUM');
  });
});
