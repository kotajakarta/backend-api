import { Injectable, BadRequestException, Inject, ForbiddenException, NotFoundException, ConflictException } from '@nestjs/common';
import { StatusPool } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { AuditLogService } from '../../audit-log/audit-log.service.js';
import { normalizeTurkish, sanitizeTurkishDeep } from '../../../common/utils/turkish-char.util.js';
import { MinioService } from '../../../common/minio/minio.service.js';
import { RedisService } from '../../../common/redis/redis.service.js';
import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';

// Jenis dokumen yang didukung
export const DOKUMEN_JENIS = [
  'passfoto', 'kk', 'ijazah', 'akte', 'surat_mutasi',
  'rapor', 'skhun', 'surat_kesehatan', 'surat_domisili', 'lainnya'
] as const;
export type DokumenJenis = typeof DOKUMEN_JENIS[number];

// Pemetaan jenis dokumen → field biodata
const JENIS_TO_FIELD: Record<DokumenJenis, string> = {
  passfoto:         'fotoUrl',
  kk:               'kkUrl',
  ijazah:           'ijazahUrl',
  akte:             'akteUrl',
  surat_mutasi:     'suratMutasiUrl',
  rapor:            'raporUrl',
  skhun:            'skhunUrl',
  surat_kesehatan:  'suratKesehatanUrl',
  surat_domisili:   'suratDomisiliUrl',
  lainnya:          'dokumenLainUrl',
};

type JenisDaftarUlang = 'LAMA' | 'BARU';

@Injectable()
export class StudentService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditLogService) private readonly auditLogService: AuditLogService,
    @Inject(MinioService) private readonly minioService: MinioService,
    @Inject(RedisService) private readonly redisService: RedisService
  ) {}


  async checkDuplicate({ nik, nisn, excludeStudentId }: { nik?: string; nisn?: string; excludeStudentId?: string }) {
    let nikDuplicate: { exists: boolean; fullName?: string } = { exists: false };
    let nisnDuplicate: { exists: boolean; fullName?: string } = { exists: false };

    if (nik && nik.trim()) {
      const cleanNik = nik.trim();
      const where: any = { nik: cleanNik };
      if (excludeStudentId) {
        where.student = { id: { not: excludeStudentId } };
      }
      const existing = await this.prisma.biodata.findFirst({
        where,
        select: { fullName: true }
      });
      if (existing) {
        nikDuplicate = { exists: true, fullName: existing.fullName };
      }
    }

    if (nisn && nisn.trim()) {
      const cleanNisn = nisn.trim();
      const where: any = { nisn: cleanNisn };
      if (excludeStudentId) {
        where.student = { id: { not: excludeStudentId } };
      }
      const existing = await this.prisma.biodata.findFirst({
        where,
        select: { fullName: true }
      });
      if (existing) {
        nisnDuplicate = { exists: true, fullName: existing.fullName };
      }
    }

    return { nikDuplicate, nisnDuplicate };
  }

  private async validateIdentityNumbers(data: any, excludeStudentId?: string) {
    const { nik, noKk, nisn, nikAyah, statusHidupAyah, nikIbu, statusHidupIbu } = data;

    if (nik && nik.trim() !== '') {
      const cleanNik = nik.trim();
      if (!/^\d{16}$/.test(cleanNik)) {
        throw new BadRequestException('NIK Siswa harus 16 digit angka.');
      }
      const where: any = { nik: cleanNik };
      if (excludeStudentId) {
        where.student = { id: { not: excludeStudentId } };
      }
      const existing = await this.prisma.biodata.findFirst({
        where,
        select: { fullName: true }
      });
      if (existing) {
        throw new BadRequestException(`NIK sudah terpakai atas nama ${existing.fullName}`);
      }
    }

    if (noKk && noKk.trim() !== '' && !/^\d{16}$/.test(noKk.trim())) {
      throw new BadRequestException('Nomor KK harus 16 digit angka.');
    }

    if (nisn && nisn.trim() !== '') {
      const cleanNisn = nisn.trim();
      if (!/^\d{10}$/.test(cleanNisn)) {
        throw new BadRequestException('NISN harus 10 digit angka.');
      }
      const where: any = { nisn: cleanNisn };
      if (excludeStudentId) {
        where.student = { id: { not: excludeStudentId } };
      }
      const existing = await this.prisma.biodata.findFirst({
        where,
        select: { fullName: true }
      });
      if (existing) {
        throw new BadRequestException(`NISN sudah terpakai atas nama ${existing.fullName}`);
      }
    }

    if (nikAyah && statusHidupAyah !== 'Sudah Meninggal' && statusHidupAyah !== 'Wafat' && nikAyah.trim() !== '' && !/^\d{16}$/.test(nikAyah.trim())) {
      throw new BadRequestException('NIK Ayah harus 16 digit angka.');
    }

    if (nikIbu && statusHidupIbu !== 'Sudah Meninggal' && statusHidupIbu !== 'Wafat' && nikIbu.trim() !== '' && !/^\d{16}$/.test(nikIbu.trim())) {
      throw new BadRequestException('NIK Ibu harus 16 digit angka.');
    }
  }

  // Input <input type="date"> di browser menerima tahun 5-6 digit (mis. salah ketik "20111").
  // Postgres menyimpannya, tetapi Prisma membacanya kembali sebagai `Invalid Date` sehingga
  // data santri tidak bisa dibaca/diedit lagi. Tolak sejak awal dengan 400.
  private validateTanggal(data: any) {
    const fields: Record<string, string> = {
      tanggalLahir: 'Tanggal Lahir',
      tanggalLahirAyah: 'Tanggal Lahir Ayah',
      tanggalLahirIbu: 'Tanggal Lahir Ibu',
    };
    const tahunIni = new Date().getFullYear();
    for (const [key, label] of Object.entries(fields)) {
      const value = data[key];
      if (value === undefined || value === null || value === '') continue;
      const tanggal = new Date(value);
      const tahun = tanggal.getUTCFullYear();
      if (isNaN(tanggal.getTime()) || tahun < 1900 || tahun > tahunIni) {
        throw new BadRequestException(`${label} tidak valid. Tahun harus antara 1900 dan ${tahunIni}.`);
      }
    }
  }

  // Ubah nilai tanggal menjadi YYYY-MM-DD untuk audit log; nilai tidak valid dianggap kosong.
  private formatTanggalAudit(value: unknown): string | null {
    if (value === null || value === undefined || value === '') return null;
    const tanggal = value instanceof Date ? value : new Date(String(value));
    return isNaN(tanggal.getTime()) ? null : tanggal.toISOString().split('T')[0];
  }

  async createStudent(user: any, data: any) {
    if (user && user.scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin menambah data santri.');
    }
    data = sanitizeTurkishDeep(data);
    await this.validateIdentityNumbers(data);
    this.validateTanggal(data);

    const { 
      nisn, nik, noKk, nisLokal, noGlodemy, fullName, tempatLahir, tanggalLahir, jenisKelamin, kewarganegaraan,
      jumlahSaudara, anakKe,
      namaAyah, statusHidupAyah, nikAyah, tempatLahirAyah, tanggalLahirAyah, pekerjaanAyah, pendidikanAyah, penghasilanAyah,
      namaIbu, statusHidupIbu, nikIbu, tempatLahirIbu, tanggalLahirIbu, pekerjaanIbu, pendidikanIbu, penghasilanIbu,
      address, phone, 
      kontakDaruratNama, kontakDaruratTelp, kontakDaruratHubungan,
      wilayahId, cabangId, tanggalMasuk,
      jenisSiswa, grupDaimi, statusHafidz,
      alamatProvId, alamatProvName, alamatKabId, alamatKabName, alamatKecId, alamatKecName, alamatKelId, alamatKelName, alamatJalan,
      countrySpecificData
    } = data;

    // Cabang/wilayah tujuan tidak boleh dipercaya mentah dari client - turunkan dari scope
    // user yang login, sama seperti updateStudent.
    let targetCabangId = cabangId;
    let targetWilayahId = wilayahId;
    if (user && user.scope === 'CABANG') {
      targetCabangId = user.cabangId;
      targetWilayahId = user.wilayahId;
    } else if (user && user.scope === 'WILAYAH') {
      targetWilayahId = user.wilayahId;
      if (targetCabangId) {
        const targetCabang = await this.prisma.cabang.findUnique({ where: { id: targetCabangId } });
        if (!targetCabang || targetCabang.wilayahId !== user.wilayahId) {
          throw new ForbiddenException('Akses ditolak: Cabang tujuan berada di luar wilayah Anda.');
        }
      }
    }

    // determine initial pool status
    const initialStatus = (targetCabangId || targetWilayahId) ? StatusPool.AKTIF_CABANG : StatusPool.TERSEDIA;

    return this.prisma.$transaction(async (tx) => {
      const biodata = await tx.biodata.create({
        data: {
          nik: nik?.trim() ? nik.trim() : null,
          noKk: noKk?.trim() ? noKk.trim() : null,
          nisn: nisn?.trim() ? nisn.trim() : null,
          nisLokal: nisLokal?.trim() ? nisLokal.trim() : null,
          noGlodemy: noGlodemy?.trim() ? noGlodemy.trim() : null,
          fullName, tempatLahir,
          tanggalLahir: tanggalLahir ? new Date(tanggalLahir) : null,
          jenisKelamin, kewarganegaraan,
          jumlahSaudara: jumlahSaudara !== undefined && jumlahSaudara !== '' ? Number(jumlahSaudara) : null,
          anakKe: anakKe !== undefined && anakKe !== '' ? Number(anakKe) : null,
          namaAyah, statusHidupAyah, nikAyah, tempatLahirAyah,
          tanggalLahirAyah: tanggalLahirAyah ? new Date(tanggalLahirAyah) : null,
          pekerjaanAyah, pendidikanAyah, penghasilanAyah,
          namaIbu, statusHidupIbu, nikIbu, tempatLahirIbu,
          tanggalLahirIbu: tanggalLahirIbu ? new Date(tanggalLahirIbu) : null,
          pekerjaanIbu, pendidikanIbu, penghasilanIbu,
          address, phone,
          kontakDaruratNama, kontakDaruratTelp, kontakDaruratHubungan,
          alamatProvId, alamatProvName, alamatKabId, alamatKabName, alamatKecId, alamatKecName, alamatKelId, alamatKelName, alamatJalan,
          countrySpecificData: countrySpecificData || {}
        }
      });

      const student = await tx.student.create({
        data: {
          biodataId: biodata.id,
          wilayahId: targetWilayahId,
          cabangId: targetCabangId,
          statusPool: initialStatus,
          jenisSiswa: jenisSiswa || null,
          grupDaimi: grupDaimi || null,
          statusHafidz: statusHafidz || null,
          daftarUlangAt: data.daftarUlangAt || null,
          daftarUlangJenis: data.daftarUlangJenis || null,
          daftarUlangTahunAjaran: data.daftarUlangTahunAjaran || null,
          daftarUlangSemester: data.daftarUlangSemester || null,
        }
      });

      await this._processTempAndDocUrls(tx, biodata.id, data);

      await tx.riwayatPendidikan.create({
        data: {
          studentId: student.id,
          cabangId: targetCabangId || null,
          tanggalMasuk: tanggalMasuk ? new Date(tanggalMasuk) : new Date(),
        }
      });

      if (data.kelasId) {
        const targetKelas = await tx.kelas.findUnique({ where: { id: data.kelasId } });
        if (targetKelas) {
          await tx.siswaFormal.upsert({
            where: { studentId: student.id },
            update: { kelasId: targetKelas.id, tingkat: targetKelas.tingkat },
            create: {
              studentId: student.id,
              kelasId: targetKelas.id,
              tingkat: targetKelas.tingkat,
              nisn: nisn?.trim() ? nisn.trim() : null,
              nis: nisLokal?.trim() ? nisLokal.trim() : null,
              isVerval: data.isVerval ?? false
            }
          });
        }
      } else if (data.isVerval !== undefined) {
        await tx.siswaFormal.create({
          data: {
            studentId: student.id,
            isVerval: data.isVerval
          }
        });
      }

      if (user) {
        await this.auditLogService.log('CREATE', 'STUDENT', student.id, fullName || 'Siswa Baru', user, `Menambahkan siswa baru "${fullName}"`);
      }
      return student;
    });
  }

  async importStudents(user: any, data: any[]) {
    if (user && user.scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin mengimpor data santri.');
    }
    // NOTE: sengaja TIDAK dibungkus $transaction (dulu di-chunk 250 baris per
    // transaksi dengan timeout 300 detik — tanda transaksinya sudah pernah
    // kelamaan). Setiap baris Excel adalah record siswa independen, jadi tidak
    // butuh atomicity lintas baris. Cache wilayah/cabang/biodata dihitung sekali
    // untuk seluruh data (bukan per-chunk seperti sebelumnya), jadi query
    // pre-fetch justru lebih sedikit dari versi lama.
    try {
      const results = [];
      {
          // Pre-fetch caches
          const wilayahCache = new Map<string, string>();
          const cabangCache = new Map<string, string>();
          const biodataCache = new Map<string, any>();
          const studentCache = new Map<string, any>();

          const allWilayah = await this.prisma.wilayah.findMany();
          for (const w of allWilayah) {
            wilayahCache.set(w.name.toLowerCase(), w.id);
          }

          const allCabang = await this.prisma.cabang.findMany();
          for (const c of allCabang) {
            cabangCache.set(c.name.toLowerCase(), c.id);
          }

          const allNoGlodemy = [];
          const allNik = [];
          const allNisLokal = [];
          for (const rawRow of data) {
             let row: any = {};
             for (const [k, v] of Object.entries(rawRow)) {
                if (typeof k === 'string') {
                   row[k.toLowerCase().replace(/[^a-z0-9]/g, '')] = v;
                }
             }
             const getVal = (keys: string[], fallbackMatches?: string[]) => {
                for (const key of keys) {
                   const k2 = key.toLowerCase().replace(/[^a-z0-9]/g, '');
                   if (row[k2] !== undefined && row[k2] !== null && row[k2] !== '') return row[k2];
                }
                if (fallbackMatches) {
                   for (const [k, v] of Object.entries(row)) {
                      for (const match of fallbackMatches) {
                         if (k.includes(match) && v !== undefined && v !== null && v !== '') return v;
                      }
                   }
                }
                return '';
             }
             const g = String(getVal(['no_glodemy', 'noGlodemy', 'No Glodemy'], ['noglodemy', 'glodemy'])).trim();
             const n = String(getVal(['nik', 'NIK'])).trim();
             const nl = String(getVal(['nis_lokal', 'nisLokal', 'NIS Lokal', 'NISLokal'], ['nislokal', 'nissiswa'])).trim();
             if (g) allNoGlodemy.push(g);
             if (n) allNik.push(n);
             if (nl) allNisLokal.push(nl);
          }

          if (allNoGlodemy.length > 0 || allNik.length > 0 || allNisLokal.length > 0) {
            const existingBiodatas = await this.prisma.biodata.findMany({
               where: {
                  OR: [
                     { noGlodemy: { in: allNoGlodemy.length ? allNoGlodemy : ['__empty__'] } },
                     { nik: { in: allNik.length ? allNik : ['__empty__'] } },
                     { nisLokal: { in: allNisLokal.length ? allNisLokal : ['__empty__'] } }
                  ]
               },
               include: { student: true }
            });
            for (const b of existingBiodatas) {
               if (b.noGlodemy) biodataCache.set(`g:${b.noGlodemy}`, b);
               if (b.nik) biodataCache.set(`n:${b.nik}`, b);
               if (b.nisLokal) biodataCache.set(`nl:${b.nisLokal}`, b);
               if (b.student) studentCache.set(b.id, b.student);
            }
          }

          for (const rawRow of data) {
            // Normalize keys for easier matching
            const row: any = {};
            let hasData = false;
            for (const [k, v] of Object.entries(rawRow)) {
              if (typeof k === 'string') {
                const normalizedKey = k.toLowerCase().replace(/[^a-z0-9]/g, '');
                row[normalizedKey] = v;
                if (v !== null && v !== undefined && v !== '') {
                   hasData = true;
                }
              }
            }
            
            if (!hasData) continue;

            const getValue = (keys: string[], fallbackMatches?: string[]) => {
              for (const key of keys) {
                const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
                if (row[normalizedKey] !== undefined && row[normalizedKey] !== null && row[normalizedKey] !== '') {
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

            const noGlodemy = String(getValue(['no_glodemy', 'noGlodemy', 'No Glodemy'], ['noglodemy', 'glodemy'])).trim();
            const nik = String(getValue(['nik', 'NIK'])).trim() || null;
            const nisn = String(getValue(['nisn', 'NISN'])).trim() || null;
            const nisLokal = String(getValue(['nis_lokal', 'nisLokal', 'NIS Lokal', 'NISLokal'], ['nislokal'])).trim() || null;
            const tempatLahir = String(getValue(['tempat_lahir', 'tempatLahir', 'Tempat Lahir'], ['tempatlahir'])).trim() || null;
            const alamat = String(getValue(['alamat', 'address', 'Alamat', 'Address'])).trim() || null;
            const noHp = String(getValue(['no_hp', 'noHp', 'No HP', 'Phone', 'Telepon', 'no_telp', 'noTelp', 'No Telp'], ['nohp', 'telepon', 'phone', 'notelp', 'telp', 'hp'])).trim() || null;
            const namaIbu = String(getValue(['nama_ibu', 'namaIbu', 'Nama Ibu'], ['namaibu'])).trim() || null;
            const namaAyah = String(getValue(['nama_ayah', 'namaAyah', 'Nama Ayah'], ['namaayah'])).trim() || null;
            const asalSekolah = String(getValue(['asal_sekolah', 'asalSekolah', 'Asal Sekolah'], ['asalsekolah', 'sekolah'])).trim() || null;

            let fullNameRaw = getValue(
              ['nama_siswa', 'fullName', 'Nama Siswa', 'Nama Lengkap', 'Name', 'Nama', 'Nama Peserta Didik', 'Peserta Didik'],
              ['namasiswa', 'namalengkap', 'namapeserta', 'pesertadidik', 'nama', 'name', 'siswa']
            );
            const fullName = normalizeTurkish(String(fullNameRaw || 'Unknown').trim());
            
            let tanggalLahir = null;
            const rawTanggalLahir = getValue(['tanggal_lahir', 'tanggalLahir', 'Tanggal Lahir']);
            if (rawTanggalLahir) {
              const d = new Date(rawTanggalLahir);
              if (!isNaN(d.getTime())) {
                tanggalLahir = d;
              }
            }
            
            const jenisKelaminRaw = String(getValue(['jenis_kelamin', 'jenisKelamin', 'Jenis Kelamin'], ['jeniskelamin', 'jk', 'gender', 'sex'])).trim();
            let jenisKelamin = null;
            if (jenisKelaminRaw) {
              const jkLower = jenisKelaminRaw.toLowerCase();
              if (jkLower.startsWith('l') || jkLower.includes('laki') || jkLower === 'male' || jkLower === 'm') {
                jenisKelamin = 'L';
              } else if (jkLower.startsWith('p') || jkLower.includes('perempuan') || jkLower === 'female' || jkLower === 'f') {
                jenisKelamin = 'P';
              } else {
                jenisKelamin = jenisKelaminRaw;
              }
            }
            
            let wilayahId = user.scope === 'WILAYAH' ? user.wilayahId : null;
            const rawWilayah = getValue(['wilayah', 'Wilayah']);
            if (rawWilayah && !wilayahId) {
              const wilayahName = String(rawWilayah).trim();
              const wilayahKey = wilayahName.toLowerCase();
              
              if (wilayahCache.has(wilayahKey)) {
                wilayahId = wilayahCache.get(wilayahKey);
              } else {
                const w = await this.prisma.wilayah.create({ data: { name: wilayahName } });
                wilayahId = w.id;
                wilayahCache.set(wilayahKey, w.id);
              }
            }

            let cabangId = user.scope === 'CABANG' ? user.cabangId : null;
            const rawCabang = getValue(['cabang', 'Cabang']);
            if (rawCabang && !cabangId) {
              const cabangName = String(rawCabang).trim();
              const cabangKey = cabangName.toLowerCase();

              if (cabangCache.has(cabangKey)) {
                cabangId = cabangCache.get(cabangKey);
              } else {
                const c = await this.prisma.cabang.create({
                  data: {
                    name: cabangName,
                    wilayahId: wilayahId || null
                  }
                });
                cabangId = c.id;
                cabangCache.set(cabangKey, c.id);
              }
            }

            let existingBiodata = null;
            if (noGlodemy && biodataCache.has(`g:${noGlodemy}`)) {
              existingBiodata = biodataCache.get(`g:${noGlodemy}`);
            }
            if (!existingBiodata && nik && biodataCache.has(`n:${nik}`)) {
              existingBiodata = biodataCache.get(`n:${nik}`);
            }
            if (!existingBiodata && nisLokal && biodataCache.has(`nl:${nisLokal}`)) {
              existingBiodata = biodataCache.get(`nl:${nisLokal}`);
            }

            if (existingBiodata) {
              // Update existing
              const biodata = await this.prisma.biodata.update({
                where: { id: existingBiodata.id },
                data: {
                  fullName,
                  tanggalLahir: tanggalLahir || existingBiodata.tanggalLahir,
                  jenisKelamin: jenisKelamin || existingBiodata.jenisKelamin,
                  tempatLahir: tempatLahir || existingBiodata.tempatLahir,
                  address: alamat || existingBiodata.address,
                  phone: noHp || existingBiodata.phone,
                  namaIbu: namaIbu || existingBiodata.namaIbu,
                  namaAyah: namaAyah || existingBiodata.namaAyah,
                  nisn: nisn || existingBiodata.nisn,
                }
              });

              let student = studentCache.get(biodata.id) || null;

              if (student) {
                 student = await this.prisma.student.update({
                   where: { id: student.id },
                   data: {
                     wilayahId: wilayahId || student.wilayahId,
                     cabangId: cabangId || student.cabangId,
                   }
                 });
                 results.push(student);
              } else {
                 student = await this.prisma.student.create({
                   data: {
                     biodataId: biodata.id,
                     wilayahId,
                     cabangId,
                     statusPool: cabangId ? StatusPool.AKTIF_CABANG : StatusPool.TERSEDIA,
                   }
                 });
                 results.push(student);
                 studentCache.set(biodata.id, student);
              }
            } else {
              // Create new
              const biodata = await this.prisma.biodata.create({
                data: {
                  noGlodemy,
                  nik,
                  nisn,
                  nisLokal,
                  fullName,
                  tanggalLahir,
                  jenisKelamin,
                  tempatLahir,
                  address: alamat,
                  phone: noHp,
                  namaIbu,
                  namaAyah,
                }
              });

              if (noGlodemy) biodataCache.set(`g:${noGlodemy}`, biodata);
              if (nik) biodataCache.set(`n:${nik}`, biodata);
              if (nisLokal) biodataCache.set(`nl:${nisLokal}`, biodata);

              const student = await this.prisma.student.create({
                data: {
                  biodataId: biodata.id,
                  wilayahId,
                  cabangId,
                  statusPool: cabangId ? StatusPool.AKTIF_CABANG : StatusPool.TERSEDIA,
                }
              });
              results.push(student);
              studentCache.set(biodata.id, student);
            }
          }
      }
      return results;
    } catch (e: any) {
      console.error("IMPORT ERROR:", e.message);
      throw e;
    }
  }

  async updateStudent(id: string, data: any, user?: any) {
    if (user && user.scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin mengubah data santri.');
    }
    data = sanitizeTurkishDeep(data);
    await this.validateIdentityNumbers(data, id);
    this.validateTanggal(data);
    const { 
      nisn, nik, noKk, nisLokal, noGlodemy, fullName, tempatLahir, tanggalLahir, jenisKelamin, kewarganegaraan,
      jumlahSaudara, anakKe,
      namaAyah, statusHidupAyah, nikAyah, tempatLahirAyah, tanggalLahirAyah, pekerjaanAyah, pendidikanAyah, penghasilanAyah,
      namaIbu, statusHidupIbu, nikIbu, tempatLahirIbu, tanggalLahirIbu, pekerjaanIbu, pendidikanIbu, penghasilanIbu,
      address, phone, 
      kontakDaruratNama, kontakDaruratTelp, kontakDaruratHubungan,
      wilayahId, cabangId, isActive, tanggalMasuk,
      alamatProvId, alamatProvName, alamatKabId, alamatKabName, alamatKecId, alamatKecName, alamatKelId, alamatKelName, alamatJalan,
      countrySpecificData
    } = data;

    const student = await this.prisma.student.findUnique({ where: { id }, include: { biodata: true } });
    if (!student) throw new BadRequestException('Student not found');

    if (user && user.scope !== 'GLOBAL') {
      if (user.scope === 'WILAYAH' && student.wilayahId !== user.wilayahId) {
        throw new ForbiddenException('Akses ditolak: Siswa berada di luar wilayah Anda.');
      }
      if (user.scope === 'CABANG' && student.cabangId !== user.cabangId) {
        throw new ForbiddenException('Akses ditolak: Siswa berada di luar cabang Anda.');
      }
    }

    let targetCabangId = cabangId;
    let targetWilayahId = wilayahId;

    if (user && user.scope === 'CABANG') {
      targetCabangId = user.cabangId;
      targetWilayahId = user.wilayahId;
    } else if (user && user.scope === 'WILAYAH') {
      targetWilayahId = user.wilayahId;
      if (targetCabangId && targetCabangId !== student.cabangId) {
        const targetCabang = await this.prisma.cabang.findUnique({ where: { id: targetCabangId } });
        if (!targetCabang || targetCabang.wilayahId !== user.wilayahId) {
          throw new ForbiddenException('Akses ditolak: Cabang tujuan berada di luar wilayah Anda.');
        }
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const biodata = await tx.biodata.update({
        where: { id: student.biodataId },
        data: {
          nik: nik !== undefined ? (nik?.trim() ? nik.trim() : null) : student.biodata.nik,
          noKk: noKk !== undefined ? (noKk?.trim() ? noKk.trim() : null) : student.biodata.noKk,
          nisn: nisn !== undefined ? (nisn?.trim() ? nisn.trim() : null) : student.biodata.nisn,
          nisLokal: nisLokal !== undefined ? (nisLokal?.trim() ? nisLokal.trim() : null) : student.biodata.nisLokal,
          noGlodemy: noGlodemy !== undefined ? (noGlodemy?.trim() ? noGlodemy.trim() : null) : student.biodata.noGlodemy,
          fullName: fullName !== undefined ? fullName : student.biodata.fullName,
          tempatLahir: tempatLahir !== undefined ? tempatLahir : student.biodata.tempatLahir,
          tanggalLahir: tanggalLahir !== undefined ? (tanggalLahir ? new Date(tanggalLahir) : null) : student.biodata.tanggalLahir,
          jenisKelamin: jenisKelamin !== undefined ? jenisKelamin : student.biodata.jenisKelamin,
          kewarganegaraan: kewarganegaraan !== undefined ? kewarganegaraan : student.biodata.kewarganegaraan,
          jumlahSaudara: jumlahSaudara !== undefined ? (jumlahSaudara !== '' && jumlahSaudara !== null ? Number(jumlahSaudara) : null) : student.biodata.jumlahSaudara,
          anakKe: anakKe !== undefined ? (anakKe !== '' && anakKe !== null ? Number(anakKe) : null) : student.biodata.anakKe,
          namaAyah: namaAyah !== undefined ? namaAyah : student.biodata.namaAyah,
          statusHidupAyah: statusHidupAyah !== undefined ? statusHidupAyah : student.biodata.statusHidupAyah,
          nikAyah: nikAyah !== undefined ? nikAyah : student.biodata.nikAyah,
          tempatLahirAyah: tempatLahirAyah !== undefined ? tempatLahirAyah : student.biodata.tempatLahirAyah,
          tanggalLahirAyah: tanggalLahirAyah !== undefined ? (tanggalLahirAyah ? new Date(tanggalLahirAyah) : null) : student.biodata.tanggalLahirAyah,
          pekerjaanAyah: pekerjaanAyah !== undefined ? pekerjaanAyah : student.biodata.pekerjaanAyah,
          pendidikanAyah: pendidikanAyah !== undefined ? pendidikanAyah : student.biodata.pendidikanAyah,
          penghasilanAyah: penghasilanAyah !== undefined ? penghasilanAyah : student.biodata.penghasilanAyah,
          namaIbu: namaIbu !== undefined ? namaIbu : student.biodata.namaIbu,
          statusHidupIbu: statusHidupIbu !== undefined ? statusHidupIbu : student.biodata.statusHidupIbu,
          nikIbu: nikIbu !== undefined ? nikIbu : student.biodata.nikIbu,
          tempatLahirIbu: tempatLahirIbu !== undefined ? tempatLahirIbu : student.biodata.tempatLahirIbu,
          tanggalLahirIbu: tanggalLahirIbu !== undefined ? (tanggalLahirIbu ? new Date(tanggalLahirIbu) : null) : student.biodata.tanggalLahirIbu,
          pekerjaanIbu: pekerjaanIbu !== undefined ? pekerjaanIbu : student.biodata.pekerjaanIbu,
          pendidikanIbu: pendidikanIbu !== undefined ? pendidikanIbu : student.biodata.pendidikanIbu,
          penghasilanIbu: penghasilanIbu !== undefined ? penghasilanIbu : student.biodata.penghasilanIbu,
          address: address !== undefined ? address : student.biodata.address,
          phone: phone !== undefined ? phone : student.biodata.phone,
          kontakDaruratNama: kontakDaruratNama !== undefined ? kontakDaruratNama : student.biodata.kontakDaruratNama,
          kontakDaruratTelp: kontakDaruratTelp !== undefined ? kontakDaruratTelp : student.biodata.kontakDaruratTelp,
          kontakDaruratHubungan: kontakDaruratHubungan !== undefined ? kontakDaruratHubungan : student.biodata.kontakDaruratHubungan,
          alamatProvId: alamatProvId !== undefined ? alamatProvId : student.biodata.alamatProvId,
          alamatProvName: alamatProvName !== undefined ? alamatProvName : student.biodata.alamatProvName,
          alamatKabId: alamatKabId !== undefined ? alamatKabId : student.biodata.alamatKabId,
          alamatKabName: alamatKabName !== undefined ? alamatKabName : student.biodata.alamatKabName,
          alamatKecId: alamatKecId !== undefined ? alamatKecId : student.biodata.alamatKecId,
          alamatKecName: alamatKecName !== undefined ? alamatKecName : student.biodata.alamatKecName,
          alamatKelId: alamatKelId !== undefined ? alamatKelId : student.biodata.alamatKelId,
          alamatKelName: alamatKelName !== undefined ? alamatKelName : student.biodata.alamatKelName,
          alamatJalan: alamatJalan !== undefined ? alamatJalan : student.biodata.alamatJalan,
          countrySpecificData: countrySpecificData !== undefined ? countrySpecificData : student.biodata.countrySpecificData,
        }
      });

      const updatedStudent = await tx.student.update({
        where: { id },
        data: {
          wilayahId: targetWilayahId !== undefined ? targetWilayahId : student.wilayahId,
          cabangId: targetCabangId !== undefined ? targetCabangId : student.cabangId,
          jenisSiswa: data.jenisSiswa !== undefined ? (data.jenisSiswa || null) : student.jenisSiswa,
          grupDaimi: data.grupDaimi !== undefined ? (data.grupDaimi || null) : student.grupDaimi,
          statusHafidz: data.statusHafidz !== undefined ? (data.statusHafidz || null) : student.statusHafidz,
          isActive: data.isActive !== undefined ? data.isActive : student.isActive,
          daftarUlangAt: data.daftarUlangAt !== undefined ? data.daftarUlangAt : student.daftarUlangAt,
          daftarUlangJenis: data.daftarUlangJenis !== undefined ? data.daftarUlangJenis : student.daftarUlangJenis,
          daftarUlangTahunAjaran: data.daftarUlangTahunAjaran !== undefined ? data.daftarUlangTahunAjaran : student.daftarUlangTahunAjaran,
          daftarUlangSemester: data.daftarUlangSemester !== undefined ? data.daftarUlangSemester : student.daftarUlangSemester
        }
      });

      await this._processTempAndDocUrls(tx, student.biodataId, data);

      if (tanggalMasuk) {
        const existingRiwayat = await tx.riwayatPendidikan.findFirst({
          where: { studentId: id },
          orderBy: { tanggalMasuk: 'desc' }
        });
        if (existingRiwayat) {
          await tx.riwayatPendidikan.update({
            where: { id: existingRiwayat.id },
            data: {
              tanggalMasuk: new Date(tanggalMasuk),
              cabangId: targetCabangId !== undefined ? targetCabangId : existingRiwayat.cabangId,
            }
          });
        } else {
          await tx.riwayatPendidikan.create({
            data: {
              studentId: id,
              cabangId: targetCabangId || student.cabangId || null,
              tanggalMasuk: new Date(tanggalMasuk),
            }
          });
        }
      }

      if (data.kelasId !== undefined) {
        if (data.kelasId) {
          const targetKelas = await tx.kelas.findUnique({ where: { id: data.kelasId } });
          if (targetKelas) {
            const bioNisn = biodata.nisn && biodata.nisn.trim() !== '' && biodata.nisn.trim() !== '-' ? biodata.nisn.trim() : null;
            const bioNis = biodata.nisLokal && biodata.nisLokal.trim() !== '' && biodata.nisLokal.trim() !== '-' ? biodata.nisLokal.trim() : null;

            await tx.siswaFormal.upsert({
              where: { studentId: id },
              update: {
                kelasId: targetKelas.id,
                tingkat: targetKelas.tingkat,
                ...(data.isVerval !== undefined ? { isVerval: data.isVerval } : {}),
                ...(bioNisn ? { nisn: bioNisn } : {}),
                ...(bioNis ? { nis: bioNis } : {})
              },
              create: {
                studentId: id,
                kelasId: targetKelas.id,
                tingkat: targetKelas.tingkat,
                isVerval: data.isVerval ?? false,
                nisn: bioNisn,
                nis: bioNis
              }
            });
          }
        } else {
          // Unassign from class if empty string / null
          const existingFormal = await tx.siswaFormal.findUnique({ where: { studentId: id } });
          if (existingFormal) {
            await tx.siswaFormal.update({
              where: { studentId: id },
              data: { kelasId: null, ...(data.isVerval !== undefined ? { isVerval: data.isVerval } : {}) }
            });
          }
        }
      } else if (data.isVerval !== undefined) {
        const existingFormal = await tx.siswaFormal.findUnique({ where: { studentId: id } });
        if (existingFormal) {
          await tx.siswaFormal.update({
            where: { studentId: id },
            data: { isVerval: data.isVerval }
          });
        } else {
          await tx.siswaFormal.create({
            data: {
              studentId: id,
              isVerval: data.isVerval
            }
          });
        }
      }

      // Sinkronisasi otomatis NISN dan NIS Lokal ke siswaFormal jika siswa terdaftar di formal
      if (nisn !== undefined || nisLokal !== undefined) {
        const cleanNisn = nisn !== undefined ? (nisn?.trim() ? nisn.trim() : null) : undefined;
        const cleanNis = nisLokal !== undefined ? (nisLokal?.trim() ? nisLokal.trim() : null) : undefined;
        const existingFormal = await tx.siswaFormal.findUnique({ where: { studentId: id } });
        if (existingFormal) {
          try {
            await tx.siswaFormal.update({
              where: { studentId: id },
              data: {
                ...(cleanNisn !== undefined ? { nisn: cleanNisn } : {}),
                ...(cleanNis !== undefined ? { nis: cleanNis } : {})
              }
            });
          } catch (err: any) {
            console.warn(`[Sync-NISN] Warning updating siswaFormal for student ${id}:`, err?.message);
          }
        }
      }
      if (user) {
        const fieldLabels: Record<string, string> = {
          fullName: 'Nama Lengkap',
          nik: 'NIK',
          nisn: 'NISN',
          nisLokal: 'NIS Lokal',
          noGlodemy: 'No Glodemy',
          tempatLahir: 'Tempat Lahir',
          tanggalLahir: 'Tanggal Lahir',
          jenisKelamin: 'Jenis Kelamin',
          kewarganegaraan: 'Kewarganegaraan',
          namaAyah: 'Nama Ayah',
          namaIbu: 'Nama Ibu',
          alamatJalan: 'Alamat Jalan',
          jenisSiswa: 'Jenis Siswa',
          grupDaimi: 'Grup Daimi',
          statusHafidz: 'Status Hafidz',
          isActive: 'Status Aktif'
        };

        const changes: string[] = [];
        for (const key of Object.keys(fieldLabels)) {
          let oldVal = (student.biodata as any)[key] !== undefined ? (student.biodata as any)[key] : (student as any)[key];
          let newVal = (data as any)[key];

          if (key === 'tanggalLahir') {
            oldVal = this.formatTanggalAudit(oldVal);
            newVal = this.formatTanggalAudit(newVal);
          }

          const normalizedOld = oldVal === null || oldVal === undefined ? '' : String(oldVal).trim();
          const normalizedNew = newVal === null || newVal === undefined ? '' : String(newVal).trim();

          if (normalizedOld !== normalizedNew) {
            changes.push(`${fieldLabels[key]}: "${normalizedOld || '-'}" ➔ "${normalizedNew || '-'}"`);
          }
        }

        const changesStr = changes.length > 0 ? ` (${changes.join(', ')})` : '';
        await this.auditLogService.log('UPDATE', 'STUDENT', id, fullName || 'Siswa', user, `Memperbarui biodata siswa "${fullName}"${changesStr}`);
      }
      return updatedStudent;
    });
  }

  async deleteAllStudents(user: any) {
    const { scope } = user;
    if (scope !== 'GLOBAL') {
      throw new BadRequestException('Hanya admin global yang dapat menghapus semua data siswa');
    }

    return this.prisma.$transaction(async (tx) => {
      const students = await tx.student.findMany();
      const studentIds = students.map(s => s.id);
      const biodataIds = students.map(s => s.biodataId);

      if (studentIds.length > 0) {
        await tx.riwayatPendidikan.deleteMany({ where: { studentId: { in: studentIds } } });
        await tx.kehadiran.deleteMany({ where: { studentId: { in: studentIds } } });
        await tx.siswaFormal.deleteMany({ where: { studentId: { in: studentIds } } });
        await tx.dataDaimi.deleteMany({ where: { studentId: { in: studentIds } } });
        await tx.riwayatKelasFormal.deleteMany({ where: { studentId: { in: studentIds } } });
        await tx.permintaanTarikData.deleteMany({ where: { studentId: { in: studentIds } } });
        await tx.student.deleteMany({ where: { id: { in: studentIds } } });
        await tx.biodata.deleteMany({ where: { id: { in: biodataIds } } });
      }
      
      return { success: true, count: studentIds.length };
    });
  }

  async deleteStudent(id: string, user?: any) {
    if (user && user.scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin menghapus data santri.');
    }
    return this.prisma.$transaction(async (tx) => {
      const student = await tx.student.findUnique({ where: { id } });
      if (!student) throw new BadRequestException('Student not found');

      // Due to constraints, we might need to delete related data or rely on cascade
      // But typically we should just delete riwayat, log, etc if needed.
      // Assuming cascade is not on, let's delete riwayat first
      await tx.riwayatPendidikan.deleteMany({ where: { studentId: id } });
      await tx.kehadiran.deleteMany({ where: { studentId: id } });
      await tx.siswaFormal.deleteMany({ where: { studentId: id } });
      await tx.dataDaimi.deleteMany({ where: { studentId: id } });
      await tx.riwayatKelasFormal.deleteMany({ where: { studentId: id } });
      await tx.permintaanTarikData.deleteMany({ where: { studentId: id } });

      await tx.student.delete({ where: { id } });
      await tx.biodata.delete({ where: { id: student.biodataId } });
      
      if (user) {
        await this.auditLogService.log('DELETE', 'STUDENT', id, 'Siswa', user, `Menghapus siswa permanen`);
      }
      return { success: true };
    });
  }

  async getStudents(user: any) {
    const { scope, wilayahId, cabangId } = user;
    
    let whereClause: any = {
      statusPool: StatusPool.AKTIF_CABANG,
      isActive: true
    };

    if (scope === 'GLOBAL' || scope === 'AUDITOR') {
      // Akses global
    } else if (scope === 'WILAYAH' && wilayahId) {
      whereClause.wilayahId = wilayahId;
    } else if (scope === 'CABANG' && cabangId) {
      whereClause.cabangId = cabangId;
    } else if (scope === 'WALI_KELAS') {
      whereClause.cabangId = cabangId || '__UNAUTHORIZED__';
      if (user.staffId) {
        whereClause.siswaFormal = {
          kelas: {
            waliKelasId: user.staffId,
          }
        };
      }
    } else if (scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin mengakses data santri.');
    } else {
      throw new ForbiddenException('Akses ditolak: Scope tidak dikenali atau tidak memiliki izin akses data santri');
    }

    return this.prisma.student.findMany({
      where: whereClause,
      select: {
        id: true,
        biodataId: true,
        wilayahId: true,
        cabangId: true,
        statusPool: true,
        isActive: true,
        jenisSiswa: true,
        grupDaimi: true,
        statusHafidz: true,
        daftarUlangAt: true,
        daftarUlangJenis: true,
        daftarUlangTahunAjaran: true,
        daftarUlangSemester: true,
        biodata: true,
        wilayah: {
          select: {
            id: true,
            name: true,
          }
        },
        cabang: {
          select: {
            id: true,
            name: true,
            wilayahId: true,
          }
        },
        siswaFormal: {
          select: {
            id: true,
            studentId: true,
            kelasId: true,
            tingkat: true,
            nis: true,
            nisn: true,
            isVerval: true,
            kelas: {
              select: {
                id: true,
                name: true,
                tingkat: true,
                lembagaMuadalahId: true,
                lembagaMuadalah: {
                  select: {
                    id: true,
                    name: true,
                    kabupaten: true,
                    namaKetua: true,
                    ttdKetua: true,
                  }
                }
              }
            }
          }
        },
        dataDaimi: {
          select: {
            id: true,
            studentId: true,
            grupId: true,
            grup: {
              select: {
                id: true,
                name: true,
                jenis: true,
              }
            }
          }
        },
        riwayatPendidikan: {
          select: {
            id: true,
            tanggalMasuk: true,
            cabangId: true,
          },
          orderBy: { tanggalMasuk: 'desc' }
        },
        riwayatKelasFormal: {
          select: {
            id: true,
            kelasId: true,
            tahunAjaran: true,
            semester: true,
            kelas: {
              select: {
                id: true,
                name: true,
                tingkat: true,
              }
            }
          }
        },
      }
    });
  }

  async getStudentById(id: string, user?: any) {
    if (user && user.scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin mengakses data santri.');
    }
    const student = await this.prisma.student.findUnique({
      where: { id },
      include: {
        biodata: true,
        wilayah: {
          select: {
            id: true,
            name: true,
          }
        },
        cabang: {
          select: {
            id: true,
            name: true,
            wilayahId: true,
            countryId: true,
            country: true,
          }
        },
        riwayatPendidikan: {
          include: {
            cabang: true
          }
        },
        siswaFormal: {
          include: {
            kelas: {
              include: {
                lembagaMuadalah: true
              }
            }
          }
        },
        dataDaimi: {
          include: {
            grup: true
          }
        }
      }
    });

    if (!student) throw new BadRequestException('Student not found');

    if (user && user.scope !== 'GLOBAL') {
      if (user.scope === 'WILAYAH' && student.wilayahId !== user.wilayahId) {
        throw new ForbiddenException('Akses ditolak: Siswa berada di luar wilayah Anda.');
      }
      if (user.scope === 'CABANG' && student.cabangId !== user.cabangId) {
        throw new ForbiddenException('Akses ditolak: Siswa berada di luar cabang Anda.');
      }
    }

    return student;
  }

  async getPhotoThumbnail(photoUrl: string, res: any) {
    if (!photoUrl) throw new BadRequestException('URL foto tidak diberikan');

    const cleanKey = this.minioService.sanitizeKey(photoUrl);
    const dir = path.dirname(cleanKey);
    const ext = path.extname(cleanKey);
    const baseName = path.basename(cleanKey, ext);
    const thumbKey = path.posix.join(dir, `thumb_${baseName}.webp`);

    // 1. Coba ambil thumbnail yang sudah ada di MinIO
    const thumbStat = await this.minioService.statObject(thumbKey);
    if (thumbStat) {
      const stream = await this.minioService.getObjectStream(thumbKey);
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return stream.pipe(res);
    }

    // 2. Coba generate thumbnail dari foto asli di MinIO
    const origStat = await this.minioService.statObject(cleanKey);
    if (origStat) {
      const origBuffer = await this.minioService.getObjectBuffer(cleanKey);
      if (origBuffer) {
        try {
          const thumbBuffer = await sharp(origBuffer)
            .resize(96, 96, { fit: 'cover' })
            .webp({ quality: 75 })
            .toBuffer();

          // Simpan thumbnail baru ke MinIO untuk request berikutnya
          this.minioService.uploadBuffer(thumbKey, thumbBuffer, 'image/webp').catch(() => {});

          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('Content-Type', 'image/webp');
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          return res.send(thumbBuffer);
        } catch (e) {
          const stream = await this.minioService.getObjectStream(cleanKey);
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('Content-Type', this.minioService.getMimeType(cleanKey));
          return stream.pipe(res);
        }
      }
    }

    // 3. Fallback disk lokal
    const cleanLocalPath = photoUrl.startsWith('/') ? photoUrl.slice(1) : photoUrl;
    const fullPath = path.join(process.cwd(), cleanLocalPath);
    const uploadsDir = path.join(process.cwd(), 'uploads');

    if ((fullPath.startsWith(uploadsDir + path.sep) || fullPath === uploadsDir) && fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const localExt = path.extname(fullPath);
      const localDir = path.dirname(fullPath);
      const localBase = path.basename(fullPath, localExt);
      const localThumb = path.join(localDir, `thumb_${localBase}.webp`);

      if (!fs.existsSync(localThumb)) {
        try {
          await sharp(fullPath)
            .resize(96, 96, { fit: 'cover' })
            .webp({ quality: 75 })
            .toFile(localThumb);
        } catch (e) {
          return res.sendFile(fullPath);
        }
      }

      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return res.sendFile(localThumb);
    }

    throw new NotFoundException('Foto tidak ditemukan');
  }

  async exportStudentDetail(user: any) {
    if (user && user.scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin mengekspor data santri.');
    }
    const { scope, wilayahId, cabangId } = user;
    
    let whereClause: any = {
      statusPool: StatusPool.AKTIF_CABANG,
      isActive: true
    };

    if (scope === 'WILAYAH' && wilayahId) {
      whereClause.wilayahId = wilayahId;
    } else if (scope === 'CABANG' && cabangId) {
      whereClause.cabangId = cabangId;
    }

    return this.prisma.student.findMany({
      where: whereClause,
      include: {
        biodata: true,
        wilayah: true,
        cabang: true,
        siswaFormal: {
          include: {
            kelas: true,
          }
        },
        dataDaimi: {
          include: {
            kelas: true,
            grup: true,
          }
        },
        riwayatPendidikan: {
          include: { cabang: true },
          orderBy: { tanggalMasuk: 'desc' },
        },
      },
    });
  }

  async getPoolStudents(user: any, query: { search?: string; limit?: string } = {}) {
    const { scope, wilayahId, cabangId } = user;
    const search = query.search?.trim();

    const poolCondition: any = {
      OR: [
        { statusPool: StatusPool.TERSEDIA },
        { statusPool: StatusPool.MUTASI },
        { statusPool: StatusPool.DROP_OUT },
        { statusPool: StatusPool.LULUS },
        { cabangId: null },
        { isActive: false },
        ...(scope === 'CABANG' && cabangId ? [{
          statusPool: StatusPool.AKTIF_CABANG,
          cabangId: { not: cabangId }
        }] : []),
        ...(scope === 'WILAYAH' && wilayahId ? [{
          statusPool: StatusPool.AKTIF_CABANG,
          wilayahId: { not: wilayahId }
        }] : []),
        ...(scope === 'GLOBAL' || scope === 'AUDITOR' ? [{
          statusPool: StatusPool.AKTIF_CABANG
        }] : [])
      ]
    };

    let whereClause: any = poolCondition;

    if (search) {
      const searchTerms = search.split(/\s+/).filter(Boolean);
      whereClause = {
        AND: [
          poolCondition,
          ...searchTerms.map(term => ({
            OR: [
              { biodata: { fullName: { contains: term, mode: 'insensitive' } } },
              { biodata: { nik: { contains: term, mode: 'insensitive' } } },
              { biodata: { nisn: { contains: term, mode: 'insensitive' } } },
              { biodata: { nisLokal: { contains: term, mode: 'insensitive' } } },
              { biodata: { noGlodemy: { contains: term, mode: 'insensitive' } } },
            ]
          }))
        ]
      };
    }

    const takeLimit = query.limit ? parseInt(query.limit, 10) : (search ? 200 : 500);

    // Select hanya kolom yang dipakai tabel Pool Siswa. `biodata` dan `cabang`
    // punya kolom dokumen/foto berisi data base64 ratusan KB per baris -
    // memuatnya (lewat include: true) untuk ratusan siswa sekaligus adalah
    // penyebab utama halaman pool sangat lambat.
    return this.prisma.student.findMany({
      where: whereClause,
      take: takeLimit,
      orderBy: { id: 'desc' },
      select: {
        id: true,
        statusPool: true,
        wilayahId: true,
        cabangId: true,
        biodata: {
          select: {
            id: true,
            fullName: true,
            nik: true,
            nisn: true,
            nisLokal: true,
            noGlodemy: true,
            phone: true,
          }
        },
        wilayah: { select: { id: true, name: true } },
        cabang: { select: { id: true, name: true } },
        riwayatPendidikan: {
          take: 1,
          orderBy: { tanggalMasuk: 'desc' },
          select: {
            id: true,
            tanggalMasuk: true,
            tanggalKeluar: true,
            statusAkhir: true,
            catatan: true,
            cabangId: true,
            cabang: { select: { id: true, name: true, wilayahId: true } }
          }
        }
      }
    });
  }

  async deletePoolStudents(user: any) {
    const { scope, wilayahId } = user;
    
    if (scope !== 'GLOBAL') {
      throw new BadRequestException('Hanya admin global yang dapat menghapus semua data pool');
    }

    let whereClause: any = { statusPool: StatusPool.TERSEDIA };

    return this.prisma.$transaction(async (tx) => {
      const students = await tx.student.findMany({ where: whereClause });
      
      const studentIds = students.map(s => s.id);
      const biodataIds = students.map(s => s.biodataId);

      if (studentIds.length > 0) {
        await tx.riwayatPendidikan.deleteMany({ where: { studentId: { in: studentIds } } });
        await tx.kehadiran.deleteMany({ where: { studentId: { in: studentIds } } });
        await tx.siswaFormal.deleteMany({ where: { studentId: { in: studentIds } } });
        await tx.dataDaimi.deleteMany({ where: { studentId: { in: studentIds } } });
        await tx.riwayatKelasFormal.deleteMany({ where: { studentId: { in: studentIds } } });
        await tx.permintaanTarikData.deleteMany({ where: { studentId: { in: studentIds } } });
        await tx.student.deleteMany({ where: { id: { in: studentIds } } });
        await tx.biodata.deleteMany({ where: { id: { in: biodataIds } } });
      }
      
      return { success: true, count: studentIds.length };
    });
  }

  async tarikSiswa(studentId: string, cabangId: string, user?: any) {
    if (user?.scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin mengelola status santri.');
    }
    if (user?.scope === 'CABANG' && user?.cabangId && user.cabangId !== cabangId) {
      throw new ForbiddenException('Akses ditolak: Anda hanya dapat menarik santri ke cabang Anda sendiri.');
    }
    return this.prisma.$transaction(async (tx) => {
      const student = await tx.student.findUnique({ where: { id: studentId } });
      if (!student) {
        throw new BadRequestException('Siswa tidak ditemukan');
      }

      const targetCabang = await tx.cabang.findUnique({
        where: { id: cabangId },
      });

      if (!targetCabang) {
        throw new BadRequestException('Cabang tujuan tidak ditemukan');
      }
      
      // If student is available in pool, pull immediately
      const isAvailableInPool = student.statusPool !== StatusPool.AKTIF_CABANG || !student.cabangId;
      if (isAvailableInPool) {
        const updatedStudent = await tx.student.update({
          where: { id: studentId },
          data: {
            statusPool: StatusPool.AKTIF_CABANG,
            cabangId: cabangId,
            wilayahId: targetCabang.wilayahId || student.wilayahId,
            isActive: true,
          },
        });

        await tx.riwayatPendidikan.create({
          data: {
            studentId: studentId,
            cabangId: cabangId,
            tanggalMasuk: new Date(),
          },
        });

        return updatedStudent;
      }
      
      // If student is in another branch, create a request to the center
      if (student.statusPool === StatusPool.AKTIF_CABANG && student.cabangId !== cabangId) {
        const existingRequest = await tx.permintaanTarikData.findFirst({
          where: {
            studentId,
            requestingCabangId: cabangId,
            status: 'PENDING'
          }
        });
        
        if (existingRequest) {
          throw new BadRequestException('Permintaan penarikan untuk siswa ini sedang diproses (PENDING)');
        }
        
        await tx.permintaanTarikData.create({
          data: {
            studentId,
            requestingCabangId: cabangId,
            targetCabangId: student.cabangId,
            status: 'PENDING'
          }
        });
        
        return { message: 'Permintaan penarikan data lintas cabang berhasil dikirim ke Pusat', isPendingRequest: true };
      }
      
      throw new BadRequestException('Siswa tidak tersedia untuk ditarik');
    });
  }

  async getPermintaanTarik(user: any) {
    if (user?.scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin mengakses data mutasi santri.');
    }
    const { scope, cabangId } = user;
    
    let whereClause: any = {};
    if (scope === 'CABANG' && cabangId) {
      whereClause = {
        OR: [
          { requestingCabangId: cabangId },
          { targetCabangId: cabangId }
        ]
      };
    }
    
    const requests = await this.prisma.permintaanTarikData.findMany({
      where: whereClause,
      include: {
        student: {
          include: {
            biodata: true
          }
        },
        requestingCabang: {
          include: {
            users: {
              where: { isApproved: true },
              select: { id: true, operatorName: true, phone: true, username: true }
            },
            staff: {
              select: { id: true, name: true, phone: true, position: true }
            }
          }
        },
        targetCabang: {
          include: {
            users: {
              where: { isApproved: true },
              select: { id: true, operatorName: true, phone: true, username: true }
            },
            staff: {
              select: { id: true, name: true, phone: true, position: true }
            }
          }
        },
      },
      orderBy: {
        createdAt: 'desc'
      }
    });

    const staffIds = new Set<string>();
    for (const r of requests) {
      if (r.targetCabang?.ketuaMuadalahId) staffIds.add(r.targetCabang.ketuaMuadalahId);
      if (r.requestingCabang?.ketuaMuadalahId) staffIds.add(r.requestingCabang.ketuaMuadalahId);
    }

    const staffList = staffIds.size > 0 ? await this.prisma.staff.findMany({
      where: { id: { in: Array.from(staffIds) } },
      select: { id: true, name: true, phone: true, position: true }
    }) : [];

    const staffMap = new Map<string, any>();
    for (const s of staffList) {
      staffMap.set(s.id, s);
    }

    return requests.map(r => {
      const targetKetua = r.targetCabang?.ketuaMuadalahId
        ? staffMap.get(r.targetCabang.ketuaMuadalahId) || r.targetCabang?.staff?.find(s => s.id === r.targetCabang?.ketuaMuadalahId)
        : r.targetCabang?.staff?.find(s => s.position?.toLowerCase().includes('muadalah'));

      const requestingKetua = r.requestingCabang?.ketuaMuadalahId
        ? staffMap.get(r.requestingCabang.ketuaMuadalahId) || r.requestingCabang?.staff?.find(s => s.id === r.requestingCabang?.ketuaMuadalahId)
        : r.requestingCabang?.staff?.find(s => s.position?.toLowerCase().includes('muadalah'));

      return {
        ...r,
        targetCabang: r.targetCabang ? {
          ...r.targetCabang,
          ketuaMuadalah: targetKetua || null
        } : null,
        requestingCabang: r.requestingCabang ? {
          ...r.requestingCabang,
          ketuaMuadalah: requestingKetua || null
        } : null
      };
    });
  }

  async approvePermintaanTarik(id: string, user: any) {
    if (user.scope !== 'GLOBAL') {
      throw new BadRequestException('Hanya admin pusat yang dapat menyetujui permintaan tarik data');
    }

    return this.prisma.$transaction(async (tx) => {
      const request = await tx.permintaanTarikData.findUnique({
        where: { id },
        include: { student: true }
      });
      
      if (!request) {
        throw new BadRequestException('Permintaan tidak ditemukan');
      }
      
      if (request.status !== 'PENDING') {
        throw new BadRequestException('Permintaan sudah diproses sebelumnya');
      }

      const targetCabang = await tx.cabang.findUnique({
        where: { id: request.requestingCabangId },
      });

      if (!targetCabang) {
        throw new BadRequestException('Cabang tujuan tidak ditemukan');
      }

      // Update student
      await tx.student.update({
        where: { id: request.studentId },
        data: {
          cabangId: request.requestingCabangId,
          wilayahId: targetCabang.wilayahId,
          statusPool: StatusPool.AKTIF_CABANG,
          isActive: true
        }
      });
      
      // Add riwayat
      await tx.riwayatPendidikan.create({
        data: {
          studentId: request.studentId,
          cabangId: request.requestingCabangId,
          tanggalMasuk: new Date(),
          catatan: `Ditarik lintas cabang dari persetujuan pusat`
        }
      });
      
      // Update request status
      return tx.permintaanTarikData.update({
        where: { id },
        data: { status: 'APPROVED' }
      });
    });
  }

  async rejectPermintaanTarik(id: string, user: any) {
    if (user.scope !== 'GLOBAL') {
      throw new BadRequestException('Hanya admin pusat yang dapat menolak permintaan tarik data');
    }

    const request = await this.prisma.permintaanTarikData.findUnique({ where: { id } });
    if (!request) {
      throw new BadRequestException('Permintaan tidak ditemukan');
    }
    if (request.status !== 'PENDING') {
      throw new BadRequestException('Permintaan sudah diproses sebelumnya');
    }

    return this.prisma.permintaanTarikData.update({
      where: { id },
      data: { status: 'REJECTED' }
    });
  }

  async tarikMassalSiswa(studentIds: string[], cabangId: string, user?: any) {
    if (user?.scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin mengelola status santri.');
    }
    if (user?.scope === 'CABANG' && user?.cabangId && user.cabangId !== cabangId) {
      throw new ForbiddenException('Akses ditolak: Anda hanya dapat menarik santri ke cabang Anda sendiri.');
    }
    return this.prisma.$transaction(async (tx) => {
      const students = await tx.student.findMany({
        where: { id: { in: studentIds } }
      });

      if (students.length !== studentIds.length) {
        throw new BadRequestException('Beberapa siswa tidak ditemukan');
      }

      const availableStudents = students.filter(s => s.statusPool !== StatusPool.AKTIF_CABANG || !s.cabangId);
      const activeStudents = students.filter(s => s.statusPool === StatusPool.AKTIF_CABANG && s.cabangId && s.cabangId !== cabangId);

      const targetCabang = await tx.cabang.findUnique({
        where: { id: cabangId },
      });

      if (!targetCabang) {
        throw new BadRequestException('Cabang tujuan tidak ditemukan');
      }

      let pulledCount = 0;
      let requestedCount = 0;

      // 1. Process TERSEDIA students (immediate pull)
      if (availableStudents.length > 0) {
        const availableIds = availableStudents.map(s => s.id);
        await tx.student.updateMany({
          where: { id: { in: availableIds } },
          data: {
            statusPool: StatusPool.AKTIF_CABANG,
            cabangId: cabangId,
            wilayahId: targetCabang.wilayahId,
            isActive: true,
          },
        });

        const riwayatData = availableIds.map(id => ({
          studentId: id,
          cabangId: cabangId,
          tanggalMasuk: new Date(),
        }));

        await tx.riwayatPendidikan.createMany({
          data: riwayatData,
        });
        pulledCount = availableIds.length;
      }

      // 2. Process AKTIF_CABANG students (create request)
      if (activeStudents.length > 0) {
        // Find existing pending requests to avoid duplicates
        const activeIds = activeStudents.map(s => s.id);
        const existingRequests = await tx.permintaanTarikData.findMany({
          where: {
            studentId: { in: activeIds },
            requestingCabangId: cabangId,
            status: 'PENDING'
          }
        });
        
        const existingStudentIds = new Set(existingRequests.map(r => r.studentId));
        const newRequests = activeStudents
          .filter(s => !existingStudentIds.has(s.id))
          .map(s => ({
            studentId: s.id,
            requestingCabangId: cabangId,
            targetCabangId: s.cabangId,
            status: 'PENDING' as const
          }));
          
        if (newRequests.length > 0) {
          await tx.permintaanTarikData.createMany({
            data: newRequests
          });
          requestedCount = newRequests.length;
        }
      }

      return { 
        message: 'Proses penarikan siswa selesai',
        pulledCount, 
        requestedCount,
        success: true
      };
    });
  }

  async getPendingPermintaanCount() {
    return this.prisma.permintaanTarikData.count({
      where: { status: 'PENDING' }
    });
  }
  async lepasSiswa(studentId: string, dto: { statusAkhir: StatusPool; catatan?: string }, user: any) {
    if (user?.scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin mengelola status santri.');
    }
    if (!studentId || typeof studentId !== 'string' || studentId.trim().length === 0) {
      throw new BadRequestException('ID Siswa wajib diisi');
    }

    const validStatuses = Object.values(StatusPool);
    if (!dto || !dto.statusAkhir || !validStatuses.includes(dto.statusAkhir)) {
      throw new BadRequestException(`Status akhir pelepasan tidak valid. Pilihan: ${validStatuses.join(', ')}`);
    }

    return this.prisma.$transaction(async (tx) => {
      const student = await tx.student.findUnique({
        where: { id: studentId },
        include: { siswaFormal: true, dataDaimi: true }
      });
      if (!student) {
        throw new BadRequestException('Siswa tidak ditemukan');
      }
      
      if (user && user.scope !== 'GLOBAL') {
        if (user.scope === 'WILAYAH' && student.wilayahId && student.wilayahId !== user.wilayahId) {
          throw new ForbiddenException('Akses ditolak: Siswa berada di luar wilayah Anda.');
        }
        if (user.scope === 'CABANG' && student.cabangId && student.cabangId !== user.cabangId) {
          throw new ForbiddenException('Akses ditolak: Siswa berada di luar cabang Anda.');
        }
      }

      // Update current riwayat
      const activeRiwayat = await tx.riwayatPendidikan.findFirst({
        where: {
          studentId: studentId,
          tanggalKeluar: null,
        },
        orderBy: {
          tanggalMasuk: 'desc',
        },
      });

      if (activeRiwayat) {
        await tx.riwayatPendidikan.update({
          where: { id: activeRiwayat.id },
          data: {
            tanggalKeluar: new Date(),
            statusAkhir: dto.statusAkhir,
            catatan: dto.catatan || null,
          },
        });
      }

      let isActive = true;
      if (dto.statusAkhir === StatusPool.MUTASI || dto.statusAkhir === StatusPool.DROP_OUT) {
        isActive = false;
      }

      if (student.siswaFormal) {
        await tx.siswaFormal.update({
          where: { studentId: student.id },
          data: { kelasId: null }
        });
      }
      if (student.dataDaimi) {
        await tx.dataDaimi.update({
          where: { studentId: student.id },
          data: { grupId: null, kelasId: null }
        });
      }

      const updatedStudent = await tx.student.update({
        where: { id: studentId },
        data: {
          statusPool: dto.statusAkhir,
          cabangId: null,
          wilayahId: null,
          isActive,
        },
      });

      return updatedStudent;
    });
  }

  async lepasMassalSiswa(studentIds: string[], dto: { statusAkhir: StatusPool; catatan?: string }, user: any) {
    if (user?.scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin mengelola status santri.');
    }
    if (!studentIds || !Array.isArray(studentIds) || studentIds.length === 0) {
      throw new BadRequestException('Siswa tidak terpilih');
    }

    const cleanStudentIds = studentIds.filter(id => typeof id === 'string' && id.trim().length > 0);
    if (cleanStudentIds.length === 0) {
      throw new BadRequestException('Daftar ID Siswa tidak valid');
    }

    const validStatuses = Object.values(StatusPool);
    if (!dto || !dto.statusAkhir || !validStatuses.includes(dto.statusAkhir)) {
      throw new BadRequestException(`Status akhir pelepasan tidak valid. Pilihan: ${validStatuses.join(', ')}`);
    }

    // NOTE: sengaja TIDAK dibungkus $transaction — loop query per-siswa di dalam
    // satu transaksi interaktif menahan satu koneksi DB selama seluruh loop
    // (bisa lama untuk pelepasan massal banyak siswa), pola yang sama yang
    // pernah menyebabkan transaksi lain menggantung >100 detik dan menghabiskan
    // connection pool. Validasi akses dilakukan untuk SEMUA siswa dulu SEBELUM
    // ada satu pun yang ditulis, supaya siswa di luar scope user tetap menolak
    // seluruh operasi tanpa meninggalkan siswa lain dalam keadaan terlanjur terupdate.
    const students = await this.prisma.student.findMany({
      where: { id: { in: cleanStudentIds } },
      include: { siswaFormal: true, dataDaimi: true }
    });

    if (students.length === 0) {
      throw new BadRequestException('Siswa tidak ditemukan');
    }

    if (user && user.scope !== 'GLOBAL') {
      for (const student of students) {
        if (user.scope === 'WILAYAH' && student.wilayahId && student.wilayahId !== user.wilayahId) {
          throw new ForbiddenException(`Akses ditolak: Siswa ${student.id} berada di luar wilayah Anda.`);
        }
        if (user.scope === 'CABANG' && student.cabangId && student.cabangId !== user.cabangId) {
          throw new ForbiddenException(`Akses ditolak: Siswa ${student.id} berada di luar cabang Anda.`);
        }
      }
    }

    for (const student of students) {
      // Update current riwayat
      const activeRiwayat = await this.prisma.riwayatPendidikan.findFirst({
        where: {
          studentId: student.id,
          tanggalKeluar: null,
        },
        orderBy: {
          tanggalMasuk: 'desc',
        },
      });

      if (activeRiwayat) {
        await this.prisma.riwayatPendidikan.update({
          where: { id: activeRiwayat.id },
          data: {
            tanggalKeluar: new Date(),
            statusAkhir: dto.statusAkhir,
            catatan: dto.catatan || null,
          },
        });
      }

      let isActive = true;
      if (dto.statusAkhir === StatusPool.MUTASI || dto.statusAkhir === StatusPool.DROP_OUT) {
        isActive = false;
      }

      if (student.siswaFormal) {
        await this.prisma.siswaFormal.update({
          where: { studentId: student.id },
          data: { kelasId: null }
        });
      }
      if (student.dataDaimi) {
        await this.prisma.dataDaimi.update({
          where: { studentId: student.id },
          data: { grupId: null, kelasId: null }
        });
      }

      await this.prisma.student.update({
        where: { id: student.id },
        data: {
          statusPool: dto.statusAkhir,
          cabangId: null,
          wilayahId: null,
          isActive,
        },
      });
    }

    return { count: students.length };
  }

  private async assertKodeDaftarUlang(kodeDaftarUlang: unknown) {
    const setting = await this.prisma.pengaturanAkademik.findFirst();
    const cleanKode = typeof kodeDaftarUlang === 'string' ? kodeDaftarUlang.trim().toUpperCase() : '';
    const activeKode = setting?.kodeDaftarUlang?.trim()?.toUpperCase();

    if (!setting || !activeKode) {
      throw new BadRequestException('Layanan daftar ulang belum diaktifkan oleh administrator (Kode token belum diatur).');
    }
    if (activeKode !== cleanKode) {
      throw new BadRequestException('Kode daftar ulang salah atau tidak valid');
    }
    return setting;
  }

  private parseJenisDaftarUlang(jenis: unknown): JenisDaftarUlang {
    if (jenis === 'LAMA' || jenis === 'BARU') return jenis;
    throw new BadRequestException({
      message: 'Jenis pendaftar tidak valid. Silakan muat ulang halaman.',
      code: 'DAFTAR_ULANG_JENIS_INVALID',
    });
  }

  // Jalur Siswa Baru: NIK yang sudah dipakai biodata mana pun ditolak tanpa
  // menyebut pemiliknya (beda dengan validateIdentityNumbers yang memuat nama).
  private async assertNikBelumTerdaftar(nik: unknown) {
    const cleanNik = typeof nik === 'string' ? nik.trim() : '';
    if (!cleanNik) return;
    const existing = await this.prisma.biodata.findFirst({ where: { nik: cleanNik }, select: { id: true } });
    if (existing) {
      throw new ConflictException({
        message: 'NIK sudah terdaftar. Silakan daftar ulang melalui jalur Siswa Lama.',
        code: 'DAFTAR_ULANG_NIK_TERDAFTAR',
      });
    }
  }

  private daftarUlangTidakDitemukan() {
    return new NotFoundException({
      message: 'Data santri tidak ditemukan. Hubungi admin cabang Anda.',
      code: 'DAFTAR_ULANG_TIDAK_DITEMUKAN',
    });
  }

  async verifyDaftarUlang({ jenis, nik, kodeDaftarUlang }: { jenis: unknown; nik: unknown; kodeDaftarUlang: unknown }) {
    await this.assertKodeDaftarUlang(kodeDaftarUlang);
    const jalur = this.parseJenisDaftarUlang(jenis);

    const searchVal = typeof nik === 'string' ? nik.trim() : '';
    if (!searchVal) {
      throw new BadRequestException('Identitas wajib diisi.');
    }

    if (jalur === 'BARU') {
      await this.assertNikBelumTerdaftar(searchVal);
      return { exists: false };
    }

    // Verifikasi hanya lewat NIK (unik di biodata).
    const biodata = await this.prisma.biodata.findFirst({
      where: { nik: searchVal }
    });

    if (!biodata) {
      throw this.daftarUlangTidakDitemukan();
    }

    const student = await this.prisma.student.findFirst({
      where: { biodataId: biodata.id },
      include: {
        biodata: true,
        wilayah: true,
        cabang: true,
        siswaFormal: { include: { kelas: true } },
        riwayatPendidikan: {
          include: { cabang: true },
          orderBy: { tanggalMasuk: 'desc' },
        },
      }
    });

    if (!student) {
      throw this.daftarUlangTidakDitemukan();
    }

    return { exists: true, student };
  }

  async submitDaftarUlang(data: any) {
    const { kodeDaftarUlang, studentId, jenis, ...studentData } = data;

    const setting = await this.assertKodeDaftarUlang(kodeDaftarUlang);
    const jalur = this.parseJenisDaftarUlang(jenis);

    // Tandai submission ini supaya muncul di menu Santri > Daftar Ulang.
    const daftarUlangStamp = {
      daftarUlangAt: new Date(),
      daftarUlangJenis: jalur === 'LAMA' ? 'PEMBARUAN' : 'BARU',
      daftarUlangTahunAjaran: setting.tahunAjaran,
      daftarUlangSemester: setting.semesterAktif
    };

    if (jalur === 'LAMA') {
      if (!studentId) {
        throw new BadRequestException({
          message: 'Data santri lama belum diverifikasi. Silakan ulangi verifikasi.',
          code: 'DAFTAR_ULANG_STUDENT_WAJIB',
        });
      }
      const existing = await this.prisma.student.findUnique({ where: { id: studentId }, select: { id: true } });
      if (!existing) {
        throw this.daftarUlangTidakDitemukan();
      }
      return this.updateStudent(studentId, { ...studentData, ...daftarUlangStamp }, null);
    }

    if (studentId) {
      throw new BadRequestException({
        message: 'Pendaftaran siswa baru tidak boleh menyertakan data santri lama.',
        code: 'DAFTAR_ULANG_STUDENT_TIDAK_BOLEH',
      });
    }
    await this.assertNikBelumTerdaftar(studentData.nik);
    return this.createStudent(null, { ...studentData, ...daftarUlangStamp });
  }

  async getDaftarUlangList(user: any) {
    if (user?.scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin mengakses data daftar ulang santri.');
    }
    const { scope, wilayahId, cabangId } = user;
    const whereClause: any = { daftarUlangAt: { not: null } };

    // Sama seperti Pool Siswa: siswa yang belum ditempatkan (TERSEDIA) tetap
    // terlihat oleh Wilayah/Cabang lain supaya bisa ditriase.
    if (scope === 'WILAYAH' && wilayahId) {
      whereClause.OR = [{ wilayahId }, { statusPool: StatusPool.TERSEDIA }];
    } else if (scope === 'CABANG' && cabangId) {
      whereClause.OR = [{ cabangId }, { statusPool: StatusPool.TERSEDIA }];
    }

    return this.prisma.student.findMany({
      where: whereClause,
      select: {
        id: true,
        statusPool: true,
        daftarUlangAt: true,
        daftarUlangJenis: true,
        daftarUlangTahunAjaran: true,
        daftarUlangSemester: true,
        biodata: {
          select: {
            fullName: true,
            nik: true,
            nisn: true
          }
        },
        wilayah: {
          select: {
            name: true
          }
        },
        cabang: {
          select: {
            name: true
          }
        }
      },
      orderBy: { daftarUlangAt: 'desc' }
    });
  }

  // ─── Upload Dokumen Siswa (membutuhkan auth) ───────────────────────────────

  async uploadDokumenSiswa(studentId: string, jenis: DokumenJenis, file: Express.Multer.File, user?: any) {
    if (user && user.scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin mengunggah dokumen santri.');
    }
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      include: { biodata: true }
    });
    if (!student) throw new BadRequestException('Siswa tidak ditemukan');

    if (user && user.scope !== 'GLOBAL') {
      if (user.scope === 'WILAYAH' && student.wilayahId !== user.wilayahId) {
        throw new ForbiddenException('Akses ditolak: Siswa berada di luar wilayah Anda.');
      }
      if (user.scope === 'CABANG' && student.cabangId !== user.cabangId) {
        throw new ForbiddenException('Akses ditolak: Siswa berada di luar cabang Anda.');
      }
    }

    return this._simpanDokumenBiodata(student.biodataId, jenis, file);
  }

  // ─── Upload Dokumen Publik untuk Daftar Ulang ──────────────────────────────

  async uploadDokumenPublik(biodataId: string, jenis: DokumenJenis, file: Express.Multer.File) {
    const biodata = await this.prisma.biodata.findUnique({ where: { id: biodataId } });
    if (!biodata) throw new BadRequestException('Data biodata tidak ditemukan');

    return this._simpanDokumenBiodata(biodataId, jenis, file);
  }

  // ─── Internal helper ───────────────────────────────────────────────────────

  private async _simpanDokumenBiodata(
    biodataId: string,
    jenis: DokumenJenis,
    file: Express.Multer.File
  ) {
    const field = JENIS_TO_FIELD[jenis];
    if (!field) throw new BadRequestException(`Jenis dokumen tidak valid: ${jenis}`);

    const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
    const allowedExt = ['.jpg', '.jpeg', '.png', '.pdf', '.webp'];
    if (!allowedExt.includes(ext)) {
      throw new BadRequestException(`Format file tidak didukung. Gunakan: ${allowedExt.join(', ')}`);
    }

    const MAX_SIZE = 10 * 1024 * 1024; // 10MB
    if (file.size > MAX_SIZE) {
      throw new BadRequestException('Ukuran file maksimal 10MB');
    }

    const filename = `biodata_${biodataId}_${jenis}${ext}`;
    const objectKey = `${jenis}/${filename}`;

    // Hapus file lama jika ada (dari MinIO dan lokal)
    const biodata = await this.prisma.biodata.findUnique({ where: { id: biodataId } });
    const oldUrl: string | null = (biodata as any)?.[field] ?? null;
    if (oldUrl) {
      await this.minioService.deleteObject(oldUrl);
      const oldPath = path.join(process.cwd(), oldUrl.startsWith('/') ? oldUrl.slice(1) : oldUrl);
      if (fs.existsSync(oldPath)) {
        try { fs.unlinkSync(oldPath); } catch {}
      }
    }

    // Upload ke MinIO
    await this.minioService.uploadBuffer(objectKey, file.buffer, file.mimetype);

    // Thumbnail khusus passfoto
    if (jenis === 'passfoto' && ext !== '.pdf') {
      try {
        const thumbBuffer = await sharp(file.buffer)
          .resize(96, 96, { fit: 'cover' })
          .webp({ quality: 75 })
          .toBuffer();
        const thumbKey = `${jenis}/thumb_biodata_${biodataId}_${jenis}.webp`;
        await this.minioService.uploadBuffer(thumbKey, thumbBuffer, 'image/webp');
      } catch (e) {
        console.error('Gagal membuat thumbnail MinIO:', e);
      }
    }

    const fileUrl = `/uploads/${jenis}/${filename}`;
    await this.prisma.biodata.update({
      where: { id: biodataId },
      data: { [field]: fileUrl } as any
    });

    return { url: fileUrl, jenis, filename };
  }

  // ─── Upload File Sementara ─────────────────────────────────────────────────

  async uploadTemp(jenis: DokumenJenis, file: Express.Multer.File) {
    if (!JENIS_TO_FIELD[jenis]) {
      throw new BadRequestException(`Jenis dokumen tidak valid: ${jenis}`);
    }

    const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
    const allowedExt = ['.jpg', '.jpeg', '.png', '.pdf', '.webp'];
    if (!allowedExt.includes(ext)) {
      throw new BadRequestException(`Format file tidak didukung. Gunakan: ${allowedExt.join(', ')}`);
    }

    const MAX_SIZE = 10 * 1024 * 1024; // 10MB
    if (file.size > MAX_SIZE) {
      throw new BadRequestException('Ukuran file maksimal 10MB');
    }

    const filename = `temp_${Date.now()}_${Math.random().toString(36).substring(2, 8)}${ext}`;
    const objectKey = `temp/${filename}`;

    // Upload langsung ke MinIO
    await this.minioService.uploadBuffer(objectKey, file.buffer, file.mimetype);

    const fileUrl = `/uploads/temp/${filename}`;
    return { url: fileUrl, jenis, filename };
  }

  // ─── Pindahkan File Temp & Simpan URL Dokumen ke Biodata ──────────────────

  private async _processTempAndDocUrls(tx: any, biodataId: string, data: any) {
    const updates: any = {};
    for (const [jenis, field] of Object.entries(JENIS_TO_FIELD)) {
      const url = data[field];
      if (url && typeof url === 'string' && url.includes('/uploads/temp/')) {
        const srcKey = this.minioService.sanitizeKey(url);
        const ext = path.extname(srcKey) || '.jpg';
        const filename = `biodata_${biodataId}_${jenis}${ext}`;
        const dstKey = `${jenis}/${filename}`;

        let moved = false;
        try {
          await this.minioService.moveObject(srcKey, dstKey);
          moved = true;
        } catch (minioErr) {
          // Fallback jika file temp ada di disk lokal
          const tempPath = path.join(process.cwd(), url.startsWith('/') ? url.slice(1) : url);
          if (fs.existsSync(tempPath)) {
            const buffer = fs.readFileSync(tempPath);
            await this.minioService.uploadBuffer(dstKey, buffer);
            try { fs.unlinkSync(tempPath); } catch {}
            moved = true;
          }
        }

        if (moved) {
          updates[field] = `/uploads/${jenis}/${filename}`;
        } else {
          updates[field] = url;
        }
      } else if (url !== undefined) {
        updates[field] = url;
      }
    }
    if (Object.keys(updates).length > 0) {
      await tx.biodata.update({
        where: { id: biodataId },
        data: updates
      });
    }
  }
  /**
   * Peta hitungan duplikat (NISN/ID Glodemy/NIS Lokal/NIK) bersifat sistem-lebar
   * (lintas cabang/wilayah — NISN kembar di cabang lain tetap harus terdeteksi),
   * jadi TIDAK bisa dipersempit per-scope user. Query di baliknya menyisir SEMUA
   * siswa aktif se-sistem, cukup berat untuk dihitung ulang di setiap page-load
   * setiap user yang buka halaman residu — di-cache di Redis (5 menit, cukup
   * basi untuk kebutuhan review data ini) supaya cuma dihitung ulang sesekali,
   * bukan setiap request.
   */
  private async getResiduDuplicateCounts(): Promise<{
    nisnCounts: Record<string, number>;
    glodemyCounts: Record<string, number>;
    nisLokalCounts: Record<string, number>;
    nikCounts: Record<string, number>;
  }> {
    const cacheKey = 'residu:dup-counts:v1';
    const cached = await this.redisService.get(cacheKey).catch(() => null);
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch {
        // fallthrough dan hitung ulang kalau cache korup
      }
    }

    const studentRecords = await this.prisma.student.findMany({
      where: { isActive: true },
      select: {
        biodata: { select: { nisn: true, noGlodemy: true, nisLokal: true, nik: true } },
        siswaFormal: { select: { nisn: true, nis: true } }
      }
    });

    const nisnCounts: Record<string, number> = {};
    const glodemyCounts: Record<string, number> = {};
    const nisLokalCounts: Record<string, number> = {};
    const nikCounts: Record<string, number> = {};

    studentRecords.forEach(s => {
      const bioNisn = s.biodata?.nisn?.trim();
      const sfNisn = s.siswaFormal?.nisn?.trim();
      const effectiveNisn = (bioNisn && bioNisn !== '-') ? bioNisn : (sfNisn && sfNisn !== '-') ? sfNisn : null;
      if (effectiveNisn) nisnCounts[effectiveNisn] = (nisnCounts[effectiveNisn] || 0) + 1;

      const glodemy = s.biodata?.noGlodemy?.trim();
      if (glodemy && glodemy !== '-') glodemyCounts[glodemy] = (glodemyCounts[glodemy] || 0) + 1;

      const bioNis = s.biodata?.nisLokal?.trim();
      const sfNis = s.siswaFormal?.nis?.trim();
      const effectiveNis = (bioNis && bioNis !== '-') ? bioNis : (sfNis && sfNis !== '-') ? sfNis : null;
      if (effectiveNis) nisLokalCounts[effectiveNis] = (nisLokalCounts[effectiveNis] || 0) + 1;

      const nik = s.biodata?.nik?.trim();
      if (nik && nik !== '-') nikCounts[nik] = (nikCounts[nik] || 0) + 1;
    });

    const counts = { nisnCounts, glodemyCounts, nisLokalCounts, nikCounts };
    await this.redisService.set(cacheKey, JSON.stringify(counts), 300).catch(() => {});
    return counts;
  }

  async getResiduStudents(user: any, filters?: {
    wilayahId?: string;
    cabangId?: string;
    kelasId?: string;
    lembagaMuadalahId?: string;
    jenisDaimi?: string;
    tingkat?: string;
  }) {
    if (user && user.scope === 'GURU') {
      throw new ForbiddenException('Akses ditolak: Akun guru tidak memiliki izin mengakses data santri residu.');
    }
    let whereClause: any = {
      statusPool: StatusPool.AKTIF_CABANG,
      isActive: true
    };
    if (user.scope === 'CABANG') {
      whereClause.cabangId = user.cabangId;
    } else if (user.scope === 'WILAYAH') {
      whereClause.wilayahId = user.wilayahId;
    }

    // Filter struktural (dari AdvancedFilterBar) diterapkan di level DB supaya
    // tidak lagi menarik seluruh scope user hanya untuk difilter di browser.
    // Hanya boleh MEMPERSEMPIT whereClause di atas, tidak bisa dipakai untuk
    // keluar dari batas scope (mis. user CABANG tetap terkunci ke cabangId-nya).
    if (filters?.wilayahId && user.scope === 'GLOBAL') {
      whereClause.wilayahId = filters.wilayahId;
    }
    if (filters?.cabangId && user.scope !== 'CABANG') {
      whereClause.cabangId = filters.cabangId;
    }
    const siswaFormalFilter: any = {};
    if (filters?.kelasId) siswaFormalFilter.kelasId = filters.kelasId;
    if (filters?.tingkat) siswaFormalFilter.kelas = { ...(siswaFormalFilter.kelas || {}), tingkat: filters.tingkat };
    if (filters?.lembagaMuadalahId) siswaFormalFilter.kelas = { ...(siswaFormalFilter.kelas || {}), lembagaMuadalahId: filters.lembagaMuadalahId };
    if (Object.keys(siswaFormalFilter).length > 0) {
      whereClause.siswaFormal = { is: siswaFormalFilter };
    }
    if (filters?.jenisDaimi) {
      if (filters.jenisDaimi === 'TANPA_GRUP' || filters.jenisDaimi.toLowerCase().includes('tanpa') || filters.jenisDaimi === 'NO_GRUP') {
        whereClause.AND = [
          ...(whereClause.AND || []),
          {
            OR: [
              { dataDaimi: null },
              { dataDaimi: { is: { grupId: null } } },
              { dataDaimi: { is: { grup: null } } }
            ]
          },
          {
            OR: [
              { grupDaimi: null },
              { grupDaimi: '' },
              { grupDaimi: '-' },
              { grupDaimi: 'NO_GRUP' }
            ]
          }
        ];
      } else {
        whereClause.AND = [
          ...(whereClause.AND || []),
          {
            OR: [
              { dataDaimi: { is: { grup: { is: { jenis: filters.jenisDaimi } } } } },
              { grupDaimi: filters.jenisDaimi }
            ]
          }
        ];
      }
    }

    const students = await this.prisma.student.findMany({
      where: whereClause,
      select: {
        id: true,
        wilayahId: true,
        cabangId: true,
        jenisSiswa: true,
        grupDaimi: true,
        isActive: true,
        biodata: true,
        wilayah: { select: { id: true, name: true } },
        cabang: { select: { id: true, name: true, wilayahId: true } },
        siswaFormal: {
          select: {
            kelasId: true,
            nisn: true,
            nis: true,
            kelas: { select: { id: true, tingkat: true, lembagaMuadalah: { select: { id: true } } } }
          }
        },
        dataDaimi: {
          select: {
            grup: { select: { jenis: true } }
          }
        }
      }
    });

    const { nisnCounts, glodemyCounts, nisLokalCounts, nikCounts } = await this.getResiduDuplicateCounts();

    const requiredFields = [
      'noKk', 'anakKe', 'jumlahSaudara', 'tempatLahir', 'tanggalLahir', 'namaAyah',
      'pekerjaanAyah', 'pendidikanAyah', 'penghasilanAyah', 'namaIbu', 'pekerjaanIbu', 
      'pendidikanIbu', 'penghasilanIbu', 'address', 'phone', 'fotoUrl', 'ijazahUrl', 'kkUrl',
      'alamatProvId', 'alamatKabId', 'alamatKecId', 'alamatKelId', 'alamatJalan'
    ];

    const result = students.map(student => {
      const b = student.biodata;
      const flags: Record<string, 'VALID' | 'EMPTY' | 'DUPLICATE'> = {};

      const checkDup = (val: string | null | undefined, counts: Record<string, number>) => {
        if (!val || val.trim() === '' || val.trim() === '-') return 'EMPTY';
        if (counts[val] > 1) return 'DUPLICATE';
        return 'VALID';
      };

      const bioNisn = b.nisn?.trim();
      const sfNisn = student.siswaFormal?.nisn?.trim();
      const effectiveNisn = (bioNisn && bioNisn !== '-') ? bioNisn : (sfNisn && sfNisn !== '-') ? sfNisn : null;

      const bioNis = b.nisLokal?.trim();
      const sfNis = student.siswaFormal?.nis?.trim();
      const effectiveNis = (bioNis && bioNis !== '-') ? bioNis : (sfNis && sfNis !== '-') ? sfNis : null;

      flags.nisn = checkDup(effectiveNisn, nisnCounts);
      flags.noGlodemy = checkDup(b.noGlodemy, glodemyCounts);
      flags.nisLokal = checkDup(effectiveNis, nisLokalCounts);
      flags.nik = checkDup(b.nik, nikCounts);

      // Other fields
      requiredFields.forEach(f => {
        const val = (b as any)[f];
        if (val === null || val === undefined || val === '') {
          flags[f] = 'EMPTY';
        } else {
          flags[f] = 'VALID';
        }
      });

      return {
        ...student,
        nisn: effectiveNisn,
        flags
      };
    });

    return result;
  }
}
