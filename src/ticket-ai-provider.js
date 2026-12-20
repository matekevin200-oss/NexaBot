const core = require('./platform-core');
const { requestPlan } = require('./next-intelligence');
const { generateGemini } = require('./gemini');

function selectedProvider() {
  const selector = (process.env.NEXA_TICKET_AI_PROVIDER || 'auto').trim().toLowerCase();
  if (selector === 'gemini' || selector === 'auto' && process.env.GEMINI_API_KEY?.trim()) {
    return process.env.GEMINI_API_KEY?.trim() ? 'gemini' : null;
  }
  // A separate OpenAI key used by other modules is not consent for ticket fallback.
  if (selector === 'openai') {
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

  const model=process.env.NEXA_TICKET_GEMINI_MODEL?.trim() || undefined;
  const { prompt,context,schema,instructions,maxOutputTokens=1800 }=options;
  const {text:output}=await generateGemini({
    model,instructions,maxOutputTokens,schema,
    ...(options.name==='nexa_ticket_auto'?{timeoutMs:18000,fastFallback:true}:{}),
    contents:[{role:'user',parts:[{text:JSON.stringify({prompt,context})}]}]
  });
  try { return JSON.parse(output); }
  catch { core.fail(503, 'Gemini returned invalid structured data.'); }
}

module.exports = { selectedProvider, providerName, requestTicketPlan };
