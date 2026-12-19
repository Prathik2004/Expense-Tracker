import { ConfigService } from '@nestjs/config';
import { IndmoneyConfigValidator } from './indmoney-config.validator';
import { IndmoneyEncryptionService } from './indmoney-encryption.service';
import {
  buildIndmoneyFrontendRedirect,
  completionModeFor,
  INDMONEY_LOOPBACK_REDIRECT_URI,
  parseIndmoneyCallbackUrl,
  resolveFrontendUrl,
  resolveIndmoneyRedirectUri,
} from './indmoney-urls';

function config(values: Record<string, string | undefined>): ConfigService {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

const PROD_CALLBACK = 'https://api.example.com/integrations/indmoney/callback';
const DEV_CALLBACK = 'http://localhost:3001/integrations/indmoney/callback';

describe('INDmoney URL configuration', () => {
  describe('buildIndmoneyFrontendRedirect', () => {
    it('sends users back to the configured public frontend in production', () => {
      expect(
        buildIndmoneyFrontendRedirect(
          config({
            NODE_ENV: 'production',
            FRONTEND_URL: 'https://app.example.com',
          }),
          'connected',
        ),
      ).toBe(
        'https://app.example.com/settings/integrations?indmoney=connected',
      );
    });

    it('ignores a trailing slash or path on FRONTEND_URL', () => {
      expect(
        buildIndmoneyFrontendRedirect(
          config({ FRONTEND_URL: 'https://app.example.com/' }),
          'error',
        ),
      ).toBe('https://app.example.com/settings/integrations?indmoney=error');
    });

    it('keeps localhost working in development', () => {
      expect(
        buildIndmoneyFrontendRedirect(
          config({ FRONTEND_URL: 'http://localhost:3000' }),
          'cancelled',
        ),
      ).toBe('http://localhost:3000/settings/integrations?indmoney=cancelled');
      expect(buildIndmoneyFrontendRedirect(config({}), 'connected')).toBe(
        'http://localhost:3000/settings/integrations?indmoney=connected',
      );
    });

    it('never falls back to localhost in production', () => {
      expect(() =>
        buildIndmoneyFrontendRedirect(
          config({ NODE_ENV: 'production' }),
          'connected',
        ),
      ).toThrow('FRONTEND_URL is required in production');
    });
  });

  describe('resolveFrontendUrl', () => {
    it.each([
      'http://localhost:3000',
      'https://localhost:3000',
      'https://127.0.0.1',
      'https://[::1]:3000',
      'https://app.localhost',
    ])('rejects %s in production', (value) => {
      expect(() =>
        resolveFrontendUrl(
          config({ NODE_ENV: 'production', FRONTEND_URL: value }),
        ),
      ).toThrow(/FRONTEND_URL must/);
    });

    it('rejects plain HTTP in production', () => {
      expect(() =>
        resolveFrontendUrl(
          config({
            NODE_ENV: 'production',
            FRONTEND_URL: 'http://app.example.com',
          }),
        ),
      ).toThrow('FRONTEND_URL must use HTTPS in production');
    });

    it('rejects a value that is not an absolute URL', () => {
      expect(() =>
        resolveFrontendUrl(config({ FRONTEND_URL: 'app.example.com' })),
      ).toThrow('FRONTEND_URL must be an absolute URL');
    });
  });

  describe('resolveIndmoneyRedirectUri', () => {
    it('returns the configured public callback in production', () => {
      expect(
        resolveIndmoneyRedirectUri(
          config({
            NODE_ENV: 'production',
            INDMONEY_REDIRECT_URI: PROD_CALLBACK,
          }),
        ),
      ).toBe(PROD_CALLBACK);
    });

    it('allows a localhost callback in development', () => {
      expect(
        resolveIndmoneyRedirectUri(
          config({ INDMONEY_REDIRECT_URI: DEV_CALLBACK }),
        ),
      ).toBe(DEV_CALLBACK);
    });

    it('allows a loopback callback in production (INDmoney only approves loopback)', () => {
      expect(
        resolveIndmoneyRedirectUri(
          config({
            NODE_ENV: 'production',
            INDMONEY_REDIRECT_URI: INDMONEY_LOOPBACK_REDIRECT_URI,
          }),
        ),
      ).toBe(INDMONEY_LOOPBACK_REDIRECT_URI);
    });

    it('rejects a public plain-HTTP callback in production', () => {
      expect(() =>
        resolveIndmoneyRedirectUri(
          config({
            NODE_ENV: 'production',
            INDMONEY_REDIRECT_URI:
              'http://api.example.com/integrations/indmoney/callback',
          }),
        ),
      ).toThrow('INDMONEY_REDIRECT_URI must use HTTPS in production');
    });

    it('rejects a missing value, wrong path, or query string', () => {
      expect(() => resolveIndmoneyRedirectUri(config({}))).toThrow(
        'INDMONEY_REDIRECT_URI is required',
      );
      expect(() =>
        resolveIndmoneyRedirectUri(
          config({ INDMONEY_REDIRECT_URI: 'https://api.example.com/callback' }),
        ),
      ).toThrow('must be an absolute URL ending in');
      expect(() =>
        resolveIndmoneyRedirectUri(
          config({ INDMONEY_REDIRECT_URI: `${PROD_CALLBACK}?x=1` }),
        ),
      ).toThrow('must be an absolute URL ending in');
    });
  });

  describe('IndmoneyConfigValidator', () => {
    const encryption = {
      validateConfiguration: jest.fn(),
    } as unknown as IndmoneyEncryptionService;
    const validate = (values: Record<string, string | undefined>) =>
      new IndmoneyConfigValidator(
        config({ INDMONEY_MCP_ENABLED: 'true', ...values }),
        encryption,
      ).onModuleInit();

    it('accepts public HTTPS URLs in production', () => {
      expect(() =>
        validate({
          NODE_ENV: 'production',
          INDMONEY_REDIRECT_URI: PROD_CALLBACK,
          FRONTEND_URL: 'https://app.example.com',
        }),
      ).not.toThrow();
    });

    it('refuses to start in production with a public plain-HTTP callback', () => {
      expect(() =>
        validate({
          NODE_ENV: 'production',
          INDMONEY_REDIRECT_URI:
            'http://api.example.com/integrations/indmoney/callback',
          FRONTEND_URL: 'https://app.example.com',
        }),
      ).toThrow(/INDMONEY_REDIRECT_URI/);
    });

    it('refuses to start in production with a missing or localhost frontend', () => {
      expect(() =>
        validate({
          NODE_ENV: 'production',
          INDMONEY_REDIRECT_URI: PROD_CALLBACK,
        }),
      ).toThrow('FRONTEND_URL is required in production');
      expect(() =>
        validate({
          NODE_ENV: 'production',
          INDMONEY_REDIRECT_URI: PROD_CALLBACK,
          FRONTEND_URL: 'http://localhost:3000',
        }),
      ).toThrow(/FRONTEND_URL must/);
    });

    it('accepts localhost URLs in development', () => {
      expect(() =>
        validate({
          INDMONEY_REDIRECT_URI: DEV_CALLBACK,
          FRONTEND_URL: 'http://localhost:3000',
        }),
      ).not.toThrow();
    });

    it('skips validation when the integration is disabled', () => {
      expect(() =>
        new IndmoneyConfigValidator(
          config({ NODE_ENV: 'production' }),
          encryption,
        ).onModuleInit(),
      ).not.toThrow();
    });
  });

  describe('completionModeFor', () => {
    it('redirects through a public HTTPS callback', () => {
      expect(
        completionModeFor(
          config({
            NODE_ENV: 'production',
            INDMONEY_REDIRECT_URI: PROD_CALLBACK,
          }),
          PROD_CALLBACK,
        ),
      ).toBe('redirect');
    });

    it('redirects through the configured localhost callback in development', () => {
      expect(
        completionModeFor(
          config({ INDMONEY_REDIRECT_URI: DEV_CALLBACK }),
          DEV_CALLBACK,
        ),
      ).toBe('redirect');
    });

    it('asks the user to paste the address for the loopback fallback', () => {
      expect(
        completionModeFor(
          config({
            NODE_ENV: 'production',
            INDMONEY_REDIRECT_URI: PROD_CALLBACK,
          }),
          INDMONEY_LOOPBACK_REDIRECT_URI,
        ),
      ).toBe('paste');
      expect(
        completionModeFor(
          config({ INDMONEY_REDIRECT_URI: DEV_CALLBACK }),
          INDMONEY_LOOPBACK_REDIRECT_URI,
        ),
      ).toBe('paste');
    });

    it('asks the user to paste when production is configured with loopback', () => {
      expect(
        completionModeFor(
          config({
            NODE_ENV: 'production',
            INDMONEY_REDIRECT_URI: DEV_CALLBACK,
          }),
          DEV_CALLBACK,
        ),
      ).toBe('paste');
    });
  });

  describe('parseIndmoneyCallbackUrl', () => {
    it('reads state, code and issuer from a pasted callback address', () => {
      expect(
        parseIndmoneyCallbackUrl(
          `  ${INDMONEY_LOOPBACK_REDIRECT_URI}?code=abc&state=xyz&iss=https%3A%2F%2Fmcp.indmoney.com%2F `,
        ),
      ).toEqual({
        state: 'xyz',
        code: 'abc',
        iss: 'https://mcp.indmoney.com/',
        error: undefined,
      });
    });

    it('reads a cancelled authorization', () => {
      expect(
        parseIndmoneyCallbackUrl(
          `${INDMONEY_LOOPBACK_REDIRECT_URI}?error=access_denied&state=xyz`,
        ),
      ).toMatchObject({ state: 'xyz', error: 'access_denied' });
    });

    it('rejects addresses that are not INDmoney callbacks', () => {
      expect(() => parseIndmoneyCallbackUrl('not a url')).toThrow(
        'Paste the full address',
      );
      expect(() =>
        parseIndmoneyCallbackUrl('https://example.com/other?state=xyz'),
      ).toThrow('not an INDmoney callback');
      expect(() =>
        parseIndmoneyCallbackUrl(`${INDMONEY_LOOPBACK_REDIRECT_URI}?code=abc`),
      ).toThrow('not an INDmoney callback');
    });
  });
});
