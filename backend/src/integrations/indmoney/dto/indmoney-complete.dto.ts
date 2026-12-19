import { IsString, MaxLength, MinLength } from 'class-validator';

export class IndmoneyCompleteDto {
  /** The full callback address INDmoney redirected the browser to. */
  @IsString()
  @MinLength(1)
  @MaxLength(8192)
  callbackUrl: string;
}
