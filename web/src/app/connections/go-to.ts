import { DOCUMENT, InjectionToken, inject } from '@angular/core';

export const goTo = new InjectionToken('goTo', {
  factory: () => {
    const { location } = inject(DOCUMENT);
    return (url: string) => location.assign(url);
  },
});
