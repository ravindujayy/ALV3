import type { MarketInterval } from '../../src/aiTypes.ts';
import type { DiscoveryRunRecord, VibeDiscoveryStore } from './vibeDiscovery.ts';

export interface ResearchSchedulerStatus {
  enabled: boolean;
  paused: boolean;
  running: boolean;
  intervalMs: number;
  timeframe: MarketInterval;
  symbols: string[];
  targetBars: number;
  lastRunAt: string | null;
  lastError: string | null;
  nextRunAt: string | null;
  runsCompleted: number;
}

/**
 * Controlled background research scheduler for Alpha Discovery.
 * - Prevents duplicate concurrent runs
 * - Caps bars/compute budget per run
 * - Never changes active strategy parameters or promotes to PAPER/LIVE automatically
 */
export class VibeResearchScheduler {
  private store: VibeDiscoveryStore;
  private timer: NodeJS.Timeout | null = null;
  private enabled = false;
  private paused = true;
  private intervalMs = 60 * 60_000; // 1 hour default
  private timeframe: MarketInterval = '1h';
  private symbols = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT'];
  private targetBars = 1000;
  private lastRunAt: string | null = null;
  private lastError: string | null = null;
  private nextRunAt: string | null = null;
  private runsCompleted = 0;

  constructor(store: VibeDiscoveryStore) {
    this.store = store;
  }

  public getStatus(): ResearchSchedulerStatus {
    return {
      enabled: this.enabled,
      paused: this.paused,
      running: this.store.isRunning(),
      intervalMs: this.intervalMs,
      timeframe: this.timeframe,
      symbols: [...this.symbols],
      targetBars: this.targetBars,
      lastRunAt: this.lastRunAt,
      lastError: this.lastError,
      nextRunAt: this.nextRunAt,
      runsCompleted: this.runsCompleted,
    };
  }

  public configure(patch: {
    intervalMs?: number;
    timeframe?: MarketInterval;
    symbols?: string[];
    targetBars?: number;
  }): ResearchSchedulerStatus {
    if (patch.intervalMs !== undefined) {
      this.intervalMs = Math.max(5 * 60_000, Math.min(24 * 3_600_000, Math.round(patch.intervalMs)));
    }
    if (patch.timeframe) this.timeframe = patch.timeframe;
    if (Array.isArray(patch.symbols) && patch.symbols.length > 0) {
      this.symbols = patch.symbols.slice(0, 4).map((s) => s.toUpperCase());
    }
    if (patch.targetBars !== undefined) {
      this.targetBars = Math.max(300, Math.min(2000, Math.round(patch.targetBars)));
    }
    if (this.enabled && !this.paused) this.armTimer();
    return this.getStatus();
  }

  public resume(): ResearchSchedulerStatus {
    this.enabled = true;
    this.paused = false;
    this.armTimer();
    return this.getStatus();
  }

  public pause(): ResearchSchedulerStatus {
    this.paused = true;
    this.nextRunAt = null;
    this.clearTimer();
    return this.getStatus();
  }

  public stop(): void {
    this.enabled = false;
    this.paused = true;
    this.nextRunAt = null;
    this.clearTimer();
  }

  private clearTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private armTimer(): void {
    this.clearTimer();
    this.nextRunAt = new Date(Date.now() + this.intervalMs).toISOString();
    this.timer = setInterval(() => {
      if (!this.paused && !this.store.isRunning()) {
        void this.runOnce('scheduler');
      }
      this.nextRunAt = new Date(Date.now() + this.intervalMs).toISOString();
    }, this.intervalMs);
  }

  public async runOnce(trigger: 'manual' | 'scheduler' = 'manual', opts?: {
    symbols?: string[];
    timeframe?: MarketInterval;
    targetBars?: number;
    zoos?: Array<'alpha101' | 'gtja191' | 'qlib158' | 'academic'>;
  }): Promise<DiscoveryRunRecord> {
    if (this.store.isRunning()) {
      throw new Error('Duplicate research job blocked: discovery run already active.');
    }
    try {
      const rec = await this.store.runDiscovery({
        symbols: opts?.symbols ?? this.symbols,
        timeframe: opts?.timeframe ?? this.timeframe,
        targetBars: Math.min(2000, opts?.targetBars ?? this.targetBars),
        zoos: opts?.zoos,
        trigger,
      });
      this.lastRunAt = rec.finishedAt;
      this.lastError = null;
      this.runsCompleted++;
      return rec;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      throw err;
    }
  }
}
