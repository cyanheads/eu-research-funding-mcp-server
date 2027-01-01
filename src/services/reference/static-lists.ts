/**
 * @fileoverview Rows of the reference lists that do not depend on the local copy.
 * @module services/reference/static-lists
 */

import type { ActivityType, Role } from '@/services/cordis/types.js';
import type { MoneyBasis } from '@/services/mirror/types.js';
import { listCountries } from './countries.js';
import type { ReferenceEntry, StaticReferenceTopic } from './types.js';

function entry(code: string, label: string, meaning: string | null): ReferenceEntry {
  return { code, count: null, label, meaning, parent: null };
}

const ROLES: Record<Role, [label: string, meaning: string]> = {
  coordinator: ['Coordinator', 'Leads the project and receives the grant for the others.'],
  participant: ['Participant', 'Takes part under the grant agreement. Every programme has it.'],
  thirdParty: [
    'Third party',
    'Linked to a participant and paid through it. From H2020 on, its share is the net amount on its own row.',
  ],
  associatedPartner: [
    'Associated partner',
    'Takes part, normally without EU money of its own. Horizon Europe only.',
  ],
  partner: ['Partner organization', 'Takes part without a grant of its own. H2020 only.'],
  internationalPartner: [
    'International partner',
    'From outside the EU and without EU money. H2020 only.',
  ],
};

const ACTIVITY_TYPES: Record<ActivityType, [label: string, meaning: string | null]> = {
  HES: [
    'Higher or secondary education',
    'Institutes linked to a university are often registered as REC.',
  ],
  REC: ['Research organization', null],
  PRC: ['Private company', 'Private for-profit, education establishments left out.'],
  PUB: ['Public body', 'Research and education establishments left out.'],
  OTH: ['Other', null],
};

const MONEY_BASES: Record<MoneyBasis, [label: string, meaning: string]> = {
  grant: [
    'Whole grant',
    'In CORDIS, the most the EU committed to the whole project (ecMaxContribution). On the portal, the EU contribution to the project (euContributionAmount).',
  ],
  net: ['Own share', "The organization's own share (netEcContribution). H2020 and Horizon Europe."],
  gross: [
    'Booked share',
    'What the grant books to the participant, with money it passes on to linked third parties (ecContribution). FP6 and FP7.',
  ],
  mixed: [
    'Booked and own shares together',
    'A sum over programmes of both kinds. gross_part_eur and net_part_eur give each part.',
  ],
  not_published: ['Not published', 'No amount in scope is published, so the amount is null.'],
};

function rowsOf(
  texts: Record<string, [label: string, meaning: string | null]>,
): readonly ReferenceEntry[] {
  return Object.entries(texts).map(([code, [label, meaning]]) => entry(code, label, meaning));
}

/** Every fixed list by its topic. */
export const STATIC_LISTS: Record<StaticReferenceTopic, readonly ReferenceEntry[]> = {
  roles: rowsOf(ROLES),
  activity_types: rowsOf(ACTIVITY_TYPES),
  countries: listCountries().map(({ code, iso2, iso3, name }) =>
    entry(code, name, `ISO codes ${iso2} and ${iso3}`),
  ),
  money_fields: [
    ...rowsOf(MONEY_BASES).map((row) => ({ ...row, parent: 'money_basis' })),
    entry(
      'money_basis',
      'What an amount counts',
      'One of grant, net, gross, mixed, or not_published. Amounts on different bases do not add up.',
    ),
    entry(
      'max_eu_contribution_eur',
      'Whole grant of a project',
      'The most the EU committed. Null where none is published.',
    ),
    entry(
      'eu_contribution_eur',
      'EU money on the basis beside it',
      'Commitments, never payments. FP1 to FP5 publish no amount per participant.',
    ),
    entry(
      'published_columns',
      'Both amounts per participant as CORDIS publishes them',
      'Two views of the same money, never added together.',
    ),
    entry(
      'amounts_published',
      'Rows that a sum counts',
      'Beside amounts_in_scope, the rows it would count if every amount were published.',
    ),
    entry(
      'coordinated_grants_total_eur',
      'Whole grants of the projects an organization coordinates',
      'Not what the organization itself received.',
    ),
    entry(
      'total_cost_eur',
      'Cost of the project',
      'EU money and other costs. Null where it is published as 0 or blank.',
    ),
    entry(
      'budget_eur',
      'Budget of a call or topic',
      'What the call text sets. Topics can share one budget, and budget_shared says so. For project calls the budget covers the whole call.',
    ),
    entry('grant_size_eur', 'Size of a grant that a call expects', 'As the call text states it.'),
  ],
  identifiers: [
    entry(
      'grant_number',
      'Grant number',
      'Names a project, such as 101084323. FP7 and later use digits only. Earlier ones can hold letters and leading zeros.',
    ),
    entry('grant_doi', 'Grant DOI', '10.3030/ and the grant number.'),
    entry(
      'pic',
      'Participant Identification Code',
      'Nine digits that name an organization. Published from FP7 on.',
    ),
    entry(
      'select',
      'Name of an organization record',
      'The PIC, or NAME [CC] with the country code for a record without one. Every organization input accepts it.',
    ),
    entry(
      'ror',
      'ROR ID',
      'Names a research organization, as https://ror.org/ and nine characters. Looked up in OpenAIRE.',
    ),
    entry(
      'vat_number',
      'VAT number',
      'Finds an organization, with its country prefix. Never returned.',
    ),
    entry(
      'topic',
      'Topic code',
      'Names an EU topic, such as HORIZON-CL5-2024-D2-01-01. For funded projects, use topic for an exact match or call for a prefix. On a project-run call, topic is the individual call number for euresearch_get_calls.',
    ),
    entry(
      'call',
      'Call code',
      'Names the call that topics belong to. Its start works as a filter.',
    ),
    entry(
      'nuts',
      'NUTS code',
      'Names a region of Europe, such as PT11. Its start covers the wider region.',
    ),
    entry(
      'euroscivoc',
      'EuroSciVoc field',
      'Names a field of science, by its name or a code path such as /23/53.',
    ),
    entry(
      'orcid',
      'ORCID iD',
      'Names a researcher. Only outputs can be searched by it. Pass an iD from author_orcids to author_orcid in euresearch_search_outputs. Check pending associations.',
    ),
    entry(
      'doi',
      'DOI',
      'Names a publication, dataset, or software. Search with query in euresearch_search_outputs and check the identifiers of each hit.',
    ),
  ],
  sources: [
    entry(
      'portal',
      'EU Funding & Tenders Portal',
      'EU and project calls, awards, Commission answers and partner announcements. https://ec.europa.eu/info/funding-tenders/opportunities/portal. © European Union, CC BY 4.0 unless marked otherwise.',
    ),
    entry(
      'cordis_mirror',
      'CORDIS, local copy',
      'Projects, participants, money, deliverables, and reports. https://cordis.europa.eu. © European Union, reuse with credit under Commission Decision 2011/833/EU.',
    ),
    entry(
      'cordis_live',
      'CORDIS, live record',
      'CORDIS project records, deliverables, reports, editorial articles, publications and intellectual property records. Project records may be reused for ten minutes. © European Union, reuse with credit under Commission Decision 2011/833/EU.',
    ),
    entry(
      'openaire',
      'OpenAIRE Graph',
      'Publications, datasets, software, citations, author and organization identifiers, and copy licences. https://graph.openaire.eu. CC BY.',
    ),
    entry('static', 'This server', 'Fixed lists that belong to no source.'),
  ],
};
