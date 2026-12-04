<div align="center">

# StereoScope Control

**Precision Stereo Microscope Capture, Real-Time ISP & Calibrated Measurement Suite**

[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Electron](https://img.shields.io/badge/Electron-41-47848F?style=flat-square&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?style=flat-square&logo=windows&logoColor=white)](#)

*Engineered for **RELIFE M-12 (38MP FHD)** stereo microscope cameras over **USB 2.0** and **HDMI capture**, as well as standard UVC imaging devices.*

</div>

---

## Overview

**StereoScope Control** unifies live microscope video preview, real-time Image Signal Processing (ISP), region-of-interest (ROI) cropped capture, and sub-millimetre metrology in a single desktop and browser workspace.

On Windows, a built-in DirectShow and Kernel Streaming bridge automatically identifies connected microscope hardware, prioritizes it over integrated laptop webcams or virtual cameras, and unlocks native UVC sensor controls alongside universal **H.264 MP4**, **WebM**, and **PNG** export.

---

## Key Features

### Hardware Detection & Native UVC Bridge
- **Automatic Microscope Prioritization**: Detects **RELIFE M-12** (`VID_0AC8&PID_3420`, Novatek `NT96660` UVAC) and HDMI capture cards ahead of built-in or virtual cameras.
- **Dual-Transport Capture Modes**:
  - **USB 2.0 Direct**: `1920×1080 @ 30 fps`, `1280×720 @ 30 fps`, `640×480 @ 30 fps` (`MJPG` / `H.264`).
  - **HDMI Capture Card**: `2K (2560×1440) @ 30 fps`, `1080p @ 60 fps`, `720p @ 60 fps`.
- **Zero-Dependency Native Host** ([`server/winCameraHost.cs`](server/winCameraHost.cs)): Compiles on demand using Windows' built-in `.NET Framework` compiler (`csc.exe`), exposing `IAMVideoProcAmp` / `IAMCameraControl` hardware registers and UVC Extension Unit (`Node 4, CS=4`) diagnostics.

### Real-Time Microscope ISP & Optical Tools
All ISP adjustments apply live in the viewport and are baked directly into captured images and videos:
- **White Balance**: Kelvin temperature (`2800K–9000K`), green/magenta tint, and **One-Push Auto White Balance (AWB)** sampled from the active ROI or center frame.
- **Tone & Detail**: Exposure (`EV`), Gamma (`0.4–2.6`), **Anti-Glare HDR** highlight compression for reflective solder joints, 3×3 unsharp **Sharpness**, Brightness, Contrast, Saturation, and **Ring-Light Deshadowing**.
- **Inspection & Framing**: Horizontal Mirror, Vertical Flip, **Freeze Frame**, **OSD Crosshair / Reticle**, and **Zoom (`1×–8×`) + Pan** (`Shift + Drag` or `Middle-Drag`).

### Calibrated Metrology & ROI Export
- **2-Point Millimetre Calibration**: Click two endpoints of a known distance on a ruler or stage micrometer and enter its length in `mm`. Uncalibrated millimetre readouts remain hidden so guessed figures are never displayed.
- **Persistent Per-Mode Scales**: Calibrations are stored per device and resolution in `IndexedDB` and restored automatically across sessions.
- **Interactive ROI**: Rectangle and circle overlays with `16:9` / `4:3` / `1:1` presets, drag/resize handles, and pixel-step keyboard nudging (`Arrows` = `1 px`, `Shift + Arrows` = `10 px`, `Alt + Arrows` = resize).
- **Universal Export**: Auto-saves snapshots (`.png`) and ROI-cropped recordings (constant-frame-rate **H.264 `.mp4`** via FFmpeg or **`.webm`**) to a selected local folder or `Downloads`.

---

## Quick Start (One-Click Windows)

| Step | Action | What It Does |
| :---: | :--- | :--- |
| **1** | Double-click [`install.bat`](install.bat) | Verifies/installs Node.js LTS & FFmpeg (`winget`), installs `npm` packages, and builds `dist/`. |
| **2** | Double-click [`launch.bat`](launch.bat) | Starts the local server on port `3000` and opens `http://localhost:3000` in your browser. |

---

## Manual CLI & Verification

```bash
# Install dependencies
npm install

# Run web app (http://localhost:3000)
npm run dev

# Run standalone Electron desktop app
npm run electron:dev
```

| Command | Description |
| :--- | :--- |
| `npm run lint` | Type-check the TypeScript codebase (`tsc --noEmit`) |
| `npm run verify:measurement` | Run 15 unit checks for coordinate math, zoom/pan/flip, and ISP helpers |
| `npm run verify:camera` | Probe connected cameras through the live Windows DirectShow / KS bridge |
| `npm run build` | Build the production web bundle into `dist/` |
| `npm run electron:build` | Package the Windows desktop installer into `release/` |

---

## Calibration Guide

1. Place a calibration slide or precision ruler under the microscope.
2. Open **Measurement → Calibrate** in the control sidebar.
3. Click the two endpoints of a known reference length in the viewport.
4. Enter the exact distance in millimetres (`mm`) and click **Apply**.

The `1 mm` scale bar, optional millimetre grid overlay, and ROI dimensions (`mm` width, height, diagonal, or diameter) update immediately and remain accurate under zoom, pan, and optical mirroring.

---

## System Architecture

```mermaid
flowchart LR
    UI["React Control Unit<br/>src/App.tsx"] --> ISP["Real-Time ISP & Math<br/>src/microscopeIsp.ts · src/measurement.ts"]
    UI -->|"REST /api/*"| Server["Express + Vite Server<br/>server.ts"]
    UI -->|"IPC (Desktop)"| Electron["Electron Main<br/>main.cjs"]
    Server --> Bridge["Camera Bridge<br/>server/cameraBridge.ts"]
    Server --> FFmpeg["H.264 MP4 Transcoder<br/>server/videoConverter.ts"]
    Bridge --> Host["Windows UVC / KS Host<br/>server/winCameraHost.cs"]
    Electron --> Host
    Host -->|"DirectShow + IOCTL_KS_PROPERTY"| Camera["RELIFE M-12 / UVC / HDMI"]
```

| Module | Path | Responsibility |
| :--- | :--- | :--- |
| **Control UI** | [`src/App.tsx`](src/App.tsx) | Viewport, sidebar controls, ROI interaction, calibration, and capture export |
| **ISP Engine** | [`src/microscopeIsp.ts`](src/microscopeIsp.ts) | SVG filter color matrix, tone LUT, sharpness kernel, AWB, and device matching |
| **Coordinate Math** | [`src/measurement.ts`](src/measurement.ts) | Pure `object-contain`, zoom/pan, flip, and `px/mm` geometry |
| **Backend Server** | [`server.ts`](server.ts) | Express API (`/api/camera/*`, `/api/convert/mp4`) and Vite middleware |
| **Native Bridge** | [`server/cameraBridge.ts`](server/cameraBridge.ts), [`server/winCameraHost.cs`](server/winCameraHost.cs) | DirectShow enumeration, `VideoProcAmp`/`CameraControl`, and KS XU access |
| **MP4 Converter** | [`server/videoConverter.ts`](server/videoConverter.ts) | FFmpeg WebM-to-H.264 CFR MP4 transcoding (`yuv420p`, `+faststart`) |
| **Desktop Shell** | [`main.cjs`](main.cjs) | Electron window lifecycle and native IPC handlers |
