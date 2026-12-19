import {
  OAuthClientInformationContext,
  OAuthClientMetadata,
  OAuthClientProvider,
  OAuthDiscoveryState,
  StoredOAuthClientInformation,
  StoredOAuthTokens,
} from '@modelcontextprotocol/client';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import { Model } from 'mongoose';
import {
  IndmoneyClientRegistration,
  IndmoneyClientRegistrationDocument,
} from './indmoney-client-registration.schema';
import {
  IndmoneyConnection,
  IndmoneyConnectionDocument,
} from './indmoney-connection.schema';
import { IndmoneyEncryptionService } from './indmoney-encryption.service';
import { resolveIndmoneyRedirectUri } from './indmoney-urls';

export const INDMONEY_ISSUER = 'https://mcp.indmoney.com/';
export const INDMONEY_RESOURCE_METADATA_URL =
  'https://mcp.indmoney.com/.well-known/oauth-protected-resource/mcp';
export const INDMONEY_REQUIRED_SCOPE = 'portfolio:read';
export { INDMONEY_CALLBACK_PATH } from './indmoney-urls';

@Injectable()
export class IndmoneyOAuthProviderFactory {
  constructor(
    @InjectModel(IndmoneyConnection.name)
    private readonly connectionModel: Model<IndmoneyConnectionDocument>,
    @InjectModel(IndmoneyClientRegistration.name)
    private readonly registrationModel: Model<IndmoneyClientRegistrationDocument>,
    private readonly encryption: IndmoneyEncryptionService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * @param redirectUri the callback this user's connection was authorized
   * with; defaults to the configured INDMONEY_REDIRECT_URI.
   */
  create(userId: string, redirectUri?: string): IndmoneyOAuthProvider {
    redirectUri ??= resolveIndmoneyRedirectUri(this.configService);

    return new IndmoneyOAuthProvider(
      userId,
      redirectUri,
      this.connectionModel,
      this.registrationModel,
      this.encryption,
    );
  }
}

export class IndmoneyOAuthProvider implements OAuthClientProvider {
  private authorizationUrl?: URL;

  readonly redirectUrl: string;
  readonly clientMetadata: OAuthClientMetadata;

  constructor(
    private readonly userId: string,
    redirectUrl: string,
    private readonly connectionModel: Model<IndmoneyConnectionDocument>,
    private readonly registrationModel: Model<IndmoneyClientRegistrationDocument>,
    private readonly encryption: IndmoneyEncryptionService,
  ) {
    this.redirectUrl = redirectUrl;
    this.clientMetadata = {
      client_name: 'Expensify',
      redirect_uris: [redirectUrl],
      application_type: 'web',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'client_secret_post',
    };
  }

  async state(): Promise<string> {
    const state = randomBytes(32).toString('base64url');
    await this.connectionModel
      .updateOne(
        { userId: this.userId },
        {
          $set: {
            oauthStateHash: this.hashState(state),
            oauthStateExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
          },
        },
      )
      .exec();
    return state;
  }

  async clientInformation(
    context?: OAuthClientInformationContext,
  ): Promise<StoredOAuthClientInformation | undefined> {
    if (!context) return undefined;
    this.assertIssuer(context.issuer);

    const registration = await this.registrationModel
      .findOne({ issuer: context.issuer, redirectUri: this.redirectUrl })
      .lean()
      .exec();
    if (!registration) return undefined;

    const clientInformation =
      this.encryption.decrypt<StoredOAuthClientInformation>(
        registration.encryptedClientInformation,
      );
    // INDmoney redirects only to registered URIs. If it echoed back a set that
    // lacks the configured callback, register a fresh client instead.
    const registeredUris = readRegisteredRedirectUris(clientInformation);
    if (registeredUris && !registeredUris.includes(this.redirectUrl)) {
      return undefined;
    }
    return clientInformation;
  }

  async saveClientInformation(
    clientInformation: StoredOAuthClientInformation,
    context?: OAuthClientInformationContext,
  ): Promise<void> {
    if (!context) {
      throw new Error(
        'INDmoney OAuth client registration did not include its authorization-server issuer',
      );
    }
    this.assertIssuer(context.issuer);

    await this.registrationModel
      .findOneAndUpdate(
        { issuer: context.issuer, redirectUri: this.redirectUrl },
        {
          $set: {
            encryptedClientInformation:
              this.encryption.encrypt(clientInformation),
          },
        },
        {
          upsert: true,
          returnDocument: 'after',
          setDefaultsOnInsert: true,
        },
      )
      .exec();
  }

  async tokens(
    context?: OAuthClientInformationContext,
  ): Promise<StoredOAuthTokens | undefined> {
    if (context) this.assertIssuer(context.issuer);
    const connection = await this.connectionModel
      .findOne({ userId: this.userId })
      .lean()
      .exec();
    return connection?.encryptedTokens
      ? this.encryption.decrypt<StoredOAuthTokens>(connection.encryptedTokens)
      : undefined;
  }

  async saveTokens(
    tokens: StoredOAuthTokens,
    context?: OAuthClientInformationContext,
  ): Promise<void> {
    if (context) this.assertIssuer(context.issuer);
    await this.connectionModel
      .updateOne(
        { userId: this.userId },
        {
          $set: {
            encryptedTokens: this.encryption.encrypt(tokens),
            lastAuthenticatedAt: new Date(),
          },
          $unset: { lastError: 1 },
        },
      )
      .exec();
  }

  redirectToAuthorization(authorizationUrl: URL): void {
    if (
      authorizationUrl.protocol !== 'https:' ||
      authorizationUrl.origin !== 'https://mcp.indmoney.com' ||
      authorizationUrl.pathname !== '/authorize'
    ) {
      throw new Error('INDmoney returned an unexpected authorization URL');
    }
    this.authorizationUrl = authorizationUrl;
  }

  async saveCodeVerifier(codeVerifier: string): Promise<void> {
    await this.connectionModel
      .updateOne(
        { userId: this.userId },
        {
          $set: {
            encryptedCodeVerifier: this.encryption.encrypt(codeVerifier),
          },
        },
      )
      .exec();
  }

  async codeVerifier(): Promise<string> {
    const connection = await this.connectionModel
      .findOne({ userId: this.userId })
      .lean()
      .exec();
    if (!connection?.encryptedCodeVerifier) {
      throw new Error('INDmoney OAuth PKCE verifier is unavailable');
    }
    return this.encryption.decrypt<string>(connection.encryptedCodeVerifier);
  }

  async saveDiscoveryState(state: OAuthDiscoveryState): Promise<void> {
    if (state.authorizationServerUrl !== INDMONEY_ISSUER) {
      throw new Error(
        'INDmoney authorization-server discovery returned an unexpected issuer',
      );
    }
    await this.connectionModel
      .updateOne(
        { userId: this.userId },
        { $set: { encryptedDiscoveryState: this.encryption.encrypt(state) } },
      )
      .exec();
  }

  async discoveryState(): Promise<OAuthDiscoveryState | undefined> {
    const connection = await this.connectionModel
      .findOne({ userId: this.userId })
      .lean()
      .exec();
    if (!connection?.encryptedDiscoveryState) return undefined;

    const state = this.encryption.decrypt<OAuthDiscoveryState>(
      connection.encryptedDiscoveryState,
    );
    if (state.authorizationServerUrl !== INDMONEY_ISSUER) {
      throw new Error(
        'Stored INDmoney authorization-server metadata failed issuer validation',
      );
    }
    return state;
  }

  validateResourceURL(
    serverUrl: string | URL,
    resource?: string,
  ): Promise<URL> {
    return Promise.resolve().then(() => {
      const expectedResource = new URL('https://mcp.indmoney.com/mcp');
      if (new URL(serverUrl).href !== expectedResource.href) {
        throw new Error(
          'Refusing to authenticate to an unexpected MCP resource',
        );
      }
      if (resource && new URL(resource).href !== expectedResource.href) {
        throw new Error(
          'INDmoney resource metadata does not match the configured MCP endpoint',
        );
      }
      return expectedResource;
    });
  }

  async invalidateCredentials(
    scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery',
  ): Promise<void> {
    if (scope === 'client' || scope === 'all') {
      await this.registrationModel
        .deleteOne({ issuer: INDMONEY_ISSUER, redirectUri: this.redirectUrl })
        .exec();
    }

    const unset: Record<string, number> = {};
    if (scope === 'tokens' || scope === 'all') unset.encryptedTokens = 1;
    if (scope === 'verifier' || scope === 'all')
      unset.encryptedCodeVerifier = 1;
    if (scope === 'discovery' || scope === 'all')
      unset.encryptedDiscoveryState = 1;
    const set: Record<string, string> = {};
    if (scope === 'all' || scope === 'tokens') set.status = 'REAUTH_REQUIRED';

    if (Object.keys(unset).length || Object.keys(set).length) {
      await this.connectionModel
        .updateOne(
          { userId: this.userId },
          {
            ...(Object.keys(set).length ? { $set: set } : {}),
            ...(Object.keys(unset).length ? { $unset: unset } : {}),
          },
        )
        .exec();
    }
  }

  getAuthorizationUrl(): URL | undefined {
    return this.authorizationUrl;
  }

  static hashState(state: string): string {
    return createHash('sha256').update(state, 'utf8').digest('hex');
  }

  private hashState(state: string): string {
    return IndmoneyOAuthProvider.hashState(state);
  }

  private assertIssuer(issuer: string): void {
    if (issuer !== INDMONEY_ISSUER) {
      throw new Error(
        'Refusing OAuth credentials from an unexpected authorization server',
      );
    }
  }
}

function readRegisteredRedirectUris(
  clientInformation: StoredOAuthClientInformation,
): string[] | undefined {
  const value: unknown = (clientInformation as Record<string, unknown>)
    .redirect_uris;
  return Array.isArray(value)
    ? value.filter((uri): uri is string => typeof uri === 'string')
    : undefined;
}
