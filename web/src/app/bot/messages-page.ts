import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { BOT_API, backToBot, type Messages, phraseKinds, type TextName, textNames } from './bot';

type Row = { path: string[]; name: string; command?: boolean; text: string; enabled: boolean };

const groups: { name: string; texts: TextName[] }[] = [
  { name: 'Conexión', texts: ['welcome', 'connected', 'expired'] },
  { name: 'Moderación', texts: ['warning', 'muted', 'blocked'] },
  { name: 'Respuestas', texts: ['other'] },
];

@Component({
  imports: [Badge, Icon, LoadError, Page, RouterLink],
  template: `
    <nx-page heading="Mensajes" [back]="back">
      <div class="bot-page">
        @if (messages.value()) {
          @for (group of rows(); track group.name) {
            <section class="bot-group">
              <div class="sheet-head">
                <h2>{{ group.name }}</h2>
                @if (group.name === 'Respuestas') {
                  <a class="button wide-only" routerLink="../replies/new">
                    <nx-icon name="plus" [size]="18" />
                    Añadir respuesta
                  </a>
                }
              </div>
              <ul class="list">
                @for (row of group.rows; track row.name) {
                  <li>
                    <a class="row" [routerLink]="row.path">
                      <span class="lines">
                        <span class="label-main" [class.mono]="row.command">{{ row.name }}</span>
                        @if (row.text) {
                          <span class="label-sub one-line">{{ row.text }}</span>
                        }
                      </span>
                      @if (!row.enabled) {
                        <nx-badge kind="off" icon="minus">Sin respuesta</nx-badge>
                      }
                      <nx-icon class="chevron" name="chevron" [size]="18" />
                    </a>
                  </li>
                }
              </ul>
            </section>
          }
          <a class="button phone-only" routerLink="../replies/new">
            <nx-icon name="plus" [size]="18" />
            Añadir respuesta
          </a>
        } @else if (messages.failure()) {
          <nx-load-error (retry)="messages.load()" />
        } @else {
          @for (group of [1, 2, 3, 4]; track group) {
            <span class="skeleton block" aria-busy="true"></span>
          }
        }
      </div>
    </nx-page>
  `,
})
export class MessagesPage {
  private readonly api = inject(Api);
  protected readonly back = backToBot;
  protected readonly messages = createLoader(() => this.api.get<Messages>(`${BOT_API}/messages`));
  protected readonly rows = computed(() => {
    const { texts = [], replies = [], phrases = [] } = this.messages.value() ?? {};
    const own = replies.map(
      ({ command, text }): Row => ({
        path: ['../replies', command],
        name: `/${command}`,
        command: true,
        text,
        enabled: true,
      }),
    );
    const closing = {
      name: 'Muletillas en los avisos',
      rows: phrases.map(
        ({ kind, phrases }): Row => ({
          path: ['../phrases', kind],
          name: phraseKinds[kind],
          text: summaryOf(phrases ?? []),
          enabled: true,
        }),
      ),
    };
    const answers = groups.map((group) => ({
      name: group.name,
      rows: [
        ...(group.name === 'Respuestas' ? own : []),
        ...texts
          .filter(({ name }) => group.texts.includes(name))
          .map(
            ({ name, text, enabled }): Row => ({
              path: [name],
              name: textNames[name],
              text,
              enabled,
            }),
          ),
      ],
    }));
    return [closing, ...answers];
  });
}

function summaryOf([first, ...others]: string[]) {
  if (!first) return 'Sin muletilla';
  return others.length ? `«${first}» y ${others.length} más` : `«${first}»`;
}
