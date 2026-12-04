import {
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
  ReactNode,
  WheelEvent,
  MouseEvent,
  KeyboardEvent,
} from 'react';
import {
  Camera,
  Video,
  Square,
  Settings,
  Maximize,
  Minimize,
  Download,
  Trash2,
  RefreshCw,
  Sun,
  Contrast as ContrastIcon,
  Palette,
  ChevronRight,
  ChevronLeft,
  Circle,
  Activity,
  Layout,
  Maximize2,
  Ruler,
  Moon,
  Folder,
  Save,
  Crosshair,
  Pause,
  Play,
  FlipHorizontal,
  FlipVertical,
  Sparkles,
  Cpu,
  Sliders,
  RotateCcw,
  Move,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { get as idbGet, set as idbSet } from 'idb-keyval';
import {
  applyZoomAndPan,
  clampPan,
  computeContainRect,
  computePxPerMm,
  mmFromPercent,
  nativeFromPercent,
  percentFromMm,
  percentFromScreenTransformed,
  screenFromPercentTransformed,
  screenPxPerMm,
} from './measurement';
import {
  buildIspColorMatrix,
  buildSharpnessKernel,
  buildToneTransferTable,
  DEFAULT_ISP_SETTINGS,
  fetchHardwareDevices,
  HardwareCameraDevice,
  HardwareControlRange,
  IspSettings,
  matchHardwareDevice,
  queryExtensionUnitStatus,
  sampleOnePushWhiteBalance,
  scoreMicroscopeCameraPriority,
  sendHardwareControl,
  sendHardwareReset,
} from './microscopeIsp';

interface CameraDevice {
  deviceId: string;
  label: string;
}

interface ROI {
  x: number;
  y: number;
  width: number;
  height: number;
  active: boolean;
  type: 'rect' | 'circle';
}

interface CaptureMode {
  id: string;
  label: string;
  width: number;
  height: number;
  fps: number;
  transport: 'usb' | 'hdmi' | 'universal';
}

/**
 * Presets covering both RELIFE M-12 connection paths:
 * - Direct USB 2.0 (`VID_0AC8&PID_3420`, Novatek NT96660): 1080p@30, 720p@30, 480p@30
 * - HDMI Output via USB 3.0 Capture Card: 2K@30, 1080p@60, 720p@60
 */
const ALL_CAPTURE_MODES: CaptureMode[] = [
  { id: '2560x1440@30', label: '2K · 30 fps (HDMI)', width: 2560, height: 1440, fps: 30, transport: 'hdmi' },
  { id: '1920x1080@60', label: '1080p · 60 fps (HDMI)', width: 1920, height: 1080, fps: 60, transport: 'hdmi' },
  { id: '1920x1080@30', label: '1080p · 30 fps (USB 2.0 / HDMI)', width: 1920, height: 1080, fps: 30, transport: 'usb' },
  { id: '1280x720@60', label: '720p · 60 fps (HDMI)', width: 1280, height: 720, fps: 60, transport: 'hdmi' },
  { id: '1280x720@30', label: '720p · 30 fps (USB 2.0)', width: 1280, height: 720, fps: 30, transport: 'usb' },
  { id: '640x480@30', label: '480p · 30 fps (USB 2.0)', width: 640, height: 480, fps: 30, transport: 'usb' },
];

interface Calibration {
  pxPerMm: number;
  atWidth: number;
  atHeight: number;
}

const CALIBRATION_STORE_KEY = 'stereoscope-calibrations-v1';

const DEFAULT_ROI: ROI = { x: 10, y: 10, width: 30, height: 30, active: true, type: 'rect' };

function describeCameraError(err: unknown): string {
  const name = (err as { name?: string })?.name || '';

  if (!window.isSecureContext) {
    return 'This page is not a secure context, so the browser hides all cameras. Open it on localhost or over https.';
  }
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera access was blocked. Allow camera permission for this page, then retry.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No camera matched the request. Choose a different input source or reconnect the device.';
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return 'The camera is in use by another application. Close it there, then retry.';
  }
  return 'The camera could not be started. Check the connection, then retry.';
}

function formatPropertyName(prop: string): string {
  return prop.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

export default function App() {
  const [devices, setDevices] = useState<CameraDevice[]>([]);
  const [hwDevices, setHwDevices] = useState<HardwareCameraDevice[]>([]);
  const [hwBridgeAvailable, setHwBridgeAvailable] = useState(false);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordings, setRecordings] = useState<
    { url: string; timestamp: number; type: 'video' | 'image'; filename: string; mimeType: string }[]
  >([]);
  const [isp, setIsp] = useState<IspSettings>(DEFAULT_ISP_SETTINGS);
  const [isFrozen, setIsFrozen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [zoomCapabilities, setZoomCapabilities] = useState<{ min: number; max: number; step: number } | null>(null);
  const [roi, setRoi] = useState<ROI>(DEFAULT_ROI);
  const [calibrationMap, setCalibrationMap] = useState<Record<string, Calibration>>({});
  const [calibration, setCalibration] = useState<Calibration | null>(null);
  const [isCalibrating, setIsCalibrating] = useState(false);
  const [calibrationPoints, setCalibrationPoints] = useState<{ x: number; y: number }[]>([]);
  const [knownLengthMm, setKnownLengthMm] = useState('10');
  const [showGrid, setShowGrid] = useState(false);
  const [gridMm, setGridMm] = useState(1);
  const [fps, setFps] = useState(0);
  const [selectedModeId, setSelectedModeId] = useState<string>('1920x1080@30');
  const [videoSize, setVideoSize] = useState({ width: 1920, height: 1080 });
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [isDraggingRoi, setIsDraggingRoi] = useState<'move' | 'resize' | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [panStart, setPanStart] = useState({ x: 0, y: 0, panX: 0, panY: 0 });
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [directoryHandle, setDirectoryHandle] = useState<any | null>(null);
  const [autoSave, setAutoSave] = useState(true);
  const [recordingMimeType, setRecordingMimeType] = useState('video/mp4');
  const [supportedFormats, setSupportedFormats] = useState<{ label: string; value: string }[]>([]);
  const [isElectron, setIsElectron] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [hasEnumerated, setHasEnumerated] = useState(false);
  const [xuStatusNote, setXuStatusNote] = useState<string | null>(null);
  const [awbFeedback, setAwbFeedback] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const freezeCanvasRef = useRef<HTMLCanvasElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const liveStreamKeyRef = useRef<string | null>(null);
  const autoPickedMicroscopeRef = useRef(false);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const requestRef = useRef<number | null>(null);

  // Active browser device & matched Windows UVC/KS hardware profile
  const selectedBrowserDevice = useMemo(
    () => devices.find((d) => d.deviceId === selectedDeviceId) ?? null,
    [devices, selectedDeviceId],
  );

  const activeHwDevice = useMemo(
    () => (selectedBrowserDevice ? matchHardwareDevice(selectedBrowserDevice.label, hwDevices) : null),
    [selectedBrowserDevice, hwDevices],
  );

  // Build capture modes tailored to USB 2.0 vs HDMI capture while keeping both accessible
  const captureModes = useMemo<CaptureMode[]>(() => {
    if (!activeHwDevice) return ALL_CAPTURE_MODES;

    if (activeHwDevice.role === 'relife-m12-usb') {
      // Direct USB 2.0 modes first (verified from NT96660 UVC descriptors), HDMI modes kept selectable below
      const usbModes = ALL_CAPTURE_MODES.filter((m) => m.transport === 'usb');
      const hdmiModes = ALL_CAPTURE_MODES.filter((m) => m.transport === 'hdmi');
      return [...usbModes, ...hdmiModes];
    }

    return ALL_CAPTURE_MODES;
  }, [activeHwDevice]);

  const captureMode = useMemo(
    () => captureModes.find((m) => m.id === selectedModeId) ?? captureModes[0] ?? ALL_CAPTURE_MODES[2],
    [captureModes, selectedModeId],
  );
  const targetFps = captureMode.fps;

  // Device identity key for calibration persistence across USB 2.0 and HDMI modes
  const deviceCalibrationKey = useMemo(() => {
    const idPart = activeHwDevice?.vid && activeHwDevice?.pid
      ? `${activeHwDevice.vid}:${activeHwDevice.pid}`
      : (selectedBrowserDevice?.label || selectedDeviceId || 'default');
    return `${idPart}|${videoSize.width}x${videoSize.height}`;
  }, [activeHwDevice, selectedBrowserDevice, selectedDeviceId, videoSize.width, videoSize.height]);

  // Load stored calibrations from IndexedDB on mount
  useEffect(() => {
    idbGet<Record<string, Calibration>>(CALIBRATION_STORE_KEY)
      .then((saved) => {
        if (saved && typeof saved === 'object') {
          setCalibrationMap(saved);
        }
      })
      .catch(() => {});
  }, []);

  // Automatically restore calibration matching the active device + delivered resolution
  useEffect(() => {
    const exact = calibrationMap[deviceCalibrationKey];
    if (exact) {
      setCalibration(exact);
    }
  }, [calibrationMap, deviceCalibrationKey]);

  const calibrationValid =
    calibration !== null &&
    calibration.atWidth === videoSize.width &&
    calibration.atHeight === videoSize.height;
  const pixelsPerMm = calibrationValid && calibration ? calibration.pxPerMm : null;

  const refreshHardwareBridge = useCallback(async () => {
    const info = await fetchHardwareDevices();
    setHwBridgeAvailable(info.bridgeAvailable);
    setHwDevices(info.devices);
    return info.devices;
  }, []);

  // Enumerate WebRTC video inputs and auto-prioritize RELIFE M-12 / HDMI capture feed
  const getDevices = useCallback(async () => {
    try {
      const nativeList = await refreshHardwareBridge();

      if (!navigator.mediaDevices?.enumerateDevices) {
        setDevices([]);
        return;
      }
      const rawDevices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = rawDevices
        .filter((device) => device.kind === 'videoinput')
        .map((device, index) => ({
          deviceId: device.deviceId,
          label:
            device.label ||
            (device.deviceId ? `Camera ${device.deviceId.slice(0, 5)}` : `Camera ${index + 1}`),
        }));

      // Sort microscope cameras (RELIFE M-12 USB 2.0 & HDMI capture cards) to the top
      videoDevices.sort((a, b) => {
        const hwA = matchHardwareDevice(a.label, nativeList);
        const hwB = matchHardwareDevice(b.label, nativeList);
        return scoreMicroscopeCameraPriority(b.label, hwB) - scoreMicroscopeCameraPriority(a.label, hwA);
      });

      setDevices(videoDevices);

      setSelectedDeviceId((prev) => {
        const hasLabels = videoDevices.some((d) => d.label && !d.label.startsWith('Camera '));
        // Once real labels arrive, upgrade from a default laptop webcam to RELIFE M-12 / HDMI capture once
        if (hasLabels && !autoPickedMicroscopeRef.current && videoDevices.length > 0) {
          autoPickedMicroscopeRef.current = true;
          const best = videoDevices[0];
          if (best?.deviceId) {
            const matchedHw = matchHardwareDevice(best.label, nativeList);
            if (matchedHw?.role === 'relife-m12-usb') {
              setSelectedModeId('1920x1080@30');
            } else if (matchedHw?.role === 'hdmi-capture') {
              setSelectedModeId('1920x1080@60');
            }
            return best.deviceId;
          }
        }
        if (prev && videoDevices.some((device) => device.deviceId === prev)) return prev;
        return videoDevices.find((device) => device.deviceId)?.deviceId ?? '';
      });
    } catch (err) {
      console.error('Error getting devices:', err);
    } finally {
      setHasEnumerated(true);
    }
  }, [refreshHardwareBridge]);

  useEffect(() => {
    const userAgent = navigator.userAgent.toLowerCase();
    if (userAgent.indexOf(' electron/') > -1) {
      setIsElectron(true);
    }

    getDevices();
    const mediaDevices = navigator.mediaDevices;
    mediaDevices?.addEventListener('devicechange', getDevices);

    const formats = [
      { label: 'MP4 (H.264)', value: 'video/mp4' },
      { label: 'WebM (VP9)', value: 'video/webm;codecs=vp9' },
      { label: 'WebM (VP8)', value: 'video/webm;codecs=vp8' },
      { label: 'WebM (H.264)', value: 'video/webm;codecs=h264' },
      { label: 'WebM (Default)', value: 'video/webm' },
    ];
    // MP4 (H.264) is always available: natively if supported, or via backend ffmpeg transcode
    const supported = formats.filter(
      (f) => f.value === 'video/mp4' || MediaRecorder.isTypeSupported(f.value),
    );
    setSupportedFormats(supported);
    if (supported.length > 0 && !supported.find((f) => f.value === recordingMimeType)) {
      setRecordingMimeType(supported[0].value);
    }

    return () => {
      mediaDevices?.removeEventListener('devicechange', getDevices);
    };
  }, [getDevices]);

  // Measure actual delivered video frames per second (via requestVideoFrameCallback when available)
  useEffect(() => {
    let frameCount = 0;
    let lastTime = performance.now();
    let rafId: number | null = null;
    let vfcId: number | null = null;
    const video = videoRef.current as any;

    if (video && typeof video.requestVideoFrameCallback === 'function') {
      const onVideoFrame = (now: number) => {
        if (!isFrozen) frameCount++;
        if (now - lastTime >= 1000) {
          setFps(isFrozen ? 0 : Math.round((frameCount * 1000) / (now - lastTime)));
          frameCount = 0;
          lastTime = now;
        }
        vfcId = video.requestVideoFrameCallback(onVideoFrame);
      };
      vfcId = video.requestVideoFrameCallback(onVideoFrame);
      return () => {
        if (vfcId !== null && typeof video.cancelVideoFrameCallback === 'function') {
          video.cancelVideoFrameCallback(vfcId);
        }
      };
    }

    const updateFps = () => {
      frameCount++;
      const currentTime = performance.now();
      if (currentTime - lastTime >= 1000) {
        setFps(isFrozen ? 0 : Math.round((frameCount * 1000) / (currentTime - lastTime)));
        frameCount = 0;
        lastTime = currentTime;
      }
      rafId = requestAnimationFrame(updateFps);
    };
    rafId = requestAnimationFrame(updateFps);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [stream, isFrozen]);

  useEffect(() => {
    if (!viewportRef.current) return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerSize({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
      }
    });

    observer.observe(viewportRef.current);
    return () => observer.disconnect();
  }, []);

  const syncDeliveredVideoSize = useCallback(() => {
    const v = videoRef.current;
    if (v && v.videoWidth > 0 && v.videoHeight > 0) {
      setVideoSize((prev) =>
        prev.width === v.videoWidth && prev.height === v.videoHeight
          ? prev
          : { width: v.videoWidth, height: v.videoHeight },
      );
    }
  }, []);

  const startStream = useCallback(async () => {
    const streamKey = `${selectedDeviceId || 'default'}|${captureMode.width}x${captureMode.height}@${captureMode.fps}`;
    if (liveStreamKeyRef.current === streamKey) return;
    liveStreamKeyRef.current = streamKey;

    setCameraError(null);
    setIsFrozen(false);

    const previousStream = videoRef.current?.srcObject as MediaStream | null;
    previousStream?.getTracks().forEach((track) => track.stop());

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        window.isSecureContext
          ? 'This browser is not exposing the camera API. Check that camera access is enabled in its settings.'
          : 'Browsers only expose cameras on localhost or https, so none can be listed from this address.',
      );
      return;
    }

    try {
      const constraints = {
        video: {
          deviceId: selectedDeviceId ? { exact: selectedDeviceId } : undefined,
          width: { ideal: captureMode.width },
          height: { ideal: captureMode.height },
          frameRate: { ideal: captureMode.fps },
        },
        audio: false,
      };
      const newStream = await navigator.mediaDevices.getUserMedia(constraints);

      const videoTrack = newStream.getVideoTracks()[0];
      const capabilities = (videoTrack.getCapabilities?.() ?? {}) as any;

      videoTrack.addEventListener('ended', () => {
        liveStreamKeyRef.current = null;
      });

      const settings = videoTrack.getSettings();
      if (settings.width && settings.height) {
        setVideoSize({ width: settings.width, height: settings.height });
      }

      if (capabilities.zoom && capabilities.zoom.max > capabilities.zoom.min) {
        setZoomCapabilities({
          min: capabilities.zoom.min,
          max: capabilities.zoom.max,
          step: capabilities.zoom.step || 0.1,
        });
        setIsp((prev) => ({ ...prev, zoom: capabilities.zoom.min, panX: 0, panY: 0 }));
      } else {
        setZoomCapabilities(null);
        setIsp((prev) => ({ ...prev, zoom: 1, panX: 0, panY: 0 }));
      }

      setStream(newStream);
      if (videoRef.current) {
        videoRef.current.srcObject = newStream;
      }

      const openedAs = settings.deviceId || selectedDeviceId;
      liveStreamKeyRef.current = `${openedAs || 'default'}|${captureMode.width}x${captureMode.height}@${captureMode.fps}`;

      getDevices();
    } catch (err) {
      liveStreamKeyRef.current = null;
      setCameraError(describeCameraError(err));
      console.error('Error starting stream:', err);
    }
  }, [selectedDeviceId, captureMode, getDevices]);

  useEffect(() => {
    if (hasEnumerated && devices.length > 0) {
      startStream();
    }
  }, [hasEnumerated, devices.length, selectedDeviceId, selectedModeId]);

  // Apply UVC hardware zoom if the camera exposes it
  useEffect(() => {
    if (stream && zoomCapabilities) {
      const track = stream.getVideoTracks()[0];
      track
        .applyConstraints({
          advanced: [{ zoom: isp.zoom }],
        } as any)
        .catch((err) => console.error('Error applying zoom:', err));

      if (activeHwDevice?.devicePath) {
        sendHardwareControl({
          target: activeHwDevice.devicePath,
          domain: 'cameracontrol',
          property: 'zoom',
          value: isp.zoom,
          isAuto: false,
        }).catch(() => {});
      }
    }
  }, [isp.zoom, stream, zoomCapabilities, activeHwDevice]);

  // Screen rect of the video frame, fitted inside the viewport (object-contain)
  const videoRect = computeContainRect(containerSize, videoSize);
  const zoomScale = zoomCapabilities ? 1 : isp.zoom;
  const clampedPan = clampPan(videoRect, zoomScale, isp.panX, isp.panY);
  const frameRect = applyZoomAndPan(videoRect, zoomScale, clampedPan.x, clampedPan.y);
  const frameReady = frameRect.width > 0 && frameRect.height > 0;

  // Scroll wheel zoom (keeping pan within clamped sensor bounds)
  const handleWheel = (e: WheelEvent) => {
    const delta = e.deltaY > 0 ? -0.15 : 0.15;
    setIsp((prev) => {
      const minZ = zoomCapabilities?.min || 1;
      const maxZ = zoomCapabilities?.max || 8;
      const newZoom = parseFloat(Math.max(minZ, Math.min(maxZ, prev.zoom + delta)).toFixed(2));
      const nextPan = clampPan(videoRect, zoomCapabilities ? 1 : newZoom, prev.panX, prev.panY);
      return { ...prev, zoom: newZoom, panX: nextPan.x, panY: nextPan.y };
    });
  };

  // Toggle live / freeze-frame inspection
  const toggleFreeze = () => {
    if (!isFrozen) {
      const video = videoRef.current;
      const canvas = freezeCanvasRef.current;
      if (video && canvas && video.videoWidth > 0 && video.videoHeight > 0) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
        setIsFrozen(true);
      }
    } else {
      setIsFrozen(false);
    }
  };

  // One-Push Auto White Balance (samples active ROI or central 40% patch)
  const triggerOnePushAwb = () => {
    const video = videoRef.current;
    if (!video) return;
    const region = roi.active ? { x: roi.x, y: roi.y, width: roi.width, height: roi.height } : undefined;
    const gains = sampleOnePushWhiteBalance(video, region);
    if (!gains) {
      setAwbFeedback('Need non-clipped midtones in view');
      setTimeout(() => setAwbFeedback(null), 2500);
      return;
    }
    setIsp((prev) => ({
      ...prev,
      wbTemp: 5500,
      wbTint: 0,
      awbR: gains.r,
      awbG: gains.g,
      awbB: gains.b,
    }));
    setAwbFeedback(`AWB locked (${gains.r.toFixed(2)}, ${gains.g.toFixed(2)}, ${gains.b.toFixed(2)})`);
    setTimeout(() => setAwbFeedback(null), 2500);
  };

  // Native UVC control change handler (when connected via HDMI capture card or UVC camera with ProcAmp/CameraControl)
  const handleNativeHardwareControl = async (
    ctrl: HardwareControlRange,
    newValue: number,
    newAuto: boolean,
  ) => {
    if (!activeHwDevice) return;
    // Optimistically update UI state
    setHwDevices((prev) =>
      prev.map((d) =>
        d.devicePath !== activeHwDevice.devicePath
          ? d
          : {
              ...d,
              controls: d.controls.map((c) =>
                c.domain === ctrl.domain && c.property === ctrl.property
                  ? { ...c, current: newValue, isAuto: newAuto }
                  : c,
              ),
            },
      ),
    );
    const res = await sendHardwareControl({
      target: activeHwDevice.devicePath || activeHwDevice.friendlyName,
      domain: ctrl.domain,
      property: ctrl.property,
      value: newValue,
      isAuto: newAuto,
    });
    if (res.ok && typeof res.value === 'number') {
      setHwDevices((prev) =>
        prev.map((d) =>
          d.devicePath !== activeHwDevice.devicePath
            ? d
            : {
                ...d,
                controls: d.controls.map((c) =>
                  c.domain === ctrl.domain && c.property === ctrl.property
                    ? { ...c, current: res.value!, isAuto: Boolean(res.isAuto) }
                    : c,
                ),
              },
        ),
      );
    }
  };

  const handleCheckExtensionUnit = async () => {
    if (!activeHwDevice || activeHwDevice.extensionUnits.length === 0) return;
    const xu = activeHwDevice.extensionUnits[0];
    const sel = xu.selectors[0]?.cs ?? 4;
    const res = await queryExtensionUnitStatus({
      devicePath: activeHwDevice.devicePath,
      guid: xu.guid,
      nodeId: xu.nodeId,
      cs: sel,
    });
    if (res.ok) {
      setXuStatusNote(`Node ${xu.nodeId} CS=${sel} (${res.length}B): ${(res.hex || '').slice(0, 24)}…`);
    } else {
      setXuStatusNote(res.error || 'XU query failed');
    }
  };

  // SVG ISP filter strings
  const ispColorMatrix = useMemo(() => buildIspColorMatrix(isp), [isp]);
  const ispToneTable = useMemo(() => buildToneTransferTable(isp.gamma, isp.antiGlare), [isp.gamma, isp.antiGlare]);
  const ispSharpnessKernel = useMemo(() => buildSharpnessKernel(isp.sharpness), [isp.sharpness]);
  const svgFilterUrl = 'url(#stereoscope-isp-filter)';
  const needsAdvancedSvgIsp =
    isp.gamma !== 1 ||
    isp.antiGlare !== 0 ||
    isp.sharpness !== 0 ||
    isp.wbTemp !== 5500 ||
    isp.wbTint !== 0 ||
    isp.awbR !== 1 ||
    isp.awbG !== 1 ||
    isp.awbB !== 1;
  const cssBasicFilter = `brightness(${Math.max(0, isp.brightness + isp.exposure)}%) contrast(${isp.contrast}%) saturate(${isp.saturate}%)`;

  const showSaveNotice = useCallback((msg: string) => {
    setSaveNotice(msg);
    setTimeout(() => {
      setSaveNotice((prev) => (prev === msg ? null : prev));
    }, 4000);
  }, []);

  const triggerDownload = (url: string, filename: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const persistCaptureBlob = async (blob: Blob, url: string, filename: string) => {
    if (!autoSave) {
      showSaveNotice(`Captured ${filename} (click Download in Recent Captures)`);
      return;
    }
    if (directoryHandle) {
      const ok = await saveToDirectory(blob, filename);
      if (ok) {
        showSaveNotice(`Saved ${filename} → ${directoryHandle.name}`);
        return;
      }
    }
    triggerDownload(url, filename);
    showSaveNotice(`Saved ${filename} → Downloads`);
  };

  // Helper to render current source frame (live video or frozen canvas) with ISP, flip & shadow into a target canvas
  const drawProcessedFrameToCanvas = (
    ctx: CanvasRenderingContext2D,
    source: CanvasImageSource,
    srcW: number,
    srcH: number,
    outW: number,
    outH: number,
    crop?: { sx: number; sy: number; sw: number; sh: number; circle?: boolean },
  ) => {
    ctx.save();
    ctx.filter = needsAdvancedSvgIsp ? svgFilterUrl : cssBasicFilter;

    if (crop?.circle) {
      ctx.beginPath();
      ctx.arc(outW / 2, outH / 2, Math.min(outW, outH) / 2, 0, Math.PI * 2);
      ctx.clip();
    }

    // Apply optical mirror / vertical flip around target canvas centre
    if (isp.flipH || isp.flipV) {
      ctx.translate(isp.flipH ? outW : 0, isp.flipV ? outH : 0);
      ctx.scale(isp.flipH ? -1 : 1, isp.flipV ? -1 : 1);
    }

    if (crop) {
      // If flipped, map visual ROI crop back onto native sensor coordinates
      ctx.drawImage(source, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, outW, outH);
    } else {
      ctx.drawImage(source, 0, 0, srcW, srcH, 0, 0, outW, outH);
    }
    ctx.restore();

    if (isp.shadow !== 0) {
      const isNegative = isp.shadow < 0;
      const opacity = Math.abs(isp.shadow) / 100;
      const color = isNegative ? '255,255,255' : '0,0,0';
      const gradient = ctx.createRadialGradient(
        outW / 2,
        outH / 2,
        0,
        outW / 2,
        outH / 2,
        Math.max(outW, outH) * 0.8,
      );
      gradient.addColorStop(0, 'transparent');
      gradient.addColorStop(1, `rgba(${color},${opacity})`);
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, outW, outH);
    }
  };

  // Recording logic (uses processed canvas whenever ROI or ISP/flip adjustments are active)
  const startRecording = () => {
    if (!stream || !videoRef.current) return;

    const video = videoRef.current;
    const actualWidth = video.videoWidth || videoSize.width;
    const actualHeight = video.videoHeight || videoSize.height;

    const canvas = document.createElement('canvas');
    const roiSensorXPercent = isp.flipH ? 100 - roi.x - roi.width : roi.x;
    const roiSensorYPercent = isp.flipV ? 100 - roi.y - roi.height : roi.y;
    const roiX = (roiSensorXPercent / 100) * actualWidth;
    const roiY = (roiSensorYPercent / 100) * actualHeight;
    const roiW = (roi.width / 100) * actualWidth;
    const roiH = (roi.height / 100) * actualHeight;

    const rawWidth = roi.active ? Math.round(roiW) : actualWidth;
    const rawHeight = roi.active ? Math.round(roiH) : actualHeight;
    // Video encoders (VP8/VP9/H.264) require even dimensions >= 2
    canvas.width = Math.max(2, rawWidth - (rawWidth % 2));
    canvas.height = Math.max(2, rawHeight - (rawHeight % 2));
    const ctx = canvas.getContext('2d', { alpha: false });

    const recordingStream = canvas.captureStream(targetFps);
    const canvasTrack = recordingStream.getVideoTracks()[0] as any;
    stream.getAudioTracks().forEach((track) => recordingStream.addTrack(track));

    const drawFrame = () => {
      const activeSource = isFrozen && freezeCanvasRef.current ? freezeCanvasRef.current : video;
      if (ctx && activeSource && (isFrozen || video.readyState >= 2)) {
        if (roi.active) {
          drawProcessedFrameToCanvas(ctx, activeSource, actualWidth, actualHeight, canvas.width, canvas.height, {
            sx: roiX,
            sy: roiY,
            sw: roiW,
            sh: roiH,
            circle: roi.type === 'circle',
          });
        } else {
          drawProcessedFrameToCanvas(ctx, activeSource, actualWidth, actualHeight, canvas.width, canvas.height);
        }
        canvasTrack?.requestFrame?.();
      }
      requestRef.current = requestAnimationFrame(drawFrame);
    };
    drawFrame();

    const wantsMp4 = recordingMimeType === 'video/mp4';
    const nativeMp4Supported = MediaRecorder.isTypeSupported('video/mp4');
    const needsMp4Transcode = wantsMp4 && !nativeMp4Supported;
    const recorderTargetMime = needsMp4Transcode
      ? (['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) =>
          MediaRecorder.isTypeSupported(m),
        ) ?? 'video/webm')
      : recordingMimeType;

    const chunks: Blob[] = [];
    let activeMime = recorderTargetMime;
    let mediaRecorder: MediaRecorder;
    try {
      mediaRecorder = new MediaRecorder(recordingStream, { mimeType: recorderTargetMime });
    } catch {
      mediaRecorder = new MediaRecorder(recordingStream);
      activeMime = mediaRecorder.mimeType || 'video/webm';
    }

    mediaRecorder.onerror = (event: any) => {
      console.error('MediaRecorder error:', event?.error || event);
      showSaveNotice(`Recording error: ${event?.error?.message || 'encoder failed'}`);
    };

    mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunks.push(event.data);
      }
    };

    mediaRecorder.onstop = async () => {
      if (requestRef.current) {
        cancelAnimationFrame(requestRef.current);
        requestRef.current = null;
      }
      if (chunks.length === 0) {
        showSaveNotice('Recording stopped with 0 bytes — check camera stream');
        return;
      }

      const rawMime = activeMime.split(';')[0] || 'video/webm';
      let finalBlob = new Blob(chunks, { type: rawMime });
      let finalMime = rawMime;
      let ext = rawMime.includes('mp4') ? 'mp4' : 'webm';

      if (needsMp4Transcode) {
        setSaveNotice('Converting recording to MP4 (H.264)...');
        try {
          let mp4Buffer: ArrayBuffer | null = null;
          const res = await fetch(`/api/convert/mp4?fps=${targetFps}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: finalBlob,
          });
          if (res.ok) {
            mp4Buffer = await res.arrayBuffer();
          } else if (isElectron) {
            // @ts-ignore
            const { ipcRenderer } = window.require('electron');
            const out = await ipcRenderer.invoke('video:to-mp4', await finalBlob.arrayBuffer());
            if (out) mp4Buffer = out.buffer ? out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) : out;
          }

          if (mp4Buffer && mp4Buffer.byteLength > 0) {
            finalBlob = new Blob([mp4Buffer], { type: 'video/mp4' });
            finalMime = 'video/mp4';
            ext = 'mp4';
          } else {
            showSaveNotice('MP4 conversion unavailable — saved as WebM');
          }
        } catch (err) {
          console.error('MP4 conversion failed:', err);
          showSaveNotice('MP4 conversion failed — saved as WebM');
        }
      }

      const url = URL.createObjectURL(finalBlob);
      const timestamp = Date.now();
      const filename = `recording-${timestamp}.${ext}`;

      setRecordings((prev) => [{ url, timestamp, type: 'video', filename, mimeType: finalMime }, ...prev]);
      persistCaptureBlob(finalBlob, url, filename);
    };

    mediaRecorderRef.current = mediaRecorder;
    mediaRecorder.start(250);
    setIsRecording(true);
    setRecordingTime(0);
    timerRef.current = setInterval(() => {
      setRecordingTime((prev) => prev + 1);
    }, 1000);
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setIsRecording(false);
      if (mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    }
  };

  const takeSnapshot = () => {
    if (!videoRef.current) return;

    const video = videoRef.current;
    const activeSource = isFrozen && freezeCanvasRef.current ? freezeCanvasRef.current : video;
    const actualWidth = video.videoWidth || videoSize.width || 1920;
    const actualHeight = video.videoHeight || videoSize.height || 1080;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (roi.active) {
      const roiSensorXPercent = isp.flipH ? 100 - roi.x - roi.width : roi.x;
      const roiSensorYPercent = isp.flipV ? 100 - roi.y - roi.height : roi.y;
      const roiX = (roiSensorXPercent / 100) * actualWidth;
      const roiY = (roiSensorYPercent / 100) * actualHeight;
      const roiW = (roi.width / 100) * actualWidth;
      const roiH = (roi.height / 100) * actualHeight;
      canvas.width = Math.max(2, Math.round(roiW));
      canvas.height = Math.max(2, Math.round(roiH));
      drawProcessedFrameToCanvas(ctx, activeSource, actualWidth, actualHeight, canvas.width, canvas.height, {
        sx: roiX,
        sy: roiY,
        sw: roiW,
        sh: roiH,
        circle: roi.type === 'circle',
      });
    } else if (!zoomCapabilities && isp.zoom > 1) {
      canvas.width = actualWidth;
      canvas.height = actualHeight;
      const sw = actualWidth / isp.zoom;
      const sh = actualHeight / isp.zoom;
      const panRatioX = videoRect.width > 0 ? clampedPan.x / (videoRect.width * isp.zoom) : 0;
      const panRatioY = videoRect.height > 0 ? clampedPan.y / (videoRect.height * isp.zoom) : 0;
      const sx = Math.max(0, Math.min(actualWidth - sw, (actualWidth - sw) / 2 - panRatioX * actualWidth));
      const sy = Math.max(0, Math.min(actualHeight - sh, (actualHeight - sh) / 2 - panRatioY * actualHeight));
      drawProcessedFrameToCanvas(ctx, activeSource, actualWidth, actualHeight, canvas.width, canvas.height, {
        sx,
        sy,
        sw,
        sh,
      });
    } else {
      canvas.width = actualWidth;
      canvas.height = actualHeight;
      drawProcessedFrameToCanvas(ctx, activeSource, actualWidth, actualHeight, canvas.width, canvas.height);
    }

    const timestamp = Date.now();
    const filename = `snapshot-${timestamp}.png`;

    canvas.toBlob((blob) => {
      if (blob) {
        const url = URL.createObjectURL(blob);
        setRecordings((prev) => [
          { url, timestamp, type: 'image', filename, mimeType: 'image/png' },
          ...prev,
        ]);
        persistCaptureBlob(blob, url, filename);
      } else {
        showSaveNotice('Snapshot failed — camera frame not ready');
      }
    }, 'image/png');

    const flash = document.createElement('div');
    flash.className = 'absolute inset-0 bg-white z-50 pointer-events-none animate-flash';
    videoRef.current.parentElement?.appendChild(flash);
    setTimeout(() => flash.remove(), 500);
  };

  const toggleFullscreen = () => {
    if (!containerRef.current) return;

    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch((err) => {
        console.error(`Error attempting to enable fullscreen: ${err.message}`);
      });
      setIsFullscreen(true);
    } else {
      document.exitFullscreen();
      setIsFullscreen(false);
    }
  };

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const resetFilters = async () => {
    setIsp(DEFAULT_ISP_SETTINGS);
    if (activeHwDevice && activeHwDevice.controls.length > 0) {
      await sendHardwareReset(activeHwDevice.devicePath || activeHwDevice.friendlyName);
      await refreshHardwareBridge();
    }
  };

  // Screen point -> sensor-frame percentage [0..100], accounting for zoom, pan, and optical H/V flip
  const sensorPercentFromPointer = (clientX: number, clientY: number) => {
    if (!viewportRef.current) return null;
    const bounds = viewportRef.current.getBoundingClientRect();
    return percentFromScreenTransformed(
      clientX,
      clientY,
      { x: bounds.left, y: bounds.top, width: bounds.width, height: bounds.height },
      frameRect,
      isp.flipH,
      isp.flipV,
    );
  };

  // Screen point -> visual frame percentage [0..100] (used for visual ROI dragging)
  const visualPercentFromPointer = (clientX: number, clientY: number) => {
    if (!viewportRef.current) return null;
    const bounds = viewportRef.current.getBoundingClientRect();
    return percentFromScreenTransformed(
      clientX,
      clientY,
      { x: bounds.left, y: bounds.top, width: bounds.width, height: bounds.height },
      frameRect,
      false,
      false,
    );
  };

  const handleViewportMouseDown = (e: MouseEvent) => {
    // Middle-click or Shift+Left-click pans when zoomed in
    if ((e.button === 1 || (e.button === 0 && e.shiftKey)) && zoomScale > 1) {
      e.preventDefault();
      setIsPanning(true);
      setPanStart({ x: e.clientX, y: e.clientY, panX: clampedPan.x, panY: clampedPan.y });
    }
  };

  const handleRoiMouseDown = (e: MouseEvent, type: 'move' | 'resize') => {
    if (isRecording || e.shiftKey || e.button !== 0) return;
    e.stopPropagation();
    setIsDraggingRoi(type);

    if (type === 'move') {
      const pointer = visualPercentFromPointer(e.clientX, e.clientY);
      if (!pointer) return;
      setDragOffset({
        x: pointer.x - roi.x,
        y: pointer.y - roi.y,
      });
    }
  };

  const handleViewportMouseMove = (e: MouseEvent) => {
    if (isPanning) {
      const dx = e.clientX - panStart.x;
      const dy = e.clientY - panStart.y;
      const nextPan = clampPan(videoRect, zoomScale, panStart.panX + dx, panStart.panY + dy);
      setIsp((prev) => ({ ...prev, panX: nextPan.x, panY: nextPan.y }));
      return;
    }

    if (!isDraggingRoi) return;

    const pointer = visualPercentFromPointer(e.clientX, e.clientY);
    if (!pointer) return;
    const x = pointer.x;
    const y = pointer.y;

    if (isDraggingRoi === 'move') {
      setRoi((prev) => ({
        ...prev,
        x: Math.max(0, Math.min(100 - prev.width, x - dragOffset.x)),
        y: Math.max(0, Math.min(100 - prev.height, y - dragOffset.y)),
      }));
    } else if (isDraggingRoi === 'resize') {
      setRoi((prev) => {
        const newWidth = Math.max(1, Math.min(100 - prev.x, x - prev.x));
        const newHeight = Math.max(1, Math.min(100 - prev.y, y - prev.y));

        if (prev.type === 'circle') {
          const aspect = videoSize.width / Math.max(1, videoSize.height);
          const finalWidth = Math.min(newWidth, 100 - prev.x, (100 - prev.y) / aspect);
          const finalHeight = finalWidth * aspect;
          return { ...prev, width: finalWidth, height: finalHeight };
        }

        return { ...prev, width: newWidth, height: newHeight };
      });
    }
  };

  const handleViewportMouseUp = () => {
    setIsDraggingRoi(null);
    setIsPanning(false);
  };

  const centerRoi = () => {
    setRoi((prev) => ({
      ...prev,
      x: (100 - prev.width) / 2,
      y: (100 - prev.height) / 2,
    }));
  };

  const resetRoi = () => {
    setRoi({ ...DEFAULT_ROI, active: true });
  };

  const handleRoiKeyDown = (e: KeyboardEvent) => {
    if (!roi.active) return;

    const stepPx = e.shiftKey ? 10 : 1;
    const stepXPercent = (stepPx / Math.max(1, videoSize.width)) * 100;
    const stepYPercent = (stepPx / Math.max(1, videoSize.height)) * 100;

    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -stepXPercent;
    else if (e.key === 'ArrowRight') dx = stepXPercent;
    else if (e.key === 'ArrowUp') dy = -stepYPercent;
    else if (e.key === 'ArrowDown') dy = stepYPercent;
    else return;

    e.preventDefault();

    if (e.altKey) {
      setRoi((prev) => ({
        ...prev,
        width: Math.max(1, Math.min(100 - prev.x, prev.width + dx)),
        height: Math.max(1, Math.min(100 - prev.y, prev.height + dy)),
      }));
    } else {
      setRoi((prev) => ({
        ...prev,
        x: Math.max(0, Math.min(100 - prev.width, prev.x + dx)),
        y: Math.max(0, Math.min(100 - prev.height, prev.y + dy)),
      }));
    }
  };

  const handleCalibrationClick = (e: MouseEvent) => {
    if (e.shiftKey) return;
    const pointer = sensorPercentFromPointer(e.clientX, e.clientY);
    if (!pointer) return;
    if (pointer.x < 0 || pointer.x > 100 || pointer.y < 0 || pointer.y > 100) return;

    const nativePoint = {
      x: nativeFromPercent(pointer.x, videoSize.width),
      y: nativeFromPercent(pointer.y, videoSize.height),
    };
    setCalibrationPoints((prev) => (prev.length >= 2 ? [nativePoint] : [...prev, nativePoint]));
  };

  const applyCalibration = () => {
    if (calibrationPoints.length !== 2) return;
    const pxPerMm = computePxPerMm(calibrationPoints[0], calibrationPoints[1], parseFloat(knownLengthMm));
    if (pxPerMm === null) return;

    const nextCal: Calibration = {
      pxPerMm,
      atWidth: videoSize.width,
      atHeight: videoSize.height,
    };
    setCalibration(nextCal);
    setCalibrationMap((prev) => {
      const updated = { ...prev, [deviceCalibrationKey]: nextCal };
      idbSet(CALIBRATION_STORE_KEY, updated).catch(() => {});
      return updated;
    });
    setIsCalibrating(false);
    setCalibrationPoints([]);
  };

  const cancelCalibration = () => {
    setIsCalibrating(false);
    setCalibrationPoints([]);
  };

  const saveToDirectory = async (blob: Blob, fileName: string) => {
    if (!directoryHandle) return false;
    try {
      if (typeof directoryHandle.queryPermission === 'function') {
        const perm = await directoryHandle.queryPermission({ mode: 'readwrite' });
        if (perm !== 'granted' && typeof directoryHandle.requestPermission === 'function') {
          const req = await directoryHandle.requestPermission({ mode: 'readwrite' });
          if (req !== 'granted') return false;
        }
      }
      const fileHandle = await directoryHandle.getFileHandle(fileName, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(blob);
      await writable.close();
      return true;
    } catch (err) {
      console.error('Failed to save to directory:', err);
      return false;
    }
  };

  const quitApp = () => {
    if (isElectron) {
      // @ts-ignore
      const { ipcRenderer } = window.require('electron');
      ipcRenderer.send('quit-app');
    }
  };

  const selectDirectory = async () => {
    try {
      if (typeof (window as any).showDirectoryPicker !== 'function') {
        showSaveNotice('Folder picker unavailable here — captures will auto-download to Downloads');
        return;
      }
      // @ts-ignore
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      setDirectoryHandle(handle);
      showSaveNotice(`Save folder set: ${handle.name}`);
    } catch (err) {
      console.error('Directory selection failed:', err);
    }
  };

  const exportRecording = async (rec: { url: string; timestamp: number; type: 'video' | 'image'; filename: string; mimeType: string }) => {
    try {
      const response = await fetch(rec.url);
      const blob = await response.blob();

      const isVideo = rec.type === 'video';
      const extension = isVideo ? (rec.mimeType.includes('mp4') ? 'mp4' : 'webm') : 'png';
      const mimeType = rec.mimeType || (isVideo ? 'video/webm' : 'image/png');

      if (typeof (window as any).showSaveFilePicker !== 'function') {
        triggerDownload(rec.url, rec.filename);
        return;
      }

      // @ts-ignore
      const handle = await window.showSaveFilePicker({
        suggestedName: rec.filename,
        types: [
          {
            description: isVideo ? 'Video File' : 'Image File',
            accept: { [mimeType]: [`.${extension}`] },
          },
        ],
      });

      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      showSaveNotice(`Exported ${rec.filename}`);
    } catch (err) {
      console.error('Export failed:', err);
    }
  };

  const setAspectRatio = (ratio: number) => {
    const videoWidth = videoSize.width;
    const videoHeight = videoSize.height;
    const videoRatio = videoWidth / Math.max(1, videoHeight);

    setRoi((prev) => {
      let newWidth = prev.width;
      let newHeight = (prev.width * videoRatio) / ratio;

      if (newHeight > 100) {
        newHeight = 100;
        newWidth = (newHeight * ratio) / videoRatio;
      }

      return {
        ...prev,
        width: newWidth,
        height: newHeight,
        x: Math.min(prev.x, 100 - newWidth),
        y: Math.min(prev.y, 100 - newHeight),
      };
    });
  };

  const viewportNotice =
    cameraError ??
    (hasEnumerated && devices.length === 0
      ? 'No camera detected. Connect a camera, allow camera permission for this page, then retry.'
      : null);

  const calibrationStatus = !calibration
    ? 'No scale yet. Millimetre readings stay hidden until you calibrate against a known length.'
    : calibrationValid
      ? `Calibrated at ${calibration.atWidth}×${calibration.atHeight} (saved per mode). Millimetre readings and grid are active.`
      : `Calibrated at ${calibration.atWidth}×${calibration.atHeight}, but camera delivers ${videoSize.width}×${videoSize.height}. Recalibrate for this mode.`;

  // Grid overlay geometry: native px/mm scaled to screen px
  const gridScreenStep =
    pixelsPerMm !== null ? gridMm * screenPxPerMm(pixelsPerMm, frameRect.width, videoSize.width) : 0;
  const gridLinesX: number[] = [];
  const gridLinesY: number[] = [];
  const gridRenderable = frameReady && showGrid && pixelsPerMm !== null && gridScreenStep >= 4;
  if (gridRenderable) {
    for (let px = frameRect.x; px <= frameRect.x + frameRect.width; px += gridScreenStep) {
      gridLinesX.push(px);
    }
    for (let py = frameRect.y; py <= frameRect.y + frameRect.height; py += gridScreenStep) {
      gridLinesY.push(py);
    }
  }

  const roiWidthMm = pixelsPerMm !== null ? mmFromPercent(roi.width, videoSize.width, pixelsPerMm) : null;
  const roiHeightMm = pixelsPerMm !== null ? mmFromPercent(roi.height, videoSize.height, pixelsPerMm) : null;
  const roiDiagonalMm =
    roiWidthMm !== null && roiHeightMm !== null ? Math.hypot(roiWidthMm, roiHeightMm) : null;
  const roiLabel =
    roi.type === 'circle'
      ? roiWidthMm !== null
        ? `⌀ ${roiWidthMm.toFixed(2)} mm`
        : 'uncalibrated'
      : roiWidthMm !== null && roiHeightMm !== null && roiDiagonalMm !== null
        ? `${roiWidthMm.toFixed(2)} × ${roiHeightMm.toFixed(2)} mm · diag ${roiDiagonalMm.toFixed(2)} mm`
        : 'uncalibrated';

  const videoTransformCss = [
    `translate(${clampedPan.x}px, ${clampedPan.y}px)`,
    `scale(${zoomScale * (isp.flipH ? -1 : 1)}, ${zoomScale * (isp.flipV ? -1 : 1)})`,
  ].join(' ');

  return (
    <div
      className="min-h-screen bg-beige-bg text-ink font-sans selection:bg-[#FF4444] selection:text-white overflow-hidden flex select-none"
      ref={containerRef}
    >
      {/* Hidden SVG Hardware-Grade Microscope ISP Pipeline */}
      <svg width="0" height="0" className="absolute pointer-events-none" aria-hidden="true">
        <defs>
          <filter id="stereoscope-isp-filter" colorInterpolationFilters="sRGB">
            <feColorMatrix type="matrix" values={ispColorMatrix} result="wbExpColor" />
            <feComponentTransfer in="wbExpColor" result="toneMapped">
              <feFuncR type="table" tableValues={ispToneTable} />
              <feFuncG type="table" tableValues={ispToneTable} />
              <feFuncB type="table" tableValues={ispToneTable} />
            </feComponentTransfer>
            {isp.sharpness > 0 ? (
              <feConvolveMatrix
                in="toneMapped"
                order="3 3"
                kernelMatrix={ispSharpnessKernel}
                preserveAlpha="true"
              />
            ) : null}
          </filter>
        </defs>
      </svg>

      {/* Sidebar - Controls */}
      <motion.div
        initial={false}
        animate={{ width: isSidebarOpen ? 340 : 0, opacity: isSidebarOpen ? 1 : 0 }}
        className="h-screen bg-beige-sidebar border-r border-line overflow-y-auto relative z-20"
      >
        <div className="p-6 space-y-7 min-w-[340px]">
          <div className="flex items-center justify-between">
            <h1 className="text-xs uppercase tracking-[0.2em] font-bold text-ink-muted">
              StereoScope Control
            </h1>
            <Settings size={14} className="text-ink-muted" />
          </div>

          {/* Camera Selection & RELIFE M-12 Hardware Telemetry */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-[10px] uppercase tracking-widest text-ink-muted flex items-center gap-2">
                <Camera size={12} /> Input Source
              </label>
              <button
                onClick={getDevices}
                className="text-[9px] uppercase tracking-wider text-ink-muted hover:text-[#FF4444] flex items-center gap-1"
                title="Refresh connected USB & HDMI devices"
              >
                <RefreshCw size={10} /> Scan
              </button>
            </div>
            <div className="relative">
              <select
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="w-full bg-white border border-line rounded px-3 py-2 text-xs focus:outline-none focus:border-[#FF4444] appearance-none cursor-pointer text-ink pr-8"
              >
                {devices.map((device, index) => {
                  const matched = matchHardwareDevice(device.label, hwDevices);
                  const label = matched ? matched.displayLabel : device.label;
                  return (
                    <option key={device.deviceId || `camera-${index}`} value={device.deviceId}>
                      {label}
                    </option>
                  );
                })}
              </select>
              <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-ink-muted">
                <ChevronRight size={12} className="rotate-90" />
              </div>
            </div>

            {/* Hardware Identity Badge */}
            {activeHwDevice ? (
              <div className="bg-white/80 border border-line rounded p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[9px] font-bold uppercase tracking-wider text-ink flex items-center gap-1.5">
                    <Cpu size={11} className="text-[#FF4444]" />
                    {activeHwDevice.role === 'relife-m12-usb'
                      ? 'RELIFE M-12 · Direct USB 2.0'
                      : activeHwDevice.role === 'hdmi-capture'
                        ? 'RELIFE M-12 · HDMI Capture'
                        : 'UVC Camera Connected'}
                  </span>
                  {activeHwDevice.vid && activeHwDevice.pid && (
                    <span className="text-[8px] font-mono bg-beige-bg px-1.5 py-0.5 rounded border border-line text-ink-muted">
                      {activeHwDevice.vid.toUpperCase()}:{activeHwDevice.pid.toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="text-[9px] text-ink-muted leading-relaxed">
                  {activeHwDevice.soc && <span>SoC: {activeHwDevice.soc} · </span>}
                  Delivered: {videoSize.width}×{videoSize.height} · {fps > 0 ? `${fps} fps` : isFrozen ? 'FROZEN' : 'syncing'}
                </div>
                {activeHwDevice.extensionUnits.length > 0 && (
                  <div className="pt-1 border-t border-line/50 flex items-center justify-between gap-2">
                    <span className="text-[8px] text-ink-muted truncate">
                      UVC XU Node {activeHwDevice.extensionUnits[0].nodeId} · CS=4 (40B)
                    </span>
                    <button
                      onClick={handleCheckExtensionUnit}
                      className="text-[8px] uppercase tracking-wider font-bold text-[#FF4444] hover:underline shrink-0"
                    >
                      Probe XU
                    </button>
                  </div>
                )}
                {xuStatusNote && (
                  <div className="text-[8px] font-mono text-ink-muted bg-beige-bg px-1.5 py-1 rounded break-all">
                    {xuStatusNote}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-[9px] text-ink-muted leading-relaxed">
                {devices.length === 0
                  ? 'The browser has not enumerated any camera.'
                  : `Live: ${selectedBrowserDevice?.label ?? 'none'} · ${videoSize.width}×${videoSize.height} · ${fps > 0 ? `${fps} fps` : 'no frames yet'}`}
              </div>
            )}
          </div>

          {/* Capture Mode & Recording Settings */}
          <div className="space-y-3 pt-4 border-t border-line">
            <label className="text-[10px] uppercase tracking-widest text-ink-muted flex items-center gap-2">
              <Video size={12} /> Stream & Recording
            </label>
            <div className="space-y-2.5">
              <div className="flex flex-col gap-1">
                <span className="text-[8px] uppercase text-ink-muted font-bold">
                  Capture Mode (USB 2.0 & HDMI)
                </span>
                <select
                  value={captureMode.id}
                  onChange={(e) => {
                    setSelectedModeId(e.target.value);
                    setIsCalibrating(false);
                    setCalibrationPoints([]);
                  }}
                  className="w-full bg-white border border-line rounded px-2 py-1.5 text-[10px] focus:outline-none focus:border-[#FF4444] cursor-pointer text-ink"
                >
                  {captureModes.map((mode) => (
                    <option key={mode.id} value={mode.id}>
                      {mode.label}
                    </option>
                  ))}
                </select>
                <span className="text-[8px] text-ink-muted">
                  {activeHwDevice?.role === 'relife-m12-usb'
                    ? `USB 2.0 caps at 1080p@30fps; connect HDMI capture card for 2K@30 / 1080p@60.`
                    : `Delivering ${videoSize.width}×${videoSize.height} (target ${targetFps} fps)`}
                </span>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-[8px] uppercase text-ink-muted font-bold">Output Format</span>
                <select
                  value={recordingMimeType}
                  onChange={(e) => setRecordingMimeType(e.target.value)}
                  className="w-full bg-white border border-line rounded px-2 py-1.5 text-[10px] focus:outline-none focus:border-[#FF4444] cursor-pointer text-ink"
                >
                  {supportedFormats.map((format) => (
                    <option key={format.value} value={format.value}>
                      {format.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Microscope Quick Orientation & OSD Tools */}
          <div className="space-y-3 pt-4 border-t border-line">
            <label className="text-[10px] uppercase tracking-widest text-ink-muted flex items-center gap-2">
              <Crosshair size={12} /> Optical & OSD Controls
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={toggleFreeze}
                className={`text-[9px] uppercase tracking-wider py-1.5 px-2 border rounded transition-colors flex items-center justify-center gap-1.5 font-bold ${
                  isFrozen
                    ? 'bg-[#FF4444] text-white border-[#FF4444]'
                    : 'bg-white border-line text-ink hover:bg-beige-bg'
                }`}
              >
                {isFrozen ? <Play size={11} /> : <Pause size={11} />}
                {isFrozen ? 'Resume Live' : 'Freeze Frame'}
              </button>
              <button
                onClick={triggerOnePushAwb}
                className="text-[9px] uppercase tracking-wider py-1.5 px-2 bg-white border border-line rounded hover:bg-beige-bg transition-colors flex items-center justify-center gap-1.5 text-ink font-bold"
                title="Neutralize LED ring-light tint from current view/ROI"
              >
                <Sparkles size={11} className="text-[#FF4444]" /> One-Push AWB
              </button>
              <button
                onClick={() => setIsp((f) => ({ ...f, flipH: !f.flipH }))}
                className={`text-[9px] uppercase tracking-wider py-1.5 px-2 border rounded transition-colors flex items-center justify-center gap-1.5 font-bold ${
                  isp.flipH ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink hover:bg-beige-bg'
                }`}
              >
                <FlipHorizontal size={11} /> Mirror H
              </button>
              <button
                onClick={() => setIsp((f) => ({ ...f, flipV: !f.flipV }))}
                className={`text-[9px] uppercase tracking-wider py-1.5 px-2 border rounded transition-colors flex items-center justify-center gap-1.5 font-bold ${
                  isp.flipV ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink hover:bg-beige-bg'
                }`}
              >
                <FlipVertical size={11} /> Flip V
              </button>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[8px] uppercase text-ink-muted font-bold">OSD Reticle</span>
              <div className="flex gap-1">
                {(['off', 'cross', 'reticle'] as const).map((mode) => (
                  <button
                    key={mode}
                    onClick={() => setIsp((f) => ({ ...f, crosshair: mode }))}
                    className={`text-[8px] uppercase tracking-wider px-2 py-1 rounded border font-bold ${
                      isp.crosshair === mode
                        ? 'bg-ink text-white border-ink'
                        : 'bg-white text-ink-muted border-line hover:bg-beige-bg'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            {awbFeedback && (
              <div className="text-[9px] text-[#FF4444] font-bold">{awbFeedback}</div>
            )}
          </div>

          {/* Microscope ISP Controls (Always Active Over Both USB 2.0 & HDMI) */}
          <div className="space-y-5 pt-4 border-t border-line">
            <div className="flex items-center justify-between">
              <label className="text-[10px] uppercase tracking-widest text-ink-muted flex items-center gap-2">
                <Sliders size={12} /> Microscope ISP
              </label>
              <button
                onClick={resetFilters}
                className="text-[10px] uppercase tracking-widest text-[#FF4444] font-bold hover:opacity-80 transition-opacity flex items-center gap-1"
              >
                <RotateCcw size={10} /> Reset
              </button>
            </div>

            <div className="space-y-4">
              <FilterSlider
                label="Exposure (EV)"
                icon={<Sun size={12} />}
                value={isp.exposure}
                min={-100}
                max={100}
                onChange={(v) => setIsp((f) => ({ ...f, exposure: v }))}
              />
              <FilterSlider
                label="Gamma"
                icon={<Sun size={12} />}
                value={isp.gamma}
                min={0.4}
                max={2.6}
                step={0.05}
                onChange={(v) => setIsp((f) => ({ ...f, gamma: v }))}
              />
              <FilterSlider
                label="Anti-Glare (HDR)"
                icon={<Moon size={12} />}
                value={isp.antiGlare}
                min={0}
                max={100}
                onChange={(v) => setIsp((f) => ({ ...f, antiGlare: v }))}
              />
              <FilterSlider
                label="Sharpness"
                icon={<Activity size={12} />}
                value={isp.sharpness}
                min={0}
                max={100}
                onChange={(v) => setIsp((f) => ({ ...f, sharpness: v }))}
              />
              <FilterSlider
                label="WB Temp (K)"
                icon={<Palette size={12} />}
                value={isp.wbTemp}
                min={2800}
                max={9000}
                step={100}
                onChange={(v) => setIsp((f) => ({ ...f, wbTemp: v }))}
              />
              <FilterSlider
                label="WB Tint"
                icon={<Palette size={12} />}
                value={isp.wbTint}
                min={-50}
                max={50}
                onChange={(v) => setIsp((f) => ({ ...f, wbTint: v }))}
              />
              <FilterSlider
                label="Brightness"
                icon={<Sun size={12} />}
                value={isp.brightness}
                min={0}
                max={200}
                onChange={(v) => setIsp((f) => ({ ...f, brightness: v }))}
              />
              <FilterSlider
                label="Contrast"
                icon={<ContrastIcon size={12} />}
                value={isp.contrast}
                min={0}
                max={200}
                onChange={(v) => setIsp((f) => ({ ...f, contrast: v }))}
              />
              <FilterSlider
                label="Saturation"
                icon={<Palette size={12} />}
                value={isp.saturate}
                min={0}
                max={200}
                onChange={(v) => setIsp((f) => ({ ...f, saturate: v }))}
              />
              <FilterSlider
                label="Ring-Light Deshadow"
                icon={<Moon size={12} />}
                value={isp.shadow}
                min={-100}
                max={100}
                onChange={(v) => setIsp((f) => ({ ...f, shadow: v }))}
              />
              <div className="space-y-1.5">
                <FilterSlider
                  label="Zoom"
                  icon={<Maximize size={12} />}
                  value={isp.zoom}
                  min={zoomCapabilities?.min || 1}
                  max={zoomCapabilities?.max || 8}
                  step={zoomCapabilities?.step || 0.1}
                  onChange={(v) => {
                    const nextPan = clampPan(videoRect, zoomCapabilities ? 1 : v, isp.panX, isp.panY);
                    setIsp((f) => ({ ...f, zoom: v, panX: nextPan.x, panY: nextPan.y }));
                  }}
                />
                {zoomScale > 1 && (
                  <div className="flex items-center justify-between text-[8px] text-ink-muted">
                    <span className="flex items-center gap-1">
                      <Move size={9} /> Shift+Drag or Middle-Drag to pan
                    </span>
                    {(clampedPan.x !== 0 || clampedPan.y !== 0) && (
                      <button
                        onClick={() => setIsp((f) => ({ ...f, panX: 0, panY: 0 }))}
                        className="text-[#FF4444] font-bold uppercase hover:underline"
                      >
                        Center Pan
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Native Hardware UVC Controls (Shown automatically when exposed by HDMI capture card / UVC camera) */}
          {hwBridgeAvailable && activeHwDevice && activeHwDevice.controls.length > 0 && (
            <div className="space-y-4 pt-4 border-t border-line">
              <label className="text-[10px] uppercase tracking-widest text-ink-muted flex items-center gap-2">
                <Cpu size={12} /> Native UVC Sensor Controls
              </label>
              <div className="space-y-3.5">
                {activeHwDevice.controls.map((ctrl) => (
                  <div key={`${ctrl.domain}-${ctrl.property}`} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[9px] uppercase tracking-wider text-ink-muted font-bold">
                        {formatPropertyName(ctrl.property)}
                      </span>
                      <div className="flex items-center gap-2">
                        {ctrl.autoSupported && (
                          <label className="flex items-center gap-1 text-[8px] uppercase text-ink-muted cursor-pointer">
                            <input
                              type="checkbox"
                              checked={ctrl.isAuto}
                              onChange={(e) =>
                                handleNativeHardwareControl(ctrl, ctrl.current, e.target.checked)
                              }
                              className="accent-[#FF4444]"
                            />
                            Auto
                          </label>
                        )}
                        <span className="text-[9px] font-mono text-ink font-bold">{ctrl.current}</span>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={ctrl.min}
                      max={ctrl.max}
                      step={Math.max(1, ctrl.step)}
                      disabled={ctrl.isAuto && !ctrl.manualSupported}
                      value={ctrl.current}
                      onChange={(e) =>
                        handleNativeHardwareControl(ctrl, parseInt(e.target.value, 10), false)
                      }
                      className="range-input"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Measurement & Calibration */}
          <div className="roi-section space-y-4 pt-4 border-t border-line">
            <label className="text-[10px] uppercase tracking-widest text-ink-muted flex items-center gap-2">
              <Ruler size={12} /> Measurement
            </label>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[8px] uppercase text-ink-muted font-bold">Known-length Scale</label>
                {calibration && (
                  <span className={`text-[8px] font-bold ${calibrationValid ? 'text-ink' : 'text-[#FF4444]'}`}>
                    {calibration.pxPerMm.toFixed(2)} px/mm
                  </span>
                )}
              </div>

              {!isCalibrating ? (
                <>
                  <div className="text-[9px] text-ink-muted leading-relaxed">{calibrationStatus}</div>
                  <button
                    onClick={() => {
                      setCalibrationPoints([]);
                      setIsCalibrating(true);
                    }}
                    className="w-full text-[9px] uppercase tracking-wider py-1.5 bg-white border border-line rounded hover:bg-beige-bg transition-colors text-ink font-bold"
                  >
                    {calibrationValid ? 'Recalibrate' : 'Calibrate'}
                  </button>
                </>
              ) : (
                <>
                  <div className="text-[9px] text-ink-muted leading-relaxed">
                    {calibrationPoints.length === 0 && 'Click one end of a known length in the image.'}
                    {calibrationPoints.length === 1 && 'Now click the other end.'}
                    {calibrationPoints.length === 2 && 'Enter the real length between the two marks.'}
                  </div>

                  {calibrationPoints.length === 2 && (
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="0.01"
                        step="0.1"
                        value={knownLengthMm}
                        onChange={(e) => setKnownLengthMm(e.target.value)}
                        aria-label="Known length in millimetres"
                        className="flex-1 bg-white border border-line rounded px-2 py-1 text-[10px] focus:outline-none focus:border-[#FF4444] text-ink"
                      />
                      <span className="text-[9px] text-ink-muted">mm</span>
                      <button
                        onClick={applyCalibration}
                        className="text-[9px] uppercase tracking-wider py-1.5 px-3 bg-ink text-white rounded hover:opacity-90 transition-opacity font-bold"
                      >
                        Apply
                      </button>
                    </div>
                  )}

                  <button
                    onClick={cancelCalibration}
                    className="w-full text-[9px] uppercase tracking-wider py-1.5 bg-white border border-line rounded hover:bg-beige-bg transition-colors text-ink-muted"
                  >
                    Cancel
                  </button>
                </>
              )}
            </div>

            {/* Measurement grid */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[8px] uppercase text-ink-muted font-bold">Grid Overlay</label>
                <Switch checked={showGrid} onChange={setShowGrid} />
              </div>
              {showGrid && (
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0.1"
                    step="0.5"
                    value={gridMm}
                    onChange={(e) => {
                      const value = parseFloat(e.target.value);
                      if (isFinite(value) && value > 0) setGridMm(value);
                    }}
                    aria-label="Grid spacing in millimetres"
                    className="flex-1 bg-white border border-line rounded px-2 py-1 text-[10px] focus:outline-none focus:border-[#FF4444] text-ink"
                  />
                  <span className="text-[9px] text-ink-muted">mm spacing</span>
                </div>
              )}
            </div>

            {/* Region of interest */}
            <div className="flex items-center justify-between pt-3 border-t border-line/60">
              <label className="text-[8px] uppercase text-ink-muted font-bold">Measurement Region</label>
              <Switch
                checked={roi.active}
                onChange={(v) => setRoi((prev) => ({ ...prev, active: v }))}
              />
            </div>
            {roi.active && (
              <div className="space-y-4">
                <div className="text-[9px] text-ink-muted leading-relaxed">
                  Drag the box in the viewport to move. Use the bottom-right handle to resize.
                  Recording and snapshots will be cropped to this area.
                </div>

                {pixelsPerMm === null ? (
                  <div className="text-[9px] text-ink-muted leading-relaxed border border-dashed border-line rounded px-2 py-2">
                    Millimetre sizing unlocks once the scale above is calibrated.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-4">
                    {roi.type === 'rect' ? (
                      <>
                        <div className="space-y-1">
                          <label className="text-[8px] uppercase text-ink-muted font-bold">Width (mm)</label>
                          <input
                            type="number"
                            value={Math.round(mmFromPercent(roi.width, videoSize.width, pixelsPerMm))}
                            onChange={(e) => {
                              const mm = parseFloat(e.target.value);
                              if (!isFinite(mm) || mm <= 0) return;
                              const percentage = percentFromMm(mm, videoSize.width, pixelsPerMm);
                              setRoi((prev) => ({ ...prev, width: Math.min(100 - prev.x, Math.max(1, percentage)) }));
                            }}
                            className="w-full bg-white border border-line rounded px-2 py-1 text-[10px] focus:outline-none focus:border-[#FF4444] text-ink"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[8px] uppercase text-ink-muted font-bold">Height (mm)</label>
                          <input
                            type="number"
                            value={Math.round(mmFromPercent(roi.height, videoSize.height, pixelsPerMm))}
                            onChange={(e) => {
                              const mm = parseFloat(e.target.value);
                              if (!isFinite(mm) || mm <= 0) return;
                              const percentage = percentFromMm(mm, videoSize.height, pixelsPerMm);
                              setRoi((prev) => ({ ...prev, height: Math.min(100 - prev.y, Math.max(1, percentage)) }));
                            }}
                            className="w-full bg-white border border-line rounded px-2 py-1 text-[10px] focus:outline-none focus:border-[#FF4444] text-ink"
                          />
                        </div>
                      </>
                    ) : (
                      <div className="col-span-2 space-y-1">
                        <label className="text-[8px] uppercase text-ink-muted font-bold">Radius (mm)</label>
                        <input
                          type="number"
                          value={Math.round(mmFromPercent(roi.width / 2, videoSize.width, pixelsPerMm))}
                          onChange={(e) => {
                            const mm = parseFloat(e.target.value);
                            if (!isFinite(mm) || mm <= 0) return;
                            const widthPercentage = percentFromMm(mm * 2, videoSize.width, pixelsPerMm);
                            const aspect = videoSize.width / Math.max(1, videoSize.height);

                            const finalWidth = Math.min(100 - roi.x, widthPercentage, (100 - roi.y) / aspect);
                            const finalHeight = Math.min(100 - roi.y, finalWidth * aspect);

                            setRoi((prev) => ({
                              ...prev,
                              width: finalWidth,
                              height: finalHeight,
                            }));
                          }}
                          className="w-full bg-white border border-line rounded px-2 py-1 text-[10px] focus:outline-none focus:border-[#FF4444] text-ink"
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-2">
                  <label className="text-[8px] uppercase text-ink-muted font-bold">ROI Type</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => setRoi((prev) => ({ ...prev, type: 'rect' }))}
                      className={`text-[9px] uppercase tracking-wider py-1 border rounded transition-colors flex items-center justify-center gap-1 ${
                        roi.type === 'rect'
                          ? 'bg-ink text-white border-ink'
                          : 'bg-white border-line text-ink hover:bg-beige-bg'
                      }`}
                    >
                      <Square size={10} /> Rectangle
                    </button>
                    <button
                      onClick={() => setRoi((prev) => ({ ...prev, type: 'circle' }))}
                      className={`text-[9px] uppercase tracking-wider py-1 border rounded transition-colors flex items-center justify-center gap-1 ${
                        roi.type === 'circle'
                          ? 'bg-ink text-white border-ink'
                          : 'bg-white border-line text-ink hover:bg-beige-bg'
                      }`}
                    >
                      <Circle size={10} /> Circle
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-[8px] uppercase text-ink-muted font-bold">Quick Actions</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={centerRoi}
                      className="text-[9px] uppercase tracking-wider py-1 bg-white border border-line rounded hover:bg-beige-bg transition-colors text-ink"
                    >
                      Center
                    </button>
                    <button
                      onClick={resetRoi}
                      className="text-[9px] uppercase tracking-wider py-1 bg-white border border-line rounded hover:bg-beige-bg transition-colors text-ink"
                    >
                      Reset
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-[8px] uppercase text-ink-muted font-bold">Aspect Ratio</label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      onClick={() => setAspectRatio(16 / 9)}
                      className="text-[9px] uppercase tracking-wider py-1 bg-white border border-line rounded hover:bg-beige-bg transition-colors text-ink"
                    >
                      16:9
                    </button>
                    <button
                      onClick={() => setAspectRatio(4 / 3)}
                      className="text-[9px] uppercase tracking-wider py-1 bg-white border border-line rounded hover:bg-beige-bg transition-colors text-ink"
                    >
                      4:3
                    </button>
                    <button
                      onClick={() => setAspectRatio(1)}
                      className="text-[9px] uppercase tracking-wider py-1 bg-white border border-line rounded hover:bg-beige-bg transition-colors text-ink"
                    >
                      1:1
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Save Directory */}
          <div className="space-y-3 pt-4 border-t border-line">
            <div className="flex items-center justify-between">
              <label className="text-[10px] uppercase tracking-widest text-ink-muted flex items-center gap-2">
                <Folder size={12} /> Save Location
              </label>
              <div className="flex items-center gap-2">
                <span className="text-[8px] uppercase text-ink-muted font-bold">Auto-Save</span>
                <Switch checked={autoSave} onChange={setAutoSave} activeColor="#FF4444" />
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={selectDirectory}
                className="flex-1 bg-white border border-line rounded px-3 py-2 text-[10px] uppercase tracking-wider font-bold hover:bg-beige-bg transition-colors flex items-center justify-center gap-2"
              >
                <Save size={12} /> {directoryHandle ? 'Change Folder' : 'Select Folder'}
              </button>
            </div>
            {directoryHandle && (
              <div className="text-[9px] text-ink-muted truncate bg-white/50 px-2 py-1 rounded border border-line/50">
                Selected: {directoryHandle.name}
              </div>
            )}
          </div>

          {/* Desktop Controls */}
          {isElectron && (
            <div className="space-y-3 pt-4 border-t border-line">
              <label className="text-[10px] uppercase tracking-widest text-ink-muted flex items-center gap-2">
                <Layout size={12} /> Desktop App
              </label>
              <button
                onClick={quitApp}
                className="w-full text-[10px] uppercase tracking-wider py-2 bg-white border border-[#FF4444] text-[#FF4444] rounded hover:bg-[#FF4444] hover:text-white transition-all font-bold"
              >
                Quit Application
              </button>
            </div>
          )}

          {/* Recordings List */}
          <div className="space-y-4 pt-4 border-t border-line">
            <div className="flex items-center justify-between">
              <label className="text-[10px] uppercase tracking-widest text-ink-muted flex items-center gap-2">
                <Video size={12} /> Recent Captures
              </label>
              {recordings.length > 0 && (
                <button
                  onClick={() => {
                    recordings.forEach((rec) => URL.revokeObjectURL(rec.url));
                    setRecordings([]);
                  }}
                  className="text-[9px] uppercase tracking-wider text-[#FF4444] font-bold hover:opacity-80 transition-opacity"
                >
                  Clear All
                </button>
              )}
            </div>
            <div className="space-y-2">
              <AnimatePresence>
                {recordings.length === 0 ? (
                  <div className="text-[10px] text-ink-muted italic py-4 text-center border border-dashed border-line rounded">
                    No captures yet
                  </div>
                ) : (
                  recordings.map((rec, i) => (
                    <motion.div
                      key={rec.timestamp}
                      initial={{ opacity: 0, x: -20 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 20 }}
                      className="group flex items-center justify-between bg-white border border-line p-2 rounded hover:border-ink transition-colors"
                    >
                      <div className="flex flex-col">
                        <span className="text-[10px] text-ink font-bold">
                          {rec.type === 'video' ? 'REC_' : 'IMG_'}
                          {new Date(rec.timestamp).toLocaleTimeString()}
                        </span>
                        <span className="text-[8px] text-ink-muted">
                          {new Date(rec.timestamp).toLocaleDateString()}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                        {directoryHandle && (
                          <button
                            onClick={async () => {
                              const response = await fetch(rec.url);
                              const blob = await response.blob();
                              const ok = await saveToDirectory(blob, rec.filename);
                              showSaveNotice(
                                ok
                                  ? `Saved ${rec.filename} → ${directoryHandle.name}`
                                  : `Failed to write ${rec.filename}`,
                              );
                            }}
                            className="p-1.5 text-ink-muted hover:text-[#FF4444] transition-colors"
                            title="Save to folder"
                          >
                            <Save size={12} />
                          </button>
                        )}
                        <button
                          onClick={() => exportRecording(rec)}
                          className="p-1.5 text-ink-muted hover:text-[#FF4444] transition-colors"
                          title="Export As..."
                        >
                          <Maximize2 size={12} />
                        </button>
                        <a
                          href={rec.url}
                          download={rec.filename}
                          className="p-1.5 text-ink-muted hover:text-[#FF4444] transition-colors"
                          title="Download"
                        >
                          <Download size={12} />
                        </a>
                        <button
                          onClick={() => {
                            URL.revokeObjectURL(rec.url);
                            setRecordings((prev) => prev.filter((_, idx) => idx !== i));
                          }}
                          className="p-1.5 text-ink-muted hover:text-[#FF4444] transition-colors"
                          title="Delete"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </motion.div>
                  ))
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </motion.div>

      {/* Main Viewport */}
      <div className="flex-1 relative flex flex-col bg-beige-bg">
        {/* Toggle Sidebar Button */}
        <button
          onClick={() => setIsSidebarOpen(!isSidebarOpen)}
          className="absolute left-4 top-1/2 -translate-y-1/2 z-30 p-2 bg-beige-sidebar border border-line rounded-full text-ink-muted hover:text-ink transition-colors shadow-lg"
        >
          {isSidebarOpen ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
        </button>

        {/* Top Bar - Status & Quick Microscope Actions */}
        <div className="absolute top-0 left-0 right-0 p-6 flex items-center justify-between z-10 pointer-events-none">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2 bg-white/85 backdrop-blur-md px-3 py-1.5 rounded-full border border-line pointer-events-auto shadow-sm">
              <div
                className={`w-2 h-2 rounded-full ${
                  isRecording
                    ? 'bg-red-500 animate-pulse'
                    : isFrozen
                      ? 'bg-amber-500'
                      : 'bg-green-500'
                }`}
              />
              <span className="text-[10px] uppercase tracking-widest font-bold text-ink">
                {isRecording
                  ? 'Recording'
                  : isFrozen
                    ? 'Frame Frozen'
                    : activeHwDevice?.role === 'relife-m12-usb'
                      ? 'RELIFE M-12 · Live'
                      : 'Real-Time Preview'}
              </span>
            </div>

            {isRecording ? (
              <div className="bg-white/85 backdrop-blur-md px-3 py-1.5 rounded-full border border-line text-[#FF4444] text-[10px] font-bold tracking-widest pointer-events-auto shadow-sm">
                {formatTime(recordingTime)}
              </div>
            ) : (
              <div className="bg-white/85 backdrop-blur-md px-3 py-1.5 rounded-full border border-line text-ink-muted text-[10px] font-bold tracking-widest pointer-events-auto shadow-sm">
                {videoSize.width}×{videoSize.height}
              </div>
            )}

            <div className="bg-white/85 backdrop-blur-md px-3 py-1.5 rounded-full border border-line text-ink-muted text-[10px] font-bold tracking-widest pointer-events-auto shadow-sm flex items-center gap-2">
              <Activity size={10} className="text-[#FF4444]" />
              <span>{fps} FPS</span>
            </div>

            {saveNotice && (
              <div className="bg-ink text-white px-3 py-1.5 rounded-full text-[10px] font-bold tracking-wider pointer-events-auto shadow-sm">
                {saveNotice}
              </div>
            )}

            {isp.zoom > 1 && (
              <div className="bg-white/85 backdrop-blur-md px-3 py-1.5 rounded-full border border-line text-ink text-[10px] font-bold tracking-widest pointer-events-auto shadow-sm">
                {isp.zoom.toFixed(1)}× ZOOM
              </div>
            )}

            {pixelsPerMm !== null && calibrationValid && (
              <div className="bg-white/85 backdrop-blur-md px-3 py-1.5 rounded-full border border-line text-ink-muted text-[10px] font-bold tracking-widest pointer-events-auto shadow-sm flex items-center gap-2">
                <Ruler size={10} className="text-[#FF4444]" />
                <div className="flex items-center gap-1.5">
                  <div
                    className="h-1 bg-ink rounded-full"
                    style={{
                      width: `${Math.max(1, screenPxPerMm(pixelsPerMm, frameRect.width, videoSize.width))}px`,
                    }}
                  />
                  <span className="text-[8px] uppercase tracking-widest">1mm</span>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 pointer-events-auto">
            <button
              onClick={triggerOnePushAwb}
              className="px-3 py-1.5 bg-white/85 backdrop-blur-md rounded-full border border-line text-[10px] font-bold uppercase tracking-wider text-ink-muted hover:text-ink transition-colors shadow-sm flex items-center gap-1.5"
              title="One-Push Auto White Balance"
            >
              <Sparkles size={12} className="text-[#FF4444]" /> AWB
            </button>
            <button
              onClick={toggleFreeze}
              className={`px-3 py-1.5 backdrop-blur-md rounded-full border text-[10px] font-bold uppercase tracking-wider transition-colors shadow-sm flex items-center gap-1.5 ${
                isFrozen
                  ? 'bg-[#FF4444] text-white border-[#FF4444]'
                  : 'bg-white/85 border-line text-ink-muted hover:text-ink'
              }`}
              title="Freeze / Resume Live Frame"
            >
              {isFrozen ? <Play size={12} /> : <Pause size={12} />}
              {isFrozen ? 'Live' : 'Freeze'}
            </button>
            <button
              onClick={toggleFullscreen}
              className="p-2 bg-white/85 backdrop-blur-md rounded-full border border-line text-ink-muted hover:text-ink transition-colors shadow-sm"
              title="Toggle Fullscreen"
            >
              {isFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
            </button>
          </div>
        </div>

        {/* Video Container */}
        <div
          ref={viewportRef}
          className={`flex-1 flex items-center justify-center overflow-hidden relative ${
            isPanning ? 'cursor-grabbing' : 'cursor-crosshair'
          }`}
          onWheel={handleWheel}
          onMouseDown={handleViewportMouseDown}
          onMouseMove={handleViewportMouseMove}
          onMouseUp={handleViewportMouseUp}
          onMouseLeave={handleViewportMouseUp}
          onClick={isCalibrating ? handleCalibrationClick : undefined}
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            onLoadedMetadata={syncDeliveredVideoSize}
            onResize={syncDeliveredVideoSize}
            className={`w-full h-full object-contain ${isFrozen ? 'hidden' : ''}`}
            style={{
              filter: svgFilterUrl,
              transform: videoTransformCss,
            }}
          />

          {/* Frozen inspection canvas */}
          <canvas
            ref={freezeCanvasRef}
            className={`w-full h-full object-contain ${isFrozen ? '' : 'hidden'}`}
            style={{
              filter: svgFilterUrl,
              transform: videoTransformCss,
            }}
          />

          {/* Camera unavailable / no device */}
          {viewportNotice && (
            <div className="absolute inset-0 z-30 flex items-center justify-center p-6">
              <div className="max-w-sm text-center bg-white border border-line rounded-lg p-6 shadow-xl">
                <p className="text-[10px] font-bold uppercase tracking-widest text-[#FF4444] mb-2">
                  {cameraError ? 'Camera Unavailable' : 'No Camera Detected'}
                </p>
                <p className="text-[11px] text-ink-muted leading-relaxed mb-4">{viewportNotice}</p>
                <button
                  onClick={startStream}
                  className="text-[10px] uppercase tracking-wider py-2 px-4 bg-ink text-white rounded hover:opacity-90 transition-opacity font-bold"
                >
                  Retry
                </button>
              </div>
            </div>
          )}

          {/* Shadow/Vignette Overlay */}
          <div
            className="absolute inset-0 pointer-events-none z-10 transition-opacity duration-300"
            style={{
              background: `radial-gradient(circle, transparent 20%, ${
                isp.shadow < 0 ? 'rgba(255,255,255,1)' : 'rgba(0,0,0,1)'
              } 150%)`,
              opacity: Math.abs(isp.shadow) / 100,
            }}
          />

          {/* RELIFE M-12 Hardware-Style OSD Crosshair / Reticle */}
          {frameReady && isp.crosshair !== 'off' && (
            <svg className="absolute inset-0 pointer-events-none z-10" width="100%" height="100%" aria-hidden="true">
              <line
                x1={frameRect.x}
                y1={frameRect.y + frameRect.height / 2}
                x2={frameRect.x + frameRect.width}
                y2={frameRect.y + frameRect.height / 2}
                stroke="rgba(0, 220, 130, 0.75)"
                strokeWidth={1}
              />
              <line
                x1={frameRect.x + frameRect.width / 2}
                y1={frameRect.y}
                x2={frameRect.x + frameRect.width / 2}
                y2={frameRect.y + frameRect.height}
                stroke="rgba(0, 220, 130, 0.75)"
                strokeWidth={1}
              />
              {isp.crosshair === 'reticle' && (
                <>
                  <circle
                    cx={frameRect.x + frameRect.width / 2}
                    cy={frameRect.y + frameRect.height / 2}
                    r={Math.min(frameRect.width, frameRect.height) * 0.08}
                    fill="none"
                    stroke="rgba(0, 220, 130, 0.65)"
                    strokeWidth={1}
                  />
                  <circle
                    cx={frameRect.x + frameRect.width / 2}
                    cy={frameRect.y + frameRect.height / 2}
                    r={Math.min(frameRect.width, frameRect.height) * 0.2}
                    fill="none"
                    stroke="rgba(0, 220, 130, 0.45)"
                    strokeDasharray="4 4"
                    strokeWidth={1}
                  />
                </>
              )}
            </svg>
          )}

          {/* Measurement grid, drawn at true millimetre spacing */}
          {gridRenderable && (
            <svg className="absolute inset-0 pointer-events-none z-10" width="100%" height="100%" aria-hidden="true">
              {gridLinesX.map((x) => (
                <line
                  key={`gx-${x.toFixed(1)}`}
                  x1={x}
                  y1={frameRect.y}
                  x2={x}
                  y2={frameRect.y + frameRect.height}
                  stroke="rgba(255, 68, 68, 0.45)"
                  strokeWidth={1}
                />
              ))}
              {gridLinesY.map((y) => (
                <line
                  key={`gy-${y.toFixed(1)}`}
                  x1={frameRect.x}
                  y1={y}
                  x2={frameRect.x + frameRect.width}
                  y2={y}
                  stroke="rgba(255, 68, 68, 0.45)"
                  strokeWidth={1}
                />
              ))}
            </svg>
          )}

          {/* Calibration marks (mapped back through active pan, zoom & flip) */}
          {isCalibrating && (
            <svg className="absolute inset-0 pointer-events-none z-20" width="100%" height="100%" aria-hidden="true">
              {calibrationPoints.length === 2 && (() => {
                const p0 = screenFromPercentTransformed(
                  (calibrationPoints[0].x / videoSize.width) * 100,
                  (calibrationPoints[0].y / videoSize.height) * 100,
                  frameRect,
                  isp.flipH,
                  isp.flipV,
                );
                const p1 = screenFromPercentTransformed(
                  (calibrationPoints[1].x / videoSize.width) * 100,
                  (calibrationPoints[1].y / videoSize.height) * 100,
                  frameRect,
                  isp.flipH,
                  isp.flipV,
                );
                return (
                  <line
                    x1={p0.x}
                    y1={p0.y}
                    x2={p1.x}
                    y2={p1.y}
                    stroke="#FF4444"
                    strokeWidth={2}
                  />
                );
              })()}
              {calibrationPoints.map((point, index) => {
                const pos = screenFromPercentTransformed(
                  (point.x / videoSize.width) * 100,
                  (point.y / videoSize.height) * 100,
                  frameRect,
                  isp.flipH,
                  isp.flipV,
                );
                return (
                  <circle
                    key={`calibration-${index}`}
                    cx={pos.x}
                    cy={pos.y}
                    r={5}
                    fill="#FF4444"
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                  />
                );
              })}
            </svg>
          )}

          {/* ROI Overlay */}
          {frameReady && roi.active && !isCalibrating && (
            <div
              className={`absolute border-2 border-[#FF4444] bg-transparent ${
                roi.type === 'circle' ? 'rounded-full' : ''
              }`}
              style={{
                left: `${frameRect.x + (roi.x / 100) * frameRect.width}px`,
                top: `${frameRect.y + (roi.y / 100) * frameRect.height}px`,
                width: `${(roi.width / 100) * frameRect.width}px`,
                height: `${(roi.height / 100) * frameRect.height}px`,
                cursor: isDraggingRoi ? 'grabbing' : 'grab',
                boxShadow: `0 0 0 9999px rgba(0, 0, 0, 0.6)${
                  isDraggingRoi ? ', 0 0 20px rgba(255, 68, 68, 0.4)' : ''
                }`,
              }}
              onMouseDown={(e) => handleRoiMouseDown(e, 'move')}
              tabIndex={0}
              role="group"
              aria-label={`Region of interest, ${roiLabel}. Arrow keys move it, Alt with arrows resizes it, Shift increases the step.`}
              onKeyDown={handleRoiKeyDown}
            >
              {/* Resize Handle */}
              <div
                className={`absolute bottom-0 right-0 w-4 h-4 bg-[#FF4444] cursor-nwse-resize flex items-center justify-center ${
                  roi.type === 'circle' ? 'rounded-full translate-x-1/2 translate-y-1/2' : ''
                }`}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  handleRoiMouseDown(e, 'resize');
                }}
              >
                <div className="w-1 h-1 bg-white rounded-full" />
              </div>

              {/* ROI Label */}
              <div
                className={`absolute -top-5 left-0 bg-[#FF4444] text-white text-[8px] px-1 uppercase font-bold whitespace-nowrap flex items-center gap-1 ${
                  roi.type === 'circle' ? 'translate-y-[-4px]' : ''
                }`}
              >
                <div className="w-1 h-1 bg-white animate-pulse" />
                {roi.type === 'circle' ? 'Circle' : 'Rect'} ROI: {roiLabel}
              </div>

              {/* Crosshairs */}
              <div className="absolute inset-0 pointer-events-none opacity-20">
                <div className="absolute top-1/2 left-0 right-0 h-[0.5px] bg-white" />
                <div className="absolute left-1/2 top-0 bottom-0 w-[0.5px] bg-white" />
                <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-white" />
                <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-white" />
                <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-white" />
                <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-white" />
              </div>
            </div>
          )}
        </div>

        {/* Bottom Bar - Main Controls */}
        <div className="absolute bottom-0 left-0 right-0 p-8 flex justify-center z-10 pointer-events-none">
          <div className="bg-white/85 backdrop-blur-xl border border-line rounded-full p-2 flex items-center gap-4 shadow-2xl pointer-events-auto">
            <button
              onClick={takeSnapshot}
              className="w-12 h-12 rounded-full flex items-center justify-center text-ink-muted hover:text-ink hover:bg-beige-bg transition-all"
              title="Take Snapshot"
            >
              <Camera size={20} />
            </button>

            <button
              onClick={isRecording ? stopRecording : startRecording}
              className={`w-16 h-16 rounded-full flex items-center justify-center transition-all transform active:scale-95 ${
                isRecording
                  ? 'bg-[#FF4444] text-white shadow-[0_0_20px_rgba(255,68,68,0.4)]'
                  : 'bg-ink text-white hover:scale-105 shadow-lg'
              }`}
              title={isRecording ? 'Stop Recording' : 'Start Recording'}
            >
              {isRecording ? <Square size={24} fill="currentColor" /> : <Circle size={24} fill="currentColor" />}
            </button>

            <button
              onClick={() => setIsSidebarOpen(!isSidebarOpen)}
              className="w-12 h-12 rounded-full flex items-center justify-center text-ink-muted hover:text-ink hover:bg-beige-bg transition-all"
              title="Toggle Control Unit"
            >
              <Settings size={20} />
            </button>
          </div>
        </div>
      </div>

      <style>{`
        input[type=range] {
          -webkit-appearance: none;
          background: transparent;
        }
        input[type=range]::-webkit-slider-runnable-track {
          width: 100%;
          height: 2px;
          background: #222;
          border-radius: 1px;
        }
        input[type=range]::-webkit-slider-thumb {
          -webkit-appearance: none;
          height: 12px;
          width: 12px;
          border-radius: 50%;
          background: #FF4444;
          cursor: pointer;
          margin-top: -5px;
          box-shadow: 0 0 10px rgba(255, 68, 68, 0.3);
        }
        input[type=range]:focus::-webkit-slider-runnable-track {
          background: #333;
        }
        input[type=number]::-webkit-inner-spin-button,
        input[type=number]::-webkit-outer-spin-button {
          -webkit-appearance: none;
          margin: 0;
        }
        input[type=number] {
          -moz-appearance: textfield;
        }
        @keyframes flash {
          0% { opacity: 0.8; }
          100% { opacity: 0; }
        }
        .animate-flash {
          animation: flash 0.5s ease-out forwards;
        }
      `}</style>
    </div>
  );
}

function Switch({
  checked,
  onChange,
  activeColor = '#FF4444',
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  activeColor?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={checked ? 'Disable' : 'Enable'}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-3 cursor-pointer"
    >
      <span
        className="block w-8 h-4 rounded-full relative transition-colors duration-300"
        style={{ backgroundColor: checked ? activeColor : 'var(--color-line)' }}
      >
        <span
          className="absolute top-0.5 w-3 h-3 bg-white rounded-full transition-all duration-300 shadow-sm"
          style={{ left: checked ? '18px' : '2px' }}
        />
      </span>
    </button>
  );
}

function FilterSlider({
  label,
  icon,
  iconColor,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  icon: ReactNode;
  iconColor?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[10px] uppercase tracking-widest text-ink-muted">
        <div className="flex items-center gap-2">
          <span style={{ color: iconColor || 'currentColor' }}>{icon}</span>
          <span>{label}</span>
        </div>
        <input
          type="number"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(e) => {
            const val = parseFloat(e.target.value);
            if (!isNaN(val)) onChange(val);
          }}
          className="bg-white border border-line rounded px-1.5 py-0.5 text-[10px] font-bold text-ink w-14 text-center focus:outline-none focus:border-[#FF4444]"
        />
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="range-input"
      />
    </div>
  );
}
