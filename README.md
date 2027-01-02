<p align="center">
  <img src=".github/assets/banner.svg" alt="BASICs - Bi-Layer Automata & Shortest-Path Intelligent Crowd Simulator" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/Suryansh7174/basics-evacuation-simulator/actions/workflows/ci.yml"><img src="https://github.com/Suryansh7174/basics-evacuation-simulator/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://doi.org/10.5281/zenodo.25763470"><img src="https://zenodo.org/badge/DOI/10.5281/zenodo.25763470.svg" alt="DOI" /></a>
  <img src="https://img.shields.io/badge/TypeScript_5.7-161b22?style=flat-square&logo=typescript&logoColor=c9a66b" alt="TypeScript" />
  <img src="https://img.shields.io/badge/React_19-161b22?style=flat-square&logo=react&logoColor=c9a66b" alt="React" />
  <img src="https://img.shields.io/badge/Vite_6-161b22?style=flat-square&logo=vite&logoColor=c9a66b" alt="Vite" />
  <img src="https://img.shields.io/badge/Tests_33_Passing-161b22?style=flat-square&logo=vitest&logoColor=c9a66b" alt="Vitest" />
</p>

<p align="center">
  An offline-first, zero-backend evacuation simulation engine, companion interactive guide, and reproducible benchmark suite built with <strong>Vite, React, TypeScript, HTML5 Canvas, and Web Workers</strong>.
</p>

## Live Deployments

- **Working Simulator Application:** [basics-app-deploy.vercel.app](https://basics-app-deploy.vercel.app/)
- **Project Guide & Interactive Docs:** [basics-escape.vercel.app](https://basics-escape.vercel.app/)

## Research Contribution

BASICs investigates whether coupling lightweight cellular automata (CA) hazard physics with periodically recomputed dynamic-weight reverse multi-source Dijkstra routing and an isotropic potential energy field (PEF) crowd CA improves comparative evacuation outcomes over static shortest-path wayfinding inside a single-file offline browser bundle.

## Architecture & Methodology

The simulation core (`app/src/engine/`) runs deterministically on a `60x40` lattice (`Delta x = 0.5 m`, `Delta t = 0.5 s/tick`, `maxTicks = 280` = `140 s`) using contiguous typed arrays (`Uint8Array`, `Int16Array`, `Int32Array`, `Float32Array`) and a 32-bit `Mulberry32` PRNG (`prng.ts`).

### Per-Tick Simulation Sequence (`simulation.ts`)

Each discrete tick executes three ordered computational steps, sharing one canonical 8-direction `NEIGHBORS` table, bounds checker, traversability function, diagonal corner rules, and exit-group clustering in [`app/src/engine/geometry.ts`](app/src/engine/geometry.ts):

1. **Hazard Cellular-Automata Update (`hazardCA.ts`)** - advances either persistent directional indoor fire/smoke spread (`h in [0, 1]` dimensionless intensity—not physical temperature, HRR, or toxic gas concentration; wind + slope + fuel) or discrete hydraulic-head flood runoff (`h in [0, 2.5 m]` depth; uniform rain + cell inflow - drainage).
   - **Diagonal wall rule for hazards (`AND`):** `isDiagonalBlockedForHazard` blocks diagonal flood/fire transfer only when *both* orthogonal corners are walls (sealed crease), allowing fluid/smoke to wrap around a single protruding pillar corner.
   - **Flood water accounting:** Under `rainRate = 0`, `inflowSource = 0`, `drainage = 0`, and depths strictly within `[0, 2.5 m]`, symmetric pairwise exchange conserves total depth up to floating-point rounding. Depths exceeding `MAX_FLOOD_DEPTH = 2.5 m` or dropping below `0` are clamped and tracked via the optional `FloodMassAccounting` record (`clippedOverCap`, `clampedBelowZero`, `rainAdded`, `inflowAdded`, `drainRemoved`).
2. **Periodically Scheduled Dynamic Routing Recomputation (`dynamicRouter.ts`)** - supports five explicit routing policies (`RoutingPolicy` in `types.ts`):
   - `legacy_static` (`static`): `t = 0` geometric Dijkstra (`ignoreDynamicWeights: true`, `ignoreClosedAndHazard: true`), ignoring `lambda`, `mu`, `h >= hCrit`, closed doors, and closed exits/shelters. Retained for backward comparison against `v1.2.0`.
   - `static_closure_aware`: `t = 0` Dijkstra (`lambda = 0, mu = 0`), respecting `t = 0` closed doors/exits and `t = 0` lethal hazards (`h >= hCrit`), with no mid-run replanning.
   - `replan_on_closure`: `lambda = 0, mu = 0`, replanning only when a door or exit/shelter closure state changes (`scheduledClosures` / live toggle).
   - `periodic_zero_weight`: `lambda = 0, mu = 0`, periodic `k`-tick replanning + closure-change replanning respecting closed doors/exits and `h >= hCrit` without graded hazard/crowd penalties.
   - `dynamic`: periodic `k`-tick recomputation (scenario default `rerouteInterval`: `k = 5` ticks / `2.5 s` on `kv_school_campus`, `odisha_flood_ward`, and all three unseen `v1.3.0` test layouts; `k = 4` ticks / `2.0 s` on `crowd_hall`) + immediate `dirtyRoute` recomputation on hazard/closure edits, using `w(v->u, t) = delta_vu + lambda * h_u(t) + mu * rho_u(t)` via `isCellTraversable`. Routing uses current snapshots and does **not** forecast future hazard spread.
3. **Composite Potential-Field Calculation & Crowd Movement (`pefCrowd.ts`)** - combines the active exit field with local hazard/crowd repulsion (`alpha`, `beta`), 3x3 smoothed density (`walkable_only` default: divides patch occupant sum by walkable patch area `walkableCells * 0.25 m^2`, avoiding wall dilution at doorways; `fixed_3x3` `2.25 m^2` retained as selectable A/B mode), and continuous `moveBudget` tracking for `sqrt(2)` diagonal-step isotropy across all eight Moore directions.
   - **Diagonal wall rule for agents (`OR`):** `isDiagonalBlockedForAgent` blocks diagonal movement (and dynamic routing) whenever *either* orthogonal corner is a wall, preventing corner clipping.
   - **Emergency escape restrictions:** When overtaken (`h >= hCrit`), agents still respect walls, closed doors, closed exits/shelters, diagonal corner restrictions, and occupied non-exit cells.
   - **Termination & Unresolved Agents:** `SimulationInstance` halts cleanly when all agents are resolved (`evacuated` / `trapped`) or when `tick >= maxTicks` (`time_limit`), reporting remaining `unresolvedCount` (`active`) agents explicitly rather than dropping them.

### Separate Research & Utility Modules

Outside the per-tick simulation loop, the repository includes two standalone modules:

- **Monte Carlo Experiment Runner (`app/src/engine/monteCarlo.ts`, `app/scripts/`)** - executes paired-seed trials headlessly or via Web Workers, reporting completed vs. incomplete counts, observation limits (`maxTicks`), capped/restricted means (`RMST`), and completed-only means (`meanT95CompletedOnly`, `meanT100CompletedOnly`).
- **Offline CV Floorplan Scanner (`app/src/scenarios/imageMapImporter.ts`)** - provides a `360x240 -> 60x40` Bradley-Roth integral-image + Sobel + HSV + BFS floorplan importer for converting raster drawings into simulation layouts.
- **Scenario Validation (`app/src/scenarios/schema.ts`)** - preserves full flood depths `[0, 2.5 m]` on export/import round-trips and validates integer counts, nonnegative Dijkstra weights, hazard bounds by mode, coordinate bounds, optional `inflowEdges`/`ignitionZones`/`maxTicks`, and layout reachability.
- **Documentation Asset Audit (`docs-site/ASSETS_INVENTORY.md`)** - `docs-site/index.html` references 14 active files in `fonts/` and `images/`; the unused generic template kit `docs-site/assets/` (1,594 files, 32.94 MB) was removed to keep the repository and Zenodo archive lean and avoid bundling unreferenced third-party assets.

### Performance-Claim Scope

In the committed reference benchmark (`app/benchmark_results.csv`, 300 dynamic + 300 static runs on the reference laptop):

- **Dynamic mode (`n = 300`):** mean per-tick headless compute (`stage1 + stage2 + stage3`) is **`0.3982 ms/tick`** (median `0.3786`, p95 `0.5375`, max `0.7732`; per-scenario means: KV School `0.4358 ms`, Odisha Ward `0.3430 ms`, Crowd Hall `0.4158 ms`).
- **Static mode (`n = 300`):** mean per-tick headless compute is **`0.3477 ms/tick`** (median `0.3389`, p95 `0.5023`, max `0.6959`).

These timings are **hardware-dependent headless engine averages** excluding Canvas rendering, Web Worker IPC, and browser frame scheduling. They do not guarantee sub-millisecond end-to-end latency on all devices or CPUs.

## Repository Structure

| Directory | Description |
| :--- | :--- |
| `app/` | Vite + React + TypeScript simulation engine, 33-test Vitest suite (`16` engine + `17` regression), benchmark, verification-standard, `v1.3.0` & portable `v1.4.0` (`run_v14_experiments.ts --out-dir`) experiment scripts, and `benchmark_results.csv` (600 runs). |
| `data/` | Core 3,600 supplementary CSVs, `v1.3.0` extension CSVs, synthetic verification CSVs, `CHECKSUMS.sha256` (`31` tracked artifacts), plus `data/v14/` containing the `6,000` `v1.4.0` simulation runs using matched seed sets, `v14_standards_and_flow.json`, and `data/v14/CHECKSUMS.sha256` (`9` tracked artifacts). |
| `analysis/` | Python statistical analysis (`survival_analysis.py`, portable `analyze_v14.py`), figure generator (`generate_figures.py`), dataset validator (`validate_datasets.py`), strict manifest verifier (`verify_checksums.py` supporting `--verify` and `--v14 --verify`), deterministic reproduction comparator (`compare_reproduction.py`), standalone R cross-check (`crosscheck_r_survival.R` + `compare_r_crosscheck.py`), unit/regression tests (`test_statistics.py`), `survival_stats.json`, `v14_summary_stats.json`, `dataset_audit.json`, CSV tables, and Figures 3-7 + `fig_v14_*.png`. |
| `validation/` | External simulator comparison runner (`jupedsim_compare.py` using `JuPedSim 1.4.3`). |
| `supplementary/` | `PRE_REGISTRATION_v1.3.0.md`, `REPRODUCTION_GUIDE.md`, `DATA_DICTIONARY.md`, `ENVIRONMENT.md`, `AUDIT_REPORT.md` (historical `v1.2.0`/`v1.3.0` core-dataset audit; distinct from the `v1.4.2` release attachment `SUPPLEMENT_ENGINEERING_AUDIT.md`), `RELEASE_NOTES_v1.3.0.md`, `RELEASE_NOTES_v1.4.0.md`, `RELEASE_NOTES_v1.4.2.md`, canonical `v1.2.0` reproduction record `full_reproduction_audit_addcffd.json`, and R cross-check records (`r_survival_crosscheck.json`, `r_session_info.txt`). |
| `docs-site/` | Static interactive documentation site deployed at `basics-escape.vercel.app`. |
| `video/` | HyperFrames 90-second product demo, editable GSAP/HTML scene compositions, narration script, and synchronized `.srt` subtitles. |
| `.github/workflows/` | Automated CI (`ci.yml`) and manually triggered clean-clone full reproduction workflows (`full-reproduction.yml` and `full-reproduction-v14.yml`). |

## Experimental Design & Research Data

### Experimental Datasets (4,200 Execution Rows)

- `app/benchmark_results.csv` - 600 reference simulation runs (100 matched seed pairs `S1` x 2 routing modes x 3 synthetic scenarios).
- `data/ablation_5mode.csv` - 1,500 five-mode component ablation runs (3 scenarios x 100 `S1` seeds x 5 modes).
- `data/sweep_reroute_k.csv` - 360 reroute interval sensitivity runs (`k` in `{1, 2, 5, 10, 20, 40}`, 20 `S1` seeds/scenario).
- `data/sweep_crowd_N.csv` - 540 occupant scalability runs (`N` in `{50, 100, 150, 200, 300, 400}`, 15 `S1` seeds/scenario x 2 modes).
- `data/sweep_lambda_mu.csv` - 300 routing parameter sensitivity runs (KV School 5x4 `(lambda, mu)` grid, 15 `S1` seeds/cell).
- `data/val_holdout_seeds.csv` - 900 held-out random-seed robustness runs (3 scenarios x 100 disjoint `S2` seeds x 3 arms).
- `data/v13_fair_baselines.csv` - 1,500 fair-baseline decomposition runs across all 5 `RoutingPolicy` strategies (`legacy_static`, `static_closure_aware`, `replan_on_closure`, `periodic_zero_weight`, `dynamic`) on the 3 original scenarios (`S1`, `walkable_only`).
- `data/v13_unseen_layouts.csv` - 1,500 **post-fix** test runs (`supplementary/PRE_REGISTRATION_v1.3.0.md`, frozen universal parameters `lambda=18, mu=1.2, k=5`, `S2`, zero post-hoc retuning) rerun after fixing cardinal step-efficiency scoring in `pefCrowd.ts` (so it is no longer untouched pre-registration confirmatory evidence).
- `data/v13_density_ab.csv` - 1,200 paired density-normalization A/B runs (`fixed_3x3` vs. `walkable_only`, 3 scenarios x 100 `S1` seeds x `{static_closure_aware, dynamic}`).
- `data/v13_verification_standards.csv`, `data/v13_flow_density.csv`, `data/v13_jupedsim_comparison.csv`, & `data/v13_basics_zero_hazard.csv` - verification-standard checks citing exact verified sections of **NIST TN 1822** (`Sec. 3.1.1-3.1.5`) & **IMO MSC.1/Circ.1533** (**Annex 3, Appendix 2**, ship tests explicitly noted as adapted to building grids), fundamental corridor/bottleneck comparison against **Weidmann (1993)** and **Seyfried et al. (arXiv:0810.1945)**, and 10-seed zero-hazard comparison against **JuPedSim `1.4.3`** (`CollisionFreeSpeedModel`).
- `data/val_flood_ca_200ticks.csv` (22 rows), `data/val_cv_synthetic.csv` (8 rows, closed border), & `data/val_cv_open_doorway_synthetic.csv` (4 rows, open doorways with `100.0%` BFS reachability) - **internal synthetic verification** checks for Flood CA hydrostatic mass conservation and `360x240 -> 60x40` CV thresholding (not empirical physical validation).

The core 4,200 simulation CSV executions comprise **3,425 unique seed-parameter configurations** and **775 repeated cross-table executions** (600 shared between `benchmark_results.csv` and `ablation_5mode.csv`, 40 default `k=5` runs, 90 default-`N` runs, and 45 `(lambda, mu)` overlaps at `(22, 1.5)`, `(0, 1.5)`, and `(22, 0)`). These are execution records, not 4,200 independent observations. The unit of statistical inference is strictly the individual **simulation run**, never pooled agents within a run.

### Parameter Provenance (`lambda`, `mu`, `k`)

- **Scenario defaults (Table III):** KV School (`lambda=22, mu=1.5, k=5`), Odisha Ward (`lambda=11, mu=1.4, k=5`), and Crowd Hall (`lambda=20, mu=0.8, k=4`) were hand-chosen during initial `v1.0` authoring; **no tuning script or optimization log exists in the repository for these values**.
- **Universal shared vector:** `alpha=7.5, beta=0.55, lambda=18.0, mu=1.2, hCrit=0.70, k=5` was introduced in `v1.2.0` (`run_supplementary_experiments.ts`, informed by the KV School `(lambda, mu)` and `k` sweeps on `S1`) as a fixed heuristic compromise across the 3 original scenarios — not cross-validated on an unseen tuning split.

### Fair Baselines, Post-Fix Unseen Layouts, Standards & JuPedSim Findings (`v1.3.0`)

- **Original 3 scenarios vs. fair baselines (`v13_fair_baselines.csv`, no scheduled closures):** `static_closure_aware` and `replan_on_closure` match bit-for-bit on `odisha_flood_ward`, `crowd_hall`, and all evacuation counts / survival % / `T95` / `T100` across all three scenarios (`89.61%`, `92.97%`, `95.28%` safe), differing only slightly in `congested_agent_ticks_per_agent` on `8/100` `kv_school_campus` seeds (`23.53` vs. `23.52`, max diff `0.035`). On **Crowd Hall**, `dynamic` is **slower than `periodic_zero_weight`** (`RMST95 = 77.88 t / 38.94 s`, `KM med 78.0 [77, 78]` vs. `73.95 t / 36.98 s`, `KM med 74.0 [73, 74]`), trading `+3.93 t` of congestion-avoidance detour (`Cong = 12.38` vs. `14.42`) for `99.98%` vs. `99.89%` safe.
- **Post-fix unseen test layouts (`v13_unseen_layouts.csv`, rerun after `pefCrowd.ts` cardinal fix):**
  - `phc_clinic_fire_test` (delayed East gate closure at `tick=16`): `dynamic` (`98.32%` safe, `85.0%` R95, `125.09t`, `0.00%` unresolved) outperforms `static_closure_aware` (`66.94%` safe, `0.0%` R95, `280.00t`, `8.16%` unresolved; `Delta Safe = +31.38 pp`), **`replan_on_closure`** (`93.75%` safe, `52.0%` R95, `186.46t`, `1.21%` unresolved; **`Delta Safe = +4.58 pp [3.40, 5.83]`, `Delta RMST95 = +61.37t [46.10, 77.39]`**), and `periodic_zero_weight` (`96.56%` safe, `69.0%` R95, `157.64t`).
  - `hostel_corridor_fire_test` (no mid-run closures; `static_closure_aware` and `replan_on_closure` match on survival/evacuation/time and differ by `<= 0.05` in `congested_agent_ticks_per_agent` on `20/100` seeds, both rounding to `16.08`): `dynamic` (`95.17%` safe, `78.0%` R95, `113.52t`) outperforms `static_closure_aware` / `replan_on_closure` (`91.97%` safe, `42.0%` R95, `186.24t`; `Delta Safe = +3.20 pp [2.67, 3.75]`, `Delta RMST95 = +72.72t [53.53, 92.56]`, `rank_biserial_t95 = +0.534 [0.287, 0.729]`), and beats `periodic_zero_weight` slightly on safety (`+1.01 pp [0.79, 1.25]` vs. `94.16%`), while vs. `periodic_zero_weight` the mean `RMST95` difference (`+4.79 [-1.17, +12.80]` ticks, identical `KM med = 75.0` t) has an **opposite-sign rank-biserial correlation `r = -0.365 [-0.624, -0.110]`** (Wilcoxon `p = 0.0074`, meaning `periodic_zero_weight` finishes `T95` faster on most paired seeds while `dynamic` has `3` fewer `280`-tick timeouts).
  - `coastal_bazaar_flood_test` (`t=0` shutter closure): `dynamic` (`100.00%` safe, `100.0%` R95, `83.04t`) beats `static_closure_aware` / `replan_on_closure` (`96.25%` safe, `86.0%` R95, `107.11t`; `Delta Safe = +3.75 pp [3.51, 4.02]`) and `periodic_zero_weight` (`96.62%` safe, `92.0%` R95, `94.81t`), with higher mild congestion (`11.62` vs. `10.67`/`10.76`).
- **NIST TN 1822 / IMO MSC.1/Circ.1533 (reported by distinct test: `5/7` pass, `2/7` fail):** After fixing spurious diagonal zig-zags in `pefCrowd.ts`, BASICs **passes** cardinal walking speed (`25.0 s / 1.000 m/s`), diagonal isotropy (`1.010 m/s`), `90 deg` corner navigation (`20/20`, `0` violations), response delay (`early = 0, 10/10`), and `Verif.4.1` exit availability (1 distinct test across `static_closure_aware` stall vs `replan_on_closure`/`dynamic` redirect); it **fails** unthrottled 1 m doorway max flow (`6.667 p/s` vs `<= 1.33 p/s`) and exit-halving ratio (`1.07x` vs `~2x`), overestimating Weidmann corridor specific flow (`1.59-1.97` vs `1.03-1.22 p/s/m`), Seyfried `1.9 w` bottleneck scaling (`1.56-5.97` vs `0.95-4.75 p/s`), and clearing `3.40x` faster than `JuPedSim 1.4.3` on zero-hazard Crowd Hall (`mean T95 = 37.15 s` vs `126.22 s`).

### Statistical Analysis

- `analysis/validate_datasets.py` - validates core and `v1.3.0` schemas, dataset-specific parameters, physical conservation (`E + T + U == N`), tick-second consistency, completion flags vs. `tau = 280`, JSON `exit_group_counts`, seed-set disjointness (`S1` vs `S2`), cross-dataset consistency, effective configuration accounting, and synthetic verification datasets (`analysis/dataset_audit.json`).
- `analysis/survival_analysis.py` - labels confirmatory vs. exploratory suites, reports `unresolved_count`/`unresolved_pct`, computes run-level RMST95, RMST100, Kaplan-Meier medians with cloglog Greenwood 95% CIs, paired bootstrap 95% CIs, rank-biserial correlations (`rank_biserial_paired()`), Cohen's `dz`, exact McNemar tests, exact sign/Wilcoxon tests on paired restricted endpoints, paired event-order chi-square, TOST equivalence, Holm-Bonferroni corrections, and `v1.2.0`-vs-`v1.3.0` Table IV deltas (`analysis/survival_stats.json`, `analysis/table_*.csv`).
- `analysis/generate_figures.py` - reproduces Figures 3-7 in `analysis/figures/` purely from source CSVs.
- `analysis/verify_checksums.py` - enforces strict SHA-256 manifest verification across all `31` tracked artifacts (complete coverage, no duplicates, no unexpected paths, LF-normalized text hashing; never auto-regenerates in CI).
- `analysis/compare_reproduction.py` - compares regenerated CSVs against committed baselines while separating deterministic simulation columns from host-dependent `mean_stage*_ms` timings.
- `analysis/test_statistics.py` - statistical, validator, synthetic-check, manifest-integrity, R tolerance/baseline-comparison, and table-to-JSON consistency unit tests (`21` tests).

## Reproducibility & CI Workflows

```bash
# 1. TypeScript engine tests, build, and synthetic verification check
cd app
npm ci
npm test
npm run build
npx tsx scripts/run_synthetic_verification.ts

# 2. Optional full dataset regeneration (4,200 simulation rows)
# npm run benchmark && npx tsx scripts/run_supplementary_experiments.ts

# 3. Python validation, statistical analysis, figures, tests, and strict checksum check
cd ..
python -m venv .venv
# Activate .venv, then:
pip install -r analysis/requirements.txt
python analysis/validate_datasets.py
python analysis/survival_analysis.py
python analysis/generate_figures.py
python -m unittest discover -s analysis -p "test_*.py" -v
python analysis/verify_checksums.py --verify
```

- **Automated CI (`.github/workflows/ci.yml`)** runs `build-and-test` (including deterministic synthetic CV/Flood CSV verification) and `python-reproducibility` (dataset validation, survival analysis, figure regeneration, unit tests, automated R `survival::survfit` cross-check with `TOL = 1e-12`, strict JSON/metadata checks, and `verify_checksums.py --verify`).
- **Full Clean-Clone Reproduction (`.github/workflows/full-reproduction.yml`)** is a manually triggered (`workflow_dispatch`) workflow that regenerates all 4,200 simulation rows plus all three synthetic verification CSVs (`val_cv_synthetic.csv`, `val_cv_open_doorway_synthetic.csv`, `val_flood_ca_200ticks.csv`), compares deterministic fields separately from host-dependent `mean_stage*_ms` timings, runs the full Python suite and pinned R `survival::survfit` cross-check (`baseline_match: true`, `TOL = 1e-12`), and uploads a machine-readable `full-reproduction-audit` JSON artifact. **Canonically verified on `Suryansh7174/basics-evacuation-simulator` `v1.2.0` target commit `addcffd`** (GitHub Actions run [`52566706489`](https://github.com/Suryansh7174/basics-evacuation-simulator/actions/runs/52566706489)): `all_deterministic_fields_matched: true` across all **4,234 rows** ([`supplementary/full_reproduction_audit_addcffd.json`](supplementary/full_reproduction_audit_addcffd.json)). Earlier runs on `7283da7` ([`52545404372`](https://github.com/Suryansh7174/basics-evacuation-simulator/actions/runs/52545404372)) and fork `8433e82` ([`52529854504`](https://github.com/ByteBySway/basics-evacuation-simulator/actions/runs/52529854504), `4,230` rows) are retained in `supplementary/` as historical provenance.

See [`supplementary/REPRODUCTION_GUIDE.md`](supplementary/REPRODUCTION_GUIDE.md), [`supplementary/DATA_DICTIONARY.md`](supplementary/DATA_DICTIONARY.md), [`supplementary/ENVIRONMENT.md`](supplementary/ENVIRONMENT.md), and [`supplementary/AUDIT_REPORT.md`](supplementary/AUDIT_REPORT.md) for full details.

## Limitations & Validation Scope

All benchmark evacuation layouts, flood-conservation checks, and computer-vision test cases are **synthetic**. Fire intensity (`h in [0, 1]`) is **dimensionless**, flood runoff is a simplified discrete hydraulic-head CA, and dynamic Dijkstra routing uses current snapshots without forecasting future hazard spread. Verification tests against NIST TN 1822 / IMO MSC.1/Circ.1533, Weidmann / Seyfried fundamental-diagram bounds, and JuPedSim `1.4.3` demonstrate that the unthrottled CA model overestimates congested corridor/bottleneck specific flow and is **not** calibrated for life-safety engineering certification or real-world building code compliance. Results represent comparative algorithmic routing behavior under the specified simulation assumptions.

## License, Archival & Citation

- **Software License:** [MIT License](LICENSE) (`Copyright (c) 2026 Suryansh Kabisatpathy and Swayangjeet Nayak`).
- **Dataset & Figure License:** [CC-BY-4.0](DATA_LICENSE) (`Creative Commons Attribution 4.0 International`, `Copyright (c) 2026 Suryansh Kabisatpathy and Swayangjeet Nayak`) applies to generated datasets (`data/`, `app/benchmark_results.csv`), tables/audit records (`analysis/*.csv`, `analysis/*.json`), figures (`analysis/figures/`), and `supplementary/` documentation. Third-party assets used in the `video/` HyperFrames pipeline (including GSAP `3.15.0` under the GreenSock Standard License and SIL OFL 1.1 fonts) are documented separately in [`video/assets/THIRD_PARTY_LICENSES.md`](video/assets/THIRD_PARTY_LICENSES.md). Note: `.zenodo.json` retains `license: "MIT"` at the top level for the software deposit, with dual licensing explicitly stated in both `description` and `notes` (for strict single-license indexing per DOI, authors may optionally archive the dataset package separately as a `CC-BY-4.0` Zenodo dataset deposit).
- **Citation & Permanent Archive:** See [`CITATION.cff`](CITATION.cff) and [`.zenodo.json`](.zenodo.json). Latest release [`v1.4.2`](https://github.com/Suryansh7174/basics-evacuation-simulator/releases/tag/v1.4.2) (tag commit `1511a95`, clean-clone reproduction run [`53295882242`](https://github.com/Suryansh7174/basics-evacuation-simulator/actions/runs/53295882242)) is archived on Zenodo under version DOI [`10.5281/zenodo.25898037`](https://doi.org/10.5281/zenodo.25898037) (containing the single tagged source snapshot `Suryansh7174/basics-evacuation-simulator-v1.4.2.zip`, `44.2 MB`; the manuscript PDF, source bundle, and `SUPPLEMENT_ENGINEERING_AUDIT.md` are attached directly on GitHub Release `v1.4.2`). Note: `CITATION.cff` on `main` (PR #37, `fabe465`) records `10.5281/zenodo.25898037`; the snapshotted copy inside tag `v1.4.2` retains the concept DOI because the version DOI is minted upon release publication. Prior releases [`v1.4.1`](https://github.com/Suryansh7174/basics-evacuation-simulator/releases/tag/v1.4.1) (`0f245ed`, DOI [`10.5281/zenodo.25894867`](https://doi.org/10.5281/zenodo.25894867)), [`v1.4.0`](https://github.com/Suryansh7174/basics-evacuation-simulator/releases/tag/v1.4.0) (`4ff18f8`, DOI [`10.5281/zenodo.25890542`](https://doi.org/10.5281/zenodo.25890542)), [`v1.3.0`](https://github.com/Suryansh7174/basics-evacuation-simulator/releases/tag/v1.3.0) (`2467964`, DOI [`10.5281/zenodo.25781840`](https://doi.org/10.5281/zenodo.25781840)), and [`v1.2.0`](https://github.com/Suryansh7174/basics-evacuation-simulator/releases/tag/v1.2.0) (`addcffd`, DOI [`10.5281/zenodo.25763471`](https://doi.org/10.5281/zenodo.25763471)) remain preserved. Use concept DOI [`10.5281/zenodo.25763470`](https://doi.org/10.5281/zenodo.25763470) to cite all software versions.
- **Preprint (Frozen `v1.2.0` Manuscript):** Published on Zenodo (`v1.2.0-preprint`, documenting `10.5281/zenodo.25763471`) under version DOI [`10.5281/zenodo.25766453`](https://doi.org/10.5281/zenodo.25766453) (concept DOI [`10.5281/zenodo.25766452`](https://doi.org/10.5281/zenodo.25766452)).
