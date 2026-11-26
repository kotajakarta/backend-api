import { Injectable, CanActivate, ExecutionContext, ForbiddenException, UnauthorizedException, Inject } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import jwt from 'jsonwebtoken';
import { PrismaService } from '../prisma/prisma.service.js';
import { extractTokenFromCookieHeader } from '../utils/cookie-token.js';
import { assertModuleEnabled } from '../utils/module-guard.js';
import { appError } from '../errors/app-error.js';

/**
 * Enterprise Access Control Guard.
 * - Validates JWT token with issuer/audience verification.
 * - Checks user existence in database (session validity).
 * - Enforces role-based access control (Scope + Divisi).
 * - No fallback secret — fails safely if JWT_SECRET is missing.
 */
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('FATAL: JWT_SECRET environment variable is not set. Refusing to start.');
}

const JWT_ISSUER = 'edaimi-backend-api';
const JWT_AUDIENCE = 'edaimi-clients';

@Injectable()
export class AccessControlGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private reflector: Reflector,
    @Inject(PrismaService) private readonly prisma: PrismaService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    let token: string | null = null;
    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    } else {
      const allowCookieAuth = this.reflector.getAllAndOverride<boolean>('allowCookieAuth', [
        context.getHandler(),
        context.getClass(),
      ]);
      if (allowCookieAuth) {
        if (req.headers.cookie) {
          token = extractTokenFromCookieHeader(req.headers.cookie);
        }
        if (!token && req.query) {
          const qToken = req.query.token || req.query.t;
          if (typeof qToken === 'string' && qToken.trim() !== '') {
            token = qToken.trim();
          }
        }
      }
    }

    if (!token) {
      throw appError(UnauthorizedException, 'AUTH_TOKEN_TIDAK_ADA', 'No token provided');
    }

    try {
      const payload = jwt.verify(token, JWT_SECRET as string, {
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      }) as any;
      
      // Runs on every authenticated request: select only what is used below.
      // staff/cabang rows hold base64 KTP/ijazah/building photos, so including
      // them whole pulled ~364 KB from Postgres per request.
      const user = await this.prisma.user.findUnique({
        where: { id: payload.id },
        select: {
          id: true,
          username: true,
          scope: true,
          divisi: true,
          staffId: true,
          cabangId: true,
          wilayahId: true,
          operatorName: true,
          staff: { select: { cabangId: true, wilayahId: true, name: true } }
        }
      });
      if (!user) {
        throw appError(UnauthorizedException, 'AUTH_SESI_TIDAK_VALID', 'Session invalid');
      }

      const hasEnterpriseAssignment = Boolean(payload.activeAssignmentId);
      req.user = {
        ...payload,
        username: user.username || payload.username || null,
        scope: hasEnterpriseAssignment ? (payload.scope || user.scope) : (user.scope || payload.scope),
        divisi: hasEnterpriseAssignment ? (payload.divisi || user.divisi) : (user.divisi || payload.divisi),
        staffId: user.staffId || payload.staffId || null,
        cabangId: hasEnterpriseAssignment
          ? (payload.cabangId ?? null)
          : (user.cabangId || user.staff?.cabangId || payload.cabangId || null),
        wilayahId: hasEnterpriseAssignment
          ? (payload.wilayahId ?? null)
          : (user.wilayahId || user.staff?.wilayahId || payload.wilayahId || null),
        operatorName: user.operatorName || user.staff?.name || payload.operatorName || null,
      };

      const VALID_SCOPES = ['GLOBAL', 'WILAYAH', 'CABANG', 'WALI_KELAS', 'GURU', 'WALI', 'AUDITOR'];
      if (!VALID_SCOPES.includes(req.user.scope)) {
        throw appError(ForbiddenException, 'AUTH_SCOPE_TIDAK_VALID', `Akses ditolak: Scope pengguna (${req.user.scope}) tidak valid atau tidak dikenali oleh sistem.`, { scope: req.user.scope });
      }

      const requiredDivisi = this.reflector.getAllAndOverride<string>('requireDivisi', [
        context.getHandler(),
        context.getClass(),
      ]);
      const requiredScope = this.reflector.getAllAndOverride<string>('requireScope', [
        context.getHandler(),
        context.getClass(),
      ]);
      const requiredPermission = this.reflector.getAllAndOverride<{ module: string | string[]; action: string }>('requirePermission', [
        context.getHandler(),
        context.getClass(),
      ]);

      // Extract HTTP method early (used by both divisi check and read-only enforcement)
      const httpMethod = req.method?.toUpperCase();

      if (requiredPermission) {
        // Enforce ProgramScopePermission matrix when permissions map is present in user session payload
        if (req.user.permissions !== undefined) {
          const modules = Array.isArray(requiredPermission.module)
            ? requiredPermission.module
            : [requiredPermission.module];
          const isSuperAdmin =
            req.user.activeRole?.code === 'SUPERADMIN' &&
            modules.includes('PENGATURAN_USERS');
          if (!isSuperAdmin) {
            const actionKey = 'can' + requiredPermission.action.charAt(0).toUpperCase() + requiredPermission.action.slice(1);
            const hasAnyPermission = modules.some((mod) => Boolean(req.user.permissions[mod]?.[actionKey]));
            if (!hasAnyPermission) {
              const moduleLabel = modules.join(' / ');
              throw appError(
                ForbiddenException,
                'AUTH_PERMISSION_DITOLAK',
                `Akses ditolak: Anda tidak memiliki izin [${requiredPermission.action}] pada modul ${moduleLabel}.`,
                { module: moduleLabel, action: requiredPermission.action },
              );
            }
          }
        }
      }

      if (requiredDivisi && payload.scope !== 'WALI') {
        // PENGAWAS can bypass @RequireDivisi for read-only (GET) requests
        const isPengawasRead = payload.divisi === 'PENGAWAS' && httpMethod === 'GET';
        if (payload.divisi !== requiredDivisi && payload.divisi !== 'ALL' && !isPengawasRead) {
          throw appError(ForbiddenException, 'AUTH_DIVISI_DITOLAK', 'Insufficient Divisi access');
        }
      }

      // AUDITOR & PENGAWAS enforcement: strictly read-only for write operations (POST, PUT, PATCH, DELETE)
      const isReadOnlyAccount = payload.scope === 'AUDITOR' || payload.divisi === 'PENGAWAS';
      if (isReadOnlyAccount && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(httpMethod)) {
        if (!req.url.includes('/auth/logout')) {
          const label = payload.divisi === 'PENGAWAS' ? 'Akun Pengawas' : 'Role AUDITOR';
          throw appError(ForbiddenException, 'AUTH_READ_ONLY', `${label} bersifat Read-Only. Anda tidak diizinkan membuat, mengubah, atau menghapus data.`, { akun: payload.divisi === 'PENGAWAS' ? 'PENGAWAS' : 'AUDITOR' });
        }
      }

      // WALI tokens may only ever reach routes explicitly opted into WALI via @RequireScope('WALI').
      if (payload.scope === 'WALI') {
        if (requiredScope !== 'WALI') {
          throw appError(ForbiddenException, 'AUTH_WALI_DITOLAK', 'Akun wali santri tidak memiliki akses ke endpoint ini');
        }
        assertModuleEnabled('portalWalsanEnabled', 'Modul Portal Wali Santri sedang dinonaktifkan oleh Administrator Pusat.');
      }

      // Protection for GURU & WALI_KELAS from sensitive financial, mutation, and admin settings routes
      if (payload.scope === 'GURU' || payload.scope === 'WALI_KELAS') {
        const url = req.originalUrl || req.url || '';
        // Block mutasi / tarik data siswa
        if (url.includes('/permintaan-tarik') || url.includes('/tarik-massal')) {
          throw appError(ForbiddenException, 'AUTH_GURU_MUTASI', 'Akses ditolak: Akun Guru/Wali Kelas tidak memiliki izin permohonan mutasi/tarik data santri');
        }
        // Block data keuangan syahriyah & pembayaran
        if (url.includes('/syahriyah') || url.includes('/pembayaran')) {
          throw appError(ForbiddenException, 'AUTH_GURU_KEUANGAN', 'Akses ditolak: Data keuangan dan syahriyah dilindungi dan tidak dapat diakses oleh akun Guru/Wali Kelas');
        }
        // Pengumuman tidak tersedia untuk akun GURU (tidak ada menu & notifikasi pengumuman bagi guru).
        // WALI_KELAS tetap boleh membaca pengumuman.
        if (payload.scope === 'GURU' && url.includes('/pengaturan/pengumuman')) {
          throw appError(ForbiddenException, 'AUTH_GURU_PENGUMUMAN', 'Akses ditolak: Pengumuman tidak tersedia untuk akun Guru');
        }
        // Block pengaturan master sistem & sync (kecuali GET pengumuman, akademik, & modules publik)
        const isAllowedPengaturanRead = httpMethod === 'GET' && (
          url.includes('/pengaturan/pengumuman') || 
          url.includes('/pengaturan/akademik') || 
          url.includes('/pengaturan/modules')
        );
        if (!isAllowedPengaturanRead && (url.includes('/pengaturan') || url.includes('/sync') || url.includes('/admin/users'))) {
          throw appError(ForbiddenException, 'AUTH_GURU_PENGATURAN', 'Akses ditolak: Akun Guru/Wali Kelas tidak memiliki izin ke menu konfigurasi sistem');
        }
        // Block mutasi staff kepegawaian (POST/PUT/DELETE /staff)
        if (url.includes('/staff') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(httpMethod)) {
          throw appError(ForbiddenException, 'AUTH_GURU_STAFF', 'Akses ditolak: Pengelolaan data staf hanya dapat dilakukan oleh Admin/Operator Cabang');
        }
      }

      if (requiredScope) {
        // PENGAWAS inherits same scope access as AUDITOR for read operations
        const effectiveScope = payload.divisi === 'PENGAWAS' ? 'AUDITOR' : payload.scope;
        if (requiredScope === 'WALI') {
          if (payload.scope !== 'WALI') throw appError(ForbiddenException, 'AUTH_KHUSUS_WALI', 'Endpoint khusus portal wali santri');
        } else if (requiredScope === 'GLOBAL') {
          if (effectiveScope !== 'GLOBAL' && effectiveScope !== 'AUDITOR') throw appError(ForbiddenException, 'AUTH_SCOPE_DIBUTUHKAN', 'Requires GLOBAL scope', { scope: 'GLOBAL' });
        } else if (requiredScope === 'WILAYAH') {
          if (effectiveScope !== 'GLOBAL' && effectiveScope !== 'WILAYAH' && effectiveScope !== 'AUDITOR') throw appError(ForbiddenException, 'AUTH_SCOPE_DIBUTUHKAN', 'Requires WILAYAH scope', { scope: 'WILAYAH' });
        } else if (requiredScope === 'CABANG') {
          if (!['GLOBAL', 'WILAYAH', 'CABANG', 'AUDITOR'].includes(effectiveScope)) throw appError(ForbiddenException, 'AUTH_SCOPE_DIBUTUHKAN', 'Requires CABANG scope', { scope: 'CABANG' });
        } else if (requiredScope === 'WALI_KELAS') {
          if (!['GLOBAL', 'WILAYAH', 'CABANG', 'WALI_KELAS', 'AUDITOR'].includes(effectiveScope)) throw appError(ForbiddenException, 'AUTH_SCOPE_DIBUTUHKAN', 'Requires WALI_KELAS scope', { scope: 'WALI_KELAS' });
        } else if (requiredScope === 'GURU') {
          if (!['GLOBAL', 'WILAYAH', 'CABANG', 'WALI_KELAS', 'GURU', 'AUDITOR'].includes(effectiveScope)) throw appError(ForbiddenException, 'AUTH_SCOPE_DIBUTUHKAN', 'Requires GURU scope', { scope: 'GURU' });
        }
      }

      return true;
    } catch (error: any) {
      // Log the error internally with request ID for tracing
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'AUTH_ERROR',
        requestId: req.requestId || 'N/A',
        ip: req.ip || req.socket?.remoteAddress || 'unknown',
        error: error.message || 'Unknown auth error',
      }));

      if (error instanceof ForbiddenException || error instanceof UnauthorizedException) throw error;
      throw appError(UnauthorizedException, 'AUTH_TOKEN_TIDAK_VALID', 'Invalid or expired token');
    }
  }
}
