import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IndmoneyEncryptionService } from './indmoney-encryption.service';
import {
  resolveFrontendUrl,
  resolveIndmoneyRedirectUri,
} from './indmoney-urls';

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

    // Both throw on a missing, malformed, or (in production) localhost value.
    resolveIndmoneyRedirectUri(this.configService);
    resolveFrontendUrl(this.configService);

    this.encryption.validateConfiguration();
  }
}
