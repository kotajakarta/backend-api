import { IsArray, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class BulkDurationDto {
  @IsInt()
  @Min(1)
  @Max(600)
  timeLimit!: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  bankIds?: string[];

  @IsOptional()
  @IsString()
  academicYear?: string;
}
