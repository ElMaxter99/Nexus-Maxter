import { type Awaited, failureText, hasMoved } from './awaited';

const failed = (changes: Partial<Awaited> = {}): Awaited => ({
  status: 'failed',
  reason: 'ciFailed',
  commit: 'a1',
  createdAt: '2026-12-29T07:47:00Z',
  ...changes,
});
const now = { commit: 'a1', ci: 'failed' };

describe('a version that was not created', () => {
  it('says why', () => {
    expect(failureText(failed(), 'v1.3.0', now)).toBe('v1.3.0 no se ha creado: la CI ha fallado');
    expect(failureText(failed({ reason: 'protected' }), 'v1.3.0', now)).toBe(
      'v1.3.0 no se ha creado: GitHub no permite mover las ramas',
    );
  });

  it('says nothing once it is about something else', () => {
    expect(failureText(failed(), 'v1.3.0', { commit: 'b2', ci: 'failed' })).toBeUndefined();
    expect(failureText(failed(), 'v1.3.0', { commit: 'a1', ci: 'running' })).toBeUndefined();
    expect(failureText(failed({ status: 'waiting' }), 'v1.3.0', now)).toBeUndefined();
    expect(failureText(null, 'v1.3.0', now)).toBeUndefined();
  });

  it('tells apart the branch that has moved', () => {
    expect(hasMoved(failed({ reason: 'moved' }))).toBe(true);
    expect(failureText(failed({ reason: 'moved' }), 'v1.3.0', now)).toBeUndefined();
  });
});
