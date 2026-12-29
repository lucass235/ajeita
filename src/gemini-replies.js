'use strict';

const FALLBACK = {
  progress: 'Vou baixar o vídeo agora e te mando.',
  error: 'Eita, não consegui baixar esse vídeo. Me manda outro link?',
  noLink: 'Não achei o link aqui. Me manda de novo?',
  busy: 'Tô com uns vídeos na fila. Tenta de novo daqui a pouco.'
};

const PURPOSE = {
  progress: 'Diga que vai baixar o vídeo agora e mandar para a pessoa. Frase de referência: "Vou baixar o vídeo agora e te mando." Pode variar pouco, mantendo "baixar" e "mando".',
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

async function generateReply(kind, { apiKey = process.env.GEMINI_API_KEY, model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite', fetchImpl = fetch } = {}) {
  const fallback = FALLBACK[kind] || FALLBACK.error;
  if (!apiKey || !PURPOSE[kind]) return fallback;
  try {
    const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: 'Escreva como uma pessoa brasileira conversando no WhatsApp, em primeira pessoa, de um jeito simples e direto. Uma frase curta, sem saudação, assinatura, emoji, markdown ou explicação técnica. Use palavras do dia a dia. Nunca use montar, preparar ou processar. O resultado enviado é o vídeo, não um link. Não mencione IA, bot ou API. Não diga que o vídeo já foi enviado.' }] },
        contents: [{ role: 'user', parts: [{ text: PURPOSE[kind] }] }],
        generationConfig: { temperature: 0.45, maxOutputTokens: 80 }
      }),
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return fallback;
    const data = await response.json();
    return cleanReply(data.candidates?.[0]?.content?.parts?.map(part => part.text || '').join(' '), kind) || fallback;
  } catch {
    return fallback;
  }
}

module.exports = { generateReply, cleanReply, FALLBACK };
