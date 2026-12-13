import { Injectable, Inject, NotFoundException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { resolveDivisiForScopeIds } from '../../common/utils/divisi.util.js';
import bcrypt from 'bcrypt';

@Injectable()
export class AdminService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async reset2FA(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User tidak ditemukan');

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorEnabled: false,
        twoFactorSecret: null,
        twoFactorBackupCodes: [],
      },
    });

    return { message: 'Autentikasi 2FA berhasil dinonaktifkan / di-reset' };
  }

  async getUsers(user?: any) {
    const where: any = {};
    if (user && user.scope === 'CABANG' && user.cabangId) {
      where.OR = [
        { cabangId: user.cabangId },
        {
          scope: 'WALI',
          waliSantri: {
            some: {
              student: {
                cabangId: user.cabangId
              }
            }
          }
        }
      ];
    } else if (user && user.scope === 'WILAYAH' && user.wilayahId) {
      where.OR = [
        { wilayahId: user.wilayahId },
        { cabang: { wilayahId: user.wilayahId } },
        {
          scope: 'WALI',
          waliSantri: {
            some: {
              student: {
                cabang: {
                  wilayahId: user.wilayahId
                }
              }
            }
          }
        }
      ];
    }

    return this.prisma.user.findMany({
      where,
      select: {
        id: true,
        username: true,
        scope: true,
        divisi: true,
        operatorName: true,
        phone: true,
        nik: true,
        isApproved: true,
        status: true,
        wilayahId: true,
        cabangId: true,
        twoFactorEnabled: true,
        wilayah: true,
        cabang: true,
        assignments: {
          include: {
            role: true,
            scopes: {
              include: {
                programScope: true
              }
            }
          }
        },
        waliSantri: {
          select: {
            id: true,
            hubungan: true,
            status: true,
            createdAt: true,
            student: {
              include: {
                biodata: { select: { fullName: true, nik: true, nisLokal: true } },
                cabang: { select: { id: true, name: true } }
              }
            }
          }
        }
      },
      orderBy: { id: 'desc' }
    });
  }

  async createUser(data: any) {
    const hashedPassword = await bcrypt.hash(data.password, 10);

    return this.prisma.$transaction(async (tx) => {
      let resolvedRole: any = null;
      if (data.roleId) {
        resolvedRole = await tx.role.findUnique({ where: { id: data.roleId } });
      }

      // Determine resulting scope
      let resolvedScope = data.scope;
      if (!resolvedScope && resolvedRole) {
        if (resolvedRole.code === 'WALI') resolvedScope = 'WALI';
        else if (resolvedRole.code === 'AUDITOR') resolvedScope = 'AUDITOR';
        else if (resolvedRole.level <= 1) resolvedScope = 'GLOBAL';
        else if (resolvedRole.level === 2) resolvedScope = 'WILAYAH';
        else resolvedScope = 'CABANG';
      }
      if (!resolvedScope) resolvedScope = 'GLOBAL';

      // Divisi tidak diisi manual: diturunkan dari program scope (default ALL).
      // Scope hanya tersimpan bila roleId dikirim (lihat pembuatan assignment di bawah).
      const resolvedDivisi =
        (data.roleId && Array.isArray(data.programScopeIds)
          ? await resolveDivisiForScopeIds(tx, data.programScopeIds)
          : null) ?? 'ALL';

      const isWali = resolvedScope === 'WALI' || resolvedRole?.code === 'WALI';

      let wilayahId = isWali ? null : (data.wilayahId || null);
      let cabangId = isWali ? null : (data.cabangId || null);

      if (resolvedRole && resolvedRole.level <= 1) {
        wilayahId = null;
        cabangId = null;
      } else if (cabangId && !wilayahId) {
        const cabang = await tx.cabang.findUnique({ where: { id: cabangId }, select: { wilayahId: true } });
        if (cabang?.wilayahId) {
          wilayahId = cabang.wilayahId;
        }
      }

      const user = await tx.user.create({
        data: {
          username: data.username,
          password: hashedPassword,
          scope: resolvedScope,
          divisi: isWali ? 'ALL' : resolvedDivisi,
          operatorName: data.operatorName || null,
          wilayahId,
          cabangId,
          staffId: data.staffId || null,
        }
      });

      if (isWali) {
        const studentIds: string[] = data.studentIds || [];
        if (studentIds.length > 0) {
          await tx.waliSantri.createMany({
            data: studentIds.map((studentId: string) => ({
              userId: user.id,
              studentId,
              hubungan: data.hubungan || null
            }))
          });
        }
      }

      if (data.roleId) {
        const assignment = await tx.userAssignment.create({
          data: {
            userId: user.id,
            roleId: data.roleId,
            wilayahId,
            cabangId,
            isDefault: true,
          }
        });

        if (Array.isArray(data.programScopeIds) && data.programScopeIds.length > 0) {
          await tx.assignmentProgramScope.createMany({
            data: data.programScopeIds.map((psId: string) => ({
              assignmentId: assignment.id,
              programScopeId: psId,
            }))
          });
        }
      }

      return user;
    });
  }

  async updateUser(id: string, data: any) {
    // Hash outside the transaction — bcrypt is CPU-bound work that
    // shouldn't hold a DB transaction/connection open.
    const hashedPassword = data.password ? await bcrypt.hash(data.password, 10) : undefined;

    return this.prisma.$transaction(async (tx) => {
      const existingUser = await tx.user.findUnique({ where: { id } });

      let resolvedRole: any = null;
      if (data.roleId) {
        resolvedRole = await tx.role.findUnique({ where: { id: data.roleId } });
      }

      // "Resulting" scope: whatever scope the user will have AFTER this update —
      // the posted scope if provided, otherwise the user's current scope.
      let resultingScope = data.scope !== undefined ? data.scope : existingUser?.scope;
      if (data.roleId && data.scope === undefined && resolvedRole) {
        if (resolvedRole.code === 'WALI') resultingScope = 'WALI';
        else if (resolvedRole.code === 'AUDITOR') resultingScope = 'AUDITOR';
        else if (resolvedRole.level <= 1) resultingScope = 'GLOBAL';
        else if (resolvedRole.level === 2) resultingScope = 'WILAYAH';
        else resultingScope = 'CABANG';
      }

      const isWali = resultingScope === 'WALI' || resolvedRole?.code === 'WALI';
      const wasWali = existingUser?.scope === 'WALI';

      let resultingWilayahId = data.wilayahId !== undefined ? (data.wilayahId || null) : (existingUser?.wilayahId || null);
      let resultingCabangId = data.cabangId !== undefined ? (data.cabangId || null) : (existingUser?.cabangId || null);

      if (resolvedRole && resolvedRole.level <= 1) {
        resultingWilayahId = null;
        resultingCabangId = null;
      } else if (resultingCabangId && !resultingWilayahId) {
        const cabang = await tx.cabang.findUnique({ where: { id: resultingCabangId }, select: { wilayahId: true } });
        if (cabang?.wilayahId) {
          resultingWilayahId = cabang.wilayahId;
        }
      }

      // Divisi tidak diisi manual: diturunkan dari program scope bila dikirim,
      // selain itu nilai lama dipertahankan.
      const derivedDivisi =
        (data.roleId && Array.isArray(data.programScopeIds)
          ? await resolveDivisiForScopeIds(tx, data.programScopeIds)
          : null) ?? existingUser?.divisi;

      const updateData: any = {
        username: data.username,
        scope: resultingScope,
        divisi: isWali ? 'ALL' : derivedDivisi,
        operatorName: data.operatorName !== undefined ? (data.operatorName || null) : undefined,
        wilayahId: isWali ? null : resultingWilayahId,
        cabangId: isWali ? null : resultingCabangId,
        staffId: data.staffId !== undefined ? data.staffId : undefined,
      };

      if (hashedPassword) {
        updateData.password = hashedPassword;
      }

      const updatedUser = await tx.user.update({
        where: { id },
        data: updateData
      });

      if (isWali && data.studentIds !== undefined) {
        // Explicit studentIds provided (including an explicit []) — diff against the
        // user's current links and reconcile. Omitted (undefined) studentIds is handled
        // by simply not entering this branch, leaving existing links untouched.
        const currentLinks = await tx.waliSantri.findMany({ where: { userId: id } });
        const currentStudentIds = currentLinks.map((link: any) => link.studentId);
        const newStudentIds: string[] = data.studentIds;

        const toAdd = newStudentIds.filter((studentId) => !currentStudentIds.includes(studentId));
        const toRemove = currentStudentIds.filter((studentId) => !newStudentIds.includes(studentId));

        for (const studentId of toAdd) {
          await tx.waliSantri.create({
            data: { userId: id, studentId, hubungan: data.hubungan || null }
          });
        }

        for (const studentId of toRemove) {
          await tx.waliSantri.delete({
            where: { userId_studentId: { userId: id, studentId } }
          });
        }
      } else if (!isWali && wasWali) {
        // Scope changed away from WALI — a non-WALI account shouldn't retain student
        // links, so clean up regardless of whether studentIds was provided.
        await tx.waliSantri.deleteMany({ where: { userId: id } });
      }

      // Synchronize UserAssignment if roleId provided
      if (data.roleId) {
        const existingAssignments = await tx.userAssignment.findMany({ where: { userId: id } });
        const defaultAssignment = existingAssignments.find((a: any) => a.isDefault) || existingAssignments[0];

        let assignmentId: string;
        if (defaultAssignment) {
          assignmentId = defaultAssignment.id;
          await tx.userAssignment.update({
            where: { id: defaultAssignment.id },
            data: {
              roleId: data.roleId,
              wilayahId: isWali ? null : resultingWilayahId,
              cabangId: isWali ? null : resultingCabangId,
            }
          });
        } else {
          const newAssignment = await tx.userAssignment.create({
            data: {
              userId: id,
              roleId: data.roleId,
              wilayahId: isWali ? null : resultingWilayahId,
              cabangId: isWali ? null : resultingCabangId,
              isDefault: true,
            }
          });
          assignmentId = newAssignment.id;
        }

        if (data.programScopeIds !== undefined) {
          await tx.assignmentProgramScope.deleteMany({ where: { assignmentId } });
          if (Array.isArray(data.programScopeIds) && data.programScopeIds.length > 0) {
            await tx.assignmentProgramScope.createMany({
              data: data.programScopeIds.map((psId: string) => ({
                assignmentId,
                programScopeId: psId,
              }))
            });
          }
        }
      }

      return updatedUser;
    });
  }

  async deleteUser(id: string) {
    return this.prisma.user.delete({
      where: { id }
    });
  }

  async importUsers(data: any[]) {
    try {
      const results = [];
      const BATCH_SIZE = 100;

      for (let i = 0; i < data.length; i += BATCH_SIZE) {
        const chunk = data.slice(i, i + BATCH_SIZE);

        const processedChunk: any[] = [];
        for (const rawRow of chunk) {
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

          const getValue = (keys: string[]) => {
            for (const key of keys) {
              const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
              if (row[normalizedKey] !== undefined && row[normalizedKey] !== null && row[normalizedKey] !== '') {
                return row[normalizedKey];
              }
            }
            return '';
          };

          const username = String(getValue(['username', 'user', 'nama_user'])).trim();
          const rawPassword = String(getValue(['password', 'pass', 'kata_sandi'])).trim();
          const rawScope = String(getValue(['scope', 'role', 'akses'])).trim().toUpperCase();
          const rawDivisi = String(getValue(['divisi', 'division', 'bagian'])).trim().toUpperCase();
          const operatorName = String(getValue(['operator_name', 'operatorName', 'nama_operator', 'operator'])).trim() || null;
          const rawWilayah = String(getValue(['wilayah', 'region', 'nama_wilayah'])).trim();
          const rawCabang = String(getValue(['cabang', 'branch', 'nama_cabang'])).trim();

          if (!username) continue;

          let hashedPassword = null;
          if (rawPassword) {
            hashedPassword = await bcrypt.hash(rawPassword, 10);
          } else {
            hashedPassword = await bcrypt.hash('123456', 10);
          }

          processedChunk.push({
            username,
            hashedPassword,
            rawScope,
            rawDivisi,
            operatorName,
            rawWilayah,
            rawCabang,
            hasPasswordSpecified: !!rawPassword,
          });
        }

        const chunkResults = await this.prisma.$transaction(async (tx) => {
          const chunkRes = [];
          
          const wilayahCache = new Map<string, string>();
          const cabangCache = new Map<string, { id: string; wilayahId: string | null }>();
          
          const allWilayah = await tx.wilayah.findMany();
          for (const w of allWilayah) {
            wilayahCache.set(w.name.toLowerCase(), w.id);
          }
          
          const allCabang = await tx.cabang.findMany();
          for (const c of allCabang) {
            cabangCache.set(c.name.toLowerCase(), { id: c.id, wilayahId: c.wilayahId });
          }

          for (const item of processedChunk) {
            let scope: any = 'GLOBAL';
            if (item.rawScope.includes('WILAYAH')) {
              scope = 'WILAYAH';
            } else if (item.rawScope.includes('CABANG')) {
              scope = 'CABANG';
            }

            let divisi: any = 'ALL';
            if (item.rawDivisi.includes('FORMAL')) {
              divisi = 'FORMAL';
            } else if (item.rawDivisi.includes('PESANTREN')) {
              divisi = 'PESANTREN';
            }

            let wilayahId = null;
            if (item.rawWilayah) {
              wilayahId = wilayahCache.get(item.rawWilayah.toLowerCase()) || null;
            }

            let cabangId = null;
            if (item.rawCabang) {
              const cabObj = cabangCache.get(item.rawCabang.toLowerCase());
              if (cabObj) {
                cabangId = cabObj.id;
                if (!wilayahId && cabObj.wilayahId) {
                  wilayahId = cabObj.wilayahId;
                }
              }
            }

            try {
              const existingUser = await tx.user.findUnique({
                where: { username: item.username }
              });

              if (existingUser) {
                const updateData: any = {
                  scope,
                  divisi,
                  operatorName: item.operatorName || existingUser.operatorName,
                  wilayahId: wilayahId || existingUser.wilayahId,
                  cabangId: cabangId || existingUser.cabangId,
                };

                if (item.hasPasswordSpecified) {
                  updateData.password = item.hashedPassword;
                }

                const updated = await tx.user.update({
                  where: { id: existingUser.id },
                  data: updateData
                });
                chunkRes.push(updated);
              } else {
                const created = await tx.user.create({
                  data: {
                    username: item.username,
                    password: item.hashedPassword,
                    scope,
                    divisi,
                    operatorName: item.operatorName,
                    wilayahId,
                    cabangId
                  }
                });
                chunkRes.push(created);
              }
            } catch (err: any) {
              console.error(`FAILED FOR USER "${item.username}":`, err.message, "Meta:", err.meta);
              throw err;
            }
          }
          return chunkRes;
        }, {
          timeout: 15000
        });

        results.push(...chunkResults);
      }
      return results;
    } catch (e: any) {
      console.error("USER IMPORT ERROR:", e.message);
      throw e;
    }
  }

  async getWilayah() {
    return this.prisma.wilayah.findMany({
      include: { cabangs: true }
    });
  }

  async approveWaliUser(id: string, currentUser?: any) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        waliSantri: {
          include: { student: true }
        }
      }
    });
    if (!user) throw new NotFoundException('User tidak ditemukan');
    if (user.scope !== 'WALI') throw new BadRequestException('User bukan akun wali santri');

    // If cabang scope, verify the student belongs to user's cabang
    if (currentUser && currentUser.scope === 'CABANG' && currentUser.cabangId) {
      const ownsStudent = user.waliSantri.some(ws => ws.student?.cabangId === currentUser.cabangId);
      if (!ownsStudent) {
        throw new ForbiddenException('Anda hanya dapat menyetujui akun wali santri dari cabang Anda');
      }
    }

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id },
        data: { isApproved: true, status: 'APPROVED' }
      }),
      this.prisma.waliSantri.updateMany({
        where: { userId: id },
        data: { status: 'APPROVED' }
      })
    ]);

    return { message: 'Akun wali santri berhasil disetujui (Approved)' };
  }

  async rejectWaliUser(id: string, currentUser?: any) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        waliSantri: {
          include: { student: true }
        }
      }
    });
    if (!user) throw new NotFoundException('User tidak ditemukan');
    if (user.scope !== 'WALI') throw new BadRequestException('User bukan akun wali santri');

    if (currentUser && currentUser.scope === 'CABANG' && currentUser.cabangId) {
      const ownsStudent = user.waliSantri.some(ws => ws.student?.cabangId === currentUser.cabangId);
      if (!ownsStudent) {
        throw new ForbiddenException('Anda hanya dapat menolak akun wali santri dari cabang Anda');
      }
    }

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id },
        data: { isApproved: false, status: 'REJECTED' }
      }),
      this.prisma.waliSantri.updateMany({
        where: { userId: id },
        data: { status: 'REJECTED' }
      })
    ]);

    return { message: 'Pendaftaran akun wali santri telah ditolak (Rejected)' };
  }
}
