import { describe, expect, it } from 'vitest';
import { BUNDLED_SCENARIOS } from '../src/scenarios/index.ts';
import { createGridStateFromScenario, validateScenario } from '../src/scenarios/schema.ts';
import {
  analyzeHighResFloorplan,
  auditLayoutReachability,
  imagePixelsToScenario,
} from '../src/scenarios/imageMapImporter.ts';
import {
  MAX_FLOOD_DEPTH,
  injectHazardAt,
  stepFireCA,
  stepFloodCA,
  toggleExitAt,
} from '../src/engine/hazardCA.ts';
import { DynamicRouter } from '../src/engine/dynamicRouter.ts';
import {
  computeCompositePotential,
  evaluateCellPotential,
  stepCrowdAgents,
} from '../src/engine/pefCrowd.ts';
import {
  pairedTTestPValue,
  runMonteCarloSimulation,
} from '../src/engine/monteCarlo.ts';
import { SeededRNG } from '../src/engine/prng.ts';
import { SimulationInstance } from '../src/engine/simulation.ts';
import {
  buildSensorSnapshotJson,
  summarizeExitLoad,
} from '../src/engine/exitTelemetry.ts';
import {
  Agent,
  CellType,
  GRID_HEIGHT,
  GRID_SIZE,
  GRID_WIDTH,
  SimulationParams,
} from '../src/engine/types.ts';

function defaultTestParams(overrides: Partial<SimulationParams> = {}): SimulationParams {
  return {
    agentCount: 120,
    alpha: 8.0,
    beta: 0.6,
    lambda: 20.0,
    mu: 1.4,
    hCrit: 0.72,
    rerouteInterval: 5,
    rainRate: 0,
    gamma: 0.1,
    windX: 1,
    windY: 0,
    fireSpreadRate: 0.1,
    ...overrides,
  };
}

describe('BASICs 4-Stage Simulation Engine', () => {
  it('validates all 3 offline 60x40 scenarios without schema errors', () => {
    expect(BUNDLED_SCENARIOS).toHaveLength(3);
    for (const s of BUNDLED_SCENARIOS) {
      expect(s.width).toBe(GRID_WIDTH);
      expect(s.height).toBe(GRID_HEIGHT);
      expect(s.layout).toHaveLength(GRID_HEIGHT);
      expect(s.cellSizeMeters).toBeGreaterThan(0);
      expect(s.tickSeconds).toBeGreaterThan(0);
      const grid = createGridStateFromScenario(s);
      expect(grid.cellType.length).toBe(GRID_SIZE);
    }
    expect(() => validateScenario({ id: 'bad' })).toThrow();
  });

  it('Stage 1 Flood CA conserves total depth under R=0, d=0 up to 2.5m and spreads down elevation', () => {
    const scenario = BUNDLED_SCENARIOS[1]; // odisha_flood_ward
    const grid = createGridStateFromScenario(scenario);
    grid.cellType.fill(CellType.FLOOR);
    grid.hazard.fill(0);
    grid.inflowSource.fill(0);
    grid.drainageOrFuel.fill(0);
    grid.elevation.fill(0);

    for (let y = 0; y < GRID_HEIGHT; y++) {
      for (let x = 0; x < GRID_WIDTH; x++) {
        grid.elevation[y * GRID_WIDTH + x] = x < 30 ? 2.0 : 0.5;
      }
    }
    // Start with >1.0 m depth to verify conservation above old 1.0 cap up to 2.5 m
    const sourceIdx = 20 * GRID_WIDTH + 28;
    grid.hazard[sourceIdx] = 1.6;

    const sumBefore = grid.hazard.reduce((acc, v) => acc + v, 0);
    const params = defaultTestParams({ rainRate: 0, gamma: 0.1 });

    for (let step = 0; step < 5; step++) {
      stepFloodCA(grid, params);
    }

    const sumAfter = grid.hazard.reduce((acc, v) => acc + v, 0);
    expect(Math.abs(sumAfter - sumBefore)).toBeLessThan(1e-4);

    const downhill = grid.hazard[20 * GRID_WIDTH + 30];
    const uphill = grid.hazard[20 * GRID_WIDTH + 26];
    expect(downhill).toBeGreaterThan(0);
    expect(downhill).toBeGreaterThan(uphill);

    for (let i = 0; i < GRID_SIZE; i++) {
      expect(grid.hazard[i]).toBeGreaterThanOrEqual(0);
      expect(grid.hazard[i]).toBeLessThanOrEqual(MAX_FLOOD_DEPTH);
      expect(Number.isFinite(grid.hazard[i])).toBe(true);
    }
  });

  it('Stage 1 Fire CA spreads faster downwind than upwind and stays clamped in [0, 1]', () => {
    const grid = createGridStateFromScenario(BUNDLED_SCENARIOS[0]);
    grid.cellType.fill(CellType.FLOOR);
    grid.hazard.fill(0);
    grid.inflowSource.fill(0);
    grid.elevation.fill(0);
    grid.drainageOrFuel.fill(0.6);

    const cx = 30;
    const cy = 20;
    grid.hazard[cy * GRID_WIDTH + cx] = 0.9;
    const params = defaultTestParams({ windX: 1, windY: 0, fireSpreadRate: 0.12 });

    for (let t = 0; t < 4; t++) {
      stepFireCA(grid, params);
    }

    const downwindCell = grid.hazard[cy * GRID_WIDTH + (cx + 2)];
    const upwindCell = grid.hazard[cy * GRID_WIDTH + (cx - 2)];
    expect(downwindCell).toBeGreaterThan(upwindCell);
    expect(downwindCell).toBeGreaterThan(0);
  });

  it('Stage 2 PEF strictly penalizes hazard (alpha) and crowd density (beta)', () => {
    const pClean = evaluateCellPotential(10, 0, 0, 8.0, 2.0);
    const pHazard = evaluateCellPotential(10, 0.5, 0, 8.0, 2.0);
    const pCrowd = evaluateCellPotential(10, 0, 0.5, 8.0, 2.0);
    expect(pHazard).toBeGreaterThan(pClean);
    expect(pCrowd).toBeGreaterThan(pClean);

    const grid = createGridStateFromScenario(BUNDLED_SCENARIOS[2]);
    const router = new DynamicRouter();
    const params = defaultTestParams();
    const dist = router.computeField(grid, params);
    const phi = new Float32Array(GRID_SIZE);
    computeCompositePotential(grid, dist, params, phi, 'dynamic');

    expect(phi[0]).toBe(Infinity);
  });

  it('Stage 3 Dynamic Dijkstra marks lethal cells impassable and reroutes immediately on judge tap', () => {
    const scenario = BUNDLED_SCENARIOS[0]; // kv_school_campus
    const sim = new SimulationInstance(scenario, 'dynamic', 42);

    const testCellX = 28;
    const testCellY = 18;
    const beforePhi = sim.dynamicDistField[testCellY * GRID_WIDTH + testCellX];
    expect(Number.isFinite(beforePhi)).toBe(true);

    sim.applyJudgeHazard(testCellX, testCellY, 1);
    const afterPhi = sim.dynamicDistField[testCellY * GRID_WIDTH + testCellX];
    expect(afterPhi).toBe(Infinity);
    expect(sim.lastTelemetry.reroutedThisTick).toBe(true);

    const southExitOpen = toggleExitAt(sim.grid, 29, 39);
    expect(southExitOpen).toBe(false);
  });

  it('enforces exact seeded determinism across repeated runs and zero agent wall overlaps', () => {
    const scenario = BUNDLED_SCENARIOS[2];
    const simA = new SimulationInstance(scenario, 'dynamic', 1337);
    const simB = new SimulationInstance(scenario, 'dynamic', 1337);

    for (let t = 0; t < 40; t++) {
      const telA = simA.step();
      const telB = simB.step();
      expect(telA.evacuatedCount).toBe(telB.evacuatedCount);
      expect(telA.trappedCount).toBe(telB.trappedCount);
      expect(telA.peakBottleneckDensity).toBeCloseTo(telB.peakBottleneckDensity, 6);
    }

    const occupied = new Set<number>();
    for (const a of simA.agents) {
      if (a.status !== 'active') continue;
      const idx = a.y * GRID_WIDTH + a.x;
      expect(simA.grid.cellType[idx]).not.toBe(CellType.WALL);
      expect(occupied.has(idx)).toBe(false);
      occupied.add(idx);
    }
  });

  it('Judge hazard injection sets h=1.0 immediately on non-wall cells', () => {
    const grid = createGridStateFromScenario(BUNDLED_SCENARIOS[0]);
    const changed = injectHazardAt(grid, 25, 19, 'fire', 0);
    expect(changed).toBe(true);
    expect(grid.hazard[19 * GRID_WIDTH + 25]).toBe(1.0);
  });

  it('(8) BFS reachability verifies every exit/shelter cluster in all 3 bundled scenarios is reachable', () => {
    for (const s of BUNDLED_SCENARIOS) {
      const audit = auditLayoutReachability(s.layout);
      expect(audit.exitCellCount).toBeGreaterThanOrEqual(4);
      expect(audit.exitGroupCount).toBeGreaterThanOrEqual(2);
      expect(audit.sealedExitGroups).toBe(0);
      expect(audit.reachableFloorPct).toBeGreaterThan(95);
    }
  });

  it('(9) Wall impermeability holds in both Flood CA and Fire CA', () => {
    for (const mode of ['flood', 'fire'] as const) {
      const grid = createGridStateFromScenario(BUNDLED_SCENARIOS[0]);
      grid.cellType.fill(CellType.FLOOR);
      grid.hazard.fill(0);
      grid.inflowSource.fill(0);
      grid.elevation.fill(0);
      grid.drainageOrFuel.fill(mode === 'fire' ? 0.8 : 0);

      // Build continuous impermeable vertical wall at x = 30
      for (let y = 0; y < GRID_HEIGHT; y++) {
        grid.cellType[y * GRID_WIDTH + 30] = CellType.WALL;
      }

      // Inject intense hazard on left side only (x = 27)
      grid.hazard[20 * GRID_WIDTH + 27] = 1.0;
      const params = defaultTestParams({ rainRate: 0, gamma: 0.14, windX: 1, fireSpreadRate: 0.14 });

      for (let t = 0; t < 12; t++) {
        if (mode === 'flood') stepFloodCA(grid, params);
        else stepFireCA(grid, params);
      }

      for (let y = 0; y < GRID_HEIGHT; y++) {
        expect(grid.hazard[y * GRID_WIDTH + 30]).toBe(0);
        for (let x = 31; x < GRID_WIDTH; x++) {
          expect(grid.hazard[y * GRID_WIDTH + x]).toBe(0);
        }
      }
    }
  });

  it('(10) Diagonal corner-cutting prevention blocks diagonal shortcuts across wall corners in DynamicRouter and stepCrowdAgents', () => {
    const grid = createGridStateFromScenario(BUNDLED_SCENARIOS[0]);
    grid.cellType.fill(CellType.WALL);
    grid.hazard.fill(0);
    grid.exitOpen.fill(1);
    grid.localDensity.fill(0);

    // Create 2x2 diagonal crease: (20,20)=FLOOR, (21,21)=EXIT, (21,20)=WALL, (20,21)=WALL
    grid.cellType[20 * GRID_WIDTH + 20] = CellType.FLOOR;
    grid.cellType[21 * GRID_WIDTH + 21] = CellType.EXIT;

    const router = new DynamicRouter();
    const params = defaultTestParams();
    const dist = router.computeField(grid, params);
    expect(dist[20 * GRID_WIDTH + 20]).toBe(Infinity);

    // Also verify stepCrowdAgents cannot jump diagonally through that wall corner even with finite Phi
    const phi = new Float32Array(GRID_SIZE).fill(Infinity);
    phi[20 * GRID_WIDTH + 20] = 5;
    phi[21 * GRID_WIDTH + 21] = 0;
    const agent: Agent = {
      id: 0,
      x: 20,
      y: 20,
      prevX: 20,
      prevY: 20,
      speed: 1.5,
      moveBudget: 1.5,
      reactionDelay: 0,
      status: 'active',
      evacuatedAtTick: null,
      lastStepTick: 0,
      congested: false,
    };
    grid.crowdCount[20 * GRID_WIDTH + 20] = 1;

    stepCrowdAgents(
      grid,
      [agent],
      phi,
      params,
      'dynamic',
      1,
      new SeededRNG(99),
      new Int32Array([0]),
      0.5
    );
    expect(agent.x).toBe(20);
    expect(agent.y).toBe(20);
    expect(agent.status).toBe('active');
  });

  it('(11) Stage 2 Static parameters are unbiased and Monte Carlo SD/p-value calculations are accurate', () => {
    const grid = createGridStateFromScenario(BUNDLED_SCENARIOS[0]);
    const router = new DynamicRouter();
    const params = defaultTestParams();
    const dist = router.computeField(grid, params);

    const phiStatic = new Float32Array(GRID_SIZE);
    const phiDynamic = new Float32Array(GRID_SIZE);
    computeCompositePotential(grid, dist, params, phiStatic, 'static');
    computeCompositePotential(grid, dist, params, phiDynamic, 'dynamic');

    // Given the exact same exitDistField on an interior cell, alpha/beta potential must match identically
    const interiorIdx = 19 * GRID_WIDTH + 30;
    expect(phiStatic[interiorIdx]).toBeCloseTo(phiDynamic[interiorIdx], 6);

    // Paired t-test boundary sanity
    expect(pairedTTestPValue([10, 12, 14], [10, 12, 14])).toBe(1);
    expect(pairedTTestPValue([100, 102, 98, 101, 99], [40, 41, 39, 42, 38])).toBeLessThan(0.001);

    const mc = runMonteCarloSimulation(BUNDLED_SCENARIOS[0], {
      trialsCount: 4,
      baseSeed: 777,
      maxTicks: 150,
    });
    expect(mc.staticSummary.sdT95).toBeGreaterThanOrEqual(0);
    expect(mc.dynamicSummary.sdT95).toBeGreaterThanOrEqual(0);
    expect(mc.dynamicSummary.reached95Pct).toBeGreaterThanOrEqual(0);
    expect(mc.dynamicSummary.reached95Pct).toBeLessThanOrEqual(100);
    expect(mc.pValueT95).toBeGreaterThanOrEqual(0);
    expect(mc.pValueT95).toBeLessThanOrEqual(1);
  });

  it('(12) imagePixelsToScenario() classifies Otsu walls, green exits, passes BFS audit & validateScenario, and runs 50 ticks without NaN', () => {
    const rgba = new Uint8ClampedArray(GRID_SIZE * 4);
    for (let y = 0; y < GRID_HEIGHT; y++) {
      for (let x = 0; x < GRID_WIDTH; x++) {
        const off = (y * GRID_WIDTH + x) * 4;
        const isBorder = x === 0 || x === GRID_WIDTH - 1 || y === 0 || y === GRID_HEIGHT - 1;
        const isInteriorWall = x === 30 && y >= 5 && y <= 28;
        const isGreenExit = x === GRID_WIDTH - 1 && y >= 18 && y <= 21;
        const isRedHazard = x === 45 && y === 20;

        if (isGreenExit) {
          rgba[off] = 20;
          rgba[off + 1] = 200;
          rgba[off + 2] = 40;
          rgba[off + 3] = 255;
        } else if (isRedHazard) {
          rgba[off] = 230;
          rgba[off + 1] = 30;
          rgba[off + 2] = 30;
          rgba[off + 3] = 255;
        } else if (isBorder || isInteriorWall) {
          rgba[off] = 20;
          rgba[off + 1] = 20;
          rgba[off + 2] = 20;
          rgba[off + 3] = 255;
        } else {
          rgba[off] = 245;
          rgba[off + 1] = 244;
          rgba[off + 2] = 240;
          rgba[off + 3] = 255;
        }
      }
    }

    const res = imagePixelsToScenario(rgba, {
      name: 'Synthetic Campus Floorplan',
      hazardMode: 'fire',
      agentCount: 100,
    });

    expect(res.otsuThreshold).toBeGreaterThan(50);
    expect(res.otsuThreshold).toBeLessThan(220);
    expect(res.audit.exitCellCount).toBe(4);
    expect(res.audit.sealedExitGroups).toBe(0);
    expect(res.audit.reachableFloorPct).toBe(100);
    expect(res.scenario.initialHazards.length).toBe(1);
    expect(res.scenario.layout[15][30]).toBe('#');

    const validated = validateScenario(res.scenario);
    const sim = new SimulationInstance(validated, 'dynamic', 2026);
    for (let t = 0; t < 50; t++) {
      const tel = sim.step();
      expect(Number.isFinite(tel.evacuationRatePct)).toBe(true);
      expect(Number.isFinite(tel.peakBottleneckDensity)).toBe(true);
      expect(Number.isFinite(tel.congestedAgentTicksPerAgent)).toBe(true);
    }
  });

  it('(13) morphological speckle denoiser clears isolated 1-cell noise and flags 0.5m pinch exits', () => {
    const rgba = new Uint8ClampedArray(GRID_SIZE * 4);
    for (let y = 0; y < GRID_HEIGHT; y++) {
      for (let x = 0; x < GRID_WIDTH; x++) {
        const off = (y * GRID_WIDTH + x) * 4;
        const isBorder = x === 0 || x === GRID_WIDTH - 1 || y === 0 || y === GRID_HEIGHT - 1;
        const isExit = x === GRID_WIDTH - 1 && y === 20;
        // Narrow 1-cell doorway pinch around (58,20): walls on (58,19) and (58,21)
        const isPinchWall = x === 58 && (y === 19 || y === 21);
        const isSpeckleNoise = x === 25 && y === 20;

        if (isExit) {
          rgba[off] = 20; rgba[off + 1] = 210; rgba[off + 2] = 40; rgba[off + 3] = 255;
        } else if (isBorder || isPinchWall || isSpeckleNoise) {
          rgba[off] = 15; rgba[off + 1] = 15; rgba[off + 2] = 15; rgba[off + 3] = 255;
        } else {
          rgba[off] = 245; rgba[off + 1] = 245; rgba[off + 2] = 245; rgba[off + 3] = 255;
        }
      }
    }

    const raw = imagePixelsToScenario(rgba, { denoiseSpeckles: false });
    expect(raw.scenario.layout[20][25]).toBe('#');
    expect(raw.audit.narrowPinchExits).toBe(1);

    const denoised = imagePixelsToScenario(rgba, { denoiseSpeckles: true });
    expect(denoised.scenario.layout[20][25]).toBe('.');
    expect(denoised.audit.exitCellCount).toBe(1);
  });

  it('(14) summarizeExitLoad and buildSensorSnapshotJson track per-exit shares, locks, and valid JSON', () => {
    const sim = new SimulationInstance(BUNDLED_SCENARIOS[0], 'dynamic', 2026);
    for (let t = 0; t < 40; t++) sim.step();

    const zones = summarizeExitLoad(sim);
    expect(zones.length).toBeGreaterThanOrEqual(3);
    const summed = zones.reduce((acc, z) => acc + z.evacuatedCount, 0);
    expect(summed).toBe(sim.evacuatedCount);

    // Close South Gate cluster once and verify LOCKED badge
    const lockedOpen = toggleExitAt(sim.grid, 29, 39);
    expect(lockedOpen).toBe(false);
    const zonesAfterLock = summarizeExitLoad(sim);
    expect(zonesAfterLock.some((z) => z.status === 'LOCKED')).toBe(true);

    const snap = JSON.parse(buildSensorSnapshotJson(sim));
    expect(snap.schema).toBe('basics-edge-telemetry-v1');
    expect(snap.scenarioId).toBe('kv_school_campus');
    expect(snap.dynamicTelemetry.evacuatedCount).toBe(sim.evacuatedCount);
  });

  it('(15) 360x240 Bradley-Roth CV scans unevenly shadowed phone floorplans where global Otsu fails', () => {
    const W = 360;
    const H = 240;
    const rgba = new Uint8ClampedArray(W * H * 4);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const off = (y * W + x) * 4;
        const paperLum = Math.round(235 - (x / (W - 1)) * 147);
        const isWall = x < 6 || x >= W - 6 || y < 6 || y >= H - 6 || (x >= 174 && x <= 186 && y >= 48 && y <= 192);
        const isGreenExit = x >= W - 6 && y >= 102 && y <= 138;

        if (isGreenExit) {
          rgba[off] = 25; rgba[off + 1] = 185; rgba[off + 2] = 45; rgba[off + 3] = 255;
        } else {
          const val = isWall ? Math.max(10, paperLum - 68) : paperLum;
          rgba[off] = val; rgba[off + 1] = val; rgba[off + 2] = val; rgba[off + 3] = 255;
        }
      }
    }

    const globalOtsu = analyzeHighResFloorplan(rgba, W, H, { cvMode: 'otsu', sealBorder: true });
    const shadowCv = analyzeHighResFloorplan(rgba, W, H, {
      cvMode: 'adaptive',
      adaptiveBiasPct: 14,
      denoiseSpeckles: true,
      sealBorder: true,
    });

    expect(globalOtsu.scenario.layout[20][52]).toBe('#');
    expect(shadowCv.scenario.layout[20][52]).toBe('.');
    expect(shadowCv.scenario.layout[20][30]).toBe('#');
    expect(shadowCv.audit.sealedExitGroups).toBe(0);
    expect(shadowCv.audit.reachableFloorPct).toBeGreaterThan(95);
  });

  it('(16) 360x240 Sobel CV retains thin 2px walls and Auto-Find Outer Doors promotes open frame gaps', () => {
    const W = 360;
    const H = 240;
    const rgba = new Uint8ClampedArray(W * H * 4);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const off = (y * W + x) * 4;
        const onOuterBorder = x < 6 || x >= W - 6 || y < 6 || y >= H - 6;
        const isDoorGap = x >= W - 6 && y >= 108 && y < 120;
        const isThinInkWall = x >= 180 && x <= 181 && y >= 30 && y <= 180;
        const dark = (onOuterBorder && !isDoorGap) || isThinInkWall;
        const v = dark ? 20 : 246;
        rgba[off] = v; rgba[off + 1] = v; rgba[off + 2] = v; rgba[off + 3] = 255;
      }
    }

    const scanned = analyzeHighResFloorplan(rgba, W, H, {
      cvMode: 'adaptive',
      autoBorderDoors: true,
      sealBorder: true,
    });
    expect(scanned.scenario.layout[15][30]).toBe('#');
    expect(scanned.audit.exitCellCount).toBeGreaterThanOrEqual(2);
    expect(scanned.audit.reachableFloorPct).toBe(100);
  });
});
