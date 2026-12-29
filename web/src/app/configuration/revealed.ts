import { DOCUMENT } from '@angular/common';
import { computed, DestroyRef, inject, signal } from '@angular/core';
import type { EnvironmentName } from '../projects/project-details';
import type { Configuration } from './configuration';

const SHOWN_FOR = 30;

export type OpenSecrets = Partial<Record<EnvironmentName, ReadonlyMap<string, string>>>;

/** The secrets on screen, which cover themselves again. */
export class Revealed {
  private readonly secrets = signal<OpenSecrets>({});
  private readonly seconds = signal(0);
  private timer: ReturnType<typeof setInterval> | undefined;
  readonly left = this.seconds.asReadonly();
  readonly any = computed(() => this.left() > 0);

  constructor() {
    const document = inject(DOCUMENT);
    const conceal = () => {
      if (document.visibilityState === 'hidden') this.conceal();
    };
    document.addEventListener('visibilitychange', conceal);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', conceal);
      this.conceal();
    });
  }

  show(secrets: OpenSecrets) {
    this.conceal();
    this.secrets.set(secrets);
    this.seconds.set(SHOWN_FOR);
    const until = Date.now() + SHOWN_FOR * 1_000;
    this.timer = setInterval(() => {
      const left = Math.ceil((until - Date.now()) / 1_000);
      if (left > 0) this.seconds.set(left);
      else this.conceal();
    }, 250);
  }

  conceal() {
    clearInterval(this.timer);
    this.secrets.set({});
    this.seconds.set(0);
  }

  /** The same configuration, with the values of what is open. */
  applyTo(configuration: Configuration, environment: EnvironmentName): Configuration {
    const open = this.secrets()[environment];
    if (!open?.size) return configuration;
    const variables = configuration.variables.map((variable) => {
      const value = variable.kind === 'secret' ? open.get(variable.name) : undefined;
      return value === undefined ? variable : { ...variable, value };
    });
    return { ...configuration, variables };
  }
}
