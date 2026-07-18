/* =========================================================================
   THE PROFILE ROAST — app.js
   Screen flow: intake -> clarify -> generate (AI) -> report.
   The report combines the AI-generated roast/rewrite with two deterministic
   engines from text-analysis.js: JD keyword-match scoring and a before/after
   text-quality diff on the experience bullets.
   ========================================================================= */

const API_ENDPOINT = "/.netlify/functions/generate-roast";

const LOADING_CLARIFY = ["Reading your profile…", "Working out what's missing…"];
const LOADING_GENERATE = [
  "Scoring each section…",
  "Comparing your bullets to what recruiters scan for…",
  "Rewriting your weakest lines…",
  "Building your 7-day plan…",
];

let state = {
  profile: {},
  jd: "",
  clarifyAnswers: [],
  roast: null,
  keywordResult: null,
  qualityBefore: null,
  qualityAfter: null,
  theme: "light",
};

document.addEventListener("DOMContentLoaded", () => {
  wireControls();
});

function wireControls() {
  document.getElementById("themeToggle").addEventListener("click", () => {
    state.theme = state.theme === "light" ? "dark" : "light";
    document.body.classList.toggle("dark", state.theme === "dark");
  });

  document.getElementById("startOverBtn").addEventListener("click", () => {
    if (!confirm("Start over? This clears your current roast.")) return;
    location.reload();
  });

  document.getElementById("submitIntake").addEventListener("click", handleSubmitIntake);
  document.getElementById("submitClarify").addEventListener("click", handleSubmitClarify);
  document.getElementById("retryBtn").addEventListener("click", () => showScreen("screen-intake"));
}

// ---------------------------------------------------------------------------
// Screen helpers
// ---------------------------------------------------------------------------

function showScreen(id) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  document.getElementById(id).classList.add("active");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function setLoading(messages) {
  let i = 0;
  const el = document.getElementById("loadingText");
  el.textContent = messages[0];
  showScreen("screen-loading");
  const interval = setInterval(() => {
    i = (i + 1) % messages.length;
    el.textContent = messages[i];
  }, 1600);
  return () => clearInterval(interval);
}

function showError(message) {
  document.getElementById("errorText").textContent = message;
  showScreen("screen-error");
}

// ---------------------------------------------------------------------------
// Step 1: intake -> clarifying questions
// ---------------------------------------------------------------------------

async function handleSubmitIntake() {
  const profile = {
    headline: val("fHeadline"),
    about: val("fAbout"),
    experience: val("fExperience"),
    skills: val("fSkills"),
    goal: val("fGoal"),
  };
  const jd = val("fJD");

  if (!profile.headline || !profile.about || !profile.experience || !profile.skills || !profile.goal) {
    alert("Fill in all 5 required fields — the roast needs real content to work with.");
    return;
  }

  state.profile = profile;
  state.jd = jd;

  const stopLoading = setLoading(LOADING_CLARIFY);
  try {
    const res = await fetch(API_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "clarify", profile }),
    });
    if (!res.ok) throw new Error(`Server responded ${res.status}`);
    const data = await res.json();
    stopLoading();
    renderClarify(data.questions || []);
    showScreen("screen-clarify");
  } catch (err) {
    stopLoading();
    showError(
      "Couldn't reach the AI service for clarifying questions. Check that GROQ_API_KEY and/or GEMINI_API_KEY are set in your Netlify environment variables, then try again.\n\n" +
      String(err.message || err)
    );
  }
}

function val(id) {
  return document.getElementById(id).value.trim();
}

function renderClarify(questions) {
  const container = document.getElementById("clarifyQuestions");
  container.innerHTML = "";
  questions.forEach((q, i) => {
    const div = document.createElement("div");
    div.className = "clarify-q";
    div.innerHTML = `
      <label><span class="qnum">Q${i + 1}</span>${escapeHtml(q.question)}</label>
      <input type="text" class="clarify-answer" data-question="${escapeHtml(q.question)}" placeholder="Your answer…" />
    `;
    container.appendChild(div);
  });
}

// ---------------------------------------------------------------------------
// Step 2: clarifying answers -> full generation
// ---------------------------------------------------------------------------

async function handleSubmitClarify() {
  const answers = Array.from(document.querySelectorAll(".clarify-answer")).map((inp) => ({
    question: inp.dataset.question,
    answer: inp.value.trim() || "Not specified",
  }));
  state.clarifyAnswers = answers;

  const stopLoading = setLoading(LOADING_GENERATE);
  try {
    const res = await fetch(API_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "generate",
        profile: state.profile,
        answers,
        jd: state.jd || null,
      }),
    });
    if (!res.ok) throw new Error(`Server responded ${res.status}`);
    const data = await res.json();
    stopLoading();

    state.roast = data;
    computeDeterministicMetrics();
    renderReport();
    document.getElementById("startOverBtn").style.display = "flex";
    showScreen("screen-report");
  } catch (err) {
    stopLoading();
    showError(
      "Couldn't reach the AI service to generate the roast. Check your Netlify environment variables and function logs, then try again.\n\n" +
      String(err.message || err)
    );
  }
}

// ---------------------------------------------------------------------------
// Deterministic engines (no AI)
// ---------------------------------------------------------------------------

function computeDeterministicMetrics() {
  state.keywordResult = state.jd ? keywordMatchScore(fullProfileText(), state.jd) : null;

  const beforeText = state.profile.experience;
  const afterText = (state.roast?.rebuild?.experienceBullets || []).map((b) => b.after).join("\n");

  state.qualityBefore = textQualityMetrics(beforeText);
  state.qualityAfter = afterText ? textQualityMetrics(afterText) : null;
}

function fullProfileText() {
  const p = state.profile;
  return [p.headline, p.about, p.experience, p.skills].filter(Boolean).join(" \n ");
}

// ---------------------------------------------------------------------------
// Rendering: report
// ---------------------------------------------------------------------------

function renderReport() {
  const r = state.roast;
  const body = document.getElementById("reportBody");

  const tabs = [
    { id: "sec-reportcard", label: "Report Card" },
    { id: "sec-roast", label: "The Roast" },
    { id: "sec-rebuild", label: "The Rebuild" },
    { id: "sec-scoring", label: "Scoring" },
    { id: "sec-plan", label: "7-Day Plan" },
    { id: "sec-summary", label: "Summary" },
  ];
  document.getElementById("reportTabs").innerHTML = tabs.map((t) =>
    `<button class="tab-btn" data-target="${t.id}">${t.label}</button>`
  ).join("");
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById(btn.dataset.target).scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  body.innerHTML = `
    ${renderReportCard(r)}
    ${renderRoast(r)}
    ${renderRebuild(r)}
    ${renderScoring(r)}
    ${renderPlan(r)}
    ${renderSummary(r)}
  `;

  wireCopyButtons();
  wireMetricToggles();
}

function renderReportCard(r) {
  const rc = r.reportCard || {};
  const items = [
    ["Headline", rc.headline],
    ["About — Hook", rc.aboutHook],
    ["About — Full", rc.aboutFull],
    ["Experience", rc.experience],
    ["Skills & Keywords", rc.skillsKeywords],
  ];
  return `
    <div class="section-block" id="sec-reportcard">
      <div class="section-heading">Profile Report Card</div>
      <div class="section-sub">What a recruiter actually thinks in the first 3 seconds.</div>

      <div class="grade-stamp-wrap">
        <div class="grade-stamp">${rc.overall ?? "—"}<span>OVERALL / 100</span></div>
        <div class="grade-note">This is where you're starting from. Every number below explains itself in the sections that follow.</div>
      </div>

      <div class="card-grid" style="margin-top:22px;">
        ${items.map(([name, data]) => `
          <div class="report-card">
            <div class="report-card-top">
              <div class="report-card-name">${escapeHtml(name)}</div>
              <div class="report-card-score ${scoreClass(data?.score)}">${data?.score ?? "—"}</div>
            </div>
            <div class="report-card-reaction">${escapeHtml(data?.reaction || "")}</div>
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

function scoreClass(score) {
  if (score === undefined || score === null) return "";
  return score >= 7 ? "good" : "";
}

function renderRoast(r) {
  const problems = r.problems || [];
  return `
    <div class="section-block" id="sec-roast">
      <div class="section-heading">The Roast</div>
      <div class="section-sub">Specific, not vague — your own words, quoted back.</div>
      ${problems.map((p) => `
        <div class="problem-item">
          <span class="problem-section-tag">${escapeHtml(p.section)}</span>
          <div class="problem-quote">${escapeHtml(p.problem)}</div>
          <div class="problem-row"><strong>Why it hurts:</strong> ${escapeHtml(p.whyItHurts)}</div>
          <div class="problem-row"><strong>Invisible cost:</strong> ${escapeHtml(p.invisibleCost)}</div>
        </div>
      `).join("")}
    </div>
  `;
}

function renderRebuild(r) {
  const rb = r.rebuild || {};
  return `
    <div class="section-block" id="sec-rebuild">
      <div class="section-heading">The Rebuild</div>
      <div class="section-sub">Every section, rewritten, with the reasoning behind it.</div>

      <div style="margin-bottom:24px;">
        <div class="form-label" style="margin-bottom:12px;">Headline options</div>
        ${(rb.headlineOptions || []).map((h) => `
          <div class="rebuild-card">
            <div class="rebuild-label">${escapeHtml(h.style)}</div>
            <div class="rebuild-text">${escapeHtml(h.text)}</div>
            <div class="rebuild-when">${escapeHtml(h.whenToUse)}</div>
          </div>
        `).join("")}
      </div>

      <div style="margin-bottom:24px;">
        <div class="form-label" style="margin-bottom:12px;">About section — rewritten</div>
        <div class="rebuild-card">
          <div class="rebuild-text" style="white-space:pre-wrap;">${escapeHtml(rb.about?.rewrite || "")}</div>
        </div>
        <div class="tag-list" style="margin-top:12px;">
          ${(rb.about?.keywordsUsed || []).map((k) => `<span class="tag">${escapeHtml(k)}</span>`).join("")}
        </div>
      </div>

      <div style="margin-bottom:24px;">
        <div class="form-label" style="margin-bottom:12px;">Experience bullets — before / after</div>
        ${(rb.experienceBullets || []).map((b) => `
          <div class="bullet-diff">
            <div class="bullet-before">${escapeHtml(b.before)}</div>
            <div class="diff-arrow">↓ rewritten</div>
            <div class="bullet-after">${escapeHtml(b.after)}</div>
          </div>
        `).join("")}
      </div>

      <div>
        <div class="form-label" style="margin-bottom:12px;">Skills</div>
        <div style="display:flex; flex-direction:column; gap:14px;">
          <div>
            <div class="kw-col-label matched" style="margin-bottom:8px;">Add these</div>
            <div class="tag-list">${(rb.skillsToAdd || []).map((s) => `<span class="tag add">${escapeHtml(s)}</span>`).join("")}</div>
          </div>
          <div>
            <div class="kw-col-label missing" style="margin-bottom:8px;">Remove these</div>
            <div class="tag-list">${(rb.skillsToRemove || []).map((s) => `<span class="tag remove">${escapeHtml(s)}</span>`).join("")}</div>
          </div>
          <div>
            <div class="form-label" style="margin-bottom:8px;">Pin to top</div>
            <div class="tag-list">${(rb.skillsToPin || []).map((s) => `<span class="tag pin">${escapeHtml(s)}</span>`).join("")}</div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderScoring(r) {
  const sc = r.scorecard || {};
  const rows = [
    ["Headline", sc.headline],
    ["About (Hook)", sc.aboutHook],
    ["About (Full)", sc.aboutFull],
    ["Experience", sc.experience],
    ["Skills / Keywords", sc.skillsKeywords],
  ];

  const kw = state.keywordResult;
  const qb = state.qualityBefore;
  const qa = state.qualityAfter;

  return `
    <div class="section-block" id="sec-scoring">
      <div class="section-heading">Scoring</div>
      <div class="section-sub">The AI's before/after scorecard, plus two deterministic checks that don't rely on AI opinion at all.</div>

      <table class="scorecard-table">
        <thead><tr><th>Section</th><th>Before</th><th></th><th>After</th><th>Change</th></tr></thead>
        <tbody>
          ${rows.map(([name, d]) => `
            <tr>
              <td>${escapeHtml(name)}</td>
              <td class="before-val">${d?.before ?? "—"}</td>
              <td>→</td>
              <td class="after-val">${d?.after ?? "—"}</td>
              <td class="delta">${d ? "+" + (d.after - d.before) : "—"}</td>
            </tr>
          `).join("")}
          <tr class="scorecard-total-row">
            <td>OVERALL</td>
            <td class="before-val">${sc.overallBefore ?? "—"}</td>
            <td>→</td>
            <td class="after-val">${sc.overallAfter ?? "—"}</td>
            <td class="delta">${sc.overallAfter !== undefined ? "+" + (sc.overallAfter - sc.overallBefore) : "—"}</td>
          </tr>
        </tbody>
      </table>

      ${kw ? `
        <div class="metric-panel">
          <div class="metric-panel-head" data-role="metric-toggle">
            <span>Keyword match vs. target job description — ${kw.score}/100</span>
            <span>why?</span>
          </div>
          <div class="metric-panel-explain" data-role="metric-explain">
            Deterministic overlap check, no AI involved: we pull the top weighted terms out of the job description you pasted (single words and two-word phrases, frequency-weighted) and check how many appear anywhere in your profile text. This is the same basic idea an ATS keyword filter runs.
          </div>
          <div class="keyword-lists">
            <div>
              <div class="kw-col-label matched">Matched (${kw.matched.length})</div>
              <div class="tag-list">${kw.matched.map((k) => `<span class="tag add">${escapeHtml(k)}</span>`).join("")}</div>
            </div>
            <div>
              <div class="kw-col-label missing">Missing (${kw.missing.length})</div>
              <div class="tag-list">${kw.missing.map((k) => `<span class="tag remove">${escapeHtml(k)}</span>`).join("")}</div>
            </div>
          </div>
        </div>
      ` : ""}

      ${qa ? `
        <div class="metric-panel">
          <div class="metric-panel-head" data-role="metric-toggle">
            <span>Text-quality diff — experience bullets</span>
            <span>why?</span>
          </div>
          <div class="metric-panel-explain" data-role="metric-explain">
            Also deterministic: we count things recruiters scan for mechanically — bullets that lead with a strong action verb, bullets that contain a number, and filler phrases like "responsible for." Counted once on your original bullets, once on the rewrite.
          </div>
          <div class="metric-grid">
            <div class="metric-item">
              <div class="metric-item-label">Action-verb-led bullets</div>
              <div class="metric-item-vals"><span class="before">${qb.actionVerbCount}/${qb.totalBullets}</span><span class="arrow">→</span><span class="after">${qa.actionVerbCount}/${qa.totalBullets}</span></div>
            </div>
            <div class="metric-item">
              <div class="metric-item-label">Quantified achievements</div>
              <div class="metric-item-vals"><span class="before">${qb.quantifiedCount}/${qb.totalBullets}</span><span class="arrow">→</span><span class="after">${qa.quantifiedCount}/${qa.totalBullets}</span></div>
            </div>
            <div class="metric-item">
              <div class="metric-item-label">Weak filler phrases</div>
              <div class="metric-item-vals"><span class="before">${qb.weakPhraseCount}</span><span class="arrow">→</span><span class="after">${qa.weakPhraseCount}</span></div>
            </div>
          </div>
        </div>
      ` : ""}
    </div>
  `;
}

function renderPlan(r) {
  const plan = r.sevenDayPlan || [];
  return `
    <div class="section-block" id="sec-plan">
      <div class="section-heading">7-Day Activation Plan</div>
      <div class="section-sub">Not just profile edits — actions that get the profile actually seen.</div>
      ${plan.map((d) => `
        <div class="plan-day">
          <div class="plan-day-num">${String(d.day).padStart(2, "0")}</div>
          <div>
            <div class="plan-day-title">${escapeHtml(d.title)}</div>
            <ul class="plan-day-details">${(d.details || []).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
            ${d.draftPost ? `<div class="plan-draft"><button class="copy-btn" data-role="copy" data-copytext="${encodeURIComponent(d.draftPost)}">Copy</button>${escapeHtml(d.draftPost)}</div>` : ""}
            ${d.messageTemplate ? `<div class="plan-draft"><button class="copy-btn" data-role="copy" data-copytext="${encodeURIComponent(d.messageTemplate)}">Copy</button>${escapeHtml(d.messageTemplate)}</div>` : ""}
          </div>
        </div>
      `).join("")}
    </div>
  `;
}

function renderSummary(r) {
  const s = r.summaryCard || {};
  return `
    <div class="section-block" id="sec-summary">
      <div class="section-heading">What I Learned Today</div>
      <div class="section-sub">Ready to screenshot and post.</div>
      <div class="summary-card-final">
        <div class="kicker">I let AI roast my LinkedIn profile today</div>
        <div class="summary-scores">
          <div class="summary-score-block">
            <div class="summary-score-num before-c">${s.before ?? "—"}</div>
            <div class="summary-score-label">Before</div>
          </div>
          <div class="summary-arrow">→</div>
          <div class="summary-score-block">
            <div class="summary-score-num after-c">${s.after ?? "—"}</div>
            <div class="summary-score-label">After</div>
          </div>
        </div>
        <div class="summary-mistakes">
          <div class="form-label" style="margin-bottom:10px;">Top 3 mistakes I was making</div>
          <ul>${(s.topMistakes || []).map((m, i) => `<li>${i + 1}. ${escapeHtml(m)}</li>`).join("")}</ul>
        </div>
        <div class="summary-biggest">"${escapeHtml(s.biggestDifference || "")}"</div>
      </div>
    </div>
  `;
}

// ---------------------------------------------------------------------------
// Post-render wiring
// ---------------------------------------------------------------------------

function wireCopyButtons() {
  document.querySelectorAll('[data-role="copy"]').forEach((btn) => {
    btn.addEventListener("click", () => {
      const text = decodeURIComponent(btn.dataset.copytext);
      navigator.clipboard.writeText(text).then(() => {
        btn.textContent = "Copied";
        setTimeout(() => (btn.textContent = "Copy"), 1400);
      });
    });
  });
}

function wireMetricToggles() {
  document.querySelectorAll('[data-role="metric-toggle"]').forEach((head) => {
    head.addEventListener("click", () => {
      head.parentElement.querySelector('[data-role="metric-explain"]').classList.toggle("open");
    });
  });
}

// ---------------------------------------------------------------------------
// Utils
// ---------------------------------------------------------------------------

function escapeHtml(str) {
  if (str === undefined || str === null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
