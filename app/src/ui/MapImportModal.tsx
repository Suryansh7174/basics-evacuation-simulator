import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  GRID_HEIGHT,
  GRID_WIDTH,
  HazardMode,
  HazardPoint,
  ScenarioDefinition,
} from '../engine/types.ts';
import {
  analyzeHighResFloorplan,
  auditLayoutReachability,
  buildScenarioFromLayout,
  CvThresholdMode,
} from '../scenarios/imageMapImporter.ts';

const CV_W = 360;
const CV_H = 240;
import { validateScenario } from '../scenarios/schema.ts';
import { CameraIcon, UploadIcon } from './Icons.tsx';

export type ImportBrush = 'wall' | 'floor' | 'exit' | 'door' | 'hazard';

interface MapImportModalProps {
  file?: File | null;
  startInCamera?: boolean;
  onCancel: () => void;
  onConfirm: (scenario: ScenarioDefinition) => void;
}

export const MapImportModal: React.FC<MapImportModalProps> = ({
  file = null,
  startInCamera = false,
  onCancel,
  onConfirm,
}) => {
  const [viewMode, setViewMode] = useState<'camera' | 'preview'>(() =>
    startInCamera && !file ? 'camera' : 'preview'
  );
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraStatus, setCameraStatus] = useState<'idle' | 'starting' | 'live' | 'error'>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [rgbaBuffer, setRgbaBuffer] = useState<Uint8ClampedArray | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [scenarioName, setScenarioName] = useState<string>(() =>
    file
      ? file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Uploaded Evacuation Map'
      : 'Camera Scanned Map'
  );
  const [hazardMode, setHazardMode] = useState<HazardMode>('fire');
  const [agentCount, setAgentCount] = useState<number>(180);

  const [cvMode, setCvMode] = useState<CvThresholdMode>('adaptive');
  const [adaptiveBiasPct, setAdaptiveBiasPct] = useState<number>(14);
  const [cvComputeMs, setCvComputeMs] = useState<number>(0);
  const [threshold, setThreshold] = useState<number>(128);
  const [otsuDefault, setOtsuDefault] = useState<number>(128);
  const [invertPolarity, setInvertPolarity] = useState<boolean>(false);
  const [detectColorMarkers, setDetectColorMarkers] = useState<boolean>(true);
  const [autoBorderDoors, setAutoBorderDoors] = useState<boolean>(false);
  const [sealBorder, setSealBorder] = useState<boolean>(true);
  const [denoiseSpeckles, setDenoiseSpeckles] = useState<boolean>(true);
  const [underlayOpacity, setUnderlayOpacity] = useState<number>(0.4);
  const [activeBrush, setActiveBrush] = useState<ImportBrush>('exit');

  const [layoutRows, setLayoutRows] = useState<string[]>(() =>
    Array.from({ length: GRID_HEIGHT }, () => '.'.repeat(GRID_WIDTH))
  );
  const [hazards, setHazards] = useState<HazardPoint[]>([]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const fallbackCameraInputRef = useRef<HTMLInputElement | null>(null);
  const fallbackUploadInputRef = useRef<HTMLInputElement | null>(null);
  const draggingRef = useRef<boolean>(false);
  const lastCellRef = useRef<{ x: number; y: number } | null>(null);

  const stopCameraStream = useCallback(() => {
    if (cameraStreamRef.current) {
      for (const track of cameraStreamRef.current.getTracks()) {
        track.stop();
      }
      cameraStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const applyScannedCanvas = useCallback(
    (offscreen: HTMLCanvasElement, previewUrl: string, nextName?: string) => {
      const ctx = offscreen.getContext('2d');
      if (!ctx) {
        setLoadError('Unable to acquire 2D Canvas context for pixel extraction.');
        return;
      }
      const data = ctx.getImageData(0, 0, CV_W, CV_H).data;
      setRgbaBuffer(data);
      setImageUrl(previewUrl);
      if (nextName) setScenarioName(nextName);

      const initial = analyzeHighResFloorplan(data, CV_W, CV_H, {
        name: nextName ?? scenarioName,
        hazardMode,
        agentCount,
        cvMode,
        adaptiveBiasPct,
        invertPolarity,
        detectColorMarkers,
        autoBorderDoors,
        sealBorder,
        denoiseSpeckles,
      });
      setThreshold(initial.otsuThreshold);
      setOtsuDefault(initial.otsuThreshold);
      setCvComputeMs(initial.cvComputeMs ?? 0);
      setLayoutRows(initial.scenario.layout);
      setHazards(initial.scenario.initialHazards);
      setLoadError(null);
      setViewMode('preview');
    },
    [
      adaptiveBiasPct,
      agentCount,
      autoBorderDoors,
      cvMode,
      denoiseSpeckles,
      detectColorMarkers,
      hazardMode,
      invertPolarity,
      scenarioName,
      sealBorder,
    ]
  );

  const loadImageFile = useCallback(
    (sourceFile: File) => {
      stopCameraStream();
      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
      }
      const url = URL.createObjectURL(sourceFile);
      activeObjectUrlRef.current = url;
      const cleanName =
        sourceFile.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() ||
        'Camera Scanned Map';

      const img = new Image();
      img.onload = () => {
        const offscreen = document.createElement('canvas');
        offscreen.width = CV_W;
        offscreen.height = CV_H;
        const ctx = offscreen.getContext('2d');
        if (!ctx) {
          setLoadError('Unable to acquire 2D Canvas context for pixel extraction.');
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, CV_W, CV_H);
        ctx.drawImage(img, 0, 0, CV_W, CV_H);
        applyScannedCanvas(offscreen, url, cleanName);
      };
      img.onerror = () => {
        setLoadError('Could not decode image. Please select a valid PNG, JPEG, or WebP map.');
      };
      img.src = url;
    },
    [applyScannedCanvas, stopCameraStream]
  );

  // Decode initial uploaded file if launched via Upload Map
  useEffect(() => {
    if (file) {
      loadImageFile(file);
    }
    return () => {
      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
        activeObjectUrlRef.current = null;
      }
    };
  }, [file]);

  // Start or stop live MediaStream camera feed whenever viewMode === 'camera'
  useEffect(() => {
    if (viewMode !== 'camera') {
      stopCameraStream();
      setCameraStatus('idle');
      return;
    }

    let cancelled = false;
    setCameraStatus('starting');
    setCameraError(null);

    const openStream = async () => {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        if (!cancelled) {
          setCameraStatus('error');
          setCameraError(
            'Live browser video stream is unavailable on this browser/context. Use Open Phone Camera below to shoot directly with your camera app.'
          );
        }
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1280 },
              height: { ideal: 800 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }

        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }

        cameraStreamRef.current = stream;
        const vid = videoRef.current;
        if (vid) {
          vid.srcObject = stream;
          if (vid.readyState < 1) {
            await new Promise<void>((resolve) => {
              const onReady = () => {
                vid.removeEventListener('loadedmetadata', onReady);
                resolve();
              };
              vid.addEventListener('loadedmetadata', onReady, { once: true });
            });
          }
          await vid.play().catch(() => {});
        }
        if (!cancelled) {
          setCameraStatus('live');
        }
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : String(err);
          setCameraStatus('error');
          setCameraError(
            `Camera stream unavailable (${msg}). Allow camera permission or tap Open Phone Camera below.`
          );
        }
      }
    };

    void openStream();

    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [viewMode, facingMode, stopCameraStream]);

  const handleCaptureVideoFrame = () => {
    const vid = videoRef.current;
    if (!vid || vid.videoWidth === 0 || vid.videoHeight === 0) {
      setCameraError('Waiting for camera video frame...');
      return;
    }

    // Crop source video symmetrically to 3:2 matching the visible viewfinder reticle
    const vw = vid.videoWidth;
    const vh = vid.videoHeight;
    const targetAspect = CV_W / CV_H;
    const srcAspect = vw / vh;
    let sx = 0;
    let sy = 0;
    let sw = vw;
    let sh = vh;
    if (srcAspect > targetAspect) {
      sw = vh * targetAspect;
      sx = (vw - sw) / 2;
    } else if (srcAspect < targetAspect) {
      sh = vw / targetAspect;
      sy = (vh - sh) / 2;
    }

    const offscreen = document.createElement('canvas');
    offscreen.width = CV_W;
    offscreen.height = CV_H;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, CV_W, CV_H);
    ctx.drawImage(vid, sx, sy, sw, sh, 0, 0, CV_W, CV_H);

    const snapshotUrl = offscreen.toDataURL('image/png');
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
    stopCameraStream();
    applyScannedCanvas(offscreen, snapshotUrl, 'Camera Scanned Map');
  };

  const recomputeFromPixels = (opts: {
    nextCvMode?: CvThresholdMode;
    nextBias?: number;
    nextThreshold?: number;
    nextInvert?: boolean;
    nextColorMarkers?: boolean;
    nextAutoDoors?: boolean;
    nextSeal?: boolean;
    nextDenoise?: boolean;
  }) => {
    if (!rgbaBuffer) return;
    const res = analyzeHighResFloorplan(rgbaBuffer, CV_W, CV_H, {
      name: scenarioName,
      hazardMode,
      agentCount,
      cvMode: opts.nextCvMode ?? cvMode,
      adaptiveBiasPct: opts.nextBias ?? adaptiveBiasPct,
      thresholdOverride: opts.nextThreshold ?? threshold,
      invertPolarity: opts.nextInvert ?? invertPolarity,
      detectColorMarkers: opts.nextColorMarkers ?? detectColorMarkers,
      autoBorderDoors: opts.nextAutoDoors ?? autoBorderDoors,
      sealBorder: opts.nextSeal ?? sealBorder,
      denoiseSpeckles: opts.nextDenoise ?? denoiseSpeckles,
    });
    setCvComputeMs(res.cvComputeMs ?? 0);
    setLayoutRows(res.scenario.layout);
    setHazards(res.scenario.initialHazards);
  };

  const audit = useMemo(() => auditLayoutReachability(layoutRows), [layoutRows]);

  // Render editable 60x40 grid over translucent underlay
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cellPx = 10; // 600 x 400 crisp modal canvas
    const w = GRID_WIDTH * cellPx;
    const h = GRID_HEIGHT * cellPx;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    ctx.clearRect(0, 0, w, h);

    const hazardSet = new Set(hazards.map((hz) => `${hz.x},${hz.y}`));

    for (let y = 0; y < GRID_HEIGHT; y++) {
      const row = layoutRows[y];
      for (let x = 0; x < GRID_WIDTH; x++) {
        const ch = row[x];
        const px = x * cellPx;
        const py = y * cellPx;

        if (ch === '#') {
          ctx.fillStyle = 'rgba(28, 31, 36, 0.88)';
          ctx.fillRect(px, py, cellPx, cellPx);
        } else if (ch === 'E' || ch === 'S') {
          ctx.fillStyle = 'rgba(21, 128, 61, 0.9)';
          ctx.fillRect(px, py, cellPx, cellPx);
        } else if (ch === 'D') {
          ctx.fillStyle = 'rgba(15, 76, 129, 0.55)';
          ctx.fillRect(px, py, cellPx, cellPx);
        } else {
          ctx.fillStyle = 'rgba(245, 244, 240, 0.42)';
          ctx.fillRect(px, py, cellPx, cellPx);
        }

        if (hazardSet.has(`${x},${y}`)) {
          ctx.fillStyle = hazardMode === 'flood' ? 'rgba(14, 165, 233, 0.88)' : 'rgba(220, 38, 38, 0.88)';
          ctx.fillRect(px + 1, py + 1, cellPx - 2, cellPx - 2);
        }
      }
    }

    ctx.strokeStyle = 'rgba(28, 31, 36, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= GRID_WIDTH; x++) {
      const px = x * cellPx + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
    }
    for (let y = 0; y <= GRID_HEIGHT; y++) {
      const py = y * cellPx + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(w, py);
    }
    ctx.stroke();
  }, [layoutRows, hazards, hazardMode, viewMode]);

  const applyBrushAt = (x: number, y: number) => {
    if (activeBrush === 'hazard') {
      setLayoutRows((prev) => {
        if (prev[y][x] !== '#') return prev;
        const rowChars = prev[y].split('');
        rowChars[x] = '.';
        const next = [...prev];
        next[y] = rowChars.join('');
        return next;
      });
      setHazards((prev) => {
        if (prev.some((hz) => hz.x === x && hz.y === y)) return prev;
        return [...prev, { x, y, intensity: 0.92 }];
      });
      return;
    }

    const ch =
      activeBrush === 'wall'
        ? '#'
        : activeBrush === 'exit'
        ? 'E'
        : activeBrush === 'door'
        ? 'D'
        : '.';

    setLayoutRows((prev) => {
      if (prev[y][x] === ch) return prev;
      const rowChars = prev[y].split('');
      rowChars[x] = ch;
      const next = [...prev];
      next[y] = rowChars.join('');
      return next;
    });

    if (ch === '#') {
      setHazards((prev) => prev.filter((hz) => !(hz.x === x && hz.y === y)));
    }
  };

  const toCell = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(GRID_WIDTH - 1, Math.floor(((e.clientX - rect.left) / rect.width) * GRID_WIDTH)));
    const y = Math.max(0, Math.min(GRID_HEIGHT - 1, Math.floor(((e.clientY - rect.top) / rect.height) * GRID_HEIGHT)));
    return { x, y };
  };

  const handleConfirm = () => {
    try {
      const built = buildScenarioFromLayout(layoutRows, hazards, {
        name: scenarioName,
        hazardMode,
        agentCount,
      });
      const validated = validateScenario(built.scenario);
      onConfirm(validated);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  };

  const canLaunch = !loadError && rgbaBuffer !== null && audit.exitCellCount >= 1;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Import Evacuation Map Image">
      <div className="modal-sheet">
        <div className="modal-header">
          <div>
            <h2 style={{ margin: 0, fontSize: '15px', fontWeight: 700 }}>
              {viewMode === 'camera'
                ? 'Live Camera Floorplan Scanner (360x240 -> 60x40)'
                : 'Floorplan Computer Vision Scanner (360x240 -> 60x40)'}
            </h2>
            <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
              {viewMode === 'camera'
                ? 'Point camera flat above the printed or hand-drawn map, align within frame, and capture.'
                : 'Offline shadow-safe Bradley-Roth + Sobel wall scan + HSV exits + BFS connectivity check.'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            {viewMode === 'preview' && (
              <button
                type="button"
                className="ctrl-btn"
                onClick={() => setViewMode('camera')}
              >
                <CameraIcon />
                <span>Live Camera</span>
              </button>
            )}
            <button
              type="button"
              className="ctrl-btn"
              onClick={() => {
                stopCameraStream();
                onCancel();
              }}
            >
              Close
            </button>
          </div>
        </div>

        <input
          ref={fallbackCameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) loadImageFile(f);
            e.target.value = '';
          }}
        />
        <input
          ref={fallbackUploadInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) loadImageFile(f);
            e.target.value = '';
          }}
        />

        {viewMode === 'camera' ? (
          <div className="modal-body">
            <div className="modal-canvas-col">
              <div className="import-stage">
                <video ref={videoRef} className="import-video" autoPlay playsInline muted />
                {cameraStatus === 'live' && <div className="import-reticle" aria-hidden="true" />}
              </div>
              <div className="tool-group">
                <button
                  type="button"
                  className="ctrl-btn is-active"
                  style={{ flex: 2 }}
                  disabled={cameraStatus !== 'live'}
                  onClick={handleCaptureVideoFrame}
                >
                  <CameraIcon />
                  <span>Capture Frame &amp; Scan</span>
                </button>
                <button
                  type="button"
                  className="ctrl-btn"
                  style={{ flex: 1 }}
                  onClick={() =>
                    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
                  }
                >
                  Flip Camera
                </button>
              </div>
            </div>

            <div className="modal-controls-col">
              <div className="panel-block">
                <h3 className="panel-heading">
                  <span>Camera Status</span>
                  <span
                    className="tabular"
                    style={{
                      color:
                        cameraStatus === 'live'
                          ? '#15803D'
                          : cameraStatus === 'error'
                          ? '#B91C1C'
                          : 'var(--ink-muted)',
                    }}
                  >
                    {cameraStatus === 'live'
                      ? `LIVE (${facingMode === 'environment' ? 'REAR' : 'FRONT'})`
                      : cameraStatus === 'starting'
                      ? 'STARTING...'
                      : 'FALLBACK READY'}
                  </span>
                </h3>
                <p style={{ margin: 0, fontSize: '12px', color: 'var(--ink-muted)' }}>
                  Hold the camera steady overhead with all outer walls inside the dashed frame.
                  Once captured, Bradley-Roth local thresholding removes hand shadows in ~22 ms.
                </p>
                {cameraError && (
                  <div
                    role="alert"
                    style={{
                      fontSize: '12px',
                      color: '#B91C1C',
                      border: '1px solid #B91C1C',
                      padding: '8px',
                      background: '#FAF9F6',
                    }}
                  >
                    {cameraError}
                  </div>
                )}
              </div>

              <div className="panel-block">
                <h3 className="panel-heading">Direct Photo Options</h3>
                <button
                  type="button"
                  className="ctrl-btn is-primary"
                  onClick={() => fallbackCameraInputRef.current?.click()}
                >
                  <CameraIcon />
                  <span>Open Phone Camera App</span>
                </button>
                <button
                  type="button"
                  className="ctrl-btn"
                  onClick={() => fallbackUploadInputRef.current?.click()}
                >
                  <UploadIcon />
                  <span>Choose Image File</span>
                </button>
                {rgbaBuffer && (
                  <button
                    type="button"
                    className="ctrl-btn"
                    onClick={() => setViewMode('preview')}
                  >
                    Back to Last Scan
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
        <div className="modal-body">
          <div className="modal-canvas-col">
            <div className="import-stage">
              {imageUrl && (
                <img
                  src={imageUrl}
                  alt="Uploaded map reference underlay"
                  className="import-underlay"
                  style={{ opacity: underlayOpacity }}
                />
              )}
              <canvas
                ref={canvasRef}
                className="import-canvas"
                aria-label="Editable 60x40 converted floor-plan grid"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  draggingRef.current = true;
                  const pos = toCell(e);
                  if (pos) {
                    lastCellRef.current = pos;
                    applyBrushAt(pos.x, pos.y);
                  }
                }}
                onPointerMove={(e) => {
                  if (!draggingRef.current) return;
                  const pos = toCell(e);
                  if (
                    pos &&
                    (!lastCellRef.current ||
                      lastCellRef.current.x !== pos.x ||
                      lastCellRef.current.y !== pos.y)
                  ) {
                    lastCellRef.current = pos;
                    applyBrushAt(pos.x, pos.y);
                  }
                }}
                onPointerUp={(e) => {
                  draggingRef.current = false;
                  lastCellRef.current = null;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                onPointerCancel={() => {
                  draggingRef.current = false;
                  lastCellRef.current = null;
                }}
              />
            </div>

            <div className="tool-group" role="group" aria-label="Touch-up Grid Brushes">
              {(
                [
                  ['wall', 'Wall (#)'],
                  ['floor', 'Floor (.)'],
                  ['exit', 'Exit (E)'],
                  ['door', 'Door (D)'],
                  ['hazard', 'Hazard'],
                ] as [ImportBrush, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`ctrl-btn ${
                    activeBrush === key
                      ? key === 'hazard'
                        ? 'is-danger-active'
                        : 'is-active'
                      : ''
                  }`}
                  aria-pressed={activeBrush === key}
                  onClick={() => setActiveBrush(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="modal-controls-col">
            <div className="panel-block">
              <h3 className="panel-heading">
                <span>BFS Reachability Audit</span>
                <span
                  className="tabular"
                  style={{
                    color:
                      audit.exitCellCount === 0 || audit.sealedExitGroups > 0
                        ? '#B91C1C'
                        : '#15803D',
                  }}
                >
                  {audit.exitCellCount === 0
                    ? 'NEEDS EXIT'
                    : audit.sealedExitGroups > 0
                    ? `${audit.sealedExitGroups} SEALED EXIT`
                    : `${audit.reachableFloorPct.toFixed(1)}% REACHABLE`}
                </span>
              </h3>
              <div className="kpi-grid tabular">
                <div className="kpi-cell">
                  <span className="kpi-label">Detected Exits</span>
                  <span className="kpi-value">
                    {audit.exitCellCount} cells ({audit.exitGroupCount} grp)
                  </span>
                </div>
                <div className="kpi-cell">
                  <span className="kpi-label">Reachable Floor</span>
                  <span className="kpi-value">
                    {audit.reachableFloorPct.toFixed(1)}% ({audit.unreachableFloorCells} isolated)
                  </span>
                </div>
              </div>
              {audit.exitCellCount === 0 && (
                <div style={{ fontSize: '12px', color: '#B91C1C' }}>
                  Paint at least 1 Exit (E) cell on the grid to enable testing in BASICs.
                </div>
              )}
              {audit.sealedExitGroups > 0 && (
                <div style={{ fontSize: '12px', color: '#B91C1C' }}>
                  Warning: {audit.sealedExitGroups} exit cluster(s) are sealed by walls with zero floor access.
                </div>
              )}
              {audit.narrowPinchExits > 0 && (
                <div style={{ fontSize: '12px', color: '#B45309' }}>
                  Note: {audit.narrowPinchExits} exit cluster(s) open through a single 0.5 m pinch cell.
                </div>
              )}
            </div>

            <div className="panel-block">
              <h3 className="panel-heading">
                <span>Computer Vision Scan ({cvComputeMs.toFixed(1)} ms)</span>
              </h3>

              <div className="tool-group">
                <button
                  type="button"
                  className={`ctrl-btn ${cvMode === 'adaptive' ? 'is-active' : ''}`}
                  aria-pressed={cvMode === 'adaptive'}
                  style={{ flex: 1 }}
                  onClick={() => {
                    setCvMode('adaptive');
                    recomputeFromPixels({ nextCvMode: 'adaptive' });
                  }}
                >
                  Photo Shadow CV
                </button>
                <button
                  type="button"
                  className={`ctrl-btn ${cvMode === 'otsu' ? 'is-active' : ''}`}
                  aria-pressed={cvMode === 'otsu'}
                  style={{ flex: 1 }}
                  onClick={() => {
                    setCvMode('otsu');
                    recomputeFromPixels({ nextCvMode: 'otsu' });
                  }}
                >
                  Clean Print (Otsu={otsuDefault})
                </button>
              </div>

              {cvMode === 'adaptive' ? (
                <label className="slider-row">
                  <span className="slider-header">
                    <span>Shadow Sensitivity (%)</span>
                    <span className="tabular">{adaptiveBiasPct}%</span>
                  </span>
                  <input
                    className="slider-input"
                    type="range"
                    min={4}
                    max={28}
                    step={1}
                    value={adaptiveBiasPct}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setAdaptiveBiasPct(v);
                      recomputeFromPixels({ nextBias: v });
                    }}
                  />
                </label>
              ) : (
                <label className="slider-row">
                  <span className="slider-header">
                    <span>Wall Threshold (Otsu={otsuDefault})</span>
                    <span className="tabular">{threshold}</span>
                  </span>
                  <input
                    className="slider-input"
                    type="range"
                    min={1}
                    max={254}
                    step={1}
                    value={threshold}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setThreshold(v);
                      recomputeFromPixels({ nextThreshold: v });
                    }}
                  />
                </label>
              )}

              <label className="slider-row">
                <span className="slider-header">
                  <span>Reference Underlay Opacity</span>
                  <span className="tabular">{Math.round(underlayOpacity * 100)}%</span>
                </span>
                <input
                  className="slider-input"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={underlayOpacity}
                  onChange={(e) => setUnderlayOpacity(Number(e.target.value))}
                />
              </label>

              <div className="tool-group">
                <button
                  type="button"
                  className={`ctrl-btn ${invertPolarity ? 'is-active' : ''}`}
                  aria-pressed={invertPolarity}
                  style={{ flex: 1 }}
                  onClick={() => {
                    const next = !invertPolarity;
                    setInvertPolarity(next);
                    recomputeFromPixels({ nextInvert: next });
                  }}
                >
                  Invert Walls
                </button>
                <button
                  type="button"
                  className={`ctrl-btn ${detectColorMarkers ? 'is-active' : ''}`}
                  aria-pressed={detectColorMarkers}
                  style={{ flex: 1 }}
                  onClick={() => {
                    const next = !detectColorMarkers;
                    setDetectColorMarkers(next);
                    recomputeFromPixels({ nextColorMarkers: next });
                  }}
                >
                  Green/Red Markers
                </button>
              </div>

              <div className="tool-group">
                <button
                  type="button"
                  className={`ctrl-btn ${autoBorderDoors ? 'is-active' : ''}`}
                  aria-pressed={autoBorderDoors}
                  style={{ flex: 1 }}
                  onClick={() => {
                    const next = !autoBorderDoors;
                    setAutoBorderDoors(next);
                    recomputeFromPixels({ nextAutoDoors: next });
                  }}
                >
                  Auto-Find Outer Doors
                </button>
                <button
                  type="button"
                  className={`ctrl-btn ${denoiseSpeckles ? 'is-active' : ''}`}
                  aria-pressed={denoiseSpeckles}
                  style={{ flex: 1 }}
                  onClick={() => {
                    const next = !denoiseSpeckles;
                    setDenoiseSpeckles(next);
                    recomputeFromPixels({ nextDenoise: next });
                  }}
                >
                  Denoise Speckles
                </button>
              </div>

              <button
                type="button"
                className={`ctrl-btn ${sealBorder ? 'is-active' : ''}`}
                aria-pressed={sealBorder}
                onClick={() => {
                  const next = !sealBorder;
                  setSealBorder(next);
                  recomputeFromPixels({ nextSeal: next });
                }}
              >
                Seal Perimeter Frame
              </button>
            </div>

            <div className="panel-block">
              <h3 className="panel-heading">Scenario Settings</h3>
              <label className="slider-row">
                <span className="slider-header">Scenario Name</span>
                <input
                  type="text"
                  className="text-input"
                  value={scenarioName}
                  onChange={(e) => setScenarioName(e.target.value)}
                />
              </label>

              <div className="tool-group">
                <button
                  type="button"
                  className={`ctrl-btn ${hazardMode === 'fire' ? 'is-danger-active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => setHazardMode('fire')}
                >
                  Fire / Smoke
                </button>
                <button
                  type="button"
                  className={`ctrl-btn ${hazardMode === 'flood' ? 'is-active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => setHazardMode('flood')}
                >
                  Flood Runoff
                </button>
              </div>

              <label className="slider-row">
                <span className="slider-header">
                  <span>Agent Count (50–400)</span>
                  <span className="tabular">{agentCount}</span>
                </span>
                <input
                  className="slider-input"
                  type="range"
                  min={50}
                  max={400}
                  step={10}
                  value={agentCount}
                  onChange={(e) => setAgentCount(Number(e.target.value))}
                />
              </label>
            </div>

            {loadError && (
              <div
                role="alert"
                style={{
                  fontSize: '12px',
                  color: '#B91C1C',
                  border: '1px solid #B91C1C',
                  padding: '8px',
                  background: '#FAF9F6',
                }}
              >
                {loadError}
              </div>
            )}

            <button
              type="button"
              className="ctrl-btn is-primary"
              disabled={!canLaunch}
              onClick={handleConfirm}
            >
              Load &amp; Test in BASICs
            </button>
          </div>
        </div>
        )}
      </div>
    </div>
  );
};
