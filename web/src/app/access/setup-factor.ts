import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { SessionStore } from '../core/session';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { Attempt } from './attempt';
import { SetupPage } from './setup-page';

@Component({
  imports: [Icon, Note, RouterLink, SetupPage],
  template: `
    <main class="setup">
      <nx-setup-page heading="Segundo factor" [step]="2">
        @if (attempt.notice(); as notice) {
          <nx-note [kind]="notice.kind">{{ notice.text }}</nx-note>
        }
        <a class="option" routerLink="/setup/app">
          <span class="tile large"><nx-icon name="shield" [size]="21" /></span>
          <span class="lines">
            <span class="label-main">App de autenticación</span>
            <span class="label-sub">Google Authenticator u otra</span>
          </span>
          <nx-icon class="chevron" name="chevron" [size]="18" />
        </a>
        <button class="option" type="button" [disabled]="attempt.busy()" (click)="useEmail()">
          <span class="tile large"><nx-icon name="mail" [size]="21" /></span>
          <span class="lines">
            <span class="label-main">Código por correo</span>
            <span class="label-sub">{{ email }}</span>
          </span>
          <nx-icon
            class="chevron"
            [name]="attempt.busy() ? 'spinner' : 'chevron'"
            [size]="18"
          />
        </button>
      </nx-setup-page>
    </main>
  `,
})
export class SetupFactor {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  protected readonly email = this.session.current()?.user.email;
  protected readonly attempt = new Attempt();

  protected useEmail() {
    return this.attempt.run(async () => {
      await this.api.post('/auth/setup/email');
      await this.session.enter();
    });
  }
}
