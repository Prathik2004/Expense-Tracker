import { All, Controller, Logger, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isJsonContentType } from '@modelcontextprotocol/server';
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from 'express';
import { McpRateLimiter } from './mcp-rate-limiter';
import { McpServerService, buildAuthInfo } from './mcp-server.service';
import { McpTokenService } from './mcp-token.service';

const DEFAULT_ALLOWED_ORIGINS = ['https://claude.ai', 'https://claude.com'];
const MAX_BODY_BYTES = 1024 * 1024;

/**
 * Remote MCP endpoint (Streamable HTTP) at `/mcp`.
 *
 * Every request must carry `Authorization: Bearer expmcp_…`. Session JWTs from
 * the web app are not accepted here, and MCP tokens are not accepted by the
 * rest of the API, so the two credentials cannot be swapped.
 */
@Controller('mcp')
export class McpController {
  private readonly logger = new Logger(McpController.name);
  private readonly allowedOrigins: Set<string>;
  private readonly tokenLimiter: McpRateLimiter;
  private readonly failedAuthLimiter = new McpRateLimiter(30, 60_000);

  constructor(
    private readonly tokens: McpTokenService,
    private readonly mcpServer: McpServerService,
    config: ConfigService,
  ) {
    const configured = (config.get<string>('MCP_ALLOWED_ORIGINS') ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    const frontend = config.get<string>('FRONTEND_URL');
    this.allowedOrigins = new Set(
      [
        ...DEFAULT_ALLOWED_ORIGINS,
        ...configured,
        ...(frontend ? [frontend] : []),
      ].map((origin) => origin.replace(/\/+$/, '')),
    );
    const perMinute = Number(config.get<string>('MCP_RATE_LIMIT_PER_MINUTE'));
    this.tokenLimiter = new McpRateLimiter(
      Number.isFinite(perMinute) && perMinute > 0 ? perMinute : 60,
      60_000,
    );
  }

  @All()
  async handle(
    @Req() req: ExpressRequest,
    @Res() res: ExpressResponse,
  ): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const ip = req.ip ?? req.socket.remoteAddress;

    // 1. Origin: browsers always send it; server-to-server MCP clients do not.
    const origin = req.headers.origin;
    if (origin && !this.allowedOrigins.has(origin.replace(/\/+$/, ''))) {
      this.reject(res, 403, -32000, 'Origin not allowed.');
      return;
    }

    // 2. Bearer token. Query-string tokens are deliberately unsupported.
    const authorization = req.headers.authorization ?? '';
    const match = /^Bearer\s+(\S+)$/i.exec(authorization);
    const token = match ? await this.tokens.verify(match[1]) : null;
    if (!token) {
      const retryAfter = this.failedAuthLimiter.hit(ip ?? 'unknown');
      if (retryAfter) {
        res.setHeader('Retry-After', String(retryAfter));
        this.reject(
          res,
          429,
          -32000,
          'Too many failed authentication attempts.',
        );
        return;
      }
      res.setHeader(
        'WWW-Authenticate',
        match
          ? 'Bearer realm="expensify-mcp", error="invalid_token", error_description="The access token is invalid, expired, or revoked."'
          : 'Bearer realm="expensify-mcp"',
      );
      this.reject(
        res,
        401,
        -32001,
        'A valid Expensify MCP access token is required.',
      );
      return;
    }

    // 3. Per-token rate limit.
    const retryAfter = this.tokenLimiter.hit(token.tokenId);
    if (retryAfter) {
      res.setHeader('Retry-After', String(retryAfter));
      this.reject(res, 429, -32000, 'Rate limit exceeded. Please slow down.');
      return;
    }

    // 4. Request shape.
    if (req.method === 'POST') {
      if (!isJsonContentType(req.headers['content-type'] ?? null)) {
        this.reject(res, 415, -32000, 'Content-Type must be application/json.');
        return;
      }
      if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) {
        this.reject(res, 413, -32000, 'Request body is too large.');
        return;
      }
    }

    void this.tokens.recordUse(token.tokenId, ip);

    try {
      const webRequest = this.toWebRequest(req);
      const response = await this.mcpServer.fetch(
        webRequest,
        buildAuthInfo(token, ip),
        req.method === 'POST' ? req.body : undefined,
      );
      await this.sendWebResponse(response, res);
    } catch (error) {
      this.logger.error(
        'MCP request failed',
        error instanceof Error ? error.stack : String(error),
      );
      if (!res.headersSent) {
        this.reject(res, 500, -32603, 'Internal server error.');
      } else {
        res.end();
      }
    }
  }

  private toWebRequest(req: ExpressRequest): Request {
    const url = new URL(
      req.originalUrl,
      `${req.protocol}://${req.get('host') ?? 'localhost'}`,
    );
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      if (Array.isArray(value))
        value.forEach((item) => headers.append(key, item));
      else headers.set(key, value);
    }
    // The credential has already been verified; keep the secret out of the SDK layer.
    headers.delete('authorization');
    headers.delete('cookie');
    headers.delete('content-length');

    const hasBody = req.method === 'POST';
    return new Request(url, {
      method: req.method,
      headers,
      body: hasBody ? JSON.stringify(req.body ?? null) : undefined,
    });
  }

  private async sendWebResponse(
    response: Response,
    res: ExpressResponse,
  ): Promise<void> {
    res.status(response.status);
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'content-length') return;
      res.setHeader(key, value);
    });
    if (!response.body) {
      res.end();
      return;
    }

    res.flushHeaders();
    const reader = response.body.getReader();
    res.on('close', () => {
      void reader.cancel().catch(() => undefined);
    });
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.writableEnded) res.write(Buffer.from(value));
    }
    res.end();
  }

  private reject(
    res: ExpressResponse,
    status: number,
    code: number,
    message: string,
  ): void {
    res
      .status(status)
      .json({ jsonrpc: '2.0', error: { code, message }, id: null });
  }
}
