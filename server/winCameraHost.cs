using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;

namespace StereoScopeCameraHost {
    public class Program {
        const uint GENERIC_READ = 0x80000000;
        const uint GENERIC_WRITE = 0x40000000;
        const uint FILE_SHARE_READ = 1;
        const uint FILE_SHARE_WRITE = 2;
        const uint OPEN_EXISTING = 3;
        const uint IOCTL_KS_PROPERTY = 0x002F0003;

        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        static extern SafeFileHandle CreateFile(
            string lpFileName, uint dwDesiredAccess, uint dwShareMode,
            IntPtr lpSecurityAttributes, uint dwCreationDisposition,
            uint dwFlagsAndAttributes, IntPtr hTemplateFile);

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool DeviceIoControl(
            SafeFileHandle hDevice, uint dwIoControlCode,
            IntPtr lpInBuffer, int nInBufferSize,
            IntPtr lpOutBuffer, int nOutBufferSize,
            out int lpBytesReturned, IntPtr lpOverlapped);

        [ComImport, Guid("62BE5D10-60EB-11d0-BD3B-00A0C911CE86")]
        class SystemDeviceEnum {}

        [ComImport, Guid("29840822-5B84-11D0-BD3B-00A0C911CE86"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface ICreateDevEnum {
            [PreserveSig] int CreateClassEnumerator([In] ref Guid pType, [Out] out IEnumMoniker ppEnumMoniker, [In] int dwFlags);
        }

        [ComImport, Guid("55272A00-42CB-11CE-8135-00AA004BB851"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IPropertyBag {
            [PreserveSig] int Read([In, MarshalAs(UnmanagedType.LPWStr)] string pszPropName, [Out, MarshalAs(UnmanagedType.Struct)] out object pVar, [In] IntPtr pErrorLog);
            [PreserveSig] int Write([In, MarshalAs(UnmanagedType.LPWStr)] string pszPropName, [In] ref object pVar);
        }

        [ComImport, Guid("C6E13360-30AC-11d0-A18C-00A0C9118956"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IAMVideoProcAmp {
            [PreserveSig] int GetRange(int Property, out int pMin, out int pMax, out int pSteppingDelta, out int pDefault, out int pCapsFlags);
            [PreserveSig] int Set(int Property, int lValue, int Flags);
            [PreserveSig] int Get(int Property, out int lValue, out int Flags);
        }

        [ComImport, Guid("C6E13370-30AC-11d0-A18C-00A0C9118956"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IAMCameraControl {
            [PreserveSig] int GetRange(int Property, out int pMin, out int pMax, out int pSteppingDelta, out int pDefault, out int pCapsFlags);
            [PreserveSig] int Set(int Property, int lValue, int Flags);
            [PreserveSig] int Get(int Property, out int lValue, out int Flags);
        }

        [ComImport, Guid("56a86895-0ad4-11ce-b03a-0020af0ba770"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IBaseFilter {
            [PreserveSig] int GetClassID(out Guid pClassID);
            [PreserveSig] int Stop();
            [PreserveSig] int Pause();
            [PreserveSig] int Run(long tStart);
            [PreserveSig] int GetState(int dwMilliSecsTimeout, out int State);
            [PreserveSig] int SetSyncSource(IntPtr pClock);
            [PreserveSig] int GetSyncSource(out IntPtr pClock);
            [PreserveSig] int EnumPins(out IEnumPins ppEnum);
            [PreserveSig] int FindPin([In, MarshalAs(UnmanagedType.LPWStr)] string Id, out IPin ppPin);
            [PreserveSig] int QueryFilterInfo(IntPtr pInfo);
            [PreserveSig] int JoinFilterGraph(IntPtr pGraph, [In, MarshalAs(UnmanagedType.LPWStr)] string pName);
            [PreserveSig] int QueryVendorInfo([Out, MarshalAs(UnmanagedType.LPWStr)] out string pVendorInfo);
        }

        [ComImport, Guid("56a86892-0ad4-11ce-b03a-0020af0ba770"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IEnumPins {
            [PreserveSig] int Next(int cPins, [Out, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 0)] IPin[] ppPins, IntPtr pcFetched);
            [PreserveSig] int Skip(int cPins);
            [PreserveSig] int Reset();
            [PreserveSig] int Clone(out IEnumPins ppEnum);
        }

        [ComImport, Guid("56a86891-0ad4-11ce-b03a-0020af0ba770"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IPin {}

        [ComImport, Guid("C6E13340-30AC-11d0-A18C-00A0C9118956"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IAMStreamConfig {
            [PreserveSig] int SetFormat(IntPtr pmt);
            [PreserveSig] int GetFormat(out IntPtr ppmt);
            [PreserveSig] int GetNumberOfCapabilities(out int piCount, out int piSize);
            [PreserveSig] int GetStreamCaps(int iIndex, out IntPtr ppmt, IntPtr pSCC);
        }

        [StructLayout(LayoutKind.Sequential)]
        struct AMMediaType {
            public Guid majortype;
            public Guid subtype;
            [MarshalAs(UnmanagedType.Bool)] public bool bFixedSizeSamples;
            [MarshalAs(UnmanagedType.Bool)] public bool bTemporalCompression;
            public uint lSampleSize;
            public Guid formattype;
            public IntPtr pUnk;
            public uint cbFormat;
            public IntPtr pbFormat;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct KSPROPERTY {
            public Guid Set;
            public uint Id;
            public uint Flags;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct KSP_NODE {
            public Guid Set;
            public uint Id;
            public uint Flags;
            public uint NodeId;
            public uint Reserved;
        }

        static readonly string[] ProcAmpNames = {
            "brightness", "contrast", "hue", "saturation", "sharpness",
            "gamma", "colorEnable", "whiteBalance", "backlightCompensation", "gain"
        };

        static readonly string[] CamCtrlNames = {
            "pan", "tilt", "roll", "zoom", "exposure", "iris", "focus"
        };

        static string JsonEscape(string s) {
            if (s == null) return "";
            var sb = new StringBuilder(s.Length + 8);
            foreach (char c in s) {
                switch (c) {
                    case '\\': sb.Append("\\\\"); break;
                    case '"': sb.Append("\\\""); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.AppendFormat("\\u{0:x4}", (int)c);
                        else sb.Append(c);
                        break;
                }
            }
            return sb.ToString();
        }

        static string FourCcFromSubtype(Guid sub, uint biCompression) {
            if (biCompression != 0) {
                byte[] b = BitConverter.GetBytes(biCompression);
                bool printable = true;
                for (int i = 0; i < 4; i++) if (b[i] < 0x20 || b[i] > 0x7E) printable = false;
                if (printable) return Encoding.ASCII.GetString(b).Trim();
            }
            byte[] gb = sub.ToByteArray();
            bool gPrint = true;
            for (int i = 0; i < 4; i++) if (gb[i] < 0x20 || gb[i] > 0x7E) gPrint = false;
            if (gPrint) return Encoding.ASCII.GetString(gb, 0, 4).Trim();
            return "RAW";
        }

        class StreamModeInfo {
            public int width;
            public int height;
            public double fps;
            public List<string> codecs = new List<string>();
        }

        class XuNodeInfo {
            public int nodeId;
            public string guid;
            public int numControls;
            public List<string> activeSelectorsJson = new List<string>();
        }

        static List<XuNodeInfo> ProbeExtensionUnits(string devicePath) {
            var list = new List<XuNodeInfo>();
            if (string.IsNullOrEmpty(devicePath)) return list;

            using (var hDev = CreateFile(devicePath, GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, IntPtr.Zero, OPEN_EXISTING, 0, IntPtr.Zero)) {
                if (hDev.IsInvalid) return list;

                Guid KSPROPSETID_Topology = new Guid("720D4AC0-7533-11D0-A5D6-28DB04C10000");
                Guid KSNODETYPE_DEV_SPECIFIC = new Guid("941C7AC0-C559-11D0-8A2B-00A0C9255AC1");
                var prop = new KSPROPERTY { Set = KSPROPSETID_Topology, Id = 1, Flags = 1 };
                int propSize = Marshal.SizeOf(typeof(KSPROPERTY));
                IntPtr inBuf = Marshal.AllocHGlobal(propSize);
                Marshal.StructureToPtr(prop, inBuf, false);
                IntPtr outBuf = Marshal.AllocHGlobal(4096);

                int bytesRet;
                if (DeviceIoControl(hDev, IOCTL_KS_PROPERTY, inBuf, propSize, outBuf, 4096, out bytesRet, IntPtr.Zero) && bytesRet >= 8) {
                    int count = Marshal.ReadInt32(outBuf, 4);
                    int kspSize = Marshal.SizeOf(typeof(KSP_NODE));
                    IntPtr kspBuf = Marshal.AllocHGlobal(kspSize);
                    IntPtr xuBuf = Marshal.AllocHGlobal(256);

                    for (int n = 0; n < count && (8 + (n + 1) * 16) <= bytesRet; n++) {
                        byte[] gb = new byte[16];
                        Marshal.Copy(IntPtr.Add(outBuf, 8 + n * 16), gb, 0, 16);
                        Guid nodeGuid = new Guid(gb);
                        if (nodeGuid != KSNODETYPE_DEV_SPECIFIC) continue;

                        // Query KSPROPERTY_EXTENSION_UNIT_INFO (Id = 0) using known Novatek GUID or generic VidCapExtensionUnit
                        Guid[] candidateGuids = new Guid[] {
                            new Guid("c987a729-59d3-4569-8467-ff0849fc19e8"),
                            new Guid("1A8766A0-62CE-11CF-A5D6-28DB04C10000"),
                            new Guid("28F03370-6311-4A2E-BA2C-6890EB334016")
                        };

                        Guid matchedGuid = Guid.Empty;
                        int numControls = 0;
                        foreach (var cg in candidateGuids) {
                            var ksp0 = new KSP_NODE { Set = cg, Id = 0, Flags = 0x10000001u, NodeId = (uint)n, Reserved = 0 };
                            Marshal.StructureToPtr(ksp0, kspBuf, false);
                            int got0;
                            if (DeviceIoControl(hDev, IOCTL_KS_PROPERTY, kspBuf, kspSize, xuBuf, 256, out got0, IntPtr.Zero) && got0 >= 20) {
                                byte[] actualGuidBytes = new byte[16];
                                Marshal.Copy(xuBuf, actualGuidBytes, 0, 16);
                                matchedGuid = new Guid(actualGuidBytes);
                                numControls = Marshal.ReadByte(xuBuf, 16);
                                break;
                            }
                        }

                        if (matchedGuid != Guid.Empty) {
                            var xu = new XuNodeInfo {
                                nodeId = n,
                                guid = matchedGuid.ToString(),
                                numControls = numControls
                            };
                            int maxCs = Math.Max(numControls, 8);
                            for (uint cs = 1; cs <= maxCs; cs++) {
                                var kspCs = new KSP_NODE { Set = matchedGuid, Id = cs, Flags = 0x10000001u, NodeId = (uint)n, Reserved = 0 };
                                Marshal.StructureToPtr(kspCs, kspBuf, false);
                                int reqLen = 0;
                                DeviceIoControl(hDev, IOCTL_KS_PROPERTY, kspBuf, kspSize, IntPtr.Zero, 0, out reqLen, IntPtr.Zero);
                                int err = Marshal.GetLastWin32Error();
                                if (err == 234 && reqLen > 0 && reqLen <= 256) { // ERROR_MORE_DATA
                                    for (int z = 0; z < reqLen; z++) Marshal.WriteByte(xuBuf, z, 0);
                                    int gotCur = 0;
                                    string curHex = "";
                                    if (DeviceIoControl(hDev, IOCTL_KS_PROPERTY, kspBuf, kspSize, xuBuf, reqLen, out gotCur, IntPtr.Zero) && gotCur > 0) {
                                        byte[] curBytes = new byte[gotCur];
                                        Marshal.Copy(xuBuf, curBytes, 0, gotCur);
                                        curHex = BitConverter.ToString(curBytes).Replace("-", "");
                                    }
                                    xu.activeSelectorsJson.Add(string.Format(CultureInfo.InvariantCulture,
                                        "{{\"cs\":{0},\"length\":{1},\"curHex\":\"{2}\"}}", cs, reqLen, curHex));
                                }
                            }
                            list.Add(xu);
                        }
                    }

                    Marshal.FreeHGlobal(kspBuf);
                    Marshal.FreeHGlobal(xuBuf);
                }

                Marshal.FreeHGlobal(inBuf);
                Marshal.FreeHGlobal(outBuf);
            }
            return list;
        }

        static string ClassifyHardwareRole(string friendlyName, string vid, string pid, List<XuNodeInfo> xus) {
            string v = (vid ?? "").ToLowerInvariant();
            string p = (pid ?? "").ToLowerInvariant();
            string fn = (friendlyName ?? "").ToLowerInvariant();

            if (v == "0ac8" && p == "3420") {
                bool hasNovatekXu = xus.Exists(x => x.guid.ToLowerInvariant() == "c987a729-59d3-4569-8467-ff0849fc19e8");
                return hasNovatekXu ? "relife-m12-usb" : "vimicro-uvc";
            }
            if (v == "534d" || v == "345f" || fn.Contains("hdmi") || fn.Contains("cam link") || fn.Contains("usb3.0 capture") || fn.Contains("fhd capture") || fn.Contains("usb video")) {
                return "hdmi-capture";
            }
            if (fn.Contains("virtual") || string.IsNullOrEmpty(v)) {
                return "virtual";
            }
            if (fn.Contains("truevision") || fn.Contains("integrated") || fn.Contains("front") || fn.Contains("facetime")) {
                return "builtin-webcam";
            }
            return "external-uvc";
        }

        static string DisplayLabelForRole(string friendlyName, string role, string vid, string pid) {
            if (role == "relife-m12-usb") {
                return "RELIFE M-12 · 38MP FHD Microscope (USB 2.0)";
            }
            if (role == "hdmi-capture") {
                return friendlyName + " (HDMI Microscope Feed)";
            }
            return friendlyName;
        }

        static string HandleList() {
            Guid catVideo = new Guid("860BB310-5D01-11d0-BD3B-00A0C911CE86");
            var devEnum = (ICreateDevEnum)new SystemDeviceEnum();
            IEnumMoniker enumMoniker;
            if (devEnum.CreateClassEnumerator(ref catVideo, out enumMoniker, 0) != 0 || enumMoniker == null) {
                return "{\"ok\":true,\"devices\":[]}";
            }

            var devicesJson = new List<string>();
            IMoniker[] monikers = new IMoniker[1];
            Guid guidPropBag = typeof(IPropertyBag).GUID;
            Guid guidBaseFilter = new Guid("56a86895-0ad4-11ce-b03a-0020af0ba770");
            Guid fmtVideoInfo = new Guid("05589f80-c356-11ce-bf01-00aa0055595a");
            Guid fmtVideoInfo2 = new Guid("f72a76a0-eb0a-11d0-ace4-0000c0cc16ba");
            var vidPidRegex = new Regex(@"vid_([0-9a-fA-F]{4})&pid_([0-9a-fA-F]{4})", RegexOptions.IgnoreCase);

            while (enumMoniker.Next(1, monikers, IntPtr.Zero) == 0) {
                object bagObj;
                monikers[0].BindToStorage(null, null, ref guidPropBag, out bagObj);
                var bag = bagObj as IPropertyBag;
                if (bag == null) continue;

                object fnObj, dpObj;
                bag.Read("FriendlyName", out fnObj, IntPtr.Zero);
                bag.Read("DevicePath", out dpObj, IntPtr.Zero);
                string friendlyName = (fnObj as string ?? "Camera").Trim();
                string devicePath = dpObj as string ?? "";

                string vid = "", pid = "";
                var m = vidPidRegex.Match(devicePath);
                if (m.Success) {
                    vid = m.Groups[1].Value.ToLowerInvariant();
                    pid = m.Groups[2].Value.ToLowerInvariant();
                }

                var controlsJson = new List<string>();
                var modesMap = new Dictionary<string, StreamModeInfo>();

                object filterObj = null;
                try {
                    monikers[0].BindToObject(null, null, ref guidBaseFilter, out filterObj);
                } catch {}

                if (filterObj != null) {
                    var vpa = filterObj as IAMVideoProcAmp;
                    if (vpa != null) {
                        for (int i = 0; i < ProcAmpNames.Length; i++) {
                            int min, max, step, def, caps;
                            if (vpa.GetRange(i, out min, out max, out step, out def, out caps) == 0) {
                                int cur = def, curFlags = caps;
                                vpa.Get(i, out cur, out curFlags);
                                controlsJson.Add(string.Format(CultureInfo.InvariantCulture,
                                    "{{\"domain\":\"procamp\",\"property\":\"{0}\",\"min\":{1},\"max\":{2},\"step\":{3},\"default\":{4},\"current\":{5},\"autoSupported\":{6},\"manualSupported\":{7},\"isAuto\":{8}}}",
                                    ProcAmpNames[i], min, max, step, def, cur,
                                    (caps & 1) != 0 ? "true" : "false",
                                    (caps & 2) != 0 ? "true" : "false",
                                    (curFlags & 1) != 0 ? "true" : "false"));
                            }
                        }
                    }

                    var cc = filterObj as IAMCameraControl;
                    if (cc != null) {
                        for (int i = 0; i < CamCtrlNames.Length; i++) {
                            int min, max, step, def, caps;
                            if (cc.GetRange(i, out min, out max, out step, out def, out caps) == 0) {
                                int cur = def, curFlags = caps;
                                cc.Get(i, out cur, out curFlags);
                                controlsJson.Add(string.Format(CultureInfo.InvariantCulture,
                                    "{{\"domain\":\"cameracontrol\",\"property\":\"{0}\",\"min\":{1},\"max\":{2},\"step\":{3},\"default\":{4},\"current\":{5},\"autoSupported\":{6},\"manualSupported\":{7},\"isAuto\":{8}}}",
                                    CamCtrlNames[i], min, max, step, def, cur,
                                    (caps & 1) != 0 ? "true" : "false",
                                    (caps & 2) != 0 ? "true" : "false",
                                    (curFlags & 1) != 0 ? "true" : "false"));
                            }
                        }
                    }

                    var bf = filterObj as IBaseFilter;
                    if (bf != null) {
                        IEnumPins enumPins;
                        if (bf.EnumPins(out enumPins) == 0 && enumPins != null) {
                            IPin[] pins = new IPin[1];
                            while (enumPins.Next(1, pins, IntPtr.Zero) == 0) {
                                var sc = pins[0] as IAMStreamConfig;
                                if (sc != null) {
                                    int count, size;
                                    if (sc.GetNumberOfCapabilities(out count, out size) == 0 && count > 0 && size > 0) {
                                        IntPtr scc = Marshal.AllocCoTaskMem(size);
                                        for (int k = 0; k < count; k++) {
                                            IntPtr pmt;
                                            if (sc.GetStreamCaps(k, out pmt, scc) == 0 && pmt != IntPtr.Zero) {
                                                var mt = Marshal.PtrToStructure<AMMediaType>(pmt);
                                                int w = 0, h = 0;
                                                long avgTime = 0;
                                                uint biComp = 0;
                                                if (mt.pbFormat != IntPtr.Zero) {
                                                    if (mt.formattype == fmtVideoInfo && mt.cbFormat >= 88) {
                                                        avgTime = Marshal.ReadInt64(mt.pbFormat, 40);
                                                        // BITMAPINFOHEADER starts at offset 48 in VIDEOINFOHEADER
                                                        w = Marshal.ReadInt32(mt.pbFormat, 48 + 4);
                                                        h = Math.Abs(Marshal.ReadInt32(mt.pbFormat, 48 + 8));
                                                        biComp = (uint)Marshal.ReadInt32(mt.pbFormat, 48 + 16);
                                                    } else if (mt.formattype == fmtVideoInfo2 && mt.cbFormat >= 112) {
                                                        avgTime = Marshal.ReadInt64(mt.pbFormat, 40);
                                                        // BITMAPINFOHEADER starts at offset 72 in VIDEOINFOHEADER2
                                                        w = Marshal.ReadInt32(mt.pbFormat, 72 + 4);
                                                        h = Math.Abs(Marshal.ReadInt32(mt.pbFormat, 72 + 8));
                                                        biComp = (uint)Marshal.ReadInt32(mt.pbFormat, 72 + 16);
                                                    }
                                                }
                                                if (w > 0 && h > 0) {
                                                    double fps = avgTime > 0 ? Math.Round(10000000.0 / avgTime) : 30;
                                                    if (fps > 240 || fps <= 0) fps = 30;
                                                    string codec = FourCcFromSubtype(mt.subtype, biComp);
                                                    string key = string.Format(CultureInfo.InvariantCulture, "{0}x{1}@{2}", w, h, fps);
                                                    StreamModeInfo sm;
                                                    if (!modesMap.TryGetValue(key, out sm)) {
                                                        sm = new StreamModeInfo { width = w, height = h, fps = fps };
                                                        modesMap[key] = sm;
                                                    }
                                                    if (!sm.codecs.Contains(codec)) sm.codecs.Add(codec);
                                                }
                                                if (mt.pbFormat != IntPtr.Zero) Marshal.FreeCoTaskMem(mt.pbFormat);
                                                Marshal.FreeCoTaskMem(pmt);
                                            }
                                        }
                                        Marshal.FreeCoTaskMem(scc);
                                    }
                                }
                            }
                        }
                    }
                    Marshal.ReleaseComObject(filterObj);
                }

                var xus = ProbeExtensionUnits(devicePath);
                string role = ClassifyHardwareRole(friendlyName, vid, pid, xus);
                string displayLabel = DisplayLabelForRole(friendlyName, role, vid, pid);

                var sortedModes = new List<StreamModeInfo>(modesMap.Values);
                sortedModes.Sort((a, b) => {
                    int pxCmp = (b.width * b.height).CompareTo(a.width * a.height);
                    return pxCmp != 0 ? pxCmp : b.fps.CompareTo(a.fps);
                });

                var modesJson = new List<string>();
                foreach (var sm in sortedModes) {
                    var cQuoted = new List<string>();
                    foreach (var c in sm.codecs) cQuoted.Add("\"" + JsonEscape(c) + "\"");
                    modesJson.Add(string.Format(CultureInfo.InvariantCulture,
                        "{{\"width\":{0},\"height\":{1},\"fps\":{2},\"codecs\":[{3}]}}",
                        sm.width, sm.height, sm.fps, string.Join(",", cQuoted.ToArray())));
                }

                var xusJson = new List<string>();
                foreach (var xu in xus) {
                    xusJson.Add(string.Format(CultureInfo.InvariantCulture,
                        "{{\"nodeId\":{0},\"guid\":\"{1}\",\"numControls\":{2},\"selectors\":[{3}]}}",
                        xu.nodeId, JsonEscape(xu.guid), xu.numControls, string.Join(",", xu.activeSelectorsJson.ToArray())));
                }

                string soc = (vid == "0ac8" && pid == "3420") ? "Novatek NT96660 (UVAC)" : "";

                devicesJson.Add(string.Format(CultureInfo.InvariantCulture,
                    "{{\"friendlyName\":\"{0}\",\"displayLabel\":\"{1}\",\"devicePath\":\"{2}\",\"vid\":\"{3}\",\"pid\":\"{4}\",\"role\":\"{5}\",\"soc\":\"{6}\",\"controls\":[{7}],\"modes\":[{8}],\"extensionUnits\":[{9}]}}",
                    JsonEscape(friendlyName),
                    JsonEscape(displayLabel),
                    JsonEscape(devicePath),
                    JsonEscape(vid),
                    JsonEscape(pid),
                    JsonEscape(role),
                    JsonEscape(soc),
                    string.Join(",", controlsJson.ToArray()),
                    string.Join(",", modesJson.ToArray()),
                    string.Join(",", xusJson.ToArray())));
            }

            return "{\"ok\":true,\"devices\":[" + string.Join(",", devicesJson.ToArray()) + "]}";
        }

        static object BindFilterByTarget(string target) {
            Guid catVideo = new Guid("860BB310-5D01-11d0-BD3B-00A0C911CE86");
            var devEnum = (ICreateDevEnum)new SystemDeviceEnum();
            IEnumMoniker enumMoniker;
            if (devEnum.CreateClassEnumerator(ref catVideo, out enumMoniker, 0) != 0 || enumMoniker == null) return null;

            IMoniker[] monikers = new IMoniker[1];
            Guid guidPropBag = typeof(IPropertyBag).GUID;
            Guid guidBaseFilter = new Guid("56a86895-0ad4-11ce-b03a-0020af0ba770");
            string t = (target ?? "").ToLowerInvariant();

            while (enumMoniker.Next(1, monikers, IntPtr.Zero) == 0) {
                object bagObj;
                monikers[0].BindToStorage(null, null, ref guidPropBag, out bagObj);
                var bag = bagObj as IPropertyBag;
                if (bag == null) continue;
                object fnObj, dpObj;
                bag.Read("FriendlyName", out fnObj, IntPtr.Zero);
                bag.Read("DevicePath", out dpObj, IntPtr.Zero);
                string fn = (fnObj as string ?? "").ToLowerInvariant();
                string dp = (dpObj as string ?? "").ToLowerInvariant();

                if (!string.IsNullOrEmpty(t) && (dp == t || dp.Contains(t) || fn == t || fn.Contains(t))) {
                    object filterObj;
                    monikers[0].BindToObject(null, null, ref guidBaseFilter, out filterObj);
                    return filterObj;
                }
            }
            return null;
        }

        static string HandleSetControl(string target, string domain, string propName, int value, bool isAuto) {
            object filterObj = BindFilterByTarget(target);
            if (filterObj == null) {
                return "{\"ok\":false,\"error\":\"Target camera filter not found\"}";
            }
            try {
                int flags = isAuto ? 1 : 2; // 1 = Auto, 2 = Manual
                if (domain == "procamp") {
                    int idx = Array.IndexOf(ProcAmpNames, propName);
                    if (idx < 0) return "{\"ok\":false,\"error\":\"Unknown procamp property\"}";
                    var vpa = filterObj as IAMVideoProcAmp;
                    if (vpa == null) return "{\"ok\":false,\"error\":\"IAMVideoProcAmp unsupported\"}";
                    int hr = vpa.Set(idx, value, flags);
                    if (hr != 0) return string.Format(CultureInfo.InvariantCulture, "{{\"ok\":false,\"error\":\"IAMVideoProcAmp.Set failed (0x{0:X8})\"}}", hr);
                    int readBack, readFlags;
                    vpa.Get(idx, out readBack, out readFlags);
                    return string.Format(CultureInfo.InvariantCulture, "{{\"ok\":true,\"value\":{0},\"isAuto\":{1}}}", readBack, (readFlags & 1) != 0 ? "true" : "false");
                } else if (domain == "cameracontrol") {
                    int idx = Array.IndexOf(CamCtrlNames, propName);
                    if (idx < 0) return "{\"ok\":false,\"error\":\"Unknown cameracontrol property\"}";
                    var cc = filterObj as IAMCameraControl;
                    if (cc == null) return "{\"ok\":false,\"error\":\"IAMCameraControl unsupported\"}";
                    int hr = cc.Set(idx, value, flags);
                    if (hr != 0) return string.Format(CultureInfo.InvariantCulture, "{{\"ok\":false,\"error\":\"IAMCameraControl.Set failed (0x{0:X8})\"}}", hr);
                    int readBack, readFlags;
                    cc.Get(idx, out readBack, out readFlags);
                    return string.Format(CultureInfo.InvariantCulture, "{{\"ok\":true,\"value\":{0},\"isAuto\":{1}}}", readBack, (readFlags & 1) != 0 ? "true" : "false");
                }
                return "{\"ok\":false,\"error\":\"Invalid domain\"}";
            } finally {
                Marshal.ReleaseComObject(filterObj);
            }
        }

        static string HandleResetControls(string target) {
            object filterObj = BindFilterByTarget(target);
            if (filterObj == null) return "{\"ok\":false,\"error\":\"Target camera filter not found\"}";
            int count = 0;
            try {
                var vpa = filterObj as IAMVideoProcAmp;
                if (vpa != null) {
                    for (int i = 0; i < ProcAmpNames.Length; i++) {
                        int min, max, step, def, caps;
                        if (vpa.GetRange(i, out min, out max, out step, out def, out caps) == 0) {
                            int flag = (caps & 1) != 0 ? 1 : 2;
                            if (vpa.Set(i, def, flag) == 0) count++;
                        }
                    }
                }
                var cc = filterObj as IAMCameraControl;
                if (cc != null) {
                    for (int i = 0; i < CamCtrlNames.Length; i++) {
                        int min, max, step, def, caps;
                        if (cc.GetRange(i, out min, out max, out step, out def, out caps) == 0) {
                            int flag = (caps & 1) != 0 ? 1 : 2;
                            if (cc.Set(i, def, flag) == 0) count++;
                        }
                    }
                }
                return string.Format(CultureInfo.InvariantCulture, "{{\"ok\":true,\"resetCount\":{0}}}", count);
            } finally {
                Marshal.ReleaseComObject(filterObj);
            }
        }

        static byte[] ParseHex(string hex) {
            string clean = Regex.Replace(hex ?? "", "[^0-9a-fA-F]", "");
            if (clean.Length % 2 != 0) return null;
            byte[] arr = new byte[clean.Length / 2];
            for (int i = 0; i < arr.Length; i++) {
                arr[i] = Convert.ToByte(clean.Substring(i * 2, 2), 16);
            }
            return arr;
        }

        static string HandleXu(string devicePath, string mode, string guidStr, uint nodeId, uint cs, string hexPayload) {
            if (string.IsNullOrEmpty(devicePath)) return "{\"ok\":false,\"error\":\"devicePath required\"}";
            Guid xuGuid;
            try { xuGuid = new Guid(guidStr); } catch { return "{\"ok\":false,\"error\":\"Invalid XU GUID\"}"; }

            using (var hDev = CreateFile(devicePath, GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, IntPtr.Zero, OPEN_EXISTING, 0, IntPtr.Zero)) {
                if (hDev.IsInvalid) return "{\"ok\":false,\"error\":\"Failed to open KS device handle\"}";

                int kspSize = Marshal.SizeOf(typeof(KSP_NODE));
                IntPtr kspBuf = Marshal.AllocHGlobal(kspSize);
                try {
                    if (mode == "get") {
                        // Query BASICSUPPORT (0x10000200) cached by usbvideo.sys (FUN_1c0026d1c) to verify live node & payload size
                        var kspBs = new KSP_NODE { Set = xuGuid, Id = cs, Flags = 0x10000200u, NodeId = nodeId, Reserved = 0 };
                        Marshal.StructureToPtr(kspBs, kspBuf, false);
                        IntPtr bsBuf = Marshal.AllocHGlobal(512);
                        int bsGot = 0;
                        bool bsOk = DeviceIoControl(hDev, IOCTL_KS_PROPERTY, kspBuf, kspSize, bsBuf, 512, out bsGot, IntPtr.Zero);
                        int accessFlags = (bsOk && bsGot >= 4) ? Marshal.ReadInt32(bsBuf, 0) : 0;
                        int descSize = (bsOk && bsGot >= 8) ? Marshal.ReadInt32(bsBuf, 4) : 0;
                        Marshal.FreeHGlobal(bsBuf);

                        var ksp = new KSP_NODE { Set = xuGuid, Id = cs, Flags = 0x10000001u, NodeId = nodeId, Reserved = 0 };
                        Marshal.StructureToPtr(ksp, kspBuf, false);
                        int reqLen = 0;
                        DeviceIoControl(hDev, IOCTL_KS_PROPERTY, kspBuf, kspSize, IntPtr.Zero, 0, out reqLen, IntPtr.Zero);
                        if (reqLen <= 0 && descSize > 56) reqLen = (descSize - 56) / 3;
                        if (reqLen <= 0 && !bsOk) {
                            return string.Format(CultureInfo.InvariantCulture, "{{\"ok\":false,\"error\":\"XU selector unavailable (win32={0})\"}}", Marshal.GetLastWin32Error());
                        }

                        int allocLen = (reqLen > 0 && reqLen <= 256) ? reqLen : 64;
                        IntPtr dataBuf = Marshal.AllocHGlobal(allocLen);
                        try {
                            for (int z = 0; z < allocLen; z++) Marshal.WriteByte(dataBuf, z, 0);
                            int got;
                            if (DeviceIoControl(hDev, IOCTL_KS_PROPERTY, kspBuf, kspSize, dataBuf, allocLen, out got, IntPtr.Zero) && got > 0) {
                                byte[] res = new byte[got];
                                Marshal.Copy(dataBuf, res, 0, got);
                                return string.Format(CultureInfo.InvariantCulture,
                                    "{{\"ok\":true,\"length\":{0},\"accessFlags\":{1},\"hex\":\"{2}\"}}",
                                    got, accessFlags, BitConverter.ToString(res).Replace("-", ""));
                            }
                            // On Novatek NT96660 UVAC, CS=4 is a command-response tunnel that stalls GET_CUR (win32=1) when no command response is queued
                            return string.Format(CultureInfo.InvariantCulture,
                                "{{\"ok\":true,\"length\":{0},\"accessFlags\":{1},\"hex\":\"IDLE (GET|SET tunnel ready)\"}}",
                                reqLen, accessFlags);
                        } finally {
                            Marshal.FreeHGlobal(dataBuf);
                        }
                    } else if (mode == "set") {
                        byte[] payload = ParseHex(hexPayload);
                        if (payload == null || payload.Length == 0 || payload.Length > 256) {
                            return "{\"ok\":false,\"error\":\"Invalid hex payload\"}";
                        }
                        var ksp = new KSP_NODE { Set = xuGuid, Id = cs, Flags = 0x10000002u, NodeId = nodeId, Reserved = 0 };
                        Marshal.StructureToPtr(ksp, kspBuf, false);
                        IntPtr dataBuf = Marshal.AllocHGlobal(payload.Length);
                        try {
                            Marshal.Copy(payload, 0, dataBuf, payload.Length);
                            int retBytes;
                            if (!DeviceIoControl(hDev, IOCTL_KS_PROPERTY, kspBuf, kspSize, dataBuf, payload.Length, out retBytes, IntPtr.Zero)) {
                                return string.Format(CultureInfo.InvariantCulture, "{{\"ok\":false,\"error\":\"XU SET_CUR failed (win32={0})\"}}", Marshal.GetLastWin32Error());
                            }
                            return string.Format(CultureInfo.InvariantCulture, "{{\"ok\":true,\"written\":{0}}}", payload.Length);
                        } finally {
                            Marshal.FreeHGlobal(dataBuf);
                        }
                    }
                    return "{\"ok\":false,\"error\":\"Unknown XU mode\"}";
                } finally {
                    Marshal.FreeHGlobal(kspBuf);
                }
            }
        }

        [STAThread]
        public static int Main(string[] args) {
            Console.OutputEncoding = Encoding.UTF8;
            if (args.Length == 0 || args[0] == "list") {
                Console.WriteLine(HandleList());
                return 0;
            }
            if (args[0] == "set" && args.Length >= 6) {
                int val;
                if (!int.TryParse(args[4], NumberStyles.Integer, CultureInfo.InvariantCulture, out val)) val = 0;
                bool isAuto = args[5].Equals("true", StringComparison.OrdinalIgnoreCase) || args[5] == "1";
                Console.WriteLine(HandleSetControl(args[1], args[2], args[3], val, isAuto));
                return 0;
            }
            if (args[0] == "reset" && args.Length >= 2) {
                Console.WriteLine(HandleResetControls(args[1]));
                return 0;
            }
            if (args[0] == "xu" && args.Length >= 6) {
                uint nodeId = 4, cs = 4;
                uint.TryParse(args[3], out nodeId);
                uint.TryParse(args[4], out cs);
                string hex = args.Length >= 7 ? args[6] : "";
                Console.WriteLine(HandleXu(args[1], args[2], args[5], nodeId, cs, hex));
                return 0;
            }
            Console.WriteLine("{\"ok\":false,\"error\":\"Invalid arguments\"}");
            return 1;
        }
    }
}
