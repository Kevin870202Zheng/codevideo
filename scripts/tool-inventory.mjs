#!/usr/bin/env node
// Print the public MCP surface. v0.5 caps the advertised surface at 25 tools;
// legacy dotted names stay callable through the alias bridge but are not listed.
import { registerTools, toolCatalog } from '../src/tools.js';

await registerTools(null);
const catalog = toolCatalog();
if (!catalog) {
  console.error('catalog was not built');
  process.exit(1);
}

const rows = catalog.domains.map(d => ({
  tool: d.tool,
  actions: d.actions,
  writeActions: d.writeActions
}));

console.log(`public tools: ${catalog.registered} (cap 25)`);
console.log(`legacy callable names: ${catalog.legacy.length}`);
console.log('');
for (const row of rows) {
  const read = row.actions.filter(a => !row.writeActions.includes(a));
  console.log(`${row.tool}`);
  console.log(`  actions : ${row.actions.join(', ')}`);
  if (row.writeActions.length) console.log(`  writes  : ${row.writeActions.join(', ')}`);
  if (read.length) console.log(`  reads   : ${read.join(', ')}`);
}
console.log(`\nstandalone: ${catalog.standalone.join(', ')}`);

if (catalog.registered !== 25) {
  console.error(`\nFAIL: public surface is ${catalog.registered} tools, expected 25`);
  process.exit(1);
}
if (catalog.legacy.length !== 0) {
  console.error(`\nFAIL: ${catalog.legacy.length} legacy names are still callable: ${catalog.legacy.slice(0, 5).join(', ')}`);
  process.exit(1);
}
console.log('\nTOOL INVENTORY PASSED (25 domains, 0 legacy names)');
