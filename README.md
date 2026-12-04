# StereoScope Control

Desktop and web controller for stereo microscope cameras (**RELIFE M-12 38MP FHD** over **USB 2.0** and **HDMI capture**, plus standard UVC devices) featuring real-time ISP controls, ROI-cropped recording, and calibrated millimetre measurement.

---

## Quick Start (Windows One-Click)

1. **Install**: Double-click [`install.bat`](install.bat) (installs dependencies, checks Node.js & FFmpeg, builds bundle).
2. **Launch**: Double-click [`launch.bat`](launch.bat) (starts the local server and opens `http://localhost:3000`).

---

## Capabilities

- **RELIFE M-12 & UVC Hardware Bridge** — Automatically prioritizes `VID_0AC8&PID_3420` (Novatek `NT96660`) and HDMI capture cards; exposes native `IAMVideoProcAmp` / `IAMCameraControl` sliders and UVC Extension Unit (`Node 4, CS=4`) probing via [`server/winCameraHost.cs`](server/winCameraHost.cs).
- **USB 2.0 & HDMI Capture Modes** — Supports `1080p@30`, `720p@30`, `480p@30` (USB 2.0) and `2K@30`, `1080p@60`, `720p@60` (HDMI capture).
- **Real-Time Microscope ISP** — Exposure (EV), Gamma, Anti-Glare HDR, 3×3 Sharpness, White Balance (Temp, Tint, One-Push AWB), Ring-Light Deshadowing, Mirror/Flip, Freeze Frame, OSD Reticle, and Zoom (`1×–8×`) + Pan.
- **Calibrated Measurement & ROI** — 2-point `px/mm` calibration persisted per device/resolution in `IndexedDB`, live `1 mm` scale bar, millimetre grid, and interactive rectangle/circle ROI with keyboard nudging.
- **MP4, WebM & PNG Export** — Auto-saves snapshots (`.png`) and ROI-cropped videos (H.264 `.mp4` via FFmpeg or `.webm`) to a chosen folder or `Downloads`.

---

## Manual CLI

```bash
npm install
npm run dev          # Web app at http://localhost:3000
npm run electron:dev # Electron desktop app
```

| Script | Purpose |
| :--- | :--- |
| `npm run lint` | TypeScript check (`tsc --noEmit`) |
| `npm run verify:measurement` | Measurement geometry & ISP unit checks |
| `npm run verify:camera` | Live Windows DirectShow / KS camera bridge check |
| `npm run build` | Production Vite build (`dist/`) |
| `npm run electron:build` | Package Windows installer (`release/`) |

---

## Architecture

| Component | Path | Role |
| :--- | :--- | :--- |
| Frontend UI | [`src/App.tsx`](src/App.tsx) | React 19 + Tailwind v4 viewport, ROI, calibration & controls |
| Microscope ISP | [`src/microscopeIsp.ts`](src/microscopeIsp.ts) | SVG filter ISP, One-Push AWB & hardware bridge client |
| Measurement Math | [`src/measurement.ts`](src/measurement.ts) | Pure screen/sensor/`mm` coordinate transforms |
| Backend Server | [`server.ts`](server.ts), [`server/cameraBridge.ts`](server/cameraBridge.ts), [`server/videoConverter.ts`](server/videoConverter.ts) | Express + Vite server, `/api/camera/*` & H.264 `/api/convert/mp4` |
| Desktop & Native Host | [`main.cjs`](main.cjs), [`server/winCameraHost.cs`](server/winCameraHost.cs) | Electron IPC & Windows DirectShow/KS bridge |
