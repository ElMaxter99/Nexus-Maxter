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
