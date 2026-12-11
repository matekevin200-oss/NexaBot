const core = require('./platform-core');
const { requestPlan, providerFailure } = require('./next-intelligence');

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

function selectedProvider() {
  const selector = (process.env.NEXA_TICKET_AI_PROVIDER || 'auto').trim().toLowerCase();
  if (selector === 'gemini' || selector === 'auto' && process.env.GEMINI_API_KEY?.trim()) {
    return process.env.GEMINI_API_KEY?.trim() ? 'gemini' : null;
  }
  if (selector === 'openai' || selector === 'auto') {
    return process.env.OPENAI_API_KEY?.trim() ? 'openai' : null;
  }
  return null;
}

function providerName() {
  const provider = selectedProvider();
  if (provider === 'gemini') return 'Google Gemini';
  if (provider === 'openai') return 'OpenAI';
  return null;
}

async function requestTicketPlan(options) {
  const provider = selectedProvider();
  if (provider === 'openai') return requestPlan(options);
  if (!provider) core.fail(503, 'Ticket AI provider is unavailable / A ticket AI-szolgáltatója nem elérhető.');

  const model = process.env.NEXA_TICKET_GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  if (!/^gemini-[a-z0-9][a-z0-9.-]{1,79}$/i.test(model)) {
    core.fail(503, 'Gemini model name is invalid / Érvénytelen Gemini-modellnév.');
  }
  const { prompt, context, schema, instructions, maxOutputTokens=1800 } = options;
  // Ticket requests use the same schema and data limits on both providers.
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent', {
    method:'POST',
    headers:{ 'x-goog-api-key': process.env.GEMINI_API_KEY.trim(), 'Content-Type':'application/json' },
    body:JSON.stringify({
      systemInstruction:{ parts:[{text:instructions}] },
      contents:[{ role:'user',parts:[{text:JSON.stringify({prompt,context})}] }],
      generationConfig:{ responseMimeType:'application/json',responseJsonSchema:schema,maxOutputTokens }
    }),
    signal:AbortSignal.timeout(45000)
  });
  if (!response.ok) throw await providerFailure(response,'gemini');
  const result = await response.json();
  const candidate = result?.candidates?.[0];
  if (!candidate || candidate.finishReason !== 'STOP') core.fail(503, 'Gemini response incomplete or blocked.');
  const parts = candidate.content?.parts;
  const output = Array.isArray(parts)
    ? parts.filter(part=>!part.thought && typeof part.text==='string').map(part=>part.text).join('') : '';
  try { return JSON.parse(output); }
  catch { core.fail(503, 'Gemini returned invalid structured data.'); }
}

module.exports = { selectedProvider, providerName, requestTicketPlan };
