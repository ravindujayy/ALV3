import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const BRIDGE_SCRIPT = path.resolve(process.cwd(), 'server', 'vibe', 'vibe_bridge.py');

export interface VibeAlphaMeta {
  id: string;
  zoo: 'alpha101' | 'gtja191' | 'qlib158' | 'academic' | 'fundamental';
  file: string;
  relativePath: string;
  nickname: string | null;
  theme: string[];
  formulaLatex: string;
  columnsRequired: string[];
  extrasRequired: string[];
  requiresSector: boolean;
  universe: string[];
  frequency: string[];
  decayHorizon: number;
  minWarmupBars: number;
  notes: string;
  summary: string;
}

export interface VibeRepoStatus {
  repoInstalled: boolean;
  vendorPath: string | null;
  upstreamUrl: string;
  version: string;
  totalAlphas: number;
  zooCounts: Record<string, number>;
  engineCount: number;
  loaderCount: number;
  skillCount: number;
  engines: string[];
  loaders: string[];
  skills: string[];
  runtime: {
    pythonVersion: string;
    pythonExecutable: string;
    pipAvailable: boolean;
    installedPackages: string[];
    missingPackages: string[];
    fastApiReady: boolean;
  };
  externalApi: {
    configured: boolean;
    urlRedacted: string | null;
    connected: boolean;
    statusMessage: string;
    checkedAt: string | null;
  };
}

export interface VibeSkillMeta {
  slug: string;
  name: string;
  description: string;
  relativePath: string;
}

let statusCache: { data: Omit<VibeRepoStatus, 'externalApi'>; expiresAt: number } | null = null;
let skillsCache: { data: { total: number; skills: VibeSkillMeta[] }; expiresAt: number } | null = null;

async function runBridge<T>(command: string, payload?: Record<string, unknown>): Promise<T> {
  const args = [BRIDGE_SCRIPT, command];
  if (payload) {
    args.push(JSON.stringify(payload));
  }
  const { stdout } = await execFileAsync('python3', args, {
    timeout: 15_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  const parsed = JSON.parse(stdout) as { ok: boolean; data?: T; error?: string };
  if (!parsed.ok || parsed.data === undefined) {
    throw new Error(parsed.error || `Vibe-Trading bridge command "${command}" failed.`);
  }
  return parsed.data;
}

function validateExternalApiUrl(raw: string | undefined): URL | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    // Allow explicit upstream Docker/loopback FastAPI host or HTTPS endpoints only.
    const host = parsed.hostname.toLowerCase();
    const isMeta =
      host === '169.254.169.254' || host === 'metadata.google.internal' || host.endsWith('.internal');
    if (isMeta) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function probeExternalApi(): Promise<VibeRepoStatus['externalApi']> {
  const raw = process.env.VIBE_TRADING_API_URL;
  const parsed = validateExternalApiUrl(raw);
  const now = new Date().toISOString();
  if (!raw || !raw.trim()) {
    return {
      configured: false,
      urlRedacted: null,
      connected: false,
      statusMessage:
        'External FastAPI backend not configured. Local cloned Vibe-Trading Alpha Zoo (478 factors), skills, and Node PAPER engine are active.',
      checkedAt: now,
    };
  }
  if (!parsed) {
    return {
      configured: true,
      urlRedacted: null,
      connected: false,
      statusMessage: 'VIBE_TRADING_API_URL is invalid or blocked by host policy.',
      checkedAt: now,
    };
  }
  const redacted = `${parsed.protocol}//${parsed.host}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const target = new URL('/live', parsed.origin).toString();
      const res = await fetch(target, { signal: controller.signal });
      if (res.ok) {
        return {
          configured: true,
          urlRedacted: redacted,
          connected: true,
          statusMessage: `Connected to external HKUDS/Vibe-Trading FastAPI server at ${redacted}.`,
          checkedAt: now,
        };
      }
      return {
        configured: true,
        urlRedacted: redacted,
        connected: false,
        statusMessage: `External FastAPI server responded HTTP ${res.status} at ${redacted}.`,
        checkedAt: now,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return {
      configured: true,
      urlRedacted: redacted,
      connected: false,
      statusMessage: `Could not reach external FastAPI server at ${redacted}. Start it with docker-compose.vibe.yml.`,
      checkedAt: now,
    };
  }
}

export async function getVibeRepoStatus(force = false): Promise<VibeRepoStatus> {
  if (force || !statusCache || Date.now() > statusCache.expiresAt) {
    const base = await runBridge<Omit<VibeRepoStatus, 'externalApi'>>('status');
    statusCache = { data: base, expiresAt: Date.now() + 60_000 };
  }
  const externalApi = await probeExternalApi();
  return {
    ...statusCache.data,
    externalApi,
  };
}

export async function listVibeAlphas(params: {
  zoo?: string;
  theme?: string;
  universe?: string;
  q?: string;
  limit?: number;
  offset?: number;
}): Promise<{ total: number; offset: number; limit: number; alphas: VibeAlphaMeta[] }> {
  return runBridge('alphas', params);
}

export async function getVibeAlphaSource(
  alphaId: string
): Promise<{ alpha: VibeAlphaMeta; sourceCode: string }> {
  return runBridge('alpha_source', { alphaId });
}

export interface VibeAlphaStats {
  total: number;
  zooCounts: Record<string, number>;
  topThemes: Array<[string, number]>;
  universes: Array<[string, number]>;
  frequencies: Array<[string, number]>;
}

export interface VibeUpstreamApiCatalog {
  moduleCount: number;
  totalRoutes: number;
  modules: Array<{
    module: string;
    count: number;
    routes: Array<{ method: string; path: string }>;
  }>;
}

let alphaStatsCache: { data: VibeAlphaStats; expiresAt: number } | null = null;
let apiRoutesCache: { data: VibeUpstreamApiCatalog; expiresAt: number } | null = null;

export async function listVibeSkills(): Promise<{ total: number; skills: VibeSkillMeta[] }> {
  if (skillsCache && Date.now() < skillsCache.expiresAt) return skillsCache.data;
  const data = await runBridge<{ total: number; skills: VibeSkillMeta[] }>('skills');
  skillsCache = { data, expiresAt: Date.now() + 5 * 60_000 };
  return data;
}

export async function getVibeSkillDetail(
  slug: string
): Promise<{ skill: VibeSkillMeta; content: string }> {
  return runBridge('skill_detail', { slug });
}

export async function getVibeAlphaStats(): Promise<VibeAlphaStats> {
  if (alphaStatsCache && Date.now() < alphaStatsCache.expiresAt) return alphaStatsCache.data;
  const data = await runBridge<VibeAlphaStats>('alpha_stats');
  alphaStatsCache = { data, expiresAt: Date.now() + 10 * 60_000 };
  return data;
}

export async function getVibeUpstreamApiCatalog(): Promise<VibeUpstreamApiCatalog> {
  if (apiRoutesCache && Date.now() < apiRoutesCache.expiresAt) return apiRoutesCache.data;
  const data = await runBridge<VibeUpstreamApiCatalog>('api_routes');
  apiRoutesCache = { data, expiresAt: Date.now() + 10 * 60_000 };
  return data;
}
