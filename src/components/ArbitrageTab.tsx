import { useState, type ReactNode } from 'react';
import { SectionTabs } from './ui';

type ArbSubTab = 'scanner' | 'shadow' | 'paper' | 'analytics';

interface ArbitrageTabProps {
  scannerView: ReactNode;
  shadowView: ReactNode;
  paperView?: ReactNode;
  analyticsView: ReactNode;
  initialSubTab?: ArbSubTab;
}

export function ArbitrageTab({
  scannerView,
  shadowView,
  paperView,
  analyticsView,
  initialSubTab = 'scanner',
}: ArbitrageTabProps) {
  const [subTab, setSubTab] = useState<ArbSubTab>(initialSubTab);

  const tabs: Array<{ id: ArbSubTab; label: string }> = [
    { id: 'scanner', label: 'Live Scanner & Pools' },
    { id: 'shadow', label: 'Shadow Execution' },
    ...(paperView ? [{ id: 'paper' as ArbSubTab, label: 'PAPER Ledger' }] : []),
    { id: 'analytics', label: 'Analytics' },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
        <SectionTabs
          tabs={tabs}
          active={subTab}
          onChange={setSubTab}
          ariaLabel="Arbitrage Trading workspace"
        />
        <span className="text-[11px] font-mono text-[#5f6878] whitespace-nowrap pb-2">
          Arbitrum One (42161) · Read-only / PAPER
        </span>
      </div>

      {subTab === 'scanner' && scannerView}
      {subTab === 'shadow' && shadowView}
      {subTab === 'paper' && paperView}
      {subTab === 'analytics' && analyticsView}
    </div>
  );
}
