import { Component, input } from '@angular/core';
import { Icon } from '../ui/icon';
import type { MailPreview } from './sent-mail';

@Component({
  selector: 'nx-mail-content',
  imports: [Icon],
  template: `
    @let mail = preview();
    <article class="card mail-content" aria-label="Contenido del correo">
      <div class="mail-brand">
        <strong>Nexus</strong>
        @if (mail.label; as label) {
          <span class="environment" [class.pro]="label === 'pro'">
            {{ label === 'npm' ? label : label.toUpperCase() }}
          </span>
        }
      </div>
      <h3>{{ mail.title }}</h3>
      @if (mail.hidesCode) {
        <p class="hidden-code"><nx-icon name="lock" [size]="18" />Código oculto</p>
      }
      @if (mail.rows.length) {
        <dl class="data">
          @for (row of mail.rows; track row.label) {
            <div>
              <dt>{{ row.label }}</dt>
              <dd [class.mono]="row.monospace">{{ row.value }}</dd>
            </div>
          }
        </dl>
      }
      @if (mail.log.length) {
        <div class="log" role="log" aria-label="Registro" tabindex="0">
          @for (line of mail.log; track $index) {
            <div [class.failed]="line.failed">
              <span aria-hidden="true">{{ $index + 1 }}</span>
              <span>{{ line.text }}</span>
            </div>
          }
        </div>
      }
      @if (mail.button) {
        <span class="mail-button" aria-hidden="true">{{ mail.button }}</span>
      }
    </article>
  `,
})
export class MailContent {
  readonly preview = input.required<MailPreview>();
}
