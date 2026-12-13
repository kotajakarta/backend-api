import { Injectable, Inject, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { resolveDivisiForScopeIds } from '../../common/utils/divisi.util.js';
import { FormTargetType, FormInputType } from '@prisma/client';

@Injectable()
export class EnterpriseAdminService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  // ==========================================
  // 1. ROLES & HIERARCHY
  // ==========================================
  async getRoles() {
    const roles = await this.prisma.role.findMany({
      include: {
        parent: { select: { id: true, code: true, name: true, level: true } },
        children: { select: { id: true, code: true, name: true, level: true } },
        _count: { select: { assignments: true, permissions: true } },
      },
      orderBy: [{ level: 'asc' }, { name: 'asc' }],
    });

    // Build hierarchical tree structure
    const roleMap = new Map<string, any>();
    roles.forEach((r) => roleMap.set(r.id, { ...r, childrenTree: [] }));

    const tree: any[] = [];
    roles.forEach((r) => {
      if (r.parentId && roleMap.has(r.parentId)) {
        roleMap.get(r.parentId).childrenTree.push(roleMap.get(r.id));
      } else {
        tree.push(roleMap.get(r.id));
      }
    });

    return {
      flat: roles,
      tree,
    };
  }

  async createRole(data: {
    code: string;
    name: string;
    description?: string;
    level: number;
    parentId?: string | null;
  }) {
    const code = data.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const existing = await this.prisma.role.findUnique({ where: { code } });
    if (existing) {
      throw new ConflictException(`Role dengan kode "${code}" sudah terdaftar.`);
    }

    if (data.parentId) {
      const parent = await this.prisma.role.findUnique({ where: { id: data.parentId } });
      if (!parent) throw new NotFoundException('Parent role tidak ditemukan.');
    }

    const role = await this.prisma.role.create({
      data: {
        code,
        name: data.name.trim(),
        description: data.description?.trim() || null,
        level: data.level,
        parentId: data.parentId || null,
        isSystem: false,
      },
    });

    // Auto-initialize default permissions for all modules (default false)
    const allModules = await this.prisma.systemModule.findMany();
    if (allModules.length > 0) {
      await this.prisma.rolePermission.createMany({
        data: allModules.map((m) => ({
          roleId: role.id,
          moduleId: m.id,
          canCreate: false,
          canRead: false,
          canUpdate: false,
          canDelete: false,
          canExport: false,
          canManageFiles: false,
        })),
        skipDuplicates: true,
      });
    }

    return role;
  }

  async updateRole(id: string, data: {
    name?: string;
    description?: string;
    level?: number;
    parentId?: string | null;
  }) {
    const role = await this.prisma.role.findUnique({ where: { id } });
    if (!role) throw new NotFoundException('Role tidak ditemukan.');

    // Prevent circular reference: parentId cannot be itself
    if (data.parentId === id) {
      throw new BadRequestException('Sebuah role tidak dapat menjadi induk bagi dirinya sendiri.');
    }

    if (data.parentId) {
      // Check if candidate parent is a descendant of this role
      let currentParentId: string | null = data.parentId;
      const visited = new Set<string>([id]);
      while (currentParentId) {
        if (visited.has(currentParentId)) {
          throw new BadRequestException('Terjadi siklus (circular reference) dalam hirarki role.');
        }
        visited.add(currentParentId);
        const p: { parentId: string | null } | null = await this.prisma.role.findUnique({
          where: { id: currentParentId },
          select: { parentId: true },
        });
        currentParentId = p ? p.parentId : null;
      }
    }

    return this.prisma.role.update({
      where: { id },
      data: {
        ...(data.name ? { name: data.name.trim() } : {}),
        ...(data.description !== undefined ? { description: data.description?.trim() || null } : {}),
        ...(data.level !== undefined ? { level: data.level } : {}),
        ...(data.parentId !== undefined ? { parentId: data.parentId || null } : {}),
      },
    });
  }

  async deleteRole(id: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: {
        _count: { select: { assignments: true, children: true } },
      },
    });

    if (!role) throw new NotFoundException('Role tidak ditemukan.');
    if (role.isSystem) {
      throw new BadRequestException('Role sistem bawaan tidak dapat dihapus.');
    }
    if (role._count.children > 0) {
      throw new BadRequestException('Role tidak dapat dihapus karena masih memiliki sub-role (anak). Ubah induknya terlebih dahulu.');
    }
    if (role._count.assignments > 0) {
      throw new BadRequestException(`Role tidak dapat dihapus karena masih terikat pada ${role._count.assignments} penugasan pengguna.`);
    }

    return this.prisma.role.delete({ where: { id } });
  }

  // ==========================================
  // 2. PROGRAM SCOPES
  // ==========================================
  async getScopes() {
    return this.prisma.programScope.findMany({
      include: {
        allowedCountries: {
          include: { country: true },
        },
        _count: { select: { assignments: true } },
      },
      orderBy: [{ isGlobal: 'desc' }, { code: 'asc' }],
    });
  }

  private normalizeGenderScope(
    genderScope: unknown,
    forceAll: boolean,
  ): 'ALL' | 'L' | 'P' {
    if (forceAll) return 'ALL';
    if (genderScope === undefined || genderScope === null || genderScope === '') {
      return 'ALL';
    }
    if (genderScope === 'ALL' || genderScope === 'L' || genderScope === 'P') {
      return genderScope;
    }
    throw new BadRequestException('Nilai genderScope tidak valid. Gunakan ALL, L, atau P.');
  }

  async createScope(data: {
    code: string;
    name: string;
    description?: string;
    isGlobal?: boolean;
    genderScope?: 'ALL' | 'L' | 'P';
    allowedCountryIds?: string[];
  }) {
    const code = data.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const existing = await this.prisma.programScope.findUnique({ where: { code } });
    if (existing) {
      throw new ConflictException(`Scope dengan kode "${code}" sudah ada.`);
    }

    const isGlobal = !!data.isGlobal || code === 'ALL';
    const genderScope = this.normalizeGenderScope(data.genderScope, isGlobal);

    const scope = await this.prisma.programScope.create({
      data: {
        code,
        name: data.name.trim(),
        description: data.description?.trim() || null,
        isGlobal,
        genderScope,
        isActive: true,
      },
    });

    if (data.allowedCountryIds && data.allowedCountryIds.length > 0) {
      await this.prisma.programScopeCountry.createMany({
        data: data.allowedCountryIds.map((cId) => ({
          scopeId: scope.id,
          countryId: cId,
        })),
      });
    }

    return this.prisma.programScope.findUnique({
      where: { id: scope.id },
      include: {
        allowedCountries: { include: { country: true } },
      },
    });
  }

  async updateScope(id: string, data: {
    name?: string;
    description?: string;
    isGlobal?: boolean;
    genderScope?: 'ALL' | 'L' | 'P';
    isActive?: boolean;
    allowedCountryIds?: string[];
  }) {
    const scope = await this.prisma.programScope.findUnique({ where: { id } });
    if (!scope) throw new NotFoundException('Scope tidak ditemukan.');

    if (scope.code === 'ALL' && data.isGlobal === false) {
      throw new BadRequestException('Scope "ALL" wajib berstatus Global.');
    }

    const nextIsGlobal = data.isGlobal !== undefined ? data.isGlobal : scope.isGlobal;
    const forceAll = scope.code === 'ALL' || nextIsGlobal;
    const nextGenderScope =
      data.genderScope !== undefined || forceAll
        ? this.normalizeGenderScope(data.genderScope, forceAll)
        : undefined;

    await this.prisma.programScope.update({
      where: { id },
      data: {
        ...(data.name ? { name: data.name.trim() } : {}),
        ...(data.description !== undefined ? { description: data.description?.trim() || null } : {}),
        ...(data.isGlobal !== undefined ? { isGlobal: data.isGlobal } : {}),
        ...(nextGenderScope !== undefined ? { genderScope: nextGenderScope } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
    });

    if (data.allowedCountryIds !== undefined) {
      await this.prisma.programScopeCountry.deleteMany({ where: { scopeId: id } });
      if (data.allowedCountryIds.length > 0) {
        await this.prisma.programScopeCountry.createMany({
          data: data.allowedCountryIds.map((cId) => ({
            scopeId: id,
            countryId: cId,
          })),
        });
      }
    }

    return this.prisma.programScope.findUnique({
      where: { id },
      include: {
        allowedCountries: { include: { country: true } },
      },
    });
  }

  async deleteScope(id: string) {
    const scope = await this.prisma.programScope.findUnique({
      where: { id },
      include: { _count: { select: { assignments: true } } },
    });

    if (!scope) throw new NotFoundException('Scope tidak ditemukan.');
    if (scope.code === 'ALL') {
      throw new BadRequestException('Scope utama "ALL" tidak dapat dihapus.');
    }
    if (scope._count.assignments > 0) {
      throw new BadRequestException(`Scope ini masih digunakan pada ${scope._count.assignments} penugasan pengguna.`);
    }

    return this.prisma.programScope.delete({ where: { id } });
  }

  // ==========================================
  // 3. SYSTEM MODULES & PERMISSIONS
  // ==========================================
  async getModules() {
    return this.prisma.systemModule.findMany({
      orderBy: [{ group: 'asc' }, { name: 'asc' }],
    });
  }

  async getRolePermissions(roleId: string) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new NotFoundException('Role tidak ditemukan.');

    const modules = await this.prisma.systemModule.findMany({
      orderBy: [{ group: 'asc' }, { name: 'asc' }],
    });

    const permissions = await this.prisma.rolePermission.findMany({
      where: { roleId },
    });

    const permMap = new Map<string, any>();
    permissions.forEach((p) => permMap.set(p.moduleId, p));

    const result = modules.map((m) => {
      const p = permMap.get(m.id);
      return {
        moduleId: m.id,
        moduleCode: m.code,
        moduleName: m.name,
        moduleGroup: m.group,
        canCreate: p?.canCreate ?? false,
        canRead: p?.canRead ?? false,
        canUpdate: p?.canUpdate ?? false,
        canDelete: p?.canDelete ?? false,
        canExport: p?.canExport ?? false,
        canManageFiles: p?.canManageFiles ?? false,
      };
    });

    return {
      role,
      permissions: result,
    };
  }

  async updateRolePermissions(
    roleId: string,
    permissions: Array<{
      moduleId: string;
      canCreate: boolean;
      canRead: boolean;
      canUpdate: boolean;
      canDelete: boolean;
      canExport: boolean;
      canManageFiles: boolean;
    }>,
  ) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new NotFoundException('Role tidak ditemukan.');

    await this.prisma.$transaction(async (tx) => {
      for (const item of permissions) {
        await tx.rolePermission.upsert({
          where: { roleId_moduleId: { roleId, moduleId: item.moduleId } },
          update: {
            canCreate: item.canCreate,
            canRead: item.canRead,
            canUpdate: item.canUpdate,
            canDelete: item.canDelete,
            canExport: item.canExport,
            canManageFiles: item.canManageFiles,
          },
          create: {
            roleId,
            moduleId: item.moduleId,
            canCreate: item.canCreate,
            canRead: item.canRead,
            canUpdate: item.canUpdate,
            canDelete: item.canDelete,
            canExport: item.canExport,
            canManageFiles: item.canManageFiles,
          },
        });
      }
    });

    return { message: 'Hak akses berhasil diperbarui', count: permissions.length };
  }

  async getScopePermissions(scopeId: string) {
    const scope = await this.prisma.programScope.findUnique({ where: { id: scopeId } });
    if (!scope) throw new NotFoundException('Program Scope tidak ditemukan.');

    const modules = await this.prisma.systemModule.findMany({
      where: {
        code: {
          notIn: ['SANTRI', 'AKADEMIK', 'ABSENSI', 'KEUANGAN', 'SARPRAS', 'PENGATURAN'],
        },
      },
      orderBy: [{ group: 'asc' }, { name: 'asc' }],
    });

    const permissions = await this.prisma.programScopePermission.findMany({
      where: { scopeId },
    });

    const permMap = new Map<string, any>();
    permissions.forEach((p) => permMap.set(p.moduleId, p));

    const result = modules.map((m) => {
      const p = permMap.get(m.id);
      return {
        moduleId: m.id,
        moduleCode: m.code,
        moduleName: m.name,
        moduleGroup: m.group,
        canCreate: p?.canCreate ?? false,
        canRead: p?.canRead ?? false,
        canUpdate: p?.canUpdate ?? false,
        canDelete: p?.canDelete ?? false,
        canExport: p?.canExport ?? false,
        canManageFiles: p?.canManageFiles ?? false,
      };
    });

    return {
      scope,
      permissions: result,
    };
  }

  async updateScopePermissions(
    scopeId: string,
    permissions: Array<{
      moduleId: string;
      canCreate: boolean;
      canRead: boolean;
      canUpdate: boolean;
      canDelete: boolean;
      canExport: boolean;
      canManageFiles: boolean;
    }>,
  ) {
    const scope = await this.prisma.programScope.findUnique({ where: { id: scopeId } });
    if (!scope) throw new NotFoundException('Program Scope tidak ditemukan.');

    await this.prisma.$transaction(async (tx) => {
      for (const item of permissions) {
        await tx.programScopePermission.upsert({
          where: { scopeId_moduleId: { scopeId, moduleId: item.moduleId } },
          update: {
            canCreate: item.canCreate,
            canRead: item.canRead,
            canUpdate: item.canUpdate,
            canDelete: item.canDelete,
            canExport: item.canExport,
            canManageFiles: item.canManageFiles,
          },
          create: {
            scopeId,
            moduleId: item.moduleId,
            canCreate: item.canCreate,
            canRead: item.canRead,
            canUpdate: item.canUpdate,
            canDelete: item.canDelete,
            canExport: item.canExport,
            canManageFiles: item.canManageFiles,
          },
        });
      }
    });

    return { message: 'Hak akses program scope berhasil diperbarui', count: permissions.length };
  }

  // ==========================================
  // 4. USER ASSIGNMENTS
  // ==========================================
  async getUserAssignments(userId: string) {
    return this.prisma.userAssignment.findMany({
      where: { userId },
      include: {
        role: true,
        wilayah: true,
        cabang: true,
        scopes: {
          include: { programScope: true },
        },
      },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async createUserAssignment(userId: string, data: {
    roleId: string;
    wilayahId?: string | null;
    cabangId?: string | null;
    programScopeIds: string[];
    isDefault?: boolean;
  }) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User tidak ditemukan.');

    const role = await this.prisma.role.findUnique({ where: { id: data.roleId } });
    if (!role) throw new NotFoundException('Role tidak ditemukan.');

    // Adjust wilayah/cabang according to role level
    let wilayahId = data.wilayahId || null;
    let cabangId = data.cabangId || null;

    if (role.level === 0 || role.level === 1) {
      // Superadmin and Pusat level don't bind to wilayah or cabang
      wilayahId = null;
      cabangId = null;
    } else if (role.level === 2) {
      // Wilayah level doesn't bind to specific cabang
      cabangId = null;
    } else if (role.level >= 3 && cabangId && !wilayahId) {
      // Auto-resolve wilayah from cabang
      const c = await this.prisma.cabang.findUnique({ where: { id: cabangId } });
      if (c?.wilayahId) wilayahId = c.wilayahId;
    }

    // Validate scope-country affinity
    await this.validateScopeCountryAffinity(data.programScopeIds, cabangId);

    return this.prisma.$transaction(async (tx) => {
      // Check for duplicate assignment
      const existing = await tx.userAssignment.findFirst({
        where: {
          userId,
          roleId: data.roleId,
          wilayahId,
          cabangId,
        },
      });

      if (existing) {
        throw new ConflictException('Penugasan dengan kombinasi Role dan Teritorial ini sudah ada untuk user tersebut.');
      }

      const totalAssignments = await tx.userAssignment.count({ where: { userId } });
      const shouldBeDefault = data.isDefault || totalAssignments === 0;

      if (shouldBeDefault) {
        await tx.userAssignment.updateMany({
          where: { userId },
          data: { isDefault: false },
        });
      }

      const assignment = await tx.userAssignment.create({
        data: {
          userId,
          roleId: data.roleId,
          wilayahId,
          cabangId,
          isDefault: shouldBeDefault,
        },
      });

      // Link program scopes
      if (data.programScopeIds && data.programScopeIds.length > 0) {
        await tx.assignmentProgramScope.createMany({
          data: data.programScopeIds.map((psId) => ({
            assignmentId: assignment.id,
            programScopeId: psId,
          })),
        });
      }

      // Sinkronkan kolom legacy pada tabel users jika assignment ini menjadi default
      if (shouldBeDefault) {
        const legacyScope =
          role.code === 'WALI'
            ? 'WALI'
            : role.code === 'AUDITOR'
              ? 'AUDITOR'
              : role.code === 'WALI_KELAS'
                ? 'WALI_KELAS'
                : role.code === 'GURU'
                  ? 'GURU'
                  : role.level <= 1
                    ? 'GLOBAL'
                    : role.level === 2
                      ? 'WILAYAH'
                      : 'CABANG';
        const derivedDivisi =
          legacyScope === 'WALI' ? 'ALL' : await resolveDivisiForScopeIds(tx, data.programScopeIds ?? []);
        await tx.user.update({
          where: { id: userId },
          data: {
            scope: legacyScope,
            wilayahId,
            cabangId,
            // Divisi diturunkan dari program scope; tanpa informasi divisi nilai lama dipertahankan.
            ...(derivedDivisi ? { divisi: derivedDivisi } : {}),
          },
        });
      }

      return assignment;
    });
  }

  async updateUserAssignment(assignmentId: string, data: {
    roleId?: string;
    wilayahId?: string | null;
    cabangId?: string | null;
    programScopeIds?: string[];
    isDefault?: boolean;
  }) {
    const assignment = await this.prisma.userAssignment.findUnique({
      where: { id: assignmentId },
    });
    if (!assignment) throw new NotFoundException('Penugasan tidak ditemukan.');

    return this.prisma.$transaction(async (tx) => {
      if (data.isDefault) {
        await tx.userAssignment.updateMany({
          where: { userId: assignment.userId },
          data: { isDefault: false },
        });
      }

      const updated = await tx.userAssignment.update({
        where: { id: assignmentId },
        data: {
          ...(data.roleId ? { roleId: data.roleId } : {}),
          ...(data.wilayahId !== undefined ? { wilayahId: data.wilayahId || null } : {}),
          ...(data.cabangId !== undefined ? { cabangId: data.cabangId || null } : {}),
          ...(data.isDefault !== undefined ? { isDefault: data.isDefault } : {}),
        },
      });

      if (data.programScopeIds !== undefined) {
        await tx.assignmentProgramScope.deleteMany({
          where: { assignmentId },
        });
        if (data.programScopeIds.length > 0) {
          await tx.assignmentProgramScope.createMany({
            data: data.programScopeIds.map((psId) => ({
              assignmentId,
              programScopeId: psId,
            })),
          });
        }
      }

      // Sinkronkan kolom legacy pada tabel users jika assignment ini adalah default
      if (updated.isDefault) {
        const role = await tx.role.findUnique({ where: { id: updated.roleId } });
        if (role) {
          const legacyScope =
            role.code === 'WALI'
              ? 'WALI'
              : role.code === 'AUDITOR'
                ? 'AUDITOR'
                : role.code === 'WALI_KELAS'
                  ? 'WALI_KELAS'
                  : role.code === 'GURU'
                    ? 'GURU'
                    : role.level <= 1
                      ? 'GLOBAL'
                      : role.level === 2
                        ? 'WILAYAH'
                        : 'CABANG';
          const scopeIds =
            data.programScopeIds ??
            (
              await tx.assignmentProgramScope.findMany({
                where: { assignmentId },
                select: { programScopeId: true },
              })
            ).map((link) => link.programScopeId);
          const derivedDivisi =
            legacyScope === 'WALI' ? 'ALL' : await resolveDivisiForScopeIds(tx, scopeIds);
          await tx.user.update({
            where: { id: assignment.userId },
            data: {
              scope: legacyScope,
              wilayahId: role.level <= 1 ? null : updated.wilayahId,
              cabangId: role.level <= 2 ? null : updated.cabangId,
              // Divisi diturunkan dari program scope; tanpa informasi divisi nilai lama dipertahankan.
              ...(derivedDivisi ? { divisi: derivedDivisi } : {}),
            },
          });
        }
      }

      return updated;
    });
  }

  async deleteUserAssignment(assignmentId: string) {
    const assignment = await this.prisma.userAssignment.findUnique({
      where: { id: assignmentId },
    });
    if (!assignment) throw new NotFoundException('Penugasan tidak ditemukan.');

    const total = await this.prisma.userAssignment.count({
      where: { userId: assignment.userId },
    });

    if (total <= 1) {
      throw new BadRequestException('User harus memiliki setidaknya satu penugasan aktif.');
    }

    await this.prisma.userAssignment.delete({ where: { id: assignmentId } });

    // If deleted was default, make another one default
    if (assignment.isDefault) {
      const remaining = await this.prisma.userAssignment.findFirst({
        where: { userId: assignment.userId },
        orderBy: { createdAt: 'desc' },
      });
      if (remaining) {
        await this.prisma.userAssignment.update({
          where: { id: remaining.id },
          data: { isDefault: true },
        });
      }
    }

    return { message: 'Penugasan berhasil dihapus' };
  }

  // ==========================================
  // 6. SCOPE-COUNTRY AFFINITY & VALIDATION
  // ==========================================
  async validateScopeCountryAffinity(programScopeIds?: string[], cabangId?: string | null) {
    if (!programScopeIds || programScopeIds.length === 0) return;
    if (!cabangId) return;

    const cabang = await this.prisma.cabang.findUnique({
      where: { id: cabangId },
      include: { country: true },
    });
    if (!cabang || !cabang.countryId) return;

    const restrictedScopes = await this.prisma.programScope.findMany({
      where: {
        id: { in: programScopeIds },
        allowedCountries: { some: {} },
      },
      include: {
        allowedCountries: {
          include: { country: true },
        },
      },
    });

    for (const scope of restrictedScopes) {
      const isAllowed = scope.allowedCountries.some((ac) => ac.countryId === cabang.countryId);
      if (!isAllowed) {
        const allowedNames = scope.allowedCountries.map((ac) => ac.country.name).join(', ');
        throw new BadRequestException(
          `Scope "${scope.name}" hanya diizinkan untuk cabang di negara: ${allowedNames}. Cabang "${cabang.name}" berlokasi di ${cabang.country?.name || 'negara lain'}.`,
        );
      }
    }
  }

  // ==========================================
  // 7. COUNTRIES (MASTER NEGARA)
  // ==========================================
  async getCountries() {
    return this.prisma.country.findMany({
      include: {
        _count: { select: { cabangs: true, fieldConfigs: true } },
      },
      orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
    });
  }

  async getCountryDetail(idOrCode: string) {
    const country = await this.prisma.country.findFirst({
      where: {
        OR: [
          { id: idOrCode },
          { code: idOrCode.trim().toUpperCase() },
        ],
      },
      include: {
        cabangs: {
          select: {
            id: true,
            name: true,
            kode: true,
            isActive: true,
            wilayahId: true,
            wilayah: {
              select: {
                id: true,
                name: true,
              },
            },
            _count: {
              select: {
                students: true,
                staff: true,
              },
            },
          },
          orderBy: { name: 'asc' },
        },
        scopeAffinity: {
          include: {
            scope: true,
          },
        },
        fieldConfigs: {
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
        },
        _count: { select: { cabangs: true, fieldConfigs: true } },
      },
    });

    if (!country) {
      throw new NotFoundException(`Negara dengan kode atau ID '${idOrCode}' tidak ditemukan.`);
    }

    return country;
  }

  async upsertCountry(data: {
    code: string;
    name: string;
    phoneCode?: string;
    currency?: string;
    currencySymbol?: string;
    timezone?: string;
    isActive?: boolean;
  }) {
    const code = data.code.trim().toUpperCase();
    return this.prisma.country.upsert({
      where: { code },
      update: {
        name: data.name.trim(),
        ...(data.phoneCode !== undefined ? { phoneCode: data.phoneCode || null } : {}),
        ...(data.currency !== undefined ? { currency: data.currency || null } : {}),
        ...(data.currencySymbol !== undefined ? { currencySymbol: data.currencySymbol || null } : {}),
        ...(data.timezone !== undefined ? { timezone: data.timezone || null } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
      create: {
        code,
        name: data.name.trim(),
        phoneCode: data.phoneCode || null,
        currency: data.currency || null,
        currencySymbol: data.currencySymbol || null,
        timezone: data.timezone || null,
        isActive: data.isActive !== undefined ? data.isActive : true,
      },
    });
  }

  // ==========================================
  // 8. DYNAMIC COUNTRY FIELD CONFIGS
  // ==========================================
  async getCountryFormFields(countryCode: string, targetType?: FormTargetType) {
    const country = await this.prisma.country.findUnique({
      where: { code: countryCode.toUpperCase() },
    });
    if (!country) throw new NotFoundException(`Negara dengan kode "${countryCode}" tidak ditemukan.`);

    return this.prisma.countryFieldConfig.findMany({
      where: {
        countryId: country.id,
        ...(targetType ? { targetType } : {}),
        isActive: true,
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async createCountryFormField(countryCode: string, data: {
    targetType: FormTargetType;
    fieldKey: string;
    label: string;
    description?: string;
    inputType?: FormInputType;
    options?: string[];
    placeholder?: string;
    isRequired?: boolean;
    validationRule?: any;
    sortOrder?: number;
  }) {
    const country = await this.prisma.country.findUnique({
      where: { code: countryCode.toUpperCase() },
    });
    if (!country) throw new NotFoundException(`Negara dengan kode "${countryCode}" tidak ditemukan.`);

    const fieldKey = data.fieldKey.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');

    const existing = await this.prisma.countryFieldConfig.findUnique({
      where: {
        countryId_targetType_fieldKey: {
          countryId: country.id,
          targetType: data.targetType,
          fieldKey,
        },
      },
    });
    if (existing) {
      throw new ConflictException(`Field "${fieldKey}" sudah terdaftar untuk negara ${country.name} (${data.targetType}).`);
    }

    return this.prisma.countryFieldConfig.create({
      data: {
        countryId: country.id,
        targetType: data.targetType,
        fieldKey,
        label: data.label.trim(),
        description: data.description?.trim() || null,
        inputType: data.inputType || FormInputType.TEXT,
        options: data.options || [],
        placeholder: data.placeholder?.trim() || null,
        isRequired: !!data.isRequired,
        validationRule: data.validationRule || null,
        sortOrder: data.sortOrder || 0,
        isActive: true,
      },
    });
  }

  async updateCountryFormField(id: string, data: {
    label?: string;
    description?: string;
    inputType?: FormInputType;
    options?: string[];
    placeholder?: string;
    isRequired?: boolean;
    validationRule?: any;
    sortOrder?: number;
    isActive?: boolean;
  }) {
    const field = await this.prisma.countryFieldConfig.findUnique({ where: { id } });
    if (!field) throw new NotFoundException('Field konfigurasi tidak ditemukan.');

    return this.prisma.countryFieldConfig.update({
      where: { id },
      data: {
        ...(data.label ? { label: data.label.trim() } : {}),
        ...(data.description !== undefined ? { description: data.description?.trim() || null } : {}),
        ...(data.inputType ? { inputType: data.inputType } : {}),
        ...(data.options !== undefined ? { options: data.options } : {}),
        ...(data.placeholder !== undefined ? { placeholder: data.placeholder?.trim() || null } : {}),
        ...(data.isRequired !== undefined ? { isRequired: data.isRequired } : {}),
        ...(data.validationRule !== undefined ? { validationRule: data.validationRule } : {}),
        ...(data.sortOrder !== undefined ? { sortOrder: data.sortOrder } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
    });
  }

  async deleteCountryFormField(id: string) {
    const field = await this.prisma.countryFieldConfig.findUnique({ where: { id } });
    if (!field) throw new NotFoundException('Field konfigurasi tidak ditemukan.');

    return this.prisma.countryFieldConfig.delete({ where: { id } });
  }
}
