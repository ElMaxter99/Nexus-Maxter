const DOUBLE_TAP_TIME = 350;
const TAP_DISTANCE = 40;

type Point = { x: number; y: number };
type Tap = Point & { time: number };

const pointOf = ({ clientX, clientY }: Touch) => ({ x: clientX, y: clientY });
const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < TAP_DISTANCE;

// iPhones ignore the viewport limits and can still zoom with touch-action.
export function preventZoom(document: Document) {
  let start: Point | undefined;
  let lastTap: Tap | undefined;

  document.addEventListener(
    'touchstart',
    ({ touches }) => {
      const [touch, another] = touches;
      start = touch && !another ? pointOf(touch) : undefined;
    },
    { passive: true },
  );

  document.addEventListener(
    'touchend',
    (event) => {
      const [touch] = event.changedTouches;
      if (!touch) return;
      const tap = { ...pointOf(touch), time: event.timeStamp };
      const previous = lastTap;
      lastTap = start && near(start, tap) ? tap : undefined;
      if (!lastTap || !previous || !event.cancelable) return;
      if (tap.time - previous.time > DOUBLE_TAP_TIME || !near(previous, tap)) return;

      const target = event.target as Element;
      if (target.closest('input, select, textarea, label')) return;
      event.preventDefault();
      const control = target.closest('a, button, summary') ?? target;
      if (control instanceof HTMLElement) control.click();
    },
    { passive: false },
  );

  if (matchMedia('(pointer: coarse)').matches) {
    document.addEventListener('gesturestart', (event) => event.preventDefault(), {
      passive: false,
    });
  }
}
