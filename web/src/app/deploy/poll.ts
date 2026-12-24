import { DestroyRef, inject } from '@angular/core';

/** Repeats a read while the page is visible, waiting for each answer before the next one. */
export function poll(read: () => Promise<unknown>, nextDelay: () => number | null) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const schedule = () => {
    clearTimeout(timer);
    const delay = nextDelay();
    if (stopped || delay === null || document.hidden) return;
    timer = setTimeout(async () => {
      await read();
      schedule();
    }, delay);
  };
  document.addEventListener('visibilitychange', schedule);
  inject(DestroyRef).onDestroy(() => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', schedule);
  });
  return schedule;
}
