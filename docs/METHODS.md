# Methods

How every metric in GoalSplit is calculated, what it assumes, and where it can mislead.
The models are established ones from the sports-science literature (references at the
end), applied to one athlete's Strava and Garmin data. Implementation lives in
[`apps/api/src/lib/`](../apps/api/src/lib/).

- [Data and preprocessing](#data-and-preprocessing)
- [Heart-rate zones](#heart-rate-zones)
- [Grade-adjusted pace](#grade-adjusted-pace)
- [Training load](#training-load)
- [Volume](#volume)
- [Intensity distribution](#intensity-distribution)
- [Aerobic efficiency](#aerobic-efficiency)
- [Long runs](#long-runs)
- [Change-point detection](#change-point-detection)
- [Race predictions](#race-predictions)
- [Recovery](#recovery)
- [Run classification](#run-classification)
- [Fitness snapshot](#fitness-snapshot)
- [Context and confounders](#context-and-confounders)
- [Known limitations](#known-limitations)
- [References](#references)

---

## Data and preprocessing

| Source | What it provides |
|---|---|
| Strava activity summaries | Date, duration, distance, elevation gain, average/max HR, the athlete's own workout tag (race / long run / workout) |
| Strava streams | Second-by-second time, distance, heart rate, grade, altitude, moving flag, device temperature |
| Garmin Personal API | Daily resting HR, all-day max and min HR, sleep, stress, Body Battery, steps (HRV where the watch records it) |

Each activity's streams are reduced once to a compact summary, which every analysis
below reads instead of the raw streams:

- **HR histogram:** for each whole bpm, the seconds spent there (including stops), plus
  moving seconds, distance and grade-adjusted distance at that bpm.
- **Quarter splits:** the run cut into four equal slices of moving time, each with
  moving time, distance, grade-adjusted distance and time-weighted average HR.

Cleaning rules:

- Gaps of more than 30 s between samples are treated as auto-pause or recording gaps and dropped.
- HR samples outside 30–230 bpm are treated as sensor dropouts and ignored.
- Stopped time (Strava's `moving` flag) counts towards HR load, because HR stays up at a
  traffic light. It doesn't count towards pace.
- Indoor runs with no distance stream get the summary distance spread evenly over moving time.

## Heart-rate zones

**HRmax** is the highest heart rate ever recorded, across Strava activities and Garmin
all-day monitoring. It's a field estimate, not a lab test, and a single sensor spike
would inflate it.

**HRrest** is the median Garmin resting HR over the 90 days up to the latest reading. Garmin reports a "resting" HR even on days the watch was barely worn (e.g. 148 bpm on
a day whose minimum was 101), so a day's value is only kept with at least 12 hours of
wear, within 10 bpm of that day's minimum, and at most 100 bpm.
The median keeps one bad night from shifting every zone. Without Garmin data it
defaults to 60 bpm, and the app says so.

Five zones, at floors of 0 / 60 / 70 / 80 / 90 % of intensity:

| Zone | Label | Intensity |
|---|---|---|
| Z1 | Recovery | < 60 % |
| Z2 | Aerobic | 60–70 % |
| Z3 | Tempo | 70–80 % |
| Z4 | Threshold | 80–90 % |
| Z5 | Max | ≥ 90 % |

With a Garmin resting HR, intensity is **% of heart-rate reserve (Karvonen)**:
`HR = HRrest + pct × (HRmax − HRrest)`. Without one, it's **% of HRmax**. Karvonen is
more individual because it accounts for the athlete's resting HR, not just their peak.

These are generic bands, not zones anchored to measured lactate or ventilatory thresholds.

## Grade-adjusted pace

**GAP** expresses a run's pace as the equivalent effort on flat ground. Each metre is
weighted by the metabolic cost of running at that gradient, relative to running on the
flat. The cost curve comes from Minetti et al. (2002), in J/kg/m for gradient *i*
(rise ÷ run):

```
C(i) = 155.4i⁵ − 30.4i⁴ − 43.3i³ + 46.3i² + 19.5i + 3.6
GAP distance = distance × C(i) / C(0)
```

A 10 % climb counts about 1.66 flat metres per metre. A gentle descent counts less than
one. Grades are clamped to ±45 %, the range the curve was fit on.

The grade comes from Strava's smoothed grade stream, or else from altitude over a
roughly 10-sample window. GAP only applies to runs. Strava's own GAP uses a different
model, calibrated on HR data and flatter on descents, so the two numbers won't match exactly.

## Training load

### TRIMP (Banister)

The **training impulse** is the load of one session, from heart rate and duration.
It's summed per second from the HR histogram:

```
TRIMP = Σ minutes × HRr × a·e^(k·HRr)      HRr = (HR − HRrest) / (HRmax − HRrest)
```

| | a | k |
|---|---|---|
| Men (and the default when sex is unknown) | 0.64 | 1.92 |
| Women | 0.86 | 1.67 |

The exponential reflects blood lactate rising steeply with intensity, so ten minutes
near max counts far more than ten easy minutes. Sex comes from the Strava athlete profile.

Activities with only a summary average HR (no streams) use the same formula on that
average. That underestimates interval sessions, so the app reports how many days were
scored this way. Activities with no HR at all score zero and count against **HR coverage**.

### Fitness, fatigue and form (ATL / CTL / TSB)

This is Banister's fitness–fatigue impulse-response model, in the form popularised by
Coggan. Daily TRIMP (rest days included as zero) feeds two exponentially weighted averages:

| Term | Meaning | Time constant |
|---|---|---|
| **CTL**, chronic training load ("fitness") | Long-run average daily load | 42 days |
| **ATL**, acute training load ("fatigue") | Recent daily load | 7 days |
| **TSB**, training stress balance ("form") | Yesterday's CTL − yesterday's ATL | — |

```
CTL_t = CTL_{t−1} + (load_t − CTL_{t−1}) × (1 − e^(−1/42))
```

ATL uses the same update with 7 days. The model runs over the full history, so values
inside the display window start from the right place. The first ~42 days after the
first activity are flagged as warm-up.

Reading form:
- Positive: fresh, typically a taper or rest.
- −10 to −30: a productive training load.
- Persistently below −30: accumulating fatigue.

**Ramp rate** is the change in CTL over the last 7 days.

### Acute:chronic workload ratio (EWMA)

**ACWR** = acute load ÷ chronic load, using the exponentially weighted version
(Williams et al., 2017) with λ = 2/(N+1), N = 7 and 28 days. Unlike the older
rolling-average version, the acute window isn't contained in the chronic one, so the
two aren't mathematically coupled, and recent days carry more weight.

Bands (Gabbett, 2016):

| Band | ACWR |
|---|---|
| Undertraining | < 0.8 |
| Sweet spot | 0.8–1.3 |
| Caution | 1.3–1.5 |
| High risk | > 1.5 |

The link between ACWR and injury is contested (Impellizzeri et al., 2020). Treat it as
a description of how fast load is changing, not as an injury predictor.

### Monotony and strain (Foster)

```
Monotony = mean daily load ÷ SD of daily load   (over a Mon–Sun week, rest days as zero)
Strain   = weekly load × monotony
```

Monotony rises when every day looks the same. Foster (1998) found that high load
combined with monotony above about 2 preceded illness and overtraining. Monotony is
undefined (shown as —) when every day is identical, for example a full rest week.

## Volume

Weekly distance and time by activity type, and the raw average run pace. Raw pace
mixes easy days, workouts and hilly routes, so it mostly tracks *what kind* of running
was done. Use [aerobic efficiency](#aerobic-efficiency) for a like-for-like fitness trend.

## Intensity distribution

This shows how training time splits across intensities. The five HR zones collapse
into Seiler's three-zone model:

| 3-zone | 5-zone | Rough meaning |
|---|---|---|
| Low | Z1 + Z2 | Below the first threshold — conversational |
| Moderate | Z3 | Between thresholds — "comfortably hard" |
| High | Z4 + Z5 | Above the second threshold |

Seiler's zones are defined by ventilatory or lactate thresholds, which this data
doesn't include, so the mapping is an approximation.

**Polarization index** (Treff et al., 2019), with each zone as a fraction of total time:

```
PI = log10( (low / moderate) × high × 100 )
```

PI is undefined when moderate or high time is zero. Each week gets a profile:

| Profile | Rule |
|---|---|
| Polarized | PI > 2 and low > high > moderate |
| Pyramidal | Low is the largest share, but not polarized |
| Threshold-heavy | Moderate is the largest share |
| High-intensity dominant | High is the largest share |

Weeks with under 30 minutes of HR data aren't labelled. The chart is 100 % stacked, so
weeks of different volume compare on distribution alone.

## Aerobic efficiency

### Efficiency factor

```
EF = grade-adjusted speed (m/min) ÷ average HR (bpm)
```

EF measures how much speed each heartbeat buys (after Friel). Rising EF at the same
kind of effort is the clearest sign of improving aerobic fitness that doesn't need a
race. The trend uses **aerobic runs only** (easy, recovery and long; see
[run classification](#run-classification)) of 20+ minutes, shown as a 28-day rolling
median. Single runs vary with terrain, weather, sleep and fatigue; the median smooths
that out. The headline compares the median of the last 28 days with the 28 days before.

### Pace at fixed heart rate

This is grade-adjusted pace for all the time HR sat inside Z2, pooled per week across
every run. It answers "how fast is my easy effort?" without needing whole runs to be
easy. Weeks with under 10 minutes in the band are left blank.

### Aerobic decoupling (Pa:HR)

```
Decoupling = (EF_first half − EF_second half) / EF_first half × 100
```

Halves are by moving time, on grade-adjusted pace. A positive value means HR drifted
up, or pace dropped, relative to the first half. Under about 5 % is well coupled (Friel).
Over about 10 % means the effort outran current aerobic fitness, or heat or dehydration
played a part. It's computed for runs of 20+ minutes.

## Long runs

**Long run definition:** 90+ minutes, *or* any run the athlete tagged *Long Run* on
Strava, *or* the week's longest run if it's 60+ minutes and not a workout. The last
condition stops a tempo run in a light week from skewing the durability figures. For
each one:

| Metric | Definition |
|---|---|
| Drift | Aerobic decoupling, as above |
| Fade | Last-quarter GAP pace vs first-quarter, %. Positive = slowed down |
| HR rise | Last-quarter average HR minus first-quarter, bpm |
| Week % | The run's share of that week's run distance |
| Temp | Mean device temperature |

**Durability** bins the long runs by duration (60–90, 90–120, 120–150, 150+ min) and
takes the median drift and fade in each bin. Rising medians across bins show where
aerobic durability currently runs out, which is the limiter for marathon-distance racing.

## Change-point detection

Trend lines invite eyeballing. Change-point detection instead asks whether a series
*shifted level* by more than its normal week-to-week noise, and if so, when. It runs on
three weekly series:

| Series | What a shift means |
|---|---|
| Weekly load (last 52 complete weeks) | A new **training phase**: build, peak, taper or a break |
| Weekly median EF of aerobic runs | A step in aerobic fitness |
| Weekly Z2 pace | A step in easy-effort speed (lower s/km = faster) |

**Method:** exact penalised segmentation of the mean. It's optimal partitioning
(Jackson et al., 2005), the exact search that PELT (Killick et al., 2012) speeds up by
pruning. With at most ~52 weekly points the exhaustive search is instant, so no pruning
is needed. The series is split into segments that minimise

```
Σ_segments Σ (z − segment mean)²  +  β × (number of segments)
```

- `z` is the series divided by a robust noise estimate: the median absolute deviation of
  week-to-week differences, scaled to an SD and divided by √2. Using differences means
  the level shifts being searched for barely inflate the noise estimate.
- `β = 3·ln(n)` is a conservative, MBIC-style penalty. A shift has to clearly exceed the
  noise to be reported.
- Segments must be at least **3 weeks** long. That stops single weeks from becoming phases.
- Before segmenting, each week is clipped to within 3 noise SDs of a centred 5-week
  running median. One-off weeks (a race, an illness, ten minutes in the HR band) can't
  drag a short segment's mean, while genuine shifts lasting 3+ weeks pass through.
  Reported means come from the clipped series.

Each change is reported as the first week of the new level, the means before and
after, and the percentage change. Weeks with no data are skipped rather than treated as
zero, except for load, where a zero week is real.

## Race predictions

The Records page predicts 5K, 10K, half-marathon and marathon times from the
athlete's recent road races.

**Which races count.** Runs tagged *Race* on Strava that are road races at a genuine
effort:

- not hilly (under 15 m of climbing per km)
- at most 43 km
- average HR at least 80% of HRmax (when recorded)

Trail and ultra events are excluded, since VDOT assumes flat road racing.

**Distance and time come from the title first.** GPS routinely reads courses a few
percent long, so:

- **Distance:** the distance written in the title ("10k", "half", "marathon",
  "parkrun"), else the standard distance if GPS is within ±6% of one, else GPS.
- **Time:** an official time in brackets in the title, e.g. "Pisa 10k (44:25)", else
  moving time.

**Current level.** Each race is converted to Daniels' VDOT (Daniels & Gilbert,
1979), the VO₂max implied by the performance:

```
VDOT = VO₂(pace) / fraction of VO₂max sustainable for that duration
VO₂(v) = −4.60 + 0.182258·v + 0.000104·v²            (v in m/min)
fraction = 0.8 + 0.1894393·e^(−0.012778·t) + 0.2989558·e^(−0.1932605·t)   (t in min)
```

The current level is the **median** VDOT of road races in the last 180 days. Median,
not best: the best recent race backtested as consistently optimistic (predictions
3.8% too fast). With no race in that window, the most recent race stands in, and the
page says the prediction reflects fitness on that date.

**Predicted time.** The time at each distance that gives the same VDOT, found by
bisection.

**Adjusted for your record.** VDOT tables assume a typical speed–endurance balance.
Each past race is predicted from only the races before it. The mean log ratio of
actual to predicted time at that distance band (≤7.5 km, 10 km, half to 30 km,
marathon) becomes a correction:

```
adjustment = exp( mean(ln(actual / predicted)) × n / (n + 1) )
```

The `n / (n + 1)` factor shrinks the correction towards zero, so a single race can
only move the prediction halfway. The adjusted column only appears where the athlete
has history at that distance, and shows how many races it rests on.

**Typical error.** The mean absolute error of those race-by-race backtests, shown
next to the predictions. The full backtest table is on the page, too.

**Development and limits.**
- The rules were developed and backtested in `research/`.
- With about 12–15 races, the alternatives tried all land within noise of each
  other: best vs median vs most recent race as the level, a personal Riegel exponent,
  and per-distance calibration. Typical error was 6–8%.
- A personal Riegel exponent estimated from race pairs didn't help, because the pairs
  are mostly 5K–10K, where pacing falls off normally; it can't see an endurance
  falloff past the half marathon.
- Marathon adjustments rest on very few races, and the page says so.

## Recovery

Garmin's all-day data (resting HR, sleep, Body Battery, stress) comes from the
Garmin Personal API. Every recovery measure is judged against the athlete's **own**
recent history, not population norms.

**Resting HR against baseline.** For each day, the baseline is the mean resting HR of
the previous 28 days, needing at least 7 values. The normal range is the baseline ± 1
SD. A morning is flagged **elevated** when it's more than 2 SD *and* at least 3 bpm
above baseline. The 3 bpm floor stops a very stable baseline from flagging trivial
wobble. A raised resting HR against your own norm is a well-established early sign of
accumulated fatigue or oncoming illness.

**Sleep.** Stages (deep, REM, light, awake) and bed and wake times come straight from
Garmin. Bedtime consistency is the mean and SD of bedtimes over the last 28 nights,
needing at least 5. Bedtimes are measured from noon, so 23:30 and 00:30 average to
midnight rather than midday.

**After a hard day.** Training days are ranked by TRIMP and split into equal thirds:
easy, moderate and hard. Ranking keeps the thirds equal even when many days share a
load. For each group, plus rest days, the table averages the *next* morning's resting
HR deviation from baseline, the following night's sleep, and the next day's Body
Battery peak. Each mean comes with a 95% interval (normal approximation) and its n.
This is descriptive and observational: hard days also tend to fall on particular
weekdays and before particular events.

**Readiness score.** A transparent replacement for Garmin's Training Readiness, which
the Forerunner 55 doesn't compute. For the latest morning with data, up to four
components are converted to z-scores, with the sign chosen so that positive means
better recovered than usual:

| Component | Compared with | Direction |
|---|---|---|
| Resting HR | its 28-day baseline and SD | lower is better |
| Last night's sleep | the previous 28 nights (5+ needed) | more is better |
| Body Battery peak | the previous 28 days (7+ needed) | higher is better |
| Form (TSB) | the previous 90 days (7+ needed) | higher (fresher) is better |

Each z is clamped to ±3, and the score is `50 + 10 × mean(z)`, clamped to 0–100.
**50 is a typical day for this athlete.** At 60 or above it reads "Above your normal",
at 40 or below "Below your normal". It needs at least two components. Every component
is shown with its value and baseline, so the score can be checked, not just trusted.
It describes how today compares with your norm; it doesn't prescribe training, and it
hasn't yet been validated against performance (a candidate for `research/`).

## Run classification

Each run gets a class so the trends compare like with like. The athlete's own Strava
tag always wins. Otherwise:

1. **Long:** 90+ minutes.
2. **Workout:** at least 15 % of HR time in Z4 or above (intervals), *or* at least half
   of it in Z3 or above (tempo and progression runs).
3. **Long:** the week's longest run, if it's 60+ minutes and not a workout.
4. **Recovery:** average HR below Z2 and under 50 minutes.
5. **Easy:** any other run with HR data.
6. **Unknown:** no HR data. Without HR, a workout can't be ruled out, so the week's
   longest 60+ minute run still counts as long.

Runs with at least 15 m of climbing per km are also flagged **hilly**.

## Fitness snapshot

The dashboard's at-a-glance check on a training block
([`fitness-snapshot.ts`](../apps/api/src/lib/fitness-snapshot.ts)). Every marker compares
the **last 28 days with the 28 before**, the same split the efficiency trend uses, and
shows a 12-week sparkline (the current, partial week is the highlighted point). Nothing
in it is a new model. It pools the stream summaries described above.

| Marker | Definition | Verdict from |
|---|---|---|
| Weekly volume | Mean run km over the last 4 complete weeks vs the 4 before. Weeks before the first activity count as missing, not 0 km | None: more isn't always better |
| Fitness (CTL) | Current CTL, its 7-day ramp, TSB and the ACWR band | None (the ACWR band carries the risk reading) |
| Resting HR | Mean of the last 7 days vs the mean of the 28 days before. Needs 3 and 7 mornings | Lower = better; ±1 bpm is steady |
| Easy run HR | Easy and recovery runs of 20+ min with HR, pooled by time: average HR and GAP pace | EF of the pooled runs |
| Aerobic pace (Z2) | GAP pace for all time with HR in Z2, every run pooled. Needs 10+ min in the band in each window | Faster = better |
| Threshold pace (Z4) | As Z2 pace, for HR in Z4 | Faster = better |
| Long run HR | Long runs (definition above), pooled as for easy runs, plus the latest long run's distance, pace and drift | EF of the pooled runs |

**Verdicts.** *Improving*, *Steady* or *Slipping*. EF and pace changes under ±1.5 % read
as steady, about the run-to-run noise in either. Easy and long runs need at least two runs
in each window, or the values are shown with no verdict. HR on its own gets no verdict,
because it moves with pace: a faster easy run at the same HR is an improvement, and EF
(speed per heartbeat) captures that.

**Threshold pace is a trend, not a race pace.** It pools time spent in Z4 wherever it
happened. In interval sessions HR lags the effort, so recovery jogs that start in Z4 pull
the figure slower than true threshold pace. The bias is similar from week to week, so the
direction is meaningful even though the absolute pace is conservative. Z4 is 80–90 % of
HR reserve, an approximation of lactate threshold rather than a tested one.

## Context and confounders

- **Terrain:** handled by GAP in every pace and efficiency figure.
- **Session type:** handled by run classification. Efficiency trends exclude workouts and races.
- **Temperature:** heat raises HR at a given pace (cardiovascular drift), which would
  make summer EF look like lost fitness. Over aerobic runs with a temperature reading,
  an ordinary-least-squares model is fitted:

  ```
  EF = b0 + b1·days + b2·temperature
  ```

  The time term absorbs genuine fitness change, so the seasons can't masquerade as a
  temperature effect. `b2` is reported as % of mean EF per °C, and a
  temperature-adjusted EF line puts every run at the sample's median temperature. The
  model is only fitted with 15+ runs and at least 2 °C of spread. Its R² is shown so a
  weak fit is visible.

  The temperature comes from the watch's sensor, which reads warm from body heat, so it
  works as a *relative* measure. Historical weather data for each run's time and place
  would be better. That's listed under future additions.

## Known limitations

- HRmax and HRrest are field estimates. Every HR-based metric shifts if they're off.
- Wrist optical HR lags and can lock onto cadence. A bad HR trace distorts that run's
  TRIMP, zones and decoupling.
- Without Garmin, HRrest is a 60 bpm default and zones are %-of-max.
- The fitness–fatigue time constants (7 and 42 days) are population conventions, not
  fitted to this athlete.
- Treat ACWR bands and Foster's monotony threshold as descriptive, not predictive.
- Change-point detection assumes weeks are independent around their segment mean. Weekly
  load is autocorrelated (training builds gradually), which makes the difference-based
  noise estimate run low, so gradual ramps can split into more phases than a coach
  would draw.
- Everything is one athlete's data: these are within-person trends, not generalisable findings.

## References

- Banister, E. W. (1991). Modeling elite athletic performance. In *Physiological Testing of Elite Athletes*. Human Kinetics.
- Daniels, J., & Gilbert, J. (1979). *Oxygen Power: Performance Tables for Distance Runners.*
- Foster, C. (1998). Monitoring training in athletes with reference to overtraining syndrome. *Medicine & Science in Sports & Exercise*, 30(7), 1164–1168.
- Friel, J. *The Triathlete's Training Bible* / TrainingPeaks articles on efficiency factor and aerobic decoupling.
- Gabbett, T. J. (2016). The training–injury prevention paradox. *British Journal of Sports Medicine*, 50(5), 273–280.
- Jackson, B., et al. (2005). An algorithm for optimal partitioning of data on an interval. *IEEE Signal Processing Letters*, 12(2), 105–108.
- Killick, R., Fearnhead, P., & Eckley, I. A. (2012). Optimal detection of changepoints with a linear computational cost. *Journal of the American Statistical Association*, 107(500), 1590–1598.
- Impellizzeri, F. M., et al. (2020). Acute:chronic workload ratio: conceptual issues and fundamental pitfalls. *International Journal of Sports Physiology and Performance*, 15(6), 907–913.
- Karvonen, M. J., Kentala, E., & Mustala, O. (1957). The effects of training on heart rate. *Annales Medicinae Experimentalis et Biologiae Fenniae*, 35(3), 307–315.
- Minetti, A. E., et al. (2002). Energy cost of walking and running at extreme uphill and downhill slopes. *Journal of Applied Physiology*, 93(3), 1039–1046.
- Seiler, S., & Kjerland, G. Ø. (2006). Quantifying training intensity distribution in elite endurance athletes. *Scandinavian Journal of Medicine & Science in Sports*, 16(1), 49–56.
- Treff, G., et al. (2019). The polarization-index: a simple calculation to distinguish polarized from non-polarized training intensity distributions. *Frontiers in Physiology*, 10, 707.
- Williams, S., et al. (2017). Better way to determine the acute:chronic workload ratio? *British Journal of Sports Medicine*, 51(3), 209–210.
