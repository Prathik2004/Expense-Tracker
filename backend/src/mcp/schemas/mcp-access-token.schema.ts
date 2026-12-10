import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type McpAccessTokenDocument = HydratedDocument<McpAccessToken>;

/**
 * A personal access token that lets an MCP client (such as Claude) read a
 * user's data. Only a SHA-256 hash of the secret is stored; the plaintext is
 * shown to the user exactly once when the token is created.
 */
@Schema({ timestamps: true, collection: 'mcp_access_tokens' })
export class McpAccessToken {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  userId: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 60 })
  name: string;

  /** Non-secret leading characters, shown in the UI to identify the token. */
  @Prop({ required: true })
  tokenPrefix: string;

  /** Hex SHA-256 of the full token. */
  @Prop({ required: true, unique: true, select: false })
  tokenHash: string;

  @Prop({ type: [String], required: true, default: [] })
  scopes: string[];

  @Prop({ required: true })
  expiresAt: Date;

  @Prop()
  revokedAt?: Date;

  @Prop()
  lastUsedAt?: Date;

  @Prop()
  lastUsedIp?: string;

  @Prop({ default: 0 })
  usageCount: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const McpAccessTokenSchema =
  SchemaFactory.createForClass(McpAccessToken);
McpAccessTokenSchema.index({ userId: 1, createdAt: -1 });
