import { computed, effect, Injectable, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { FirstSteps } from '../connections/first-steps';
import { Api, ApiProblem } from '../core/api';
import { focusPage } from '../core/focus';
import { SessionStore } from '../core/session';
import { createLoader } from '../ui/loader';
import type { Target } from '../ui/target-icon';
import { componentTypes } from './component-types';
import {
  draftSettings,
  EnvironmentForm,
  newEnvironments,
  templateSettings,
} from './environment-form';
import { type Outcome, Round } from './round';
import {
  type EnvironmentWorkflows,
  environmentNames,
  type Inspection,
  type Preview,
  type Repository,
  type RepositoryDetails,
  type SetupRequest,
  shortName,
  takenOver,
} from './setup';

export type SelfManagedTarget = 'server' | 'mobile';
export type Review = { inspection: Inspection; preview: Preview };

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** What has been chosen so far. It outlives each step, so going back loses nothing. */
@Injectable()
export class Draft {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly round = inject(Round);

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });

  readonly projectId = this.route.snapshot.paramMap.get('projectId') ?? '';
  readonly path = `/projects/${this.projectId}/components/new`;
  private readonly asked = computed(
    () => componentTypes.find(({ target }) => target === this.query().get('type'))?.target,
  );
  readonly types = computed(() => {
    const chosen = this.query().get('types')?.split(',') ?? [this.asked()];
    return componentTypes.filter(({ target }) => chosen.includes(target));
  });
  /** Nothing once it is added: going back in the browser must not add it again. */
  readonly target = computed(() => {
    const asked = this.asked();
    return asked && !untracked(() => this.round.isAdded(asked)) ? asked : undefined;
  });
  readonly next = computed(() =>
    this.types().find(({ target }) => target !== this.target() && !this.round.outcomes()[target]),
  );
  readonly finished = computed(
    () =>
      this.query().has('done') && this.types().some(({ target }) => this.round.outcomes()[target]),
  );
  private startedTarget: Target | undefined;
  readonly step = computed(() => {
    const asked = Number(this.query().get('step') ?? 1);
    return Math.min(asked, this.furthestStep());
  });
  readonly repository = signal<Repository | undefined>(undefined);
  readonly name = signal('');

  readonly project = createLoader(() =>
    this.api.get<{ name: string; components: { name: string }[] }>(`/projects/${this.projectId}`),
  );
  readonly repositories = createLoader(() =>
    this.api.get<Repository[]>('/connections/github/repositories'),
  );

  readonly details = signal<RepositoryDetails | undefined>(undefined);
  readonly review = signal<Review | undefined>(undefined);
  readonly reviewFailure = signal<unknown>(undefined);
  private reviewed = '';

  readonly source = signal<'current' | 'template'>('template');
  readonly environments = signal<EnvironmentForm[]>([]);
  readonly included = computed(() => this.environments().filter((form) => form.included()));
  readonly hasIos = computed(
    () => this.review()?.inspection.files.includes('ios/App/App/Info.plist') ?? false,
  );
  readonly ios = signal(true);
  readonly replaced = signal<string[]>([]);

  readonly nameError = computed(() => {
    const taken = this.project.value()?.components.some(({ name }) => sameName(name, this.name()));
    return taken ? 'Ya hay un componente con ese nombre' : undefined;
  });

  readonly request = computed<SetupRequest>(() => {
    const target = this.target() as SelfManagedTarget;
    return {
      repository: this.repository()?.name ?? '',
      template: target,
      settings: templateSettings(target, this.included(), this.ios() && this.hasIos()),
      replace: this.replaced(),
    };
  });

  readonly currentWorkflows = computed<EnvironmentWorkflows>(() => {
    const workflows = this.review()?.inspection.workflows ?? [];
    return Object.fromEntries(
      this.included().flatMap(({ name, workflow }) => {
        const found = workflows.find(({ file }) => file === workflow());
        return found ? [[name, found]] : [];
      }),
    );
  });

  readonly environmentsReady = computed(() => {
    const forms = this.included();
    const current = this.source() === 'current';
    const folders = this.target() === 'server' && !current;
    return (
      this.name().trim() !== '' &&
      this.name().trim().length <= 60 &&
      !this.nameError() &&
      forms.length > 0 &&
      forms.every(
        (form) =>
          !form.urlError() &&
          !form.branchError() &&
          !(folders && form.directoryError()) &&
          !(current && !this.currentWorkflows()[form.name]),
      )
    );
  });

  readonly currentEnvironments = computed(
    () => Object.keys(this.review()?.inspection.environments ?? {}).length,
  );

  constructor() {
    if (!this.query().has('types')) this.round.clear();
    this.startedTarget = this.target();
    const kept = inject(FirstSteps).takeRepository();
    if (kept) this.choose(kept);
    effect(() => {
      const target = this.target();
      if (target && target !== this.startedTarget) untracked(() => this.startOver(target));
    });
  }

  private furthestStep() {
    if (!this.repository()) return 1;
    if (this.target() === 'vercel' || !this.review() || !this.reviewPassed()) return 2;
    return this.environmentsReady() ? 4 : 3;
  }

  readonly reviewPassed = computed(() => {
    const inspection = this.review()?.inspection;
    if (!inspection) return false;
    return this.source() === 'current'
      ? inspection.workflows.length > 0
      : inspection.obstacles.length === 0;
  });

  open(step: number) {
    const target = this.target();
    if (!target) return;
    return this.router.navigate([this.path], { queryParams: this.queryFor(target, step) });
  }

  listQuery(types = this.types().map(({ target }) => target)): Record<string, string> {
    return types.length ? { types: types.join() } : {};
  }

  queryFor(
    type: Target,
    step = 1,
    types = this.types().map(({ target }) => target),
  ): Record<string, string> {
    return {
      ...(types.some((other) => other !== type) && { types: types.join() }),
      type,
      ...(step > 1 && { step: String(step) }),
    };
  }

  /** Notes how the current component ended and goes on to the next one or to the summary. */
  async settle(outcome: Outcome) {
    const target = this.target();
    if (!target) return;
    const next = this.next();
    this.round.settle(target, outcome);
    this.startedTarget = undefined;
    const queryParams = next ? this.queryFor(next.target) : { ...this.listQuery(), done: 'true' };
    await this.router.navigate([this.path], { queryParams });
    focusPage();
    await this.project.load();
  }

  skip(problem: string, name = this.name().trim()) {
    return this.settle({ state: 'failed', name, problem, repository: this.repository() });
  }

  startRound() {
    this.round.clear();
    this.startedTarget = undefined;
  }

  private startOver(target: Target) {
    this.startedTarget = target;
    this.repository.set(undefined);
    this.name.set('');
    this.environments.set([]);
    this.ios.set(true);
    this.forgetReview();
    const previous = this.round.outcomes()[target];
    if (previous?.state === 'failed' && previous.repository) this.choose(previous.repository);
  }

  choose(repository: Repository) {
    if (this.repository()?.name === repository.name) return;
    this.repository.set(repository);
    this.name.set(shortName(repository.name));
    this.forgetReview();
  }

  forgetReview() {
    this.reviewed = '';
    this.details.set(undefined);
    this.review.set(undefined);
    this.reviewFailure.set(undefined);
  }

  async startReview() {
    const repository = this.repository()?.name;
    const target = this.target();
    const key = `${target}:${repository}`;
    if (!repository || this.reviewed === key) return;
    this.forgetReview();
    this.reviewed = key;
    const isCurrent = () => this.reviewed === key;
    try {
      const details = await this.api.get<RepositoryDetails>(
        `/connections/github/repositories/${repository}`,
      );
      if (!isCurrent()) return;
      this.details.set(details);
      const request = { repository, template: target };
      const [inspection, preview] = await Promise.all([
        this.api.post<Inspection>('/setup/inspection', request),
        this.api.post<Preview>('/setup/preview', { ...request, settings: draftSettings }),
      ]);
      if (isCurrent()) this.prepare(details, { inspection, preview });
    } catch (error) {
      if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
      else if (isCurrent()) this.reviewFailure.set(error);
    }
  }

  retryReview() {
    this.forgetReview();
    return this.startReview();
  }

  readonly unusedWorkflows = computed(() => {
    const used = this.included().map(({ workflow }) => workflow());
    return (this.review()?.inspection.workflows ?? []).filter(({ file }) => !used.includes(file));
  });

  include(form: EnvironmentForm) {
    if (this.source() === 'current') form.workflow.set(this.unusedWorkflows()[0]?.file ?? '');
    form.included.set(true);
  }

  use(source: 'current' | 'template') {
    const review = this.review();
    if (!review) return;
    this.source.set(source);
    this.replaced.set(takenOver(review.preview));
    for (const form of this.environments()) {
      form.included.set(source === 'template' || form.workflow() !== '');
    }
  }

  addComponent(workflows: EnvironmentWorkflows) {
    const { settings } = this.request();
    return this.api.post(`/projects/${this.projectId}/components`, {
      target: this.target(),
      name: this.name().trim(),
      repository: this.repository()?.name,
      environments: newEnvironments(this.included(), workflows),
      ...(this.source() === 'template' && { templateSettings: settings }),
    });
  }

  private prepare(details: RepositoryDetails, review: Review) {
    this.environments.set(
      environmentNames.map((name) => new EnvironmentForm(name, details, review.inspection)),
    );
    this.review.set(review);
    const { environments, obstacles, workflows } = review.inspection;
    const matched = Object.keys(environments).length > 0;
    const blocked = obstacles.length > 0 && workflows.length > 0;
    this.use(matched || blocked ? 'current' : 'template');
  }
}
