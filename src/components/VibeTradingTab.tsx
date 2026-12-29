import { useCallback, useEffect, useState } from 'react';
import {
  fetchDiscoveryState,
  fetchForwardShadowState,
  fetchPhase4State,
  fetchVibePerformance,
  type DiscoveryState,
  type ForwardShadowPublicView,
  type Phase4State,
  type ResearchSchedulerStatus,
  type VibePaperState,
  type VibePerformanceReport,
  type VibeRepoStatus,
} from '../services/vibeClient';
import type { PaperTrade } from '../types';
import { EmptyState, SectionTabs } from './ui';
import { TradingHistorySection } from './vibe/TradingHistorySection';
import { TradingOverviewSection } from './vibe/TradingOverviewSection';
import { TradingResearchLabSection } from './vibe/TradingResearchLabSection';
import { TradingRiskSection } from './vibe/TradingRiskSection';
import { TradingStrategiesSection } from './vibe/TradingStrategiesSection';
import { TradingValidationSection } from './vibe/TradingValidationSection';
import { VibeUnifiedPanel } from './vibe/VibeUnifiedPanel';

export type TradingBotSection =
  | 'overview'
  | 'unified'
  | 'strategies'
  | 'research'
  | 'validation'
  | 'risk'
  | 'history';

interface VibeTradingTabProps {
  vibeState: VibePaperState | null;
  vibeStatus: VibeRepoStatus | null;
  arbTrades: PaperTrade[];
  onUpdateVibeState: (next: VibePaperState) => void;
  onUpdateVibeStatus: (next: VibeRepoStatus) => void;
}

const WORKSPACE_TABS: Array<{ id: TradingBotSection; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'unified', label: 'Unified Strategy' },
  { id: 'strategies', label: 'Strategies' },
  { id: 'research', label: 'Research Lab' },
  { id: 'validation', label: 'Validation' },
  { id: 'risk', label: 'Risk Analysis' },
  { id: 'history', label: 'Trade History' },
];

export function VibeTradingTab({
  vibeState,
  vibeStatus,
  arbTrades,
  onUpdateVibeState,
}: VibeTradingTabProps) {
  const [section, setSection] = useState<TradingBotSection>('overview');
  const [performance, setPerformance] = useState<VibePerformanceReport | null>(null);
  const [discovery, setDiscovery] = useState<DiscoveryState | null>(null);
  const [scheduler, setScheduler] = useState<ResearchSchedulerStatus | null>(null);
  const [phase4, setPhase4] = useState<Phase4State | null>(null);
  const [forwardState, setForwardState] = useState<ForwardShadowPublicView | null>(null);

  const loadResearchData = useCallback(async () => {
    const [perfRes, discRes, p4Res, fwdRes] = await Promise.allSettled([
      fetchVibePerformance(),
      fetchDiscoveryState(),
      fetchPhase4State(),
      fetchForwardShadowState(),
    ]);
    if (perfRes.status === 'fulfilled') setPerformance(perfRes.value);
    if (discRes.status === 'fulfilled') {
      setDiscovery(discRes.value.discovery);
      setScheduler(discRes.value.scheduler);
    }
    if (p4Res.status === 'fulfilled') setPhase4(p4Res.value.phase4);
    if (fwdRes.status === 'fulfilled') setForwardState(fwdRes.value);
  }, []);

  useEffect(() => {
    void loadResearchData();
  }, [loadResearchData]);

  const closedCount = vibeState?.summary.closedTradesCount ?? 0;
  useEffect(() => {
    fetchVibePerformance()
      .then(setPerformance)
      .catch(() => {});
  }, [closedCount]);

  if (!vibeState) {
    return (
      <div className="space-y-5">
        <SectionTabs
          tabs={WORKSPACE_TABS}
          active={section}
          onChange={setSection}
          ariaLabel="Trading Bot workspace"
        />
        <EmptyState
          title="Connecting to Trading Bot backend…"
          description="Waiting for live PAPER account state from the server."
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <SectionTabs
        tabs={WORKSPACE_TABS}
        active={section}
        onChange={setSection}
        ariaLabel="Trading Bot workspace"
      />

      {section === 'overview' && (
        <TradingOverviewSection
          state={vibeState}
          performance={performance}
          discoveredStrategies={discovery?.strategies ?? []}
          onStateChange={onUpdateVibeState}
          onNavigate={(target) => setSection(target)}
        />
      )}

      {section === 'unified' && <VibeUnifiedPanel />}

      {section === 'strategies' && (
        <TradingStrategiesSection
          state={vibeState}
          discovered={discovery?.strategies ?? []}
          onStateChange={onUpdateVibeState}
          onDiscoveryRefresh={() => void loadResearchData()}
        />
      )}

      {section === 'research' && (
        <TradingResearchLabSection
          vibeState={vibeState}
          vibeStatus={vibeStatus}
          discovery={discovery}
          scheduler={scheduler}
          phase4={phase4}
          forwardState={forwardState}
          onUpdateVibeState={onUpdateVibeState}
          onRefresh={() => void loadResearchData()}
        />
      )}

      {section === 'validation' && (
        <TradingValidationSection
          state={vibeState}
          phase4={phase4}
          forwardState={forwardState}
          onStateChange={onUpdateVibeState}
        />
      )}

      {section === 'risk' && (
        <TradingRiskSection state={vibeState} onStateChange={onUpdateVibeState} />
      )}

      {section === 'history' && (
        <TradingHistorySection vibeState={vibeState} arbTrades={arbTrades} />
      )}
    </div>
  );
}
