const ID = /^[a-z0-9]{26}$/;
const TIMEOUT_MS = 20_000;
const MAX_RETRY_WAIT_S = 10;

export class MattermostError extends Error {}

/** Thin Mattermost REST v4 client, plus name-to-ID lookups. */
export class Mattermost {
  #token;
  #me;
  #users = new Map();

  constructor({ url, token, team }) {
    this.url = url;
    this.defaultTeam = team;
    this.#token = token;
  }

  async request(method, path, { query, body } = {}) {
    const url = new URL(`${this.url}/api/v4${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${this.#token}`,
            ...(body !== undefined && { 'Content-Type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          // A redirect usually means a wrong URL or an SSO proxy; never follow it with the token.
          redirect: 'manual',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        const why = error.name === 'TimeoutError' ? 'timed out' : (error.cause?.code ?? error.message);
        throw new MattermostError(`Cannot reach Mattermost at ${this.url}: ${why}`);
      }
      // 429 means the request was not processed, so repeating it is safe even for posts.
      if (res.status === 429 && attempt < 2) {
        const wait = Number(res.headers.get('x-ratelimit-reset')) || 1;
        await res.body?.cancel();
        if (wait <= MAX_RETRY_WAIT_S) {
          await new Promise((resolve) => setTimeout(resolve, wait * 1000));
          continue;
        }
        throw new MattermostError(`Mattermost rate limit reached; try again in ${wait}s`);
      }
      return this.#parse(res, method, path);
    }
  }

  async #parse(res, method, path) {
    if (res.status >= 300 && res.status < 400) {
      throw new MattermostError(
        `Mattermost redirected the request (HTTP ${res.status}). Check that MATTERMOST_URL is the exact address, including https`,
      );
    }
    const text = await res.text();
    let data;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      throw new MattermostError(
        `${method} ${path}: expected JSON but got something else (HTTP ${res.status}). Is MATTERMOST_URL a Mattermost server?`,
      );
    }
    if (res.ok) return data;
    const hint = {
      401: 'The token is invalid, expired or revoked. ',
      403: 'This account does not have permission for that. ',
      404: 'Not found, or not visible to this account. ',
    }[res.status];
    throw new MattermostError(`${hint ?? ''}Mattermost said (HTTP ${res.status}): ${data?.message ?? 'no detail'}`);
  }

  get(path, query) {
    return this.request('GET', path, { query });
  }

  post(path, body, query) {
    return this.request('POST', path, { body, query });
  }

  async me() {
    return (this.#me ??= await this.get('/users/me'));
  }

  teams() {
    return this.get('/users/me/teams');
  }

  async team(name) {
    const wanted = name ?? this.defaultTeam;
    const teams = await this.teams();
    if (!wanted) {
      if (teams.length === 1) return teams[0];
      if (!teams.length) throw new MattermostError('This account is not in any team');
      throw new MattermostError(`Say which team: ${teams.map((t) => t.name).join(', ')}`);
    }
    const key = wanted.toLowerCase();
    const team = teams.find((t) => t.id === wanted || t.name === key || t.display_name.toLowerCase() === key);
    if (team) return team;
    throw new MattermostError(`No team "${wanted}". This account is in: ${teams.map((t) => t.name).join(', ') || 'none'}`);
  }

  /** Accepts a channel ID, "name", "~name", "team/name" or "@username" for a direct message. */
  async channel(ref, teamName) {
    const value = ref.trim();
    if (value.startsWith('@')) return this.directChannel(value);
    if (ID.test(value)) return this.get(`/channels/${value}`);
    const slash = value.indexOf('/');
    const team = await this.team(slash > 0 ? value.slice(0, slash) : teamName);
    const name = value.slice(slash + 1).replace(/^[~#]/, '');
    try {
      return await this.get(`/teams/${team.id}/channels/name/${encodeURIComponent(name.toLowerCase())}`);
    } catch (error) {
      const mine = await this.get(`/users/me/teams/${team.id}/channels`);
      const matches = mine.filter((c) => c.display_name.toLowerCase() === name.toLowerCase());
      if (matches.length === 1) return matches[0];
      throw error;
    }
  }

  /** Looks for an existing conversation first, so reading never creates one. */
  async directChannel(username, { create = false } = {}) {
    const [me, user] = await Promise.all([this.me(), this.userByName(username)]);
    if (create) return this.post('/channels/direct', [me.id, user.id]);
    const name = [me.id, user.id].sort().join('__');
    const channels = await this.get('/users/me/channels');
    const found = channels.find((c) => c.name === name);
    if (found) return found;
    throw new MattermostError(`No direct messages with @${user.username} yet`);
  }

  userByName(username) {
    return this.get(`/users/username/${encodeURIComponent(username.trim().replace(/^@/, '').toLowerCase())}`);
  }

  /** Returns a Map of user ID to username, cached for the life of the process. */
  async usernames(ids) {
    const unknown = [...new Set(ids)].filter((id) => id && !this.#users.has(id));
    for (let i = 0; i < unknown.length; i += 100) {
      const users = await this.post('/users/ids', unknown.slice(i, i + 100));
      for (const user of users) this.#users.set(user.id, user.username);
    }
    return this.#users;
  }
}

/** Accepts a post ID or a permalink. */
export function postId(ref) {
  const id = ref.trim().match(/(?:^|\/pl\/)([a-z0-9]{26})\/?$/)?.[1];
  if (!id) throw new MattermostError('Give a 26-character post ID or a Mattermost permalink');
  return id;
}
