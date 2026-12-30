import type { Page } from '@playwright/test';
import { expect, type Nexus, PASSWORD, test } from './fixtures';

const BOT = '/integrations/telegram';
const API = '**/api/admin/telegram';

const enter = async (nexus: Nexus) => {
  const account = await nexus.account({
    username: 'eva',
    role: 'superadmin',
    password: PASSWORD,
    secondFactor: 'app',
  });
  await nexus.signIn(account);
};
const button = (page: Page, name: string) => page.locator('button:visible', { hasText: name });
const link = (page: Page, name: string | RegExp) => page.getByRole('link', { name });
const says = (page: Page, text: string) =>
  expect(page.locator('.bubble', { hasText: text })).toBeVisible();

async function greet(page: Page, nexus: Nexus) {
  const lastName = nexus.name('Soler');
  const data = {
    message: {
      chat: {
        id: Math.floor(Math.random() * 1e12),
        type: 'private',
        first_name: 'Marc',
        last_name: lastName,
        username: lastName,
      },
      text: 'hola',
    },
  };
  expect((await page.request.post('/test/telegram', { data })).ok()).toBe(true);
  return `Marc ${lastName}`;
}

test('goes from the bot to each of its sections', async ({ nexus, page }) => {
  await enter(nexus);
  await greet(page, nexus);
  await link(page, 'Integraciones').click();
  await link(page, /Telegram/).click();
  await expect(page.getByText('Mensajes hoy')).toBeVisible();
  await expect(link(page, /Personas/)).toContainText(/escrito al bot/);
  await nexus.expectAccessible();
  for (const [section, heading] of [
    ['Perfil', 'Perfil del bot'],
    ['Mensajes', 'Mensajes'],
    ['Personas', 'Personas'],
    ['Límites', 'Límites'],
    ['Token', 'Telegram'],
  ] as const) {
    await page.goto(BOT);
    await page.locator('.list .row', { hasText: section }).first().click();
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
  }
});

test('says when Telegram does not answer or the bot cannot be read', async ({ nexus, page }) => {
  await enter(nexus);
  await page.route(API, (route) => route.fulfill({ status: 500, json: {} }), { times: 1 });
  await page.goto(BOT);
  await expect(page.getByRole('alert')).toBeVisible();
  await nexus.expectAccessible();
  await page.route(API, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...(await response.json()), name: null } });
  });
  await button(page, 'Reintentar').click();
  await expect(page.getByText('Telegram no responde')).toBeVisible();
  await nexus.expectAccessible();
  await page.unroute(API);
  await button(page, 'Reintentar').click();
  await expect(page.getByText('Activa')).toBeVisible();
});

test('changes the profile of the bot', async ({ nexus, page }) => {
  await enter(nexus);
  await page.goto(`${BOT}/profile`);
  const name = page.getByLabel('Nombre');
  await expect(name).toHaveValue('Nexus');
  await nexus.expectAccessible();

  const photo = page.getByLabel('Foto', { exact: true });
  await photo.setInputFiles({ name: 'a.gif', mimeType: 'image/gif', buffer: Buffer.from('gif') });
  await expect(page.getByText('La foto debe ser JPG, PNG o WebP')).toBeVisible();
  await nexus.expectAccessible();
  await photo.setInputFiles('public/icons/apple-touch-icon.png');
  await expect(page.getByText('La foto debe ser JPG, PNG o WebP')).toBeHidden();
  await expect(page.getByAltText('Foto del bot').first()).toHaveAttribute(
    'src',
    /^data:image\/jpeg/,
  );

  await name.fill('Avisos de la tienda');
  await expect(page.locator('.chat-preview')).toContainText('Avisos de la tienda');
  const request = page.waitForRequest((one) => one.method() === 'PUT');
  await button(page, 'Guardar').click();
  expect((await request).postDataJSON()).toMatchObject({
    name: 'Avisos de la tienda',
    photo: expect.stringMatching(/^\/9j\//),
  });
  await expect(page.getByText('Perfil guardado')).toBeVisible();

  await page.route(`${API}/profile`, (route) =>
    route.fulfill({
      status: 502,
      json: { code: 'providerRejected', reason: 'quota', retryAfterSeconds: 600 },
    }),
  );
  await button(page, 'Quitar foto').click();
  await button(page, 'Guardar').click();
  await expect(page.getByText(/Telegram limita estos cambios hasta/)).toBeVisible();
  await expect(button(page, 'Guardar')).toBeDisabled();
  await nexus.expectAccessible();
});

test('suggests the soldier when the bot has no photo', async ({ nexus, page }) => {
  await enter(nexus);
  let suggestsPhoto = true;
  let sent: { photo?: string | null } = {};
  await page.route(`${API}/profile`, async (route) => {
    if (route.request().method() === 'PUT') {
      sent = route.request().postDataJSON();
      return route.fulfill({
        status: 502,
        json: { code: 'providerRejected', reason: 'photo' },
      });
    }
    const response = await route.fetch();
    return route.fulfill({ json: { ...(await response.json()), photo: false, suggestsPhoto } });
  });
  await page.goto(BOT);
  await expect(link(page, /Perfil/)).toContainText('Sin foto');
  await expect(page.getByRole('img', { name: 'Sin foto' })).toHaveText('N');
  await link(page, /Perfil/).click();
  await expect(page.getByAltText('Foto del bot').first()).toBeVisible();
  await expect(button(page, 'Usar el soldadito')).toBeHidden();
  await button(page, 'Guardar').click();
  await expect(page.getByText('Telegram no ha aceptado la foto')).toBeVisible();
  expect(sent.photo).toMatch(/^\/9j\//);
  await nexus.expectAccessible();

  await button(page, 'Quitar foto').click();
  await expect(page.getByRole('img', { name: 'Sin foto' }).first()).toHaveText('N');
  await expect(button(page, 'Quitar foto')).toBeHidden();
  await expect(button(page, 'Subir foto')).toBeVisible();
  await nexus.expectAccessible();
  suggestsPhoto = false;
  await page.reload();
  await button(page, 'Usar el soldadito').click();
  await expect(page.getByAltText('Foto del bot').first()).toBeVisible();
});

test('closes the alerts with its own phrases', async ({ nexus, page }) => {
  await enter(nexus);
  const messages = `${API}/messages`;
  await page.route(messages, async (route) => {
    const response = await route.fetch();
    const { phrases, ...others } = await response.json();
    await route.fulfill({
      json: {
        ...others,
        phrases: phrases.map((one: object) => ({ ...one, phrases: null })),
      },
    });
  });
  await page.goto(`${BOT}/messages`);
  await expect(link(page, /Despliegue correcto/)).toContainText('Sin muletilla');
  await nexus.expectAccessible();
  await link(page, /Despliegue correcto/).click();
  const first = page.getByLabel('Muletilla 1', { exact: true });
  await expect(first).toHaveValue('¡Marchando una de {componente}!');
  await says(page, '¡Marchando una de Tienda-API!');
  await button(page, 'Ver otra').click();
  await says(page, 'Otra que sale del horno: v1.31.0.');
  await nexus.expectAccessible();

  await first.fill('Hola {versio}');
  await expect(page.getByText('{versio} no existe')).toBeVisible();
  await expect(button(page, 'Guardar')).toBeDisabled();
  await nexus.expectAccessible();
  await page.getByRole('button', { name: 'Quitar muletilla 1' }).click();
  await expect(first).toBeFocused();
  await button(page, 'Añadir muletilla').click();
  const last = page.getByLabel('Muletilla 3', { exact: true });
  await expect(last).toBeFocused();
  await last.pressSequentially('Listo en ');
  await page.getByRole('button', { name: '{entorno}' }).click();
  await expect(last).toHaveValue('Listo en {entorno}');
  const request = page.waitForRequest((one) => one.method() === 'PUT');
  await button(page, 'Guardar').click();
  expect((await request).postDataJSON().phrases).toEqual([
    'Otra que sale del horno: {version}.',
    'Ya puedes cerrar el portátil, {nombre}.',
    'Listo en {entorno}',
  ]);
  await expect(page.getByText('Muletillas guardadas')).toBeVisible();

  await page.goto(`${BOT}/phrases/approval`);
  await expect(page.getByText('Sin muletillas')).toBeVisible();
  await expect(button(page, 'Guardar')).toBeDisabled();
  await nexus.expectAccessible();
  await page.route(messages, (route) => route.fulfill({ status: 500, json: {} }), { times: 1 });
  await page.reload();
  await expect(page.getByText('No se han podido cargar las muletillas')).toBeVisible();
  await nexus.expectAccessible();
  await button(page, 'Reintentar').click();
  await expect(page.getByText('Sin muletillas')).toBeVisible();
});

test('changes what the bot says', async ({ nexus, page }) => {
  await enter(nexus);
  await page.goto(`${BOT}/messages`);
  await expect(page.getByRole('heading', { name: 'Moderación' })).toBeVisible();
  await nexus.expectAccessible();
  await link(page, /Silencio/).click();
  const text = page.getByLabel('Texto');
  const original = await text.inputValue();
  await text.fill('Hola {nombr}');
  await expect(page.getByText('{nombr} no existe')).toBeVisible();
  await expect(button(page, 'Guardar')).toBeDisabled();
  await nexus.expectAccessible();
  await text.fill('Silencio para ');
  await page.getByRole('button', { name: '{nombre}' }).click();
  await expect(text).toHaveValue('Silencio para {nombre}');
  await expect(text).toBeFocused();
  await says(page, 'Silencio para Lucía');
  await nexus.expectAccessible();
  await button(page, 'Restaurar').click();
  await expect(text).toHaveValue(original);
  await button(page, 'Guardar').click();
  await expect(page.getByText('Mensaje guardado')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Mensajes', level: 1 })).toBeVisible();
});

test('adds, changes and removes a reply', async ({ nexus, page }) => {
  await enter(nexus);
  const command = nexus.name('horario').replaceAll('-', '_').toLowerCase();
  await page.goto(`${BOT}/messages`);
  await page.locator('a:visible', { hasText: 'Añadir respuesta' }).click();
  await expect(button(page, 'Guardar')).toBeDisabled();
  await page.getByLabel('Comando').fill('/start');
  await expect(page.getByText('/start ya existe')).toBeVisible();
  await nexus.expectAccessible();
  await page.getByLabel('Comando').fill(`/${command}`);
  await page.getByLabel('Texto del menú').fill('Horario de la tienda');
  await page.getByLabel('Respuesta', { exact: true }).fill('Abrimos a las 9, {nombre}');
  await says(page, 'Abrimos a las 9, Lucía');
  await nexus.expectAccessible();
  await button(page, 'Guardar').click();
  await expect(page.getByText('Mensaje guardado')).toBeVisible();

  await link(page, new RegExp(command)).click();
  await expect(page.getByLabel('Texto del menú')).toHaveValue('Horario de la tienda');
  await page.getByLabel('Respuesta', { exact: true }).fill('Abrimos a las 10');
  await button(page, 'Guardar').click();
  await expect(link(page, new RegExp(command))).toContainText('Abrimos a las 10');

  await link(page, new RegExp(command)).click();
  await button(page, 'Quitar respuesta').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(`¿Quitar /${command}?`);
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Quitar respuesta' }).click();
  await expect(page.getByText('Respuesta quitada')).toBeVisible();
  await expect(link(page, new RegExp(command))).toHaveCount(0);
});

test('warns, mutes and blocks a person', async ({ nexus, page }) => {
  await enter(nexus);
  const name = await greet(page, nexus);
  await page.goto(`${BOT}/people`);
  await page.getByRole('searchbox').fill(name.toUpperCase());
  await expect(page.locator('.list .row')).toHaveCount(1);
  await expect(link(page, new RegExp(name))).toContainText('1 mensaje hoy');
  await nexus.expectAccessible();
  await link(page, new RegExp(name)).click();
  await expect(page.getByText('Sin avisos ni silencios')).toBeVisible();
  await nexus.expectAccessible();

  await button(page, 'Avisar').click();
  await expect(page.getByText('Aviso enviado')).toBeVisible();
  await expect(page.getByText('Aviso 1 de 2')).toBeVisible();

  await button(page, 'Silenciar').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('radio', { name: '24 horas' })).toBeChecked();
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Silenciar' }).click();
  await expect(page.getByText(`${name}, en silencio 24 horas`)).toBeVisible();
  await expect(page.getByText('Silenciada hasta')).toBeVisible();
  await nexus.expectAccessible();
  await button(page, 'Quitar silencio').click();
  await expect(button(page, 'Avisar')).toBeVisible();

  await button(page, 'Bloquear').click();
  await expect(dialog).toContainText('El bot dejará de responderle.');
  await nexus.expectAccessible();
  await dialog.getByRole('button', { name: 'Bloquear' }).click();
  await expect(page.getByText('Persona bloqueada')).toBeVisible();
  await nexus.expectAccessible();

  await page.goto(`${BOT}/people`);
  await button(page, 'Bloqueadas').click();
  await page.getByRole('searchbox').fill(name);
  await expect(link(page, new RegExp(name))).toContainText('Bloqueada');
  await link(page, new RegExp(name)).click();
  await button(page, 'Desbloquear').click();
  await expect(page.getByText('Bloqueo quitado')).toBeVisible();
});

test('says when there are no people, none match or they fail', async ({ nexus, page }) => {
  await enter(nexus);
  await greet(page, nexus);
  const people = `${API}/people?*`;
  await page.route(people, (route) => route.fulfill({ status: 500, json: {} }), { times: 1 });
  await page.goto(`${BOT}/people`);
  await expect(page.getByText('No se han podido cargar las personas')).toBeVisible();
  await nexus.expectAccessible();
  await button(page, 'Reintentar').click();
  await page.getByRole('searchbox').fill('nadie así');
  await expect(page.getByText('Nadie coincide con «nadie así»')).toBeVisible();
  await nexus.expectAccessible();
  await button(page, 'Borrar búsqueda').click();
  await expect(page.locator('.list .row').first()).toBeVisible();
  await page.route(people, (route) =>
    route.fulfill({
      json: { people: [], total: 0, totals: { all: 0, connected: 0, muted: 0, blocked: 0 } },
    }),
  );
  await page.reload();
  await expect(page.getByText('Nadie ha escrito al bot')).toBeVisible();
  await nexus.expectAccessible();
});

test('changes the limits', async ({ nexus, page }) => {
  await enter(nexus);
  await page.goto(`${BOT}/limits`);
  const messages = page.getByLabel('Mensajes por minuto');
  const original = await messages.inputValue();
  await nexus.expectAccessible();
  await messages.fill('0');
  await expect(page.getByText('Entre 1 y 60')).toBeVisible();
  await expect(button(page, 'Guardar')).toBeDisabled();
  await nexus.expectAccessible();
  await messages.fill(original);
  await page.getByLabel('Olvidar avisos tras').selectOption('90 días');
  await button(page, 'Guardar').click();
  await expect(page.getByText('Límites guardados')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Olvidar avisos tras')).toHaveValue('90 días');
  await page.getByRole('switch', { name: 'Moderación automática' }).click();
  await expect(messages).toBeDisabled();
  await nexus.expectAccessible();
});
