import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema } from 'mongoose';

export type IndmoneyConnectionDocument = IndmoneyConnection & Document;

export type IndmoneyConnectionStatus =
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'SYNCING'
  | 'SYNC_FAILED'
  | 'REAUTH_REQUIRED'
  | 'ERROR';

@Schema({ timestamps: true, collection: 'indmoney_connections' })
export class IndmoneyConnection {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true,
  })
  userId: string;

  @Prop({
    required: true,
    enum: [
      'CONNECTED',
      'DISCONNECTED',
      'CONNECTING',
      'SYNCING',
      'SYNC_FAILED',
      'REAUTH_REQUIRED',
      'ERROR',
    ],
    default: 'DISCONNECTED',
  })
  status: IndmoneyConnectionStatus;

  @Prop()
  encryptedTokens?: string;

  @Prop()
  encryptedCodeVerifier?: string;

  @Prop()
  encryptedDiscoveryState?: string;

  @Prop({ index: { unique: true, sparse: true } })
  oauthStateHash?: string;

  @Prop()
  oauthStateExpiresAt?: Date;

  /** Redirect URI this connection's OAuth client was registered with. */
  @Prop()
  oauthRedirectUri?: string;

  @Prop()
  connectedAt?: Date;

  @Prop()
  lastAuthenticatedAt?: Date;

  @Prop()
  lastSyncAt?: Date;

  @Prop()
  lastSyncStatus?: string;

  @Prop()
  encryptedHoldingsSnapshot?: string;

  @Prop()
  lastError?: string;
}

export const IndmoneyConnectionSchema =
  SchemaFactory.createForClass(IndmoneyConnection);
