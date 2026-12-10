import { BadRequestException, ConflictException } from '@nestjs/common';
import { Model, Types } from 'mongoose';
import { McpTokenService } from './mcp-token.service';
import { McpRateLimiter } from './mcp-rate-limiter';
import { escapeRegex, toPlain } from './mcp-read.service';
import { McpAccessTokenDocument } from './schemas/mcp-access-token.schema';
import { McpAuditLogDocument } from './schemas/mcp-audit-log.schema';
import { UserDocument } from '../schemas/user.schema';
import { NotificationsService } from '../notifications/notifications.service';

const USER_ID = new Types.ObjectId().toString();

function buildService(
  overrides: {
    findOne?: jest.Mock;
    create?: jest.Mock;
    countDocuments?: jest.Mock;
    userExists?: boolean;
  } = {},
) {
  const tokenModel = {
    findOne:
      overrides.findOne ??
      jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
    create:
      overrides.create ??
      jest.fn(async (doc: Record<string, unknown>) => ({
        ...doc,
        _id: new Types.ObjectId(),
      })),
    countDocuments:
      overrides.countDocuments ??
      jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(0) }),
  } as unknown as Model<McpAccessTokenDocument>;
  const auditModel = {} as Model<McpAuditLogDocument>;
  const userModel = {
    exists: jest
      .fn()
      .mockResolvedValue(
        overrides.userExists === false ? null : { _id: USER_ID },
      ),
  } as unknown as Model<UserDocument>;
  const notifications = {
    send: jest.fn().mockResolvedValue('sent'),
  } as unknown as NotificationsService;
  return {
    service: new McpTokenService(
      tokenModel,
      auditModel,
      userModel,
      notifications,
    ),
    tokenModel,
    notifications,
  };
}

function storedToken(overrides: Record<string, unknown> = {}) {
  return {
    _id: new Types.ObjectId(),
    userId: new Types.ObjectId(USER_ID),
    name: 'Claude',
    tokenPrefix: 'expmcp_abcdef',
    scopes: ['transactions:read', 'removed:scope'],
    expiresAt: new Date(Date.now() + 86_400_000),
    ...overrides,
  };
}

describe('McpTokenService', () => {
  it('creates a high-entropy token and stores only its hash', async () => {
    const { service, tokenModel, notifications } = buildService();
    const { token, record } = await service.create(USER_ID, {
      name: ' Claude Desktop ',
      scopes: ['transactions:read', 'transactions:read', 'lending:read'],
      expiresInDays: 30,
    });

    expect(token).toMatch(/^expmcp_[A-Za-z0-9_-]{43}$/);
    const saved = (tokenModel.create as jest.Mock).mock.calls[0][0];
    expect(saved.tokenHash).toBe(McpTokenService.hashToken(token));
    expect(JSON.stringify(saved)).not.toContain(token);
    expect(saved.scopes).toEqual(['transactions:read', 'lending:read']);
    expect(saved.name).toBe('Claude Desktop');
    expect(record.status).toBe('active');
    expect(notifications.send).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ type: 'securityAlerts' }),
    );
  });

  it('rejects unknown scopes, empty scopes, and unsupported expiries', async () => {
    const { service } = buildService();
    await expect(
      service.create(USER_ID, { name: 'x', scopes: ['transactions:write'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.create(USER_ID, { name: 'x', scopes: [] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.create(USER_ID, {
        name: 'x',
        scopes: ['transactions:read'],
        expiresInDays: 9999,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('caps the number of active tokens per user', async () => {
    const { service } = buildService({
      countDocuments: jest
        .fn()
        .mockReturnValue({ exec: jest.fn().mockResolvedValue(10) }),
    });
    await expect(
      service.create(USER_ID, { name: 'x', scopes: ['transactions:read'] }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('does not query the database for malformed tokens', async () => {
    const findOne = jest.fn();
    const { service } = buildService({ findOne });
    expect(await service.verify('not-a-token')).toBeNull();
    expect(await service.verify(`expmcp_${'a'.repeat(42)}`)).toBeNull();
    expect(await service.verify('eyJhbGciOiJIUzI1NiJ9.e30.sig')).toBeNull();
    expect(findOne).not.toHaveBeenCalled();
  });

  it('accepts an active token and drops scopes that no longer exist', async () => {
    const findOne = jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue(storedToken()) });
    const { service } = buildService({ findOne });
    const token = `expmcp_${'a'.repeat(43)}`;
    const verified = await service.verify(token);
    expect(findOne).toHaveBeenCalledWith({
      tokenHash: McpTokenService.hashToken(token),
    });
    expect(verified?.userId).toBe(USER_ID);
    expect(verified?.scopes).toEqual(['transactions:read']);
  });

  it.each([
    ['revoked', { revokedAt: new Date() }],
    ['expired', { expiresAt: new Date(Date.now() - 1000) }],
  ])('rejects %s tokens', async (_label, overrides) => {
    const findOne = jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue(storedToken(overrides)),
    });
    const { service } = buildService({ findOne });
    expect(await service.verify(`expmcp_${'a'.repeat(43)}`)).toBeNull();
  });

  it('rejects tokens whose owner was deleted', async () => {
    const findOne = jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue(storedToken()) });
    const { service } = buildService({ findOne, userExists: false });
    expect(await service.verify(`expmcp_${'a'.repeat(43)}`)).toBeNull();
  });
});

describe('MCP helpers', () => {
  it('escapes regex metacharacters from search input', () => {
    expect(escapeRegex('a.*(b)')).toBe('a\\.\\*\\(b\\)');
  });

  it('strips internal and sensitive keys from results', () => {
    const plain = toPlain<Record<string, unknown>>({
      _id: 'abc',
      userId: 'secret-owner',
      __v: 0,
      password: 'hash',
      nested: [{ userId: 'x', amount: 5 }],
    });
    expect(plain).toEqual({ id: 'abc', nested: [{ amount: 5 }] });
  });

  it('rate limits within a window and recovers after it', () => {
    const limiter = new McpRateLimiter(2, 1000);
    expect(limiter.hit('k', 0)).toBe(0);
    expect(limiter.hit('k', 10)).toBe(0);
    expect(limiter.hit('k', 20)).toBeGreaterThan(0);
    expect(limiter.hit('k', 1001)).toBe(0);
  });
});
