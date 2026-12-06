/**
 * Flightdeck Subagents Sidecar Backend for Google Antigravity.
 *
 * Strictly read-only: inspects `<appData>/brain/<conv>/.system_generated/logs/transcript.jsonl`
 * (with realpath containment checks matching Antigravity's native swarm sidecar) and
 * queries `ConversationService` (`GetConversation` / `ListConversations` by `parentConversationId`)
 * for titles, `runState`, and any child subagents started outside the visible transcript window.
 * Never writes files, modifies state, or messages agents.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve as resolvePath, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Response, SidecarApp } from 'sidecar_sdk';
import {
  mergeActivityLog,
  parseParentTranscript,
  parseSubagentTranscript,
  redact,
  shorten,
  stripControl,
} from './core.js';
import type { FlightdeckSnapshot, SpawnRecord } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const STATIC_ROUTES: Readonly<Record<string, readonly [string, string]>> = {
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'application/javascript; charset=utf-8'],
};

const ID_RE = /^[0-9a-f-]{8,}$/i;
const V1_REALM_RE = /^[A-Za-z0-9_-]{1,64}$/;
const V1_ACTOR_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}(?:@[A-Za-z0-9][A-Za-z0-9_.-]{0,63})?$/;
const V1_LEAF_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

function isQualifiedId(id: string): boolean {
  if (!id.startsWith('v1/') || id.includes('..')) return false;
  const parts = id.split('/');
  return (
    parts.length === 4 &&
    Boolean(parts[1] && V1_REALM_RE.test(parts[1])) &&
    Boolean(parts[2] && V1_ACTOR_RE.test(parts[2])) &&
    Boolean(parts[3] && V1_LEAF_RE.test(parts[3]))
  );
}

const isValidId = (id: unknown): id is string =>
  typeof id === 'string' && (ID_RE.test(id) || isQualifiedId(id));

// ---------------------------------------------------------------- safe brain path resolution

const FS_META_TTL_MS = 2_000;
const brainPrefixes = new Map<string, { prefix: string; at: number }>();

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function sidecarAppDataDir(): string | null {
  const raw = process.env.ANTIGRAVITY_SIDECAR_APP_DATA_DIR;
  if (!raw) return null;
  if (raw.trim() !== raw || /[\0,;]/.test(raw) || !isAbsolute(raw)) return '';
  const rest = /^[A-Za-z]:[\\/]/.test(raw) ? raw.slice(2) : raw;
  return rest.includes(':') ? '' : resolvePath(raw);
}

let appDataCache: { key: string; at: number; dirs: string[] } = { key: '', at: 0, dirs: [] };

function resolveAppDataDirs(): string[] {
  const override = sidecarAppDataDir();
  if (override !== null) {
    return override && existsSync(join(override, 'brain')) ? [override] : [];
  }
  const dataDir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
  if (dataDir) {
    for (let d = dataDir; d !== dirname(d); d = dirname(d)) {
      if (basename(d) !== 'sidecar_data') continue;
      const appData = dirname(d);
      return existsSync(join(appData, 'brain')) ? [appData] : [];
    }
    return [];
  }
  const root = join(homedir(), '.gemini');
  return safeReaddir(root)
    .sort()
    .map((name) => join(root, name))
    .filter((candidate) => existsSync(join(candidate, 'brain')));
}

function findAppDataDirs(): string[] {
  const now = Date.now();
  const key = `${process.env.ANTIGRAVITY_SIDECAR_APP_DATA_DIR ?? ''}\0${process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR ?? ''}`;
  if (appDataCache.key === key && now - appDataCache.at < FS_META_TTL_MS) {
    return appDataCache.dirs;
  }
  const dirs = resolveAppDataDirs();
  if (dirs.length > 0) appDataCache = { key, at: now, dirs };
  return dirs;
}

function brainPrefix(appData: string): string {
  const now = Date.now();
  const hit = brainPrefixes.get(appData);
  if (hit && now - hit.at < FS_META_TTL_MS) return hit.prefix;
  try {
    const real = realpathSync(join(appData, 'brain'));
    const prefix = real.endsWith(sep) ? real : real + sep;
    brainPrefixes.set(appData, { prefix, at: now });
    return prefix;
  } catch {
    brainPrefixes.delete(appData);
    return '';
  }
}

function withinBrainFile(appData: string, targetPath: string): boolean {
  const prefix = brainPrefix(appData);
  if (!prefix) return false;
  try {
    const st = statSync(targetPath);
    if (!st.isFile()) return false;
    return realpathSync(targetPath).startsWith(prefix);
  } catch {
    return false;
  }
}

function transcriptPath(appData: string, id: string): string | null {
  if (!isValidId(id)) return null;
  const root = resolvePath(appData, 'brain');
  const sub = resolvePath(root, ...id.split('/'));
  const rootWithSep = root.endsWith(sep) ? root : root + sep;
  if (!sub.startsWith(rootWithSep)) return null;
  return join(sub, '.system_generated', 'logs', 'transcript.jsonl');
}

// ---------------------------------------------------------------- mtime-cached transcript reader

interface CachedTranscript {
  key: string;
  lines: string[];
}

const transcriptCache = new Map<string, CachedTranscript>();
const MAX_TRANSCRIPT_BYTES = 16 * 1024 * 1024;

function readTranscriptLines(id: string): { lines: string[]; fileKey: string } {
  for (const appData of findAppDataDirs()) {
    const p = transcriptPath(appData, id);
    if (!p || !withinBrainFile(appData, p)) continue;
    try {
      const st = statSync(p);
      const key = `${st.mtimeMs}:${st.size}:${st.ino}`;
      const hit = transcriptCache.get(p);
      if (hit && hit.key === key) {
        return { lines: hit.lines, fileKey: key };
      }
      const raw =
        st.size > MAX_TRANSCRIPT_BYTES
          ? readFileSync(p, 'utf-8').slice(-MAX_TRANSCRIPT_BYTES)
          : readFileSync(p, 'utf-8');
      const lines = st.size > MAX_TRANSCRIPT_BYTES ? raw.split('\n').slice(1) : raw.split('\n');
      transcriptCache.set(p, { key, lines });
      if (transcriptCache.size > 256) {
        const oldest = transcriptCache.keys().next().value;
        if (oldest) transcriptCache.delete(oldest);
      }
      return { lines, fileKey: key };
    } catch {
      continue;
    }
  }
  return { lines: [], fileKey: 'none' };
}

// ---------------------------------------------------------------- ConversationService metadata & child discovery

interface ConvInfo {
  id: string;
  title: string;
  summary: string;
  runState: string;
  createMs: number;
  updateMs: number;
}

interface ConvServiceBundle {
  at: number;
  parent: ConvInfo | null;
  children: ConvInfo[];
}

const convServiceCache = new Map<string, ConvServiceBundle>();
const CONV_SERVICE_TTL_MS = 1_500;

function parseConvObject(raw: unknown): ConvInfo | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id : '';
  if (!isValidId(id)) return null;
  const meta = typeof obj.metadata === 'object' && obj.metadata !== null ? (obj.metadata as Record<string, unknown>) : {};
  const ann = typeof obj.annotations === 'object' && obj.annotations !== null ? (obj.annotations as Record<string, unknown>) : {};
  const st = typeof obj.state === 'object' && obj.state !== null ? (obj.state as Record<string, unknown>) : {};
  const createMs = typeof meta.createTime === 'string' ? Date.parse(meta.createTime) : 0;
  const updateMs = typeof st.updateTime === 'string' ? Date.parse(st.updateTime) : 0;
  return {
    id,
    title: typeof ann.title === 'string' ? ann.title : '',
    summary: typeof st.summary === 'string' ? st.summary : '',
    runState: typeof st.runState === 'string' ? st.runState : '',
    createMs: Number.isFinite(createMs) ? createMs : 0,
    updateMs: Number.isFinite(updateMs) ? updateMs : 0,
  };
}

async function callConvService(method: string, payload: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1_200);
  try {
    const res = await fetch(`http://${addr}/product.v1.ConversationService/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json: unknown = await res.json();
    return typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getConvBundle(convId: string): Promise<ConvServiceBundle> {
  const now = Date.now();
  const cached = convServiceCache.get(convId);
  if (cached && now - cached.at < CONV_SERVICE_TTL_MS) return cached;

  const [parentResp, listResp] = await Promise.all([
    callConvService('GetConversation', { conversationId: convId }),
    callConvService('ListConversations', {
      parentConversationId: convId,
      pageSize: 50,
      includeArchived: true,
    }),
  ]);

  const parent = parseConvObject(parentResp?.conversation ?? parentResp);
  const rawList = Array.isArray(listResp?.conversations) ? listResp.conversations : [];
  const children = rawList
    .map(parseConvObject)
    .filter((c): c is ConvInfo => c !== null)
    .sort((a, b) => a.createMs - b.createMs);

  const bundle: ConvServiceBundle = { at: now, parent, children };
  convServiceCache.set(convId, bundle);
  if (convServiceCache.size > 64) {
    const oldest = convServiceCache.keys().next().value;
    if (oldest) convServiceCache.delete(oldest);
  }
  return bundle;
}

// ---------------------------------------------------------------- snapshot builder

async function buildSnapshot(convId: string, clientEtag: string): Promise<FlightdeckSnapshot> {
  const now = Date.now();
  const [parentTr, bundle] = await Promise.all([
    Promise.resolve(readTranscriptLines(convId)),
    getConvBundle(convId),
  ]);

  const parsedParent = parseParentTranscript(parentTr.lines);
  const childById = new Map<string, ConvInfo>();
  for (const ch of bundle.children) {
    childById.set(ch.id, ch);
  }

  // Merge transcript-discovered spawns with any extra child conversations reported by ConversationService.
  const allSpawns: SpawnRecord[] = [...parsedParent.spawns];
  const seenIds = new Set(allSpawns.map((s) => s.id));
  for (const ch of bundle.children) {
    if (seenIds.has(ch.id)) continue;
    seenIds.add(ch.id);
    allSpawns.push({
      id: ch.id,
      type: 'subagent',
      role: shorten(stripControl(redact(ch.title || ch.summary)), 40),
      requestedModel: '',
      prompt: stripControl(redact(ch.summary)),
      spawnedAt: ch.createMs,
      resumeTimes: [],
    });
  }

  const childReads = allSpawns.map((sp) => ({
    spawn: sp,
    tr: readTranscriptLines(sp.id),
    info: childById.get(sp.id),
  }));

  const parentRunning =
    bundle.parent?.runState === 'RUN_STATE_RUNNING'
      ? true
      : bundle.parent?.runState === 'RUN_STATE_IDLE'
        ? false
        : parsedParent.parentRunning;

  const parentTitle = shorten(
    stripControl(redact(bundle.parent?.title || bundle.parent?.summary || '')),
    72,
  );

  // Fast ETag over file stat keys + ConversationService runStates so idle polls skip parsing child transcripts.
  const sigParts = [
    convId,
    parentTitle,
    parsedParent.parentModel,
    parentRunning ? '1' : '0',
    parentTr.fileKey,
    ...childReads.map(
      ({ spawn, tr, info }) =>
        `${spawn.id}:${tr.fileKey}:${info?.runState ?? ''}:${spawn.resumeTimes.length}`,
    ),
  ];
  const hasRunningHint =
    parentRunning || childReads.some(({ info }) => info?.runState === 'RUN_STATE_RUNNING');

  const baseEtag = createHash('sha256').update(sigParts.join('|')).digest('hex').slice(0, 24);
  if (!hasRunningHint && clientEtag && clientEtag === baseEtag) {
    return {
      conversationId: convId,
      parentTitle,
      parentModel: parsedParent.parentModel,
      parentRunning,
      agents: [],
      log: [],
      now,
      etag: baseEtag,
      unchanged: true,
    };
  }

  const parsedChildren = childReads.map(({ spawn, tr, info }) =>
    parseSubagentTranscript(spawn, tr.lines, convId, {
      runState: info?.runState,
      fallbackSummary: info?.summary,
      fallbackUpdateMs: info?.updateMs,
    }),
  );

  const agents = parsedChildren.map((p) => p.card);
  const anyRunning = parentRunning || agents.some((a) => a.status === 'running');
  const etag = anyRunning ? `${baseEtag}-${Math.floor(now / 1_000)}` : baseEtag;

  if (clientEtag && clientEtag === etag) {
    return {
      conversationId: convId,
      parentTitle,
      parentModel: parsedParent.parentModel,
      parentRunning,
      agents: [],
      log: [],
      now,
      etag,
      unchanged: true,
    };
  }

  const log = mergeActivityLog(
    parsedChildren.map((p) => p.events),
    parsedParent.failedSpawns,
    80,
  );

  return {
    conversationId: convId,
    parentTitle,
    parentModel: parsedParent.parentModel,
    parentRunning,
    agents,
    log,
    now,
    etag,
  };
}

// ---------------------------------------------------------------- Sidecar HTTP routes

const app = new SidecarApp();

app.page('/', () => readFileSync(join(__dirname, 'index.html'), 'utf-8'));

for (const [route, [file, contentType]] of Object.entries(STATIC_ROUTES)) {
  app.api(
    route,
    () => new Response(readFileSync(join(__dirname, file), 'utf-8'), { contentType }),
    'GET',
  );
}

app.api(
  '/api/flightdeck',
  async (data) => {
    const rawConv =
      (typeof data.conversationId === 'string' && data.conversationId) ||
      app.config.conversationId ||
      '';
    if (!isValidId(rawConv)) {
      return {
        conversationId: null,
        parentTitle: '',
        parentModel: '',
        parentRunning: false,
        agents: [],
        log: [],
        now: Date.now(),
        etag: 'no-conv',
      } satisfies FlightdeckSnapshot;
    }
    const clientEtag = typeof data.etag === 'string' ? data.etag : '';
    return buildSnapshot(rawConv, clientEtag);
  },
  'GET',
);

void app.run();
