import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import ffmpegStaticPath from 'ffmpeg-static';

const execFileAsync = promisify(execFile);

export function resolveFfmpegPath(): string {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const wingetLink = path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe');
    if (fsSync.existsSync(wingetLink)) return wingetLink;

    const wingetPkgs = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    if (fsSync.existsSync(wingetPkgs)) {
      for (const entry of fsSync.readdirSync(wingetPkgs)) {
        if (entry.startsWith('Gyan.FFmpeg')) {
          const pkgDir = path.join(wingetPkgs, entry);
          for (const sub of fsSync.readdirSync(pkgDir)) {
            const candidate = path.join(pkgDir, sub, 'bin', 'ffmpeg.exe');
            if (fsSync.existsSync(candidate)) return candidate;
          }
        }
      }
    }
  }

  if (ffmpegStaticPath && fsSync.existsSync(ffmpegStaticPath)) {
    return ffmpegStaticPath;
  }

  return 'ffmpeg';
}

export async function transcodeWebmToMp4(inputBuffer: Buffer, targetFps = 30): Promise<Buffer> {
  const ffmpegPath = resolveFfmpegPath();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stereoscope-mp4-'));
  const inFile = path.join(tmpDir, 'input.webm');
  const outFile = path.join(tmpDir, 'output.mp4');
  const fps = Number.isFinite(targetFps) && targetFps >= 5 && targetFps <= 120 ? Math.round(targetFps) : 30;

  try {
    await fs.writeFile(inFile, inputBuffer);
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-fflags',
        '+genpts',
        '-i',
        inFile,
        '-vf',
        'pad=ceil(iw/2)*2:ceil(ih/2)*2',
        '-c:v',
        'libx264',
        '-profile:v',
        'main',
        '-level',
        '4.0',
        '-preset',
        'fast',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        '-fps_mode',
        'cfr',
        '-r',
        String(fps),
        '-movflags',
        '+faststart',
        '-an',
        outFile,
      ],
      { windowsHide: true, timeout: 120000 },
    );
    return await fs.readFile(outFile);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
