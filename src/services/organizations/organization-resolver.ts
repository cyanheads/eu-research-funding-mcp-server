/**
 * @fileoverview Finds the organization a caller means, in the local copy and through the names and
 * identifiers that OpenAIRE holds.
 * @module services/organizations/organization-resolver
 */

import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { SqliteHandle, SqlValue } from '@cyanheads/mcp-ts-core/mirror';
import type { ReaderPool } from '@/services/mirror/read-ops.js';
import type { CallScope } from '@/services/mirror/types.js';
import type { OpenAireClient, OpenAireOrganization } from '@/services/openaire/types.js';
import { searchOrganization } from './organization-search.js';
import type {
  OrganizationLookup,
  OrganizationLookupValue,
  OrganizationMatch,
  OrganizationResolution,
  OrganizationResolver,
  ResolvedOrganizations,
} from './types.js';

export interface OrganizationResolverOptions {
  readonly openaire: OpenAireClient;
  readonly reader: ReaderPool;
}

/** The local copy was replaced between two reads, so their keys do not belong together. */
class CopyChanged extends Error {}

/** Creates the resolver. It keeps no state of its own. */
export function createOrganizationResolver({
  openaire,
  reader,
}: OrganizationResolverOptions): OrganizationResolver {
  async function resolveAll(
    inputs: readonly string[],
    call: CallScope,
    client: OpenAireClient,
  ): Promise<ResolvedOrganizations> {
    let revision: number | null = null;
    const lookUp = async (lookups: OrganizationLookup[]) => {
      const answer = await reader.read('cordis.lookupOrganizations', { lookups }, call.signal);
      revision ??= answer.revision;
      if (answer.revision !== revision) throw new CopyChanged();
      return answer.matches;
    };
    const searches = new Map<string, Promise<OrganizationResolution>>();
    for (const input of inputs) {
      if (!searches.has(input)) {
        searches.set(input, searchOrganization(input, { call, lookUp, openaire: client }));
      }
    }
    // Every search ends before an error leaves here, so none runs on without a caller.
    await Promise.allSettled(searches.values());
    const resolutions = await Promise.all(inputs.flatMap((input) => searches.get(input) ?? []));
    revision ??= (await reader.read('cordis.loaded', {}, call.signal)).revision;
    return { resolutions, revision };
  }

  return {
    async resolve(inputs, call) {
      const client = rememberingClient(openaire);
      try {
        return await resolveAll(inputs, call, client);
      } catch (error) {
        if (!(error instanceof CopyChanged)) throw error;
      }
      try {
        return await resolveAll(inputs, call, client);
      } catch (error) {
        if (!(error instanceof CopyChanged)) throw error;
        throw serviceUnavailable('The local copy was replaced while this call read it.', {
          reason: 'mirror_building',
        });
      }
    },
  };
}

/** Asks OpenAIRE for each organization once, also when it fails, so that a second pass costs no time. */
function rememberingClient(client: OpenAireClient): OpenAireClient {
  const answers = new Map<string, Promise<OpenAireOrganization[]>>();
  return {
    searchProducts: (query, request) => client.searchProducts(query, request),
    findOrganizations: (query, request) => {
      const key = JSON.stringify(query);
      const answer = answers.get(key) ?? client.findOrganizations(query, request);
      answers.set(key, answer);
      return answer;
    },
  };
}

const RECORD_COLUMNS =
  'o.org_id, o.pic, o.name, o.name_key, o.short_key, o.country, o.project_count, o.identity_id';

type RecordRow = OrganizationMatch & { identity_id: number };

/** The condition of a lookup with its parameters. An empty key stands for no name, so it finds nothing. */
function conditionOf(lookup: OrganizationLookup): { params: SqlValue[]; where: string } {
  const inList = (column: string, values: readonly string[]) => ({
    where: `${column} IN (SELECT value FROM json_each(?))`,
    params: [JSON.stringify(values.filter((value) => value !== ''))],
  });
  switch (lookup.by) {
    case 'pic':
      return inList('o.pic', lookup.pics);
    case 'vat':
      return inList('o.vat_key', [lookup.vat_key]);
    case 'short_name':
      return inList('o.short_key', lookup.short_keys);
    case 'name': {
      const { params, where } = inList('o.name_key', lookup.name_keys);
      return lookup.country === null
        ? { params, where }
        : { params: [...params, lookup.country], where: `${where} AND o.country = ?` };
    }
    case 'words':
      return {
        where: 'o.org_id IN (SELECT rowid FROM org_fts WHERE org_fts MATCH ?)',
        params: [lookup.match],
      };
  }
}

/**
 * Looks records up in the `org` table, each with the records that make up one identity with it.
 * Synchronous: it runs in a reader worker, inside its transaction.
 */
export function lookupOrganizations(
  db: SqliteHandle,
  { lookups }: { lookups: OrganizationLookup[] },
): OrganizationLookupValue {
  const findJoined = db.prepare<RecordRow>(
    `SELECT ${RECORD_COLUMNS} FROM org o
     WHERE o.identity_id = ? AND o.org_id <> ? ORDER BY o.org_id`,
  );
  const toRecord = ({ identity_id: _identity, ...record }: RecordRow): OrganizationMatch => record;
  return {
    matches: lookups.map((lookup) => {
      const { params, where } = conditionOf(lookup);
      const limit = lookup.by === 'words' ? lookup.limit : -1;
      const rows = db
        .prepare<RecordRow>(
          `SELECT ${RECORD_COLUMNS} FROM org o WHERE ${where}
           ORDER BY o.project_count DESC, o.org_id LIMIT ?`,
        )
        .all(...params, limit);
      return rows.map((row) => ({
        record: toRecord(row),
        joined: findJoined.all(row.identity_id, row.org_id).map(toRecord),
      }));
    }),
  };
}
