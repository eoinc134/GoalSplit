import type { FitnessSnapshot } from "@goalsplit/types";
import { addDaysUtc, daysBetween } from "../lib/dates.js";
import { buildFitnessSnapshot, seriesWeeks } from "../lib/fitness-snapshot.js";
import { readiness, restingHrBaseline } from "../lib/recovery.js";
import { buildDailySeries, buildTrainingLoadSummary, type LoadInput } from "../lib/training-load.js";
import { activityLoad } from "../lib/trimp.js";
import { getPhysiology, loadAnalyticsActivities } from "./analytics-data.service.js";
import { loadGarminDays } from "./recovery.service.js";

export async function getFitnessSnapshot(userId: string): Promise<FitnessSnapshot> {
  // Full history: CTL is recursive, and the resting-HR baseline and
  // readiness want every prior day, as on the Training and Recovery pages.
  const [physiology, loaded, garminDays] = await Promise.all([
    getPhysiology(userId),
    loadAnalyticsActivities(userId),
    loadGarminDays(userId),
  ]);
  const today = loaded.today;

  const inputs: LoadInput[] = loaded.activities.map((a) => ({
    localDate: a.localDate,
    ...activityLoad(
      { histogram: a.metrics?.hrHistogram ?? null, averageHeartrate: a.averageHeartrate, movingTimeS: a.movingTimeS },
      physiology,
    ),
  }));
  const seriesStart = seriesWeeks(today)[0];
  const loadSummary = buildTrainingLoadSummary({
    inputs,
    physiology,
    todayLocal: today,
    firstActivityLocalDate: loaded.firstActivityDate,
    displayDays: daysBetween(seriesStart, today) + 1,
  });

  const rhr = restingHrBaseline(garminDays);
  const daily = loaded.firstActivityDate ? buildDailySeries(inputs, loaded.firstActivityDate, today) : [];
  // The 28-vs-28-day comparison reaches back 56 days; the sparklines 12 weeks.
  const from = [seriesStart, addDaysUtc(today, -55)].sort()[0];

  return buildFitnessSnapshot({
    todayLocal: today,
    firstActivityDate: loaded.firstActivityDate,
    zones: physiology.zones,
    runs: loaded.activities.filter((a) => a.type === "Run" && a.localDate >= from),
    load: loadSummary,
    garminDays,
    restingHr: rhr,
    readiness: readiness(garminDays, rhr, daily),
  });
}
