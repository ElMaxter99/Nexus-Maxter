import { decodeQR } from 'qr/decode.js';

const READ_EVERY = 150;
const SIDE = 640;

/** Shows the rear camera in the video and reads the QR codes in its centre until it is aborted. */
export async function readCamera(
  video: HTMLVideoElement,
  found: (text: string) => void,
  signal: AbortSignal,
) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    clearInterval(timer);
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  };
  if (signal.aborted) return stop();
  signal.addEventListener('abort', stop, { once: true });
  video.srcObject = stream;
  try {
    await video.play();
  } catch (error) {
    if (signal.aborted) return;
    stop();
    throw error;
  }
  const canvas = document.createElement('canvas');
  canvas.width = SIDE;
  canvas.height = SIDE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  timer = setInterval(() => {
    const text = context && readFrame(video, context);
    if (text) found(text);
  }, READ_EVERY);
}

function readFrame(video: HTMLVideoElement, context: CanvasRenderingContext2D) {
  const { videoWidth, videoHeight } = video;
  const side = Math.min(videoWidth, videoHeight);
  if (!side) return null;
  const [left, top] = [(videoWidth - side) / 2, (videoHeight - side) / 2];
  context.drawImage(video, left, top, side, side, 0, 0, SIDE, SIDE);
  try {
    return decodeQR(context.getImageData(0, 0, SIDE, SIDE));
  } catch {
    return null;
  }
}
