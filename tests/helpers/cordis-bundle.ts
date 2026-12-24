/**
 * @fileoverview Bundles of CORDIS built from records: archives with the file names, columns, and
 * quoting of the real ones.
 *
 * A record is an object whose keys are the column names of CORDIS. A column that a record leaves out
 * is blank, as CORDIS leaves it for a value it does not publish.
 *
 * ```ts
 * const files = projectBundle([
 *   {
 *     id: '101000001',
 *     title: 'Invented cells',
 *     ecMaxContribution: '1000000',
 *     parts: [['HORIZON.2.5', 'Climate', true]],
 *     participants: [{ name: 'EXAMPLE UNIVERSITY', country: 'BE', netEcContribution: '1000000' }],
 *   },
 * ]);
 * ```
 *
 * Every participant also gets a street, a postcode, coordinates, and a contact link, which no table
 * may hold. {@link PRIVATE_CELLS} has them.
 * @module tests/helpers/cordis-bundle
 */

import type { ArchiveFiles } from './zip-file.js';

const PROJECT_COLUMNS = [
  'id',
  'acronym',
  'status',
  'title',
  'startDate',
  'endDate',
  'terminationDate',
  'totalCost',
  'ecMaxContribution',
  'topics',
  'ecSignatureDate',
  'frameworkProgramme',
  'masterCall',
  'subCall',
  'fundingScheme',
  'nature',
  'objective',
  'contentUpdateDate',
  'rcn',
  'grantDoi',
  'keywords',
  'Human-validated',
  'legalBasis',
] as const;

const ORGANIZATION_COLUMNS = [
  'projectID',
  'projectAcronym',
  'organisationID',
  'vatNumber',
  'name',
  'shortName',
  'SME',
  'activityType',
  'street',
  'postCode',
  'city',
  'country',
  'nutsCode',
  'geolocation',
  'organizationURL',
  'contactForm',
  'contentUpdateDate',
  'rcn',
  'order',
  'role',
  'ecContribution',
  'netEcContribution',
  'totalCost',
  'endOfParticipation',
  'active',
] as const;

const PART_COLUMNS = ['legalBasis', 'title', 'uniqueProgrammePart', 'projectID'] as const;
const TOPIC_COLUMNS = ['topic', 'title', 'projectID'] as const;
const FIELD_COLUMNS = [
  'euroSciVocCode',
  'euroSciVocPath',
  'euroSciVocTitle',
  'euroSciVocDescription',
  'projectID',
] as const;
const PRIORITY_COLUMNS = [
  'ai',
  'biodiversity',
  'cleanAir',
  'climate',
  'digitalAgenda',
  'projectID',
] as const;
const LINK_COLUMNS = ['physUrl', 'id', 'type', 'projectID'] as const;
const DELIVERABLE_COLUMNS = [
  'deliverableType',
  'description',
  'url',
  'projectID',
  'projectAcronym',
  'contentUpdateDate',
  'rcn',
  'collection',
] as const;

type Cells<Column extends string> = Readonly<Partial<Record<Column, string>>>;

/** One record of `organization.csv`. The first participant of a project is its coordinator. */
export type SourceParticipant = Cells<(typeof ORGANIZATION_COLUMNS)[number]>;

/** A programme part with its title, and whether the project is flagged as filed under it. */
export type SourcePart = readonly [code: string, title: string, isUnique?: boolean];

/** One record of `project.csv` with those of the other tables that name it. */
export interface SourceProject
  extends Omit<Cells<(typeof PROJECT_COLUMNS)[number]>, 'id' | 'topics'> {
  /** Codes and paths of EuroSciVoc, such as `/23/53` and `natural sciences/chemical sciences`. */
  fields?: readonly (readonly [code: string, path: string])[];
  id: string;
  participants?: readonly SourceParticipant[];
  parts?: readonly SourcePart[];
  /** Weights by the name of the priority's column. */
  priorities?: Cells<Exclude<(typeof PRIORITY_COLUMNS)[number], 'projectID'>>;
  topics?: readonly (readonly [code: string, title: string])[];
}

/** One record of `projectDeliverables.csv`. */
export type SourceDeliverable = Cells<(typeof DELIVERABLE_COLUMNS)[number]>;

/** A file to put in place of the one that was built, or null to leave it out. */
export type FileChanges = Readonly<Record<string, string | Uint8Array | null>>;

/** What a participant's record says about where and who it is, and no table may hold. */
export const PRIVATE_CELLS = {
  street: 'INVENTED LANE 12, DOOR 3',
  postCode: 'ZX9 8YW',
  geolocation: '51.234567,4.987654',
  contactForm: 'https://ec.europa.eu/info/funding-tenders/contact-form/project/900000001/1',
} as const;

/**
 * A text as CORDIS writes some fields: within a second pair of quotes, with its own quotes doubled.
 * Other fields hold their quotes as they are, which is how the builders write a value.
 */
export function quotedTwice(text: string): string {
  return `"${text.replaceAll('"', '""')}"`;
}

/** A table: a line of column names and one line per record, each field between quotes. */
export function csvOf<Column extends string>(
  columns: readonly Column[],
  records: readonly Cells<Column>[],
): string {
  const lines = records.map((cells) => columns.map((column) => cells[column] ?? ''));
  return [columns, ...lines].map((line) => `"${line.join('";"')}"\n`).join('');
}

function withChanges(files: ArchiveFiles, changes: FileChanges): ArchiveFiles {
  const all: FileChanges = { ...files, ...changes };
  return Object.fromEntries(
    Object.entries(all).flatMap(([path, content]) => (content === null ? [] : [[path, content]])),
  );
}

/** The part and the participant of a project that names none. In CORDIS every project has both. */
const DEFAULT_PART: SourcePart = ['EXAMPLE-1', 'Example part'];
const DEFAULT_PARTICIPANT: SourceParticipant = { name: 'EXAMPLE UNIVERSITY', country: 'BE' };

/** Files that every bundle holds and no loader reads. */
const DOCUMENTATION = { 'documentation.zip': Uint8Array.from([0x50, 0x4b, 0x05, 0x06]) };

/**
 * The files of a bundle of projects, `cordis-<programme>projects-csv.zip`. A project that says
 * nothing of its parts is filed under `EXAMPLE-1`, and one that says nothing of its participants has
 * EXAMPLE UNIVERSITY in Belgium. The tables of topics, fields, and priorities are left out when no
 * project has any.
 */
export function projectBundle(
  projects: readonly SourceProject[],
  changes: FileChanges = {},
): ArchiveFiles {
  const ofEach = <T>(read: (project: SourceProject) => readonly T[] | undefined) =>
    projects.flatMap((project) =>
      (read(project) ?? []).map((item, index) => ({ projectID: project.id, item, index })),
    );
  const participants = ofEach((project) => project.participants ?? [DEFAULT_PARTICIPANT]);
  const parts = ofEach((project) => project.parts ?? [DEFAULT_PART]);
  const topics = ofEach((project) => project.topics);
  const fields = ofEach((project) => project.fields);
  // CORDIS has one record per priority, with the columns of the others blank.
  const priorities = ofEach(({ priorities: weights }) => Object.entries(weights ?? {}));
  const files: Record<string, string | Uint8Array> = {
    'organization.csv': csvOf(
      ORGANIZATION_COLUMNS,
      participants.map(({ projectID, item, index }) => ({
        ...PRIVATE_CELLS,
        projectID,
        role: index === 0 ? 'coordinator' : 'participant',
        order: String(index + 1),
        ...item,
      })),
    ),
    'legalBasis.csv': csvOf(
      PART_COLUMNS,
      parts.map(({ projectID, item: [legalBasis, title, isUnique] }) => ({
        projectID,
        legalBasis,
        title,
        uniqueProgrammePart: isUnique ? 'true' : '',
      })),
    ),
    'webLink.csv': csvOf(LINK_COLUMNS, []),
    'project.csv': csvOf(
      PROJECT_COLUMNS,
      projects.map(({ topics: codes = [], ...cells }) => ({
        title: `Project ${cells.id}`,
        ...cells,
        topics: codes.map(([code]) => code).join(';'),
      })),
    ),
    ...DOCUMENTATION,
  };
  if (topics.length > 0) {
    files['topics.csv'] = csvOf(
      TOPIC_COLUMNS,
      topics.map(({ projectID, item: [topic, title] }) => ({ projectID, topic, title })),
    );
  }
  if (fields.length > 0) {
    files['euroSciVoc.csv'] = csvOf(
      FIELD_COLUMNS,
      fields.map(({ projectID, item: [euroSciVocCode, euroSciVocPath] }) => ({
        projectID,
        euroSciVocCode,
        euroSciVocPath,
        euroSciVocTitle: euroSciVocPath.split('/').at(-1) ?? '',
      })),
    );
  }
  if (priorities.length > 0) {
    files['policyPriorities.csv'] = csvOf(
      PRIORITY_COLUMNS,
      priorities.map(({ projectID, item: [priority, weight] }) => ({
        projectID,
        [priority]: weight,
      })),
    );
  }
  return withChanges(files, changes);
}

/** The files of a bundle of deliverables, `cordis-<programme>projectDeliverables-csv.zip`. */
export function deliverableBundle(
  deliverables: readonly SourceDeliverable[],
  changes: FileChanges = {},
): ArchiveFiles {
  const files = {
    'projectDeliverables.csv': csvOf(DELIVERABLE_COLUMNS, deliverables),
    ...DOCUMENTATION,
  };
  return withChanges(files, changes);
}

/** A report on a project. Fields that CORDIS leaves out for FP6 and FP7 can be left out here. */
export interface SourceReport {
  finalResults?: string;
  periodFrom?: string;
  periodTo?: string;
  projectId: string;
  summary?: string;
  title: string;
  workPerformed?: string;
}

/** The content of one report file, with associations of the project's report as CORDIS lists them. */
export function reportFile({ projectId, ...texts }: SourceReport): object {
  return {
    contenttype: 'result',
    language: 'en',
    rcn: '46609',
    id: `${projectId}_PS`,
    ...texts,
    relations: {
      associations: [
        { contenttype: 'article', id: '87991-invented-article', title: 'An invented article' },
        { contenttype: 'organization', rcn: '3142184', legalName: 'EXAMPLE UNIVERSITY' },
        { contenttype: 'project', id: projectId, rcn: '75361', acronym: 'INVENT' },
      ],
    },
  };
}

/** The files of a bundle of reports, `cordis-<programme>reports-json.zip`: one per report. */
export function reportBundle(
  reports: readonly SourceReport[],
  changes: FileChanges = {},
): ArchiveFiles {
  const files = Object.fromEntries(
    reports.map((report, index) => [
      `result-rcn-${1000 + index}_en.json`,
      JSON.stringify(reportFile(report)),
    ]),
  );
  return withChanges(files, changes);
}
