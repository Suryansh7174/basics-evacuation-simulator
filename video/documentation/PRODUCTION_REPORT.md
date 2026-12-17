# BASICS — 90-Second Product Demonstration Production Report (Editorial Revision)

## 1. Final Deliverable Verification
- **Primary Export**: `exports/BASICS_FINAL.mp4`
- **Container & Streams**: MP4 (`H.264 High`, `1920x1080`, `16:9`, `yuv420p`, `bt709`, `30.00 fps`, `2700` frames, `90.000 s`, `27,047,927 bytes` / `~25.8 MB`) + Stereo `AAC LC` (`48000 Hz`, `192 kbps`, `90.000 s`).
- **Pre-Render Audit (`hyperframes lint` + `hyperframes check --json`)**:
  - `lint`: `0` errors, `0` warnings
  - `runtime`: `0` errors, `0` warnings
  - `layout`: `0` errors, `0` warnings across 10 sampled timeline positions
  - `contrast`: `57/57` checks passed (WCAG AA compliant)
  - `craft`: `0` errors, `0` warnings across 599 sampled frames
  - `audio`: `0` errors, `0` warnings
- **Post-Render Verification (`ffprobe` / `ffmpeg`)**:
  - **Black frames (`blackdetect=d=0.1:pix_th=0.10`)**: `0` black intervals across `0.000–90.000 s`.
  - **Audio Loudness (measured numerically via `ffmpeg ebur128`, not subjectively auditioned)**: Integrated `-14.0 LUFS`, LRA `5.2 LU`, True Peak `-1.2 dBFS` (`0` clipping).
  - **Decoded Frame Inspection**: Uncropped frames verified at `5.0s`, `11.5s`, `29.0s`, `38.0s`, `48.0s`, and `68.5s`.
  - **Content Audit**: Zero occurrences of competition-specific labels (`RSBVP`) or limitation disclaimers anywhere in narration, subtitles, visuals, or storyboard.

## 2. Scene Flow, Objectives & Applications
1. **Scene 1 (`scenes/opening/index.html`, `00:00–00:08`)**: Highlights frozen corridor signage bottlenecks vs adaptive route shifts using a custom Figma 3D isometric before/after illustration (`assets/illustrations/slide3_3d_scenario.png`).
2. **Scene 2 (`scenes/introduction/index.html`, `00:08–00:20`)**: Introduces BASICS full expansion alongside live platform recording (`clip_vercel_live_docs.mp4`) and core objectives (zero-backend offline portability, coupled hazard-crowd routing, drill stress-testing).
3. **Scene 3 (`scenes/architecture/index.html`, `00:20–00:43`)**: Presents the 4 coupled stages (Hazard CA, Potential Field Crowd for up to 400 walkers, Dynamic Reverse Dijkstra every 5 ticks, and `360x240` Floorplan Vision Scanner with `100.0%` reachability audit) alongside real captured views (`clip_crowd_vectors.mp4` and `assets/screenshots/basics-cv-scanner.png`).
4. **Scene 4 (`scenes/demonstration/index.html`, `00:43–01:00`)**: Full-screen Split-Screen recordings (`clip_kv_split_live.mp4` and `clip_odisha_flood_live.mp4`) showing live hazard injection and coastal flood shelter rerouting side-by-side against static baseline paths.
5. **Scene 5 (`scenes/evaluation/index.html`, `01:00–01:15`)**: Reports live-simulated benchmark results across 600 paired runs (`100` trials per map):
   - School Campus (`Fire`, `N=200`): `215.6 t` -> `102.8 t` (`-52.3%`, `97.81%` safe)
   - Coastal Flood Ward (`Flood`, `N=200`): `272.1 t` -> `94.0 t` (`-65.5%`, `99.54%` safe)
   - Auditorium Hall (`Fire`, `N=300`): `216.1 t` -> `83.5 t` (`-61.4%`, `99.95%` safe)
   - Compute latency: `0.343–0.436 ms/tick`.
   - Highlights practical use cases: signage & bottleneck audits, campus/venue drill planning, and urban flood shelter routing.
6. **Scene 6 (`scenes/closing/index.html`, `01:15–01:30`)**: General offline deployment summary for schools, civic auditoriums, transit hubs, and emergency coordinators across desktop, `1280x800` tablet, and mobile browsers, closing cleanly on `basics-escape.vercel.app`.
7. **Synchronized Captions (`scenes/captions/index.html`)**: Matched to all 13 Kokoro narration cues (`audio/subtitles/subtitles.srt`).

## 3. Exact Local Plugins, Skills & Tools Used
From local installations on this workstation (`C:\Users\surya\.gemini\config\plugins\`, `C:\Users\surya\.agents\skills\`, and project `.agents\skills\`):
- **`figma` plugin (`C:\Users\surya\.gemini\config\plugins\figma\`) + `figma_figma` MCP server**:
  - Skills read & applied: `figma-create-new-file`, `figma-use`, `figma-generate-design`, `figma-use-motion`, `figma-3d-transforms`.
  - MCP calls executed: `whoami`, `create_new_file` (`xjAUB6Ha6241yzZr8DI0Ve`), `create_session` (`2952ac15-74e6-4f60-bc42-da83fe1806cb`), plus `use_figma` (which hit the Figma Starter plan MCP tool call limit `mcp_rate_limit_paywall` on `team::1714907899270513178`). To keep execution offline and error-free without paid upgrades, we incorporated our previously created Figma 3D isometric asset (`assets/illustrations/slide3_3d_scenario.png`) and crafted the architectural editorial motion directly in HyperFrames.
- **`top-tier-design-skills` plugin (`C:\Users\surya\.gemini\config\plugins\top-tier-design-skills\`)**:
  - Applied `frontend-design`, `impeccable` (`craft-floor.md` + `animate.md`), and `design-taste-frontend` to eliminate boxy card stacks, uppercase monospace eyebrow tags, and hard offset borders in favor of editorial hairline dividers, soft surface depth, and clean typography.
- **HyperFrames video suite (`heygen-com/hyperframes` in `.agents/skills/`)**:
  - Used `hyperframes` (`v0.10.46`) and `hyperframes-cli` (`lint`, `check --json --snapshots`, `render --quality delivery --low-memory-mode`) plus `brag` (`C:\Users\surya\.agents\skills\brag\`) guidelines (`story.md`, `look.md`, `sound.md`, `captions.md`, `runtimes.md`).
- **Local Capture, Voice & Encoding Stack**:
  - Local `kokoro-onnx` (`kokoro-v1.0.int8.onnx` + `voices-v1.0.bin`, voice `am_michael`, `speed=1.14`) + procedural harmonic underscore WAV (`assets/music/documentary_underscore.wav`), Python `playwright 1.66.0` driving Microsoft Edge (`1920x1080`), portable Node `v22.21.1`, and `FFmpeg 9.0.2` / `FFprobe 4.0.2`.
