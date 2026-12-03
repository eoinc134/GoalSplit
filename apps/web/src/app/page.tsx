import { BandBadge } from "@/components/band-badge";
import { SnapshotTile, Sparkline } from "@/components/snapshot-tile";
import { StravaConnect } from "@/components/strava-connect";
import { SyncStatusPanel } from "@/components/sync-status";
import { EmptyState, ErrorState } from "@/components/states";
import { load } from "@/lib/server-api";
import { formatPace } from "@/lib/format";
import type { FitnessSnapshot, SnapshotComparison, SnapshotPaceAtHr, SnapshotRunGroup } from "@goalsplit/types";

const DASH = "—";
const STALE_GARMIN_DAYS = 2;

function signed(v: number, digits = 0, unit = ""): string {
  const s = v.toFixed(digits);
  return `${v > 0 ? "+" : v < 0 ? "−" : "±"}${s.replace("-", "")}${unit}`;
}

// Pace changes in words: "−" reads as worse to most people even when faster.
function paceChange(c: SnapshotComparison): string | null {
  if (c.change === null) return null;
  const s = Math.round(Math.abs(c.change));
  if (s === 0) return "same pace";
  return `${s} s/km ${c.change < 0 ? "faster" : "slower"}`;
}

function shortDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IE", { day: "numeric", month: "short" });
}

function tsbReading(tsb: number): string {
  if (tsb > 0) return "fresh";
  if (tsb >= -10) return "neutral";
  if (tsb >= -30) return "productive overload";
  return "deep fatigue";
}

function bpmRange(band: SnapshotPaceAtHr["band"]): string {
  if (!band) return "";
  return band.maxBpm === null ? `${band.minBpm}+ bpm` : `${band.minBpm}–${band.maxBpm} bpm`;
}

const vsPrior = <span className="text-neutral-500">vs prior 28 days</span>;

function runGroupChange(g: SnapshotRunGroup) {
  const parts = [
    g.avgHr.change !== null ? `HR ${signed(g.avgHr.change, 0, " bpm")}` : null,
    paceChange(g.gapPaceSecPerKm),
  ].filter(Boolean);
  if (parts.length === 0) return <span className="text-neutral-500">Not enough runs to compare yet</span>;
  return (
    <span>
      {parts.join(" · ")} {vsPrior}
    </span>
  );
}

function PaceTile({ label, data, sublabel }: Readonly<{ label: string; data: SnapshotPaceAtHr; sublabel: string }>) {
  const change = paceChange(data.pace);
  return (
    <SnapshotTile
      href="/training"
      label={label}
      value={data.pace.recent !== null ? formatPace(data.pace.recent) : DASH}
      verdict={data.pace.verdict}
      change={change ? <span>{change} {vsPrior}</span> : <span className="text-neutral-500">Needs 10+ min in the zone each window</span>}
      detail={
        data.band
          ? `${sublabel}: grade-adjusted pace while HR was ${bpmRange(data.band)} · ${data.recentMinutes} min in the last 28 days`
          : "Needs HR zones: sync runs with heart rate"
      }
      sparkline={<Sparkline points={data.weekly} invert format={formatPace} label={`${label}, faster is higher`} />}
    />
  );
}

function Snapshot({ s }: Readonly<{ s: FitnessSnapshot }>) {
  const { volume, load: fitness, easyRuns, longRuns, recovery } = s;
  const latest = longRuns.latest;
  const garminStale =
    recovery.garminLatestDay !== null &&
    (Date.parse(s.asOf) - Date.parse(recovery.garminLatestDay)) / 86_400_000 > STALE_GARMIN_DAYS;
  const bpm = (v: number) => `${Math.round(v)} bpm`;

  return (
    <>
      <section>
        <h2 className="mb-3 text-xs font-medium uppercase tracking-wider text-neutral-500">Load &amp; recovery</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <SnapshotTile
            href="/training"
            label="Weekly volume"
            value={volume.weeklyKm.recent !== null ? `${volume.weeklyKm.recent.toFixed(1)} km` : DASH}
            change={
              volume.weeklyKm.changePct !== null ? (
                <span>
                  {signed(volume.weeklyKm.changePct, 0, "%")} <span className="text-neutral-500">vs the 4 weeks before</span>
                </span>
              ) : undefined
            }
            detail={`Average of the last 4 complete weeks · this week so far ${volume.thisWeekKm.toFixed(1)} km (${volume.thisWeekDays}/7 days)`}
            sparkline={<Sparkline points={volume.weekly} kind="bar" format={(v) => `${v.toFixed(1)} km`} label="Run km per week" />}
          />
          <SnapshotTile
            href="/training"
            label="Fitness (CTL)"
            value={fitness.ctl.toFixed(0)}
            change={
              <>
                <BandBadge band={fitness.band} />
                <span>
                  {signed(fitness.rampRate, 1)} <span className="text-neutral-500">over 7 days</span>
                </span>
              </>
            }
            detail={`Form (TSB) ${signed(fitness.tsb, 0)}: ${tsbReading(fitness.tsb)}${fitness.acwr !== null ? ` · ACWR ${fitness.acwr.toFixed(2)}` : ""}${fitness.insufficientHistory ? " · under 42 days of history, still warming up" : ""}`}
            sparkline={<Sparkline points={fitness.weekly} format={(v) => `CTL ${v.toFixed(0)}`} label="Fitness (CTL) at each week's end" />}
          />
          <SnapshotTile
            href="/recovery"
            label="Resting HR · 7 days"
            value={recovery.restingHr.recent !== null ? `${recovery.restingHr.recent.toFixed(0)} bpm` : DASH}
            verdict={recovery.restingHr.verdict}
            change={
              recovery.restingHr.change !== null ? (
                <span>
                  {signed(recovery.restingHr.change, 1, " bpm")} <span className="text-neutral-500">vs the 28 days before</span>
                </span>
              ) : (
                <span className="text-neutral-500">{recovery.garminLatestDay ? "Not enough mornings to compare yet" : "Sync Garmin to unlock"}</span>
              )
            }
            detail={
              <>
                {[
                  recovery.elevatedDays7d > 0 ? `${recovery.elevatedDays7d} elevated morning${recovery.elevatedDays7d > 1 ? "s" : ""}` : null,
                  recovery.sleepHours7d !== null ? `sleep ${recovery.sleepHours7d.toFixed(1)} h/night` : null,
                  recovery.readiness ? `readiness ${recovery.readiness.score}/100 (${shortDate(recovery.readiness.day)})` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                {garminStale && (
                  <span className="block text-amber-400/90">Garmin data stops at {shortDate(recovery.garminLatestDay!)}</span>
                )}
              </>
            }
            sparkline={<Sparkline points={recovery.weekly} format={(v) => `${v.toFixed(1)} bpm`} label="Weekly mean resting HR" />}
          />
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xs font-medium uppercase tracking-wider text-neutral-500">Fitness markers</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <SnapshotTile
            href="/training"
            label="Easy run HR"
            value={easyRuns.avgHr.recent !== null ? bpm(easyRuns.avgHr.recent) : DASH}
            verdict={easyRuns.ef.verdict}
            change={runGroupChange(easyRuns)}
            detail={
              easyRuns.gapPaceSecPerKm.recent !== null
                ? `At ${formatPace(easyRuns.gapPaceSecPerKm.recent)} grade-adjusted · ${easyRuns.recentRuns} easy runs in 28 days. The verdict is speed per heartbeat (EF), so a faster pace at the same HR counts.`
                : "No easy runs with HR in the last 28 days"
            }
            sparkline={<Sparkline points={easyRuns.weekly} format={bpm} label="Easy run average HR per week" />}
          />
          <PaceTile label="Aerobic pace (Z2)" data={s.aerobicPace} sublabel="Z2" />
          <PaceTile label="Threshold pace (Z4)" data={s.thresholdPace} sublabel="Z4" />
          <SnapshotTile
            href="/training"
            label="Long run HR"
            value={longRuns.avgHr.recent !== null ? bpm(longRuns.avgHr.recent) : DASH}
            verdict={longRuns.ef.verdict}
            change={runGroupChange(longRuns)}
            detail={
              latest
                ? `Latest ${shortDate(latest.localDate)}: ${(latest.distanceM / 1000).toFixed(1)} km${latest.gapPaceSecPerKm !== null ? ` at ${formatPace(latest.gapPaceSecPerKm)}` : ""}${latest.avgHr !== null ? `, ${latest.avgHr} bpm` : ""}${latest.decouplingPct !== null ? `, HR drift ${signed(latest.decouplingPct, 1, "%")}` : ""}`
                : "No long runs with HR yet"
            }
            sparkline={<Sparkline points={longRuns.weekly} format={bpm} label="Long run average HR per week" />}
          />
        </div>
      </section>
    </>
  );
}

export default async function DashboardPage() {
  const snapshot = await load<FitnessSnapshot | null>("/dashboard/snapshot", null);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
        <p className="mt-1 text-neutral-400">Fitness snapshot: the last 28 days against the 28 before</p>
      </div>

      {snapshot.error ? (
        <div className="rounded-xl border border-neutral-800 bg-neutral-900">
          <ErrorState error={snapshot.error} />
        </div>
      ) : snapshot.data ? (
        <Snapshot s={snapshot.data} />
      ) : (
        <div className="rounded-xl border border-neutral-800 bg-neutral-900">
          <EmptyState message="No athlete connected yet." hint="Connect Strava below to build your snapshot." />
        </div>
      )}

      <section className="space-y-4">
        <h2 className="text-xs font-medium uppercase tracking-wider text-neutral-500">Data</h2>
        <StravaConnect />
        <SyncStatusPanel />
      </section>
    </div>
  );
}
