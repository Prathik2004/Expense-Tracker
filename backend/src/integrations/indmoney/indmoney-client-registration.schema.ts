import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type IndmoneyClientRegistrationDocument = IndmoneyClientRegistration &
  Document;

@Schema({ timestamps: true, collection: 'indmoney_client_registrations' })
export class IndmoneyClientRegistration {
  @Prop({ required: true, unique: true })
  issuer: string;

  @Prop({ required: true })
  encryptedClientInformation: string;
}

export const IndmoneyClientRegistrationSchema = SchemaFactory.createForClass(
  IndmoneyClientRegistration,
);
