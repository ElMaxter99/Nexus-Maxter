import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

@Component({
  selector: 'nx-schedule-tabs',
  imports: [RouterLink, RouterLinkActive],
  template: `
    <nav class="segments tabs" aria-label="Vista">
      <a
        class="segment"
        routerLink="/schedules"
        routerLinkActive
        [routerLinkActiveOptions]="{ exact: true }"
        ariaCurrentWhenActive="page"
        >Próximos</a
      >
      <a class="segment" routerLink="/schedules/history" routerLinkActive ariaCurrentWhenActive="page"
        >Historial</a
      >
      <a class="segment" routerLink="/schedules/rules" routerLinkActive ariaCurrentWhenActive="page"
        >Reglas</a
      >
    </nav>
  `,
})
export class ScheduleTabs {}
