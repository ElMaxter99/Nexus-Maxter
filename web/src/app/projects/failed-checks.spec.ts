import { causeText, type FailedCheck, groupFailures } from './failed-checks';

const check = (name: string, changes: Partial<FailedCheck> = {}): FailedCheck => ({
  id: name,
  name,
  target: 'npm',
  provider: 'github',
  reason: 'permissions',
  ...changes,
});

describe('failed checks', () => {
  it('say which library cannot reach its repository', () => {
    expect(groupFailures([check('dgt-ev-collector')])).toEqual([
      {
        text: 'dgt-ev-collector',
        detail: 'Sin acceso a su repositorio en GitHub',
        ids: ['dgt-ev-collector'],
        open: 'dgt-ev-collector',
      },
    ]);
  });

  it('go together when they share the cause', () => {
    expect(groupFailures([check('parser'), check('loose')])).toEqual([
      {
        text: '2 componentes',
        detail: 'Sin acceso a sus repositorios en GitHub',
        ids: ['parser', 'loose'],
        open: null,
      },
    ]);
  });

  it('only blame npm when npm fails', () => {
    const texts = (...checks: FailedCheck[]) => groupFailures(checks).map(({ text }) => text);
    expect(texts(check('parser', { provider: 'npm', reason: 'unreachable' }))).toEqual([
      'npm no responde',
    ]);
    expect(texts(check('parser', { provider: 'github', reason: 'unreachable' }))).toEqual([
      'GitHub no responde',
    ]);
    expect(texts(check('parser', { provider: 'npm', reason: 'quota' }))).toEqual([
      'npm ha llegado al límite de consultas',
    ]);
  });

  it('keep the old text until the next check says who failed', () => {
    const [group] = groupFailures([check('parser', { provider: null })]);
    expect(group).toMatchObject({ text: 'npm no responde', open: null });
    expect(causeText(check('parser', { provider: null }))).toBe('npm no responde');
  });
});
