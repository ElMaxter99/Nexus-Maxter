import { Component, computed, inject, signal } from '@angular/core';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { Segments } from '../ui/segments';
import { SubmitButton } from '../ui/submit-button';

type Encryption = 'starttls' | 'tls';
type MailSettings =
  | { provider: 'resend'; sender: string }
  | {
      provider: 'smtp';
      sender: string;
      host: string;
      port: number;
      encryption: Encryption;
      username: string;
    };

const HIDDEN_SECRET = '•••••••••••';

@Component({
  imports: [Field, Icon, LoadError, Note, Page, Segments, SubmitButton],
  template: `
    <form (submit)="$event.preventDefault(); save()">
      <nx-page
        heading="Correo"
        [back]="{ path: '/integrations', label: 'Integraciones' }"
        [form]="true"
      >
        @if (stored.value() !== undefined) {
          @if (problem()) {
            <nx-note kind="bad">{{ problemText() }}</nx-note>
          } @else if (stored.value() === null) {
            <nx-note kind="wait" icon="warning">Sin correo no hay códigos ni avisos</nx-note>
          }
          <nx-segments
            label="Proveedor"
            [options]="providers"
            [(value)]="provider"
            [disabled]="!!busy()"
          />
          @if (provider() === 'resend') {
            <nx-field
              label="Token de Resend"
              kind="password"
              [placeholder]="secretStored() ? hiddenSecret : undefined"
              [(value)]="token"
              [disabled]="!!busy()"
            />
          } @else {
            <nx-field label="Servidor" [mono]="true" [(value)]="host" [disabled]="!!busy()" />
            <div class="pair">
              <nx-field
                label="Puerto"
                [mono]="true"
                [numeric]="true"
                [(value)]="port"
                [disabled]="!!busy()"
              />
              <div class="select-field">
                <label class="label" for="encryption">Cifrado</label>
                <select
                  id="encryption"
                  class="input"
                  [value]="encryption()"
                  [disabled]="!!busy()"
                  (change)="encryption.set($any($event.target).value)"
                >
                  <option value="starttls" [selected]="encryption() === 'starttls'">STARTTLS</option>
                  <option value="tls" [selected]="encryption() === 'tls'">TLS</option>
                </select>
              </div>
            </div>
            <nx-field label="Usuario" [(value)]="username" [disabled]="!!busy()" />
            <nx-field
              label="Contraseña"
              kind="password"
              [placeholder]="secretStored() ? hiddenSecret : undefined"
              [(value)]="password"
              [disabled]="!!busy()"
            />
          }
          <nx-field
            label="Remitente"
            kind="email"
            [(value)]="sender"
            [error]="senderError()"
            [disabled]="!!busy()"
          />
        } @else if (stored.failure()) {
          <nx-load-error (retry)="stored.load()" />
        } @else {
          <span class="skeleton control"></span>
          <span class="skeleton control"></span>
          <span class="skeleton control"></span>
        }
        @if (stored.value() !== undefined) {
          <ng-container foot>
            @if (busy() === 'test') {
              <button class="button wide" type="button" disabled aria-busy="true">
                <nx-icon name="spinner" [size]="18" />
                Enviando prueba
              </button>
            } @else {
              <button
                class="button"
                type="button"
                [disabled]="!complete() || !!busy()"
                (click)="test()"
              >
                Enviar prueba
              </button>
              <button
                nxSubmit
                busyLabel="Guardando"
                [busy]="busy() === 'save'"
                [disabled]="!complete()"
              >
                Guardar
              </button>
            }
          </ng-container>
        }
      </nx-page>
    </form>
  `,
})
export class Mail {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  protected readonly hiddenSecret = HIDDEN_SECRET;
  protected readonly providers = [
    { value: 'resend', label: 'Resend' },
    { value: 'smtp', label: 'SMTP' },
  ] as const;

  protected readonly provider = signal<'resend' | 'smtp'>('resend');
  protected readonly token = signal('');
  protected readonly host = signal('');
  protected readonly port = signal('587');
  protected readonly encryption = signal<Encryption>('starttls');
  protected readonly username = signal('');
  protected readonly password = signal('');
  protected readonly sender = signal('');

  protected readonly busy = signal<'test' | 'save' | false>(false);
  protected readonly problem = signal<unknown>(undefined);

  protected readonly stored = createLoader(async () => {
    const settings = await this.api.get<MailSettings | null>('/admin/mail');
    if (settings) this.fill(settings);
    return settings;
  });

  protected readonly secretStored = computed(() => {
    const stored = this.stored.value();
    if (stored?.provider === 'resend') return this.provider() === 'resend';
    return (
      stored?.provider === 'smtp' &&
      this.provider() === 'smtp' &&
      stored.host === this.host().trim() &&
      stored.username === this.username().trim()
    );
  });

  protected readonly complete = computed(() => {
    const secret = this.provider() === 'resend' ? this.token() : this.password();
    const server =
      this.provider() === 'resend' ||
      (this.host().trim() && Number(this.port()) > 0 && this.username().trim());
    return !!server && this.sender().includes('@') && (secret !== '' || this.secretStored());
  });

  private readonly mailer = computed(() =>
    this.provider() === 'resend' ? 'Resend' : 'El servidor',
  );
  protected readonly problemText = computed(() => problemText(this.problem(), this.mailer()));
  protected readonly senderError = computed(() => {
    const problem = this.problem();
    const rejected = problem instanceof ApiProblem && problem.details.reason === 'sender';
    return rejected && this.provider() === 'resend' ? 'Dominio sin verificar en Resend' : undefined;
  });

  protected test() {
    return this.run('test', async () => {
      await this.api.post('/admin/mail/test', this.request());
      return 'Correo de prueba enviado';
    });
  }

  protected save() {
    if (!this.complete()) return undefined;
    return this.run('save', async () => {
      this.stored.set(await this.api.put<MailSettings>('/admin/mail', this.request()));
      this.token.set('');
      this.password.set('');
      return 'Correo guardado';
    });
  }

  private async run(kind: 'test' | 'save', action: () => Promise<string>) {
    if (this.busy()) return;
    this.busy.set(kind);
    this.problem.set(undefined);
    try {
      const outcome = await this.confirmation.guard(action);
      if (outcome !== cancelled) this.toasts.show(outcome);
    } catch (error) {
      this.problem.set(error);
    } finally {
      this.busy.set(false);
    }
  }

  private request() {
    const sender = this.sender().trim();
    if (this.provider() === 'resend') {
      return { provider: 'resend', sender, token: this.token().trim() || undefined };
    }
    return {
      provider: 'smtp',
      sender,
      host: this.host().trim(),
      port: Number(this.port()),
      encryption: this.encryption(),
      username: this.username().trim(),
      password: this.password() || undefined,
    };
  }

  private fill(settings: MailSettings) {
    this.provider.set(settings.provider);
    this.sender.set(settings.sender);
    if (settings.provider !== 'smtp') return;
    this.host.set(settings.host);
    this.port.set(String(settings.port));
    this.encryption.set(settings.encryption);
    this.username.set(settings.username);
  }
}
