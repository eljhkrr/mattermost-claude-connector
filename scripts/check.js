// Confirms the URL and token work. Prints no secrets.
import { Mattermost } from '../src/client.js';
import { loadConfig } from '../src/config.js';

try {
  const config = loadConfig();
  const mm = new Mattermost(config);
  const [me, teams] = await Promise.all([mm.me(), mm.teams()]);
  console.log(`Connected to ${config.url} as @${me.username}${me.is_bot ? ' (bot)' : ''}`);
  console.log(`Teams: ${teams.map((t) => t.name).join(', ') || 'none - add this account to a team'}`);
  console.log(`Posting: ${config.allowWrites ? 'on' : 'off'}`);
  if (config.insecure) console.log('Warning: plain http, so the token travels unencrypted.');
  if (me.roles?.includes('system_admin')) console.log('Warning: this is a system admin token. Prefer an ordinary user or bot.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
