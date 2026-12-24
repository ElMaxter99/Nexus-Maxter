import { Component, computed, input } from '@angular/core';

@Component({
  selector: 'nx-highlight',
  template: `{{ parts().before }}@if (parts().match) {<mark>{{ parts().match }}</mark>}{{ parts().after }}`,
})
export class Highlight {
  readonly text = input.required<string>();
  readonly search = input('');
  protected readonly parts = computed(() => split(this.text(), this.search()));
}

/** Finds the search without minding accents or capitals, and cuts the text as it is written. */
export function split(text: string, search: string) {
  const letters = [...text];
  const folded = letters.map(fold);
  const wanted = fold(search);
  if (wanted) {
    const at = folded.join('').indexOf(wanted);
    if (at >= 0) {
      const start = lettersUpTo(folded, at);
      const end = lettersUpTo(folded, at + wanted.length);
      return {
        before: letters.slice(0, start).join(''),
        match: letters.slice(start, end).join(''),
        after: letters.slice(end).join(''),
      };
    }
  }
  return { before: text, match: '', after: '' };
}

function lettersUpTo(folded: string[], length: number) {
  let covered = 0;
  let count = 0;
  while (covered < length) covered += folded[count++]?.length ?? length;
  return count;
}

export const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
