import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'crypto';
import { Model, Types } from 'mongoose';
import { User, UserDocument } from '../schemas/user.schema';
import { NotificationsService } from '../notifications/notifications.service';
import {
  MCP_DEFAULT_EXPIRY_DAYS,
  MCP_MAX_ACTIVE_TOKENS_PER_USER,
  MCP_TOKEN_EXPIRY_DAYS,
  McpScope,
  isMcpScope,
} from './mcp-scopes';
import {
  McpAccessToken,
  McpAccessTokenDocument,
} from './schemas/mcp-access-token.schema';
import {
  McpAuditLog,
  McpAuditLogDocument,
  McpAuditOutcome,
} from './schemas/mcp-audit-log.schema';

/** Recognisable prefix so leaked tokens are easy to spot and scan for. */
export const MCP_TOKEN_PREFIX = 'expmcp_';
const TOKEN_PATTERN = /^expmcp_[A-Za-z0-9_-]{43}$/;
const DISPLAY_PREFIX_LENGTH = MCP_TOKEN_PREFIX.length + 6;
const MAX_AUDIT_ARGUMENT_LENGTH = 500;

export type McpTokenStatus = 'active' | 'expired' | 'revoked';

export interface VerifiedMcpToken {
  tokenId: string;
  userId: string;
  name: string;
  tokenPrefix: string;
  scopes: McpScope[];
  expiresAt: Date;
}

export interface McpTokenView {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: McpScope[];
  status: McpTokenStatus;
  createdAt?: Date;
  expiresAt: Date;
  revokedAt?: Date;
  lastUsedAt?: Date;
  usageCount: number;
}

export interface CreateMcpTokenInput {
  name: string;
  scopes: string[];
  expiresInDays?: number;
}

export interface UpdateMcpTokenInput {
  name?: string;
  scopes?: string[];
}

export interface McpAuditEntry {
  token: VerifiedMcpToken;
  tool: string;
  outcome: McpAuditOutcome;
  durationMs?: number;
  args?: unknown;
  errorMessage?: string;
  ip?: string;
}

@Injectable()
export class McpTokenService {
  private readonly logger = new Logger(McpTokenService.name);

  constructor(
    @InjectModel(McpAccessToken.name)
    private readonly tokenModel: Model<McpAccessTokenDocument>,
    @InjectModel(McpAuditLog.name)
    private readonly auditModel: Model<McpAuditLogDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly notificationsService: NotificationsService,
  ) {}

  static hashToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
  }

  static looksLikeToken(value: string): boolean {
    return TOKEN_PATTERN.test(value);
  }

  async create(
    userId: string,
    input: CreateMcpTokenInput,
  ): Promise<{ token: string; record: McpTokenView }> {
    const name = input.name.trim();
    if (!name) throw new BadRequestException('Give the token a name.');
    const scopes = this.normalizeScopes(input.scopes);
    const expiresInDays = input.expiresInDays ?? MCP_DEFAULT_EXPIRY_DAYS;
    if (!(MCP_TOKEN_EXPIRY_DAYS as readonly number[]).includes(expiresInDays)) {
      throw new BadRequestException(
        `Expiry must be one of ${MCP_TOKEN_EXPIRY_DAYS.join(', ')} days.`,
      );
    }

    const activeCount = await this.tokenModel
      .countDocuments({
        userId: new Types.ObjectId(userId),
        revokedAt: { $exists: false },
        expiresAt: { $gt: new Date() },
      })
      .exec();
    if (activeCount >= MCP_MAX_ACTIVE_TOKENS_PER_USER) {
      throw new ConflictException(
        `You can have at most ${MCP_MAX_ACTIVE_TOKENS_PER_USER} active tokens. Revoke one first.`,
      );
    }

    const token = `${MCP_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
    const created = await this.tokenModel.create({
      userId: new Types.ObjectId(userId),
      name,
      tokenPrefix: token.slice(0, DISPLAY_PREFIX_LENGTH),
      tokenHash: McpTokenService.hashToken(token),
      scopes,
      expiresAt: new Date(Date.now() + expiresInDays * 86_400_000),
      usageCount: 0,
    });

    void this.notificationsService.send(userId, {
      type: 'securityAlerts',
      title: 'New MCP access token',
      body: `An MCP access token named "${name}" was created for your account.`,
      url: '/settings/mcp',
      tag: `mcp-token-${created._id.toString()}`,
      dedupeKey: `mcp-token:${created._id.toString()}`,
      urgent: true,
    });

    return { token, record: this.toView(created) };
  }

  async list(userId: string): Promise<McpTokenView[]> {
    const tokens = await this.tokenModel
      .find({ userId: new Types.ObjectId(userId) })
      .sort({ createdAt: -1 })
      .exec();
    return tokens.map((token) => this.toView(token));
  }

  async update(
    userId: string,
    tokenId: string,
    input: UpdateMcpTokenInput,
  ): Promise<McpTokenView> {
    const token = await this.findOwned(userId, tokenId);
    if (this.statusOf(token) !== 'active') {
      throw new ConflictException('Only active tokens can be changed.');
    }
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name) throw new BadRequestException('Give the token a name.');
      token.name = name;
    }
    if (input.scopes !== undefined) {
      token.scopes = this.normalizeScopes(input.scopes);
    }
    await token.save();
    return this.toView(token);
  }

  async revoke(userId: string, tokenId: string): Promise<McpTokenView> {
    const token = await this.findOwned(userId, tokenId);
    if (!token.revokedAt) {
      token.revokedAt = new Date();
      await token.save();
    }
    return this.toView(token);
  }

  async activity(userId: string, tokenId: string, limit = 50) {
    const token = await this.findOwned(userId, tokenId);
    return this.auditModel
      .find({ tokenId: token._id, userId: new Types.ObjectId(userId) })
      .sort({ createdAt: -1 })
      .limit(Math.min(Math.max(limit, 1), 200))
      .select('tool outcome durationMs arguments errorMessage createdAt')
      .lean()
      .exec();
  }

  /**
   * Resolves a presented bearer token to its owner and granted scopes.
   * Returns `null` for anything that is malformed, unknown, revoked, expired,
   * or whose owner no longer exists. Never throws on bad input.
   */
  async verify(presented: string): Promise<VerifiedMcpToken | null> {
    if (!McpTokenService.looksLikeToken(presented)) return null;

    const token = await this.tokenModel
      .findOne({ tokenHash: McpTokenService.hashToken(presented) })
      .exec();
    if (!token || this.statusOf(token) !== 'active') return null;

    const ownerExists = await this.userModel.exists({ _id: token.userId });
    if (!ownerExists) return null;

    return {
      tokenId: token._id.toString(),
      userId: token.userId.toString(),
      name: token.name,
      tokenPrefix: token.tokenPrefix,
      scopes: token.scopes.filter(isMcpScope),
      expiresAt: token.expiresAt,
    };
  }

  async recordUse(tokenId: string, ip?: string): Promise<void> {
    try {
      await this.tokenModel
        .updateOne(
          { _id: new Types.ObjectId(tokenId) },
          {
            $set: { lastUsedAt: new Date(), lastUsedIp: ip },
            $inc: { usageCount: 1 },
          },
        )
        .exec();
    } catch (error) {
      this.logger.warn(`Could not record MCP token use: ${String(error)}`);
    }
  }

  async audit(entry: McpAuditEntry): Promise<void> {
    try {
      let args: string | undefined;
      if (entry.args !== undefined) {
        const encoded = JSON.stringify(entry.args);
        args =
          encoded.length > MAX_AUDIT_ARGUMENT_LENGTH
            ? `${encoded.slice(0, MAX_AUDIT_ARGUMENT_LENGTH)}…`
            : encoded;
      }
      await this.auditModel.create({
        userId: new Types.ObjectId(entry.token.userId),
        tokenId: new Types.ObjectId(entry.token.tokenId),
        tool: entry.tool,
        outcome: entry.outcome,
        durationMs: entry.durationMs,
        arguments: args,
        errorMessage: entry.errorMessage?.slice(0, 300),
        ip: entry.ip,
      });
    } catch (error) {
      this.logger.warn(`Could not write MCP audit log: ${String(error)}`);
    }
  }

  private async findOwned(
    userId: string,
    tokenId: string,
  ): Promise<McpAccessTokenDocument> {
    if (!Types.ObjectId.isValid(tokenId)) {
      throw new NotFoundException('Token not found');
    }
    const token = await this.tokenModel
      .findOne({
        _id: new Types.ObjectId(tokenId),
        userId: new Types.ObjectId(userId),
      })
      .exec();
    if (!token) throw new NotFoundException('Token not found');
    return token;
  }

  private normalizeScopes(scopes: string[]): McpScope[] {
    const unique = Array.from(new Set(scopes));
    const invalid = unique.filter((scope) => !isMcpScope(scope));
    if (invalid.length > 0) {
      throw new BadRequestException(`Unknown scopes: ${invalid.join(', ')}`);
    }
    if (unique.length === 0) {
      throw new BadRequestException('Turn on at least one permission.');
    }
    return unique as McpScope[];
  }

  private statusOf(token: McpAccessToken): McpTokenStatus {
    if (token.revokedAt) return 'revoked';
    if (token.expiresAt.getTime() <= Date.now()) return 'expired';
    return 'active';
  }

  private toView(token: McpAccessTokenDocument): McpTokenView {
    return {
      id: token._id.toString(),
      name: token.name,
      tokenPrefix: token.tokenPrefix,
      scopes: token.scopes.filter(isMcpScope),
      status: this.statusOf(token),
      createdAt: token.createdAt,
      expiresAt: token.expiresAt,
      revokedAt: token.revokedAt,
      lastUsedAt: token.lastUsedAt,
      usageCount: token.usageCount ?? 0,
    };
  }
}
