export type ActivityType = "Run" | "Ride" | "Swim" | "Walk" | "Hike" | "VirtualRun" | string;

// A synced Strava activity as the API returns it (GET /api/activities): the
// flattened `activities` row, in the database's snake_case. Everything else
// Strava sends lives in the raw dumps, not here.
export interface ActivityRow {
  id: string;
  strava_id: number;
  name: string;
  type: ActivityType;
  sport_type: string;
  distance: number; // metres
  moving_time: number; // seconds
  elapsed_time: number; // seconds
  total_elevation_gain: number; // metres
  average_speed: number; // m/s
  max_speed: number; // m/s
  average_heartrate: number | null; // bpm
  max_heartrate: number | null; // bpm
  start_date: string; // ISO 8601 UTC
  start_date_local: string; // ISO 8601, local wall-clock time
  timezone: string;
  synced_at: string;
}

// GET /api/activities/:id — the row plus its decoded route and notes.
export interface ActivityDetail extends ActivityRow {
  route: [number, number][] | null; // [lat, lng]; null when there's no GPS data
  notes: string | null; // workout type, effort, cadence, description, splits, best efforts
}

export interface StravaAthlete {
  id: string;
  stravaAthleteId: number;
  username: string;
  firstname: string;
  lastname: string;
  profileUrl?: string;
}

export interface SyncStatus {
  isConnected: boolean;
  athlete?: StravaAthlete;
  lastSyncedAt?: string;
  tokenExpiresAt?: number;
  // Strava rejected the stored token (access revoked or expired): sign in
  // with Strava again to fix.
  needsReconnect?: boolean;
}

// Why a Strava sync stopped before finishing — it resumes on the next sync.
export type SyncStopReason = "rate_limit_15min" | "rate_limit_daily";

export interface SyncResult {
  synced: number; // activities read from the list (new + re-checked)
  inserted: number; // of which new
  pages: number;
  detailsFetched: number;
  streamsFetched: number;
  streamsMissing: number; // activities Strava has no streams for
  complete: boolean;
  stopReason: SyncStopReason | null;
  // Activities still missing their detail payload or streams afterwards.
  pendingEnrichment: number;
}

export type SyncRunStatus = "running" | "ok" | "partial" | "failed" | "interrupted";

export interface SyncRunSummary {
  id: string;
  mode: string; // strava: incremental | full; garmin: incremental | backfill | range
  trigger: string; // manual | scheduled | after_strava
  status: SyncRunStatus;
  startedAt: string;
  finishedAt: string | null;
  items: number;
  error: string | null;
  stopReason: string | null;
}

export interface SyncSourceStatus {
  running: boolean;
  last: SyncRunSummary | null;
  lastSuccess: SyncRunSummary | null;
  recent: SyncRunSummary[];
}

export interface SyncStatusResponse {
  strava: SyncSourceStatus & { pendingEnrichment: number };
  garmin: SyncSourceStatus & { configured: boolean };
  schedule: { intervalMinutes: number; nextRunAt: string | null };
}

// ── Fitness snapshot (GET /api/dashboard/snapshot) ───────────────────────────
// The home page's at-a-glance view: each marker over the last 28 days against
// the 28 before (recovery: last 7 days against the 28 before), plus a 12-week
// series for the sparkline. Definitions in docs/METHODS.md "Fitness snapshot".

// better / worse only where one direction is clearly good; null when the
// metric has no good direction (volume, CTL) or there isn't enough data.
export type SnapshotVerdict = "better" | "steady" | "worse";

export interface SnapshotComparison {
  recent: number | null;
  prior: number | null;
  change: number | null; // recent − prior, in the metric's own units
  changePct: number | null;
  verdict: SnapshotVerdict | null;
}

export interface SnapshotPoint {
  date: string; // week start (Monday) for weekly series, the day for daily ones
  value: number | null;
}

// Runs pooled over a window: time-weighted HR and grade-adjusted pace.
export interface SnapshotRunGroup {
  avgHr: SnapshotComparison;
  gapPaceSecPerKm: SnapshotComparison;
  ef: SnapshotComparison; // carries the verdict: speed per heartbeat
  recentRuns: number;
  priorRuns: number;
  weekly: SnapshotPoint[]; // weekly pooled avg HR
}

export interface SnapshotPaceAtHr {
  band: { minBpm: number; maxBpm: number | null; label: string } | null;
  pace: SnapshotComparison; // GAP s/km while HR was in the band; lower = better
  recentMinutes: number;
  weekly: SnapshotPoint[]; // weekly GAP pace in the band
}

export interface FitnessSnapshot {
  asOf: string; // YYYY-MM-DD, local
  windowDays: number; // 28
  volume: {
    weeklyKm: SnapshotComparison; // mean of the last 4 complete weeks vs the 4 before; no verdict
    thisWeekKm: number;
    thisWeekDays: number; // days elapsed in the current week, 1–7
    weekly: SnapshotPoint[]; // run km per week, current (partial) week last
  };
  load: {
    ctl: number;
    rampRate: number; // CTL change over 7 days
    tsb: number;
    acwr: number | null;
    band: AcwrBand | null;
    insufficientHistory: boolean;
    weekly: SnapshotPoint[]; // CTL at the end of each week (today for the current one)
  };
  easyRuns: SnapshotRunGroup;
  longRuns: SnapshotRunGroup & {
    decouplingPct: SnapshotComparison; // median per window; lower = better, informational
    latest: {
      activityId: string;
      activityName: string;
      localDate: string;
      distanceM: number;
      movingTimeS: number;
      avgHr: number | null;
      gapPaceSecPerKm: number | null;
      decouplingPct: number | null;
    } | null;
  };
  aerobicPace: SnapshotPaceAtHr; // Z2
  thresholdPace: SnapshotPaceAtHr; // Z4
  recovery: {
    restingHr: SnapshotComparison; // 7-day mean vs the 28 days before; lower = better
    elevatedDays7d: number;
    sleepHours7d: number | null;
    readiness: { day: string; score: number; label: Readiness["label"] } | null;
    garminLatestDay: string | null;
    weekly: SnapshotPoint[]; // weekly mean resting HR
  };
}

// ── API envelope ────────────────────────────────────────────────────────────
// Every JSON endpoint answers with one of these shapes (see
// apps/api/src/lib/api-errors.ts). The web client unwraps `data`.

export interface ApiSuccess<T> {
  data: T;
}

// List endpoints (GET /api/activities): one page of rows plus the total.
export interface ApiList<T> {
  data: T[];
  total: number;
}

// Machine-readable error codes. `error` carries the human message; branch on
// `code`, never on the message text.
export type ApiErrorCode =
  | "BAD_REQUEST"
  | "VALIDATION_FAILED"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "SESSION_REQUIRED"
  | "NOT_CONNECTED"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "SYNC_IN_PROGRESS"
  | "SYNC_FAILED"
  | "STRAVA_REAUTH_REQUIRED"
  | "GARMIN_KEY_REJECTED"
  | "GARMIN_NOT_CONFIGURED"
  | "UPSTREAM_TIMEOUT"
  | "API_UNAVAILABLE"
  | "INSUFFICIENT_SCOPE"
  | "ATHLETE_NOT_ALLOWED"
  | "TOKEN_EXCHANGE_FAILED"
  | "METRICS_PENDING"
  | "INTERNAL_ERROR";

export interface ApiErrorBody {
  error: string;
  code: ApiErrorCode;
  statusCode: number;
}

// ── Training load & performance trends ─────────────────────────────────────────

export type AcwrBand = "undertraining" | "sweet-spot" | "caution" | "high-risk";

// Inputs every HR-derived metric (TRIMP, zones, run classification) is built
// from — reported alongside results so a reader can see what was assumed.
export interface AthletePhysiology {
  hrMax: number | null; // highest HR ever recorded (Strava activities + Garmin all-day)
  hrRest: number; // median Garmin resting HR over the last 90 days, else a 60 bpm default
  hrRestSource: "garmin" | "default";
  sex: "M" | "F" | null; // from the Strava athlete profile; picks the Banister TRIMP coefficient
  trimpCoefficient: number; // 1.92 (M, also the default when unknown) or 1.67 (F)
  zoneModel: "karvonen" | "percent-max"; // karvonen once a Garmin resting HR is available
  zones: HrZoneBoundary[]; // [] when hrMax is null
}

// ── Change-point detection ──────────────────────────────────────────────────
// Shifts in the mean level of a weekly series (see lib/change-points.ts).

export interface ChangePointSegment {
  start: string; // first week (Monday) in the segment
  end: string; // last week in the segment
  weeks: number; // weeks with data
  mean: number;
}

export interface ChangePoint {
  date: string; // first week of the new level
  before: number; // previous segment mean
  after: number; // new segment mean
  changePct: number;
}

export interface ChangePointResult {
  segments: ChangePointSegment[]; // [] when the series is too short to test
  changes: ChangePoint[];
  noiseSd: number | null; // robust week-to-week noise estimate the penalty is scaled by
  minSegmentWeeks: number;
}

export type LoadSource = "stream" | "average-hr" | "none";

export interface DailyLoadPoint {
  date: string; // YYYY-MM-DD, local
  load: number; // Banister TRIMP summed across the day's activities
  activityCount: number;
  scoredCount: number; // activities with any HR data (stream or average)
  atl: number; // acute training load — "fatigue", EWMA time constant 7 days
  ctl: number; // chronic training load — "fitness", EWMA time constant 42 days
  tsb: number; // training stress balance — "form", yesterday's CTL − ATL
  acwr: number | null; // EWMA acute:chronic ratio (7 vs 28 days); null while chronic is 0
}

export interface WeeklyLoadPoint {
  weekStart: string; // YYYY-MM-DD, local Monday
  load: number;
  monotony: number | null; // mean ÷ SD of the week's daily loads (Foster); null when SD is 0
  strain: number | null; // weekly load × monotony
  isPartialWeek: boolean;
}

export interface TrainingLoadSummary {
  asOf: string; // YYYY-MM-DD, local
  physiology: AthletePhysiology;
  daily: DailyLoadPoint[]; // requested display window, oldest first (computed over full history)
  weekly: WeeklyLoadPoint[]; // last 12 calendar weeks, oldest first
  current: {
    atl: number;
    ctl: number;
    tsb: number;
    acwr: number | null;
    band: AcwrBand | null;
    rampRate: number; // CTL change over the last 7 days
    load7d: number;
    monotony7d: number | null;
    strain7d: number | null;
  };
  coverage: {
    activityCount: number; // trailing 7 days
    streamScored: number;
    averageScored: number;
    unscored: number;
    coveragePct: number | null; // scored ÷ total; null when there were no activities
  };
  phases: ChangePointResult; // shifts in weekly load over the last 52 complete weeks
  insufficientHistory: boolean; // fewer than 42 days since first activity — CTL still warming up
  lowCoverage: boolean; // 7-day coveragePct < 50
}

export interface WeeklyVolumePoint {
  weekStart: string; // YYYY-MM-DD, local Monday
  type: ActivityType;
  activityCount: number;
  distanceM: number;
  movingTimeS: number;
  isPartialWeek: boolean;
}

export interface WeeklyPacePoint {
  weekStart: string; // YYYY-MM-DD, local Monday
  distanceM: number;
  movingTimeS: number;
  isPartialWeek: boolean;
}

export interface PerformanceTrends {
  weeks: number;
  volumeByType: WeeklyVolumePoint[];
  runPace: WeeklyPacePoint[];
}

// ── Personal records ─────────────────────────────────────────────────────────

export type PrSource = "strava" | "manual";

export interface StravaPrCandidate {
  activityId: string;
  stravaActivityId: number;
  activityName: string;
  timeSeconds: number;
  achievedDate: string; // YYYY-MM-DD, local
}

export interface ManualPrCandidate {
  id: string;
  timeSeconds: number;
  achievedDate: string; // YYYY-MM-DD
  notes: string | null;
  sourceActivityId: string | null;
  sourceActivityName: string | null; // resolved via join; null if no link or the link is orphaned
}

export interface PrRecord {
  distanceLabel: string; // canonical case when recognized, else as-reported/entered
  isStandardDistance: boolean; // matches Strava's known best_efforts distance set
  timeSeconds: number; // the winning time
  achievedDate: string; // YYYY-MM-DD
  source: PrSource; // which side currently holds the record for this distance
  strava?: StravaPrCandidate; // present whenever Strava data exists here, win or lose
  manual?: ManualPrCandidate; // present whenever a manual entry exists here, win or lose
}

export interface ManualPrEntry {
  id: string;
  distanceLabel: string;
  timeSeconds: number;
  achievedDate: string; // YYYY-MM-DD
  notes: string | null;
  sourceActivityId: string | null;
  sourceActivityName: string | null;
  createdAt: string; // ISO 8601
}

export interface PersonalRecords {
  records: PrRecord[]; // standard-distance ladder order, then custom labels alphabetically
  manualEntries: ManualPrEntry[]; // raw manual rows, for the management/delete UI
}

// ── Race predictions ─────────────────────────────────────────────────────────
// Daniels VDOT equivalents from recent road races, with a per-distance
// adjustment learned from the athlete's own race history (see METHODS.md).

export interface RoadRace {
  activityId: string;
  name: string;
  localDate: string; // YYYY-MM-DD
  distanceM: number; // from the title, the nearest standard distance, or GPS
  distanceSource: "title" | "standard" | "gps";
  timeS: number; // official time from the title, else moving time
  timeSource: "title" | "moving";
  vdot: number;
}

export interface RacePrediction {
  label: string; // "5K", "10K", "Half marathon", "Marathon"
  distanceM: number;
  timeS: number; // Daniels VDOT equivalent at the current level
  adjustedTimeS: number | null; // with the athlete's own history at this distance; null without any
  adjustmentPct: number | null;
  historyCount: number; // past races at this distance the adjustment rests on
}

export interface BacktestRow {
  activityId: string;
  name: string;
  localDate: string;
  distanceM: number;
  actualS: number;
  predictedS: number; // made using only the races before it
  errorPct: number; // (predicted − actual) / actual; negative = predicted too fast
}

export interface RacePredictionSummary {
  level: {
    vdot: number;
    basedOn: { name: string; localDate: string; vdot: number }[]; // races the level comes from
    windowDays: number;
    stale: boolean; // no road race within the window — level from the most recent one instead
  } | null; // null without any qualifying road race
  predictions: RacePrediction[];
  typicalErrorPct: number | null; // mean absolute backtest error; null under 3 backtested races
  backtest: BacktestRow[]; // most recent first
  races: RoadRace[]; // all qualifying road races, most recent first
}

// ── HR-zone analytics & aerobic decoupling ──────────────────────────────────

export interface HrZoneBoundary {
  zone: 1 | 2 | 3 | 4 | 5;
  label: string;
  minBpm: number;
  maxBpm: number | null; // null = open-ended top of Z5
}

export interface HrZoneMinutes {
  zone: 1 | 2 | 3 | 4 | 5;
  minutes: number;
}

export interface HrZoneSummary {
  windowDays: number;
  hrMaxEstimate: number | null; // highest max_heartrate ever recorded; null if never recorded
  zones: HrZoneBoundary[]; // [] when hrMaxEstimate is null
  minutesByZone: HrZoneMinutes[]; // always all 5 zones present (0 if unused); [] when hrMaxEstimate is null
  totalMinutes: number;
  activityCount: number; // activities in window, any type
  streamsCount: number; // of those, how many had a usable heartrate+time streams dump
  coveragePct: number | null; // null when activityCount is 0
  zoneModel: "karvonen" | "percent-max"; // karvonen once a Garmin resting HR is available
  restingHeartRateEstimate: number | null; // most recent known resting HR; null until Garmin is synced
}

export interface DecouplingResult {
  activityId: string;
  activityName: string;
  localDate: string; // YYYY-MM-DD
  movingTimeS: number;
  ef1: number | null; // efficiency factor (GAP m/min per bpm), first half by moving time
  ef2: number | null;
  decouplingPct: number | null; // (ef1-ef2)/ef1 * 100
  usedDistanceFallback: boolean; // true when streams lacked `distance`; summary distance prorated by time instead
}

export interface HrDriftSummary {
  windowDays: number;
  minMovingTimeS: number;
  qualifyingRunCount: number;
  streamsCount: number;
  coveragePct: number | null;
  runs: DecouplingResult[]; // most recent first
}

// ── Per-run analytics ────────────────────────────────────────────────────────

export type RunClass = "race" | "long" | "workout" | "easy" | "recovery" | "unknown";

export interface ClassifiedRun {
  activityId: string;
  activityName: string;
  localDate: string; // YYYY-MM-DD
  runClass: RunClass;
  classSource: "strava" | "inferred"; // strava = the run's own workout_type tag
  hilly: boolean; // ≥15 m elevation gain per km
}

export interface EfficiencyRun extends ClassifiedRun {
  movingTimeS: number;
  distanceM: number;
  gapPaceSecPerKm: number | null;
  avgHr: number | null;
  ef: number | null; // GAP speed (m/min) ÷ average HR
  tempAdjustedEf: number | null; // ef corrected to the sample's median temperature; null without a temp model
  avgTempC: number | null; // device-recorded — wrist sensors read warm, so treat as relative
  bandSeconds: number; // moving time spent inside the pace-at-HR band
  bandPaceSecPerKm: number | null; // GAP pace inside the band; null under 10 minutes in band
}

export interface WeeklyPaceAtHrPoint {
  weekStart: string;
  seconds: number; // moving time inside the HR band that week, all runs
  gapPaceSecPerKm: number | null;
  isPartialWeek: boolean;
}

export interface TemperatureModel {
  // OLS fit over aerobic runs: EF = b0 + b1·days + b2·tempC
  n: number;
  efPerDegC: number; // b2
  pctPerDegC: number; // b2 as a % of mean EF
  referenceTempC: number; // adjusted EF is expressed at this temperature (sample median)
  r2: number;
}

export interface EfficiencySummary {
  windowDays: number;
  band: { minBpm: number; maxBpm: number; label: string } | null; // null without HR zones
  runs: EfficiencyRun[]; // oldest first
  rollingEf: { localDate: string; ef: number; adjustedEf: number | null }[]; // 28-day rolling median, aerobic runs only
  weeklyPaceAtHr: WeeklyPaceAtHrPoint[];
  weeklyEf: { weekStart: string; ef: number | null; runCount: number }[]; // median EF of aerobic runs per week
  efChangePoints: ChangePointResult;
  paceChangePoints: ChangePointResult; // on weekly pace-at-HR (s/km — a negative change is faster)
  temperatureModel: TemperatureModel | null; // null below 15 runs or under 2 °C of spread
  recentMedianEf: number | null; // aerobic runs, last 28 days
  priorMedianEf: number | null; // aerobic runs, the 28 days before that
  efChangePct: number | null;
  streamsCoveragePct: number | null;
}

export interface LongRunResult extends ClassifiedRun {
  movingTimeS: number;
  distanceM: number;
  gapPaceSecPerKm: number | null;
  avgHr: number | null;
  decouplingPct: number | null; // GAP-adjusted Pa:HR, first vs second half
  paceFadePct: number | null; // last-quarter GAP pace vs first quarter; positive = slowed
  hrRiseBpm: number | null; // last-quarter avg HR minus first quarter
  weekSharePct: number | null; // share of that week's run distance
  avgTempC: number | null;
  hasStreams: boolean;
}

export interface DurabilityBin {
  label: string; // e.g. "60–90 min"
  minMinutes: number;
  maxMinutes: number | null;
  runCount: number;
  medianDecouplingPct: number | null;
  medianPaceFadePct: number | null;
}

export interface LongRunSummary {
  windowDays: number;
  definition: string; // human-readable rule, shown in the UI
  runs: LongRunResult[]; // most recent first
  durability: DurabilityBin[];
}

export type IntensityProfile = "polarized" | "pyramidal" | "threshold" | "high-intensity" | "insufficient-data";

export interface WeeklyIntensityPoint {
  weekStart: string;
  minutesByZone: HrZoneMinutes[]; // 5-zone
  lowMinutes: number; // Z1+Z2
  moderateMinutes: number; // Z3
  highMinutes: number; // Z4+Z5
  lowPct: number | null;
  polarizationIndex: number | null; // Treff et al. 2019; null when Z2 or Z3 share is 0
  profile: IntensityProfile;
  isPartialWeek: boolean;
}

export interface IntensitySummary {
  weeks: number;
  zoneModel: "karvonen" | "percent-max";
  weekly: WeeklyIntensityPoint[];
  overall: Omit<WeeklyIntensityPoint, "weekStart" | "isPartialWeek">;
  streamsCoveragePct: number | null;
}

// ── Route maps ───────────────────────────────────────────────────────────────
// Used only per-activity now (see ActivityDetail.route on the web side) — the
// all-activities overview endpoint/page was removed in favor of it.

export interface ActivityRoute {
  activityId: string;
  activityName: string;
  type: ActivityType;
  localDate: string; // YYYY-MM-DD
  points: [number, number][]; // [lat, lng]
}

// ── Garmin health data ───────────────────────────────────────────────────────
// All-day wellness metrics Strava structurally can't provide (it only sees HR
// during a recorded activity). Pulled from Garmin's official Personal API —
// see apps/api/src/services/garmin-api.service.ts.

export interface GarminDayPoint {
  day: string; // YYYY-MM-DD
  restingHeartRate: number | null;
  maxHeartRate: number | null;
  minHeartRate: number | null;
  averageHeartRate: number | null;
  avgStressLevel: number | null;
  maxStressLevel: number | null;
  bodyBatteryHigh: number | null;
  bodyBatteryLow: number | null;
  sleepDurationHours: number | null;
  trainingReadinessScore: number | null;
  trainingReadinessLevel: string | null;
  hrvLastNightAvg: number | null;
  hrvStatus: string | null;
  totalSteps: number | null;
  deepSleepSeconds: number | null;
  lightSleepSeconds: number | null;
  remSleepSeconds: number | null;
  awakeSleepSeconds: number | null;
  sleepStartLocal: string | null; // "YYYY-MM-DDTHH:MM", local wall-clock time
  sleepEndLocal: string | null;
  sleepRespirationAvg: number | null; // breaths per minute
  bodyBatteryCharged: number | null;
  bodyBatteryDrained: number | null;
  stressRestSeconds: number | null;
  stressLowSeconds: number | null;
  stressMediumSeconds: number | null;
  stressHighSeconds: number | null;
}

export interface GarminDaysResponse {
  days: GarminDayPoint[]; // oldest first
  latestDay: string | null; // newest day Garmin has data for, across all history
  lastSyncedAt: string | null; // ISO 8601 — when garmin_days was last written
}

// ── Recovery analysis ────────────────────────────────────────────────────────
// Derived from garmin_days plus training load (see apps/api/src/lib/recovery.ts).

export interface RestingHrBaselinePoint {
  day: string;
  restingHr: number;
  baseline: number | null; // mean of the previous 28 days' resting HR; null under 7 values
  bandLow: number | null; // baseline ± 1 SD
  bandHigh: number | null;
  deviation: number | null; // restingHr − baseline
  elevated: boolean; // more than 2 SD and at least 3 bpm above baseline
}

export interface BedtimeConsistency {
  nights: number; // nights with sleep timing in the last 28 days
  meanBedtime: string; // "HH:MM"
  meanWake: string;
  sdMinutes: number; // bedtime spread
}

export interface MeanWithCi {
  mean: number;
  ciLow: number; // 95% interval (normal approximation)
  ciHigh: number;
  n: number;
}

export interface NextMorningGroup {
  group: "rest" | "easy" | "moderate" | "hard";
  loadRange: [number, number]; // TRIMP range of the days in this group
  days: number;
  restingHrDeviation: MeanWithCi | null; // bpm vs baseline, the next morning
  sleepHours: MeanWithCi | null; // the night that followed
  bodyBatteryHigh: MeanWithCi | null; // next day's Body Battery peak
}

export interface ReadinessComponent {
  key: "restingHr" | "sleep" | "bodyBattery" | "form";
  label: string;
  value: number;
  baseline: number;
  unit: string;
  z: number; // standardised so that positive = better recovered than usual
}

export interface Readiness {
  day: string; // the morning it describes
  score: number; // 0–100, 50 = your normal
  label: "Above your normal" | "Normal" | "Below your normal";
  components: ReadinessComponent[];
}

export interface RecoverySummary {
  restingHr: RestingHrBaselinePoint[]; // display window, oldest first
  bedtime: BedtimeConsistency | null;
  nextMorning: NextMorningGroup[];
  readiness: Readiness | null;
}

export interface GarminSyncResult {
  synced: number;
}

// ── Weekly review ────────────────────────────────────────────────────────────
// A condensed, week-by-week view of the Training and Recovery pages, built for
// Claude (apps/mcp-trainer `get_weekly_review`) to write coaching feedback from.
// Every figure comes from the same builders the pages use.

export interface WeeklyReviewLongRun {
  activityName: string;
  localDate: string;
  movingTimeS: number;
  distanceM: number;
  decouplingPct: number | null;
  paceFadePct: number | null;
}

export interface WeeklyReviewTraining {
  runCount: number;
  runDistanceM: number;
  activityCount: number; // every type
  movingTimeS: number; // every type
  load: number; // Banister TRIMP, summed
  monotony: number | null;
  strain: number | null;
  lowPct: number | null; // share of HR time in Z1+Z2
  moderatePct: number | null; // Z3
  highPct: number | null; // Z4+Z5
  polarizationIndex: number | null;
  medianEf: number | null; // aerobic runs ≥20 min
  z2PaceSecPerKm: number | null; // GAP pace while HR sat in Z2
  longRun: WeeklyReviewLongRun | null; // the week's longest qualifying long run
}

export interface WeeklyReviewRecovery {
  daysWithData: number; // Garmin days with any wellness reading
  restingHrMean: number | null;
  restingHrDeviationMean: number | null; // bpm vs the rolling 28-day baseline
  elevatedRestingHrDays: number; // > 2 SD and ≥ 3 bpm above baseline
  sleepHoursMean: number | null;
  bedtimeSdMinutes: number | null; // null under 3 nights with timing
  bodyBatteryHighMean: number | null;
  restStressPct: number | null; // share of monitored time Garmin classed as rest
}

export interface WeeklyReviewWeek {
  weekStart: string; // local Monday
  isPartialWeek: boolean;
  daysElapsed: number; // 7, or days so far in the current week
  training: WeeklyReviewTraining;
  recovery: WeeklyReviewRecovery;
}

export interface WeeklyReview {
  asOf: string; // YYYY-MM-DD, local
  weeks: number;
  current: TrainingLoadSummary["current"];
  phase: ChangePointSegment | null; // the current training phase (weekly-load level)
  weekly: WeeklyReviewWeek[]; // oldest first; the last entry is the current (partial) week
  readiness: Readiness | null;
  bedtime: BedtimeConsistency | null; // last 28 nights
  efficiency: { recentMedianEf: number | null; priorMedianEf: number | null; efChangePct: number | null };
  physiology: Pick<AthletePhysiology, "hrMax" | "hrRest" | "hrRestSource" | "zoneModel">;
  dataQuality: {
    insufficientHistory: boolean; // under 42 days — CTL still warming up
    hrCoveragePct7d: number | null; // activities with HR, last 7 days
    streamsCoveragePct: number | null; // activities in the window with stream metrics
    garminLatestDay: string | null;
    lastActivityDate: string | null; // newest activity across all history
  };
}

// ── Training-plan study (research Proposal 3) ───────────────────────────────
// Progress against the pre-registered "did I follow the plan?" criteria
// (research/proposals/03-plan-before-after.md, scored in
// research/goalsplit_research/study.py). The app shows progress mid-study;
// the study's own verdict comes from the Python follow-up.

export type PlanCriterionKey = "no_break" | "no_collapse" | "deloads" | "long_runs" | "quality" | "easy" | "build";

// met: already satisfied for good (or satisfied at the end of the study)
// on-track: currently satisfied, or still reachable with room to spare
// at-risk: still reachable, but only just
// missed: can no longer be satisfied
// pending: not measurable yet (e.g. build needs week 9)
export type PlanCriterionStatus = "met" | "on-track" | "at-risk" | "missed" | "pending";

export interface PlanCriterion {
  key: PlanCriterionKey;
  label: string;
  value: number | null; // the current count / share / ratio
  target: number;
  status: PlanCriterionStatus;
  detail: string; // e.g. "2 of 10 needed, 11 weeks left"
}

export interface PlanWeek {
  weekStart: string;
  weekNumber: number; // 1–13
  state: "complete" | "current" | "future";
  km: number;
  load: number; // TRIMP
  kmVsTrailing: number | null; // km ÷ mean of the previous 3 weeks; null when they were empty
  kind: "deload" | "collapse" | "normal" | null; // null for current/future weeks or no ratio
  weekendLongRun: boolean;
  quality: boolean;
  lowPct: number | null; // share of HR time in Z1–2
}

export interface PlanAdherence {
  study: { start: string; end: string; weeks: number; proposalUrl: string };
  asOf: string;
  weekNumber: number | null; // current study week (1–13); null before the start or after the end
  status: "not-started" | "in-progress" | "finished";
  criteria: PlanCriterion[];
  metOrOnTrack: number; // criteria currently met or on track
  requiredMin: number; // 6 of 7, with no_break required
  onTrack: boolean; // no_break not missed and metOrOnTrack ≥ requiredMin
  currentGapDays: number; // days since the last activity of any type
  weeks: PlanWeek[];
}

// A coaching note Claude saved for a week through the MCP `save_weekly_note` tool.
export interface WeeklyNote {
  weekStart: string; // the week the note reviews (local Monday)
  body: string; // markdown
  source: string;
  createdAt: string;
  updatedAt: string;
}
