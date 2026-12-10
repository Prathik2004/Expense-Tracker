import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type McpAuditLogDocument = HydratedDocument<McpAuditLog>;

export type McpAuditOutcome = 'success' | 'error' | 'denied';

/** One MCP tool call made with an access token. Kept for 90 days. */
@Schema({
  timestamps: { createdAt: true, updatedAt: false },
  collection: 'mcp_audit_logs',
})
export class McpAuditLog {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'McpAccessToken',
    required: true,
  })
  tokenId: Types.ObjectId;

  @Prop({ required: true })
  tool: string;

  @Prop({ required: true, enum: ['success', 'error', 'denied'] })
  outcome: McpAuditOutcome;

  @Prop()
  durationMs?: number;

  /** Tool arguments, JSON-encoded and truncated. */
  @Prop()
  arguments?: string;

  @Prop()
  errorMessage?: string;

  @Prop()
  ip?: string;

  createdAt?: Date;
}

export const McpAuditLogSchema = SchemaFactory.createForClass(McpAuditLog);
McpAuditLogSchema.index({ tokenId: 1, createdAt: -1 });
McpAuditLogSchema.index({ userId: 1, createdAt: -1 });
McpAuditLogSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 90 * 24 * 60 * 60 },
);
