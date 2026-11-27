import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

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

const CSC_CANDIDATES = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
];

let compiledExePromise: Promise<string | null> | null = null;

function resolveCsSourcePath(): string {
  return path.resolve(process.cwd(), 'server', 'winCameraHost.cs');
}

function resolveHostExePath(): string {
  const cacheDir = path.join(os.tmpdir(), 'stereoscope-control-bridge');
  fs.mkdirSync(cacheDir, { recursive: true });
  return path.join(cacheDir, 'winCameraHost.exe');
}

export async function ensureCameraHostBinary(): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  if (compiledExePromise) return compiledExePromise;

  compiledExePromise = (async () => {
    const csPath = resolveCsSourcePath();
    if (!fs.existsSync(csPath)) return null;

    const exePath = resolveHostExePath();
    const csStat = fs.statSync(csPath);
    if (fs.existsSync(exePath)) {
      const exeStat = fs.statSync(exePath);
      if (exeStat.mtimeMs >= csStat.mtimeMs && exeStat.size > 0) {
        return exePath;
      }
    }

    const cscPath = CSC_CANDIDATES.find((candidate) => fs.existsSync(candidate));
    if (!cscPath) return null;

    try {
      await execFileAsync(
        cscPath,
        ['/nologo', '/optimize+', `/out:${exePath}`, csPath],
        { windowsHide: true, timeout: 15000 },
      );
      return fs.existsSync(exePath) ? exePath : null;
    } catch (err) {
      console.error('[CameraBridge] Failed to compile winCameraHost.cs:', err);
      compiledExePromise = null;
      return null;
    }
  })();

  return compiledExePromise;
}

async function runCameraHost(args: string[]): Promise<any> {
  const exe = await ensureCameraHostBinary();
  if (!exe) {
    return { ok: false, error: 'Native Windows UVC/KS bridge unavailable on this host' };
  }
  const { stdout } = await execFileAsync(exe, args, {
    windowsHide: true,
    timeout: 8000,
    maxBuffer: 2 * 1024 * 1024,
  });
  return JSON.parse(stdout.trim());
}

export async function listHardwareCameras(): Promise<{
  platform: string;
  bridgeAvailable: boolean;
  devices: HardwareCameraDevice[];
}> {
  if (process.platform !== 'win32') {
    return { platform: process.platform, bridgeAvailable: false, devices: [] };
  }
  try {
    const res = await runCameraHost(['list']);
    return {
      platform: process.platform,
      bridgeAvailable: Boolean(res?.ok),
      devices: Array.isArray(res?.devices) ? res.devices : [],
    };
  } catch (err) {
    console.error('[CameraBridge] listHardwareCameras error:', err);
    return { platform: process.platform, bridgeAvailable: false, devices: [] };
  }
}

export async function setHardwareCameraControl(params: {
  target: string;
  domain: 'procamp' | 'cameracontrol';
  property: string;
  value: number;
  isAuto?: boolean;
}): Promise<{ ok: boolean; value?: number; isAuto?: boolean; error?: string }> {
  return runCameraHost([
    'set',
    params.target,
    params.domain,
    params.property,
    String(Math.round(params.value)),
    params.isAuto ? 'true' : 'false',
  ]);
}

export async function resetHardwareCameraControls(target: string): Promise<{
  ok: boolean;
  resetCount?: number;
  error?: string;
}> {
  return runCameraHost(['reset', target]);
}

export async function queryOrSendExtensionUnit(params: {
  devicePath: string;
  mode: 'get' | 'set';
  guid: string;
  nodeId: number;
  cs: number;
  hexPayload?: string;
}): Promise<{ ok: boolean; length?: number; hex?: string; written?: number; error?: string }> {
  const args = [
    'xu',
    params.devicePath,
    params.mode,
    String(params.nodeId),
    String(params.cs),
    params.guid,
  ];
  if (params.hexPayload) args.push(params.hexPayload);
  return runCameraHost(args);
}
