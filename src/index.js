#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { config, log } from './config.js';
import { initWorkspace } from './store.js';
import { registerTools } from './tools.js';
import { startWorkbench } from './workbench.js';

async function main() {
  await initWorkspace();
  await startWorkbench();
  const server = await registerTools(null);
  await server.connect(new StdioServerTransport());
  log('codevideo MCP server ready (stdio). workspace=' + config.workspace);
  if (!config.noWorkbench) log(`workbench: http://${config.host}:${config.port}`);
}

main().catch(e => {
  log('FATAL', e.stack || e.message);
  process.exit(1);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    log('shutting down');
    const { closeBrowser } = await import('./renderer.js');
    await closeBrowser();
    process.exit(0);
  });
}
