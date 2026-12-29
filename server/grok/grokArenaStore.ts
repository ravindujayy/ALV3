import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, writeJsonAtomic } from '../persistence.ts';
import {
  DEFAULT_GROK_ARENA_CONFIG,
  type GrokArenaBacktestReport,
  type GrokArenaConfig,
} from './grokArenaStrategy.ts';

export interface GrokConfigAuditEntry {
  timestamp: string;
  summary: string;
  changedKeys: string[];
}

export interface GrokArenaStoreState {
  config: GrokArenaConfig;
  auditLog: GrokConfigAuditEntry[];
  lastBacktest: GrokArenaBacktestReport | null;
  savedAt: number;
}

export class GrokArenaStore {
  private readonly filePath: string;
  private state: GrokArenaStoreState;

  constructor(filePath?: string) {
    this.filePath = filePath ?? path.join(DATA_DIR, 'grok-arena-config.json');
    this.state = this.load();
  }

  private load(): GrokArenaStoreState {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<GrokArenaStoreState>;
        return {
          config: {
            ...DEFAULT_GROK_ARENA_CONFIG,
            ...(raw.config ?? {}),
            enabledSetups: {
              ...DEFAULT_GROK_ARENA_CONFIG.enabledSetups,
              ...(raw.config?.enabledSetups ?? {}),
            },
          },
          auditLog: Array.isArray(raw.auditLog) ? raw.auditLog.slice(0, 100) : [],
          lastBacktest: raw.lastBacktest ?? null,
          savedAt: typeof raw.savedAt === 'number' ? raw.savedAt : Date.now(),
        };
      }
    } catch {
      // fall through to safe defaults
    }
    return {
      config: {
        ...DEFAULT_GROK_ARENA_CONFIG,
        enabledSetups: { ...DEFAULT_GROK_ARENA_CONFIG.enabledSetups },
      },
      auditLog: [],
      lastBacktest: null,
      savedAt: Date.now(),
    };
  }

  private persist(): void {
    this.state.savedAt = Date.now();
    writeJsonAtomic(this.filePath, this.state);
  }

  getState(): GrokArenaStoreState {
    return this.state;
  }

  updateConfig(patch: Partial<GrokArenaConfig>, note?: string): GrokArenaStoreState {
    const prev = this.state.config;
    const clamp = (n: number, min: number, max: number) =>
      Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;

    // LIVE mode remains locked behind explicit server credentials & authorization
    const nextMode =
      patch.executionMode === 'ANALYSIS' || patch.executionMode === 'PAPER'
        ? patch.executionMode
        : prev.executionMode === 'LIVE'
          ? 'PAPER'
          : prev.executionMode;

    const next: GrokArenaConfig = {
      ...prev,
      executionMode: nextMode,
      enabledSetups: {
        ...prev.enabledSetups,
        ...(patch.enabledSetups ?? {}),
      },
      allowLong: typeof patch.allowLong === 'boolean' ? patch.allowLong : prev.allowLong,
      allowShort: typeof patch.allowShort === 'boolean' ? patch.allowShort : prev.allowShort,
      vwapConfirmation: typeof patch.vwapConfirmation === 'boolean' ? patch.vwapConfirmation : prev.vwapConfirmation,
      volumeConfirmation: typeof patch.volumeConfirmation === 'boolean' ? patch.volumeConfirmation : prev.volumeConfirmation,
      btcContextFilter: typeof patch.btcContextFilter === 'boolean' ? patch.btcContextFilter : prev.btcContextFilter,
      riskPerTradePct: patch.riskPerTradePct !== undefined ? clamp(Number(patch.riskPerTradePct), 0.1, 5) : prev.riskPerTradePct,
      dailyLossLimitPct: patch.dailyLossLimitPct !== undefined ? clamp(Number(patch.dailyLossLimitPct), 0.25, 10) : prev.dailyLossLimitPct,
      maxDrawdownPct: patch.maxDrawdownPct !== undefined ? clamp(Number(patch.maxDrawdownPct), 2, 40) : prev.maxDrawdownPct,
      maxOpenPositions: patch.maxOpenPositions !== undefined ? Math.round(clamp(Number(patch.maxOpenPositions), 1, 10)) : prev.maxOpenPositions,
      maxLeverage: patch.maxLeverage !== undefined ? clamp(Number(patch.maxLeverage), 0.5, 5) : prev.maxLeverage,
      atrStopMultiplier: patch.atrStopMultiplier !== undefined ? clamp(Number(patch.atrStopMultiplier), 0.8, 5) : prev.atrStopMultiplier,
      rewardRiskTarget: patch.rewardRiskTarget !== undefined ? clamp(Number(patch.rewardRiskTarget), 1, 6) : prev.rewardRiskTarget,
      partialExitEnabled: typeof patch.partialExitEnabled === 'boolean' ? patch.partialExitEnabled : prev.partialExitEnabled,
      trailingStopEnabled: typeof patch.trailingStopEnabled === 'boolean' ? patch.trailingStopEnabled : prev.trailingStopEnabled,
      takerFeeBps: patch.takerFeeBps !== undefined ? clamp(Number(patch.takerFeeBps), 0, 50) : prev.takerFeeBps,
      slippageBps: patch.slippageBps !== undefined ? clamp(Number(patch.slippageBps), 0, 50) : prev.slippageBps,
      spreadBps: patch.spreadBps !== undefined ? clamp(Number(patch.spreadBps), 0, 50) : prev.spreadBps,
      maxHoldBars: patch.maxHoldBars !== undefined ? Math.round(clamp(Number(patch.maxHoldBars), 4, 240)) : prev.maxHoldBars,
    };

    const changedKeys = Object.keys(patch);
    this.state.config = next;
    this.state.auditLog.unshift({
      timestamp: new Date().toISOString(),
      summary: note?.trim() || `Updated ${changedKeys.join(', ') || 'Arena settings'}`,
      changedKeys,
    });
    if (this.state.auditLog.length > 100) this.state.auditLog = this.state.auditLog.slice(0, 100);
    this.persist();
    return this.state;
  }

  saveLastBacktest(report: GrokArenaBacktestReport): GrokArenaStoreState {
    this.state.lastBacktest = report;
    this.persist();
    return this.state;
  }
}
