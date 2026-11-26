import { SetMetadata } from '@nestjs/common';

export type PermissionAction = 'create' | 'read' | 'update' | 'delete' | 'export' | 'manageFiles';

export const RequireDivisi = (divisi: string) => SetMetadata('requireDivisi', divisi);
export const RequireScope = (scope: string) => SetMetadata('requireScope', scope);
export const RequirePermission = (module: string | string[], action: PermissionAction) => SetMetadata('requirePermission', { module, action });
export const AllowCookieAuth = () => SetMetadata('allowCookieAuth', true);
