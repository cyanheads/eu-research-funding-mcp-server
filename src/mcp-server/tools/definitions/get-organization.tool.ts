/**
 * @fileoverview Reads one organization's profile over every framework programme.
 * @module mcp-server/tools/definitions/get-organization.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline, markdown, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import type { OrganizationProfile } from '@/services/cordis/types.js';
import { assertSameCopy, onOneCopy } from '@/services/mirror/one-copy.js';
import { projectProgrammes, projectsDataset, shareBasis } from '@/services/mirror/programmes.js';
import {
  type CallScope,
  type DatasetId,
  type DatasetNeed,
  type EnsuredDatasets,
  PROGRAMME_CODES,
} from '@/services/mirror/types.js';
import { hasNoPic, NONE_WITH_PIC } from '@/services/organizations/organization-errors.js';
import { parseOrganizationInput } from '@/services/organizations/organization-input.js';
import {
  type OrganizationCandidate,
  type OrganizationIdentity,
  type OrganizationLookup,
  type OrganizationResolution,
  organizationSelect,
} from '@/services/organizations/types.js';
import { getServices, startCall } from '@/services/services.js';
import { CONTEXT_FIELDS, CONTEXT_TRAILER, type Source } from '../answer-context.js';
import { fundingColumns } from '../funding-table.js';
import { markdownTable } from '../markdown-table.js';
import {
  centsToEuros,
  countOf,
  FundingSchema,
  formatCount,
  formatEuros,
  formatFunding,
  MoneyBasisSchema,
  toFunding,
} from '../money.js';
import {
  amountCoverageNotice,
  joinedByNameNotice,
  joinNotices,
  listInWords,
  MIXED_BASIS_NOTICE,
  mirrorAsOf,
  pendingScopeNotice,
} from '../notices.js';
import { type OrganizationLinks, readOrganizationLinks } from '../organization-links.js';
import { formatFlag, formatText } from '../project-output.js';

const LATEST_PROJECTS = 10;
const TOP_PARTNERS = 10;

const PROJECT_DATASETS: readonly DatasetId[] = PROGRAMME_CODES.map(projectsDataset);

// --- Output ---

const NamedOrganizationSchema = z.object({
  select: z
    .string()
    .describe(
      'Names exactly this record in any organization input: its PIC, or NAME [CC] without one.',
    ),
  pic: z.string().nullable().describe('PIC. Null for most records before FP7.'),
  name: z.string().describe('Legal name as published.'),
  country: z.string().nullable().describe('EU country code: EL is Greece, UK is Britain.'),
});

const CandidateSchema = NamedOrganizationSchema.extend({
  project_count: z.number().describe('Projects over all loaded programmes.'),
}).describe('One record of an organization.');

const ProfileSchema = z.object({
  ...NamedOrganizationSchema.shape,
  short_name: z.string().nullable().describe('Short name.'),
  city: z.string().nullable().describe('City.'),
  nuts: z.string().nullable().describe('NUTS code of the region.'),
  activity_type: z
    .string()
    .nullable()
    .describe(
      'HES: higher education. REC: research organization. PRC: private company. PUB: public body. OTH: other.',
    ),
  sme: z.boolean().nullable().describe('Whether it is a small or medium-sized enterprise.'),
  website: z.string().nullable().describe('Website.'),
  project_count: z.number().describe('Projects it takes part in, each counted once.'),
  coordinated_count: z.number().describe('Those of them that it coordinates.'),
  funding: FundingSchema.describe("The organization's own shares, over all its projects."),
  related_pics: z
    .array(CandidateSchema)
    .describe(
      'Other PICs that OpenAIRE files under the same institution, which can be separate legal entities of a group. Not counted in this profile.',
    ),
  left_out: z
    .array(CandidateSchema)
    .describe(
      'Other records that fit what was asked for, share a legal or short name with this one, or have a name that OpenAIRE lists for it. Some are early records of the same institution, some are unrelated. Not counted in this profile.',
    ),
  by_programme: z
    .array(
      z
        .object({
          programme: z.string().describe('Framework programme: FP1 to FP7, H2020, or HORIZON.'),
          projects: z.number().describe('Projects.'),
          coordinated: z.number().describe('Projects it coordinates.'),
          funding: FundingSchema.describe('Its shares in this programme.'),
        })
        .describe('One programme.'),
    )
    .describe('Oldest programme first. Those without a project of this organization are left out.'),
  by_role: z
    .array(
      z
        .object({
          role: z
            .string()
            .describe(
              'coordinator, participant, thirdParty (linked to a participant), associatedPartner (takes part without EU money of its own), partner, or internationalPartner.',
            ),
          projects: z
            .number()
            .describe('Projects with this role. One with two roles counts under both.'),
          funding: FundingSchema.describe('Its shares under this role.'),
        })
        .describe('One role.'),
    )
    .describe('Most projects first.'),
  latest_projects: z
    .array(
      z
        .object({
          id: z.string().describe('Grant number, which euresearch_get_projects takes.'),
          acronym: z.string().nullable().describe('Acronym.'),
          title: z.string().describe('Title.'),
          programme: z.string().describe('Framework programme.'),
          role: z.string().describe('Its role, coordinator before any other.'),
          start_date: z.string().nullable().describe('Start date, which can be ahead.'),
          eu_contribution_eur: z
            .number()
            .nullable()
            .describe("The organization's share in euros, not the whole grant."),
          money_basis: MoneyBasisSchema,
        })
        .describe('One project.'),
    )
    .describe('The ten projects with the latest start.'),
  top_partners: z
    .array(
      NamedOrganizationSchema.extend({
        shared_projects: z.number().describe('Projects that both take part in.'),
      }).describe('One partner.'),
    )
    .describe(
      'The ten organizations it shares most projects with. Participants that CORDIS does not name are left out.',
    ),
  identifiers: z
    .object({
      status: z
        .enum(['ok', 'not_linked', 'not_asked', 'unavailable'])
        .describe(
          'ok: at least one is known. not_linked: OpenAIRE holds none. not_asked: this record has neither PIC nor country, so its name can be that of an institution elsewhere. unavailable: OpenAIRE could not be read.',
        ),
      ror: z.array(z.string()).describe('ROR IDs.'),
      isni: z.array(z.string()).describe('ISNIs.'),
      wikidata: z.array(z.string()).describe('Wikidata items.'),
    })
    .describe(
      'Identifiers in other registers, from OpenAIRE. Several of one kind mean that OpenAIRE merges several institutions and does not say which is whose.',
    ),
});

type Profile = z.infer<typeof ProfileSchema>;

// --- Reading ---

interface Found {
  data: EnsuredDatasets;
  resolution: OrganizationResolution;
  revision: number;
}

/** Finds the organization, and waits for all programmes before it is said to be unknown. */
async function findOrganization(input: string, call: CallScope): Promise<Found> {
  const { mirror, organizations } = getServices();
  const findIn = async (need: DatasetNeed): Promise<Found> => {
    const data = await mirror.ensure(need, call);
    const { resolutions, revision } = await organizations.resolve([input], call);
    assertSameCopy({ revision: data.revisions.cordis ?? 0 }, revision);
    const [resolution] = resolutions;
    if (!resolution) throw new Error('The organization was not looked up.');
    return { data, resolution, revision };
  };
  const first = await findIn({ any: PROJECT_DATASETS });
  return first.resolution.outcome === 'not_found' && first.data.pending.length > 0
    ? await findIn({ all: PROJECT_DATASETS })
    : first;
}

interface ProfileReads {
  /** Null when OpenAIRE cannot be read. */
  links: OrganizationLinks | null;
  profile: OrganizationProfile;
}

async function readProfile(
  input: string,
  identity: OrganizationIdentity,
  revision: number,
  call: CallScope,
): Promise<ProfileReads> {
  const { reader } = getServices();
  const { joined_org_ids, org_ids } = identity;
  const lookUp = async (lookups: OrganizationLookup[]) => {
    const answer = await reader.read('cordis.lookupOrganizations', { lookups }, call.signal);
    assertSameCopy(answer, revision);
    return answer.matches;
  };
  const args = { joined_org_ids, org_ids, latest: LATEST_PROJECTS, partners: TOP_PARTNERS };
  const [read, links] = await Promise.all([
    reader.read('cordis.organizationProfile', args, call.signal),
    readOrganizationLinks({ identity, input }, { call, lookUp }),
  ]);
  assertSameCopy(read, revision);
  return { links, profile: read.profile };
}

type IdentifierStatus = Profile['identifiers']['status'];

function identifierStatus(links: OrganizationLinks | null): IdentifierStatus {
  if (links === null) return 'unavailable';
  if (!links.isAsked) return 'not_asked';
  return links.isni.length + links.ror.length + links.wikidata.length > 0 ? 'ok' : 'not_linked';
}

function toProfile(identity: OrganizationIdentity, { links, profile }: ProfileReads): Profile {
  const related = links?.related ?? [];
  const known = new Set(related.map(({ select }) => select));
  const others = new Map(
    [...identity.left_out, ...(links?.named ?? [])].map((other) => [other.select, other]),
  );
  const { isni, ror, wikidata } = links ?? { isni: [], ror: [], wikidata: [] };
  return {
    select: identity.select,
    pic: profile.pic,
    name: profile.name,
    short_name: profile.short_name,
    country: profile.country,
    city: profile.city,
    nuts: profile.nuts,
    activity_type: profile.activity_type,
    sme: profile.sme,
    website: profile.website,
    project_count: profile.project_count,
    coordinated_count: profile.coordinated_count,
    funding: toFunding(profile.funding),
    related_pics: related,
    left_out: [...others.values()]
      .filter(({ select }) => !known.has(select))
      .sort((a, b) => b.project_count - a.project_count),
    by_programme: profile.by_programme.map(({ funding, ...entry }) => ({
      ...entry,
      funding: toFunding(funding),
    })),
    by_role: profile.by_role.map(({ funding, projects, role }) => ({
      role,
      projects,
      funding: toFunding(funding),
    })),
    latest_projects: profile.latest_projects.map(({ share_cents, ...project }) => ({
      ...project,
      eu_contribution_eur: centsToEuros(share_cents),
      money_basis: shareBasis(project.programme, share_cents),
    })),
    top_partners: profile.top_partners.map((partner) => ({
      select: organizationSelect(partner),
      ...partner,
    })),
    identifiers: {
      status: identifierStatus(links),
      ror,
      isni,
      wikidata,
    },
  };
}

// --- Notices and guidance ---

/** Says which records of the institution the figures do not cover, and how to count them too. */
function notCountedNotice({ left_out, related_pics }: Profile): string | null {
  const parts = [
    related_pics.length > 0 &&
      `${countOf(related_pics.length, 'other PIC', 'other PICs')} that OpenAIRE files under this institution (related_pics)`,
    left_out.length > 0 &&
      `${countOf(left_out.length, 'record', 'records')} with a name in common (left_out)`,
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return `The figures leave out ${parts.join(' and ')}. To count those that belong to it as well, pass their select values and this one together in organizations of euresearch_analyze_funding.`;
}

/** Where the later years of a record without a PIC can be. Names the lists that have others in them. */
function noPicNotice({ left_out, related_pics }: Profile): string {
  const lists = [
    ...(related_pics.length > 0 ? ['related_pics'] : []),
    ...(left_out.length > 0 ? ['left_out'] : []),
  ];
  const look = lists.length > 0 ? `look in ${listInWords(lists)}, or ` : '';
  return `This record has no PIC, so it holds little after FP6. If the organization took part later, that is under another record, often with its name in its own language: ${look}search with euresearch_search_organizations and name set to one distinctive word.`;
}

function profileNotices(profile: Profile, { links, ...reads }: ProfileReads): string[] {
  const { identifiers, pic } = profile;
  return [
    joinedByNameNotice(reads.profile.joined_projects),
    notCountedNotice(profile),
    pic === null &&
      identifiers.status === 'ok' &&
      'The identifiers are those of the institution with this name and country in OpenAIRE.',
    identifiers.ror.length > 1 &&
      "OpenAIRE merges several institutions here and does not say which ROR ID is this organization's own.",
    links === null &&
      'OpenAIRE could not be read, so identifiers are missing, and so can be other PICs and names of the institution. Repeat the call in a minute to get them.',
  ].filter((notice) => typeof notice === 'string');
}

const FIND_BY_WORD =
  'Search with euresearch_search_organizations and name set to one distinctive word.';

/** What to try for an organization that is not in the local copy. What was typed is not repeated. */
function unknownGuidance(input: string): string {
  const typed = parseOrganizationInput(input);
  if (typed.kind === 'pic') {
    return typed.pic.startsWith('1')
      ? 'No organization has this number. Nine digits that start with 1 are usually a grant number, which euresearch_get_projects takes.'
      : `No participant in the local copy has this PIC. ${FIND_BY_WORD}`;
  }
  if (typed.kind === 'ror') {
    return `No participant in the local copy was found through this ROR ID. Send the legal name or PIC instead. ${FIND_BY_WORD}`;
  }
  if (!typed.isNumber) return `No participant in the local copy has this name. ${FIND_BY_WORD}`;
  const orGrant = /^\d{4,8}$/.test(typed.name)
    ? ' If it is the grant number of a project, euresearch_get_projects takes it.'
    : '';
  return `No participant in the local copy is published with this number. Send the legal name or PIC instead. ${FIND_BY_WORD}${orGrant}`;
}

function guidanceFor(input: string, resolution: OrganizationResolution): string | null {
  if (resolution.outcome === 'found') return null;
  const listed = resolution.outcome === 'ambiguous' ? resolution.candidates.length : 0;
  return [
    listed > 0
      ? 'Repeat the call with the select value of the organization you mean.'
      : unknownGuidance(input),
    resolution.outcome === 'ambiguous' && hasNoPic(resolution.candidates) ? NONE_WITH_PIC : null,
    listed > 1
      ? 'Several can be records of one institution: euresearch_analyze_funding counts them together when it gets all of them in organizations.'
      : null,
    resolution.outcome === 'ambiguous' && resolution.has_more
      ? `Only ${listed} are listed. euresearch_search_organizations with name finds the others.`
      : null,
    resolution.openaire === 'unavailable'
      ? 'OpenAIRE could not be read, so names that only it knows were not tried.'
      : null,
  ]
    .filter((sentence) => sentence !== null)
    .join(' ');
}

// --- Text ---

const inCode = (text: string) => markdown().inlineCode(text).build();

/** What to pass back, what it stands for, and a count. A `select` without a PIC is name and country. */
function formatOrganization(
  { country, name, pic, select }: z.infer<typeof NamedOrganizationSchema>,
  count: string,
): string {
  const what =
    pic === null
      ? 'no PIC'
      : `${escapeMarkdownInline(name)} (${country ?? 'no country'}), PIC ${escapeMarkdownInline(pic)}`;
  return `- ${inCode(select)}: ${what}, ${count}`;
}

function formatCandidate(candidate: OrganizationCandidate): string {
  return formatOrganization(candidate, countOf(candidate.project_count, 'project', 'projects'));
}

const inEuros = (euros: number | null) => (euros === null ? null : formatEuros(euros));

function section(title: string, lines: string | readonly string[]): string[] {
  const body = typeof lines === 'string' ? lines : lines.join('\n');
  return body === '' ? [] : [`### ${title}\n\n${body}`];
}

function formatIdentifiers({ isni, ror, status, wikidata }: Profile['identifiers']): string {
  const kinds: [string, string[]][] = [
    ['ROR', ror],
    ['ISNI', isni],
    ['Wikidata', wikidata],
  ];
  const known = kinds
    .filter(([, values]) => values.length > 0)
    .map(([kind, values]) => `${kind} ${values.map(escapeMarkdownInline).join(', ')}`);
  const why = {
    ok: 'none',
    not_linked: 'none',
    not_asked: 'not looked up for a name without a country',
    unavailable: 'could not be read',
  }[status];
  return `- Identifiers from OpenAIRE (${status}): ${known.join('; ') || why}`;
}

function formatProfile(profile: Profile): string {
  const { by_programme, by_role, latest_projects, left_out, related_pics, top_partners } = profile;
  const activity = `activity type: ${formatText(profile.activity_type)}; SME: ${formatFlag(profile.sme)}`;
  const website =
    profile.website === null ? 'website: not published' : markdownLink('website', profile.website);
  return [
    `## ${escapeMarkdownInline(profile.name)} (${profile.country ?? 'no country'})`,
    [
      `- **${countOf(profile.project_count, 'project', 'projects')}**, ${formatCount(profile.coordinated_count)} as coordinator`,
      `- EU contribution: ${formatFunding(profile.funding)}`,
      `- PIC: ${profile.pic === null ? 'none, so little after FP6 is in this record' : escapeMarkdownInline(profile.pic)}; pass it to other tools as ${inCode(profile.select)}`,
      `- Short name: ${formatText(profile.short_name)}; ${activity}`,
      `- City: ${formatText(profile.city)}; region: ${formatText(profile.nuts)}; ${website}`,
      formatIdentifiers(profile.identifiers),
    ].join('\n'),
    ...section(
      'By programme',
      markdownTable<Profile['by_programme'][number]>(
        [
          { header: 'Programme', cell: ({ programme }) => programme },
          { header: 'Projects', align: 'right', cell: ({ projects }) => formatCount(projects) },
          {
            header: 'Coordinated',
            align: 'right',
            cell: ({ coordinated }) => formatCount(coordinated),
          },
          ...fundingColumns(by_programme, ({ funding }) => funding),
        ],
        by_programme,
      ),
    ),
    ...section(
      'By role',
      markdownTable<Profile['by_role'][number]>(
        [
          { header: 'Role', cell: ({ role }) => escapeMarkdownInline(role) },
          { header: 'Projects', align: 'right', cell: ({ projects }) => formatCount(projects) },
          ...fundingColumns(by_role, ({ funding }) => funding),
        ],
        by_role,
      ),
    ),
    ...section(
      'Not counted: other PICs that OpenAIRE files under this institution',
      related_pics.map(formatCandidate),
    ),
    ...section(
      'Not counted: records with a name in common, related or not',
      left_out.map(formatCandidate),
    ),
    ...section(
      'Latest projects',
      markdownTable(
        [
          { header: 'Project', cell: ({ id }) => escapeMarkdownInline(id) },
          {
            header: 'Acronym',
            cell: ({ acronym }) => (acronym === null ? null : escapeMarkdownInline(acronym)),
          },
          { header: 'Programme', cell: ({ programme }) => programme },
          { header: 'Role', cell: ({ role }) => escapeMarkdownInline(role) },
          { header: 'Start', cell: ({ start_date }) => start_date },
          {
            header: 'Its EU contribution',
            align: 'right',
            cell: ({ eu_contribution_eur }) => inEuros(eu_contribution_eur),
          },
          { header: 'Basis', cell: ({ money_basis }) => money_basis },
          { header: 'Title', cell: ({ title }) => escapeMarkdownInline(title) },
        ],
        latest_projects,
      ),
    ),
    ...section(
      'Most frequent partners',
      top_partners.map((partner) =>
        formatOrganization(
          partner,
          countOf(partner.shared_projects, 'shared project', 'shared projects'),
        ),
      ),
    ),
  ].join('\n\n');
}

export const getOrganization = tool('euresearch_get_organization', {
  title: 'Get an organization in EU research programmes',
  description:
    "Read one organization's profile across the EU framework programmes, FP1 to Horizon Europe: projects, coordinated projects, and EU contribution by programme and role, latest projects, most frequent partners, and ROR, ISNI, and Wikidata IDs. Takes a legal or short name, PIC, VAT number, or ROR ID. A name that fits several organizations returns candidates to choose from. An institution can have several records, so the profile lists related ones that it does not count. For all projects of an organization use euresearch_search_projects, for its partners on a subject use euresearch_search_organizations with partner_of, and for totals by year, field, or several records together use euresearch_analyze_funding.",
  annotations: { readOnlyHint: true, openWorldHint: true },
  input: z.object({
    organization: z
      .string()
      .min(1)
      .describe(
        'PIC (999993080), legal or short name (Institut Pasteur), name with country (INSTITUT PASTEUR [FR]), VAT number, or ROR ID. A PIC, or a select value from another answer, is never ambiguous.',
      ),
  }),
  output: z.object({
    outcome: z
      .enum(['found', 'ambiguous', 'not_found'])
      .describe(
        'found: see organization. ambiguous: see candidates. not_found: see guidance. The last two are answers, not failures.',
      ),
    guidance: z.string().nullable().describe('What to do next when nothing was found for certain.'),
    candidates: z
      .array(CandidateSchema)
      .describe('Up to ten organizations it can be, most projects first. Empty unless ambiguous.'),
    organization: ProfileSchema.nullable().describe('The profile. Null unless found.'),
  }),
  enrichment: {
    notice: CONTEXT_FIELDS.notice,
    source: CONTEXT_FIELDS.source,
    mirror_as_of: CONTEXT_FIELDS.mirror_as_of,
  },
  enrichmentTrailer: {
    notice: CONTEXT_TRAILER.notice,
    source: CONTEXT_TRAILER.source,
    mirror_as_of: CONTEXT_TRAILER.mirror_as_of,
  },
  errors: [
    {
      reason: 'mirror_building',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'A needed dataset is still loading after the wait. loaded and loading name the datasets.',
      retryable: true,
      thrownBy: 'service',
      recovery:
        'Repeat this call in 30 seconds. Progress is in euresearch_list_reference with topic coverage.',
    },
    {
      reason: 'mirror_failed',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The last build of a needed dataset failed and no earlier copy exists.',
      retryable: true,
      thrownBy: 'service',
      recovery:
        'See euresearch_list_reference with topic coverage for the cause and the next attempt.',
    },
    {
      reason: 'mirror_unavailable',
      code: JsonRpcErrorCode.ConfigurationError,
      when: 'The SQLite driver or mirror directory cannot be used.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'This server has no local copy, and only its operator can fix that. Use euresearch_get_projects with a grant number, euresearch_get_calls with a topic code, or euresearch_search_outputs.',
    },
    {
      reason: 'openaire_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'A ROR ID was sent and OpenAIRE, which resolves it, could not be read.',
      retryable: true,
      thrownBy: 'service',
      recovery: 'Name the organization by its legal name or PIC instead of the ROR ID.',
    },
    {
      reason: 'query_too_long',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The first 32 words of the name are over 500 characters.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Send the name alone, 500 characters at most, or the PIC.',
    },
  ],

  async handler(input, ctx) {
    const call = startCall(ctx);
    const { data, profile, reads, resolution } = await onOneCopy(async () => {
      const found = await findOrganization(input.organization, call);
      if (found.resolution.outcome !== 'found') return { ...found, profile: null, reads: null };
      const { identity } = found.resolution;
      const reads = await readProfile(input.organization, identity, found.revision, call);
      return { ...found, profile: toProfile(identity, reads), reads };
    });

    const hasOpenAire = resolution.openaire === 'used' || Boolean(reads?.links?.isAsked);
    const source: Source[] = ['cordis_mirror', ...(hasOpenAire ? (['openaire'] as const) : [])];
    ctx.enrich({
      notice: joinNotices({
        scope: [
          pendingScopeNotice(projectProgrammes(data.pending)),
          profile?.pic === null ? noPicNotice(profile) : null,
        ],
        ...(profile &&
          reads && {
            money: [
              amountCoverageNotice('share', reads.profile.coverage),
              profile.funding.money_basis === 'mixed' ? MIXED_BASIS_NOTICE : null,
            ],
            filters: profileNotices(profile, reads),
          }),
      }),
      source,
      mirror_as_of: mirrorAsOf(data.loaded),
    });
    ctx.log.info('Looked up an organization.', {
      outcome: resolution.outcome,
      projects: profile?.project_count ?? null,
      identifiers: profile?.identifiers.status ?? null,
    });
    return {
      outcome: resolution.outcome,
      guidance: guidanceFor(input.organization, resolution),
      candidates: resolution.outcome === 'ambiguous' ? resolution.candidates : [],
      organization: profile,
    };
  },

  format: ({ candidates, guidance, organization, outcome }) => [
    {
      type: 'text',
      text: [
        `**Outcome:** ${outcome}`,
        ...(guidance === null ? [] : [escapeMarkdownInline(guidance)]),
        ...(candidates.length > 0 ? [candidates.map(formatCandidate).join('\n')] : []),
        ...(organization === null ? [] : [formatProfile(organization)]),
      ].join('\n\n'),
    },
  ],
});
