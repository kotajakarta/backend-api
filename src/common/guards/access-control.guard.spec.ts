/**
 * Unit tests for AccessControlGuard.
 *
 * Test infra note: this repo has no test runner installed (no Jest/Vitest/etc. in
 * package.json, confirmed by inspecting devDependencies and node_modules). To avoid
 * pulling in a new framework/dependency to cover a single guard file, these tests use
 * Node's built-in test runner (`node:test`, available natively since the project runs
 * on Node 24) executed through `tsx`, which is already a devDependency used for `dev`.
 *
 * Run with:
 *   npx tsx --test src/common/guards/access-control.guard.spec.ts
 *
 * Rather than mocking the `jsonwebtoken` module, tokens are signed for real with the
 * same secret/issuer/audience the guard verifies against — this exercises the guard's
 * actual `jwt.verify` call path instead of bypassing it, while still keeping the test
 * hermetic (Reflector and PrismaService are hand-mocked, no DB/network access).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';

// The guard module reads process.env.JWT_SECRET at import time and throws if missing,
// so the env var must be set before the dynamic import below.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-for-access-control-guard-spec';

const JWT_SECRET = process.env.JWT_SECRET;
const JWT_ISSUER = 'edaimi-backend-api';
const JWT_AUDIENCE = 'edaimi-clients';

const { AccessControlGuard } = await import('./access-control.guard.js');

type ScopePayload = {
  id?: string;
  scope?: 'GLOBAL' | 'WILAYAH' | 'CABANG' | 'WALI';
  divisi?: string;
};

function signToken(payload: ScopePayload = {}): string {
  return jwt.sign({ id: 'user-1', ...payload }, JWT_SECRET as string, {
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: '1h',
  });
}

function makeReflector(requiredScope?: string, requiredDivisi?: string, allowCookieAuth?: boolean) {
  return {
    getAllAndOverride: (key: string) => {
      if (key === 'requireScope') return requiredScope;
      if (key === 'requireDivisi') return requiredDivisi;
      if (key === 'allowCookieAuth') return allowCookieAuth;
      return undefined;
    },
  } as any;
}

function makePrisma(userExists = true) {
  return {
    user: {
      findUnique: async () => (userExists ? { id: 'user-1' } : null),
    },
  } as any;
}

function makeContext(token: string): ExecutionContext {
  const req: any = { headers: { authorization: `Bearer ${token}` } };
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => function RouteHandler() {},
    getClass: () => class RouteController {},
  } as unknown as ExecutionContext;
}

function makeCookieContext(token: string): ExecutionContext {
  const req: any = { headers: { cookie: `other=1; token=${token}; another=2` } };
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => function RouteHandler() {},
    getClass: () => class RouteController {},
  } as unknown as ExecutionContext;
}

async function activate(
  requiredScope: string | undefined,
  requiredDivisi: string | undefined,
  payload: ScopePayload
) {
  const guard = new AccessControlGuard(makeReflector(requiredScope, requiredDivisi), makePrisma());
  const context = makeContext(signToken(payload));
  return guard.canActivate(context);
}

describe('AccessControlGuard — WALI default-deny hardening', () => {
  it('WALI token hitting a route with @RequireScope(\'WALI\') passes', async () => {
    const result = await activate('WALI', undefined, { scope: 'WALI' });
    assert.equal(result, true);
  });

  it('WALI token hitting a route with @RequireScope(\'GLOBAL\') is rejected with 403', async () => {
    await assert.rejects(
      () => activate('GLOBAL', undefined, { scope: 'WALI' }),
      (err: unknown) => err instanceof ForbiddenException
    );
  });

  it('WALI token hitting a route with NO @RequireScope at all is rejected with 403 (core regression fix)', async () => {
    await assert.rejects(
      () => activate(undefined, undefined, { scope: 'WALI' }),
      (err: unknown) =>
        err instanceof ForbiddenException &&
        (err as ForbiddenException).message === 'Akun wali santri tidak memiliki akses ke endpoint ini'
    );
  });

  it('GLOBAL token hitting a route with @RequireScope(\'WALI\') is rejected with 403 (staff cannot reach portal-only routes)', async () => {
    await assert.rejects(
      () => activate('WALI', undefined, { scope: 'GLOBAL' }),
      (err: unknown) =>
        err instanceof ForbiddenException &&
        (err as ForbiddenException).message === 'Endpoint khusus portal wali santri'
    );
  });
});

describe('AccessControlGuard — GLOBAL/WILAYAH behavior unchanged (regression guard for the restructure)', () => {
  it('GLOBAL token passes a route requiring GLOBAL', async () => {
    const result = await activate('GLOBAL', undefined, { scope: 'GLOBAL' });
    assert.equal(result, true);
  });

  it('WILAYAH token is rejected from a route requiring GLOBAL', async () => {
    await assert.rejects(
      () => activate('GLOBAL', undefined, { scope: 'WILAYAH' }),
      (err: unknown) =>
        err instanceof ForbiddenException && (err as ForbiddenException).message === 'Requires GLOBAL scope'
    );
  });

  it('WILAYAH token passes a route requiring WILAYAH', async () => {
    const result = await activate('WILAYAH', undefined, { scope: 'WILAYAH' });
    assert.equal(result, true);
  });

  it('GLOBAL token passes a route requiring WILAYAH (GLOBAL satisfies WILAYAH, unchanged hierarchy)', async () => {
    const result = await activate('WILAYAH', undefined, { scope: 'GLOBAL' });
    assert.equal(result, true);
  });

  it('CABANG token is rejected from a route requiring WILAYAH', async () => {
    await assert.rejects(
      () => activate('WILAYAH', undefined, { scope: 'CABANG' }),
      (err: unknown) =>
        err instanceof ForbiddenException && (err as ForbiddenException).message === 'Requires WILAYAH scope'
    );
  });

  it('GLOBAL/WILAYAH/CABANG staff tokens all still pass a route with NO @RequireScope at all (only WALI is newly blocked)', async () => {
    for (const scope of ['GLOBAL', 'WILAYAH', 'CABANG'] as const) {
      const result = await activate(undefined, undefined, { scope });
      assert.equal(result, true, `expected ${scope} to still pass an unguarded route`);
    }
  });
});

describe('AccessControlGuard — CABANG branch enforcement (no longer a no-op)', () => {
  it('CABANG token passes a route requiring CABANG', async () => {
    const result = await activate('CABANG', undefined, { scope: 'CABANG' });
    assert.equal(result, true);
  });

  it('WILAYAH token passes a route requiring CABANG (higher scope satisfies lower)', async () => {
    const result = await activate('CABANG', undefined, { scope: 'WILAYAH' });
    assert.equal(result, true);
  });

  it('GLOBAL token passes a route requiring CABANG', async () => {
    const result = await activate('CABANG', undefined, { scope: 'GLOBAL' });
    assert.equal(result, true);
  });

  it('AUDITOR token passes a route requiring CABANG (read-only staff satisfies CABANG-or-higher)', async () => {
    const result = await activate('CABANG', undefined, { scope: 'AUDITOR' as any });
    assert.equal(result, true);
  });

  it('WALI token is rejected from a route requiring CABANG (blocked by the separate WALI default-deny check)', async () => {
    await assert.rejects(
      () => activate('CABANG', undefined, { scope: 'WALI' }),
      (err: unknown) =>
        err instanceof ForbiddenException &&
        (err as ForbiddenException).message === 'Akun wali santri tidak memiliki akses ke endpoint ini'
    );
  });
});

describe('AccessControlGuard — divisi check is skipped for WALI tokens', () => {
  it('WALI token with mismatched divisi still passes a route requiring RequireScope(\'WALI\') + RequireDivisi(\'FORMAL\') (divisi check is skipped for WALI, isolated from the default-deny rule since requiredScope === \'WALI\' here)', async () => {
    const result = await activate('WALI', 'FORMAL', { scope: 'WALI', divisi: 'PESANTREN' });
    assert.equal(result, true);
  });

  it('WALI token with no divisi field at all still passes a route requiring RequireScope(\'WALI\') + RequireDivisi(\'FORMAL\')', async () => {
    const result = await activate('WALI', 'FORMAL', { scope: 'WALI' });
    assert.equal(result, true);
  });

  it(
    'non-WALI staff token with mismatched divisi is still rejected with the Divisi error (unchanged behavior for staff)',
    async () => {
      await assert.rejects(
        () => activate(undefined, 'FORMAL', { scope: 'GLOBAL', divisi: 'PESANTREN' }),
        (err: unknown) =>
          err instanceof ForbiddenException && (err as ForbiddenException).message === 'Insufficient Divisi access'
      );
    }
  );

  it(
    'WALI token hitting a hypothetical route with @RequireDivisi(\'FORMAL\') and NO @RequireScope is blocked by the ' +
      'default-deny rule, not by a divisi error — proving the divisi check itself was skipped (if it had NOT been ' +
      'skipped, payload.divisi undefined !== \'FORMAL\'/\'ALL\' would throw "Insufficient Divisi access" first; ' +
      'instead it throws the WALI default-deny message, so the divisi block executed no check at all for this token)',
    async () => {
      await assert.rejects(
        () => activate(undefined, 'FORMAL', { scope: 'WALI' }),
        (err: unknown) =>
          err instanceof ForbiddenException &&
          (err as ForbiddenException).message === 'Akun wali santri tidak memiliki akses ke endpoint ini'
      );
    }
  );
});

describe('AccessControlGuard — unrelated behavior sanity checks', () => {
  it('rejects requests with no Authorization header', async () => {
    const guard = new AccessControlGuard(makeReflector(undefined, undefined), makePrisma());
    const req: any = { headers: {} };
    const context = {
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => function RouteHandler() {},
      getClass: () => class RouteController {},
    } as unknown as ExecutionContext;

    await assert.rejects(() => guard.canActivate(context), (err: unknown) => err instanceof UnauthorizedException);
  });

  it('rejects a valid token whose user no longer exists in the database', async () => {
    const guard = new AccessControlGuard(makeReflector(undefined, undefined), makePrisma(false));
    const context = makeContext(signToken({ scope: 'GLOBAL' }));

    await assert.rejects(() => guard.canActivate(context), (err: unknown) => err instanceof UnauthorizedException);
  });
});

describe('AccessControlGuard — cookie-based token fallback (replaces query-string tokens)', () => {
  it('accepts a valid token from a `token=` cookie when there is no Authorization header', async () => {
    const guard = new AccessControlGuard(makeReflector(undefined, undefined, true), makePrisma());
    const context = makeCookieContext(signToken({ scope: 'GLOBAL' }));
    const result = await guard.canActivate(context);
    assert.equal(result, true);
  });

  it('rejects a valid token from a `token=` cookie when the route has no @AllowCookieAuth() (cookie auth is opt-in per route)', async () => {
    const guard = new AccessControlGuard(makeReflector(undefined, undefined), makePrisma());
    const context = makeCookieContext(signToken({ scope: 'GLOBAL' }));
    await assert.rejects(() => guard.canActivate(context), (err: unknown) => err instanceof UnauthorizedException);
  });

  it('prefers the Authorization header over a cookie when both are present', async () => {
    const guard = new AccessControlGuard(makeReflector(undefined, undefined, true), makePrisma());
    const req: any = {
      headers: {
        authorization: `Bearer ${signToken({ scope: 'GLOBAL' })}`,
        cookie: `token=not-a-real-token`,
      },
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => function RouteHandler() {},
      getClass: () => class RouteController {},
    } as unknown as ExecutionContext;
    const result = await guard.canActivate(context);
    assert.equal(result, true);
  });

  it('rejects when neither an Authorization header, a cookie, nor a query token is present (query-string tokens are no longer accepted)', async () => {
    const guard = new AccessControlGuard(makeReflector(undefined, undefined), makePrisma());
    const req: any = { headers: {}, query: { token: signToken({ scope: 'GLOBAL' }) } };
    const context = {
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => function RouteHandler() {},
      getClass: () => class RouteController {},
    } as unknown as ExecutionContext;
    await assert.rejects(() => guard.canActivate(context), (err: unknown) => err instanceof UnauthorizedException);
  });
});

describe('AccessControlGuard — session lookup stays small', () => {
  // staff and cabang rows carry base64 KTP/ijazah/building photos (~364 KB per
  // request in production when included whole), so the guard must select only
  // the columns it actually uses.
  function makeRecordingPrisma(row: any) {
    const calls: any[] = [];
    return {
      calls,
      prisma: {
        user: {
          findUnique: async (args: any) => {
            calls.push(args);
            return row;
          },
        },
      } as any,
    };
  }

  it('selects only the session columns, never whole staff/cabang/wilayah rows', async () => {
    const { prisma, calls } = makeRecordingPrisma({ id: 'user-1', scope: 'CABANG', divisi: 'ALL', staffId: null, cabangId: 'c1', wilayahId: 'w1', operatorName: 'Op', staff: null });
    const guard = new AccessControlGuard(makeReflector(), prisma);
    await guard.canActivate(makeContext(signToken({ scope: 'CABANG' })));

    assert.equal(calls.length, 1);
    const args = calls[0];
    assert.equal(args.include, undefined, 'must not include relations wholesale');
    assert.ok(args.select, 'must use select');
    assert.equal(args.select.cabang, undefined, 'cabang row (photos) is not needed');
    assert.equal(args.select.wilayah, undefined, 'wilayah row is not needed');
    assert.deepEqual(Object.keys(args.select.staff.select).sort(), ['cabangId', 'name', 'wilayahId']);
  });

  it('still derives cabang/wilayah/operator from the linked staff record', async () => {
    const { prisma } = makeRecordingPrisma({
      id: 'user-1', scope: 'GURU', divisi: 'FORMAL', staffId: 's1', cabangId: null, wilayahId: null, operatorName: null,
      staff: { cabangId: 'c9', wilayahId: 'w9', name: 'Ust. Ali' },
    });
    const guard = new AccessControlGuard(makeReflector(), prisma);
    const ctx = makeContext(signToken({ scope: 'CABANG' }));
    await guard.canActivate(ctx);
    const user = ctx.switchToHttp().getRequest().user;
    assert.equal(user.scope, 'GURU');
    assert.equal(user.cabangId, 'c9');
    assert.equal(user.wilayahId, 'w9');
    assert.equal(user.operatorName, 'Ust. Ali');
    assert.equal(user.staffId, 's1');
  });
});

describe('AccessControlGuard — kode error untuk frontend (i18n)', () => {
  const kode = (expected: string, params?: Record<string, unknown>) => (err: any) => {
    const r = err?.getResponse?.();
    assert.equal(r?.code, expected);
    if (params) assert.deepEqual(r?.params, params);
    return true;
  };
  function ctx(token: string | null, extra: Record<string, unknown> = {}): ExecutionContext {
    const req: any = { headers: token ? { authorization: `Bearer ${token}` } : {}, method: 'GET', url: '/x', originalUrl: '/x', ...extra };
    return {
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => function RouteHandler() {},
      getClass: () => class RouteController {},
    } as unknown as ExecutionContext;
  }
  const guard = (scope?: string, divisi?: string, userExists = true) =>
    new AccessControlGuard(makeReflector(scope, divisi), makePrisma(userExists));

  it('token tidak ada → AUTH_TOKEN_TIDAK_ADA', async () => {
    await assert.rejects(() => guard().canActivate(ctx(null)), kode('AUTH_TOKEN_TIDAK_ADA'));
  });
  it('token rusak → AUTH_TOKEN_TIDAK_VALID', async () => {
    await assert.rejects(() => guard().canActivate(ctx('bukan.token.jwt')), kode('AUTH_TOKEN_TIDAK_VALID'));
  });
  it('user sudah dihapus → AUTH_SESI_TIDAK_VALID', async () => {
    await assert.rejects(() => guard(undefined, undefined, false).canActivate(ctx(signToken({ scope: 'GLOBAL' }))), kode('AUTH_SESI_TIDAK_VALID'));
  });
  it('divisi tidak cocok → AUTH_DIVISI_DITOLAK', async () => {
    await assert.rejects(() => guard(undefined, 'FORMAL').canActivate(ctx(signToken({ scope: 'CABANG', divisi: 'PESANTREN' }))), kode('AUTH_DIVISI_DITOLAK'));
  });
  it('AUDITOR / PENGAWAS menulis → AUTH_READ_ONLY dengan akun', async () => {
    const t1 = jwt.sign({ id: 'user-1', scope: 'AUDITOR', divisi: 'ALL' }, JWT_SECRET as string, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE });
    await assert.rejects(() => guard().canActivate(ctx(t1, { method: 'POST' })), kode('AUTH_READ_ONLY', { akun: 'AUDITOR' }));
    const t2 = signToken({ scope: 'CABANG', divisi: 'PENGAWAS' });
    await assert.rejects(() => guard().canActivate(ctx(t2, { method: 'POST' })), kode('AUTH_READ_ONLY', { akun: 'PENGAWAS' }));
  });
  it('scope kurang → AUTH_SCOPE_DIBUTUHKAN dengan scope', async () => {
    await assert.rejects(() => guard('GLOBAL').canActivate(ctx(signToken({ scope: 'CABANG', divisi: 'ALL' }))), kode('AUTH_SCOPE_DIBUTUHKAN', { scope: 'GLOBAL' }));
  });
  it('GURU ke data keuangan → AUTH_GURU_KEUANGAN', async () => {
    const t = jwt.sign({ id: 'user-1', scope: 'GURU', divisi: 'ALL' }, JWT_SECRET as string, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE });
    await assert.rejects(() => guard().canActivate(ctx(t, { url: '/api/v1/syahriyah', originalUrl: '/api/v1/syahriyah' })), kode('AUTH_GURU_KEUANGAN'));
  });
  it('GURU ke pengumuman → AUTH_GURU_PENGUMUMAN', async () => {
    const t = jwt.sign({ id: 'user-1', scope: 'GURU', divisi: 'ALL' }, JWT_SECRET as string, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE });
    await assert.rejects(() => guard().canActivate(ctx(t, { url: '/api/v1/pengaturan/pengumuman', originalUrl: '/api/v1/pengaturan/pengumuman' })), kode('AUTH_GURU_PENGUMUMAN'));
  });
  it('WALI_KELAS tetap boleh GET pengumuman', async () => {
    const t = jwt.sign({ id: 'user-1', scope: 'WALI_KELAS', divisi: 'ALL' }, JWT_SECRET as string, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE });
    assert.equal(await guard().canActivate(ctx(t, { url: '/api/v1/pengaturan/pengumuman', originalUrl: '/api/v1/pengaturan/pengumuman' })), true);
  });
  it('WALI ke endpoint staf → AUTH_WALI_DITOLAK', async () => {
    await assert.rejects(() => guard().canActivate(ctx(signToken({ scope: 'WALI' }))), kode('AUTH_WALI_DITOLAK'));
  });
});
