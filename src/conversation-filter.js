'use strict';

const reactions = new Set([
  'ok','oke','okey','okay','oks','oksi','okes','rendben','ertem','vettem','kiraly','szuper',
  'kosz','koszi','koszike','koszonom','koszonjuk','thanks','thx','ty'
]);

// Only suppress complete acknowledgements. Numbers, yes/no, requests and
// question marks may be answers to a support question or a new request.
function isAcknowledgement(value) {
  const text = String(value ?? '').trim();
  if (!text || text.length > 160 || /[?？❓❔⁉]/u.test(text)) return false;
  const normalized = text.normalize('NFKD').toLowerCase()
    .replace(/[\p{M}\u200d\p{Emoji_Modifier}]/gu, '')
    .replace(/[:;]-?[)d]|<a?:\w{2,32}:\d{16,22}>|[👍👌🤝🙏🙌👏🫶❤💜💙💚💛🧡😊🙂😄😁😂✅🎉💯]/gu, ' ')
    .trim();
  if (!normalized) return true;
  const words = normalized.replace(/[.,!…\s]+/gu, ' ').trim();
  if (!words) return false;
  return words.replace(/\b(?:nagyon )?(koszi|koszonom|koszonjuk)(?: szepen)?\b/g,'$1')
    .replace(/\b(?:thank you|thanks)(?: very much| so much| a lot)?\b/g,'thanks')
    .replace(/\bgot it\b/g,'ok').split(' ').every(word => reactions.has(word));
}

// Keep the last actual question in a batch such as ["Why?", "Thanks!"].
// Never answer an old question again when only a reaction is new.
function ticketTurns(rows, processedId) {
  const turns = rows.filter(row => row.assistant || !isAcknowledgement(row.content));
  const last = turns.at(-1);
  return last && !last.assistant && BigInt(last.id) > BigInt(processedId ?? 0) ? turns : [];
}

module.exports = { isAcknowledgement, ticketTurns };
