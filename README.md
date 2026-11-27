# StereoScope Control

A desktop and browser application for **stereo microscope camera capture, real-time image signal processing (ISP), region-of-interest (ROI) recording, and calibrated millimetre measurement**—engineered for **RELIFE M-12 (38MP FHD)** microscope cameras over **USB 2.0** and **HDMI capture**, as well as standard UVC cameras.

---

## Features

### Hardware Detection & Direct UVC / KS Bridge
- **Automatic Microscope Prioritization**: Automatically identifies **RELIFE M-12** (`VID_0AC8&PID_3420`, Novatek `NT96660` UVAC) and HDMI capture cards ahead of built-in webcams and virtual cameras.
- **USB 2.0 & HDMI Capture Modes**:
  - **Direct USB 2.0**: `1920×1080 @ 30 fps`, `1280×720 @ 30 fps`, `640×480 @ 30 fps` (MJPG / H.264).
  - **HDMI Capture Card**: `2K (2560×1440) @ 30 fps`, `1080p @ 60 fps`, `720p @ 60 fps`.
- **Native Windows DirectShow & Kernel Streaming Bridge** ([`server/winCameraHost.cs`](server/winCameraHost.cs)):
  - Compiles on-demand using the built-in Windows `.NET Framework` compiler (`csc.exe`) with zero native `node-gyp` dependencies.
  - Exposes native `IAMVideoProcAmp` & `IAMCameraControl` hardware sliders when supported by the connected camera or capture card.
  - Supports querying the Novatek `NT96660` UVC Extension Unit (`GUID c987a729-59d3-4569-8467-ff0849fc19e8`, Node 4, Selector 4).

### Real-Time Microscope ISP & Optical Controls
All ISP adjustments run in real time on the live viewport and are baked into PNG snapshots and video recordings:
- **White Balance**: Kelvin temperature (`2800K–9000K`), green/magenta tint, and **One-Push Auto White Balance (AWB)** sampled from the active ROI or center frame.
- **Tone & Detail**: Exposure (EV), Gamma (`0.4–2.6`), **Anti-Glare (HDR highlight roll-off)** for reflective solder joints, 3×3 unsharp **Sharpness**, Brightness, Contrast, Saturation, and **Ring-Light Deshadowing**.
- **Optical & Inspection Tools**: Horizontal Mirror, Vertical Flip, **Freeze Frame**, **OSD Crosshair / Reticle**, and **Scroll Zoom (`1×–8×`) + Pan** (`Shift + Drag` or `Middle-Drag`).

### Precision Measurement & ROI Capture
- **2-Point Millimetre Calibration**: Click two endpoints of a known distance on a ruler or calibration slide and enter the length in `mm`. Millimetre readings stay hidden until calibrated so unverified estimates are never shown.
- **Persistent Per-Mode Scales**: Calibrations are saved per device and resolution in `IndexedDB`; switching resolutions automatically restores matching scales or prompts recalibration.
- **Interactive ROI**: Rectangle or circle ROI with `16:9` / `4:3` / `1:1` presets, mouse drag/resize, and keyboard nudging (arrow keys move by `1 px`, `Shift` by `10 px`, `Alt + Arrows` resize).
- **Direct Export**: Snapshot (`PNG`) and ROI-cropped video recording (`WebM` / `MP4`) with optional auto-save to a selected local folder via the File System Access API.

---

## Architecture

| Layer | Files | Purpose |
| :--- | :--- | :--- |
| **Frontend UI** | [`src/App.tsx`](src/App.tsx), [`src/index.css`](src/index.css) | React 19 + Tailwind CSS v4 control unit, viewport, ROI overlay, and calibration UI |
| **Microscope ISP** | [`src/microscopeIsp.ts`](src/microscopeIsp.ts) | SVG `<filter>` matrix/LUT/convolve ISP, One-Push AWB sampler, and hardware bridge client |
| **Geometry & Scale** | [`src/measurement.ts`](src/measurement.ts) | Pure coordinate math for `object-contain` letterboxing, zoom/pan, H/V flip, and `px/mm` |
| **Web Server** | [`server.ts`](server.ts), [`server/cameraBridge.ts`](server/cameraBridge.ts) | Express + Vite dev/prod server and `/api/camera/*` hardware endpoints |
| **Desktop Wrapper** | [`main.cjs`](main.cjs) | Electron main process with native `camera:*` IPC handlers |
| **Windows UVC/KS Host** | [`server/winCameraHost.cs`](server/winCameraHost.cs) | DirectShow & `IOCTL_KS_PROPERTY` native camera controller |

---

## Getting Started

### Prerequisites
- **Node.js** (v18+ recommended)
- **Windows 10/11** for the native DirectShow / Kernel Streaming hardware bridge (WebRTC preview & ISP also work cross-platform)

### Installation
```bash
npm install
```

### Run in Browser
```bash
npm run dev
```
Open `http://localhost:3000` in a Chromium-based browser. *(Browser camera access requires `http://localhost` or `https://`.)*

### Run as Desktop App (Electron)
```bash
npm run electron:dev
```

---

## Calibration Workflow

1. Place a ruler or stage micrometer in the microscope field of view.
2. Click **Calibrate** in the **Measurement** panel.
3. Click the two endpoints of a known length in the viewport.
4. Enter the real distance in millimetres and click **Apply**.

The live `1 mm` scale bar, optional millimetre grid overlay, and ROI dimensions (`mm` width, height, diagonal, or diameter) update automatically and remain accurate under zoom, pan, and optical flips.

---

## Verification & Build Scripts

| Command | Description |
| :--- | :--- |
| `npm run lint` | Type-check the TypeScript codebase (`tsc --noEmit`) |
| `npm run verify:measurement` | Run unit checks for screen/sensor/millimetre math and ISP helpers |
| `npm run verify:camera` | Test the native Windows UVC/KS bridge against connected cameras |
| `npm run build` | Build the production web bundle into `dist/` |
| `npm run electron:build` | Package the Electron desktop installer into `release/` |
