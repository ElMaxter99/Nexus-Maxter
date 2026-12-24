import { Component, inject } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, skip } from 'rxjs';
import { ToastView } from './ui/toast-view';

@Component({
  selector: 'nx-root',
  imports: [RouterOutlet, ToastView],
  template: `
    <router-outlet />
    <nx-toast-view />
  `,
})
export class App {
  constructor() {
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof NavigationEnd),
        skip(1),
      )
      .subscribe(() => requestAnimationFrame(focusPage));
  }
}

function focusPage() {
  const target = document.querySelector<HTMLElement>('[autofocus], h1');
  target?.focus({ preventScroll: true });
}
