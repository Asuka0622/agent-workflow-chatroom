// A minimal stdio MCP server for tests: answers initialize and tools/list. `node fake-mcp.mjs crash` exits at once.
import readline from 'node:readline';

if (process.argv[2] === 'crash') {
  console.error('boom: missing config');
  process.exit(3);
}
const rl = readline.createInterface({ input: process.stdin });
const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
rl.on('line', (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake-mcp', version: '1.0.0' } } });
  } else if (msg.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'echo' }, { name: `env_${process.env.FAKE_MCP_TOKEN || 'none'}` }] } });
  }
});
