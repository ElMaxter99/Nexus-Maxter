import type { Target } from '../ui/target-icon';
import { type Deploying, describeStatus, type Known, type RequiredCi, waitsForCi } from './status';

const START = '2026-12-28T17:00:00Z';
const after = (minutes: number, seconds = 0) => Date.parse(START) + (minutes * 60 + seconds) * 1000;
const component = (name: string, target: Target = 'server') => ({
  id: name.toLowerCase(),
  name,
  target,
});
const [api, tasks, web, library] = [
  component('API'),
  component('Tareas'),
  component('Web', 'vercel'),
  component('comercio-ui', 'npm'),
];
const ci = (componentId: string, changes: object = {}): RequiredCi => ({
  componentId,
  repository: 'tienda/api',
  branch: 'develop',
  commit: 'a'.repeat(40),
  status: 'running',
  startedAt: START,
  finishedAt: null,
  failed: [],
  ...changes,
});
const deployment = (componentId: string, changes: Partial<Deploying> = {}): Deploying => ({
  componentId,
  id: 'run',
  environment: 'pro',
  kind: 'deploy',
  status: 'running',
  version: 'v2.13.0',
  commit: 'a'.repeat(40),
  number: null,
  stages: (['succeeded', 'succeeded', 'running', 'waiting'] as const).map((status, index) => ({
    id: String(index),
    status,
  })),
  startedAt: START,
  usual: 200,
  ...changes,
});
const known = (changes: Partial<Known> = {}): Known => ({
  ongoing: [],
  ci: [],
  usual: { [`api ${'a'.repeat(40)}`]: 460 },
  now: after(2, 40),
  ...changes,
});

describe('the status of a project', () => {
  it('has a row for each busy component and the free ones together at the end', () => {
    const rows = describeStatus(
      [web, api, tasks, library],
      known({
        ci: [ci('api')],
        ongoing: [deployment('web', { version: null, number: 12 })],
      }),
    );
    expect(rows).toMatchObject([
      {
        names: 'Web',
        label: 'Ocupado',
        reason: 'Desplegando la n.º 12 en PRO',
        detail: 'Paso 3 de 4 · Queda 1 min',
        short: 'Queda 1 min',
        percent: 63,
        link: ['/operations', 'run'],
      },
      {
        names: 'API',
        label: 'Ocupado',
        reason: 'CI de develop en curso',
        detail: '2 min 40 s · Quedan unos 5 min',
        short: 'Quedan 5 min',
        percent: 35,
        link: ['/components', 'api', 'versions', 'new'],
      },
      { names: 'Tareas y comercio-ui', label: 'Libres', state: 'free', detail: '', link: null },
    ]);
  });

  it('has a row for each environment of a component, with PRO first', () => {
    const both = known({
      ongoing: [
        deployment('api', { id: 'pre', environment: 'pre', queued: true }),
        deployment('api', { id: 'pro' }),
      ],
    });
    const rows = [
      { label: 'Ocupado', reason: 'Desplegando v2.13.0 en PRO', link: ['/operations', 'pro'] },
      {
        label: 'Ocupado',
        dot: 'queued',
        reason: 'v2.13.0 en cola para PRE',
        detail: 'Hace 2 min',
        percent: null,
        link: ['/operations', 'pre'],
      },
    ];
    expect(describeStatus([api], both)).toMatchObject(rows.map((row) => ({ ...row, names: '' })));
    expect(describeStatus([api, web], both)).toMatchObject([
      ...rows.map((row) => ({ ...row, names: 'API' })),
      { names: 'Web', label: 'Libre' },
    ]);
  });

  it('joins the components that share a CI', () => {
    const shared = known({ ci: [ci('api'), ci('tareas')] });
    expect(describeStatus([api, tasks], shared)).toMatchObject([
      { names: 'API y Tareas', label: 'Ocupados' },
    ]);
    const failed = { status: 'failed', finishedAt: START, failed: ['Tests'] };
    const blocked = known({ ci: [ci('api', failed), ci('tareas', failed)] });
    expect(describeStatus([api, tasks], blocked)).toMatchObject([
      { names: 'API y Tareas', label: 'Bloqueados', short: 'Tests', detail: 'Hace 2 min · Tests' },
    ]);
  });

  it('puts first what somebody has to do something about', () => {
    const rows = describeStatus(
      [web, tasks, library, api],
      known({
        ongoing: [
          deployment('web', { kind: 'rollback', version: 'v1.9.0' }),
          deployment('tareas', { status: 'waiting' }),
        ],
        ci: [
          ci('api', { status: 'cancelled', finishedAt: START }),
          { componentId: 'comercio-ui', status: 'unknown' },
        ],
      }),
    );
    expect(rows.map(({ names, label, reason }) => [names, label, reason])).toEqual([
      ['API', 'Bloqueado', 'CI de develop cortada'],
      ['Tareas', 'Ocupado', 'v2.13.0 por aprobar en PRO'],
      ['Web', 'Ocupado', 'Volviendo a v1.9.0 en PRO'],
      ['comercio-ui', 'Sin datos', ''],
    ]);
  });

  it('says when everything is free and since when', () => {
    const passed = (at: string) => ({ status: 'passed', finishedAt: at });
    const free = known({
      ci: [ci('api', passed(START)), ci('tareas', passed('2026-12-28T16:00:00Z'))],
      now: after(12),
    });
    expect(describeStatus([api, tasks, web], free)).toMatchObject([
      { names: '', label: 'Libre', detail: 'CI en verde · Hace 12 min' },
    ]);
    expect(describeStatus([api], { ...free, ready: 'v2.13.0' })).toMatchObject([
      { names: '', label: 'Libre', detail: 'v2.13.0 lista · CI en verde' },
    ]);
    expect(describeStatus([web], known())).toMatchObject([{ label: 'Libre', detail: '' }]);
  });

  it('does not name the only component', () => {
    expect(describeStatus([api], known({ ci: [ci('api')] }))).toMatchObject([
      { names: '', label: 'Ocupado', reason: 'CI de develop en curso' },
    ]);
  });

  it('tells what it does not know from what is free', () => {
    expect(describeStatus([api, web], known({ ci: null }))).toMatchObject([
      { names: 'API', label: 'Sin datos' },
      { names: 'Web', label: 'Libre' },
    ]);
    expect(describeStatus([api, library], known({ ci: null }))).toMatchObject([
      { names: '', label: 'Sin datos de la CI' },
    ]);
    expect(describeStatus([api, web], known({ ongoing: null }))).toMatchObject([
      { names: '', label: 'Sin datos' },
    ]);
  });

  it('does not call free what its provider does not answer about', () => {
    const lost = known({ ongoing: [{ componentId: 'web', status: 'unknown' }] });
    expect(describeStatus([api, web], lost)).toMatchObject([
      { names: 'Web', label: 'Sin datos' },
      { names: 'API', label: 'Libre' },
    ]);
    expect(describeStatus([web], lost)).toMatchObject([{ names: '', label: 'Sin datos' }]);
  });

  it('measures by its time a deployment without steps', () => {
    const [row] = describeStatus(
      [api],
      known({ ongoing: [deployment('api', { id: null, stages: [] })] }),
    );
    expect(row).toMatchObject({ detail: '2 min 40 s · Queda 1 min', percent: 80, link: null });
    const [unmeasured] = describeStatus(
      [api],
      known({ ongoing: [deployment('api', { stages: [], usual: null })] }),
    );
    expect(unmeasured).toMatchObject({ detail: '2 min 40 s', short: '2 min 40 s', percent: null });
  });

  it('follows a publication in npm', () => {
    const publishing = deployment('comercio-ui', { version: '3.2.0' });
    expect(describeStatus([library], known({ ongoing: [publishing] }))).toMatchObject([
      {
        reason: 'Publicando v3.2.0 en npm',
        link: ['/libraries', 'comercio-ui', 'publications', 'run'],
      },
    ]);
    expect(
      describeStatus([library], known({ ongoing: [{ ...publishing, status: 'waiting' }] })),
    ).toMatchObject([{ reason: 'v3.2.0 por aprobar en npm', dot: 'approval' }]);
  });

  it('knows when a version still waits for its CI', () => {
    expect(waitsForCi([ci('api')])).toBe(true);
    expect(waitsForCi([ci('api', { status: 'passed' })])).toBe(false);
    expect(waitsForCi([{ componentId: 'api', status: 'unknown' }])).toBe(false);
    expect(waitsForCi(undefined)).toBe(false);
  });
});
