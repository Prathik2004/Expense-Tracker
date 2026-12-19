import { ConfigService } from '@nestjs/config';
import { Model } from 'mongoose';
import { Client } from '@modelcontextprotocol/client';
import { IndmoneyConnectionDocument } from './indmoney-connection.schema';
import { IndmoneyMcpClientService } from './indmoney-mcp-client.service';
import { IndmoneyEncryptionService } from './indmoney-encryption.service';
import { UserDocument } from '../../schemas/user.schema';
import {
  IndmoneyOAuthProvider,
  IndmoneyOAuthProviderFactory,
} from './indmoney-oauth.provider';

describe('INDmoney holdings sync', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('calls only the approved read-only holdings tool for the user account', async () => {
    const connection = { userId: 'user-id' };
    const updateCalls: Array<{
      filter: Record<string, unknown>;
      update: Record<string, unknown>;
      options?: Record<string, unknown>;
    }> = [];
    const findOneAndUpdate = jest.fn(
      (
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
        options?: Record<string, unknown>,
      ) => {
        updateCalls.push({ filter, update, options });
        return query(connection);
      },
    );
    const updateOne = jest.fn();
    const connectionModel = {
      findOneAndUpdate,
      updateOne,
      findOne: jest.fn().mockReturnValue(selectQuery(null)),
    } as unknown as Model<IndmoneyConnectionDocument>;
    const provider = {
      getAuthorizationUrl: jest.fn().mockReturnValue(undefined),
    } as unknown as IndmoneyOAuthProvider;
    const providerFactory = {
      create: jest.fn().mockReturnValue(provider),
    } as unknown as IndmoneyOAuthProviderFactory;
    const encrypt = jest.fn().mockReturnValue('encrypted-snapshot');
    const encryption = { encrypt } as unknown as IndmoneyEncryptionService;
    const findByIdAndUpdate = jest.fn().mockReturnValue(query({}));
    const userModel = { findByIdAndUpdate } as unknown as Model<UserDocument>;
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
      userModel,
    );
    const supportedAssetTypes = [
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
    ];

    jest.spyOn(Client.prototype, 'connect').mockResolvedValue(undefined);
    jest.spyOn(Client.prototype, 'close').mockResolvedValue(undefined);
    jest.spyOn(Client.prototype, 'listTools').mockResolvedValue({
      tools: [
        {
          name: 'networth_holdings',
          inputSchema: {
            type: 'object',
            properties: {
              asset_type: {
                enum: [...supportedAssetTypes, 'INSURANCE', 'RD'],
              },
            },
          },
          annotations: { readOnlyHint: true },
        },
      ],
    } as Awaited<ReturnType<Client['listTools']>>);
    const calledToolNames: string[] = [];
    const calledArguments: string[] = [];
    const callTool = jest
      .spyOn(Client.prototype, 'callTool')
      .mockImplementation((parameters) => {
        calledToolNames.push(parameters.name);
        const serializedArguments = JSON.stringify(parameters.arguments);
        if (serializedArguments === undefined) {
          throw new Error('Tool arguments could not be serialized');
        }
        calledArguments.push(serializedArguments);
        if (parameters.arguments?.asset_type === 'IND_STOCK') {
          return Promise.resolve({
            content: [],
            structuredContent: {
              asset_summary: { total_value: 1000, invested: 900 },
              holdings: [
                {
                  investment_code: 'RELIANCE',
                  stock_name: 'Reliance Industries',
                  market_value: 1000,
                },
              ],
            },
            isError: false,
          } as Awaited<ReturnType<Client['callTool']>>);
        }
        if (parameters.arguments?.asset_type === 'MF') {
          return Promise.resolve({
            content: [],
            structuredContent: {
              asset_summary: { total_value: 2000, invested: 1500 },
              holdings: [
                {
                  investment_code: '5536',
                  fund_details: { display_name: 'Example Equity Fund' },
                  market_value: 2000,
                },
              ],
            },
            isError: false,
          } as Awaited<ReturnType<Client['callTool']>>);
        }
        return Promise.resolve({
          content: [],
          structuredContent: { holdings: [] },
          isError: false,
        } as Awaited<ReturnType<Client['callTool']>>);
      });

    const result = await service.syncHoldings('user-id');

    expect(result.assetTypesSynced).toEqual(supportedAssetTypes);
    expect(result.portfolioValueInr).toBe(3000);
    expect(result.investedInr).toBe(2400);
    expect(result.returnInr).toBe(600);
    expect(callTool).toHaveBeenCalledTimes(supportedAssetTypes.length);
    expect(calledToolNames).toEqual(
      supportedAssetTypes.map(() => 'networth_holdings'),
    );
    expect(calledArguments).toEqual(
      supportedAssetTypes.map((asset_type) => JSON.stringify({ asset_type })),
    );
    expect(encrypt).toHaveBeenCalledTimes(1);
    expect(updateCalls[1]).toMatchObject({
      filter: { userId: 'user-id', status: 'SYNCING' },
      update: {
        $set: {
          status: 'CONNECTED',
          lastSyncStatus: 'SUCCESS',
          encryptedHoldingsSnapshot: 'encrypted-snapshot',
        },
      },
      options: { returnDocument: 'after' },
    });
    expect(updateOne).not.toHaveBeenCalled();
    expect(findByIdAndUpdate).toHaveBeenCalledWith(
      'user-id',
      { $set: { portfolioValue: 3000 } },
      { new: true },
    );
  });

  it('fails closed without executing the tool when it is not marked read-only', async () => {
    const findOneAndUpdate = jest
      .fn()
      .mockReturnValue(query({ userId: 'user-id' }));
    const updateOne = jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue({}) });
    const connectionModel = {
      findOneAndUpdate,
      updateOne,
      findOne: jest.fn().mockReturnValue(selectQuery(null)),
    } as unknown as Model<IndmoneyConnectionDocument>;
    const provider = {
      getAuthorizationUrl: jest.fn().mockReturnValue(undefined),
    } as unknown as IndmoneyOAuthProvider;
    const providerFactory = {
      create: jest.fn().mockReturnValue(provider),
    } as unknown as IndmoneyOAuthProviderFactory;
    const encrypt = jest.fn();
    const encryption = { encrypt } as unknown as IndmoneyEncryptionService;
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

    jest.spyOn(Client.prototype, 'connect').mockResolvedValue(undefined);
    jest.spyOn(Client.prototype, 'close').mockResolvedValue(undefined);
    jest.spyOn(Client.prototype, 'listTools').mockResolvedValue({
      tools: [
        {
          name: 'networth_holdings',
          inputSchema: {
            type: 'object',
            properties: {
              asset_type: { enum: ['IND_STOCK'] },
            },
          },
          annotations: { readOnlyHint: false },
        },
      ],
    } as Awaited<ReturnType<Client['listTools']>>);
    const callTool = jest.spyOn(Client.prototype, 'callTool');

    await expect(service.syncHoldings('user-id')).rejects.toThrow(
      'Could not fetch INDmoney holdings. No INDmoney changes were made; please retry.',
    );

    expect(callTool).not.toHaveBeenCalled();
    expect(encrypt).not.toHaveBeenCalled();
    expect(updateOne).toHaveBeenCalled();
  });

  it('returns normalized values from the encrypted snapshot without combining currencies', async () => {
    const encryptedHoldingsSnapshot = 'encrypted-snapshot';
    const findOne = jest.fn().mockReturnValue({
      lean: () => ({
        exec: jest.fn().mockResolvedValue({ encryptedHoldingsSnapshot }),
      }),
    });
    const connectionModel = {
      findOne,
    } as unknown as Model<IndmoneyConnectionDocument>;
    const decrypt = jest.fn().mockReturnValue({
      syncedAt: '2026-11-30T11:38:55.066Z',
      assets: [
        {
          assetType: 'US_STOCK',
          result: {
            asset_summary: {
              total_value: 8250,
              invested: 8000,
              total_value_usd: 100,
              invested_usd: 95,
            },
            holdings: [
              {
                investment_code: 'ACME',
                market_value: 8250,
                current_value_usd: 100,
              },
            ],
          },
        },
        {
          assetType: 'MF',
          result: {
            content: [
              {
                type: 'text',
                text: 'Holdings data:\n```json\n{"data":{"asset_summary":{"total_value":1500,"invested":1200},"holdings":[{"investment_code":"MF001","fund_details":{"display_name":"Example Mutual Fund"},"market_value":1500}]}}\n```',
              },
            ],
          },
        },
        {
          assetType: 'US_ETF',
          result: {
            asset_summary: {
              total_value_usd: 100,
              invested_usd: 95,
            },
            holdings: [],
          },
        },
        {
          assetType: 'BOND',
          result: {
            content: [{ type: 'text', text: 'Not structured JSON' }],
          },
        },
      ],
    });
    const service = new IndmoneyMcpClientService(
      connectionModel,
      {} as IndmoneyOAuthProviderFactory,
      { get: jest.fn().mockReturnValue(undefined) } as unknown as ConfigService,
      { decrypt } as unknown as IndmoneyEncryptionService,
    );

    const snapshot = await service.getHoldingsSnapshot('user-id');

    expect(decrypt).toHaveBeenCalledWith(encryptedHoldingsSnapshot);
    expect(snapshot?.portfolioValueInr).toBe(18050);
    expect(snapshot?.investedInr).toBe(17085);
    expect(snapshot?.returnInr).toBe(965);
    expect(snapshot?.assets[0]).toEqual({
      assetType: 'US_STOCK',
      dataAvailable: true,
      allocationValueInr: 8250,
      totalValueInr: 8250,
      investedInr: 8000,
      totalValueUsd: 100,
      investedUsd: 95,
      holdings: [
        {
          label: 'ACME',
          investmentCode: 'ACME',
          marketValueInr: 8250,
          currentValueUsd: 100,
        },
      ],
    });
    expect(snapshot?.assets[1]).toEqual({
      assetType: 'MF',
      dataAvailable: true,
      allocationValueInr: 1500,
      totalValueInr: 1500,
      investedInr: 1200,
      holdings: [
        {
          label: 'Example Mutual Fund',
          investmentCode: 'MF001',
          marketValueInr: 1500,
        },
      ],
    });
    expect(snapshot?.assets[2].allocationValueInr).toBe(8300);
    expect(snapshot?.assets[3].dataAvailable).toBe(false);
    expect(snapshot?.assets[3].responseShape).toContain('object.content');
  });
});

function query<T>(value: T) {
  return { exec: jest.fn().mockResolvedValue(value) };
}

function selectQuery<T>(value: T) {
  return { select: () => ({ lean: () => query(value) }) };
}
