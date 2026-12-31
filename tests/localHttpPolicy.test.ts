import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { localAuthority, localBrowserAllowed, serverFailureLog } from '../server/localHttpPolicy.js';

const hosts = new Set(['localhost', '127.0.0.1', '[::1]', 'room.example:7000']);
const context = { authority: 'localhost:4310', protocol: 'http', path: '/api/health', method: 'GET' };

describe('local HTTP policy contracts', () => {
  test('loopback and deliberate custom authority, including bracketed IPv6 and default port', () => {
    for (const [input, expected] of [
      ['LOCALHOST:4310','localhost:4310'], ['127.0.0.1:4310','127.0.0.1:4310'],
      ['[::1]:4310','[::1]:4310'], ['localhost:80','localhost'], ['room.example:7000','room.example:7000'],
    ] as const) assert.equal(localAuthority(input, hosts), expected);
  });
  test('rejects absent, malformed and unconfigured authorities, without implicit hostname aliases', () => {
    for (const input of [undefined,'','localhost:letters','localhost:65536','localhost:0','127.1','room.example:7001']) {
      assert.equal(localAuthority(input, hosts),null,input);
    }
  });
  test('same-origin page and native client retain access', () => {
    assert.ok(localBrowserAllowed(context));
    assert.ok(localBrowserAllowed({...context, origin:'http://localhost:4310',fetchSite:'same-origin'}));
    assert.ok(localBrowserAllowed({...context,fetchSite:'none'}));
  });
  test('browser context must agree on scheme, authority and port, including for reads', () => {
    for (const origin of ['https://localhost:4310','http://localhost:5173','https://other.example','null','']) {
      assert.equal(localBrowserAllowed({...context,origin}),false);
    }
    assert.equal(localBrowserAllowed({...context,fetchSite:'cross-site'}),false);
    assert.equal(localBrowserAllowed({...context,fetchSite:'same-site'}),false);
  });
  test('paired extension transport is a separate narrow route, not a general UI origin', () => {
    const origin = 'chrome-extension://' + 'a'.repeat(32);
    for (const site of ['deepseek','doubao']) {
      assert.ok(localBrowserAllowed({...context,origin,method:'POST',path:'/api/'+site+'/extension'}));
      assert.equal(localBrowserAllowed({...context,origin,method:'POST',path:'/api/'+site+'/control'}),false);
      assert.equal(localBrowserAllowed({...context,origin,method:'GET',path:'/api/'+site+'/extension'}),false);
    }
    assert.equal(localBrowserAllowed({...context,origin}),false);
  });
  test('failure diagnostics only contain route templates and a correlation id', () => {
    assert.equal(serverFailureLog('GET','/api/runs/:id',500,'example-id'),'[rinne] GET /api/runs/:id: HTTP 500 [example-id]');
    assert.equal(serverFailureLog('POST',undefined,500,'example-id'),'[rinne] POST (middleware): HTTP 500 [example-id]');
  });
});
