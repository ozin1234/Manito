export function stopReportCamera(stream: Pick<MediaStream, "getTracks"> | null) {
  stream?.getTracks().forEach((track) => track.stop());
}
export async function cameraPhoto(video: Pick<HTMLVideoElement, "videoWidth" | "videoHeight">, createCanvas: () => HTMLCanvasElement = () => document.createElement("canvas")): Promise<File> {
  if (![video.videoWidth, video.videoHeight].every((value) => Number.isFinite(value) && value > 0)) throw new Error("카메라가 준비될 때까지 기다려 주세요.");
  const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
  const canvas = createCanvas();
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale)); canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("촬영한 사진을 준비하지 못했습니다.");
  context.drawImage(video as HTMLVideoElement, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", .85));
  if (!blob) throw new Error("촬영한 사진을 저장하지 못했습니다.");
  return new File([blob], "kroad-camera.jpg", { type: "image/jpeg" });
}
