import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { McpTokensController } from './mcp-tokens.controller';
import { McpTokenService } from './mcp-token.service';

function controllerWith(env: Record<string, string | undefined>) {
  const config = { get: (key: string) => env[key] } as unknown as ConfigService;
  return new McpTokensController({} as McpTokenService, config);
}

function request(host: string, protocol = 'http') {
  return {
    protocol,
    get: (name: string) => (name.toLowerCase() === 'host' ? host : undefined),
    user: { userId: 'user' },
  } as unknown as Request & { user: { userId: string } };
}

describe('McpTokensController server URL', () => {
  it('uses MCP_PUBLIC_URL when configured, even for local requests', () => {
    const controller = controllerWith({
      MCP_PUBLIC_URL: 'https://expense-tracker.pntr.dev/mcp/',
    });
    expect(controller.getConfig(request('localhost:3001')).serverUrl).toBe(
      'https://expense-tracker.pntr.dev/mcp',
    );
  });

  it('derives an HTTPS URL from a public host when not configured', () => {
    const controller = controllerWith({});
    expect(
      controller.getConfig(request('expense-tracker.pntr.dev', 'http'))
        .serverUrl,
    ).toBe('https://expense-tracker.pntr.dev/mcp');
  });

  it('keeps plain HTTP for localhost when not configured', () => {
    const controller = controllerWith({});
    expect(controller.getConfig(request('localhost:3001')).serverUrl).toBe(
      'http://localhost:3001/mcp',
    );
  });
});
