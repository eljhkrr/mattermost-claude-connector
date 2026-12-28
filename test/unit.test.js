import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Mattermost, postId } from '../src/client.js';
import { parseConfig, ROOT } from '../src/config.js';
import { createServer } from '../src/server.js';

const id = (c) => c.repeat(26);
let http, url, calls, respond;

before(async () => {
  http = createHttp((req, res) => {
    calls.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    const [status, body, headers] = respond(req);
    res.writeHead(status, headers).end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${http.address().port}`;
});
after(() => http.close());
beforeEach(() => (calls = []));

const mm = () => new Mattermost({ url, token: 'sekret' });

async function connect(options) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(mm(), options).connect(a);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(b);
  return client;
}

test('config needs a URL and token, and writes need exactly "true"', () => {
  assert.throws(() => parseConfig({}), /MATTERMOST_URL and MATTERMOST_TOKEN/);
  assert.throws(() => parseConfig({ MATTERMOST_URL: 'ftp://x', MATTERMOST_TOKEN: 't' }), /http/);
  const base = { MATTERMOST_URL: 'https://chat.test/mm/', MATTERMOST_TOKEN: 't' };
  assert.equal(parseConfig(base).url, 'https://chat.test/mm');
  assert.equal(parseConfig(base).allowWrites, false);
  assert.equal(parseConfig({ ...base, MATTERMOST_ALLOW_WRITES: '1' }).allowWrites, false);
  assert.equal(parseConfig({ ...base, MATTERMOST_ALLOW_WRITES: 'true' }).allowWrites, true);
  assert.equal(parseConfig({ ...base, MATTERMOST_URL: 'http://chat.test' }).insecure, true);
  assert.equal(parseConfig({ ...base, MATTERMOST_URL: 'http://localhost:8065' }).insecure, false);
});

test('write tools are absent unless enabled', async () => {
  const names = async (o) => (await (await connect(o)).listTools()).tools.map((t) => t.name);
  assert.ok(!(await names({})).some((n) => ['post_message', 'add_reaction'].includes(n)));
  assert.ok((await names({ allowWrites: true })).includes('post_message'));
});

test('mass mentions are refused before any request; email-like text is not', async () => {
  const client = await connect({ allowWrites: true });
  respond = () => [200, { id: id('c') }];
  const post = (message) => client.callTool({ name: 'post_message', arguments: { channel: id('c'), message } });
  for (const text of ['@channel hi', 'hey @here', '(@all)']) {
    assert.equal((await post(text)).isError, true, text);
  }
  assert.equal(calls.length, 0);
  assert.ok(!(await post('mail me@all.org')).isError);
});

test('a rate limited request is retried', async () => {
  let n = 0;
  respond = () => (n++ ? [200, { id: 'me' }] : [429, '', { 'X-RateLimit-Reset': '1' }]);
  assert.equal((await mm().me()).id, 'me');
  assert.equal(calls.length, 2);
});

test('redirects are not followed', async () => {
  respond = () => [302, '', { Location: `${url}/elsewhere` }];
  await assert.rejects(mm().me(), /redirected/);
  assert.equal(calls.length, 1);
});

test('errors are readable and never contain the token', async () => {
  respond = () => [401, { message: 'Invalid session' }];
  const result = await (await connect({})).callTool({ name: 'whoami', arguments: {} });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /token is invalid/);
  assert.doesNotMatch(result.content[0].text, /sekret/);
  respond = () => [200, '<html>'];
  await assert.rejects(mm().me(), /Is MATTERMOST_URL a Mattermost server/);
});

test('post IDs come from IDs or permalinks only', () => {
  assert.equal(postId(id('a')), id('a'));
  assert.equal(postId(`https://chat.test/team/pl/${id('a')}`), id('a'));
  assert.throws(() => postId('../users/me'));
});

test('register keeps other settings, is repeatable, and undoes itself', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mm-register-'));
  try {
    const file = join(dir, 'config.json');
    const original = { theme: 'dark', mcpServers: { other: { command: 'x' } } };
    writeFileSync(file, JSON.stringify(original));
    const run = (...args) =>
      execFileSync(process.execPath, [join(ROOT, 'scripts/register.js'), ...args], {
        env: { ...process.env, CLAUDE_DESKTOP_CONFIG: file },
      });
    run();
    run();
    const added = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(added.theme, 'dark');
    assert.deepEqual(Object.keys(added.mcpServers), ['other', 'mattermost']);
    assert.doesNotMatch(readFileSync(file, 'utf8'), /TOKEN/);
    run('--remove');
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), original);
    writeFileSync(file, '{broken');
    assert.throws(() => execFileSync(process.execPath, [join(ROOT, 'scripts/register.js')], {
      env: { ...process.env, CLAUDE_DESKTOP_CONFIG: file }, stdio: 'pipe',
    }));
    assert.equal(readFileSync(file, 'utf8'), '{broken');
  } finally {
    rmSync(dir, { recursive: true });
  }
});
