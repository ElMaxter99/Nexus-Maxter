const MAX_BYTES = 5_000_000;
const SIDE = 640;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Telegram only takes square JPG photos, so the middle of the image is kept. */
export async function readPhoto(file: Blob, background = '#fff'): Promise<string | undefined> {
  if (!TYPES.includes(file.type) || file.size > MAX_BYTES) return undefined;
  try {
    const image = await createImageBitmap(file);
    const side = Math.min(image.width, image.height);
    const canvas = document.createElement('canvas');
    canvas.width = SIDE;
    canvas.height = SIDE;
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.fillStyle = background;
    context.fillRect(0, 0, SIDE, SIDE);
    const [left, top] = [(image.width - side) / 2, (image.height - side) / 2];
    context.drawImage(image, left, top, side, side, 0, 0, SIDE, SIDE);
    image.close();
    return canvas.toDataURL('image/jpeg', 0.9);
  } catch {
    return undefined;
  }
}

export async function readSoldier() {
  const icon = await fetch('/icons/icon-512.png').catch(() => undefined);
  return icon?.ok ? readPhoto(await icon.blob(), '#7b3f61') : undefined;
}
