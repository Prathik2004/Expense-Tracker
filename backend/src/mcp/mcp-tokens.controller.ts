import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CreateMcpTokenDto, UpdateMcpTokenDto } from './dto/mcp-token.dto';
import {
  MCP_DEFAULT_EXPIRY_DAYS,
  MCP_MAX_ACTIVE_TOKENS_PER_USER,
  MCP_SCOPES,
  MCP_TOKEN_EXPIRY_DAYS,
  McpScope,
} from './mcp-scopes';
import { McpTokenService } from './mcp-token.service';
import { toolsForScopes } from './mcp-tools';

interface AuthenticatedRequest extends Request {
  user: { userId: string };
}

/**
 * Token management for the signed-in web user. Requires the normal session
 * JWT; MCP tokens themselves can never manage tokens.
 */
@Controller('mcp-tokens')
@UseGuards(JwtAuthGuard)
export class McpTokensController {
  constructor(
    private readonly tokens: McpTokenService,
    private readonly config: ConfigService,
  ) {}

  @Get('config')
  getConfig(@Req() req: AuthenticatedRequest) {
    return {
      serverUrl: this.resolveServerUrl(req),
      scopes: (Object.keys(MCP_SCOPES) as McpScope[]).map((scope) => ({
        scope,
        ...MCP_SCOPES[scope],
        tools: toolsForScopes([scope]).filter(
          (tool) => tool !== 'get_access_info',
        ),
      })),
      expiryDays: MCP_TOKEN_EXPIRY_DAYS,
      defaultExpiryDays: MCP_DEFAULT_EXPIRY_DAYS,
      maxActiveTokens: MCP_MAX_ACTIVE_TOKENS_PER_USER,
    };
  }

  /**
   * The public MCP URL shown to users. `MCP_PUBLIC_URL` wins; otherwise it is
   * derived from the host the web app called, forced to HTTPS for any
   * non-local host (MCP clients such as Claude require HTTPS).
   */
  private resolveServerUrl(req: Request): string {
    const configured = this.config.get<string>('MCP_PUBLIC_URL')?.trim();
    if (configured) return configured.replace(/\/+$/, '');

    const host = req.get('host') ?? 'localhost';
    const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
    return `${isLocal ? req.protocol : 'https'}://${host}/mcp`;
  }

  @Get()
  list(@Req() req: AuthenticatedRequest) {
    return this.tokens.list(req.user.userId);
  }

  @Post()
  @UseGuards(ThrottlerGuard)
  create(@Req() req: AuthenticatedRequest, @Body() dto: CreateMcpTokenDto) {
    return this.tokens.create(req.user.userId, dto);
  }

  @Patch(':id')
  update(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateMcpTokenDto,
  ) {
    return this.tokens.update(req.user.userId, id, dto);
  }

  @Delete(':id')
  revoke(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.tokens.revoke(req.user.userId, id);
  }

  @Get(':id/activity')
  activity(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Query('limit') limit?: string,
  ) {
    return this.tokens.activity(
      req.user.userId,
      id,
      limit ? Number(limit) || 50 : 50,
    );
  }
}
