import { ReactNode, useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, HelpCircle, X } from 'lucide-react';

export function Panel({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`bg-[#0f1318] border border-white/[0.08] rounded-lg ${className}`}
    >
      {children}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  meta,
  tone = 'neutral',
  tooltip,
  delta,
}: {
  label: string;
  value: string;
  meta?: string;
  tone?: 'neutral' | 'positive' | 'negative' | 'warning' | 'info';
  tooltip?: string;
  delta?: string;
}) {
  const toneClass =
    tone === 'positive'
      ? 'text-[#34d399]'
      : tone === 'negative'
        ? 'text-[#f87171]'
        : tone === 'warning'
          ? 'text-[#fbbf24]'
          : tone === 'info'
            ? 'text-[#58a6ff]'
            : 'text-[#eceff4]';

  return (
    <div className="bg-[#0f1318] border border-white/[0.08] rounded-lg px-4 py-4 flex flex-col justify-between min-h-[104px] min-w-0">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-[#8b95a5] truncate">{label}</span>
        {tooltip && <InfoTip text={tooltip} />}
      </div>
      <div className="mt-2.5 min-w-0">
        <div className="flex items-baseline gap-2 min-w-0">
          <p className={`text-[22px] sm:text-2xl font-semibold font-mono tabular-nums tracking-tight truncate ${toneClass}`}>
            {value}
          </p>
          {delta && (
            <span className={`text-[11px] font-mono tabular-nums shrink-0 ${toneClass} opacity-85`}>
              {delta}
            </span>
          )}
        </div>
        {meta && <p className="text-[11px] text-[#5f6878] mt-1 truncate">{meta}</p>}
      </div>
    </div>
  );
}

export function StatusBadge({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: 'positive' | 'negative' | 'warning' | 'info' | 'neutral';
}) {
  const cls =
    tone === 'positive'
      ? 'text-[#34d399]'
      : tone === 'negative'
        ? 'text-[#f87171]'
        : tone === 'warning'
          ? 'text-[#fbbf24]'
          : tone === 'info'
            ? 'text-[#58a6ff]'
            : 'text-[#8b95a5]';

  const dot =
    tone === 'positive'
      ? 'bg-[#34d399]'
      : tone === 'negative'
        ? 'bg-[#f87171]'
        : tone === 'warning'
          ? 'bg-[#fbbf24]'
          : tone === 'info'
            ? 'bg-[#58a6ff]'
            : 'bg-[#5f6878]';

  return (
    <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium tracking-wide whitespace-nowrap shrink-0 ${cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dot}`} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function InfoTip({ text }: { text: string }) {
  return (
    <span className="relative group inline-flex items-center cursor-help shrink-0" tabIndex={0}>
      <HelpCircle className="w-3.5 h-3.5 text-[#5f6878] group-hover:text-[#8b95a5] transition-colors" aria-hidden="true" />
      <span
        role="tooltip"
        className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-150 absolute right-0 bottom-full mb-2 w-60 z-40 rounded-lg bg-[#141921] border border-white/[0.12] p-2.5 text-[11px] leading-relaxed text-[#eceff4] shadow-2xl"
      >
        {text}
      </span>
    </span>
  );
}

export function Collapsible({
  title,
  subtitle,
  defaultOpen = false,
  badge,
  children,
}: {
  title: string;
  subtitle?: string;
  defaultOpen?: boolean;
  badge?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Panel className="overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-[#141921] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#58a6ff]"
        aria-expanded={open}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-3 flex-wrap">
            <h3 className="text-[13px] font-semibold text-[#eceff4]">{title}</h3>
            {badge}
          </div>
          {subtitle && <p className="text-[12px] text-[#8b95a5] mt-0.5">{subtitle}</p>}
        </div>
        <span className="text-[#8b95a5] shrink-0">
          {open ? (
            <ChevronDown className="w-4 h-4" aria-hidden="true" />
          ) : (
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          )}
        </span>
      </button>
      {open && <div className="border-t border-white/[0.08]">{children}</div>}
    </Panel>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
      <div className="space-y-1 min-w-0">
        <h1 className="text-lg font-semibold tracking-tight text-[#eceff4]">{title}</h1>
        <p className="text-[13px] text-[#8b95a5] max-w-2xl">{subtitle}</p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export function SectionTabs<T extends string>({
  tabs,
  active,
  onChange,
  ariaLabel = 'Workspace sections',
}: {
  tabs: Array<{ id: T; label: string }>;
  active: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
}) {
  return (
    <nav
      aria-label={ariaLabel}
      className="flex items-center gap-1 border-b border-white/[0.08] overflow-x-auto thin-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0"
    >
      {tabs.map((tab) => {
        const isActive = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={`relative px-3.5 py-2.5 text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#58a6ff] ${
              isActive
                ? 'text-[#eceff4]'
                : 'text-[#8b95a5] hover:text-[#eceff4]'
            }`}
            aria-current={isActive ? 'page' : undefined}
          >
            {tab.label}
            {isActive && (
              <span
                className="absolute inset-x-0 -bottom-px h-[2px] bg-[#58a6ff]"
                aria-hidden="true"
              />
            )}
          </button>
        );
      })}
    </nav>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="py-6 px-4 text-center space-y-1.5">
      <p className="text-[13px] font-medium text-[#eceff4]">{title}</p>
      <p className="text-[12px] text-[#8b95a5] max-w-lg mx-auto">{description}</p>
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

export function SkeletonRow({ cols = 5 }: { cols?: number }) {
  return (
    <div className="flex items-center gap-4 py-3 px-4 border-b border-white/[0.05]">
      {Array.from({ length: cols }).map((_, idx) => (
        <div
          key={idx}
          className="h-3.5 rounded bg-white/[0.06] animate-pulse"
          style={{ width: idx === 0 ? '24%' : `${Math.max(10, 18 - idx * 2)}%` }}
        />
      ))}
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-[2px]"
        onClick={() => {
          if (!busy) onCancel();
        }}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-md rounded-lg bg-[#0f1318] border border-white/[0.12] p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle
              className={`w-4 h-4 mt-0.5 shrink-0 ${tone === 'danger' ? 'text-[#f87171]' : 'text-[#58a6ff]'}`}
              aria-hidden="true"
            />
            <h2 id="confirm-modal-title" className="text-[15px] font-semibold text-[#eceff4]">
              {title}
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="p-1 text-[#8b95a5] hover:text-[#eceff4] disabled:opacity-50"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-[13px] leading-relaxed text-[#8b95a5]">{description}</p>
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-3.5 py-2 text-[12px] font-medium text-[#eceff4] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] rounded-md disabled:opacity-50 transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`px-3.5 py-2 text-[12px] font-semibold rounded-md disabled:opacity-50 transition-colors ${
              tone === 'danger'
                ? 'bg-[#dc2626] hover:bg-[#ef4444] text-white'
                : 'bg-[#2563eb] hover:bg-[#3b82f6] text-white'
            }`}
          >
            {busy ? 'Processing…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function plainFailureLabel(category: string): string {
  switch (category) {
    case 'NONE':
      return 'None';
    case 'FLASH_LOAN_FAILURE':
      return 'Flash loan unavailable';
    case 'SWAP_FAILURE':
      return 'Swap failed on exchange';
    case 'INSUFFICIENT_LIQUIDITY':
      return 'Not enough pool liquidity';
    case 'SLIPPAGE_FAILURE':
      return 'Price moved beyond slippage limit';
    case 'INSUFFICIENT_REPAYMENT':
      return 'Returned less than borrowed amount';
    case 'BELOW_MIN_PROFIT':
      return 'Below minimum profit target';
    case 'STALE_BLOCK':
      return 'Market data block was too old';
    case 'RPC_TIMEOUT':
      return 'Network connection timed out';
    case 'GAS_ESTIMATION_FAILURE':
      return 'Could not estimate transaction fee';
    case 'UNSUPPORTED_DEX':
      return 'Exchange not supported for simulation';
    case 'TRANSACTION_REVERT':
      return 'Simulation reverted safely';
    default:
      return category;
  }
}

export function fmtUsdSigned(val: number | null | undefined, digits = 4): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : val < 0 ? '−' : '';
  return `${sign}$${Math.abs(val).toFixed(digits)}`;
}

export function fmtUsdPlain(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export function fmtRelativeTime(ts: number | null | undefined): string {
  if (!ts) return 'Never';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(ts).toLocaleDateString();
}
