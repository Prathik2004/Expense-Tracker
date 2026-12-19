import { ConfigService } from '@nestjs/config';
import { IndmoneyConfigValidator } from './indmoney-config.validator';
import { IndmoneyEncryptionService } from './indmoney-encryption.service';
import {
  buildIndmoneyFrontendRedirect,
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

    it('rejects a localhost callback in production', () => {
      expect(() =>
        resolveIndmoneyRedirectUri(
          config({
            NODE_ENV: 'production',
            INDMONEY_REDIRECT_URI:
              'https://localhost:3001/integrations/indmoney/callback',
          }),
        ),
      ).toThrow('INDMONEY_REDIRECT_URI must be the public deployed URL');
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

    it('refuses to start in production with a localhost callback', () => {
      expect(() =>
        validate({
          NODE_ENV: 'production',
          INDMONEY_REDIRECT_URI: DEV_CALLBACK,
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
});
