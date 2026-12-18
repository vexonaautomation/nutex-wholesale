import './helpers/env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshStore } from './helpers/fixtures.js';
import { updateSettings } from '../services/settingsService.js';
import { getPublicMedia } from '../services/mediaService.js';
import { getCatalog } from '../services/catalogService.js';

// The logo / size chart in Settings point at a Drive file that cannot be read
// (deleted, or no access): the site shows its built-in copy, never an error.

test('logo and size chart missing in Drive: the built-in files are served', async () => {
  const { adminCtx } = await freshStore();
  await updateSettings({ company_logo_file_id: 'gone-logo-file-id-0001', size_chart_file_id: 'gone-chart-file-id-0001' }, adminCtx);
  await getCatalog({ fresh: true });

  const logo = await getPublicMedia('gone-logo-file-id-0001');
  assert.equal(logo.mimeType, 'image/png');
  assert.equal(logo.buffer.subarray(1, 4).toString(), 'PNG');

  const chart = await getPublicMedia('gone-chart-file-id-0001');
  assert.equal(chart.mimeType, 'image/jpeg');
  assert.equal(chart.buffer[0], 0xff);

  // any other file still needs to be a public one
  await assert.rejects(getPublicMedia('some-private-file-id-01'), (e) => e.status === 404 || e.statusCode === 404 || e.code === 'NOT_FOUND');
});
