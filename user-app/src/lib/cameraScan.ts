interface QrDetector {
  detect(frame: HTMLVideoElement): Promise<readonly { rawValue: string }[]>;
}

type QrDetectorType = {
  new (options: { formats: string[] }): QrDetector;
  getSupportedFormats?: () => Promise<readonly string[]>;
};

type FrameDecoder = (frame: HTMLVideoElement) => Promise<string | null>;

const unsupported = () => new DOMException("Camera scanning unavailable", "NotSupportedError");

async function loadFallbackDecoder(): Promise<FrameDecoder> {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw unsupported();
  const { default: jsQR } = await import("jsqr");

  return async (frame) => {
    const scale = Math.min(1, 960 / Math.max(frame.videoWidth, frame.videoHeight));
    const width = Math.max(1, Math.round(frame.videoWidth * scale));
    const height = Math.max(1, Math.round(frame.videoHeight * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.drawImage(frame, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    return jsQR(data, width, height)?.data || null;
  };
}

export async function createFrameDecoder(
  Detector = (globalThis as { BarcodeDetector?: QrDetectorType }).BarcodeDetector,
): Promise<FrameDecoder> {
  if (Detector) {
    try {
      const formats = await Detector.getSupportedFormats?.();
      if (!formats || formats.includes("qr_code")) {
        const detector = new Detector({ formats: ["qr_code"] });
        let fallback: FrameDecoder | undefined;
        return async (frame) => {
          if (!fallback) {
            try {
              const codes = await detector.detect(frame);
              return codes.find(({ rawValue }) => rawValue.trim())?.rawValue ?? null;
            } catch {
              fallback = await loadFallbackDecoder();
            }
          }
          return fallback(frame);
        };
      }
    } catch {
      return loadFallbackDecoder();
    }
  }
  return loadFallbackDecoder();
}

export function cameraErrorMessage(error: unknown): string {
  const name = error && typeof error === "object" && "name" in error ? error.name : null;
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "ไม่ได้รับอนุญาตให้ใช้กล้อง พิมพ์รหัสเองได้เลย";
    case "NotFoundError":
    case "OverconstrainedError":
      return "ไม่พบกล้อง พิมพ์รหัสเองได้เลย";
    case "NotSupportedError":
      return "เบราว์เซอร์นี้เปิดกล้องสแกนไม่ได้ พิมพ์รหัสเองได้เลย";
    default:
      return "เปิดกล้องสแกนไม่ได้ พิมพ์รหัสเองได้เลย";
  }
}

export function startCameraScan(
  video: HTMLVideoElement,
  onResult: (value: string) => void,
  onError: (message: string) => void,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  let tracks: MediaStreamTrack[] = [];

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    for (const track of tracks) {
      track.removeEventListener("ended", ended);
      track.stop();
    }
    video.srcObject = null;
  };

  const fail = (error: unknown) => {
    if (stopped) return;
    stop();
    onError(cameraErrorMessage(error));
  };
  const ended = () => fail(new DOMException("Camera disconnected", "NotFoundError"));

  const start = async () => {
    if (stopped) return;
    if (!navigator.mediaDevices?.getUserMedia) throw unsupported();
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    tracks = stream.getTracks();
    if (stopped) {
      for (const track of tracks) track.stop();
      return;
    }
    for (const track of tracks) track.addEventListener("ended", ended);
    video.srcObject = stream;
    await video.play();
    if (stopped) return;
    const decode = await createFrameDecoder();

    const scan = async () => {
      if (stopped) return;
      if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
        const value = await decode(video);
        if (stopped) return;
        if (value) {
          stop();
          onResult(value);
          return;
        }
      }
      timer = setTimeout(() => void scan().catch(fail), 150);
    };

    await scan();
  };

  void Promise.resolve().then(start).catch(fail);
  return stop;
}
