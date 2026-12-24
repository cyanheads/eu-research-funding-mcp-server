/**
 * @fileoverview Proves on the bytes of the finished file that what locates or identifies a person in
 * `organization.csv` is not stored, in whatever table it might have ended up.
 * @module tests/services/cordis/private-data.test
 */

import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PRIVATE_CELLS, projectBundle } from '../../helpers/cordis-bundle.js';
import { createCordisFile } from '../../helpers/cordis-file.js';

it('keeps no street, postcode, coordinates, contact link, or VAT number as published', async () => {
  const file = await createCordisFile();
  const participants = [
    {
      name: 'EXAMPLE UNIVERSITY',
      organisationID: '900000001',
      country: 'BE',
      city: 'Antwerpen',
      vatNumber: 'be 0999.999-999',
      rcn: '7654321',
      organizationURL: 'http://office@example.org',
    },
    { name: 'A PERSON', country: 'FR', vatNumber: 'FR 12 999 999 999' },
    { name: 'N/A', country: 'FR' },
  ];
  const bundle = projectBundle([{ id: '101000001', participants }]);
  for (const text of Object.values(PRIVATE_CELLS))
    expect(bundle['organization.csv']).toContain(text);
  file.loadProjects('HORIZON', bundle);
  file.loadProjects('FP5', [{ id: 'A-1', participants }]);
  // Loading again leaves old pages in the file, which can hold what was deleted.
  file.loadProjects('HORIZON', bundle);
  file.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');

  const stored = readFileSync(file.path).toString('latin1').toLowerCase();
  expect(stored).toContain('antwerpen');
  const { contactForm, geolocation, postCode, street } = PRIVATE_CELLS;
  const latitude = geolocation.split(',')[0] ?? '';
  for (const text of [
    street,
    'invented lane',
    postCode,
    postCode.replace(' ', ''),
    geolocation,
    latitude,
    contactForm,
    'contact-form',
    'office@example.org',
    '7654321',
    'be 0999.999-999',
    'FR 12 999 999 999',
  ]) {
    expect(stored.includes(text.toLowerCase()), text).toBe(false);
  }

  // The number is kept in one column, in the form that a lookup needs.
  const withNumber = Object.entries(file.dump()).flatMap(([table, rows]) =>
    rows.flatMap((row) =>
      Object.entries(row)
        .filter(([, value]) => /999999999/.test(String(value)))
        .map(([column, value]) => `${table}.${column} ${value}`),
    ),
  );
  expect(withNumber).toEqual(['org.vat_key BE0999999999', 'org.vat_key FR12999999999']);
});
