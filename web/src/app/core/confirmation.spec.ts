import { TestBed } from '@angular/core/testing';
import { ApiProblem, type Identity } from './api';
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

  describe('when the action is a launch', () => {
    const identity: Identity = { method: 'app', code: '123456' };
    const refusal = new ApiProblem('invalidCode', { reason: 'identity' });

    async function launch(action: (identity?: Identity) => Promise<unknown>) {
      const confirmation = TestBed.inject(Confirmation);
      const result = confirmation.launch(action);
      await vi.waitFor(() => expect(confirmation.open()).toBe(true));
      return { confirmation, result: result.catch((error) => error) };
    }

    it('sends the answer with it', async () => {
      const action = needsConfirmation();
      const { confirmation, result } = await launch(action);
      await confirmation.answer(identity);
      confirmation.finish(true);
      expect(await result).toBe('done');
      expect(action.mock.calls).toEqual([[], [identity]]);
    });

    it('asks again when the answer is wrong', async () => {
      const action = vi
        .fn()
        .mockRejectedValueOnce(new ApiProblem('confirmationRequired'))
        .mockRejectedValueOnce(refusal)
        .mockResolvedValue('done');
      const { confirmation, result } = await launch(action);
      await expect(confirmation.answer(identity)).rejects.toBe(refusal);
      await confirmation.answer(identity);
      confirmation.finish(true);
      expect(await result).toBe('done');
    });

    it('leaves its other problems to whoever asked', async () => {
      const problem = new ApiProblem('checksFailed');
      const action = needsConfirmation().mockReset();
      action.mockRejectedValueOnce(new ApiProblem('confirmationRequired'));
      action.mockRejectedValue(problem);
      const { confirmation, result } = await launch(action);
      await confirmation.answer(identity);
      confirmation.finish(true);
      expect(await result).toBe(problem);
    });

    it('tells how it went although the dialog is dismissed', async () => {
      const { confirmation, result } = await launch(needsConfirmation());
      const sending = confirmation.answer(identity);
      confirmation.finish(false);
      await sending;
      expect(await result).toBe('done');
    });

    it('does nothing when cancelled', async () => {
      const action = needsConfirmation();
      const { confirmation, result } = await launch(action);
      confirmation.finish(false);
      expect(await result).toBe(cancelled);
      expect(action).toHaveBeenCalledOnce();
    });
  });
});
