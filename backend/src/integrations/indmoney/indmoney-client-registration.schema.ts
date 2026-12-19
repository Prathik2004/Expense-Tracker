import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type IndmoneyClientRegistrationDocument = IndmoneyClientRegistration &
  Document;

/**
 * One dynamically registered OAuth client per (issuer, redirect URI). INDmoney
 * only redirects to the URIs a client was registered with, so a client made
 * for a localhost callback must never be reused by a deployment with a public
 * callback (or the other way round when dev and prod share a database).
 *
 * The collection is new: the old `indmoney_client_registrations` collection was
 * keyed by issuer alone and its unique index would reject a second redirect URI.
 */
@Schema({ timestamps: true, collection: 'indmoney_oauth_clients' })
export class IndmoneyClientRegistration {
  @Prop({ required: true })
  issuer: string;

  @Prop({ required: true })
  redirectUri: string;

  @Prop({ required: true })
  encryptedClientInformation: string;
}

export const IndmoneyClientRegistrationSchema = SchemaFactory.createForClass(
  IndmoneyClientRegistration,
);
IndmoneyClientRegistrationSchema.index(
  { issuer: 1, redirectUri: 1 },
  { unique: true },
);
