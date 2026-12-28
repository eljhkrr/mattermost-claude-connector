#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Mattermost } from './client.js';
import { loadConfig } from './config.js';
import { createServer } from './server.js';

// stdout carries the MCP protocol; everything else goes to stderr.
try {
  const config = loadConfig();
  if (config.insecure) console.error('Warning: MATTERMOST_URL uses plain http, so the token travels unencrypted.');
  await createServer(new Mattermost(config), config).connect(new StdioServerTransport());
} catch (error) {
  console.error(`mattermost connector: ${error.message}`);
  process.exit(1);
}
