import { Component, computed, input } from '@angular/core';
import { encode } from 'uqr';

@Component({
  selector: 'nx-qr',
  template: `
    <svg
      role="img"
      [attr.aria-label]="label()"
      [attr.viewBox]="'0 0 ' + drawing().size + ' ' + drawing().size"
      shape-rendering="crispEdges"
    >
      <path fill="#2a2420" [attr.d]="drawing().path" />
    </svg>
  `,
})
export class Qr {
  readonly text = input.required<string>();
  readonly label = input('Código QR');
  protected readonly drawing = computed(() => {
    const { data, size } = encode(this.text(), { border: 0 });
    const path = data
      .flatMap((row, y) => row.map((filled, x) => (filled ? `M${x} ${y}h1v1h-1z` : '')))
      .join('');
    return { path, size };
  });
}
