const assert = require('node:assert/strict');
const { test } = require('node:test');
const { transformSync } = require('@babel/core');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
function client(status, response) {
  const filename = path.resolve(__dirname, '../src/shared/api/client.js');
  const { code } = transformSync(fs.readFileSync(filename, 'utf8'), { babelrc: false, configFile: false, plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')] });
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: () => ({ API_BASE_URL: 'http://test.local', API_PREFIX: '/api' }), fetch: async () => ({ status, text: async () => response }) });
  return module.exports.api;
}
test('DELETE accepts successful empty HTTP 204 responses', async () => {
  assert.equal(await client(204, '').delete('/offers/example'), undefined);
});
test('empty non-204 and failed HTTP responses still reject', async () => {
  await assert.rejects(client(200, '').get('/offers'), /HTTP 200/);
  await assert.rejects(client(403, JSON.stringify({ok:false,error:{message:'Blocked'}})).get('/offers'), /Blocked/);
  await assert.rejects(client(500, JSON.stringify({ok:true,data:[]})).get('/offers'), { status: 500, i18nKey: 'errors.server' });
});
test('server errors never show raw internals to the user', async () => {
  const raw = 'connect ENETUNREACH 2607:f8b0:400e:c20::6d:465 - Local (:::0)';
  await assert.rejects(
    client(500, JSON.stringify({ ok: false, error: { code: 'INTERNAL_ERROR', message: raw } })).post('/auth/availability', {}),
    (e) => e.message === 'Something went wrong. Please try again.' && e.i18nKey === 'errors.server' && e.serverMessage === raw
  );
  await assert.rejects(
    client(503, JSON.stringify({ ok: false, error: { code: 'EMAIL_SEND_FAILED', message: 'x' } })).post('/auth/otp/request', {}),
    (e) => e.code === 'EMAIL_SEND_FAILED' && e.i18nKey === 'errors.emailSendFailed' && /verification code/.test(e.message)
  );
  await assert.rejects(client(502, '<html>Bad gateway</html>').get('/offers'), { i18nKey: 'errors.server' });
});
test('client errors keep the server message (validation, conflicts)', async () => {
  await assert.rejects(
    client(409, JSON.stringify({ ok: false, error: { code: 'CONFLICT', message: 'Email already registered' } })).post('/auth/register', {}),
    (e) => e.message === 'Email already registered' && e.i18nKey === undefined
  );
});
test('network failures become a friendly network error', async () => {
  const filename = path.resolve(__dirname, '../src/shared/api/client.js');
  const { code } = transformSync(fs.readFileSync(filename, 'utf8'), { babelrc: false, configFile: false, plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')] });
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: () => ({ API_BASE_URL: 'http://test.local', API_PREFIX: '/api' }), fetch: async () => { throw new TypeError('Network request failed'); } });
  await assert.rejects(module.exports.api.get('/offers'), { code: 'NETWORK_ERROR', i18nKey: 'errors.network' });
});
