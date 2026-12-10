import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { ThrottlerModule } from '@nestjs/throttler';
import {
  IndmoneyClientRegistration,
  IndmoneyClientRegistrationSchema,
} from './indmoney-client-registration.schema';
import {
  IndmoneyConnection,
  IndmoneyConnectionSchema,
} from './indmoney-connection.schema';
import { IndmoneyConfigValidator } from './indmoney-config.validator';
import { IndmoneyController } from './indmoney.controller';
import { IndmoneyEncryptionService } from './indmoney-encryption.service';
import { IndmoneyMcpClientService } from './indmoney-mcp-client.service';
import { IndmoneyOAuthProviderFactory } from './indmoney-oauth.provider';
import { User, UserSchema } from '../../schemas/user.schema';

@Module({
  imports: [
    ConfigModule,
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 10 }]),
    MongooseModule.forFeature([
      { name: IndmoneyConnection.name, schema: IndmoneyConnectionSchema },
      {
        name: IndmoneyClientRegistration.name,
        schema: IndmoneyClientRegistrationSchema,
      },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [IndmoneyController],
  providers: [
    IndmoneyEncryptionService,
    IndmoneyOAuthProviderFactory,
    IndmoneyMcpClientService,
    IndmoneyConfigValidator,
  ],
  exports: [IndmoneyMcpClientService],
})
export class IndmoneyModule {}
