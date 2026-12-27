import type { Context } from 'hono';
import { z } from 'zod';
import { finishPasskeyConfirmation } from '../auth/passkeys';
import { checkSecondFactor } from '../auth/second-factor';
import { markVerified } from '../auth/sessions';
import { Problem } from '../http/problem';
import { passkeyAnswer, secondFactorAnswer } from '../http/request';
import { currentSession, describeVisitor } from '../http/session';
import type { Services } from '../services';

const HEADER = 'x-identity';
const identity = z.union([
  secondFactorAnswer,
  z.object({ method: z.literal('passkey'), answer: passkeyAnswer }),
]);

/** Who it is can come with the action itself, so that nothing else has to arrive for it to start. */
export async function confirmIdentity(services: Services, context: Context) {
  const sent = context.req.header(HEADER);
  if (!sent) return;
  const session = await currentSession(services, context);
  if (!session) throw new Problem('signedOut');
  if (session.stage !== 'active') throw new Problem('forbidden');
  const answer = identity.safeParse(parse(sent));
  if (!answer.success) throw new Problem('invalidRequest', { reason: 'identity' });
  try {
    if (answer.data.method === 'passkey') {
      await finishPasskeyConfirmation(services, session.userId, answer.data.answer);
    } else {
      const visitor = describeVisitor(services, context);
      await checkSecondFactor(services, session, answer.data, visitor);
    }
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    throw new Problem(error.code, { ...error.details, reason: 'identity' });
  }
  await markVerified(services, session);
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
