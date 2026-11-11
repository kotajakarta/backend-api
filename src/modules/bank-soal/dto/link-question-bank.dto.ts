import { IsNotEmpty, IsString } from 'class-validator';

export class LinkQuestionBankDto {
  @IsString()
  @IsNotEmpty()
  questionBankId!: string;
}
