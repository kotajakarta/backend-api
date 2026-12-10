import {
  Injectable,
  Inject,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { MinioService } from '../../../common/minio/minio.service.js';
import { getLjkActiveMode, isLjkBulkPdfEnabled } from '../../../common/utils/module-guard.js';
import { LjkOmrService } from './ljk-omr.service.js';
import { ScanLjkDto } from './dto/scan-ljk.dto.js';
import { ConfirmLjkDto } from './dto/confirm-ljk.dto.js';
import { UpdateLjkDto } from './dto/update-ljk.dto.js';
import {
  buildLjkWhereClause,
  buildLjkStudentWhereClause,
  computeLjkSummary,
  computeLjkAnalytics,
  type LjkFilterQuery,
  type LjkStudentSearchQuery,
  type LjkStudentOption,
  type LjkScopeUser,
  type LjkSummaryResult,
  type LjkAnalyticsResult,
} from './ljk-query.helper.js';
import { resolveQuestionBankForScan } from './ljk-bank-resolver.helper.js';
import {
  resolveEffectiveLjkTipeUjian,
  evaluateRemedialNilaiUpdate,
  type LjkTipeUjian,
} from '../remedial.helper.js';
import path from 'path';

@Injectable()
export class LjkService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MinioService) private readonly minioService: MinioService,
    @Inject(LjkOmrService) private readonly omrService: LjkOmrService,
  ) {}

  /**
   * Memproses unggahan file LJK, mengekstrak data OMR, dan mencocokkan dengan data master
   */
  async scanLjkFile(file: any, hints: ScanLjkDto, user: any) {
    if (user?.scope !== 'GLOBAL' && !isLjkBulkPdfEnabled()) {
      throw new ForbiddenException(
        'Fitur Upload PDF Masal LJK (OMR) saat ini sedang dinonaktifkan oleh Administrator Pusat.',
      );
    }
    if (!file || !file.buffer) {
      throw new BadRequestException('File gambar LJK wajib diunggah.');
    }

    // 1. Simpan file gambar ke MinIO / Storage
    const ext = (path.extname(file.originalname) || '.jpg').toLowerCase();
    const filename = `ljk_${Date.now()}_${Math.round(Math.random() * 1e8)}${ext}`;
    const objectKey = `ljk/${filename}`;

    try {
      await this.minioService.uploadBuffer(objectKey, file.buffer, file.mimetype || 'image/jpeg');
    } catch (err) {
      console.warn('Gagal upload gambar LJK ke MinIO:', err);
    }
    const fileUrl = `/api/v1/formal/ljk/image/${filename}`;

    // 2. Cari Naskah Soal Resmi jika ada atau gunakan questionBankId spesifik
    let questionBank: any = null;
    let answerKey: Record<string, string> = {};

    let mapelHint = hints.mapel;
    if (!mapelHint && hints.mataPelajaranId) {
      const mp = await this.prisma.mataPelajaran.findUnique({
        where: { id: hints.mataPelajaranId },
        select: { name: true },
      });
      if (mp) mapelHint = mp.name;
    }

    let kelasHint = hints.kelas;
    if (!kelasHint && hints.kelasId) {
      const kl = await this.prisma.kelas.findUnique({
        where: { id: hints.kelasId },
        select: { name: true, tingkat: true },
      });
      if (kl) kelasHint = kl.tingkat ? `Kelas ${kl.tingkat}` : kl.name;
    }

    const activeLjkMode = getLjkActiveMode();
    const isGlobalUser = user?.scope === 'GLOBAL';
    const effectiveTipeUjian: LjkTipeUjian = resolveEffectiveLjkTipeUjian({
      isGlobalUser,
      activeLjkMode,
      requestedTipeUjian: hints.tipeUjian,
    });

    let hasExplicitQuestionBank = false;
    if (hints.questionBankId) {
      questionBank = await this.prisma.questionBank.findUnique({
        where: { id: hints.questionBankId },
        include: {
          questions: {
            orderBy: { orderIndex: 'asc' },
            include: { options: true },
          },
        },
      });
      hasExplicitQuestionBank = Boolean(questionBank);
    } else if (mapelHint && kelasHint) {
      questionBank = await resolveQuestionBankForScan(this.prisma, {
        subjectName: mapelHint,
        kelasRaw: kelasHint,
        tipeUjian: effectiveTipeUjian,
        semester: hints.semester,
        tahunAjaran: hints.tahunAjaran,
      });
    }
    if (questionBank && questionBank.questions) {
      let targetQuestions = questionBank.questions;
      if (effectiveTipeUjian === 'TRY_OUT') {
        const tryoutQs = questionBank.questions.filter((q: any) => q.isTryout);
        if (tryoutQs.length > 0) targetQuestions = tryoutQs;
      } else {
        const examQs = questionBank.questions.filter((q: any) => q.isExam);
        if (examQs.length > 0) targetQuestions = examQs;
      }

      targetQuestions.forEach((q: any, idx: number) => {
        const qNum = (idx + 1).toString();
        // Cari kunci jawaban dari opsi isCorrect = true atau field answerKey
        const correctOpt = q.options?.find((o: any) => o.isCorrect);
        if (correctOpt) {
          answerKey[qNum] = correctOpt.label.toUpperCase();
        } else if (q.answerKey) {
          answerKey[qNum] = q.answerKey.toUpperCase();
        }
      });
    }

    // 3. Ekstraksi OMR menggunakan Sharp
    const parsedTotalSoal = (hints as any).totalSoal ? Number((hints as any).totalSoal) : undefined;
    const omrResult = await this.omrService.processLjkImage(file.buffer, {
      mapel: questionBank?.subject || mapelHint,
      kelas: questionBank?.gradeLevel || kelasHint,
      semester: questionBank?.semester || hints.semester,
      questionBankId: questionBank?.id,
      answerKey: Object.keys(answerKey).length > 0 ? answerKey : undefined,
      totalSoal: (parsedTotalSoal && [25, 30, 40, 50].includes(parsedTotalSoal)) ? (parsedTotalSoal as 25 | 30 | 40 | 50) : undefined,
    });

    // 3.5. Resolusi Tipe Ujian:
    // Jika mode efektif adalah REMEDIAL, pertahankan REMEDIAL (karena lembar LJK remedial memakai lembar Ujian Asli).
    // Non-Global: mengikuti activeLjkMode, kecuali boleh paralel REMEDIAL saat fase UJIAN_ASLI.
    // Global Admin: prioritas REMEDIAL jika dipilih, lalu OMR jika terdeteksi, fallback ke effectiveTipeUjian.
    const detectedTipeUjian: LjkTipeUjian =
      effectiveTipeUjian === 'REMEDIAL'
        ? 'REMEDIAL'
        : !isGlobalUser
          ? effectiveTipeUjian
          : omrResult.tipeUjian || effectiveTipeUjian;

    const buildAnswerKeyFromBank = (bank: any, tipe: LjkTipeUjian): Record<string, string> => {
      const built: Record<string, string> = {};
      const bankQuestions = bank?.questions ?? [];
      let targetQuestions = bankQuestions;
      if (tipe === 'TRY_OUT') {
        const tryoutQs = bankQuestions.filter((q: any) => q.isTryout);
        if (tryoutQs.length > 0) targetQuestions = tryoutQs;
      } else {
        const examQs = bankQuestions.filter((q: any) => q.isExam);
        if (examQs.length > 0) targetQuestions = examQs;
      }
      targetQuestions.forEach((q: any, idx: number) => {
        const qNum = (idx + 1).toString();
        const correctOpt = q.options?.find((o: any) => o.isCorrect);
        if (correctOpt) built[qNum] = correctOpt.label.toUpperCase();
        else if (q.answerKey) built[qNum] = q.answerKey.toUpperCase();
      });
      return built;
    };

    const recalcOmrScore = (keyMap: Record<string, string>, fallbackTotal?: number) => {
      if (Object.keys(keyMap).length === 0) return;
      let benar = 0;
      let salah = 0;
      let kosong = 0;
      const totalSoal = Object.keys(keyMap).length || fallbackTotal || omrResult.totalSoal;
      for (let i = 1; i <= totalSoal; i++) {
        const siswa = (omrResult.jawaban[i.toString()] || '').toUpperCase().trim();
        const kunci = (keyMap[i.toString()] || '').toUpperCase().trim();
        if (!siswa) {
          kosong++;
        } else if (siswa.includes(',')) {
          // Jawaban ganda (menghitamkan > 1 bulatan) dihitung SALAH
          salah++;
        } else if (kunci && siswa === kunci) {
          benar++;
        } else {
          salah++;
        }
      }
      omrResult.totalSoal = totalSoal;
      omrResult.jumlahBenar = benar;
      omrResult.jumlahSalah = salah;
      omrResult.jumlahKosong = kosong;
      omrResult.skor = Math.round((benar / totalSoal) * 100);
    };

    // 3.55. Resolusi Data Santri berdasarkan NISN terlebih dahulu agar grupDaimi
    // (mis. IBTIDAI vs IHZARI) dapat dipakai untuk memilih kunci jawaban mapel agama yang kode mapelnya sama.
    let matchedStudent: any = null;
    if (omrResult.nisn) {
      matchedStudent = await this.prisma.student.findFirst({
        where: {
          OR: [
            { biodata: { nisn: omrResult.nisn } },
            { siswaFormal: { nisn: omrResult.nisn } },
          ],
        },
        include: {
          biodata: { select: { fullName: true, nisn: true } },
          cabang: { select: { id: true, name: true, kode: true } },
          siswaFormal: {
            include: {
              kelas: { select: { id: true, name: true, tingkat: true } },
            },
          },
          dataDaimi: {
            include: {
              grup: { select: { id: true, name: true, jenis: true } },
            },
          },
        },
      });
    }

    const studentGrupDaimi: string | null =
      matchedStudent?.dataDaimi?.grup?.jenis ||
      matchedStudent?.dataDaimi?.grup?.name ||
      matchedStudent?.grupDaimi ||
      null;

    // 3.6. Auto-lookup Mata Pelajaran & QuestionBank dari Kode Mapel yang terdeteksi OMR
    // Jika user sudah memilih questionBankId secara eksplisit (misal dari Bank Soal atau dropdown),
    // pertahankan bank soal tersebut agar tidak tertimpa oleh kodeMapelNum yang salah baca.
    let detectedMataPelajaran: { id: string; name: string; kodeMapel: string | null } | null = null;
    if (omrResult.kodeMapelNum) {
      detectedMataPelajaran = await this.prisma.mataPelajaran.findFirst({
        where: { kodeMapel: omrResult.kodeMapelNum },
        select: { id: true, name: true, kodeMapel: true },
      });

      if (detectedMataPelajaran && !hasExplicitQuestionBank) {
        // Override mapel dari OMR — ini yang tertera di LJK siswa, bukan filter UI
        omrResult.mapel = detectedMataPelajaran.name;

        const autoBank = await resolveQuestionBankForScan(this.prisma, {
          subjectName: detectedMataPelajaran.name,
          kelasRaw: omrResult.kelas || matchedStudent?.siswaFormal?.kelas?.tingkat || kelasHint,
          grupDaimi: studentGrupDaimi,
          tipeUjian: detectedTipeUjian,
          semester: hints.semester,
          tahunAjaran: hints.tahunAjaran,
        });

        if (autoBank) {
          questionBank = autoBank;
          answerKey = buildAnswerKeyFromBank(autoBank, detectedTipeUjian);
          recalcOmrScore(answerKey, (autoBank as any).totalQuestions);
        } else if (
          questionBank &&
          !(questionBank.subject || '').toLowerCase().includes(detectedMataPelajaran.name.toLowerCase())
        ) {
          // Hindari memakai kunci jawaban mapel lain jika mapel OMR ambigu (mis. belum ada grup siswa)
          questionBank = null;
          answerKey = {};
          omrResult.jumlahBenar = undefined;
          omrResult.jumlahSalah = undefined;
          omrResult.jumlahKosong = undefined;
          omrResult.skor = undefined;
        }
      }
    } else if (!hasExplicitQuestionBank && !questionBank && mapelHint && studentGrupDaimi) {
      // Fallback: jika kodeMapelNum tidak terbaca OMR tapi mapel sudah dipilih di UI
      // dan pada langkah 2 belum ketemu karena belum tahu grupDaimi siswa
      const grupBank = await resolveQuestionBankForScan(this.prisma, {
        subjectName: mapelHint,
        kelasRaw: omrResult.kelas || matchedStudent?.siswaFormal?.kelas?.tingkat || kelasHint,
        grupDaimi: studentGrupDaimi,
        tipeUjian: detectedTipeUjian,
        semester: hints.semester,
        tahunAjaran: hints.tahunAjaran,
      });

      if (grupBank) {
        questionBank = grupBank;
        answerKey = buildAnswerKeyFromBank(grupBank, detectedTipeUjian);
        recalcOmrScore(answerKey, (grupBank as any).totalQuestions);
      }
    }

    if (questionBank && detectedTipeUjian !== effectiveTipeUjian && Object.keys(answerKey).length > 0) {
      // Jika tipeUjian dari OMR berbeda dari hint awal, bangun ulang kunci jawaban
      answerKey = buildAnswerKeyFromBank(questionBank, detectedTipeUjian);
      recalcOmrScore(answerKey, questionBank.totalQuestions);
    }

    // 4. Resolusi Cabang berdasarkan Kode Cabang
    let matchedCabang: any = null;
    if (omrResult.kodeCabang) {
      matchedCabang = await this.prisma.cabang.findFirst({
        where: {
          OR: [
            { kode: omrResult.kodeCabang },
            { name: { contains: omrResult.kodeCabang, mode: 'insensitive' } },
          ],
        },
        select: { id: true, name: true, kode: true },
      });
    }

    // 6. Resolusi Kelas dari omrResult.kelas (tingkat yang terdeteksi di LJK)
    let detectedKelas: { id: string; name: string; tingkat: string | null } | null = null;
    if (matchedStudent?.siswaFormal?.kelas) {
      // Prioritas 1: Kelas resmi siswa dari siswaFormal (akurasi 100%)
      detectedKelas = {
        id: matchedStudent.siswaFormal.kelas.id,
        name: matchedStudent.siswaFormal.kelas.name,
        tingkat: matchedStudent.siswaFormal.kelas.tingkat,
      };
    } else if (hints.kelasId) {
      // Prioritas 2: Dari filter kelas yang dipilih di UI
      const k = await this.prisma.kelas.findUnique({
        where: { id: hints.kelasId },
        select: { id: true, name: true, tingkat: true },
      });
      if (k) detectedKelas = k;
    } else if (omrResult.kelas) {
      // Prioritas 3: Cari kelas aktif berdasarkan tingkat dan cabang
      const targetCabangId = matchedCabang?.id;
      const kelasTingkatStr = omrResult.kelas.replace(/\D/g, '');
      if (kelasTingkatStr) {
        detectedKelas = await this.prisma.kelas.findFirst({
          where: {
            tingkat: kelasTingkatStr,
            isActive: true,
            ...(targetCabangId ? { cabangId: targetCabangId } : {}),
          },
          select: { id: true, name: true, tingkat: true },
        });
      }
      if (!detectedKelas) {
        detectedKelas = await this.prisma.kelas.findFirst({
          where: {
            name: { contains: omrResult.kelas, mode: 'insensitive' },
            isActive: true,
            ...(targetCabangId ? { cabangId: targetCabangId } : {}),
          },
          select: { id: true, name: true, tingkat: true },
        });
      }
    }

    return {
      ...omrResult,
      tipeUjian: detectedTipeUjian,
      tipeUjianDetectedFromOmr: omrResult.tipeUjian ?? null,
      fileUrl,
      // mataPelajaranId dan kelasId yang terdeteksi dari LJK — frontend WAJIB pakai ini
      mataPelajaranId: detectedMataPelajaran?.id || null,
      mataPelajaranDetected: detectedMataPelajaran
        ? { id: detectedMataPelajaran.id, name: detectedMataPelajaran.name, kodeMapel: detectedMataPelajaran.kodeMapel }
        : null,
      kelasId: detectedKelas?.id || null,
      kelasDetected: detectedKelas
        ? { id: detectedKelas.id, name: detectedKelas.name, tingkat: detectedKelas.tingkat }
        : null,
      cabang: matchedCabang,
      student: matchedStudent
        ? {
            id: matchedStudent.id,
            namaLengkap: matchedStudent.biodata?.fullName || 'Siswa Terdaftar',
            nisn: matchedStudent.biodata?.nisn || omrResult.nisn,
            cabangName: matchedStudent.cabang?.name,
            grupDaimi: studentGrupDaimi,
          }
        : null,
      questionBank: questionBank
        ? {
            id: questionBank.id,
            title: questionBank.title,
            subject: questionBank.subject,
            gradeLevel: questionBank.gradeLevel,
            academicYear: questionBank.academicYear,
            semester: questionBank.semester,
            totalQuestions: questionBank.questions?.length || 25,
            isOfficial: questionBank.isOfficial,
            answerKey: Object.keys(answerKey).length > 0 ? answerKey : undefined,
          }
        : null,
      answerKey: Object.keys(answerKey).length > 0 ? answerKey : undefined,
    };
  }

  /**
   * Menyimpan hasil ekstraksi LJK yang sudah diverifikasi / diedit oleh user
   */
  async confirmLjkResult(dto: ConfirmLjkDto, user: any) {
    // 1. Validasi / Resolusi Cabang
    let cabangId = dto.cabangId;
    if (!cabangId && dto.kodeCabang) {
      const c = await this.prisma.cabang.findFirst({
        where: { kode: dto.kodeCabang },
        select: { id: true },
      });
      if (c) cabangId = c.id;
    }

    // 2. Validasi / Resolusi Siswa
    let studentId = dto.studentId;
    let studentRegisteredKelasId: string | null = null;
    let studentRegisteredCabangId: string | null = null;

    if (!studentId && dto.nisn) {
      const s = await this.prisma.student.findFirst({
        where: {
          OR: [
            { biodata: { nisn: dto.nisn } },
            { siswaFormal: { nisn: dto.nisn } },
          ],
        },
        select: {
          id: true,
          cabangId: true,
          siswaFormal: { select: { kelasId: true, tingkat: true } },
        },
      });
      if (s) {
        studentId = s.id;
        studentRegisteredCabangId = s.cabangId;
        if (s.siswaFormal?.kelasId) studentRegisteredKelasId = s.siswaFormal.kelasId;
      }
    } else if (studentId) {
      const s = await this.prisma.student.findUnique({
        where: { id: studentId },
        select: {
          id: true,
          cabangId: true,
          siswaFormal: { select: { kelasId: true, tingkat: true } },
        },
      });
      if (s) {
        studentRegisteredCabangId = s.cabangId;
        if (s.siswaFormal?.kelasId) studentRegisteredKelasId = s.siswaFormal.kelasId;
      }
    }

    if (!cabangId && studentRegisteredCabangId) {
      cabangId = studentRegisteredCabangId;
    }

    // Resolusi Mata Pelajaran ID & Kelas ID
    // PENTING: Selalu re-resolve dari dto.mapel/kodeMapel untuk menghindari
    // mismatch saat frontend kirim mataPelajaranId dari filter UI, bukan dari scan LJK.
    let mataPelajaranId = dto.mataPelajaranId;
    if (dto.mapel) {
      // Cari mapel berdasarkan nama — ini dari hasil OMR scan, bukan filter UI
      const mpByName = await this.prisma.mataPelajaran.findFirst({
        where: { name: { contains: dto.mapel, mode: 'insensitive' } },
        select: { id: true, name: true },
      });
      if (mpByName) {
        mataPelajaranId = mpByName.id; // override dengan yang benar dari scan
      } else if (!mataPelajaranId) {
        // Fallback: cari by kodeMapel
        const mpByKode = await this.prisma.mataPelajaran.findFirst({
          where: { kodeMapel: { contains: dto.mapel, mode: 'insensitive' } },
          select: { id: true },
        });
        if (mpByKode) mataPelajaranId = mpByKode.id;
      }
    }

    // Resolusi kelasId:
    // Prioritas 1: Kelas resmi siswa dari siswaFormal (akurasi 100% per-siswa)
    // Prioritas 2: dto.kelasId (dari filter UI saat scan)
    // Prioritas 3: Cari kelas aktif berdasarkan tingkat di cabang yang sesuai
    let kelasId = studentRegisteredKelasId || dto.kelasId;
    if (!kelasId && dto.kelas) {
      const kelasTingkatStr = dto.kelas.replace(/\D/g, '');
      let resolvedKelas: any = null;
      if (kelasTingkatStr) {
        resolvedKelas = await this.prisma.kelas.findFirst({
          where: {
            tingkat: kelasTingkatStr,
            isActive: true,
            ...(cabangId ? { cabangId } : {}),
          },
          select: { id: true },
        });
      }
      if (!resolvedKelas) {
        resolvedKelas = await this.prisma.kelas.findFirst({
          where: {
            name: { contains: dto.kelas, mode: 'insensitive' },
            isActive: true,
            ...(cabangId ? { cabangId } : {}),
          },
          select: { id: true },
        });
      }
      if (resolvedKelas) kelasId = resolvedKelas.id;
    }

    // 3. Guard: jangan izinkan menyimpan hasil VERIFIED dengan semua jawaban salah (skor 0) tanpa questionBankId
    if (!dto.questionBankId && (dto.jumlahBenar ?? 0) === 0 && (dto.jumlahSalah ?? 0) > 0) {
      throw new BadRequestException(
        'Kunci jawaban Bank Soal tidak ditemukan untuk lembar LJK ini. Pilih naskah Bank Soal terlebih dahulu sebelum menyimpan hasil koreksi.',
      );
    }

    // 3.5. Hitung Ulang Skor jika ada questionBankId
    let jumlahBenar = dto.jumlahBenar;
    let jumlahSalah = dto.jumlahSalah;
    let jumlahKosong = dto.jumlahKosong;
    let skor = dto.skor;

    // Pastikan formula skor konsisten: untuk 25 soal, skor = jumlahBenar * 4 (misal: 25 -> 100, 24 -> 96, 23 -> 92)
    const totalSoal = dto.totalSoal || 25;
    if (jumlahBenar !== undefined && jumlahBenar !== null) {
      const calculatedExpected = Math.round((jumlahBenar / totalSoal) * 100);
      if (skor === undefined || skor === null || Math.abs(skor - calculatedExpected) > 5) {
        skor = calculatedExpected;
      }
    }

    // Resolusi final tipeUjian: non-Global dikunci mengikuti mode aktif Pusat,
    // namun saat fase UJIAN_ASLI boleh memilih REMEDIAL secara paralel antar-cabang.
    const activeLjkMode = getLjkActiveMode();
    const isGlobalUser = user?.scope === 'GLOBAL';
    const resolvedTipeUjian: LjkTipeUjian = resolveEffectiveLjkTipeUjian({
      isGlobalUser,
      activeLjkMode,
      requestedTipeUjian: dto.tipeUjian,
    });

    if (dto.questionBankId && (skor === undefined || skor === null)) {
      const qb = await this.prisma.questionBank.findUnique({
        where: { id: dto.questionBankId },
        include: {
          questions: {
            orderBy: { orderIndex: 'asc' },
            include: { options: true },
          },
        },
      });

      if (qb && qb.questions.length > 0) {
        let benar = 0;
        let salah = 0;
        let kosong = 0;

        let targetQuestions = qb.questions;
        if (resolvedTipeUjian === 'TRY_OUT') {
          const tryoutQs = qb.questions.filter((q: any) => q.isTryout);
          if (tryoutQs.length > 0) targetQuestions = tryoutQs;
        } else {
          const examQs = qb.questions.filter((q: any) => q.isExam);
          if (examQs.length > 0) targetQuestions = examQs;
        }

        targetQuestions.forEach((q, idx) => {
          const qNum = (idx + 1).toString();
          const studentAns = (dto.jawaban[qNum] || '').toUpperCase().trim();
          const correctOpt = q.options?.find((o) => o.isCorrect);
          const keyAns = (correctOpt?.label || q.answerKey || '').toUpperCase().trim();

          if (!studentAns) {
            kosong++;
          } else if (keyAns && studentAns === keyAns) {
            benar++;
          } else {
            salah++;
          }
        });

        jumlahBenar = benar;
        jumlahSalah = salah;
        jumlahKosong = kosong;
        // Formula: benar × 4 (25 soal × 4 = 100 poin maks)
        skor = benar * 4;
      }
    }

    // Validasi awal khusus mode REMEDIAL sebelum menyimpan ke LjkResult:
    // Siswa wajib sudah punya nilai awal < 75 agar tidak menimpa siswa yang sudah tuntas atau belum ujian asli.
    const isTryOut = resolvedTipeUjian === 'TRY_OUT';
    const isRemedial = resolvedTipeUjian === 'REMEDIAL';
    let remedialEvaluation: ReturnType<typeof evaluateRemedialNilaiUpdate> | null = null;
    let resolvedTahunAjaranForSync = dto.tahunAjaran;
    const semesterNormForSync = dto.semester?.toLowerCase().includes('genap') ? 'Genap' : 'Ganjil';

    if (isRemedial) {
      if (!studentId || !mataPelajaranId) {
        throw new BadRequestException(
          'Mode Remedial membutuhkan data Siswa dan Mata Pelajaran yang valid.',
        );
      }
      if (!resolvedTahunAjaranForSync) {
        const setting = await this.prisma.pengaturanAkademik.findFirst();
        resolvedTahunAjaranForSync = setting?.tahunAjaran || '2026/2027';
      }
      const existingNilai = await this.prisma.nilaiFormal.findUnique({
        where: {
          studentId_mataPelajaranId_tahunAjaran_semester: {
            studentId,
            mataPelajaranId,
            tahunAjaran: resolvedTahunAjaranForSync,
            semester: semesterNormForSync,
          },
        },
      });
      remedialEvaluation = evaluateRemedialNilaiUpdate({
        currentNilaiAkhir: existingNilai?.nilaiAkhir,
        currentNilaiAwal: existingNilai?.nilaiAwal,
        currentNilaiRemedial: existingNilai?.nilaiRemedial,
        currentJumlahRemedial: existingNilai?.jumlahRemedial,
        skorRemedial: skor ?? 0,
      });
      if (!remedialEvaluation.ok) {
        throw new BadRequestException(remedialEvaluation.message);
      }
    }

    // 4. Simpan ke database LjkResult
    const created = await this.prisma.ljkResult.create({
      data: {
        kodeCabang: dto.kodeCabang,
        cabangId,
        mapel: dto.mapel,
        mataPelajaranId,
        semester: dto.semester,
        kelas: dto.kelas,
        kelasId,
        nisn: dto.nisn,
        studentId,
        jawaban: dto.jawaban as any,
        totalSoal: dto.totalSoal || 25,
        jumlahBenar,
        jumlahSalah,
        jumlahKosong,
        skor,
        fileUrl: dto.fileUrl,
        confidence: dto.confidence,
        status: dto.status || 'VERIFIED',
        tipeUjian: resolvedTipeUjian,
        questionBankId: dto.questionBankId,
        createdById: user?.id,
      },
      include: {
        cabang: { select: { id: true, name: true, kode: true } },
        student: {
          include: {
            biodata: { select: { fullName: true, nisn: true } },
          },
        },
        questionBank: { select: { id: true, title: true, isOfficial: true } },
      },
    });

    // 5. Otomatis Sinkronisasi ke Nilai Formal e-Rapor Siswa (UJIAN_ASLI & REMEDIAL — TRY OUT tidak pernah masuk e-Rapor)
    let syncedToRapor = false;
    let syncedNilaiId: string | null = null;
    let nilaiRaporAkhir: number | null = null;
    let remedialStatus: 'TUNTAS' | 'WAJIB_REMEDIAL_LAGI' | null = null;
    const shouldSync = !isTryOut && dto.syncToNilaiRapor !== false;

    if (shouldSync && studentId && mataPelajaranId && (kelasId || studentRegisteredKelasId) && skor !== undefined && skor !== null) {
      try {
        let tahunAjaran = resolvedTahunAjaranForSync || dto.tahunAjaran;
        if (!tahunAjaran) {
          const setting = await this.prisma.pengaturanAkademik.findFirst();
          tahunAjaran = setting?.tahunAjaran || '2026/2027';
        }
        const semesterNorm = semesterNormForSync;

        let predikat = 'C+';
        if (skor >= 90) predikat = 'A';
        else if (skor >= 81) predikat = 'B+';
        else if (skor >= 76) predikat = 'B';

        // Pastikan RiwayatKelasFormal ada
        let riwayat = await this.prisma.riwayatKelasFormal.findUnique({
          where: {
            studentId_tahunAjaran_semester: {
              studentId,
              tahunAjaran,
              semester: semesterNorm,
            },
          },
        });

        // Tentukan finalKelasId yang paling akurat untuk siswa
        const finalKelasId = riwayat?.kelasId || studentRegisteredKelasId || kelasId;

        if (!riwayat && finalKelasId) {
          riwayat = await this.prisma.riwayatKelasFormal.create({
            data: {
              studentId,
              kelasId: finalKelasId,
              tahunAjaran,
              semester: semesterNorm,
            },
          });
        }

        if (isRemedial && remedialEvaluation?.ok) {
          const updatedNilai = await this.prisma.nilaiFormal.upsert({
            where: {
              studentId_mataPelajaranId_tahunAjaran_semester: {
                studentId,
                mataPelajaranId,
                tahunAjaran,
                semester: semesterNorm,
              },
            },
            update: {
              kelasId: finalKelasId,
              riwayatKelasId: riwayat?.id,
              nilaiAkhir: remedialEvaluation.nilaiAkhirBaru,
              nilaiPas: remedialEvaluation.nilaiAkhirBaru,
              nilaiAwal: remedialEvaluation.nilaiAwal,
              nilaiRemedial: remedialEvaluation.nilaiRemedialTerbaik,
              jumlahRemedial: remedialEvaluation.jumlahRemedial,
              predikat: remedialEvaluation.predikat,
            },
            create: {
              studentId,
              mataPelajaranId,
              kelasId: finalKelasId!,
              riwayatKelasId: riwayat?.id,
              tahunAjaran,
              semester: semesterNorm,
              nilaiAkhir: remedialEvaluation.nilaiAkhirBaru,
              nilaiPas: remedialEvaluation.nilaiAkhirBaru,
              nilaiAwal: remedialEvaluation.nilaiAwal,
              nilaiRemedial: remedialEvaluation.nilaiRemedialTerbaik,
              jumlahRemedial: remedialEvaluation.jumlahRemedial,
              predikat: remedialEvaluation.predikat,
            },
          });
          syncedToRapor = true;
          syncedNilaiId = updatedNilai.id;
          nilaiRaporAkhir = remedialEvaluation.nilaiAkhirBaru;
          remedialStatus = remedialEvaluation.statusRemedial;
        } else {
          // Upsert NilaiFormal (Mode Ujian Asli — perilaku lama 100% utuh)
          const updatedNilai = await this.prisma.nilaiFormal.upsert({
            where: {
              studentId_mataPelajaranId_tahunAjaran_semester: {
                studentId,
                mataPelajaranId,
                tahunAjaran,
                semester: semesterNorm,
              },
            },
            update: {
              kelasId: finalKelasId,
              riwayatKelasId: riwayat?.id,
              nilaiAkhir: skor,
              nilaiPas: skor,
              predikat,
            },
            create: {
              studentId,
              mataPelajaranId,
              kelasId: finalKelasId!,
              riwayatKelasId: riwayat?.id,
              tahunAjaran,
              semester: semesterNorm,
              nilaiAkhir: skor,
              nilaiPas: skor,
              predikat,
            },
          });

          syncedToRapor = true;
          syncedNilaiId = updatedNilai.id;
          nilaiRaporAkhir = skor;
        }
      } catch (syncErr) {
        console.error('Gagal otomatis sinkronkan nilai LJK ke e-Rapor:', syncErr);
      }
    }

    return {
      success: true,
      message: isTryOut
        ? `Hasil Try Out disimpan ke Riwayat & Analitik LJK (Skor: ${skor}, tidak dimasukkan ke e-Rapor).`
        : isRemedial
          ? remedialStatus === 'TUNTAS'
            ? `Hasil Remedial disimpan (Skor LJK: ${skor}). Nilai e-Rapor ditetapkan menjadi ${nilaiRaporAkhir} (Tuntas KKM 75).`
            : `Hasil Remedial disimpan (Skor LJK: ${skor}). Nilai e-Rapor tetap ${nilaiRaporAkhir} — siswa wajib remedial lagi.`
          : syncedToRapor
            ? `Hasil pemeriksaan LJK disimpan dan otomatis disinkronkan ke Nilai e-Rapor (Skor: ${skor}).`
            : 'Hasil pemeriksaan LJK berhasil disimpan.',
      data: created,
      syncedToRapor,
      syncedNilaiId,
      nilaiRaporAkhir,
      remedialStatus,
    };
  }

  /**
   * Menyimpan hasil koreksi LJK masal dari upload PDF multi-page
   */
  async confirmBulkLjkResults(items: ConfirmLjkDto[], user: any) {
    if (user?.scope !== 'GLOBAL' && !isLjkBulkPdfEnabled()) {
      throw new ForbiddenException(
        'Fitur Upload PDF Masal LJK (OMR) saat ini sedang dinonaktifkan oleh Administrator Pusat.',
      );
    }
    if (!items || items.length === 0) {
      throw new BadRequestException('Daftar lembar LJK masal tidak boleh kosong.');
    }

    const results: any[] = [];
    let successCount = 0;
    let failedCount = 0;

    for (const item of items) {
      try {
        const res = await this.confirmLjkResult(item, user);
        results.push({
          nisn: item.nisn,
          success: true,
          data: res.data,
          syncedToRapor: res.syncedToRapor,
        });
        successCount++;
      } catch (err: any) {
        results.push({
          nisn: item.nisn,
          success: false,
          error: err.message || 'Gagal menyimpan lembar LJK',
        });
        failedCount++;
      }
    }

    return {
      success: failedCount === 0,
      message: `Berhasil memproses ${successCount} dari ${items.length} lembar LJK masal.${failedCount > 0 ? ` (${failedCount} gagal)` : ''}`,
      totalProcessed: items.length,
      successCount,
      failedCount,
      results,
    };
  }

  private assertRecordScopeAccess(
    record: { cabangId: string | null; cabang?: { wilayahId?: string | null } | null },
    user?: LjkScopeUser | null,
  ): void {
    if ((user?.scope === 'CABANG' || user?.scope === 'WALI_KELAS') && user.cabangId) {
      if (record.cabangId !== user.cabangId) {
        throw new ForbiddenException('Anda tidak memiliki akses ke data LJK cabang lain.');
      }
    } else if (user?.scope === 'WILAYAH' && user.wilayahId) {
      if (record.cabang?.wilayahId && record.cabang.wilayahId !== user.wilayahId) {
        throw new ForbiddenException('Anda tidak memiliki akses ke data LJK wilayah lain.');
      }
    }
  }

  private async extractQuestionBankAnswerKey(
    questionBankId: string | null | undefined,
    tipeUjian?: string | null,
  ): Promise<Record<string, string>> {
    if (!questionBankId) return {};
    const qb = await this.prisma.questionBank.findUnique({
      where: { id: questionBankId },
      include: {
        questions: {
          orderBy: { orderIndex: 'asc' },
          include: { options: true },
        },
      },
    });
    if (!qb || qb.questions.length === 0) return {};

    let targetQuestions = qb.questions;
    if (tipeUjian === 'TRY_OUT') {
      const tryoutQs = qb.questions.filter((q) => q.isTryout);
      if (tryoutQs.length > 0) targetQuestions = tryoutQs;
    } else {
      const examQs = qb.questions.filter((q) => q.isExam);
      if (examQs.length > 0) targetQuestions = examQs;
    }

    const answerKey: Record<string, string> = {};
    targetQuestions.slice(0, 25).forEach((q, idx) => {
      const qNum = (idx + 1).toString();
      const correctOpt = q.options?.find((o) => o.isCorrect);
      const label = (correctOpt?.label || q.answerKey || '').toUpperCase().trim();
      if (label) answerKey[qNum] = label;
    });
    return answerKey;
  }

  /**
   * Mengambil riwayat hasil koreksi LJK dengan filter, sorting & pagination
   */
  async getLjkResults(query: LjkFilterQuery, user: LjkScopeUser) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const where = buildLjkWhereClause(query, user);
    const sortDir: 'asc' | 'desc' = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const orderBy =
      query.sortBy === 'skor'
        ? [{ skor: sortDir }, { createdAt: 'desc' as const }]
        : query.sortBy === 'nisn'
          ? [{ nisn: sortDir }, { createdAt: 'desc' as const }]
          : [{ createdAt: sortDir }];

    const [total, items] = await Promise.all([
      this.prisma.ljkResult.count({ where }),
      this.prisma.ljkResult.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: {
          cabang: { select: { id: true, name: true, kode: true, wilayahId: true } },
          student: {
            include: {
              biodata: { select: { fullName: true, nisn: true } },
            },
          },
          questionBank: { select: { id: true, title: true, isOfficial: true } },
        },
      }),
    ]);

    return {
      data: items,
      pagination: {
        page,
        limit,
        totalItems: total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Mengambil ringkasan KPI hasil LJK dan daftar mata pelajaran tersedia sesuai filter
   */
  async getLjkSummary(query: LjkFilterQuery, user: LjkScopeUser): Promise<LjkSummaryResult> {
    const where = buildLjkWhereClause(query, user);
    // Daftar mapel diambil tanpa filter mapel agar dropdown tetap lengkap
    const mapelWhere = buildLjkWhereClause({ ...query, mapel: undefined }, user);

    const [rows, mapelGroups] = await Promise.all([
      this.prisma.ljkResult.findMany({
        where,
        select: { skor: true },
      }),
      this.prisma.ljkResult.findMany({
        where: mapelWhere,
        distinct: ['mapel'],
        select: { mapel: true },
        orderBy: { mapel: 'asc' },
      }),
    ]);

    const availableMapels = mapelGroups
      .map((m) => m.mapel?.trim())
      .filter((m): m is string => Boolean(m));

    return computeLjkSummary(rows, availableMapels);
  }

  /**
   * Mengambil analitik distribusi skor dan tingkat kesulitan per butir soal
   */
  async getLjkAnalytics(query: LjkFilterQuery, user: LjkScopeUser): Promise<LjkAnalyticsResult> {
    const where = buildLjkWhereClause(query, user);
    const rows = await this.prisma.ljkResult.findMany({
      where,
      select: {
        skor: true,
        jawaban: true,
        totalSoal: true,
        mapel: true,
        kelas: true,
        semester: true,
        tipeUjian: true,
        questionBankId: true,
      },
      take: 5000,
    });

    // Tentukan questionBankId: dari query atau bank soal dominan di hasil filter
    let targetBankId = query.questionBankId || null;
    if (!targetBankId && rows.length > 0) {
      const bankCounts = new Map<string, number>();
      for (const r of rows) {
        if (r.questionBankId) {
          bankCounts.set(r.questionBankId, (bankCounts.get(r.questionBankId) || 0) + 1);
        }
      }
      let bestCount = 0;
      for (const [id, cnt] of bankCounts.entries()) {
        if (cnt > bestCount) {
          bestCount = cnt;
          targetBankId = id;
        }
      }
    }

    const effectiveTipe = query.tipeUjian || rows[0]?.tipeUjian || 'UJIAN_ASLI';
    const answerKey = await this.extractQuestionBankAnswerKey(targetBankId, effectiveTipe);

    return computeLjkAnalytics(rows, answerKey, {
      mapel: query.mapel || (rows.length > 0 ? rows[0].mapel : ''),
      kelas: query.kelas || '',
      semester: query.semester || '',
    });
  }

  /**
   * Mengambil data terfilter untuk export Excel (maks 5.000 baris)
   */
  async exportLjkResults(query: LjkFilterQuery, user: LjkScopeUser) {
    const where = buildLjkWhereClause(query, user);
    const items = await this.prisma.ljkResult.findMany({
      where,
      take: 5000,
      orderBy: [{ cabang: { name: 'asc' } }, { kelas: 'asc' }, { mapel: 'asc' }, { createdAt: 'desc' }],
      include: {
        cabang: { select: { id: true, name: true, kode: true } },
        student: {
          include: {
            biodata: { select: { fullName: true, nisn: true } },
          },
        },
        questionBank: { select: { id: true, title: true } },
      },
    });

    return {
      total: items.length,
      data: items,
    };
  }

  /**
   * Mengambil detail satu lembar LJK beserta kunci jawaban resmi (tervalidasi scope tenant)
   */
  async getLjkResultById(id: string, user: LjkScopeUser) {
    const item = await this.prisma.ljkResult.findUnique({
      where: { id },
      include: {
        cabang: { select: { id: true, name: true, kode: true, wilayahId: true } },
        student: {
          include: {
            biodata: { select: { fullName: true, nisn: true } },
          },
        },
        questionBank: { select: { id: true, title: true, isOfficial: true } },
      },
    });

    if (!item) throw new NotFoundException('Data LJK tidak ditemukan.');
    this.assertRecordScopeAccess(item, user);

    const answerKey = await this.extractQuestionBankAnswerKey(item.questionBankId, item.tipeUjian);

    return {
      ...item,
      answerKey: Object.keys(answerKey).length > 0 ? answerKey : undefined,
    };
  }

  /**
   * Mengupdate data koreksi LJK jika ada perbaikan manual
   */
  async updateLjkResult(id: string, dto: UpdateLjkDto, user: LjkScopeUser) {
    const existing = await this.prisma.ljkResult.findUnique({
      where: { id },
      include: { cabang: { select: { wilayahId: true } } },
    });
    if (!existing) throw new NotFoundException('Data LJK tidak ditemukan.');
    this.assertRecordScopeAccess(existing, user);

    const updateData: any = { ...dto };

    // Hitung ulang jika jawaban diubah
    if (dto.jawaban && (dto.questionBankId || existing.questionBankId)) {
      const qbId = dto.questionBankId || existing.questionBankId;
      const qb = await this.prisma.questionBank.findUnique({
        where: { id: qbId! },
        include: {
          questions: {
            orderBy: { orderIndex: 'asc' },
            include: { options: true },
          },
        },
      });

      if (qb && qb.questions.length > 0) {
        let benar = 0;
        let salah = 0;
        let kosong = 0;

        let targetQuestions = qb.questions;
        const effectiveTipe = dto.tipeUjian || (existing as any).tipeUjian || 'UJIAN_ASLI';
        if (effectiveTipe === 'TRY_OUT') {
          const tryoutQs = qb.questions.filter((q) => q.isTryout);
          if (tryoutQs.length > 0) targetQuestions = tryoutQs;
        } else {
          const examQs = qb.questions.filter((q) => q.isExam);
          if (examQs.length > 0) targetQuestions = examQs;
        }

        targetQuestions.forEach((q, idx) => {
          const qNum = (idx + 1).toString();
          const studentAns = (dto.jawaban![qNum] || '').toUpperCase().trim();
          const correctOpt = q.options?.find((o) => o.isCorrect);
          const keyAns = (correctOpt?.label || q.answerKey || '').toUpperCase().trim();

          if (!studentAns) {
            kosong++;
          } else if (keyAns && studentAns === keyAns) {
            benar++;
          } else {
            salah++;
          }
        });

        updateData.jumlahBenar = benar;
        updateData.jumlahSalah = salah;
        updateData.jumlahKosong = kosong;
        updateData.skor = Number(((benar / 25) * 100).toFixed(1));
      }
    }

    const updated = await this.prisma.ljkResult.update({
      where: { id },
      data: updateData,
      include: {
        cabang: { select: { id: true, name: true, kode: true } },
        student: {
          include: {
            biodata: { select: { fullName: true, nisn: true } },
          },
        },
        questionBank: { select: { id: true, title: true } },
      },
    });

    return {
      success: true,
      message: 'Hasil pemeriksaan LJK berhasil diperbarui.',
      data: updated,
    };
  }

  /**
   * Pencarian siswa formal terdaftar untuk pemilihan manual pada hasil scan LJK
   */
  async searchStudentsForLjk(
    query: LjkStudentSearchQuery,
    user: LjkScopeUser,
  ): Promise<LjkStudentOption[]> {
    const where = buildLjkStudentWhereClause(query, user);
    const take = Math.min(100, Math.max(1, Number(query.limit) || 30));

    const students = await this.prisma.student.findMany({
      where: where as any,
      take,
      orderBy: { biodata: { fullName: 'asc' } },
      select: {
        id: true,
        biodata: {
          select: {
            fullName: true,
            nisn: true,
          },
        },
        cabang: {
          select: {
            name: true,
            kode: true,
          },
        },
        siswaFormal: {
          select: {
            nisn: true,
            kelasId: true,
            kelas: {
              select: {
                id: true,
                name: true,
                tingkat: true,
              },
            },
          },
        },
      },
    });

    return students.map((s) => ({
      id: s.id,
      namaLengkap: s.biodata?.fullName || 'Siswa',
      nisn: s.siswaFormal?.nisn || s.biodata?.nisn || '',
      kelasId: s.siswaFormal?.kelasId || s.siswaFormal?.kelas?.id || null,
      kelasName: s.siswaFormal?.kelas?.name || null,
      tingkat: s.siswaFormal?.kelas?.tingkat || null,
      cabangName: s.cabang?.name || null,
      kodeCabang: s.cabang?.kode || null,
    }));
  }

  /**
   * Menghapus data koreksi LJK
   */
  async deleteLjkResult(id: string, user: LjkScopeUser) {
    const existing = await this.prisma.ljkResult.findUnique({
      where: { id },
      include: { cabang: { select: { wilayahId: true } } },
    });
    if (!existing) throw new NotFoundException('Data LJK tidak ditemukan.');
    this.assertRecordScopeAccess(existing, user);

    await this.prisma.ljkResult.delete({ where: { id } });
    return { success: true, message: 'Data LJK berhasil dihapus.' };
  }
}
