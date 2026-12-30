import { Component, computed, input, output, signal } from '@angular/core';
import { displayName, relativeTime } from '../core/text';
import { Icon } from '../ui/icon';
import type { Branch } from './merge';

const plain = (text: string) => text.trim().toLowerCase();

@Component({
  selector: 'nx-branch-list',
  imports: [Icon],
  template: `
    @if (branches(); as all) {
      @if (all.length) {
        <div class="branch-search">
          <label class="label" for="branch-search">Rama</label>
          <span class="search wide">
            <nx-icon name="search" [size]="18" />
            <input
              #box
              id="branch-search"
              class="input"
              type="search"
              placeholder="Buscar"
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              [value]="search()"
              (input)="search.set(box.value)"
            />
          </span>
        </div>
        @if (shown().length) {
          <ul class="list">
            @for (branch of shown(); track branch.name) {
              <li>
                <button class="row" type="button" (click)="chosen.emit(branch.name)">
                  <span class="lines">
                    <span class="label-main mono">{{ branch.name }}</span>
                    <span class="label-sub branch-detail">
                      <span>{{ branch.title }}</span>
                      @if (branch.createdAt; as date) {
                        <span>{{ when(date) }}</span>
                      }
                    </span>
                  </span>
                  <nx-icon class="chevron" name="chevron" [size]="18" />
                </button>
              </li>
            }
          </ul>
        } @else {
          <div class="empty" role="status">
            <span class="emblem accent"><nx-icon name="search" [size]="32" /></span>
            <h2>Sin resultados</h2>
          </div>
        }
      } @else {
        <div class="empty">
          <span class="emblem accent"><nx-icon name="git" [size]="32" /></span>
          <h2>No hay más ramas</h2>
        </div>
      }
    } @else {
      <div class="branch-search" aria-hidden="true">
        <span class="label">Rama</span>
        <span class="skeleton"></span>
      </div>
      <div class="list" role="status" aria-label="Cargando las ramas">
        @for (row of [1, 2, 3, 4, 5]; track row) {
          <div class="row">
            <span class="lines stack tight">
              <span class="skeleton text"></span>
              <span class="skeleton text short"></span>
            </span>
          </div>
        }
      </div>
    }
  `,
})
export class BranchList {
  readonly branches = input<Branch[]>();
  readonly chosen = output<string>();
  protected readonly search = signal('');
  protected readonly shown = computed(() =>
    (this.branches() ?? []).filter(({ name }) => plain(name).includes(plain(this.search()))),
  );
  protected readonly when = (date: string) => displayName(relativeTime(date));
}
