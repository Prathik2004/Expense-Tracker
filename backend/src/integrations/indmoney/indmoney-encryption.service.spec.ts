import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { randomBytes } from 'crypto';
import { IndmoneyEncryptionService } from './indmoney-encryption.service';

describe('IndmoneyEncryptionService', () => {
  let module: TestingModule;
  let service: IndmoneyEncryptionService;

  const createService = async (key?: string) => {
    module = await Test.createTestingModule({
      providers: [
        IndmoneyEncryptionService,
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue(key) },
        },
      ],
    }).compile();
    service = module.get(IndmoneyEncryptionService);
  };

  afterEach(async () => {
    await module?.close();
  });

  it('encrypts credentials with a randomized authenticated envelope', async () => {
    const key = randomBytes(32).toString('base64');
    await createService(key);
    const credentials = {
      access_token: 'sensitive-token',
      refresh_token: 'refresh',
    };

    const first = service.encrypt(credentials);
    const second = service.encrypt(credentials);

    expect(first).not.toContain(credentials.access_token);
    expect(first).not.toBe(second);
    expect(service.decrypt(first)).toEqual(credentials);
  });

  it('rejects tampered ciphertext', async () => {
    await createService(randomBytes(32).toString('base64'));
    const parts = service.encrypt({ token: 'value' }).split('.');
    const tag = Buffer.from(parts[2], 'base64url');
    tag[0] ^= 1;
    parts[2] = tag.toString('base64url');

    expect(() => service.decrypt(parts.join('.'))).toThrow();
  });

  it('requires a valid 32-byte encryption key', async () => {
    await createService('not-a-valid-key');

    expect(() => service.validateConfiguration()).toThrow(
      'INTEGRATION_ENCRYPTION_KEY must be a valid base64-encoded 32-byte key',
    );
  });
});
