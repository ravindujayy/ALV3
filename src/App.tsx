import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ethers } from 'ethers';
import {
  AlertOctagon,
  Settings,
} from 'lucide-react';
import {
  fetchLiveStatus,
  fetchVibePaperState,
  fetchVibeStatus,
  triggerGlobalEmergencyStop,
  type LiveAllStatus,
  type VibePaperState,
  type VibeRepoStatus,
} from './services/vibeClient';
import { Alv3SettingsOverlay } from './components/Alv3SettingsOverlay';
import { AnalyticsTab } from './components/AnalyticsTab';
import { ArbitrageTab } from './components/ArbitrageTab';
import { GrokBotTab } from './components/grok/GrokBotTab';
import { PaperStats, PaperTab } from './components/PaperTab';
import { PortfolioOverviewTab } from './components/PortfolioOverviewTab';
import { ScannerTab } from './components/ScannerTab';
import { SettingsTab } from './components/SettingsTab';
import { ShadowTab } from './components/ShadowTab';
import { StrategyComparisonTab } from './components/StrategyComparisonTab';
import { ConfirmModal } from './components/ui';
import { VibeTradingTab } from './components/VibeTradingTab';
import { fetchGrokPaperState, type GrokPaperState } from './services/grokClient';
import {
  DEFAULT_HARD_LIMITS,
  DEFAULT_SETTINGS,
  DEFAULT_THRESHOLDS,
  PAPER_STORAGE_KEY,
  RISK_ITEMS,
  UNISWAP_V3_POOL_SWAP_TOPIC,
} from './constants';
import {
  createReadProvider,
  requoteSingleRoute,
  resolvePools,
  STALE_QUOTE_THRESHOLD_MS,
  testRpcConnection,
  verifyChainId,
} from './services/arbitrumScanner';
import {
  discoverDexPools,
  requoteMultiDexRoute,
  runMultiDexArbScan,
} from './services/multiDexScanner';
import {
  ArbSettings,
  BlockConsistencyInfo,
  BotRpcMode,
  ConnectionMode,
  LiveGateThresholds,
  LiveHardLimits,
  LocalBotMeta,
  OpportunityHistoryEntry,
  PaperConfig,
  PaperTrade,
  PoolSnapshot,
  QuoteRow,
  RpcTestResult,
  ScanSample,
  ScannerConnectionState,
  ShadowConfig,
  ShadowRuntimeMeta,
  ShadowSimulationResult,
  SurvivalTracker,
  TabId,
  VerifiedDexPool,
} from './types';
import {
  classifyRpcError,
  normalizeRpcUrl,
  parseFeeTierList,
  routeKey,
} from './utils/format';
import {
  computePaperPerformance,
  DEFAULT_MIN_AUTO_NET_PROFIT_USDC,
  evaluateScanProfitability,
  extractOpportunityHistoryEntries,
  makeOpportunityKey,
  shouldAutoSimulateRow,
} from './utils/opportunityLogic';

const MAX_SCAN_HISTORY = 400;
const MAX_OPP_HISTORY = 1000;
const MAX_SIM_OPP_KEYS = 2000;
const POLL_INTERVAL_MS = 5000;

const DEFAULT_PAPER_CONFIG: PaperConfig = {
  startingBalanceWeth: 1,
  simulatedLatencyMs: 500,
  maxLossPerDayWeth: 0.01,
  maxConsecutiveFailures: 5,
  paused: false,
  pauseReason: null,
  validationActive: false,
  autoPaperEnabled: true,
  minAutoNetProfitUsdc: DEFAULT_MIN_AUTO_NET_PROFIT_USDC,
};

interface PersistedPaperState {
  paperTrades: PaperTrade[];
  opportunityHistory: OpportunityHistoryEntry[];
  simulatedOpportunityKeys: string[];
  paperConfig: PaperConfig;
  opportunityCount: number;
  validScanCount: number;
  rpcErrorCount: number;
  quoteFailureCount: number;
  paperStartedAt: number;
}

function loadPaperState(): PersistedPaperState | null {
  try {
    const raw = window.localStorage.getItem(PAPER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedPaperState>;
    const trades = Array.isArray(parsed.paperTrades)
      ? parsed.paperTrades.filter(
          (t): t is PaperTrade =>
            Boolean(t && typeof t.id === 'string' && typeof t.realisedNetWeth === 'number')
        ).map((t) => ({
          ...t,
          source: (t.source === 'manual-simulate'
            ? 'manual-simulate'
            : 'auto-requote') as PaperTrade['source'],
          estimatedNetUsdc:
            typeof t.estimatedNetUsdc === 'number' && Number.isFinite(t.estimatedNetUsdc)
              ? t.estimatedNetUsdc
              : null,
          realisedNetUsdc:
            typeof t.realisedNetUsdc === 'number' && Number.isFinite(t.realisedNetUsdc)
              ? t.realisedNetUsdc
              : null,
        }))
      : [];
    const cfg = parsed.paperConfig
      ? {
          ...DEFAULT_PAPER_CONFIG,
          ...parsed.paperConfig,
        }
      : DEFAULT_PAPER_CONFIG;
    return {
      paperTrades: trades,
      opportunityHistory: Array.isArray(parsed.opportunityHistory)
        ? parsed.opportunityHistory.slice(0, MAX_OPP_HISTORY)
        : [],
      simulatedOpportunityKeys: Array.isArray(parsed.simulatedOpportunityKeys)
        ? parsed.simulatedOpportunityKeys
            .filter((x): x is string => typeof x === 'string')
            .slice(-MAX_SIM_OPP_KEYS)
        : [],
      paperConfig: cfg,
      opportunityCount:
        typeof parsed.opportunityCount === 'number' && Number.isFinite(parsed.opportunityCount)
          ? parsed.opportunityCount
          : 0,
      validScanCount:
        typeof parsed.validScanCount === 'number' && Number.isFinite(parsed.validScanCount)
          ? parsed.validScanCount
          : 0,
      rpcErrorCount:
        typeof parsed.rpcErrorCount === 'number' && Number.isFinite(parsed.rpcErrorCount)
          ? parsed.rpcErrorCount
          : 0,
      quoteFailureCount:
        typeof parsed.quoteFailureCount === 'number' && Number.isFinite(parsed.quoteFailureCount)
          ? parsed.quoteFailureCount
          : 0,
      paperStartedAt:
        typeof parsed.paperStartedAt === 'number' && Number.isFinite(parsed.paperStartedAt)
          ? parsed.paperStartedAt
          : Date.now(),
    };
  } catch {
    return null;
  }
}

function savePaperState(state: PersistedPaperState): void {
  try {
    window.localStorage.setItem(PAPER_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

type PrimarySection = 'trading-bot' | 'arbitrage' | 'grok-bot' | 'compare' | 'portfolio';

export default function App() {
  const [primarySection, setPrimarySection] = useState<PrimarySection>('trading-bot');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialSection, setSettingsInitialSection] = useState<'trading' | 'arbitrage' | 'live' | 'backup'>('trading');
  const [emergencyModalOpen, setEmergencyModalOpen] = useState(false);
  const [emergencyBusy, setEmergencyBusy] = useState(false);

  // Three-engine platform state: Vibe-Trading, Arbitrage, Grok Bot + optional LIVE control plane
  const [vibeState, setVibeState] = useState<VibePaperState | null>(null);
  const [vibeStatus, setVibeStatus] = useState<VibeRepoStatus | null>(null);
  const [grokState, setGrokState] = useState<GrokPaperState | null>(null);
  const [liveStatus, setLiveStatus] = useState<LiveAllStatus | null>(null);
  // Retain activeTab setter compatibility for internal callbacks
  const [, setActiveTab] = useState<TabId>('vibe-trading');

  useEffect(() => {
    let active = true;
    const syncPlatform = async () => {
      try {
        const [vs, vr, gs, ls] = await Promise.all([
          fetchVibePaperState().catch(() => null),
          fetchVibeStatus(false).catch(() => null),
          fetchGrokPaperState().catch(() => null),
          fetchLiveStatus().catch(() => null),
        ]);
        if (!active) return;
        if (vs) setVibeState(vs);
        if (vr) setVibeStatus(vr);
        if (gs) setGrokState(gs);
        if (ls) setLiveStatus(ls);
      } catch {
        // Keep UI responsive during transient network hiccups
      }
    };
    void syncPlatform();
    const timer = window.setInterval(() => {
      void Promise.all([
        fetchVibePaperState().catch(() => null),
        fetchGrokPaperState().catch(() => null),
        fetchLiveStatus().catch(() => null),
      ]).then(([vs, gs, ls]) => {
        if (!active) return;
        if (vs) setVibeState(vs);
        if (gs) setGrokState(gs);
        if (ls) setLiveStatus(ls);
      });
    }, 10_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  // Load persisted paper-trading history once (RPC settings are never persisted)
  const initialPaperRef = useRef<PersistedPaperState | null>(null);
  if (initialPaperRef.current === null) {
    initialPaperRef.current = loadPaperState() ?? {
      paperTrades: [],
      opportunityHistory: [],
      simulatedOpportunityKeys: [],
      paperConfig: DEFAULT_PAPER_CONFIG,
      opportunityCount: 0,
      validScanCount: 0,
      rpcErrorCount: 0,
      quoteFailureCount: 0,
      paperStartedAt: Date.now(),
    };
  }
  const initialPaper = initialPaperRef.current;

  // All RPC/scanner settings live strictly in memory (cleared on reload)
  const [settings, setSettings] = useState<ArbSettings>(DEFAULT_SETTINGS);
  const [paperConfig, setPaperConfig] = useState<PaperConfig>(initialPaper.paperConfig);
  const [thresholds, setThresholds] = useState<LiveGateThresholds>(DEFAULT_THRESHOLDS);
  const [hardLimits, setHardLimits] = useState<LiveHardLimits>(DEFAULT_HARD_LIMITS);
  const [riskChecks, setRiskChecks] = useState<Record<string, boolean>>({});

  // Scanner state
  const [isRunning, setIsRunning] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('polling');
  const [wsNote, setWsNote] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastBlock, setLastBlock] = useState<number | null>(null);
  const [lastGasGwei, setLastGasGwei] = useState<number | null>(null);
  const [lastTrigger, setLastTrigger] = useState<string | null>(null);
  const [lastSuccessAt, setLastSuccessAt] = useState<number | null>(null);
  const [poolMap, setPoolMap] = useState<Map<number, string | null>>(new Map());
  const [poolSnapshots, setPoolSnapshots] = useState<PoolSnapshot[]>([]);
  const [discoveredPools, setDiscoveredPools] = useState<VerifiedDexPool[]>([]);
  const [blockConsistency, setBlockConsistency] = useState<BlockConsistencyInfo | null>(null);
  const [balancerFeePct, setBalancerFeePct] = useState<number | null>(null);
  const [refEthPriceUsdc, setRefEthPriceUsdc] = useState<number | null>(null);
  const [optimalSizeWeth, setOptimalSizeWeth] = useState<number | null>(null);
  const [scans, setScans] = useState<ScanSample[]>([]);
  const [failedScanCount, setFailedScanCount] = useState(initialPaper.rpcErrorCount);
  const [verifiedChainId, setVerifiedChainId] = useState<number | null>(null);
  const [hasServerRpc, setHasServerRpc] = useState(false);
  const [isTestingRpc, setIsTestingRpc] = useState(false);
  const [rpcTestResult, setRpcTestResult] = useState<RpcTestResult | null>(null);
  const [latestRows, setLatestRows] = useState<QuoteRow[]>([]);
  const [killSwitchTriggered, setKillSwitchTriggered] = useState(false);

  // Paper trading & validation state
  const [paperStartedAt, setPaperStartedAt] = useState<number>(initialPaper.paperStartedAt);
  const [paperTrades, setPaperTrades] = useState<PaperTrade[]>(initialPaper.paperTrades);
  const [opportunityHistory, setOpportunityHistory] = useState<OpportunityHistoryEntry[]>(
    initialPaper.opportunityHistory
  );
  const [opportunityCount, setOpportunityCount] = useState<number>(initialPaper.opportunityCount);
  const [validScanCount, setValidScanCount] = useState<number>(initialPaper.validScanCount);
  const [quoteFailureCount, setQuoteFailureCount] = useState<number>(initialPaper.quoteFailureCount);
  const [pendingRequotes, setPendingRequotes] = useState(0);
  const [survivalTrackers, setSurvivalTrackers] = useState<SurvivalTracker[]>([]);
  const [simulatedRowIds, setSimulatedRowIds] = useState<Set<string>>(() => new Set());
  const [simulatedOpportunityKeys, setSimulatedOpportunityKeys] = useState<string[]>(
    initialPaper.simulatedOpportunityKeys
  );
  const [shadowConfig, setShadowConfig] = useState<ShadowConfig>({
    autoEnabled: false,
    simulateTopWhenNoneProfitable: true,
    minIntervalMs: 30_000,
    maxSimulationsPerHour: 60,
    maxLoanWeth: 5,
    slippageTolerancePct: 0.05,
    gasSafetyMarginPct: 20,
    routeCooldownMs: 60_000,
    maxConcurrentSimulations: 1,
    maxRpcRequestsPerMinute: 40,
    maxRetries: 2,
  });
  const [shadowMeta, setShadowMeta] = useState<ShadowRuntimeMeta>({
    autoRunning: false,
    schedulerState: 'stopped',
    schedulerCycles: 0,
    lastSchedulerTickAt: null,
    activeSimulations: 0,
    rpcRequestsLastMinute: 0,
    simulationsLastHour: 0,
    suppressedDuplicates: 0,
    suppressedCooldowns: 0,
    suppressedRateLimits: 0,
    lastAutoSimAt: null,
    lastAutoSkipReason: null,
    lastMeasuredGasByRoute: {},
  });
  const shadowMetaRef = useRef(shadowMeta);
  shadowMetaRef.current = shadowMeta;
  const [shadowSimulations, setShadowSimulations] = useState<ShadowSimulationResult[]>([]);
  const [shadowError, setShadowError] = useState<string | null>(null);
  const [botHydrated, setBotHydrated] = useState(false);
  const [serverScannerState, setServerScannerState] = useState<ScannerConnectionState>('disconnected');
  const [botMeta, setBotMeta] = useState<LocalBotMeta>({
    connected: false,
    botRunning: false,
    intervalMs: 5000,
    rpcMode: 'public-default',
    activeRpcSource: 'public-default',
    storageFile: 'data/arb-lab-state.json',
    savedAt: null,
    uptimeSec: 0,
    isScanning: false,
  });
  const botMetaRef = useRef(botMeta);
  botMetaRef.current = botMeta;

  // Refs for async callbacks without stale closures
  const settingsRef = useRef(settings);
  const paperConfigRef = useRef(paperConfig);
  const poolMapRef = useRef(poolMap);
  const discoveredPoolsRef = useRef<VerifiedDexPool[]>(discoveredPools);
  const lastDiscoveryAtRef = useRef(0);
  const httpProviderRef = useRef<ethers.JsonRpcProvider | null>(null);
  const httpChainVerifiedRef = useRef(false);
  const activeWsProviderRef = useRef<ethers.WebSocketProvider | null>(null);
  const rpcGenerationRef = useRef(0);
  const isScanningRef = useRef(false);
  const scanCounterRef = useRef(0);
  const scanFailStreakRef = useRef(0);
  const nextRetryAtRef = useRef(0);
  const inFlightRoutesRef = useRef<Set<string>>(new Set());
  const timersRef = useRef<number[]>([]);
  const killSwitchRef = useRef(killSwitchTriggered);
  const runningBalanceRef = useRef(
    initialPaper.paperTrades.length > 0
      ? initialPaper.paperTrades[0].runningBalanceWeth
      : initialPaper.paperConfig.startingBalanceWeth
  );
  const consecutiveFailuresRef = useRef(
    (() => {
      let c = 0;
      for (const t of initialPaper.paperTrades) {
        if (t.status === 'FAILED') c += 1;
        else break;
      }
      return c;
    })()
  );
  const dailyLossRef = useRef(
    (() => {
      const todayIso = new Date().toISOString().slice(0, 10);
      return initialPaper.paperTrades
        .filter((t) => new Date(t.timestamp).toISOString().slice(0, 10) === todayIso)
        .reduce((sum, t) => sum + (t.realisedNetWeth < 0 ? Math.abs(t.realisedNetWeth) : 0), 0);
    })()
  );
  const dailyLossDateRef = useRef(new Date().toISOString().slice(0, 10));
  const refEthPriceUsdcRef = useRef<number | null>(null);
  const simulatedRowIdsRef = useRef<Set<string>>(new Set());
  const simulatedOpportunityKeysRef = useRef<Set<string>>(
    new Set(initialPaper.simulatedOpportunityKeys)
  );

  settingsRef.current = settings;
  paperConfigRef.current = paperConfig;
  poolMapRef.current = poolMap;
  discoveredPoolsRef.current = discoveredPools;
  killSwitchRef.current = killSwitchTriggered;
  refEthPriceUsdcRef.current = refEthPriceUsdc;

  // Check whether server-side ARBITRUM_RPC_URL secret is available (never exposes key)
  useEffect(() => {
    fetch('/api/rpc/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { hasServerRpc?: boolean } | null) => {
        if (data && typeof data.hasServerRpc === 'boolean') {
          setHasServerRpc(data.hasServerRpc);
        }
      })
      .catch(() => {
        // Ignore if status endpoint is unreachable
      });
  }, []);

  // Apply authoritative local-disk bot state snapshot from /api/bot/*
  const applyBotState = useCallback((data: Record<string, unknown>) => {
    setBotMeta({
      connected: true,
      botRunning: Boolean(data.botRunning),
      intervalMs: typeof data.intervalMs === 'number' ? data.intervalMs : 5000,
      rpcMode:
        data.rpcMode === 'server-secret' || data.rpcMode === 'public-default'
          ? data.rpcMode
          : 'public-default',
      activeRpcSource:
        data.activeRpcSource === 'server-secret' || data.activeRpcSource === 'public-default'
          ? data.activeRpcSource
          : 'public-default',
      storageFile:
        typeof data.storageFile === 'string' ? data.storageFile : 'data/arb-lab-state.json',
      savedAt: typeof data.savedAt === 'number' ? data.savedAt : null,
      uptimeSec: typeof data.uptimeSec === 'number' ? data.uptimeSec : 0,
      isScanning: Boolean(data.isScanning),
    });

    if (typeof data.validScanCount === 'number') setValidScanCount(data.validScanCount);
    if (typeof data.opportunityCount === 'number') setOpportunityCount(data.opportunityCount);
    if (typeof data.rpcErrorCount === 'number') setFailedScanCount(data.rpcErrorCount);
    if (typeof data.quoteFailureCount === 'number') setQuoteFailureCount(data.quoteFailureCount);
    if (typeof data.pendingRequotes === 'number') setPendingRequotes(data.pendingRequotes);
    if (typeof data.paperStartedAt === 'number') setPaperStartedAt(data.paperStartedAt);
    if (typeof data.lastSuccessAt === 'number') setLastSuccessAt(data.lastSuccessAt);
    if (typeof data.lastBlock === 'number') setLastBlock(data.lastBlock);
    if (typeof data.lastGasGwei === 'number' || data.lastGasGwei === null) {
      setLastGasGwei((data.lastGasGwei as number | null) ?? null);
    }
    if (typeof data.lastTrigger === 'string' || data.lastTrigger === null) {
      setLastTrigger((data.lastTrigger as string | null) ?? null);
    }
    if (typeof data.lastError === 'string' || data.lastError === null) {
      setLastError((data.lastError as string | null) ?? null);
    }
    if (typeof data.refEthPriceUsdc === 'number' || data.refEthPriceUsdc === null) {
      setRefEthPriceUsdc((data.refEthPriceUsdc as number | null) ?? null);
    }
    if (typeof data.balancerFeePct === 'number' || data.balancerFeePct === null) {
      setBalancerFeePct((data.balancerFeePct as number | null) ?? null);
    }
    if (typeof data.optimalSizeWeth === 'number' || data.optimalSizeWeth === null) {
      setOptimalSizeWeth((data.optimalSizeWeth as number | null) ?? null);
    }
    if (Array.isArray(data.poolSnapshots)) setPoolSnapshots(data.poolSnapshots as PoolSnapshot[]);
    if (Array.isArray(data.discoveredPools)) {
      const dp = data.discoveredPools as VerifiedDexPool[];
      discoveredPoolsRef.current = dp;
      setDiscoveredPools(dp);
    }
    if (data.blockConsistency && typeof data.blockConsistency === 'object') {
      setBlockConsistency(data.blockConsistency as BlockConsistencyInfo);
    }
    if (Array.isArray(data.latestRows)) setLatestRows(data.latestRows as QuoteRow[]);
    if (Array.isArray(data.scans)) setScans(data.scans as ScanSample[]);
    if (Array.isArray(data.survivalTrackers)) {
      setSurvivalTrackers(data.survivalTrackers as SurvivalTracker[]);
    }
    if (Array.isArray(data.paperTrades)) {
      const trades = data.paperTrades as PaperTrade[];
      setPaperTrades(trades);
      if (trades.length > 0) {
        runningBalanceRef.current = trades[0].runningBalanceWeth;
      }
    }
    if (Array.isArray(data.opportunityHistory)) {
      setOpportunityHistory(data.opportunityHistory as OpportunityHistoryEntry[]);
    }
    if (Array.isArray(data.simulatedRowIds)) {
      const s = new Set(data.simulatedRowIds.filter((x): x is string => typeof x === 'string'));
      simulatedRowIdsRef.current = s;
      setSimulatedRowIds(s);
    }
    if (Array.isArray(data.simulatedOpportunityKeys)) {
      const arr = data.simulatedOpportunityKeys
        .filter((x): x is string => typeof x === 'string')
        .slice(-MAX_SIM_OPP_KEYS);
      simulatedOpportunityKeysRef.current = new Set(arr);
      setSimulatedOpportunityKeys(arr);
    }
    if (data.paperConfig && typeof data.paperConfig === 'object') {
      setPaperConfig((prev) => ({ ...prev, ...(data.paperConfig as Partial<PaperConfig>) }));
    }
    if (data.shadowConfig && typeof data.shadowConfig === 'object') {
      setShadowConfig((prev) => ({ ...prev, ...(data.shadowConfig as Partial<ShadowConfig>) }));
    }
    if (data.shadowMeta && typeof data.shadowMeta === 'object') {
      setShadowMeta((prev) => ({ ...prev, ...(data.shadowMeta as Partial<ShadowRuntimeMeta>) }));
    }
    if (Array.isArray(data.shadowSimulations)) {
      setShadowSimulations(data.shadowSimulations as ShadowSimulationResult[]);
    }
    if (
      data.scannerState === 'connected' ||
      data.scannerState === 'reconnecting' ||
      data.scannerState === 'disconnected'
    ) {
      setServerScannerState(data.scannerState);
    }
    if (Boolean(data.botRunning)) {
      setVerifiedChainId(42161);
      setConnectionMode((prev) => (prev === 'ws' ? 'ws' : 'polling'));
    }
  }, []);

  // Hydrate from local disk state immediately and sync every 3s while open
  useEffect(() => {
    let active = true;
    const hydrationTimeout = window.setTimeout(() => {
      if (active) setBotHydrated(true);
    }, 2500);

    const syncState = async () => {
      try {
        const res = await fetch('/api/bot/state');
        if (!res.ok || !active) return;
        const data = (await res.json()) as Record<string, unknown>;
        if (!active) return;
        // Always sync when the 24/7 bot is running OR on initial empty hydration
        if (!botMetaRef.current.connected || Boolean(data.botRunning) || Boolean(data.validScanCount)) {
          applyBotState(data);
        } else {
          setBotMeta((prev) => ({
            ...prev,
            connected: true,
            uptimeSec: typeof data.uptimeSec === 'number' ? data.uptimeSec : prev.uptimeSec,
            savedAt: typeof data.savedAt === 'number' ? data.savedAt : prev.savedAt,
          }));
        }
      } catch {
        // Leave local UI functional if server state route is temporarily unreachable
      } finally {
        if (active) {
          window.clearTimeout(hydrationTimeout);
          setBotHydrated(true);
        }
      }
    };
    void syncState();
    const timer = window.setInterval(() => {
      void syncState();
    }, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [applyBotState]);

  // Keep running balance synced if user edits startingBalance with 0 trades
  useEffect(() => {
    if (paperTrades.length === 0) {
      runningBalanceRef.current = paperConfig.startingBalanceWeth;
    }
  }, [paperConfig.startingBalanceWeth, paperTrades.length]);

  // Persist paper-trading & validation history locally (never stores RPC URLs or API keys)
  useEffect(() => {
    savePaperState({
      paperTrades,
      opportunityHistory,
      simulatedOpportunityKeys,
      paperConfig,
      opportunityCount,
      validScanCount,
      rpcErrorCount: failedScanCount,
      quoteFailureCount,
      paperStartedAt,
    });
  }, [
    paperTrades,
    opportunityHistory,
    simulatedOpportunityKeys,
    paperConfig,
    opportunityCount,
    validScanCount,
    failedScanCount,
    quoteFailureCount,
    paperStartedAt,
  ]);

  // Rebuild HTTP provider whenever RPC URL or proxy mode changes
  const getHttpProvider = useCallback(() => {
    const s = settingsRef.current;
    if (!httpProviderRef.current) {
      httpProviderRef.current = createReadProvider(s.rpcUrl, s.useServerProxy);
      httpChainVerifiedRef.current = false;
    }
    return httpProviderRef.current;
  }, []);

  useEffect(() => {
    rpcGenerationRef.current += 1;
    if (httpProviderRef.current) {
      httpProviderRef.current.destroy();
      httpProviderRef.current = null;
    }
    httpChainVerifiedRef.current = false;
    scanFailStreakRef.current = 0;
    nextRetryAtRef.current = 0;
    setVerifiedChainId(null);
    setLastError(null);
    setPoolMap(new Map());
    poolMapRef.current = new Map();
    setPoolSnapshots([]);
    setDiscoveredPools([]);
    discoveredPoolsRef.current = [];
    lastDiscoveryAtRef.current = 0;
    setBlockConsistency(null);
    setBalancerFeePct(null);
    setOptimalSizeWeth(null);
    setLatestRows([]);
    setRpcTestResult(null);
  }, [settings.rpcUrl, settings.wsUrl, settings.useServerProxy, settings.feeTiersText]);

  // Clean up any scheduled delayed re-quote timers on unmount
  useEffect(() => {
    return () => {
      for (const timer of timersRef.current) {
        window.clearTimeout(timer);
      }
      timersRef.current = [];
    };
  }, []);

  const schedulePaperExecution = useCallback(
    (opp: QuoteRow, oppKey: string) => {
      if (killSwitchRef.current || paperConfigRef.current.paused) return;
      if (!paperConfigRef.current.autoPaperEnabled) return;
      if (simulatedOpportunityKeysRef.current.has(oppKey)) return;

      const key = routeKey(opp.sizeWeth, opp.tierA, opp.tierB);
      if (inFlightRoutesRef.current.has(key)) return;

      inFlightRoutesRef.current.add(key);
      setPendingRequotes(inFlightRoutesRef.current.size);

      const run = async () => {
        try {
          if (
            killSwitchRef.current ||
            paperConfigRef.current.paused ||
            !paperConfigRef.current.autoPaperEnabled
          ) {
            return;
          }

          // Immediately recheck quotes before recording any auto-paper simulation
          const provider = getHttpProvider();
          const currentSettings = settingsRef.current;
          const sellPool = opp.sellPoolAddress
            ? discoveredPoolsRef.current.find(
                (p) => p.poolAddress.toLowerCase() === opp.sellPoolAddress!.toLowerCase()
              )
            : undefined;
          const buyPool = opp.buyPoolAddress
            ? discoveredPoolsRef.current.find(
                (p) => p.poolAddress.toLowerCase() === opp.buyPoolAddress!.toLowerCase()
              )
            : undefined;
          const requote =
            sellPool && buyPool
              ? await requoteMultiDexRoute({
                  provider,
                  settings: currentSettings,
                  sizeWeth: opp.sizeWeth,
                  sellPool,
                  buyPool,
                  lastMeasuredGasByRoute: shadowMetaRef.current.lastMeasuredGasByRoute,
                })
              : await requoteSingleRoute({
                  provider,
                  settings: currentSettings,
                  sizeWeth: opp.sizeWeth,
                  tierA: opp.tierA,
                  tierB: opp.tierB,
                });

          if (
            requote.blockNumber <= 0 ||
            requote.error ||
            requote.netWeth === null ||
            requote.gasCostWeth === null ||
            !Number.isFinite(requote.gasCostWeth)
          ) {
            setQuoteFailureCount((c) => c + 1);
            if (requote.error) {
              setLastError(`Auto paper re-quote skipped (no trade recorded): ${requote.error}`);
            }
            return;
          }

          const refPrice = opp.refEthPriceUsdc ?? refEthPriceUsdcRef.current;
          const requoteNetUsdc = refPrice !== null ? requote.netWeth * refPrice : null;
          const minUsdc = Math.max(0, paperConfigRef.current.minAutoNetProfitUsdc);

          if (
            requoteNetUsdc === null ||
            !Number.isFinite(requoteNetUsdc) ||
            requoteNetUsdc < minUsdc
          ) {
            return;
          }

          const execOppKey = makeOpportunityKey(
            requote.blockNumber,
            opp.sizeWeth,
            opp.tierA,
            opp.tierB
          );
          if (
            simulatedOpportunityKeysRef.current.has(oppKey) ||
            simulatedOpportunityKeysRef.current.has(execOppKey)
          ) {
            return;
          }

          const today = new Date().toISOString().slice(0, 10);
          if (dailyLossDateRef.current !== today) {
            dailyLossDateRef.current = today;
            dailyLossRef.current = 0;
          }

          const threshold =
            currentSettings.minNetProfitWeth + currentSettings.uncertaintyBufferWeth;
          const isSuccess = requote.netWeth > threshold && requoteNetUsdc >= minUsdc;
          const gasCharged = requote.gasCostWeth;
          const realisedNet = isSuccess ? requote.netWeth : -gasCharged;

          runningBalanceRef.current += realisedNet;

          if (isSuccess) {
            consecutiveFailuresRef.current = 0;
          } else {
            consecutiveFailuresRef.current += 1;
            dailyLossRef.current += Math.abs(Math.min(0, realisedNet));
          }

          simulatedOpportunityKeysRef.current.add(oppKey);
          simulatedOpportunityKeysRef.current.add(execOppKey);
          setSimulatedOpportunityKeys(
            Array.from(simulatedOpportunityKeysRef.current).slice(-MAX_SIM_OPP_KEYS)
          );

          const trade: PaperTrade = {
            id: `${Date.now()}-${key}`,
            timestamp: Date.now(),
            blockDetected: opp.blockNumber,
            blockExecuted: requote.blockNumber || null,
            quoteTimestamp: opp.timestamp,
            opportunityKey: oppKey,
            sizeWeth: opp.sizeWeth,
            tierA: opp.tierA,
            tierB: opp.tierB,
            directionLabel: opp.directionLabel,
            source: 'auto-requote',
            estimatedNetWeth: opp.netWeth ?? 0,
            estimatedNetUsdc: opp.netUsdc,
            totalEstimatedCostsUsdc: opp.totalEstimatedCostsUsdc,
            realisedNetWeth: realisedNet,
            realisedNetUsdc: refPrice !== null ? realisedNet * refPrice : null,
            gasChargedWeth: gasCharged,
            requoteLatencyMs: requote.requoteLatencyMs,
            runningBalanceWeth: runningBalanceRef.current,
            status: isSuccess ? 'SUCCESS' : 'FAILED',
            note: isSuccess
              ? `Auto paper trade confirmed via immediate QuoterV2 re-quote (min $${minUsdc.toFixed(2)})`
              : `Auto paper trade fell below WETH threshold on re-quote · gas charged`,
          };

          setPaperTrades((prev) => [trade, ...prev]);

          // Enforce automated paper risk controls
          const cfg = paperConfigRef.current;
          if (dailyLossRef.current >= cfg.maxLossPerDayWeth) {
            setPaperConfig((prev) => ({
              ...prev,
              paused: true,
              pauseReason: `Auto-paused: simulated daily loss (${dailyLossRef.current.toFixed(6)} WETH) reached limit of ${cfg.maxLossPerDayWeth} WETH.`,
            }));
          } else if (consecutiveFailuresRef.current >= cfg.maxConsecutiveFailures) {
            setPaperConfig((prev) => ({
              ...prev,
              paused: true,
              pauseReason: `Auto-paused: reached ${consecutiveFailuresRef.current} consecutive simulated failures.`,
            }));
          }
        } catch (err) {
          // Failed RPC requests must NOT create simulated trades or charge fabricated gas.
          const message = classifyRpcError(err);
          setFailedScanCount((c) => c + 1);
          setLastError(`Auto paper re-quote skipped due to RPC failure (no trade recorded): ${message}`);
        } finally {
          inFlightRoutesRef.current.delete(key);
          setPendingRequotes(inFlightRoutesRef.current.size);
        }
      };

      void run();
    },
    [getHttpProvider]
  );

  // Manual "Simulate Trade" button — strictly once per quote row snapshot, never on stale/error rows
  const handleSimulateTrade = useCallback((row: QuoteRow) => {
    if (killSwitchRef.current) return;
    if (simulatedRowIdsRef.current.has(row.id)) return;
    const ageMs = Date.now() - row.timestamp;
    const isStale = ageMs > STALE_QUOTE_THRESHOLD_MS || row.quoteAgeMs > STALE_QUOTE_THRESHOLD_MS;
    if (
      isStale ||
      row.netWeth === null ||
      row.blockNumber <= 0 ||
      row.status === 'INSUFFICIENT DATA' ||
      row.status === 'RPC ERROR'
    ) {
      return;
    }

    simulatedRowIdsRef.current.add(row.id);
    setSimulatedRowIds((prev) => {
      const next = new Set(prev);
      next.add(row.id);
      return next;
    });

    const today = new Date().toISOString().slice(0, 10);
    if (dailyLossDateRef.current !== today) {
      dailyLossDateRef.current = today;
      dailyLossRef.current = 0;
    }

    const isSuccess = row.status === 'PROFITABLE (ESTIMATED)';
    const realisedNet = row.netWeth;
    const refPrice = row.refEthPriceUsdc ?? refEthPriceUsdcRef.current;
    const gasCharged = row.gasCostWeth ?? 0;

    runningBalanceRef.current += realisedNet;

    if (isSuccess) {
      consecutiveFailuresRef.current = 0;
    } else {
      consecutiveFailuresRef.current += 1;
      dailyLossRef.current += Math.abs(Math.min(0, realisedNet));
    }

    const oppKey = makeOpportunityKey(row.blockNumber, row.sizeWeth, row.tierA, row.tierB);
    simulatedOpportunityKeysRef.current.add(oppKey);
    setSimulatedOpportunityKeys(
      Array.from(simulatedOpportunityKeysRef.current).slice(-MAX_SIM_OPP_KEYS)
    );

    const trade: PaperTrade = {
      id: `${Date.now()}-sim-${routeKey(row.sizeWeth, row.tierA, row.tierB)}`,
      timestamp: Date.now(),
      blockDetected: row.blockNumber,
      blockExecuted: row.blockNumber,
      quoteTimestamp: row.timestamp,
      opportunityKey: oppKey,
      sizeWeth: row.sizeWeth,
      tierA: row.tierA,
      tierB: row.tierB,
      directionLabel: row.directionLabel,
      source: 'manual-simulate',
      estimatedNetWeth: row.netWeth,
      estimatedNetUsdc: row.netUsdc,
      totalEstimatedCostsUsdc: row.totalEstimatedCostsUsdc,
      realisedNetWeth: realisedNet,
      realisedNetUsdc: row.netUsdc ?? (refPrice !== null ? realisedNet * refPrice : null),
      gasChargedWeth: gasCharged,
      requoteLatencyMs: row.scanLatencyMs,
      runningBalanceWeth: runningBalanceRef.current,
      status: isSuccess ? 'SUCCESS' : 'FAILED',
      note: isSuccess
        ? `Manual snapshot simulation (${row.status})`
        : `Manual snapshot simulation: not profitable (${row.status})`,
    };

    setPaperTrades((prev) => [trade, ...prev]);

    // Persist manual simulation straight to local disk when row exists in server bot state
    if (botMetaRef.current.connected) {
      void fetch('/api/bot/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rowId: row.id }),
      })
        .then(async (res) => {
          if (res.ok) {
            const payload = (await res.json()) as { state?: Record<string, unknown> };
            if (payload.state) applyBotState(payload.state);
          }
        })
        .catch(() => {
          // Local browser state already updated
        });
    }
  }, [applyBotState]);

  const executeScan = useCallback(
    async (trigger: string, providerOverride?: ethers.Provider, force = false) => {
      if (isScanningRef.current || killSwitchRef.current) return;
      if (!force && Date.now() < nextRetryAtRef.current) return;

      const gen = rpcGenerationRef.current;
      isScanningRef.current = true;
      setIsScanning(true);

      try {
        const useWs = !providerOverride && activeWsProviderRef.current;
        const provider = providerOverride ?? (useWs ? activeWsProviderRef.current! : getHttpProvider());

        // Explicitly send eth_chainId and enforce Arbitrum One (42161) before scanning over HTTP
        if (provider === httpProviderRef.current && !httpChainVerifiedRef.current) {
          const cid = await verifyChainId(provider);
          if (gen !== rpcGenerationRef.current) return;
          httpChainVerifiedRef.current = true;
          setVerifiedChainId(cid);
        }

        const currentSettings = settingsRef.current;
        let activeDiscovered = discoveredPoolsRef.current;
        if (activeDiscovered.length === 0 || Date.now() - lastDiscoveryAtRef.current > 60_000) {
          const discovery = await discoverDexPools(provider);
          if (gen !== rpcGenerationRef.current) return;
          activeDiscovered = discovery.pools;
          discoveredPoolsRef.current = discovery.pools;
          lastDiscoveryAtRef.current = discovery.checkedAt;
          setDiscoveredPools(discovery.pools);
          setBlockConsistency(discovery.blockConsistency);
        }

        const sample = await runMultiDexArbScan({
          provider,
          settings: currentSettings,
          discoveredPools: activeDiscovered,
          trigger,
          lastMeasuredGasByRoute: shadowMetaRef.current.lastMeasuredGasByRoute,
        });

        // Ignore stale responses if RPC settings changed while request was in flight
        if (gen !== rpcGenerationRef.current) return;

        scanFailStreakRef.current = 0;
        nextRetryAtRef.current = 0;
        scanCounterRef.current += 1;
        const currentScanNo = scanCounterRef.current;

        const summary = evaluateScanProfitability(sample.rows, {
          hasRpcError: false,
          lastSuccessAt: sample.timestamp,
          nowMs: sample.timestamp,
        });
        const enrichedSample: ScanSample = {
          ...sample,
          worstNetUsdc: summary.worstNetUsdc,
          avgNetUsdc: summary.avgNetUsdc,
          profitableCount: summary.profitableCount,
          unprofitableCount: summary.unprofitableCount,
          insufficientCount: summary.insufficientCount,
        };

        setLastError(null);
        setLastBlock(enrichedSample.blockNumber || null);
        setLastGasGwei(enrichedSample.gasPriceGwei);
        setLastTrigger(trigger);
        setLastSuccessAt(enrichedSample.timestamp);
        setPoolSnapshots(enrichedSample.poolSnapshots);
        if (enrichedSample.discoveredPools && enrichedSample.discoveredPools.length > 0) {
          discoveredPoolsRef.current = enrichedSample.discoveredPools;
          setDiscoveredPools(enrichedSample.discoveredPools);
        }
        if (enrichedSample.blockConsistency) {
          setBlockConsistency(enrichedSample.blockConsistency);
        }
        setBalancerFeePct(enrichedSample.balancerFeePct);
        setRefEthPriceUsdc(enrichedSample.refEthPriceUsdc);
        setOptimalSizeWeth(enrichedSample.optimalSizeWeth);
        setLatestRows(enrichedSample.rows);
        setScans((prev) => [enrichedSample, ...prev].slice(0, MAX_SCAN_HISTORY));
        setValidScanCount((c) => c + 1);

        setOpportunityHistory((prev) => {
          const existingKeys = new Set(prev.map((e) => e.opportunityKey));
          const additions = extractOpportunityHistoryEntries(enrichedSample, existingKeys);
          if (additions.length === 0) return prev;
          return [...additions, ...prev].slice(0, MAX_OPP_HISTORY);
        });

        // Count quote failures (reverted quotes, RPC errors, missing cost data) separately from valid opportunities
        const failedQuotesInScan = enrichedSample.rows.filter(
          (r) =>
            r.status === 'RPC ERROR' ||
            r.status === 'INSUFFICIENT DATA' ||
            r.netWeth === null
        ).length;
        if (failedQuotesInScan > 0) {
          setQuoteFailureCount((c) => c + failedQuotesInScan);
        }

        // Strict freshness + known-cost gate: stale quotes are never counted or dispatched as profitable
        const nowCheck = Date.now();
        const isFreshOpportunity = (r: QuoteRow) =>
          r.status === 'PROFITABLE (ESTIMATED)' &&
          r.netWeth !== null &&
          r.gasCostWeth !== null &&
          r.flashLoanFeeWeth !== null &&
          r.blockNumber > 0 &&
          r.quoteAgeMs <= STALE_QUOTE_THRESHOLD_MS &&
          nowCheck - r.timestamp <= STALE_QUOTE_THRESHOLD_MS;

        // Update survival trackers (+1, +2, +3 refreshes) and add new ones for fresh opportunities
        const oppRoutesNow = new Set(
          enrichedSample.rows
            .filter(isFreshOpportunity)
            .map((r) => routeKey(r.sizeWeth, r.tierA, r.tierB))
        );

        const newOpps = enrichedSample.rows.filter(isFreshOpportunity);
        if (newOpps.length > 0) {
          setOpportunityCount((c) => c + newOpps.length);
        }

        setSurvivalTrackers((prev) => {
          const updated = prev.map((tracker) => {
            const diff = currentScanNo - tracker.detectedAtScan;
            if (diff === 1 && tracker.after1 === null) {
              return { ...tracker, after1: oppRoutesNow.has(tracker.routeKey) };
            }
            if (diff === 2 && tracker.after2 === null) {
              return { ...tracker, after2: oppRoutesNow.has(tracker.routeKey) };
            }
            if (diff === 3 && tracker.after3 === null) {
              return { ...tracker, after3: oppRoutesNow.has(tracker.routeKey) };
            }
            return tracker;
          });

          const additions: SurvivalTracker[] = newOpps.map((opp) => ({
            id: `${currentScanNo}-${opp.id}`,
            routeKey: routeKey(opp.sizeWeth, opp.tierA, opp.tierB),
            sizeWeth: opp.sizeWeth,
            tierA: opp.tierA,
            tierB: opp.tierB,
            detectedAtScan: currentScanNo,
            after1: null,
            after2: null,
            after3: null,
          }));

          return [...additions, ...updated].slice(0, 300);
        });

        // Dispatch immediate quote-verified auto paper simulation when enabled and meeting all safety gates
        const seenBatch = new Set(simulatedOpportunityKeysRef.current);
        for (const opp of newOpps) {
          const gate = shouldAutoSimulateRow(opp, paperConfigRef.current, seenBatch, nowCheck);
          if (gate.allow) {
            seenBatch.add(gate.key);
            schedulePaperExecution(opp, gate.key);
          }
        }
      } catch (err) {
        if (gen !== rpcGenerationRef.current) return;
        scanFailStreakRef.current += 1;
        const backoffMs = Math.min(30_000, 1_500 * Math.pow(2, Math.min(4, scanFailStreakRef.current - 1)));
        nextRetryAtRef.current = Date.now() + backoffMs;
        setFailedScanCount((c) => c + 1);
        setLastError(classifyRpcError(err));
      } finally {
        isScanningRef.current = false;
        setIsScanning(false);
      }
    },
    [getHttpProvider, schedulePaperExecution]
  );

  const handleTestRpc = useCallback(async () => {
    setIsTestingRpc(true);
    try {
      const result = await testRpcConnection(settingsRef.current);
      setRpcTestResult(result);
      if (result.http.ok && result.http.chainId) {
        setVerifiedChainId(result.http.chainId);
        if (result.http.blockNumber) setLastBlock(result.http.blockNumber);
        setLastError(null);
      } else if (result.http.error) {
        setLastError(result.http.error);
      }
    } finally {
      setIsTestingRpc(false);
    }
  }, []);

  // Event-driven WebSocket subscription with eth_chainId verification and 3-second polling fallback
  useEffect(() => {
    if (!isRunning || killSwitchTriggered) {
      activeWsProviderRef.current = null;
      setConnectionMode('idle');
      return;
    }
    if (!botHydrated) {
      return;
    }

    let cancelled = false;
    let pollTimer: number | null = null;
    let debounceTimer: number | null = null;
    let wsProvider: ethers.WebSocketProvider | null = null;

    const triggerDebouncedScan = (reason: string, providerOverride?: ethers.Provider) => {
      if (cancelled || debounceTimer !== null) return;
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        if (!cancelled) {
          void executeScan(reason, providerOverride);
        }
      }, 250);
    };

    const startPolling = (note: string | null) => {
      if (cancelled || pollTimer !== null) return;
      activeWsProviderRef.current = null;
      setConnectionMode('polling');
      setWsNote(note);
      if (!botMetaRef.current.botRunning) {
        void executeScan('Initial poll', undefined, true);
      }
      pollTimer = window.setInterval(() => {
        if (!cancelled && !botMetaRef.current.botRunning) {
          void executeScan('5s poll');
        }
      }, POLL_INTERVAL_MS);
    };

    const rawWs = normalizeRpcUrl(settings.wsUrl);
    if (rawWs && (rawWs.startsWith('wss://') || rawWs.startsWith('ws://'))) {
      setWsNote('Connecting to WebSocket endpoint and verifying chain ID 42161…');
      try {
        const staticNet = ethers.Network.from({ name: 'arbitrum-one', chainId: 42161 });
        wsProvider = new ethers.WebSocketProvider(rawWs, staticNet);

        const fallbackFromWs = async (message: string) => {
          if (cancelled) return;
          activeWsProviderRef.current = null;
          if (wsProvider) {
            try {
              wsProvider.removeAllListeners();
              await wsProvider.destroy();
            } catch {
              // ignore
            }
            wsProvider = null;
          }
          startPolling(message);
        };

        const setupListeners = async () => {
          if (!wsProvider || cancelled) return;
          let timeoutId: number | null = null;
          try {
            const timeoutPromise = new Promise<never>((_resolve, reject) => {
              timeoutId = window.setTimeout(
                () => reject(new Error('WebSocket handshake timed out.')),
                8_000
              );
            });

            // Explicitly verify eth_chainId === 42161 before marking WebSocket live
            const cid = await Promise.race([verifyChainId(wsProvider), timeoutPromise]);
            if (cancelled || !wsProvider) return;
            setVerifiedChainId(cid);

            const feeTiers = parseFeeTierList(settings.feeTiersText);
            const pools = await Promise.race([resolvePools(wsProvider, feeTiers), timeoutPromise]);
            if (cancelled || !wsProvider) return;
            poolMapRef.current = pools;
            setPoolMap(new Map(pools));

            activeWsProviderRef.current = wsProvider;
            setConnectionMode('ws');
            setWsNote(null);

            // Detect unexpected WS disconnects and fall back cleanly to HTTPS polling
            const rawSocket = wsProvider.websocket as { onclose?: (() => void) | null } | undefined;
            if (rawSocket && 'onclose' in rawSocket) {
              rawSocket.onclose = () => {
                if (!cancelled) {
                  void fallbackFromWs(
                    'WebSocket connection closed — falling back to 5-second HTTPS polling.'
                  );
                }
              };
            }

            // Execute scans directly over the verified WebSocket provider
            void executeScan('WS connect', wsProvider, true);

            wsProvider.on('block', (bn: number) => {
              if (wsProvider) {
                triggerDebouncedScan(`Block #${bn}`, wsProvider);
              }
            });

            const poolAddresses = Array.from(pools.values()).filter(
              (addr): addr is string => Boolean(addr)
            );
            if (poolAddresses.length > 0) {
              wsProvider.on(
                {
                  address: poolAddresses,
                  topics: [UNISWAP_V3_POOL_SWAP_TOPIC],
                },
                () => {
                  if (wsProvider) {
                    triggerDebouncedScan('Swap event', wsProvider);
                  }
                }
              );
            }
          } catch (err) {
            const msg = classifyRpcError(err);
            await fallbackFromWs(
              `WebSocket failed (${msg}) — falling back to 5-second HTTPS polling.`
            );
          } finally {
            if (timeoutId !== null) window.clearTimeout(timeoutId);
          }
        };

        void setupListeners();
      } catch {
        startPolling(
          'Invalid WebSocket URL — automatically falling back to 5-second HTTPS polling.'
        );
      }
    } else {
      startPolling(
        rawWs
          ? 'WebSocket URL must start with wss:// or ws:// — falling back to 5-second HTTPS polling.'
          : null
      );
    }

    return () => {
      cancelled = true;
      activeWsProviderRef.current = null;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      if (wsProvider) {
        const rawSocket = wsProvider.websocket as { onclose?: (() => void) | null } | undefined;
        if (rawSocket && 'onclose' in rawSocket) {
          rawSocket.onclose = null;
        }
        wsProvider.removeAllListeners();
        void wsProvider.destroy().catch(() => {
          // ignore
        });
      }
    };
  }, [
    isRunning,
    killSwitchTriggered,
    botHydrated,
    settings.wsUrl,
    settings.rpcUrl,
    settings.useServerProxy,
    settings.feeTiersText,
    executeScan,
  ]);

  // Derived Paper Trading metrics
  const paperStats: PaperStats = useMemo(() => {
    const perf = computePaperPerformance(
      paperTrades,
      paperConfig.startingBalanceWeth,
      refEthPriceUsdc
    );

    const s1 = survivalTrackers.filter((t) => t.after1 !== null);
    const s1Pass = s1.filter((t) => t.after1 === true).length;
    const s2 = survivalTrackers.filter((t) => t.after2 !== null);
    const s2Pass = s2.filter((t) => t.after2 === true).length;
    const s3 = survivalTrackers.filter((t) => t.after3 !== null);
    const s3Pass = s3.filter((t) => t.after3 === true).length;

    const paperDaysElapsed = Math.max(0, (Date.now() - paperStartedAt) / (1000 * 60 * 60 * 24));

    return {
      ...perf,
      validScanCount,
      opportunityCount,
      rpcErrorCount: failedScanCount,
      quoteFailureCount,
      pendingRequotes,
      survival1Pct: s1.length > 0 ? (s1Pass / s1.length) * 100 : null,
      survival1Count: s1Pass,
      survival1Sample: s1.length,
      survival2Pct: s2.length > 0 ? (s2Pass / s2.length) * 100 : null,
      survival2Count: s2Pass,
      survival2Sample: s2.length,
      survival3Pct: s3.length > 0 ? (s3Pass / s3.length) * 100 : null,
      survival3Count: s3Pass,
      survival3Sample: s3.length,
      paperDaysElapsed,
    };
  }, [
    paperTrades,
    paperConfig.startingBalanceWeth,
    survivalTrackers,
    paperStartedAt,
    validScanCount,
    opportunityCount,
    failedScanCount,
    quoteFailureCount,
    pendingRequotes,
    refEthPriceUsdc,
  ]);

  const handleStartPaperValidation = () => {
    if (killSwitchRef.current) return;
    const nextConfig: PaperConfig = {
      ...paperConfig,
      paused: false,
      pauseReason: null,
      validationActive: true,
    };
    setPaperConfig(nextConfig);
    setIsRunning(true);

    // Delegate continuous 24/7 scanning & local disk persistence to the Node.js server bot
    const nonSecretSettings = {
      tradeSizesText: settings.tradeSizesText,
      feeTiersText: settings.feeTiersText,
      gasUnits: settings.gasUnits,
      flashLoanFeePct: settings.flashLoanFeePct,
      slippageBufferPct: settings.slippageBufferPct,
      uncertaintyBufferWeth: settings.uncertaintyBufferWeth,
      minNetProfitWeth: settings.minNetProfitWeth,
    };
    void fetch('/api/bot/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        intervalMs: botMetaRef.current.intervalMs,
        rpcMode: botMetaRef.current.rpcMode,
        settings: nonSecretSettings,
        paperConfig: nextConfig,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Record<string, unknown> | null) => {
        if (data) applyBotState(data);
      })
      .catch(() => {
        void executeScan('Validation start', undefined, true);
      });
  };

  const handleStopPaperValidation = () => {
    for (const t of timersRef.current) window.clearTimeout(t);
    timersRef.current = [];
    inFlightRoutesRef.current.clear();
    setPendingRequotes(0);
    setIsRunning(false);
    setPaperConfig((prev) => ({
      ...prev,
      paused: true,
      pauseReason: 'Stopped manually via Stop Paper Validation.',
      validationActive: false,
    }));
    void fetch('/api/bot/stop', { method: 'POST' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Record<string, unknown> | null) => {
        if (data) applyBotState(data);
      })
      .catch(() => {
        // Local browser pause already applied
      });
  };

  const handleChangeBotConfig = (patch: { intervalMs?: number; rpcMode?: BotRpcMode }) => {
    setBotMeta((prev) => ({ ...prev, ...patch }));
    void fetch('/api/bot/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Record<string, unknown> | null) => {
        if (data) applyBotState(data);
      })
      .catch(() => {
        // Ignore transient sync error
      });
  };

  const handleChangePaperConfig = (next: PaperConfig) => {
    setPaperConfig(next);
    void fetch('/api/bot/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paperConfig: next }),
    }).catch(() => {
      // Saved locally in browser mirror as fallback
    });
  };

  const handleChangeShadowConfig = (patch: Partial<ShadowConfig>) => {
    setShadowConfig((prev) => ({ ...prev, ...patch }));
    setShadowError(null);
    void fetch('/api/bot/shadow/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Record<string, unknown> | null) => {
        if (data) applyBotState(data);
      })
      .catch(() => {
        setShadowError('Could not save shadow settings to local server.');
      });
  };

  const handleSimulateBestShadow = async () => {
    setShadowError(null);
    try {
      const res = await fetch('/api/bot/shadow/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const payload = (await res.json()) as {
        ok?: boolean;
        error?: string;
        state?: Record<string, unknown>;
      };
      if (payload.state) applyBotState(payload.state);
      if (!res.ok || payload.ok === false) {
        setShadowError(payload.error || 'Shadow simulation failed.');
      }
    } catch {
      setShadowError('Could not reach local shadow simulation endpoint.');
    }
  };

  const handleStartAutoShadow = async () => {
    setShadowError(null);
    try {
      const res = await fetch('/api/bot/shadow/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(shadowConfig),
      });
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        applyBotState(data);
      } else {
        setShadowError('Could not start automated shadow execution.');
      }
    } catch {
      setShadowError('Could not reach local shadow start endpoint.');
    }
  };

  const handleStopAutoShadow = async () => {
    setShadowError(null);
    try {
      const res = await fetch('/api/bot/shadow/stop', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        applyBotState(data);
      } else {
        setShadowError('Could not stop automated shadow execution.');
      }
    } catch {
      setShadowError('Could not reach local shadow stop endpoint.');
    }
  };

  const handleRunShadowDeliberateTest = async (
    testType: 'slippage' | 'flashloan' | 'strict-repay' | 'rpc-failure'
  ) => {
    setShadowError(null);
    try {
      const res = await fetch('/api/bot/shadow/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deliberateTest: testType }),
      });
      const payload = (await res.json()) as {
        ok?: boolean;
        error?: string;
        state?: Record<string, unknown>;
      };
      if (payload.state) applyBotState(payload.state);
      if (!res.ok || payload.ok === false) {
        setShadowError(payload.error || 'Deliberate shadow test failed.');
      }
    } catch {
      setShadowError('Could not reach local shadow simulation endpoint.');
    }
  };

  const handleClearShadowHistory = async () => {
    setShadowError(null);
    try {
      const res = await fetch('/api/bot/shadow/clear', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        applyBotState(data);
      }
    } catch {
      setShadowError('Could not clear shadow history.');
    }
  };

  const handleResetPaper = () => {
    for (const t of timersRef.current) window.clearTimeout(t);
    timersRef.current = [];
    inFlightRoutesRef.current.clear();
    setPendingRequotes(0);
    setPaperTrades([]);
    setOpportunityHistory([]);
    setOpportunityCount(0);
    setValidScanCount(0);
    setFailedScanCount(0);
    setQuoteFailureCount(0);
    setSurvivalTrackers([]);
    simulatedRowIdsRef.current.clear();
    setSimulatedRowIds(new Set());
    simulatedOpportunityKeysRef.current.clear();
    setSimulatedOpportunityKeys([]);
    setPaperStartedAt(Date.now());
    runningBalanceRef.current = paperConfig.startingBalanceWeth;
    consecutiveFailuresRef.current = 0;
    dailyLossRef.current = 0;
    setPaperConfig((prev) => ({
      ...prev,
      paused: false,
      pauseReason: null,
      validationActive: false,
    }));
    try {
      window.localStorage.removeItem(PAPER_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    void fetch('/api/bot/reset', { method: 'POST' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Record<string, unknown> | null) => {
        if (data) applyBotState(data);
      })
      .catch(() => {
        // Local reset already applied
      });
  };

  const handleKillSwitch = () => {
    killSwitchRef.current = true;
    setKillSwitchTriggered(true);
    setIsRunning(false);
    setConnectionMode('idle');
    for (const t of timersRef.current) window.clearTimeout(t);
    timersRef.current = [];
    inFlightRoutesRef.current.clear();
    setPendingRequotes(0);
    setPaperConfig((prev) => ({
      ...prev,
      paused: true,
      validationActive: false,
      pauseReason: 'Halted instantly by KILL SWITCH.',
    }));
    void fetch('/api/bot/stop', { method: 'POST' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Record<string, unknown> | null) => {
        if (data) applyBotState(data);
      })
      .catch(() => {
        // Local kill switch already halted client scanner
      });
  };

  const handleResetKillSwitch = () => {
    killSwitchRef.current = false;
    setKillSwitchTriggered(false);
    setPaperConfig((prev) => ({ ...prev, paused: false, pauseReason: null }));
  };

  const handleToggleRisk = (id: string) => {
    setRiskChecks((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const openSettings = (section: 'trading' | 'arbitrage' | 'live' | 'backup' = 'trading') => {
    setSettingsInitialSection(section);
    setSettingsOpen(true);
  };

  const handleGlobalEmergencyStop = async () => {
    setEmergencyBusy(true);
    handleKillSwitch();
    try {
      const res = await triggerGlobalEmergencyStop('Global emergency stop triggered from UI');
      setLiveStatus(res.live);
      setVibeState(res.vibe_trading);
      if (res.grok_bot && typeof res.grok_bot === 'object') {
        setGrokState(res.grok_bot as GrokPaperState);
      }
    } catch {
      // Client-side kill switch already halted local scanning
    } finally {
      setEmergencyBusy(false);
      setEmergencyModalOpen(false);
    }
  };

  const liveAnyArmed = Boolean(liveStatus?.arbitrage.armed || liveStatus?.vibe_trading.armed);
  const botStatus =
    primarySection === 'grok-bot'
      ? (grokState?.status ?? 'stopped')
      : (vibeState?.status ?? 'stopped');
  const botStatusColor =
    botStatus === 'running'
      ? 'text-[#34d399]'
      : botStatus === 'paused'
        ? 'text-[#fbbf24]'
        : botStatus === 'emergency_stopped'
          ? 'text-[#f87171]'
          : 'text-[#8b95a5]';
  const botStatusDot =
    botStatus === 'running'
      ? 'bg-[#34d399]'
      : botStatus === 'paused'
        ? 'bg-[#fbbf24]'
        : botStatus === 'emergency_stopped'
          ? 'bg-[#f87171]'
          : 'bg-[#5f6878]';

  const backendConnected = vibeState !== null || botMeta.connected;

  const arbScannerState: ScannerConnectionState = botMeta.botRunning
    ? serverScannerState
    : lastError
      ? 'reconnecting'
      : isRunning && !killSwitchTriggered
        ? 'connected'
        : 'disconnected';

  return (
    <div className="min-h-screen flex flex-col bg-[#090b0e] text-[#eceff4]">
      {/* Compact ALV3 Institutional Header */}
      <header className="sticky top-0 z-30 h-14 bg-[#090b0e]/95 backdrop-blur-md border-b border-white/[0.08]">
        <div className="max-w-[1680px] mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          {/* Brand + ONLY 2 Primary Navigation Sections */}
          <div className="flex items-center gap-6 sm:gap-8 min-w-0">
            <button
              type="button"
              onClick={() => setPrimarySection('trading-bot')}
              className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#58a6ff]"
            >
              <span className="w-6 h-6 rounded bg-[#141921] border border-white/[0.14] flex items-center justify-center text-[#58a6ff] font-semibold text-[11px] font-mono">
                A
              </span>
              <span className="text-[14px] font-semibold tracking-[0.08em] text-[#eceff4] font-display">
                ALV3
              </span>
            </button>

            <nav aria-label="Primary navigation" className="flex items-center gap-1 sm:gap-2 overflow-x-auto thin-scrollbar">
              {(
                [
                  { id: 'trading-bot', label: 'Vibe Trading' },
                  { id: 'grok-bot', label: 'Grok Bot' },
                  { id: 'compare', label: 'Compare' },
                  { id: 'arbitrage', label: 'Arbitrage Trading' },
                  { id: 'portfolio', label: 'Portfolio' },
                ] as const
              ).map((item) => {
                const active = primarySection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setPrimarySection(item.id);
                      if (item.id === 'trading-bot' || item.id === 'arbitrage') {
                        setActiveTab(item.id === 'trading-bot' ? 'vibe-trading' : 'arbitrage');
                      }
                    }}
                    aria-current={active ? 'page' : undefined}
                    className={`relative h-14 px-2.5 sm:px-3 inline-flex items-center text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#58a6ff] ${
                      active ? 'text-[#eceff4]' : 'text-[#8b95a5] hover:text-[#eceff4]'
                    }`}
                  >
                    {item.label}
                    {active && (
                      <span
                        className="absolute inset-x-0 bottom-0 h-[2px] bg-[#58a6ff]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Compact Status & Utility Controls */}
          <div className="flex items-center gap-2.5 sm:gap-4 shrink-0">
            {/* Bot status */}
            <div className="hidden lg:flex items-center gap-1.5 text-[11px] font-mono whitespace-nowrap">
              <span className={`w-1.5 h-1.5 rounded-full ${botStatusDot}`} aria-hidden="true" />
              <span className={botStatusColor}>
                {botStatus.replace('_', ' ').toUpperCase()}
              </span>
            </div>

            {/* PAPER / LIVE mode indicator */}
            <button
              type="button"
              onClick={() => openSettings('live')}
              title="View trading mode and LIVE safety locks"
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] font-mono font-semibold tracking-wide whitespace-nowrap shrink-0 transition-colors ${
                liveAnyArmed
                  ? 'border-[#fbbf24]/40 bg-[#fbbf24]/10 text-[#fbbf24]'
                  : 'border-[#58a6ff]/30 bg-[#58a6ff]/10 text-[#58a6ff] hover:bg-[#58a6ff]/15'
              }`}
            >
              {liveAnyArmed ? 'LIVE' : 'PAPER'}
            </button>

            {/* Connection status */}
            <div
              className="hidden md:flex items-center gap-1.5 text-[11px] text-[#8b95a5] whitespace-nowrap"
              title={backendConnected ? 'Connected to server backend' : 'Connecting to backend'}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${backendConnected ? 'bg-[#34d399]' : 'bg-[#f87171]'}`}
                aria-hidden="true"
              />
              <span>{backendConnected ? 'Connected' : 'Offline'}</span>
            </div>

            {/* Settings trigger */}
            <button
              type="button"
              onClick={() => openSettings(primarySection === 'arbitrage' ? 'arbitrage' : 'trading')}
              className="p-2 rounded-md text-[#8b95a5] hover:text-[#eceff4] hover:bg-white/[0.06] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#58a6ff]"
              aria-label="Open settings"
              title="Settings"
            >
              <Settings className="w-4 h-4" />
            </button>

            {/* Compact Emergency Stop */}
            <button
              type="button"
              onClick={() => setEmergencyModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#f87171]/30 bg-[#f87171]/10 hover:bg-[#f87171]/20 text-[11px] font-medium text-[#fca5a5] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f87171]"
              aria-label="Emergency Stop"
              title="Emergency Stop"
            >
              <AlertOctagon className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Stop</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1680px] mx-auto px-4 sm:px-6 lg:px-8 py-5 min-w-0">
        {primarySection === 'trading-bot' && (
          <VibeTradingTab
            vibeState={vibeState}
            vibeStatus={vibeStatus}
            arbTrades={paperTrades}
            onUpdateVibeState={setVibeState}
            onUpdateVibeStatus={setVibeStatus}
          />
        )}

        {primarySection === 'arbitrage' && (
          <ArbitrageTab
            scannerView={
              <ScannerTab
                settings={settings}
                connectionMode={connectionMode}
                isRunning={isRunning && !killSwitchTriggered}
                isScanning={isScanning}
                isTestingRpc={isTestingRpc}
                rpcTestResult={rpcTestResult}
                verifiedChainId={verifiedChainId}
                failedScanCount={failedScanCount}
                lastError={lastError}
                wsNote={wsNote}
                lastBlock={lastBlock}
                lastGasGwei={lastGasGwei}
                lastTrigger={lastTrigger}
                lastSuccessAt={lastSuccessAt}
                poolSnapshots={poolSnapshots}
                discoveredPools={discoveredPools}
                blockConsistency={blockConsistency}
                balancerFeePct={balancerFeePct}
                refEthPriceUsdc={refEthPriceUsdc}
                optimalSizeWeth={optimalSizeWeth}
                scans={scans}
                latestRows={latestRows}
                opportunityHistory={opportunityHistory}
                simulatedRowIds={simulatedRowIds}
                onToggleRun={() => {
                  if (killSwitchTriggered) return;
                  setIsRunning((prev) => !prev);
                }}
                onManualScan={() => {
                  if (killSwitchTriggered) return;
                  void executeScan('Manual', undefined, true);
                }}
                onTestRpc={() => {
                  void handleTestRpc();
                }}
                onSimulateTrade={handleSimulateTrade}
                onOpenSettings={() => openSettings('arbitrage')}
              />
            }
            shadowView={
              <ShadowTab
                config={shadowConfig}
                meta={shadowMeta}
                simulations={shadowSimulations}
                latestRows={latestRows}
                scannerState={arbScannerState}
                lastSuccessAt={lastSuccessAt}
                lastBlock={lastBlock}
                isRunning={isRunning && !killSwitchTriggered}
                botConnected={botMeta.connected}
                onChangeConfig={handleChangeShadowConfig}
                onStartAuto={handleStartAutoShadow}
                onStopAuto={handleStopAutoShadow}
                onSimulateBest={handleSimulateBestShadow}
                onRunDeliberateTest={handleRunShadowDeliberateTest}
                onClearHistory={handleClearShadowHistory}
                errorMessage={shadowError}
              />
            }
            paperView={
              <PaperTab
                config={paperConfig}
                stats={paperStats}
                trades={paperTrades}
                isScannerRunning={isRunning && !killSwitchTriggered}
                botMeta={botMeta}
                hasServerRpc={hasServerRpc}
                onChangeConfig={handleChangePaperConfig}
                onChangeBotConfig={handleChangeBotConfig}
                onStartValidation={handleStartPaperValidation}
                onStopValidation={handleStopPaperValidation}
                onResetPaper={handleResetPaper}
              />
            }
            analyticsView={
              <AnalyticsTab
                shadowSimulations={shadowSimulations}
                paperTrades={paperTrades}
                paperConfig={paperConfig}
                paperStats={paperStats}
              />
            }
          />
        )}

        {primarySection === 'grok-bot' && (
          <GrokBotTab
            grokState={grokState}
            onUpdateGrokState={setGrokState}
          />
        )}

        {primarySection === 'compare' && <StrategyComparisonTab />}

        {primarySection === 'portfolio' && (
          <PortfolioOverviewTab
            onNavigate={(target) => {
              if (target === 'vibe') setPrimarySection('trading-bot');
              else if (target === 'arbitrage') setPrimarySection('arbitrage');
              else setPrimarySection('grok-bot');
            }}
          />
        )}
      </main>

      <footer className="border-t border-white/[0.06] bg-[#090b0e] mt-auto">
        <div className="max-w-[1680px] mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5f6878]">
          <span>ALV3 · Quantitative Trading Platform</span>
          <span>{liveAnyArmed ? 'LIVE safety override armed' : 'PAPER simulation active · Not financial advice'}</span>
        </div>
      </footer>

      <Alv3SettingsOverlay
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        initialSection={settingsInitialSection}
        vibeState={vibeState}
        vibeStatus={vibeStatus}
        liveStatus={liveStatus}
        onUpdateVibeState={setVibeState}
        onUpdateVibeStatus={setVibeStatus}
        onUpdateLiveStatus={setLiveStatus}
        arbitrageSettingsView={
          <SettingsTab
            settings={settings}
            onChangeSettings={setSettings}
            shadowConfig={shadowConfig}
            shadowMeta={shadowMeta}
            onChangeShadowConfig={handleChangeShadowConfig}
            onStartAutoShadow={handleStartAutoShadow}
            onStopAutoShadow={handleStopAutoShadow}
            botMeta={botMeta}
            hasServerRpc={hasServerRpc}
            connectionMode={connectionMode}
            verifiedChainId={verifiedChainId}
            lastBlock={lastBlock}
            lastSuccessAt={lastSuccessAt}
            lastError={lastError}
            blockConsistency={blockConsistency}
            isTestingRpc={isTestingRpc}
            rpcTestResult={rpcTestResult}
            onTestRpc={() => {
              void handleTestRpc();
            }}
            onChangeBotConfig={handleChangeBotConfig}
            isScannerRunning={isRunning && !killSwitchTriggered}
            onStartValidation={handleStartPaperValidation}
            onStopValidation={handleStopPaperValidation}
            paperStats={paperStats}
            riskChecks={riskChecks}
            onToggleRisk={handleToggleRisk}
            onResetRisks={() => setRiskChecks({})}
            thresholds={thresholds}
            hardLimits={hardLimits}
            killSwitchTriggered={killSwitchTriggered}
            onChangeThresholds={setThresholds}
            onChangeHardLimits={setHardLimits}
            onKillSwitch={handleKillSwitch}
            onResetKillSwitch={handleResetKillSwitch}
          />
        }
      />

      <ConfirmModal
        open={emergencyModalOpen}
        title="Trigger global Emergency Stop?"
        description="This immediately pauses Arbitrage scanning, halts Vibe Trading and Grok Bot PAPER execution, and ensures LIVE execution locks remain halted."
        confirmLabel="Emergency Stop"
        tone="danger"
        busy={emergencyBusy}
        onConfirm={() => void handleGlobalEmergencyStop()}
        onCancel={() => setEmergencyModalOpen(false)}
      />
    </div>
  );
}
