import { DestroyRef, inject, signal } from '@angular/core';

export function matchesMedia(query: string) {
  const media = matchMedia(query);
  const matches = signal(media.matches);
  const update = () => matches.set(media.matches);
  media.addEventListener('change', update);
  inject(DestroyRef).onDestroy(() => media.removeEventListener('change', update));
  return matches.asReadonly();
}
