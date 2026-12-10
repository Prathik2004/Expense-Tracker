import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import {
  AuthInfo,
  McpHttpHandler,
  McpRequestContext,
  McpServer,
  createMcpHandler,
} from '@modelcontextprotocol/server';
import { McpReadService } from './mcp-read.service';
import { McpTokenService, VerifiedMcpToken } from './mcp-token.service';
import { registerReadOnlyTools } from './mcp-tools';

export const MCP_SERVER_NAME = 'expensify';
export const MCP_SERVER_VERSION = '1.0.0';

const INSTRUCTIONS = [
  'Expensify is a personal finance tracker. This connection is strictly read-only:',
  'you can look up data but cannot create, change, or delete anything.',
  'All amounts are in Indian rupees (INR) unless a field name says USD.',
  'Dates are ISO 8601. Only tools for the permissions the user granted are available;',
  'call get_access_info to see them. Use pagination and date filters for large histories.',
].join(' ');

interface McpAuthExtra {
  token: VerifiedMcpToken;
  ip?: string;
}

export function buildAuthInfo(token: VerifiedMcpToken, ip?: string): AuthInfo {
  const extra: McpAuthExtra = { token, ip };
  return {
    // The raw secret never travels past the controller; the prefix identifies the token in logs.
    token: token.tokenPrefix,
    clientId: token.tokenId,
    scopes: token.scopes,
    expiresAt: Math.floor(token.expiresAt.getTime() / 1000),
    extra: extra as unknown as Record<string, unknown>,
  };
}

/**
 * Owns the MCP HTTP handler. A fresh McpServer is built for every request
 * from the verified token, so each caller only ever sees the tools its
 * scopes allow and every tool is bound to that token's user.
 */
@Injectable()
export class McpServerService implements OnModuleDestroy {
  private readonly logger = new Logger(McpServerService.name);
  private readonly handler: McpHttpHandler;

  constructor(
    private readonly read: McpReadService,
    private readonly tokens: McpTokenService,
  ) {
    this.handler = createMcpHandler((ctx) => this.buildServer(ctx), {
      legacy: 'stateless',
      onerror: (error) =>
        this.logger.warn(`MCP request error: ${error.message}`),
    });
  }

  fetch(
    request: Request,
    authInfo: AuthInfo,
    parsedBody?: unknown,
  ): Promise<Response> {
    return this.handler.fetch(request, { authInfo, parsedBody });
  }

  async onModuleDestroy(): Promise<void> {
    await this.handler.close();
  }

  private buildServer(ctx: McpRequestContext): McpServer {
    const server = new McpServer(
      { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
      { instructions: INSTRUCTIONS },
    );
    const extra = ctx.authInfo?.extra as McpAuthExtra | undefined;
    if (!extra?.token) {
      // Unreachable through the controller, which rejects unauthenticated requests.
      return server;
    }
    registerReadOnlyTools(
      server,
      {
        token: extra.token,
        read: this.read,
        tokens: this.tokens,
        ip: extra.ip,
      },
      this.logger,
    );
    return server;
  }
}
