import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  DEFAULT_MAINTENANCE_MESSAGE,
  DEFAULT_MAINTENANCE_TITLE,
  getCachedMaintenanceConfig,
  setCachedMaintenanceConfig,
  toMaintenancePublicState,
  type MaintenanceConfigRecord,
} from '../maintenance/maintenance-state.js';

const JWT_SECRET = process.env.JWT_SECRET;
const JWT_ISSUER = 'edaimi-backend-api';
const JWT_AUDIENCE = 'edaimi-clients';

const EXEMPT_PREFIXES = [
  '/health',
  '/api/v1/health',
  '/pengaturan/maintenance',
  '/api/v1/pengaturan/maintenance',
  '/auth/login',
  '/api/v1/auth/login',
  '/auth/signin',
  '/api/v1/auth/signin',
  '/auth/logout',
  '/api/v1/auth/logout',
  '/auth/me',
  '/api/v1/auth/me',
  '/auth/refresh',
  '/api/v1/auth/refresh',
];

@Injectable()
export class MaintenanceGuard implements CanActivate {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private isExemptUrl(rawUrl: string): boolean {
    const cleanPath = (rawUrl || '').split('?')[0].toLowerCase();
    return EXEMPT_PREFIXES.some(
      (prefix) => cleanPath === prefix || cleanPath.startsWith(`${prefix}/`),
    );
  }

  private async loadConfig(): Promise<MaintenanceConfigRecord> {
    const cached = getCachedMaintenanceConfig();
    if (cached) return cached;

    try {
      const row = await this.prisma.pengaturanMaintenance.findFirst();
      const record: MaintenanceConfigRecord = row
        ? {
            isActive: row.isActive,
            title: row.title,
            message: row.message,
            scheduledStartAt: row.scheduledStartAt,
            scheduledEndAt: row.scheduledEndAt,
            noticeMinutesBefore: row.noticeMinutesBefore,
            allowSuperadminBypass: row.allowSuperadminBypass,
            updatedAt: row.updatedAt,
          }
        : {
            isActive: false,
            title: DEFAULT_MAINTENANCE_TITLE,
            message: DEFAULT_MAINTENANCE_MESSAGE,
            scheduledStartAt: null,
            scheduledEndAt: null,
            noticeMinutesBefore: 30,
            allowSuperadminBypass: true,
          };
      setCachedMaintenanceConfig(record);
      return record;
    } catch {
      // Fail-open jika tabel belum tersedia saat bootstrap agar tidak mengunci sistem
      return {
        isActive: false,
        title: DEFAULT_MAINTENANCE_TITLE,
        message: DEFAULT_MAINTENANCE_MESSAGE,
        scheduledStartAt: null,
        scheduledEndAt: null,
        noticeMinutesBefore: 30,
        allowSuperadminBypass: true,
      };
    }
  }

  private async isSuperadminRequest(req: any): Promise<boolean> {
    if (req.user?.scope === 'GLOBAL' || req.user?.activeRole?.code === 'SUPERADMIN') {
      return true;
    }
    const authHeader: string | undefined = req.headers?.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ') || !JWT_SECRET) {
      return false;
    }
    const token = authHeader.slice(7).trim();
    if (!token) return false;
    try {
      const payload = jwt.verify(token, JWT_SECRET, {
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      }) as { id?: string; scope?: string };
      if (!payload?.id) return false;
      const user = await this.prisma.user.findUnique({
        where: { id: payload.id },
        select: { scope: true },
      });
      return user?.scope === 'GLOBAL';
    } catch {
      return false;
    }
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    if (!req) return true;

    // Izinkan route pengecualian (health, auth, dan endpoint maintenance sendiri)
    if (this.isExemptUrl(req.originalUrl || req.url || '')) {
      return true;
    }

    const config = await this.loadConfig();
    const state = toMaintenancePublicState(config);
    if (state.status !== 'ACTIVE') {
      return true;
    }

    if (config.allowSuperadminBypass && (await this.isSuperadminRequest(req))) {
      return true;
    }

    throw new ServiceUnavailableException({
      statusCode: 503,
      code: 'MAINTENANCE_MODE',
      title: state.title,
      message: state.message,
      scheduledStartAt: state.scheduledStartAt,
      scheduledEndAt: state.scheduledEndAt,
      serverTime: state.serverTime,
    });
  }
}
