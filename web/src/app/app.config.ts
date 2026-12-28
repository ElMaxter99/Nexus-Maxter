import {
  type ApplicationConfig,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter, TitleStrategy, withComponentInputBinding } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { routes } from './app.routes';
import { AppAlerts } from './core/app-alerts';
import { Installation } from './core/installation';
import { ThemeStore } from './core/theme';
import { PageTitle } from './core/title';
import { Updates } from './core/updates';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withComponentInputBinding()),
    provideServiceWorker('ngsw-worker.js', { enabled: !isDevMode() }),
    provideAppInitializer(() => {
      inject(ThemeStore);
      inject(Installation);
      inject(Updates);
      inject(AppAlerts);
    }),
    { provide: TitleStrategy, useExisting: PageTitle },
  ],
};
