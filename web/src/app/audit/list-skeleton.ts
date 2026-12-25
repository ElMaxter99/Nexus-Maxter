import { Component } from '@angular/core';

@Component({
  selector: 'nx-list-skeleton',
  template: `
    <ul class="list" role="status" aria-label="Cargando">
      @for (row of [1, 2, 3, 4, 5, 6, 7]; track row) {
        <li class="row">
          <span class="skeleton tile"></span>
          <span class="lines stack tight">
            <span class="skeleton text"></span>
            <span class="skeleton text short"></span>
          </span>
          <span class="skeleton pill"></span>
        </li>
      }
    </ul>
  `,
})
export class ListSkeleton {}
