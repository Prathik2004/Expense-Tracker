import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { McpController } from './mcp.controller';
import { McpReadService } from './mcp-read.service';
import { McpServerService } from './mcp-server.service';
import { McpTokenService, VerifiedMcpToken } from './mcp-token.service';
import { McpScope } from './mcp-scopes';

const VALID_TOKEN = `expmcp_${'a'.repeat(43)}`;
const FULL_TOKEN = `expmcp_${'b'.repeat(43)}`;
const USER_ID = '64b7f0c2a1b2c3d4e5f60718';

function verifiedToken(scopes: McpScope[]): VerifiedMcpToken {
  return {
    tokenId: '64b7f0c2a1b2c3d4e5f60799',
    userId: USER_ID,
    name: 'Claude test',
    tokenPrefix: 'expmcp_aaaaaa',
    scopes,
    expiresAt: new Date(Date.now() + 86_400_000),
  };
}

describe('McpController (HTTP + MCP protocol)', () => {
  let app: INestApplication;
  let baseUrl: string;
  const tokens = {
    verify: jest.fn(async (value: string) => {
      if (value === VALID_TOKEN) return verifiedToken(['transactions:read']);
      if (value === FULL_TOKEN) {
        return verifiedToken([
          'transactions:read',
          'profile:read',
          'lending:read',
        ]);
      }
      return null;
    }),
    recordUse: jest.fn().mockResolvedValue(undefined),
    audit: jest.fn().mockResolvedValue(undefined),
  };
  const read = {
    listTransactions: jest.fn().mockResolvedValue({
      transactions: [
        { id: 't1', amount: 250, category: 'Food', type: 'expense' },
      ],
      page: 1,
      totalPages: 1,
      totalItems: 1,
    }),
    getProfile: jest
      .fn()
      .mockResolvedValue({ name: 'Test User', email: 'test@example.com' }),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [McpController],
      providers: [
        McpServerService,
        { provide: McpTokenService, useValue: tokens },
        { provide: McpReadService, useValue: read },
        { provide: ConfigService, useValue: { get: () => undefined } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
    baseUrl = `${await app.getUrl()}/mcp`.replace('[::1]', '127.0.0.1');
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    tokens.audit.mockClear();
    read.listTransactions.mockClear();
    read.getProfile.mockClear();
  });

  async function connect(token: string): Promise<Client> {
    const client = new Client({ name: 'jest', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(baseUrl), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    return client;
  }

  it('rejects requests without a token', async () => {
    const response = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('Bearer');
    expect(tokens.verify).not.toHaveBeenCalledWith(undefined);
  });

  it('rejects unknown, revoked, or expired tokens', async () => {
    const response = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer expmcp_${'z'.repeat(43)}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('invalid_token');
  });

  it('rejects browser requests from origins that are not allowed', async () => {
    const response = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${VALID_TOKEN}`,
        Origin: 'https://evil.example',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(response.status).toBe(403);
  });

  it('lists only the tools the token is scoped for, all marked read-only', async () => {
    const client = await connect(VALID_TOKEN);
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name).sort();
    expect(names).toEqual(
      [
        'get_access_info',
        'get_annual_summary',
        'get_monthly_summary',
        'get_transaction',
        'list_transactions',
      ].sort(),
    );
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.annotations?.destructiveHint).toBe(false);
    }
    await client.close();
  });

  it('exposes more tools when more scopes are granted', async () => {
    const client = await connect(FULL_TOKEN);
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'get_profile',
        'list_lending_records',
        'get_lending_summary',
      ]),
    );
    expect(names).not.toContain('get_portfolio');
    await client.close();
  });

  it('calls a granted tool for the token owner with validated defaults', async () => {
    const client = await connect(VALID_TOKEN);
    const result = await client.callTool({
      name: 'list_transactions',
      arguments: { type: 'expense', search: 'zomato' },
    });
    expect(result.isError).toBeFalsy();
    expect(read.listTransactions).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({
        page: 1,
        limit: 25,
        type: 'expense',
        search: 'zomato',
        sort: 'date',
        order: 'desc',
      }),
    );
    const content = result.content as Array<{ type: string; text: string }>;
    expect(JSON.parse(content[0].text).transactions[0].amount).toBe(250);
    expect(tokens.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        tool: 'list_transactions',
        outcome: 'success',
      }),
    );
    await client.close();
  });

  it('refuses tools outside the granted scopes', async () => {
    const client = await connect(VALID_TOKEN);
    const outcome = await client
      .callTool({ name: 'get_profile', arguments: {} })
      .then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      );
    if ('result' in outcome) expect(outcome.result.isError).toBe(true);
    else expect(outcome.error).toBeDefined();
    expect(read.getProfile).not.toHaveBeenCalled();
    await client.close();
  });

  it('rejects invalid tool arguments before reading any data', async () => {
    const client = await connect(VALID_TOKEN);
    const outcome = await client
      .callTool({ name: 'list_transactions', arguments: { limit: 5000 } })
      .then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      );
    if ('result' in outcome) expect(outcome.result.isError).toBe(true);
    else expect(outcome.error).toBeDefined();
    expect(read.listTransactions).not.toHaveBeenCalled();
    await client.close();
  });

  it('describes the connection through get_access_info', async () => {
    const client = await connect(VALID_TOKEN);
    const result = await client.callTool({
      name: 'get_access_info',
      arguments: {},
    });
    const info = JSON.parse(
      (result.content as Array<{ text: string }>)[0].text,
    );
    expect(info.access).toBe('read-only');
    expect(
      info.grantedPermissions.map((p: { scope: string }) => p.scope),
    ).toEqual(['transactions:read']);
    expect(info.notGranted).toContain('portfolio:read');
    await client.close();
  });
});
