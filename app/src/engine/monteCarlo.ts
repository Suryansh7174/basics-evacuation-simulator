import {
  AblationModeKey,
  AblationStudyResult,
  CellType,
  GRID_HEIGHT,
  GRID_WIDTH,
  HazardPoint,
  ModeSummaryStats,
  MonteCarloResult,
  RoutingMode,
  ScenarioDefinition,
  SimulationParams,
  TrialResult,
} from './types.ts';
import { SeededRNG } from './prng.ts';
import { SimulationInstance, generateAgentSpawns } from './simulation.ts';
import { createGridStateFromScenario } from '../scenarios/schema.ts';

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export interface MonteCarloOptions {
  trialsCount: number;
  baseSeed?: number;
  paramsOverride?: Partial<SimulationParams>;
  maxTicks?: number;
  onProgress?: (completed: number, total: number) => void;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

export function meanAndSd(values: number[]): { mean: number; sd: number } {
  const n = values.length;
  if (n === 0) return { mean: 0, sd: 0 };
  let sum = 0;
  for (let i = 0; i < n; i++) sum += values[i];
  const mean = sum / n;
  if (n === 1) return { mean, sd: 0 };
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - mean;
    sq += d * d;
  }
  return { mean, sd: Math.sqrt(sq / (n - 1)) };
}

function logGamma(z: number): number {
  const cof = [
    76.18009172947146, -86.50532032941677, 24.01409824083091,
    -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5,
  ];
  let x = z;
  let y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) {
    y += 1;
    ser += cof[j] / y;
  }
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

function betacf(a: number, b: number, x: number): number {
  const MAXIT = 200;
  const EPS = 3e-10;
  const FPMIN = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/** Paired two-tailed Student's t-test p-value across matched trials. */
export function pairedTTestPValue(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 1;
  const diffs: number[] = [];
  for (let i = 0; i < n; i++) diffs.push(xs[i] - ys[i]);
  const { mean, sd } = meanAndSd(diffs);
  if (sd <= 1e-12) {
    return Math.abs(mean) <= 1e-12 ? 1 : 0;
  }
  const tAbs = Math.abs(mean) / (sd / Math.sqrt(n));
  const df = n - 1;
  const x = df / (df + tAbs * tAbs);
  const p = regularizedIncompleteBeta(x, df / 2, 0.5);
  return Math.max(0, Math.min(1, p));
}

function summarizeTrialSubset(
  subset: TrialResult[],
  mode: RoutingMode,
  ablationMode: AblationModeKey | undefined,
  maxTicks: number
): ModeSummaryStats {
  const n = subset.length || 1;
  const t95Arr = subset.map((t) => t.t95Ticks);
  const t100Arr = subset.map((t) => t.t100Ticks);
  const t95Sorted = [...t95Arr].sort((a, b) => a - b);
  const t100Sorted = [...t100Arr].sort((a, b) => a - b);

  const reached95Count = subset.filter((t) => t.reached95).length;
  const reached100Count = subset.filter((t) => t.reached100).length;
  const reached95Pct = (reached95Count / n) * 100;
  const reached100Pct = (reached100Count / n) * 100;

  const t95Stats = meanAndSd(t95Arr);
  const t100Stats = meanAndSd(t100Arr);
  const safeStats = meanAndSd(subset.map((t) => t.safeEvacRatePct));
  const trappedStats = meanAndSd(subset.map((t) => t.trappedCount));
  const densityStats = meanAndSd(subset.map((t) => t.peakBottleneckDensity));
  const congStats = meanAndSd(subset.map((t) => t.congestedAgentTicksPerAgent));

  const medianT95 = percentile(t95Sorted, 0.5);
  const medianT100 = percentile(t100Sorted, 0.5);
  const medianT95Label = reached95Pct < 50 ? `>${maxTicks}` : medianT95.toFixed(1);
  const medianT100Label = reached100Pct < 50 ? `>${maxTicks}` : medianT100.toFixed(1);

  let sumS1 = 0;
  let sumS2 = 0;
  let sumS3 = 0;
  for (const r of subset) {
    sumS1 += r.meanStage1Ms;
    sumS2 += r.meanStage2Ms;
    sumS3 += r.meanStage3Ms;
  }

  return {
    mode,
    ablationMode,
    trials: subset.length,
    reached95Pct,
    reached100Pct,
    meanT95: t95Stats.mean,
    sdT95: t95Stats.sd,
    medianT95,
    medianT95Label,
    p95T95: percentile(t95Sorted, 0.95),
    meanT100: t100Stats.mean,
    sdT100: t100Stats.sd,
    medianT100Label,
    meanSafeEvacRatePct: safeStats.mean,
    sdSafeEvacRatePct: safeStats.sd,
    meanTrappedCount: trappedStats.mean,
    sdTrappedCount: trappedStats.sd,
    meanPeakDensity: densityStats.mean,
    sdPeakDensity: densityStats.sd,
    meanCongestedAgentTicksPerAgent: congStats.mean,
    sdCongestedAgentTicksPerAgent: congStats.sd,
    meanStage1Ms: sumS1 / n,
    meanStage2Ms: sumS2 / n,
    meanStage3Ms: sumS3 / n,
  };
}

function pickTrialIgnitions(
  scenario: ScenarioDefinition,
  rng: SeededRNG
): HazardPoint[] {
  const zones = scenario.ignitionZones;
  if (zones && zones.length > 0) {
    const picked = zones[rng.nextInt(0, zones.length - 1)];
    const jitterX = Math.max(1, Math.min(GRID_WIDTH - 2, picked.x + rng.nextInt(-1, 1)));
    const jitterY = Math.max(1, Math.min(GRID_HEIGHT - 2, picked.y + rng.nextInt(-1, 1)));
    return [{ x: jitterX, y: jitterY, intensity: rng.nextRange(0.85, 1.0) }];
  }

  return scenario.initialHazards.map((h) => ({
    x: Math.max(1, Math.min(GRID_WIDTH - 2, h.x + rng.nextInt(-2, 2))),
    y: Math.max(1, Math.min(GRID_HEIGHT - 2, h.y + rng.nextInt(-2, 2))),
    intensity: Math.max(0.7, Math.min(1.0, h.intensity)),
  }));
}

function runSingleModeTrial(
  scenario: ScenarioDefinition,
  mode: RoutingMode,
  ablationMode: AblationModeKey,
  trialIndex: number,
  seed: number,
  params: SimulationParams,
  spawns: { x: number; y: number; speed: number; reactionDelay: number }[],
  ignitions: HazardPoint[],
  maxTicks: number
): TrialResult {
  const sim = new SimulationInstance(
    scenario,
    mode,
    seed,
    params,
    spawns,
    ignitions
  );

  let s1Total = 0;
  let s2Total = 0;
  let s3Total = 0;
  let ticksRun = 0;

  while (ticksRun < maxTicks && !sim.isComplete) {
    const tel = sim.step();
    s1Total += tel.stage1Ms;
    s2Total += tel.stage2Ms;
    s3Total += tel.stage3Ms;
    ticksRun++;
  }

  const denom = Math.max(1, ticksRun);
  const totalAgents = sim.agents.length;
  const safeRate = totalAgents > 0 ? (sim.evacuatedCount / totalAgents) * 100 : 100;
  const tickSec = scenario.tickSeconds ?? 0.5;
  const t95Ticks = sim.t95Tick ?? maxTicks;
  const t100Ticks = sim.t100Tick ?? maxTicks;

  return {
    trial: trialIndex + 1,
    seed,
    scenarioId: scenario.id,
    mode,
    ablationMode,
    agentsTotal: totalAgents,
    evacuatedCount: sim.evacuatedCount,
    trappedCount: sim.trappedCount,
    safeEvacRatePct: safeRate,
    t95Ticks,
    t100Ticks,
    t95Seconds: t95Ticks * tickSec,
    t100Seconds: t100Ticks * tickSec,
    reached95: sim.t95Tick !== null,
    reached100: sim.t100Tick !== null,
    peakBottleneckDensity: sim.peakBottleneckDensity,
    congestedAgentTicksPerAgent: sim.lastTelemetry.congestedAgentTicksPerAgent,
    meanStage1Ms: s1Total / denom,
    meanStage2Ms: s2Total / denom,
    meanStage3Ms: s3Total / denom,
  };
}

function buildTrialSetup(
  scenario: ScenarioDefinition,
  baseGrid: ReturnType<typeof createGridStateFromScenario>,
  agentCount: number,
  seed: number
) {
  const trialRng = new SeededRNG(seed ^ 0x517cc1b7);
  const ignitions = pickTrialIgnitions(scenario, trialRng);

  const trialGrid = createGridStateFromScenario(scenario);
  for (const ig of ignitions) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = ig.x + dx;
        const ny = ig.y + dy;
        if (nx >= 0 && nx < GRID_WIDTH && ny >= 0 && ny < GRID_HEIGHT) {
          const idx = ny * GRID_WIDTH + nx;
          if (trialGrid.cellType[idx] !== CellType.WALL) {
            trialGrid.hazard[idx] = Math.max(trialGrid.hazard[idx], ig.intensity);
          }
        }
      }
    }
  }
  const spawns = generateAgentSpawns(
    trialGrid.hazard.some((h) => h >= 0.3) ? trialGrid : baseGrid,
    agentCount,
    seed
  );
  return { ignitions, spawns };
}

export function runMonteCarloSimulation(
  scenario: ScenarioDefinition,
  options: MonteCarloOptions
): MonteCarloResult {
  const start = nowMs();
  const trialsCount = Math.max(1, Math.round(options.trialsCount));
  const baseSeed = options.baseSeed ?? 202607;
  const params: SimulationParams = {
    ...scenario.defaultParams,
    ...options.paramsOverride,
  };
  params.agentCount = Math.max(50, Math.min(400, Math.round(params.agentCount)));
  const maxTicks = options.maxTicks ?? scenario.maxTicks ?? 280;
  const cellSizeMeters = scenario.cellSizeMeters ?? 0.5;
  const tickSeconds = scenario.tickSeconds ?? 0.5;

  const baseGrid = createGridStateFromScenario(scenario);
  const trials: TrialResult[] = [];
  const staticTrials: TrialResult[] = [];
  const dynamicTrials: TrialResult[] = [];

  for (let i = 0; i < trialsCount; i++) {
    const seed = (baseSeed + i * 7919) >>> 0;
    const { ignitions, spawns } = buildTrialSetup(scenario, baseGrid, params.agentCount, seed);

    const staticRes = runSingleModeTrial(
      scenario,
      'static',
      'static',
      i,
      seed,
      { ...params, lambda: 0, mu: 0 },
      spawns,
      ignitions,
      maxTicks
    );
    const dynamicRes = runSingleModeTrial(
      scenario,
      'dynamic',
      'dynamic',
      i,
      seed,
      params,
      spawns,
      ignitions,
      maxTicks
    );

    staticTrials.push(staticRes);
    dynamicTrials.push(dynamicRes);
    trials.push(staticRes, dynamicRes);

    if (options.onProgress) {
      options.onProgress(i + 1, trialsCount);
    }
  }

  const staticSummary = summarizeTrialSubset(staticTrials, 'static', 'static', maxTicks);
  const dynamicSummary = summarizeTrialSubset(dynamicTrials, 'dynamic', 'dynamic', maxTicks);

  const t95Reduction =
    staticSummary.meanT95 > 0
      ? ((staticSummary.meanT95 - dynamicSummary.meanT95) / staticSummary.meanT95) * 100
      : 0;
  const t100Reduction =
    staticSummary.meanT100 > 0
      ? ((staticSummary.meanT100 - dynamicSummary.meanT100) / staticSummary.meanT100) * 100
      : 0;
  const trappedReduction =
    staticSummary.meanTrappedCount > 0
      ? ((staticSummary.meanTrappedCount - dynamicSummary.meanTrappedCount) /
          staticSummary.meanTrappedCount) *
        100
      : 0;
  const densityReduction =
    staticSummary.meanPeakDensity > 0
      ? ((staticSummary.meanPeakDensity - dynamicSummary.meanPeakDensity) /
          staticSummary.meanPeakDensity) *
        100
      : 0;
  const congestedTicksReduction =
    staticSummary.meanCongestedAgentTicksPerAgent > 0
      ? ((staticSummary.meanCongestedAgentTicksPerAgent -
          dynamicSummary.meanCongestedAgentTicksPerAgent) /
          staticSummary.meanCongestedAgentTicksPerAgent) *
        100
      : 0;

  return {
    scenarioId: scenario.id,
    scenarioName: scenario.name,
    hazardMode: scenario.hazardMode,
    cellSizeMeters,
    tickSeconds,
    trialsCount,
    baseSeed,
    params,
    staticSummary,
    dynamicSummary,
    t95TimeReductionPct: t95Reduction,
    t100TimeReductionPct: t100Reduction,
    trappedReductionPct: trappedReduction,
    densityReductionPct: densityReduction,
    congestedTicksReductionPct: congestedTicksReduction,
    pValueT95: pairedTTestPValue(
      staticTrials.map((r) => r.t95Ticks),
      dynamicTrials.map((r) => r.t95Ticks)
    ),
    pValueSafeEvac: pairedTTestPValue(
      staticTrials.map((r) => r.safeEvacRatePct),
      dynamicTrials.map((r) => r.safeEvacRatePct)
    ),
    pValueTrapped: pairedTTestPValue(
      staticTrials.map((r) => r.trappedCount),
      dynamicTrials.map((r) => r.trappedCount)
    ),
    pValueCongestedTicks: pairedTTestPValue(
      staticTrials.map((r) => r.congestedAgentTicksPerAgent),
      dynamicTrials.map((r) => r.congestedAgentTicksPerAgent)
    ),
    trials,
    elapsedMs: nowMs() - start,
  };
}

/**
 * 4-Mode Ablation Study across matched seeds:
 * (1) Static Baseline (lambda=0, mu=0)
 * (2) Hazard-Only Dynamic (lambda>0, mu=0)
 * (3) Crowd-Only Dynamic (lambda=0, mu>0)
 * (4) Full BASICs Dynamic (lambda>0, mu>0)
 */
export function runAblationStudy(
  scenario: ScenarioDefinition,
  options: MonteCarloOptions
): AblationStudyResult {
  const start = nowMs();
  const trialsCount = Math.max(1, Math.round(options.trialsCount));
  const baseSeed = options.baseSeed ?? 202607;
  const params: SimulationParams = {
    ...scenario.defaultParams,
    ...options.paramsOverride,
  };
  params.agentCount = Math.max(50, Math.min(400, Math.round(params.agentCount)));
  const maxTicks = options.maxTicks ?? scenario.maxTicks ?? 280;
  const cellSizeMeters = scenario.cellSizeMeters ?? 0.5;
  const tickSeconds = scenario.tickSeconds ?? 0.5;

  const baseGrid = createGridStateFromScenario(scenario);
  const buckets: Record<AblationModeKey, TrialResult[]> = {
    static: [],
    hazard_only: [],
    crowd_only: [],
    dynamic: [],
  };

  for (let i = 0; i < trialsCount; i++) {
    const seed = (baseSeed + i * 7919) >>> 0;
    const { ignitions, spawns } = buildTrialSetup(scenario, baseGrid, params.agentCount, seed);

    buckets.static.push(
      runSingleModeTrial(
        scenario,
        'static',
        'static',
        i,
        seed,
        { ...params, lambda: 0, mu: 0 },
        spawns,
        ignitions,
        maxTicks
      )
    );
    buckets.hazard_only.push(
      runSingleModeTrial(
        scenario,
        'dynamic',
        'hazard_only',
        i,
        seed,
        { ...params, mu: 0 },
        spawns,
        ignitions,
        maxTicks
      )
    );
    buckets.crowd_only.push(
      runSingleModeTrial(
        scenario,
        'dynamic',
        'crowd_only',
        i,
        seed,
        { ...params, lambda: 0 },
        spawns,
        ignitions,
        maxTicks
      )
    );
    buckets.dynamic.push(
      runSingleModeTrial(
        scenario,
        'dynamic',
        'dynamic',
        i,
        seed,
        params,
        spawns,
        ignitions,
        maxTicks
      )
    );
  }

  const summaries: Record<AblationModeKey, ModeSummaryStats> = {
    static: summarizeTrialSubset(buckets.static, 'static', 'static', maxTicks),
    hazard_only: summarizeTrialSubset(buckets.hazard_only, 'dynamic', 'hazard_only', maxTicks),
    crowd_only: summarizeTrialSubset(buckets.crowd_only, 'dynamic', 'crowd_only', maxTicks),
    dynamic: summarizeTrialSubset(buckets.dynamic, 'dynamic', 'dynamic', maxTicks),
  };

  const compareVsStatic = (key: Exclude<AblationModeKey, 'static'>) => ({
    pValueT95: pairedTTestPValue(
      buckets.static.map((r) => r.t95Ticks),
      buckets[key].map((r) => r.t95Ticks)
    ),
    pValueSafeEvac: pairedTTestPValue(
      buckets.static.map((r) => r.safeEvacRatePct),
      buckets[key].map((r) => r.safeEvacRatePct)
    ),
    pValueTrapped: pairedTTestPValue(
      buckets.static.map((r) => r.trappedCount),
      buckets[key].map((r) => r.trappedCount)
    ),
    pValueCongestedTicks: pairedTTestPValue(
      buckets.static.map((r) => r.congestedAgentTicksPerAgent),
      buckets[key].map((r) => r.congestedAgentTicksPerAgent)
    ),
  });

  return {
    scenarioId: scenario.id,
    scenarioName: scenario.name,
    hazardMode: scenario.hazardMode,
    cellSizeMeters,
    tickSeconds,
    trialsCount,
    maxTicks,
    summaries,
    pValuesVsStatic: {
      hazard_only: compareVsStatic('hazard_only'),
      crowd_only: compareVsStatic('crowd_only'),
      dynamic: compareVsStatic('dynamic'),
    },
    elapsedMs: nowMs() - start,
  };
}

export function trialsToCSV(results: MonteCarloResult[]): string {
  const header = [
    'scenario_id',
    'trial',
    'seed',
    'mode',
    'agents_total',
    'evacuated_count',
    'trapped_count',
    'safe_evac_rate_pct',
    't95_ticks',
    't95_seconds',
    't100_ticks',
    't100_seconds',
    'reached_95',
    'reached_100',
    'peak_bottleneck_density_agents_m2',
    'congested_agent_ticks_per_agent',
    'mean_stage1_ms',
    'mean_stage2_ms',
    'mean_stage3_ms',
  ].join(',');

  const lines = [header];
  for (const res of results) {
    for (const row of res.trials) {
      lines.push(
        [
          row.scenarioId,
          row.trial,
          row.seed,
          row.mode,
          row.agentsTotal,
          row.evacuatedCount,
          row.trappedCount,
          row.safeEvacRatePct.toFixed(2),
          row.t95Ticks,
          row.t95Seconds.toFixed(1),
          row.t100Ticks,
          row.t100Seconds.toFixed(1),
          row.reached95 ? 'true' : 'false',
          row.reached100 ? 'true' : 'false',
          row.peakBottleneckDensity.toFixed(4),
          row.congestedAgentTicksPerAgent.toFixed(4),
          row.meanStage1Ms.toFixed(4),
          row.meanStage2Ms.toFixed(4),
          row.meanStage3Ms.toFixed(4),
        ].join(',')
      );
    }
  }
  return lines.join('\n') + '\n';
}
