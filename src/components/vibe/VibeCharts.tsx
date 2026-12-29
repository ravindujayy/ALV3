import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { MonteCarloReport, RegimeReport } from '../../services/vibeClient';

interface EquityPoint {
  timestamp: number;
  equityUsd: number;
  drawdownPct: number;
}

const GRID_STROKE = 'rgba(255,255,255,0.06)';
const AXIS_COLOR = '#5f6878';
const TOOLTIP_STYLE = {
  backgroundColor: '#141921',
  border: '1px solid rgba(255,255,255,0.12)',
  borderRadius: '6px',
  fontSize: '12px',
  color: '#eceff4',
  fontFamily: 'var(--font-mono)',
};

function fmtTimeShort(ts: number, spanMs: number): string {
  const d = new Date(ts);
  if (spanMs <= 48 * 3_600_000) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function EquityLineChart({
  points,
  startingCapital,
  height = 240,
}: {
  points: EquityPoint[];
  startingCapital: number;
  height?: number;
}) {
  if (points.length < 2) {
    return (
      <div
        className="flex items-center justify-center text-[12px] text-[#5f6878]"
        style={{ height }}
      >
        Equity history builds automatically as trades close and market ticks run.
      </div>
    );
  }

  const spanMs = points[points.length - 1].timestamp - points[0].timestamp;
  const lastEquity = points[points.length - 1].equityUsd;
  const stroke = lastEquity >= startingCapital ? '#34d399' : '#f87171';
  const gradId = lastEquity >= startingCapital ? 'eqGradPos' : 'eqGradNeg';
  const data = points.map((p) => ({
    timestamp: p.timestamp,
    label: fmtTimeShort(p.timestamp, spanMs),
    equityUsd: Number(p.equityUsd.toFixed(2)),
    drawdownPct: Number(p.drawdownPct.toFixed(2)),
  }));

  const vals = [...data.map((d) => d.equityUsd), startingCapital];
  const minVal = Math.min(...vals);
  const maxVal = Math.max(...vals);
  const pad = Math.max((maxVal - minVal) * 0.12, 10);

  return (
    <div style={{ width: '100%', height }} role="img" aria-label="Equity curve">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={stroke} stopOpacity={0.2} />
              <stop offset="100%" stopColor={stroke} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={GRID_STROKE} vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fill: AXIS_COLOR, fontSize: 10, fontFamily: 'var(--font-mono)' }}
            axisLine={false}
            tickLine={false}
            minTickGap={36}
          />
          <YAxis
            domain={[Math.floor(minVal - pad), Math.ceil(maxVal + pad)]}
            tick={{ fill: AXIS_COLOR, fontSize: 10, fontFamily: 'var(--font-mono)' }}
            axisLine={false}
            tickLine={false}
            width={62}
            tickFormatter={(v: number) => `$${v.toLocaleString('en-US')}`}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelFormatter={(_, payload) => {
              const row = payload?.[0]?.payload as { timestamp?: number } | undefined;
              return row?.timestamp ? new Date(row.timestamp).toLocaleString() : '';
            }}
            formatter={(val: unknown, name: unknown) => {
              const n = Number(val);
              if (name === 'equityUsd') return [`$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 'Equity'];
              return [`-${n.toFixed(2)}%`, 'Drawdown'];
            }}
          />
          <ReferenceLine
            y={startingCapital}
            stroke="rgba(255,255,255,0.22)"
            strokeDasharray="4 4"
          />
          <Area
            type="monotone"
            dataKey="equityUsd"
            stroke={stroke}
            strokeWidth={1.75}
            fill={`url(#${gradId})`}
            dot={false}
            activeDot={{ r: 3.5, fill: stroke, stroke: '#090b0e', strokeWidth: 1.5 }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DrawdownChart({ points, height = 170 }: { points: EquityPoint[]; height?: number }) {
  if (points.length < 2) {
    return (
      <div
        className="flex items-center justify-center text-[12px] text-[#5f6878]"
        style={{ height }}
      >
        No drawdown series recorded yet.
      </div>
    );
  }

  const spanMs = points[points.length - 1].timestamp - points[0].timestamp;
  const data = points.map((p) => ({
    timestamp: p.timestamp,
    label: fmtTimeShort(p.timestamp, spanMs),
    dd: -Math.abs(Number(p.drawdownPct.toFixed(2))),
  }));
  const minDd = Math.min(-1, ...data.map((d) => d.dd)) * 1.15;

  return (
    <div style={{ width: '100%', height }} role="img" aria-label="Drawdown chart">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="ddGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f87171" stopOpacity={0.02} />
              <stop offset="100%" stopColor="#f87171" stopOpacity={0.22} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={GRID_STROKE} vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fill: AXIS_COLOR, fontSize: 10, fontFamily: 'var(--font-mono)' }}
            axisLine={false}
            tickLine={false}
            minTickGap={36}
          />
          <YAxis
            domain={[Number(minDd.toFixed(2)), 0]}
            tick={{ fill: AXIS_COLOR, fontSize: 10, fontFamily: 'var(--font-mono)' }}
            axisLine={false}
            tickLine={false}
            width={52}
            tickFormatter={(v: number) => (v === 0 ? '0%' : `${v.toFixed(1)}%`)}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelFormatter={(_, payload) => {
              const row = payload?.[0]?.payload as { timestamp?: number } | undefined;
              return row?.timestamp ? new Date(row.timestamp).toLocaleString() : '';
            }}
            formatter={(val: unknown) => [`${Number(val).toFixed(2)}%`, 'Drawdown']}
          />
          <ReferenceLine y={0} stroke="rgba(255,255,255,0.18)" />
          <Area
            type="monotone"
            dataKey="dd"
            stroke="#f87171"
            strokeWidth={1.5}
            fill="url(#ddGrad)"
            dot={false}
            baseValue={0}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DailyPnlBarChart({
  days,
  height = 180,
}: {
  days: Array<{ date: string; netPnlUsd: number; trades: number }>;
  height?: number;
}) {
  if (days.length === 0) {
    return (
      <div
        className="flex items-center justify-center text-[12px] text-[#5f6878]"
        style={{ height }}
      >
        No closed PAPER trades yet. Daily P&amp;L bars appear after your first completed trade.
      </div>
    );
  }

  const data = days.map((d) => ({
    ...d,
    shortDate: d.date.slice(5),
    netPnlUsd: Number(d.netPnlUsd.toFixed(2)),
  }));

  return (
    <div style={{ width: '100%', height }} role="img" aria-label="Daily profit and loss">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={GRID_STROKE} vertical={false} />
          <XAxis
            dataKey="shortDate"
            tick={{ fill: AXIS_COLOR, fontSize: 10, fontFamily: 'var(--font-mono)' }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tick={{ fill: AXIS_COLOR, fontSize: 10, fontFamily: 'var(--font-mono)' }}
            axisLine={false}
            tickLine={false}
            width={58}
            tickFormatter={(v: number) => `${v >= 0 ? '' : '−'}$${Math.abs(v).toFixed(0)}`}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            cursor={{ fill: 'rgba(255,255,255,0.04)' }}
            labelFormatter={(_, payload) => {
              const row = payload?.[0]?.payload as { date?: string; trades?: number } | undefined;
              return row ? `${row.date} · ${row.trades ?? 0} trades` : '';
            }}
            formatter={(val: unknown) => {
              const n = Number(val);
              return [`${n >= 0 ? '+' : '−'}$${Math.abs(n).toFixed(2)}`, 'Net P&L'];
            }}
          />
          <ReferenceLine y={0} stroke="rgba(255,255,255,0.22)" />
          <Bar dataKey="netPnlUsd" radius={[2, 2, 0, 0]} maxBarSize={32} isAnimationActive={false}>
            {data.map((entry) => (
              <Cell
                key={entry.date}
                fill={entry.netPnlUsd >= 0 ? '#34d399' : '#f87171'}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function AlphaZScoreChart({
  series,
  height = 190,
}: {
  series: Array<{ time: number; zScore: number }>;
  height?: number;
}) {
  if (series.length < 3) {
    return (
      <div
        className="flex items-center justify-center text-[12px] text-[#5f6878]"
        style={{ height }}
      >
        Insufficient observations to plot factor z-score.
      </div>
    );
  }

  const data = series.map((p) => ({
    time: p.time,
    label: new Date(p.time).toLocaleDateString([], { month: 'short', day: 'numeric' }),
    zScore: Number(p.zScore.toFixed(3)),
  }));

  return (
    <div style={{ width: '100%', height }} role="img" aria-label="Alpha factor z-score">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={GRID_STROKE} vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fill: AXIS_COLOR, fontSize: 10, fontFamily: 'var(--font-mono)' }}
            axisLine={false}
            tickLine={false}
            minTickGap={36}
          />
          <YAxis
            tick={{ fill: AXIS_COLOR, fontSize: 10, fontFamily: 'var(--font-mono)' }}
            axisLine={false}
            tickLine={false}
            width={42}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelFormatter={(_, payload) => {
              const row = payload?.[0]?.payload as { time?: number } | undefined;
              return row?.time ? new Date(row.time).toLocaleString() : '';
            }}
            formatter={(val: unknown) => [Number(val).toFixed(3), 'Z-score']}
          />
          <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" />
          <ReferenceLine y={1} stroke="rgba(255,255,255,0.1)" strokeDasharray="3 3" />
          <ReferenceLine y={-1} stroke="rgba(255,255,255,0.1)" strokeDasharray="3 3" />
          <Area
            type="monotone"
            dataKey="zScore"
            stroke="#58a6ff"
            strokeWidth={1.6}
            fill="#58a6ff"
            fillOpacity={0.08}
            dot={false}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RegimeTimelineChart({ report, height = 190 }: { report: RegimeReport; height?: number }) {
  const pts = report.timeline.filter((p) => p.smoothed !== null);
  if (pts.length < 2) {
    return (
      <div
        className="flex items-center justify-center text-[12px] text-[#5f6878]"
        style={{ height }}
      >
        Insufficient overlapping bars for correlation regime timeline.
      </div>
    );
  }

  const data = pts.map((p) => ({
    time: p.time,
    label: new Date(p.time).toLocaleDateString([], { month: 'short', day: 'numeric' }),
    smoothed: Number((p.smoothed ?? 0).toFixed(3)),
    fusedBand: p.fused ? 1 : 0,
  }));

  return (
    <div style={{ width: '100%', height }} role="img" aria-label="Correlation regime timeline">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={GRID_STROKE} vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fill: AXIS_COLOR, fontSize: 10, fontFamily: 'var(--font-mono)' }}
            axisLine={false}
            tickLine={false}
            minTickGap={36}
          />
          <YAxis
            domain={[0, 1]}
            tick={{ fill: AXIS_COLOR, fontSize: 10, fontFamily: 'var(--font-mono)' }}
            axisLine={false}
            tickLine={false}
            width={42}
            tickFormatter={(v: number) => v.toFixed(2)}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelFormatter={(_, payload) => {
              const row = payload?.[0]?.payload as { time?: number; fusedBand?: number } | undefined;
              if (!row?.time) return '';
              return `${new Date(row.time).toLocaleString()} · ${row.fusedBand ? 'FUSED' : 'DECOUPLED'}`;
            }}
            formatter={(val: unknown, name: unknown) => {
              if (name === 'fusedBand') return [null, null];
              return [Number(val).toFixed(3), 'Smoothed Density'];
            }}
          />
          <Area
            type="stepAfter"
            dataKey="fusedBand"
            fill="#fbbf24"
            fillOpacity={0.08}
            stroke="none"
            isAnimationActive={false}
          />
          <ReferenceLine y={report.enterThreshold} stroke="rgba(251,191,36,0.45)" strokeDasharray="4 4" />
          <ReferenceLine y={report.exitThreshold} stroke="rgba(255,255,255,0.22)" strokeDasharray="4 4" />
          <Line
            type="monotone"
            dataKey="smoothed"
            stroke="#58a6ff"
            strokeWidth={1.75}
            dot={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function MonteCarloFanChart({ report, height = 220 }: { report: MonteCarloReport; height?: number }) {
  const b = report.equityBands;
  const n = b.steps.length;
  if (n < 2) {
    return (
      <div
        className="flex items-center justify-center text-[12px] text-[#5f6878]"
        style={{ height }}
      >
        Need more trades to plot Monte Carlo equity fan bands.
      </div>
    );
  }

  const data = b.steps.map((step, i) => ({
    step,
    p5: Number(b.p5[i].toFixed(2)),
    p25: Number(b.p25[i].toFixed(2)),
    p50: Number(b.p50[i].toFixed(2)),
    p75: Number(b.p75[i].toFixed(2)),
    p95: Number(b.p95[i].toFixed(2)),
    actual: Number(b.actual[i].toFixed(2)),
  }));

  const allVals = [...b.p5, ...b.p95, ...b.actual, b.initialCapital];
  const minVal = Math.min(...allVals);
  const maxVal = Math.max(...allVals);
  const pad = Math.max((maxVal - minVal) * 0.08, 10);

  return (
    <div style={{ width: '100%', height }} role="img" aria-label="Monte Carlo equity bands">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={GRID_STROKE} vertical={false} />
          <XAxis
            dataKey="step"
            tick={{ fill: AXIS_COLOR, fontSize: 10, fontFamily: 'var(--font-mono)' }}
            axisLine={false}
            tickLine={false}
            minTickGap={30}
          />
          <YAxis
            domain={[Math.floor(minVal - pad), Math.ceil(maxVal + pad)]}
            tick={{ fill: AXIS_COLOR, fontSize: 10, fontFamily: 'var(--font-mono)' }}
            axisLine={false}
            tickLine={false}
            width={62}
            tickFormatter={(v: number) => `$${v.toLocaleString('en-US')}`}
          />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelFormatter={(label) => `Trade ${label}`}
            formatter={(val: unknown, name: unknown) => {
              const labelMap: Record<string, string> = {
                p95: '95th pct',
                p75: '75th pct',
                p50: 'Median',
                p25: '25th pct',
                p5: '5th pct',
                actual: 'Actual Equity',
              };
              return [`$${Number(val).toLocaleString('en-US', { minimumFractionDigits: 2 })}`, labelMap[String(name)] ?? String(name)];
            }}
          />
          <ReferenceLine y={b.initialCapital} stroke="rgba(255,255,255,0.2)" strokeDasharray="3 3" />
          <Area type="monotone" dataKey="p95" stroke="none" fill="#58a6ff" fillOpacity={0.08} isAnimationActive={false} />
          <Area type="monotone" dataKey="p75" stroke="none" fill="#58a6ff" fillOpacity={0.1} isAnimationActive={false} />
          <Area type="monotone" dataKey="p25" stroke="none" fill="#0f1318" fillOpacity={0.65} isAnimationActive={false} />
          <Area type="monotone" dataKey="p5" stroke="none" fill="#0f1318" fillOpacity={0.85} isAnimationActive={false} />
          <Line type="monotone" dataKey="p50" stroke="#8b95a5" strokeDasharray="4 4" strokeWidth={1.25} dot={false} isAnimationActive={false} />
          <Line type="monotone" dataKey="actual" stroke="#34d399" strokeWidth={1.8} dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
