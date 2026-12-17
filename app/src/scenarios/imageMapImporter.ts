import {
  GRID_HEIGHT,
  GRID_SIZE,
  GRID_WIDTH,
  HazardMode,
  HazardPoint,
  ScenarioDefinition,
} from '../engine/types.ts';

export type CvThresholdMode = 'adaptive' | 'otsu';

export interface ImageImportOptions {
  id?: string;
  name?: string;
  hazardMode?: HazardMode;
  agentCount?: number;
  cvMode?: CvThresholdMode;
  adaptiveBiasPct?: number;
  thresholdOverride?: number;
  invertPolarity?: boolean;
  detectColorMarkers?: boolean;
  autoBorderDoors?: boolean;
  sealBorder?: boolean;
  denoiseSpeckles?: boolean;
  cellSizeMeters?: number;
  tickSeconds?: number;
}

export interface MapReachabilityAudit {
  exitCellCount: number;
  exitGroupCount: number;
  totalFloorCells: number;
  reachableFloorCells: number;
  reachableFloorPct: number;
  unreachableFloorCells: number;
  sealedExitGroups: number;
  narrowPinchExits: number;
}

export interface ImageImportResult {
  scenario: ScenarioDefinition;
  audit: MapReachabilityAudit;
  otsuThreshold: number;
  cvComputeMs?: number;
  cvModeUsed?: CvThresholdMode;
}

const DX = [-1, 0, 1, -1, 1, -1, 0, 1] as const;
const DY = [-1, -1, -1, 0, 0, 1, 1, 1] as const;

/**
 * Computes optimal grayscale threshold separating walls from walkable space
 * via Otsu's between-class variance maximization (100% deterministic).
 */
export function computeOtsuThreshold(luminance: Uint8Array): number {
  const total = luminance.length;
  if (total === 0) return 128;

  const hist = new Int32Array(256);
  let sumTotal = 0;
  for (let i = 0; i < total; i++) {
    const val = luminance[i];
    hist[val]++;
    sumTotal += val;
  }

  let weightBg = 0;
  let sumBg = 0;
  let maxVariance = -1;
  let sumBestT = 0;
  let countBestT = 0;

  for (let t = 0; t < 256; t++) {
    weightBg += hist[t];
    if (weightBg === 0) continue;
    const weightFg = total - weightBg;
    if (weightFg === 0) break;

    sumBg += t * hist[t];
    const meanBg = sumBg / weightBg;
    const meanFg = (sumTotal - sumBg) / weightFg;
    const diff = meanBg - meanFg;
    const betweenVar = weightBg * weightFg * diff * diff;

    // Average tied maxima so bimodal black/white digital maps select midpoint threshold
    if (betweenVar > maxVariance + 1e-6) {
      maxVariance = betweenVar;
      sumBestT = t;
      countBestT = 1;
    } else if (Math.abs(betweenVar - maxVariance) <= 1e-6) {
      sumBestT += t;
      countBestT++;
    }
  }

  return countBestT > 0 ? Math.round(sumBestT / countBestT) : 128;
}

/**
 * Multi-source 8-Moore BFS reachability audit from all EXIT ('E') and SHELTER ('S') cells.
 * Detects disconnected rooms, unreachable floors, and completely sealed exit clusters.
 */
export function auditLayoutReachability(layout: string[]): MapReachabilityAudit {
  const isWall = (x: number, y: number): boolean => layout[y]?.[x] === '#';
  const isSink = (x: number, y: number): boolean => {
    const ch = layout[y]?.[x];
    return ch === 'E' || ch === 'S';
  };

  const exitGroupId = new Int16Array(GRID_SIZE);
  exitGroupId.fill(-1);
  const groupCells: number[][] = [];
  const queue = new Int32Array(GRID_SIZE);

  let exitCellCount = 0;
  for (let y = 0; y < GRID_HEIGHT; y++) {
    for (let x = 0; x < GRID_WIDTH; x++) {
      const idx = y * GRID_WIDTH + x;
      if (isSink(x, y)) {
        exitCellCount++;
        if (exitGroupId[idx] === -1) {
          const gid = groupCells.length;
          const members: number[] = [];
          let head = 0;
          let tail = 0;
          queue[tail++] = idx;
          exitGroupId[idx] = gid;
          while (head < tail) {
            const cur = queue[head++];
            members.push(cur);
            const cx = cur % GRID_WIDTH;
            const cy = (cur - cx) / GRID_WIDTH;
            for (let n = 0; n < 8; n++) {
              const nx = cx + DX[n];
              const ny = cy + DY[n];
              if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) continue;
              const nIdx = ny * GRID_WIDTH + nx;
              if (isSink(nx, ny) && exitGroupId[nIdx] === -1) {
                exitGroupId[nIdx] = gid;
                queue[tail++] = nIdx;
              }
            }
          }
          groupCells.push(members);
        }
      }
    }
  }

  // BFS from all sinks simultaneously (blocking diagonal wall corner-cutting)
  const visited = new Uint8Array(GRID_SIZE);
  let head = 0;
  let tail = 0;
  for (let y = 0; y < GRID_HEIGHT; y++) {
    for (let x = 0; x < GRID_WIDTH; x++) {
      if (isSink(x, y)) {
        const idx = y * GRID_WIDTH + x;
        visited[idx] = 1;
        queue[tail++] = idx;
      }
    }
  }

  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % GRID_WIDTH;
    const cy = (cur - cx) / GRID_WIDTH;
    for (let n = 0; n < 8; n++) {
      const dx = DX[n];
      const dy = DY[n];
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) continue;
      if (isWall(nx, ny)) continue;
      if (dx !== 0 && dy !== 0 && (isWall(nx, cy) || isWall(cx, ny))) continue;
      const nIdx = ny * GRID_WIDTH + nx;
      if (!visited[nIdx]) {
        visited[nIdx] = 1;
        queue[tail++] = nIdx;
      }
    }
  }

  let totalFloorCells = 0;
  let reachableFloorCells = 0;
  for (let y = 0; y < GRID_HEIGHT; y++) {
    for (let x = 0; x < GRID_WIDTH; x++) {
      if (isWall(x, y) || isSink(x, y)) continue;
      totalFloorCells++;
      if (visited[y * GRID_WIDTH + x]) {
        reachableFloorCells++;
      }
    }
  }

  // Check if any exit group is completely sealed (0 adjacent non-sink walkable floor cells)
  // or severely pinched (<= 1 unobstructed interior neighbor cell = 0.5 m choke)
  let sealedExitGroups = 0;
  let narrowPinchExits = 0;
  for (const members of groupCells) {
    const adjacentFloors = new Set<number>();
    for (const idx of members) {
      const cx = idx % GRID_WIDTH;
      const cy = (idx - cx) / GRID_WIDTH;
      for (let n = 0; n < 8; n++) {
        const dx = DX[n];
        const dy = DY[n];
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) continue;
        if (isWall(nx, ny) || isSink(nx, ny)) continue;
        if (dx !== 0 && dy !== 0 && (isWall(nx, cy) || isWall(cx, ny))) continue;
        adjacentFloors.add(ny * GRID_WIDTH + nx);
      }
    }
    if (adjacentFloors.size === 0) {
      sealedExitGroups++;
    } else if (adjacentFloors.size === 1) {
      narrowPinchExits++;
    }
  }

  const unreachableFloorCells = totalFloorCells - reachableFloorCells;
  const reachableFloorPct =
    totalFloorCells > 0 ? (reachableFloorCells / totalFloorCells) * 100 : 0;

  return {
    exitCellCount,
    exitGroupCount: groupCells.length,
    totalFloorCells,
    reachableFloorCells,
    reachableFloorPct,
    unreachableFloorCells,
    sealedExitGroups,
    narrowPinchExits,
  };
}

/**
 * Builds elevation, drainage/fuel matrices, and calibrated ScenarioDefinition
 * from an edited 60x40 ASCII layout + hazards.
 */
export function buildScenarioFromLayout(
  layout: string[],
  initialHazards: HazardPoint[],
  options: ImageImportOptions = {}
): { scenario: ScenarioDefinition; audit: MapReachabilityAudit } {
  const hazardMode: HazardMode = options.hazardMode ?? 'fire';
  const agentCount = Math.max(50, Math.min(400, Math.round(options.agentCount ?? 180)));
  const cellSizeMeters = options.cellSizeMeters ?? 0.5;
  const tickSeconds = options.tickSeconds ?? 0.5;
  const name = (options.name ?? 'Uploaded Evacuation Map').trim() || 'Uploaded Evacuation Map';
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const id = options.id ?? `custom_${slug || 'map'}`;

  const elevation: number[][] = [];
  const drainageOrFuel: number[][] = [];

  for (let y = 0; y < GRID_HEIGHT; y++) {
    const elevRow: number[] = [];
    const dfRow: number[] = [];
    const row = layout[y];
    for (let x = 0; x < GRID_WIDTH; x++) {
      const ch = row[x];
      if (hazardMode === 'flood') {
        const slopeElev = 0.2 + 1.8 * (x / (GRID_WIDTH - 1));
        elevRow.push(ch === 'S' ? 2.5 : Number(slopeElev.toFixed(3)));
        dfRow.push(ch === '#' ? 0 : ch === 'R' ? 0.015 : 0.012);
      } else {
        elevRow.push(0.2);
        dfRow.push(ch === '#' ? 0 : ch === 'E' || ch === 'S' ? 0.05 : 0.45);
      }
    }
    elevation.push(elevRow);
    drainageOrFuel.push(dfRow);
  }

  const cleanHazards = initialHazards.filter((h) => {
    if (h.x < 0 || h.x >= GRID_WIDTH || h.y < 0 || h.y >= GRID_HEIGHT) return false;
    return layout[h.y][h.x] !== '#';
  });

  const scenario: ScenarioDefinition = {
    id,
    name,
    subtitle: `Uploaded 60x40 floor-plan (${hazardMode === 'flood' ? 'Flood CA' : 'Fire/Smoke CA'})`,
    hazardMode,
    width: GRID_WIDTH,
    height: GRID_HEIGHT,
    cellSizeMeters,
    tickSeconds,
    defaultAgents: agentCount,
    defaultParams: {
      agentCount,
      alpha: hazardMode === 'flood' ? 6.5 : 8.5,
      beta: 0.55,
      lambda: hazardMode === 'flood' ? 12.0 : 22.0,
      mu: 1.5,
      hCrit: hazardMode === 'flood' ? 0.65 : 0.72,
      rerouteInterval: 5,
      rainRate: hazardMode === 'flood' ? 0.012 : 0,
      gamma: hazardMode === 'flood' ? 0.12 : 0.08,
      windX: hazardMode === 'fire' ? 0.2 : 0,
      windY: hazardMode === 'fire' ? 0.05 : 0,
      fireSpreadRate: hazardMode === 'fire' ? 0.075 : 0,
    },
    layout,
    elevation,
    drainageOrFuel,
    initialHazards: cleanHazards,
    maxTicks: 280,
  };

  const audit = auditLayoutReachability(layout);
  return { scenario, audit };
}

/**
 * Pure deterministic 60x40 RGBA pixel buffer -> ScenarioDefinition converter.
 * Computes Rec. 709 luminance, Otsu's threshold, optional green exit & red hazard markers,
 * optional outer perimeter sealing, and BFS reachability audit without any DOM dependency.
 */
export function imagePixelsToScenario(
  rgba: Uint8ClampedArray,
  options: ImageImportOptions = {}
): ImageImportResult {
  if (rgba.length < GRID_SIZE * 4) {
    throw new Error(`Expected at least ${GRID_SIZE * 4} RGBA bytes for 60x40 image, got ${rgba.length}.`);
  }

  const luminance = new Uint8Array(GRID_SIZE);
  for (let i = 0; i < GRID_SIZE; i++) {
    const off = i * 4;
    const alpha = rgba[off + 3];
    // Treat transparent PNG background as white walkable space rather than dark wall
    const r = alpha < 128 ? 255 : rgba[off];
    const g = alpha < 128 ? 255 : rgba[off + 1];
    const b = alpha < 128 ? 255 : rgba[off + 2];
    luminance[i] = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
  }

  const otsuThreshold = computeOtsuThreshold(luminance);
  const threshold = options.thresholdOverride ?? otsuThreshold;
  const invertPolarity = options.invertPolarity ?? false;
  const detectColorMarkers = options.detectColorMarkers ?? true;

  let gridChars: string[][] = Array.from({ length: GRID_HEIGHT }, () =>
    Array.from({ length: GRID_WIDTH }, () => '.')
  );
  const initialHazards: HazardPoint[] = [];

  for (let y = 0; y < GRID_HEIGHT; y++) {
    for (let x = 0; x < GRID_WIDTH; x++) {
      const i = y * GRID_WIDTH + x;
      const off = i * 4;
      const alpha = rgba[off + 3];
      const r = alpha < 128 ? 255 : rgba[off];
      const g = alpha < 128 ? 255 : rgba[off + 1];
      const b = alpha < 128 ? 255 : rgba[off + 2];

      if (detectColorMarkers) {
        if (g > 140 && g > r * 1.25 && g > b * 1.25) {
          gridChars[y][x] = 'E';
          continue;
        }
        if (r > 160 && r > g * 1.35 && r > b * 1.35) {
          gridChars[y][x] = '.';
          initialHazards.push({ x, y, intensity: 0.92 });
          continue;
        }
      }

      const lum = luminance[i];
      const isWall = invertPolarity ? lum >= threshold : lum < threshold;
      gridChars[y][x] = isWall ? '#' : '.';
    }
  }

  // Apply optional post-processing: border gap promotion, 3x3 speckle denoise, border seal
  gridChars = finalizeBinaryGrid(gridChars, options);

  const layout = gridChars.map((row) => row.join(''));
  const { scenario, audit } = buildScenarioFromLayout(layout, initialHazards, options);

  return {
    scenario,
    audit,
    otsuThreshold,
    cvModeUsed: 'otsu',
  };
}

function classifyPixelHsvMarker(r: number, g: number, b: number): 'E' | 'H' | null {
  const rf = r / 255;
  const gf = g / 255;
  const bf = b / 255;
  const max = Math.max(rf, gf, bf);
  const min = Math.min(rf, gf, bf);
  const delta = max - min;
  if (max < 0.25 || delta < 0.14) return null;
  const sat = delta / max;
  if (sat < 0.26) return null;

  let hue = 0;
  if (max === rf) hue = ((gf - bf) / delta) % 6;
  else if (max === gf) hue = (bf - rf) / delta + 2;
  else hue = (rf - gf) / delta + 4;
  hue *= 60;
  if (hue < 0) hue += 360;

  if (hue >= 82 && hue <= 165 && g > r * 1.15 && g > b * 1.12) return 'E';
  if ((hue <= 22 || hue >= 338) && r > g * 1.25 && r > b * 1.25) return 'H';
  return null;
}

function finalizeBinaryGrid(gridIn: string[][], options: ImageImportOptions): string[][] {
  let gridChars = gridIn.map((row) => [...row]);

  // Promote short open boundary gaps (width 1..6 cells) to EXIT ('E') when requested
  if (options.autoBorderDoors) {
    const markEdgeRun = (coords: [number, number][]) => {
      let run: [number, number][] = [];
      const flush = () => {
        if (run.length >= 1 && run.length <= 6 && run.length < coords.length - 4) {
          for (const [rx, ry] of run) {
            if (gridChars[ry][rx] === '.') gridChars[ry][rx] = 'E';
          }
        }
        run = [];
      };
      for (const [cx, cy] of coords) {
        if (gridChars[cy][cx] === '.') run.push([cx, cy]);
        else flush();
      }
      flush();
    };
    markEdgeRun(Array.from({ length: GRID_WIDTH }, (_, x) => [x, 0]));
    markEdgeRun(Array.from({ length: GRID_WIDTH }, (_, x) => [x, GRID_HEIGHT - 1]));
    markEdgeRun(Array.from({ length: GRID_HEIGHT }, (_, y) => [0, y]));
    markEdgeRun(Array.from({ length: GRID_HEIGHT }, (_, y) => [GRID_WIDTH - 1, y]));
  }

  // Deterministic 3x3 morphological isolated-speckle cleaner (mirrors Weinhouse 2025 mask cleanup)
  if (options.denoiseSpeckles) {
    const cleaned = gridChars.map((row) => [...row]);
    for (let y = 1; y < GRID_HEIGHT - 1; y++) {
      for (let x = 1; x < GRID_WIDTH - 1; x++) {
        const cur = gridChars[y][x];
        if (cur === 'E' || cur === 'S') continue;
        let wallNeighbors = 0;
        for (let n = 0; n < 8; n++) {
          if (gridChars[y + DY[n]][x + DX[n]] === '#') wallNeighbors++;
        }
        if (cur === '#' && wallNeighbors <= 1) {
          cleaned[y][x] = '.';
        } else if (cur === '.' && wallNeighbors >= 7) {
          cleaned[y][x] = '#';
        }
      }
    }
    gridChars = cleaned;
  }

  if (options.sealBorder ?? true) {
    for (let x = 0; x < GRID_WIDTH; x++) {
      if (gridChars[0][x] !== 'E' && gridChars[0][x] !== 'S') gridChars[0][x] = '#';
      if (gridChars[GRID_HEIGHT - 1][x] !== 'E' && gridChars[GRID_HEIGHT - 1][x] !== 'S') {
        gridChars[GRID_HEIGHT - 1][x] = '#';
      }
    }
    for (let y = 0; y < GRID_HEIGHT; y++) {
      if (gridChars[y][0] !== 'E' && gridChars[y][0] !== 'S') gridChars[y][0] = '#';
      if (gridChars[y][GRID_WIDTH - 1] !== 'E' && gridChars[y][GRID_WIDTH - 1] !== 'S') {
        gridChars[y][GRID_WIDTH - 1] = '#';
      }
    }
  }

  return gridChars;
}

/**
 * Multi-stage offline Computer Vision floorplan scanner operating on a supersampled
 * high-resolution RGBA buffer (typically 360x240 = 6x6 sub-pixels per 0.5 m grid cell).
 * Combines Integral-Image Bradley-Roth adaptive thresholding (shadow-resilient),
 * Sobel edge gradients (thin pen/pencil line preservation), and HSV exit/hazard scanning.
 */
export function analyzeHighResFloorplan(
  rgba: Uint8ClampedArray,
  srcW = 360,
  srcH = 240,
  options: ImageImportOptions = {}
): ImageImportResult {
  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const totalPixels = srcW * srcH;
  if (rgba.length < totalPixels * 4 || srcW < GRID_WIDTH || srcH < GRID_HEIGHT) {
    throw new Error(`Expected >= ${totalPixels * 4} RGBA bytes for ${srcW}x${srcH} CV buffer.`);
  }

  const lum = new Uint8Array(totalPixels);
  const integral = new Float64Array(totalPixels);

  for (let y = 0; y < srcH; y++) {
    let rowSum = 0;
    for (let x = 0; x < srcW; x++) {
      const idx = y * srcW + x;
      const off = idx * 4;
      const a = rgba[off + 3];
      const r = a < 128 ? 255 : rgba[off];
      const g = a < 128 ? 255 : rgba[off + 1];
      const b = a < 128 ? 255 : rgba[off + 2];
      const yVal = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
      lum[idx] = yVal;
      rowSum += yVal;
      integral[idx] = y === 0 ? rowSum : rowSum + integral[(y - 1) * srcW + x];
    }
  }

  const otsuThreshold = computeOtsuThreshold(lum);
  const cvMode: CvThresholdMode = options.cvMode ?? 'adaptive';
  const biasFactor = 1.0 - (options.adaptiveBiasPct ?? 14) / 100.0;
  const halfWin = Math.max(8, Math.floor(srcW / 16));
  const globalThresh = options.thresholdOverride ?? otsuThreshold;
  const invertPolarity = options.invertPolarity ?? false;
  const detectColorMarkers = options.detectColorMarkers ?? true;

  // Binary sub-pixel wall mask + Sobel gradient magnitude on hi-res image
  const subWall = new Uint8Array(totalPixels);
  const subEdge = new Uint8Array(totalPixels);

  for (let y = 0; y < srcH; y++) {
    const y1 = Math.max(0, y - halfWin);
    const y2 = Math.min(srcH - 1, y + halfWin);
    for (let x = 0; x < srcW; x++) {
      const x1 = Math.max(0, x - halfWin);
      const x2 = Math.min(srcW - 1, x + halfWin);
      const idx = y * srcW + x;

      if (cvMode === 'adaptive') {
        const count = (x2 - x1 + 1) * (y2 - y1 + 1);
        const br = integral[y2 * srcW + x2];
        const tr = y1 > 0 ? integral[(y1 - 1) * srcW + x2] : 0;
        const bl = x1 > 0 ? integral[y2 * srcW + (x1 - 1)] : 0;
        const tl = y1 > 0 && x1 > 0 ? integral[(y1 - 1) * srcW + (x1 - 1)] : 0;
        const localSum = br - tr - bl + tl;
        const isDark = lum[idx] * count < localSum * biasFactor;
        subWall[idx] = (invertPolarity ? !isDark : isDark) ? 1 : 0;
      } else {
        const isDark = lum[idx] < globalThresh;
        subWall[idx] = (invertPolarity ? !isDark : isDark) ? 1 : 0;
      }

      if (x > 0 && x < srcW - 1 && y > 0 && y < srcH - 1) {
        const gx =
          -lum[(y - 1) * srcW + (x - 1)] +
          lum[(y - 1) * srcW + (x + 1)] -
          2 * lum[y * srcW + (x - 1)] +
          2 * lum[y * srcW + (x + 1)] -
          lum[(y + 1) * srcW + (x - 1)] +
          lum[(y + 1) * srcW + (x + 1)];
        const gy =
          -lum[(y - 1) * srcW + (x - 1)] -
          2 * lum[(y - 1) * srcW + x] -
          lum[(y - 1) * srcW + (x + 1)] +
          lum[(y + 1) * srcW + (x - 1)] +
          2 * lum[(y + 1) * srcW + x] +
          lum[(y + 1) * srcW + (x + 1)];
        const mag = Math.abs(gx) + Math.abs(gy);
        if (mag > 220) subEdge[idx] = 1;
      }
    }
  }

  let gridChars: string[][] = Array.from({ length: GRID_HEIGHT }, () =>
    Array.from({ length: GRID_WIDTH }, () => '.')
  );
  const initialHazards: HazardPoint[] = [];

  for (let gy = 0; gy < GRID_HEIGHT; gy++) {
    const sy0 = Math.floor((gy * srcH) / GRID_HEIGHT);
    const sy1 = Math.max(sy0 + 1, Math.floor(((gy + 1) * srcH) / GRID_HEIGHT));
    for (let gx = 0; gx < GRID_WIDTH; gx++) {
      const sx0 = Math.floor((gx * srcW) / GRID_WIDTH);
      const sx1 = Math.max(sx0 + 1, Math.floor(((gx + 1) * srcW) / GRID_WIDTH));

      let pixCount = 0;
      let darkCount = 0;
      let edgeCount = 0;
      let greenCount = 0;
      let redCount = 0;
      let lumSum = 0;

      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const idx = sy * srcW + sx;
          pixCount++;
          darkCount += subWall[idx];
          edgeCount += subEdge[idx];
          lumSum += lum[idx];

          if (detectColorMarkers) {
            const off = idx * 4;
            const a = rgba[off + 3];
            if (a >= 128) {
              const marker = classifyPixelHsvMarker(rgba[off], rgba[off + 1], rgba[off + 2]);
              if (marker === 'E') greenCount++;
              else if (marker === 'H') redCount++;
            }
          }
        }
      }

      if (detectColorMarkers) {
        if (greenCount >= Math.max(2, pixCount * 0.18)) {
          gridChars[gy][gx] = 'E';
          continue;
        }
        if (redCount >= Math.max(2, pixCount * 0.18)) {
          gridChars[gy][gx] = '.';
          initialHazards.push({ x: gx, y: gy, intensity: 0.92 });
          continue;
        }
      }

      const darkFrac = darkCount / pixCount;
      const edgeFrac = edgeCount / pixCount;
      if (cvMode === 'adaptive') {
        // Combine adaptive dark density and Sobel thin-line edge presence so thin pen walls stay solid
        gridChars[gy][gx] =
          darkFrac >= 0.25 || (edgeFrac >= 0.34 && darkFrac >= 0.1) ? '#' : '.';
      } else {
        const blockMean = lumSum / pixCount;
        const isWall = invertPolarity ? blockMean >= globalThresh : blockMean < globalThresh;
        gridChars[gy][gx] = isWall || darkFrac >= 0.4 ? '#' : '.';
      }
    }
  }

  gridChars = finalizeBinaryGrid(gridChars, options);
  const layout = gridChars.map((row) => row.join(''));
  const { scenario, audit } = buildScenarioFromLayout(layout, initialHazards, options);
  const cvComputeMs =
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tStart;

  return {
    scenario,
    audit,
    otsuThreshold,
    cvComputeMs,
    cvModeUsed: cvMode,
  };
}
