import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { providers } from '../connections/providers';
import { Api, ApiProblem } from '../core/api';
import { Confirmation } from '../core/confirmation';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { CopyButton } from '../ui/copy-button';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';

const HIDDEN_SECRET = '•••••••••••';

type FieldName = 'appId' | 'slug' | 'clientId' | 'clientSecret' | 'privateKey' | 'webhookSecret';

type Form = {
  create: { label: string; url: string };
  addresses: { label: string; path: string }[];
  fields: { name: FieldName; label: string; secret?: true; numeric?: true; wrong?: string }[];
};

const NOT_THIS_APP = 'No es el de esta App';
const NOT_THIS_INTEGRATION = 'No es el de esta integración';

const forms: Record<'github' | 'vercel', Form> = {
  github: {
    create: { label: 'Crear App en GitHub', url: 'https://github.com/settings/apps/new' },
    addresses: [
      { label: 'Dirección de vuelta', path: '/connect/github' },
      { label: 'Dirección de avisos', path: '/api/github' },
    ],
    fields: [
      { name: 'appId', label: 'Identificador de la App', numeric: true, wrong: NOT_THIS_APP },
      { name: 'clientId', label: 'Client ID', wrong: NOT_THIS_APP },
      { name: 'clientSecret', label: 'Client secret', secret: true, wrong: NOT_THIS_APP },
      {
        name: 'privateKey',
        label: 'Clave privada',
        secret: true,
        wrong: 'No es la clave de esta App',
      },
      { name: 'webhookSecret', label: 'Secreto del webhook', secret: true },
    ],
  },
  vercel: {
    create: {
      label: 'Crear integración en Vercel',
      url: 'https://vercel.com/dashboard/integrations/console',
    },
    addresses: [{ label: 'Dirección de vuelta', path: '/connect/vercel' }],
    fields: [
      { name: 'slug', label: 'Nombre en la URL' },
      { name: 'clientId', label: 'Client ID', wrong: NOT_THIS_INTEGRATION },
      { name: 'clientSecret', label: 'Client secret', secret: true, wrong: NOT_THIS_INTEGRATION },
    ],
  },
};

@Component({
  imports: [CopyButton, Field, Icon, LoadError, Note, Page, SubmitButton],
  template: `
    <form (submit)="$event.preventDefault(); save()">
      <nx-page [heading]="info().name" [back]="back" [form]="stored.value() === null ? 'open' : true" [task]="true">
        @if (stored.value() !== undefined) {
          @if (verified()) {
            <nx-note kind="ok">{{ info().name }} responde</nx-note>
          } @else if (problem() && !wrongField()) {
            <nx-note kind="bad">{{ problemText() }}</nx-note>
          }
          @if (stored.value() === null) {
            <a class="button" [href]="form().create.url" target="_blank" rel="noopener">
              <nx-icon name="external" [size]="18" />
              {{ form().create.label }}
            </a>
            <div class="card">
              @for (address of form().addresses; track address.path) {
                <div class="secret">
                  <dl class="facts lines">
                    <div>
                      <dt>{{ address.label }}</dt>
                      <dd>{{ origin + address.path }}</dd>
                    </div>
                  </dl>
                  <nx-copy-button
                    [label]="'Copiar ' + address.label.toLowerCase()"
                    [text]="origin + address.path"
                    [compact]="true"
                  />
                </div>
              }
            </div>
          }
          <h2>Credenciales</h2>
          @for (field of form().fields; track field.name) {
            <nx-field
              [label]="field.label"
              [kind]="field.secret ? 'password' : 'text'"
              [mono]="!field.secret"
              [numeric]="!!field.numeric"
              [placeholder]="field.secret && secretsStored() ? hiddenSecret : undefined"
              [value]="values()[field.name] ?? ''"
              (valueChange)="write(field.name, $event)"
              [error]="wrongField() === field.name ? field.wrong : undefined"
              [disabled]="!!busy()"
            />
          }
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
                Comprobando
              </button>
            } @else {
              <button
                class="button"
                type="button"
                [disabled]="!complete() || !!busy()"
                (click)="test()"
              >
                Comprobar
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
export class Integration {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  readonly provider = input.required<'github' | 'vercel'>();
  protected readonly back = { path: '/integrations', label: 'Integraciones' };
  protected readonly origin = location.origin;
  protected readonly hiddenSecret = HIDDEN_SECRET;
  protected readonly info = computed(() => providers[this.provider()]);
  protected readonly form = computed(() => forms[this.provider()]);
  protected readonly values = signal<Partial<Record<FieldName, string>>>({});
  protected readonly busy = signal<'test' | 'save' | false>(false);
  protected readonly problem = signal<unknown>(undefined);
  protected readonly verified = signal(false);

  protected readonly stored = createLoader(async () => {
    const stored = await this.api.get<Partial<Record<FieldName, string>> | null>(this.path());
    if (stored) this.values.set(stored);
    return stored;
  });

  protected readonly secretsStored = computed(() => {
    const stored = this.stored.value();
    const { appId, clientId } = this.values();
    return !!stored && stored.appId === appId?.trim() && stored.clientId === clientId?.trim();
  });
  protected readonly complete = computed(() =>
    this.form().fields.every(
      ({ name, secret }) => this.values()[name]?.trim() || (secret && this.secretsStored()),
    ),
  );
  protected readonly wrongField = computed(() => {
    const problem = this.problem();
    const reason = problem instanceof ApiProblem ? problem.details.reason : undefined;
    return this.form().fields.find(({ name, wrong }) => wrong && name === reason)?.name;
  });
  protected readonly problemText = computed(() => problemText(this.problem(), this.info().name));

  protected write(name: FieldName, value: string) {
    this.values.update((values) => ({ ...values, [name]: value }));
    this.verified.set(false);
  }

  protected test() {
    return this.run('test', async () => {
      await this.api.post(`${this.path()}/test`, this.request());
      this.verified.set(true);
    });
  }

  protected save() {
    if (!this.complete()) return undefined;
    return this.run('save', async () => {
      await this.api.put(this.path(), this.request());
      this.toasts.show(`${this.info().name} guardado`);
      await this.router.navigateByUrl('/integrations');
    });
  }

  private async run(kind: 'test' | 'save', action: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(kind);
    this.problem.set(undefined);
    this.verified.set(false);
    try {
      await this.confirmation.guard(action);
    } catch (error) {
      this.problem.set(error);
    } finally {
      this.busy.set(false);
    }
  }

  private path() {
    return `/admin/integrations/${this.provider()}`;
  }

  private request() {
    return Object.fromEntries(
      Object.entries(this.values()).flatMap(([name, value]) =>
        value.trim() ? [[name, value.trim()]] : [],
      ),
    );
  }
}
