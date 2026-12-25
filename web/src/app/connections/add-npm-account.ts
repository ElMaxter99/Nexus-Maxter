import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Attempt } from '../access/attempt';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Field } from '../ui/field';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { npmRejection } from './providers';

@Component({
  imports: [Field, Note, Page, SubmitButton],
  template: `
    <form (submit)="$event.preventDefault(); add()">
      <nx-page heading="Añadir cuenta" [back]="back" [form]="true" [task]="true">
        @if (attempt.notice(); as notice) {
          <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
        }
        <nx-field
          label="Organización o usuario"
          [(value)]="account"
          [error]="rejection()"
          [disabled]="attempt.busy()"
          [focused]="true"
        />
        <button nxSubmit foot [busy]="attempt.busy()" [disabled]="!account().trim()">Añadir</button>
      </nx-page>
    </form>
  `,
})
export class AddNpmAccount {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  protected readonly back = { path: '/connections/npm', label: 'npm' };
  protected readonly account = signal('');
  protected readonly rejection = signal<string | undefined>(undefined);
  protected readonly attempt = new Attempt();

  protected async add() {
    const account = this.account().trim().toLowerCase().replace('@', '');
    if (!account) return;
    this.rejection.set(undefined);
    let added = false;
    await this.attempt.run(async () => {
      try {
        const outcome = await this.confirmation.guard(() =>
          this.api.put('/connections/npm', { account }),
        );
        added = outcome !== cancelled;
      } catch (error) {
        const text = npmRejection(error);
        if (!text) throw error;
        this.rejection.set(text);
      }
    }, 'npm');
    if (!added) return;
    this.toasts.show(`${account} añadida`);
    await this.router.navigateByUrl(this.back.path);
  }
}
