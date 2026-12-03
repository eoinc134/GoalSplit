import { describe, it, expect } from "vitest";
import type { RestingHrBaselinePoint, TrainingLoadSummary } from "@goalsplit/types";
import { computeActivityMetrics } from "./activity-metrics";
import type { AnalyticsActivity } from "./analytics-activity";
import { addDaysUtc } from "./dates";
import { buildFitnessSnapshot, compare, seriesWeeks, type BuildFitnessSnapshotInput } from "./fitness-snapshot";
import { buildZoneBoundariesKarvonen } from "./hr-zones";
import { syntheticStreams, type SyntheticStreamOptions } from "./__fixtures__/streams";

// Karvonen 190/50: Z2 134–147, Z3 148–161, Z4 162–175, Z5 176+
const ZONES = buildZoneBoundariesKarvonen(190, 50);
const TODAY = "2026-12-03"; // a Thursday

let nextId = 0;
function run(daysAgo: number, stream: SyntheticStreamOptions, overrides: Partial<AnalyticsActivity> = {}): AnalyticsActivity {
  const metrics = computeActivityMetrics(syntheticStreams(stream), { isRun: true, summaryDistanceM: 0 })!;
  return {
    id: `r${nextId++}`,
    name: "Run",
    type: "Run",
    localDate: addDaysUtc(TODAY, -daysAgo),
    movingTimeS: stream.seconds,
    distanceM: metrics.distanceM,
    elevationGainM: 0,
    averageHeartrate: null,
    workoutType: null,
    isWeekLongest: false,
    metrics,
    ...overrides,
  };
}

const LOAD = {
  daily: [],
  current: { atl: 40, ctl: 45.04, tsb: -5, acwr: 0.9, band: "sweet-spot", rampRate: 1.26, load7d: 300, monotony7d: null, strain7d: null },
  insufficientHistory: false,
} as unknown as TrainingLoadSummary;

function input(overrides: Partial<BuildFitnessSnapshotInput>): BuildFitnessSnapshotInput {
  return {
    todayLocal: TODAY,
    firstActivityDate: addDaysUtc(TODAY, -200),
    zones: ZONES,
    runs: [],
    load: LOAD,
    garminDays: [],
    restingHr: [],
    readiness: null,
    ...overrides,
  };
}

function rhr(daysAgo: number, restingHr: number, elevated = false): RestingHrBaselinePoint {
  return { day: addDaysUtc(TODAY, -daysAgo), restingHr, baseline: null, bandLow: null, bandHigh: null, deviation: null, elevated };
}

describe("compare", () => {
  it("reads a change against the metric's good direction, with a steady band", () => {
    expect(compare(1.05, 1.0, { better: "higher", deadbandPct: 1.5 }).verdict).toBe("better");
    expect(compare(1.01, 1.0, { better: "higher", deadbandPct: 1.5 }).verdict).toBe("steady");
    expect(compare(310, 300, { better: "lower", deadbandPct: 1.5 }).verdict).toBe("worse");
    expect(compare(48.5, 48, { better: "lower", deadbandAbs: 1 }).verdict).toBe("steady");
  });

  it("gives no verdict without both values, without a good direction, or without enough data", () => {
    expect(compare(50, null, { better: "higher" })).toMatchObject({ change: null, verdict: null });
    expect(compare(50, 40, { better: null })).toMatchObject({ change: 10, changePct: 25, verdict: null });
    expect(compare(50, 40, { better: "higher", enough: false }).verdict).toBeNull();
  });
});

describe("buildFitnessSnapshot", () => {
  it("compares easy runs over the last 28 days with the 28 before, leaving long runs out", () => {
    const easyPrior = [40, 35].map((d) => run(d, { seconds: 2400, speedMs: 2.8, hr: 140 }));
    const easyRecent = [10, 5].map((d) => run(d, { seconds: 2400, speedMs: 3.0, hr: 140 }));
    const long = run(3, { seconds: 6000, speedMs: 2.9, hr: 145 });
    const s = buildFitnessSnapshot(input({ runs: [...easyPrior, ...easyRecent.slice(0, 1), long, ...easyRecent.slice(1)] }));

    expect(s.easyRuns).toMatchObject({ recentRuns: 2, priorRuns: 2 });
    expect(s.easyRuns.avgHr.recent).toBeCloseTo(140, 0);
    expect(s.easyRuns.gapPaceSecPerKm.recent).toBeCloseTo(1000 / 3, 0);
    expect(s.easyRuns.ef.changePct!).toBeCloseTo((3.0 / 2.8 - 1) * 100, 0);
    expect(s.easyRuns.ef.verdict).toBe("better");
    expect(s.easyRuns.weekly).toHaveLength(12);

    expect(s.longRuns.recentRuns).toBe(1);
    expect(s.longRuns.ef.verdict).toBeNull(); // no prior long runs
    expect(s.longRuns.latest).toMatchObject({ activityId: long.id, avgHr: 145 });
  });

  it("gives no easy-run verdict on a single run each side", () => {
    const s = buildFitnessSnapshot(
      input({ runs: [run(40, { seconds: 2400, speedMs: 2.8, hr: 140 }), run(5, { seconds: 2400, speedMs: 3.2, hr: 140 })] }),
    );
    expect(s.easyRuns.ef.changePct!).toBeGreaterThan(10);
    expect(s.easyRuns.ef.verdict).toBeNull();
  });

  it("tracks pace while HR is in Z2 and in Z4, needing 10 minutes in the band", () => {
    const runs = [
      run(40, { seconds: 1800, speedMs: 3.8, hr: 168 }), // Z4
      run(6, { seconds: 1800, speedMs: 4.0, hr: 168 }),
      run(5, { seconds: 300, speedMs: 4.5, hr: 168 }), // too short alone, still pooled
      run(4, { seconds: 2400, speedMs: 3.0, hr: 140 }), // Z2
    ];
    const s = buildFitnessSnapshot(input({ runs }));
    expect(s.thresholdPace.band).toMatchObject({ minBpm: 162, maxBpm: 175 });
    expect(s.thresholdPace.pace.recent!).toBeLessThan(250); // faster than 4.0 m/s alone (250 s/km)
    expect(s.thresholdPace.pace.prior).toBeCloseTo(1000 / 3.8, 0);
    expect(s.thresholdPace.pace.verdict).toBe("better");
    expect(s.thresholdPace.recentMinutes).toBe(35);
    expect(s.aerobicPace.pace).toMatchObject({ prior: null, verdict: null }); // no Z2 time before
    expect(s.aerobicPace.pace.recent).toBeCloseTo(1000 / 3, 0);
  });

  it("averages volume over complete weeks and treats weeks before the first activity as missing", () => {
    const weeks = seriesWeeks(TODAY);
    const runs = weeks.flatMap((wk, i) => (i >= 2 ? [run(0, { seconds: 600, speedMs: 2 + i * 0.1 }, { localDate: wk })] : []));
    const s = buildFitnessSnapshot(input({ runs, firstActivityDate: weeks[2] }));
    expect(s.volume.weekly[0].value).toBeNull();
    expect(s.volume.weekly[2].value).not.toBeNull();
    const last4 = s.volume.weekly.slice(-5, -1).map((p) => p.value!);
    expect(s.volume.weeklyKm.recent).toBeCloseTo(last4.reduce((a, b) => a + b) / 4, 1);
    expect(s.volume.thisWeekDays).toBe(4);
    expect(s.volume.thisWeekKm).toBe(s.volume.weekly.at(-1)!.value);
  });

  it("compares the last 7 days' resting HR with the 28 before and counts elevated mornings", () => {
    const restingHr = [
      ...Array.from({ length: 20 }, (_, i) => rhr(8 + i, 50)),
      rhr(1, 47),
      rhr(2, 47),
      rhr(3, 47, true),
    ];
    const s = buildFitnessSnapshot(input({ restingHr }));
    expect(s.recovery.restingHr).toMatchObject({ recent: 47, prior: 50, change: -3, verdict: "better" });
    expect(s.recovery.elevatedDays7d).toBe(1);

    const sparse = buildFitnessSnapshot(input({ restingHr: restingHr.slice(-2) }));
    expect(sparse.recovery.restingHr.verdict).toBeNull();
  });

  it("passes the load figures through, rounded", () => {
    const s = buildFitnessSnapshot(input({}));
    expect(s.load).toMatchObject({ ctl: 45, rampRate: 1.3, band: "sweet-spot" });
  });
});
