// ---------------------------------------------------------------- redaction & text formatting
// Adapted from scasella/claude-flightdeck (hooks/core.ts): linear-time credential masking
// before any prompt, command, path, or answer leaves the parser.
const SECRETS = [
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '•••'],
    [/(["']?authorization["']?\s*[:=]\s*["']?)(bearer\s+|basic\s+)?[^\s"']+/gi, '$1$2•••'],
    [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 •••'],
    [/\b(sk|pk|rk|ghp|gho|ghs|ghu|ghr|github_pat|xox[abprs])[-_][A-Za-z0-9_-]{12,}/g, '•••'],
    [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, '•••'],
    [/\bAIza[0-9A-Za-z_-]{35}/g, '•••'],
    [/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]+/g, '•••'],
    [/\bATATT[A-Za-z0-9_=-]{10,}/g, '•••'],
    [/((?:api[_-]?key|access[_-]?token|token|secret|password|passwd|pwd)["']?\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi, '$1•••'],
    [/(--(?:token|password|api-key|secret)[= ])("[^"]*"|'[^']*'|\S+)/gi, '$1•••'],
    [/(\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)=)("[^"]*"|'[^']*'|\S+)/g, '$1•••'],
    [/(:\/\/[^\s/:@]+:)(?:(?!:\/\/)[^\s/@])+@/g, '$1•••@'],
];
export const redact = (s) => SECRETS.reduce((acc, [re, replacement]) => acc.replace(re, replacement), s);
export const stripControl = (s) => s
    .replace(/\r\n?/g, '\n')
    .replace(/[\v\f]/g, ' ')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
export const shorten = (s, maxLen) => {
    const one = stripControl(s).replace(/\s+/g, ' ').trim();
    if (maxLen <= 0)
        return '';
    return one.length > maxLen ? `${one.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…` : one;
};
export const kTokens = (n) => {
    if (!Number.isFinite(n) || n <= 0)
        return '0';
    if (n >= 999_500)
        return `${(Math.round(n / 100_000) / 10).toFixed(1)}M`;
    if (n >= 999.5)
        return `${Math.round(n / 1_000)}k`;
    return String(Math.round(n));
};
export const fmtDuration = (ms) => {
    const s = Math.max(0, Math.round(ms / 1_000));
    if (s < 60)
        return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60)
        return `${m}m${String(s % 60).padStart(2, '0')}s`;
    return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`;
};
export const fmtTimer = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1_000));
    const m = Math.floor(s / 60);
    if (m < 60)
        return `${m}:${String(s % 60).padStart(2, '0')}`;
    return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
};
export const fmtClock = (ms) => ms > 0 ? new Date(ms).toTimeString().slice(0, 8) : '--:--:--';
const capWord = (w) => w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : '';
/**
 * Formats Gemini, Claude, and tier aliases into human-readable labels:
 * - `gemini-4-carbon-medium` -> `Gemini 4 Carbon`
 * - `gemini-4-hydrogen-tiered-high` -> `Gemini 4 Hydrogen`
 * - `gemini-2.5-pro-preview-05-06` -> `Gemini 2.5 Pro`
 * - `claude-sonnet-4-5-20250929` -> `Sonnet 4.5`
 * - `flash` / `flash_lite` / `pro` -> `Flash` / `Flash Lite` / `Pro`
 */
export const prettyModel = (id) => {
    const raw = id.trim();
    if (!raw || raw === 'inherit')
        return '—';
    const lower = raw.toLowerCase();
    if (lower === 'flash')
        return 'Flash';
    if (lower === 'flash_lite' || lower === 'flash-lite')
        return 'Flash Lite';
    if (lower === 'pro')
        return 'Pro';
    const geminiCodename = /^gemini-(\d+(?:\.\d+)?)-([a-z]+)(?:-(?:tiered|low|medium|high|xhigh|max|lite|preview|exp|\d+))*$/i.exec(raw);
    if (geminiCodename?.[1] && geminiCodename[2]) {
        const variant = geminiCodename[2].toLowerCase();
        const extra = /\blite\b/i.test(raw) && variant !== 'lite' ? ' Lite' : '';
        return `Gemini ${geminiCodename[1]} ${capWord(variant)}${extra}`;
    }
    const geminiStd = /^gemini-(\d+(?:\.\d+)?)-(pro|flash|ultra)(?:-(lite))?/i.exec(raw);
    if (geminiStd?.[1] && geminiStd[2]) {
        const lite = geminiStd[3] ? ' Lite' : '';
        return `Gemini ${geminiStd[1]} ${capWord(geminiStd[2])}${lite}`;
    }
    const big = /\[1m\]|-1m\b/i.test(raw) ? ' 1M' : '';
    const claudeNow = /claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?![\d])/i.exec(raw);
    if (claudeNow?.[1] && claudeNow[2] && !/^\d/.test(claudeNow[1])) {
        return `${capWord(claudeNow[1])} ${claudeNow[2]}${claudeNow[3] ? `.${claudeNow[3]}` : ''}${big}`;
    }
    const claudeOld = /claude-(\d+)(?:-(\d))?-([a-z]+)/i.exec(raw);
    if (claudeOld?.[3] && claudeOld[1]) {
        return `${capWord(claudeOld[3])} ${claudeOld[1]}${claudeOld[2] ? `.${claudeOld[2]}` : ''}${big}`;
    }
    return shorten(raw, 22);
};
// ---------------------------------------------------------------- Flightdeck layout & swimlanes
export const cardTitle = (c) => c.role || shorten(c.description, 48) || c.type;
export const elapsedOf = (c, now) => c.spawnedAt > 0 ? Math.max(0, (c.endedAt ?? now) - c.spawnedAt) : 0;
/**
 * How many subagent cards sit side-by-side in `widthPx` pixels (~210px min per card + 10px gap),
 * clamped between 1 and `maxCards`. Beyond this count, the view switches to swimlanes.
 */
export const cardsFit = (widthPx, maxCards) => {
    const safeW = Number.isFinite(widthPx) ? Math.max(0, widthPx) : 0;
    const safeMax = Number.isFinite(maxCards) ? Math.min(6, Math.max(1, Math.round(maxCards))) : 3;
    const fit = Math.floor((safeW + 10) / 220);
    return Math.max(1, Math.min(safeMax, fit));
};
/**
 * Swimlane geometry (ported from scasella/claude-flightdeck):
 * places each subagent's span on one shared time axis from the earliest spawn to `now`.
 */
export const lanes = (cards, now, widthUnits) => {
    const w = Math.max(1, Math.round(Number.isFinite(widthUnits) ? widthUnits : 1));
    const safeNow = Number.isFinite(now) ? now : 0;
    const validStarts = cards.map((c) => c.spawnedAt).filter((n) => Number.isFinite(n) && n > 0);
    const start = validStarts.length > 0 ? Math.min(...validStarts, safeNow) : safeNow;
    const span = Math.max(1, safeNow - start);
    return cards.map((c) => {
        const s = c.spawnedAt > 0 ? Math.max(c.spawnedAt, start) : start;
        const end = Math.max(s, c.endedAt ?? safeNow);
        const from = Math.min(w - 1, Math.max(0, Math.floor(((s - start) / span) * w)));
        const to = Math.min(w, Math.max(from + 1, Math.ceil(((end - start) / span) * w)));
        return {
            id: c.id,
            before: from,
            bar: Math.max(1, to - from),
            after: Math.max(0, w - to),
        };
    });
};
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/**
 * Antigravity's compact `transcript.jsonl` stores tool call string arguments JSON-quoted
 * (e.g. `"\"Researcher\""`). Unquotes cleanly while tolerating plain strings.
 */
export const unquoteArg = (v) => {
    if (typeof v !== 'string')
        return v == null ? '' : String(v);
    const trimmed = v.trim();
    if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
        try {
            const parsed = JSON.parse(trimmed);
            return typeof parsed === 'string' ? parsed : String(parsed);
        }
        catch {
            return trimmed.slice(1, -1);
        }
    }
    return trimmed;
};
const parseIsoMs = (v) => {
    if (typeof v !== 'string' || !v)
        return 0;
    const ms = Date.parse(v);
    return Number.isFinite(ms) ? ms : 0;
};
const parseCompletedAtMs = (content) => {
    if (typeof content !== 'string')
        return 0;
    const match = /Completed At:\s*(\S+)/.exec(content);
    return match?.[1] ? parseIsoMs(match[1]) : 0;
};
const parseSubagentResultId = (content) => {
    if (typeof content !== 'string')
        return null;
    const match = /"conversationId"\s*:\s*"([0-9a-fA-F-]{8,}|v1\/[^"]+)"/.exec(content);
    return match?.[1] ?? null;
};
const basenameOf = (p) => {
    const parts = p.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] ?? p;
};
const INTERNAL_META_TOOLS = new Set(['update_focus', 'update_steps']);
export const describeToolCall = (tc) => {
    const name = typeof tc.name === 'string' ? tc.name : '';
    if (!name)
        return '';
    const args = isRecord(tc.args) ? tc.args : {};
    const summary = unquoteArg(args.toolSummary) || unquoteArg(args.focus);
    if (summary && name === 'run_command') {
        const cmd = unquoteArg(args.CommandLine);
        return shorten(redact(cmd ? `${summary} (${cmd})` : summary), 84);
    }
    if (summary)
        return shorten(redact(summary), 84);
    const path = unquoteArg(args.Path ?? args.AbsolutePath ?? args.TargetFile);
    if (path) {
        const shortPath = path.split(/[\\/]/).slice(-2).join('/') || basenameOf(path);
        const verb = name === 'read_file'
            ? 'Read'
            : name === 'write_file'
                ? 'Write'
                : name === 'edit_file'
                    ? 'Edit'
                    : name;
        return shorten(redact(`${verb} → ${shortPath}`), 84);
    }
    const query = unquoteArg(args.query ?? args.Query ?? args.Url ?? args.url);
    if (query)
        return shorten(redact(`${name} → ${query}`), 84);
    const cmd = unquoteArg(args.CommandLine);
    if (cmd)
        return shorten(redact(`${name} → ${cmd}`), 84);
    return shorten(redact(name), 84);
};
export const thinkingHeading = (thinking) => {
    if (typeof thinking !== 'string' || !thinking.trim())
        return '';
    const bolds = [...thinking.matchAll(/(?:^|\n)\s*\*\*([^*\n]{3,96})\*\*\s*(?=\n|$)/g)];
    if (bolds.length > 0) {
        const lastBold = bolds[bolds.length - 1]?.[1];
        if (lastBold)
            return shorten(lastBold, 80);
    }
    const firstSentence = thinking.trim().split(/[\n.!?]/)[0] ?? '';
    return shorten(firstSentence, 80);
};
const parseSteps = (lines) => {
    const out = [];
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed)
            continue;
        try {
            const parsed = JSON.parse(trimmed);
            if (isRecord(parsed))
                out.push(parsed);
        }
        catch {
            // Torn trailing line during concurrent write; next poll settles it.
        }
    }
    return out;
};
const isTurnIdle = (steps) => {
    if (steps.length === 0)
        return true;
    const last = steps[steps.length - 1];
    if (!last)
        return true;
    if (last.type === 'ERROR_MESSAGE')
        return true;
    if (last.type === 'PLANNER_RESPONSE') {
        const calls = Array.isArray(last.tool_calls) ? last.tool_calls : [];
        return calls.length === 0 && last.status === 'DONE';
    }
    return false;
};
export const cleanReportPreview = (raw) => {
    const lines = stripControl(redact(raw))
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('```') && !l.startsWith('<'));
    if (lines.length === 0)
        return '';
    const joined = lines
        .slice(0, 4)
        .join(' ')
        .replace(/\*\*|__/g, '')
        .replace(/^[#>*\s-]+/, '');
    return shorten(joined, 280);
};
/**
 * Parses a parent conversation's `transcript.jsonl` to find:
 * - parent model & whether the parent turn is currently active
 * - every `invoke_subagent` spawn (matched 1-to-1 with its result `conversationId`)
 * - every `send_message` resume targeting a known subagent
 */
export const parseParentTranscript = (lines) => {
    const steps = parseSteps(lines);
    let parentModel = '';
    const spawnMap = new Map();
    const spawns = [];
    const failedSpawns = [];
    for (let i = 0; i < steps.length; i += 1) {
        const step = steps[i];
        if (!step || step.type !== 'PLANNER_RESPONSE')
            continue;
        if (typeof step.model === 'string' && step.model) {
            parentModel = step.model;
        }
        const calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
        if (calls.length === 0)
            continue;
        // Results immediately following a PLANNER_RESPONSE appear as GENERIC steps in call order.
        const results = [];
        for (let j = i + 1; j < steps.length && results.length < calls.length; j += 1) {
            const next = steps[j];
            if (!next)
                break;
            if (next.type === 'GENERIC')
                results.push(next);
            else if (next.type === 'PLANNER_RESPONSE' || next.type === 'USER_INPUT')
                break;
        }
        const stepAt = parseIsoMs(step.created_at);
        for (let cIdx = 0; cIdx < calls.length; cIdx += 1) {
            const call = calls[cIdx];
            if (!call || typeof call.name !== 'string')
                continue;
            const args = isRecord(call.args) ? call.args : {};
            const res = results[cIdx];
            if (call.name === 'invoke_subagent') {
                const role = stripControl(redact(unquoteArg(args.Role)));
                const type = stripControl(unquoteArg(args.TypeName)) || 'subagent';
                const requestedModel = stripControl(unquoteArg(args.Model));
                const prompt = stripControl(redact(unquoteArg(args.Prompt)));
                const spawnedAt = parseCompletedAtMs(res?.content) || parseIsoMs(res?.created_at) || stepAt;
                const childId = res ? parseSubagentResultId(res.content) : null;
                if (childId) {
                    const existing = spawnMap.get(childId);
                    if (existing) {
                        if (spawnedAt > 0)
                            existing.resumeTimes.push(spawnedAt);
                        if (prompt)
                            existing.prompt = prompt;
                    }
                    else {
                        const rec = {
                            id: childId,
                            type,
                            role,
                            requestedModel,
                            prompt,
                            spawnedAt,
                            resumeTimes: [],
                        };
                        spawnMap.set(childId, rec);
                        spawns.push(rec);
                    }
                }
                else if (res && (res.status === 'ERROR' || typeof res.error === 'string')) {
                    const errMsg = typeof res.error === 'string' && res.error ? res.error : 'spawn failed';
                    failedSpawns.push({
                        at: spawnedAt,
                        who: shorten(role || type, 14),
                        text: shorten(`spawn failed · ${redact(errMsg)}`, 90),
                        agentId: null,
                        kind: 'error',
                    });
                }
            }
            else if (call.name === 'send_message') {
                const recipient = unquoteArg(args.Recipient);
                const target = recipient ? spawnMap.get(recipient) : undefined;
                if (target) {
                    const resumeAt = parseCompletedAtMs(res?.content) || parseIsoMs(res?.created_at) || stepAt;
                    target.resumeTimes.push(resumeAt);
                }
            }
        }
    }
    const parentRunning = steps.length > 0 && !isTurnIdle(steps);
    return { parentModel, parentRunning, spawns, failedSpawns };
};
const QUOTA_RE = /RESOURCE_EXHAUSTED|quota|\b429\b|exhausted your capacity|rate.?limit/i;
/**
 * Builds an `AgentCard` and chronological activity log events from a subagent's own
 * `transcript.jsonl` plus optional `ConversationService` `runState` hint.
 */
export const parseSubagentTranscript = (spawn, lines, parentConversationId, options) => {
    const steps = parseSteps(lines);
    let model = spawn.requestedModel && spawn.requestedModel !== 'inherit' ? spawn.requestedModel : '';
    let ctx = 0;
    let out = 0;
    let plannerSteps = 0;
    let activity = '';
    let handbackMessage = '';
    let finalPlannerReply = '';
    let lastStepMs = spawn.spawnedAt;
    let lastErrorText = '';
    const tools = [];
    const events = [];
    const shortWho = shorten(spawn.role || spawn.type, 14);
    if (spawn.spawnedAt > 0) {
        events.push({
            at: spawn.spawnedAt,
            who: shortWho,
            text: `spawned · ${spawn.type}`,
            agentId: spawn.id,
            kind: 'info',
        });
    }
    for (const rAt of spawn.resumeTimes) {
        if (rAt > 0) {
            events.push({
                at: rAt,
                who: shortWho,
                text: 'resumed via send_message',
                agentId: spawn.id,
                kind: 'info',
            });
        }
    }
    for (let i = 0; i < steps.length; i += 1) {
        const step = steps[i];
        if (!step)
            continue;
        const at = parseCompletedAtMs(step.content) || parseIsoMs(step.created_at) || lastStepMs;
        if (at > lastStepMs)
            lastStepMs = at;
        if (step.type === 'ERROR_MESSAGE') {
            lastErrorText = typeof step.error === 'string' && step.error ? step.error : String(step.content ?? 'model error');
            continue;
        }
        if (step.type !== 'PLANNER_RESPONSE')
            continue;
        plannerSteps += 1;
        if (typeof step.model === 'string' && step.model) {
            model = step.model;
        }
        const inTok = typeof step.input_tokens === 'number' ? step.input_tokens : 0;
        const cacheTok = typeof step.cache_read_tokens === 'number' ? step.cache_read_tokens : 0;
        const outTok = typeof step.output_tokens === 'number' ? step.output_tokens : 0;
        if (inTok + cacheTok > 0)
            ctx = inTok + cacheTok;
        out += outTok;
        const calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
        if (calls.length === 0) {
            if (typeof step.content === 'string' && step.content.trim()) {
                finalPlannerReply = step.content;
            }
            const head = thinkingHeading(step.thinking);
            if (head)
                activity = head;
            continue;
        }
        const results = [];
        for (let j = i + 1; j < steps.length && results.length < calls.length; j += 1) {
            const next = steps[j];
            if (!next)
                break;
            if (next.type === 'GENERIC')
                results.push(next);
            else if (next.type === 'PLANNER_RESPONSE' || next.type === 'USER_INPUT')
                break;
        }
        let stepActivity = '';
        for (let cIdx = 0; cIdx < calls.length; cIdx += 1) {
            const call = calls[cIdx];
            if (!call || typeof call.name !== 'string')
                continue;
            const res = results[cIdx];
            const resAt = parseCompletedAtMs(res?.content) || parseIsoMs(res?.created_at) || at;
            if (resAt > lastStepMs)
                lastStepMs = resAt;
            const args = isRecord(call.args) ? call.args : {};
            const isErr = Boolean(res && (res.status === 'ERROR' || (typeof res.error === 'string' && res.error.length > 0)));
            const errDetail = res && typeof res.error === 'string' ? res.error : '';
            if (call.name === 'send_message') {
                const recipient = unquoteArg(args.Recipient);
                const msg = unquoteArg(args.Message);
                if (msg && (!parentConversationId || !recipient || recipient === parentConversationId)) {
                    handbackMessage = msg;
                }
                continue;
            }
            if (INTERNAL_META_TOOLS.has(call.name)) {
                const focusText = unquoteArg(args.focus);
                if (focusText)
                    stepActivity = shorten(redact(focusText), 80);
                continue;
            }
            const label = describeToolCall(call);
            if (label)
                stepActivity = label;
            const noteText = isErr && errDetail ? shorten(`${label} — ${redact(errDetail)}`, 96) : label;
            tools.push({
                tool: call.name,
                text: noteText,
                isError: isErr,
                at: resAt,
            });
            if (isErr) {
                lastErrorText = errDetail || `${call.name} failed`;
                events.push({
                    at: resAt,
                    who: shortWho,
                    text: shorten(`${label}  ✗`, 76),
                    agentId: spawn.id,
                    kind: 'error',
                });
            }
            else if (res) {
                lastErrorText = '';
            }
        }
        if (stepActivity) {
            activity = stepActivity;
        }
        else {
            const head = thinkingHeading(step.thinking);
            if (head)
                activity = head;
        }
    }
    const runState = options?.runState ?? '';
    const idleByTranscript = steps.length > 0 && isTurnIdle(steps);
    const idleByService = runState === 'RUN_STATE_IDLE';
    const cancellingByService = runState === 'RUN_STATE_CANCELLING';
    const lastStep = steps[steps.length - 1];
    const endedOnModelError = Boolean(lastStep && lastStep.type === 'ERROR_MESSAGE');
    const endedOnFatalToolError = Boolean((idleByService || idleByTranscript) &&
        lastErrorText &&
        plannerSteps <= 1 &&
        !handbackMessage &&
        !finalPlannerReply);
    let status = 'running';
    if (cancellingByService) {
        status = 'stopped';
    }
    else if (endedOnModelError || endedOnFatalToolError) {
        status = 'failed';
    }
    else if (runState === 'RUN_STATE_RUNNING') {
        status = 'running';
    }
    else if (idleByTranscript || idleByService) {
        status = 'done';
    }
    const lastStop = lastErrorText && QUOTA_RE.test(lastErrorText)
        ? 'quota'
        : status === 'failed'
            ? 'error'
            : null;
    const endedAt = status === 'running'
        ? null
        : Math.max(spawn.spawnedAt, lastStepMs || options?.fallbackUpdateMs || spawn.spawnedAt);
    const rawAnswer = handbackMessage || finalPlannerReply || options?.fallbackSummary || '';
    const answer = rawAnswer ? cleanReportPreview(rawAnswer) : '';
    if (status !== 'running' && endedAt && endedAt > 0) {
        const took = spawn.spawnedAt > 0 ? fmtDuration(endedAt - spawn.spawnedAt) : '';
        events.push({
            at: endedAt,
            who: shortWho,
            text: status === 'done'
                ? took
                    ? `done · ${took}`
                    : 'done'
                : status === 'failed'
                    ? `failed${lastStop === 'quota' ? ' (quota)' : ''}`
                    : 'stopped',
            agentId: spawn.id,
            kind: status === 'done' ? 'done' : 'error',
        });
    }
    const card = {
        id: spawn.id,
        type: spawn.type,
        role: spawn.role,
        model,
        description: spawn.prompt || (options?.fallbackSummary ? stripControl(redact(options.fallbackSummary)) : ''),
        status,
        spawnedAt: spawn.spawnedAt,
        endedAt,
        ctx,
        out,
        steps: plannerSteps,
        activity: status === 'running' ? activity || 'starting…' : '',
        lastStop,
        tools: tools.slice(-5),
        answer,
        resumes: spawn.resumeTimes.length,
    };
    return { card, events };
};
export const mergeActivityLog = (perAgentEvents, extraEvents, limit = 80) => {
    const all = [...extraEvents];
    for (const list of perAgentEvents) {
        all.push(...list);
    }
    all.sort((a, b) => a.at - b.at);
    return all.slice(-Math.max(1, limit));
};
