// Runs the real connector over stdio against the local server from "npm run local:up".
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { parseEnv } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Mattermost } from '../src/client.js';
import { ROOT } from '../src/config.js';

const state = parseEnv(readFileSync(join(ROOT, '.env.local-server'), 'utf8'));
const url = `http://localhost:${state.LOCAL_PORT}`;
const run = Date.now().toString(36);
const word = `zebra${run}`;
let admin, client, team, open, secret;

const call = async (name, args = {}) => {
  const result = await client.callTool({ name, arguments: args });
  return { text: result.content[0].text, isError: Boolean(result.isError) };
};
const ok = async (name, args) => {
  const { text, isError } = await call(name, args);
  assert.ok(!isError, `${name}: ${text}`);
  return text;
};
const idIn = (text) => text.match(/id ([a-z0-9]{26})/)[1];

before(async () => {
  const res = await fetch(`${url}/api/v4/users/login`, {
    method: 'POST',
    body: JSON.stringify({ login_id: state.LOCAL_ADMIN_USERNAME, password: state.LOCAL_ADMIN_PASSWORD }),
  });
  admin = new Mattermost({ url, token: res.headers.get('token') });
  team = await admin.team('local');
  const make = (name, type) =>
    admin.post('/channels', { team_id: team.id, name: `${name}-${run}`, display_name: `${name} ${run}`, type });
  open = await make('open', 'O');
  secret = await make('secret', 'P');
  for (let i = 1; i <= 5; i++) await admin.post('/posts', { channel_id: open.id, message: `${word} number ${i}` });
  await admin.post('/posts', { channel_id: secret.id, message: `${word} hidden` });

  client = new Client({ name: 'live-test', version: '0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(ROOT, 'src/index.js')],
      env: { MATTERMOST_URL: url, MATTERMOST_TOKEN: state.LOCAL_BOT_TOKEN, MATTERMOST_TEAM: 'local', MATTERMOST_ALLOW_WRITES: 'true' },
    }),
  );
});

after(async () => {
  await client?.close();
  for (const c of [open, secret]) if (c) await admin.request('DELETE', `/channels/${c.id}`);
  await admin?.post('/users/logout');
});

test('whoami', async () => assert.match(await ok('whoami'), /@claude \(bot\)[\s\S]*local/));

test('finds and pages through a public channel by name', async () => {
  assert.match(await ok('list_channels', { query: run }), new RegExp(`~open-${run}`));
  const latest = await ok('read_channel', { channel: `open-${run}`, limit: 2 });
  assert.match(latest, /number 4[\s\S]*number 5/);
  const cursor = latest.match(/before=([a-z0-9]{26})/)[1];
  const older = await ok('read_channel', { channel: `local/open-${run}`, limit: 2, before: cursor });
  assert.match(older, /number 2[\s\S]*number 3/);
  assert.doesNotMatch(older, /number 4/);
});

test('cannot see a private channel it is not in', async () => {
  assert.equal((await call('read_channel', { channel: secret.id })).isError, true);
  assert.doesNotMatch(await ok('search_messages', { query: word }), /hidden/);
  assert.doesNotMatch(await ok('list_channels', { query: run }), /secret/);
});

test('posts, replies, reacts, and reads the thread back', async () => {
  await admin.post(`/channels/${open.id}/members`, { user_id: (await admin.userByName('claude')).id });
  const root = idIn(await ok('post_message', { channel: `~open-${run}`, message: `root ${word}` }));
  const reply = idIn(await ok('post_message', { reply_to: root, message: 'first reply' }));
  await ok('post_message', { reply_to: `${url}/local/pl/${reply}`, message: 'reply to a reply' });
  await ok('add_reaction', { post: root, emoji: ':thumbsup:' });
  assert.match(await ok('read_thread', { post: reply }), /root[\s\S]*first reply[\s\S]*reply to a reply/);
  assert.match(await ok('search_messages', { query: `root ${word}` }), new RegExp(`in ~open-${run}`));
  assert.match(await ok('read_channel', { channel: `open ${run}` }), /first reply/);
});

test('direct messages', async () => {
  await ok('post_message', { channel: `@${state.LOCAL_ADMIN_USERNAME}`, message: `dm ${word}` });
  assert.match(await ok('read_channel', { channel: `@${state.LOCAL_ADMIN_USERNAME}`, limit: 1 }), new RegExp(`dm ${word}`));
});

test('people and unread', async () => {
  assert.match(await ok('search_users', { query: '@admin' }), /@admin/);
  // Joining and being added also count as mentions, so compare before and after.
  const mentions = async () =>
    Number((await ok('list_unread')).match(new RegExp(`~open-${run}: \\d+ unread, (\\d+) mentions`))[1]);
  const earlier = await mentions();
  await admin.post('/posts', { channel_id: open.id, message: '@claude ping' });
  assert.equal(await mentions(), earlier + 1);
});

test('unknown channel is a readable error', async () => {
  const { text, isError } = await call('read_channel', { channel: 'no-such-channel' });
  assert.equal(isError, true);
  assert.match(text, /Not found/);
});
