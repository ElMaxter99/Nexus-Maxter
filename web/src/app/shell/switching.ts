import { Component } from '@angular/core';

/** Stands between two accounts, so that no page of one is ever filled with data of the other. */
@Component({
  template: `
    <div class="page" aria-busy="true">
      <div class="page-body">
        <span class="skeleton heading"></span>
        <span class="skeleton block"></span>
      </div>
    </div>
  `,
})
export class Switching {}
