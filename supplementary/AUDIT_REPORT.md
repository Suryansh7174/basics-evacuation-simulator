# BASICs Repository Audit Report

## 1. Dataset Validation & Execution Accounting (`analysis/dataset_audit.json`)

All six primary/extended simulation CSVs were validated by `analysis/validate_datasets.py`:

| Dataset | Executed Rows | New Unique Configs | Reused Configs |
|---|---:|---:|---:|
| `app/benchmark_results.csv` | 600 | 600 | 0 |
| `data/ablation_5mode.csv` | 1,500 | 900 | 600 |
| `data/sweep_reroute_k.csv` | 360 | 320 | 40 |
| `data/sweep_crowd_N.csv` | 540 | 450 | 90 |
| `data/sweep_lambda_mu.csv` | 300 | 255 | 45 |
| `data/val_holdout_seeds.csv` | 900 | 900 | 0 |
| **Total** | **4,200** | **3,425** | **775** |

Validated checks include: required base and dataset-specific columns, finite numeric values, integer type checks, physical conservation (`0 <= evacuated_count + trapped_count <= agents_total`), `safe_evac_rate_pct` rounding consistency (`100 * E / N`), tick-second consistency (`t_seconds = 0.5 * t_ticks`), completion flags (`reached_95`, `reached_100`) vs. the `280`-tick administrative censoring horizon, valid non-negative JSON `exit_group_counts` summing to `evacuated_count`, and exact experimental grid membership.

### Why Repeated Executions Equal 775
Computing the effective parameter tuple `(scenario_id, seed, routing_mode, agent_count, alpha, beta, eff_lambda, eff_mu, hCrit, eff_reroute_interval)` across all 4,200 rows confirms **775** repeated executions:
- `600`: `static`/`static_pef` and `dynamic` runs shared between `benchmark_results.csv` and `ablation_5mode.csv`.
- `40`: `k=5` runs for `kv_school_campus` and `odisha_flood_ward` shared with `benchmark_results.csv` (`crowd_hall` default `k=4` is not in `{1,2,5,10,20,40}`).
- `90`: default-`N` (`N=200` KV/Odisha, `N=300` Crowd Hall) runs in `sweep_crowd_N.csv` (`15 seeds x 3 scenarios x 2 modes`).
- `45`: `sweep_lambda_mu.csv` overlaps with `S1[0..14]` at `(22, 1.5)` (15 default `dynamic` runs), `(0, 1.5)` (15 `crowd_only` runs in `ablation_5mode.csv`), and `(22, 0)` (15 `hazard_only` runs in `ablation_5mode.csv`).

## 2. Cross-Dataset & Seed-Set Verification
- **Seed disjointness**: `S1` (100 distinct seeds) and `S2` (100 distinct seeds) have empty intersection (`S1 ∩ S2 = ∅`), and all sweep subsets match `S1[0..19]` / `S1[0..14]` exactly.
- **Cross-dataset match**: All 600 shared `(scenario_id, seed, mode)` pairs between `benchmark_results.csv` and `ablation_5mode.csv` match identically on `evacuated_count`, `trapped_count`, `t95_ticks`, `t100_ticks`, `reached_95`, `reached_100`, `peak_bottleneck_density_agents_m2`, and `congested_agent_ticks_per_agent`, with `max_safe_evac_rate_pct_rounding_diff = 0.0033` pp (2-decimal vs. 4-decimal formatting).

## 3. Evidence Tiers & Validation Scope
This repository explicitly separates three distinct levels of evidence:

1. **Internal synthetic verification** (included and CI-verified):
   - `data/val_flood_ca_200ticks.csv` (22 rows): closed-boundary hydrostatic Flood CA check (`flat_basin`, `solid_barrier`, zero rain, zero exits; max relative mass error `4.2344e-6%`, wall seepage `0.000000 m`).
   - `data/val_cv_synthetic.csv` (8 rows): synthetic `360x240 -> 60x40` floorplan renders across shadow drops `0-175` and stroke widths `1-4 px`. Precision/recall/F1/IoU are mathematically consistent. Note that `bfs_reachable_pct = 0.0` across all 8 rows because the closed-border synthetic fixture renders solid ink borders on all 4 outer edges with no open doorway gap.
   - `data/val_cv_open_doorway_synthetic.csv` (4 rows): separate synthetic `360x240 -> 60x40` open-doorway fixture with two 3-cell outer doorway openings exercising `autoBorderDoors` and positive BFS reachability (`bfs_reachable_pct = 100.0%`, `precision = 1.0000`, `recall = 0.9816`, `f1 = 0.9907`, `iou = 0.9816` across uniform `otsu`, uniform `adaptive`, shadow `80`, and shadow `175` `4 px` renders).
2. **Published reference comparisons** (reported in the accompanying manuscript, not empirically re-collected in this repository):
   - Literature reference comparisons such as Weidmann speed-density and doorway-flow curves (where the uncalibrated crowd CA exhibits notable deviations documented as a primary limitation in the paper) and software V&V standards (ISO 20414:2020, NIST Technical Note 1822).
3. **Independent external validation** (not included in this release):
   - No empirical human evacuation drill trajectories, NIST FDS+Evac runs, 2D shallow-water hydrodynamic solver benchmarks, or photographed physical paper floorplans are included here.

## 4. Statistical Methodology & Corrections (`analysis/survival_analysis.py`)
- **Strict JSON**: Zero-variance `PeakRho` paired t-test (`kv_school_campus`, all differences `0.0`) is emitted as JSON `null` with an explanatory `t_test_p_rho_note` (`allow_nan=False`).
- **Paired event-order chi-square**: Accurately named `paired_event_order_chi2()` (not Mantel-Haenszel), recording `dyn_first`, `stat_first`, `ties`, `df=1`, `continuity_corrected=True`, formula, and assumptions.
- **Kaplan-Meier median 95% CI upgrade, zero-survival fix & R cross-check**: `kaplan_meier_median_greenwood()` uses the **complementary log-log (cloglog) transformed Greenwood band** with the right-continuous step-function inversion convention (`median = min{t : S(t) <= 0.5}`, `ci_low = min{t : L(t) is defined and L(t) <= 0.5}`, `ci_high = min{t : U(t) is defined and U(t) <= 0.5}`).
  - **Zero-survival boundary fix**: When `S(t)` reaches `0`, the cloglog transform and Greenwood SE for `log(S(t))` are undefined; the implementation emits `None` (`NA`) instead of `[0.0, 0.0]`. On `[10, 10, 20, 30, 40, 50]` all events, `U(40) = 0.5168 > 0.5` and `S(50) = 0`, so the upper median CI is `None` (`NA`).
  - **Independently reproducible cross-check against R `4.3.3` / `survival 3.5-8` (`survfit(..., conf.type="log-log")`)**:
    - Executable R script: [`analysis/crosscheck_r_survival.R`](../analysis/crosscheck_r_survival.R) (base R + `survival` only; run `Rscript analysis/crosscheck_r_survival.R`)
    - Python comparison harness: [`analysis/compare_r_crosscheck.py`](../analysis/compare_r_crosscheck.py) (run `python analysis/compare_r_crosscheck.py`)
    - Captured outputs: [`supplementary/r_survival_crosscheck.json`](r_survival_crosscheck.json) (strict JSON, `allow_nan=False`) and [`supplementary/r_session_info.txt`](r_session_info.txt) (`R 4.3.3`, `survival 3.5-8`, `Matrix 1.6-5`, `lattice 0.22-5`)
    - **Exact scope (all 20 cases, 197 pointwise event-time comparisons)**:
      - `8` synthetic boundary cases: `33` event-time points
      - `12` benchmark survival curves (`9` with `>= 1` event, `3` static `T100` curves with `0` events): `164` event-time points total (`124` across the `6` dynamic curves; `40` across the `6` static curves)
      - Of those `124` dynamic event-time points, `106` come from the `5` dynamic curves excluding `odisha_flood_ward` dynamic `T100` (`18` points, `exact_match`).
    - **Agreement**: `0` `NA`/`None` mismatches; `0` unexpected summary mismatches; max `|S_py - S_R| = 5.551e-16`, max `|L_py - L_R| = 5.551e-16`, max `|U_py - U_R| = 6.106e-16`.
    - **All 4 estimable Table IV medians & 95% CIs match R identically**:
      - `kv_school_campus` dynamic `T95`: `78.0 [76, 82]`
      - `odisha_flood_ward` dynamic `T95`: `94.0 [93, 95]`
      - `crowd_hall` dynamic `T95`: `83.0 [83, 84]`
      - `crowd_hall` dynamic `T100`: `95.0 [94, 96]`
    - **Pointwise boundary check on `[10, 10, 20, 30, 40, 50]` all events**: R returns `L=NA, U=NA` at `t=50 (S=0)`, confirming our zero-survival fix.
    - **Two documented summary-table convention differences** (intentional, not numerical errors):
      1. *Exact `S(t) = 0.5` plateau*: our right-continuous infimum returns `min{t : S(t) <= 0.5}` (`20.0`, `60.0`, `20.0`), while R's `survfit` print table returns the plateau midpoint (`25.0`, `65.0`, `25.0`). All CIs match identically, and none of the 4 estimable Table IV curves hit an exact `S = 0.5` plateau.
      2. *`0.95LCL` when median is `NR`*: when `S(t)` never reaches `0.5`, our function returns `ci_low = None`, whereas R may still report a finite `0.95LCL` (`below_50pct`: `50.0`; `kv_school_campus` dynamic `T100`: `113.0`).
- **Restricted/capped `T95` test scope**: Exact sign tests, Wilcoxon signed-rank tests, and `paired_event_order_chi2()` applied to capped `T95` (`tau = 280` ticks) explicitly evaluate the **paired restricted/capped endpoint**, not independent censoring-aware survival tests.

## 5. Performance-Claim Audit (`"Sub-Millisecond"`)
Measured from the committed `app/benchmark_results.csv` (headless Node.js execution on the reference laptop, excluding Canvas rendering and Web Worker IPC):

| Mode (`n=300`) | Stage 1 Mean (ms) | Stage 2 Mean (ms) | Stage 3 Mean (ms) | Sum Mean (ms) | Sum Median (ms) | Sum p95 (ms) | Sum Max (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `static` | 0.2108 | 0.1369 | 0.0000 | 0.3477 | 0.3389 | 0.5023 | 0.6959 |
| `dynamic` | 0.1718 | 0.1622 | 0.0643 | 0.3982 | 0.3786 | 0.5375 | 0.7732 |

Dynamic per-scenario sum means: `kv_school_campus = 0.4358 ms`, `odisha_flood_ward = 0.3430 ms`, `crowd_hall = 0.4158 ms`. Because wall-clock timing is hardware-dependent (and excludes browser rendering/IPC), the unqualified `"Sub-Millisecond"` label was removed from the `CITATION.cff` and `.zenodo.json` titles and replaced with this scoped description.

## 6. Software, Statistical & Checksum Verification
- **TypeScript tests**: `27/27` Vitest unit and regression tests (`16` in `app/tests/engine.test.ts` + `11` in `app/tests/repair_regressions.test.ts`).
- **Production build**: `tsc --noEmit && vite build` succeeds cleanly.
- **Synthetic CV/Flood regeneration**: Verified byte-for-byte deterministic (LF-normalized) in CI (`build-and-test`) across all 3 synthetic fixtures (`val_cv_synthetic.csv`, `val_cv_open_doorway_synthetic.csv`, `val_flood_ca_200ticks.csv`).
- **Full clean-clone reproduction (canonical `v1.2.0` release run verified)**: Verified via GitHub Actions `full-reproduction.yml` directly on `Suryansh7174/basics-evacuation-simulator` (`main`), run [`52566706489`](https://github.com/Suryansh7174/basics-evacuation-simulator/actions/runs/52566706489) at the `v1.2.0` target commit `addcffd64117d25382d4475f8731b5ef1411d4aa` (Azure Ubuntu `24.04`, Node `v22.23.5`, Python `3.13.18`, pinned `r-base-core=4.3.3-2build2` / `r-cran-survival=3.5-8-1`, duration `2m53s`): **all 4,200 simulation rows + 34 synthetic verification rows (`4,234` total across 9 CSVs, including `val_cv_open_doorway_synthetic.csv` at `100.0%` BFS reachability)** regenerated with `all_deterministic_fields_matched: true`, and the pinned R cross-check passed with `baseline_match: true` (canonical record saved at [`supplementary/full_reproduction_audit_addcffd.json`](full_reproduction_audit_addcffd.json)). Earlier runs on `7283da7` ([`52545404372`](https://github.com/Suryansh7174/basics-evacuation-simulator/actions/runs/52545404372)) and fork `8433e82` ([`52529854504`](https://github.com/ByteBySway/basics-evacuation-simulator/actions/runs/52529854504), `4,230` rows) are retained in `supplementary/` as historical provenance.
- **Python tests**: `20/20` unit, validator, synthetic-check, manifest-integrity, R tolerance/baseline-comparison, and table-to-JSON consistency tests (`analysis/test_statistics.py`), including expanded KM zero-survival/tie/censoring boundary tests and open-doorway CV checks.
- **External R cross-check**: Independently reproducible via `Rscript analysis/crosscheck_r_survival.R` and `python analysis/compare_r_crosscheck.py --out-dir /tmp/basics_r_check --compare-against supplementary/r_survival_crosscheck.json` (pinned in CI on `ubuntu-24.04` to `r-base-core=4.3.3-2build2` and `r-cran-survival=3.5-8-1` = `R 4.3.3` / `survival 3.5-8`); verified across all **20 cases (`197` event-time points: `33` across `8` boundary cases + `164` across all `12` benchmark survival curves, `9` with events and `3` with zero events)**, max `|diff| = 6.106e-16 <= 1e-12`, `0` `NA`/`None` mismatches, `0` unexpected summary mismatches ([`supplementary/r_survival_crosscheck.json`](r_survival_crosscheck.json), [`supplementary/r_session_info.txt`](r_session_info.txt)).
- **Checksums**: `19/19` tracked artifacts strictly verified via `python analysis/verify_checksums.py --verify` (including `supplementary/r_survival_crosscheck.json` and `supplementary/r_session_info.txt`; complete manifest coverage, zero duplicates, zero unexpected paths, LF-normalized text hashing; never auto-regenerated in CI).

## 7. Governance & Permanent Archival Status
- **Branch protection on `main` (verified active)**: GitHub reports `protected: true` with required status checks `build-and-test` and `python-reproducibility` (`enforcement_level: "non_admins"`). Repository owner may optionally double-check PR review requirements, force-push/deletion blocks, and admin enforcement in **Settings -> Branches** (not readable by the non-admin CI token). Keep tag `v1.1.0` untouched at `22127d2`.
- **Dual licensing (confirmed by both authors)**: Software source code is licensed under **MIT** (`LICENSE`), and generated datasets, tables, figures, and supplementary documentation are licensed under **CC-BY-4.0** (`DATA_LICENSE`). Both `Suryansh Kabisatpathy` and `Swayangjeet Nayak` are listed on both licenses.
- **Zenodo archive metadata nuance**: Legacy `.zenodo.json` accepts a single top-level `license` field (`"MIT"` for the `"software"` archive deposit). Its `description` and `notes` fields explicitly document the dual `MIT` (software) / `CC-BY-4.0` (datasets, tables, figures, supplementary docs) split. If strict single-license indexing per deposit is desired, archive the software (`MIT`, `upload_type: "software"`) and dataset package (`CC-BY-4.0`, `upload_type: "dataset"`) as two linked Zenodo deposits.
- **Author surname spelling (confirmed)**: **`Suryansh Kabisatpathy`** (matching `LICENSE`, `DATA_LICENSE`, `CITATION.cff`, `.zenodo.json`, and updated manuscript).
- **External R verification (completed & reproducible)**: Verified against R `4.3.3` / `survival 3.5-8` with standalone script, captured `sessionInfo()`, and JSON output (see Section 4).
- **Permanent Release & Zenodo DOI (verified)**: Release [`v1.2.0`](https://github.com/Suryansh7174/basics-evacuation-simulator/releases/tag/v1.2.0) (`addcffd64117d25382d4475f8731b5ef1411d4aa`) is published on GitHub and archived on Zenodo under version DOI [`10.5281/zenodo.25763471`](https://doi.org/10.5281/zenodo.25763471) (all-versions concept DOI: [`10.5281/zenodo.25763470`](https://doi.org/10.5281/zenodo.25763470)). The Zenodo archive (`Suryansh7174/basics-evacuation-simulator-v1.2.0.zip`, `2,885,570` bytes, `md5:dc81abf864289f07fa72111cc53d937d`, `sha256:426b68a0970642398d03a8c479fda234cf0c2cd71c4425eb65441fdecd6dbaca`) was verified byte-for-byte against all `122/122` files in git tag `v1.2.0`. Note that `supplementary/full_reproduction_audit_addcffd.json` was committed to `main` after the `v1.2.0` tag (and will be included in the next versioned archive). Repository metadata files (`CITATION.cff`, `.zenodo.json`, `README.md`, and `supplementary/AUDIT_REPORT.md`) are synced to `1.2.0` / `10.5281/zenodo.25763471` / `10.5281/zenodo.25763470` (with redundant self-referencing DOI entries removed from `.zenodo.json`).
- **Video Assets & Rendering**: All 17 local assets referenced by `video/index.html` and `video/scenes/*/index.html` are restored under `video/assets/` with third-party license/attribution documented in `video/assets/THIRD_PARTY_LICENSES.md` (including GSAP `3.15.0` under the GreenSock Standard License and `IBM Plex Sans` / `JetBrains Mono` under SIL OFL 1.1). `BASICS_FINAL.mp4` is rendered via HyperFrames (`npm run render`) for GitHub release attachment.
- **Manuscript PDF & LaTeX Source Status (external / separate deposit)**: The final 12-page `BASICs_Research_Paper_IEEE.pdf` (`2,215,231` bytes, `sha256:71c0c92a9ffab82179f1aa7bf5d3e1677aa6dbba357a1fc46542524271956f71`, `md5:85102a51a85535c93745175294f43d84`) and its `IEEEtran` LaTeX source (`paper.tex`, `86,932` bytes, `sha256:b7f43bc7455d38d17e4211cea2df5c247fc7546e7f30e9031dbd7888660b8c78`) are staged separately outside the `v1.2.0` software archive in Zenodo preprint draft [`25766453`](https://zenodo.org/uploads/25766453) (superseding the earlier `2,215,288`-byte PDF at `sha256:722f8b73c5c6071e7fd9343eb7b961e29fc1126cf04cfad0ce8eefe9e757f8b6`). They match the repository title (`BASICs: Bi-Layer Cellular Automata and Periodically Recomputed Dynamic-Weight Reverse Multi-Source Dijkstra Routing for Offline Multi-Hazard Evacuation Planning`), affiliation (`Kendriya Vidyalaya Sangathan, India`), `v1.2.0` (`addcffd64117d25382d4475f8731b5ef1411d4aa`), DOI `10.5281/zenodo.25763471` (`[25]`), `27/27` Vitest tests, `20/20` Python tests, R `4.3.3` / `survival 3.5-8` cross-checks, `1,836.29 kB SI` HTML (`1,169.94 kB SI` Vite-reported gzip; `30.15 kB` logo), exact initial Dijkstra heap capacity (`2 × |G| = 4,800` entries per `Int32Array`/`Float32Array` buffer), Table IV `paired_event_order_chi2` (`29.56`, `89.25`, `77.54`), Table V cloglog KM medians (`78.0`, `81.0`, `78.0`) and Holm/TOST values (`0.01440`, `2.93e-54`, `1.22e-33`), `4.2344e-6%` Flood CA mass error, and both archived synthetic CV fixtures (`val_cv_synthetic.csv` and `val_cv_open_doorway_synthetic.csv`), with the RSBVP acknowledgement sentence removed.
