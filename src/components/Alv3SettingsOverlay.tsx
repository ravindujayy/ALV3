import { useEffect, useState, type ReactNode } from 'react';
import { DatabaseBackup, X } from 'lucide-react';
import {
  addVibeSymbol,
  triggerDataBackup,
  type LiveAllStatus,
  type VibePaperState,
  type VibeRepoStatus,
} from '../services/vibeClient';
import { DualLiveTab } from './DualLiveTab';
import { SectionTabs } from './ui';
import { VibeSettingsSection } from './vibe/VibeSettingsSection';

type SettingsSection = 'trading' | 'arbitrage' | 'live' | 'backup';

export function Alv3SettingsOverlay({
  open,
  onClose,
  initialSection = 'trading',
  vibeState,
  vibeStatus,
  liveStatus,
  onUpdateVibeState,
  onUpdateVibeStatus,
  onUpdateLiveStatus,
  arbitrageSettingsView,
}: {
  open: boolean;
  onClose: () => void;
  initialSection?: SettingsSection;
  vibeState: VibePaperState | null;
  vibeStatus: VibeRepoStatus | null;
  liveStatus: LiveAllStatus | null;
  onUpdateVibeState: (next: VibePaperState) => void;
  onUpdateVibeStatus: (next: VibeRepoStatus) => void;
  onUpdateLiveStatus: (next: LiveAllStatus) => void;
  arbitrageSettingsView: ReactNode;
}) {
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [newSymbolInput, setNewSymbolInput] = useState('');
  const [symbolMsg, setSymbolMsg] = useState<string | null>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) setSection(initialSection);
  }, [open, initialSection]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const tabs: Array<{ id: SettingsSection; label: string }> = [
    { id: 'trading', label: 'Trading Bot' },
    { id: 'arbitrage', label: 'Arbitrage' },
    { id: 'live', label: 'LIVE Safety' },
    { id: 'backup', label: 'Data & Backup' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="ALV3 Settings"
    >
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-4xl bg-[#090b0e] border-l border-white/[0.1] h-full flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-[16px] font-semibold text-[#eceff4]">Settings</h2>
            <p className="text-[12px] text-[#8b95a5] mt-0.5">
              Configuration, risk controls, LIVE safety locks, and state backups
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-md text-[#8b95a5] hover:text-[#eceff4] hover:bg-white/[0.06] transition-colors"
            aria-label="Close settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-2 shrink-0 bg-[#090b0e]">
          <SectionTabs
            tabs={tabs}
            active={section}
            onChange={setSection}
            ariaLabel="Settings sections"
          />
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 thin-scrollbar space-y-5">
          {section === 'trading' && (
            <div className="space-y-5">
              <div className="bg-[#0f1318] border border-white/[0.08] rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-[13px] font-semibold text-[#eceff4]">Tracked Markets</h3>
                    <p className="text-[12px] text-[#8b95a5] mt-0.5">
                      Add spot/perp pairs supported by Binance, OKX, or Bybit.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newSymbolInput}
                      onChange={(e) => setNewSymbolInput(e.target.value)}
                      placeholder="ARBUSDT"
                      className="bg-[#090b0e] border border-white/[0.1] rounded-md px-3 py-1.5 text-[12px] text-[#eceff4] font-mono w-32"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const sym = newSymbolInput.trim().toUpperCase();
                        if (!sym) return;
                        void addVibeSymbol(sym)
                          .then((r) => {
                            setNewSymbolInput('');
                            onUpdateVibeState(r.state);
                            setSymbolMsg(`Added ${sym} (${r.symbols.length} tracked).`);
                          })
                          .catch((err) =>
                            setSymbolMsg(err instanceof Error ? err.message : String(err))
                          );
                      }}
                      className="px-3 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-[12px] font-medium text-white transition-colors"
                    >
                      Add Market
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px] font-mono text-[#8b95a5]">
                  {(vibeState?.symbols ?? []).map((sym) => (
                    <span
                      key={sym}
                      className="px-2 py-0.5 rounded bg-white/[0.04] border border-white/[0.08]"
                    >
                      {sym}
                    </span>
                  ))}
                </div>
                {symbolMsg && <p className="text-[12px] text-[#58a6ff]">{symbolMsg}</p>}
              </div>

              <VibeSettingsSection
                vibeState={vibeState}
                vibeStatus={vibeStatus}
                onUpdateVibeState={onUpdateVibeState}
                onUpdateVibeStatus={onUpdateVibeStatus}
              />
            </div>
          )}

          {section === 'arbitrage' && arbitrageSettingsView}

          {section === 'live' && (
            <DualLiveTab liveStatus={liveStatus} onUpdateLiveStatus={onUpdateLiveStatus} />
          )}

          {section === 'backup' && (
            <div className="bg-[#0f1318] border border-white/[0.08] rounded-lg p-5 space-y-4">
              <div className="space-y-1">
                <h3 className="text-[14px] font-semibold text-[#eceff4]">
                  Persisted State Backup
                </h3>
                <p className="text-[12px] text-[#8b95a5] leading-relaxed">
                  Create a timestamped snapshot of server JSON state files in{' '}
                  <span className="font-mono text-[#eceff4]">data/</span> before manual changes.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setBackupMsg(null);
                    void triggerDataBackup()
                      .then((r) =>
                        setBackupMsg(
                          `Backed up ${r.backupsCreated.length} file(s) (${r.dataFiles.length} total in data/).`
                        )
                      )
                      .catch((err) =>
                        setBackupMsg(err instanceof Error ? err.message : String(err))
                      );
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-[12px] font-medium text-[#eceff4] transition-colors"
                >
                  <DatabaseBackup className="w-3.5 h-3.5" aria-hidden="true" />
                  Create Backup
                </button>
                {backupMsg && <span className="text-[12px] text-[#34d399]">{backupMsg}</span>}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
