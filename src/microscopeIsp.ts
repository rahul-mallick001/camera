/**
 * Real-time Image Signal Processing (ISP) & Native Hardware Camera Client
 * for StereoScope Control (RELIFE M-12 USB 2.0 & HDMI Capture pipelines).
 */

export interface HardwareControlRange {
  domain: 'procamp' | 'cameracontrol';
  property: string;
  min: number;
  max: number;
  step: number;
  default: number;
  current: number;
  autoSupported: boolean;
  manualSupported: boolean;
  isAuto: boolean;
}

export interface HardwareStreamMode {
  width: number;
  height: number;
  fps: number;
  codecs: string[];
}

export interface HardwareXuSelector {
  cs: number;
  length: number;
  curHex: string;
}

export interface HardwareExtensionUnit {
  nodeId: number;
  guid: string;
  numControls: number;
  selectors: HardwareXuSelector[];
}

export type CameraHardwareRole =
  | 'relife-m12-usb'
  | 'hdmi-capture'
  | 'external-uvc'
  | 'builtin-webcam'
  | 'virtual'
  | 'vimicro-uvc';

export interface HardwareCameraDevice {
  friendlyName: string;
  displayLabel: string;
  devicePath: string;
  vid: string;
  pid: string;
  role: CameraHardwareRole;
  soc: string;
  controls: HardwareControlRange[];
  modes: HardwareStreamMode[];
  extensionUnits: HardwareExtensionUnit[];
}

export interface IspSettings {
  brightness: number;   // 0..200 (100 neutral)
  contrast: number;     // 0..200 (100 neutral)
  saturate: number;     // 0..200 (100 neutral)
  exposure: number;     // -100..100 (0 neutral, EV stop gain)
  gamma: number;        // 0.4..2.6 (1.0 neutral)
  sharpness: number;    // 0..100 (0 off, unsharp convolution)
  antiGlare: number;    // 0..100 (0 off, highlight roll-off for solder joints)
  wbTemp: number;       // 2800..9000K (5500K neutral daylight)
  wbTint: number;       // -50..50 (0 neutral, green/magenta balance)
  awbR: number;         // One-push AWB channel multiplier (1.0 neutral)
  awbG: number;
  awbB: number;
  zoom: number;         // 1..8
  panX: number;         // Screen-space pan offset (px)
  panY: number;
  flipH: boolean;       // Optical horizontal mirror
  flipV: boolean;       // Optical vertical flip
  shadow: number;       // -100..100 ring-light deshadow / vignette
  crosshair: 'off' | 'cross' | 'reticle';
}

export const DEFAULT_ISP_SETTINGS: IspSettings = {
  brightness: 100,
  contrast: 100,
  saturate: 100,
  exposure: 0,
  gamma: 1.0,
  sharpness: 0,
  antiGlare: 0,
  wbTemp: 5500,
  wbTint: 0,
  awbR: 1,
  awbG: 1,
  awbB: 1,
  zoom: 1,
  panX: 0,
  panY: 0,
  flipH: false,
  flipV: false,
  shadow: 0,
  crosshair: 'off',
};

/**
 * Convert colour temperature in Kelvin (1000..12000K) to relative RGB illuminant,
 * then invert relative to 5500K neutral so lowering/raising K warms/cools as expected
 * on microscope camera WB controls.
 */
function kelvinToRgbUnit(kelvin: number): { r: number; g: number; b: number } {
  const temp = Math.max(15, Math.min(120, kelvin / 100));
  let r: number;
  let g: number;
  let b: number;

  if (temp <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(temp) - 161.1195681661;
    b = temp <= 19 ? 0 : 138.5177312231 * Math.log(temp - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(temp - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(temp - 60, -0.0755148492);
    b = 255;
  }

  return {
    r: Math.max(1, Math.min(255, r)) / 255,
    g: Math.max(1, Math.min(255, g)) / 255,
    b: Math.max(1, Math.min(255, b)) / 255,
  };
}

export function computeWhiteBalanceGains(isp: IspSettings): { r: number; g: number; b: number } {
  const ref = kelvinToRgbUnit(5500);
  const cur = kelvinToRgbUnit(isp.wbTemp);

  // Higher temp slider (>5500K) warms image; lower (<5500K) cools fluorescent/warm LEDs
  let rGain = (ref.r / cur.r) * isp.awbR;
  let gGain = (ref.g / cur.g) * isp.awbG;
  let bGain = (ref.b / cur.b) * isp.awbB;

  // Tint: negative shifts towards green, positive towards magenta (R+B)
  const tintFactor = isp.wbTint / 200;
  rGain *= 1 + tintFactor * 0.5;
  bGain *= 1 + tintFactor * 0.5;
  gGain *= 1 - tintFactor * 0.7;

  // Preserve overall luminance so WB adjustments don't blow out brightness
  const luma = 0.2126 * rGain + 0.7152 * gGain + 0.0722 * bGain;
  const norm = luma > 0.01 ? 1 / luma : 1;

  return {
    r: rGain * norm,
    g: gGain * norm,
    b: bGain * norm,
  };
}

/**
 * Builds a single 4x5 SVG `<feColorMatrix type="matrix">` combining:
 * - White balance RGB gains (Temperature + Tint + One-Push AWB)
 * - Exposure EV gain (`2^(exposure / 65)`)
 * - Brightness, Contrast, and Luminance-preserving Saturation
 */
export function buildIspColorMatrix(isp: IspSettings): string {
  const wb = computeWhiteBalanceGains(isp);
  const evGain = Math.pow(2, isp.exposure / 65);
  const brightScale = isp.brightness / 100;
  const c = isp.contrast / 100;
  const cOffset = 0.5 * (1 - c);

  const s = isp.saturate / 100;
  const lumR = 0.2126;
  const lumG = 0.7152;
  const lumB = 0.0722;

  const sr0 = (1 - s) * lumR + s;
  const sg0 = (1 - s) * lumG;
  const sb0 = (1 - s) * lumB;

  const sr1 = (1 - s) * lumR;
  const sg1 = (1 - s) * lumG + s;
  const sb1 = (1 - s) * lumB;

  const sr2 = (1 - s) * lumR;
  const sg2 = (1 - s) * lumG;
  const sb2 = (1 - s) * lumB + s;

  const rPre = wb.r * evGain * brightScale * c;
  const gPre = wb.g * evGain * brightScale * c;
  const bPre = wb.b * evGain * brightScale * c;

  const m00 = sr0 * rPre;
  const m01 = sg0 * gPre;
  const m02 = sb0 * bPre;

  const m10 = sr1 * rPre;
  const m11 = sg1 * gPre;
  const m12 = sb1 * bPre;

  const m20 = sr2 * rPre;
  const m21 = sg2 * gPre;
  const m22 = sb2 * bPre;

  const vals = [
    m00, m01, m02, 0, cOffset,
    m10, m11, m12, 0, cOffset,
    m20, m21, m22, 0, cOffset,
    0,   0,   0,   1, 0,
  ];

  return vals.map((v) => v.toFixed(4)).join(' ');
}

/**
 * Generates a 17-point lookup table for `<feFuncR/G/B type="table">` combining
 * gamma (`1 / gamma`) and soft-knee highlight anti-glare compression for shiny solder joints.
 */
export function buildToneTransferTable(gamma: number, antiGlare: number): string {
  const invGamma = 1 / Math.max(0.2, gamma);
  const strength = Math.max(0, Math.min(1, antiGlare / 100));
  const steps = 16;
  const out: string[] = [];

  for (let i = 0; i <= steps; i++) {
    const x = i / steps;
    let y = Math.pow(x, invGamma);
    if (strength > 0 && y > 0.55) {
      // Compress specular highlights above 0.55 smoothly
      const excess = (y - 0.55) / 0.45;
      const compressed = 0.55 + 0.45 * (excess / (1 + strength * 1.4 * excess));
      y = compressed;
    }
    out.push(Math.max(0, Math.min(1, y)).toFixed(4));
  }
  return out.join(' ');
}

/**
 * 3x3 unsharp convolution kernel `[0, -k, 0, -k, 1 + 4k, -k, 0, -k, 0]`.
 */
export function buildSharpnessKernel(sharpness: number): string {
  const k = (Math.max(0, Math.min(100, sharpness)) / 100) * 1.25;
  const center = 1 + 4 * k;
  return [
    0, -k, 0,
    -k, center, -k,
    0, -k, 0,
  ]
    .map((v) => v.toFixed(4))
    .join(' ');
}

/**
 * Samples the raw `<video>` frame (inside an optional percentage region or central 40% patch)
 * and computes Gray-World One-Push Auto White Balance multipliers.
 */
export function sampleOnePushWhiteBalance(
  video: HTMLVideoElement,
  regionPercent?: { x: number; y: number; width: number; height: number },
): { r: number; g: number; b: number } | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  const reg = regionPercent ?? { x: 30, y: 30, width: 40, height: 40 };
  const sx = Math.max(0, Math.floor((reg.x / 100) * vw));
  const sy = Math.max(0, Math.floor((reg.y / 100) * vh));
  const sw = Math.max(8, Math.min(vw - sx, Math.floor((reg.width / 100) * vw)));
  const sh = Math.max(8, Math.min(vh - sy, Math.floor((reg.height / 100) * vh)));

  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = 64;
  sampleCanvas.height = 64;
  const ctx = sampleCanvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, 64, 64);
  const { data } = ctx.getImageData(0, 0, 64, 64);

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const maxCh = Math.max(r, g, b);
    const minCh = Math.min(r, g, b);
    // Exclude clipped specular glare and pure shadow noise
    if (maxCh > 248 || maxCh < 12 || minCh > 242) continue;
    sumR += r;
    sumG += g;
    sumB += b;
    count++;
  }

  if (count < 20) return null;

  const avgR = sumR / count;
  const avgG = sumG / count;
  const avgB = sumB / count;
  const gray = (avgR + avgG + avgB) / 3;

  return {
    r: Math.max(0.5, Math.min(2.2, gray / Math.max(1, avgR))),
    g: Math.max(0.5, Math.min(2.2, gray / Math.max(1, avgG))),
    b: Math.max(0.5, Math.min(2.2, gray / Math.max(1, avgB))),
  };
}

/**
 * Match a WebRTC `MediaDeviceInfo`-like entry (`deviceId`, `label`) against the
 * native hardware device list returned by Windows DirectShow/KS.
 */
export function matchHardwareDevice(
  browserLabel: string,
  hwDevices: HardwareCameraDevice[],
): HardwareCameraDevice | null {
  if (!hwDevices.length) return null;
  const lower = (browserLabel || '').toLowerCase();

  // 1. Exact VID:PID match in Chromium's label, e.g. "USB CAMERA (0ac8:3420)"
  for (const hw of hwDevices) {
    if (hw.vid && hw.pid) {
      const token = `${hw.vid.toLowerCase()}:${hw.pid.toLowerCase()}`;
      if (lower.includes(token)) return hw;
    }
  }

  // 2. FriendlyName substring match
  for (const hw of hwDevices) {
    const fn = hw.friendlyName.toLowerCase().trim();
    if (fn && lower.includes(fn)) return hw;
  }

  return null;
}

/**
 * Ranks cameras so RELIFE M-12 (USB 2.0) and HDMI microscope capture cards are
 * chosen automatically ahead of built-in laptop webcams or virtual cameras.
 */
export function scoreMicroscopeCameraPriority(
  browserLabel: string,
  hw: HardwareCameraDevice | null,
): number {
  if (hw) {
    switch (hw.role) {
      case 'relife-m12-usb':
        return 100;
      case 'hdmi-capture':
        return 90;
      case 'vimicro-uvc':
      case 'external-uvc':
        return 75;
      case 'builtin-webcam':
        return 20;
      case 'virtual':
        return 5;
    }
  }
  const l = (browserLabel || '').toLowerCase();
  if (l.includes('0ac8:3420') || l.includes('relife') || l.includes('usb camera')) return 95;
  if (l.includes('hdmi') || l.includes('capture') || l.includes('cam link')) return 85;
  if (l.includes('virtual') || l.includes('obs')) return 5;
  if (l.includes('truevision') || l.includes('integrated') || l.includes('facetime')) return 20;
  return 50;
}

function getElectronIpc(): any | null {
  try {
    const w = window as any;
    if (typeof w !== 'undefined' && typeof w.require === 'function') {
      const electron = w.require('electron');
      return electron?.ipcRenderer ?? null;
    }
  } catch {}
  return null;
}

export async function fetchHardwareDevices(): Promise<{
  bridgeAvailable: boolean;
  devices: HardwareCameraDevice[];
}> {
  try {
    const res = await fetch('/api/camera/devices');
    if (res.ok) {
      return await res.json();
    }
  } catch {}

  const ipc = getElectronIpc();
  if (ipc) {
    try {
      return await ipc.invoke('camera:devices');
    } catch {}
  }
  return { bridgeAvailable: false, devices: [] };
}

export async function sendHardwareControl(params: {
  target: string;
  domain: 'procamp' | 'cameracontrol';
  property: string;
  value: number;
  isAuto?: boolean;
}): Promise<{ ok: boolean; value?: number; isAuto?: boolean; error?: string }> {
  try {
    const res = await fetch('/api/camera/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (res.ok || res.status === 422) {
      return await res.json();
    }
  } catch {}

  const ipc = getElectronIpc();
  if (ipc) {
    try {
      return await ipc.invoke('camera:control', params);
    } catch {}
  }
  return { ok: false, error: 'Hardware bridge unreachable' };
}

export async function sendHardwareReset(target: string): Promise<{ ok: boolean }> {
  try {
    const res = await fetch('/api/camera/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target }),
    });
    if (res.ok) return await res.json();
  } catch {}

  const ipc = getElectronIpc();
  if (ipc) {
    try {
      return await ipc.invoke('camera:reset', { target });
    } catch {}
  }
  return { ok: false };
}

export async function queryExtensionUnitStatus(params: {
  devicePath: string;
  guid: string;
  nodeId: number;
  cs: number;
}): Promise<{ ok: boolean; length?: number; hex?: string; error?: string }> {
  const payload = { ...params, mode: 'get' as const };
  try {
    const res = await fetch('/api/camera/xu', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok || res.status === 422) return await res.json();
  } catch {}

  const ipc = getElectronIpc();
  if (ipc) {
    try {
      return await ipc.invoke('camera:xu', payload);
    } catch {}
  }
  return { ok: false, error: 'XU bridge unreachable' };
}
