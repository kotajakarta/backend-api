import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateQuestionGroupDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsNotEmpty({ message: 'Isi paragraf/wacana wajib diisi' })
  @IsString()
  stimulusHtml!: string;
}

export class UpdateQuestionGroupDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  stimulusHtml?: string;
}
