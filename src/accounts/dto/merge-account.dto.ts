import { IsNotEmpty, IsUUID } from 'class-validator';

export class MergeAccountDto {
  // jis account ko merge (band) karna hai
  @IsUUID()
  @IsNotEmpty()
  source!: string;

  // jis account mein merge karna hai (balance yahan jayega)
  @IsUUID()
  @IsNotEmpty()
  target!: string;
}
