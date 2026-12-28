const MAX_MESSAGE = 4000;

export const time = (ms) => `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** Mattermost post lists are an ID order plus a map; returns posts oldest first. */
export function postsOldestFirst(list) {
  return (list.order ?? [])
    .map((id) => list.posts[id])
    .filter((post) => post && !post.delete_at)
    .sort((a, b) => a.create_at - b.create_at);
}

export async function formatPosts(mm, posts, { channels } = {}) {
  const names = await mm.usernames(posts.map((p) => p.user_id));
  return posts
    .map((post) => {
      const author = post.props?.override_username
        ? `${post.props.override_username} (webhook, via @${names.get(post.user_id) ?? post.user_id})`
        : `@${names.get(post.user_id) ?? post.user_id}`;
      const tags = [
        `id ${post.id}`,
        channels && `in ${channels.get(post.channel_id) ?? post.channel_id}`,
        post.root_id && `reply in thread ${post.root_id}`,
        !post.root_id && post.reply_count > 0 && `${post.reply_count} replies`,
        post.edit_at > 0 && 'edited',
        post.type?.startsWith('system_') && 'system message',
      ].filter(Boolean);
      return `[${time(post.create_at)}] ${author} (${tags.join('; ')})\n${body(post)}`;
    })
    .join('\n\n');
}

function body(post) {
  const lines = [];
  if (post.message) lines.push(clip(post.message, post.id));
  for (const a of post.props?.attachments ?? []) {
    const text = [a.pretext, a.title, a.text, ...(a.fields ?? []).map((f) => `${f.title}: ${f.value}`)]
      .filter(Boolean)
      .join('\n');
    if (text || a.fallback) lines.push(`[attachment] ${clip(text || a.fallback, post.id)}`);
  }
  for (const file of post.metadata?.files ?? []) lines.push(`[file] ${file.name} (${file.size} bytes)`);
  return lines.join('\n') || '(no text)';
}

function clip(text, id) {
  if (text.length <= MAX_MESSAGE) return text;
  return `${text.slice(0, MAX_MESSAGE)}\n… cut, ${text.length - MAX_MESSAGE} more characters in post ${id}`;
}

const TYPES = { O: 'public', P: 'private', D: 'direct', G: 'group' };

export async function channelLabels(mm, channels) {
  const me = await mm.me();
  const other = (c) => c.name.split('__').find((id) => id !== me.id) ?? me.id;
  const names = await mm.usernames(channels.filter((c) => c.type === 'D').map(other));
  return new Map(
    channels.map((c) => {
      if (c.type === 'D') return [c.id, `@${names.get(other(c)) ?? other(c)}`];
      if (c.type === 'G') return [c.id, `group: ${c.display_name}`];
      return [c.id, `~${c.name}`];
    }),
  );
}

export const channelType = (c) => TYPES[c.type] ?? c.type;
