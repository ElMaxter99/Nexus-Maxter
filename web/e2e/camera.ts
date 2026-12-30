import type { Page } from '@playwright/test';
import encodeQR from 'qr';

export type Drawing = { size: number; path: string };

export function drawQr(text: string): Drawing {
  const rows = encodeQR(text, 'raw', { border: 4 });
  const path = rows
    .flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : [])))
    .join('');
  return { size: rows.length, path };
}

/** Replaces the camera with one that looks at the drawing given to `lookAt`. */
export async function installCamera(phone: Page) {
  await phone.addInitScript(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    let seen: { size: number; path: string } | undefined;
    const draw = () => {
      context.fillStyle = '#d8d2cc';
      context.fillRect(0, 0, canvas.width, canvas.height);
      if (!seen) return;
      context.save();
      context.translate(640, 360);
      context.rotate(0.12);
      context.scale(400 / seen.size, 400 / seen.size);
      context.translate(-seen.size / 2, -seen.size / 2);
      context.fillStyle = '#2a2420';
      context.fill(new Path2D(seen.path));
      context.restore();
    };
    draw();
    setInterval(draw, 50);
    Object.assign(window, {
      lookAt: (drawing: typeof seen) => {
        seen = drawing;
      },
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: async () => canvas.captureStream(20) },
    });
  });
}

export const lookAt = (phone: Page, seen: Drawing) =>
  phone.evaluate((value) => {
    (window as unknown as { lookAt: (drawing: unknown) => void }).lookAt(value);
  }, seen);
