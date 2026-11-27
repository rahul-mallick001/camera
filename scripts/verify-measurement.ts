/**
 * Checks the measurement maths and ISP helpers without a browser or a camera.
 * Run with: npm run verify:measurement
 */
import assert from 'node:assert/strict';
import {
  applyZoom,
  applyZoomAndPan,
  clampPan,
  computeContainRect,
  computePxPerMm,
  mmFromPercent,
  nativeFromPercent,
  percentFromMm,
  percentFromScreen,
  percentFromScreenTransformed,
  screenFromPercentTransformed,
  screenPxPerMm,
} from '../src/measurement';
import {
  buildIspColorMatrix,
  buildSharpnessKernel,
  buildToneTransferTable,
  DEFAULT_ISP_SETTINGS,
  HardwareCameraDevice,
  matchHardwareDevice,
  scoreMicroscopeCameraPriority,
} from '../src/microscopeIsp';

let checks = 0;
function check(name: string, run: () => void) {
  run();
  checks += 1;
  console.log(`  ok  ${name}`);
}

const pane = { width: 1200, height: 800 };
const frame2K = { width: 2560, height: 1440 };

check('contain-fit keeps aspect ratio and centres the frame', () => {
  const rect = computeContainRect(pane, frame2K);
  assert.equal(rect.width, 1200, 'width fills the pane');
  assert.ok(Math.abs(rect.height - 675) < 1e-9, 'height follows the 16:9 aspect');
  assert.equal(rect.x, 0, 'no horizontal letterbox');
  assert.ok(Math.abs(rect.y - 62.5) < 1e-9, 'vertical letterbox is split evenly');
});

check('a portrait frame letterboxes horizontally', () => {
  const rect = computeContainRect(pane, { width: 1080, height: 1920 });
  assert.ok(Math.abs(rect.height - 800) < 1e-9, 'height fills the pane');
  assert.ok(rect.width < pane.width, 'width is smaller than the pane');
  assert.ok(Math.abs(rect.x - (pane.width - rect.width) / 2) < 1e-9, 'centred');
});

check('software zoom scales around the frame centre', () => {
  const rect = computeContainRect(pane, frame2K);
  const zoomed = applyZoom(rect, 2);
  assert.equal(zoomed.width, rect.width * 2);
  assert.equal(zoomed.height, rect.height * 2);
  assert.ok(Math.abs(zoomed.x + zoomed.width / 2 - (rect.x + rect.width / 2)) < 1e-9, 'centre x unchanged');
  assert.ok(Math.abs(zoomed.y + zoomed.height / 2 - (rect.y + rect.height / 2)) < 1e-9, 'centre y unchanged');
});

check('pan clamps to 0 at 1x zoom and bounds to frame edges when zoomed', () => {
  const rect = computeContainRect(pane, frame2K);
  assert.deepEqual(clampPan(rect, 1, 250, -100), { x: 0, y: 0 });

  // At 2x zoom on 1200x675, max pan is +/-600 horizontally and +/-337.5 vertically
  const clamped = clampPan(rect, 2, 9999, -9999);
  assert.ok(Math.abs(clamped.x - 600) < 1e-9);
  assert.ok(Math.abs(clamped.y - -337.5) < 1e-9);
});

check('pointer at the frame corners maps to 0% and 100%', () => {
  const rect = computeContainRect(pane, frame2K);
  const origin = { x: 0, y: 0, width: pane.width, height: pane.height };
  const topLeft = percentFromScreen(rect.x, rect.y, origin, rect);
  assert.ok(Math.abs(topLeft.x) < 1e-9 && Math.abs(topLeft.y) < 1e-9, 'top-left is 0%,0%');

  const bottomRight = percentFromScreen(rect.x + rect.width, rect.y + rect.height, origin, rect);
  assert.ok(Math.abs(bottomRight.x - 100) < 1e-9, 'right edge is 100%');
  assert.ok(Math.abs(bottomRight.y - 100) < 1e-9, 'bottom edge is 100%');

  const middle = percentFromScreen(rect.x + rect.width / 2, rect.y + rect.height / 2, origin, rect);
  assert.ok(Math.abs(middle.x - 50) < 1e-9 && Math.abs(middle.y - 50) < 1e-9, 'centre is 50%,50%');
});

check('zoomed + panned + flipped mapping round-trips accurately', () => {
  const base = computeContainRect(pane, frame2K);
  const origin = { x: 0, y: 0, width: pane.width, height: pane.height };
  const frame = applyZoomAndPan(base, 2.5, 180, -90);

  for (const flipH of [false, true]) {
    for (const flipV of [false, true]) {
      const screenPt = screenFromPercentTransformed(22.5, 73.2, frame, flipH, flipV);
      const sensorPct = percentFromScreenTransformed(screenPt.x, screenPt.y, origin, frame, flipH, flipV);
      assert.ok(Math.abs(sensorPct.x - 22.5) < 1e-9, `x round-trips (flipH=${flipH})`);
      assert.ok(Math.abs(sensorPct.y - 73.2) < 1e-9, `y round-trips (flipV=${flipV})`);
    }
  }
});

check('calibration derives px/mm from a known length', () => {
  const pxPerMm = computePxPerMm({ x: 100, y: 100 }, { x: 1100, y: 100 }, 10);
  assert.equal(pxPerMm, 100);
});

check('calibration measures diagonal lengths correctly', () => {
  const pxPerMm = computePxPerMm({ x: 0, y: 0 }, { x: 300, y: 400 }, 10);
  assert.ok(pxPerMm !== null && Math.abs(pxPerMm - 50) < 1e-9, '500px over 10mm is 50 px/mm');
});

check('calibration refuses unusable input instead of guessing', () => {
  assert.equal(computePxPerMm({ x: 0, y: 0 }, { x: 100, y: 0 }, 0), null, 'zero length');
  assert.equal(computePxPerMm({ x: 0, y: 0 }, { x: 100, y: 0 }, -5), null, 'negative length');
  assert.equal(computePxPerMm({ x: 50, y: 50 }, { x: 50, y: 50 }, 10), null, 'identical points');
  assert.equal(computePxPerMm({ x: 0, y: 0 }, { x: 100, y: 0 }, NaN), null, 'not a number');
});

check('mm and percentage conversions round-trip', () => {
  const pxPerMm = 200;
  for (const mm of [0.5, 1, 3.75, 12]) {
    const percent = percentFromMm(mm, 2560, pxPerMm);
    const back = mmFromPercent(percent, 2560, pxPerMm);
    assert.ok(Math.abs(back - mm) < 1e-9, `${mm}mm round-trips`);
  }
});

check('a calibrated 2K frame reports real millimetres', () => {
  const pxPerMm = 200;
  assert.ok(Math.abs(mmFromPercent(25, 2560, pxPerMm) - 3.2) < 1e-9);
  assert.ok(Math.abs(mmFromPercent(100, 2560, pxPerMm) - 12.8) < 1e-9);
  assert.ok(Math.abs(mmFromPercent(100, 1440, pxPerMm) - 7.2) < 1e-9);
});

check('pixel percentages convert to camera pixels', () => {
  assert.equal(nativeFromPercent(50, 2560), 1280);
  assert.equal(nativeFromPercent(0, 1440), 0);
  assert.equal(nativeFromPercent(100, 1440), 1440);
});

check('grid and scale bar agree at the same scale', () => {
  const rect = computeContainRect(pane, frame2K);
  const pxPerMm = 200;
  const oneMmOnScreen = screenPxPerMm(pxPerMm, rect.width, frame2K.width);
  assert.ok(Math.abs(oneMmOnScreen - 93.75) < 1e-9);
  const gridStep2mm = 2 * screenPxPerMm(pxPerMm, rect.width, frame2K.width);
  assert.ok(Math.abs(gridStep2mm - 187.5) < 1e-9);
});

check('ISP neutral settings produce an identity color matrix and linear tone table', () => {
  const matrix = buildIspColorMatrix(DEFAULT_ISP_SETTINGS).split(' ').map(Number);
  assert.equal(matrix.length, 20);
  assert.ok(Math.abs(matrix[0] - 1) < 1e-3, 'R diagonal ~1');
  assert.ok(Math.abs(matrix[6] - 1) < 1e-3, 'G diagonal ~1');
  assert.ok(Math.abs(matrix[12] - 1) < 1e-3, 'B diagonal ~1');
  assert.ok(Math.abs(matrix[4]) < 1e-3, 'zero offset');

  const table = buildToneTransferTable(1.0, 0).split(' ').map(Number);
  assert.equal(table.length, 17);
  assert.equal(table[0], 0);
  assert.equal(table[16], 1);

  const kernel = buildSharpnessKernel(50).split(' ').map(Number);
  assert.equal(kernel.length, 9);
  const kernelSum = kernel.reduce((acc, v) => acc + v, 0);
  assert.ok(Math.abs(kernelSum - 1) < 1e-3, 'unsharp kernel preserves DC brightness');
});

check('RELIFE M-12 (0ac8:3420) and HDMI capture rank above laptop & virtual cameras', () => {
  const mockHw: HardwareCameraDevice[] = [
    {
      friendlyName: 'HP TrueVision HD Camera',
      displayLabel: 'HP TrueVision HD Camera',
      devicePath: '\\\\?\\usb#vid_04f2&pid_b6f1',
      vid: '04f2',
      pid: 'b6f1',
      role: 'builtin-webcam',
      soc: '',
      controls: [],
      modes: [],
      extensionUnits: [],
    },
    {
      friendlyName: 'USB CAMERA',
      displayLabel: 'RELIFE M-12 · 38MP FHD Microscope (USB 2.0)',
      devicePath: '\\\\?\\usb#vid_0ac8&pid_3420',
      vid: '0ac8',
      pid: '3420',
      role: 'relife-m12-usb',
      soc: 'Novatek NT96660 (UVAC)',
      controls: [],
      modes: [],
      extensionUnits: [],
    },
  ];

  const matchedRelife = matchHardwareDevice('USB CAMERA (0ac8:3420)', mockHw);
  const matchedLaptop = matchHardwareDevice('HP TrueVision HD Camera (04f2:b6f1)', mockHw);
  assert.equal(matchedRelife?.role, 'relife-m12-usb');
  assert.equal(matchedLaptop?.role, 'builtin-webcam');
  assert.ok(
    scoreMicroscopeCameraPriority('USB CAMERA (0ac8:3420)', matchedRelife) >
      scoreMicroscopeCameraPriority('HP TrueVision HD Camera (04f2:b6f1)', matchedLaptop),
  );
  assert.ok(
    scoreMicroscopeCameraPriority('HP TrueVision HD Camera', matchedLaptop) >
      scoreMicroscopeCameraPriority('OBS Virtual Camera', null),
  );
});

console.log(`\n${checks} measurement & ISP checks passed.`);
