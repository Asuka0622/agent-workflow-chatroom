import { fakeProvider } from './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { parseToml } from '../shared/mcpImport.js';
import { buildCliInvocation } from '../server/cliRunner.js';
import { computerUseOverrides } from '../server/codexComputerUse.js';

// the shape of a real Codex desktop config (values shortened)
const CONFIG = `
[plugins."computer-use@openai-bundled"]
enabled = true
[plugins."unified-computer-use@openai-bundled"]
enabled = true
[plugins."browser@openai-bundled"]
enabled = true
[plugins."chrome@openai-bundled"]
enabled = false
[plugins."pdf@openai-primary-runtime"]
enabled = true
[mcp_servers.node_repl]
command = 'C:\\Users\\me\\AppData\\Local\\OpenAI\\Codex\\runtimes\\cua_node\\abc\\bin\\node_repl.exe'
[mcp_servers.context7]
command = 'npx'
`;

describe('Codex computer use is off unless the member allows it', () => {
  test('overrides: computer / browser plugins that are on, the cua runtime, the features', () => {
    const args = computerUseOverrides(parseToml(CONFIG));
    const c = args.filter((a) => a !== '-c');
    assert.deepEqual(c, [
      'plugins.computer-use@openai-bundled.enabled=false',
      'plugins.unified-computer-use@openai-bundled.enabled=false',
      'plugins.browser@openai-bundled.enabled=false',
      'mcp_servers.node_repl.enabled=false',
      'features.computer_use=false',
      'features.browser_use=false',
      'features.browser_use_external=false',
    ]);
    assert.ok(!c.some((x) => x.includes('pdf') || x.includes('context7') || x.includes('chrome')), 'others untouched; chrome already off');
  });

  test('a Codex member gets them after exec unless it allows computer use; other CLIs never', () => {
    const off = ['-c', 'features.computer_use=false'];
    const codex = fakeProvider('cx', 'ok', '', { command: 'codex', args: ['exec', '-'] });
    assert.deepEqual(buildCliInvocation(codex, 'p', { codexComputerUseOff: off }).args.slice(0, 3), ['exec', '-c', 'features.computer_use=false']);
    const allowed = { ...codex, allowComputerUse: true };
    assert.ok(!buildCliInvocation(allowed, 'p', { codexComputerUseOff: off }).args.includes('features.computer_use=false'));
    const claude = fakeProvider('cl', 'ok', '', { command: 'claude', args: ['-p'] });
    assert.ok(!buildCliInvocation(claude, 'p', { codexComputerUseOff: off }).args.includes('features.computer_use=false'));
  });
});
