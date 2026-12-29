import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, writeJsonAtomic } from '../persistence.ts';
import {
  DEFAULT_VIBE_UNIFIED_CONFIG,
  type VibeUnifiedBacktestReport,
  type VibeUnifiedConfig,
} from './vibeUnifiedStrategy.ts';

export interface VibeConfigAuditEntry {
  timestamp: string;
  summary: string;
  changedKeys: string[];
}

export interface VibeUnifiedStoreState {
  config: VibeUnifiedConfig;
  auditLog: VibeConfigAuditEntry[];
  lastBacktest: VibeUnifiedBacktestReport | null;
  savedAt: number;
}

export class VibeUnifiedStore {
  private readonly filePath: string;
  private state: VibeUnifiedStoreState;

  constructor(filePath?: string) {
    this.filePath = filePath ?? path.join(DATA_DIR, 'vibe-unified-config.json');
    this.state = this.load();
  }

  private load(): VibeUnifiedStoreState {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<VibeUnifiedStoreState>;
        return {
          config: {
            ...DEFAULT_VIBE_UNIFIED_CONFIG,
            ...(raw.config ?? {}),
            enabledSetups: {
              ...DEFAULT_VIBE_UNIFIED_CONFIG.enabledSetups,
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
        ...DEFAULT_VIBE_UNIFIED_CONFIG,
        enabledSetups: { ...DEFAULT_VIBE_UNIFIED_CONFIG.enabledSetups },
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

  getState(): VibeUnifiedStoreState {
    return this.state;
  }

  updateConfig(patch: Partial<VibeUnifiedConfig>, note?: string): VibeUnifiedStoreState {
    const prev = this.state.config;
    const clamp = (n: number, min: number, max: number) =>
      Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;

    // LIVE mode requires explicit server-side credential verification — keep locked if unverified
    const nextMode =
      patch.executionMode === 'ANALYSIS' || patch.executionMode === 'PAPER'
        ? patch.executionMode
        : prev.executionMode === 'LIVE'
          ? 'PAPER'
          : prev.executionMode;

    const next: VibeUnifiedConfig = {
      ...prev,
      executionMode: nextMode,
      symbols: Array.isArray(patch.symbols) && patch.symbols.length > 0
        ? patch.symbols.map((s) => String(s).trim().toUpperCase().replace(/[^A-Z0-9]/g, '')).filter((s) => s.length >= 5)
        : prev.symbols,
      interval: patch.interval ?? prev.interval,
      enabledSetups: {
        ...prev.enabledSetups,
        ...(patch.enabledSetups ?? {}),
      },
      allowLong: typeof patch.allowLong === 'boolean' ? patch.allowLong : prev.allowLong,
      allowShort: typeof patch.allowShort === 'boolean' ? patch.allowShort : prev.allowShort,
      regimeFilterEnabled:
        typeof patch.regimeFilterEnabled === 'boolean' ? patch.regimeFilterEnabled : prev.regimeFilterEnabled,
      btcContextFilterEnabled:
        typeof patch.btcContextFilterEnabled === 'boolean' ? patch.btcContextFilterEnabled : prev.btcContextFilterEnabled,
      riskPerTradePct:
        patch.riskPerTradePct !== undefined ? clamp(Number(patch.riskPerTradePct), 0.1, 5) : prev.riskPerTradePct,
      dailyLossLimitPct:
        patch.dailyLossLimitPct !== undefined ? clamp(Number(patch.dailyLossLimitPct), 0.25, 10) : prev.dailyLossLimitPct,
      maxDrawdownPct:
        patch.maxDrawdownPct !== undefined ? clamp(Number(patch.maxDrawdownPct), 2, 40) : prev.maxDrawdownPct,
      maxOpenPositions:
        patch.maxOpenPositions !== undefined ? Math.round(clamp(Number(patch.maxOpenPositions), 1, 10)) : prev.maxOpenPositions,
      maxLeverage:
        patch.maxLeverage !== undefined ? clamp(Number(patch.maxLeverage), 0.5, 5) : prev.maxLeverage,
      atrStopMultiplier:
        patch.atrStopMultiplier !== undefined ? clamp(Number(patch.atrStopMultiplier), 0.8, 5) : prev.atrStopMultiplier,
      rewardRiskTarget:
        patch.rewardRiskTarget !== undefined ? clamp(Number(patch.rewardRiskTarget), 1, 6) : prev.rewardRiskTarget,
      partialExitEnabled:
        typeof patch.partialExitEnabled === 'boolean' ? patch.partialExitEnabled : prev.partialExitEnabled,
      trailingStopEnabled:
        typeof patch.trailingStopEnabled === 'boolean' ? patch.trailingStopEnabled : prev.trailingStopEnabled,
      takerFeeBps: patch.takerFeeBps !== undefined ? clamp(Number(patch.takerFeeBps), 0, 50) : prev.takerFeeBps,
      slippageBps: patch.slippageBps !== undefined ? clamp(Number(patch.slippageBps), 0, 50) : prev.slippageBps,
      spreadBps: patch.spreadBps !== undefined ? clamp(Number(patch.spreadBps), 0, 50) : prev.spreadBps,
      maxHoldBars: patch.maxHoldBars !== undefined ? Math.round(clamp(Number(patch.maxHoldBars), 4, 240)) : prev.maxHoldBars,
    };

    const changedKeys = Object.keys(patch).filter((k) => k !== 'symbols' || Array.isArray(patch.symbols));
    this.state.config = next;
    this.state.auditLog.unshift({
      timestamp: new Date().toISOString(),
      summary: note?.trim() || `Updated ${changedKeys.join(', ') || 'settings'}`,
      changedKeys,
    });
    if (this.state.auditLog.length > 100) this.state.auditLog = this.state.auditLog.slice(0, 100);
    this.persist();
    return this.state;
  }

  saveLastBacktest(report: VibeUnifiedBacktestReport): VibeUnifiedStoreState {
    this.state.lastBacktest = report;
    this.persist();
    return this.state;
  }
}
