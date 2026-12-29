'use strict';

const FALLBACK = {
  progress: 'Vou baixar o vídeo agora e te mando.',
  error: 'Eita, não consegui baixar esse vídeo. Me manda outro link?',
  noLink: 'Não achei o link aqui. Me manda de novo?',
  busy: 'Tô com uns vídeos na fila. Tenta de novo daqui a pouco.'
};
const PROGRESS_VARIANTS = [
  FALLBACK.progress,
  'Já vou baixar esse vídeo e te mando.',
  'Deixa eu baixar esse vídeo aqui e já te mando.'
];

const PURPOSE = {
  progress: 'Avise de forma curta que vai baixar o vídeo agora e mandar o próprio vídeo para a pessoa. Use palavras simples, como numa conversa comum.',
  error: 'Diga que não conseguiu baixar esse vídeo e peça outro link. Frase de referência: "Eita, não consegui baixar esse vídeo. Me manda outro link?"',
  noLink: 'Diga que não achou o link e peça para mandar de novo. Frase de referência: "Não achei o link aqui. Me manda de novo?"',
  busy: 'Diga que há vídeos na fila e peça para tentar depois. Frase de referência: "Tô com uns vídeos na fila. Tenta de novo daqui a pouco."'
};

function cleanReply(value, kind) {
  const text = String(value || '').replace(/\s+/g, ' ').replace(/^["'“”]+|["'“”]+$/g, '').trim();
  if (!text || text.length > 140 || /https?:\/\/|```|\b(?:gemini|inteligência artificial|sou um bot|montar|preparar|processar)\b/i.test(text)) return null;
  if (kind === 'progress' && (!/baix/i.test(text) || !/mand|envia/i.test(text) || /\blink\b/i.test(text))) return null;
  return text;
}

function fallbackFor(kind, previousReply) {
  if (kind !== 'progress') return FALLBACK[kind] || FALLBACK.error;
  const lastIndex = PROGRESS_VARIANTS.indexOf(previousReply);
  return PROGRESS_VARIANTS[(lastIndex + 1) % PROGRESS_VARIANTS.length];
}

async function generateReply(kind, { apiKey = process.env.GEMINI_API_KEY, model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite', fetchImpl = fetch, previousReply = '', onResult } = {}) {
  const fallback = fallbackFor(kind, previousReply);
  const finish = (text, source, reason) => {
    try { onResult?.({ source, reason }); } catch {}
    return text;
  };
  if (!apiKey || !PURPOSE[kind]) return finish(fallback, 'fallback', apiKey ? 'unsupported_kind' : 'no_key');
  try {
    const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: 'Escreva como uma pessoa brasileira conversando no WhatsApp, em primeira pessoa, de um jeito simples e direto. Uma frase curta, sem saudação, assinatura, emoji, markdown ou explicação técnica. Use palavras do dia a dia. Nunca use montar, preparar ou processar. O resultado enviado é o vídeo, não um link. Não mencione IA, bot ou API. Não diga que o vídeo já foi enviado.' }] },
        contents: [{ role: 'user', parts: [{ text: PURPOSE[kind] + (previousReply ? ` A última resposta foi: "${previousReply}". Escreva de outro jeito.` : '') }] }],
        generationConfig: { temperature: 0.7, maxOutputTokens: 80 }
      }),
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return finish(fallback, 'fallback', `http_${response.status}`);
    const data = await response.json();
    const reply = cleanReply(data.candidates?.[0]?.content?.parts?.map(part => part.text || '').join(' '), kind);
    if (!reply || reply.toLocaleLowerCase('pt-BR') === previousReply.toLocaleLowerCase('pt-BR')) {
      return finish(fallback, 'fallback', reply ? 'repeated' : 'invalid');
    }
    return finish(reply, 'gemini', 'ok');
  } catch (error) {
    return finish(fallback, 'fallback', error?.name === 'TimeoutError' ? 'timeout' : 'request_error');
  }
}

module.exports = { generateReply, cleanReply, FALLBACK };
