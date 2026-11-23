import { Injectable, Inject, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { MinioService } from '../../../common/minio/minio.service.js';
import { LjkOmrService } from './ljk-omr.service.js';
import { ScanLjkDto } from './dto/scan-ljk.dto.js';
import { ConfirmLjkDto } from './dto/confirm-ljk.dto.js';
import { UpdateLjkDto } from './dto/update-ljk.dto.js';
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
    } else if (mapelHint && kelasHint) {
      // Cari soal ujian resmi (isOfficial = true)
      questionBank = await this.prisma.questionBank.findFirst({
        where: {
          subject: { contains: mapelHint, mode: 'insensitive' },
          gradeLevel: { contains: kelasHint, mode: 'insensitive' },
          ...(hints.semester ? { semester: hints.semester } : {}),
          ...(hints.tahunAjaran ? { academicYear: hints.tahunAjaran } : {}),
          isOfficial: true,
        },
        include: {
          questions: {
            orderBy: { orderIndex: 'asc' },
            include: { options: true },
          },
        },
      });
      if (!questionBank) {
        questionBank = await this.prisma.questionBank.findFirst({
          where: {
            subject: { contains: mapelHint, mode: 'insensitive' },
            gradeLevel: { contains: kelasHint, mode: 'insensitive' },
            isOfficial: true,
          },
          include: {
            questions: {
              orderBy: { orderIndex: 'asc' },
              include: { options: true },
            },
          },
        });
      }
    }

    const effectiveTipeUjian = hints.tipeUjian || 'UJIAN_ASLI';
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

    // 3.5. Resolusi Tipe Ujian dari OMR (prioritas utama dari kertas LJK, fallback ke hint UI / UJIAN_ASLI)
    const detectedTipeUjian: 'TRY_OUT' | 'UJIAN_ASLI' =
      omrResult.tipeUjian || (hints.tipeUjian === 'TRY_OUT' ? 'TRY_OUT' : 'UJIAN_ASLI');

    const buildAnswerKeyFromBank = (bank: any, tipe: 'TRY_OUT' | 'UJIAN_ASLI'): Record<string, string> => {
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

    // 3.6. Auto-lookup Mata Pelajaran dari Kode Mapel yang terdeteksi OMR
    // SELALU override dari kodeMapelNum jika terdeteksi — jangan bergantung hint dari UI!
    // Ini memastikan PDF massal berisi mapel berbeda tetap terbaca sesuai LJK-nya.
    let detectedMataPelajaran: { id: string; name: string; kodeMapel: string | null } | null = null;
    if (omrResult.kodeMapelNum) {
      detectedMataPelajaran = await this.prisma.mataPelajaran.findFirst({
        where: { kodeMapel: omrResult.kodeMapelNum },
        select: { id: true, name: true, kodeMapel: true },
      });

      if (detectedMataPelajaran) {
        // Override mapel dari OMR — ini yang tertera di LJK siswa, bukan filter UI
        omrResult.mapel = detectedMataPelajaran.name;
        const cleanGradeNum = (omrResult.kelas || '').replace(/\D/g, '');
        const exactGradeFilter = cleanGradeNum
          ? {
              OR: [
                { gradeLevel: { equals: `Kelas ${cleanGradeNum}`, mode: 'insensitive' as const } },
                { gradeLevel: { equals: cleanGradeNum, mode: 'insensitive' as const } },
              ],
            }
          : {};

        // Cari questionBank resmi untuk mataPelajaran & tingkat yang terdeteksi OMR
        let autoBank = await this.prisma.questionBank.findFirst({
          where: {
            subject: { contains: detectedMataPelajaran.name, mode: 'insensitive' },
            ...exactGradeFilter,
            ...(hints.semester ? { semester: hints.semester } : {}),
            ...(hints.tahunAjaran ? { academicYear: hints.tahunAjaran } : {}),
            isOfficial: true,
          },
          include: {
            questions: {
              orderBy: { orderIndex: 'asc' },
              include: { options: true },
            },
          },
        });
        if (!autoBank) {
          autoBank = await this.prisma.questionBank.findFirst({
            where: {
              subject: { contains: detectedMataPelajaran.name, mode: 'insensitive' },
              ...exactGradeFilter,
              isOfficial: true,
            },
            include: {
              questions: {
                orderBy: { orderIndex: 'asc' },
                include: { options: true },
              },
            },
          });
        }
        if (!autoBank && omrResult.kelas) {
          autoBank = await this.prisma.questionBank.findFirst({
            where: {
              subject: { contains: detectedMataPelajaran.name, mode: 'insensitive' },
              ...exactGradeFilter,
              ...(detectedTipeUjian === 'TRY_OUT'
                ? { totalTryoutQuestions: { gt: 0 } }
                : { totalExamQuestions: { gt: 0 } }),
            },
            orderBy: { updatedAt: 'desc' },
            include: {
              questions: {
                orderBy: { orderIndex: 'asc' },
                include: { options: true },
              },
            },
          });
        }
        if (autoBank) {
          questionBank = autoBank;
          answerKey = buildAnswerKeyFromBank(autoBank, detectedTipeUjian);
          recalcOmrScore(answerKey, (autoBank as any).totalQuestions);
        }
      }
    } else if (questionBank && detectedTipeUjian !== effectiveTipeUjian) {
      // Jika tidak ada override mapel tapi tipeUjian dari OMR berbeda dari hint awal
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

    // 5. Resolusi Data Santri berdasarkan NISN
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
        },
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

    // 3. Hitung Ulang Skor jika ada questionBankId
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
        if (dto.tipeUjian === 'TRY_OUT') {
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
        tipeUjian: dto.tipeUjian || 'UJIAN_ASLI',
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

    // 5. Otomatis Sinkronisasi ke Nilai Formal e-Rapor Siswa (KHUSUS UJIAN ASLI — TRY OUT tidak pernah masuk e-Rapor)
    let syncedToRapor = false;
    let syncedNilaiId: string | null = null;
    const isTryOut = (dto.tipeUjian || 'UJIAN_ASLI') === 'TRY_OUT';
    const shouldSync = !isTryOut && dto.syncToNilaiRapor !== false;

    if (shouldSync && studentId && mataPelajaranId && (kelasId || studentRegisteredKelasId) && skor !== undefined && skor !== null) {
      try {
        let tahunAjaran = dto.tahunAjaran;
        if (!tahunAjaran) {
          const setting = await this.prisma.pengaturanAkademik.findFirst();
          tahunAjaran = setting?.tahunAjaran || '2026/2027';
        }
        const semesterNorm = dto.semester?.toLowerCase().includes('genap') ? 'Genap' : 'Ganjil';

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

        // Upsert NilaiFormal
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
      } catch (syncErr) {
        console.error('Gagal otomatis sinkronkan nilai LJK ke e-Rapor:', syncErr);
      }
    }

    return {
      success: true,
      message: isTryOut
        ? `Hasil Try Out disimpan ke Riwayat & Analitik LJK (Skor: ${skor}, tidak dimasukkan ke e-Rapor).`
        : syncedToRapor
          ? `Hasil pemeriksaan LJK disimpan dan otomatis disinkronkan ke Nilai e-Rapor (Skor: ${skor}).`
          : 'Hasil pemeriksaan LJK berhasil disimpan.',
      data: created,
      syncedToRapor,
      syncedNilaiId,
    };
  }

  /**
   * Menyimpan hasil koreksi LJK masal dari upload PDF multi-page
   */
  async confirmBulkLjkResults(items: ConfirmLjkDto[], user: any) {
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

  /**
   * Membangun filter Prisma untuk kolom kelas yang memiliki variasi format
   * (mis. "7", "Kelas 7", "11-U2095", atau relasi kelasRel.tingkat)
   */
  buildKelasWhereClause(kelasQuery: string): Record<string, unknown> {
    const trimmed = kelasQuery.trim();
    const tingkatMatch = trimmed.match(/^(?:kelas\s*)?(\d{1,2})$/i);
    if (tingkatMatch) {
      const tingkat = tingkatMatch[1];
      return {
        OR: [
          { kelas: { equals: tingkat, mode: 'insensitive' } },
          { kelas: { equals: `Kelas ${tingkat}`, mode: 'insensitive' } },
          { kelas: { startsWith: `${tingkat}-`, mode: 'insensitive' } },
          { kelas: { startsWith: `${tingkat} `, mode: 'insensitive' } },
          { kelas: { startsWith: `Kelas ${tingkat} `, mode: 'insensitive' } },
          { kelas: { startsWith: `Kelas ${tingkat}-`, mode: 'insensitive' } },
          { kelasRel: { tingkat } },
        ],
      };
    }

    return {
      OR: [
        { kelas: { equals: trimmed, mode: 'insensitive' } },
        { kelas: { contains: trimmed, mode: 'insensitive' } },
      ],
    };
  }

  /**
   * Mengambil riwayat hasil koreksi LJK dengan filter & pagination
   */
  async getLjkResults(
    query: {
      kodeCabang?: string;
      mapel?: string;
      kelas?: string;
      semester?: string;
      tipeUjian?: string;
      nisn?: string;
      search?: string;
      page?: number;
      limit?: number;
    },
    user: any,
  ) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const andConditions: Record<string, unknown>[] = [];

    // Enforce scope tenant selalu berlaku terlebih dahulu (cegah bypass lewat query param)
    if ((user?.scope === 'CABANG' || user?.scope === 'WALI_KELAS') && user.cabangId) {
      andConditions.push({ cabangId: user.cabangId });
    } else if (user?.scope === 'WILAYAH' && user.wilayahId) {
      andConditions.push({ cabang: { wilayahId: user.wilayahId } });
    }

    if (query.kodeCabang) {
      andConditions.push({ kodeCabang: query.kodeCabang });
    }

    if (query.mapel) {
      andConditions.push({ mapel: { contains: query.mapel, mode: 'insensitive' } });
    }
    if (query.kelas) {
      andConditions.push(this.buildKelasWhereClause(query.kelas));
    }
    if (query.semester) {
      andConditions.push({ semester: { equals: query.semester, mode: 'insensitive' } });
    }
    if (query.tipeUjian === 'TRY_OUT' || query.tipeUjian === 'UJIAN_ASLI') {
      andConditions.push({ tipeUjian: query.tipeUjian });
    }
    if (query.nisn) {
      andConditions.push({ nisn: { contains: query.nisn } });
    }

    if (query.search?.trim()) {
      const q = query.search.trim();
      andConditions.push({
        OR: [
          { nisn: { contains: q, mode: 'insensitive' } },
          { kodeCabang: { contains: q, mode: 'insensitive' } },
          { mapel: { contains: q, mode: 'insensitive' } },
          { cabang: { name: { contains: q, mode: 'insensitive' } } },
          { student: { biodata: { fullName: { contains: q, mode: 'insensitive' } } } },
        ],
      });
    }

    const where = andConditions.length > 0 ? { AND: andConditions } : {};

    const [total, items] = await Promise.all([
      this.prisma.ljkResult.count({ where }),
      this.prisma.ljkResult.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          cabang: { select: { id: true, name: true, kode: true } },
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
   * Mengupdate data koreksi LJK jika ada perbaikan manual
   */
  async updateLjkResult(id: string, dto: UpdateLjkDto, user: any) {
    const existing = await this.prisma.ljkResult.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Data LJK tidak ditemukan.');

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
   * Menghapus data koreksi LJK
   */
  async deleteLjkResult(id: string, user: any) {
    const existing = await this.prisma.ljkResult.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Data LJK tidak ditemukan.');

    await this.prisma.ljkResult.delete({ where: { id } });
    return { success: true, message: 'Data LJK berhasil dihapus.' };
  }
}
