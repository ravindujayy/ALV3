import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, writeJsonAtomic } from '../persistence.ts';
import type { ResearchReplayConsumedRange } from './researchReplayReadiness.ts';
import type { NativeResearchReplayResult } from './researchReplayEngine.ts';

export interface ResearchReplayEvidenceState { version: 1; updatedAt: string; replays: NativeResearchReplayResult[]; }
export type ResearchReplayAppendResult =
  | { ok: true; replay: NativeResearchReplayResult; total: number }
  | { ok: false; code: 'DUPLICATE_PROPOSAL_REPLAY' | 'INVALID_RESEARCH_ONLY_REPLAY'; message: string };
const DEFAULT_FILE = path.join(DATA_DIR, 'research-replays.json');
const MAX_REPLAYS = 500;

export class ResearchReplayStore {
  private readonly filePath: string;
  private state: ResearchReplayEvidenceState;
  constructor(filePath = DEFAULT_FILE) { this.filePath = filePath; this.state = this.load(); }
  private load(): ResearchReplayEvidenceState {
    if (!fs.existsSync(this.filePath)) return { version: 1, updatedAt: new Date(0).toISOString(), replays: [] };
    const raw: unknown = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    if (!raw || typeof raw !== 'object' || (raw as Record<string, unknown>).version !== 1 || !Array.isArray((raw as Record<string, unknown>).replays)) {
      throw new Error('Research replay evidence file is invalid; refusing to overwrite it.');
    }
    const replays = (raw as { replays: unknown[] }).replays;
    if (replays.some((item) => !item || typeof item !== 'object' ||
      (item as Record<string, unknown>).executionAllowed !== false ||
      (item as Record<string, unknown>).status !== 'REPLAYED_RESEARCH_ONLY' ||
      typeof (item as Record<string, unknown>).proposalId !== 'string')) {
      throw new Error('Research replay evidence contains an unsafe record; refusing to load it.');
    }
    return { version: 1, updatedAt: typeof (raw as Record<string, unknown>).updatedAt === 'string' ? (raw as { updatedAt: string }).updatedAt : new Date(0).toISOString(), replays: replays as NativeResearchReplayResult[] };
  }
  append(replay: NativeResearchReplayResult): ResearchReplayAppendResult {
    if (!replay || replay.executionAllowed !== false || replay.status !== 'REPLAYED_RESEARCH_ONLY' || !replay.proposalId || !replay.holdout || !Number.isFinite(replay.holdout.startTime) || !Number.isFinite(replay.holdout.endTime)) {
      return { ok: false, code: 'INVALID_RESEARCH_ONLY_REPLAY', message: 'Only completed research-only replays with a valid holdout range may be stored.' };
    }
    if (this.state.replays.some((item) => item.proposalId === replay.proposalId)) {
      return { ok: false, code: 'DUPLICATE_PROPOSAL_REPLAY', message: 'This proposal has already consumed its one-time research replay holdout.' };
    }
    const next = { version: 1 as const, updatedAt: new Date().toISOString(), replays: [...this.state.replays, replay].slice(-MAX_REPLAYS) };
    writeJsonAtomic(this.filePath, next); this.state = next;
    return { ok: true, replay, total: next.replays.length };
  }
  hasProposal(proposalId: string): boolean { return this.state.replays.some((item) => item.proposalId === proposalId); }
  consumedRanges(): ResearchReplayConsumedRange[] {
    return this.state.replays.map((item) => ({ timeframe: item.timeframe as ResearchReplayConsumedRange['timeframe'], startMs: item.holdout.startTime, endMs: item.holdout.endTime, id: 'research-replay:' + item.proposalId }));
  }
  list(limit = 50): NativeResearchReplayResult[] { const safe = Number.isFinite(limit) ? Math.max(1, Math.min(100, Math.floor(limit))) : 50; return this.state.replays.slice(-safe).reverse(); }
  get count(): number { return this.state.replays.length; }
}