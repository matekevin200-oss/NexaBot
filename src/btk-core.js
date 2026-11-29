'use strict';

const CATEGORIES = Object.freeze([
  'Személy elleni bűncselekmények',
  'Vagyon elleni bűncselekmények',
  'Hatóság elleni bűncselekmények',
  'Fegyveres bűncselekmények',
  'Közlekedési jogsértések',
  'Közrend elleni jogsértések',
  'Kábítószerrel kapcsolatos bűncselekmények',
  'Gazdasági és adóügyi bűncselekmények',
  'Hivatali bűncselekmények',
  'Szervezett bűnözés',
  'Állami és közbiztonság elleni bűncselekmények',
  'Okiratokkal kapcsolatos bűncselekmények',
  'Ingatlanokkal kapcsolatos jogsértések',
  'Informatikai és adatvédelmi bűncselekmények',
  'Igazságszolgáltatás elleni bűncselekmények'
]);

const SPECIAL_SECTIONS = Object.freeze([
  'Büntetéskiszabási és eljárási szabályzat',
  'Felügyeleti és záró rendelkezések'
]);

function normalize(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/§/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function editDistance(left, right, maxDistance = 3) {
  const a = String(left), b = String(right);
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > maxDistance) return maxDistance + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const value = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      current[j] = value;
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > maxDistance) return maxDistance + 1;
    previous = current;
  }
  return previous[b.length];
}

function validateArticle(article) {
  if (!article || !Number.isInteger(Number(article.number)) || Number(article.number) < 0 || Number(article.number) > 149) throw new Error('A paragrafusszám 0 és 149 közötti egész legyen.');
  const number = Number(article.number);
  if (!String(article.title || '').trim()) throw new Error(`${number}. §: a megnevezés kötelező.`);
  if (String(article.title).trim().length > 180) throw new Error(`${number}. §: a megnevezés legfeljebb 180 karakter lehet.`);
  if (!CATEGORIES.includes(article.category)) throw new Error(`${number}. §: válassz érvényes kategóriát.`);
  if (!String(article.definition || '').trim()) throw new Error(`${number}. §: a részletes meghatározás kötelező.`);
  if (String(article.definition).trim().length > 3000) throw new Error(`${number}. §: a meghatározás legfeljebb 3 000 karakter lehet.`);
  for (const field of ['prisonMinutes', 'fineEuros']) {
    const value = article[field] == null ? 0 : Number(article[field]);
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${number}. §: a ${field === 'prisonMinutes' ? 'börtönidő' : 'pénzbírság'} nemnegatív egész szám legyen.`);
    if (field === 'fineEuros' && value > 8000) throw new Error(`${number}. §: a pénzbírság nem haladhatja meg a 8 000 €-t.`);
  }
  for (const field of ['confiscations', 'measures', 'keywords', 'overlapGroups']) {
    if (article[field] != null && (!Array.isArray(article[field]) || article[field].some((item) => typeof item !== 'string'))) throw new Error(`${number}. §: a ${field} mező szöveglistája érvénytelen.`);
  }
  return {
    number, title: String(article.title).trim(), category: article.category, definition: String(article.definition).trim(),
    prisonMinutes: Number(article.prisonMinutes || 0), fineEuros: Number(article.fineEuros || 0),
    confiscations: cleanList(article.confiscations), measures: cleanList(article.measures), keywords: cleanList(article.keywords),
    overlapGroups: cleanList(article.overlapGroups), actKey: article.actKey == null ? null : String(article.actKey).trim() || null,
    active: article.active !== false, definitionProvided: article.definitionProvided !== false
  };
}

function cleanList(values) {
  return [...new Set((Array.isArray(values) ? values : []).map((value) => String(value).trim()).filter(Boolean))];
}

function validateDataset(articles) {
  if (!Array.isArray(articles) || articles.length !== 150) throw new Error('A BTK adatforrásának pontosan 150 tételt kell tartalmaznia (0–149. §).');
  const byNumber = new Map();
  for (const article of articles) {
    const clean = validateArticle(article);
    if (byNumber.has(clean.number)) throw new Error(`Duplikált paragrafus: ${clean.number}. §.`);
    byNumber.set(clean.number, clean);
  }
  for (let number = 0; number <= 149; number += 1) if (!byNumber.has(number)) throw new Error(`Hiányzó paragrafus: ${number}. §.`);
  return [...byNumber.values()].sort((a, b) => a.number - b.number);
}

function articleSearchText(article) {
  return normalize([article.number, article.title, article.category, article.definition, ...(article.keywords || []), ...(article.confiscations || []), ...(article.measures || [])].join(' '));
}

function queryScore(query, article) {
  const q = normalize(query);
  if (!q) return 0;
  const numeric = q.match(/^(?:paragrafus )?(\d{1,3})$/);
  if (numeric && Number(numeric[1]) === Number(article.number)) return 100;
  const title = normalize(article.title), text = articleSearchText(article);
  if (title === q) return 100;
  if (title.includes(q)) return 80 - Math.max(0, title.length - q.length) / 100;
  if (text.includes(q)) return 65 - Math.max(0, text.length - q.length) / 100;
  const qWords = q.split(' ').filter(Boolean);
  const textWords = new Set(text.split(' '));
  let matched = 0, near = 0;
  for (const word of qWords) {
    if (textWords.has(word)) { matched += 1; continue; }
    if (word.length < 4) continue;
    const limit = word.length >= 8 ? 2 : 1;
    if ([...textWords].some((candidate) => candidate.length >= 4 && editDistance(word, candidate, limit) <= limit)) near += 1;
  }
  if (matched + near === 0) return 0;
  return 35 + (matched * 8) + (near * 3) - (qWords.length - matched - near) * 12;
}

function searchArticles(articles, query, filters = {}) {
  const q = String(query || '').trim();
  let results = (articles || []).filter((article) => article.active !== false).map((article) => ({ article, score: queryScore(q, article) }));
  if (q) results = results.filter((item) => item.score > 0);
  if (filters.category) results = results.filter(({ article }) => article.category === filters.category);
  const prisonMin = filters.prisonMin == null || filters.prisonMin === '' ? null : Number(filters.prisonMin);
  const prisonMax = filters.prisonMax == null || filters.prisonMax === '' ? null : Number(filters.prisonMax);
  const fineMin = filters.fineMin == null || filters.fineMin === '' ? null : Number(filters.fineMin);
  const fineMax = filters.fineMax == null || filters.fineMax === '' ? null : Number(filters.fineMax);
  results = results.filter(({ article }) =>
    (prisonMin == null || article.prisonMinutes >= prisonMin) && (prisonMax == null || article.prisonMinutes <= prisonMax) &&
    (fineMin == null || article.fineEuros >= fineMin) && (fineMax == null || article.fineEuros <= fineMax));
  results.sort((a, b) => b.score - a.score || a.article.number - b.article.number);
  const offset = Math.max(0, Math.floor(Number(filters.offset) || 0));
  const limit = Math.max(1, Math.min(25, Math.floor(Number(filters.limit) || 10)));
  return { total: results.length, results: results.slice(offset, offset + limit).map((item) => item.article), offset, limit };
}

function calculatePenalty(articles, selectedNumbers, maxPrisonMinutes = 240) {
  if (!Array.isArray(selectedNumbers) || selectedNumbers.length === 0) throw new Error('Válassz legalább egy paragrafust.');
  const ids = selectedNumbers.map(Number);
  if (ids.some((id) => !Number.isInteger(id) || id < 0 || id > 149)) throw new Error('Érvénytelen paragrafusszám.');
  if (new Set(ids).size !== ids.length) throw new Error('Ugyanaz a paragrafus csak egyszer adható hozzá.');
  const byId = new Map((articles || []).map((article) => [Number(article.number), article]));
  const selected = ids.map((id) => byId.get(id));
  if (selected.some((article) => !article || article.active === false)) throw new Error('A kiválasztott paragrafus nem található vagy archivált.');
  const max = Number(maxPrisonMinutes);
  if (!Number.isSafeInteger(max) || max < 0) throw new Error('A szerver maximális börtönideje érvénytelen.');
  const prisonMinutes = selected.reduce((sum, article) => sum + Number(article.prisonMinutes || 0), 0);
  if (prisonMinutes > max) throw new Error(`Az összesített büntetés (${prisonMinutes} perc) meghaladja a szerver ${max} perces maximumát.`);
  const groups = new Map();
  for (const article of selected) for (const group of cleanList(article.overlapGroups)) groups.set(group, (groups.get(group) || 0) + 1);
  const overlaps = [...groups].filter(([, count]) => count > 1).map(([group]) => group);
  const actKeys = selected.map((article) => article.actKey).filter(Boolean);
  if (new Set(actKeys).size !== actKeys.length) throw new Error('Azonos cselekmény többször szerepel. Ellenőrizd az indokolatlan többszörös büntetést.');
  return {
    articles: selected,
    prisonMinutes,
    fineEuros: selected.reduce((sum, article) => sum + Number(article.fineEuros || 0), 0),
    confiscations: cleanList(selected.flatMap((article) => article.confiscations || [])),
    measures: cleanList(selected.flatMap((article) => article.measures || [])),
    overlaps
  };
}

function formatDuration(totalMinutes) {
  const minutes = Math.max(0, Math.floor(Number(totalMinutes) || 0));
  const hours = Math.floor(minutes / 60), remainder = minutes % 60;
  return hours ? `${hours} óra${remainder ? ` ${remainder} perc` : ''}` : `${remainder} perc`;
}

module.exports = { CATEGORIES, SPECIAL_SECTIONS, normalize, editDistance, validateArticle, validateDataset, queryScore, searchArticles, calculatePenalty, formatDuration };
