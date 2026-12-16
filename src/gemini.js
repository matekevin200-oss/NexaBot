const core = require('./platform-core');
const { providerFailure } = require('./next-intelligence');

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

async function generateGemini({model=DEFAULT_GEMINI_MODEL,instructions,contents,maxOutputTokens,schema=null,timeoutMs=45000}) {
  const key=process.env.GEMINI_API_KEY?.trim();
  if (!key) core.fail(503,'Gemini API provider is unavailable.');
  if (!/^gemini-[a-z0-9][a-z0-9.-]{1,79}$/i.test(model)) core.fail(503,'Gemini model name is invalid.');
  const generationConfig={maxOutputTokens};
  if (schema) {
    generationConfig.responseMimeType='application/json';
    generationConfig.responseJsonSchema=schema;
  }
  const response=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent',{
    method:'POST',
    headers:{'x-goog-api-key':key,'Content-Type':'application/json'},
    body:JSON.stringify({systemInstruction:{parts:[{text:instructions}]},contents,generationConfig}),
    signal:AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw await providerFailure(response,'gemini');
  const result=await response.json();
  const candidate=result?.candidates?.[0];
  if (!candidate || candidate.finishReason!=='STOP') core.fail(503,'Gemini response incomplete or blocked.');
  const parts=candidate.content?.parts;
  const text=Array.isArray(parts)
    ? parts.filter(part=>!part.thought && typeof part.text==='string').map(part=>part.text).join('').trim() : '';
  if (!text) core.fail(503,'Gemini did not return a text answer.');
  return {text,model,usage:result.usageMetadata};
}

module.exports={generateGemini};
