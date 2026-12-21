import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const api = 'http://127.0.0.1:8011';
const account = { Authorization: 'Bearer demo-curitiba' };

test('CSV review, route planning and a retried driver proof update the operator dashboard', async ({ page, request }, testInfo) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Operação de entregas' })).toBeVisible();
  await expect(page.getByText('LMD-DEMO-101', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Importar CSV' }).click();
  const identifier = 'E2E-' + randomUUID().slice(0, 8).toUpperCase();
  await page.getByLabel('Arquivo CSV').setInputFiles({
    name: 'fixture.csv', mimeType: 'text/csv',
    buffer: Buffer.from('rastreio,destinatario,logradouro,numero,cidade\n' + identifier +
      ',Pessoa Demo,Rua Exemplo,12,Curitiba\n,Sem Código,Rua Exemplo,12,Curitiba\n'),
  });
  await expect(page.getByText(/Linha 3.*Rastreio ausente/)).toBeVisible();
  await page.getByRole('button', { name: 'Importar linhas válidas' }).click();
  await expect(page.getByText('1 linhas salvas.')).toBeVisible();

  await page.getByRole('button', { name: 'Visão geral' }).click();
  await page.getByRole('button', { name: 'Revisar ' + identifier }).click();
  await expect(page.getByRole('button', { name: 'Confirmar endereço' })).toBeDisabled();
  await page.getByRole('button', { name: 'Buscar endereço' }).click();
  await page.getByRole('button', { name: /Rua Exemplo, Centro/ }).click();
  await page.getByRole('button', { name: 'Confirmar endereço' }).click();
  await expect(page.getByText('Endereço confirmado.')).toBeVisible();
  await page.getByRole('button', { name: 'Planejamento' }).click();
  await page.getByRole('button', { name: 'Calcular sugestão' }).click();
  await expect(page.getByText('Comparação na mesma matriz')).toBeVisible();
  await page.getByRole('button', { name: 'Aplicar sugestão' }).click();
  await expect(page.getByText('Ordem da rota atualizada.')).toBeVisible();
  await page.getByRole('button', { name: 'Visão geral' }).click();

  const route = await (await request.get(api + '/route', { headers: account })).json();
  const target = route.stops.flatMap((stop: { parcels: { id: string; status: string }[] }) => stop.parcels)
    .find((parcel: { id: string }) => parcel.id === 'demo-101');
  expect(target.status).toBe('pending');
  const proofPage = await page.context().newPage();
  await proofPage.setContent('<h1>Comprovante fictício</h1><p>Objeto de demonstração: LMD-DEMO-101</p>');
  const image = await proofPage.locator('body').screenshot({ type: 'jpeg' });
  await proofPage.close();
  const multipart = {
    event: JSON.stringify({ id: randomUUID(), parcelId: target.id, revision: route.planningRevision, status: 'delivered' }),
    photo: { name: 'demo.jpg', mimeType: 'image/jpeg', buffer: image },
  };
  const initial = await request.post(api + '/deliveries', { headers: account, multipart });
  expect(initial.ok()).toBeTruthy();
  const retry = await request.post(api + '/deliveries', { headers: account, multipart });
  expect(await retry.json()).toEqual(await initial.json());
  await expect(page.getByText('Entregue · foto recebida')).toBeVisible({ timeout: 10000 });
  await page.getByRole('button', { name: 'Ver foto' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Fechar comprovante' }).click();

  const screenshotPath = process.env.DEMO_CAPTURE_DIR;
  if (screenshotPath && existsSync(screenshotPath)) {
    await page.screenshot({ path: resolve(screenshotPath, 'painel.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 840 });
    await expect(page.getByRole('heading', { name: 'Operação de entregas' })).toBeVisible();
    await page.screenshot({ path: resolve(screenshotPath, 'painel-mobile.png'), fullPage: true });
  } else {
    await testInfo.attach('painel', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  }
});
