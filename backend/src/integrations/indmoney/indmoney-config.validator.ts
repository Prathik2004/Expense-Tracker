import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IndmoneyEncryptionService } from './indmoney-encryption.service';
import { INDMONEY_CALLBACK_PATH } from './indmoney-oauth.provider';

const OFFICIAL_MCP_ENDPOINT = 'https://mcp.indmoney.com/mcp';

@Injectable()
export class IndmoneyConfigValidator implements OnModuleInit {
  constructor(
    private readonly configService: ConfigService,
    private readonly encryption: IndmoneyEncryptionService,
  ) {}

  onModuleInit(): void {
    if (this.configService.get<string>('INDMONEY_MCP_ENABLED') !== 'true')
      return;

    const endpoint =
      this.configService.get<string>('INDMONEY_MCP_ENDPOINT') ??
      OFFICIAL_MCP_ENDPOINT;
    if (endpoint !== OFFICIAL_MCP_ENDPOINT) {
      throw new Error(`INDMONEY_MCP_ENDPOINT must be ${OFFICIAL_MCP_ENDPOINT}`);
    }

    const redirectUriValue = this.configService.get<string>(
      'INDMONEY_REDIRECT_URI',
    );
    if (!redirectUriValue) {
      throw new Error(
        'INDMONEY_REDIRECT_URI is required when INDmoney integration is enabled',
      );
    }

    const redirectUri = new URL(redirectUriValue);
    if (
      redirectUri.pathname !== INDMONEY_CALLBACK_PATH ||
      redirectUri.search ||
      redirectUri.hash ||
      (this.configService.get<string>('NODE_ENV') === 'production' &&
        redirectUri.protocol !== 'https:')
    ) {
      throw new Error(
        `INDMONEY_REDIRECT_URI must be an absolute URL ending in ${INDMONEY_CALLBACK_PATH}`,
      );
    }

    const frontendUrl = this.configService.get<string>('FRONTEND_URL');
    if (!frontendUrl) {
      throw new Error(
        'FRONTEND_URL is required when INDmoney integration is enabled',
      );
    }
    new URL(frontendUrl);

    this.encryption.validateConfiguration();
  }
}
