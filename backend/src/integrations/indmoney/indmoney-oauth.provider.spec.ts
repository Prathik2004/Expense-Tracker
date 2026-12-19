import { Model } from 'mongoose';
import { IndmoneyConnectionDocument } from './indmoney-connection.schema';
import { IndmoneyClientRegistrationDocument } from './indmoney-client-registration.schema';
import { IndmoneyEncryptionService } from './indmoney-encryption.service';
import {
  INDMONEY_CALLBACK_PATH,
  INDMONEY_ISSUER,
  IndmoneyOAuthProvider,
} from './indmoney-oauth.provider';

describe('IndmoneyOAuthProvider', () => {
  const callbackUrl = `https://api.example.test${INDMONEY_CALLBACK_PATH}`;
  let provider: IndmoneyOAuthProvider;

  beforeEach(() => {
    provider = new IndmoneyOAuthProvider(
      'user-id',
      callbackUrl,
      {} as unknown as Model<IndmoneyConnectionDocument>,
      {} as unknown as Model<IndmoneyClientRegistrationDocument>,
      {} as unknown as IndmoneyEncryptionService,
    );
  });

  it('hashes OAuth state instead of persisting the raw value', () => {
    const state = 'random-oauth-state';
    const hash = IndmoneyOAuthProvider.hashState(state);

    expect(hash).not.toBe(state);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('requests the advertised client_secret_post token authentication method', () => {
    expect(provider.clientMetadata.token_endpoint_auth_method).toBe(
      'client_secret_post',
    );
  });

  it('accepts only INDmoney authorization redirects', () => {
    expect(() =>
      provider.redirectToAuthorization(
        new URL('https://attacker.example/authorize'),
      ),
    ).toThrow('INDmoney returned an unexpected authorization URL');

    expect(() =>
      provider.redirectToAuthorization(
        new URL('https://mcp.indmoney.com/authorize'),
      ),
    ).not.toThrow();
  });

  it('binds resource authorization to the exact official MCP endpoint', async () => {
    await expect(
      provider.validateResourceURL('https://mcp.indmoney.com/mcp'),
    ).resolves.toEqual(new URL('https://mcp.indmoney.com/mcp'));

    await expect(
      provider.validateResourceURL(
        'https://mcp.indmoney.com/mcp',
        'https://attacker.example/mcp',
      ),
    ).rejects.toThrow(
      'INDmoney resource metadata does not match the configured MCP endpoint',
    );
  });

  describe('client registration', () => {
    const encryption = {
      encrypt: (value: unknown) => JSON.stringify(value),
      decrypt: (value: string): unknown => JSON.parse(value),
    } as unknown as IndmoneyEncryptionService;
    const context = { issuer: INDMONEY_ISSUER };

    function providerWith(stored: Record<string, unknown> | null) {
      const findOne = jest.fn().mockReturnValue({
        lean: () => ({
          exec: () =>
            Promise.resolve(
              stored && {
                encryptedClientInformation: JSON.stringify(stored),
              },
            ),
        }),
      });
      const findOneAndUpdate = jest
        .fn()
        .mockReturnValue({ exec: () => Promise.resolve({}) });
      const deleteOne = jest
        .fn()
        .mockReturnValue({ exec: () => Promise.resolve({}) });
      const registrationModel = {
        findOne,
        findOneAndUpdate,
        deleteOne,
      } as unknown as Model<IndmoneyClientRegistrationDocument>;
      const connectionModel = {
        updateOne: jest
          .fn()
          .mockReturnValue({ exec: () => Promise.resolve({}) }),
      } as unknown as Model<IndmoneyConnectionDocument>;
      return {
        findOne,
        findOneAndUpdate,
        deleteOne,
        provider: new IndmoneyOAuthProvider(
          'user-id',
          callbackUrl,
          connectionModel,
          registrationModel,
          encryption,
        ),
      };
    }

    it('registers the configured callback as the only redirect URI', () => {
      expect(provider.redirectUrl).toBe(callbackUrl);
      expect(provider.clientMetadata.redirect_uris).toEqual([callbackUrl]);
    });

    it('looks up the stored client by issuer and configured callback', async () => {
      const { provider, findOne } = providerWith({
        client_id: 'prod-client',
        redirect_uris: [callbackUrl],
      });

      await expect(provider.clientInformation(context)).resolves.toMatchObject({
        client_id: 'prod-client',
      });
      expect(findOne).toHaveBeenCalledWith({
        issuer: INDMONEY_ISSUER,
        redirectUri: callbackUrl,
      });
    });

    it('re-registers when the stored client was registered for another callback', async () => {
      const { provider } = providerWith({
        client_id: 'localhost-client',
        redirect_uris: [`http://localhost:3001${INDMONEY_CALLBACK_PATH}`],
      });

      await expect(
        provider.clientInformation(context),
      ).resolves.toBeUndefined();
    });

    it('saves and invalidates only the registration for its own callback', async () => {
      const { provider, findOneAndUpdate, deleteOne } = providerWith(null);

      await provider.saveClientInformation({ client_id: 'new' }, context);
      expect(findOneAndUpdate).toHaveBeenCalledWith(
        { issuer: INDMONEY_ISSUER, redirectUri: callbackUrl },
        expect.anything(),
        expect.anything(),
      );

      await provider.invalidateCredentials('client');
      expect(deleteOne).toHaveBeenCalledWith({
        issuer: INDMONEY_ISSUER,
        redirectUri: callbackUrl,
      });
    });
  });
});
