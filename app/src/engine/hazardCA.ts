import {
  CellType,
  GRID_HEIGHT,
  GRID_SIZE,
  GRID_WIDTH,
  GridState,
  HazardMode,
  SimulationParams,
  SQRT2,
} from './types.ts';
import { isEvacuationSink } from '../scenarios/schema.ts';

// 8 Moore neighbor offsets and Euclidean distances
const DX = [-1, 0, 1, -1, 1, -1, 0, 1] as const;
const DY = [-1, -1, -1, 0, 0, 1, 1, 1] as const;
const DIST = [SQRT2, 1, SQRT2, 1, 1, SQRT2, 1, SQRT2] as const;
const INV_DIST = [1 / SQRT2, 1, 1 / SQRT2, 1, 1, 1 / SQRT2, 1, 1 / SQRT2] as const;

export const MAX_FLOOD_DEPTH = 2.5;

export function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

export function clampFloodDepth(v: number): number {
  return v <= 0 ? 0 : v >= MAX_FLOOD_DEPTH ? MAX_FLOOD_DEPTH : v;
}

function isDiagonalWallBlocked(
  cellType: Uint8Array,
  x: number,
  y: number,
  nx: number,
  ny: number
): boolean {
  if (nx === x || ny === y) return false;
  return (
    cellType[y * GRID_WIDTH + nx] === CellType.WALL &&
    cellType[ny * GRID_WIDTH + x] === CellType.WALL
  );
}

/**
 * Stage 1: Flood Cellular Automata (Taylor & Francis CA-DERO 2026)
 *
 * Updates water depth h(i,j,t) in meters (up to MAX_FLOOD_DEPTH = 2.5 m) across
 * the 8-neighbor Moore neighborhood N8 using discrete surface-elevation gradient
 * flux (z + h), rainfall/inflow R, and drainage coefficient d(i,j).
 *
 * Mass-conserving symmetric pairwise exchange ensures water only flows out
 * of wet cells (h > 0) toward lower total hydraulic head (z + h), preserving
 * water mass in deep basins up to 2.5 m while walls remain impermeable.
 */
export function stepFloodCA(grid: GridState, params: SimulationParams): void {
  const { cellType, elevation, drainageOrFuel, hazard, hazardNext, inflowSource } = grid;
  const R = params.rainRate;
  const gamma = params.gamma;

  for (let y = 0; y < GRID_HEIGHT; y++) {
    const rowOffset = y * GRID_WIDTH;
    for (let x = 0; x < GRID_WIDTH; x++) {
      const idx = rowOffset + x;
      if (cellType[idx] === CellType.WALL) {
        hazardNext[idx] = 0;
        continue;
      }

      const hCur = hazard[idx];
      const headCur = elevation[idx] + hCur;
      let inflow = 0;
      let outflowDemand = 0;

      for (let n = 0; n < 8; n++) {
        const nx = x + DX[n];
        const ny = y + DY[n];
        if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) continue;
        const nIdx = ny * GRID_WIDTH + nx;
        if (cellType[nIdx] === CellType.WALL) continue;
        if (isDiagonalWallBlocked(cellType, x, y, nx, ny)) continue;

        const hN = hazard[nIdx];
        const headN = elevation[nIdx] + hN;
        const diff = headN - headCur;

        if (diff > 0 && hN > 0) {
          const transfer = Math.min(hN * 0.125, gamma * diff * INV_DIST[n]);
          inflow += transfer;
        } else if (diff < 0 && hCur > 0) {
          const transferOut = Math.min(hCur * 0.125, gamma * (-diff) * INV_DIST[n]);
          outflowDemand += transferOut;
        }
      }

      const actualOutflow = outflowDemand > hCur && outflowDemand > 0 ? hCur : outflowDemand;
      const source = inflowSource[idx];
      const drain = drainageOrFuel[idx];

      // Allow internal flood depth up to MAX_FLOOD_DEPTH (2.5 m) so basin water is conserved
      const nextVal = hCur + R + source - drain + inflow - actualOutflow;
      hazardNext[idx] = clampFloodDepth(nextVal);
    }
  }

  hazard.set(hazardNext);
}

/**
 * Stage 1: Fire & Smoke Cellular Automata — adapted from Weinhouse & Augustin
 * (2025, arXiv:2510.09708) for persistent indoor heat/smoke without mid-evacuation burnout.
 *
 * Spreads across Moore N8 weighted by:
 * - local fuel density d(i,j)
 * - directional wind alignment exp(k_w * dot(v_w, u_{n->ij}))
 * - terrain slope factor (fire spreads faster upslope)
 */
export function stepFireCA(grid: GridState, params: SimulationParams): void {
  const { cellType, elevation, drainageOrFuel, hazard, hazardNext, inflowSource } = grid;
  const { windX, windY, fireSpreadRate } = params;

  for (let y = 0; y < GRID_HEIGHT; y++) {
    const rowOffset = y * GRID_WIDTH;
    for (let x = 0; x < GRID_WIDTH; x++) {
      const idx = rowOffset + x;
      if (cellType[idx] === CellType.WALL) {
        hazardNext[idx] = 0;
        continue;
      }

      const hCur = hazard[idx];
      const fuel = drainageOrFuel[idx];
      const elevCur = elevation[idx];

      let heatFlux = 0;
      for (let n = 0; n < 8; n++) {
        const nx = x + DX[n];
        const ny = y + DY[n];
        if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) continue;
        const nIdx = ny * GRID_WIDTH + nx;
        if (cellType[nIdx] === CellType.WALL) continue;
        if (isDiagonalWallBlocked(cellType, x, y, nx, ny)) continue;

        const hN = hazard[nIdx];
        if (hN <= 0.12) continue;

        const ux = -DX[n] * INV_DIST[n];
        const uy = -DY[n] * INV_DIST[n];
        const windDot = windX * ux + windY * uy;
        const windFactor = Math.exp(0.85 * windDot);

        const slope = (elevCur - elevation[nIdx]) * INV_DIST[n];
        const slopeFactor = Math.max(0.55, Math.min(1.85, 1 + 0.35 * slope));

        heatFlux += hN * windFactor * slopeFactor * INV_DIST[n];
      }

      const effectiveFuel = Math.max(0.05, fuel);
      const selfGrowth = hCur > 0.08 ? 0.085 * effectiveFuel * (1 - hCur) : 0;
      const spreadGrowth = fireSpreadRate * effectiveFuel * heatFlux;
      const sourceBoost = inflowSource[idx];

      hazardNext[idx] = clamp01(hCur + selfGrowth + spreadGrowth + sourceBoost);
    }
  }

  hazard.set(hazardNext);
}

/** Runs Stage 1 Cellular Automata for the active hazard mode. */
export function stepHazardCA(
  grid: GridState,
  mode: HazardMode,
  params: SimulationParams
): void {
  if (mode === 'flood') {
    stepFloodCA(grid, params);
  } else {
    stepFireCA(grid, params);
  }
}

/**
 * Judge Override: Tapping/dragging canvas immediately injects h = 1.0 in a localized
 * brush radius and plants a persistent source so the tapped barrier stays active.
 */
export function injectHazardAt(
  grid: GridState,
  cx: number,
  cy: number,
  mode: HazardMode,
  radius = 1
): boolean {
  let changed = false;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy > radius * radius + 0.5) continue;
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || x >= GRID_WIDTH || y < 0 || y >= GRID_HEIGHT) continue;
      const idx = y * GRID_WIDTH + x;
      if (grid.cellType[idx] === CellType.WALL) continue;

      if (grid.hazard[idx] < 1.0) {
        grid.hazard[idx] = 1.0;
        changed = true;
      }
      if (dx === 0 && dy === 0) {
        grid.inflowSource[idx] = Math.max(
          grid.inflowSource[idx],
          mode === 'flood' ? 0.18 : 0.12
        );
        if (mode === 'fire') {
          grid.drainageOrFuel[idx] = Math.max(grid.drainageOrFuel[idx], 0.75);
        }
        changed = true;
      }
    }
  }
  return changed;
}

/**
 * Judge Override: Tapping any EXIT or SHELTER cell closes or reopens the entire
 * contiguous exit/shelter cluster immediately. Returns new open state or null if not an exit.
 */
export function toggleExitAt(grid: GridState, cx: number, cy: number): boolean | null {
  if (cx < 0 || cx >= GRID_WIDTH || cy < 0 || cy >= GRID_HEIGHT) return null;
  const idx = cy * GRID_WIDTH + cx;

  let targetIdx = -1;
  if (isEvacuationSink(grid.cellType[idx]) || grid.cellType[idx] === CellType.DOOR) {
    targetIdx = idx;
  } else {
    for (let n = 0; n < 8; n++) {
      const nx = cx + DX[n];
      const ny = cy + DY[n];
      if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) continue;
      const nIdx = ny * GRID_WIDTH + nx;
      if (isEvacuationSink(grid.cellType[nIdx])) {
        targetIdx = nIdx;
        break;
      }
    }
  }
  if (targetIdx === -1) return null;

  const newOpen = grid.exitOpen[targetIdx] === 1 ? 0 : 1;
  const groupId = grid.exitGroupId[targetIdx];
  if (groupId >= 0) {
    for (let i = 0; i < GRID_SIZE; i++) {
      if (grid.exitGroupId[i] === groupId) {
        grid.exitOpen[i] = newOpen;
      }
    }
  } else {
    grid.exitOpen[targetIdx] = newOpen;
  }
  return newOpen === 1;
}

export function countOpenExitCells(grid: GridState): number {
  let count = 0;
  for (let i = 0; i < GRID_SIZE; i++) {
    if (isEvacuationSink(grid.cellType[i]) && grid.exitOpen[i] === 1) {
      count++;
    }
  }
  return count;
}

export { DX, DY, DIST };
