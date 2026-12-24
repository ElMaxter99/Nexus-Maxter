import type { Operation, Stage } from './deployment';
import { currentKey, timelineOf } from './timeline';

const stage = (id: string, status: Stage['status']): Stage => ({
  id,
  name: id,
  status,
  startedAt: status === 'waiting' ? null : '2026-12-24T08:00:00Z',
  finishedAt: null,
  steps: [],
});

const operation = (changes: Partial<Operation>): Operation => ({
  id: 'op',
  environment: 'pre',
  kind: 'deploy',
  status: 'running',
  commit: 'a'.repeat(40),
  version: 'v1.3.0',
  sourceId: null,
  externalId: '1',
  replacedCommit: null,
  replacedVersion: null,
  stages: [],
  url: null,
  createdAt: '2026-12-24T08:00:00Z',
  checkedAt: null,
  finishedAt: null,
  staleReason: null,
  failure: null,
  component: {
    id: 'api',
    name: 'API',
    target: 'server',
    repository: 'demo/api',
    packageName: null,
  },
  siteUrl: null,
  source: null,
  nextId: null,
  needsApproval: false,
  ...changes,
});

const summary = (changes: Partial<Operation>) => {
  const entries = timelineOf(operation(changes));
  return {
    entries: entries.map(({ name, status }) => `${name}: ${status}`),
    current: entries.find(({ key }) => key === currentKey(entries))?.name,
  };
};

const source = {
  stages: [stage('Pruebas', 'succeeded'), stage('Servidor', 'succeeded')],
  createdAt: '2026-12-24T07:00:00Z',
  finishedAt: '2026-12-24T07:08:00Z',
};
const pro = { environment: 'pro', sourceId: 'pre', source } as const;

describe('the timeline', () => {
  it('announces the approval and PRO while PRE is on its way', () => {
    const stages = [stage('Pruebas', 'succeeded'), stage('Servidor', 'running')];
    expect(summary({ stages, needsApproval: true })).toEqual({
      entries: [
        'Pruebas: succeeded',
        'Servidor: running',
        'Aprobación: waiting',
        'Desplegar en PRO: waiting',
      ],
      current: 'Servidor',
    });
  });

  it.each([
    ['waiting', null, 'Aprobación: approval', 'Desplegar en PRO: waiting', 'Aprobación'],
    ['rejected', null, 'Aprobación: stopped', 'Desplegar en PRO: waiting', 'Aprobación'],
    ['cancelled', null, 'Aprobación: stopped', 'Desplegar en PRO: waiting', 'Aprobación'],
    ['running', '2', 'Aprobación: succeeded', 'Desplegar en PRO: running', 'Desplegar en PRO'],
    ['failed', null, 'Aprobación: succeeded', 'Desplegar en PRO: failed', 'Desplegar en PRO'],
  ] as const)('continues PRE into PRO when %s', (status, externalId, approval, last, current) => {
    expect(summary({ ...pro, status, externalId })).toEqual({
      entries: ['Pruebas: succeeded', 'Servidor: succeeded', approval, last],
      current,
    });
  });

  it('approves what a schedule left waiting, without PRE stages', () => {
    expect(summary({ environment: 'pro', status: 'waiting' }).entries).toEqual([
      'Aprobación: approval',
      'Desplegar en PRO: waiting',
    ]);
  });

  it('names the stages of a provider and marks where it was cancelled', () => {
    const stages = [
      stage('build', 'succeeded'),
      stage('domain', 'skipped'),
      stage('verify', 'waiting'),
    ];
    expect(summary({ environment: 'pro', status: 'cancelled', stages })).toEqual({
      entries: ['Compilar: succeeded', 'Cambiar dominio: stopped', 'Comprobar web: waiting'],
      current: 'Cambiar dominio',
    });
  });
});
