import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const WEAK_SECRETS = new Set([
  'secret',
  'changeme',
  'change-me',
  'password',
  'jwt_secret',
  'jwt-secret',
  'generate-a-long-random-secret',
]);
const RECOMMENDED_MIN_LENGTH = 32;
let warnedShortSecret = false;

/**
 * Returns the JWT signing secret, refusing to run with a missing or
 * well-known value. A default here would let anyone forge login tokens.
 */
export function getJwtSecret(config: ConfigService): string {
  const secret = config.get<string>('JWT_SECRET')?.trim();
  if (!secret || WEAK_SECRETS.has(secret.toLowerCase())) {
    throw new Error(
      'JWT_SECRET must be set to a long random value. Generate one with: ' +
        `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"`,
    );
  }
  if (secret.length < RECOMMENDED_MIN_LENGTH && !warnedShortSecret) {
    warnedShortSecret = true;
    new Logger('JwtSecret').warn(
      `JWT_SECRET is shorter than ${RECOMMENDED_MIN_LENGTH} characters; use a longer random value.`,
    );
  }
  return secret;
}
