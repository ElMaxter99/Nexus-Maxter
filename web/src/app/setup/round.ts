import { Injectable, signal } from '@angular/core';
import type { Target } from '../ui/target-icon';
import type { Repository } from './setup';

export type Outcome =
  | { state: 'added'; name: string; pullRequest?: string }
  | { state: 'failed'; name: string; problem: string; repository?: Repository };
export type Outcomes = Partial<Record<Target, Outcome>>;

const KEY = 'nexus.component-round';

/** How each component of the round ended. It survives leaving to connect an account. */
@Injectable({ providedIn: 'root' })
export class Round {
  private readonly kept = signal<Outcomes>(JSON.parse(sessionStorage.getItem(KEY) ?? '{}'));
  readonly outcomes = this.kept.asReadonly();

  isAdded(target: Target) {
    return this.kept()[target]?.state === 'added';
  }

  settle(target: Target, outcome: Outcome) {
    this.keep({ ...this.kept(), [target]: outcome });
  }

  forgetFailures() {
    const added = Object.entries(this.kept()).filter(([, { state }]) => state === 'added');
    this.keep(Object.fromEntries(added));
  }

  clear() {
    this.keep({});
  }

  private keep(outcomes: Outcomes) {
    this.kept.set(outcomes);
    sessionStorage.setItem(KEY, JSON.stringify(outcomes));
  }
}
