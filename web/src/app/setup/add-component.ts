import { Component, inject } from '@angular/core';
import { AddLibraries } from '../projects/add-libraries';
import { ChooseLinkedRepository } from './choose-linked-repository';
import { ChooseProvider } from './choose-provider';
import { ChooseRepository } from './choose-repository';
import { ChooseTarget } from './choose-target';
import { Draft } from './draft';
import { EditEnvironments } from './edit-environments';
import { FinishSetup } from './finish-setup';
import { ReviewRepository } from './review-repository';
import { RoundSummary } from './round-summary';

@Component({
  imports: [
    AddLibraries,
    ChooseLinkedRepository,
    ChooseProvider,
    ChooseRepository,
    ChooseTarget,
    EditEnvironments,
    FinishSetup,
    ReviewRepository,
    RoundSummary,
  ],
  providers: [Draft],
  template: `
    @switch (draft.target()) {
      @case (undefined) {
        @if (draft.finished()) {
          <nx-round-summary />
        } @else {
          <nx-choose-target />
        }
      }
      @case ('npm') {
        <nx-add-libraries [projectId]="draft.projectId" />
      }
      @case ('render') {
        <nx-choose-provider provider="render" />
      }
      @case ('vercel') {
        @if (draft.step() === 1) {
          <nx-choose-linked-repository />
        } @else {
          <nx-choose-provider provider="vercel" />
        }
      }
      @default {
        @switch (draft.step()) {
          @case (1) {
            <nx-choose-repository [total]="4" />
          }
          @case (2) {
            <nx-review-repository />
          }
          @case (3) {
            <nx-edit-environments />
          }
          @default {
            <nx-finish-setup />
          }
        }
      }
    }
  `,
})
export class AddComponent {
  protected readonly draft = inject(Draft);
}
