import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { Problem } from '../http/problem';
import { readBody } from '../http/request';
import { recordAction, type SessionVariables } from '../http/session';
import { readIntegration, requireIntegration } from '../integrations/settings';
import {
  hasPhoto,
  readName,
  readPhoto,
  readProfile,
  removePhoto,
  writePhoto,
  writeProfile,
} from '../providers/telegram';
import { decodeBase64 } from '../security/encoding';
import type { Services } from '../services';
import { countAccounts } from './accounts';
import { limitsRequest } from './limits';
import { blockPerson, forgivePerson, mutePerson, warnPerson } from './moderation';
import { countPeople, describePerson, listPeople, peopleQuery } from './people';
import { phraseFields, phraseKinds, phrasesRequest, suggestedPhrases } from './phrases';
import {
  addReply,
  changeReply,
  readSettings,
  removeReply,
  saveLimits,
  savePhotoChosen,
  savePhrases,
  saveText,
  textOf,
} from './settings';
import { replyRequest, textNames, textRequest, texts } from './texts';

const jpeg = z
  .base64()
  .max(900_000)
  .transform((encoded) => decodeBase64(encoded))
  .refine((bytes) => bytes[0] === 0xff && bytes[1] === 0xd8);

const profileRequest = z.object({
  name: z.string().trim().min(1).max(64),
  shortDescription: z.string().trim().max(120),
  description: z.string().trim().max(512),
  joinsGroups: z.boolean(),
  /** Left out to keep it, and null to take it away. */
  photo: jpeg.nullable().optional(),
});

const muteRequest = z.object({ minutes: z.literal([60, 1440, 10080]).nullable() });

export function telegramAdminRoutes(services: Services) {
  const routes = new Hono<SessionVariables>();

  const record = (context: Context<SessionVariables>, summary: string) =>
    recordAction(services, context, { action: 'settings', summary });

  routes.get('/', async (context) => {
    const bot = await readIntegration(services, 'telegram');
    if (!bot) return context.json(null);
    const [name, photo, accounts, people, { replies, limits, phrases }] = await Promise.all([
      readName(bot).catch(() => null),
      hasPhoto(bot).catch(() => null),
      countAccounts(services),
      countPeople(services),
      readSettings(services),
    ]);
    return context.json({
      username: bot.username,
      name,
      photo,
      accounts,
      ...people,
      texts: textNames.length,
      replies: replies.length,
      phrases: Object.values(phrases).flat().length,
      messagesPerMinute: limits.automatic ? limits.messagesPerMinute : null,
    });
  });

  routes.get('/profile', async (context) => {
    const bot = await requireIntegration(services, 'telegram');
    const [profile, photo, { photoChosen }] = await Promise.all([
      readProfile(bot),
      hasPhoto(bot),
      readSettings(services),
    ]);
    return context.json({
      username: bot.username,
      ...profile,
      photo,
      suggestsPhoto: !photo && !photoChosen,
    });
  });

  routes.get('/photo', async (context) => {
    const photo = await readPhoto(await requireIntegration(services, 'telegram'));
    if (!photo) throw new Problem('notFound');
    return context.body(photo, 200, {
      'content-type': 'image/jpeg',
      'x-content-type-options': 'nosniff',
    });
  });

  routes.put('/profile', async (context) => {
    const { photo, ...profile } = await readBody(context, profileRequest);
    const bot = await requireIntegration(services, 'telegram');
    if (photo) await writePhoto(bot, photo);
    if (photo === null && (await hasPhoto(bot))) await removePhoto(bot);
    if (photo !== undefined) await savePhotoChosen(services);
    await writeProfile(bot, await readProfile(bot), profile);
    await record(context, 'Perfil del bot de Telegram cambiado');
    return context.body(null, 204);
  });

  routes.get('/messages', async (context) => {
    const [bot, settings] = await Promise.all([
      requireIntegration(services, 'telegram'),
      readSettings(services),
    ]);
    return context.json({
      username: bot.username,
      texts: textNames.map((name) => ({
        name,
        ...textOf(settings, name),
        fields: texts[name].fields,
        original: texts[name].text,
      })),
      replies: settings.replies,
      phrases: phraseKinds.map((kind) => ({
        kind,
        phrases: settings.phrases[kind] ?? null,
        suggested: suggestedPhrases[kind],
        fields: phraseFields,
      })),
    });
  });

  routes.put('/phrases/:kind', async (context) => {
    const kind = z.enum(phraseKinds).safeParse(context.req.param('kind')).data;
    if (!kind) throw new Problem('notFound');
    await savePhrases(services, kind, (await readBody(context, phrasesRequest)).phrases);
    await record(context, 'Muletillas del bot de Telegram cambiadas');
    return context.body(null, 204);
  });

  routes.put('/messages/:name', async (context) => {
    const name = z.enum(textNames).safeParse(context.req.param('name')).data;
    if (!name) throw new Problem('notFound');
    await saveText(services, name, await readBody(context, textRequest(name)));
    await record(context, 'Mensaje del bot de Telegram cambiado');
    return context.body(null, 204);
  });

  routes.post('/replies', async (context) => {
    const reply = await readBody(context, replyRequest);
    await addReply(services, reply);
    await record(context, `Respuesta /${reply.command} de Telegram añadida`);
    return context.body(null, 204);
  });

  routes.put('/replies/:command', async (context) => {
    const reply = await readBody(context, replyRequest);
    await changeReply(services, context.req.param('command'), reply);
    await record(context, `Respuesta /${reply.command} de Telegram cambiada`);
    return context.body(null, 204);
  });

  routes.delete('/replies/:command', async (context) => {
    const command = context.req.param('command');
    await removeReply(services, command);
    await record(context, `Respuesta /${command} de Telegram quitada`);
    return context.body(null, 204);
  });

  routes.get('/limits', async (context) => context.json((await readSettings(services)).limits));

  routes.put('/limits', async (context) => {
    await saveLimits(services, await readBody(context, limitsRequest));
    await record(context, 'Límites del bot de Telegram cambiados');
    return context.body(null, 204);
  });

  routes.get('/people', async (context) => {
    const query = peopleQuery.safeParse(context.req.query());
    if (!query.success) throw new Problem('invalidRequest');
    const [found, accounts, { people, muted, blocked }] = await Promise.all([
      listPeople(services, query.data),
      countAccounts(services),
      countPeople(services),
    ]);
    return context.json({
      ...found,
      totals: { all: people, connected: accounts, muted, blocked },
    });
  });

  routes.get('/people/:id', async (context) =>
    context.json(await describePerson(services, context.req.param('id'))),
  );

  const moderatorOf = (context: Context<SessionVariables>) => context.get('session').user.username;

  routes.post('/people/:id/warn', async (context) => {
    const id = context.req.param('id');
    const { name } = await warnPerson(services, id, moderatorOf(context));
    await record(context, `${name}, con aviso en Telegram`);
    return context.json(await describePerson(services, id));
  });

  routes.post('/people/:id/mute', async (context) => {
    const { minutes } = await readBody(context, muteRequest);
    const id = context.req.param('id');
    const { name } = await mutePerson(services, id, minutes, moderatorOf(context));
    await record(context, `${name}, en silencio en Telegram`);
    return context.json(await describePerson(services, id));
  });

  routes.post('/people/:id/block', async (context) => {
    const id = context.req.param('id');
    const { name } = await blockPerson(services, id, moderatorOf(context));
    await record(context, `Bloqueo de ${name} en Telegram`);
    return context.json(await describePerson(services, id));
  });

  routes.post('/people/:id/forgive', async (context) => {
    const id = context.req.param('id');
    const { person, summary } = await forgivePerson(services, id, moderatorOf(context));
    await record(context, `${summary} a ${person.name} en Telegram`);
    return context.json(await describePerson(services, id));
  });

  return routes;
}
