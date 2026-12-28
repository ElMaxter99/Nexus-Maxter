import type { Context } from 'hono';
import { z } from 'zod';
import { Problem } from './problem';

export async function readBody<Schema extends z.ZodType>(
  context: Context,
  schema: Schema,
): Promise<z.infer<Schema>> {
  const body = await context.req.json().catch(() => undefined);
  const result = schema.safeParse(body);
  if (!result.success) throw new Problem('invalidRequest');
  return result.data;
}

export function readQuery<Schema extends z.ZodType>(
  context: Context,
  schema: Schema,
): z.infer<Schema> {
  const query = schema.safeParse(context.req.query());
  if (!query.success) throw new Problem('invalidRequest');
  return query.data;
}

const base64 = (bytes: number) => {
  const length = Math.ceil((bytes * 4) / 3);
  const padding = '='.repeat((4 - (length % 4)) % 4);
  return z.string().regex(new RegExp(`^[A-Za-z0-9+/]{${length}}${padding}$`));
};

export const proof = base64(32);
export const newPassword = z.object({ salt: base64(16), proof });
export const identifier = z.string().trim().min(1).max(320);
export const digits = z.string().regex(/^\d{6}$/);
export const secondFactorAnswer = z.discriminatedUnion('method', [
  z.object({ method: z.enum(['app', 'email']), code: digits }),
  z.object({
    method: z.literal('recovery'),
    code: z
      .string()
      .trim()
      .regex(/^[a-z2-9]{4}-?[a-z2-9]{4}$/i)
      .transform((code) => code.toLowerCase().replace(/^(.{4})-?/, '$1-')),
  }),
]);

const base64Url = (maximum: number) =>
  z
    .string()
    .min(1)
    .max(maximum)
    .regex(/^[A-Za-z0-9_-]+$/);
export const accessCode = z.object({ code: base64Url(22) });
export const accessSecret = z.object({ secret: base64Url(43) });
export const accessApproval = accessCode.extend({
  number: z
    .string()
    .regex(/^\d{2}$/)
    .optional(),
});
const credential = z.object({
  id: base64Url(1400),
  rawId: base64Url(1400),
  type: z.literal('public-key'),
  clientExtensionResults: z.object({}).default({}),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional().catch(undefined),
});
const transports = z.enum(['ble', 'hybrid', 'internal', 'nfc', 'usb']);

export const passkeyAnswer = credential.extend({
  response: z.object({
    clientDataJSON: base64Url(4000),
    authenticatorData: base64Url(4000),
    signature: base64Url(4000),
    userHandle: base64Url(200).optional().catch(undefined),
  }),
});
export const sessionsToClose = z.discriminatedUnion('method', [
  z.object({ method: z.literal('password'), proof, sessionId: z.uuid().optional() }),
  z.object({
    method: z.literal('passkey'),
    answer: passkeyAnswer,
    sessionId: z.uuid().optional(),
  }),
]);
export const newPasskey = credential.extend({
  response: z.object({
    clientDataJSON: base64Url(4000),
    attestationObject: base64Url(16_000),
    transports: z
      .array(z.string())
      .max(10)
      .default([])
      .transform((values) => values.flatMap((value) => transports.safeParse(value).data ?? [])),
  }),
});
export const passkeyName = z.string().trim().min(1).max(40);
