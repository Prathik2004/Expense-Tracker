import { ConfigService } from '@nestjs/config';

export const INDMONEY_CALLBACK_PATH = '/integrations/indmoney/callback';
export const INDMONEY_SETTINGS_PATH = '/settings/integrations';
const DEV_FRONTEND_URL = 'http://localhost:3000';

export type IndmoneyCallbackResult = 'connected' | 'cancelled' | 'error';

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0']);

export function isLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return LOCAL_HOSTNAMES.has(host) || host.endsWith('.localhost');
}

function isProduction(config: ConfigService): boolean {
  return config.get<string>('NODE_ENV') === 'production';
}

function parseAbsoluteUrl(name: string, value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be an absolute URL`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`${name} must be an http(s) URL`);
  }
  return url;
}

function assertPublicInProduction(
  config: ConfigService,
  name: string,
  url: URL,
): void {
  if (!isProduction(config)) return;
  if (url.protocol !== 'https:') {
    throw new Error(`${name} must use HTTPS in production`);
  }
  if (isLocalHostname(url.hostname)) {
    throw new Error(
      `${name} must be the public deployed URL in production, not ${url.origin}`,
    );
  }
}

/**
 * The exact backend callback URL registered with INDmoney. It never comes from
 * the request host, so a reverse proxy cannot change it.
 */
export function resolveIndmoneyRedirectUri(config: ConfigService): string {
  const value = config.get<string>('INDMONEY_REDIRECT_URI');
  if (!value) {
    throw new Error(
      'INDMONEY_REDIRECT_URI is required when INDmoney integration is enabled',
    );
  }
  const url = parseAbsoluteUrl('INDMONEY_REDIRECT_URI', value);
  if (url.pathname !== INDMONEY_CALLBACK_PATH || url.search || url.hash) {
    throw new Error(
      `INDMONEY_REDIRECT_URI must be an absolute URL ending in ${INDMONEY_CALLBACK_PATH}`,
    );
  }
  assertPublicInProduction(config, 'INDMONEY_REDIRECT_URI', url);
  return url.href;
}

/**
 * The frontend origin users return to after INDmoney. Falls back to the local
 * Next.js dev server only outside production.
 */
export function resolveFrontendUrl(config: ConfigService): URL {
  const value = config.get<string>('FRONTEND_URL');
  if (!value) {
    if (isProduction(config)) {
      throw new Error(
        'FRONTEND_URL is required in production when INDmoney integration is enabled',
      );
    }
    return new URL(DEV_FRONTEND_URL);
  }
  const url = parseAbsoluteUrl('FRONTEND_URL', value);
  assertPublicInProduction(config, 'FRONTEND_URL', url);
  return url;
}

export function buildIndmoneyFrontendRedirect(
  config: ConfigService,
  result: IndmoneyCallbackResult,
): string {
  const redirectUrl = new URL(
    INDMONEY_SETTINGS_PATH,
    resolveFrontendUrl(config),
  );
  redirectUrl.searchParams.set('indmoney', result);
  return redirectUrl.toString();
}
