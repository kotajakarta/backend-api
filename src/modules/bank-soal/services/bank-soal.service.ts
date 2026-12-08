import { Injectable, Inject, NotFoundException, ForbiddenException, BadRequestException } from '@nestjs/common';
import * as path from 'path';
import * as fs from 'fs';
import sharp from 'sharp';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { MinioService } from '../../../common/minio/minio.service.js';
import { CreateQuestionBankDto } from '../dto/create-question-bank.dto.js';
import { UpdateQuestionBankDto } from '../dto/update-question-bank.dto.js';
import { CreateQuestionItemDto, QuestionOptionDto } from '../dto/create-question-item.dto.js';
import { UpdateQuestionItemDto } from '../dto/update-question-item.dto.js';
import { ReorderQuestionsDto } from '../dto/reorder-questions.dto.js';
import { CreateProjectDto, CreateAssignmentItemDto } from '../dto/create-project.dto.js';
import { UpdateProjectDto } from '../dto/update-project.dto.js';
import { UpdateAssignmentDto, ReviewAssignmentDto } from '../dto/update-assignment.dto.js';
import { DelegateAssignmentDto } from '../dto/delegate-assignment.dto.js';
import { BatchCreateQuestionsDto } from '../dto/batch-create-questions.dto.js';
import { BulkDurationDto } from '../dto/bulk-duration.dto.js';
import { CreateQuestionGroupDto, UpdateQuestionGroupDto } from '../dto/create-question-group.dto.js';
import { QuestionType, AssignmentStatus, ProjectStatus, Prisma } from '@prisma/client';
import { STATUS_BOLEH_DITAUTKAN, bolehKelolaTugas, cocokMapelTingkat } from './bank-soal-tautan.js';
import { selectAtomicQuestionIds } from './bank-soal-randomize.util.js';

export interface KandidatPaket {
  id: string;
  title: string;
  subject: string;
  gradeLevel: string;
  updatedAt: Date;
  questionCount: number;
  cocok: boolean;
}

@Injectable()
export class BankSoalService {
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(MinioService) private minioService: MinioService,
  ) {}

  /**
   * Helper pengecekan otoritas User Induk / Superadmin Pusat
   */
  private isSuperAdminOrGlobal(user: any): boolean {
    return Boolean(user?.activeRole?.code === 'SUPERADMIN' || user?.scope === 'GLOBAL');
  }

  private hasBankSoalModulePermission(user: any, action: 'canRead' | 'canCreate' | 'canUpdate' | 'canDelete'): boolean {
    if (!user?.permissions) return true;
    return Boolean(user.permissions?.BANK_SOAL?.[action]);
  }

  private hasTesIqModulePermission(user: any, action: 'canRead' | 'canCreate' | 'canUpdate' | 'canDelete'): boolean {
    if (!user?.permissions) return true;
    return Boolean(user.permissions?.TES_IQ?.[action]);
  }

  /**
   * Cek apakah user memiliki hak akses membaca Bank Soal.
   * RBAC Isolasi Data:
   * - GLOBAL & AUDITOR: bebas melihat seluruh Bank Soal.
   * - Soal resmi ujian (isOfficial) atau dibagikan publik (isShared): boleh dilihat semua role.
   * - Pembuat soal (teacherId / createdById): boleh melihat soal miliknya.
   * - WILAYAH: hanya boleh melihat bank soal milik cabang di wilayahnya.
   * - CABANG, GURU, WALI_KELAS: hanya boleh melihat bank soal di cabangnya.
   */
  private checkReadAccess(bank: any, user: any) {
    if (!user) {
      throw new ForbiddenException('Harap login untuk melihat Bank Soal ini.');
    }
    if (bank.isTesIq && !this.hasTesIqModulePermission(user, 'canRead') && !this.hasBankSoalModulePermission(user, 'canRead')) {
      throw new ForbiddenException('Akses ditolak: Anda tidak memiliki izin membaca Soal Tes IQ.');
    }
    if (!bank.isTesIq && !this.hasBankSoalModulePermission(user, 'canRead')) {
      throw new ForbiddenException('Akses ditolak: Anda tidak memiliki izin membaca modul BANK_SOAL.');
    }
    if (this.isSuperAdminOrGlobal(user) || user.scope === 'AUDITOR') return;
    if (bank.teacherId === user.id || bank.createdById === user.id) return;
    const isReleasedOrApproved = Boolean(
      bank.isReleasedToCabang ||
        bank.isTryoutReleasedToCabang ||
        bank.isOfficial ||
        bank.assignment?.status === AssignmentStatus.DISETUJUI,
    );
    if (user.scope === 'WILAYAH' && user.wilayahId) {
      if (isReleasedOrApproved || bank.cabang?.wilayahId === user.wilayahId || bank.assignment?.wilayahId === user.wilayahId) return;
      throw new ForbiddenException('Akses ditolak: Bank Soal ini berada di luar wilayah binaan Anda.');
    }
    if (user.scope === 'CABANG' && user.cabangId) {
      if (isReleasedOrApproved || bank.cabangId === user.cabangId || bank.assignment?.cabangId === user.cabangId) return;
      throw new ForbiddenException('Akses ditolak: Bank Soal ini berada di luar cabang Anda.');
    }
    if (['GURU', 'WALI_KELAS'].includes(user.scope)) {
      if (isReleasedOrApproved || bank.teacherId === user.id || bank.assignment?.teacherId === user.id || (user.cabangId && bank.cabangId === user.cabangId)) return;
      throw new ForbiddenException('Akses ditolak: Bank Soal ini bukan milik Anda / di luar cabang Anda.');
    }
    throw new ForbiddenException('Akses ditolak: Bank Soal ini berada di luar otoritas cabang/wilayah Anda.');
  }

  /**
   * Cek apakah user memiliki hak akses mengedit/menghapus Bank Soal.
   * RBAC Isolasi Data:
   * - GLOBAL: boleh mengedit seluruh Bank Soal.
   * - GURU & WALI_KELAS: hanya boleh mengedit/menghapus bank soal miliknya sendiri jika BELUM DISETUJUI.
   * - CABANG: boleh mengedit bank soal di cabangnya sendiri.
   */
  private checkWriteAccess(bank: any, user: any) {
    if (!user) {
      throw new ForbiddenException('Harap login untuk mengedit Bank Soal ini.');
    }
    if (!bank.isTesIq && !this.hasBankSoalModulePermission(user, 'canUpdate') && !this.hasBankSoalModulePermission(user, 'canCreate') && !this.hasBankSoalModulePermission(user, 'canDelete')) {
      throw new ForbiddenException('Akses ditolak: Anda tidak memiliki izin mengubah modul BANK_SOAL.');
    }
    if (bank.isTesIq && !this.isSuperAdminOrGlobal(user)) {
      throw new ForbiddenException('Hanya Administrator Pusat yang dapat mengubah paket Soal Tes IQ.');
    }
    // GURU lock: jika status penugasan sudah DISETUJUI, guru tidak bisa mengedit
    if (user.scope === 'GURU' && bank.assignment?.status === AssignmentStatus.DISETUJUI) {
      throw new ForbiddenException('Paket bank soal ini telah disetujui (DISETUJUI) oleh Cabang/Pengawas dan terkunci dari perubahan.');
    }
    if (this.isSuperAdminOrGlobal(user)) return;
    if (bank.teacherId === user.id || bank.createdById === user.id || bank.assignment?.teacherId === user.id) return;
    if (user.scope === 'CABANG' && user.cabangId && bank.cabangId === user.cabangId) return;
    throw new ForbiddenException('Akses ditolak: Anda tidak memiliki izin mengedit Bank Soal ini.');
  }

  async getQuestionBanks(
    user: any,
    query: {
      search?: string;
      subject?: string;
      gradeLevel?: string;
      cabangId?: string;
      page?: number;
      limit?: number;
      onlyMine?: boolean;
      isOfficial?: boolean;
      isTesIq?: boolean;
      hasRandomizedPackages?: boolean;
      packageType?: 'ALL' | 'TRYOUT' | 'EXAM';
    },
  ) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 10));
    const skip = (page - 1) * limit;

    const isGlobalAdmin = this.isSuperAdminOrGlobal(user);
    const andConditions: any[] = [
      // Isolasi penuh antara Bank Soal mata pelajaran biasa (false) dan Soal Tes IQ (true)
      { isTesIq: Boolean(query.isTesIq) },
    ];

    // Filter Search
    if (query.search) {
      andConditions.push({
        OR: [
          { title: { contains: query.search, mode: 'insensitive' } },
          { subject: { contains: query.search, mode: 'insensitive' } },
          { institution: { contains: query.search, mode: 'insensitive' } },
        ],
      });
    }

    if (query.subject) {
      andConditions.push({ subject: query.subject });
    }

    if (query.gradeLevel) {
      const g = query.gradeLevel.trim();
      if (/^kelas\s+\d+$/i.test(g)) {
        andConditions.push({ gradeLevel: { equals: g, mode: 'insensitive' } });
      } else {
        // Mendukung multi-select Jenis Grup Daimi yang disimpan dipisahkan koma (mis. "HAFIZLIK, HAZIRLIK ORTAOKUL")
        andConditions.push({
          OR: [
            { gradeLevel: { equals: g, mode: 'insensitive' } },
            { gradeLevel: { startsWith: `${g},`, mode: 'insensitive' } },
            { gradeLevel: { endsWith: `, ${g}`, mode: 'insensitive' } },
            { gradeLevel: { contains: `, ${g},`, mode: 'insensitive' } },
          ],
        });
      }
    }

    if (query.isOfficial !== undefined) {
      andConditions.push({ isOfficial: query.isOfficial });
    }

    // Filter hasRandomizedPackages (Tryout & Ujian Asli)
    if (query.hasRandomizedPackages) {
      if (query.packageType === 'TRYOUT') {
        if (isGlobalAdmin) {
          andConditions.push({
            OR: [
              { totalTryoutQuestions: { gt: 0 } },
              { questions: { some: { isTryout: true } } },
            ],
          });
        } else {
          andConditions.push({
            isTryoutReleasedToCabang: true,
            OR: [
              { totalTryoutQuestions: { gt: 0 } },
              { questions: { some: { isTryout: true } } },
            ],
          });
        }
      } else if (query.packageType === 'EXAM') {
        if (isGlobalAdmin) {
          andConditions.push({
            OR: [
              { totalExamQuestions: { gt: 0 } },
              { questions: { some: { isExam: true } } },
            ],
          });
        } else {
          andConditions.push({
            isReleasedToCabang: true,
            OR: [
              { totalExamQuestions: { gt: 0 } },
              { questions: { some: { isExam: true } } },
            ],
          });
        }
      } else {
        if (isGlobalAdmin) {
          andConditions.push({
            OR: [
              { totalTryoutQuestions: { gt: 0 } },
              { totalExamQuestions: { gt: 0 } },
              { questions: { some: { isTryout: true } } },
              { questions: { some: { isExam: true } } },
            ],
          });
        } else {
          andConditions.push({
            OR: [
              {
                isTryoutReleasedToCabang: true,
                OR: [
                  { totalTryoutQuestions: { gt: 0 } },
                  { questions: { some: { isTryout: true } } },
                ],
              },
              {
                isReleasedToCabang: true,
                OR: [
                  { totalExamQuestions: { gt: 0 } },
                  { questions: { some: { isExam: true } } },
                ],
              },
            ],
          });
        }
      }
    }

    // Filter RBAC / Scope Isolasi Data:
    // Cabang/Wilayah/Guru dapat melihat seluruh bank soal yang sudah dirilis ke cabang,
    // berstatus resmi, atau sudah disetujui (DISETUJUI) oleh admin (read-only untuk non-pemilik).
    // Untuk tab Tryout/Ujian (hasRandomizedPackages=true), filter rilis ketat di atas tetap berlaku.
    const releasedOrApprovedScopeOr = [
      { isReleasedToCabang: true },
      { isTryoutReleasedToCabang: true },
      { isOfficial: true },
      { assignment: { status: AssignmentStatus.DISETUJUI } },
    ];

    if (query.onlyMine) {
      andConditions.push({ teacherId: user?.id });
    } else {
      if (user?.scope === 'GLOBAL' || user?.scope === 'AUDITOR') {
        if (query.cabangId) {
          andConditions.push({ cabangId: query.cabangId });
        }
      } else if (user?.scope === 'WILAYAH' && user?.wilayahId) {
        andConditions.push({
          OR: [
            { cabang: { wilayahId: user.wilayahId } },
            { assignment: { wilayahId: user.wilayahId } },
            ...releasedOrApprovedScopeOr,
          ],
        });
        if (query.cabangId) {
          andConditions.push({ cabangId: query.cabangId });
        }
      } else if (user?.scope === 'CABANG' && user?.cabangId) {
        andConditions.push({
          OR: [
            { cabangId: user.cabangId },
            { teacherId: user.id },
            { assignment: { cabangId: user.cabangId } },
            ...releasedOrApprovedScopeOr,
          ],
        });
      } else if (['GURU', 'WALI_KELAS'].includes(user?.scope)) {
        andConditions.push({
          OR: [
            ...(user?.cabangId ? [{ cabangId: user.cabangId }] : []),
            { teacherId: user?.id },
            ...releasedOrApprovedScopeOr,
          ],
        });
      }
    }

    const where: any = andConditions.length > 0 ? { AND: andConditions } : {};

    const [total, items] = await Promise.all([
      this.prisma.questionBank.count({ where }),
      this.prisma.questionBank.findMany({
        where,
        skip,
        take: limit,
        orderBy: { updatedAt: 'desc' },
        include: {
          teacher: {
            select: { id: true, username: true, operatorName: true },
          },
          cabang: {
            select: { id: true, name: true },
          },
          assignment: {
            select: {
              id: true,
              project: { select: { id: true, title: true } },
              status: true,
            },
          },
          _count: {
            select: { questions: true },
          },
        },
      }),
    ]);

    const sanitizedItems = isGlobalAdmin
      ? items
      : items.map((b) => ({
          ...b,
          totalExamQuestions: b.isReleasedToCabang ? b.totalExamQuestions : 0,
          totalTryoutQuestions: b.isTryoutReleasedToCabang ? b.totalTryoutQuestions : 0,
        }));

    return {
      data: sanitizedItems,
      pagination: {
        page,
        limit,
        totalItems: total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getQuestionBankDetail(id: string, user: any) {
    const bank = await this.prisma.questionBank.findUnique({
      where: { id },
      include: {
        teacher: {
          select: { id: true, username: true, operatorName: true },
        },
        cabang: {
          select: { id: true, name: true, wilayahId: true },
        },
        assignment: {
          select: {
            id: true,
            projectId: true,
            project: { select: { id: true, title: true, deadline: true } },
            targetMcqCount: true,
            targetEssayCount: true,
            targetExamMcqCount: true,
            status: true,
            wilayahId: true,
            cabangId: true,
            teacherId: true,
          },
        },
        groups: {
          orderBy: { orderIndex: 'asc' },
        },
        questions: {
          orderBy: { orderIndex: 'asc' },
          include: {
            group: true,
            options: {
              orderBy: { orderIndex: 'asc' },
            },
          },
        },
      },
    });

    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');
    this.checkReadAccess(bank, user);

    // Proteksi Embargo: Non-Admin (Wilayah, Cabang, Guru) tidak boleh melihat status/butir soal Ujian Asli atau Try Out sebelum dirilis
    const isGlobalAdmin = this.isSuperAdminOrGlobal(user);
    if (!isGlobalAdmin) {
      const hideExam = !bank.isReleasedToCabang;
      const hideTryout = !bank.isTryoutReleasedToCabang;
      if (hideExam) {
        bank.totalExamQuestions = 0;
        if (bank.assignment) {
          bank.assignment.targetExamMcqCount = 0;
        }
      }
      if (hideTryout) {
        bank.totalTryoutQuestions = 0;
      }
      if ((hideExam || hideTryout) && bank.questions) {
        bank.questions = bank.questions.map((q) => ({
          ...q,
          ...(hideExam ? { isExam: false } : {}),
          ...(hideTryout ? { isTryout: false } : {}),
        }));
      }
    }

    return bank;
  }

  async createQuestionBank(dto: CreateQuestionBankDto & { assignmentId?: string }, user: any) {
    const teacherId = user?.id;
    if (!teacherId) throw new BadRequestException('ID Pengguna tidak valid.');

    let totalExam = dto.totalExamQuestions ?? 0;
    if (dto.assignmentId) {
      const asg = await this.prisma.bankSoalAssignment.findUnique({
        where: { id: dto.assignmentId },
        select: { teacherId: true, cabangId: true, questionBankId: true, targetExamMcqCount: true },
      });
      if (!asg) throw new NotFoundException('Penugasan tidak ditemukan.');
      if (!bolehKelolaTugas(asg, user)) {
        throw new ForbiddenException('Anda tidak memiliki akses untuk membuat paket dari tugas ini.');
      }
      if (asg.questionBankId) {
        throw new BadRequestException('Tugas ini sudah tertaut dengan paket bank soal.');
      }
      if (!dto.totalExamQuestions && asg.targetExamMcqCount) {
        totalExam = asg.targetExamMcqCount;
      }
    }

    if (dto.isTesIq && !this.isSuperAdminOrGlobal(user)) {
      throw new ForbiddenException('Hanya Administrator Pusat yang dapat membuat paket Soal Tes IQ.');
    }
    if (!dto.isTesIq && !this.hasBankSoalModulePermission(user, 'canCreate')) {
      throw new ForbiddenException('Akses ditolak: Anda tidak memiliki izin [create] pada modul BANK_SOAL.');
    }

    return this.prisma.$transaction(async (tx) => {
      const bank = await tx.questionBank.create({
        data: {
          title: dto.title,
          subject: dto.subject,
          gradeLevel: dto.gradeLevel,
          timeLimit: dto.timeLimit || null,
          institution: dto.institution || null,
          academicYear: dto.academicYear || null,
          semester: dto.semester || null,
          instructions: dto.instructions || null,
          isShared: dto.isShared ?? false,
          isTesIq: Boolean(dto.isTesIq),
          totalExamQuestions: totalExam,
          teacherId,
          cabangId: user?.cabangId || null,
        },
        include: {
          teacher: { select: { id: true, username: true, operatorName: true } },
          cabang: { select: { id: true, name: true } },
        },
      });

      // If created from an assignment, link it and update status to DALAM_PROSES
      if (dto.assignmentId) {
        await tx.bankSoalAssignment.update({
          where: { id: dto.assignmentId },
          data: {
            questionBankId: bank.id,
            status: AssignmentStatus.DALAM_PROSES,
            teacherId: user.id,
            cabangId: user.cabangId || undefined,
          },
        });
      }

      return bank;
    });
  }

  async updateQuestionBank(id: string, dto: UpdateQuestionBankDto, user: any) {
    const bank = await this.prisma.questionBank.findUnique({
      where: { id },
      include: { assignment: true },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');
    this.checkWriteAccess(bank, user);

    const updated = await this.prisma.questionBank.update({
      where: { id },
      data: {
        title: dto.title,
        subject: dto.subject,
        gradeLevel: dto.gradeLevel,
        timeLimit: dto.timeLimit !== undefined ? dto.timeLimit : bank.timeLimit,
        institution: dto.institution !== undefined ? dto.institution : bank.institution,
        academicYear: dto.academicYear !== undefined ? dto.academicYear : bank.academicYear,
        semester: dto.semester !== undefined ? dto.semester : bank.semester,
        instructions: dto.instructions !== undefined ? dto.instructions : bank.instructions,
        isShared: dto.isShared !== undefined ? dto.isShared : bank.isShared,
        totalExamQuestions: dto.totalExamQuestions !== undefined ? dto.totalExamQuestions : (bank as any).totalExamQuestions,
      },
      include: {
        teacher: { select: { id: true, username: true, operatorName: true } },
        cabang: { select: { id: true, name: true } },
      },
    });

    if (dto.timeLimit !== undefined && bank.assignment) {
      await this.prisma.bankSoalAssignment.update({
        where: { id: bank.assignment.id },
        data: { timeLimit: dto.timeLimit },
      });
    }

    return updated;
  }

  async bulkUpdateDuration(dto: BulkDurationDto, user: any) {
    const where: any = {};
    if (dto.bankIds && dto.bankIds.length > 0) {
      where.id = { in: dto.bankIds };
    }
    if (dto.academicYear) {
      where.academicYear = dto.academicYear;
    }

    if (user?.scope === 'GLOBAL') {
      // Admin Pusat boleh mengubah semua naskah sesuai filter
    } else if (user?.scope === 'CABANG') {
      if (!user.cabangId) throw new ForbiddenException('Cabang akun tidak ditemukan.');
      where.cabangId = user.cabangId;
    } else {
      where.teacherId = user.id;
    }

    const targets = await this.prisma.questionBank.findMany({
      where,
      select: { id: true },
    });
    const ids = targets.map((t) => t.id);
    if (ids.length === 0) {
      return { updatedCount: 0, timeLimit: dto.timeLimit };
    }

    await this.prisma.$transaction([
      this.prisma.questionBank.updateMany({
        where: { id: { in: ids } },
        data: { timeLimit: dto.timeLimit },
      }),
      this.prisma.bankSoalAssignment.updateMany({
        where: { questionBankId: { in: ids } },
        data: { timeLimit: dto.timeLimit },
      }),
    ]);

    return { updatedCount: ids.length, timeLimit: dto.timeLimit };
  }

  async getHealthCheck(user: any) {
    const where: any = {};
    if (user?.scope === 'GLOBAL') {
      // semua bank
    } else if (user?.scope === 'CABANG') {
      if (!user.cabangId) throw new ForbiddenException('Cabang akun tidak ditemukan.');
      where.cabangId = user.cabangId;
    } else {
      where.teacherId = user.id;
    }

    const banks = await this.prisma.questionBank.findMany({
      where,
      select: {
        id: true,
        title: true,
        subject: true,
        gradeLevel: true,
        academicYear: true,
        semester: true,
        questions: {
          select: {
            id: true,
            type: true,
            answerKey: true,
            options: { select: { label: true, isCorrect: true } },
          },
        },
      },
      orderBy: [{ subject: 'asc' }, { gradeLevel: 'asc' }],
    });

    let healthyCount = 0;
    let totalMissingKey = 0;
    let totalIncompleteOptions = 0;

    const results = banks.map((b) => {
      const mcqs = b.questions.filter(
        (q) => q.type === QuestionType.MCQ_4 || q.type === QuestionType.MCQ_5,
      );
      let missingKeyCount = 0;
      let incompleteOptionsCount = 0;
      const keyDist: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 };

      for (const q of mcqs) {
        if (q.options.length < 4) incompleteOptionsCount++;
        const correctOpt = q.options.find((o) => o.isCorrect);
        const key = (correctOpt?.label || q.answerKey || '').trim().toUpperCase();
        if (!key) {
          missingKeyCount++;
        } else if (key in keyDist) {
          keyDist[key]++;
        }
      }

      const isHealthy = mcqs.length > 0 && missingKeyCount === 0 && incompleteOptionsCount === 0;
      if (isHealthy) healthyCount++;
      totalMissingKey += missingKeyCount;
      totalIncompleteOptions += incompleteOptionsCount;

      return {
        id: b.id,
        title: b.title,
        subject: b.subject,
        gradeLevel: b.gradeLevel,
        academicYear: b.academicYear,
        semester: b.semester,
        mcqCount: mcqs.length,
        missingKeyCount,
        incompleteOptionsCount,
        keyDist,
        isHealthy,
      };
    });

    return {
      summary: {
        totalBanks: results.length,
        healthyCount,
        issueCount: results.length - healthyCount,
        totalMissingKey,
        totalIncompleteOptions,
      },
      banks: results,
    };
  }

  async cloneAcademicYear(sourceYear: string, targetYear: string, targetSemester: string | undefined, user: any) {
    if (user?.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya Admin Pusat yang dapat menyalin koleksi bank soal antar Tahun Ajaran.');
    }
    const src = (sourceYear || '').trim();
    const tgt = (targetYear || '').trim();
    if (!src || !tgt) {
      throw new BadRequestException('Tahun ajaran sumber dan tujuan wajib diisi.');
    }
    if (src === tgt) {
      throw new BadRequestException('Tahun ajaran tujuan harus berbeda dengan tahun ajaran sumber.');
    }

    const sources = await this.prisma.questionBank.findMany({
      where: { academicYear: src },
      include: {
        questions: {
          orderBy: { orderIndex: 'asc' },
          include: { options: true },
        },
      },
    });

    if (sources.length === 0) {
      throw new NotFoundException(`Tidak ditemukan bank soal pada TA ${src}.`);
    }

    let clonedCount = 0;
    for (const s of sources) {
      await this.prisma.questionBank.create({
        data: {
          title: s.title,
          subject: s.subject,
          gradeLevel: s.gradeLevel,
          timeLimit: s.timeLimit,
          institution: s.institution,
          academicYear: tgt,
          semester: targetSemester || s.semester,
          instructions: s.instructions,
          teacherId: user.id,
          cabangId: s.cabangId,
          isShared: s.isShared,
          isOfficial: false,
          totalExamQuestions: 0,
          totalTryoutQuestions: 0,
          isReleasedToCabang: false,
          isTryoutReleasedToCabang: false,
          questions: {
            create: s.questions.map((q) => ({
              type: q.type,
              contentHtml: q.contentHtml,
              answerKey: q.answerKey,
              weight: q.weight,
              orderIndex: q.orderIndex,
              isExam: false,
              isTryout: false,
              options: {
                create: q.options.map((o) => ({
                  label: o.label,
                  contentHtml: o.contentHtml,
                  isCorrect: o.isCorrect,
                  orderIndex: o.orderIndex,
                })),
              },
            })),
          },
        },
      });
      clonedCount++;
    }

    return { clonedCount, sourceYear: src, targetYear: tgt };
  }

  async deleteQuestionBank(id: string, user: any) {
    const bank = await this.prisma.questionBank.findUnique({
      where: { id },
      include: { assignment: true },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');
    this.checkWriteAccess(bank, user);

    await this.prisma.questionBank.delete({ where: { id } });
    return { success: true, message: 'Bank Soal berhasil dihapus.' };
  }

  async duplicateQuestionBank(id: string, user: any) {
    const sourceBank = await this.prisma.questionBank.findUnique({
      where: { id },
      include: {
        questions: {
          orderBy: { orderIndex: 'asc' },
          include: {
            options: { orderBy: { orderIndex: 'asc' } },
          },
        },
      },
    });

    if (!sourceBank) throw new NotFoundException('Bank Soal sumber tidak ditemukan.');
    this.checkReadAccess(sourceBank, user);

    return this.prisma.$transaction(async (tx) => {
      // 1. Clone QuestionBank
      const newBank = await tx.questionBank.create({
        data: {
          title: `[Salinan] ${sourceBank.title}`,
          subject: sourceBank.subject,
          gradeLevel: sourceBank.gradeLevel,
          timeLimit: sourceBank.timeLimit,
          institution: sourceBank.institution,
          academicYear: sourceBank.academicYear,
          semester: sourceBank.semester,
          instructions: sourceBank.instructions,
          isShared: false,
          teacherId: user.id,
          cabangId: user.cabangId || sourceBank.cabangId,
        },
      });

      // 2. Clone Questions & Options
      for (const q of sourceBank.questions) {
        const newQ = await tx.questionItem.create({
          data: {
            questionBankId: newBank.id,
            type: q.type,
            contentHtml: q.contentHtml,
            answerKey: q.answerKey,
            orderIndex: q.orderIndex,
            weight: q.weight,
          },
        });

        if (q.options && q.options.length > 0) {
          await tx.questionOption.createMany({
            data: q.options.map((opt) => ({
              questionItemId: newQ.id,
              label: opt.label,
              contentHtml: opt.contentHtml,
              isCorrect: opt.isCorrect,
              orderIndex: opt.orderIndex,
            })),
          });
        }
      }

      return tx.questionBank.findUnique({
        where: { id: newBank.id },
        include: {
          _count: { select: { questions: true } },
          teacher: { select: { id: true, username: true, operatorName: true } },
        },
      });
    });
  }

  // ================= BUTIR SOAL (QUESTION ITEMS) =================

  // ================= GRUP WACANA / PARAGRAF =================

  async createQuestionGroup(bankId: string, dto: CreateQuestionGroupDto, user: any) {
    const bank = await this.prisma.questionBank.findUnique({
      where: { id: bankId },
      include: { assignment: true },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');
    this.checkWriteAccess(bank, user);

    const groupCount = await this.prisma.questionGroup.count({
      where: { questionBankId: bankId },
    });

    return this.prisma.questionGroup.create({
      data: {
        questionBankId: bankId,
        title: dto.title?.trim() || null,
        stimulusHtml: dto.stimulusHtml,
        orderIndex: groupCount,
      },
    });
  }

  async updateQuestionGroup(
    bankId: string,
    groupId: string,
    dto: UpdateQuestionGroupDto,
    user: any,
  ) {
    const bank = await this.prisma.questionBank.findUnique({
      where: { id: bankId },
      include: { assignment: true },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');
    this.checkWriteAccess(bank, user);

    const existingGroup = await this.prisma.questionGroup.findUnique({
      where: { id: groupId },
    });
    if (!existingGroup || existingGroup.questionBankId !== bankId) {
      throw new NotFoundException('Grup wacana tidak ditemukan pada paket ini.');
    }

    return this.prisma.questionGroup.update({
      where: { id: groupId },
      data: {
        title: dto.title !== undefined ? dto.title?.trim() || null : existingGroup.title,
        stimulusHtml:
          dto.stimulusHtml !== undefined ? dto.stimulusHtml : existingGroup.stimulusHtml,
      },
    });
  }

  async deleteQuestionGroup(bankId: string, groupId: string, user: any) {
    const bank = await this.prisma.questionBank.findUnique({
      where: { id: bankId },
      include: { assignment: true },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');
    this.checkWriteAccess(bank, user);

    const existingGroup = await this.prisma.questionGroup.findUnique({
      where: { id: groupId },
    });
    if (!existingGroup || existingGroup.questionBankId !== bankId) {
      throw new NotFoundException('Grup wacana tidak ditemukan pada paket ini.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.questionItem.updateMany({
        where: { questionBankId: bankId, groupId },
        data: { groupId: null, groupOrderIndex: null },
      });
      await tx.questionGroup.delete({ where: { id: groupId } });
    });

    return { deleted: true, id: groupId };
  }

  async createQuestionItem(bankId: string, dto: CreateQuestionItemDto, user: any) {
    const bank = await this.prisma.questionBank.findUnique({
      where: { id: bankId },
      include: { assignment: true },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');
    this.checkWriteAccess(bank, user);

    const count = await this.prisma.questionItem.count({ where: { questionBankId: bankId } });

    const isAdmin = this.isSuperAdminOrGlobal(user);
    const isExam = isAdmin ? Boolean(dto.isExam) : false;
    const isTryout = isAdmin ? Boolean(dto.isTryout) : false;

    const targetExam = bank.assignment?.targetExamMcqCount ?? (bank.totalExamQuestions ?? 0);
    if (isExam && targetExam > 0) {
      const currentExamCount = await this.prisma.questionItem.count({
        where: {
          questionBankId: bankId,
          isExam: true,
          type: { in: [QuestionType.MCQ_4, QuestionType.MCQ_5, QuestionType.COMPLEX_MC, QuestionType.TRUE_FALSE] },
        },
      });
      if (currentExamCount >= targetExam) {
        throw new BadRequestException(
          `Kuota soal ujian untuk paket ini sudah terpenuhi (${targetExam} butir). Batalkan status soal ujian lain terlebih dahulu jika ingin menggantinya.`,
        );
      }
    }

    let finalOptions: QuestionOptionDto[] = [];
    if (dto.type === QuestionType.MCQ_4) {
      finalOptions = (dto.options || []).slice(0, 4);
    } else if (dto.type === QuestionType.MCQ_5) {
      finalOptions = (dto.options || []).slice(0, 5);
    } else if (dto.type === QuestionType.COMPLEX_MC || dto.type === QuestionType.TRUE_FALSE) {
      finalOptions = dto.options || [];
    }

    let resolvedGroupId: string | null = null;
    let resolvedGroupOrderIndex: number | null = null;
    let targetOrderIndex = count;

    if (dto.groupId) {
      const targetGroup = await this.prisma.questionGroup.findUnique({
        where: { id: dto.groupId },
      });
      if (!targetGroup || targetGroup.questionBankId !== bankId) {
        throw new BadRequestException('Grup wacana tidak ditemukan pada paket ini.');
      }
      resolvedGroupId = targetGroup.id;
      const groupMembers = await this.prisma.questionItem.findMany({
        where: { questionBankId: bankId, groupId: resolvedGroupId },
        orderBy: { orderIndex: 'asc' },
        select: { id: true, orderIndex: true, groupOrderIndex: true },
      });
      resolvedGroupOrderIndex =
        dto.groupOrderIndex !== undefined
          ? dto.groupOrderIndex
          : groupMembers.length > 0
            ? Math.max(...groupMembers.map((m) => m.groupOrderIndex ?? 0)) + 1
            : 1;
      if (groupMembers.length > 0) {
        // Sisipkan tepat setelah anggota terakhir grup agar semua soal grup selalu berurutan
        targetOrderIndex = groupMembers[groupMembers.length - 1].orderIndex + 1;
      }
    }

    return this.prisma.$transaction(async (tx) => {
      if (targetOrderIndex < count) {
        await tx.questionItem.updateMany({
          where: {
            questionBankId: bankId,
            orderIndex: { gte: targetOrderIndex },
          },
          data: {
            orderIndex: { increment: 1 },
          },
        });
      }

      const item = await tx.questionItem.create({
        data: {
          questionBankId: bankId,
          groupId: resolvedGroupId,
          groupOrderIndex: resolvedGroupOrderIndex,
          type: dto.type,
          contentHtml: dto.contentHtml,
          answerKey: dto.answerKey || null,
          weight: dto.weight ?? 1,
          isExam,
          isTryout,
          orderIndex: targetOrderIndex,
        },
      });

      if (dto.type !== QuestionType.ESSAY && finalOptions.length > 0) {
        await tx.questionOption.createMany({
          data: finalOptions.map((opt, idx) => ({
            questionItemId: item.id,
            label: opt.label || String.fromCharCode(65 + idx),
            contentHtml: opt.contentHtml || '',
            isCorrect: opt.isCorrect ?? false,
            orderIndex: opt.orderIndex !== undefined ? opt.orderIndex : idx,
          })),
        });
      }

      // Update questionBank updated_at
      await tx.questionBank.update({
        where: { id: bankId },
        data: { updatedAt: new Date() },
      });

      return tx.questionItem.findUnique({
        where: { id: item.id },
        include: {
          options: { orderBy: { orderIndex: 'asc' } },
        },
      });
    });
  }

  async createBatchQuestions(bankId: string, dto: BatchCreateQuestionsDto, user: any) {
    const bank = await this.prisma.questionBank.findUnique({
      where: { id: bankId },
      include: { assignment: true },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');
    this.checkWriteAccess(bank, user);

    const [currentCount, currentGroupCount] = await Promise.all([
      this.prisma.questionItem.count({ where: { questionBankId: bankId } }),
      this.prisma.questionGroup.count({ where: { questionBankId: bankId } }),
    ]);

    return this.prisma.$transaction(async (tx) => {
      const tempKeyToGroupId = new Map<string, string>();
      const groupOrderCounters = new Map<string, number>();

      if (dto.groups && dto.groups.length > 0) {
        for (let gIdx = 0; gIdx < dto.groups.length; gIdx++) {
          const gDto = dto.groups[gIdx];
          if (!gDto.tempKey || !gDto.stimulusHtml?.trim()) continue;
          const createdGroup = await tx.questionGroup.create({
            data: {
              questionBankId: bankId,
              title: gDto.title?.trim() || null,
              stimulusHtml: gDto.stimulusHtml,
              orderIndex: currentGroupCount + gIdx,
            },
          });
          tempKeyToGroupId.set(gDto.tempKey, createdGroup.id);
        }
      }

      const createdItems = [];

      for (let i = 0; i < dto.questions.length; i++) {
        const qDto = dto.questions[i];
        const orderIndex = currentCount + i;

        let resolvedGroupId: string | null = null;
        if (qDto.groupTempKey && tempKeyToGroupId.has(qDto.groupTempKey)) {
          resolvedGroupId = tempKeyToGroupId.get(qDto.groupTempKey)!;
        } else if (qDto.groupId) {
          const existingGroup = await tx.questionGroup.findUnique({
            where: { id: qDto.groupId },
            select: { id: true, questionBankId: true },
          });
          if (!existingGroup || existingGroup.questionBankId !== bankId) {
            throw new BadRequestException('Grup wacana tidak ditemukan pada paket ini.');
          }
          resolvedGroupId = existingGroup.id;
        }

        let resolvedGroupOrderIndex: number | null = null;
        if (resolvedGroupId) {
          const nextOrder = (groupOrderCounters.get(resolvedGroupId) ?? 0) + 1;
          groupOrderCounters.set(resolvedGroupId, nextOrder);
          resolvedGroupOrderIndex = qDto.groupOrderIndex ?? nextOrder;
        }

        let finalOptions: QuestionOptionDto[] = [];
        if (qDto.type === QuestionType.MCQ_4) {
          finalOptions = (qDto.options || []).slice(0, 4);
        } else if (qDto.type === QuestionType.MCQ_5) {
          finalOptions = (qDto.options || []).slice(0, 5);
        } else if (qDto.type === QuestionType.COMPLEX_MC || qDto.type === QuestionType.TRUE_FALSE) {
          finalOptions = qDto.options || [];
        }

        const item = await tx.questionItem.create({
          data: {
            questionBankId: bankId,
            groupId: resolvedGroupId,
            groupOrderIndex: resolvedGroupOrderIndex,
            type: qDto.type,
            contentHtml: qDto.contentHtml,
            answerKey: qDto.answerKey || null,
            weight: qDto.weight ?? 1,
            orderIndex,
          },
        });

        if (qDto.type !== QuestionType.ESSAY && finalOptions.length > 0) {
          await tx.questionOption.createMany({
            data: finalOptions.map((opt, idx) => ({
              questionItemId: item.id,
              label: opt.label || String.fromCharCode(65 + idx),
              contentHtml: opt.contentHtml || '',
              isCorrect: opt.isCorrect ?? false,
              orderIndex: opt.orderIndex !== undefined ? opt.orderIndex : idx,
            })),
          });
        }

        createdItems.push(item);
      }

      await tx.questionBank.update({
        where: { id: bankId },
        data: { updatedAt: new Date() },
      });

      return {
        count: createdItems.length,
        message: `${createdItems.length} butir soal berhasil diimpor.`,
      };
    });
  }

  async updateQuestionItem(bankId: string, questionId: string, dto: UpdateQuestionItemDto, user: any) {
    const bank = await this.prisma.questionBank.findUnique({
      where: { id: bankId },
      include: { assignment: true },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');
    this.checkWriteAccess(bank, user);

    const existingItem = await this.prisma.questionItem.findUnique({
      where: { id: questionId },
      include: { options: true },
    });
    if (!existingItem || existingItem.questionBankId !== bankId) {
      throw new NotFoundException('Butir soal tidak ditemukan pada paket ini.');
    }

    const targetExam = bank.assignment?.targetExamMcqCount ?? (bank.totalExamQuestions ?? 0);
    if (dto.isExam === true && !existingItem.isExam && targetExam > 0) {
      const currentExamCount = await this.prisma.questionItem.count({
        where: {
          questionBankId: bankId,
          isExam: true,
          type: { in: [QuestionType.MCQ_4, QuestionType.MCQ_5, QuestionType.COMPLEX_MC, QuestionType.TRUE_FALSE] },
        },
      });
      if (currentExamCount >= targetExam) {
        throw new BadRequestException(
          `Kuota soal ujian untuk paket ini sudah terpenuhi (${targetExam} butir). Batalkan status soal ujian lain terlebih dahulu jika ingin menggantinya.`,
        );
      }
    }

    let finalOptions: QuestionOptionDto[] = [];
    const targetType = dto.type || existingItem.type;
    if (dto.options !== undefined) {
      if (targetType === QuestionType.MCQ_4) {
        finalOptions = (dto.options || []).slice(0, 4);
      } else if (targetType === QuestionType.MCQ_5) {
        finalOptions = (dto.options || []).slice(0, 5);
      } else if (targetType === QuestionType.COMPLEX_MC || targetType === QuestionType.TRUE_FALSE) {
        finalOptions = dto.options || [];
      }
    }

    const isAdmin = this.isSuperAdminOrGlobal(user);
    const resolvedIsExam = isAdmin
      ? (dto.isExam !== undefined ? dto.isExam : existingItem.isExam)
      : existingItem.isExam;
    const resolvedIsTryout = isAdmin
      ? (dto.isTryout !== undefined ? dto.isTryout : (existingItem as any).isTryout ?? false)
      : ((existingItem as any).isTryout ?? false);

    let nextGroupId: string | null | undefined = undefined;
    let nextGroupOrderIndex: number | null | undefined = undefined;
    if (dto.groupId !== undefined) {
      if (dto.groupId === null || dto.groupId === '') {
        nextGroupId = null;
        nextGroupOrderIndex = null;
      } else {
        const targetGroup = await this.prisma.questionGroup.findUnique({
          where: { id: dto.groupId },
        });
        if (!targetGroup || targetGroup.questionBankId !== bankId) {
          throw new BadRequestException('Grup wacana tidak ditemukan pada paket ini.');
        }
        nextGroupId = targetGroup.id;
        if (dto.groupOrderIndex !== undefined) {
          nextGroupOrderIndex = dto.groupOrderIndex;
        } else if (existingItem.groupId !== targetGroup.id) {
          const memberCount = await this.prisma.questionItem.count({
            where: { questionBankId: bankId, groupId: targetGroup.id },
          });
          nextGroupOrderIndex = memberCount + 1;
        }
      }
    } else if (dto.groupOrderIndex !== undefined) {
      nextGroupOrderIndex = dto.groupOrderIndex;
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.questionItem.update({
        where: { id: questionId },
        data: {
          ...(nextGroupId !== undefined ? { groupId: nextGroupId } : {}),
          ...(nextGroupOrderIndex !== undefined ? { groupOrderIndex: nextGroupOrderIndex } : {}),
          type: targetType,
          contentHtml: dto.contentHtml !== undefined ? dto.contentHtml : existingItem.contentHtml,
          answerKey: dto.answerKey !== undefined ? dto.answerKey : existingItem.answerKey,
          weight: dto.weight !== undefined ? dto.weight : existingItem.weight,
          isExam: resolvedIsExam,
          isTryout: resolvedIsTryout,
        },
      });

      // Update Options: HANYA jika dto.options secara eksplisit dikirim (atau diubah menjadi ESSAY)
      if (dto.options !== undefined) {
        await tx.questionOption.deleteMany({
          where: { questionItemId: questionId },
        });

        if (targetType !== QuestionType.ESSAY && finalOptions.length > 0) {
          await tx.questionOption.createMany({
            data: finalOptions.map((opt, idx) => ({
              questionItemId: questionId,
              label: opt.label || String.fromCharCode(65 + idx),
              contentHtml: opt.contentHtml || '',
              isCorrect: opt.isCorrect ?? false,
              orderIndex: opt.orderIndex !== undefined ? opt.orderIndex : idx,
            })),
          });
        }
      } else if (dto.type === QuestionType.ESSAY) {
        await tx.questionOption.deleteMany({
          where: { questionItemId: questionId },
        });
      }

      let examCountUpdate: number | undefined;
      let tryoutCountUpdate: number | undefined;
      if (isAdmin && (dto.isExam !== undefined || dto.isTryout !== undefined)) {
        const [eCount, tCount] = await Promise.all([
          tx.questionItem.count({ where: { questionBankId: bankId, isExam: true } }),
          tx.questionItem.count({ where: { questionBankId: bankId, isTryout: true } }),
        ]);
        examCountUpdate = eCount;
        tryoutCountUpdate = tCount;
      }

      await tx.questionBank.update({
        where: { id: bankId },
        data: {
          updatedAt: new Date(),
          ...(examCountUpdate !== undefined ? { totalExamQuestions: examCountUpdate } : {}),
          ...(tryoutCountUpdate !== undefined ? { totalTryoutQuestions: tryoutCountUpdate } : {}),
        },
      });

      return tx.questionItem.findUnique({
        where: { id: questionId },
        include: {
          options: { orderBy: { orderIndex: 'asc' } },
        },
      });
    });
  }

  async deleteQuestionItem(bankId: string, questionId: string, user: any) {
    const bank = await this.prisma.questionBank.findUnique({
      where: { id: bankId },
      include: { assignment: true },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');
    this.checkWriteAccess(bank, user);

    await this.prisma.questionItem.delete({
      where: { id: questionId },
    });

    // Re-normalize orderIndex for remaining questions
    const remaining = await this.prisma.questionItem.findMany({
      where: { questionBankId: bankId },
      orderBy: { orderIndex: 'asc' },
    });

    await this.prisma.$transaction(
      remaining.map((q, idx) =>
        this.prisma.questionItem.update({
          where: { id: q.id },
          data: { orderIndex: idx },
        }),
      ),
    );

    return { success: true, message: 'Butir soal berhasil dihapus.' };
  }

  async reorderQuestions(bankId: string, dto: ReorderQuestionsDto, user: any) {
    const bank = await this.prisma.questionBank.findUnique({
      where: { id: bankId },
      include: { assignment: true },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');
    this.checkWriteAccess(bank, user);

    await this.prisma.$transaction(
      dto.questionIds.map((qId, index) =>
        this.prisma.questionItem.update({
          where: { id: qId },
          data: { orderIndex: index },
        }),
      ),
    );

    return { success: true, message: 'Urutan butir soal berhasil diperbarui.' };
  }

  // ================= PROYEK & PENUGASAN (TASK ASSIGNMENT) =================

  async getProjects(user: any) {
    let projectWhere: any = {};
    if (user?.scope === 'WILAYAH' && user.wilayahId) {
      projectWhere = {
        assignments: {
          some: {
            OR: [
              { wilayahId: user.wilayahId },
              { cabang: { wilayahId: user.wilayahId } },
            ],
          },
        },
      };
    } else if (user?.scope === 'CABANG' && user.cabangId) {
      projectWhere = {
        assignments: {
          some: {
            OR: [
              { cabangId: user.cabangId },
              { teacherId: user.id },
            ],
          },
        },
      };
    } else if (user?.scope === 'GURU' || user?.scope === 'WALI_KELAS') {
      projectWhere = {
        assignments: {
          some: { teacherId: user.id },
        },
      };
    }

    const projects = await this.prisma.bankSoalProject.findMany({
      where: projectWhere,
      orderBy: { createdAt: 'desc' },
      include: {
        createdBy: {
          select: { id: true, username: true, operatorName: true },
        },
        assignments: {
          include: {
            wilayah: { select: { id: true, name: true } },
            cabang: { select: { id: true, name: true, wilayahId: true } },
            teacher: { select: { id: true, username: true, operatorName: true } },
            questionBank: {
              select: {
                id: true,
                title: true,
                _count: { select: { questions: true } },
              },
            },
          },
        },
      },
    });

    return projects.map((p) => {
      // Filter penugasan proyek sesuai batasan scope pengguna (RBAC isolasi data)
      let filteredAssignments = p.assignments;
      if (user?.scope === 'WILAYAH' && user.wilayahId) {
        filteredAssignments = p.assignments.filter(
          (a) => a.wilayahId === user.wilayahId || (a.cabang as any)?.wilayahId === user.wilayahId,
        );
      } else if (user?.scope === 'CABANG' && user.cabangId) {
        filteredAssignments = p.assignments.filter(
          (a) => a.cabangId === user.cabangId || a.teacherId === user.id,
        );
      } else if (user?.scope === 'GURU' || user?.scope === 'WALI_KELAS') {
        filteredAssignments = p.assignments.filter((a) => a.teacherId === user.id);
      }

      const total = filteredAssignments.length;
      const completed = filteredAssignments.filter(
        (a) => a.status === AssignmentStatus.SELESAI || a.status === AssignmentStatus.DISETUJUI,
      ).length;
      const inProgress = filteredAssignments.filter((a) => a.status === AssignmentStatus.DALAM_PROSES).length;

      return {
        ...p,
        assignments: filteredAssignments,
        stats: {
          total,
          completed,
          inProgress,
          pending: total - completed - inProgress,
          percentage: total > 0 ? Math.round((completed / total) * 100) : 0,
        },
      };
    });
  }

  async getProjectDetail(id: string, user?: any) {
    const project = await this.prisma.bankSoalProject.findUnique({
      where: { id },
      include: {
        createdBy: {
          select: { id: true, username: true, operatorName: true },
        },
        assignments: {
          orderBy: [{ subjectName: 'asc' }, { gradeLevel: 'asc' }],
          include: {
            wilayah: { select: { id: true, name: true } },
            cabang: { select: { id: true, name: true, wilayahId: true } },
            teacher: { select: { id: true, username: true, operatorName: true } },
            questionBank: {
              select: {
                id: true,
                title: true,
                updatedAt: true,
                _count: { select: { questions: true } },
              },
            },
          },
        },
      },
    });

    if (!project) throw new NotFoundException('Proyek Bank Soal tidak ditemukan.');

    // RBAC: Isolasi penugasan agar akun di luar otoritas tidak bisa melihat
    if (user && user.scope !== 'GLOBAL' && user.scope !== 'AUDITOR') {
      let filteredAssignments = project.assignments;
      if (user.scope === 'WILAYAH' && user.wilayahId) {
        filteredAssignments = project.assignments.filter(
          (a) => a.wilayahId === user.wilayahId || (a.cabang as any)?.wilayahId === user.wilayahId,
        );
      } else if (user.scope === 'CABANG' && user.cabangId) {
        filteredAssignments = project.assignments.filter(
          (a) => a.cabangId === user.cabangId || a.teacherId === user.id,
        );
      } else if (user.scope === 'GURU' || user.scope === 'WALI_KELAS') {
        filteredAssignments = project.assignments.filter((a) => a.teacherId === user.id);
      }

      if (filteredAssignments.length === 0) {
        throw new ForbiddenException('Akses ditolak: Anda tidak memiliki penugasan dalam proyek ini.');
      }
      project.assignments = filteredAssignments;
    }

    return project;
  }

  async uploadQuestionImage(file: any, user: any) {
    if (!file) throw new BadRequestException('Berkas gambar tidak ditemukan.');
    if (!file.mimetype || !file.mimetype.startsWith('image/')) {
      throw new BadRequestException('Hanya berkas gambar (PNG, JPG, JPEG, WebP, GIF) yang diperbolehkan.');
    }

    let buffer = file.buffer;
    let mimetype = file.mimetype;
    let ext = path.extname(file.originalname || '') || '.webp';

    // Server-side compression & webp conversion (jika bukan animated GIF)
    if (file.mimetype !== 'image/gif') {
      try {
        buffer = await sharp(file.buffer)
          .resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 80, effort: 4 })
          .toBuffer();
        mimetype = 'image/webp';
        ext = '.webp';
      } catch (err) {
        // Fallback ke buffer asli jika sharp mengalami kendala
      }
    }

    const filename = `soal-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
    const objectKey = `bank-soal/${filename}`;

    try {
      const res = await this.minioService.uploadBuffer(objectKey, buffer, mimetype);
      return { url: res.url };
    } catch (err) {
      const uploadDir = path.join(process.cwd(), 'uploads/bank-soal');
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }
      const localPath = path.join(uploadDir, filename);
      fs.writeFileSync(localPath, buffer);
      return { url: `/uploads/bank-soal/${filename}` };
    }
  }

  async createProject(dto: CreateProjectDto, user: any) {
    if (!this.isSuperAdminOrGlobal(user)) {
      throw new ForbiddenException('Hanya Admin Global yang dapat membuat proyek penugasan bank soal.');
    }

    return this.prisma.$transaction(async (tx) => {
      const project = await tx.bankSoalProject.create({
        data: {
          title: dto.title,
          description: dto.description || null,
          academicYear: dto.academicYear || null,
          semester: dto.semester || null,
          deadline: dto.deadline ? new Date(dto.deadline) : null,
          createdById: user.id,
        },
      });

      if (dto.assignments && dto.assignments.length > 0) {
        await tx.bankSoalAssignment.createMany({
          data: dto.assignments.map((item) => ({
            projectId: project.id,
            subjectId: item.subjectId || null,
            subjectName: item.subjectName,
            gradeLevel: item.gradeLevel,
            targetMcqCount: item.targetMcqCount ?? 40,
            targetEssayCount: item.targetEssayCount ?? 0,
            targetExamMcqCount: item.targetExamMcqCount ?? 0,
            timeLimit: item.timeLimit || null,
            instructions: item.instructions || null,
            wilayahId: item.wilayahId || null,
            cabangId: item.cabangId || null,
            teacherId: item.teacherId || null,
            status: item.teacherId
              ? AssignmentStatus.DITUGASKAN
              : item.cabangId
              ? AssignmentStatus.MENUNGGU_PENUGASAN_GURU
              : AssignmentStatus.MENUNGGU_DELEGASI_CABANG,
          })),
        });
      }

      return tx.bankSoalProject.findUnique({
        where: { id: project.id },
        include: { assignments: true },
      });
    });
  }

  async updateProject(id: string, dto: UpdateProjectDto, user: any) {
    if (!this.isSuperAdminOrGlobal(user)) {
      throw new ForbiddenException('Hanya Admin Global yang dapat mengubah proyek.');
    }
    const project = await this.prisma.bankSoalProject.findUnique({ where: { id } });
    if (!project) throw new NotFoundException('Proyek tidak ditemukan.');

    return this.prisma.bankSoalProject.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.academicYear !== undefined ? { academicYear: dto.academicYear } : {}),
        ...(dto.semester !== undefined ? { semester: dto.semester } : {}),
        ...(dto.deadline !== undefined ? { deadline: dto.deadline ? new Date(dto.deadline) : null } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
      include: {
        assignments: {
          include: {
            wilayah: { select: { id: true, name: true } },
            cabang: { select: { id: true, name: true, wilayahId: true } },
            teacher: { select: { id: true, username: true, operatorName: true } },
            questionBank: { select: { id: true, title: true } },
          },
        },
      },
    });
  }

  async addAssignmentToProject(projectId: string, dto: CreateAssignmentItemDto, user: any) {
    if (!this.isSuperAdminOrGlobal(user)) {
      throw new ForbiddenException('Hanya Admin Global yang dapat menambah penugasan pada proyek.');
    }
    const project = await this.prisma.bankSoalProject.findUnique({ where: { id: projectId } });
    if (!project) throw new NotFoundException('Proyek tidak ditemukan.');

    const status = dto.teacherId
      ? AssignmentStatus.DITUGASKAN
      : dto.cabangId
      ? AssignmentStatus.MENUNGGU_PENUGASAN_GURU
      : AssignmentStatus.MENUNGGU_DELEGASI_CABANG;

    return this.prisma.bankSoalAssignment.create({
      data: {
        projectId,
        subjectId: dto.subjectId || null,
        subjectName: dto.subjectName,
        gradeLevel: dto.gradeLevel,
        targetMcqCount: dto.targetMcqCount ?? 40,
        targetEssayCount: dto.targetEssayCount ?? 0,
        targetExamMcqCount: dto.targetExamMcqCount ?? 0,
        timeLimit: dto.timeLimit || null,
        instructions: dto.instructions || null,
        wilayahId: dto.wilayahId || null,
        cabangId: dto.cabangId || null,
        teacherId: dto.teacherId || null,
        status,
      },
      include: {
        wilayah: { select: { id: true, name: true } },
        cabang: { select: { id: true, name: true } },
        teacher: { select: { id: true, username: true, operatorName: true } },
        questionBank: { select: { id: true, title: true } },
      },
    });
  }

  async deleteProject(id: string, user: any) {
    if (!this.isSuperAdminOrGlobal(user)) {
      throw new ForbiddenException('Hanya Admin Global yang dapat menghapus proyek.');
    }
    // Lepaskan dulu hubungan assignment dengan questionBank agar Bank Soal yang sudah dibuat tidak ikut terhapus
    await this.prisma.bankSoalAssignment.updateMany({
      where: { projectId: id },
      data: { questionBankId: null },
    });
    await this.prisma.bankSoalProject.delete({ where: { id } });
    return { success: true, message: 'Proyek berhasil dihapus. Bank Soal yang telah disusun tetap aman tersimpan.' };
  }

  async setOfficialQuestionBank(id: string, user: any, isOfficial = true) {
    if (!this.isSuperAdminOrGlobal(user)) {
      throw new ForbiddenException('Hanya Admin Global yang dapat menentukan soal ujian resmi.');
    }

    const bank = await this.prisma.questionBank.findUnique({
      where: { id },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');

    if (isOfficial) {
      // Cabut status resmi dari bank soal lain yang memiliki kriteria sama (mapel, kelas, ta, semester)
      await this.prisma.questionBank.updateMany({
        where: {
          subject: bank.subject,
          gradeLevel: bank.gradeLevel,
          academicYear: bank.academicYear,
          semester: bank.semester,
          id: { not: id },
          isOfficial: true,
        },
        data: { isOfficial: false },
      });

      const updated = await this.prisma.questionBank.update({
        where: { id },
        data: { isOfficial: true },
      });
      return {
        success: true,
        message: `Bank Soal "${bank.title}" berhasil dijadikan Naskah Soal Resmi Ujian.`,
        data: updated,
      };
    } else {
      const updated = await this.prisma.questionBank.update({
        where: { id },
        data: { isOfficial: false },
      });
      return {
        success: true,
        message: `Status naskah soal resmi ujian untuk "${bank.title}" dinonaktifkan.`,
        data: updated,
      };
    }
  }

  async transferBankSoalToProject(
    bankId: string,
    dto: { targetProjectId: string; targetAssignmentId?: string },
    user: any,
  ) {
    if (user?.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya Admin Global yang dapat memindahkan bank soal ke proyek lain.');
    }

    const bank = await this.prisma.questionBank.findUnique({
      where: { id: bankId },
      include: { assignment: true },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');

    const targetProject = await this.prisma.bankSoalProject.findUnique({
      where: { id: dto.targetProjectId },
      include: { assignments: true },
    });
    if (!targetProject) throw new NotFoundException('Proyek target tidak ditemukan.');

    // Lepaskan tautan assignment lama jika ada
    if (bank.assignment) {
      await this.prisma.bankSoalAssignment.update({
        where: { id: bank.assignment.id },
        data: { questionBankId: null },
      });
    }

    if (dto.targetAssignmentId) {
      const targetAss = targetProject.assignments.find((a) => a.id === dto.targetAssignmentId);
      if (!targetAss) {
        throw new NotFoundException('Penugasan target tidak ditemukan di dalam proyek.');
      }
      await this.prisma.bankSoalAssignment.update({
        where: { id: dto.targetAssignmentId },
        data: {
          questionBankId: bank.id,
          status: AssignmentStatus.SELESAI,
        },
      });
    } else {
      // Buat penugasan baru di proyek target untuk menampung bank soal ini
      await this.prisma.bankSoalAssignment.create({
        data: {
          projectId: dto.targetProjectId,
          subjectName: bank.subject,
          gradeLevel: bank.gradeLevel,
          targetMcqCount: 0,
          targetEssayCount: 0,
          timeLimit: bank.timeLimit || 90,
          instructions: bank.instructions || 'Dipindahkan dari proyek lain',
          cabangId: bank.cabangId,
          teacherId: bank.teacherId,
          questionBankId: bank.id,
          status: AssignmentStatus.SELESAI,
        },
      });
    }

    return {
      success: true,
      message: `Bank Soal "${bank.title}" berhasil dipindahkan ke proyek "${targetProject.title}".`,
    };
  }

  async getAssignments(
    user: any,
    query: {
      projectId?: string;
      status?: AssignmentStatus;
      onlyMine?: boolean;
    },
  ) {
    const where: any = {};

    if (query.projectId) {
      where.projectId = query.projectId;
    }

    if (query.status) {
      where.status = query.status;
    }

    // Role-based filtering
    if (query.onlyMine || user?.scope === 'GURU' || user?.scope === 'WALI_KELAS') {
      where.teacherId = user?.id;
    } else if (user?.scope === 'CABANG' && user.cabangId) {
      where.OR = [
        { cabangId: user.cabangId },
        { teacherId: user.id },
      ];
    } else if (user?.scope === 'WILAYAH' && user.wilayahId) {
      where.OR = [
        { wilayahId: user.wilayahId },
        { cabang: { wilayahId: user.wilayahId } },
      ];
    }

    return this.prisma.bankSoalAssignment.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      include: {
        project: {
          select: { id: true, title: true, deadline: true, academicYear: true, semester: true },
        },
        wilayah: { select: { id: true, name: true } },
        cabang: { select: { id: true, name: true } },
        teacher: { select: { id: true, username: true, operatorName: true } },
        questionBank: {
          select: {
            id: true,
            title: true,
            updatedAt: true,
            _count: { select: { questions: true } },
          },
        },
      },
    });
  }

  /**
   * Daftar paket bank soal milik guru pemegang tugas yang belum tertaut ke tugas mana pun,
   * untuk ditautkan ke tugas `assignmentId`. Paket dengan mapel & tingkat cocok di urutan atas.
   */
  async getLinkCandidates(assignmentId: string, user: any): Promise<KandidatPaket[]> {
    const assignment = await this.prisma.bankSoalAssignment.findUnique({ where: { id: assignmentId } });
    if (!assignment) throw new NotFoundException('Penugasan tidak ditemukan.');
    if (!bolehKelolaTugas(assignment, user)) {
      throw new ForbiddenException('Anda tidak memiliki akses untuk menautkan paket ke tugas ini.');
    }
    if (!assignment.teacherId) return [];

    const banks = await this.prisma.questionBank.findMany({
      where: { teacherId: assignment.teacherId, assignment: { is: null } },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        title: true,
        subject: true,
        gradeLevel: true,
        updatedAt: true,
        _count: { select: { questions: true } },
      },
    });

    return banks
      .map((b) => ({
        id: b.id,
        title: b.title,
        subject: b.subject,
        gradeLevel: b.gradeLevel,
        updatedAt: b.updatedAt,
        questionCount: b._count.questions,
        cocok: cocokMapelTingkat(b, assignment),
      }))
      .sort((a, b) => Number(b.cocok) - Number(a.cocok) || b.updatedAt.getTime() - a.updatedAt.getTime());
  }

  /**
   * Menautkan paket bank soal yang sudah ada (dibuat lewat "Buat Paket Bank Soal") ke tugas,
   * sehingga tugas bisa diprogres, diajukan selesai, dan direview.
   */
  async linkQuestionBank(assignmentId: string, questionBankId: string, user: any) {
    const assignment = await this.prisma.bankSoalAssignment.findUnique({
      where: { id: assignmentId },
      include: { project: { select: { academicYear: true, semester: true } } },
    });
    if (!assignment) throw new NotFoundException('Penugasan tidak ditemukan.');
    if (!bolehKelolaTugas(assignment, user)) {
      throw new ForbiddenException('Anda tidak memiliki akses untuk menautkan paket ke tugas ini.');
    }
    if (!assignment.teacherId) {
      throw new BadRequestException('Tugas ini belum memiliki guru. Silakan tugaskan guru terlebih dahulu.');
    }
    if (assignment.questionBankId) {
      throw new BadRequestException('Tugas ini sudah tertaut dengan paket bank soal.');
    }
    if (!STATUS_BOLEH_DITAUTKAN.includes(assignment.status)) {
      throw new BadRequestException(
        `Paket hanya dapat ditautkan saat status tugas DITUGASKAN atau DALAM PROSES (status saat ini: ${assignment.status.replace(/_/g, ' ')}).`,
      );
    }

    const bank = await this.prisma.questionBank.findUnique({
      where: { id: questionBankId },
      include: { assignment: { select: { id: true } } },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');
    if (bank.teacherId !== assignment.teacherId) {
      throw new ForbiddenException('Paket bank soal ini bukan milik guru pemegang tugas.');
    }
    if (bank.assignment) {
      throw new BadRequestException('Paket bank soal ini sudah tertaut ke tugas lain.');
    }
    if (!cocokMapelTingkat(bank, assignment)) {
      throw new BadRequestException(
        `Mapel/tingkat paket (${bank.subject} - ${bank.gradeLevel}) tidak sesuai dengan tugas (${assignment.subjectName} - ${assignment.gradeLevel}). Sesuaikan informasi paket terlebih dahulu.`,
      );
    }

    // Lengkapi metadata paket yang masih kosong dari data tugas/proyek, tanpa menimpa yang sudah terisi.
    const lengkapiBank: Prisma.QuestionBankUncheckedUpdateInput = {};
    if (!bank.academicYear && assignment.project?.academicYear) lengkapiBank.academicYear = assignment.project.academicYear;
    if (!bank.semester && assignment.project?.semester) lengkapiBank.semester = assignment.project.semester;
    if (!bank.totalExamQuestions && assignment.targetExamMcqCount) {
      lengkapiBank.totalExamQuestions = assignment.targetExamMcqCount;
    }
    if (!bank.cabangId && assignment.cabangId) lengkapiBank.cabangId = assignment.cabangId;

    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.bankSoalAssignment.update({
          where: { id: assignmentId },
          data: { questionBankId: bank.id, status: AssignmentStatus.DALAM_PROSES },
          include: {
            project: { select: { id: true, title: true } },
            wilayah: { select: { id: true, name: true } },
            cabang: { select: { id: true, name: true } },
            teacher: { select: { id: true, username: true, operatorName: true } },
            questionBank: { select: { id: true, title: true } },
          },
        });
        if (Object.keys(lengkapiBank).length > 0) {
          await tx.questionBank.update({ where: { id: bank.id }, data: lengkapiBank });
        }
        return updated;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new BadRequestException('Paket ini baru saja ditautkan ke tugas lain.');
      }
      throw err;
    }
  }

  async delegateAssignment(assignmentId: string, dto: DelegateAssignmentDto, user: any) {
    const assignment = await this.prisma.bankSoalAssignment.findUnique({
      where: { id: assignmentId },
      include: { cabang: true },
    });

    if (!assignment) throw new NotFoundException('Penugasan tidak ditemukan.');

    const updateData: any = {};

    // 1. Admin Global -> Delegasi ke Wilayah
    if (user?.scope === 'GLOBAL') {
      if (dto.wilayahId !== undefined) updateData.wilayahId = dto.wilayahId;
      if (dto.cabangId !== undefined) updateData.cabangId = dto.cabangId;
      if (dto.teacherId !== undefined) {
        updateData.teacherId = dto.teacherId;
        if (dto.teacherId && assignment.questionBankId) {
          await this.prisma.questionBank.update({
            where: { id: assignment.questionBankId },
            data: { teacherId: dto.teacherId },
          });
        }
      }
      if (dto.status !== undefined) updateData.status = dto.status;
      if (dto.notes !== undefined) updateData.notes = dto.notes;
    }
    // 2. Admin Wilayah -> Delegasi ke Cabang
    else if (user?.scope === 'WILAYAH') {
      if (assignment.wilayahId && assignment.wilayahId !== user.wilayahId) {
        throw new ForbiddenException('Tugas ini tidak berada di wilayah Anda.');
      }
      if (dto.cabangId) {
        updateData.cabangId = dto.cabangId;
        updateData.status = AssignmentStatus.MENUNGGU_PENUGASAN_GURU;
      }
      if (dto.notes !== undefined) updateData.notes = dto.notes;
    }
    // 3. Admin Cabang -> Delegasi ke Guru
    else if (user?.scope === 'CABANG') {
      if (assignment.cabangId && assignment.cabangId !== user.cabangId) {
        throw new ForbiddenException('Tugas ini tidak berada di cabang Anda.');
      }
      if (dto.teacherId) {
        updateData.teacherId = dto.teacherId;
        updateData.status = AssignmentStatus.DITUGASKAN;
        if (assignment.questionBankId) {
          await this.prisma.questionBank.update({
            where: { id: assignment.questionBankId },
            data: { teacherId: dto.teacherId },
          });
        }
      }
      if (dto.status) updateData.status = dto.status;
      if (dto.notes !== undefined) updateData.notes = dto.notes;
    }
    // 4. Guru -> Perbarui Status
    // Penautan paket hanya lewat linkQuestionBank / createQuestionBank yang memvalidasi kepemilikan.
    else if (assignment.teacherId === user.id) {
      if (dto.status) updateData.status = dto.status;
    }

    return this.prisma.bankSoalAssignment.update({
      where: { id: assignmentId },
      data: updateData,
      include: {
        project: { select: { id: true, title: true } },
        wilayah: { select: { id: true, name: true } },
        cabang: { select: { id: true, name: true } },
        teacher: { select: { id: true, username: true, operatorName: true } },
        questionBank: { select: { id: true, title: true } },
      },
    });
  }

  async updateAssignment(id: string, dto: UpdateAssignmentDto, user: any) {
    const assignment = await this.prisma.bankSoalAssignment.findUnique({
      where: { id },
      include: { cabang: true },
    });
    if (!assignment) throw new NotFoundException('Penugasan tidak ditemukan.');

    const updateData: any = {};

    if (user?.scope === 'GLOBAL') {
      if (dto.subjectId !== undefined) updateData.subjectId = dto.subjectId;
      if (dto.subjectName !== undefined) updateData.subjectName = dto.subjectName;
      if (dto.gradeLevel !== undefined) updateData.gradeLevel = dto.gradeLevel;
      if (dto.targetMcqCount !== undefined) updateData.targetMcqCount = dto.targetMcqCount;
      if (dto.targetEssayCount !== undefined) updateData.targetEssayCount = dto.targetEssayCount;
      if (dto.targetExamMcqCount !== undefined) updateData.targetExamMcqCount = dto.targetExamMcqCount;
      if (dto.timeLimit !== undefined) updateData.timeLimit = dto.timeLimit;
      if (dto.instructions !== undefined) updateData.instructions = dto.instructions;
      if (dto.wilayahId !== undefined) updateData.wilayahId = dto.wilayahId;
      if (dto.cabangId !== undefined) updateData.cabangId = dto.cabangId;
      if (dto.teacherId !== undefined) updateData.teacherId = dto.teacherId;
      if (dto.status !== undefined) updateData.status = dto.status;
      if (dto.notes !== undefined) updateData.notes = dto.notes;
    } else if (user?.scope === 'WILAYAH') {
      if (assignment.wilayahId && assignment.wilayahId !== user.wilayahId) {
        throw new ForbiddenException('Tugas ini tidak berada di wilayah Anda.');
      }
      if (dto.cabangId !== undefined) {
        updateData.cabangId = dto.cabangId;
        if (!assignment.teacherId) {
          updateData.status = AssignmentStatus.MENUNGGU_PENUGASAN_GURU;
        }
      }
      if (dto.notes !== undefined) updateData.notes = dto.notes;
    } else if (user?.scope === 'CABANG') {
      if (assignment.cabangId && assignment.cabangId !== user.cabangId) {
        throw new ForbiddenException('Tugas ini tidak berada di cabang Anda.');
      }
      if (dto.teacherId !== undefined) {
        updateData.teacherId = dto.teacherId;
        updateData.status = AssignmentStatus.DITUGASKAN;
      }
      if (dto.notes !== undefined) updateData.notes = dto.notes;
      if (dto.status !== undefined) updateData.status = dto.status;
    } else if (assignment.teacherId === user?.id) {
      if (dto.status !== undefined) updateData.status = dto.status;
    } else {
      throw new ForbiddenException('Anda tidak memiliki akses untuk mengubah tugas ini.');
    }

    // Validasi kelengkapan butir soal dan kuota soal ujian saat guru atau penanggung jawab mengajukan SELESAI
    // (penautan paket hanya lewat linkQuestionBank / createQuestionBank yang memvalidasi kepemilikan)
    if (dto.status === AssignmentStatus.SELESAI) {
      const qBankId = assignment.questionBankId;
      if (!qBankId) {
        throw new BadRequestException('Bank soal belum dibuat/ditautkan ke penugasan ini.');
      }

      // Validasi kelengkapan butir soal PG
      if (assignment.targetMcqCount && assignment.targetMcqCount > 0) {
        const mcqCount = await this.prisma.questionItem.count({
          where: {
            questionBankId: qBankId,
            type: { in: [QuestionType.MCQ_4, QuestionType.MCQ_5, QuestionType.COMPLEX_MC, QuestionType.TRUE_FALSE] },
          },
        });
        if (mcqCount < assignment.targetMcqCount) {
          throw new BadRequestException(
            `Jumlah butir soal PG belum memenuhi target penugasan (saat ini ${mcqCount} dari target ${assignment.targetMcqCount} butir). Silakan lengkapi butir soal terlebih dahulu sebelum mengajukan selesai.`,
          );
        }
      }

      // Target esai TIDAK divalidasi: penugasan bank soal kini PG-only (editor soal tidak menyediakan
      // tipe ESSAY), sedangkan penugasan lama masih menyimpan targetEssayCount = 5 dari default lama.

      // Validasi kuota butir soal ujian PG (hanya untuk Admin saat mengelola, guru tidak diblokir saat submit selesai)
      if (user?.scope === 'GLOBAL') {
        const targetExam = dto.targetExamMcqCount !== undefined ? dto.targetExamMcqCount : assignment.targetExamMcqCount;
        if (targetExam && targetExam > 0) {
          const examMcqCount = await this.prisma.questionItem.count({
            where: {
              questionBankId: qBankId,
              isExam: true,
              type: { in: [QuestionType.MCQ_4, QuestionType.MCQ_5, QuestionType.COMPLEX_MC, QuestionType.TRUE_FALSE] },
            },
          });
          if (examMcqCount !== targetExam) {
            throw new BadRequestException(
              `Jumlah soal ujian PG yang dipilih (${examMcqCount} butir) belum sesuai target penugasan (${targetExam} butir). Silakan tandai tepat ${targetExam} butir soal ujian.`,
            );
          }
        }
      }
    }

    const updatedAssignment = await this.prisma.bankSoalAssignment.update({
      where: { id },
      data: updateData,
      include: {
        project: { select: { id: true, title: true } },
        wilayah: { select: { id: true, name: true } },
        cabang: { select: { id: true, name: true } },
        teacher: { select: { id: true, username: true, operatorName: true } },
        questionBank: { select: { id: true, title: true } },
      },
    });

    if (updateData.timeLimit !== undefined && assignment.questionBankId) {
      await this.prisma.questionBank.update({
        where: { id: assignment.questionBankId },
        data: { timeLimit: updateData.timeLimit },
      });
    }

    return updatedAssignment;
  }

  async deleteAssignment(id: string, user: any) {
    if (user?.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya Admin Global yang dapat menghapus baris penugasan.');
    }
    const assignment = await this.prisma.bankSoalAssignment.findUnique({ where: { id } });
    if (!assignment) throw new NotFoundException('Penugasan tidak ditemukan.');

    await this.prisma.bankSoalAssignment.delete({ where: { id } });
    return { success: true, message: 'Penugasan berhasil dihapus.' };
  }

  async reviewAssignment(assignmentId: string, action: 'APPROVE' | 'REVISE', notes?: string, user?: any) {
    const assignment = await this.prisma.bankSoalAssignment.findUnique({
      where: { id: assignmentId },
      include: { cabang: true },
    });
    if (!assignment) throw new NotFoundException('Penugasan tidak ditemukan.');

    if (user?.scope === 'CABANG' && assignment.cabangId !== user.cabangId) {
      throw new ForbiddenException('Hanya Cabang terkait yang dapat mereview tugas ini.');
    }
    if (user?.scope === 'WILAYAH' && assignment.wilayahId !== user.wilayahId) {
      throw new ForbiddenException('Hanya Wilayah terkait yang dapat mereview tugas ini.');
    }

    const newStatus = action === 'APPROVE' ? AssignmentStatus.DISETUJUI : AssignmentStatus.DALAM_PROSES;
    const authorName = user?.operatorName || user?.username || 'Pengawas';
    const tag = action === 'APPROVE' ? 'Disetujui' : 'Catatan Revisi';
    const reviewNote = notes ? `[${tag} oleh ${authorName}]: ${notes}` : undefined;

    return this.prisma.bankSoalAssignment.update({
      where: { id: assignmentId },
      data: {
        status: newStatus,
        notes: reviewNote
          ? assignment.notes
            ? `${assignment.notes}\n${reviewNote}`
            : reviewNote
          : assignment.notes,
      },
      include: {
        project: { select: { id: true, title: true } },
        wilayah: { select: { id: true, name: true } },
        cabang: { select: { id: true, name: true } },
        teacher: { select: { id: true, username: true, operatorName: true } },
        questionBank: { select: { id: true, title: true } },
      },
    });
  }

  // ================= METADATA FORMAL (MAPEL & TINGKAT) =================

  async getFormalMetadata() {
    const [mapels, kelases] = await Promise.all([
      this.prisma.mataPelajaran.findMany({
        where: { isActive: true },
        select: { id: true, name: true, kodeMapel: true, grupMapel: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.kelas.findMany({
        where: { isActive: true },
        select: { tingkat: true },
        distinct: ['tingkat'],
      }),
    ]);

    // Unique levels from DB and defaults
    const rawLevels = kelases.map((k) => k.tingkat).filter(Boolean) as string[];
    const defaultLevels = [
      'Kelas 1',
      'Kelas 2',
      'Kelas 3',
      'Kelas 4',
      'Kelas 5',
      'Kelas 6',
      'Kelas 7',
      'Kelas 8',
      'Kelas 9',
      'Kelas 10',
      'Kelas 11',
      'Kelas 12',
      'Ula 1',
      'Ula 2',
      'Wustha 1',
      'Wustha 2',
      'Wustha 3',
      'Ulya 1',
      'Ulya 2',
      'Ulya 3',
    ];

    const uniqueGradeLevels = Array.from(new Set([...rawLevels, ...defaultLevels])).sort();

    return {
      subjects: mapels,
      gradeLevels: uniqueGradeLevels,
    };
  }

  // ================= RANDOMIZE QUESTIONS & RELEASE TO CABANG =================

  async randomizeQuestions(
    bankId: string,
    mode: 'EXAM' | 'TRYOUT' | 'BOTH' | 'RESET' | 'RESET_TRYOUT' | 'RESET_EXAM',
    count: number = 25,
    user: any,
  ) {
    if (!this.isSuperAdminOrGlobal(user)) {
      throw new ForbiddenException('Hanya Administrator Pusat yang dapat mengacak dan menetapkan Soal Ujian / Try Out.');
    }
    const bank = await this.prisma.questionBank.findUnique({
      where: { id: bankId },
      include: {
        questions: {
          where: {
            type: { in: [QuestionType.MCQ_4, QuestionType.MCQ_5, QuestionType.COMPLEX_MC, QuestionType.TRUE_FALSE] },
          },
          orderBy: { orderIndex: 'asc' },
        },
      },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');

    // Mode RESET: kembalikan seluruh status acak (Try Out & Ujian Asli) ke false
    if (mode === 'RESET' || mode === 'RESET_TRYOUT' || mode === 'RESET_EXAM') {
      return this.prisma.$transaction(async (tx) => {
        if (mode === 'RESET' || mode === 'RESET_TRYOUT') {
          await tx.questionItem.updateMany({
            where: { questionBankId: bankId },
            data: { isTryout: false },
          });
          await tx.questionBank.update({
            where: { id: bankId },
            data: {
              totalTryoutQuestions: 0,
              isTryoutReleasedToCabang: false,
              tryoutReleasedAt: null,
            },
          });
        }
        if (mode === 'RESET' || mode === 'RESET_EXAM') {
          await tx.questionItem.updateMany({
            where: { questionBankId: bankId },
            data: { isExam: false },
          });
          await tx.questionBank.update({
            where: { id: bankId },
            data: {
              totalExamQuestions: 0,
              isReleasedToCabang: false,
              releasedAt: null,
            },
          });
        }
        return this.getQuestionBankDetail(bankId, user);
      });
    }

    const mcqQuestions = [...bank.questions];
    if (mcqQuestions.length === 0) {
      throw new BadRequestException('Bank Soal belum memiliki butir soal pilihan ganda.');
    }

    const targetCount = Math.min(count, mcqQuestions.length);

    return this.prisma.$transaction(async (tx) => {
      if (mode === 'TRYOUT') {
        const tryoutIds = new Set(selectAtomicQuestionIds(mcqQuestions, targetCount));
        await tx.questionItem.updateMany({
          where: { questionBankId: bankId },
          data: { isTryout: false },
        });
        if (tryoutIds.size > 0) {
          await tx.questionItem.updateMany({
            where: { id: { in: Array.from(tryoutIds) } },
            data: { isTryout: true },
          });
        }
        await tx.questionBank.update({
          where: { id: bankId },
          data: { totalTryoutQuestions: tryoutIds.size },
        });
      } else if (mode === 'EXAM') {
        const examIds = new Set(selectAtomicQuestionIds(mcqQuestions, targetCount));
        await tx.questionItem.updateMany({
          where: { questionBankId: bankId },
          data: { isExam: false },
        });
        if (examIds.size > 0) {
          await tx.questionItem.updateMany({
            where: { id: { in: Array.from(examIds) } },
            data: { isExam: true },
          });
        }
        await tx.questionBank.update({
          where: { id: bankId },
          data: { totalExamQuestions: examIds.size },
        });
      } else if (mode === 'BOTH') {
        // Acak untuk Try Out tanpa memecah grup wacana
        const tryoutIds = new Set(selectAtomicQuestionIds(mcqQuestions, targetCount));
        // Acak untuk Ujian Asli secara independen tanpa memecah grup wacana
        const examIds = new Set(selectAtomicQuestionIds(mcqQuestions, targetCount));

        await tx.questionItem.updateMany({
          where: { questionBankId: bankId },
          data: { isTryout: false, isExam: false },
        });
        if (tryoutIds.size > 0) {
          await tx.questionItem.updateMany({
            where: { id: { in: Array.from(tryoutIds) } },
            data: { isTryout: true },
          });
        }
        if (examIds.size > 0) {
          await tx.questionItem.updateMany({
            where: { id: { in: Array.from(examIds) } },
            data: { isExam: true },
          });
        }
        await tx.questionBank.update({
          where: { id: bankId },
          data: {
            totalTryoutQuestions: tryoutIds.size,
            totalExamQuestions: examIds.size,
          },
        });
      }

      return this.getQuestionBankDetail(bankId, user);
    });
  }

  async releaseToCabang(bankId: string, user: any, packageType: 'EXAM' | 'TRYOUT' = 'EXAM') {
    if (!this.isSuperAdminOrGlobal(user)) {
      throw new ForbiddenException('Hanya Administrator Pusat yang dapat mengirim naskah ke cabang.');
    }
    const isTryout = packageType === 'TRYOUT';
    const bank = await this.prisma.questionBank.findUnique({
      where: { id: bankId },
      include: {
        _count: {
          select: {
            questions: {
              where: isTryout ? { isTryout: true } : { isExam: true },
            },
          },
        },
      },
    });
    if (!bank) throw new NotFoundException('Bank Soal tidak ditemukan.');
    if (bank._count.questions === 0) {
      throw new BadRequestException(
        isTryout
          ? 'Naskah belum memiliki butir Soal Try Out yang dipilih. Acak soal Try Out terlebih dahulu.'
          : 'Naskah belum memiliki butir Soal Ujian yang dipilih. Tandai atau pilih acak 25 soal ujian terlebih dahulu.',
      );
    }

    return this.prisma.questionBank.update({
      where: { id: bankId },
      data: isTryout
        ? {
            isTryoutReleasedToCabang: true,
            tryoutReleasedAt: new Date(),
          }
        : {
            isReleasedToCabang: true,
            releasedAt: new Date(),
          },
      include: {
        teacher: { select: { id: true, username: true, operatorName: true } },
        cabang: { select: { id: true, name: true } },
      },
    });
  }

  private buildAcademicYearVariants(tahunAjaran: string): string[] {
    const trimmed = tahunAjaran.trim();
    const variants = new Set<string>([trimmed]);
    const normalizedSlash = trimmed.replace(/[–—-]/g, '/');
    const normalizedDash = trimmed.replace(/\//g, '-');
    const normalizedEnDash = trimmed.replace(/\//g, '–');
    variants.add(normalizedSlash);
    variants.add(normalizedDash);
    variants.add(normalizedEnDash);
    return Array.from(variants);
  }

  private async getActiveAcademicYear(): Promise<string> {
    const setting = await this.prisma.pengaturanAkademik.findFirst();
    if (!setting?.tahunAjaran) {
      throw new BadRequestException('Pengaturan Tahun Akademik aktif belum diatur.');
    }
    return setting.tahunAjaran;
  }

  private shuffleItems<T>(items: T[]): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  private buildActiveAcademicYearWhere(yearVariants: string[]) {
    return {
      OR: [
        { academicYear: { in: yearVariants } },
        { assignment: { project: { academicYear: { in: yearVariants } } } },
      ],
    };
  }

  async bulkRandomizeQuestions(
    mode: 'TRYOUT' | 'EXAM' | 'RESET' | 'RESET_TRYOUT' | 'RESET_EXAM',
    count: number = 25,
    user: any,
  ) {
    if (!this.isSuperAdminOrGlobal(user)) {
      throw new ForbiddenException('Hanya Administrator Pusat yang dapat mengacak dan mereset naskah secara massal.');
    }

    const activeAcademicYear = await this.getActiveAcademicYear();
    const yearVariants = this.buildAcademicYearVariants(activeAcademicYear);
    const activeYearFilter = this.buildActiveAcademicYearWhere(yearVariants);

    const baseWhere: any = {
      ...activeYearFilter,
      isTesIq: false,
      OR: [
        { assignment: { status: AssignmentStatus.DISETUJUI } },
        // Paket soal (mis. Mapel Agama) yang dibuat langsung oleh Admin Pusat tanpa penugasan guru
        { assignment: { is: null }, teacher: { scope: 'GLOBAL' } },
      ],
    };

    if (mode === 'RESET' || mode === 'RESET_TRYOUT' || mode === 'RESET_EXAM') {
      const targetBanks = await this.prisma.questionBank.findMany({
        where: { ...activeYearFilter, isTesIq: false },
        select: { id: true },
      });
      const bankIds = targetBanks.map((b) => b.id);

      if (bankIds.length === 0) {
        return {
          academicYear: activeAcademicYear,
          mode,
          processedCount: 0,
          skippedCount: 0,
        };
      }

      await this.prisma.$transaction(async (tx) => {
        if (mode === 'RESET') {
          await tx.questionItem.updateMany({
            where: { questionBankId: { in: bankIds } },
            data: { isTryout: false, isExam: false },
          });
          await tx.questionBank.updateMany({
            where: { id: { in: bankIds } },
            data: {
              totalTryoutQuestions: 0,
              totalExamQuestions: 0,
              isReleasedToCabang: false,
              releasedAt: null,
              isTryoutReleasedToCabang: false,
              tryoutReleasedAt: null,
            },
          });
        } else if (mode === 'RESET_TRYOUT') {
          await tx.questionItem.updateMany({
            where: { questionBankId: { in: bankIds } },
            data: { isTryout: false },
          });
          await tx.questionBank.updateMany({
            where: { id: { in: bankIds } },
            data: {
              totalTryoutQuestions: 0,
              isTryoutReleasedToCabang: false,
              tryoutReleasedAt: null,
            },
          });
        } else {
          await tx.questionItem.updateMany({
            where: { questionBankId: { in: bankIds } },
            data: { isExam: false },
          });
          await tx.questionBank.updateMany({
            where: { id: { in: bankIds } },
            data: {
              totalExamQuestions: 0,
              isReleasedToCabang: false,
              releasedAt: null,
            },
          });
        }
      });

      return {
        academicYear: activeAcademicYear,
        mode,
        processedCount: bankIds.length,
        skippedCount: 0,
      };
    }

    const parsedCount = Math.floor(Number(count));
    if (!Number.isFinite(parsedCount) || parsedCount < 1 || parsedCount > 200) {
      throw new BadRequestException('Jumlah soal harus antara 1 sampai 200.');
    }

    const banks = await this.prisma.questionBank.findMany({
      where: baseWhere,
      include: {
        questions: {
          where: {
            type: { in: [QuestionType.MCQ_4, QuestionType.MCQ_5, QuestionType.COMPLEX_MC, QuestionType.TRUE_FALSE] },
          },
          select: { id: true, isTryout: true, isExam: true, groupId: true, groupOrderIndex: true, orderIndex: true },
        },
      },
    });

    let processedCount = 0;
    let skippedCount = 0;
    let alreadyGeneratedCount = 0;

    await this.prisma.$transaction(async (tx) => {
      for (const bank of banks) {
        const alreadyHasPackage =
          mode === 'TRYOUT'
            ? (bank.totalTryoutQuestions ?? 0) > 0 || bank.questions.some((q) => q.isTryout)
            : (bank.totalExamQuestions ?? 0) > 0 || bank.questions.some((q) => q.isExam);

        if (alreadyHasPackage) {
          alreadyGeneratedCount++;
          continue;
        }

        if (!bank.questions || bank.questions.length === 0) {
          skippedCount++;
          continue;
        }
        const targetCount = Math.min(parsedCount, bank.questions.length);
        const selectedIds = selectAtomicQuestionIds(bank.questions, targetCount);

        if (mode === 'TRYOUT') {
          await tx.questionItem.updateMany({
            where: { questionBankId: bank.id },
            data: { isTryout: false },
          });
          await tx.questionItem.updateMany({
            where: { id: { in: selectedIds } },
            data: { isTryout: true },
          });
          await tx.questionBank.update({
            where: { id: bank.id },
            data: { totalTryoutQuestions: selectedIds.length },
          });
        } else {
          await tx.questionItem.updateMany({
            where: { questionBankId: bank.id },
            data: { isExam: false },
          });
          await tx.questionItem.updateMany({
            where: { id: { in: selectedIds } },
            data: { isExam: true },
          });
          await tx.questionBank.update({
            where: { id: bank.id },
            data: { totalExamQuestions: selectedIds.length },
          });
        }
        processedCount++;
      }
    });

    return {
      academicYear: activeAcademicYear,
      mode,
      count: parsedCount,
      processedCount,
      skippedCount,
      alreadyGeneratedCount,
    };
  }

  async bulkReleaseToCabang(packageType: 'TRYOUT' | 'EXAM', user: any) {
    if (!this.isSuperAdminOrGlobal(user)) {
      throw new ForbiddenException('Hanya Administrator Pusat yang dapat mengirim naskah ke cabang.');
    }

    const activeAcademicYear = await this.getActiveAcademicYear();
    const yearVariants = this.buildAcademicYearVariants(activeAcademicYear);
    const activeYearFilter = this.buildActiveAcademicYearWhere(yearVariants);
    const now = new Date();

    if (packageType === 'TRYOUT') {
      const where: any = {
        AND: [
          { isTesIq: false },
          activeYearFilter,
          {
            OR: [
              { totalTryoutQuestions: { gt: 0 } },
              { questions: { some: { isTryout: true } } },
            ],
          },
        ],
      };
      const result = await this.prisma.questionBank.updateMany({
        where,
        data: {
          isTryoutReleasedToCabang: true,
          tryoutReleasedAt: now,
        },
      });
      return {
        academicYear: activeAcademicYear,
        packageType,
        releasedCount: result.count,
      };
    }

    const where: any = {
      AND: [
        activeYearFilter,
        {
          OR: [
            { totalExamQuestions: { gt: 0 } },
            { questions: { some: { isExam: true } } },
          ],
        },
      ],
    };
    const result = await this.prisma.questionBank.updateMany({
      where,
      data: {
        isReleasedToCabang: true,
        releasedAt: now,
      },
    });

    return {
      academicYear: activeAcademicYear,
      packageType,
      releasedCount: result.count,
    };
  }

  async getBranchesAndTeachers(user?: any, queryWilayahId?: string, queryCabangId?: string) {
    let effectiveWilayahId = queryWilayahId;
    let effectiveCabangId = queryCabangId;

    if (user?.scope === 'WILAYAH' && user.wilayahId) {
      effectiveWilayahId = user.wilayahId;
    } else if (user?.scope === 'CABANG' && user.cabangId) {
      effectiveCabangId = user.cabangId;
      if (user.wilayahId) effectiveWilayahId = user.wilayahId;
    }

    const [branches, teachers, wilayahList] = await Promise.all([
      this.prisma.cabang.findMany({
        where: effectiveWilayahId ? { wilayahId: effectiveWilayahId, isActive: true } : { isActive: true },
        select: { id: true, name: true, wilayahId: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.user.findMany({
        where: {
          cabangId: effectiveCabangId || undefined,
          ...(effectiveWilayahId ? { cabang: { wilayahId: effectiveWilayahId } } : {}),
          isApproved: true,
          scope: { in: ['GURU', 'WALI_KELAS', 'CABANG'] },
        },
        select: {
          id: true,
          username: true,
          operatorName: true,
          cabangId: true,
          scope: true,
          staff: {
            select: { id: true, name: true, position: true },
          },
        },
        orderBy: { operatorName: 'asc' },
      }),
      this.prisma.wilayah.findMany({
        where: effectiveWilayahId ? { id: effectiveWilayahId, isActive: true } : { isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    return {
      wilayahList,
      branches,
      teachers,
    };
  }

  async getFilterOptions(user: any) {
    const where: any = { isTesIq: false };
    const releasedOrApprovedOr = [
      { isTryoutReleasedToCabang: true },
      { isReleasedToCabang: true },
      { isOfficial: true },
      { assignment: { status: AssignmentStatus.DISETUJUI } },
    ];
    if (user?.scope === 'CABANG' && user.cabangId) {
      where.OR = [
        { cabangId: user.cabangId },
        { teacherId: user.id },
        { assignment: { cabangId: user.cabangId } },
        ...releasedOrApprovedOr,
      ];
    } else if (user?.scope === 'WILAYAH' && user.wilayahId) {
      where.OR = [
        { cabang: { wilayahId: user.wilayahId } },
        { assignment: { wilayahId: user.wilayahId } },
        ...releasedOrApprovedOr,
      ];
    } else if (['GURU', 'WALI_KELAS'].includes(user?.scope)) {
      where.OR = [
        ...(user.cabangId ? [{ cabangId: user.cabangId }] : []),
        { teacherId: user.id },
        ...releasedOrApprovedOr,
      ];
    }

    const banks = await this.prisma.questionBank.findMany({
      where,
      select: { subject: true, gradeLevel: true },
    });

    const subjects = Array.from(new Set(banks.map((b) => b.subject?.trim()).filter(Boolean))).sort();
    const gradeLevels = Array.from(
      new Set(
        banks
          .flatMap((b) => (b.gradeLevel ? b.gradeLevel.split(',').map((s) => s.trim()) : []))
          .filter(Boolean),
      ),
    ).sort();

    return { subjects, gradeLevels };
  }
}
