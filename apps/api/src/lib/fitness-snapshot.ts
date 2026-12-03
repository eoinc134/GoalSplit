import type {
  FitnessSnapshot,
  GarminDayPoint,
  HrZoneBoundary,
  Readiness,
  RestingHrBaselinePoint,
  SnapshotComparison,
  SnapshotPaceAtHr,
  SnapshotPoint,
  SnapshotRunGroup,
  TrainingLoadSummary,
} from "@goalsplit/types";
import {
  averageHr,
  decoupling,
  emptySegment,
  gapPaceSecPerKm,
  mergeSegments,
  overallSegment,
  paceInHrBand,
  segmentEf,
  type Segment,
} from "./activity-metrics.js";
import { toClassifiedRun, type AnalyticsActivity } from "./analytics-activity.js";
import { addDaysUtc, daysBetween, weekStartOf } from "./dates.js";
import { MIN_EFFICIENCY_RUN_S } from "./efficiency.js";
import { isLongRunActivity } from "./long-runs.js";
import { mean, median } from "./stats.js";

// The home page's fitness snapshot: each marker over the last 28 days against
// the 28 before, so a training block can be checked at a glance. Nothing here
// is a new model. It pools the same stream summaries the Training and
// Recovery pages use. See docs/METHODS.md "Fitness snapshot".

export const SNAPSHOT_WINDOW_DAYS = 28;
export const SNAPSHOT_SERIES_WEEKS = 12;
const RECOVERY_RECENT_DAYS = 7;
const VOLUME_WEEKS = 4;
const MIN_RUNS_PER_WINDOW = 2; // fewer and a single odd run decides the verdict
const MIN_BAND_S = 10 * 60; // same floor as Z2 pace on the Training page
const MIN_RECENT_RHR_DAYS = 3;
const MIN_PRIOR_RHR_DAYS = 7;
// Changes inside these bands read "steady": smaller than the run-to-run noise
// in EF and pace, or than a resting-HR reading's day-to-day wobble.
const EF_DEADBAND_PCT = 1.5;
const PACE_DEADBAND_PCT = 1.5;
const RHR_DEADBAND_BPM = 1;

export interface BuildFitnessSnapshotInput {
  todayLocal: string;
  firstActivityDate: string | null;
  zones: HrZoneBoundary[];
  runs: AnalyticsActivity[]; // Run activities, oldest first, covering at least the series window
  load: TrainingLoadSummary; // daily series must reach back over the series window
  garminDays: GarminDayPoint[]; // oldest first
  restingHr: RestingHrBaselinePoint[];
  readiness: Readiness | null;
}

type Better = "higher" | "lower" | null;

interface CompareOptions {
  better: Better;
  deadbandPct?: number;
  deadbandAbs?: number;
  enough?: boolean; // false: show the values but give no verdict
}

export function compare(recent: number | null, prior: number | null, opts: CompareOptions): SnapshotComparison {
  const both = recent !== null && prior !== null;
  const change = both ? recent - prior : null;
  const changePct = both && prior !== 0 ? ((recent - prior) / Math.abs(prior)) * 100 : null;
  let verdict: SnapshotComparison["verdict"] = null;
  if (both && opts.better && opts.enough !== false) {
    const inBand =
      opts.deadbandAbs !== undefined
        ? Math.abs(change!) < opts.deadbandAbs
        : changePct !== null && Math.abs(changePct) < (opts.deadbandPct ?? 0);
    const improved = opts.better === "higher" ? change! > 0 : change! < 0;
    verdict = inBand ? "steady" : improved ? "better" : "worse";
  }
  return { recent, prior, change, changePct, verdict };
}

// Mondays of the last `weeks` weeks, oldest first, ending with the current one.
export function seriesWeeks(todayLocal: string, weeks = SNAPSHOT_SERIES_WEEKS): string[] {
  const last = weekStartOf(todayLocal);
  return Array.from({ length: weeks }, (_, i) => addDaysUtc(last, -7 * (weeks - 1 - i)));
}

interface Windows {
  recentFrom: string;
  priorFrom: string;
  today: string;
}

function windowsFor(today: string, days = SNAPSHOT_WINDOW_DAYS): Windows {
  const recentFrom = addDaysUtc(today, -(days - 1));
  return { recentFrom, priorFrom: addDaysUtc(recentFrom, -days), today };
}

const inRecent = (w: Windows, day: string) => day >= w.recentFrom && day <= w.today;
const inPrior = (w: Windows, day: string) => day >= w.priorFrom && day < w.recentFrom;
const inWeek = (wk: string, day: string) => day >= wk && day <= addDaysUtc(wk, 6);

function pooled(runs: AnalyticsActivity[]): Segment {
  return runs.reduce((acc, r) => mergeSegments(acc, overallSegment(r.metrics!)), emptySegment());
}

const round = (v: number | null, digits: number) => (v === null ? null : Math.round(v * 10 ** digits) / 10 ** digits);

// HR, pace and EF for a set of runs with HR streams, pooled by time so a long
// run counts for more than a short one.
function runGroup(runs: AnalyticsActivity[], w: Windows, weeks: string[]): SnapshotRunGroup {
  const recent = runs.filter((r) => inRecent(w, r.localDate));
  const prior = runs.filter((r) => inPrior(w, r.localDate));
  const rs = pooled(recent);
  const ps = pooled(prior);
  const enough = recent.length >= MIN_RUNS_PER_WINDOW && prior.length >= MIN_RUNS_PER_WINDOW;
  return {
    avgHr: compare(round(averageHr(rs), 1), round(averageHr(ps), 1), { better: null }),
    gapPaceSecPerKm: compare(round(gapPaceSecPerKm(rs), 0), round(gapPaceSecPerKm(ps), 0), { better: null }),
    ef: compare(round(segmentEf(rs), 4), round(segmentEf(ps), 4), { better: "higher", deadbandPct: EF_DEADBAND_PCT, enough }),
    recentRuns: recent.length,
    priorRuns: prior.length,
    weekly: weeks.map((wk) => ({
      date: wk,
      value: round(averageHr(pooled(runs.filter((r) => inWeek(wk, r.localDate)))), 1),
    })),
  };
}

function paceAtHr(runs: AnalyticsActivity[], zone: HrZoneBoundary | undefined, w: Windows, weeks: string[]): SnapshotPaceAtHr {
  const empty = (): SnapshotPaceAtHr => ({
    band: null,
    pace: compare(null, null, { better: "lower" }),
    recentMinutes: 0,
    weekly: weeks.map((date) => ({ date, value: null })),
  });
  if (!zone) return empty();
  const maxBpm = zone.maxBpm ?? Number.POSITIVE_INFINITY;
  const paceOf = (subset: AnalyticsActivity[]) => {
    let seconds = 0;
    let gapDistanceM = 0;
    for (const r of subset) {
      const b = paceInHrBand(r.metrics!, zone.minBpm, maxBpm);
      seconds += b.seconds;
      gapDistanceM += b.gapDistanceM;
    }
    const pace = seconds >= MIN_BAND_S && gapDistanceM > 0 ? (seconds / gapDistanceM) * 1000 : null;
    return { seconds, pace: round(pace, 0) };
  };
  const recent = paceOf(runs.filter((r) => inRecent(w, r.localDate)));
  const prior = paceOf(runs.filter((r) => inPrior(w, r.localDate)));
  return {
    band: { minBpm: zone.minBpm, maxBpm: zone.maxBpm, label: zone.label },
    pace: compare(recent.pace, prior.pace, { better: "lower", deadbandPct: PACE_DEADBAND_PCT }),
    recentMinutes: Math.round(recent.seconds / 60),
    weekly: weeks.map((wk) => ({ date: wk, value: paceOf(runs.filter((r) => inWeek(wk, r.localDate))).pace })),
  };
}

function volume(input: BuildFitnessSnapshotInput, weeks: string[]): FitnessSnapshot["volume"] {
  const { todayLocal, firstActivityDate } = input;
  const weekly: SnapshotPoint[] = weeks.map((wk) => {
    // A week that ended before the first activity is "no data", not 0 km.
    if (!firstActivityDate || addDaysUtc(wk, 6) < firstActivityDate) return { date: wk, value: null };
    const m = input.runs.filter((r) => inWeek(wk, r.localDate) && r.localDate <= todayLocal).reduce((s, r) => s + r.distanceM, 0);
    return { date: wk, value: round(m / 1000, 1) };
  });
  const complete = weekly.slice(0, -1);
  const meanOf = (pts: SnapshotPoint[]) =>
    pts.length === VOLUME_WEEKS && pts.every((p) => p.value !== null) ? round(mean(pts.map((p) => p.value!)), 1) : null;
  return {
    weeklyKm: compare(meanOf(complete.slice(-VOLUME_WEEKS)), meanOf(complete.slice(-2 * VOLUME_WEEKS, -VOLUME_WEEKS)), {
      better: null,
    }),
    thisWeekKm: weekly.at(-1)?.value ?? 0,
    thisWeekDays: daysBetween(weekStartOf(todayLocal), todayLocal) + 1,
    weekly,
  };
}

function load(input: BuildFitnessSnapshotInput, weeks: string[]): FitnessSnapshot["load"] {
  const { current, daily, insufficientHistory } = input.load;
  const ctlByDay = new Map(daily.map((d) => [d.date, d.ctl]));
  return {
    ctl: round(current.ctl, 1) ?? 0,
    rampRate: round(current.rampRate, 1) ?? 0,
    tsb: round(current.tsb, 1) ?? 0,
    acwr: round(current.acwr, 2),
    band: current.band,
    insufficientHistory,
    weekly: weeks.map((wk) => {
      const end = addDaysUtc(wk, 6) < input.todayLocal ? addDaysUtc(wk, 6) : input.todayLocal;
      return { date: wk, value: round(ctlByDay.get(end) ?? null, 1) };
    }),
  };
}

function recovery(input: BuildFitnessSnapshotInput, weeks: string[]): FitnessSnapshot["recovery"] {
  const w = windowsFor(input.todayLocal, RECOVERY_RECENT_DAYS);
  const priorFrom = addDaysUtc(w.recentFrom, -SNAPSHOT_WINDOW_DAYS);
  const recentRhr = input.restingHr.filter((p) => inRecent(w, p.day));
  const priorRhr = input.restingHr.filter((p) => p.day >= priorFrom && p.day < w.recentFrom);
  const enough = recentRhr.length >= MIN_RECENT_RHR_DAYS && priorRhr.length >= MIN_PRIOR_RHR_DAYS;
  const sleep = input.garminDays
    .filter((d) => inRecent(w, d.day) && d.sleepDurationHours !== null)
    .map((d) => d.sleepDurationHours!);
  const r = input.readiness;
  return {
    restingHr: compare(
      round(mean(recentRhr.map((p) => p.restingHr)), 1),
      round(mean(priorRhr.map((p) => p.restingHr)), 1),
      { better: "lower", deadbandAbs: RHR_DEADBAND_BPM, enough },
    ),
    elevatedDays7d: recentRhr.filter((p) => p.elevated).length,
    sleepHours7d: round(mean(sleep), 1),
    readiness: r && { day: r.day, score: r.score, label: r.label },
    garminLatestDay: input.garminDays.at(-1)?.day ?? null,
    weekly: weeks.map((wk) => ({
      date: wk,
      value: round(mean(input.restingHr.filter((p) => inWeek(wk, p.day)).map((p) => p.restingHr)), 1),
    })),
  };
}

export function buildFitnessSnapshot(input: BuildFitnessSnapshotInput): FitnessSnapshot {
  const { todayLocal, zones } = input;
  const w = windowsFor(todayLocal);
  const weeks = seriesWeeks(todayLocal);
  const withHr = input.runs.filter((r) => r.type === "Run" && r.metrics?.hasHr && r.localDate <= todayLocal);

  const easy = withHr.filter((r) => {
    if (r.movingTimeS < MIN_EFFICIENCY_RUN_S) return false;
    const c = toClassifiedRun(r, zones).runClass;
    return c === "easy" || c === "recovery";
  });
  const long = withHr.filter((r) => isLongRunActivity(r, zones));
  const drift = (subset: AnalyticsActivity[]) =>
    round(median(subset.map((r) => decoupling(r.metrics!).pct).filter((v): v is number => v !== null)), 1);

  const latestLong = long.at(-1);
  const latestSeg = latestLong ? overallSegment(latestLong.metrics!) : null;

  return {
    asOf: todayLocal,
    windowDays: SNAPSHOT_WINDOW_DAYS,
    volume: volume(input, weeks),
    load: load(input, weeks),
    easyRuns: runGroup(easy, w, weeks),
    longRuns: {
      ...runGroup(long, w, weeks),
      decouplingPct: compare(
        drift(long.filter((r) => inRecent(w, r.localDate))),
        drift(long.filter((r) => inPrior(w, r.localDate))),
        { better: null },
      ),
      latest:
        latestLong && latestSeg
          ? {
              activityId: latestLong.id,
              activityName: latestLong.name,
              localDate: latestLong.localDate,
              distanceM: Math.round(latestLong.distanceM),
              movingTimeS: latestLong.movingTimeS,
              avgHr: round(averageHr(latestSeg), 0),
              gapPaceSecPerKm: round(gapPaceSecPerKm(latestSeg), 0),
              decouplingPct: round(decoupling(latestLong.metrics!).pct, 1),
            }
          : null,
    },
    aerobicPace: paceAtHr(withHr, zones[1], w, weeks),
    thresholdPace: paceAtHr(withHr, zones[3], w, weeks),
    recovery: recovery(input, weeks),
  };
}
