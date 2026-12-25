import { Component, inject } from '@angular/core';
import { Toasts } from '../core/toasts';
import { Avatar } from './avatar';
import { Icon } from './icon';

@Component({
  selector: 'nx-toast-view',
  imports: [Avatar, Icon],
  template: `
    <div class="toast-region" role="status">
      @if (toasts.current(); as toast) {
        <div class="toast">
          @if (toast.account; as account) {
            <nx-avatar [account]="account" [size]="36" />
          } @else {
            <nx-icon [name]="icons[toast.kind]" [size]="18" [weight]="2.25" />
          }
          <span>{{ toast.text }}</span>
          @if (toast.action; as action) {
            <button type="button" (click)="toasts.close(); action.run()">{{ action.label }}</button>
          } @else if (toast.detail) {
            <span class="detail">{{ toast.detail }}</span>
          } @else {
            <button type="button" (click)="toasts.close()">Cerrar</button>
          }
        </div>
      }
    </div>
  `,
})
export class ToastView {
  protected readonly icons = { ok: 'check', bad: 'warning', update: 'save' } as const;
  protected readonly toasts = inject(Toasts);
}
