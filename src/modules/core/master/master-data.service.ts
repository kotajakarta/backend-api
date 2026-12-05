import { Injectable, Inject, ForbiddenException, NotFoundException, BadRequestException, OnModuleInit } from '@nestjs/common';
import bcrypt from 'bcrypt';
import { PrismaService, STAFF_DOCUMENTS_OPT_IN, CABANG_PHOTOS_OPT_IN } from '../../../common/prisma/prisma.service.js';
import { AuditLogService } from '../../audit-log/audit-log.service.js';
import { MinioService } from '../../../common/minio/minio.service.js';
import { applyImageFields } from '../../../common/media/image-field.js';
import { randomUUID } from 'node:crypto';
import * as path from 'path';
import * as fs from 'fs';

const STAFF_DOCUMENT_FIELDS = ['ifadahUrl', 'ktpUrl', 'ijazahUrl'] as const;
const CABANG_PHOTO_FIELDS = [
  'fotoPlang', 'fotoGedung', 'fotoHalaman', 'fotoDenah', 'fotoMushala',
  'fotoKelas', 'fotoRuangTidur', 'fotoRuangMakan', 'fotoKamarMandi'
] as const;

function normalizeDaimiKey(str?: string | null): string {
  if (!str) return '';
  return str
    .trim()
    .toUpperCase()
    .replace(/İ/g, 'I')
    .replace(/ı/g, 'I')
    .replace(/Ü/g, 'U')
    .replace(/ü/g, 'U')
    .replace(/Ö/g, 'O')
    .replace(/ö/g, 'O')
    .replace(/Ş/g, 'S')
    .replace(/ş/g, 'S')
    .replace(/Ç/g, 'C')
    .replace(/ç/g, 'C')
    .replace(/Ğ/g, 'G')
    .replace(/ğ/g, 'G');
}

function resolveDaimiGroupKey(st: any, masterJenisNormList: { original: string; norm: string }[]): string {
  const jenisRaw = st.dataDaimi?.grup?.jenis || st.dataDaimi?.kelas?.grup?.jenis;
  const nameRaw = st.dataDaimi?.grup?.name || st.dataDaimi?.kelas?.grup?.name || st.grupDaimi;

  const normJenis = normalizeDaimiKey(jenisRaw);
  const normName = normalizeDaimiKey(nameRaw);

  if (normJenis) {
    const matchedMaster = masterJenisNormList.find(m => m.norm === normJenis);
    if (matchedMaster) return matchedMaster.norm;

    if (normJenis.includes('2. YIL LISE') || normJenis.includes('2.YIL LISE')) return '2. YIL LISE';
    if (normJenis.includes('2. YIL ORTAOKUL') || normJenis.includes('2.YIL ORTAOKUL')) return '2. YIL ORTAOKUL';
    if (normJenis.includes('HAZIRLIK LISE')) return 'HAZIRLIK LISE';
    if (normJenis.includes('HAZIRLIK ORTAOKUL')) return 'HAZIRLIK ORTAOKUL';
    if (normJenis.includes('HAFIZLIK') || normJenis.includes('TAHFIZ') || normJenis.includes('HAFIZ')) return 'HAFIZLIK';
    if (normJenis.includes('IBTIDAI') || normJenis.includes('IBTIDA')) return 'IBTIDAI';
    if (normJenis.includes('IHZARI')) return 'IHZARI';
    if (normJenis.includes('PRA TEDRIS') || normJenis.includes('PRA TADRIS')) return 'PRA TEDRIS';
    if (normJenis.includes('TEKAMULALTI')) return 'TEKAMULALTI';
    if (normJenis.includes('TEKAMUL')) return 'TEKAMUL';

    return normJenis;
  }

  if (!normName || normName === '-' || normName.includes('TANPA') || normName === 'NO_GRUP' || normName === 'NONE') {
    return 'NO_GRUP';
  }

  // If no explicit jenis, infer from grup.name / student.grupDaimi
  const matchedMaster = masterJenisNormList.find(m => normName === m.norm || normName.includes(m.norm));
  if (matchedMaster) return matchedMaster.norm;

  if (normName.includes('2. YIL LISE') || normName.includes('2.YIL LISE')) return '2. YIL LISE';
  if (normName.includes('2. YIL ORTAOKUL') || normName.includes('2.YIL ORTAOKUL') || normName.includes('2. YIL')) return '2. YIL ORTAOKUL';
  if (normName.includes('HAZIRLIK LISE')) return 'HAZIRLIK LISE';
  if (normName.includes('HAZIRLIK ORTAOKUL') || normName.includes('HAZIRLIK') || normName.includes('HQ')) return 'HAZIRLIK ORTAOKUL';
  if (normName.includes('HAFIZLIK') || normName.includes('TAHFIZ') || normName.includes('HAFIZ')) return 'HAFIZLIK';
  if (normName.includes('IBTIDAI') || normName.includes('IBTIDA')) return 'IBTIDAI';
  if (normName.includes('IHZARI')) return 'IHZARI';
  if (normName.includes('PRA TEDRIS') || normName.includes('PRA TADRIS')) return 'PRA TEDRIS';
  if (normName.includes('TEKAMULALTI')) return 'TEKAMULALTI';
  if (normName.includes('TEKAMUL')) return 'TEKAMUL';

  return normName;
}

@Injectable()
export class MasterDataService implements OnModuleInit {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditLogService) private readonly auditLogService: AuditLogService,
    @Inject(MinioService) private readonly minio: MinioService
  ) {}

  /**
   * Ids (among `ids`) whose `field` holds a non-empty value — lets list
   * endpoints report which documents/photos exist without loading the base64
   * data itself.
   */
  private async idsWithValue(model: 'staff' | 'cabang', field: string, ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows: Array<{ id: string }> = await (this.prisma as any)[model].findMany({
      where: { id: { in: ids }, AND: [{ [field]: { not: null } }, { [field]: { not: '' } }] },
      select: { id: true }
    });
    return new Set(rows.map(r => r.id));
  }

  async onModuleInit() {
    // Jalankan backfill kode cabang otomatis di background
    this.backfillKodeCabang().catch((err) => {
      console.error('Error auto-backfilling kode cabang:', err);
    });
  }

  /**
   * Generator otomatis Kode Cabang: format 4 digit diawali angka 1 (1001, 1002, dst.)
   */
  async generateNextKodeCabang(): Promise<string> {
    const cabangsWithKode = await this.prisma.cabang.findMany({
      where: {
        kode: {
          startsWith: '1',
        },
      },
      select: { kode: true },
    });

    let maxNum = 1000;
    for (const c of cabangsWithKode) {
      if (c.kode && /^\d+$/.test(c.kode)) {
        const num = parseInt(c.kode, 10);
        if (num > maxNum && num < 9999) {
          maxNum = num;
        }
      }
    }

    return (maxNum + 1).toString();
  }

  /**
   * Backfill otomatis untuk mengisi seluruh cabang yang belum memiliki kode
   */
  async backfillKodeCabang(): Promise<void> {
    const unassignedCabangs = await this.prisma.cabang.findMany({
      where: {
        OR: [
          { kode: null },
          { kode: '' },
        ],
      },
      orderBy: { name: 'asc' },
    });

    if (unassignedCabangs.length === 0) return;

    const existingCodes = await this.prisma.cabang.findMany({
      where: { kode: { not: null } },
      select: { kode: true },
    });
    const usedCodes = new Set(existingCodes.map((c) => c.kode));

    let currentNum = 1001;
    for (const cabang of unassignedCabangs) {
      while (usedCodes.has(currentNum.toString())) {
        currentNum++;
      }
      const newKode = currentNum.toString();
      await this.prisma.cabang.update({
        where: { id: cabang.id },
        data: { kode: newKode },
      });
      usedCodes.add(newKode);
      currentNum++;
    }
  }

  // Guru (Staff) selalu terikat cabang/wilayah - CABANG hanya boleh akses gurunya sendiri,
  // WILAYAH hanya guru di wilayahnya.
  private checkStaffScope(user: any, staff: { cabangId: string | null; wilayahId: string | null }) {
    if (user.scope === 'CABANG' && staff.cabangId !== user.cabangId) {
      throw new ForbiddenException('Akses ditolak: guru di luar cabang Anda.');
    }
    if (user.scope === 'WILAYAH' && staff.wilayahId !== user.wilayahId) {
      throw new ForbiddenException('Akses ditolak: guru di luar wilayah Anda.');
    }
  }

  private async checkCabangAccess(cabangId: string, user: any) {
    const cabang = await this.prisma.cabang.findUnique({ where: { id: cabangId } });
    if (!cabang) throw new NotFoundException('Cabang tidak ditemukan');
    if (user.scope === 'CABANG' && user.cabangId !== cabangId) {
      throw new ForbiddenException('Akses ditolak: cabang di luar scope Anda.');
    }
    if (user.scope === 'WILAYAH' && user.wilayahId !== cabang.wilayahId) {
      throw new ForbiddenException('Akses ditolak: cabang di luar wilayah Anda.');
    }
    return cabang;
  }

  async getGuru(user: any) {
    let whereClause: any = { statusPool: 'AKTIF_CABANG' };
    if (user.scope === 'GLOBAL' || user.scope === 'AUDITOR') {
      // Akses global
    } else if (user.scope === 'WILAYAH' && user.wilayahId) {
      whereClause.wilayahId = user.wilayahId;
    } else if (['CABANG', 'WALI_KELAS', 'GURU'].includes(user.scope) && user.cabangId) {
      whereClause.cabangId = user.cabangId;
    } else {
      throw new ForbiddenException('Akses ditolak: Scope pengguna tidak memiliki izin akses data guru');
    }
    // Dokumen (KTP/ijazah/ifadah) berisi base64 ratusan KB per guru — daftar hanya
    // mengirim penanda ada/tidaknya; isinya diambil lewat GET guru/:id saat dibuka.
    const gurus = await this.prisma.staff.findMany({
      where: whereClause,
      select: {
        id: true,
        name: true,
        position: true,
        phone: true,
        nik: true,
        jenisKelamin: true,
        pendidikanTerakhir: true,
        perguruanTinggi: true,
        programStudi: true,
        tahunLulus: true,
        tempatLahir: true,
        tanggalLahir: true,
        statusPool: true,
        mapelUmum: true,
        waliKelas: true,
        cabangId: true,
        wilayahId: true,
        grupDaimiId: true,
        user: {
          select: {
            id: true,
            username: true,
            scope: true,
            isApproved: true,
            status: true,
          }
        },
        kelasWali: {
          select: {
            id: true,
            name: true,
            tingkat: true,
          }
        },
        wilayah: {
          select: { id: true, name: true }
        },
        cabang: {
          select: { id: true, name: true, wilayahId: true }
        },
        grupDaimi: {
          select: { id: true, name: true }
        },
        guruMapelKelas: {
          select: {
            id: true,
            kelasId: true,
            mataPelajaranId: true,
            mataPelajaran: {
              select: { id: true, name: true }
            },
            kelas: {
              select: { id: true, name: true, tingkat: true, lembagaMuadalahId: true }
            }
          }
        }
      },
      orderBy: [
        { cabang: { name: 'asc' } },
        { name: 'asc' }
      ]
    });
    const ids = gurus.map(g => g.id);
    const [withKtp, withIjazah, withIfadah] = await Promise.all([
      this.idsWithValue('staff', 'ktpUrl', ids),
      this.idsWithValue('staff', 'ijazahUrl', ids),
      this.idsWithValue('staff', 'ifadahUrl', ids)
    ]);
    return gurus.map(g => ({
      ...g,
      hasKtp: withKtp.has(g.id),
      hasIjazah: withIjazah.has(g.id),
      hasIfadah: withIfadah.has(g.id)
    }));
  }

  /**
   * Mengambil data detail satu guru berdasarkan ID
   */
  async getGuruById(id: string, user?: any) {
    const guru = await this.prisma.staff.findUnique({
      where: { id },
      omit: STAFF_DOCUMENTS_OPT_IN,
      include: {
        user: {
          select: {
            id: true,
            username: true,
            scope: true,
            isApproved: true,
            status: true,
          }
        },
        kelasWali: {
          select: {
            id: true,
            name: true,
            tingkat: true,
          }
        },
        wilayah: {
          select: { id: true, name: true }
        },
        cabang: {
          select: { id: true, name: true, wilayahId: true, countryId: true, country: true }
        },
        grupDaimi: {
          select: { id: true, name: true }
        },
        guruMapelKelas: {
          select: {
            id: true,
            kelasId: true,
            mataPelajaranId: true,
            mataPelajaran: {
              select: { id: true, name: true }
            },
            kelas: {
              select: { id: true, name: true, tingkat: true, lembagaMuadalahId: true }
            }
          }
        }
      }
    });

    if (!guru) throw new NotFoundException('Data Guru tidak ditemukan.');
    if (user) {
      this.checkStaffScope(user, guru);
    }
    return guru;
  }

  /**
   * Membuat akun login guru (Scope: GURU atau WALI_KELAS)
   */
  async createTeacherAccount(staffId: string, currentUser: any, body: any) {
    const staff = await this.prisma.staff.findUnique({
      where: { id: staffId },
      include: {
        user: true,
        cabang: true,
        kelasWali: { where: { isActive: true } },
      }
    });

    if (!staff) throw new NotFoundException('Data Guru/Staf tidak ditemukan.');

    // Verifikasi izin akses wilayah / cabang
    if (currentUser.scope === 'CABANG' && currentUser.cabangId && staff.cabangId !== currentUser.cabangId) {
      throw new ForbiddenException('Anda hanya dapat membuat akun untuk guru di cabang Anda.');
    }
    if (currentUser.scope === 'WILAYAH' && currentUser.wilayahId && staff.wilayahId !== currentUser.wilayahId) {
      throw new ForbiddenException('Anda hanya dapat membuat akun untuk guru di wilayah Anda.');
    }

    if (staff.user) {
      throw new BadRequestException(`Guru ini sudah memiliki akun login (Username: ${staff.user.username}).`);
    }

    // 1. Tentukan Username
    let requestedUsername = (body.username || '').trim();
    if (!requestedUsername) {
      if (staff.nik && staff.nik.trim().length >= 4) {
        requestedUsername = staff.nik.trim();
      } else {
        const clean = staff.name
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '.')
          .replace(/\.+/g, '.')
          .replace(/^\.|\.$/g, '');
        requestedUsername = clean.slice(0, 20) || 'guru';
      }
    }

    let finalUsername = requestedUsername;
    let counter = 1;
    while (await this.prisma.user.findUnique({ where: { username: finalUsername } })) {
      finalUsername = `${requestedUsername}.${counter}`;
      counter++;
    }

    // 2. Tentukan Scope (Otomatis WALI_KELAS jika ada kelas binaan aktif, atau GURU)
    const isHomeroom = (staff.kelasWali && staff.kelasWali.length > 0) || Boolean(staff.waliKelas);
    const scope = body.scope || (isHomeroom ? 'WALI_KELAS' : 'GURU');

    // 3. Tentukan Password
    const plainPassword = (body.password || '').trim() || (staff.nik ? `${staff.nik.slice(-6)}@Santri` : 'Sulaimaniyah2026!');
    const hashedPassword = await bcrypt.hash(plainPassword, 10);

    const newUser = await this.prisma.user.create({
      data: {
        username: finalUsername,
        password: hashedPassword,
        scope: scope as any,
        divisi: 'ALL',
        operatorName: staff.name,
        phone: staff.phone || null,
        nik: staff.nik || null,
        staffId: staff.id,
        cabangId: staff.cabangId || null,
        wilayahId: staff.wilayahId || null,
        status: 'APPROVED',
        isApproved: true,
      }
    });

    return {
      success: true,
      message: `Akun untuk ${staff.name} berhasil dibuat!`,
      username: finalUsername,
      password: plainPassword,
      scope: newUser.scope,
      staff: {
        id: staff.id,
        name: staff.name,
        phone: staff.phone,
        cabangName: staff.cabang?.name,
      }
    };
  }

  /**
   * Reset password akun login guru
   */
  async resetTeacherPassword(staffId: string, currentUser: any, body: any) {
    const staff = await this.prisma.staff.findUnique({
      where: { id: staffId },
      include: { user: true, cabang: true }
    });

    if (!staff) throw new NotFoundException('Data Guru tidak ditemukan.');
    if (!staff.user) throw new NotFoundException('Guru ini belum memiliki akun login.');

    if (currentUser.scope === 'CABANG' && currentUser.cabangId && staff.cabangId !== currentUser.cabangId) {
      throw new ForbiddenException('Anda hanya dapat mereset akun guru di cabang Anda.');
    }
    if (currentUser.scope === 'WILAYAH' && currentUser.wilayahId && staff.wilayahId !== currentUser.wilayahId) {
      throw new ForbiddenException('Anda hanya dapat mereset akun guru di wilayah Anda.');
    }

    const plainPassword = (body.newPassword || '').trim() || (staff.nik ? `${staff.nik.slice(-6)}@Santri` : 'Sulaimaniyah2026!');
    const hashedPassword = await bcrypt.hash(plainPassword, 10);

    await this.prisma.user.update({
      where: { id: staff.user.id },
      data: { password: hashedPassword }
    });

    return {
      success: true,
      message: `Password akun ${staff.name} (${staff.user.username}) berhasil di-reset.`,
      username: staff.user.username,
      newPassword: plainPassword,
      staff: {
        id: staff.id,
        name: staff.name,
        phone: staff.phone,
        cabangName: staff.cabang?.name,
      }
    };
  }

  /**
   * Generate akun massal untuk seluruh guru cabang yang belum punya akun
   */
  async generateBulkTeacherAccounts(currentUser: any, body: any) {
    let cabangId = currentUser.cabangId;
    if (currentUser.scope === 'GLOBAL' || currentUser.scope === 'WILAYAH') {
      cabangId = body.cabangId || currentUser.cabangId;
    }

    if (!cabangId && currentUser.scope !== 'GLOBAL') {
      throw new BadRequestException('ID Cabang diperlukan untuk membuat akun massal.');
    }

    const where: any = {
      statusPool: 'AKTIF_CABANG',
      user: null, // Hanya yang belum memiliki akun
    };
    if (cabangId) {
      where.cabangId = cabangId;
    } else if (currentUser.scope === 'WILAYAH' && currentUser.wilayahId) {
      where.wilayahId = currentUser.wilayahId;
    }

    const teachersWithoutAccount = await this.prisma.staff.findMany({
      where,
      include: {
        cabang: true,
        kelasWali: { where: { isActive: true } },
      }
    });

    if (teachersWithoutAccount.length === 0) {
      return {
        success: true,
        message: 'Seluruh guru yang terdaftar sudah memiliki akun login.',
        totalCreated: 0,
        accounts: [],
      };
    }

    const createdAccounts = [];
    const defaultPass = (body.defaultPassword || '').trim() || 'Sulaimaniyah2026!';
    const hashedDefaultPassword = await bcrypt.hash(defaultPass, 10);

    for (const staff of teachersWithoutAccount) {
      let baseUsername = (staff.nik && staff.nik.trim().length >= 4)
        ? staff.nik.trim()
        : staff.name.toLowerCase().replace(/[^a-z0-9]/g, '.').replace(/\.+/g, '.').replace(/^\.|\.$/g, '').slice(0, 20) || 'guru';

      let finalUsername = baseUsername;
      let counter = 1;
      while (await this.prisma.user.findUnique({ where: { username: finalUsername } })) {
        finalUsername = `${baseUsername}.${counter}`;
        counter++;
      }

      const isHomeroom = (staff.kelasWali && staff.kelasWali.length > 0) || Boolean(staff.waliKelas);
      const scope = isHomeroom ? 'WALI_KELAS' : 'GURU';
      const staffPassword = staff.nik ? `${staff.nik.slice(-6)}@Santri` : defaultPass;
      const staffHashed = staff.nik ? await bcrypt.hash(staffPassword, 10) : hashedDefaultPassword;

      await this.prisma.user.create({
        data: {
          username: finalUsername,
          password: staffHashed,
          scope: scope as any,
          divisi: 'ALL',
          operatorName: staff.name,
          phone: staff.phone || null,
          nik: staff.nik || null,
          staffId: staff.id,
          cabangId: staff.cabangId || null,
          wilayahId: staff.wilayahId || null,
          status: 'APPROVED',
          isApproved: true,
        }
      });

      createdAccounts.push({
        staffId: staff.id,
        name: staff.name,
        phone: staff.phone,
        cabangName: staff.cabang?.name || '-',
        username: finalUsername,
        password: staffPassword,
        scope,
      });
    }

    return {
      success: true,
      message: `Berhasil membuat ${createdAccounts.length} akun guru baru!`,
      totalCreated: createdAccounts.length,
      accounts: createdAccounts,
    };
  }

  async importGuru(user: any, data: any[]) {
    // NOTE: sengaja TIDAK dibungkus $transaction (dulu di-chunk 250 baris per
    // transaksi dengan timeout 300 detik — itu sendiri tanda transaksinya sudah
    // pernah kelamaan). Setiap baris Excel adalah record staff independen, jadi
    // tidak butuh atomicity lintas baris; tanpa transaksi tiap query auto-commit
    // dan langsung melepas koneksinya, tidak ada lagi satu koneksi yang tertahan
    // sepanjang proses import.
    const results = [];
    for (const rawRow of data) {
      const row: any = {};
      for (const [k, v] of Object.entries(rawRow)) {
        if (typeof k === 'string') {
          const normalizedKey = k.toLowerCase().replace(/[^a-z0-9]/g, '');
          row[normalizedKey] = v;
        }
      }

      const getValue = (keys: string[], fallbackMatches?: string[]) => {
        for (const key of keys) {
          const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (row[normalizedKey] !== undefined && row[normalizedKey] !== null) {
            return row[normalizedKey];
          }
        }
        if (fallbackMatches) {
           for (const [k, v] of Object.entries(row)) {
              for (const match of fallbackMatches) {
                 if (k.includes(match) && v !== undefined && v !== null && v !== '') return v;
              }
           }
        }
        return '';
      };

      const nameRaw = getValue(['nama', 'name', 'Nama Guru', 'Nama'], ['nama', 'name', 'guru']);
      const name = String(nameRaw).trim();
      if (!name) continue;
      const position = String(getValue(['posisi', 'position', 'Jabatan', 'Posisi']) || 'GURU').trim();

      let wilayahId = user.scope === 'WILAYAH' ? user.wilayahId : null;
      const rawWilayah = getValue(['wilayah', 'Wilayah']);
      if (rawWilayah && !wilayahId) {
        const wilayahName = String(rawWilayah).trim();
        let w = await this.prisma.wilayah.findFirst({ where: { name: { equals: wilayahName, mode: 'insensitive' } } });
        if (!w) w = await this.prisma.wilayah.create({ data: { name: wilayahName } });
        wilayahId = w.id;
      }

      let cabangId = user.scope === 'CABANG' ? user.cabangId : null;
      const rawCabang = getValue(['cabang', 'Cabang']);
      if (rawCabang && !cabangId) {
        const cabangName = String(rawCabang).trim();
        let c = await this.prisma.cabang.findFirst({ where: { name: { equals: cabangName, mode: 'insensitive' } } });
        if (!c) {
          c = await this.prisma.cabang.create({ data: { name: cabangName, wilayahId: wilayahId || null } });
        } else if (!c.wilayahId && wilayahId) {
          c = await this.prisma.cabang.update({ where: { id: c.id }, data: { wilayahId } });
        }
        cabangId = c.id;
      }

      const existing = await this.prisma.staff.findFirst({ where: { name, cabangId: cabangId || null } });
      if (existing) {
        const updated = await this.prisma.staff.update({
          where: { id: existing.id },
          data: { position, wilayahId }
        });
        results.push(updated);
      } else {
        const created = await this.prisma.staff.create({
          data: { name, position, wilayahId, cabangId, statusPool: 'TERSEDIA' }
        });
        results.push(created);
      }
    }
    return results;
  }

  async importCabang(user: any, data: any[]) {
    // NOTE: sengaja TIDAK dibungkus $transaction — lihat catatan di importGuru
    // di atas untuk alasan (transaksi ber-chunk dengan timeout 300 detik adalah
    // tanda transaksinya sudah pernah kelamaan; tiap baris cabang independen).
    const results = [];
    const wilayahCache = new Map<string, string>();
    const cabangCache = new Map<string, any>();

    const allWilayah = await this.prisma.wilayah.findMany();
    for (const w of allWilayah) {
      wilayahCache.set(w.name.toLowerCase(), w.id);
    }
    const allCabang = await this.prisma.cabang.findMany();
    for (const c of allCabang) {
      cabangCache.set(c.name.toLowerCase(), c);
    }

    for (const rawRow of data) {
      const row: any = {};
      for (const [k, v] of Object.entries(rawRow)) {
        if (typeof k === 'string') {
          const normalizedKey = k.toLowerCase().replace(/[^a-z0-9]/g, '');
          row[normalizedKey] = v;
        }
      }

      const getValue = (keys: string[], fallbackMatches?: string[]) => {
        for (const key of keys) {
          const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (row[normalizedKey] !== undefined && row[normalizedKey] !== null) {
            return row[normalizedKey];
          }
        }
        if (fallbackMatches) {
           for (const [k, v] of Object.entries(row)) {
              for (const match of fallbackMatches) {
                 if (k.includes(match) && v !== undefined && v !== null && v !== '') return v;
              }
           }
        }
        return '';
      };

      const name = String(getValue(['nama', 'name', 'Nama Cabang', 'Cabang'], ['nama', 'cabang'])).trim();
      if (!name) continue;

      let wilayahId = user.scope === 'WILAYAH' ? user.wilayahId : null;
      const rawWilayah = getValue(['wilayah', 'Wilayah']);
      if (rawWilayah && !wilayahId) {
        const wilayahName = String(rawWilayah).trim();
        const wilayahKey = wilayahName.toLowerCase();
        if (wilayahCache.has(wilayahKey)) {
          wilayahId = wilayahCache.get(wilayahKey);
        } else {
          const w = await this.prisma.wilayah.create({ data: { name: wilayahName } });
          wilayahCache.set(wilayahKey, w.id);
          wilayahId = w.id;
        }
      }

      const address = String(getValue(['alamat', 'address', 'Alamat']));
      const nameKey = name.toLowerCase();
      const existing = cabangCache.get(nameKey);

      if (existing) {
        const updated = await this.prisma.cabang.update({
          where: { id: existing.id },
          data: { wilayahId: wilayahId || existing.wilayahId }
        });
        results.push(updated);
      } else {
        const created = await this.prisma.cabang.create({
          data: { name, wilayahId }
        });
        cabangCache.set(nameKey, created);
        results.push(created);
      }
    }
    return results;
  }

  async importWilayah(user: any, data: any[]) {
    // NOTE: sengaja TIDAK dibungkus $transaction — lihat catatan di importGuru
    // di atas untuk alasan.
    const results = [];
    const wilayahCache = new Map<string, any>();

    const allWilayah = await this.prisma.wilayah.findMany();
    for (const w of allWilayah) {
      wilayahCache.set(w.name.toLowerCase(), w);
    }

    for (const rawRow of data) {
      const row: any = {};
      for (const [k, v] of Object.entries(rawRow)) {
        if (typeof k === 'string') {
          const normalizedKey = k.toLowerCase().replace(/[^a-z0-9]/g, '');
          row[normalizedKey] = v;
        }
      }

      const getValue = (keys: string[], fallbackMatches?: string[]) => {
        for (const key of keys) {
          const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (row[normalizedKey] !== undefined && row[normalizedKey] !== null) {
            return row[normalizedKey];
          }
        }
        if (fallbackMatches) {
           for (const [k, v] of Object.entries(row)) {
              for (const match of fallbackMatches) {
                 if (k.includes(match) && v !== undefined && v !== null && v !== '') return v;
              }
           }
        }
        return '';
      };

      const name = String(getValue(['nama', 'name', 'Nama Wilayah', 'Wilayah'], ['nama', 'wilayah'])).trim();
      if (!name) continue;

      const address = String(getValue(['alamat', 'address', 'Alamat']));
      const nameKey = name.toLowerCase();
      const existing = wilayahCache.get(nameKey);

      if (existing) {
        const updated = await this.prisma.wilayah.update({
          where: { id: existing.id },
          data: { name }
        });
        results.push(updated);
      } else {
        const created = await this.prisma.wilayah.create({
          data: { name }
        });
        wilayahCache.set(nameKey, created);
        results.push(created);
      }
    }
    return results;
  }

  async createGuru(data: {
    name: string,
    position: string,
    wilayahId?: string,
    grupDaimiId?: string,
    ifadahUrl?: string,
    ktpUrl?: string,
    ijazahUrl?: string,
    jenisKelamin?: string,
    pendidikanTerakhir?: string,
    perguruanTinggi?: string,
    programStudi?: string,
    tahunLulus?: string,
    nik?: string,
    tempatLahir?: string,
    tanggalLahir?: string,
    phone?: string,
    cabangId?: string,
    mapelUmum?: string[],
    waliKelas?: string
  }, user?: any) {
    if (user) {
      if (user.scope === 'CABANG') {
        data.cabangId = user.cabangId;
        data.wilayahId = user.wilayahId;
      } else if (user.scope === 'WILAYAH') {
        data.wilayahId = user.wilayahId;
        if (data.cabangId) {
          const cabang = await this.prisma.cabang.findUnique({ where: { id: data.cabangId } });
          if (!cabang || cabang.wilayahId !== user.wilayahId) {
            throw new ForbiddenException('Cabang di luar wilayah Anda.');
          }
        }
      }
    }
    const isCabangActive = data.cabangId && data.cabangId !== '';
    const statusPool = isCabangActive ? 'AKTIF_CABANG' : 'TERSEDIA';
    // Id dibuat di sini supaya dokumen bisa disimpan di MinIO di bawah staff/<id>/.
    const id = randomUUID();
    const result = await applyImageFields(this.minio, {
      input: { ifadahUrl: data.ifadahUrl, ktpUrl: data.ktpUrl, ijazahUrl: data.ijazahUrl },
      current: null,
      keyPrefix: `staff/${id}`,
      fields: STAFF_DOCUMENT_FIELDS,
      emptyMeans: 'clear',
      write: docs => this.prisma.staff.create({
      data: {
        id,
        name: data.name,
        position: data.position,
        wilayahId: data.wilayahId || null,
        cabangId: isCabangActive ? data.cabangId : null,
        grupDaimiId: data.grupDaimiId || null,
        ...docs,
        jenisKelamin: data.jenisKelamin || null,
        pendidikanTerakhir: data.pendidikanTerakhir || null,
        perguruanTinggi: data.perguruanTinggi || null,
        programStudi: data.programStudi || null,
        tahunLulus: data.tahunLulus || null,
        nik: data.nik || null,
        tempatLahir: data.tempatLahir || null,
        tanggalLahir: data.tanggalLahir ? new Date(data.tanggalLahir) : null,
        phone: data.phone || null,
        statusPool: statusPool,
        mapelUmum: data.mapelUmum || [],
        waliKelas: data.waliKelas || null,
        countrySpecificData: (data as any).countrySpecificData || {}
      }
      })
    });
    if (user) {
      await this.auditLogService.log('CREATE', 'TEACHER', result.id, result.name, user, `Menambahkan guru baru "${result.name}"`);
    }
    return result;
  }

  async updateGuru(id: string, data: {
    name: string,
    position: string,
    wilayahId?: string,
    grupDaimiId?: string,
    ifadahUrl?: string | null,
    ktpUrl?: string | null,
    ijazahUrl?: string | null,
    jenisKelamin?: string,
    pendidikanTerakhir?: string,
    perguruanTinggi?: string,
    programStudi?: string,
    tahunLulus?: string,
    nik?: string,
    tempatLahir?: string,
    tanggalLahir?: string,
    phone?: string,
    cabangId?: string,
    mapelUmum?: string[],
    waliKelas?: string
  }, user?: any) {
    // Dokumen lama ikut dimuat agar objek MinIO yang diganti/dihapus bisa dibersihkan.
    const existing = await this.prisma.staff.findUnique({ where: { id }, omit: STAFF_DOCUMENTS_OPT_IN });
    if (!existing) throw new NotFoundException('Guru tidak ditemukan');
    if (user) {
      this.checkStaffScope(user, existing);
      if (user.scope === 'CABANG') {
        data.cabangId = user.cabangId;
        data.wilayahId = user.wilayahId;
      } else if (user.scope === 'WILAYAH') {
        data.wilayahId = user.wilayahId;
        if (data.cabangId) {
          const cabang = await this.prisma.cabang.findUnique({ where: { id: data.cabangId } });
          if (!cabang || cabang.wilayahId !== user.wilayahId) {
            throw new ForbiddenException('Cabang di luar wilayah Anda.');
          }
        }
      }
    }
    const isCabangActive = data.cabangId && data.cabangId !== '';
    const statusPool = isCabangActive ? 'AKTIF_CABANG' : 'TERSEDIA';
    // Dokumen hanya dihapus bila klien mengirim null secara eksplisit. Nilai kosong/
    // tidak dikirim = tidak diubah: tab lama (JS sebelum deploy) mengisi form dari
    // daftar guru yang tidak lagi membawa dokumen dan akan mengirim '' saat simpan.
    // Base64 baru diunggah ke MinIO; kolom hanya menyimpan path /uploads/staff/<id>/...
    const result = await applyImageFields(this.minio, {
      input: { ifadahUrl: data.ifadahUrl, ktpUrl: data.ktpUrl, ijazahUrl: data.ijazahUrl },
      current: existing,
      keyPrefix: `staff/${id}`,
      fields: STAFF_DOCUMENT_FIELDS,
      emptyMeans: 'unchanged',
      write: docs => this.prisma.staff.update({
      where: { id },
      data: {
        name: data.name,
        position: data.position,
        wilayahId: data.wilayahId || null,
        cabangId: isCabangActive ? data.cabangId : null,
        grupDaimiId: data.grupDaimiId || null,
        ...docs,
        jenisKelamin: data.jenisKelamin || null,
        pendidikanTerakhir: data.pendidikanTerakhir || null,
        perguruanTinggi: data.perguruanTinggi || null,
        programStudi: data.programStudi || null,
        tahunLulus: data.tahunLulus || null,
        nik: data.nik || null,
        tempatLahir: data.tempatLahir || null,
        tanggalLahir: data.tanggalLahir ? new Date(data.tanggalLahir) : null,
        phone: data.phone || null,
        statusPool: statusPool,
        mapelUmum: data.mapelUmum || [],
        waliKelas: data.waliKelas || null,
        ...((data as any).countrySpecificData !== undefined ? { countrySpecificData: (data as any).countrySpecificData } : {})
      }
      })
    });
    if (user) {
      const fieldLabels: Record<string, string> = {
        name: 'Nama',
        position: 'Jabatan',
        phone: 'No. Telepon',
        waliKelas: 'Wali Kelas',
        nik: 'NIK',
        tempatLahir: 'Tempat Lahir',
        tanggalLahir: 'Tanggal Lahir',
        jenisKelamin: 'Jenis Kelamin',
        pendidikanTerakhir: 'Pendidikan Terakhir',
        perguruanTinggi: 'Perguruan Tinggi',
        programStudi: 'Program Studi',
        tahunLulus: 'Tahun Lulus'
      };
      const changes: string[] = [];
      if (existing) {
        for (const key of Object.keys(fieldLabels)) {
          const oldVal = (existing as any)[key];
          const newVal = (data as any)[key];
          const normalizedOld = oldVal === null || oldVal === undefined ? '' : String(oldVal).trim();
          const normalizedNew = newVal === null || newVal === undefined ? '' : String(newVal).trim();
          if (normalizedOld !== normalizedNew) {
            changes.push(`${fieldLabels[key]}: "${normalizedOld || '-'}" ➔ "${normalizedNew || '-'}"`);
          }
        }
      }
      const changesStr = changes.length > 0 ? ` (${changes.join(', ')})` : '';
      await this.auditLogService.log('UPDATE', 'TEACHER', result.id, result.name, user, `Memperbarui biodata guru "${result.name}"${changesStr}`);
    }
    return result;
  }

  async deleteAllGuru(user: any) {
    if (user.scope !== 'GLOBAL') {
      throw new Error('Hanya admin global yang dapat menghapus semua data guru');
    }
    return this.prisma.$transaction(async (tx) => {
      const gurus = await tx.staff.findMany();
      const ids = gurus.map(g => g.id);

      if (ids.length > 0) {
        await tx.staff.deleteMany({ where: { id: { in: ids } } });
      }

      return { success: true, count: ids.length };
    });
  }

  async deleteGuru(id: string, user?: any) {
    const existing = await this.prisma.staff.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Guru tidak ditemukan');
    if (user) this.checkStaffScope(user, existing);
    const deleted = await this.prisma.staff.delete({ where: { id } });
    if (user) {
      await this.auditLogService.log('DELETE', 'TEACHER', id, deleted.name, user, `Menghapus guru "${deleted.name}"`);
    }
    return deleted;
  }

  async getPoolGuru(user: any) {
    let whereClause: any = {};
    if (user.scope === 'WILAYAH' && user.wilayahId) {
      whereClause.wilayahId = user.wilayahId;
    }
    // Select hanya kolom yang dipakai tabel Pool Guru. Kolom dokumen
    // (ifadahUrl/ktpUrl/ijazahUrl) berisi data base64 ratusan KB per baris -
    // memuatnya untuk seluruh daftar membuat halaman sangat lambat.
    return this.prisma.staff.findMany({
      where: whereClause,
      select: {
        id: true,
        name: true,
        position: true,
        wilayahId: true,
        cabangId: true,
        statusPool: true,
        wilayah: { select: { id: true, name: true } },
        cabang: { select: { id: true, name: true } },
      }
    });
  }

  async deletePoolGuru(user: any) {
    if (user.scope !== 'GLOBAL') {
      throw new Error('Hanya admin global yang dapat menghapus semua data pool');
    }
    let whereClause: any = { statusPool: 'TERSEDIA' };
    
    return this.prisma.$transaction(async (tx) => {
      const guru = await tx.staff.findMany({ where: whereClause });
      const ids = guru.map(g => g.id);
      
      if (ids.length > 0) {
        await tx.staff.deleteMany({ where: { id: { in: ids } } });
      }
      
      return { success: true, count: ids.length };
    });
  }

  async tarikMassalGuru(staffIds: string[], cabangId: string, user?: any) {
    return this.prisma.$transaction(async (tx) => {
      const staff = await tx.staff.findMany({
        where: { id: { in: staffIds } }
      });
      for (const s of staff) {
        if (s.statusPool !== 'TERSEDIA') {
          throw new Error(`Guru ${s.name} tidak tersedia`);
        }
      }
      
      const cabang = await tx.cabang.findUnique({
        where: { id: cabangId }
      });
      
      const result = await tx.staff.updateMany({
        where: { id: { in: staffIds } },
        data: {
          statusPool: 'AKTIF_CABANG',
          cabangId: cabangId,
          wilayahId: cabang?.wilayahId || null
        }
      });

      if (user) {
        await this.auditLogService.log('TARIK', 'TEACHER', cabangId, cabang?.name || '', user, `Menarik ${staffIds.length} guru ke cabang "${cabang?.name}"`);
      }
      return result;
    });
  }

  async lepasGuru(id: string, user?: any) {
    const staff = await this.prisma.staff.findUnique({ where: { id } });
    if (!staff) throw new Error('Guru tidak ditemukan');

    const result = await this.prisma.staff.update({
      where: { id },
      data: {
        statusPool: 'TERSEDIA',
        cabangId: null
      }
    });

    if (user) {
      await this.auditLogService.log('LEPAS', 'TEACHER', id, staff.name, user, `Melepas guru "${staff.name}" dari cabang`);
    }
    return result;
  }

  async getCabang(user: any, includeInactive = false) {
    let whereClause: any = {};
    if (user.scope === 'GLOBAL' || user.scope === 'AUDITOR') {
      whereClause = {};
    } else if (user.scope === 'WILAYAH' && user.wilayahId) {
      whereClause = { wilayahId: user.wilayahId };
    } else if (['CABANG', 'WALI_KELAS', 'GURU'].includes(user.scope) && user.cabangId) {
      whereClause = { id: user.cabangId };
    } else {
      throw new ForbiddenException('Akses ditolak: Scope pengguna tidak memiliki izin akses data cabang');
    }
    if (!includeInactive) {
      whereClause.isActive = true;
    }

    const masterJenis = await this.prisma.jenisGrupDaimi.findMany({ select: { name: true } });
    const masterJenisNormList = masterJenis.map(j => ({ original: j.name, norm: normalizeDaimiKey(j.name) }));
    
    const cabangs = await this.prisma.cabang.findMany({
      where: whereClause,
      select: {
        id: true,
        name: true,
        kode: true,
        isActive: true,
        wilayahId: true,
        nameGlodemy: true,
        nameResmi: true,
        nomorWaCabang: true,
        kapasitasSantri: true,
        totalSantriManual: true,
        ketuaCabangId: true,
        ketuaMuadalahId: true,
        ketuaIslerId: true,
        namaYayasan: true,
        ketuaYayasan: true,
        statusIjop: true,
        fileIjopUrl: true,
        yayasanId: true,
        yayasan: {
          select: {
            id: true,
            nama: true,
            ketua: true,
            sekretaris: true,
            bendahara: true,
            ketuaPembina: true,
            anggotaPembina: true,
            ketuaPengawas: true,
            noAkteNotaris: true,
            noAkteNotarisPerubahan: true,
            noSkKemenkumhamPendirian: true,
            noSkKemenkumhamPerubahan: true,
            tanggalBerdiri: true,
            tanggalAkteNotarisPerubahan: true
          }
        },
        alamatProvId: true,
        alamatProvName: true,
        alamatKabId: true,
        alamatKabName: true,
        alamatKecId: true,
        alamatKecName: true,
        alamatKelId: true,
        alamatKelName: true,
        alamatJalan: true,
        alamatNegara: true,
        countryId: true,
        country: true,
        urlGoogleMaps: true,
        statusTanah: true,
        statusBangunan: true,
        wilayah: true,
        staff: {
          select: {
            id: true,
            name: true,
            position: true,
            jenisKelamin: true,
            mapelUmum: true,
            statusPool: true
          }
        },
        targetKuota: true,
        students: {
          select: {
            id: true,
            isActive: true,
            jenisSiswa: true,
            grupDaimi: true,
            siswaFormal: {
              select: {
                tingkat: true,
                kelasId: true,
                kelas: {
                  select: {
                    id: true,
                    name: true,
                    tingkat: true
                  }
                }
              }
            },
            dataDaimi: {
              select: {
                grup: {
                  select: {
                    id: true,
                    name: true,
                    jenis: true
                  }
                },
                kelas: {
                  select: {
                    id: true,
                    name: true,
                    grup: {
                      select: {
                        id: true,
                        name: true,
                        jenis: true
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    });

    // Hanya penanda foto (bukan base64-nya) untuk kolom "N / 4 Foto" di Data Cabang.
    const cabangIds = cabangs.map(c => c.id);
    const [withPlang, withGedung, withKelas, withMushala] = await Promise.all([
      this.idsWithValue('cabang', 'fotoPlang', cabangIds),
      this.idsWithValue('cabang', 'fotoGedung', cabangIds),
      this.idsWithValue('cabang', 'fotoKelas', cabangIds),
      this.idsWithValue('cabang', 'fotoMushala', cabangIds)
    ]);

    return cabangs.map(cabang => {
      const pimpinanCabang = cabang.staff.find(s => s.id === cabang.ketuaCabangId)?.name || '-';
      const pjMuadalah = cabang.staff.find(s => s.id === cabang.ketuaMuadalahId)?.name || '-';

      // Personel Breakdown
      let pendidikLK = 0;
      let pendidikPR = 0;
      let kependidikanLK = 0;
      let kependidikanPR = 0;

      let guruMatematika = 0;
      let guruIndo = 0;
      let guruInggris = 0;
      let guruIpa = 0;
      let guruPkn = 0;

      cabang.staff.forEach(s => {
        const isPR = s.jenisKelamin === 'P' || s.jenisKelamin === 'Perempuan';
        const isPendidik = s.position?.includes('Pengajar') || s.position?.includes('Guru') || s.position?.includes('Ustadz') || (s.mapelUmum && s.mapelUmum.length > 0);
        
        if (isPendidik) {
          if (isPR) pendidikPR++;
          else pendidikLK++;
        } else {
          if (isPR) kependidikanPR++;
          else kependidikanLK++;
        }

        if (s.mapelUmum && Array.isArray(s.mapelUmum)) {
          if (s.mapelUmum.includes('Matematika')) guruMatematika++;
          if (s.mapelUmum.includes('Bahasa Indonesia')) guruIndo++;
          if (s.mapelUmum.includes('Bahasa Inggris')) guruInggris++;
          if (s.mapelUmum.includes('IPA')) guruIpa++;
          if (s.mapelUmum.includes('PKn')) guruPkn++;
        }
      });

      // Siswa Breakdown
      let hazirlik = 0;
      let hafizlik = 0;
      let ibtidai = 0;
      let ihzari = 0;

      let tingkat7 = 0;
      let tingkat8 = 0;
      let tingkat9 = 0;
      let tingkat10 = 0;
      let tingkat11 = 0;
      let tingkat12 = 0;
      let lulus = 0;
      let sekolahLain = 0;

      const siswaStatsByGrup: Record<string, {
        totalSiswa: number;
        tingkat: {
          tingkat7: number;
          tingkat8: number;
          tingkat9: number;
          tingkat10: number;
          tingkat11: number;
          tingkat12: number;
          lulus: number;
          sekolahLain: number;
        }
      }> = {};

      cabang.students.forEach(st => {
        if (!st.isActive) return;

        const groupKey = resolveDaimiGroupKey(st, masterJenisNormList);

        if (groupKey.includes('HAZIRLIK') || groupKey.includes('HQ')) hazirlik++;
        else if (groupKey.includes('HAFIZLIK') || groupKey.includes('TAHFIZ') || groupKey.includes('HAFIZ')) hafizlik++;
        else if (groupKey.includes('IBTIDAI') || groupKey.includes('IBTIDA')) ibtidai++;
        else if (groupKey.includes('IHZARI')) ihzari++;

        if (!siswaStatsByGrup[groupKey]) {
          siswaStatsByGrup[groupKey] = {
            totalSiswa: 0,
            tingkat: { tingkat7: 0, tingkat8: 0, tingkat9: 0, tingkat10: 0, tingkat11: 0, tingkat12: 0, lulus: 0, sekolahLain: 0 }
          };
        }
        siswaStatsByGrup[groupKey].totalSiswa++;

        // Siswa Muadalah harus terdaftar di rombel kelas (kelasId & kelas) tingkat 7 s/d 12
        let detectedTingkat = '';
        if (st.siswaFormal && st.siswaFormal.kelasId && st.siswaFormal.kelas) {
          const rawT = String(st.siswaFormal.kelas.tingkat || st.siswaFormal.kelas.name || '').toUpperCase().trim();
          if (rawT.includes('12') || rawT.includes('XII')) detectedTingkat = '12';
          else if (rawT.includes('11') || rawT.includes('XI')) detectedTingkat = '11';
          else if (rawT.includes('10') || rawT.includes('X')) detectedTingkat = '10';
          else if (rawT.includes('9') || rawT.includes('IX')) detectedTingkat = '9';
          else if (rawT.includes('8') || rawT.includes('VIII')) detectedTingkat = '8';
          else if (rawT.includes('7') || rawT.includes('VII')) detectedTingkat = '7';
        }

        if (detectedTingkat === '7') {
          tingkat7++;
          siswaStatsByGrup[groupKey].tingkat.tingkat7++;
        } else if (detectedTingkat === '8') {
          tingkat8++;
          siswaStatsByGrup[groupKey].tingkat.tingkat8++;
        } else if (detectedTingkat === '9') {
          tingkat9++;
          siswaStatsByGrup[groupKey].tingkat.tingkat9++;
        } else if (detectedTingkat === '10') {
          tingkat10++;
          siswaStatsByGrup[groupKey].tingkat.tingkat10++;
        } else if (detectedTingkat === '11') {
          tingkat11++;
          siswaStatsByGrup[groupKey].tingkat.tingkat11++;
        } else if (detectedTingkat === '12') {
          tingkat12++;
          siswaStatsByGrup[groupKey].tingkat.tingkat12++;
        } else {
          // Tidak terdaftar di rombel kelas (atau diluar kelas 7 sampai 12) -> Non Muadalah
          sekolahLain++;
          siswaStatsByGrup[groupKey].tingkat.sekolahLain++;
        }
      });

      const targetObj = cabang.targetKuota && cabang.targetKuota.length > 0
        ? cabang.targetKuota[0]
        : {
            targetHazirlik: 0,
            targetHafizlik: 0,
            targetIbtidai: 0,
            targetIhzari: 0,
            targetTingkat7: 0,
            targetTingkat8: 0,
            targetTingkat9: 0,
            targetTingkat10: 0,
            targetTingkat11: 0,
            targetTingkat12: 0,
            targetNonMuadalah: 0,
          };

      const { students: _rawStudents, ...cabangClean } = cabang;

      return {
        ...cabangClean,
        hasFotoPlang: withPlang.has(cabang.id),
        hasFotoGedung: withGedung.has(cabang.id),
        hasFotoKelas: withKelas.has(cabang.id),
        hasFotoMushala: withMushala.has(cabang.id),
        pimpinanCabang,
        pjMuadalah,
        targetKuota: targetObj,
        personel: {
          pendidikLK,
          pendidikPR,
          kependidikanLK,
          kependidikanPR,
          totalLK: pendidikLK + kependidikanLK,
          totalPR: pendidikPR + kependidikanPR,
          guruMatematika,
          guruIndo,
          guruInggris,
          guruIpa,
          guruPkn,
          totalGuruMapel: guruMatematika + guruIndo + guruInggris + guruIpa + guruPkn
        },
        siswaStats: {
          totalSiswa: cabang.students.length,
          totalMuadalah: tingkat7 + tingkat8 + tingkat9 + tingkat10 + tingkat11 + tingkat12,
          totalNonMuadalah: sekolahLain,
          grup: { hazirlik, hafizlik, ibtidai, ihzari },
          tingkat: { tingkat7, tingkat8, tingkat9, tingkat10, tingkat11, tingkat12, lulus, sekolahLain },
          byGrup: siswaStatsByGrup
        }
      };
    });
  }

  async createCabang(data: any, user?: any) {
    if (user) {
      if (user.scope === 'CABANG') {
        throw new ForbiddenException('Anda tidak memiliki akses untuk menambah cabang.');
      }
      if (user.scope === 'WILAYAH') {
        data.wilayahId = user.wilayahId;
      }
    }
    const kodeCabang = data.kode || (await this.generateNextKodeCabang());

    let namaYayasan = data.namaYayasan || null;
    let ketuaYayasan = data.ketuaYayasan || null;
    if (data.yayasanId) {
      const y = await this.prisma.yayasan.findUnique({ where: { id: data.yayasanId } });
      if (y) {
        namaYayasan = y.nama;
        ketuaYayasan = y.ketua || ketuaYayasan;
      }
    }

    const result = await this.prisma.cabang.create({
      data: {
        kode: kodeCabang,
        name: data.name,
        isActive: typeof data.isActive === 'boolean' ? data.isActive : true,
        wilayahId: data.wilayahId || null,
        nameGlodemy: data.nameGlodemy || null,
        nameResmi: data.nameResmi || null,
        nomorWaCabang: data.nomorWaCabang || data.nomor_wa_cabang || null,
        kapasitasSantri: typeof data.kapasitasSantri === 'number' ? data.kapasitasSantri : parseInt(data.kapasitasSantri || 0, 10),
        totalSantriManual: typeof data.totalSantriManual === 'number' ? data.totalSantriManual : parseInt(data.totalSantriManual || 0, 10),
        ketuaCabangId: data.ketuaCabangId || null,
        ketuaMuadalahId: data.ketuaMuadalahId || null,
        ketuaIslerId: data.ketuaIslerId || null,
        namaYayasan,
        ketuaYayasan,
        statusIjop: data.statusIjop || 'Belum Ada IJOP',
        fileIjopUrl: data.fileIjopUrl || null,
        yayasanId: data.yayasanId || null,
        alamatProvId: data.alamatProvId || null,
        alamatProvName: data.alamatProvName || null,
        alamatKabId: data.alamatKabId || null,
        alamatKabName: data.alamatKabName || null,
        alamatKecId: data.alamatKecId || null,
        alamatKecName: data.alamatKecName || null,
        alamatKelId: data.alamatKelId || null,
        alamatKelName: data.alamatKelName || null,
        alamatJalan: data.alamatJalan || null,
        alamatNegara: data.alamatNegara || null,
        countryId: data.countryId || null,
        urlGoogleMaps: data.urlGoogleMaps || null,
        statusTanah: data.statusTanah || null,
        statusBangunan: data.statusBangunan || null
      } 
    });
    if (user) {
      await this.auditLogService.log('CREATE', 'CABANG', result.id, result.name, user, `Menambahkan cabang baru "${result.name}"`);
    }
    return result;
  }

  async updateCabang(id: string, data: any, user?: any) {
    if (user) {
      const existingCabang = await this.checkCabangAccess(id, user);
      if (user.scope === 'WILAYAH') data.wilayahId = user.wilayahId;
      if (user.scope === 'CABANG') data.wilayahId = existingCabang.wilayahId;
    }

    let namaYayasan = data.namaYayasan !== undefined ? (data.namaYayasan || null) : undefined;
    let ketuaYayasan = data.ketuaYayasan !== undefined ? (data.ketuaYayasan || null) : undefined;
    if (data.yayasanId) {
      const y = await this.prisma.yayasan.findUnique({ where: { id: data.yayasanId } });
      if (y) {
        namaYayasan = y.nama;
        ketuaYayasan = y.ketua || ketuaYayasan;
      }
    }

    const result = await this.prisma.cabang.update({
      where: { id },
      data: {
        kode: data.kode !== undefined ? (data.kode || null) : undefined,
        name: data.name,
        isActive: typeof data.isActive === 'boolean' ? data.isActive : undefined,
        wilayahId: data.wilayahId || null,
        nameGlodemy: data.nameGlodemy || null,
        nameResmi: data.nameResmi || null,
        nomorWaCabang: data.nomorWaCabang !== undefined ? (data.nomorWaCabang || null) : (data.nomor_wa_cabang !== undefined ? (data.nomor_wa_cabang || null) : undefined),
        kapasitasSantri: typeof data.kapasitasSantri === 'number' ? data.kapasitasSantri : parseInt(data.kapasitasSantri || 0, 10),
        totalSantriManual: typeof data.totalSantriManual === 'number' ? data.totalSantriManual : parseInt(data.totalSantriManual || 0, 10),
        ketuaCabangId: data.ketuaCabangId || null,
        ketuaMuadalahId: data.ketuaMuadalahId || null,
        ketuaIslerId: data.ketuaIslerId || null,
        namaYayasan,
        ketuaYayasan,
        statusIjop: data.statusIjop !== undefined ? (data.statusIjop || 'Belum Ada IJOP') : undefined,
        fileIjopUrl: data.fileIjopUrl !== undefined ? (data.fileIjopUrl || null) : undefined,
        yayasanId: data.yayasanId !== undefined ? (data.yayasanId || null) : undefined,
        alamatProvId: data.alamatProvId || null,
        alamatProvName: data.alamatProvName || null,
        alamatKabId: data.alamatKabId || null,
        alamatKabName: data.alamatKabName || null,
        alamatKecId: data.alamatKecId || null,
        alamatKecName: data.alamatKecName || null,
        alamatKelId: data.alamatKelId || null,
        alamatKelName: data.alamatKelName || null,
        alamatJalan: data.alamatJalan || null,
        alamatNegara: data.alamatNegara !== undefined ? (data.alamatNegara || null) : undefined,
        countryId: data.countryId !== undefined ? (data.countryId || null) : undefined,
        urlGoogleMaps: data.urlGoogleMaps || null,
        statusTanah: data.statusTanah || null,
        statusBangunan: data.statusBangunan || null
      } 
    });
    if (user) {
      await this.auditLogService.log('UPDATE', 'CABANG', result.id, result.name, user, `Memperbarui data cabang "${result.name}"`);
    }
    return result;
  }

  async deleteCabang(id: string, user?: any) {
    if (user) {
      if (user.scope === 'CABANG') {
        throw new ForbiddenException('Anda tidak memiliki akses untuk menghapus cabang.');
      }
      await this.checkCabangAccess(id, user);
    }
    const result = await this.prisma.cabang.delete({ where: { id } });
    if (user) {
      await this.auditLogService.log('DELETE', 'CABANG', result.id, result.name, user, `Menghapus cabang "${result.name}"`);
    }
    return result;
  }

  async deleteAllCabang(user: any) {
    if (user.scope !== 'GLOBAL') {
      throw new Error('Hanya admin yang dapat menghapus semua cabang');
    }
    
    return this.prisma.$transaction(async (tx) => {
      // Explicitly set cabangId to null in other tables if needed, 
      // though Prisma onDelete: SetNull should handle this at DB level.
      await tx.kelas.updateMany({
        data: { cabangId: null }
      });

      await tx.staff.updateMany({
        data: { cabangId: null }
      });
      
      await tx.student.updateMany({
        data: { cabangId: null }
      });

      return tx.cabang.deleteMany();
    });
  }

  async getWilayah(includeInactive = false) {
    return this.prisma.wilayah.findMany({
      where: includeInactive ? {} : { isActive: true }
    });
  }

  async toggleCabangActive(id: string, isActive: boolean, user?: any) {
    if (user && user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya admin global yang dapat mengubah status aktif cabang.');
    }
    const result = await this.prisma.cabang.update({ where: { id }, data: { isActive } });
    if (user) {
      await this.auditLogService.log('UPDATE', 'CABANG', result.id, result.name, user, `Mengubah status cabang "${result.name}" menjadi ${isActive ? 'Aktif' : 'Nonaktif'}`);
    }
    return result;
  }

  async toggleWilayahActive(id: string, isActive: boolean, user?: any) {
    if (user && user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya admin global yang dapat mengubah status aktif wilayah.');
    }
    const result = await this.prisma.wilayah.update({ where: { id }, data: { isActive } });
    if (user) {
      await this.auditLogService.log('UPDATE', 'WILAYAH', result.id, result.name, user, `Mengubah status wilayah "${result.name}" menjadi ${isActive ? 'Aktif' : 'Nonaktif'}`);
    }
    return result;
  }

  async createWilayah(data: { name: string }, user?: any) {
    if (user && user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya admin global yang dapat menambah wilayah.');
    }
    const result = await this.prisma.wilayah.create({ data });
    if (user) {
      await this.auditLogService.log('CREATE', 'WILAYAH', result.id, result.name, user, `Menambahkan wilayah baru "${result.name}"`);
    }
    return result;
  }

  async updateWilayah(id: string, data: { name: string }, user?: any) {
    if (user && user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya admin global yang dapat mengubah wilayah.');
    }
    const result = await this.prisma.wilayah.update({ where: { id }, data });
    if (user) {
      await this.auditLogService.log('UPDATE', 'WILAYAH', result.id, result.name, user, `Memperbarui data wilayah "${result.name}"`);
    }
    return result;
  }

  async updateWilayahProfile(id: string, data: { ketuaMuadalahName?: string; ketuaMuadalahPhone?: string }, user?: any) {
    if (user && user.scope !== 'GLOBAL' && user.wilayahId !== id) {
      throw new ForbiddenException('Anda tidak memiliki akses untuk memperbarui profil wilayah ini.');
    }
    const result = await (this.prisma.wilayah as any).update({ 
      where: { id }, 
      data: {
        ketuaMuadalahName: data.ketuaMuadalahName || null,
        ketuaMuadalahPhone: data.ketuaMuadalahPhone || null
      }
    });
    return result;
  }

  async deleteWilayah(id: string, user?: any) {
    if (user && user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya admin global yang dapat menghapus wilayah.');
    }
    const result = await this.prisma.wilayah.delete({ where: { id } });
    if (user) {
      await this.auditLogService.log('DELETE', 'WILAYAH', result.id, result.name, user, `Menghapus wilayah "${result.name}"`);
    }
    return result;
  }

  async deleteAllWilayah(user: any) {
    if (user.scope !== 'GLOBAL') {
      throw new Error('Hanya admin yang dapat menghapus semua wilayah');
    }
    
    return this.prisma.$transaction(async (tx) => {
      await tx.cabang.updateMany({
        data: { wilayahId: null }
      });

      await tx.staff.updateMany({
        data: { wilayahId: null }
      });
      
      await tx.student.updateMany({
        data: { wilayahId: null }
      });

      return tx.wilayah.deleteMany();
    });
  }

  async getCabangProfile(id: string, user?: any) {
    if (user) await this.checkCabangAccess(id, user);
    const cabang = await this.prisma.cabang.findUnique({
      where: { id },
      include: {
        country: true,
        yayasan: {
          include: {
            wilayah: { select: { id: true, name: true } },
            country: { select: { id: true, name: true, code: true } }
          }
        }
      },
      omit: CABANG_PHOTOS_OPT_IN
    });
    if (!cabang) throw new Error('Cabang tidak ditemukan');

    // totalSantriOtomatis
    const totalSantriOtomatis = await this.prisma.student.count({
      where: { cabangId: id, isActive: true }
    });

    // grupDaimiOtomatis
    const grupDaimiGroups = await this.prisma.student.groupBy({
      by: ['grupDaimi'],
      _count: { id: true },
      where: { cabangId: id, isActive: true }
    });
    const grupDaimiOtomatis = grupDaimiGroups.map(g => ({
      name: g.grupDaimi || 'Belum Ditentukan',
      value: g._count.id
    }));

    // kelas7sd12
    const siswaFormalList = await this.prisma.siswaFormal.findMany({
      where: { student: { cabangId: id, isActive: true } },
      include: { kelas: true }
    });

    let kelas7sd12 = 0;
    siswaFormalList.forEach(sf => {
      if (sf.kelasId && sf.kelas) {
        const t = String(sf.kelas.tingkat || sf.kelas.name || '').toUpperCase().trim();
        if (t && (t.includes('7') || t.includes('8') || t.includes('9') || t.includes('10') || t.includes('11') || t.includes('12') || t.includes('VII') || t.includes('VIII') || t.includes('IX') || t.includes('X') || t.includes('XI') || t.includes('XII'))) {
          kelas7sd12++;
        }
      }
    });

    // nonMuadalahOtomatis (Santri aktif diluar rombel kelas 7-12)
    const nonMuadalahOtomatis = Math.max(0, totalSantriOtomatis - kelas7sd12);

    // Fetch teachers (Guru) for this branch
    const staffList = await this.prisma.staff.findMany({
      where: { cabangId: id }
    });

    return {
      ...cabang,
      totalSantriOtomatis,
      nonMuadalahOtomatis,
      grupDaimiOtomatis,
      kelas7sd12,
      staffList
    };
  }

  async updateCabangProfile(id: string, data: any, user?: any) {
    if (user) await this.checkCabangAccess(id, user);
    // Foto lama dimuat untuk perbandingan (objek MinIO yang diganti dibersihkan).
    // Form Profil Cabang selalu mengirim semua foto yang dimuatnya, jadi foto yang
    // kosong/tidak dikirim berarti dihapus (perilaku lama dipertahankan).
    const current = await this.prisma.cabang.findUnique({ where: { id }, omit: CABANG_PHOTOS_OPT_IN });
    let namaYayasan = data.namaYayasan !== undefined ? (data.namaYayasan || null) : undefined;
    let ketuaYayasan = data.ketuaYayasan !== undefined ? (data.ketuaYayasan || null) : undefined;
    if (data.yayasanId) {
      const y = await this.prisma.yayasan.findUnique({ where: { id: data.yayasanId } });
      if (y) {
        namaYayasan = y.nama;
        ketuaYayasan = y.ketua || ketuaYayasan;
      }
    }

    const result = await applyImageFields(this.minio, {
      input: Object.fromEntries(CABANG_PHOTO_FIELDS.map(f => [f, data[f]])),
      current,
      keyPrefix: `cabang/${id}`,
      fields: CABANG_PHOTO_FIELDS,
      emptyMeans: 'clear',
      write: photos => this.prisma.cabang.update({
      where: { id },
      data: {
        nameGlodemy: data.nameGlodemy,
        nameResmi: data.nameResmi,
        nomorWaCabang: data.nomorWaCabang !== undefined ? (data.nomorWaCabang || null) : (data.nomor_wa_cabang !== undefined ? (data.nomor_wa_cabang || null) : undefined),
        kapasitasSantri: typeof data.kapasitasSantri === 'number' ? data.kapasitasSantri : parseInt(data.kapasitasSantri || 0, 10),
        totalSantriManual: typeof data.totalSantriManual === 'number' ? data.totalSantriManual : parseInt(data.totalSantriManual || 0, 10),
        ketuaCabangId: data.ketuaCabangId || null,
        ketuaMuadalahId: data.ketuaMuadalahId || null,
        ketuaIslerId: data.ketuaIslerId || null,
        namaYayasan,
        ketuaYayasan,
        statusIjop: data.statusIjop !== undefined ? (data.statusIjop || 'Belum Ada IJOP') : undefined,
        fileIjopUrl: data.fileIjopUrl !== undefined ? (data.fileIjopUrl || null) : undefined,
        yayasanId: data.yayasanId !== undefined ? (data.yayasanId || null) : undefined,
        countryId: data.countryId !== undefined ? (data.countryId || null) : undefined,
        alamatProvId: data.alamatProvId || null,
        alamatProvName: data.alamatProvName || null,
        alamatKabId: data.alamatKabId || null,
        alamatKabName: data.alamatKabName || null,
        alamatKecId: data.alamatKecId || null,
        alamatKecName: data.alamatKecName || null,
        alamatKelId: data.alamatKelId || null,
        alamatKelName: data.alamatKelName || null,
        alamatJalan: data.alamatJalan || null,
        alamatNegara: data.alamatNegara !== undefined ? (data.alamatNegara || null) : undefined,
        urlGoogleMaps: data.urlGoogleMaps || null,
        statusTanah: data.statusTanah || null,
        statusBangunan: data.statusBangunan || null,
        ...photos
      }
      })
    });
    if (user) {
      await this.auditLogService.log('UPDATE', 'CABANG', result.id, result.name, user, `Memperbarui profil cabang "${result.name}"`);
    }
    return result;
  }

  async uploadCabangIjop(id: string, file: Express.Multer.File, user: any) {
    await this.checkCabangAccess(id, user);

    if (!file) {
      throw new BadRequestException('File berkas IJOP wajib diunggah.');
    }

    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    const allowed = ['.pdf', '.jpg', '.jpeg', '.png', '.webp'];
    const allowedMimes = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!allowed.includes(ext) || !allowedMimes.includes(mime)) {
      throw new BadRequestException(
        `Format berkas tidak didukung (${ext || mime || 'unknown'}). Harap gunakan file PDF atau Gambar (JPG/PNG/WEBP).`,
      );
    }

    const filename = `ijop_${id.slice(0, 8)}_${Date.now()}_${Math.random().toString(36).substring(2, 8)}${ext}`;
    const objectKey = `cabang-ijop/${filename}`;

    try {
      await this.minio.uploadBuffer(objectKey, file.buffer, file.mimetype);
    } catch (err) {
      console.warn('MinIO upload warning (cabang-ijop), falling back to local storage:', err);
      const localDir = path.resolve(process.cwd(), 'uploads/cabang-ijop');
      if (!fs.existsSync(localDir)) {
        fs.mkdirSync(localDir, { recursive: true });
      }
      fs.writeFileSync(path.join(localDir, filename), file.buffer);
    }

    const sizeKb = Math.round(file.size / 1024);
    const ukuranDokumen = sizeKb > 1024 ? `${(sizeKb / 1024).toFixed(1)} MB` : `${sizeKb} KB`;

    return {
      url: `/uploads/cabang-ijop/${filename}`,
      filename: file.originalname,
      ukuranDokumen,
    };
  }

  async getCountries() {
    try {
      const response = await fetch(
        'https://api.restcountries.com/countries/v5?q=indonesia',
        { headers: { 'Authorization': `Bearer ${process.env.RESTCOUNTRIES_API_KEY || ''}` } }
      );
      if (!response.ok) {
        throw new Error('Failed to fetch countries');
      }
      return await response.json();
    } catch (e) {
      return {
        data: {
          objects: [
            { names: { common: 'Indonesia' } },
            { names: { common: 'Malaysia' } }
          ]
        }
      };
    }
  }

  // ===== Permohonan Cabang =====

  async ajukanCabang(data: any, user: any) {
    if (user.scope !== 'WILAYAH' && user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya user Wilayah dan Pusat yang dapat mengajukan cabang baru.');
    }
    const wilayahId = user.scope === 'WILAYAH' ? user.wilayahId : (data.wilayahId || user.wilayahId);
    if (!wilayahId) {
      throw new BadRequestException('Wilayah wajib diisi.');
    }

    const permohonan = await (this.prisma as any).permohonanCabang.create({
      data: {
        wilayahId,
        namaCabangUsulan: data.namaCabangUsulan || data.name,
        alamatJalan: data.alamatJalan || null,
        alamatKabName: data.alamatKabName || null,
        alamatProvName: data.alamatProvName || null,
        kapasitasSantri: parseInt(data.kapasitasSantri || 0, 10),
        alasan: data.alasan || null,
        status: 'PENDING',
        createdById: user.id
      },
      include: { wilayah: true, createdBy: true }
    });

    await this.auditLogService.log('CREATE', 'PERMOHONAN_CABANG', permohonan.id, permohonan.namaCabangUsulan, user, `Mengajukan permohonan cabang baru "${permohonan.namaCabangUsulan}"`);
    return permohonan;
  }

  async getPermohonanCabang(user: any) {
    let whereClause: any = {};
    if (user.scope === 'WILAYAH') {
      whereClause = { wilayahId: user.wilayahId };
    } else if (user.scope === 'CABANG') {
      whereClause = { createdById: user.id };
    }

    return (this.prisma as any).permohonanCabang.findMany({
      where: whereClause,
      include: {
        wilayah: true,
        createdBy: { select: { id: true, username: true, operatorName: true } },
        approvedBy: { select: { id: true, username: true, operatorName: true } }
      },
      orderBy: { createdAt: 'desc' }
    });
  }

  async approveCabang(id: string, body: { namaCabangFinal?: string; catatanAdmin?: string }, user: any) {
    if (user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya Admin Pusat (GLOBAL) yang berhak menyetujui permohonan cabang.');
    }
    const permohonan = await (this.prisma as any).permohonanCabang.findUnique({ where: { id } });
    if (!permohonan) throw new NotFoundException('Permohonan cabang tidak ditemukan.');
    if (permohonan.status !== 'PENDING') throw new BadRequestException('Permohonan ini sudah diproses.');

    const finalName = body.namaCabangFinal || permohonan.namaCabangUsulan;

    const kodeCabang = await this.generateNextKodeCabang();

    const cabangBaru = await this.prisma.cabang.create({
      data: {
        kode: kodeCabang,
        name: finalName,
        wilayahId: permohonan.wilayahId,
        alamatJalan: permohonan.alamatJalan,
        alamatKabName: permohonan.alamatKabName,
        alamatProvName: permohonan.alamatProvName,
        kapasitasSantri: permohonan.kapasitasSantri
      }
    });

    const updated = await (this.prisma as any).permohonanCabang.update({
      where: { id },
      data: {
        status: 'APPROVED',
        approvedById: user.id,
        catatanAdmin: body.catatanAdmin || null,
        cabangCreatedId: cabangBaru.id
      },
      include: { wilayah: true }
    });

    await this.auditLogService.log('APPROVE', 'PERMOHONAN_CABANG', updated.id, finalName, user, `Menyetujui permohonan cabang "${finalName}" -> Cabang ID: ${cabangBaru.id}`);
    return { permohonan: updated, cabang: cabangBaru };
  }

  async rejectCabang(id: string, body: { catatanAdmin?: string }, user: any) {
    if (user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya Admin Pusat (GLOBAL) yang berhak menolak permohonan cabang.');
    }
    const permohonan = await (this.prisma as any).permohonanCabang.findUnique({ where: { id } });
    if (!permohonan) throw new NotFoundException('Permohonan cabang tidak ditemukan.');
    if (permohonan.status !== 'PENDING') throw new BadRequestException('Permohonan ini sudah diproses.');

    const updated = await (this.prisma as any).permohonanCabang.update({
      where: { id },
      data: {
        status: 'REJECTED',
        approvedById: user.id,
        catatanAdmin: body.catatanAdmin || 'Permohonan ditolak oleh Admin Pusat.'
      }
    });

    await this.auditLogService.log('REJECT', 'PERMOHONAN_CABANG', updated.id, permohonan.namaCabangUsulan, user, `Menolak permohonan cabang "${permohonan.namaCabangUsulan}"`);
    return updated;
  }

  async updateTargetKuota(cabangId: string, data: any, user?: any) {
    const cabang = await this.prisma.cabang.findUnique({ where: { id: cabangId } });
    if (!cabang) throw new NotFoundException('Cabang tidak ditemukan');

    if (user?.scope === 'WILAYAH' && user.wilayahId && cabang.wilayahId !== user.wilayahId) {
      throw new ForbiddenException('Akses ditolak: cabang di luar wilayah binaan Anda.');
    }

    const tahunAjaran = data.tahunAjaran || '2026/2027';

    const updatedTarget = await this.prisma.targetKuotaCabang.upsert({
      where: {
        cabangId_tahunAjaran: {
          cabangId,
          tahunAjaran,
        }
      },
      update: {
        targetHazirlik: Number(data.targetHazirlik) || 0,
        targetHafizlik: Number(data.targetHafizlik) || 0,
        targetIbtidai: Number(data.targetIbtidai) || 0,
        targetIhzari: Number(data.targetIhzari) || 0,
        targetTingkat7: Number(data.targetTingkat7) || 0,
        targetTingkat8: Number(data.targetTingkat8) || 0,
        targetTingkat9: Number(data.targetTingkat9) || 0,
        targetTingkat10: Number(data.targetTingkat10) || 0,
        targetTingkat11: Number(data.targetTingkat11) || 0,
        targetTingkat12: Number(data.targetTingkat12) || 0,
        targetNonMuadalah: Number(data.targetNonMuadalah) || 0,
      },
      create: {
        cabangId,
        tahunAjaran,
        targetHazirlik: Number(data.targetHazirlik) || 0,
        targetHafizlik: Number(data.targetHafizlik) || 0,
        targetIbtidai: Number(data.targetIbtidai) || 0,
        targetIhzari: Number(data.targetIhzari) || 0,
        targetTingkat7: Number(data.targetTingkat7) || 0,
        targetTingkat8: Number(data.targetTingkat8) || 0,
        targetTingkat9: Number(data.targetTingkat9) || 0,
        targetTingkat10: Number(data.targetTingkat10) || 0,
        targetTingkat11: Number(data.targetTingkat11) || 0,
        targetTingkat12: Number(data.targetTingkat12) || 0,
        targetNonMuadalah: Number(data.targetNonMuadalah) || 0,
      }
    });

    if (user) {
      await this.auditLogService.log(
        'UPDATE',
        'TARGET_KUOTA_CABANG',
        cabangId,
        cabang.name,
        user,
        `Mengubah target kuota cabang "${cabang.name}" (Tahun Ajaran ${tahunAjaran})`
      );
    }

    return updatedTarget;
  }

  async importTargetKuota(data: any[], user?: any) {
    const allCabang = await this.prisma.cabang.findMany({ select: { id: true, name: true, nameGlodemy: true, nameResmi: true } });
    const cabangMap = new Map<string, string>();
    
    for (const c of allCabang) {
      if (c.name) cabangMap.set(c.name.toLowerCase().trim(), c.id);
      if (c.nameGlodemy) cabangMap.set(c.nameGlodemy.toLowerCase().trim(), c.id);
      if (c.nameResmi) cabangMap.set(c.nameResmi.toLowerCase().trim(), c.id);
    }

    const updatedList = [];
    const tahunAjaran = '2026/2027';

    for (const row of data) {
      const rawName = String(row['Nama Cabang'] || row['Nama'] || row['Cabang'] || '').toLowerCase().trim();
      if (!rawName) continue;

      const cabangId = cabangMap.get(rawName);
      if (!cabangId) continue;

      const targetObj = {
        targetHazirlik: Number(row['Hazirlik'] || row['Target Hazirlik'] || 0) || 0,
        targetHafizlik: Number(row['Hafizlik'] || row['Target Hafizlik'] || 0) || 0,
        targetIbtidai: Number(row['Ibtidai'] || row['Target Ibtidai'] || 0) || 0,
        targetIhzari: Number(row['Ihzari'] || row['Target Ihzari'] || 0) || 0,
        targetTingkat7: Number(row['Tingkat 7'] || row['Target Tingkat 7'] || 0) || 0,
        targetTingkat8: Number(row['Tingkat 8'] || row['Target Tingkat 8'] || 0) || 0,
        targetTingkat9: Number(row['Tingkat 9'] || row['Target Tingkat 9'] || 0) || 0,
        targetTingkat10: Number(row['Tingkat 10'] || row['Target Tingkat 10'] || 0) || 0,
        targetTingkat11: Number(row['Tingkat 11'] || row['Target Tingkat 11'] || 0) || 0,
        targetTingkat12: Number(row['Tingkat 12'] || row['Target Tingkat 12'] || 0) || 0,
        targetNonMuadalah: Number(row['Non Muadalah'] || row['Target Non Muadalah'] || 0) || 0,
      };

      const rawKapasitas = row['Kapasitas Cabang'] ?? row['Kapasitas Santri'] ?? row['Kapasitas'];
      if (rawKapasitas !== undefined && rawKapasitas !== null && rawKapasitas !== '') {
        const kap = Number(rawKapasitas);
        if (!isNaN(kap)) {
          await this.prisma.cabang.update({
            where: { id: cabangId },
            data: { kapasitasSantri: kap }
          });
        }
      }

      const res = await this.prisma.targetKuotaCabang.upsert({
        where: { cabangId_tahunAjaran: { cabangId, tahunAjaran } },
        update: targetObj,
        create: { cabangId, tahunAjaran, ...targetObj }
      });
      updatedList.push(res);
    }

    if (user) {
      await this.auditLogService.log(
        'UPDATE',
        'TARGET_KUOTA_CABANG',
        'IMPORT_BULK',
        'Bulk Import Target Kuota',
        user,
        `Mengisi target kuota cabang secara massal (${updatedList.length} cabang ter-update)`
      );
    }

    return { count: updatedList.length, success: true };
  }
}
