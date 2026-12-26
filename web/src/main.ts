import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { appConfig } from './app/app.config';
import { preventZoom } from './app/core/prevent-zoom';

preventZoom(document);
bootstrapApplication(App, appConfig).catch(console.error);
