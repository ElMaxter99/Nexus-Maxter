import { TestBed } from '@angular/core/testing';
import { ApiProblem } from './api';
import { Confirmation, cancelled } from './confirmation';

describe('Confirmation', () => {
  const needsConfirmation = () =>
    vi.fn().mockRejectedValueOnce(new ApiProblem('confirmationRequired')).mockResolvedValue('done');

  it('repeats the action once confirmed', async () => {
    const confirmation = TestBed.inject(Confirmation);
    const action = needsConfirmation();
    const result = confirmation.guard(action);
    await vi.waitFor(() => expect(confirmation.open()).toBe(true));
    confirmation.finish(true);
    expect(await result).toBe('done');
    expect(action).toHaveBeenCalledTimes(2);
    expect(confirmation.open()).toBe(false);
  });

  it('gives up when cancelled', async () => {
    const confirmation = TestBed.inject(Confirmation);
    const action = needsConfirmation();
    const result = confirmation.guard(action);
    await vi.waitFor(() => expect(confirmation.open()).toBe(true));
    confirmation.finish(false);
    expect(await result).toBe(cancelled);
    expect(action).toHaveBeenCalledOnce();
  });

  it('lets other problems through', async () => {
    const action = () => Promise.reject(new ApiProblem('emailTaken'));
    await expect(TestBed.inject(Confirmation).guard(action)).rejects.toMatchObject({
      code: 'emailTaken',
    });
  });
});
