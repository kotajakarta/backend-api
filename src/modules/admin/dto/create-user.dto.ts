import { IsString, IsNotEmpty, IsEnum, IsOptional, MinLength, IsArray } from 'class-validator';
import { UserScope, UserDivisi } from '@prisma/client';

export class CreateUserDto {
  @IsString()
  @IsNotEmpty()
  username!: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(6, { message: 'Password must be at least 6 characters long' })
  password!: string;

  @IsEnum(UserScope)
  @IsOptional()
  scope?: UserScope;

  @IsEnum(UserDivisi)
  @IsOptional()
  divisi?: UserDivisi;

  @IsString()
  @IsOptional()
  operatorName?: string;

  @IsString()
  @IsOptional()
  wilayahId?: string;

  @IsString()
  @IsOptional()
  cabangId?: string;

  @IsString()
  @IsOptional()
  staffId?: string;

  @IsArray()
  @IsOptional()
  @IsString({ each: true })
  studentIds?: string[];

  @IsString()
  @IsOptional()
  hubungan?: string;

  @IsString()
  @IsOptional()
  roleId?: string;

  @IsArray()
  @IsOptional()
  @IsString({ each: true })
  programScopeIds?: string[];
}
