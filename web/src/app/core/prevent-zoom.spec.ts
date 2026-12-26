import { beforeEach, describe, expect, it, vi } from 'vitest';
import { preventZoom } from './prevent-zoom';

function touch(target: Element, type: string, time: number, x: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const point = { clientX: x, clientY: 100 };
  Object.defineProperties(event, {
    timeStamp: { value: time },
    touches: { value: type === 'touchstart' ? [point] : [] },
    changedTouches: { value: [point] },
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

function tap(target: Element, time: number, from = 100, to = from) {
  touch(target, 'touchstart', time - 50, from);
  return touch(target, 'touchend', time, to);
}

describe('preventZoom', () => {
  let page: Document;
  let button: HTMLButtonElement;
  const click = vi.fn();
  const gesture = () => {
    const event = new Event('gesturestart', { cancelable: true });
    page.dispatchEvent(event);
    return event.defaultPrevented;
  };

  beforeEach(() => {
    click.mockReset();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    page = document.implementation.createHTMLDocument();
    page.body.innerHTML = '<p>Cuenta</p><button><span>Añadir</span></button><input>';
    button = page.querySelector('button') as HTMLButtonElement;
    button.addEventListener('click', click);
    preventZoom(page);
  });

  it('stops the second tap and keeps its click', () => {
    const label = button.querySelector('span') as Element;
    expect(tap(label, 1000)).toBe(false);
    expect(click).not.toHaveBeenCalled();
    expect(tap(label, 1200)).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('stops a double tap outside the controls', () => {
    const text = page.querySelector('p') as Element;
    tap(text, 1000);
    expect(tap(text, 1200)).toBe(true);
  });

  it('leaves slow taps, distant taps, swipes and fields alone', () => {
    tap(button, 1000);
    expect(tap(button, 1500)).toBe(false);
    expect(tap(button, 1600, 300)).toBe(false);
    expect(tap(button, 1700, 300, 100)).toBe(false);
    const field = page.querySelector('input') as Element;
    tap(field, 3000);
    expect(tap(field, 3200)).toBe(false);
    expect(click).not.toHaveBeenCalled();
  });

  it('stops the pinch only on touch screens', () => {
    expect(gesture()).toBe(true);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    page = document.implementation.createHTMLDocument();
    preventZoom(page);
    expect(gesture()).toBe(false);
  });
});
