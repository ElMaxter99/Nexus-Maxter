import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ApiProblem } from '../core/api';
import { Attempt } from './attempt';

describe('Attempt', () => {
  const create = () => TestBed.runInInjectionContext(() => new Attempt());
  const fail = (problem: ApiProblem) => () => Promise.reject(problem);

  afterEach(() => vi.useRealTimers());

  it('shows a wrong code next to its field', async () => {
    const attempt = create();
    expect(await attempt.run(fail(new ApiProblem('invalidCode', { attemptsLeft: 2 })))).toBe(false);
    expect(attempt.codeError()).toBe('Código incorrecto. Quedan 2 intentos');
    expect(attempt.notice()).toBeUndefined();
    expect(await attempt.run(async () => {})).toBe(true);
    expect(attempt.codeError()).toBeUndefined();
  });

  it('counts down while it is locked and then lets go', async () => {
    vi.useFakeTimers();
    const attempt = create();
    await attempt.run(fail(new ApiProblem('tooManyAttempts', { retryAfterSeconds: 65 })));
    expect(attempt.notice()).toEqual({ kind: 'wait', text: 'Demasiados intentos. Espera 1:05' });
    const action = vi.fn();
    expect(await attempt.run(action)).toBe(false);
    expect(action).not.toHaveBeenCalled();
    vi.advanceTimersByTime(66_000);
    expect(attempt.locked()).toBe(false);
    expect(attempt.notice()).toBeUndefined();
  });

  it('runs one action at a time', async () => {
    const attempt = create();
    const first = attempt.run(() => Promise.resolve());
    expect(attempt.busy()).toBe(true);
    expect(await attempt.run(() => Promise.resolve())).toBe(false);
    expect(await first).toBe(true);
    expect(attempt.busy()).toBe(false);
  });

  it('goes back to the login when the session is over', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const attempt = create();
    await attempt.run(fail(new ApiProblem('signedOut')));
    expect(navigate).toHaveBeenCalledWith('/login');
    expect(attempt.notice()).toBeUndefined();
  });
});
