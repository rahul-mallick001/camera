import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import {
  ensureCameraHostBinary,
  listHardwareCameras,
  queryOrSendExtensionUnit,
  resetHardwareCameraControls,
  setHardwareCameraControl,
} from "./server/cameraBridge";
import { transcodeWebmToMp4 } from "./server/videoConverter";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // Warm up native Windows camera host binary asynchronously on startup
  ensureCameraHostBinary().catch((err) => {
    console.warn("[CameraBridge] Warmup skipped:", err);
  });

  // API routes
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", message: "StereoScope Control backend is running." });
  });

  // Enumerate connected USB / HDMI microscope cameras, UVC controls, modes & Extension Units
  app.get("/api/camera/devices", async (_req, res) => {
    const info = await listHardwareCameras();
    res.json(info);
  });

  // Set a native UVC hardware property (IAMVideoProcAmp or IAMCameraControl)
  app.post("/api/camera/control", async (req, res) => {
    const { target, domain, property, value, isAuto } = req.body ?? {};
    if (!target || !domain || !property || typeof value !== "number") {
      res.status(400).json({ ok: false, error: "target, domain, property and numeric value are required" });
      return;
    }
    const result = await setHardwareCameraControl({
      target: String(target),
      domain: domain === "cameracontrol" ? "cameracontrol" : "procamp",
      property: String(property),
      value,
      isAuto: Boolean(isAuto),
    });
    res.status(result.ok ? 200 : 422).json(result);
  });

  // Reset all native UVC hardware controls on the target camera to factory defaults
  app.post("/api/camera/reset", async (req, res) => {
    const { target } = req.body ?? {};
    if (!target) {
      res.status(400).json({ ok: false, error: "target is required" });
      return;
    }
    const result = await resetHardwareCameraControls(String(target));
    res.status(result.ok ? 200 : 422).json(result);
  });

  // Read (GET_CUR) or write (SET_CUR) a UVC Extension Unit packet (e.g. RELIFE M-12 Node 4 CS=4)
  app.post("/api/camera/xu", async (req, res) => {
    const { devicePath, mode, guid, nodeId, cs, hexPayload } = req.body ?? {};
    if (!devicePath || (mode !== "get" && mode !== "set") || !guid) {
      res.status(400).json({ ok: false, error: "devicePath, mode ('get'|'set') and guid are required" });
      return;
    }
    const result = await queryOrSendExtensionUnit({
      devicePath: String(devicePath),
      mode,
      guid: String(guid),
      nodeId: typeof nodeId === "number" ? nodeId : 4,
      cs: typeof cs === "number" ? cs : 4,
      hexPayload: typeof hexPayload === "string" ? hexPayload : undefined,
    });
    res.status(result.ok ? 200 : 422).json(result);
  });

  // Backward-compatible hardware zoom endpoint
  app.post("/api/camera/zoom", async (req, res) => {
    const { zoomLevel, devicePath, deviceId } = req.body ?? {};
    const target = devicePath || deviceId || "";
    if (!target || typeof zoomLevel !== "number") {
      res.json({ success: false, appliedZoom: zoomLevel, status: "No hardware target supplied" });
      return;
    }
    const result = await setHardwareCameraControl({
      target: String(target),
      domain: "cameracontrol",
      property: "zoom",
      value: zoomLevel,
      isAuto: false,
    });
    res.json({
      success: result.ok,
      appliedZoom: result.value ?? zoomLevel,
      status: result.ok ? "Hardware zoom updated via UVC" : (result.error ?? "Hardware zoom unavailable"),
    });
  });

  // Convert WebM recording to universal H.264 MP4 when browser lacks native MP4 MediaRecorder
  app.post(
    "/api/convert/mp4",
    express.raw({ type: "*/*", limit: "250mb" }),
    async (req, res) => {
      try {
        const input = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body ?? "");
        if (input.length === 0) {
          res.status(400).json({ ok: false, error: "Empty video payload" });
          return;
        }
        const fpsParam = Number(req.query.fps);
        const mp4 = await transcodeWebmToMp4(input, Number.isFinite(fpsParam) ? fpsParam : 30);
        res.setHeader("Content-Type", "video/mp4");
        res.send(mp4);
      } catch (err) {
        console.error("[MP4 Convert] Failed:", err);
        res.status(500).json({ ok: false, error: "MP4 conversion failed" });
      }
    },
  );

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
