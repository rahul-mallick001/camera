/**
 * Verifies the native Windows DirectShow + Kernel Streaming UVC/XU bridge
 * against connected cameras (including RELIFE M-12 VID_0AC8&PID_3420 when plugged in).
 * Run with: npm run verify:camera
 */
import assert from 'node:assert/strict';
import {
  ensureCameraHostBinary,
  listHardwareCameras,
  queryOrSendExtensionUnit,
} from '../server/cameraBridge';

async function main() {
  if (process.platform !== 'win32') {
    console.log('Skipping native Windows UVC/KS check on non-win32 host.');
    return;
  }

  const exe = await ensureCameraHostBinary();
  assert.ok(exe, 'winCameraHost.exe should compile via built-in .NET csc.exe');
  console.log(`  ok  Compiled native camera bridge: ${exe}`);

  const result = await listHardwareCameras();
  assert.equal(result.bridgeAvailable, true, 'Camera bridge must report available');
  console.log(`  ok  Enumerated ${result.devices.length} video capture device(s):`);

  for (const dev of result.devices) {
    console.log(
      `      - [${dev.role}] ${dev.displayLabel} (${dev.vid ? `${dev.vid}:${dev.pid}` : 'virtual'}) · ${dev.modes.length} modes · ${dev.controls.length} UVC controls · ${dev.extensionUnits.length} XU(s)`,
    );
  }

  const relife = result.devices.find((d) => d.vid === '0ac8' && d.pid === '3420');
  if (relife) {
    assert.equal(relife.role, 'relife-m12-usb', 'VID_0AC8&PID_3420 with Novatek XU should classify as relife-m12-usb');
    assert.equal(relife.soc, 'Novatek NT96660 (UVAC)');
    assert.ok(relife.modes.some((m) => m.width === 1920 && m.height === 1080), 'Should expose 1920x1080 mode');
    assert.ok(relife.extensionUnits.length >= 1, 'Should detect UVC Extension Unit Node 4');

    const xu = relife.extensionUnits[0];
    const xuCheck = await queryOrSendExtensionUnit({
      devicePath: relife.devicePath,
      mode: 'get',
      guid: xu.guid,
      nodeId: xu.nodeId,
      cs: 4,
    });
    assert.equal(xuCheck.ok, true, 'Live XU check on Node 4 CS=4 must succeed');
    assert.equal(xuCheck.length, 40, 'Novatek NT96660 CS=4 tunnel length is 40 bytes');
    console.log(`  ok  Live RELIFE M-12 XU Node ${xu.nodeId} CS=4 verified (${xuCheck.length}B, status: ${xuCheck.hex})`);
  } else {
    console.log('  info  RELIFE M-12 (0ac8:3420) not currently plugged in; generic bridge checks passed.');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
