import { Model } from 'mongoose';
import { IndmoneyConnectionDocument } from './indmoney-connection.schema';
import { IndmoneyClientRegistrationDocument } from './indmoney-client-registration.schema';
import { IndmoneyEncryptionService } from './indmoney-encryption.service';
import {
  INDMONEY_CALLBACK_PATH,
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
});
