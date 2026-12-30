import { z } from 'zod';
import { variableName } from './configuration';

const ALPHABET = '0-9A-HJKMNP-TV-Z';
const short = z.string().trim().min(1).max(200);

export const lookup = z.string().regex(new RegExp(`^[${ALPHABET}]{10}$`));
export const linkCode = z
  .string()
  .transform((code) => code.toUpperCase().replaceAll(/[^0-9A-Z]/g, ''))
  .pipe(z.string().regex(new RegExp(`^[${ALPHABET}]{8}$`)));
export const publicKey = z.string().regex(/^age1[02-9ac-hj-np-z]{58}$/);

export const machine = z.object({
  name: short,
  user: short,
  folder: z.string().trim().min(1).max(1000),
  system: short,
  recipient: publicKey,
});
const difference = z.object({
  name: variableName,
  change: z.enum(['added', 'changed', 'removed']),
});
const version = z.number().int().positive();

/** What the server tells. Names only: it never sends a value. */
export const report = z.discriminatedUnion('phase', [
  z.object({ phase: z.literal('unpublished') }),
  z.object({
    phase: z.literal('compared'),
    version,
    total: z.number().int().nonnegative(),
    differences: z.array(difference).max(300),
  }),
  z.object({ phase: z.literal('restarting') }),
  z.object({ phase: z.literal('finished'), version, restarted: z.boolean() }),
  z.object({
    phase: z.literal('failed'),
    step: z.enum(['passkey', 'repository', 'version', 'apply', 'restart']),
  }),
]);

export type Machine = z.infer<typeof machine>;
export type Difference = z.infer<typeof difference>;
export type Report = {
  phase: z.infer<typeof report>['phase'] | 'applying';
  version?: number | undefined;
  total?: number | undefined;
  differences?: Difference[] | undefined;
  restarted?: boolean | undefined;
  step?: string | undefined;
};
export type Approval = {
  /** The statement that was signed and the passkeys to accept, as the browser wrote them. */
  endorsement: string;
  mac: string | null;
  proof: string;
  account: string;
  passkey: string;
};

/** What the passkey signs: this server, with this key, for this environment. */
export const writeStatement = (link: string, path: string, recipient: string) =>
  JSON.stringify({ format: 1, link, path, recipient });
