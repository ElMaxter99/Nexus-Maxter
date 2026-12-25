import { Component, inject } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { distinctUntilChanged, filter, map, skip } from 'rxjs';
import { focusPage } from './core/focus';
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
        map(({ urlAfterRedirects }) => urlAfterRedirects.split('?')[0]),
        distinctUntilChanged(),
        skip(1),
      )
      .subscribe(() => focusPage());
  }
}
