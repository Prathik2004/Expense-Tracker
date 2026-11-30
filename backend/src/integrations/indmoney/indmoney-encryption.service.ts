import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

@Injectable()
export class IndmoneyEncryptionService {
  constructor(private readonly configService: ConfigService) {}

  validateConfiguration(): void {
    this.getKey();
  }

  encrypt(value: unknown): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.getKey(), iv);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(value), 'utf8'),
      cipher.final(),
    ]);

    return [
      'v1',
      iv.toString('base64url'),
      cipher.getAuthTag().toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.');
  }

  decrypt<T>(value: string): T {
    const [version, encodedIv, encodedTag, encodedCiphertext, extra] =
      value.split('.');
    if (
      version !== 'v1' ||
      !encodedIv ||
      !encodedTag ||
      !encodedCiphertext ||
      extra
    ) {
      throw new Error(
        'Stored INDmoney credentials have an unsupported encryption format',
      );
    }

    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.getKey(),
      Buffer.from(encodedIv, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(encodedTag, 'base64url'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(encodedCiphertext, 'base64url')),
      decipher.final(),
    ]);

    return JSON.parse(plaintext.toString('utf8')) as T;
  }

  private getKey(): Buffer {
    const encodedKey = this.configService.get<string>(
      'INTEGRATION_ENCRYPTION_KEY',
    );
    if (!encodedKey) {
      throw new Error(
        'INTEGRATION_ENCRYPTION_KEY must be configured when INDmoney integration is enabled',
      );
    }

    const key = Buffer.from(encodedKey, 'base64');
    const normalizedInput = encodedKey.replace(/=+$/, '');
    const normalizedKey = key.toString('base64').replace(/=+$/, '');
    if (key.length !== 32 || normalizedKey !== normalizedInput) {
      throw new Error(
        'INTEGRATION_ENCRYPTION_KEY must be a valid base64-encoded 32-byte key',
      );
    }

    return key;
  }
}
