import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ALL_MCP_SCOPES, MCP_TOKEN_EXPIRY_DAYS } from '../mcp-scopes';

export class CreateMcpTokenDto {
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ALL_MCP_SCOPES.length)
  @IsIn(ALL_MCP_SCOPES, { each: true })
  scopes: string[];

  @IsOptional()
  @IsInt()
  @IsIn(MCP_TOKEN_EXPIRY_DAYS as unknown as number[])
  expiresInDays?: number;
}

export class UpdateMcpTokenDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ALL_MCP_SCOPES.length)
  @IsIn(ALL_MCP_SCOPES, { each: true })
  scopes?: string[];
}
