import path from 'node:path';
import fs from 'node:fs';
import {
  ACCOUNTS,
  DATA_DIR,
  writeJsonAtomic,
  type AccountNamespace,
  type BotId,
} from '../persistence.ts';

export type LiveReadinessStatus =
  | 'DISCONNECTED'
  | 'CREDENTIALS_MISSING'
  | 'READY_TO_ARM'
  | 'ARMED_ADAPTER_REQUIRED'
  | 'EMERGENCY_STOPPED';

export interface LiveRiskLimits {
  maxPositionUsd: number;
  maxDailyLossUsd: number;
  maxTotalExposureUsd: number;
  maxDrawdownPct: number;
  maxOrderSizeWeth: number;
  maxGasPerTxWeth: number;
}

export interface LiveBotConfig {
  namespace: AccountNamespace;
  enabled: boolean;
  armed: boolean;
  confirmedByUser: boolean;
  confirmedAt: string | null;
  confirmationPhraseRequired: string;
  riskLimits: LiveRiskLimits;
  credentialsConfigured: boolean;
  credentialFieldsPresent: string[];
  credentialFieldsMissing: string[];
  connectivityStatus: LiveReadinessStatus;
  connectivityMessage: string;
  lastCheckedAt: string | null;
  executionAdapterStatus: string;
  realOrdersSubmitted: number;
  realOrdersBlocked: number;
  emergencyStopped: boolean;
  emergencyStoppedAt: string | null;
  emergencyReason: string | null;
  balances: {
    equityUsd: number | null;
    availableUsd: number | null;
    note: string;
  };
  recentEvents: Array<{
    id: string;
    timestamp: string;
    action: string;
    detail: string;
  }>;
}

export interface LiveControlPersistedState {
  version: 1;
  arbitrage: {
    riskLimits: LiveRiskLimits;
    realOrdersSubmitted: number;
    realOrdersBlocked: number;
    lastCheckedAt: string | null;
    recentEvents: LiveBotConfig['recentEvents'];
  };
  vibe_trading: {
    riskLimits: LiveRiskLimits;
    realOrdersSubmitted: number;
    realOrdersBlocked: number;
    lastCheckedAt: string | null;
    recentEvents: LiveBotConfig['recentEvents'];
  };
  savedAt: string;
}

const LIVE_STATE_FILE = path.join(DATA_DIR, 'live-control-state.json');

const PHRASE_MAP: Record<BotId, string> = {
  arbitrage: 'ENABLE LIVE ARBITRAGE',
  vibe_trading: 'ENABLE LIVE VIBE-TRADING',
};

const DEFAULT_ARB_LIMITS: LiveRiskLimits = {
  maxPositionUsd: 1000,
  maxDailyLossUsd: 100,
  maxTotalExposureUsd: 2000,
  maxDrawdownPct: 5,
  maxOrderSizeWeth: 0.5,
  maxGasPerTxWeth: 0.002,
};

const DEFAULT_VIBE_LIMITS: LiveRiskLimits = {
  maxPositionUsd: 500,
  maxDailyLossUsd: 100,
  maxTotalExposureUsd: 1500,
  maxDrawdownPct: 8,
  maxOrderSizeWeth: 0,
  maxGasPerTxWeth: 0,
};

function clamp(n: unknown, fallback: number, min: number, max: number): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function inspectEnvCredentials(botId: BotId): {
  configured: boolean;
  present: string[];
  missing: string[];
} {
  const required =
    botId === 'arbitrage'
      ? ['ARB_LIVE_RPC_URL', 'ARB_LIVE_CONTRACT_ADDRESS', 'ARB_LIVE_SIGNER_ENABLED']
      : ['VIBE_LIVE_EXCHANGE', 'VIBE_LIVE_API_KEY', 'VIBE_LIVE_API_SECRET'];

  const present: string[] = [];
  const missing: string[] = [];
  for (const key of required) {
    const val = process.env[key];
    if (typeof val === 'string' && val.trim().length > 0 && !val.startsWith('YOUR_')) {
      present.push(key);
    } else {
      missing.push(key);
    }
  }
  return {
    configured: missing.length === 0,
    present,
    missing,
  };
}

function createInitialPersisted(): LiveControlPersistedState {
  return {
    version: 1,
    arbitrage: {
      riskLimits: { ...DEFAULT_ARB_LIMITS },
      realOrdersSubmitted: 0,
      realOrdersBlocked: 0,
      lastCheckedAt: null,
      recentEvents: [],
    },
    vibe_trading: {
      riskLimits: { ...DEFAULT_VIBE_LIMITS },
      realOrdersSubmitted: 0,
      realOrdersBlocked: 0,
      lastCheckedAt: null,
      recentEvents: [],
    },
    savedAt: new Date().toISOString(),
  };
}

/**
 * Isolated optional LIVE trading control plane.
 *
 * Security & safety invariants:
 * - Always boots DISARMED (never auto-activates real trading on restart).
 * - Never stores private keys, API keys, or secrets on disk or returns them to the UI.
 * - Requires explicit user confirmation phrase + server-side credentials + risk limits.
 * - PAPER engines have zero reference to LiveTradingManager or LIVE credentials.
 */
export class LiveTradingManager {
  private persisted: LiveControlPersistedState;
  private runtime: Record<
    BotId,
    {
      enabled: boolean;
      armed: boolean;
      confirmedByUser: boolean;
      confirmedAt: string | null;
      emergencyStopped: boolean;
      emergencyStoppedAt: string | null;
      emergencyReason: string | null;
    }
  >;

  constructor() {
    this.persisted = this.load();
    // Always boot strictly disarmed — LIVE never auto-activates.
    this.runtime = {
      arbitrage: {
        enabled: false,
        armed: false,
        confirmedByUser: false,
        confirmedAt: null,
        emergencyStopped: false,
        emergencyStoppedAt: null,
        emergencyReason: null,
      },
      vibe_trading: {
        enabled: false,
        armed: false,
        confirmedByUser: false,
        confirmedAt: null,
        emergencyStopped: false,
        emergencyStoppedAt: null,
        emergencyReason: null,
      },
    };
  }

  private load(): LiveControlPersistedState {
    try {
      if (!fs.existsSync(LIVE_STATE_FILE)) return createInitialPersisted();
      const raw = JSON.parse(fs.readFileSync(LIVE_STATE_FILE, 'utf8')) as Partial<LiveControlPersistedState>;
      const base = createInitialPersisted();
      return {
        version: 1,
        arbitrage: {
          ...base.arbitrage,
          ...(raw.arbitrage ?? {}),
          riskLimits: {
            ...DEFAULT_ARB_LIMITS,
            ...(raw.arbitrage?.riskLimits ?? {}),
          },
          recentEvents: Array.isArray(raw.arbitrage?.recentEvents)
            ? raw.arbitrage.recentEvents.slice(0, 40)
            : [],
        },
        vibe_trading: {
          ...base.vibe_trading,
          ...(raw.vibe_trading ?? {}),
          riskLimits: {
            ...DEFAULT_VIBE_LIMITS,
            ...(raw.vibe_trading?.riskLimits ?? {}),
          },
          recentEvents: Array.isArray(raw.vibe_trading?.recentEvents)
            ? raw.vibe_trading.recentEvents.slice(0, 40)
            : [],
        },
        savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : base.savedAt,
      };
    } catch {
      return createInitialPersisted();
    }
  }

  private save(): void {
    this.persisted.savedAt = new Date().toISOString();
    try {
      writeJsonAtomic(LIVE_STATE_FILE, this.persisted);
    } catch {
      // ignore write errors cleanly
    }
  }

  private appendEvent(botId: BotId, action: string, detail: string): void {
    this.persisted[botId].recentEvents = [
      {
        id: `live_evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        action,
        detail,
      },
      ...this.persisted[botId].recentEvents,
    ].slice(0, 40);
    this.save();
  }

  public getBotStatus(botId: BotId): LiveBotConfig {
    const creds = inspectEnvCredentials(botId);
    const rt = this.runtime[botId];
    const ps = this.persisted[botId];

    let connectivityStatus: LiveReadinessStatus = 'DISCONNECTED';
    let connectivityMessage = '';
    if (rt.emergencyStopped) {
      connectivityStatus = 'EMERGENCY_STOPPED';
      connectivityMessage = rt.emergencyReason || 'Emergency stop active. LIVE trading halted.';
    } else if (!creds.configured) {
      connectivityStatus = 'CREDENTIALS_MISSING';
      connectivityMessage = `Missing server environment configuration: ${creds.missing.join(', ')}.`;
    } else if (rt.armed) {
      connectivityStatus = 'ARMED_ADAPTER_REQUIRED';
      connectivityMessage =
        botId === 'arbitrage'
          ? 'Armed for manual authorization, but no on-chain transaction signer adapter is attached in this runtime. Order submission fails closed.'
          : 'Armed for manual authorization, but no live exchange execution adapter is connected in this runtime. Order submission fails closed.';
    } else {
      connectivityStatus = 'READY_TO_ARM';
      connectivityMessage =
        'Environment variables detected. Run connectivity check and submit explicit confirmation to authorize LIVE mode.';
    }

    return {
      namespace: ACCOUNTS[botId].LIVE,
      enabled: rt.enabled,
      armed: rt.armed,
      confirmedByUser: rt.confirmedByUser,
      confirmedAt: rt.confirmedAt,
      confirmationPhraseRequired: PHRASE_MAP[botId],
      riskLimits: { ...ps.riskLimits },
      credentialsConfigured: creds.configured,
      credentialFieldsPresent: creds.present,
      credentialFieldsMissing: creds.missing,
      connectivityStatus,
      connectivityMessage,
      lastCheckedAt: ps.lastCheckedAt,
      executionAdapterStatus:
        botId === 'arbitrage'
          ? 'No mainnet signer attached (safe fail-closed)'
          : 'External exchange adapter not connected (safe fail-closed)',
      realOrdersSubmitted: ps.realOrdersSubmitted,
      realOrdersBlocked: ps.realOrdersBlocked,
      emergencyStopped: rt.emergencyStopped,
      emergencyStoppedAt: rt.emergencyStoppedAt,
      emergencyReason: rt.emergencyReason,
      balances: {
        equityUsd: null,
        availableUsd: null,
        note: creds.configured
          ? 'Connect external live execution adapter to fetch verified account balances.'
          : 'No LIVE account connected. Balances are strictly isolated from PAPER.',
      },
      recentEvents: ps.recentEvents,
    };
  }

  public getAllStatus(): { arbitrage: LiveBotConfig; vibe_trading: LiveBotConfig } {
    return {
      arbitrage: this.getBotStatus('arbitrage'),
      vibe_trading: this.getBotStatus('vibe_trading'),
    };
  }

  public updateRiskLimits(botId: BotId, patch: Partial<LiveRiskLimits>): LiveBotConfig {
    const cur = this.persisted[botId].riskLimits;
    this.persisted[botId].riskLimits = {
      maxPositionUsd: clamp(patch.maxPositionUsd, cur.maxPositionUsd, 10, 1_000_000),
      maxDailyLossUsd: clamp(patch.maxDailyLossUsd, cur.maxDailyLossUsd, 5, 500_000),
      maxTotalExposureUsd: clamp(patch.maxTotalExposureUsd, cur.maxTotalExposureUsd, 10, 2_000_000),
      maxDrawdownPct: clamp(patch.maxDrawdownPct, cur.maxDrawdownPct, 0.5, 50),
      maxOrderSizeWeth: clamp(patch.maxOrderSizeWeth, cur.maxOrderSizeWeth, 0, 100),
      maxGasPerTxWeth: clamp(patch.maxGasPerTxWeth, cur.maxGasPerTxWeth, 0, 0.5),
    };
    this.appendEvent(botId, 'RISK_LIMITS_UPDATED', 'Updated LIVE hard risk limits.');
    return this.getBotStatus(botId);
  }

  public checkConnectivity(botId: BotId): LiveBotConfig {
    const now = new Date().toISOString();
    this.persisted[botId].lastCheckedAt = now;
    const creds = inspectEnvCredentials(botId);
    this.appendEvent(
      botId,
      'CONNECTIVITY_CHECK',
      creds.configured
        ? 'Server env keys present. Live execution adapter remains disconnected in this environment.'
        : `Missing required env vars: ${creds.missing.join(', ')}.`
    );
    return this.getBotStatus(botId);
  }

  public armLive(
    botId: BotId,
    confirmationPhrase: string,
    userConfirmedCheckbox: boolean
  ): { ok: boolean; error?: string; status: LiveBotConfig } {
    if (this.runtime[botId].emergencyStopped) {
      return {
        ok: false,
        error: 'Clear the emergency stop before arming LIVE trading.',
        status: this.getBotStatus(botId),
      };
    }
    if (!userConfirmedCheckbox) {
      return {
        ok: false,
        error: 'Explicit real-money risk acknowledgement checkbox is required.',
        status: this.getBotStatus(botId),
      };
    }
    if (confirmationPhrase.trim() !== PHRASE_MAP[botId]) {
      return {
        ok: false,
        error: `Typed confirmation must exactly match "${PHRASE_MAP[botId]}".`,
        status: this.getBotStatus(botId),
      };
    }
    const creds = inspectEnvCredentials(botId);
    if (!creds.configured) {
      this.persisted[botId].realOrdersBlocked += 1;
      this.appendEvent(
        botId,
        'ARM_REJECTED',
        `Rejected arm request — missing server env vars: ${creds.missing.join(', ')}.`
      );
      return {
        ok: false,
        error: `Cannot arm LIVE mode until server environment variables are configured: ${creds.missing.join(', ')}.`,
        status: this.getBotStatus(botId),
      };
    }

    this.runtime[botId] = {
      ...this.runtime[botId],
      enabled: true,
      armed: true,
      confirmedByUser: true,
      confirmedAt: new Date().toISOString(),
    };
    this.appendEvent(botId, 'LIVE_ARMED', 'Explicit user authorization recorded (fail-closed until adapter attached).');
    return { ok: true, status: this.getBotStatus(botId) };
  }

  public disarmLive(botId: BotId, reason = 'Disarmed by user.'): LiveBotConfig {
    this.runtime[botId] = {
      ...this.runtime[botId],
      enabled: false,
      armed: false,
      confirmedByUser: false,
      confirmedAt: null,
    };
    this.appendEvent(botId, 'LIVE_DISARMED', reason);
    return this.getBotStatus(botId);
  }

  public emergencyStop(botId: BotId | 'ALL', reason = 'Emergency stop triggered by user.'): {
    arbitrage: LiveBotConfig;
    vibe_trading: LiveBotConfig;
  } {
    const targets: BotId[] = botId === 'ALL' ? ['arbitrage', 'vibe_trading'] : [botId];
    const now = new Date().toISOString();
    for (const id of targets) {
      this.runtime[id] = {
        enabled: false,
        armed: false,
        confirmedByUser: false,
        confirmedAt: null,
        emergencyStopped: true,
        emergencyStoppedAt: now,
        emergencyReason: reason,
      };
      this.appendEvent(id, 'EMERGENCY_STOP', reason);
    }
    return this.getAllStatus();
  }

  public clearEmergencyStop(botId: BotId): LiveBotConfig {
    this.runtime[botId] = {
      enabled: false,
      armed: false,
      confirmedByUser: false,
      confirmedAt: null,
      emergencyStopped: false,
      emergencyStoppedAt: null,
      emergencyReason: null,
    };
    this.appendEvent(botId, 'EMERGENCY_CLEARED', 'Emergency stop cleared. Bot remains DISARMED.');
    return this.getBotStatus(botId);
  }

  /**
   * Fail-closed guard for any attempted live order submission.
   * Ensures live orders can never execute without explicit authorization AND an attached adapter.
   */
  public submitLiveOrderAttempt(botId: BotId): { ok: false; error: string; status: LiveBotConfig } {
    this.persisted[botId].realOrdersBlocked += 1;
    const rt = this.runtime[botId];
    const error = !rt.armed
      ? 'Blocked: LIVE mode is disarmed. Real order submission is disabled.'
      : 'Blocked: No live exchange/wallet execution adapter is connected in this environment (fail-closed safety guard).';
    this.appendEvent(botId, 'ORDER_BLOCKED', error);
    return { ok: false, error, status: this.getBotStatus(botId) };
  }
}
