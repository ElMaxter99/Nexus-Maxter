import { Component, input } from '@angular/core';

export type Mood = 'asleep' | 'working' | 'failed' | 'succeeded';

@Component({
  selector: 'nx-soldier',
  host: { class: 'soldier', '[attr.data-mood]': 'mood()', 'aria-hidden': 'true' },
  template: `
    <svg viewBox="96 30 320 480">
      <g class="soldier-head">
        <g class="soldier-hair">
          <rect x="132" y="226" width="36" height="120" rx="16" />
          <rect x="344" y="226" width="36" height="120" rx="16" />
        </g>
        <path class="soldier-skin" d="M160 240Q160 190 210 190H302Q352 190 352 240V396Q352 470 278 470H234Q160 470 160 396Z" />
        <g class="soldier-eyes">
          <g class="soldier-white">
            <circle cx="212" cy="292" r="24" />
            <circle cx="300" cy="292" r="24" />
          </g>
          <g class="soldier-ink soldier-pupils">
            <circle cx="212" cy="292" r="15" />
            <circle cx="300" cy="292" r="15" />
          </g>
        </g>
        @switch (mood()) {
          @case ('asleep') {
            <path class="soldier-skin" d="M184 264H240V287.2Q212 298 184 297.3ZM272 264H328V297.3Q300 298 272 287.2Z" />
            <path class="soldier-line" stroke-width="6" d="M188 297.3Q212 298 236 287.2M276 287.2Q300 298 324 297.3" />
          }
          @case ('succeeded') {
            <path class="soldier-skin" d="M184 320V311.2Q212 294.9 240 311.2V320ZM272 320V311.2Q300 294.9 328 311.2V320Z" />
            <path class="soldier-line" stroke-width="5" d="M191.4 307.8Q212 296.8 232.6 307.8M279.4 307.8Q300 296.8 320.6 307.8" />
          }
          @case ('failed') {
            <path class="soldier-line" stroke-width="8" d="M188 268L222 254M324 268L290 254" />
          }
        }
        <g class="soldier-cheeks">
          <circle cx="184" cy="322" r="13" />
          <circle cx="328" cy="322" r="13" />
        </g>
        <rect class="soldier-mouth" x="206" y="372" width="100" height="62" rx="3" />
        <rect class="soldier-white" x="206" y="372" width="100" height="15" rx="3" />
        <g class="soldier-jaw">
          <path class="soldier-skin" d="M200 388H312V440Q312 470 282 470H230Q200 470 200 440Z" />
          <rect class="soldier-white" x="206" y="385" width="100" height="15" rx="3" />
          <path class="soldier-gap" d="M231 386V400M256 386V400M281 386V400" />
          <path class="soldier-line" stroke-width="6" d="M200 376V452M312 376V452" />
        </g>
        <path class="soldier-gap" d="M231 372V386M256 372V386M281 372V386" />
        <path
          class="soldier-ink"
          d="M256 330C237.6 313.7 209.1 315.7 196.8 336.1C190.7 346.3 178.5 346.3 170.3 336.1C172.4 364.7 227.4 372.8 256 348.4C284.6 372.8 339.6 364.7 341.7 336.1C333.5 346.3 321.3 346.3 315.2 336.1C302.9 315.7 274.4 313.7 256 330Z"
        />
        <g class="soldier-hat">
          <circle class="soldier-gold" cx="256" cy="66" r="22" />
          <path class="soldier-cloth" d="M145.8 82H366.2Q381.1 82 380.1 96.8L362 216H150L131.9 96.8Q130.9 82 145.8 82Z" />
          <path class="soldier-letter" d="M222 176V108L290 176V108" />
          <path class="soldier-ink" d="M135.2 204H376.8V218.7Q362 250 256 250Q150 250 135.2 218.7Z" />
        </g>
      </g>
      @if (mood() === 'asleep') {
        <path class="soldier-snore" d="M396 170H422L396 196H422" />
        <path class="soldier-snore late" d="M428 112H464L428 148H464" />
      }
    </svg>
  `,
})
export class Soldier {
  readonly mood = input.required<Mood>();
}
