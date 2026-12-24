/**
 * @fileoverview Loads `organization.csv` of a CORDIS bundle: one participation per record, and the
 * organizations behind them, which all programmes share.
 *
 * Some participants are individuals. Street, postcode, coordinates, and the contact link of a record
 * are never read, and a VAT number is only kept as a lookup key.
 * @module services/cordis/load-participations
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { programmeKey, shareOf } from '@/services/mirror/programmes.js';
import type { ProgrammeCode } from '@/services/mirror/types.js';
import { nameKey, organizationKey, vatKey, withoutDigraphs } from '@/services/text/normalize.js';
import { unexpectedFormat } from './load-errors.js';
import { readTable, type SourceRow } from './source-table.js';
import { isNameOfNobody, NO_NAME } from './source-text.js';
import type { ZipArchive } from './zip-reader.js';

const TABLE = 'organization.csv';

const COLUMNS = [
  'projectID',
  'organisationID',
  'vatNumber',
  'name',
  'shortName',
  'SME',
  'activityType',
  'city',
  'country',
  'nutsCode',
  'organizationURL',
  'contentUpdateDate',
  'order',
  'role',
  'ecContribution',
  'netEcContribution',
  'totalCost',
  'endOfParticipation',
] as const;

type OrganizationRow = SourceRow<(typeof COLUMNS)[number]>;

/** What a participation says about where and what its organization is. */
interface ParticipantTraits {
  activityType: string | null;
  city: string | null;
  country: string | null;
  nuts: string | null;
  sme: 0 | 1 | null;
}

interface OrganizationIdentity {
  name: string;
  /** Empty for a participant without a name, so that no name leads to it. */
  nameKey: string;
  /** `org.org_key`. */
  orgKey: string;
  pic: string | null;
}

/** An organization met in this table. */
interface KnownOrganization {
  id: number;
  /** Null while the stored row is the newest. */
  record: OrganizationRecord | null;
  /** Keys of every short name of this table, and those of the stored row. */
  shortKeys: Set<string>;
  stored: StoredOrganization | undefined;
  updated: string;
}

interface StoredOrganization {
  name_key: string;
  org_id: number;
  short_key: string | null;
  short_names: string | null;
  updated: string | null;
}

interface OrganizationRecord {
  identity: OrganizationIdentity;
  shortName: string | null;
  traits: ParticipantTraits;
  vat: string | null;
  website: string | null;
}

/**
 * Loads the participations of a programme and the organizations they name. `projectPks` holds the
 * programme's projects by grant number.
 *
 * The programme's earlier participations, and the organizations only they referred to, have to be
 * gone. Of the records of one organization, the one with the newest `contentUpdateDate` supplies
 * its row in `org`, also over a row stored by another programme. Usual names are kept from all of
 * them, since that of an institution can be in an old record only.
 *
 * Throws `SerializationError`, reason `unexpected_format`, for a table without records.
 */
export function loadParticipations(
  db: SqliteHandle,
  zip: ZipArchive,
  programme: ProgrammeCode,
  projectPks: ReadonlyMap<string, number>,
): void {
  const insertParticipation = db.prepare(
    `INSERT INTO participation (
       pk, project_pk, org_id, role, activity_type, sme, country, city, city_key, nuts,
       net_cents, gross_cents, cost_cents, share_cents, ended, ord
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const keyOf = cached(organizationKey);
  const cityKeyOf = cached(nameKey);
  const organizations = new OrganizationWriter(db, keyOf);

  let count = 0;
  for (const row of readTable(zip, TABLE, COLUMNS)) {
    const pk = programmeKey(programme, count++);
    const projectId = row.required('projectID');
    const projectPk = projectPks.get(projectId);
    if (projectPk === undefined) {
      throw row.unexpected('projectID', `is ${projectId}, which project.csv does not have`);
    }
    const traits = traitsOf(row);
    const orgId = organizations.add(identify(row, traits.country, pk, keyOf), traits, row);
    const gross = row.cents('ecContribution');
    const net = row.cents('netEcContribution');
    insertParticipation.run(
      pk,
      projectPk,
      orgId,
      row.required('role'),
      traits.activityType,
      traits.sme,
      traits.country,
      traits.city,
      (traits.city && cityKeyOf(traits.city)) || null,
      traits.nuts,
      net,
      gross,
      row.centsAboveZero('totalCost'),
      shareOf(programme, gross, net),
      row.flag('endOfParticipation'),
      row.integer('order'),
    );
  }
  if (count === 0) throw unexpectedFormat(`${TABLE} has no participants.`);
  organizations.save();
}

function traitsOf(row: OrganizationRow): ParticipantTraits {
  return {
    activityType: row.firstCode('activityType'),
    city: row.text('city'),
    country: row.firstCode('country'),
    nuts: row.firstCode('nutsCode'),
    sme: row.flag('SME'),
  };
}

/**
 * Who a participant is: the holder of its PIC, else everyone of that name in that country. A
 * participant with neither is an organization of its own, since two of them are not known to be one.
 */
function identify(
  row: OrganizationRow,
  country: string | null,
  participationPk: number,
  keyOf: (text: string) => string,
): OrganizationIdentity {
  const code = row.text('organisationID');
  const pic = code && /^\d{9}$/.test(code) ? code : null;
  const name = row.text('name');
  const key = name === null ? '' : keyOf(name);
  if (pic) return { pic, name: name ?? NO_NAME, nameKey: key, orgKey: pic };
  if (name === null || isNameOfNobody(key)) {
    return { pic, name: name ?? NO_NAME, nameKey: '', orgKey: `u:${participationPk}` };
  }
  return { pic, name, nameKey: key, orgKey: `n:${key}|${country ?? ''}` };
}

/**
 * Whether an older short name is a usual name of the organization, such as `oxford university`: it
 * has several words, one of them also in the legal name. The others are mostly departments, or
 * belong to another partner.
 */
function isUsualName(shortKey: string, legalKey: string): boolean {
  const words = shortKey.split(' ');
  const legal = new Set(legalKey.split(' '));
  return words.length > 1 && words.some((word) => word.length > 2 && legal.has(word));
}

/** Collects the organizations of one table and writes each once. */
class OrganizationWriter {
  readonly #db: SqliteHandle;
  readonly #known = new Map<string, KnownOrganization>();
  readonly #findStored;
  readonly #keyOf: (name: string) => string;
  #nextId: number;

  constructor(db: SqliteHandle, keyOf: (name: string) => string) {
    this.#db = db;
    this.#keyOf = keyOf;
    this.#findStored = db.prepare<StoredOrganization>(
      'SELECT org_id, name_key, short_key, short_names, updated FROM org WHERE org_key = ?',
    );
    const last = db.prepare<{ id: number | null }>('SELECT MAX(org_id) AS id FROM org').get();
    this.#nextId = (last?.id ?? 0) + 1;
  }

  /** Takes note of an organization and returns its `org_id`. */
  add(identity: OrganizationIdentity, traits: ParticipantTraits, row: OrganizationRow): number {
    const updated = row.timestamp('contentUpdateDate') ?? '';
    const shortName = row.text('shortName');
    const known = this.#known.get(identity.orgKey) ?? this.#meet(identity.orgKey);
    if (shortName !== null) known.shortKeys.add(this.#keyOf(shortName));
    const isFirst = known.record === null && known.stored === undefined;
    if (isFirst || updated > known.updated) {
      known.updated = updated;
      known.record = {
        identity,
        shortName,
        traits,
        vat: vatOf(row),
        website: row.website('organizationURL'),
      };
    }
    return known.id;
  }

  #meet(orgKey: string): KnownOrganization {
    const stored = this.#findStored.get(orgKey);
    const known: KnownOrganization = {
      id: stored?.org_id ?? this.#nextId++,
      record: null,
      shortKeys: new Set(stored?.short_names?.split('\n')),
      stored,
      updated: stored?.updated ?? '',
    };
    this.#known.set(orgKey, known);
    return known;
  }

  /** Writes the organizations that are new, or say more than the stored row does. */
  save(): void {
    const deleteOrg = this.#db.prepare('DELETE FROM org WHERE org_id = ?');
    const deleteText = this.#db.prepare('DELETE FROM org_fts WHERE rowid = ?');
    const insertOrg = this.#db.prepare(
      `INSERT INTO org (
         org_id, pic, org_key, name, name_key, identity_key, short_name, short_key, short_names,
         country, city, nuts, activity_type, sme, website, vat_key, updated
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const updateShortNames = this.#db.prepare('UPDATE org SET short_names = ? WHERE org_id = ?');
    const insertText = this.#db.prepare(
      'INSERT INTO org_fts (rowid, name, short_name) VALUES (?, ?, ?)',
    );
    for (const { id, record, shortKeys, stored, updated } of this.#known.values()) {
      /** What a search by words reads beside the legal name. */
      const searchedOf = (newest: string | null, legalKey: string) => {
        const kept = [...shortKeys].filter((key) => key === newest || isUsualName(key, legalKey));
        return kept.join('\n') || null;
      };
      if (!record) {
        if (!stored) continue;
        const searched = searchedOf(stored.short_key, stored.name_key);
        if (searched === stored.short_names) continue;
        updateShortNames.run(searched, id);
        deleteText.run(id);
        if (stored.name_key !== '') insertText.run(id, stored.name_key, searched);
        continue;
      }
      if (stored) {
        deleteOrg.run(id);
        deleteText.run(id);
      }
      const { identity, shortName, traits } = record;
      const isNamed = identity.nameKey !== '';
      const shortKey = (isNamed && shortName && this.#keyOf(shortName)) || null;
      const searched = searchedOf(shortKey, identity.nameKey);
      if (isNamed) insertText.run(id, identity.nameKey, searched);
      insertOrg.run(
        id,
        identity.pic,
        identity.orgKey,
        identity.name,
        identity.nameKey,
        withoutDigraphs(identity.nameKey),
        shortName,
        shortKey,
        searched,
        traits.country,
        traits.city,
        traits.nuts,
        traits.activityType,
        traits.sme,
        record.website,
        record.vat,
        updated || null,
      );
    }
  }
}

/** Lookup key of the VAT number. Null for a text without digits, such as `NOTAPPLICABLE`. */
function vatOf(row: OrganizationRow): string | null {
  const vat = row.text('vatNumber');
  return vat && /\d/.test(vat) ? vatKey(vat) : null;
}

/** Remembers the results of a function of one text, for as long as the returned function is in use. */
function cached(compute: (text: string) => string): (text: string) => string {
  const results = new Map<string, string>();
  return (text) => {
    let result = results.get(text);
    if (result === undefined) {
      result = compute(text);
      results.set(text, result);
    }
    return result;
  };
}
