export type AgentStatus = 'running' | 'done' | 'failed' | 'stopped';

export interface ToolNote {
  tool: string;
  text: string;
  isError: boolean;
  at: number;
}

export interface AgentCard {
  id: string;
  type: string;
  role: string;
  model: string;
  description: string;
  status: AgentStatus;
  spawnedAt: number;
  endedAt: number | null;
  /** Latest step context fill: input_tokens + cache_read_tokens. */
  ctx: number;
  /** Output tokens summed across all planner steps. */
  out: number;
  steps: number;
  activity: string;
  lastStop: 'quota' | 'error' | null;
  tools: ToolNote[];
  answer: string;
  resumes: number;
}

export interface LogLine {
  at: number;
  who: string;
  text: string;
  agentId: string | null;
  kind: 'info' | 'error' | 'done';
}

export interface LaneGeometry {
  id: string;
  before: number;
  bar: number;
  after: number;
}

export interface SpawnRecord {
  id: string;
  type: string;
  role: string;
  requestedModel: string;
  prompt: string;
  spawnedAt: number;
  resumeTimes: number[];
}

export interface ParentParseResult {
  parentModel: string;
  parentRunning: boolean;
  spawns: SpawnRecord[];
  failedSpawns: LogLine[];
}

export interface FlightdeckSnapshot {
  conversationId: string | null;
  parentTitle: string;
  parentModel: string;
  parentRunning: boolean;
  agents: AgentCard[];
  log: LogLine[];
  now: number;
  etag: string;
  unchanged?: boolean;
}
