import { Component, computed, input, model } from '@angular/core';
import { encode } from 'uqr';
import { CopyButton } from '../ui/copy-button';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';

export type AppSecret = { secret: string; uri: string };

@Component({
  selector: 'nx-authenticator',
  imports: [CopyButton, Field, Icon],
  template: `
    <div class="stack">
      @if (secret(); as current) {
        <a class="button wide phone-only" [href]="current.uri">
          <nx-icon name="external" [size]="18" />
          Abrir en la app
        </a>
        <div class="qr">
          <svg
            role="img"
            aria-label="Código QR"
            [attr.viewBox]="'0 0 ' + qr().size + ' ' + qr().size"
            shape-rendering="crispEdges"
          >
            <path fill="#2a2420" [attr.d]="qr().path" />
          </svg>
        </div>
        <div class="card">
          <div class="secret">
            <dl class="facts lines">
              <div>
                <dt>Clave</dt>
                <dd>{{ grouped() }}</dd>
              </div>
            </dl>
            <nx-copy-button label="Copiar clave" [text]="current.secret" [compact]="true" />
          </div>
        </div>
      } @else {
        <span class="skeleton qr-placeholder"></span>
        <span class="skeleton identity"></span>
      }
      <nx-field label="Código" kind="code" [(value)]="code" [error]="error()" [disabled]="busy()" />
    </div>
  `,
})
export class Authenticator {
  readonly secret = input<AppSecret>();
  readonly error = input<string>();
  readonly busy = input(false);
  readonly code = model('');
  protected readonly grouped = computed(() =>
    this.secret()
      ?.secret.match(/.{1,4}/g)
      ?.join(' '),
  );
  protected readonly qr = computed(() => {
    const { data, size } = encode(this.secret()?.uri ?? '', { border: 0 });
    const path = data
      .flatMap((row, y) => row.map((filled, x) => (filled ? `M${x} ${y}h1v1h-1z` : '')))
      .join('');
    return { path, size };
  });
}
