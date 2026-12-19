import {
  auth,
  Client,
  OAuthClientInformationContext,
  StoredOAuthClientInformation,
  StreamableHTTPClientTransport,
  RegistrationRejectedError,
  UnauthorizedError,
} from '@modelcontextprotocol/client';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User, UserDocument } from '../../schemas/user.schema';
import {
  IndmoneyConnection,
  IndmoneyConnectionDocument,
  IndmoneyConnectionStatus,
} from './indmoney-connection.schema';
import { IndmoneyEncryptionService } from './indmoney-encryption.service';
import {
  INDMONEY_ISSUER,
  INDMONEY_REQUIRED_SCOPE,
  INDMONEY_RESOURCE_METADATA_URL,
  IndmoneyOAuthProvider,
  IndmoneyOAuthProviderFactory,
} from './indmoney-oauth.provider';
import {
  completionModeFor,
  INDMONEY_LOOPBACK_REDIRECT_URI,
  IndmoneyCallbackParams,
  IndmoneyCompletionMode,
  parseIndmoneyCallbackUrl,
  resolveIndmoneyRedirectUri,
} from './indmoney-urls';

const DEFAULT_ENDPOINT = 'https://mcp.indmoney.com/mcp';
const GENERIC_AUTH_ERROR =
  'INDmoney authorization failed. Please try connecting again.';
const PASTE_EXPIRED_ERROR =
  'That address has expired or was already used. Click Connect INDmoney and try again.';
const GENERIC_DISCOVERY_ERROR =
  'Could not discover INDmoney tools. Please retry.';
const GENERIC_SYNC_ERROR =
  'Could not fetch INDmoney holdings. No INDmoney changes were made; please retry.';
const MAX_SNAPSHOT_SIZE_BYTES = 8 * 1024 * 1024;
const HOLDINGS_TOOL_NAME = 'networth_holdings';
const PORTFOLIO_ASSET_TYPES = [
  'IND_STOCK',
  'MF',
  'US_STOCK',
  'BOND',
  'EPF',
  'NPS',
  'SA',
  'FD',
  'CRYPTO',
  'VEHICLE',
  'RE',
  'AIF',
  'PMS',
  'PPF',
] as const;

export interface IndmoneyStatusResponse {
  enabled: boolean;
  status: IndmoneyConnectionStatus;
  connectedAt?: Date;
  lastAuthenticatedAt?: Date;
  lastSyncAt?: Date;
  lastSyncStatus?: string;
  lastError?: string;
}

export interface IndmoneySyncResponse {
  syncedAt: Date;
  assetTypesSynced: string[];
  portfolioValueInr?: number;
  investedInr?: number;
  returnInr?: number;
}

export interface IndmoneyHoldingSnapshot {
  label: string;
  investmentCode?: string;
  broker?: string;
  quantity?: number;
  unitPrice?: number;
  holdingPercent?: number;
  marketValueInr?: number;
  investedAmountInr?: number;
  oneDayChangeInr?: number;
  currentValueUsd?: number;
  investedValueUsd?: number;
  oneDayChangeUsd?: number;
}

export interface IndmoneyAssetSnapshot {
  assetType: string;
  dataAvailable: boolean;
  responseShape?: string;
  allocationValueInr?: number;
  totalValueInr?: number;
  investedInr?: number;
  oneDayChangeInr?: number;
  totalValueUsd?: number;
  investedUsd?: number;
  oneDayChangeUsd?: number;
  holdings: IndmoneyHoldingSnapshot[];
}

export interface IndmoneyHoldingsSnapshotResponse {
  syncedAt: Date;
  assets: IndmoneyAssetSnapshot[];
  portfolioValueInr?: number;
  investedInr?: number;
  returnInr?: number;
}

@Injectable()
export class IndmoneyMcpClientService {
  private readonly logger = new Logger(IndmoneyMcpClientService.name);

  constructor(
    @InjectModel(IndmoneyConnection.name)
    private readonly connectionModel: Model<IndmoneyConnectionDocument>,
    private readonly providerFactory: IndmoneyOAuthProviderFactory,
    private readonly configService: ConfigService,
    private readonly encryption: IndmoneyEncryptionService,
    @Optional()
    @InjectModel(User.name)
    private readonly userModel?: Model<UserDocument>,
  ) {}

  async getStatus(userId: string): Promise<IndmoneyStatusResponse> {
    if (!this.isEnabled()) {
      return { enabled: false, status: 'DISCONNECTED' };
    }
    const connection = await this.connectionModel
      .findOne({ userId })
      .lean()
      .exec();
    return {
      enabled: this.isEnabled(),
      status: connection?.status ?? 'DISCONNECTED',
      connectedAt: connection?.connectedAt,
      lastAuthenticatedAt: connection?.lastAuthenticatedAt,
      lastSyncAt: connection?.lastSyncAt,
      lastSyncStatus: connection?.lastSyncStatus,
      lastError: connection?.lastError,
    };
  }

  async getHoldingsSnapshot(
    userId: string,
  ): Promise<IndmoneyHoldingsSnapshotResponse | null> {
    const connection = await this.connectionModel
      .findOne({ userId })
      .lean()
      .exec();
    if (!connection?.encryptedHoldingsSnapshot) return null;

    const snapshot = this.encryption.decrypt<unknown>(
      connection.encryptedHoldingsSnapshot,
    );
    if (!isRecord(snapshot) || !Array.isArray(snapshot.assets)) {
      throw new ServiceUnavailableException(
        'The saved INDmoney snapshot could not be read.',
      );
    }
    const syncedAt = new Date(String(snapshot.syncedAt));
    if (Number.isNaN(syncedAt.getTime())) {
      throw new ServiceUnavailableException(
        'The saved INDmoney snapshot could not be read.',
      );
    }

    const assets = snapshot.assets.map(normalizeAssetSnapshot);
    const usdToInrRate = this.getUsdToInrRate();
    const assetsWithAllocationValue = assets.map((asset) => {
      const allocationValueInr = getAssetValueInr(asset, usdToInrRate);
      return {
        ...asset,
        ...(allocationValueInr !== undefined ? { allocationValueInr } : {}),
      };
    });
    const totals = calculatePortfolioTotals(assets, usdToInrRate);
    return {
      syncedAt,
      assets: assetsWithAllocationValue,
      ...(totals.portfolioValueInr !== undefined
        ? { portfolioValueInr: totals.portfolioValueInr }
        : {}),
      ...(totals.investedInr !== undefined
        ? { investedInr: totals.investedInr }
        : {}),
      ...(totals.returnInr !== undefined
        ? { returnInr: totals.returnInr }
        : {}),
    };
  }

  async beginAuthorization(
    userId: string,
    forceReauthorization = false,
  ): Promise<{
    authorizationUrl: string;
    completion: IndmoneyCompletionMode;
  }> {
    this.assertEnabled();
    await this.connectionModel
      .findOneAndUpdate(
        { userId },
        {
          $setOnInsert: { status: 'DISCONNECTED' },
          ...(forceReauthorization
            ? {
                $unset: {
                  encryptedTokens: 1,
                  encryptedCodeVerifier: 1,
                  encryptedDiscoveryState: 1,
                },
              }
            : {}),
        },
        {
          upsert: true,
          returnDocument: 'after',
          setDefaultsOnInsert: true,
        },
      )
      .exec();

    await this.connectionModel
      .updateOne(
        { userId },
        {
          $set: { status: 'CONNECTING' },
          $unset: {
            oauthStateHash: 1,
            oauthStateExpiresAt: 1,
            lastError: 1,
          },
        },
      )
      .exec();

    try {
      const configuredRedirectUri = resolveIndmoneyRedirectUri(
        this.configService,
      );
      let redirectUri = configuredRedirectUri;
      let attempt: { result: string; provider: IndmoneyOAuthProvider };
      try {
        attempt = await this.startAuthorization(
          userId,
          redirectUri,
          forceReauthorization,
        );
      } catch (error) {
        if (
          !isUnapprovedRedirectUri(error) ||
          redirectUri === INDMONEY_LOOPBACK_REDIRECT_URI
        ) {
          throw error;
        }
        // INDmoney only approves loopback callbacks for dynamically
        // registered clients; finish via a pasted callback address instead.
        this.logger.warn(
          'INDmoney rejected the configured redirect URI; using the loopback callback with paste-to-complete.',
        );
        redirectUri = INDMONEY_LOOPBACK_REDIRECT_URI;
        attempt = await this.startAuthorization(
          userId,
          redirectUri,
          forceReauthorization,
        );
      }

      await this.connectionModel
        .updateOne({ userId }, { $set: { oauthRedirectUri: redirectUri } })
        .exec();
      const completion = completionModeFor(this.configService, redirectUri);

      if (attempt.result === 'AUTHORIZED') {
        await this.setConnected(userId);
        return { authorizationUrl: '', completion };
      }

      const authorizationUrl = attempt.provider.getAuthorizationUrl();
      if (!authorizationUrl) {
        throw new Error('INDmoney OAuth did not provide an authorization URL');
      }
      return { authorizationUrl: authorizationUrl.href, completion };
    } catch (error) {
      this.logger.warn(
        `INDmoney authorization could not start: ${describeError(error)}`,
      );
      await this.markError(userId, GENERIC_AUTH_ERROR);
      throw new ServiceUnavailableException(GENERIC_AUTH_ERROR);
    }
  }

  private async startAuthorization(
    userId: string,
    redirectUri: string,
    forceReauthorization: boolean,
  ): Promise<{ result: string; provider: IndmoneyOAuthProvider }> {
    const provider = this.providerFactory.create(userId, redirectUri);
    const result = await auth(provider, {
      serverUrl: this.getEndpoint(),
      resourceMetadataUrl: new URL(INDMONEY_RESOURCE_METADATA_URL),
      scope: INDMONEY_REQUIRED_SCOPE,
      forceReauthorization,
    });
    return { result, provider };
  }

  /** Provider bound to the redirect URI this user's connection was made with. */
  private async providerFor(userId: string): Promise<IndmoneyOAuthProvider> {
    const connection = await this.connectionModel
      .findOne({ userId })
      .select('oauthRedirectUri')
      .lean()
      .exec();
    return this.providerFactory.create(
      userId,
      connection?.oauthRedirectUri ?? undefined,
    );
  }

  /** Completes authorization from a callback address the user pasted. */
  async completeFromPastedCallback(
    userId: string,
    callbackUrl: string,
  ): Promise<'connected' | 'cancelled'> {
    this.assertEnabled();
    let params: IndmoneyCallbackParams;
    try {
      params = parseIndmoneyCallbackUrl(callbackUrl);
    } catch (error) {
      throw new BadRequestException(describeError(error));
    }
    try {
      return await this.completeAuthorization(
        params.state,
        params.code,
        params.iss,
        params.error,
        userId,
      );
    } catch (error) {
      // The user's own session is valid; a 401 here would sign them out.
      if (error instanceof UnauthorizedException) {
        throw new BadRequestException(PASTE_EXPIRED_ERROR);
      }
      throw error;
    }
  }

  async completeAuthorization(
    state: string,
    code?: string,
    issuer?: string,
    authorizationError?: string,
    expectedUserId?: string,
  ): Promise<'connected' | 'cancelled'> {
    this.assertEnabled();
    if (!state || state.length > 512 || !/^[A-Za-z0-9_-]+$/.test(state)) {
      throw new UnauthorizedException(GENERIC_AUTH_ERROR);
    }

    const stateHash = IndmoneyOAuthProvider.hashState(state);
    const connection = await this.connectionModel
      .findOneAndUpdate(
        {
          oauthStateHash: stateHash,
          oauthStateExpiresAt: { $gt: new Date() },
          // A pasted callback may only complete the signed-in user's own flow.
          ...(expectedUserId ? { userId: expectedUserId } : {}),
        },
        {
          $unset: {
            oauthStateHash: 1,
            oauthStateExpiresAt: 1,
          },
        },
        { returnDocument: 'after' },
      )
      .exec();
    if (!connection) {
      throw new UnauthorizedException(GENERIC_AUTH_ERROR);
    }

    const userId = connection.userId.toString();
    if (authorizationError) {
      await this.connectionModel
        .updateOne(
          { _id: connection._id },
          {
            $set: {
              status: 'DISCONNECTED',
              lastError: 'INDmoney authorization was cancelled.',
            },
            $unset: {
              oauthStateHash: 1,
              oauthStateExpiresAt: 1,
              encryptedCodeVerifier: 1,
            },
          },
        )
        .exec();
      return 'cancelled';
    }

    if (!code || code.length > 4096) {
      await this.markError(userId, GENERIC_AUTH_ERROR);
      throw new UnauthorizedException(GENERIC_AUTH_ERROR);
    }

    const provider = this.providerFactory.create(
      userId,
      connection.oauthRedirectUri ?? undefined,
    );
    try {
      const result = await auth(provider, {
        serverUrl: this.getEndpoint(),
        resourceMetadataUrl: new URL(INDMONEY_RESOURCE_METADATA_URL),
        scope: INDMONEY_REQUIRED_SCOPE,
        authorizationCode: code,
        iss: issuer,
      });
      if (result !== 'AUTHORIZED') {
        throw new Error('INDmoney did not authorize the callback');
      }

      await this.setConnected(userId);
      await this.connectionModel
        .updateOne(
          { userId },
          {
            $unset: {
              oauthStateHash: 1,
              oauthStateExpiresAt: 1,
              encryptedCodeVerifier: 1,
            },
          },
        )
        .exec();
      return 'connected';
    } catch {
      await this.markError(userId, GENERIC_AUTH_ERROR);
      throw new UnauthorizedException(GENERIC_AUTH_ERROR);
    }
  }

  async discoverTools(userId: string) {
    this.assertEnabled();
    const connection = await this.connectionModel
      .findOne({ userId })
      .lean()
      .exec();
    if (
      !connection ||
      !['CONNECTED', 'SYNC_FAILED'].includes(connection.status) ||
      !connection.encryptedTokens
    ) {
      throw new ConflictException(
        'Connect INDmoney before discovering its tools.',
      );
    }

    const provider = await this.providerFor(userId);
    const client = new Client({ name: 'expensify-indmoney', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(
      new URL(this.getEndpoint()),
      {
        authProvider: provider,
        skipIssuerMetadataValidation: false,
      },
    );

    try {
      await client.connect(transport);
      const result = await client.listTools();
      return result.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        outputSchema: tool.outputSchema,
        annotations: tool.annotations,
      }));
    } catch (error) {
      if (
        provider.getAuthorizationUrl() ||
        UnauthorizedError.isInstance(error)
      ) {
        await this.connectionModel
          .updateOne(
            { userId },
            {
              $set: {
                status: 'REAUTH_REQUIRED',
                lastError:
                  'INDmoney authorization has expired. Reconnect to continue.',
              },
            },
          )
          .exec();
        throw new UnauthorizedException(
          'INDmoney authorization has expired. Reconnect to continue.',
        );
      }
      this.logger.warn(GENERIC_DISCOVERY_ERROR);
      throw new ServiceUnavailableException(GENERIC_DISCOVERY_ERROR);
    } finally {
      if (transport.sessionId) {
        try {
          await transport.terminateSession();
        } catch {
          this.logger.warn(
            'Could not terminate the INDmoney MCP session cleanly.',
          );
        }
      }
      try {
        await client.close();
      } catch {
        this.logger.warn('Could not close the INDmoney MCP client cleanly.');
      }
    }
  }

  async syncHoldings(userId: string): Promise<IndmoneySyncResponse> {
    this.assertEnabled();
    const provider = await this.providerFor(userId);
    const client = new Client({ name: 'expensify-indmoney', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(
      new URL(this.getEndpoint()),
      {
        authProvider: provider,
        skipIssuerMetadataValidation: false,
      },
    );

    const connection = await this.connectionModel
      .findOneAndUpdate(
        {
          userId,
          status: { $in: ['CONNECTED', 'SYNC_FAILED'] },
          encryptedTokens: { $exists: true },
        },
        {
          $set: { status: 'SYNCING', lastSyncStatus: 'SYNCING' },
          $unset: { lastError: 1 },
        },
        { returnDocument: 'after' },
      )
      .exec();
    if (!connection) {
      throw new ConflictException(
        'INDmoney must be connected and no other sync may be running.',
      );
    }

    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      const holdingsTool = tools.find(
        (tool) => tool.name === HOLDINGS_TOOL_NAME,
      );
      if (
        !holdingsTool ||
        holdingsTool.annotations?.readOnlyHint !== true ||
        holdingsTool.annotations.destructiveHint === true
      ) {
        throw new Error('The approved read-only holdings tool is unavailable');
      }

      const assetTypes = getSupportedAssetTypes(holdingsTool.inputSchema);
      if (assetTypes.length === 0) {
        throw new Error('No approved holdings asset types are available');
      }

      const assets: Array<{ assetType: string; result: unknown }> = [];
      for (const assetType of assetTypes) {
        const result = await client.callTool({
          name: HOLDINGS_TOOL_NAME,
          arguments: { asset_type: assetType },
        });
        if (result.isError) {
          throw new Error('INDmoney holdings retrieval failed');
        }
        assets.push({
          assetType,
          result:
            result.structuredContent !== undefined
              ? result.structuredContent
              : result.content,
        });
      }

      const syncedAt = new Date();
      const snapshot = {
        version: 1,
        syncedAt,
        assets,
      };
      if (
        Buffer.byteLength(JSON.stringify(snapshot), 'utf8') >
        MAX_SNAPSHOT_SIZE_BYTES
      ) {
        throw new Error('INDmoney holdings snapshot exceeds the storage limit');
      }
      const encryptedHoldingsSnapshot = this.encryption.encrypt(snapshot);
      const savedConnection = await this.connectionModel
        .findOneAndUpdate(
          { userId, status: 'SYNCING' },
          {
            $set: {
              status: 'CONNECTED',
              lastSyncAt: syncedAt,
              lastSyncStatus: 'SUCCESS',
              encryptedHoldingsSnapshot,
            },
          },
          { returnDocument: 'after' },
        )
        .exec();
      if (!savedConnection) {
        throw new ConflictException(
          'INDmoney connection changed during sync; no snapshot was saved.',
        );
      }

      const normalizedAssets = assets.map(normalizeAssetSnapshot);
      const totals = calculatePortfolioTotals(
        normalizedAssets,
        this.getUsdToInrRate(),
      );

      if (this.userModel && totals.portfolioValueInr !== undefined) {
        await this.userModel
          .findByIdAndUpdate(
            userId,
            { $set: { portfolioValue: totals.portfolioValueInr } },
            { new: true },
          )
          .exec();
      }

      return {
        syncedAt,
        assetTypesSynced: assetTypes,
        ...(totals.portfolioValueInr !== undefined
          ? { portfolioValueInr: totals.portfolioValueInr }
          : {}),
        ...(totals.investedInr !== undefined
          ? { investedInr: totals.investedInr }
          : {}),
        ...(totals.returnInr !== undefined
          ? { returnInr: totals.returnInr }
          : {}),
      };
    } catch (error) {
      const authorizationExpired =
        provider.getAuthorizationUrl() || UnauthorizedError.isInstance(error);
      await this.connectionModel
        .updateOne(
          { userId, status: 'SYNCING' },
          {
            $set: {
              status: authorizationExpired ? 'REAUTH_REQUIRED' : 'SYNC_FAILED',
              lastSyncStatus: 'FAILED',
              lastError: authorizationExpired
                ? 'INDmoney authorization has expired. Reconnect to continue.'
                : GENERIC_SYNC_ERROR,
            },
          },
        )
        .exec();

      if (authorizationExpired) {
        throw new UnauthorizedException(
          'INDmoney authorization has expired. Reconnect to continue.',
        );
      }
      if (error instanceof ConflictException) throw error;

      this.logger.warn(GENERIC_SYNC_ERROR);
      throw new ServiceUnavailableException(GENERIC_SYNC_ERROR);
    } finally {
      if (transport.sessionId) {
        try {
          await transport.terminateSession();
        } catch {
          this.logger.warn(
            'Could not terminate the INDmoney MCP session cleanly.',
          );
        }
      }
      try {
        await client.close();
      } catch {
        this.logger.warn('Could not close the INDmoney MCP client cleanly.');
      }
    }
  }

  async disconnect(userId: string): Promise<{
    status: 'DISCONNECTED';
    revocation: 'revoked' | 'unavailable' | 'failed';
  }> {
    this.assertEnabled();
    const provider = await this.providerFor(userId);
    const context: OAuthClientInformationContext = { issuer: INDMONEY_ISSUER };
    const [tokens, clientInformation, discoveryState] = await Promise.all([
      provider.tokens(context),
      provider.clientInformation(context),
      provider.discoveryState(),
    ]);
    const metadata = discoveryState?.authorizationServerMetadata;
    const revocationEndpoint = metadata
      ? readProperty(metadata, 'revocation_endpoint')
      : undefined;
    const supportedRevocationMethods = metadata
      ? readProperty(metadata, 'revocation_endpoint_auth_methods_supported')
      : undefined;

    await this.connectionModel
      .updateOne(
        { userId },
        {
          $set: { status: 'DISCONNECTED' },
          $unset: {
            encryptedTokens: 1,
            encryptedCodeVerifier: 1,
            encryptedDiscoveryState: 1,
            encryptedHoldingsSnapshot: 1,
            oauthStateHash: 1,
            oauthStateExpiresAt: 1,
            lastError: 1,
          },
        },
      )
      .exec();

    if (
      !tokens ||
      !clientInformation ||
      typeof revocationEndpoint !== 'string' ||
      !Array.isArray(supportedRevocationMethods)
    ) {
      return { status: 'DISCONNECTED', revocation: 'unavailable' };
    }

    try {
      const revocationUrl = new URL(revocationEndpoint);
      if (
        revocationUrl.protocol !== 'https:' ||
        revocationUrl.origin !== new URL(INDMONEY_ISSUER).origin
      ) {
        throw new Error('Unexpected INDmoney revocation endpoint');
      }

      for (const [token, hint] of [
        [tokens.refresh_token, 'refresh_token'],
        [tokens.access_token, 'access_token'],
      ] as const) {
        if (token) {
          await this.revokeToken(
            revocationUrl,
            token,
            hint,
            clientInformation,
            supportedRevocationMethods,
          );
        }
      }
      return { status: 'DISCONNECTED', revocation: 'revoked' };
    } catch {
      this.logger.warn(
        'INDmoney disconnected locally, but remote token revocation could not be confirmed.',
      );
      return { status: 'DISCONNECTED', revocation: 'failed' };
    }
  }

  private async revokeToken(
    endpoint: URL,
    token: string,
    hint: 'refresh_token' | 'access_token',
    clientInformation: StoredOAuthClientInformation,
    supportedMethods: unknown[],
  ): Promise<void> {
    const clientId = clientInformation.client_id;
    const clientSecret = clientInformation.client_secret;
    const authMethod = readProperty(
      clientInformation,
      'token_endpoint_auth_method',
    );
    if (!clientId || !clientSecret || !authMethod || authMethod === 'none') {
      throw new Error(
        'INDmoney OAuth client cannot authenticate at the revocation endpoint',
      );
    }

    if (
      typeof authMethod !== 'string' ||
      !['client_secret_basic', 'client_secret_post'].includes(authMethod) ||
      !supportedMethods.includes(authMethod)
    ) {
      throw new Error(
        'INDmoney OAuth client authentication method is unsupported for revocation',
      );
    }

    const body = new URLSearchParams({ token, token_type_hint: hint });
    const headers = new Headers({
      'Content-Type': 'application/x-www-form-urlencoded',
    });
    if (authMethod === 'client_secret_basic') {
      const credentials = `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`;
      headers.set(
        'Authorization',
        `Basic ${Buffer.from(credentials).toString('base64')}`,
      );
    } else if (authMethod === 'client_secret_post') {
      body.set('client_id', clientId);
      body.set('client_secret', clientSecret);
    } else {
      throw new Error(
        'INDmoney OAuth client authentication method is unsupported',
      );
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error('INDmoney token revocation failed');
    }
  }

  private async setConnected(userId: string): Promise<void> {
    await this.connectionModel
      .updateOne(
        { userId },
        {
          $set: {
            status: 'CONNECTED',
            connectedAt: new Date(),
            lastAuthenticatedAt: new Date(),
          },
          $unset: { lastError: 1 },
        },
      )
      .exec();
  }

  private async markError(userId: string, message: string): Promise<void> {
    await this.connectionModel
      .updateOne(
        { userId },
        {
          $set: { status: 'ERROR', lastError: message },
          $unset: {
            oauthStateHash: 1,
            oauthStateExpiresAt: 1,
            encryptedCodeVerifier: 1,
          },
        },
      )
      .exec();
  }

  private isEnabled(): boolean {
    return this.configService.get<string>('INDMONEY_MCP_ENABLED') === 'true';
  }

  private assertEnabled(): void {
    if (!this.isEnabled()) {
      throw new ServiceUnavailableException(
        'INDmoney integration is not enabled on this server.',
      );
    }
  }

  private getEndpoint(): string {
    return (
      this.configService.get<string>('INDMONEY_MCP_ENDPOINT') ??
      DEFAULT_ENDPOINT
    );
  }

  private getUsdToInrRate(): number {
    const configuredRate = Number(
      this.configService.get<string>('INDMONEY_USD_TO_INR_RATE'),
    );
    return Number.isFinite(configuredRate) && configuredRate > 0
      ? configuredRate
      : 83;
  }
}

function readProperty(value: object, key: string): unknown {
  return (value as Record<string, unknown>)[key];
}

function getSupportedAssetTypes(inputSchema: unknown): string[] {
  if (!isRecord(inputSchema) || !isRecord(inputSchema.properties)) return [];

  const assetTypeSchema = inputSchema.properties.asset_type;
  if (!isRecord(assetTypeSchema)) {
    return [];
  }

  const allowedAssetTypes = assetTypeSchema.enum;
  if (!Array.isArray(allowedAssetTypes)) return [];

  return PORTFOLIO_ASSET_TYPES.filter((assetType) =>
    allowedAssetTypes.includes(assetType),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function normalizeAssetSnapshot(value: unknown): IndmoneyAssetSnapshot {
  if (
    !isRecord(value) ||
    typeof value.assetType !== 'string' ||
    !('result' in value)
  ) {
    throw new ServiceUnavailableException(
      'The saved INDmoney snapshot could not be read.',
    );
  }

  const result = findHoldingsPayload(value.result);
  const summary =
    result && isRecord(result.asset_summary) ? result.asset_summary : undefined;
  const holdings =
    result && Array.isArray(result.holdings)
      ? result.holdings.filter(isRecord).map(normalizeHolding)
      : [];
  const dataAvailable = result !== undefined;

  return {
    assetType: value.assetType,
    dataAvailable,
    ...(!dataAvailable
      ? { responseShape: describePayloadShape(value.result) }
      : {}),
    ...(summary
      ? {
          totalValueInr: numericField(summary, 'total_value'),
          investedInr: numericField(summary, 'invested'),
          oneDayChangeInr: numericField(summary, 'one_day_change'),
          totalValueUsd: numericField(summary, 'total_value_usd'),
          investedUsd: numericField(summary, 'invested_usd'),
          oneDayChangeUsd: numericField(summary, 'one_day_change_usd'),
        }
      : {}),
    holdings,
  };
}

function normalizeHolding(
  holding: Record<string, unknown>,
  index: number,
): IndmoneyHoldingSnapshot {
  const investmentCode = textField(holding, 'investment_code');
  return {
    label: findHoldingLabel(holding, investmentCode, index),
    ...(investmentCode ? { investmentCode } : {}),
    ...(textField(holding, 'broker')
      ? { broker: textField(holding, 'broker') }
      : {}),
    ...(numericField(holding, 'quantity') !== undefined
      ? { quantity: numericField(holding, 'quantity') }
      : {}),
    ...(numericField(holding, 'unit_price') !== undefined
      ? { unitPrice: numericField(holding, 'unit_price') }
      : {}),
    ...(numericField(holding, 'holding_percent') !== undefined
      ? { holdingPercent: numericField(holding, 'holding_percent') }
      : {}),
    ...(numericField(holding, 'market_value') !== undefined
      ? { marketValueInr: numericField(holding, 'market_value') }
      : {}),
    ...(numericField(holding, 'invested_amount') !== undefined
      ? { investedAmountInr: numericField(holding, 'invested_amount') }
      : {}),
    ...(numericField(holding, 'one_day_change') !== undefined
      ? { oneDayChangeInr: numericField(holding, 'one_day_change') }
      : {}),
    ...(numericField(holding, 'current_value_usd') !== undefined
      ? { currentValueUsd: numericField(holding, 'current_value_usd') }
      : {}),
    ...(numericField(holding, 'invested_value_usd') !== undefined
      ? { investedValueUsd: numericField(holding, 'invested_value_usd') }
      : {}),
    ...(numericField(holding, 'one_day_change_usd') !== undefined
      ? { oneDayChangeUsd: numericField(holding, 'one_day_change_usd') }
      : {}),
  };
}

function findHoldingsPayload(
  value: unknown,
  depth = 0,
): Record<string, unknown> | undefined {
  if (depth > 8) return undefined;

  if (typeof value === 'string') {
    const parsed = parseJsonText(value);
    return parsed === undefined
      ? undefined
      : findHoldingsPayload(parsed, depth + 1);
  }

  if (isUnknownArray(value)) {
    for (const item of value) {
      const payload = findHoldingsPayload(item, depth + 1);
      if (payload) return payload;
    }
    return undefined;
  }

  if (!isRecord(value)) return undefined;
  if (isRecord(value.asset_summary) || Array.isArray(value.holdings)) {
    return value;
  }

  for (const key of [
    'data',
    'result',
    'output',
    'response',
    'payload',
    'structuredContent',
    'content',
    'text',
  ]) {
    if (!(key in value)) continue;
    const payload = findHoldingsPayload(value[key], depth + 1);
    if (payload) return payload;
  }
  return undefined;
}

function parseJsonText(value: string): unknown {
  const trimmed = value
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const candidate = extractJsonValue(trimmed);

  for (const text of [trimmed, candidate]) {
    if (!text) continue;
    try {
      const parsed: unknown = JSON.parse(text);
      return typeof parsed === 'string' ? parseJsonText(parsed) : parsed;
    } catch {
      continue;
    }
  }
  return undefined;
}

function extractJsonValue(value: string): string | undefined {
  const objectStart = value.indexOf('{');
  const arrayStart = value.indexOf('[');
  const start =
    objectStart < 0
      ? arrayStart
      : arrayStart < 0
        ? objectStart
        : Math.min(objectStart, arrayStart);
  if (start < 0) return undefined;

  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let index = start; index < value.length; index += 1) {
    const character = value[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }

    if (character === '"') {
      inString = true;
    } else if (character === '{' || character === '[') {
      stack.push(character === '{' ? '}' : ']');
    } else if (character === '}' || character === ']') {
      if (stack.pop() !== character) return undefined;
      if (stack.length === 0) return value.slice(start, index + 1);
    }
  }
  return undefined;
}

function describePayloadShape(value: unknown, depth = 0): string {
  if (depth >= 4) return 'depth limit';
  if (typeof value === 'string') return `text (${value.length} characters)`;
  if (isUnknownArray(value)) {
    const firstItem = value[0];
    return firstItem === undefined
      ? 'empty array'
      : `array (${value.length} items) -> ${describePayloadShape(firstItem, depth + 1)}`;
  }
  if (!isRecord(value)) return typeof value;

  const wrapperKeys = [
    'data',
    'result',
    'output',
    'response',
    'payload',
    'structuredContent',
    'content',
    'text',
  ];
  const wrapperKey = wrapperKeys.find((key) => key in value);
  if (wrapperKey) {
    return `object.${wrapperKey} -> ${describePayloadShape(value[wrapperKey], depth + 1)}`;
  }
  return `object (${Object.keys(value).length} fields)`;
}

function numericField(
  value: Record<string, unknown>,
  key: string,
): number | undefined {
  const field = value[key];
  if (typeof field === 'number') {
    return Number.isFinite(field) ? field : undefined;
  }
  if (typeof field === 'string' && field.trim().length > 0) {
    const parsed = Number(field);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function textField(
  value: Record<string, unknown>,
  key: string,
): string | undefined {
  const field = value[key];
  return typeof field === 'string' && field.trim().length > 0
    ? field
    : undefined;
}

function findHoldingLabel(
  holding: Record<string, unknown>,
  investmentCode: string | undefined,
  index: number,
): string {
  const nameKeys = [
    'name',
    'investment_name',
    'scheme_name',
    'fund_name',
    'stock_name',
    'company_name',
    'security_name',
    'instrument_name',
    'scrip_name',
    'issuer_name',
    'display_name',
    'asset_name',
    'company',
    'scheme',
    'fund',
    'security',
    'instrument',
    'product',
  ];
  const name = findNestedTextField(holding, nameKeys);
  if (name) return name;

  for (const key of ['symbol', 'ticker', 'scrip_code', 'instrument']) {
    const label = textField(holding, key);
    if (label) return label;
  }

  return investmentCode ?? `Holding ${index + 1}`;
}

function findNestedTextField(
  value: unknown,
  preferredKeys: string[],
  depth = 0,
): string | undefined {
  if (depth > 6) return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const nestedValue = findNestedTextField(item, preferredKeys, depth + 1);
      if (nestedValue) return nestedValue;
    }
    return undefined;
  }
  if (!isRecord(value)) return undefined;

  const preferred = new Set(
    preferredKeys.map((key) => key.toLowerCase().replace(/[^a-z0-9]/g, '')),
  );
  const entries = Object.entries(value);
  for (const [key, field] of entries) {
    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (
      preferred.has(normalizedKey) ||
      (normalizedKey.includes('name') && !normalizedKey.includes('code'))
    ) {
      const text = textField({ value: field }, 'value');
      if (text) return text.trim();
    }
  }

  for (const [, field] of entries) {
    if (isRecord(field) || Array.isArray(field)) {
      const nestedValue = findNestedTextField(field, preferredKeys, depth + 1);
      if (nestedValue) return nestedValue;
    }
  }
  return undefined;
}

function calculatePortfolioTotals(
  assets: IndmoneyAssetSnapshot[],
  usdToInrRate: number,
): { portfolioValueInr?: number; investedInr?: number; returnInr?: number } {
  let portfolioValueInr = 0;
  let hasPortfolioValue = false;
  let investedInr = 0;
  let hasInvestedValue = false;
  let returnInr = 0;
  let hasReturnValue = false;

  for (const asset of assets) {
    const summaryValueInr =
      asset.totalValueInr ??
      (asset.totalValueUsd !== undefined
        ? asset.totalValueUsd * usdToInrRate
        : undefined);
    const summaryInvestedInr =
      asset.investedInr ??
      (asset.investedUsd !== undefined
        ? asset.investedUsd * usdToInrRate
        : undefined);
    const valueInr = getAssetValueInr(asset, usdToInrRate);
    if (valueInr !== undefined) {
      portfolioValueInr += valueInr;
      hasPortfolioValue = true;
    }

    const assetInvestedInr =
      summaryInvestedInr ??
      (asset.investedUsd !== undefined
        ? asset.investedUsd * usdToInrRate
        : sumHoldingValues(
            asset.holdings,
            'investedAmountInr',
            'investedValueUsd',
            usdToInrRate,
          ));
    if (assetInvestedInr !== undefined) {
      investedInr += assetInvestedInr;
      hasInvestedValue = true;
    }

    if (summaryValueInr !== undefined && summaryInvestedInr !== undefined) {
      returnInr += summaryValueInr - summaryInvestedInr;
      hasReturnValue = true;
    } else {
      const holdingReturnInr = sumHoldingReturns(asset.holdings, usdToInrRate);
      if (holdingReturnInr !== undefined) {
        returnInr += holdingReturnInr;
        hasReturnValue = true;
      }
    }
  }

  return {
    ...(hasPortfolioValue ? { portfolioValueInr } : {}),
    ...(hasInvestedValue ? { investedInr } : {}),
    ...(hasReturnValue ? { returnInr } : {}),
  };
}

function getAssetValueInr(
  asset: IndmoneyAssetSnapshot,
  usdToInrRate: number,
): number | undefined {
  return (
    asset.totalValueInr ??
    (asset.totalValueUsd !== undefined
      ? asset.totalValueUsd * usdToInrRate
      : sumHoldingValues(
          asset.holdings,
          'marketValueInr',
          'currentValueUsd',
          usdToInrRate,
        ))
  );
}

function sumHoldingValues(
  holdings: IndmoneyHoldingSnapshot[],
  inrField: 'marketValueInr' | 'investedAmountInr',
  usdField: 'currentValueUsd' | 'investedValueUsd',
  usdToInrRate: number,
): number | undefined {
  let total = 0;
  let found = false;
  for (const holding of holdings) {
    if (holding[inrField] !== undefined) {
      total += holding[inrField];
      found = true;
    } else if (holding[usdField] !== undefined) {
      total += holding[usdField] * usdToInrRate;
      found = true;
    }
  }
  return found ? total : undefined;
}

function sumHoldingReturns(
  holdings: IndmoneyHoldingSnapshot[],
  usdToInrRate: number,
): number | undefined {
  let total = 0;
  let found = false;
  for (const holding of holdings) {
    if (
      holding.marketValueInr !== undefined &&
      holding.investedAmountInr !== undefined
    ) {
      total += holding.marketValueInr - holding.investedAmountInr;
      found = true;
    } else if (
      holding.currentValueUsd !== undefined &&
      holding.investedValueUsd !== undefined
    ) {
      total +=
        (holding.currentValueUsd - holding.investedValueUsd) * usdToInrRate;
      found = true;
    }
  }
  return found ? total : undefined;
}

function isUnapprovedRedirectUri(error: unknown): boolean {
  return (
    error instanceof RegistrationRejectedError &&
    /invalid_redirect_uri/.test(error.body ?? '')
  );
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 300) : 'unknown error';
}
