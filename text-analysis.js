/* =========================================================================
   TEXT ANALYSIS ENGINES
   Two fully deterministic, non-AI scoring systems:

   1. keywordMatchScore()  — overlaps profile text against a pasted job
      description, the same core idea an ATS keyword filter uses.
   2. textQualityMetrics() — counts action-verb bullets, quantified
      achievements, weak filler phrases, and average sentence length.
      Run once on the "before" text and again on the AI-rewritten "after"
      text so the improvement is a visible number, not just AI opinion.
   ========================================================================= */

const STOPWORDS = new Set([
  "the","a","an","and","or","but","if","of","to","in","on","for","with","as",
  "is","are","was","were","be","been","being","this","that","these","those",
  "it","its","at","by","from","up","about","into","over","after","under",
  "again","further","then","once","here","there","when","where","why","how",
  "all","any","both","each","few","more","most","other","some","such","no",
  "nor","not","only","own","same","so","than","too","very","s","t","can",
  "will","just","don","should","now","we","you","your","our","their","i",
  "my","me","us","they","he","she","him","her","his","have","has","had",
  "do","does","did","also","using","use","used","per","across","within",
]);

function tokenize(text) {
  return (text || "")
    .toLowerCase()
    .replace(/[^a-z0-9+\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

/**
 * Extract candidate "keywords" from a job description: unigrams and
 * bigrams that occur, weighted by frequency, capped to top N.
 */
function extractKeywords(jdText, topN = 30) {
  const words = tokenize(jdText);
  const freq = {};

  words.forEach((w) => { freq[w] = (freq[w] || 0) + 1; });

  for (let i = 0; i < words.length - 1; i++) {
    const bigram = `${words[i]} ${words[i + 1]}`;
    freq[bigram] = (freq[bigram] || 0) + 1.5; // bigrams weighted slightly higher — usually more specific (e.g. "machine learning")
  }

  return Object.entries(freq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([term]) => term);
}

/**
 * Score how much of the profile text covers the JD's key terms.
 * Returns { score (0-100), matched: [...], missing: [...] }
 */
function keywordMatchScore(profileText, jdText) {
  if (!jdText || !jdText.trim()) return null;

  const keywords = extractKeywords(jdText, 30);
  const profileLower = (profileText || "").toLowerCase();

  const matched = [];
  const missing = [];

  keywords.forEach((kw) => {
    if (profileLower.includes(kw)) matched.push(kw);
    else missing.push(kw);
  });

  const score = keywords.length ? Math.round((matched.length / keywords.length) * 100) : 0;

  return {
    score,
    matched: matched.slice(0, 15),
    missing: missing.slice(0, 15),
    totalKeywords: keywords.length,
  };
}

// ---------------------------------------------------------------------------
// Text quality metrics
// ---------------------------------------------------------------------------

const STRONG_ACTION_VERBS = [
  "led","built","launched","drove","increased","reduced","designed","architected",
  "delivered","scaled","optimized","managed","created","developed","implemented",
  "spearheaded","negotiated","generated","transformed","streamlined","automated",
  "pioneered","secured","exceeded","accelerated","cut","grew","saved","won",
  "shipped","deployed","engineered","analyzed","forecasted","improved",
];

const WEAK_PHRASES = [
  "responsible for","worked on","helped with","duties included","tasked with",
  "in charge of","assisted with","involved in","participated in","was part of",
  "handled","dealt with","worked with","did tasks",
];

function splitBullets(text) {
  const lineBased = (text || "")
    .split(/\n|•|·|-\s|\r/g)
    .map((b) => b.trim())
    .filter((b) => b.length > 3);

  // If the paste has real line/bullet breaks, trust that. Otherwise (a
  // single block of prose) fall back to splitting on sentence boundaries
  // so metrics aren't computed over one giant "bullet."
  if (lineBased.length > 1) return lineBased;

  return (text || "")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);
}

function countQuantified(bullets) {
  const numRegex = /\d/;
  return bullets.filter((b) => numRegex.test(b)).length;
}

function countActionVerbLead(bullets) {
  return bullets.filter((b) => {
    const firstWord = b.toLowerCase().split(/\s+/)[0]?.replace(/[^a-z]/g, "");
    return STRONG_ACTION_VERBS.includes(firstWord);
  }).length;
}

function countWeakPhrases(text) {
  const lower = (text || "").toLowerCase();
  return WEAK_PHRASES.reduce((acc, phrase) => acc + (lower.split(phrase).length - 1), 0);
}

function avgWordsPerSentence(text) {
  const sentences = (text || "").split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
  if (!sentences.length) return 0;
  const totalWords = sentences.reduce((acc, s) => acc + s.split(/\s+/).filter(Boolean).length, 0);
  return Math.round((totalWords / sentences.length) * 10) / 10;
}

/**
 * Run all text-quality metrics on a block of text (typically the
 * Experience section). Deterministic, no AI involved.
 */
function textQualityMetrics(text) {
  const bullets = splitBullets(text);
  const totalBullets = bullets.length || 1;
  const quantified = countQuantified(bullets);
  const actionLed = countActionVerbLead(bullets);
  const weakPhraseCount = countWeakPhrases(text);
  const avgLen = avgWordsPerSentence(text);

  return {
    totalBullets: bullets.length,
    quantifiedCount: quantified,
    quantifiedPct: Math.round((quantified / totalBullets) * 100),
    actionVerbCount: actionLed,
    actionVerbPct: Math.round((actionLed / totalBullets) * 100),
    weakPhraseCount,
    avgWordsPerSentence: avgLen,
  };
}

if (typeof module !== "undefined") {
  module.exports = { keywordMatchScore, textQualityMetrics, extractKeywords, tokenize };
}
