import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Gate } from '../access/gate';

@Component({
  imports: [Gate, RouterLink],
  template: `
    <nx-gate icon="search" heading="Página no encontrada">
      <a class="button primary wide" routerLink="/">Ir al inicio</a>
    </nx-gate>
  `,
})
export class NotFound {}
