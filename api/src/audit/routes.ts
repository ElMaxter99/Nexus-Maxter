import { Hono } from 'hono';
import { readQuery } from '../http/request';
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
