import { Component, computed, inject, signal } from '@angular/core';
import { Api, ApiProblem } from '../core/api';
import { Connection } from '../core/connection';
import { SessionStore } from '../core/session';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Toggle } from '../ui/toggle';
import { type Rule, type RuleChange, scopeOf, titleOf } from './rule';
import { RuleDialog } from './rule-dialog';
import { ScheduleTabs } from './schedule-tabs';

@Component({
  imports: [NeedsConnection, Icon, LoadError, Page, RuleDialog, ScheduleTabs, Toggle],
  template: `
    <nx-page heading="Programados">
      @if (rules.value()?.length) {
        <button nxNeedsConnection action class="button primary wide-only" type="button" (click)="editing.set('new')">
          <nx-icon name="plus" [size]="18" />
          Añadir regla
        </button>
      }
      <nx-schedule-tabs />
      @if (rules.value(); as found) {
        @if (found.length === 0) {
          <div class="empty">
            <span class="emblem accent"><nx-icon name="shield" [size]="32" /></span>
            <h2>Sin reglas</h2>
            <button nxNeedsConnection class="button primary" type="button" (click)="editing.set('new')">
              <nx-icon name="plus" [size]="18" />
              Añadir regla
            </button>
          </div>
        } @else {
          <ul class="rules">
            @for (rule of found; track rule.id) {
              <li class="card rule">
                <nx-toggle
                  [disabled]="connection.limited()"
                  [label]="titleOf(rule)"
                  [checked]="rule.enabled"
                  (checkedChange)="enable(rule, $event)"
                />
                <div class="spread">
                  <span class="muted">{{ scopeOf(rule) }}</span>
                  <button nxNeedsConnection class="button ghost" type="button" (click)="editing.set(rule)">
                    <span
                      >Editar<span class="visually-hidden"> {{ titleOf(rule) }}</span></span
                    >
                  </button>
                </div>
              </li>
            }
          </ul>
          <button nxNeedsConnection class="button phone-only" type="button" (click)="editing.set('new')">
            <nx-icon name="plus" [size]="18" />
            Añadir regla
          </button>
        }
      } @else if (rules.failure()) {
        <nx-load-error (retry)="rules.load()" />
      } @else {
        <div class="rules" aria-busy="true">
          @for (card of [1, 2, 3]; track card) {
            <span class="skeleton rule-block"></span>
          }
        </div>
      }
    </nx-page>
    @if (editing(); as subject) {
      <nx-rule-dialog
        [rule]="subject === 'new' ? undefined : subject"
        (closed)="editing.set(undefined)"
        (changed)="refresh($event)"
      />
    }
  `,
})
export class Rules {
  private readonly api = inject(Api);
  protected readonly connection = inject(Connection);
  private readonly session = inject(SessionStore);
  private readonly toasts = inject(Toasts);
  protected readonly titleOf = titleOf;
  protected readonly scopeOf = scopeOf;
  protected readonly editing = signal<Rule | 'new' | undefined>(undefined);
  protected readonly rules = createLoader(() => this.api.get<Rule[]>('/rules'));
  private readonly current = computed(() => this.rules.value() ?? []);

  protected async enable(rule: Rule, enabled: boolean) {
    this.replace(rule, enabled);
    try {
      await this.api.put(`/rules/${rule.id}`, {
        kind: rule.kind,
        enabled,
        ...(rule.closesAt && { closesAt: rule.closesAt, opensAt: rule.opensAt }),
        componentIds: rule.components?.map(({ id }) => id) ?? null,
      });
    } catch (error) {
      this.replace(rule, !enabled);
      if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
      else this.toasts.show(problemText(error), 'bad');
    }
  }

  protected async refresh(change: RuleChange) {
    this.editing.set(undefined);
    await this.rules.load();
    this.toasts.show(
      { added: 'Regla añadida', saved: 'Regla guardada', removed: 'Regla quitada' }[change],
    );
  }

  private replace({ id }: Rule, enabled: boolean) {
    this.rules.set(this.current().map((rule) => (rule.id === id ? { ...rule, enabled } : rule)));
  }
}
