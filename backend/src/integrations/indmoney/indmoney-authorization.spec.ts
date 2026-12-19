import { auth, RegistrationRejectedError } from '@modelcontextprotocol/client';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Model } from 'mongoose';
import { IndmoneyConnectionDocument } from './indmoney-connection.schema';
import { IndmoneyEncryptionService } from './indmoney-encryption.service';
import { IndmoneyMcpClientService } from './indmoney-mcp-client.service';
import {
  IndmoneyOAuthProvider,
  IndmoneyOAuthProviderFactory,
} from './indmoney-oauth.provider';
import { INDMONEY_LOOPBACK_REDIRECT_URI } from './indmoney-urls';

jest.mock('@modelcontextprotocol/client', () => {
  const actual: Record<string, unknown> = jest.requireActual(
    '@modelcontextprotocol/client',
  );
  return { ...actual, auth: jest.fn() };
});

const authMock = auth as jest.MockedFunction<typeof auth>;
const PROD_CALLBACK = 'https://api.example.com/integrations/indmoney/callback';
const AUTHORIZE_URL = 'https://mcp.indmoney.com/authorize?client_id=c';

function exec<T>(value: T) {
  return { exec: jest.fn().mockResolvedValue(value) };
}

function setup(stored: Record<string, unknown> | null = null) {
  const updateOne = jest.fn().mockReturnValue(exec({}));
  const findOneAndUpdate = jest.fn().mockReturnValue(exec(stored));
  const connectionModel = {
    updateOne,
    findOneAndUpdate,
  } as unknown as Model<IndmoneyConnectionDocument>;
  const create = jest.fn(
    (_userId: string, redirectUri?: string) =>
      ({
        redirectUrl: redirectUri,
        getAuthorizationUrl: () => new URL(AUTHORIZE_URL),
      }) as unknown as IndmoneyOAuthProvider,
  );
  const providerFactory = {
    create,
  } as unknown as IndmoneyOAuthProviderFactory;
  const values: Record<string, string> = {
    INDMONEY_MCP_ENABLED: 'true',
    NODE_ENV: 'production',
    INDMONEY_REDIRECT_URI: PROD_CALLBACK,
  };
  const configService = {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
  const service = new IndmoneyMcpClientService(
    connectionModel,
    providerFactory,
    configService,
    {} as IndmoneyEncryptionService,
  );
  return { service, updateOne, findOneAndUpdate, create };
}

describe('INDmoney authorization', () => {
  beforeEach(() => authMock.mockReset());

  it('uses the configured public callback when INDmoney approves it', async () => {
    authMock.mockResolvedValue('REDIRECT');
    const { service, create, updateOne } = setup();

    await expect(service.beginAuthorization('user-id')).resolves.toEqual({
      authorizationUrl: AUTHORIZE_URL,
      completion: 'redirect',
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith('user-id', PROD_CALLBACK);
    expect(updateOne).toHaveBeenCalledWith(
      { userId: 'user-id' },
      { $set: { oauthRedirectUri: PROD_CALLBACK } },
    );
  });

  it('falls back to the loopback callback when INDmoney rejects the public one', async () => {
    authMock
      .mockRejectedValueOnce(
        new RegistrationRejectedError({
          status: 400,
          body: '{"error":"invalid_redirect_uri","error_description":"Unapproved redirect URI"}',
          submittedMetadata: { redirect_uris: [PROD_CALLBACK] },
        }),
      )
      .mockResolvedValueOnce('REDIRECT');
    const { service, create, updateOne } = setup();

    await expect(service.beginAuthorization('user-id')).resolves.toEqual({
      authorizationUrl: AUTHORIZE_URL,
      completion: 'paste',
    });
    expect(create.mock.calls.map((call) => call[1])).toEqual([
      PROD_CALLBACK,
      INDMONEY_LOOPBACK_REDIRECT_URI,
    ]);
    expect(updateOne).toHaveBeenCalledWith(
      { userId: 'user-id' },
      { $set: { oauthRedirectUri: INDMONEY_LOOPBACK_REDIRECT_URI } },
    );
  });

  it('does not fall back for other failures', async () => {
    authMock.mockRejectedValue(new Error('network down'));
    const { service, create } = setup();

    await expect(service.beginAuthorization('user-id')).rejects.toThrow(
      'INDmoney authorization failed',
    );
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('completes a pasted callback only for the signed-in user, with the stored callback', async () => {
    authMock.mockResolvedValue('AUTHORIZED');
    const { service, findOneAndUpdate, create } = setup({
      _id: 'connection-id',
      userId: 'user-id',
      oauthRedirectUri: INDMONEY_LOOPBACK_REDIRECT_URI,
    });

    await expect(
      service.completeFromPastedCallback(
        'user-id',
        `${INDMONEY_LOOPBACK_REDIRECT_URI}?code=the-code&state=the-state&iss=https%3A%2F%2Fmcp.indmoney.com%2F`,
      ),
    ).resolves.toBe('connected');

    const filter = (
      findOneAndUpdate.mock.calls[0] as [Record<string, unknown>]
    )[0];
    expect(filter.oauthStateHash).toBe(
      IndmoneyOAuthProvider.hashState('the-state'),
    );
    expect(filter.userId).toBe('user-id');
    expect(create).toHaveBeenCalledWith(
      'user-id',
      INDMONEY_LOOPBACK_REDIRECT_URI,
    );
    expect(authMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        authorizationCode: 'the-code',
        iss: 'https://mcp.indmoney.com/',
      }),
    );
  });

  it('answers an expired or reused pasted address with 400, not 401', async () => {
    const { service } = setup(null);

    await expect(
      service.completeFromPastedCallback(
        'user-id',
        `${INDMONEY_LOOPBACK_REDIRECT_URI}?code=c&state=used-state`,
      ),
    ).rejects.toThrow('That address has expired or was already used');
  });

  it('rejects a pasted address that is not a callback', async () => {
    const { service } = setup();

    await expect(
      service.completeFromPastedCallback('user-id', 'https://example.com/'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
