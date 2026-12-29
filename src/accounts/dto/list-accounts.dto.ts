import { Type } from 'class-transformer';
import { IsDate } from 'class-validator';

// "is mahine" ki hadein client bhejta hai, kyunke mahina user ke timezone se shuru hota hai
export class ListAccountsDto {
  @Type(() => Date)
  @IsDate()
  from!: Date;

  // is waqt se pehle tak (yeh khud shamil nahi)
  @Type(() => Date)
  @IsDate()
  to!: Date;
}
