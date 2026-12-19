/* =========================================================
   PPDM Elasticsearch Troubleshooter — Application Logic
   ========================================================= */

'use strict';

/* ── State ────────────────────────────────────────────────── */
const state = {
  activeChecks:  new Set(),
  checkResults:  {},
  selectedError: null,
  darkMode:      false,
  settings: {
    ppdmHost:   '192.168.1.50',
    ppdmPort:   '8443',
    esHost:     '192.168.1.100',
    esPort:     '9200',
    esProtocol: 'http',
    esUser:     'ppdm_search',
    esPass:     ''
  }
};

/* ── Utilities ────────────────────────────────────────────── */
const sleep = ms => new Promise(r => setTimeout(r, ms));

function $(id)   { return document.getElementById(id); }
function ts()    { return new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC'; }

/**
 * Escape text for use in HTML element content AND quoted attribute values.
 * Every value interpolated into an innerHTML template must go through this,
 * including our own data.js text: AI output, API error bodies and future
 * data edits are all untrusted as far as the DOM is concerned.
 */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function addLog(message, type = 'info') {
  const viewer = $('logViewer');
  if (!viewer) return;
  const line = document.createElement('div');
  line.className = `log-line log-${type}`;
  line.textContent = `[${ts()}] ${type.toUpperCase().padEnd(5)}: ${message}`;
  viewer.appendChild(line);
  viewer.scrollTop = viewer.scrollHeight;
}

function copyToClipboard(el) {
  const text = el.dataset.cmd || el.textContent.trim();
  navigator.clipboard.writeText(text).then(() => {
    const prev = el.textContent;
    el.textContent = '✓ Copied!';
    el.style.color = '#a5d6a7';
    setTimeout(() => { el.textContent = prev; el.style.color = ''; }, 2000);
  }).catch(() => {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  });
}

/* ── Settings Panel ───────────────────────────────────────── */
const LS_KEY = 'ppdmEsTroubleshooter.settings';

function persistSettings() {
  const { ppdmHost, ppdmPort, esHost, esPort, esProtocol, esUser } = state.settings;
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ ppdmHost, ppdmPort, esHost, esPort, esProtocol, esUser }));
  } catch (_) { /* storage unavailable — proceed without */ }
}

function restoreSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (saved) Object.assign(state.settings, saved);
  } catch (_) { /* corrupt entry — ignore */ }
}

function toggleSettings() {
  const panel = $('settingsPanel');
  panel.classList.toggle('open');
}

function saveSettings() {
  state.settings.ppdmHost     = $('cfgPpdmHost').value.trim()     || state.settings.ppdmHost;
  state.settings.ppdmPort     = $('cfgPpdmPort').value.trim()     || state.settings.ppdmPort;
  state.settings.esHost       = $('cfgEsHost').value.trim()       || state.settings.esHost;
  state.settings.esPort       = $('cfgEsPort').value.trim()       || state.settings.esPort;
  state.settings.esProtocol   = $('cfgEsProtocol').value          || 'http';
  state.settings.esUser       = $('cfgEsUser').value.trim()       || state.settings.esUser;
  state.settings.esPass       = $('cfgEsPass').value.trim()       || state.settings.esPass       || '';
  state.settings.anthropicKey = $('cfgAnthropicKey').value.trim() || state.settings.anthropicKey || '';
  persistSettings();
  addLog(`Settings saved — ES: ${state.settings.esProtocol}://${state.settings.esHost}:${state.settings.esPort}`, 'info');
  toggleSettings();
}

/* ── Dark Mode ────────────────────────────────────────────── */
function toggleDarkMode() {
  state.darkMode = !state.darkMode;
  document.documentElement.setAttribute('data-theme', state.darkMode ? 'dark' : '');
  $('darkModeBtn').textContent = state.darkMode ? '☀️' : '🌙';
  addLog(`Switched to ${state.darkMode ? 'dark' : 'light'} mode`, 'info');
}

/* ── Diagnostic Items ─────────────────────────────────────── */
function toggleDiagnostic(el) {
  document.querySelectorAll('.diagnostic-item').forEach(d => d.classList.remove('active'));
  el.classList.add('active');
}

/* ── Run a Single Check ───────────────────────────────────── */
async function runCheck(type) {
  if (state.activeChecks.has(type)) return;
  state.activeChecks.add(type);

  const btn      = document.querySelector(`[data-check="${type}"]`);
  const progBar  = $(`progress-${type}`);
  const progFill = progBar.querySelector('.progress-fill');
  const panel    = $(`result-${type}`);

  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Running…'; }
  progBar.classList.add('active');
  panel.classList.remove('show');
  addLog(`Starting check: ${type}`, 'info');

  for (let i = 0; i <= 100; i += 25) {
    progFill.style.width = `${i}%`;
    await sleep(280);
  }

  const scenario  = diagnosticScenarios[type];
  const critical  = scenario.checks.some(c => c.status === 'critical');
  const hasIssue  = scenario.checks.some(c => c.status !== 'pass');
  state.checkResults[type] = { critical, hasIssue };

  panel.className = `result-panel show ${critical ? 'result-error' : hasIssue ? 'result-warning' : 'result-success'}`;
  panel.innerHTML = buildResultHTML(scenario, critical, hasIssue);

  progBar.classList.remove('active');
  progFill.style.width = '0%';
  if (btn) { btn.disabled = false; btn.innerHTML = 'Re-check'; }

  state.activeChecks.delete(type);
  addLog(`Check "${type}" → ${critical ? 'CRITICAL' : hasIssue ? 'WARNING' : 'PASS'}`,
    critical ? 'error' : hasIssue ? 'warn' : 'ok');
  updateWorkflowStep2(type, critical, hasIssue);
}

function buildResultHTML(scenario, critical, hasIssue) {
  const iconMap   = { pass: '✅', warning: '⚠️', critical: '❌' };
  const colorMap  = { pass: 'detail-pass', warning: 'detail-warning', critical: 'detail-critical' };
  const sevMap    = { pass: 'low', warning: 'medium', critical: 'critical' };

  let html = `<div class="section-label">Diagnostic Results</div>`;
  scenario.checks.forEach(c => {
    html += `
      <div class="check-row">
        <span class="check-row-icon">${iconMap[c.status] || '❓'}</span>
        <div class="check-row-body">
          <div class="check-row-name">${escapeHtml(c.name)}</div>
          <div class="check-row-detail ${colorMap[c.status] || ''}">${escapeHtml(c.detail)}</div>
        </div>
        <span class="severity-indicator severity-${sevMap[c.status] || 'low'}">${escapeHtml(String(c.status).toUpperCase())}</span>
      </div>`;
  });

  if (scenario.remediation.length) {
    html += `<div class="section-label" style="margin-top:16px;">Recommended Actions</div>`;
    scenario.remediation.forEach((action, i) => {
      html += `<div class="remediation-step"><span class="step-num">${i + 1}.</span><span>${escapeHtml(action)}</span></div>`;
    });
  }
  return html;
}

/* ── Full Diagnostics ─────────────────────────────────────── */
async function runFullDiagnostics() {
  const btn     = $('fullDiagBtn');
  const spinner = $('fullDiagSpinner');

  btn.disabled = true;
  spinner.style.display = 'inline-block';
  addLog('Starting full system diagnostics…', 'info');

  for (const type of Object.keys(diagnosticScenarios)) {
    await runCheck(type);
    await sleep(400);
  }

  spinner.style.display = 'none';
  btn.disabled = false;
  refreshMetrics();
  addLog('Full diagnostics complete.', 'ok');
}

/* ── Metrics ──────────────────────────────────────────────── */
function refreshMetrics() {
  const results   = state.checkResults;
  const anyCrit   = Object.values(results).some(r => r.critical);
  const anyWarn   = Object.values(results).some(r => r.hasIssue);
  const hasData   = Object.keys(results).length > 0;

  const statusBadge = $('overallStatus');
  const indexVal    = $('indexHealth');
  const esNodes     = $('esNodes');
  const lastBackup  = $('lastBackup');
  const queryRate   = $('queryRate');

  if (hasData) {
    if (anyCrit) {
      statusBadge.className = 'status-badge status-critical';
      statusBadge.textContent = '🔴 Critical Issues';
      if (indexVal) { indexVal.textContent = 'RED'; indexVal.className = 'metric-value critical'; }
    } else if (anyWarn) {
      statusBadge.className = 'status-badge status-warning';
      statusBadge.textContent = '🟡 Warnings Present';
      if (indexVal) { indexVal.textContent = 'YELLOW'; indexVal.className = 'metric-value warn'; }
    } else {
      statusBadge.className = 'status-badge status-healthy';
      statusBadge.textContent = '🟢 System Healthy';
      if (indexVal) { indexVal.textContent = 'GREEN'; indexVal.className = 'metric-value ok'; }
    }
  }

  if (esNodes)    { esNodes.textContent = '3 / 3'; esNodes.className = 'metric-value ok'; }
  if (lastBackup) { lastBackup.textContent = '2 h ago'; }
  if (queryRate)  { queryRate.textContent = '450 / s'; }

  addLog('Metrics refreshed.', 'info');
}

/* ── Workflow ─────────────────────────────────────────────── */
function selectErrorPattern(pattern) {
  state.selectedError = pattern;

  document.querySelectorAll('.error-tag').forEach(t => {
    t.classList.toggle('selected', t.dataset.pattern === pattern);
  });

  const data  = errorPatterns[pattern];
  const step1 = $('step1');
  const step3 = $('step3');

  step1.classList.add('completed');
  step3.style.opacity = '1';

  const sevLabel = { critical: 'severity-critical', high: 'severity-high', medium: 'severity-medium', low: 'severity-low' };
  const steps = data.steps.map(s => `<li style="margin: 7px 0;">${escapeHtml(s)}</li>`).join('');
  const cmds  = data.commands.map(c => `
    <div class="code-block" onclick="copyToClipboard(this)" data-cmd="${escapeHtml(c)}">${escapeHtml(c)}</div>`).join('');

  $('remediationActions').innerHTML = `
    <div style="margin-bottom:14px;">
      <span class="severity-indicator ${sevLabel[data.severity] || 'severity-low'}">${escapeHtml(String(data.severity).toUpperCase())} SEVERITY</span>
      <h3 style="margin-top:10px; font-size:1.05rem;">${escapeHtml(data.title)}</h3>
    </div>
    <div class="section-label">Resolution Steps</div>
    <ol style="padding-left:20px; margin-bottom:16px;">${steps}</ol>
    <div class="section-label">Useful Commands</div>
    ${cmds}`;

  addLog(`Error pattern selected: ${data.title}`, 'info');
}

function updateWorkflowStep2(type, critical, hasIssue) {
  const step2 = $('step2');
  step2.style.opacity = '1';
  step2.classList.add('completed');

  const color  = critical ? 'var(--danger)' : hasIssue ? 'var(--warning)' : 'var(--success)';
  const status = critical ? 'CRITICAL' : hasIssue ? 'WARNING' : 'HEALTHY';
  const label  = diagnosticScenarios[type]?.label || type;

  const container = $('diagnosticResults');
  let entry = container.querySelector(`[data-check-type="${type}"]`);
  if (!entry) {
    if (!container.querySelector('[data-check-type]')) container.textContent = '';
    entry = document.createElement('div');
    entry.dataset.checkType = type;
    container.appendChild(entry);
  }
  entry.style.cssText = `margin:5px 0; padding:8px 12px; background:${color}18; border-radius:8px; border-left:3px solid ${color};`;
  entry.innerHTML = `<strong>${escapeHtml(label)}:</strong><span style="color:${color}; font-weight:700; margin-left:6px;">${status}</span>`;
}

/* ── Export ───────────────────────────────────────────────── */
function exportReport() {
  addLog('Generating diagnostic report…', 'info');

  const report = {
    metadata: {
      generatedAt: new Date().toISOString(),
      tool:        'PPDM ES Troubleshooter v1.1.0',
      ppdmHost:    state.settings.ppdmHost,
      esHost:      state.settings.esHost,
      esPort:      state.settings.esPort
    },
    summary: {
      anyCritical:  Object.values(state.checkResults).some(r => r.critical),
      anyWarning:   Object.values(state.checkResults).some(r => r.hasIssue),
      checksRun:    Object.keys(state.checkResults).length,
      selectedErrorPattern: state.selectedError
    },
    checkResults: Object.fromEntries(
      Object.entries(state.checkResults).map(([k, v]) => [
        k,
        {
          label:    diagnosticScenarios[k]?.label,
          critical: v.critical,
          hasIssue: v.hasIssue,
          checks:   diagnosticScenarios[k]?.checks,
          remediation: diagnosticScenarios[k]?.remediation
        }
      ])
    )
  };

  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = `ppdm-es-diagnostic-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  addLog('Report exported to downloads.', 'ok');
}

function printReport() {
  window.print();
}

/* ── Log Viewer ───────────────────────────────────────────── */
function clearLogs() {
  $('logViewer').innerHTML = '';
  addLog('Log viewer cleared.', 'info');
}

/* ── AI Diagnose — Claude Haiku 5.5 ──────────────────────── */

function toggleAiPanel() {
  const panel = $('aiDiagnosePanel');
  const btn   = $('aiToggleBtn');
  const open  = panel.style.display === 'none';
  panel.style.display = open ? 'block' : 'none';
  btn.textContent = open ? '▲ Collapse' : '▼ Expand';
}

function clearAiOutput() {
  $('aiLogInput').value = '';
  $('aiOutput').style.display = 'none';
  $('aiOutputBody').textContent = '';
  $('aiRedactedNote').textContent = '';
}

function redactPII(text) {
  return text
    .replace(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, '[IP]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g, '[EMAIL]')
    .replace(/\b(?:password|passwd|pwd|secret|token|key)\s*[:=]\s*\S+/gi, '[CREDENTIAL]=***')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/g, 'Bearer [TOKEN]')
    .replace(/"(?:password|passwd|pwd|secret|token|key)"\s*:\s*"[^"]*"/gi, '"[CREDENTIAL_KEY]":"***"')
    .replace(/Authorization:\s*Basic\s+[A-Za-z0-9+/]+=*/gi, 'Authorization: Basic [REDACTED]');
}

const _AI_SCHEMA = {
  name: 'ppdm_es_diagnosis',
  description: 'Structured PPDM/ES root-cause diagnosis',
  input_schema: {
    type: 'object',
    properties: {
      root_cause:        { type: 'string', description: 'One-sentence root cause diagnosis' },
      severity:         { type: 'string', enum: ['Critical', 'High', 'Medium', 'Low'] },
      affected_component: { type: 'string', description: 'ES or PPDM subsystem affected' },
      actions:          { type: 'array', items: { type: 'string' },
                          description: 'Numbered remediation steps with exact CLI commands' },
      prevention:       { type: 'string', description: '1–2 sentences on preventing recurrence' },
    },
    required: ['root_cause', 'severity', 'affected_component', 'actions', 'prevention'],
  },
};

// Claude Haiku 5.5 thinks by default; a forced tool call skips thinking anyway,
// and thinking is off explicitly so diagnoses stay fast (allowed at effort high
// or below). Prompt caching is generally available, so no beta header is needed.
function buildDiagnosisRequest(prompt) {
  return {
        model: 'claude-haiku-5-5',
        max_tokens: 2048,
        thinking: { type: 'disabled' },
        output_config: { effort: 'medium' },
        system: [
          {
            type: 'text',
            text: 'You are an expert Dell EMC PowerProtect Data Manager (PPDM) and Elasticsearch administrator. '
              + 'Analyse the provided log excerpt or symptom description. '
              + 'You MUST call the ppdm_es_diagnosis tool with your structured analysis. '
              + 'Use real PPDM/ES commands (mminfo, nsradmin, curl ES REST API, etc.) in the actions array.',
            cache_control: { type: 'ephemeral' },
          },
        ],
        tools: [{ ..._AI_SCHEMA, cache_control: { type: 'ephemeral' } }],
        tool_choice: { type: 'tool', name: 'ppdm_es_diagnosis' },
        messages: [{ role: 'user', content: prompt }],
  };
}

function parseDiagnosisResponse(data) {
  if (data.stop_reason === 'refusal') {
    throw new Error('Claude declined to diagnose this input. Remove unrelated or sensitive content and try again.');
  }
  const toolUse = data.content?.find(b => b.type === 'tool_use');
  if (toolUse?.input) return toolUse.input;
  // Fallback: the model returned text instead of a tool call. Read text blocks
  // by type; a response can start with a thinking block.
  const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  return { root_cause: text || '(no response)',
           severity: 'Unknown', affected_component: 'Unknown', actions: [], prevention: '' };
}

async function callClaudeAPI(prompt, apiKey) {
  const controller = new AbortController();
  const timeoutId  = setTimeout(() => controller.abort(), 30_000);
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      signal: controller.signal,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2026-10-21',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(buildDiagnosisRequest(prompt)),
    });
    if (!resp.ok) {
      const err = await resp.text();
      throw new Error(`Claude API ${resp.status}: ${err}`);
    }
    return parseDiagnosisResponse(await resp.json());
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Request timed out after 30 seconds.', { cause: err });
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

function _severityColor(sev) {
  const map = { Critical: '#ef4444', High: '#f97316', Medium: '#f59e0b', Low: '#22c55e' };
  return map[sev] || 'var(--muted)';
}

function _renderDiagnosisCards(d) {
  const esc = escapeHtml;
  const sev = d.severity || 'Unknown';
  const color = _severityColor(sev);

  // d comes from model output: don't trust its shape either.
  const actions = Array.isArray(d.actions) ? d.actions : [];
  const actionsHtml = actions.map((a, i) => `
    <div style="display:flex; gap:8px; align-items:flex-start; margin-bottom:6px;">
      <span style="min-width:20px; font-weight:600; color:var(--muted)">${i + 1}.</span>
      <code class="copy-cmd" style="
        flex:1; display:block; background:var(--code-bg); border:1px solid var(--border);
        border-radius:4px; padding:6px 10px; font-size:0.82rem; cursor:pointer;
        white-space:pre-wrap; word-break:break-all;"
        data-cmd="${esc(a)}"
        onclick="copyToClipboard(this)"
        title="Click to copy">${esc(a)}</code>
    </div>`).join('');

  return `
    <div style="display:flex; flex-direction:column; gap:12px;">
      <div style="display:flex; align-items:center; gap:10px;">
        <span style="background:${color}; color:#fff; border-radius:4px;
          padding:2px 10px; font-size:0.8rem; font-weight:700; letter-spacing:.04em;">${esc(sev)}</span>
        <span style="font-weight:600; color:var(--text)">${esc(d.affected_component || '')}</span>
      </div>
      <div style="background:var(--card-bg); border:1px solid var(--border); border-radius:8px; padding:14px;">
        <div style="font-size:0.75rem; font-weight:700; color:var(--muted); text-transform:uppercase; margin-bottom:4px;">Root Cause</div>
        <div style="color:var(--text); line-height:1.5">${esc(d.root_cause || '')}</div>
      </div>
      ${actionsHtml ? `<div style="background:var(--card-bg); border:1px solid var(--border); border-radius:8px; padding:14px;">
        <div style="font-size:0.75rem; font-weight:700; color:var(--muted); text-transform:uppercase; margin-bottom:10px;">Immediate Actions <span style="font-weight:400; font-size:0.7rem">(click to copy)</span></div>
        ${actionsHtml}
      </div>` : ''}
      ${d.prevention ? `<div style="background:var(--card-bg); border:1px solid var(--border); border-radius:8px; padding:14px;">
        <div style="font-size:0.75rem; font-weight:700; color:var(--muted); text-transform:uppercase; margin-bottom:4px;">Prevention</div>
        <div style="color:var(--text); line-height:1.5">${esc(d.prevention)}</div>
      </div>` : ''}
    </div>`;
}

async function runAiDiagnose() {
  const apiKey = state.settings.anthropicKey || $('cfgAnthropicKey')?.value?.trim();
  if (!apiKey) {
    addLog('Anthropic API key required — open Settings and enter your sk-ant-… key.', 'error');
    alert('Please enter your Anthropic API key in Settings (⚙️) first.');
    return;
  }

  const rawInput = $('aiLogInput').value.trim();
  if (!rawInput) {
    addLog('AI Diagnose: no input provided.', 'warn');
    return;
  }

  const btn = $('aiDiagnoseBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Analysing…';
  $('aiOutput').style.display = 'none';
  addLog('AI Diagnose: redacting PII…', 'info');

  try {
    const redacted = redactPII(rawInput);
    const piiCount = (rawInput.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) || []).length
                   + (rawInput.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/gi) || []).length;

    addLog('AI Diagnose: calling Claude Haiku 5.5 for analysis…', 'info');
    const diag = await callClaudeAPI(redacted, apiKey);

    $('aiOutputBody').innerHTML = _renderDiagnosisCards(diag);
    $('aiRedactedNote').textContent = piiCount > 0
      ? `ℹ️  ${piiCount} PII token(s) were automatically redacted before sending to the AI.`
      : 'ℹ️  No PII patterns detected in the input.';
    $('aiOutput').style.display = 'block';
    addLog('AI Diagnose complete.', 'ok');
  } catch (err) {
    addLog(`AI Diagnose error: ${err.message}`, 'error');
    $('aiOutputBody').innerHTML = `<p style="color:var(--danger)">Error: ${escapeHtml(err.message)}</p>`;
    $('aiOutput').style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.innerHTML = '🔍 Analyse with AI';
  }
}

/* ── Live ES Cluster Health ───────────────────────────────── */
async function fetchLiveEsHealth() {
  const { esHost, esPort, esProtocol, esUser, esPass } = state.settings;
  const proto = esProtocol || 'http';
  const btn = $('liveCheckBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
  addLog(`Live ES health check → ${proto}://${esHost}:${esPort}/_cluster/health`, 'info');

  try {
    const url = `${proto}://${esHost}:${esPort}/_cluster/health`;
    const headers = { 'Accept': 'application/json' };
    if (esUser && esPass) {
      headers['Authorization'] = 'Basic ' + btoa(`${esUser}:${esPass}`);
    }
    const controller = new AbortController();
    const timeoutId  = setTimeout(() => controller.abort(), 10_000);
    let resp;
    try {
      resp = await fetch(url, { method: 'GET', headers, signal: controller.signal });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
    }
    const data = await resp.json();

    /* Map ES status → metric cards */
    const statusMap = { green: 'GREEN', yellow: 'YELLOW', red: 'RED' };
    const classMap  = { green: 'ok',    yellow: 'warn',    red: 'critical' };
    const emojiMap  = { green: '🟢',    yellow: '🟡',      red: '🔴' };
    const badgeMap  = { green: 'status-healthy', yellow: 'status-warning', red: 'status-critical' };

    const s = data.status || 'unknown';

    const indexVal   = $('indexHealth');
    const esNodes    = $('esNodes');
    const statusBadge = $('overallStatus');

    if (indexVal) {
      indexVal.textContent = statusMap[s] || s.toUpperCase();
      indexVal.className   = `metric-value ${classMap[s] || ''}`;
    }
    if (esNodes) {
      const total  = data.number_of_nodes || '?';
      const active = data.number_of_data_nodes || total;
      esNodes.textContent = `${active} / ${total}`;
      esNodes.className   = 'metric-value ok';
    }
    if (statusBadge) {
      statusBadge.className   = `status-badge ${badgeMap[s] || 'status-unknown'}`;
      statusBadge.textContent = `${emojiMap[s] || '⬛'} ES ${statusMap[s] || s.toUpperCase()}`;
    }

    const lv = s === 'red' ? 'error' : s === 'yellow' ? 'warn' : 'ok';
    addLog(
      `ES cluster: status=${s.toUpperCase()}, nodes=${data.number_of_nodes}, `
      + `active_shards=${data.active_shards}, unassigned=${data.unassigned_shards}`,
      lv
    );
    if (data.unassigned_shards > 0) {
      addLog(`⚠ ${data.unassigned_shards} unassigned shard(s) — run diagnostics for details`, 'warn');
    }
    if (data.relocating_shards > 0) {
      addLog(`ℹ ${data.relocating_shards} shard(s) relocating (cluster rebalancing)`, 'info');
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      addLog(`Live ES check timed out after 10 s — verify ES host/port in Settings`, 'error');
    } else if (err.message.includes('Failed to fetch') || err.message.includes('NetworkError')) {
      addLog(
        `Live ES check: CORS blocked or unreachable. ` +
        `To allow browser access, add: http.cors.enabled: true / http.cors.allow-origin: "*" to elasticsearch.yml`,
        'warn'
      );
    } else {
      addLog(`Live ES check failed: ${err.message}`, 'error');
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '⚡ Live ES Check'; }
  }
}

/* ── Init ─────────────────────────────────────────────────── */
window.addEventListener('load', () => {
  restoreSettings();

  addLog('PPDM Elasticsearch Troubleshooter initialized.', 'ok');
  addLog(`Target ES: ${state.settings.esHost}:${state.settings.esPort}`, 'info');
  addLog(`Target PPDM: ${state.settings.ppdmHost}:${state.settings.ppdmPort}`, 'info');
  addLog('Ready — run diagnostics or select an error pattern.', 'info');

  /* Prefill settings fields with persisted (or default) values */
  const fields = { cfgPpdmHost: 'ppdmHost', cfgPpdmPort: 'ppdmPort',
                   cfgEsHost: 'esHost', cfgEsPort: 'esPort', cfgEsUser: 'esUser' };
  Object.entries(fields).forEach(([id, key]) => {
    const el = $(id);
    if (el) el.value = state.settings[key];
  });
  const protoEl = $('cfgEsProtocol');
  if (protoEl) protoEl.value = state.settings.esProtocol || 'http';
});
