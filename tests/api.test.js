import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_ERRORS, requestDeepSeekJSON } from '../src/services/api.js';

// Node には location がないため、ブラウザと同じ形のものを用意します（各テストで差し替えます）。
globalThis.location = { hostname: '127.0.0.1' };

// 画面に出るエラー文に、AI サービス名（接続先）が含まれないことを確認します。
const providerName = /deepseek/i;
const config = () => new Response(JSON.stringify({ apiKey: 'sk-test0000' }), { status: 200 });
const completion = (content, finish = 'stop') => new Response(JSON.stringify({ choices: [{ finish_reason: finish, message: { content } }] }), { status: 200 });

async function failWith(t, { hostname = '127.0.0.1', configResponse = config, apiResponse }) {
  t.mock.restoreAll();
  t.mock.property(globalThis, 'location', { hostname });
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).includes('.local.json')) return configResponse();
    return apiResponse();
  });
  t.mock.method(console, 'warn', () => {});
  const error = await requestDeepSeekJSON('instructions', {}).then(() => null, (e) => e);
  assert.ok(error, 'request should fail');
  assert.doesNotMatch(error.message, providerName, error.message);
  return error.message;
}

test('every error shown to the user uses the shared AI wording without the provider name', async (t) => {
  for (const message of Object.values(AI_ERRORS)) assert.doesNotMatch(message, providerName, message);
  const fail = (options) => failWith(t, options);

  assert.equal(await fail({ hostname: '192.168.0.5' }), AI_ERRORS.localhostOnly);
  assert.equal(await fail({ configResponse: () => new Response('', { status: 404 }) }), AI_ERRORS.configMissing);
  assert.equal(await fail({ configResponse: () => { throw new TypeError('network'); } }), AI_ERRORS.configMissing);
  assert.equal(await fail({ configResponse: () => new Response('{', { status: 200 }) }), AI_ERRORS.configInvalid);
  assert.equal(await fail({ configResponse: () => new Response('{"apiKey":"bad"}', { status: 200 }) }), AI_ERRORS.configInvalid);
  assert.equal(await fail({ apiResponse: () => { throw new TypeError('Failed to fetch'); } }), AI_ERRORS.connection);
  assert.equal(await fail({ apiResponse: () => new Response('{}', { status: 401 }) }), AI_ERRORS.unauthorized);
  assert.equal(await fail({ apiResponse: () => new Response('{}', { status: 402 }) }), AI_ERRORS.balance);
  assert.equal(await fail({ apiResponse: () => new Response('{}', { status: 429 }) }), AI_ERRORS.rateLimit);
  assert.equal(await fail({ apiResponse: () => completion('not json') }), AI_ERRORS.invalidResponse);
  assert.equal(await fail({ apiResponse: () => completion('{"a":1}', 'length') }), AI_ERRORS.invalidResponse);
});

test('provider error details stay out of the message and go to the console with the key redacted', async (t) => {
  const body = JSON.stringify({ error: { message: 'DeepSeek internal error for key sk-test0000' } });
  const message = await failWith(t, { apiResponse: () => new Response(body, { status: 500 }) });
  assert.equal(message, `${AI_ERRORS.failed}（HTTP 500）`);
  const logged = console.warn.mock.calls[0].arguments[0];
  assert.match(logged, /HTTP 500/);
  assert.doesNotMatch(logged, /sk-test0000/);
});

test('a timeout is reported with the shared wording', async (t) => {
  t.mock.property(globalThis, 'location', { hostname: 'localhost' });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', (url, { signal } = {}) => (String(url).includes('.local.json')
    ? Promise.resolve(config())
    : new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))));
  const pending = requestDeepSeekJSON('instructions', {}).then(() => null, (e) => e);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(45_000);
  const error = await pending;
  assert.equal(error.message, AI_ERRORS.timeout);
});
