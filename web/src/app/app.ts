import { Component, inject } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { distinctUntilChanged, filter, map, skip } from 'rxjs';
import { focusPage } from './core/focus';
import { Updates } from './core/updates';
import { UpdateRequest } from './shell/update-request';
import { UpdateView } from './shell/update-view';
import { ToastView } from './ui/toast-view';

@Component({
  selector: 'nx-root',
  imports: [RouterOutlet, ToastView, UpdateRequest, UpdateView],
  template: `
    <router-outlet />
    <nx-toast-view />
    @if (updates.status() === 'asking') {
      <nx-update-request />
    } @else if (updates.status() !== 'idle') {
      <nx-update-view />
    }
  `,
})
export class App {
  protected readonly updates = inject(Updates);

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
