const VIRTUAL_DRIVER_RE =
  /\b(obs|virtual|manycam|snap\s*cam|droidcam|iriun|epoccam|camo|ndi|vb-?cable|voicemeeter|blackhole|splitcam|xsplit|youcam)\b/i;

const MOBILE_DEVICE_RE =
  /\b(iphone|ipad|android|pixel\b|galaxy|samsung|oneplus|xiaomi|redmi|poco|realme|oppo|vivo|nothing\s*phone|motorola|mobile|phone\s*link|continuity|smartphone|handset)\b/i;

const EXTERNAL_PERIPHERAL_RE =
  /\b(bluetooth|airpods|earbuds|buds|beats|wireless|hdmi|displayport|elgato|cam\s*link|capture\s*card|usb\s*video)\b/i;

const FAKE_TEST_DEVICE_RE = /(?:^fake\s+|fake_device)/i;

function normalizeLabel(device) {
  return typeof device?.label === "string" ? device.label.trim() : "";
}

function deviceKey(device) {
  const kind = typeof device?.kind === "string" ? device.kind : "unknown";
  const label = normalizeLabel(device);
  const id = typeof device?.deviceId === "string" ? device.deviceId.trim() : "";
  if (id && id !== "default" && id !== "communications") {
    return `${kind}:${id}`;
  }
  return `${kind}:${label}`;
}

/**
 * Check whether an extended / secondary monitor is attached via the Window Management API.
 */
export function checkExtendedDisplay(screenObj) {
  if (screenObj && screenObj.isExtended === true) {
    return {
      extended: true,
      subtype: "external_display",
      label: "External Display Detected",
      detail: "Multiple or extended monitor active (screen.isExtended)",
    };
  }
  return { extended: false };
}

/**
 * Inspect enumerated media devices for virtual drivers, external peripherals, or multi-camera setups.
 */
export function classifyMediaDevices(devices = []) {
  if (!Array.isArray(devices) || devices.length === 0) {
    return [];
  }

  const findings = [];
  const seenKeys = new Set();
  const realVideoInputs = [];

  for (const device of devices) {
    const label = normalizeLabel(device);
    const kind = typeof device?.kind === "string" ? device.kind : "unknown";
    if (!label || FAKE_TEST_DEVICE_RE.test(label)) {
      continue;
    }

    const id = typeof device?.deviceId === "string" ? device.deviceId : "";
    if (kind === "videoinput" && id !== "default") {
      realVideoInputs.push(device);
    }

    if (MOBILE_DEVICE_RE.test(label)) {
      const sig = `mobile:${label.toLowerCase()}`;
      if (!seenKeys.has(sig)) {
        seenKeys.add(sig);
        findings.push({
          subtype: "mobile_phone_device",
          label: "Mobile Phone Device Connected",
          detail: `Mobile phone / companion device detected: ${label}`.slice(
            0,
            160
          ),
          deviceKind: kind,
          _deviceSig: deviceKey(device),
        });
      }
      continue;
    }

    if (VIRTUAL_DRIVER_RE.test(label)) {
      const sig = `virtual:${label.toLowerCase()}`;
      if (!seenKeys.has(sig)) {
        seenKeys.add(sig);
        findings.push({
          subtype: "virtual_driver",
          label: "Virtual Camera or Audio Driver",
          detail: `Virtual driver detected: ${label}`.slice(0, 160),
          deviceKind: kind,
          _deviceSig: deviceKey(device),
        });
      }
      continue;
    }

    if (EXTERNAL_PERIPHERAL_RE.test(label)) {
      const sig = `peripheral:${label.toLowerCase()}`;
      if (!seenKeys.has(sig)) {
        seenKeys.add(sig);
        findings.push({
          subtype: "external_peripheral",
          label: "External Peripheral Detected",
          detail: `External audio/video device: ${label}`.slice(0, 160),
          deviceKind: kind,
          _deviceSig: deviceKey(device),
        });
      }
    }
  }

  if (realVideoInputs.length > 1) {
    findings.push({
      subtype: "multiple_cameras",
      label: "Multiple Cameras Connected",
      detail: `${realVideoInputs.length} video input cameras detected`,
      deviceKind: "videoinput",
      count: realVideoInputs.length,
    });
  }

  return findings;
}

/**
 * Diff two enumerated device snapshots to detect hardware hot-plugged mid-assessment.
 */
export function diffConnectedDevices(previousDevices = [], nextDevices = []) {
  const prevMap = new Map();
  for (const dev of previousDevices) {
    const id = typeof dev?.deviceId === "string" ? dev.deviceId : "";
    if (id === "default" || id === "communications") {
      continue;
    }
    prevMap.set(deviceKey(dev), dev);
  }

  const added = [];
  const removed = [];
  const nextKeys = new Set();

  for (const dev of nextDevices) {
    const id = typeof dev?.deviceId === "string" ? dev.deviceId : "";
    if (id === "default" || id === "communications") {
      continue;
    }
    const key = deviceKey(dev);
    nextKeys.add(key);
    if (!prevMap.has(key)) {
      added.push({
        kind: dev?.kind || "unknown",
        label: normalizeLabel(dev) || `${dev?.kind || "media"} device`,
        deviceId: id,
      });
    }
  }

  for (const [key, dev] of prevMap.entries()) {
    if (!nextKeys.has(key)) {
      removed.push({
        kind: dev?.kind || "unknown",
        label: normalizeLabel(dev) || `${dev?.kind || "media"} device`,
        deviceId: dev?.deviceId || "",
      });
    }
  }

  return { added, removed };
}

/**
 * Monitor connected external monitors, hot-plugged USB/HID/audio/video devices, and virtual drivers.
 */
export function createExternalDeviceMonitor({
  win = typeof window !== "undefined" ? window : null,
  nav = typeof navigator !== "undefined" ? navigator : null,
  onExternalDevice,
  cooldownMs = 15_000,
  nowFn = () => Date.now(),
} = {}) {
  let active = false;
  let baselineDevices = null;
  const lastEmittedBySig = new Map();
  const cleanups = [];

  function emitOncePerWindow(signature, payload) {
    if (!active || typeof onExternalDevice !== "function") {
      return;
    }
    const now = nowFn();
    const prevAt = lastEmittedBySig.get(signature);
    if (prevAt !== undefined && now - prevAt < cooldownMs) {
      return;
    }
    lastEmittedBySig.set(signature, now);
    onExternalDevice(payload);
  }

  function inspectScreen() {
    const res = checkExtendedDisplay(win?.screen);
    if (res.extended) {
      emitOncePerWindow("screen:extended", {
        subtype: res.subtype,
        label: res.label,
        detail: res.detail,
        deviceKind: "display",
      });
    }
  }

  async function inspectMediaDevices(isHotPlug) {
    const md = nav?.mediaDevices;
    if (!md || typeof md.enumerateDevices !== "function") {
      return;
    }
    let devices;
    try {
      devices = await md.enumerateDevices();
    } catch {
      return;
    }
    if (!active || !Array.isArray(devices)) {
      return;
    }

    if (!isHotPlug || baselineDevices === null) {
      baselineDevices = devices;
      const initialFindings = classifyMediaDevices(devices);
      for (const finding of initialFindings) {
        const { _deviceSig, ...cleanFinding } = finding;
        emitOncePerWindow(
          `${cleanFinding.subtype}:${cleanFinding.detail}`,
          cleanFinding
        );
      }
      return;
    }

    const { added } = diffConnectedDevices(baselineDevices, devices);
    baselineDevices = devices;
    const justAddedSigs = new Set();

    for (const dev of added) {
      justAddedSigs.add(deviceKey(dev));
      const isMobile = MOBILE_DEVICE_RE.test(dev.label);
      emitOncePerWindow(`hotplug:${dev.kind}:${dev.label}`, {
        subtype: isMobile ? "mobile_phone_device" : "device_hotplug",
        label: isMobile
          ? "Mobile Phone Device Connected"
          : "External Device Connected",
        detail: `${
          isMobile ? "Mobile phone connected" : "New device connected"
        } mid-test: ${dev.label} (${dev.kind})`.slice(0, 160),
        deviceKind: dev.kind,
      });
    }

    for (const finding of classifyMediaDevices(devices)) {
      if (finding._deviceSig && justAddedSigs.has(finding._deviceSig)) {
        continue;
      }
      const { _deviceSig, ...cleanFinding } = finding;
      emitOncePerWindow(`${cleanFinding.subtype}:${cleanFinding.detail}`, cleanFinding);
    }
  }

  return {
    async start() {
      if (active) {
        return;
      }
      active = true;

      inspectScreen();
      if (win?.screen && typeof win.screen.addEventListener === "function") {
        const onScreenChange = () => inspectScreen();
        win.screen.addEventListener("change", onScreenChange);
        cleanups.push(() =>
          win.screen.removeEventListener("change", onScreenChange)
        );
      }

      if (nav?.mediaDevices) {
        await inspectMediaDevices(false);
        if (typeof nav.mediaDevices.addEventListener === "function") {
          const onDeviceChange = () => {
            inspectMediaDevices(true);
          };
          nav.mediaDevices.addEventListener("devicechange", onDeviceChange);
          cleanups.push(() =>
            nav.mediaDevices.removeEventListener("devicechange", onDeviceChange)
          );
        }
      }

      if (nav?.usb && typeof nav.usb.addEventListener === "function") {
        const onUsbConnect = (ev) => {
          const prod =
            ev?.device?.productName ||
            ev?.device?.manufacturerName ||
            "USB device";
          const isMobile = MOBILE_DEVICE_RE.test(prod);
          emitOncePerWindow(`usb:${prod}`, {
            subtype: isMobile ? "mobile_phone_device" : "usb_connected",
            label: isMobile
              ? "Mobile Phone Connected via USB"
              : "USB Device Connected",
            detail: `${
              isMobile ? "Mobile phone connected via USB" : "USB hardware connected"
            }: ${prod}`.slice(0, 160),
            deviceKind: "usb",
          });
        };
        nav.usb.addEventListener("connect", onUsbConnect);
        cleanups.push(() =>
          nav.usb.removeEventListener("connect", onUsbConnect)
        );
      }

      if (nav?.hid && typeof nav.hid.addEventListener === "function") {
        const onHidConnect = (ev) => {
          const prod = ev?.device?.productName || "HID peripheral";
          emitOncePerWindow(`hid:${prod}`, {
            subtype: "usb_connected",
            label: "HID Peripheral Connected",
            detail: `External HID device connected: ${prod}`.slice(0, 160),
            deviceKind: "hid",
          });
        };
        nav.hid.addEventListener("connect", onHidConnect);
        cleanups.push(() =>
          nav.hid.removeEventListener("connect", onHidConnect)
        );
      }
    },

    stop() {
      active = false;
      while (cleanups.length > 0) {
        const fn = cleanups.pop();
        try {
          fn();
        } catch {
          // Ignore teardown errors
        }
      }
    },
  };
}
