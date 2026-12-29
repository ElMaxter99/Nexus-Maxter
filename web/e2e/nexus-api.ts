import type { Page } from '@playwright/test';
import { failure } from './setup-api';

type Reply = object | ((body: unknown) => { status?: number; body?: unknown });

const note = (title: string) => ({ title, pullRequest: null, commit: 'c1' });
export const notes = {
  features: [note('Auditoría de correos y actividad'), note('Entrar con QR desde el móvil')],
  fixes: [note('La lista de repositorios se carga entera')],
  others: [],
  truncated: false,
};
const noNotes = { features: [], fixes: [], others: [], truncated: false };
const phaseNames = ['check', 'prepare', 'database', 'publish', 'verify'];

export const upToDate = {
  version: 'v1.0.0',
  repository: 'lucia/nexus',
  official: false,
  obstacle: null,
  definitive: true,
  installedAt: '2026-12-18T10:03:00Z',
  available: null,
  previous: { version: 'v0.9.0', installedAt: '2026-12-02T10:03:00Z', notes },
  unreleased: null,
  versions: [
    { version: 'v1.0.0', publishedAt: '2026-12-18T09:00:00Z', notes },
    { version: 'v0.9.0', publishedAt: '2026-12-02T09:00:00Z', notes: null },
  ],
};
export const outdated = {
  ...upToDate,
  available: {
    version: 'v1.1.0',
    publishedAt: '2026-12-24T10:00:00Z',
    notes,
    migrations: 2,
    reversible: true,
  },
  versions: [
    { version: 'v1.1.0', publishedAt: '2026-12-24T10:00:00Z', notes },
    ...upToDate.versions,
  ],
};
export const official = {
  ...upToDate,
  repository: 'ElMaxter99/Nexus-Maxter',
  official: true,
  unreleased: notes,
};
export const created = {
  ...outdated,
  ...official,
  available: outdated.available,
  versions: outdated.versions,
  unreleased: noNotes,
};

const entry = (version: string) => ({
  path: 'CHANGELOG.md',
  text: `## [${version}] - 2026-12-29\n### Funciones\n- Entrar con QR desde el móvil (#76)`,
});
export const nextVersion = {
  commit: 'a'.repeat(40),
  last: 'v1.0.0',
  notes,
  ci: 'passed',
  migrations: 2,
  versions: [
    {
      increment: 'patch',
      version: 'v1.0.1',
      free: true,
      compatible: true,
      changelog: entry('v1.0.1'),
    },
    {
      increment: 'minor',
      version: 'v1.1.0',
      free: true,
      compatible: true,
      changelog: entry('v1.1.0'),
    },
    {
      increment: 'major',
      version: 'v2.0.0',
      free: true,
      compatible: true,
      changelog: entry('v2.0.0'),
    },
  ],
};

export const deployment = (done: number, changes: object = {}) => ({
  id: '9',
  version: 'v1.1.0',
  from: 'v1.0.0',
  status: 'running',
  phases: phaseNames.map((name, index) => ({
    name,
    status: index < done ? 'succeeded' : index === done ? 'running' : 'waiting',
  })),
  reason: null,
  returned: false,
  startedAt: new Date(Date.now() - 70_000).toISOString(),
  finishedAt: null,
  url: 'https://github.com/lucia/nexus/actions/runs/9',
  ...changes,
});

export const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
export const ciRun = (id: string, changes: object = {}) => ({
  id,
  title: 'Historial de lo programado',
  branch: 'master',
  commit: nextVersion.commit,
  status: 'running',
  startedAt: ago(6),
  finishedAt: null,
  url: `https://github.com/ElMaxter99/Nexus-Maxter/actions/runs/${id}`,
  isCuttable: true,
  ...changes,
});
export const ciJob = (name: string, status: string, from: number, to?: number, changes = {}) => ({
  id: name,
  name,
  status,
  isCut: false,
  isRetryable: false,
  startedAt: ago(from),
  finishedAt: to === undefined ? null : ago(to),
  steps: [],
  ...changes,
});
export const ciJobs = () => [
  ciJob('api', 'succeeded', 6, 3),
  ciJob('web', 'running', 6),
  ciJob('safari', 'running', 6),
];
export const ciOnly = (status: string, changes: object = {}) => ({
  deployment: null,
  ci: {
    commit: nextVersion.commit,
    status,
    startedAt: ago(6),
    finishedAt: null,
    failed: [],
    ...changes,
  },
});
export const deploying = (done: number, changes: object = {}) => {
  const { id, version, phases, startedAt } = deployment(done);
  return {
    deployment: { id, version, phases, startedAt, returning: false, usual: 180, ...changes },
    ci: null,
  };
};
export const usualCi = { total: 1020, jobs: { api: 180, web: 960, safari: 720 }, steps: {} };

export const step = (kind: string, at: string, changes: object = {}) => ({
  kind,
  at,
  scheduled: false,
  author: 'admin',
  other: null,
  deploymentId: null,
  runId: null,
  reason: null,
  returned: false,
  ...changes,
});
export const automatic = { scheduled: true, author: null };

export const noRules = {
  avoidWeekends: false,
  avoidHours: false,
  closesAt: '20:00',
  opensAt: '08:00',
};
export const allRules = { ...noRules, avoidWeekends: true, avoidHours: true };
export const moments = {
  createAt: '2027-01-04T07:00:00Z',
  deployAt: '2027-01-04T08:00:00Z',
  movedFrom: null,
  movedBy: null,
};

/** Answers as if this Nexus had a repository, with the versions that each test needs. */
export class NexusApi {
  readonly requests: { route: string; body: unknown }[] = [];
  private constructor(private readonly replies: Record<string, Reply>) {}

  static async start(page: Page, replies: Record<string, Reply>) {
    const api = new NexusApi({
      'GET /new-version': { version: null },
      'GET /activity': { deployment: null, ci: null },
      'GET /schedules': [],
      'GET /versions/awaited': () => ({ body: null }),
      'GET /history': { official: true, entries: [] },
      'GET /rules': noRules,
      'POST /schedules/preview': moments,
      'GET /ci': { current: null, others: [] },
      'GET /ci/usual': usualCi,
      ...replies,
    });
    await page.route('**/api/admin/nexus**', (route) => api.answerTo(route));
    await page.route('**/api/admin/nexus/**', (route) => api.answerTo(route));
    return api;
  }

  answer(route: string, reply: Reply) {
    this.replies[route] = reply;
  }

  private async answerTo(route: Parameters<Parameters<Page['route']>[1]>[0]) {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/admin/nexus', '') || '/';
    const key = `${request.method()} ${path}`;
    const sent = request.postDataJSON();
    this.requests.push({ route: key, body: sent });
    const reply = this.replies[key] ?? failure('notFound', {}, 404);
    const { status = 200, body = {} } =
      typeof reply === 'function'
        ? (reply(sent) as { status?: number; body?: unknown })
        : { body: reply };
    await route.fulfill({ status, json: body });
  }
}
