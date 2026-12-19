import { ConfigService } from '@nestjs/config';

export const INDMONEY_CALLBACK_PATH = '/integrations/indmoney/callback';
export const INDMONEY_SETTINGS_PATH = '/settings/integrations';
/**
 * INDmoney only approves loopback redirect URIs (plus a few known MCP clients)
 * for dynamic client registration. When it rejects the configured public
 * callback, Expensify registers this loopback URI instead. Nothing listens on
 * it: the user copies the address INDmoney sends them to back into the app.
 */
export const INDMONEY_LOOPBACK_REDIRECT_URI =
  'http://127.0.0.1:53682/integrations/indmoney/callback';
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
 * the request host, so a reverse proxy cannot change it. In production it must
 * be a public HTTPS URL or a loopback URL (completed by pasting the address).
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
  if (
    isProduction(config) &&
    !isLocalHostname(url.hostname) &&
    url.protocol !== 'https:'
  ) {
    throw new Error('INDMONEY_REDIRECT_URI must use HTTPS in production');
  }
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

export type IndmoneyCompletionMode = 'redirect' | 'paste';

/**
 * A loopback callback only reaches the backend when the backend itself runs on
 * that machine (local development). Anywhere else the user pastes the address.
 */
export function completionModeFor(
  config: ConfigService,
  redirectUri: string,
): IndmoneyCompletionMode {
  const isLoopback = isLocalHostname(new URL(redirectUri).hostname);
  const configured = config.get<string>('INDMONEY_REDIRECT_URI');
  const reachable =
    !isProduction(config) &&
    configured !== undefined &&
    new URL(configured).href === redirectUri;
  return isLoopback && !reachable ? 'paste' : 'redirect';
}

export interface IndmoneyCallbackParams {
  state: string;
  code?: string;
  iss?: string;
  error?: string;
}

/** Reads state/code/iss/error from the callback address a user pasted. */
export function parseIndmoneyCallbackUrl(
  value: string,
): IndmoneyCallbackParams {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('Paste the full address, starting with http');
  }
  const state = url.searchParams.get('state');
  if (url.pathname !== INDMONEY_CALLBACK_PATH || !state) {
    throw new Error(
      `That address is not an INDmoney callback (it should contain ${INDMONEY_CALLBACK_PATH}?code=...&state=...)`,
    );
  }
  return {
    state,
    code: url.searchParams.get('code') ?? undefined,
    iss: url.searchParams.get('iss') ?? undefined,
    error: url.searchParams.get('error') ?? undefined,
  };
}
