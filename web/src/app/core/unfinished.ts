import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Chrome } from '../shell/chrome';
import { Api } from './api';

const ACCESS_STEP =
  /^\/(accounts\/add|login\/code|code|recover|second-factor|new-password|change-password|setup|approve)\b/;

type Typed = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** What a reload would lose. */
@Injectable({ providedIn: 'root' })
export class Unfinished {
  private readonly api = inject(Api);
  private readonly chrome = inject(Chrome);
  private readonly router = inject(Router);
  private readonly typed = new Set<Typed>();

  constructor() {
    document.addEventListener('input', ({ target }) => this.typed.add(target as Typed), true);
  }

  /** A task left alone for long is over, unless something was typed in it. */
  any({ leftAlone = false } = {}) {
    if (this.api.writing() || this.isTyped()) return true;
    if (leftAlone) return false;
    return (
      this.chrome.focusedTask() ||
      ACCESS_STEP.test(this.router.url) ||
      document.querySelector('dialog[open]:not(.update-view)') !== null
    );
  }

  /** A switch is saved as soon as it is moved, so it is not something written. */
  isWritten() {
    return this.isTyped(({ type }) => type !== 'checkbox' && type !== 'radio');
  }

  private isTyped(counts: (field: Typed) => boolean = () => true) {
    for (const field of this.typed) if (!field.isConnected) this.typed.delete(field);
    return [...this.typed].some((field) => field.value !== '' && counts(field));
  }
}
