import type { MonteCarloReport, RegimeReport } from '../../services/vibeClient';

interface EquityPoint {
  timestamp: number;
  equityUsd: number;
  drawdownPct: number;
}

function niceBounds(values: number[], fallbackMin = 0, fallbackMax = 1): [number, number] {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return [fallbackMin, fallbackMax];
  let lo = Math.min(...finite);
  let hi = Math.max(...finite);
  if (hi - lo < 1e-9) {
    const pad = Math.max(Math.abs(lo) * 0.02, 1);
    return [lo - pad, hi + pad];
  }
  const pad = (hi - lo) * 0.08;
  return [lo - pad, hi + pad];
}

export function EquityLineChart({
  points,
  startingCapital,
  height = 220,
}: {
  points: EquityPoint[];
  startingCapital: number;
  height?: number;
}) {
  const width = 680;
  const padL = 62;
  const padR = 16;
  const padT = 14;
  const padB = 26;
  const iw = width - padL - padR;
  const ih = height - padT - padB;

  if (points.length < 2) {
    return (
      <div className="h-[220px] flex items-center justify-center text-xs text-slate-500">
        Equity history builds automatically as trades close and market ticks run.
      </div>
    );
  }

  const values = [...points.map((p) => p.equityUsd), startingCapital];
  const [yMin, yMax] = niceBounds(values);
  const x = (i: number) => padL + (i / Math.max(1, points.length - 1)) * iw;
  const y = (v: number) => padT + (1 - (v - yMin) / Math.max(1e-9, yMax - yMin)) * ih;

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.equityUsd).toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L${x(points.length - 1).toFixed(1)},${(padT + ih).toFixed(1)} L${padL},${(padT + ih).toFixed(1)} Z`;
  const lastEquity = points[points.length - 1].equityUsd;
  const stroke = lastEquity >= startingCapital ? '#34d399' : '#fb7185';
  const fill = lastEquity >= startingCapital ? 'rgba(52,211,153,0.12)' : 'rgba(251,113,133,0.12)';
  const baseY = y(startingCapital);
  const yTicks = [yMin, (yMin + yMax) / 2, yMax];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto" role="img" aria-label="Equity curve">
      {yTicks.map((t, idx) => (
        <g key={idx}>
          <line x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} stroke="#1e293b" strokeWidth="1" />
          <text
            x={padL - 8}
            y={y(t) + 4}
            textAnchor="end"
            className="fill-slate-400 text-[10px] font-mono tabular-nums"
          >
            ${t.toFixed(0)}
          </text>
        </g>
      ))}
      <line
        x1={padL}
        x2={width - padR}
        y1={baseY}
        y2={baseY}
        stroke="#475569"
        strokeWidth="1"
        strokeDasharray="4 4"
      />
      <path d={areaPath} fill={fill} />
      <path d={linePath} fill="none" stroke={stroke} strokeWidth="2" />
      <text x={padL} y={height - 6} className="fill-slate-500 text-[10px] font-mono">
        {new Date(points[0].timestamp).toLocaleDateString()}
      </text>
      <text x={width - padR} y={height - 6} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">
        {new Date(points[points.length - 1].timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
      </text>
    </svg>
  );
}

export function DrawdownChart({ points, height = 160 }: { points: EquityPoint[]; height?: number }) {
  const width = 680;
  const padL = 52;
  const padR = 16;
  const padT = 12;
  const padB = 22;
  const iw = width - padL - padR;
  const ih = height - padT - padB;

  if (points.length < 2) {
    return (
      <div className="h-[160px] flex items-center justify-center text-xs text-slate-500">
        No drawdown series recorded yet.
      </div>
    );
  }

  const maxDd = Math.max(1, ...points.map((p) => p.drawdownPct)) * 1.15;
  const x = (i: number) => padL + (i / Math.max(1, points.length - 1)) * iw;
  const y = (v: number) => padT + (v / maxDd) * ih;

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.drawdownPct).toFixed(1)}`)
    .join(' ');
  const areaPath = `M${padL},${padT} ${points
    .map((p, i) => `L${x(i).toFixed(1)},${y(p.drawdownPct).toFixed(1)}`)
    .join(' ')} L${x(points.length - 1).toFixed(1)},${padT} Z`;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto" role="img" aria-label="Drawdown chart">
      {[0, maxDd / 2, maxDd].map((t, idx) => (
        <g key={idx}>
          <line x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} stroke="#1e293b" strokeWidth="1" />
          <text x={padL - 8} y={y(t) + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono tabular-nums">
            {t === 0 ? '0%' : `-${t.toFixed(1)}%`}
          </text>
        </g>
      ))}
      <path d={areaPath} fill="rgba(251,113,133,0.16)" />
      <path d={linePath} fill="none" stroke="#fb7185" strokeWidth="1.75" />
    </svg>
  );
}

export function DailyPnlBarChart({
  days,
  height = 170,
}: {
  days: Array<{ date: string; netPnlUsd: number; trades: number }>;
  height?: number;
}) {
  const width = 680;
  const padL = 56;
  const padR = 16;
  const padT = 14;
  const padB = 26;
  const iw = width - padL - padR;
  const ih = height - padT - padB;

  if (days.length === 0) {
    return (
      <div className="h-[170px] flex items-center justify-center text-xs text-slate-500">
        No closed PAPER trades yet. Daily P&amp;L bars appear after your first completed trade.
      </div>
    );
  }

  const absMax = Math.max(10, ...days.map((d) => Math.abs(d.netPnlUsd))) * 1.15;
  const zeroY = padT + ih / 2;
  const barW = Math.min(36, Math.max(8, (iw / days.length) * 0.62));
  const stepX = iw / days.length;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto" role="img" aria-label="Daily profit and loss">
      <line x1={padL} x2={width - padR} y1={padT} y2={padT} stroke="#1e293b" strokeWidth="1" />
      <line x1={padL} x2={width - padR} y1={zeroY} y2={zeroY} stroke="#475569" strokeWidth="1" />
      <line x1={padL} x2={width - padR} y1={padT + ih} y2={padT + ih} stroke="#1e293b" strokeWidth="1" />
      <text x={padL - 8} y={padT + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono tabular-nums">
        +${absMax.toFixed(0)}
      </text>
      <text x={padL - 8} y={zeroY + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono tabular-nums">
        $0
      </text>
      <text x={padL - 8} y={padT + ih + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono tabular-nums">
        -${absMax.toFixed(0)}
      </text>
      {days.map((d, i) => {
        const cx = padL + i * stepX + stepX / 2;
        const barH = Math.max(2, (Math.abs(d.netPnlUsd) / absMax) * (ih / 2));
        const yPos = d.netPnlUsd >= 0 ? zeroY - barH : zeroY;
        const fill = d.netPnlUsd >= 0 ? '#34d399' : '#fb7185';
        return (
          <g key={d.date}>
            <rect x={cx - barW / 2} y={yPos} width={barW} height={barH} rx="2" fill={fill} />
            {(days.length <= 10 || i === 0 || i === days.length - 1 || i % Math.ceil(days.length / 6) === 0) && (
              <text x={cx} y={height - 8} textAnchor="middle" className="fill-slate-500 text-[9px] font-mono">
                {d.date.slice(5)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function AlphaZScoreChart({
  series,
  height = 190,
}: {
  series: Array<{ time: number; zScore: number }>;
  height?: number;
}) {
  const width = 680;
  const padL = 44;
  const padR = 16;
  const padT = 12;
  const padB = 22;
  const iw = width - padL - padR;
  const ih = height - padT - padB;

  if (series.length < 3) {
    return (
      <div className="h-[190px] flex items-center justify-center text-xs text-slate-500">
        Insufficient observations to plot factor z-score.
      </div>
    );
  }

  const maxAbs = Math.max(2, ...series.map((p) => Math.abs(p.zScore))) * 1.1;
  const x = (i: number) => padL + (i / Math.max(1, series.length - 1)) * iw;
  const y = (v: number) => padT + (1 - (v + maxAbs) / (2 * maxAbs)) * ih;
  const linePath = series
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.zScore).toFixed(1)}`)
    .join(' ');

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto" role="img" aria-label="Alpha factor z-score">
      {[-1.5, -1, 0, 1, 1.5].map((lv) => (
        <g key={lv}>
          <line
            x1={padL}
            x2={width - padR}
            y1={y(lv)}
            y2={y(lv)}
            stroke={lv === 0 ? '#475569' : '#1e293b'}
            strokeWidth="1"
            strokeDasharray={lv === 0 ? undefined : '3 3'}
          />
          {Math.abs(lv) !== 1.5 && (
            <text x={padL - 8} y={y(lv) + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono tabular-nums">
              {lv > 0 ? `+${lv}` : lv}
            </text>
          )}
        </g>
      ))}
      <path d={linePath} fill="none" stroke="#afddff" strokeWidth="1.75" />
    </svg>
  );
}

export function RegimeTimelineChart({ report, height = 190 }: { report: RegimeReport; height?: number }) {
  const width = 680;
  const padL = 44;
  const padR = 16;
  const padT = 12;
  const padB = 22;
  const iw = width - padL - padR;
  const ih = height - padT - padB;
  const pts = report.timeline.filter((p) => p.smoothed !== null);

  if (pts.length < 2) {
    return (
      <div className="h-[190px] flex items-center justify-center text-xs text-slate-500">
        Insufficient overlapping bars for correlation regime timeline.
      </div>
    );
  }

  const x = (i: number) => padL + (i / Math.max(1, pts.length - 1)) * iw;
  const y = (v: number) => padT + (1 - Math.max(0, Math.min(1, v))) * ih;
  const smPath = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.smoothed ?? 0).toFixed(1)}`)
    .join(' ');
  const barW = Math.max(1.5, iw / pts.length);

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto" role="img" aria-label="Correlation regime timeline">
      {pts.map((p, i) =>
        p.fused ? (
          <rect key={p.time} x={x(i) - barW / 2} y={padT} width={barW + 0.5} height={ih} fill="rgba(245,158,11,0.12)" />
        ) : null
      )}
      {[0, report.exitThreshold, report.enterThreshold, 1].map((lv, idx) => (
        <g key={idx}>
          <line
            x1={padL}
            x2={width - padR}
            y1={y(lv)}
            y2={y(lv)}
            stroke={idx === 1 || idx === 2 ? '#64748b' : '#1e293b'}
            strokeWidth="1"
            strokeDasharray={idx === 1 || idx === 2 ? '4 4' : undefined}
          />
          <text x={padL - 8} y={y(lv) + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono tabular-nums">
            {lv.toFixed(2)}
          </text>
        </g>
      ))}
      <path d={smPath} fill="none" stroke="#afddff" strokeWidth="2" />
    </svg>
  );
}

export function MonteCarloFanChart({ report, height = 210 }: { report: MonteCarloReport; height?: number }) {
  const width = 680;
  const padL = 62;
  const padR = 16;
  const padT = 14;
  const padB = 24;
  const iw = width - padL - padR;
  const ih = height - padT - padB;
  const b = report.equityBands;
  const n = b.steps.length;

  if (n < 2) {
    return (
      <div className="h-[210px] flex items-center justify-center text-xs text-slate-500">
        Need more trades to plot Monte Carlo equity fan bands.
      </div>
    );
  }

  const all = [...b.p5, ...b.p95, ...b.actual, b.initialCapital];
  const [yMin, yMax] = niceBounds(all);
  const x = (i: number) => padL + (i / Math.max(1, n - 1)) * iw;
  const y = (v: number) => padT + (1 - (v - yMin) / Math.max(1e-9, yMax - yMin)) * ih;

  const bandPath = (hi: number[], lo: number[]) => {
    const top = hi.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    const bot = [...lo]
      .reverse()
      .map((v, ri) => `L${x(n - 1 - ri).toFixed(1)},${y(v).toFixed(1)}`)
      .join(' ');
    return `${top} ${bot} Z`;
  };
  const line = (arr: number[]) =>
    arr.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto" role="img" aria-label="Monte Carlo equity bands">
      {[yMin, (yMin + yMax) / 2, yMax].map((t, idx) => (
        <g key={idx}>
          <line x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} stroke="#1e293b" strokeWidth="1" />
          <text x={padL - 8} y={y(t) + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono tabular-nums">
            ${t.toFixed(0)}
          </text>
        </g>
      ))}
      <path d={bandPath(b.p95, b.p5)} fill="rgba(175,221,255,0.10)" />
      <path d={bandPath(b.p75, b.p25)} fill="rgba(175,221,255,0.20)" />
      <path d={line(b.p50)} fill="none" stroke="#94a3b8" strokeWidth="1.25" strokeDasharray="4 4" />
      <path d={line(b.actual)} fill="none" stroke="#34d399" strokeWidth="2" />
      <text x={padL} y={height - 6} className="fill-slate-500 text-[10px] font-mono">
        Trade 1
      </text>
      <text x={width - padR} y={height - 6} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">
        Trade {report.nTrades} · p5–p95 bands ({report.nSimulations} runs)
      </text>
    </svg>
  );
}
