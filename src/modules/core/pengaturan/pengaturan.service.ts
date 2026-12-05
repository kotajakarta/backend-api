import { Injectable, Inject, BadRequestException, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { MinioService } from '../../../common/minio/minio.service.js';
import { isCctvEnabled, setCachedModuleSettings } from '../../../common/utils/module-guard.js';
import {
  DEFAULT_MAINTENANCE_MESSAGE,
  DEFAULT_MAINTENANCE_TITLE,
  invalidateMaintenanceCache,
  setCachedMaintenanceConfig,
  toMaintenancePublicState,
  type MaintenancePublicState,
} from '../../../common/maintenance/maintenance-state.js';
import * as fs from 'fs';
import * as path from 'path';
import bcrypt from 'bcrypt';

@Injectable()
export class PengaturanService implements OnModuleInit {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MinioService) private readonly minioService: MinioService
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.getModuleSettings();
    } catch (err) {
      console.warn('Gagal melakukan inisialisasi cache pengaturan modul dari database:', err);
    }
  }

  // --- PENGATURAN MAINTENANCE ---

  private async ensureMaintenanceRow() {
    let row = await this.prisma.pengaturanMaintenance.findFirst();
    if (!row) {
      row = await this.prisma.pengaturanMaintenance.create({
        data: {
          isActive: false,
          title: DEFAULT_MAINTENANCE_TITLE,
          message: DEFAULT_MAINTENANCE_MESSAGE,
          noticeMinutesBefore: 30,
          allowSuperadminBypass: true,
        },
      });
    }
    return row;
  }

  async getMaintenanceSettings(): Promise<MaintenancePublicState> {
    const row = await this.ensureMaintenanceRow();
    setCachedMaintenanceConfig({
      isActive: row.isActive,
      title: row.title,
      message: row.message,
      scheduledStartAt: row.scheduledStartAt,
      scheduledEndAt: row.scheduledEndAt,
      noticeMinutesBefore: row.noticeMinutesBefore,
      allowSuperadminBypass: row.allowSuperadminBypass,
      updatedAt: row.updatedAt,
    });
    return toMaintenancePublicState(row);
  }

  async updateMaintenanceSettings(
    data: {
      isActive?: boolean;
      title?: string;
      message?: string;
      scheduledStartAt?: string | null;
      scheduledEndAt?: string | null;
      noticeMinutesBefore?: number;
      allowSuperadminBypass?: boolean;
    },
    user?: { username?: string; operatorName?: string },
  ): Promise<MaintenancePublicState> {
    const current = await this.ensureMaintenanceRow();

    const parseOptionalDate = (val?: string | null): Date | null | undefined => {
      if (val === undefined) return undefined;
      if (val === null || val === '') return null;
      const d = new Date(val);
      if (Number.isNaN(d.getTime())) {
        throw new BadRequestException('Format tanggal/waktu jadwal maintenance tidak valid.');
      }
      return d;
    };

    const nextStart = parseOptionalDate(data.scheduledStartAt);
    const nextEnd = parseOptionalDate(data.scheduledEndAt);
    const finalStart = nextStart !== undefined ? nextStart : current.scheduledStartAt;
    const finalEnd = nextEnd !== undefined ? nextEnd : current.scheduledEndAt;
    if (finalStart && finalEnd && finalEnd <= finalStart) {
      throw new BadRequestException('Estimasi waktu selesai harus lebih lambat dari jadwal mulai.');
    }

    const parsedNotice =
      data.noticeMinutesBefore !== undefined
        ? Math.max(0, Math.min(1440, Math.floor(Number(data.noticeMinutesBefore) || 0)))
        : undefined;

    const updated = await this.prisma.pengaturanMaintenance.update({
      where: { id: current.id },
      data: {
        ...(data.isActive !== undefined ? { isActive: Boolean(data.isActive) } : {}),
        ...(data.title !== undefined ? { title: data.title.trim() || DEFAULT_MAINTENANCE_TITLE } : {}),
        ...(data.message !== undefined ? { message: data.message.trim() || DEFAULT_MAINTENANCE_MESSAGE } : {}),
        ...(nextStart !== undefined ? { scheduledStartAt: nextStart } : {}),
        ...(nextEnd !== undefined ? { scheduledEndAt: nextEnd } : {}),
        ...(parsedNotice !== undefined ? { noticeMinutesBefore: parsedNotice } : {}),
        ...(data.allowSuperadminBypass !== undefined
          ? { allowSuperadminBypass: Boolean(data.allowSuperadminBypass) }
          : {}),
        updatedBy: user?.operatorName || user?.username || current.updatedBy,
      },
    });

    invalidateMaintenanceCache();
    setCachedMaintenanceConfig({
      isActive: updated.isActive,
      title: updated.title,
      message: updated.message,
      scheduledStartAt: updated.scheduledStartAt,
      scheduledEndAt: updated.scheduledEndAt,
      noticeMinutesBefore: updated.noticeMinutesBefore,
      allowSuperadminBypass: updated.allowSuperadminBypass,
      updatedAt: updated.updatedAt,
    });

    return toMaintenancePublicState(updated);
  }

  // --- PENGATURAN AKADEMIK ---

  async getPengaturanAkademik() {
    let setting = await this.prisma.pengaturanAkademik.findFirst();
    if (!setting) {
      setting = await this.prisma.pengaturanAkademik.create({
        data: {
          semesterAktif: 'Ganjil',
          tahunAjaran: '2026/2027',
          kodeDaftarUlang: ''
        }
      });
    }
    return setting;
  }

  async updatePengaturanAkademik(data: { semesterAktif: string, tahunAjaran: string, kodeDaftarUlang?: string }) {
    const setting = await this.getPengaturanAkademik();
    return this.prisma.pengaturanAkademik.update({
      where: { id: setting.id },
      data
    });
  }

  // --- PENGUMUMAN ---

  async getPengumuman() {
    return this.prisma.pengumuman.findMany({
      orderBy: { createdAt: 'desc' }
    });
  }

  async createPengumuman(data: { title: string, content: string, links?: any[], isActive?: boolean, showPopup?: boolean }) {
    return this.prisma.pengumuman.create({
      data: {
        title: data.title,
        content: data.content,
        links: data.links || [],
        isActive: data.isActive ?? true,
        showPopup: data.showPopup ?? false,
      }
    });
  }

  async updatePengumuman(id: string, data: { title?: string, content?: string, links?: any[], isActive?: boolean, showPopup?: boolean }) {
    return this.prisma.pengumuman.update({
      where: { id },
      data
    });
  }

  async deletePengumuman(id: string) {
    return this.prisma.pengumuman.delete({
      where: { id }
    });
  }

  // --- KALENDER PENDIDIKAN ---

  async getKalender() {
    return this.prisma.kalenderAkademik.findMany({
      orderBy: { createdAt: 'desc' }
    });
  }

  async uploadKalender(file: any, title: string) {
    if (!file || !file.buffer) {
      throw new BadRequestException('File is required');
    }

    const ext = path.extname(file.originalname).toLowerCase() || '.pdf';
    const filename = `kalender_${Date.now()}${ext}`;
    const objectKey = `kalender/${filename}`;

    await this.minioService.uploadBuffer(objectKey, file.buffer, file.mimetype);

    return this.prisma.kalenderAkademik.create({
      data: {
        title: title || 'Kalender Pendidikan',
        fileUrl: `/uploads/${objectKey}`
      }
    });
  }

  async deleteKalender(id: string) {
    const kalender = await this.prisma.kalenderAkademik.findUnique({ where: { id } });
    if (kalender) {
      if (kalender.fileUrl) {
        await this.minioService.deleteObject(kalender.fileUrl);
        const filePath = path.join(process.cwd(), kalender.fileUrl.startsWith('/') ? kalender.fileUrl.slice(1) : kalender.fileUrl);
        if (fs.existsSync(filePath)) {
          try { fs.unlinkSync(filePath); } catch {}
        }
      }
      return this.prisma.kalenderAkademik.delete({ where: { id } });
    }
  }


  // --- PENGATURAN MODUL SYSTEM (FEATURE TOGGLES) ---

  private readLegacyModuleSettingsFile(): Record<string, any> {
    const filePath = path.join(process.cwd(), 'uploads', 'module-settings.json');
    if (fs.existsSync(filePath)) {
      try {
        const raw = fs.readFileSync(filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return parsed;
        }
      } catch {
        // Fallback default
      }
    }
    return {};
  }

  async getModuleSettings() {
    const isCctvOn = isCctvEnabled();
    const defaultSettings = {
      portalWalsanEnabled: true,
      raporMuadalahEnabled: true,
      bankSoalEnabled: true,
      beasiswaTurkiyeEnabled: true,
      ljkActiveMode: 'TRY_OUT' as 'TRY_OUT' | 'UJIAN_ASLI',
      ljkBulkPdfEnabled: false,
      cctvEnabled: isCctvOn,
      cctvProtectionEnabled: isCctvOn,
      cctvPinHash: await bcrypt.hash('123456', 10),
      // Walsan granular menus
      walsanCctvEnabled: isCctvOn,
      walsanRaporEnabled: true,
      walsanKehadiranEnabled: true,
      walsanIzinEnabled: true,
      walsanPengumumanEnabled: true,
      walsanSyahriyahEnabled: true,
      walsanEditBiodataEnabled: false, // Default: false (harus diaktifkan oleh cabang terkait)
      // Cabang granular access
      cabangCctvEnabled: isCctvOn,
      cabangIzinEnabled: true,
      cabangWalsanListEnabled: true,
      cabangEditBiodataMap: {} as Record<string, boolean>, // Map cabangId -> boolean
    };

    let loadedSettings: Record<string, any> = {};
    const existingRow = await this.prisma.pengaturanModul.findUnique({
      where: { id: 'default' },
    });

    if (existingRow && existingRow.settings && typeof existingRow.settings === 'object') {
      loadedSettings = { ...(existingRow.settings as Record<string, any>) };
      if (loadedSettings.cctvPin && !loadedSettings.cctvPinHash) {
        loadedSettings.cctvPinHash = await bcrypt.hash(String(loadedSettings.cctvPin), 10);
        delete loadedSettings.cctvPin;
        await this.prisma.pengaturanModul.update({
          where: { id: 'default' },
          data: { settings: loadedSettings },
        });
      }
    } else {
      // Seed satu kali dari legacy uploads/module-settings.json (jika ada) agar nilai sebelumnya terjaga
      const legacy = this.readLegacyModuleSettingsFile();
      if (legacy.cctvPin && !legacy.cctvPinHash) {
        legacy.cctvPinHash = await bcrypt.hash(String(legacy.cctvPin), 10);
        delete legacy.cctvPin;
      }
      loadedSettings = { ...defaultSettings, ...legacy };
      delete loadedSettings.cctvPin;
      await this.prisma.pengaturanModul.upsert({
        where: { id: 'default' },
        update: { settings: loadedSettings },
        create: { id: 'default', settings: loadedSettings },
      });
    }

    const merged = {
      ...defaultSettings,
      ...loadedSettings,
      cctvEnabled: isCctvOn,
      walsanCctvEnabled: isCctvOn ? (loadedSettings.walsanCctvEnabled !== false) : false,
      cabangCctvEnabled: isCctvOn ? (loadedSettings.cabangCctvEnabled !== false) : false,
      cctvProtectionEnabled: isCctvOn ? (loadedSettings.cctvProtectionEnabled !== false) : false,
    };

    setCachedModuleSettings(merged);
    return merged;
  }

  /** Settings shape safe to return from the public, unauthenticated GET /pengaturan/modules endpoint. */
  async getPublicModuleSettings() {
    const isCctvOn = isCctvEnabled();
    const { cctvPinHash, ...publicSettings } = await this.getModuleSettings();
    return {
      ...publicSettings,
      cctvEnabled: isCctvOn,
      walsanCctvEnabled: isCctvOn ? (publicSettings.walsanCctvEnabled !== false) : false,
      cabangCctvEnabled: isCctvOn ? (publicSettings.cabangCctvEnabled !== false) : false,
      cctvProtectionEnabled: isCctvOn ? (publicSettings.cctvProtectionEnabled !== false) : false,
    };
  }

  async updateModuleSettings(data: {
    portalWalsanEnabled?: boolean;
    raporMuadalahEnabled?: boolean;
    bankSoalEnabled?: boolean;
    beasiswaTurkiyeEnabled?: boolean;
    ljkActiveMode?: 'TRY_OUT' | 'UJIAN_ASLI';
    ljkBulkPdfEnabled?: boolean;
    cctvProtectionEnabled?: boolean;
    cctvPin?: string;
    walsanCctvEnabled?: boolean;
    walsanRaporEnabled?: boolean;
    walsanKehadiranEnabled?: boolean;
    walsanIzinEnabled?: boolean;
    walsanPengumumanEnabled?: boolean;
    walsanSyahriyahEnabled?: boolean;
    walsanEditBiodataEnabled?: boolean;
    cabangCctvEnabled?: boolean;
    cabangIzinEnabled?: boolean;
    cabangWalsanListEnabled?: boolean;
    cabangEditBiodataMap?: Record<string, boolean>;
  }) {
    const isCctvOn = isCctvEnabled();
    const current = await this.getModuleSettings();
    const validLjkMode =
      data.ljkActiveMode === 'UJIAN_ASLI' || data.ljkActiveMode === 'TRY_OUT'
        ? data.ljkActiveMode
        : undefined;
    const updated: any = {
      ...current,
      ...(data.portalWalsanEnabled !== undefined && { portalWalsanEnabled: data.portalWalsanEnabled }),
      ...(data.raporMuadalahEnabled !== undefined && { raporMuadalahEnabled: data.raporMuadalahEnabled }),
      ...(data.bankSoalEnabled !== undefined && { bankSoalEnabled: data.bankSoalEnabled }),
      ...(data.beasiswaTurkiyeEnabled !== undefined && { beasiswaTurkiyeEnabled: data.beasiswaTurkiyeEnabled }),
      ...(validLjkMode !== undefined && { ljkActiveMode: validLjkMode }),
      ...(data.ljkBulkPdfEnabled !== undefined && { ljkBulkPdfEnabled: Boolean(data.ljkBulkPdfEnabled) }),
      ...(data.cctvProtectionEnabled !== undefined && { cctvProtectionEnabled: isCctvOn ? data.cctvProtectionEnabled : false }),
      ...(data.walsanCctvEnabled !== undefined && { walsanCctvEnabled: isCctvOn ? data.walsanCctvEnabled : false }),
      ...(data.walsanRaporEnabled !== undefined && { walsanRaporEnabled: data.walsanRaporEnabled }),
      ...(data.walsanKehadiranEnabled !== undefined && { walsanKehadiranEnabled: data.walsanKehadiranEnabled }),
      ...(data.walsanIzinEnabled !== undefined && { walsanIzinEnabled: data.walsanIzinEnabled }),
      ...(data.walsanPengumumanEnabled !== undefined && { walsanPengumumanEnabled: data.walsanPengumumanEnabled }),
      ...(data.walsanSyahriyahEnabled !== undefined && { walsanSyahriyahEnabled: data.walsanSyahriyahEnabled }),
      ...(data.walsanEditBiodataEnabled !== undefined && { walsanEditBiodataEnabled: data.walsanEditBiodataEnabled }),
      ...(data.cabangCctvEnabled !== undefined && { cabangCctvEnabled: isCctvOn ? data.cabangCctvEnabled : false }),
      ...(data.cabangIzinEnabled !== undefined && { cabangIzinEnabled: data.cabangIzinEnabled }),
      ...(data.cabangWalsanListEnabled !== undefined && { cabangWalsanListEnabled: data.cabangWalsanListEnabled }),
      ...(data.cabangEditBiodataMap !== undefined && { cabangEditBiodataMap: data.cabangEditBiodataMap }),
    };
    if (isCctvOn && data.cctvPin !== undefined && data.cctvPin.trim() !== '') {
      updated.cctvPinHash = await bcrypt.hash(data.cctvPin.trim(), 10);
    }
    delete updated.cctvPin; // never persist plaintext, even if it was present on `current` from an old file

    await this.prisma.pengaturanModul.upsert({
      where: { id: 'default' },
      update: { settings: updated },
      create: { id: 'default', settings: updated },
    });
    setCachedModuleSettings(updated);

    const { cctvPinHash, ...publicUpdated } = updated;
    return {
      ...publicUpdated,
      cctvEnabled: isCctvOn,
      walsanCctvEnabled: isCctvOn ? (publicUpdated.walsanCctvEnabled !== false) : false,
      cabangCctvEnabled: isCctvOn ? (publicUpdated.cabangCctvEnabled !== false) : false,
      cctvProtectionEnabled: isCctvOn ? (publicUpdated.cctvProtectionEnabled !== false) : false,
    };
  }

  async updateCabangEditBiodata(cabangId: string, isEnabled: boolean) {
    const current = await this.getModuleSettings();
    const cabangMap = { ...(current.cabangEditBiodataMap || {}) };
    cabangMap[cabangId] = isEnabled;

    return this.updateModuleSettings({ cabangEditBiodataMap: cabangMap });
  }

  async verifyCctvPin(pin: string) {
    if (!isCctvEnabled()) {
      throw new BadRequestException('Fitur CCTV saat ini dinonaktifkan di konfigurasi server (.env).');
    }
    if (!pin) {
      throw new BadRequestException('PIN wajib diisi');
    }
    const settings = await this.getModuleSettings();
    const expectedHash = settings.cctvPinHash || (await bcrypt.hash('123456', 10));
    const isValid = await bcrypt.compare(pin.trim(), expectedHash);
    return {
      success: isValid,
      protectionEnabled: settings.cctvProtectionEnabled !== false,
    };
  }
}
