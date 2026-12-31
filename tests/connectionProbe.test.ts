import {createServer} from 'node:http';
import {once} from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import {fakeProvider} from './helpers.js';
import {testProviderConnection} from '../server/apiRunner.js';
import {probePrompt} from '../server/connectionProbe.js';

test('connection tests send only the probe and require OK from each API format', async t => {
  let status = 200, response = '', body = '', url = '';
  const server = createServer(async (req, res) => {
    url = req.url || '';
    body = '';
    for await (const chunk of req) body += chunk;
    res.writeHead(status, {'Content-Type':'application/json'});
    res.end(response);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const apiBaseUrl = 'http://127.0.0.1:' + addr.port;
  for (const connectionType of ['openai_api','azure_openai','anthropic_api','gemini_api'] as const) {
    const p = fakeProvider('probe','ok','',{connectionType,model:'test',apiKey:'placeholder',apiBaseUrl,systemPrompt:'do not transmit this'});
    const reply = (text:string) => JSON.stringify(connectionType === 'anthropic_api'
      ? {content:[{type:'text',text}]} : connectionType === 'gemini_api'
      ? {candidates:[{content:{parts:[{text}]}}]} : {choices:[{message:{content:[{type:'text',text}]}}]});
    status = 200;
    response = reply('OK');
    const result = await testProviderConnection(p);
    assert.equal(result.ok,true,connectionType + ' ' + result.message);
    assert.ok(body.includes(probePrompt));
    assert.ok(!body.includes('do not transmit this'));
    assert.ok(url.startsWith({openai_api:'/chat/completions',azure_openai:'/openai/deployments/test/chat/completions',anthropic_api:'/v1/messages',gemini_api:'/v1beta/models/test:generateContent'}[connectionType]),url);
    for (response of [reply(''),reply('not OK'),'invalid JSON']) {
      assert.equal((await testProviderConnection(p)).ok,false);
    }
    status = 401;
    response = JSON.stringify({error:{message:'Unauthorized'}});
    const denied = await testProviderConnection(p);
    assert.equal(denied.ok,false);
    assert.match(denied.message,/密钥/);
  }
});


test('credentialed API adapters pin every request to the selected endpoint', async t => {
  const requests: RequestInit[] = [];
  t.mock.method(globalThis, 'fetch', (_input: unknown, init: RequestInit) => {
    requests.push(init);
    return Promise.resolve(Response.json({}));
  });
  for (const connectionType of ['openai_api', 'azure_openai', 'anthropic_api', 'gemini_api'] as const) {
    await testProviderConnection(fakeProvider('probe', 'ok', '', {
      connectionType, apiBaseUrl: 'https://unit-fixture.invalid', model: 'fixture', apiKey: 'fixture-only',
    }));
  }
  assert.equal(requests.length, 4);
  assert.ok(requests.every(req => req.redirect === 'error'));
});
