import { Component, computed, effect, inject, input, model, signal } from '@angular/core';
import { MINIMUM_LENGTH, Passwords } from '../core/password';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';

const LOOKUP_DELAY = 400;

type CheckState = 'todo' | 'run' | 'ok' | 'bad';
const checkIcons = { run: 'spinner', ok: 'check', bad: 'close' } as const;

@Component({
  selector: 'nx-password-fields',
  imports: [Field, Icon],
  template: `
    <div class="stack">
      <input
        class="visually-hidden"
        type="text"
        autocomplete="username"
        tabindex="-1"
        aria-hidden="true"
        readonly
        [value]="username()"
      />
      <nx-field
        label="Contraseña nueva"
        name="new-password"
        kind="password"
        autocomplete="new-password"
        [(value)]="password"
        [disabled]="disabled()"
      />
      <nx-field
        label="Repetir contraseña"
        name="repeated-password"
        kind="password"
        autocomplete="new-password"
        [(value)]="repeated"
        [error]="mismatch() ? 'No coinciden' : undefined"
        [disabled]="disabled()"
      />
      <ul class="checks">
        @for (check of checks(); track check.text) {
          <li>
            <span class="dot" [class]="check.state">
              @if (check.state !== 'todo') {
                <nx-icon [name]="checkIcons[check.state]" [size]="14" [weight]="2.25" />
              }
            </span>
            <span>
              {{ check.text }}
              <span class="visually-hidden">{{ describe(check.state) }}</span>
            </span>
          </li>
        }
      </ul>
    </div>
  `,
})
export class PasswordFields {
  private readonly passwords = inject(Passwords);
  protected readonly checkIcons = checkIcons;

  readonly username = input('');
  readonly disabled = input(false);
  readonly password = model('');
  protected readonly repeated = signal('');
  private readonly known = signal<{ password: string; known: boolean } | null>(null);

  private readonly longEnough = computed(() => [...this.password()].length >= MINIMUM_LENGTH);
  private readonly unknown = computed<CheckState>(() => {
    if (!this.longEnough()) return 'todo';
    const known = this.known();
    if (known?.password !== this.password()) return 'run';
    return known.known ? 'bad' : 'ok';
  });

  protected readonly mismatch = computed(
    () => this.repeated() !== '' && !this.password().startsWith(this.repeated()),
  );
  protected readonly checks = computed(() => [
    { text: '12 caracteres o más', state: this.longEnough() ? ('ok' as const) : ('todo' as const) },
    { text: 'No es una contraseña conocida', state: this.unknown() },
  ]);

  readonly ready = computed(() => this.unknown() === 'ok' && this.repeated() === this.password());

  constructor() {
    effect((onCleanup) => {
      const password = this.password();
      if (!this.longEnough()) return;
      const timer = setTimeout(async () => {
        const known = await this.passwords.isKnown(password);
        if (password === this.password()) this.known.set({ password, known });
      }, LOOKUP_DELAY);
      onCleanup(() => clearTimeout(timer));
    });
  }

  protected describe(state: CheckState) {
    return { todo: 'Falta', run: 'Comprobando', ok: 'Cumplido', bad: 'No se cumple' }[state];
  }
}
