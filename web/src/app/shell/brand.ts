import { NgTemplateOutlet } from '@angular/common';
import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { version } from '../core/version';

@Component({
  selector: 'nx-brand',
  imports: [NgTemplateOutlet, RouterLink],
  template: `
    @if (linked()) {
      <a class="brand-link" routerLink="/nexus">
        <ng-container [ngTemplateOutlet]="brand" />
      </a>
    } @else {
      <ng-container [ngTemplateOutlet]="brand" />
    }
    <ng-template #brand>
      <img class="logo" src="/favicon.svg" alt="" />
      <span class="brand-lines">
        <span class="brand-name">Nexus</span>&ngsp;
        <span class="version">{{ version }}</span>
      </span>
    </ng-template>
  `,
})
export class Brand {
  readonly linked = input(false);
  protected readonly version = version;
}
