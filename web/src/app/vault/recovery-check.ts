import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { CodeForm } from './code-form';
import { Vault } from './vault';

@Component({
  imports: [CodeForm, Page],
  template: `
    <nx-page heading="Comprobar el código" [back]="back">
      <div class="column vault">
        <nx-code-form action="Comprobar" [accept]="check" />
      </div>
    </nx-page>
  `,
})
export class RecoveryCheck {
  private readonly vault = inject(Vault);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  protected readonly back = { path: '/account/recovery', label: 'Código de recuperación' };

  protected readonly check = async (code: string) => {
    await this.vault.check(code);
    await this.router.navigateByUrl(this.back.path, { replaceUrl: true });
    this.toasts.show('Código comprobado', 'ok');
  };
}
