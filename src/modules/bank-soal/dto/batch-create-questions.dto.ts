import { IsArray, IsNotEmpty, IsOptional, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { CreateQuestionItemDto } from './create-question-item.dto.js';

export class BatchQuestionGroupDto {
  @IsString()
  @IsNotEmpty({ message: 'tempKey grup wajib diisi' })
  tempKey!: string;

  @IsOptional()
  @IsString()
  title?: string;

  @IsString()
  @IsNotEmpty({ message: 'Isi paragraf/wacana wajib diisi' })
  stimulusHtml!: string;
}

export class BatchCreateQuestionsDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BatchQuestionGroupDto)
  groups?: BatchQuestionGroupDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateQuestionItemDto)
  questions!: CreateQuestionItemDto[];
}
