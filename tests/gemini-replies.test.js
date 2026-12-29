'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { generateReply, FALLBACK } = require('../src/gemini-replies');

test('usa mensagem local quando nao ha chave ou a API falha', async () => {
  assert.equal(await generateReply('progress', { apiKey: '' }), FALLBACK.progress);
  assert.equal(await generateReply('error', { apiKey: 'test', fetchImpl: async () => ({ ok: false }) }), FALLBACK.error);
});

test('envia apenas a finalidade e valida a resposta do Gemini', async () => {
  let request;
  const reply = await generateReply('progress', {
    apiKey: 'test',
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '  Vou baixar esse vídeo agora e te mando.  ' }] } }] }) };
    }
  });
  assert.equal(reply, 'Vou baixar esse vídeo agora e te mando.');
  assert.equal(request.options.headers['x-goog-api-key'], 'test');
  assert.doesNotMatch(JSON.stringify(JSON.parse(request.options.body)), /test|telefone|https?:\/\//);
});

test('descarta texto longo ou com link', async () => {
  const reply = await generateReply('progress', { apiKey: 'test', fetchImpl: async () => ({
    ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Veja https://example.com' }] } }] })
  }) });
  assert.equal(reply, FALLBACK.progress);
});

test('descarta frase artificial sobre montar o video', async () => {
  const reply = await generateReply('progress', { apiKey: 'test', fetchImpl: async () => ({
    ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Comecei a montar o vídeo e te mando.' }] } }] })
  }) });
  assert.equal(reply, FALLBACK.progress);
});

test('nao promete mandar um link no lugar do video', async () => {
  const reply = await generateReply('progress', { apiKey: 'test', fetchImpl: async () => ({
    ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Vou baixar o vídeo e te mando o link.' }] } }] })
  }) });
  assert.equal(reply, FALLBACK.progress);
});

test('evita repetir a frase anterior e registra a origem sem expor a chave', async () => {
  let result;
  const reply = await generateReply('progress', {
    apiKey: 'test',
    previousReply: FALLBACK.progress,
    onResult: info => { result = info; },
    fetchImpl: async () => ({ ok: true, json: async () => ({
      candidates: [{ content: { parts: [{ text: FALLBACK.progress }] } }]
    }) })
  });
  assert.equal(reply, 'Já vou baixar esse vídeo e te mando.');
  assert.deepEqual(result, { source: 'fallback', reason: 'repeated' });
});
