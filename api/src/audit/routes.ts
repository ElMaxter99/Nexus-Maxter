import { type Context, Hono } from 'hono';
import type { z } from 'zod';
import { Problem } from '../http/problem';
import type { Services } from '../services';
import { activityQuery, describeActivity, listActivity } from './activity';
import { describeMail, listMails, mailQuery, retryMail } from './mails';

export function auditRoutes(services: Services) {
  const routes = new Hono();

  routes.get('/mails', async (context) =>
    context.json(await listMails(services, readQuery(context, mailQuery))),
  );

  routes.get('/mails/:id', async (context) =>
    context.json(await describeMail(services, context.req.param('id'))),
  );

  routes.post('/mails/:id/retry', async (context) =>
    context.json(await retryMail(services, context.req.param('id'))),
  );

  routes.get('/activity', async (context) =>
    context.json(await listActivity(services, readQuery(context, activityQuery))),
  );

  routes.get('/activity/:id', async (context) =>
    context.json(await describeActivity(services, context.req.param('id'))),
  );

  return routes;
}

function readQuery<Schema extends z.ZodType>(context: Context, schema: Schema): z.infer<Schema> {
  const query = schema.safeParse(context.req.query());
  if (!query.success) throw new Problem('invalidRequest');
  return query.data;
}
