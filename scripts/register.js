// Adds (or with --remove, removes) this connector in the Claude desktop app's config.
// That one entry serves both desktop chat and local Code tab sessions.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ROOT } from '../src/config.js';

const folder =
  {
    darwin: join(homedir(), 'Library', 'Application Support', 'Claude'),
    win32: join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Claude'),
  }[process.platform] ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'Claude');
const file = process.env.CLAUDE_DESKTOP_CONFIG ?? join(folder, 'claude_desktop_config.json');
const remove = process.argv.includes('--remove');

const exists = existsSync(file);
let config = {};
if (exists) {
  try {
    config = JSON.parse(readFileSync(file, 'utf8') || '{}');
  } catch {
    console.error(`${file} is not valid JSON, so nothing was changed.`);
    process.exit(1);
  }
}

if (remove) {
  if (!config.mcpServers?.mattermost) {
    console.log('Not registered; nothing to remove.');
    process.exit();
  }
  delete config.mcpServers.mattermost;
} else {
  // Absolute path: desktop apps do not see nvm's PATH. The token stays in .env, not here.
  config.mcpServers = {
    ...config.mcpServers,
    mattermost: { command: process.execPath, args: [join(ROOT, 'src', 'index.js')] },
  };
}

mkdirSync(dirname(file), { recursive: true });
const mode = exists ? statSync(file).mode & 0o777 : 0o600;
if (exists) copyFileSync(file, `${file}.before-mattermost`);
const temp = `${file}.${process.pid}.tmp`;
writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`, { mode });
renameSync(temp, file);
console.log(`${remove ? 'Removed from' : 'Registered in'} ${file}`);
if (exists) console.log(`Previous version: ${file}.before-mattermost`);
console.log('Quit and reopen the Claude desktop app to apply.');
