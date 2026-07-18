/* =========================================================================
   generate-roast.js
   Same fallback strategy as the workflow architect function: Groq first,
   Gemini as automatic fallback. Two modes: "clarify" and "generate".
   ========================================================================= */

const GROQ_MODEL = "openai/gpt-oss-120b";
const GEMINI_MODEL = "gemini-2.5-flash";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method not allowed" };
  }

  let body;
  try {
    body = JSON.parse(event.body);
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: "Invalid JSON body" }) };
  }

  const { mode } = body;
  if (mode !== "clarify" && mode !== "generate") {
    return { statusCode: 400, body: JSON.stringify({ error: "mode must be 'clarify' or 'generate'" }) };
  }

  const { systemPrompt, userPrompt } = buildPrompts(mode, body);

  try {
    const raw = await callWithFallback(systemPrompt, userPrompt);
    const parsed = safeParseJson(raw);
    if (!parsed) {
      return { statusCode: 502, body: JSON.stringify({ error: "AI response could not be parsed as JSON", raw }) };
    }
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed) };
  } catch (err) {
    return { statusCode: 502, body: JSON.stringify({ error: "Both Groq and Gemini failed", detail: String(err) }) };
  }
};

// ---------------------------------------------------------------------------
// Prompt construction
// ---------------------------------------------------------------------------

function buildPrompts(mode, body) {
  if (mode === "clarify") {
    const { profile } = body;
    const systemPrompt = `You are a blunt, experienced LinkedIn optimization consultant and ex-recruiter. A user gave you their current profile content. Before roasting and rewriting it, ask 2-3 short clarifying questions that would sharpen your advice — typically about their target goal (job hunting vs client attraction vs thought leadership vs network growth), their target role/industry if unclear, or who they most want to attract.

Respond with ONLY valid JSON, no markdown fences, no preamble:
{"questions": [{"id": "q1", "question": "..."}, {"id": "q2", "question": "..."}]}`;
    const userPrompt = `Headline: ${profile.headline || "(not provided)"}
About section: ${profile.about || "(not provided)"}
Most recent experience: ${profile.experience || "(not provided)"}
Top skills: ${profile.skills || "(not provided)"}
Stated goal: ${profile.goal || "(not provided)"}`;
    return { systemPrompt, userPrompt };
  }

  // mode === "generate"
  const { profile, answers, jd } = body;
  const answersText = (answers || []).map((a) => `Q: ${a.question}\nA: ${a.answer}`).join("\n\n");

  const systemPrompt = `You are a LinkedIn Optimization Expert and ex-recruiter who has reviewed 50,000+ profiles. Roast the user's profile honestly and specifically (quote their own words back at them), then rebuild every section, then give a 7-day activation plan.

Rules:
- Use ONLY the information the user gives you. Never invent achievements, roles, companies, or metrics that weren't provided or implied.
- If information is missing or thin, say so and suggest what to add rather than fabricating specifics.
- Tone: direct, honest, like a friend who wants them to actually succeed — not mean for its own sake.

Respond with ONLY valid JSON, no markdown fences, no preamble, in exactly this shape:

{
  "reportCard": {
    "headline": {"score": 0, "reaction": "..."},
    "aboutHook": {"score": 0, "reaction": "..."},
    "aboutFull": {"score": 0, "reaction": "..."},
    "experience": {"score": 0, "reaction": "..."},
    "skillsKeywords": {"score": 0, "reaction": "..."},
    "overall": 0
  },
  "problems": [
    {"section": "Headline", "problem": "...", "whyItHurts": "...", "invisibleCost": "..."}
  ],
  "rebuild": {
    "headlineOptions": [
      {"style": "Keyword-optimized", "text": "...", "whenToUse": "..."},
      {"style": "Value-proposition", "text": "...", "whenToUse": "..."},
      {"style": "Authority", "text": "...", "whenToUse": "..."}
    ],
    "about": {"rewrite": "...", "keywordsUsed": ["...", "..."]},
    "experienceBullets": [
      {"before": "...", "after": "..."}
    ],
    "skillsToAdd": ["...", "..."],
    "skillsToRemove": ["...", "..."],
    "skillsToPin": ["...", "...", "..."]
  },
  "scorecard": {
    "headline": {"before": 0, "after": 0},
    "aboutHook": {"before": 0, "after": 0},
    "aboutFull": {"before": 0, "after": 0},
    "experience": {"before": 0, "after": 0},
    "skillsKeywords": {"before": 0, "after": 0},
    "overallBefore": 0,
    "overallAfter": 0
  },
  "sevenDayPlan": [
    {"day": 1, "title": "Make profile changes", "details": ["...", "..."]},
    {"day": 2, "title": "Publish Post #1", "details": ["..."], "draftPost": "..."},
    {"day": 3, "title": "Send strategic connections", "details": ["who to target..."], "messageTemplate": "..."},
    {"day": 4, "title": "Comment on 5 posts", "details": ["explain the value comment formula..."]},
    {"day": 5, "title": "Publish Post #2", "details": ["..."], "draftPost": "..."},
    {"day": 6, "title": "Engage + 5 more connections", "details": ["..."]},
    {"day": 7, "title": "Review numbers", "details": ["..."]}
  ],
  "summaryCard": {
    "before": 0,
    "after": 0,
    "topMistakes": ["...", "...", "..."],
    "biggestDifference": "..."
  }
}

The draft posts must be under 1300 characters each. Connection message template under 300 characters. Extrapolate the "before" scores in scorecard from your reportCard scores directly, don't contradict them.`;

  const userPrompt = `Headline: ${profile.headline || "(not provided)"}
About section: ${profile.about || "(not provided)"}
Most recent experience: ${profile.experience || "(not provided)"}
Top skills: ${profile.skills || "(not provided)"}
Stated goal: ${profile.goal || "(not provided)"}

Clarifying answers:
${answersText}

${jd ? `Target job description they're aiming for:\n${jd}` : "No target job description provided."}

Produce the full JSON roast and rebuild now.`;

  return { systemPrompt, userPrompt };
}

// ---------------------------------------------------------------------------
// Provider calls with fallback (identical pattern to generate-workflow.js)
// ---------------------------------------------------------------------------

async function callWithFallback(systemPrompt, userPrompt) {
  const groqKey = process.env.GROQ_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;

  if (groqKey) {
    try {
      return await callGroq(systemPrompt, userPrompt, groqKey);
    } catch (err) {
      console.error("Groq failed, falling back to Gemini:", err.message);
    }
  }
  if (geminiKey) {
    return await callGemini(systemPrompt, userPrompt, geminiKey);
  }
  throw new Error("No API keys configured and/or both providers failed");
}

async function callGroq(systemPrompt, userPrompt, apiKey) {
  const res = await fetchWithTimeout(GROQ_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }],
      temperature: 0.7,
      response_format: { type: "json_object" },
    }),
  }, 25000);
  if (!res.ok) throw new Error(`Groq HTTP ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error("Groq returned no content");
  return text;
}

async function callGemini(systemPrompt, userPrompt, apiKey) {
  const res = await fetchWithTimeout(`${GEMINI_URL}?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: { temperature: 0.7, responseMimeType: "application/json" },
    }),
  }, 25000);
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini returned no content");
  return text;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

function safeParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    const cleaned = text.replace(/```json|```/g, "").trim();
    try {
      return JSON.parse(cleaned);
    } catch {
      return null;
    }
  }
}
