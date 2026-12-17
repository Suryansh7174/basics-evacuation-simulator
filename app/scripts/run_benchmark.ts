import fs from 'node:fs';
import path from 'node:path';
import { BUNDLED_SCENARIOS } from '../src/scenarios/index.ts';
import {
  runAblationStudy,
  runMonteCarloSimulation,
  trialsToCSV,
} from '../src/engine/monteCarlo.ts';
import { AblationModeKey, MonteCarloResult } from '../src/engine/types.ts';

const TRIALS = 100;
const BASE_SEED = 202627;

function fmtP(p: number): string {
  if (p < 0.0001) return '<1e-4';
  return p.toFixed(4);
}

console.log(`BASICs Headless Monte Carlo Benchmark & 4-Mode Ablation (${TRIALS} paired trials/scenario)`);
console.log('='.repeat(98));

const results: MonteCarloResult[] = [];
let hasNaN = false;
let allBeatBaseline = true;
let kvSafeRate = 0;

for (const scenario of BUNDLED_SCENARIOS) {
  const res = runMonteCarloSimulation(scenario, {
    trialsCount: TRIALS,
    baseSeed: BASE_SEED,
  });
  results.push(res);

  const ablation = runAblationStudy(scenario, {
    trialsCount: TRIALS,
    baseSeed: BASE_SEED,
  });

  if (scenario.id === 'kv_school_campus') {
    kvSafeRate = res.dynamicSummary.meanSafeEvacRatePct;
  }

  for (const t of res.trials) {
    const vals = [
      t.safeEvacRatePct,
      t.t95Ticks,
      t.t95Seconds,
      t.t100Ticks,
      t.t100Seconds,
      t.peakBottleneckDensity,
      t.congestedAgentTicksPerAgent,
      t.meanStage1Ms,
      t.meanStage2Ms,
      t.meanStage3Ms,
    ];
    if (vals.some((v) => !Number.isFinite(v))) {
      hasNaN = true;
    }
  }

  const beatsT95 = res.dynamicSummary.meanT95 < res.staticSummary.meanT95;
  const beatsTrapped = res.dynamicSummary.meanTrappedCount <= res.staticSummary.meanTrappedCount;
  if (!beatsT95 || !beatsTrapped) {
    allBeatBaseline = false;
  }

  const tickSec = res.tickSeconds;
  console.log(
    `\nScenario: ${scenario.name} (${scenario.id}, mode=${scenario.hazardMode}, N=${scenario.defaultAgents}, cell=${res.cellSizeMeters}m, dt=${tickSec}s)`
  );
  console.log(
    `  Static Baseline | R95=${res.staticSummary.reached95Pct.toFixed(0)}% | T95=${res.staticSummary.meanT95.toFixed(1)}±${res.staticSummary.sdT95.toFixed(1)}t (${(res.staticSummary.meanT95 * tickSec).toFixed(1)}s, med=${res.staticSummary.medianT95Label}) | Safe=${res.staticSummary.meanSafeEvacRatePct.toFixed(2)}±${res.staticSummary.sdSafeEvacRatePct.toFixed(2)}% | Trapped=${res.staticSummary.meanTrappedCount.toFixed(2)}±${res.staticSummary.sdTrappedCount.toFixed(2)} | PeakRho=${res.staticSummary.meanPeakDensity.toFixed(3)}/m^2 | CongTicks/Ag=${res.staticSummary.meanCongestedAgentTicksPerAgent.toFixed(2)}`
  );
  console.log(
    `  BASICs Dynamic  | R95=${res.dynamicSummary.reached95Pct.toFixed(0)}% | T95=${res.dynamicSummary.meanT95.toFixed(1)}±${res.dynamicSummary.sdT95.toFixed(1)}t (${(res.dynamicSummary.meanT95 * tickSec).toFixed(1)}s, med=${res.dynamicSummary.medianT95Label}) | Safe=${res.dynamicSummary.meanSafeEvacRatePct.toFixed(2)}±${res.dynamicSummary.sdSafeEvacRatePct.toFixed(2)}% | Trapped=${res.dynamicSummary.meanTrappedCount.toFixed(2)}±${res.dynamicSummary.sdTrappedCount.toFixed(2)} | PeakRho=${res.dynamicSummary.meanPeakDensity.toFixed(3)}/m^2 | CongTicks/Ag=${res.dynamicSummary.meanCongestedAgentTicksPerAgent.toFixed(2)}`
  );
  console.log(
    `  Paired p-values | T95 p=${fmtP(res.pValueT95)} (${res.t95TimeReductionPct.toFixed(2)}% faster) | Safe p=${fmtP(res.pValueSafeEvac)} | Trapped p=${fmtP(res.pValueTrapped)} (${res.trappedReductionPct.toFixed(2)}% fewer) | CongTicks p=${fmtP(res.pValueCongestedTicks)} (${res.congestedTicksReductionPct.toFixed(2)}% lower)`
  );

  console.log('  4-Mode Ablation:');
  const modeOrder: AblationModeKey[] = ['static', 'hazard_only', 'crowd_only', 'dynamic'];
  for (const mk of modeOrder) {
    const s = ablation.summaries[mk];
    const pStr =
      mk === 'static'
        ? 'baseline'
        : `pT95=${fmtP(ablation.pValuesVsStatic[mk].pValueT95)}, pSafe=${fmtP(ablation.pValuesVsStatic[mk].pValueSafeEvac)}`;
    console.log(
      `    ${mk.padEnd(11)} | R95=${s.reached95Pct.toFixed(0).padStart(3)}% | T95=${s.meanT95.toFixed(1).padStart(5)}±${s.sdT95.toFixed(1).padStart(4)} (med=${s.medianT95Label.padStart(4)}) | Safe=${s.meanSafeEvacRatePct.toFixed(2)}% | Trapped=${s.meanTrappedCount.toFixed(2)} | PeakRho=${s.meanPeakDensity.toFixed(3)} | Cong=${s.meanCongestedAgentTicksPerAgent.toFixed(2)} | ${pStr}`
    );
  }
}

const csv = trialsToCSV(results);
const outPath = path.resolve(process.cwd(), 'benchmark_results.csv');
fs.writeFileSync(outPath, csv, 'utf8');

console.log('\n' + '='.repeat(98));
console.log(`Wrote ${results.reduce((acc, r) => acc + r.trials.length, 0)} rows to ${outPath}`);
console.log(`Zero NaN check: ${!hasNaN ? 'PASS' : 'FAIL'}`);
console.log(`KV School Campus Dynamic Safe Evac > 95%: ${kvSafeRate > 95 ? `PASS (${kvSafeRate.toFixed(2)}%)` : `FAIL (${kvSafeRate.toFixed(2)}%)`}`);
console.log(`Beats Static Baseline (T95 & Trapped): ${allBeatBaseline ? 'PASS' : 'FAIL'}`);

if (hasNaN || !allBeatBaseline || kvSafeRate <= 95) {
  process.exit(1);
}
