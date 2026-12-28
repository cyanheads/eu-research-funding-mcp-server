/**
 * @fileoverview Reads over `cordis.sqlite` that do not depend on a cohort.
 * @module services/cordis/cordis-store
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { readLoadedDatasets } from '@/services/mirror/loaded-datasets.js';
import { pageOfEntries } from '@/services/reference/reference-page.js';
import { readReferenceEntries } from './cordis-reference.js';
import { readDocuments, searchDocuments } from './document-reads.js';
import { readOrganizationProfile } from './organization-profile.js';
import { identifyProject, lookUpProjects } from './project-records.js';
import { readTopicFunding } from './topic-funding.js';
import type { CordisStore } from './types.js';

/** Creates the store over an open handle. It keeps no state of its own. */
export function createCordisStore(db: SqliteHandle): CordisStore {
  return {
    documents: ({ kinds, project_ids }) => ({
      datasets: readLoadedDatasets(db),
      documents: project_ids.map((id) => readDocuments(db, id, kinds)),
    }),
    fundedByTopic: ({ largest, topics }) => ({
      topics: topics.map((topic) => readTopicFunding(db, topic, largest)),
    }),
    getProjects: ({ projects }) => lookUpProjects(db, projects),
    identifyProjects: ({ projects }) => ({
      projects: projects.map((requested) => ({
        requested,
        project: identifyProject(db, requested),
      })),
    }),
    loaded: () => ({ datasets: readLoadedDatasets(db) }),
    organizationProfile: (args) => ({ profile: readOrganizationProfile(db, args) }),
    reference: ({ topic, ...args }) => pageOfEntries(readReferenceEntries(db, topic), args),
    searchDocuments: (args) => searchDocuments(db, args),
  };
}
