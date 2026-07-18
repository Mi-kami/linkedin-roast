# The Profile Roast

Paste your LinkedIn content. Get an honest, specific roast, a full section-by-section
rewrite, and a 7-day activation plan — with two deterministic scoring systems running
alongside the AI so the critique isn't just AI opinion.

## The two non-AI engines (`text-analysis.js`)

1. **Keyword-match scorer** — paste a target job description, and your profile text
   gets checked for overlap against the JD's frequency-weighted key terms (unigrams +
   bigrams). Same basic idea as an ATS keyword filter. Fully deterministic, runs
   client-side, no API call.

2. **Text-quality diff** — counts action-verb-led bullets, quantified achievements
   (bullets with a number), and weak filler phrases ("responsible for", "worked on")
   in your original experience section vs. the AI-rewritten version. Proves the
   rewrite actually improved something measurable, rather than just reading nicer.

## AI layer

Groq (primary) with automatic Gemini fallback, same as the AI Workflow Architect
build — one serverless function, two modes (`clarify` then `generate`), API keys
never touch the frontend.

## File structure

```
index.html                        shell + all screens
style.css                         editorial/magazine design system
app.js                            screen flow, rendering, deterministic metric wiring
text-analysis.js                  keyword-match + text-quality engines
netlify/functions/generate-roast.js   serverless function (Groq -> Gemini fallback)
netlify.toml                      Netlify build config (NODE_VERSION=20)
.env.example                      env var names — real keys go in Netlify's dashboard only
```

## Deploy

1. Push to GitHub, connect the repo on Netlify.
2. Netlify → Site settings → Environment variables → add `GROQ_API_KEY` and
   `GEMINI_API_KEY`.
3. Deploy. No build command needed.
