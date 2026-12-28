import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const ENV_FILE = join(ROOT, '.env');

/** Reads .env beside the connector; variables already set in the environment win. */
export function loadConfig() {
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
  return parseConfig(process.env);
}

export function parseConfig(env) {
  const missing = ['MATTERMOST_URL', 'MATTERMOST_TOKEN'].filter((key) => !env[key]?.trim());
  if (missing.length) throw new Error(`Missing ${missing.join(' and ')}. Set them in ${ENV_FILE}`);

  let url;
  try {
    url = new URL(env.MATTERMOST_URL.trim());
  } catch {
    throw new Error('MATTERMOST_URL is not a valid URL');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('MATTERMOST_URL must start with http:// or https://');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

  return {
    url: (url.origin + url.pathname).replace(/\/+$/, ''),
    token: env.MATTERMOST_TOKEN.trim(),
    team: env.MATTERMOST_TEAM?.trim() || undefined,
    allowWrites: env.MATTERMOST_ALLOW_WRITES?.trim() === 'true',
    insecure: url.protocol === 'http:' && !loopback,
  };
}
