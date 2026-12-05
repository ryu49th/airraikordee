import { afterEach, describe, expect, it, vi } from "vitest";
import { cameraErrorMessage, createFrameDecoder, startCameraScan } from "./cameraScan";
import { codeFromQr } from "./scan";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

class FakeDetector {
  static getSupportedFormats = vi.fn(async () => ["qr_code"]);
  static detect = vi.fn<(frame: HTMLVideoElement) => Promise<{ rawValue: string }[]>>();

  constructor(options: { formats: string[] }) {
    expect(options.formats).toEqual(["qr_code"]);
  }

  detect(frame: HTMLVideoElement) {
    return FakeDetector.detect(frame);
  }
}

function qrPixels() {
  const matrix = [
    "111111100010101111111",
    "100000100101101000001",
    "101110101100101011101",
    "101110101000001011101",
    "101110101001101011101",
    "100000101000101000001",
    "111111101010101111111",
    "000000001111100000000",
    "101111100010101111100",
    "100100010100110010101",
    "101011101001000100010",
    "010011011100000010110",
    "011100111001000101000",
    "000000001101111010101",
    "111111100100101101110",
    "100000101001111100100",
    "101110101110100001001",
    "101110101110100110100",
    "101110101001010000000",
    "100000100100000011100",
    "111111101111010100010",
  ];
  const size = (matrix.length + 8) * 4;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (matrix[Math.floor(y / 4) - 4]?.[Math.floor(x / 4) - 4] === "1") {
        const pixel = (y * size + x) * 4;
        data.fill(0, pixel, pixel + 3);
      }
    }
  }
  return { data, size };
}

function mockCanvas() {
  const { data, size } = qrPixels();
  const drawImage = vi.fn();
  const getImageData = vi.fn(() => ({ data }));
  const createElement = vi.fn(() => ({ getContext: () => ({ drawImage, getImageData }) }));
  vi.stubGlobal("document", { createElement });
  return { frame: { videoWidth: size, videoHeight: size } as HTMLVideoElement, createElement, drawImage, size };
}

describe("frame decoding", () => {
  it("requests native QR detection and returns the value for registration", async () => {
    const frame = {} as HTMLVideoElement;
    const rawValue = "https://example.test/register?code=AB12-CD34";
    FakeDetector.detect.mockResolvedValueOnce([{ rawValue: "" }, { rawValue }]);
    const decode = await createFrameDecoder(FakeDetector);
    const result = await decode(frame);
    expect(FakeDetector.detect).toHaveBeenLastCalledWith(frame);
    expect(result).toBe(rawValue);
    expect(codeFromQr(result ?? "")).toBe("AB12-CD34");
  });

  it("keeps scanning when no native QR is found", async () => {
    FakeDetector.detect.mockResolvedValueOnce([]);
    const decode = await createFrameDecoder(FakeDetector);
    await expect(decode({} as HTMLVideoElement)).resolves.toBeNull();
  });

  it("decodes canvas pixels with jsQR when native QR support is missing", async () => {
    FakeDetector.getSupportedFormats.mockResolvedValueOnce(["ean_13"]);
    const { frame, createElement, drawImage, size } = mockCanvas();
    const decode = await createFrameDecoder(FakeDetector);
    expect(createElement).toHaveBeenCalledWith("canvas");
    await expect(decode(frame)).resolves.toBe("ab12cd34");
    expect(drawImage).toHaveBeenCalledWith(frame, 0, 0, size, size);
  });

  it("keeps the fallback decoder after a native failure", async () => {
    const { frame, createElement } = mockCanvas();
    const decode = await createFrameDecoder(FakeDetector);
    expect(createElement).not.toHaveBeenCalled();
    FakeDetector.detect.mockRejectedValueOnce(new Error("Native detection unavailable"));
    await expect(decode(frame)).resolves.toBe("ab12cd34");
    await expect(decode(frame)).resolves.toBe("ab12cd34");
    expect(createElement).toHaveBeenCalledTimes(1);
  });
});

describe("camera messages", () => {
  it.each([
    ["NotAllowedError", "ไม่ได้รับอนุญาตให้ใช้กล้อง"],
    ["NotFoundError", "ไม่พบกล้อง"],
    ["NotSupportedError", "เบราว์เซอร์นี้เปิดกล้องสแกนไม่ได้"],
    ["NotReadableError", "เปิดกล้องสแกนไม่ได้"],
  ])("offers manual entry for %s", (name, reason) => {
    expect(cameraErrorMessage(new DOMException("", name))).toBe(reason + " พิมพ์รหัสเองได้เลย");
  });
});

function mockCamera() {
  const tracks = [Object.assign(new EventTarget(), { stop: vi.fn() }), Object.assign(new EventTarget(), { stop: vi.fn() })];
  const stream = { getTracks: () => tracks };
  const getUserMedia = vi.fn(async () => stream);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("BarcodeDetector", FakeDetector);
  const video = { srcObject: null, play: vi.fn(async () => {}), readyState: 2, videoWidth: 640, videoHeight: 480 };
  return { tracks, stream, getUserMedia, video };
}

describe("camera lifecycle", () => {
  it("opens the rear camera, waits for a code, then stops all tracks", async () => {
    vi.useFakeTimers();
    const { video, tracks, getUserMedia } = mockCamera();
    const onResult = vi.fn();
    const onError = vi.fn();
    FakeDetector.detect.mockResolvedValueOnce([]).mockResolvedValueOnce([{ rawValue: "ab12cd34" }]);
    const stop = startCameraScan(video as unknown as HTMLVideoElement, onResult, onError);
    await vi.advanceTimersByTimeAsync(0);
    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: "environment" } });
    expect(onResult).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(150);
    expect(onResult).toHaveBeenCalledExactlyOnceWith("ab12cd34");
    expect(onError).not.toHaveBeenCalled();
    expect(video.srcObject).toBeNull();
    stop();
    for (const track of tracks) expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it("stops a stream granted after the sheet closes", async () => {
    const { video, tracks, stream, getUserMedia } = mockCamera();
    let grant!: (value: typeof stream) => void;
    const permission = new Promise<typeof stream>((resolve) => { grant = resolve; });
    getUserMedia.mockReturnValueOnce(permission);
    const stop = startCameraScan(video as unknown as HTMLVideoElement, vi.fn(), vi.fn());
    await Promise.resolve();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    stop();
    grant(stream);
    await permission;
    expect(video.play).not.toHaveBeenCalled();
    for (const track of tracks) expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it("ignores a detection result after closing a live preview", async () => {
    const { video, tracks } = mockCamera();
    type Detection = { rawValue: string }[];
    let detect!: (value: Detection) => void;
    const detection = new Promise<Detection>((resolve) => { detect = resolve; });
    FakeDetector.detect.mockReturnValueOnce(detection);
    const onResult = vi.fn();
    const stop = startCameraScan(video as unknown as HTMLVideoElement, onResult, vi.fn());
    await vi.waitFor(() => expect(FakeDetector.detect).toHaveBeenLastCalledWith(video));
    stop();
    detect([{ rawValue: "ab12cd34" }]);
    await detection;
    await Promise.resolve();
    expect(onResult).not.toHaveBeenCalled();
    expect(video.srcObject).toBeNull();
    for (const track of tracks) expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it("reports when the camera API is unavailable", async () => {
    const { video } = mockCamera();
    vi.stubGlobal("navigator", {});
    const onError = vi.fn();
    const stop = startCameraScan(video as unknown as HTMLVideoElement, vi.fn(), onError);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledExactlyOnceWith(
      "เบราว์เซอร์นี้เปิดกล้องสแกนไม่ได้ พิมพ์รหัสเองได้เลย",
    ));
    stop();
  });
});
