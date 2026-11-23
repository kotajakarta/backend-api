import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { TesIqOmrService } from './tes-iq-omr.service.js';
import {
  DEFAULT_NORMA_IQ_60,
  hitungSkorMentahIq,
  hitungUsiaSaatTes,
  konversiSkorKeIq,
  stripSensitiveScoreForNonAdmin,
} from './tes-iq-scoring.util.js';
import type {
  ConfirmTesIqItemDto,
  UpsertTesIqNormaDto,
  UpsertTesIqSesiDto,
} from './dto/tes-iq.dto.js';

export interface UserKonteksTesIq {
  id?: string;
  scope?: string;
  cabangId?: string | null;
  wilayahId?: string | null;
}

@Injectable()
export class TesIqService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TesIqOmrService) private readonly omrService: TesIqOmrService,
  ) {}

  // ==========================================
  // 1. SESI TES IQ
  // ==========================================
  async listSesi(user: UserKonteksTesIq) {
    const isGlobal = user.scope === 'GLOBAL' || user.scope === 'AUDITOR';
    return this.prisma.tesIqSesi.findMany({
      where: isGlobal ? {} : { isActive: true, isPublishedToCabang: true },
      orderBy: [{ tahun: 'desc' }, { createdAt: 'desc' }],
      include: {
        questionBank: {
          select: {
            id: true,
            title: true,
            subject: true,
            gradeLevel: true,
            _count: { select: { questions: true } },
          },
        },
        _count: { select: { hasil: true } },
      },
    });
  }

  async createSesi(dto: UpsertTesIqSesiDto) {
    return this.prisma.tesIqSesi.create({
      data: {
        nama: dto.nama.trim(),
        tahun: dto.tahun,
        questionBankId: dto.questionBankId || null,
        jumlahSoal: dto.jumlahSoal ?? 60,
        isActive: dto.isActive ?? true,
        isPublishedToCabang: dto.isPublishedToCabang ?? false,
        keterangan: dto.keterangan?.trim() || null,
      },
      include: {
        questionBank: {
          select: { id: true, title: true, subject: true, _count: { select: { questions: true } } },
        },
      },
    });
  }

  async updateSesi(id: string, dto: Partial<UpsertTesIqSesiDto>) {
    const existing = await this.prisma.tesIqSesi.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Sesi Tes IQ tidak ditemukan.');

    return this.prisma.tesIqSesi.update({
      where: { id },
      data: {
        ...(dto.nama !== undefined ? { nama: dto.nama.trim() } : {}),
        ...(dto.tahun !== undefined ? { tahun: dto.tahun } : {}),
        ...(dto.questionBankId !== undefined ? { questionBankId: dto.questionBankId || null } : {}),
        ...(dto.jumlahSoal !== undefined ? { jumlahSoal: dto.jumlahSoal } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.isPublishedToCabang !== undefined ? { isPublishedToCabang: dto.isPublishedToCabang } : {}),
        ...(dto.keterangan !== undefined ? { keterangan: dto.keterangan?.trim() || null } : {}),
      },
      include: {
        questionBank: {
          select: { id: true, title: true, subject: true, _count: { select: { questions: true } } },
        },
      },
    });
  }

  async deleteSesi(id: string) {
    const existing = await this.prisma.tesIqSesi.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Sesi Tes IQ tidak ditemukan.');
    return this.prisma.tesIqSesi.delete({ where: { id } });
  }

  async getSesiBankForDocxExport(sesiId: string, user: UserKonteksTesIq) {
    const sesi = await this.prisma.tesIqSesi.findUnique({
      where: { id: sesiId },
    });
    if (!sesi) {
      throw new NotFoundException('Sesi Tes IQ tidak ditemukan.');
    }

    const isGlobal = user.scope === 'GLOBAL';
    if (!isGlobal && !sesi.isPublishedToCabang) {
      throw new ForbiddenException(
        'Naskah soal Tes IQ untuk sesi ini belum dibuka oleh Administrator Pusat untuk cabang.',
      );
    }

    if (!sesi.questionBankId) {
      throw new BadRequestException(
        'Sesi Tes IQ ini belum ditautkan dengan Paket Soal Tes IQ.',
      );
    }

    const bank = await this.prisma.questionBank.findUnique({
      where: { id: sesi.questionBankId },
      include: {
        teacher: { select: { id: true, username: true, operatorName: true } },
        cabang: { select: { id: true, name: true } },
        groups: {
          orderBy: { orderIndex: 'asc' },
        },
        questions: {
          orderBy: { orderIndex: 'asc' },
          include: {
            options: { orderBy: { orderIndex: 'asc' } },
          },
        },
      },
    });

    if (!bank) {
      throw new NotFoundException('Paket Soal Tes IQ tidak ditemukan.');
    }

    return { sesi, bank };
  }

  // ==========================================
  // 2. TABEL NORMA KONVERSI IQ (ADMIN PUSAT)
  // ==========================================
  async listNorma() {
    return this.prisma.tesIqNormaKonversi.findMany({
      orderBy: [{ usiaMin: 'asc' }, { skorMentahMin: 'asc' }, { urutan: 'asc' }],
    });
  }

  async createNorma(dto: UpsertTesIqNormaDto) {
    if (dto.usiaMin > dto.usiaMax) {
      throw new BadRequestException('Usia minimum tidak boleh melebihi usia maksimum.');
    }
    if (dto.skorMentahMin > dto.skorMentahMax) {
      throw new BadRequestException('Skor mentah minimum tidak boleh melebihi skor mentah maksimum.');
    }
    return this.prisma.tesIqNormaKonversi.create({
      data: {
        usiaMin: dto.usiaMin,
        usiaMax: dto.usiaMax,
        skorMentahMin: dto.skorMentahMin,
        skorMentahMax: dto.skorMentahMax,
        nilaiIq: dto.nilaiIq,
        kategori: dto.kategori.trim(),
        keterangan: dto.keterangan?.trim() || null,
        urutan: dto.urutan ?? 0,
      },
    });
  }

  async updateNorma(id: string, dto: Partial<UpsertTesIqNormaDto>) {
    const existing = await this.prisma.tesIqNormaKonversi.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Baris norma tidak ditemukan.');
    const nextUsiaMin = dto.usiaMin ?? existing.usiaMin;
    const nextUsiaMax = dto.usiaMax ?? existing.usiaMax;
    const nextSkorMin = dto.skorMentahMin ?? existing.skorMentahMin;
    const nextSkorMax = dto.skorMentahMax ?? existing.skorMentahMax;
    if (nextUsiaMin > nextUsiaMax) {
      throw new BadRequestException('Usia minimum tidak boleh melebihi usia maksimum.');
    }
    if (nextSkorMin > nextSkorMax) {
      throw new BadRequestException('Skor mentah minimum tidak boleh melebihi skor mentah maksimum.');
    }
    return this.prisma.tesIqNormaKonversi.update({
      where: { id },
      data: {
        ...(dto.usiaMin !== undefined ? { usiaMin: dto.usiaMin } : {}),
        ...(dto.usiaMax !== undefined ? { usiaMax: dto.usiaMax } : {}),
        ...(dto.skorMentahMin !== undefined ? { skorMentahMin: dto.skorMentahMin } : {}),
        ...(dto.skorMentahMax !== undefined ? { skorMentahMax: dto.skorMentahMax } : {}),
        ...(dto.nilaiIq !== undefined ? { nilaiIq: dto.nilaiIq } : {}),
        ...(dto.kategori !== undefined ? { kategori: dto.kategori.trim() } : {}),
        ...(dto.keterangan !== undefined ? { keterangan: dto.keterangan?.trim() || null } : {}),
        ...(dto.urutan !== undefined ? { urutan: dto.urutan } : {}),
      },
    });
  }

  async deleteNorma(id: string) {
    const existing = await this.prisma.tesIqNormaKonversi.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Baris norma tidak ditemukan.');
    return this.prisma.tesIqNormaKonversi.delete({ where: { id } });
  }

  async seedDefaultNorma() {
    const existingCount = await this.prisma.tesIqNormaKonversi.count();
    if (existingCount > 0) {
      throw new BadRequestException(
        'Tabel norma sudah memiliki data. Hapus data lama terlebih dahulu jika ingin memuat ulang template default.',
      );
    }
    await this.prisma.tesIqNormaKonversi.createMany({
      data: DEFAULT_NORMA_IQ_60.map((n) => ({
        usiaMin: n.usiaMin,
        usiaMax: n.usiaMax,
        skorMentahMin: n.skorMentahMin,
        skorMentahMax: n.skorMentahMax,
        nilaiIq: n.nilaiIq,
        kategori: n.kategori,
        urutan: n.urutan ?? 0,
      })),
    });
    return { message: `Berhasil memuat ${DEFAULT_NORMA_IQ_60.length} baris norma default (60 soal).` };
  }

  // ==========================================
  // 3. DAFTAR SANTRI CABANG & STATUS PENGIRIMAN (BLIND — TANPA SKOR)
  // ==========================================
  async listSantriUntukSesi(
    user: UserKonteksTesIq,
    sesiId: string,
    query: { cabangId?: string; wilayahId?: string; search?: string },
  ) {
    const sesi = await this.prisma.tesIqSesi.findUnique({ where: { id: sesiId } });
    if (!sesi) throw new NotFoundException('Sesi Tes IQ tidak ditemukan.');

    const whereStudent: Record<string, unknown> = { isActive: true };
    if (user.scope === 'CABANG' && user.cabangId) {
      whereStudent.cabangId = user.cabangId;
    } else if (user.scope === 'WILAYAH' && user.wilayahId) {
      whereStudent.wilayahId = user.wilayahId;
      if (query.cabangId) whereStudent.cabangId = query.cabangId;
    } else {
      if (query.cabangId) whereStudent.cabangId = query.cabangId;
      if (query.wilayahId) whereStudent.wilayahId = query.wilayahId;
    }

    if (query.search?.trim()) {
      const q = query.search.trim();
      whereStudent.biodata = {
        OR: [
          { fullName: { contains: q, mode: 'insensitive' } },
          { nisLokal: { contains: q, mode: 'insensitive' } },
          { nisn: { contains: q, mode: 'insensitive' } },
        ],
      };
    }

    const [students, submittedRows] = await Promise.all([
      this.prisma.student.findMany({
        where: whereStudent,
        select: {
          id: true,
          cabangId: true,
          wilayahId: true,
          grupDaimi: true,
          biodata: {
            select: {
              fullName: true,
              nisLokal: true,
              nisn: true,
              tanggalLahir: true,
              jenisKelamin: true,
            },
          },
          cabang: { select: { id: true, name: true, kode: true } },
          wilayah: { select: { id: true, name: true } },
        },
        orderBy: { biodata: { fullName: 'asc' } },
      }),
      this.prisma.tesIqHasil.findMany({
        where: {
          sesiId,
          ...(user.scope === 'CABANG' && user.cabangId ? { cabangId: user.cabangId } : {}),
          ...(user.scope === 'WILAYAH' && user.wilayahId ? { wilayahId: user.wilayahId } : {}),
        },
        select: {
          studentId: true,
          updatedAt: true,
          totalSoal: true,
        },
      }),
    ]);

    const submittedMap = new Map(submittedRows.map((r) => [r.studentId, r]));

    // Response sengaja TIDAK menyertakan skor / IQ / jumlahBenar
    return students.map((s) => {
      const sub = submittedMap.get(s.id);
      return {
        studentId: s.id,
        fullName: s.biodata.fullName,
        nisLokal: s.biodata.nisLokal,
        nisn: s.biodata.nisn,
        birthDate: s.biodata.tanggalLahir,
        usia: hitungUsiaSaatTes(s.biodata.tanggalLahir),
        gender: s.biodata.jenisKelamin,
        grupDaimi: s.grupDaimi,
        cabang: s.cabang,
        wilayah: s.wilayah,
        sudahKirim: Boolean(sub),
        dikirimAt: sub?.updatedAt ?? null,
      };
    });
  }

  // ==========================================
  // 4. SCAN OMR A4 PORTRAIT (BLIND RESPONSE UNTUK NON-ADMIN)
  // ==========================================
  private async loadAnswerKey(questionBankId: string | null): Promise<Record<string, string>> {
    if (!questionBankId) return {};
    const bank = await this.prisma.questionBank.findUnique({
      where: { id: questionBankId },
      include: {
        questions: {
          orderBy: [{ orderIndex: 'asc' }, { createdAt: 'asc' }],
          include: { options: true },
        },
      },
    });
    if (!bank) return {};
    const key: Record<string, string> = {};
    bank.questions.forEach((q, idx) => {
      const correctOpt = q.options.find((o) => o.isCorrect);
      const ans = (correctOpt?.label || q.answerKey || '').toUpperCase().trim();
      if (ans) key[String(idx + 1)] = ans;
    });
    return key;
  }

  async scanLjkImage(user: UserKonteksTesIq, sesiId: string, fileBuffer: Buffer) {
    const sesi = await this.prisma.tesIqSesi.findUnique({ where: { id: sesiId } });
    if (!sesi) throw new NotFoundException('Sesi Tes IQ tidak ditemukan.');
    if (user.scope !== 'GLOBAL' && !sesi.isPublishedToCabang) {
      throw new ForbiddenException('Sesi Tes IQ ini belum dibuka untuk cabang.');
    }

    const omr = await this.omrService.processImage(fileBuffer, { totalSoal: sesi.jumlahSoal });

    // Cocokkan santri berdasarkan 10 digit NIS Lokal / NISN (dibatasi ke cabang user jika CABANG)
    const strippedDigits = omr.nisLokal.replace(/^0+/, '');
    const whereStudent: Record<string, unknown> = { isActive: true };
    if (user.scope === 'CABANG' && user.cabangId) {
      whereStudent.cabangId = user.cabangId;
    } else if (user.scope === 'WILAYAH' && user.wilayahId) {
      whereStudent.wilayahId = user.wilayahId;
    }

    let matchedStudent = null;
    if (strippedDigits.length >= 3) {
      matchedStudent = await this.prisma.student.findFirst({
        where: {
          ...whereStudent,
          biodata: {
            OR: [
              { nisLokal: omr.nisLokal },
              { nisLokal: { endsWith: strippedDigits } },
              { nisn: omr.nisLokal },
              { nisn: { endsWith: strippedDigits } },
            ],
          },
        },
        select: {
          id: true,
          cabangId: true,
          wilayahId: true,
          biodata: { select: { fullName: true, nisLokal: true, nisn: true, tanggalLahir: true } },
          cabang: { select: { id: true, name: true, kode: true } },
        },
      });
    }

    const basePayload: Record<string, unknown> = {
      sesiId: sesi.id,
      kodeCabang: omr.kodeCabang,
      nisLokal: omr.nisLokal,
      jawaban: omr.jawaban,
      totalSoal: omr.totalSoal,
      confidence: omr.confidence,
      ambiguities: omr.ambiguities,
      multiMarkedQuestions: omr.multiMarkedQuestions,
      allMarkersFound: omr.allMarkersFound,
      student: matchedStudent
        ? {
            id: matchedStudent.id,
            fullName: matchedStudent.biodata.fullName,
            nisLokal: matchedStudent.biodata.nisLokal,
            nisn: matchedStudent.biodata.nisn,
            cabangName: matchedStudent.cabang?.name ?? null,
          }
        : null,
    };

    // Jika Admin Pusat (GLOBAL), boleh melihat preview skor langsung
    if (user.scope === 'GLOBAL') {
      const answerKey = await this.loadAnswerKey(sesi.questionBankId);
      const skorMentah = hitungSkorMentahIq(omr.jawaban, answerKey, sesi.jumlahSoal);
      const normaList = await this.listNorma();
      const usia = hitungUsiaSaatTes(matchedStudent?.biodata.tanggalLahir ?? null);
      const iq = konversiSkorKeIq(skorMentah.jumlahBenar, usia, normaList);
      basePayload.answerKey = answerKey;
      basePayload.jumlahBenar = skorMentah.jumlahBenar;
      basePayload.jumlahSalah = skorMentah.jumlahSalah;
      basePayload.jumlahKosong = skorMentah.jumlahKosong;
      basePayload.nilaiIq = iq.nilaiIq;
      basePayload.kategoriIq = iq.kategoriIq;
    }

    return stripSensitiveScoreForNonAdmin(basePayload, user.scope);
  }

  // ==========================================
  // 5. SIMPAN HASIL MASSAL (HITUNG SKOR DI SERVER, BLIND UNTUK CABANG)
  // ==========================================
  async confirmBulk(user: UserKonteksTesIq, items: ConfirmTesIqItemDto[]) {
    if (!items || items.length === 0) {
      throw new BadRequestException('Daftar lembar jawaban tidak boleh kosong.');
    }

    const sesiIds = Array.from(new Set(items.map((i) => i.sesiId)));
    const sesiList = await this.prisma.tesIqSesi.findMany({ where: { id: { in: sesiIds } } });
    const sesiMap = new Map(sesiList.map((s) => [s.id, s]));

    const normaList = await this.listNorma();
    const keyCache = new Map<string, Record<string, string>>();

    const results: Array<{ studentId: string; success: boolean; error?: string }> = [];
    let successCount = 0;

    for (const item of items) {
      try {
        const sesi = sesiMap.get(item.sesiId);
        if (!sesi) throw new NotFoundException('Sesi Tes IQ tidak ditemukan.');
        if (user.scope !== 'GLOBAL' && !sesi.isPublishedToCabang) {
          throw new ForbiddenException('Sesi Tes IQ belum dibuka untuk cabang.');
        }

        const student = await this.prisma.student.findUnique({
          where: { id: item.studentId },
          include: {
            biodata: { select: { tanggalLahir: true, nisLokal: true, nisn: true } },
            cabang: { select: { id: true, kode: true, wilayahId: true } },
          },
        });
        if (!student || !student.cabangId) {
          throw new NotFoundException('Data santri atau cabang santri tidak valid.');
        }

        // Anti-IDOR: Cabang hanya boleh submit santri miliknya sendiri
        if (user.scope === 'CABANG' && student.cabangId !== user.cabangId) {
          throw new ForbiddenException('Anda tidak berhak mengirim jawaban santri dari cabang lain.');
        }
        if (user.scope === 'WILAYAH' && student.wilayahId !== user.wilayahId) {
          throw new ForbiddenException('Anda tidak berhak mengirim jawaban santri dari wilayah lain.');
        }

        let answerKey = keyCache.get(sesi.id);
        if (!answerKey) {
          answerKey = await this.loadAnswerKey(sesi.questionBankId);
          keyCache.set(sesi.id, answerKey);
        }

        const totalSoal = item.totalSoal ?? sesi.jumlahSoal;
        const skorMentah = hitungSkorMentahIq(item.jawaban || {}, answerKey, totalSoal);
        const usiaSaatTes = hitungUsiaSaatTes(student.biodata.tanggalLahir);
        const iq = konversiSkorKeIq(skorMentah.jumlahBenar, usiaSaatTes, normaList);

        await this.prisma.tesIqHasil.upsert({
          where: {
            sesiId_studentId: {
              sesiId: sesi.id,
              studentId: student.id,
            },
          },
          update: {
            cabangId: student.cabangId,
            wilayahId: student.wilayahId || student.cabang?.wilayahId || null,
            kodeCabang: item.kodeCabang || student.cabang?.kode || null,
            nisLokal: item.nisLokal || student.biodata.nisLokal || student.biodata.nisn || null,
            usiaSaatTes,
            jawaban: item.jawaban,
            totalSoal,
            jumlahBenar: skorMentah.jumlahBenar,
            jumlahSalah: skorMentah.jumlahSalah,
            jumlahKosong: skorMentah.jumlahKosong,
            nilaiIq: iq.nilaiIq,
            kategoriIq: iq.kategoriIq,
            confidence: item.confidence ?? null,
            submittedById: user.id ?? null,
          },
          create: {
            sesiId: sesi.id,
            studentId: student.id,
            cabangId: student.cabangId,
            wilayahId: student.wilayahId || student.cabang?.wilayahId || null,
            kodeCabang: item.kodeCabang || student.cabang?.kode || null,
            nisLokal: item.nisLokal || student.biodata.nisLokal || student.biodata.nisn || null,
            usiaSaatTes,
            jawaban: item.jawaban,
            totalSoal,
            jumlahBenar: skorMentah.jumlahBenar,
            jumlahSalah: skorMentah.jumlahSalah,
            jumlahKosong: skorMentah.jumlahKosong,
            nilaiIq: iq.nilaiIq,
            kategoriIq: iq.kategoriIq,
            confidence: item.confidence ?? null,
            submittedById: user.id ?? null,
          },
        });

        successCount++;
        results.push({ studentId: item.studentId, success: true });
      } catch (err: unknown) {
        results.push({
          studentId: item.studentId,
          success: false,
          error: err instanceof Error ? err.message : 'Gagal menyimpan lembar jawaban.',
        });
      }
    }

    const failedCount = items.length - successCount;
    return {
      success: failedCount === 0,
      message:
        user.scope === 'GLOBAL'
          ? `Berhasil menyimpan dan menghitung skor IQ untuk ${successCount} dari ${items.length} santri.`
          : `Berhasil mengirim ${successCount} dari ${items.length} lembar jawaban Tes IQ ke Pusat.`,
      successCount,
      failedCount,
      results,
    };
  }

  // ==========================================
  // 6. HASIL & SKOR IQ (KHUSUS ADMIN PUSAT / AUDITOR)
  // ==========================================
  async listHasilAdmin(
    sesiId: string,
    query: { wilayahId?: string; cabangId?: string; kategoriIq?: string; search?: string },
  ) {
    const where: Record<string, unknown> = { sesiId };
    if (query.wilayahId) where.wilayahId = query.wilayahId;
    if (query.cabangId) where.cabangId = query.cabangId;
    if (query.kategoriIq) where.kategoriIq = query.kategoriIq;
    if (query.search?.trim()) {
      const q = query.search.trim();
      where.OR = [
        { nisLokal: { contains: q, mode: 'insensitive' } },
        { student: { biodata: { fullName: { contains: q, mode: 'insensitive' } } } },
        { cabang: { name: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const rows = await this.prisma.tesIqHasil.findMany({
      where,
      include: {
        student: {
          select: {
            id: true,
            grupDaimi: true,
            biodata: { select: { fullName: true, nisLokal: true, nisn: true, tanggalLahir: true, jenisKelamin: true } },
          },
        },
        cabang: { select: { id: true, name: true, kode: true } },
        wilayah: { select: { id: true, name: true } },
      },
      orderBy: [{ nilaiIq: 'desc' }, { jumlahBenar: 'desc' }],
    });

    // Ringkasan distribusi kategori IQ
    const kategoriCounts: Record<string, number> = {};
    let totalIq = 0;
    let countIq = 0;
    for (const r of rows) {
      const kat = r.kategoriIq || 'Belum Terkonversi';
      kategoriCounts[kat] = (kategoriCounts[kat] ?? 0) + 1;
      if (r.nilaiIq !== null) {
        totalIq += r.nilaiIq;
        countIq++;
      }
    }

    return {
      summary: {
        totalPeserta: rows.length,
        rataRataIq: countIq > 0 ? Math.round(totalIq / countIq) : null,
        kategoriCounts,
      },
      data: rows,
    };
  }

  async recalculateSesi(sesiId: string) {
    const sesi = await this.prisma.tesIqSesi.findUnique({ where: { id: sesiId } });
    if (!sesi) throw new NotFoundException('Sesi Tes IQ tidak ditemukan.');

    const [answerKey, normaList, hasilList] = await Promise.all([
      this.loadAnswerKey(sesi.questionBankId),
      this.listNorma(),
      this.prisma.tesIqHasil.findMany({
        where: { sesiId },
        include: { student: { include: { biodata: { select: { tanggalLahir: true } } } } },
      }),
    ]);

    let updatedCount = 0;
    for (const h of hasilList) {
      const jawabanObj = (h.jawaban && typeof h.jawaban === 'object' ? h.jawaban : {}) as Record<
        string,
        string
      >;
      const skorMentah = hitungSkorMentahIq(jawabanObj, answerKey, sesi.jumlahSoal);
      const usia = hitungUsiaSaatTes(h.student.biodata.tanggalLahir, h.createdAt);
      const iq = konversiSkorKeIq(skorMentah.jumlahBenar, usia, normaList);

      await this.prisma.tesIqHasil.update({
        where: { id: h.id },
        data: {
          totalSoal: sesi.jumlahSoal,
          usiaSaatTes: usia,
          jumlahBenar: skorMentah.jumlahBenar,
          jumlahSalah: skorMentah.jumlahSalah,
          jumlahKosong: skorMentah.jumlahKosong,
          nilaiIq: iq.nilaiIq,
          kategoriIq: iq.kategoriIq,
        },
      });
      updatedCount++;
    }

    return {
      message: `Skor mentah & konversi IQ untuk ${updatedCount} santri berhasil dihitung ulang.`,
      updatedCount,
    };
  }

  async deleteHasil(id: string) {
    const existing = await this.prisma.tesIqHasil.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Data hasil Tes IQ tidak ditemukan.');
    return this.prisma.tesIqHasil.delete({ where: { id } });
  }
}
