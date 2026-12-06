/*
 * Flightdeck Subagents Sidecar Frontend (strict TypeScript -> app.js).
 *
 * Connects via /preload.js (`window.sidecar`), tracks the active conversation's
 * subagents, renders side-by-side cards or horizontal time-axis swimlanes,
 * an SVG timeline, expandable tool/answer inspector, and live subagent log.
 */

interface SidecarBridge {
  readonly conversationId: string | null;
  fetch(url: string, init?: RequestInit): Promise<Response>;
  ui: {
    toggleConversation(conversationId: string, options?: Record<string, unknown>): void;
    setTabTitle(title: string | null): void;
  };
}

interface HostBootstrapWindow extends Window {
  sidecar?: SidecarBridge;
  __ANTIGRAVITY_SIDECAR_SEARCH__?: string;
}

type UiAgentStatus = 'running' | 'done' | 'failed' | 'stopped';
type ViewMode = 'auto' | 'cards' | 'lanes';

interface UiToolNote {
  tool: string;
  text: string;
  isError: boolean;
  at: number;
}

interface UiAgentCard {
  id: string;
  type: string;
  role: string;
  model: string;
  description: string;
  status: UiAgentStatus;
  spawnedAt: number;
  endedAt: number | null;
  ctx: number;
  out: number;
  steps: number;
  activity: string;
  lastStop: 'quota' | 'error' | null;
  tools: UiToolNote[];
  answer: string;
  resumes: number;
}

interface UiLogLine {
  at: number;
  who: string;
  text: string;
  agentId: string | null;
  kind: 'info' | 'error' | 'done';
}

interface UiSnapshot {
  conversationId: string | null;
  parentTitle: string;
  parentModel: string;
  parentRunning: boolean;
  agents: UiAgentCard[];
  log: UiLogLine[];
  now: number;
  etag: string;
  unchanged?: boolean;
}

interface UiLaneGeo {
  id: string;
  before: number;
  bar: number;
  after: number;
}

(() => {
  const hostWin = window as HostBootstrapWindow;
  const ACTIVE_POLL_MS = 1_500;
  const IDLE_POLL_MS = 3_000;
  const HIDDEN_POLL_MS = 20_000;
  const MAX_AUTO_CARDS = 3;

  const rawSearch =
    typeof hostWin.__ANTIGRAVITY_SIDECAR_SEARCH__ === 'string' && hostWin.__ANTIGRAVITY_SIDECAR_SEARCH__
      ? hostWin.__ANTIGRAVITY_SIDECAR_SEARCH__
      : window.location.search;
  const searchParams = new URLSearchParams(rawSearch.startsWith('?') ? rawSearch : `?${rawSearch}`);

  const el = <T extends HTMLElement>(id: string): T => {
    const found = document.getElementById(id);
    if (!found) throw new Error(`Missing #${id}`);
    return found as T;
  };

  const dom = {
    loading: el<HTMLDivElement>('loading'),
    deck: el<HTMLDivElement>('deck'),
    parentBadge: el<HTMLSpanElement>('parent-badge'),
    livePill: el<HTMLSpanElement>('live-pill'),
    liveText: el<HTMLSpanElement>('live-text'),
    convSubtitle: el<HTMLDivElement>('conv-subtitle'),
    agentsSummary: el<HTMLSpanElement>('agents-summary'),
    emptyState: el<HTMLElement>('empty-state'),
    emptyTitle: el<HTMLParagraphElement>('empty-title'),
    emptyDesc: el<HTMLParagraphElement>('empty-desc'),
    agentsPanel: el<HTMLElement>('agents-panel'),
    railTop: el<HTMLDivElement>('rail-top'),
    railBottom: el<HTMLDivElement>('rail-bottom'),
    cardsView: el<HTMLDivElement>('cards-view'),
    lanesView: el<HTMLDivElement>('lanes-view'),
    expandedPanel: el<HTMLElement>('expanded-panel'),
    timelinePanel: el<HTMLElement>('timeline-panel'),
    timelineSpan: el<HTMLSpanElement>('timeline-span'),
    svgWrap: el<HTMLDivElement>('svg-wrap'),
    logTitle: el<HTMLSpanElement>('log-title'),
    logClearFilter: el<HTMLButtonElement>('log-clear-filter'),
    logList: el<HTMLDivElement>('log-list'),
  };

  interface AppState {
    convId: string;
    etag: string;
    snap: UiSnapshot | null;
    mode: ViewMode;
    expandedId: string | null;
    clockSkewMs: number;
    lastTabTitle: string | null;
  }

  const state: AppState = {
    convId: '',
    etag: '',
    snap: null,
    mode: 'auto',
    expandedId: null,
    clockSkewMs: 0,
    lastTabTitle: null,
  };

  // ---------- Theme luminance sync with Antigravity host CSS variables ----------
  function syncThemeFromHost(): void {
    const hostBg = document.documentElement.style.getPropertyValue('--background').trim();
    if (!hostBg) {
      delete document.documentElement.dataset.theme;
      return;
    }
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;color:var(--background)';
    document.documentElement.appendChild(probe);
    const computed = getComputedStyle(probe).color;
    probe.remove();
    const nums = (computed.match(/[\d.]+/g) ?? []).map(Number);
    if (nums.length < 3) return;
    const scale = computed.startsWith('color(') ? 1 : 255;
    const toLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const r = toLinear((nums[0] ?? 0) / scale);
    const g = toLinear((nums[1] ?? 0) / scale);
    const b = toLinear((nums[2] ?? 0) / scale);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const nextTheme = lum < 0.22 ? 'dark' : 'light';
    if (document.documentElement.dataset.theme !== nextTheme) {
      document.documentElement.dataset.theme = nextTheme;
    }
  }

  syncThemeFromHost();
  new MutationObserver(() => syncThemeFromHost()).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style'],
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (!document.documentElement.getAttribute('style')) {
      delete document.documentElement.dataset.theme;
    }
  });

  // ---------- Pure formatting helpers ----------
  const esc = (s: string): string =>
    s.replace(/[&<>"']/g, (ch) => {
      switch (ch) {
        case '&': return '&amp;';
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '"': return '&quot;';
        default: return '&#39;';
      }
    });

  const kTokens = (n: number): string => {
    if (!Number.isFinite(n) || n <= 0) return '0';
    if (n >= 999_500) return `${(Math.round(n / 100_000) / 10).toFixed(1)}M`;
    if (n >= 999.5) return `${Math.round(n / 1_000)}k`;
    return String(Math.round(n));
  };

  const fmtTimer = (ms: number): string => {
    const s = Math.max(0, Math.floor(ms / 1_000));
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}:${String(s % 60).padStart(2, '0')}`;
    return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
  };

  const fmtDuration = (ms: number): string => {
    const s = Math.max(0, Math.round(ms / 1_000));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}s`;
    return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`;
  };

  const fmtClock = (ms: number): string =>
    ms > 0 ? new Date(ms).toTimeString().slice(0, 8) : '--:--:--';

  const capWord = (w: string): string =>
    w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : '';

  const prettyModel = (id: string): string => {
    const raw = id.trim();
    if (!raw || raw === 'inherit') return '—';
    const lower = raw.toLowerCase();
    if (lower === 'flash') return 'Flash';
    if (lower === 'flash_lite' || lower === 'flash-lite') return 'Flash Lite';
    if (lower === 'pro') return 'Pro';
    const gemCode = /^gemini-(\d+(?:\.\d+)?)-([a-z]+)(?:-(?:tiered|low|medium|high|xhigh|max|lite|preview|exp|\d+))*$/i.exec(raw);
    if (gemCode?.[1] && gemCode[2]) {
      const v = gemCode[2].toLowerCase();
      const extra = /\blite\b/i.test(raw) && v !== 'lite' ? ' Lite' : '';
      return `Gemini ${gemCode[1]} ${capWord(v)}${extra}`;
    }
    const gemStd = /^gemini-(\d+(?:\.\d+)?)-(pro|flash|ultra)(?:-(lite))?/i.exec(raw);
    if (gemStd?.[1] && gemStd[2]) {
      return `Gemini ${gemStd[1]} ${capWord(gemStd[2])}${gemStd[3] ? ' Lite' : ''}`;
    }
    const claude = /claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?![\d])/i.exec(raw);
    if (claude?.[1] && claude[2] && !/^\d/.test(claude[1])) {
      return `${capWord(claude[1])} ${claude[2]}${claude[3] ? `.${claude[3]}` : ''}`;
    }
    return raw.length > 22 ? `${raw.slice(0, 21)}…` : raw;
  };

  const cardTitle = (c: UiAgentCard): string =>
    c.role || (c.description ? (c.description.length > 48 ? `${c.description.slice(0, 47)}…` : c.description) : c.type);

  const glyphOf = (st: UiAgentStatus): string =>
    st === 'running' ? '◐' : st === 'done' ? '✓' : st === 'failed' ? '✗' : '■';

  const cardsFit = (widthPx: number, maxCards: number): number => {
    const fit = Math.floor((Math.max(0, widthPx) + 10) / 215);
    return Math.max(1, Math.min(maxCards, fit));
  };

  const computeLanes = (cards: readonly UiAgentCard[], now: number, units: number): UiLaneGeo[] => {
    const w = Math.max(1, Math.round(units));
    const starts = cards.map((c) => c.spawnedAt).filter((n) => n > 0);
    const start = starts.length > 0 ? Math.min(...starts, now) : now;
    const span = Math.max(1, now - start);
    return cards.map((c) => {
      const s = c.spawnedAt > 0 ? Math.max(c.spawnedAt, start) : start;
      const end = Math.max(s, c.endedAt ?? now);
      const from = Math.min(w - 1, Math.max(0, Math.floor(((s - start) / span) * w)));
      const to = Math.min(w, Math.max(from + 1, Math.ceil(((end - start) / span) * w)));
      return { id: c.id, before: from, bar: Math.max(1, to - from), after: Math.max(0, w - to) };
    });
  };

  const serverNow = (): number => Date.now() + state.clockSkewMs;

  function updateTabBadge(agents: readonly UiAgentCard[]): void {
    const running = agents.filter((a) => a.status === 'running').length;
    const nextTitle =
      running > 0
        ? `Flightdeck (${running} active)`
        : agents.length > 0
          ? `Flightdeck (${agents.length})`
          : null;
    if (nextTitle !== state.lastTabTitle) {
      state.lastTabTitle = nextTitle;
      hostWin.sidecar?.ui.setTabTitle(nextTitle);
    }
  }

  function openSubagentThread(agentId: string): void {
    hostWin.sidecar?.ui.toggleConversation(agentId);
  }

  function toggleExpanded(agentId: string): void {
    state.expandedId = state.expandedId === agentId ? null : agentId;
    render();
  }

  // ---------- Rendering ----------
  function renderSvgTimeline(cards: readonly UiAgentCard[], now: number): void {
    if (cards.length === 0) {
      dom.timelinePanel.classList.add('hidden');
      return;
    }
    dom.timelinePanel.classList.remove('hidden');
    const shown = cards.slice(-10);
    const starts = shown.map((c) => c.spawnedAt).filter((n) => n > 0);
    const earliest = starts.length > 0 ? Math.min(...starts, now) : now;
    dom.timelineSpan.textContent = `${fmtClock(earliest)} → ${fmtDuration(Math.max(0, now - earliest))}`;

    const rowH = 20;
    const pxW = 480;
    const labelCol = 140;
    const trackW = pxW - labelCol - 10;
    const geo = computeLanes(shown, now, 100);
    const svgH = shown.length * rowH + 6;

    const colors: Record<UiAgentStatus, string> = {
      running: '#3b82f6',
      done: '#22c55e',
      failed: '#ef4444',
      stopped: '#eab308',
    };

    const rowsSvg = shown
      .map((c, idx) => {
        const gm = geo[idx];
        const y = idx * rowH + 4;
        const x = labelCol + ((gm?.before ?? 0) / 100) * trackW;
        const barW = Math.max(4, ((gm?.bar ?? 1) / 100) * trackW);
        const rawLabel = cardTitle(c);
        const shortLabel = rawLabel.length > 20 ? `${rawLabel.slice(0, 19)}…` : rawLabel;
        return (
          `<text x="2" y="${y + 11}" font-size="10.5" fill="currentColor" opacity="0.72">${esc(shortLabel)}</text>` +
          `<rect x="${labelCol}" y="${y + 3}" width="${trackW}" height="8" rx="4" fill="currentColor" opacity="0.08"/>` +
          `<rect x="${x.toFixed(1)}" y="${y + 3}" width="${barW.toFixed(1)}" height="8" rx="4" fill="${colors[c.status]}"/>`
        );
      })
      .join('');

    dom.svgWrap.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pxW} ${svgH}" role="img" aria-label="${shown.length} subagents on a shared time axis">${rowsSvg}</svg>`;
  }

  function renderExpanded(card: UiAgentCard | undefined, now: number): void {
    if (!card) {
      dom.expandedPanel.classList.add('hidden');
      dom.expandedPanel.innerHTML = '';
      return;
    }
    dom.expandedPanel.classList.remove('hidden');
    const elapsed = card.spawnedAt > 0 ? fmtDuration((card.endedAt ?? now) - card.spawnedAt) : '—';
    const modelLabel = prettyModel(card.model);
    const statsParts = [
      card.type,
      modelLabel !== '—' ? modelLabel : '',
      card.status,
      `${card.steps} ${card.steps === 1 ? 'step' : 'steps'}`,
      card.ctx > 0 ? `ctx ${kTokens(card.ctx)}` : '',
      card.out > 0 ? `out ${kTokens(card.out)}` : '',
      card.resumes > 0 ? `${card.resumes}x resumed` : '',
      elapsed,
    ].filter(Boolean);

    const toolsHtml =
      card.tools.length === 0
        ? `<li class="tool-item" style="color:var(--fd-faint)">no tool calls recorded yet</li>`
        : card.tools
            .map(
              (t) =>
                `<li class="tool-item" data-error="${t.isError ? 'true' : 'false'}" title="${esc(t.text)}">${t.isError ? '✗' : '·'} ${esc(t.text)}</li>`,
            )
            .join('');

    const promptHtml = card.description
      ? `<p class="inspector-prompt">${esc(card.description)}</p>`
      : '';

    const answerHtml = card.answer
      ? `<p class="inspector-answer">» ${esc(card.answer)}</p>`
      : card.status === 'running' && card.activity
        ? `<p class="inspector-answer">◐ ${esc(card.activity)}</p>`
        : '';

    dom.expandedPanel.innerHTML = `
      <div class="inspector-head">
        <h2 class="inspector-title">${esc(cardTitle(card))}</h2>
        <div class="inspector-actions">
          <button type="button" class="primary-btn" data-open-thread="${esc(card.id)}">Open subagent chat ↗</button>
          <button type="button" class="jump-btn" data-close-inspector="1" aria-label="Close details">✕</button>
        </div>
      </div>
      <div class="inspector-stats">${esc(statsParts.join(' · '))}</div>
      ${promptHtml}
      <ul class="tool-list">${toolsHtml}</ul>
      ${answerHtml}
    `;
  }

  function renderLog(lines: readonly UiLogLine[], expandedCard: UiAgentCard | undefined): void {
    const filtered = expandedCard ? lines.filter((l) => l.agentId === expandedCard.id) : lines;
    dom.logTitle.textContent = expandedCard
      ? `subagent log · ${cardTitle(expandedCard)}`
      : 'subagent log';
    dom.logClearFilter.classList.toggle('hidden', !expandedCard);

    if (filtered.length === 0) {
      dom.logList.innerHTML = `<div class="muted-note">nothing logged yet</div>`;
      return;
    }

    const recent = filtered.slice(-30);
    dom.logList.innerHTML = recent
      .map(
        (l) => `
        <div class="log-row" data-kind="${esc(l.kind)}">
          <span class="log-time">${esc(fmtClock(l.at))}</span>
          <span class="log-who" title="${esc(l.who)}">${esc(l.who)}</span>
          <span class="log-text" title="${esc(l.text)}">${esc(l.text)}</span>
        </div>`,
      )
      .join('');
  }

  function render(): void {
    const snap = state.snap;
    if (!snap) return;

    dom.loading.classList.add('hidden');
    dom.deck.classList.remove('hidden');

    const now = serverNow();
    const agents = snap.agents;
    const runningCount = agents.filter((a) => a.status === 'running').length;
    const anyActive = snap.parentRunning || runningCount > 0;

    const parentModelName = prettyModel(snap.parentModel);
    dom.parentBadge.textContent =
      parentModelName !== '—' ? `· ${parentModelName}` : snap.conversationId ? '· session' : '';

    dom.livePill.dataset.active = anyActive ? 'true' : 'false';
    dom.liveText.textContent =
      runningCount > 0
        ? `${runningCount} active`
        : snap.parentRunning
          ? 'working'
          : 'idle';

    if (snap.parentTitle) {
      dom.convSubtitle.textContent = snap.parentTitle;
      dom.convSubtitle.classList.remove('hidden');
    } else {
      dom.convSubtitle.classList.add('hidden');
    }

    dom.agentsSummary.textContent =
      agents.length === 0
        ? 'agents · 0 total'
        : `agents · ${runningCount} running · ${agents.length} total`;

    updateTabBadge(agents);

    if (!snap.conversationId) {
      dom.emptyState.classList.remove('hidden');
      dom.emptyTitle.textContent = 'No active conversation linked';
      dom.emptyDesc.textContent = 'Open Flightdeck inside a conversation side panel to watch its subagents live.';
      dom.agentsPanel.classList.add('hidden');
      renderExpanded(undefined, now);
      renderSvgTimeline([], now);
      renderLog([], undefined);
      return;
    }

    if (state.expandedId && !agents.some((a) => a.id === state.expandedId)) {
      state.expandedId = null;
    }

    if (agents.length === 0) {
      dom.emptyState.classList.remove('hidden');
      dom.emptyTitle.textContent = 'No subagents spawned yet';
      dom.emptyDesc.innerHTML =
        'When this conversation delegates work via <code>invoke_subagent</code>, live cards, swimlanes, tool calls, and answers appear here automatically.';
      dom.agentsPanel.classList.add('hidden');
      renderExpanded(undefined, now);
      renderSvgTimeline([], now);
      renderLog(snap.log, undefined);
      return;
    }

    dom.emptyState.classList.add('hidden');
    dom.agentsPanel.classList.remove('hidden');

    const paneWidth = dom.deck.clientWidth || window.innerWidth || 360;
    const fit = cardsFit(paneWidth - 28, MAX_AUTO_CARDS);
    const useLanes =
      state.mode === 'lanes' || (state.mode === 'auto' && agents.length > fit);

    if (useLanes) {
      dom.railTop.classList.add('hidden');
      dom.railBottom.classList.add('hidden');
      dom.cardsView.classList.add('hidden');
      dom.cardsView.innerHTML = '';
      dom.lanesView.classList.remove('hidden');

      const shown = agents.slice(-12);
      const geo = computeLanes(shown, now, 100);
      const overflowNote =
        agents.length > shown.length
          ? `<div class="lanes-overflow-note">+${agents.length - shown.length} earlier subagents</div>`
          : '';

      dom.lanesView.innerHTML =
        overflowNote +
        shown
          .map((c, idx) => {
            const gm = geo[idx];
            const isExp = state.expandedId === c.id;
            const leftPct = gm?.before ?? 0;
            const widthPct = Math.max(2, gm?.bar ?? 2);
            const hotkey = idx < 9 ? `${idx + 1} ` : '';
            const clockStr =
              c.spawnedAt > 0 ? fmtTimer((c.endedAt ?? now) - c.spawnedAt) : '—';
            return `
              <div class="lane-row" data-expanded="${isExp ? 'true' : 'false'}">
                <span class="lane-glyph" data-status="${c.status}">${isExp ? '▶' : glyphOf(c.status)}</span>
                <button type="button" class="lane-label-btn" data-expand-id="${esc(c.id)}" title="${esc(cardTitle(c))}">${esc(hotkey + cardTitle(c))}</button>
                <div class="lane-track" aria-hidden="true">
                  <div class="lane-bar" data-status="${c.status}" style="left:${leftPct}%;width:${widthPct}%"></div>
                </div>
                <span class="timer" data-timer-id="${esc(c.id)}" data-spawned-at="${c.spawnedAt}" data-ended-at="${c.endedAt ?? ''}">${esc(clockStr)}</span>
                <button type="button" class="jump-btn" data-open-thread="${esc(c.id)}" title="Open subagent conversation">↗</button>
              </div>`;
          })
          .join('');
    } else {
      dom.lanesView.classList.add('hidden');
      dom.lanesView.innerHTML = '';
      dom.cardsView.classList.remove('hidden');
      dom.railTop.classList.remove('hidden');
      dom.railTop.dataset.active = runningCount > 0 ? 'true' : 'false';
      const showBottomRail = !state.expandedId;
      dom.railBottom.classList.toggle('hidden', !showBottomRail);
      dom.railBottom.dataset.active = runningCount > 0 ? 'true' : 'false';

      const shown = state.mode === 'cards' ? agents.slice(-12) : agents.slice(-fit);
      dom.cardsView.innerHTML = shown
        .map((c, idx) => {
          const isExp = state.expandedId === c.id;
          const subModel = prettyModel(c.model);
          const sameModel = subModel === '—' || subModel === parentModelName;
          const metaLine = sameModel ? c.type : `${c.type} · ${subModel}`;
          const vitalsLine =
            c.steps > 0
              ? `ctx ${kTokens(c.ctx)} · out ${kTokens(c.out)} · ${c.steps} st`
              : c.activity || 'starting…';
          const statusWord = c.lastStop === 'quota' ? 'quota' : c.status;
          const clockStr =
            c.spawnedAt > 0 ? fmtTimer((c.endedAt ?? now) - c.spawnedAt) : '—';
          const hotkeyBadge = idx < 9 ? `<span class="hotkey-chip">${idx + 1}</span>` : '';

          return `
            <article class="agent-card" data-status="${c.status}" data-expanded="${isExp ? 'true' : 'false'}">
              <header>
                <button type="button" class="card-title-btn" data-expand-id="${esc(c.id)}">${esc(cardTitle(c))}</button>
                ${hotkeyBadge}
              </header>
              <p class="card-meta" title="${esc(metaLine)}">${esc(metaLine)}</p>
              <p class="card-vitals" title="${esc(vitalsLine)}">${esc(vitalsLine)}</p>
              <footer>
                <span class="status-badge" data-status="${c.status}">
                  <span>${glyphOf(c.status)}</span>
                  <span class="status-label-full">${esc(statusWord)}</span>
                </span>
                <div class="card-actions">
                  <span class="timer" data-timer-id="${esc(c.id)}" data-spawned-at="${c.spawnedAt}" data-ended-at="${c.endedAt ?? ''}">${esc(clockStr)}</span>
                  <button type="button" class="jump-btn" data-open-thread="${esc(c.id)}" title="Open subagent conversation">Chat ↗</button>
                </div>
              </footer>
            </article>`;
        })
        .join('');
    }

    const expandedCard = agents.find((a) => a.id === state.expandedId);
    renderExpanded(expandedCard, now);
    renderSvgTimeline(agents, now);
    renderLog(snap.log, expandedCard);
  }

  // ---------- Lightweight 1-second live timer tick ----------
  setInterval(() => {
    if (document.hidden || !state.snap) return;
    const now = serverNow();
    const nodes = document.querySelectorAll<HTMLElement>('[data-spawned-at]');
    nodes.forEach((node) => {
      const endedAttr = node.dataset.endedAt;
      if (endedAttr) return; // Completed timers stay static
      const spawnedAt = Number(node.dataset.spawnedAt ?? '0');
      if (spawnedAt > 0) {
        node.textContent = fmtTimer(now - spawnedAt);
      }
    });
  }, 1_000);

  // ---------- Delegated UI events & Flightdeck hotkeys ----------
  document.addEventListener('click', (ev) => {
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;

    const modeBtn = target.closest<HTMLButtonElement>('[data-mode]');
    if (modeBtn) {
      const nextMode = modeBtn.dataset.mode;
      if (nextMode === 'auto' || nextMode === 'cards' || nextMode === 'lanes') {
        state.mode = nextMode;
        document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
          const on = b.dataset.mode === nextMode;
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        render();
      }
      return;
    }

    const threadBtn = target.closest<HTMLButtonElement>('[data-open-thread]');
    if (threadBtn?.dataset.openThread) {
      openSubagentThread(threadBtn.dataset.openThread);
      return;
    }

    const expandBtn = target.closest<HTMLButtonElement>('[data-expand-id]');
    if (expandBtn?.dataset.expandId) {
      toggleExpanded(expandBtn.dataset.expandId);
      return;
    }

    if (target.closest('[data-close-inspector]') || target === dom.logClearFilter) {
      state.expandedId = null;
      render();
    }
  });

  window.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) {
      return;
    }
    if (ev.key === 'Escape' && state.expandedId) {
      state.expandedId = null;
      render();
      return;
    }
    if (/^[1-9]$/.test(ev.key) && state.snap) {
      const idx = Number(ev.key) - 1;
      const activeContainer = dom.lanesView.classList.contains('hidden') ? dom.cardsView : dom.lanesView;
      const buttons = activeContainer.querySelectorAll<HTMLButtonElement>('[data-expand-id]');
      const btn = buttons[idx];
      if (btn?.dataset.expandId) {
        toggleExpanded(btn.dataset.expandId);
      }
    }
  });

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    if (state.mode !== 'auto' || !state.snap) return;
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => render(), 80);
  });

  // ---------- Polling loop ----------
  function currentConvId(): string {
    return hostWin.sidecar?.conversationId || searchParams.get('conversationId') || '';
  }

  async function pollOnce(): Promise<void> {
    const conv = currentConvId();
    if (conv !== state.convId) {
      state.convId = conv;
      state.etag = '';
      state.expandedId = null;
    }

    const qs = new URLSearchParams();
    if (conv) qs.set('conversationId', conv);
    if (state.etag) qs.set('etag', state.etag);

    const fetcher = hostWin.sidecar?.fetch
      ? hostWin.sidecar.fetch.bind(hostWin.sidecar)
      : window.fetch.bind(window);

    try {
      const res = await fetcher(`/api/flightdeck?${qs.toString()}`, {
        method: 'GET',
        headers: { 'X-Sidecar-Background-Poll': '1' },
      });
      if (!res.ok) return;
      const data = (await res.json()) as UiSnapshot;
      if (typeof data.now === 'number' && data.now > 0) {
        state.clockSkewMs = data.now - Date.now();
      }
      if (data.unchanged && state.snap) {
        state.etag = data.etag;
        return;
      }
      state.etag = data.etag;
      state.snap = data;
      render();
    } catch {
      // Transient sidecar restart; next poll recovers automatically.
    }
  }

  let pollHandle = 0;
  function scheduleNext(): void {
    window.clearTimeout(pollHandle);
    const hasRunning = Boolean(
      state.snap &&
        (state.snap.parentRunning || state.snap.agents.some((a) => a.status === 'running')),
    );
    const delay = document.hidden
      ? HIDDEN_POLL_MS
      : hasRunning
        ? ACTIVE_POLL_MS
        : IDLE_POLL_MS;
    pollHandle = window.setTimeout(async () => {
      await pollOnce();
      scheduleNext();
    }, delay);
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      void pollOnce().then(() => scheduleNext());
    }
  });

  void pollOnce().then(() => scheduleNext());
})();
