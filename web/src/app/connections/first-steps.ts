import { Injectable } from '@angular/core';

const KEY = 'nexus.first-steps';

/** Survives the round trip to GitHub or Vercel, so that connecting returns to the right screen. */
@Injectable({ providedIn: 'root' })
export class FirstSteps {
  begin() {
    sessionStorage.setItem(KEY, 'true');
  }

  finish() {
    sessionStorage.removeItem(KEY);
  }

  get home() {
    return sessionStorage.getItem(KEY)
      ? { path: '/connections', label: 'Conexiones' }
      : { path: '/settings', label: 'Ajustes' };
  }
}
