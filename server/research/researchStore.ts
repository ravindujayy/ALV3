import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, writeJsonAtomic } from '../persistence.ts';
import type { ExperimentResult } from './experimentEngine.ts';

export type PromotionStatus = 'RESEARCH' | 'VALIDATED' | 'CANDIDATE' | 'APPROVED_PAPER' | 'REJECTED';

export interface SavedExperimentRecord {
  id: string;
  engine: 'vibe' | 'grok';
  strategyId: string;
  strategyName: string;
  version: string;
  isBaseline: boolean;
  symbol: string;
  interval: string;
  status: PromotionStatus;
  statusNote: string;
  createdAt: string;
  updatedAt: string;
  result: ExperimentResult;
}

export interface ResearchState {
  version: 1;
  experiments: SavedExperimentRecord[];
  auditLog: Array<{ timestamp: string; action: string; experimentId: string; note: string }>;
}

const DEFAULT_PATH = path.join(DATA_DIR, 'strategy-experiments.json');

export class ResearchStore {
  private readonly filePath: string;
  private state: ResearchState;

  constructor(filePath = DEFAULT_PATH) {
    this.filePath = filePath;
    this.state = this.load();
  }

  private load(): ResearchState {
    try {
      if (!fs.existsSync(this.filePath)) {
        return { version: 1, experiments: [], auditLog: [] };
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<ResearchState>;
      return {
        version: 1,
        experiments: Array.isArray(raw.experiments) ? raw.experiments : [],
        auditLog: Array.isArray(raw.auditLog) ? raw.auditLog : [],
      };
    } catch {
      return { version: 1, experiments: [], auditLog: [] };
    }
  }

  private persist(): void {
    writeJsonAtomic(this.filePath, this.state);
  }

  getState(): ResearchState {
    return {
      version: 1,
      experiments: this.state.experiments,
      auditLog: this.state.auditLog,
    };
  }

  saveExperiment(result: ExperimentResult, note?: string): SavedExperimentRecord {
    const now = new Date().toISOString();
    const record: SavedExperimentRecord = {
      id: result.id,
      engine: result.engine,
      strategyId: result.strategyId,
      strategyName: result.strategyName,
      version: result.version,
      isBaseline: result.isBaseline,
      symbol: result.symbol,
      interval: result.interval,
      status: result.isBaseline ? 'VALIDATED' : 'RESEARCH',
      statusNote: note?.trim() || result.promotionReason,
      createdAt: now,
      updatedAt: now,
      result,
    };
    this.state.experiments.unshift(record);
    if (this.state.experiments.length > 120) {
      this.state.experiments = this.state.experiments.slice(0, 120);
    }
    this.state.auditLog.unshift({
      timestamp: now,
      action: 'SAVED_EXPERIMENT',
      experimentId: record.id,
      note: `${record.strategyName} (${record.symbol} ${record.interval}) saved as ${record.status}.`,
    });
    if (this.state.auditLog.length > 200) {
      this.state.auditLog = this.state.auditLog.slice(0, 200);
    }
    this.persist();
    return record;
  }

  transitionStatus(
    experimentId: string,
    targetStatus: PromotionStatus,
    note?: string,
    explicitApproval = false
  ): SavedExperimentRecord {
    const rec = this.state.experiments.find((e) => e.id === experimentId);
    if (!rec) {
      throw new Error('Experiment record not found.');
    }
    if (targetStatus === 'APPROVED_PAPER') {
      if (!explicitApproval) {
        throw new Error('Explicit approval is required before promoting any candidate to PAPER.');
      }
      if (rec.isBaseline) {
        throw new Error('Baseline strategies cannot be re-promoted as candidates.');
      }
      if (!rec.result.promotionEligible) {
        throw new Error(
          `Promotion blocked: ${rec.result.promotionReason} Negative or insufficient OOS candidates cannot be marked approved.`
        );
      }
    }
    if (targetStatus === 'CANDIDATE' && rec.result.splits.holdout.expectancyUsd <= 0) {
      throw new Error(
        `Cannot label negative-OOS strategy ($${rec.result.splits.holdout.expectancyUsd.toFixed(2)}/trade) as a profitable CANDIDATE.`
      );
    }

    const now = new Date().toISOString();
    rec.status = targetStatus;
    rec.statusNote = note?.trim() || `Transitioned to ${targetStatus}.`;
    rec.updatedAt = now;
    this.state.auditLog.unshift({
      timestamp: now,
      action: `STATUS_${targetStatus}`,
      experimentId: rec.id,
      note: rec.statusNote,
    });
    this.persist();
    return rec;
  }
}
