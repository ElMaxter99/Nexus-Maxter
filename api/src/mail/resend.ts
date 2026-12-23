import { Problem } from '../http/problem';
import type { Message } from './messages';

export async function sendByResend(token: string, from: string, to: string, message: Message) {
  let response: Response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: `Nexus <${from}>`, to: [to], ...message }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Problem('mailRejected', { reason: 'unreachable' });
  }
  if (response.ok) return;
  const body = (await response.json().catch(() => ({}))) as { name?: string };
  throw new Problem('mailRejected', { reason: reason(response.status, body.name ?? '') });
}

function reason(status: number, name: string) {
  if (status === 401 || name.endsWith('_api_key')) return 'credentials';
  if (status === 429) return 'quota';
  return status < 500 ? 'sender' : 'unreachable';
}
