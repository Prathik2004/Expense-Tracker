import { IsBoolean, IsOptional } from 'class-validator';

export class IndmoneyConnectDto {
  @IsOptional()
  @IsBoolean()
  forceReauthorization?: boolean;
}
