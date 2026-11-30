import { ConfigService } from '@nestjs/config';
import { Model } from 'mongoose';
import { IndmoneyConnectionDocument } from './indmoney-connection.schema';
import { IndmoneyMcpClientService } from './indmoney-mcp-client.service';
import { IndmoneyEncryptionService } from './indmoney-encryption.service';
import {
  IndmoneyOAuthProvider,
  IndmoneyOAuthProviderFactory,
} from './indmoney-oauth.provider';

describe('IndmoneyMcpClientService', () => {
  it('atomically consumes a valid OAuth state before validating the code', async () => {
    const execClaim = jest.fn().mockResolvedValue({ userId: 'user-id' });
    const findOneAndUpdate = jest.fn(
      (
        _filter: {
          oauthStateHash: string;
          oauthStateExpiresAt: { $gt: Date };
        },
        _update: { $unset: Record<string, number> },
        _options: { returnDocument: 'after' },
      ) => {
        void _filter;
        void _update;
        void _options;
        return { exec: execClaim };
      },
    );
    const updateOne = jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue({}) });
    const connectionModel = {
      findOneAndUpdate,
      updateOne,
    } as unknown as Model<IndmoneyConnectionDocument>;
    const providerFactory = {} as IndmoneyOAuthProviderFactory;
    const encryption = {} as IndmoneyEncryptionService;
    const configService = {
      get: jest.fn((key: string) =>
        key === 'INDMONEY_MCP_ENABLED' ? 'true' : undefined,
      ),
    } as unknown as ConfigService;
    const service = new IndmoneyMcpClientService(
      connectionModel,
      providerFactory,
      configService,
      encryption,
    );
    const state = 'valid-oauth-state';

    await expect(service.completeAuthorization(state)).rejects.toThrow(
      'INDmoney authorization failed. Please try connecting again.',
    );

    expect(findOneAndUpdate).toHaveBeenCalledTimes(1);
    const [filter, claim, options] = findOneAndUpdate.mock.calls[0];
    expect(filter.oauthStateHash).toBe(IndmoneyOAuthProvider.hashState(state));
    expect(filter.oauthStateExpiresAt.$gt).toBeInstanceOf(Date);
    expect(claim).toEqual({
      $unset: { oauthStateHash: 1, oauthStateExpiresAt: 1 },
    });
    expect(options).toEqual({ returnDocument: 'after' });
    expect(updateOne).toHaveBeenCalledWith(
      { userId: 'user-id' },
      {
        $set: {
          status: 'ERROR',
          lastError:
            'INDmoney authorization failed. Please try connecting again.',
        },
        $unset: {
          oauthStateHash: 1,
          oauthStateExpiresAt: 1,
          encryptedCodeVerifier: 1,
        },
      },
    );
  });
});
