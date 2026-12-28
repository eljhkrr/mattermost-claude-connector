// Starts the local Mattermost and creates an admin, a team and a bot. Safe to run again.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { Mattermost } from '../src/client.js';
import { ENV_FILE, ROOT } from '../src/config.js';

const STATE = join(ROOT, '.env.local-server');
const state = existsSync(STATE) ? parseEnv(readFileSync(STATE, 'utf8')) : {};
state.LOCAL_PORT ??= process.env.LOCAL_PORT ?? '8065';
state.LOCAL_DB_PASSWORD ??= randomBytes(24).toString('hex');
state.LOCAL_ADMIN_USERNAME ??= 'admin';
state.LOCAL_ADMIN_PASSWORD ??= `Aa1!${randomBytes(18).toString('hex')}`;
const save = () =>
  writeFileSync(STATE, Object.entries(state).map(([k, v]) => `${k}='${v}'\n`).join(''), { mode: 0o600 });
save();

const url = `http://localhost:${state.LOCAL_PORT}`;
const api = (token) => new Mattermost({ url, token });
const attempt = (promise) => promise.catch(() => null);

async function login() {
  const res = await fetch(`${url}/api/v4/users/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login_id: state.LOCAL_ADMIN_USERNAME, password: state.LOCAL_ADMIN_PASSWORD }),
  });
  await res.body?.cancel();
  return res.ok ? res.headers.get('token') : null;
}

execFileSync('docker', ['compose', '--env-file', STATE, 'up', '-d'], { cwd: ROOT, stdio: 'inherit' });

process.stdout.write('Waiting for Mattermost');
const deadline = Date.now() + 120_000;
while (!(await fetch(`${url}/api/v4/system/ping`).then((r) => r.ok, () => false))) {
  if (Date.now() > deadline) throw new Error('Mattermost did not start; see: docker logs mattermost-claude-local-mattermost-1');
  process.stdout.write('.');
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
console.log(' ready');

let session = await login();
if (!session) {
  // On an empty server, the first account created becomes the system admin.
  await api('none').post('/users', {
    username: state.LOCAL_ADMIN_USERNAME,
    email: 'admin@localhost.test',
    password: state.LOCAL_ADMIN_PASSWORD,
  });
  session = await login();
}
if (!session) throw new Error('Could not sign in as the local admin');
const admin = api(session);

const team =
  (await attempt(admin.get('/teams/name/local'))) ??
  (await admin.post('/teams', { name: 'local', display_name: 'Local', type: 'O' }));
const bot =
  (await attempt(admin.userByName('claude'))) ??
  (await admin.post('/bots', { username: 'claude', display_name: 'Claude', description: 'Claude connector' }));
const botId = bot.user_id ?? bot.id;
await admin.post(`/teams/${team.id}/members`, { team_id: team.id, user_id: botId });

if (!state.LOCAL_BOT_TOKEN || !(await attempt(api(state.LOCAL_BOT_TOKEN).me()))) {
  const created = await admin.post(`/users/${botId}/tokens`, { description: 'Claude connector' });
  state.LOCAL_BOT_TOKEN = created.token;
  save();
}
await attempt(admin.post('/users/logout'));

const current = existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE, 'utf8')) : null;
if (!current || current.MATTERMOST_URL === url) {
  writeFileSync(
    ENV_FILE,
    `# Local test server, written by "npm run local:up".
MATTERMOST_URL=${url}
MATTERMOST_TOKEN=${state.LOCAL_BOT_TOKEN}
MATTERMOST_TEAM=${current?.MATTERMOST_TEAM ?? ''}
MATTERMOST_ALLOW_WRITES=${current?.MATTERMOST_ALLOW_WRITES ?? 'true'}
`,
    { mode: 0o600 },
  );
  console.log('Connector settings written to .env');
} else {
  console.log(`.env points to ${current.MATTERMOST_URL}, so it was left alone.`);
}
console.log(`Open ${url} and sign in as "${state.LOCAL_ADMIN_USERNAME}"; the password is in .env.local-server`);
