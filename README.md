<p align="center">
  <img src=".github/assets/banner.svg" alt="BASICs - Bi-Layer Automata & Shortest-Path Intelligent Crowd Simulator" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/Suryansh7174/basics-evacuation-simulator/actions/workflows/ci.yml"><img src="https://github.com/Suryansh7174/basics-evacuation-simulator/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/TypeScript_5.7-161b22?style=flat-square&logo=typescript&logoColor=c9a66b" alt="TypeScript" />
  <img src="https://img.shields.io/badge/React_19-161b22?style=flat-square&logo=react&logoColor=c9a66b" alt="React" />
  <img src="https://img.shields.io/badge/Vite_6-161b22?style=flat-square&logo=vite&logoColor=c9a66b" alt="Vite" />
  <img src="https://img.shields.io/badge/Tests_27_Passing-161b22?style=flat-square&logo=vitest&logoColor=c9a66b" alt="Vitest" />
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

1. **Hazard Cellular-Automata Update (`hazardCA.ts`)** - advances either persistent directional indoor fire/smoke spread (`h in [0, 1]` dimensionless intensity; wind + slope + fuel) or discrete hydraulic-head flood runoff (`h in [0, 2.5 m]` depth; uniform rain + cell inflow - drainage).
   - **Diagonal wall rule for hazards (`AND`):** `isDiagonalBlockedForHazard` blocks diagonal flood/fire transfer only when *both* orthogonal corners are walls (sealed crease), allowing fluid/smoke to wrap around a single protruding pillar corner.
   - **Flood water accounting:** Under `rainRate = 0`, `inflowSource = 0`, `drainage = 0`, and depths strictly within `[0, 2.5 m]`, symmetric pairwise exchange conserves total depth up to floating-point rounding. Depths exceeding `MAX_FLOOD_DEPTH = 2.5 m` or dropping below `0` are clamped and tracked via the optional `FloodMassAccounting` record (`clippedOverCap`, `clampedBelowZero`, `rainAdded`, `inflowAdded`, `drainRemoved`).
2. **Periodically Scheduled Dynamic Routing Recomputation (`dynamicRouter.ts`)** - when `routingMode === 'dynamic'` and either `tick % rerouteInterval === 0` (default `k = 4` or `5`) or a live hazard/exit edit sets `dirtyRoute`, recomputes the exit-distance field using **periodically recomputed snapshot-based dynamic-weight reverse multi-source Dijkstra routing** on a preallocated typed-array binary min-heap (`w(v->u, t) = delta_vu + lambda * h_u(t) + mu * rho_u(t)`). Closed doors, **closed exits/shelters**, walls, and cells with `h >= hCrit` are excluded via `isCellTraversable`. Routing uses current hazard and crowd-density snapshots and does **not** predict future hazard trajectories.
   - **Static baseline assumptions:** Computed once at `t = 0` with `ignoreDynamicWeights: true` and `ignoreClosedAndHazard: true` (ignoring `lambda`, `mu`, critical hazard thresholds, closed doors, and closed exits/shelters).
3. **Composite Potential-Field Calculation & Crowd Movement (`pefCrowd.ts`)** - combines the active exit field with local hazard/crowd repulsion (`alpha`, `beta`), 3x3 fixed-kernel smoothed density (`A = 2.25 m^2`, including near walls and borders), and continuous `moveBudget` tracking for `sqrt(2)` diagonal-step isotropy across all eight Moore directions.
   - **Diagonal wall rule for agents (`OR`):** `isDiagonalBlockedForAgent` blocks diagonal movement (and dynamic routing) whenever *either* orthogonal corner is a wall, preventing corner clipping.
   - **Emergency escape restrictions:** When overtaken (`h >= hCrit`), agents still respect walls, closed doors, closed exits/shelters, diagonal corner restrictions, and occupied non-exit cells.
   - **Termination:** `SimulationInstance` halts cleanly when all agents are resolved (`evacuated` / `trapped`) or when `tick >= maxTicks` (`time_limit`, leaving unresolved agents counted as `active`).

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
| `app/` | Vite + React + TypeScript simulation engine, 27-test Vitest suite (`16` engine + `11` regression), benchmark & synthetic verification scripts, and `benchmark_results.csv` (600 runs). |
| `data/` | Supplementary Monte Carlo CSVs (`ablation_5mode.csv`, `sweep_reroute_k.csv`, `sweep_crowd_N.csv`, `sweep_lambda_mu.csv`, `val_holdout_seeds.csv`), synthetic verification CSVs (`val_flood_ca_200ticks.csv`, `val_cv_synthetic.csv`, `val_cv_open_doorway_synthetic.csv`), and `CHECKSUMS.sha256`. |
| `analysis/` | Python statistical analysis (`survival_analysis.py`), figure generator (`generate_figures.py`), dataset validator (`validate_datasets.py`), strict manifest verifier (`verify_checksums.py`), deterministic reproduction comparator (`compare_reproduction.py`), standalone R cross-check (`crosscheck_r_survival.R` + `compare_r_crosscheck.py`), unit/regression tests (`test_statistics.py`), pinned `requirements.txt`, `survival_stats.json`, `dataset_audit.json`, Tables IV-V CSVs, and Figures 3-6. |
| `supplementary/` | `REPRODUCTION_GUIDE.md`, `DATA_DICTIONARY.md`, `ENVIRONMENT.md`, `AUDIT_REPORT.md`, canonical upstream reproduction record `full_reproduction_audit_7283da7.json`, prior fork record `full_reproduction_audit_8433e82.json`, and R cross-check records (`r_survival_crosscheck.json`, `r_session_info.txt`). |
| `docs-site/` | Static interactive documentation site deployed at `basics-escape.vercel.app`. |
| `video/` | HyperFrames 90-second product demo, editable GSAP/HTML scene compositions, narration script, and synchronized `.srt` subtitles. |
| `.github/workflows/` | Automated CI (`ci.yml`) and manually triggered clean-clone full reproduction (`full-reproduction.yml`). |

## Experimental Design & Research Data

### Experimental Datasets (4,200 Execution Rows)

- `app/benchmark_results.csv` - 600 reference simulation runs (100 matched seed pairs `S1` x 2 routing modes x 3 synthetic scenarios).
- `data/ablation_5mode.csv` - 1,500 five-mode component ablation runs (3 scenarios x 100 `S1` seeds x 5 modes).
- `data/sweep_reroute_k.csv` - 360 reroute interval sensitivity runs (`k` in `{1, 2, 5, 10, 20, 40}`, 20 `S1` seeds/scenario).
- `data/sweep_crowd_N.csv` - 540 occupant scalability runs (`N` in `{50, 100, 150, 200, 300, 400}`, 15 `S1` seeds/scenario x 2 modes).
- `data/sweep_lambda_mu.csv` - 300 routing parameter sensitivity runs (KV School 5x4 `(lambda, mu)` grid, 15 `S1` seeds/cell).
- `data/val_holdout_seeds.csv` - 900 held-out random-seed robustness runs (3 scenarios x 100 disjoint `S2` seeds x 3 arms).
- `data/val_flood_ca_200ticks.csv` (22 rows), `data/val_cv_synthetic.csv` (8 rows, closed border), & `data/val_cv_open_doorway_synthetic.csv` (4 rows, open doorways with `100.0%` BFS reachability) - **internal synthetic verification** checks for Flood CA hydrostatic mass conservation and `360x240 -> 60x40` CV thresholding (not empirical physical validation).

The reported 4,200 simulation CSV executions comprise **3,425 unique seed-parameter configurations** and **775 repeated cross-table executions** (600 shared between `benchmark_results.csv` and `ablation_5mode.csv`, 40 default `k=5` runs, 90 default-`N` runs, and 45 `(lambda, mu)` overlaps at `(22, 1.5)`, `(0, 1.5)`, and `(22, 0)`). These are execution records, not 4,200 independent observations.

### Statistical Analysis

- `analysis/validate_datasets.py` - validates schemas, dataset-specific parameters, physical conservation (`0 <= E + T <= N`), tick-second consistency, completion flags vs. `tau = 280`, JSON `exit_group_counts`, seed-set disjointness (`S1` vs `S2`), cross-dataset consistency, effective configuration accounting, and synthetic CV/Flood verification datasets (`analysis/dataset_audit.json`).
- `analysis/survival_analysis.py` - computes RMST95, RMST100, Kaplan-Meier medians with complementary log-log (cloglog) Greenwood 95% CIs (right-continuous inversion), paired bootstrap 95% CIs, exact McNemar tests, exact sign tests and Wilcoxon signed-rank tests on the **paired restricted/capped endpoint**, continuity-corrected paired event-order chi-square tests (`paired_event_order_chi2()`, 1 df), TOST equivalence, Holm-Bonferroni corrections, and Tables IV & V (`analysis/table_iv.csv`, `analysis/table_v.csv`, strict JSON `analysis/survival_stats.json`).
- `analysis/generate_figures.py` - reproduces Figures 3-6 in `analysis/figures/` purely from source CSVs.
- `analysis/verify_checksums.py` - enforces strict SHA-256 manifest verification (complete coverage, no duplicates, no unexpected paths, LF-normalized text hashing; never auto-regenerates in CI).
- `analysis/compare_reproduction.py` - compares regenerated CSVs against committed baselines while separating deterministic simulation columns from host-dependent `mean_stage*_ms` timings.
- `analysis/test_statistics.py` - statistical, validator, synthetic-check, manifest-integrity, and table-to-JSON consistency unit tests (`18` tests).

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
- **Full Clean-Clone Reproduction (`.github/workflows/full-reproduction.yml`)** is a manually triggered (`workflow_dispatch`) workflow that regenerates all 4,200 simulation rows plus all three synthetic verification CSVs (`val_cv_synthetic.csv`, `val_cv_open_doorway_synthetic.csv`, `val_flood_ca_200ticks.csv`), compares deterministic fields separately from host-dependent `mean_stage*_ms` timings, runs the full Python suite, and uploads a machine-readable `full-reproduction-audit` JSON artifact. **Canonically verified on `Suryansh7174/basics-evacuation-simulator:main` commit `7283da7`** (GitHub Actions run [`52545404372`](https://github.com/Suryansh7174/basics-evacuation-simulator/actions/runs/52545404372)): `all_deterministic_fields_matched: true` across all **4,234 rows** ([`supplementary/full_reproduction_audit_7283da7.json`](supplementary/full_reproduction_audit_7283da7.json)). The earlier fork run (`8433e82`, `4,230` rows, run [`52529854504`](https://github.com/ByteBySway/basics-evacuation-simulator/actions/runs/52529854504)) is retained at [`supplementary/full_reproduction_audit_8433e82.json`](supplementary/full_reproduction_audit_8433e82.json) as historical provenance.

See [`supplementary/REPRODUCTION_GUIDE.md`](supplementary/REPRODUCTION_GUIDE.md), [`supplementary/DATA_DICTIONARY.md`](supplementary/DATA_DICTIONARY.md), [`supplementary/ENVIRONMENT.md`](supplementary/ENVIRONMENT.md), and [`supplementary/AUDIT_REPORT.md`](supplementary/AUDIT_REPORT.md) for full details.

## Limitations & Validation Scope

All benchmark evacuation layouts, flood-conservation checks, and computer-vision test cases are **synthetic**. Results demonstrate comparative algorithmic routing performance under the specified simulation assumptions rather than calibrated life-safety egress guarantees or empirical physical validation.

## License, Archival & Citation

- **Software License:** [MIT License](LICENSE) (`Copyright (c) 2026 Suryansh Kabisatpathy and Swayangjeet Nayak`).
- **Dataset & Figure License:** [CC-BY-4.0](DATA_LICENSE) (`Creative Commons Attribution 4.0 International`, `Copyright (c) 2026 Suryansh Kabisatpathy and Swayangjeet Nayak`) applies to generated datasets (`data/`, `app/benchmark_results.csv`), tables/audit records (`analysis/*.csv`, `analysis/*.json`), figures (`analysis/figures/`), and `supplementary/` documentation. Note: `.zenodo.json` retains `license: "MIT"` at the top level for the software deposit, with dual licensing explicitly stated in both `description` and `notes` (for strict single-license indexing per DOI, authors may optionally archive the dataset package separately as a `CC-BY-4.0` Zenodo dataset deposit).
- **Citation & Permanent Archive:** See [`CITATION.cff`](CITATION.cff) and [`.zenodo.json`](.zenodo.json). Release [`v1.2.0`](https://github.com/Suryansh7174/basics-evacuation-simulator/releases/tag/v1.2.0) is permanently archived on Zenodo under DOI [`10.5281/zenodo.25763471`](https://doi.org/10.5281/zenodo.25763471).
