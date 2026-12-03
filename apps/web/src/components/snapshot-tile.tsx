import Link from "next/link";
import type { ReactNode } from "react";
import type { SnapshotPoint, SnapshotVerdict } from "@goalsplit/types";
import { SERIES } from "@/components/chart-theme";

// One fitness marker on the dashboard: value, how it moved against the prior
// window, and a 12-week sparkline. Follows the dataviz stat-tile contract:
// the trend line is de-emphasised, the current week is the accent, and the
// verdict always carries an icon and a word, never colour alone.

const MUTED_LINE = "#525252"; // neutral-600
const ACCENT = SERIES.fitness; // sky-600

const VERDICT_META: Record<SnapshotVerdict, { label: string; icon: string; className: string }> = {
  better: { label: "Improving", icon: "▲", className: "text-emerald-400 border-emerald-800 bg-emerald-900/20" },
  steady: { label: "Steady", icon: "■", className: "text-neutral-300 border-neutral-700 bg-neutral-800/50" },
  worse: { label: "Slipping", icon: "▼", className: "text-amber-400 border-amber-800 bg-amber-900/20" },
};

export function VerdictBadge({ verdict }: Readonly<{ verdict: SnapshotVerdict | null }>) {
  if (!verdict) return null;
  const meta = VERDICT_META[verdict];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${meta.className}`}>
      <span aria-hidden className="text-[0.6rem]">{meta.icon}</span>
      {meta.label}
    </span>
  );
}

interface SparklineProps {
  points: SnapshotPoint[];
  kind?: "line" | "bar";
  invert?: boolean; // draw lower values higher (pace: faster = up)
  format: (v: number) => string;
  label: string;
}

const W = 132;
const H = 36;
const PAD = 4;

function weekLabel(date: string): string {
  return `w/c ${new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IE", { day: "numeric", month: "short" })}`;
}

export function Sparkline({ points, kind = "line", invert = false, format, label }: Readonly<SparklineProps>) {
  const values = points.map((p) => p.value).filter((v): v is number => v !== null);
  if (values.length < 2) return <div className="h-9" aria-hidden />;

  const lo = kind === "bar" ? 0 : Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const step = (W - 2 * PAD) / Math.max(points.length - 1, 1);
  const x = (i: number) => PAD + i * step;
  const y = (v: number) => {
    const t = (v - lo) / span;
    return PAD + (invert ? t : 1 - t) * (H - 2 * PAD);
  };
  const last = points.length - 1;
  const summary = `${label}, last ${points.length} weeks: ${points
    .map((p) => `${weekLabel(p.date)} ${p.value === null ? "no data" : format(p.value)}`)
    .join("; ")}`;

  if (kind === "bar") {
    const barW = Math.max(step - 2, 2); // 2px surface gap between bars
    return (
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="overflow-visible">
        {points.map((p, i) => {
          if (p.value === null || p.value <= 0) return null;
          const top = y(p.value);
          const h = H - PAD - top;
          const fill = i === last ? ACCENT : MUTED_LINE;
          const base = Math.min(2, h); // square base on the baseline, rounded data end
          return (
            <g key={p.date}>
              <title>{`${weekLabel(p.date)}: ${format(p.value)}${i === last ? " (so far)" : ""}`}</title>
              <rect x={x(i) - barW / 2} y={top} width={barW} height={h} rx={2} fill={fill} />
              <rect x={x(i) - barW / 2} y={H - PAD - base} width={barW} height={base} fill={fill} />
              <rect x={x(i) - step / 2} y={0} width={step} height={H} fill="transparent" />
            </g>
          );
        })}
      </svg>
    );
  }

  // Break the line at missing weeks rather than drawing through them.
  const segments: string[] = [];
  let current = "";
  points.forEach((p, i) => {
    if (p.value === null) {
      if (current) segments.push(current);
      current = "";
      return;
    }
    current += `${current ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`;
  });
  if (current) segments.push(current);
  const lastPoint = points[last];

  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="overflow-visible">
      {segments.map((d) => (
        <path key={d} d={d} fill="none" stroke={MUTED_LINE} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      ))}
      {points.map((p, i) =>
        p.value === null ? null : (
          <g key={p.date}>
            <title>{`${weekLabel(p.date)}: ${format(p.value)}${i === last ? " (so far)" : ""}`}</title>
            {/* Hit target wider than the mark */}
            <circle cx={x(i)} cy={y(p.value)} r={6} fill="transparent" />
          </g>
        ),
      )}
      {lastPoint.value !== null && (
        <circle cx={x(last)} cy={y(lastPoint.value)} r={4} fill={ACCENT} stroke="#171717" strokeWidth={2} />
      )}
    </svg>
  );
}

interface SnapshotTileProps {
  href: string;
  label: string;
  value: string;
  verdict?: SnapshotVerdict | null;
  change?: ReactNode; // the signed change against the prior window, in neutral ink
  detail?: ReactNode;
  sparkline?: ReactNode;
}

export function SnapshotTile({ href, label, value, verdict = null, change, detail, sparkline }: Readonly<SnapshotTileProps>) {
  return (
    <Link
      href={href}
      className="group flex flex-col rounded-xl border border-neutral-800 bg-neutral-900 p-5 transition-colors hover:border-neutral-700"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wider text-neutral-500">{label}</p>
        <span aria-hidden className="text-neutral-600 transition-colors group-hover:text-brand-400">
          →
        </span>
      </div>
      <div className="mt-2 flex items-end justify-between gap-3">
        <p className="text-3xl font-semibold transition-colors group-hover:text-brand-400">{value}</p>
        {sparkline}
      </div>
      {(verdict || change) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-neutral-400">
          <VerdictBadge verdict={verdict} />
          {change}
        </div>
      )}
      {detail && <div className="mt-2 text-xs leading-relaxed text-neutral-500">{detail}</div>}
    </Link>
  );
}
