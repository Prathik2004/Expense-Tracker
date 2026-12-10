import { ConfigService } from '@nestjs/config';
import { getJwtSecret } from './jwt-secret';

const configWith = (value: string | undefined) =>
  ({ get: () => value }) as unknown as ConfigService;

describe('getJwtSecret', () => {
  it.each([
    undefined,
    '',
    '   ',
    'secret',
    'SECRET',
    'generate-a-long-random-secret',
  ])('refuses %p', (value) => {
    expect(() => getJwtSecret(configWith(value))).toThrow(/JWT_SECRET/);
  });

  it('returns a strong secret, trimmed', () => {
    const secret = 'x'.repeat(40);
    expect(getJwtSecret(configWith(`  ${secret}  `))).toBe(secret);
  });

  it('allows a short but non-default secret', () => {
    expect(getJwtSecret(configWith('short-but-custom'))).toBe(
      'short-but-custom',
    );
  });
});
