import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { groupPage } from '../settings/groups';
import type { Repository } from '../setup/setup';
import type { BackLink } from '../shell/page';

const KEY = 'nexus.first-steps';
const ADDING = 'nexus.adding-component';
const REPOSITORY = 'nexus.chosen-repository';

/** Survives the round trip to GitHub or Vercel, so that connecting returns to the right screen. */
@Injectable({ providedIn: 'root' })
export class FirstSteps {
  private readonly router = inject(Router);

  begin() {
    sessionStorage.removeItem(ADDING);
    sessionStorage.setItem(KEY, 'true');
  }

  finish() {
    sessionStorage.removeItem(KEY);
    sessionStorage.removeItem(ADDING);
    sessionStorage.removeItem(REPOSITORY);
  }

  leaveComponent(repository?: Repository, returnTo = this.router.url) {
    sessionStorage.setItem(ADDING, returnTo);
    if (repository) sessionStorage.setItem(REPOSITORY, JSON.stringify(repository));
  }

  /** What was already chosen for the component, only the first time it is asked for. */
  takeRepository(): Repository | undefined {
    const kept = sessionStorage.getItem(REPOSITORY);
    sessionStorage.removeItem(REPOSITORY);
    return kept ? JSON.parse(kept) : undefined;
  }

  get home(): BackLink {
    const adding = sessionStorage.getItem(ADDING);
    if (adding) {
      const { queryParams } = this.router.parseUrl(adding);
      return { path: adding.split('?')[0] ?? '', query: queryParams, label: 'Añadir componente' };
    }
    return sessionStorage.getItem(KEY)
      ? { path: '/connections', label: 'Conexiones' }
      : groupPage('connections');
  }
}
