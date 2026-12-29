import { ShieldCheck } from 'lucide-react';

export function GlobalBanner() {
  return (
    <div
      role="status"
      className="bg-[#080B10] border-b border-white/10 text-white/55"
    >
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-1.5 flex items-center justify-between gap-3 text-[10px] tracking-[0.04em]">
        <span className="inline-flex items-center gap-1.5 truncate">
          <ShieldCheck className="w-3 h-3 text-[#AFDDFF] shrink-0" aria-hidden="true" />
          <span>
            PAPER environment active · Optional LIVE execution disarmed by default · Not financial advice
          </span>
        </span>
        <span className="hidden sm:inline text-white/40 whitespace-nowrap font-mono uppercase tracking-[0.08em]">
          Arbitrage + HKUDS/Vibe-Trading
        </span>
      </div>
    </div>
  );
}
