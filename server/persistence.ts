import fs from 'node:fs';
import path from 'node:path';

export type BotId = 'arbitrage' | 'vibe_trading';
export type TradingMode = 'PAPER' | 'LIVE';

export interface AccountNamespace {
  botId: BotId;
  mode: TradingMode;
  accountId: string;
}

export const ACCOUNTS: Record<BotId, Record<TradingMode, AccountNamespace>> = {
  arbitrage: {
    PAPER: { botId: 'arbitrage', mode: 'PAPER', accountId: 'arb-paper-default' },
    LIVE: { botId: 'arbitrage', mode: 'LIVE', accountId: 'arb-live-default' },
  },
  vibe_trading: {
    PAPER: { botId: 'vibe_trading', mode: 'PAPER', accountId: 'vibe-paper-default' },
    LIVE: { botId: 'vibe_trading', mode: 'LIVE', accountId: 'vibe-live-default' },
  },
};

// Render persistent disks can be mounted at a dedicated path and selected with
// ALV3_DATA_DIR. Keep the existing local/default path when the variable is unset.
export const DATA_DIR = path.resolve(process.env.ALV3_DATA_DIR || path.join(process.cwd(), 'data'));
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');

export function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

/**
 * Safely creates a one-time timestamped backup before altering a persisted file.
 * Existing user data is never deleted or overwritten in place.
 */
export function backupFileIfExists(filePath: string, tag: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    ensureDir(BACKUP_DIR);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeTag = tag.replace(/[^a-zA-Z0-9_-]/g, '');
    const base = path.basename(filePath, path.extname(filePath));
    const backupPath = path.join(BACKUP_DIR, `${base}.${safeTag}.${stamp}.json`);
    fs.copyFileSync(filePath, backupPath);
    return backupPath;
  } catch {
    return null;
  }
}

export function listDataFiles(): Array<{ name: string; sizeBytes: number; updatedAt: string }> {
  if (!fs.existsSync(DATA_DIR)) return [];
  const entries = fs.readdirSync(DATA_DIR, { withFileTypes: true });
  const out: Array<{ name: string; sizeBytes: number; updatedAt: string }> = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.json')) continue;
    try {
      const full = path.join(DATA_DIR, e.name);
      const st = fs.statSync(full);
      out.push({
        name: e.name,
        sizeBytes: st.size,
        updatedAt: st.mtime.toISOString(),
      });
    } catch {
      // skip unreadable entries
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
