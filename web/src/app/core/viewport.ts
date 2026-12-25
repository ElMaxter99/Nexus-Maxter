import { DestroyRef, inject, signal } from '@angular/core';

/** Follows the width at which the styles change from phone to desktop. */
export function watchPhone() {
  const query = matchMedia('(max-width: 767.98px)');
  const isPhone = signal(query.matches);
  const update = () => isPhone.set(query.matches);
  query.addEventListener('change', update);
  inject(DestroyRef).onDestroy(() => query.removeEventListener('change', update));
  return isPhone.asReadonly();
}
