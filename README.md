# BASICs — Bi-Layer Automata & Shortest-Path Intelligent Crowd Simulator

An offline-first evacuation modeling simulator and companion interactive guide built with Vite, React, TypeScript, HTML5 Canvas, and Web Workers.

## Live Deployments
- **Working Simulator Application**: https://basics-app-deploy.vercel.app/
- **Project Guide & Interactive Docs**: https://basics-escape.vercel.app/

## Repository Structure
- `app/` — Full Vite + React + TypeScript simulation engine (4 coupled stages: Hazard CA, Potential Energy Field crowd stepping, Dynamic Reverse Dijkstra routing, offline 360x240 Computer Vision floorplan scanner), Vitest suite (`16` tests), and 100-trial Monte Carlo benchmark script (`benchmark_results.csv`).
- `docs-site/` — Static interactive documentation site deployed at `basics-escape.vercel.app`.
- `video/` — HyperFrames 90-second product demonstration video (`exports/BASICS_FINAL.mp4`), editable scene HTML/GSAP compositions, narration script, synchronized `.srt` subtitles, and production report.

## Local Development (`app/`)
```bash
cd app
npm install
npm test
npm run build
```
