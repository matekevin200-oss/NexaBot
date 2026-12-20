const core = require('./platform-core');
const { providerFailure } = require('./next-intelligence');

const blockedUntil=new Map();
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

async function generateGemini({model=DEFAULT_GEMINI_MODEL,instructions,contents,maxOutputTokens,schema=null,timeoutMs=45000,fastFallback=false}) {
  const key=process.env.GEMINI_API_KEY?.trim();
  if (!key) core.fail(503,'Gemini API provider is unavailable.');
  if (!/^gemini-[a-z0-9][a-z0-9.-]{1,79}$/i.test(model)) core.fail(503,'Gemini model name is invalid.');
  // During a provider outage, immediately use local help instead of queueing identical failures.
  const remaining=(blockedUntil.get(model)||0)-Date.now();
  if (remaining>0 && fastFallback) throw Object.assign(new Error('Gemini cooling down.'),{
    providerStatus:429, retryAfter:Math.ceil(remaining/1000),status:429
  });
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
  }).catch(error=>{
    if (error instanceof TypeError) throw Object.assign(new Error('Gemini transport unavailable.'),{code:'AI_NETWORK'});
    throw error;
  });
  if (!response.ok) {
    const error=await providerFailure(response,'gemini');
    if (response.status===429 || response.status>=500) {
      const seconds=Math.min(120,Math.max(3,error.retryAfter ?? (response.status===429?30:5)));
      blockedUntil.set(model,Date.now()+seconds*1000);
    }
    throw error;
  }
  blockedUntil.delete(model);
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
