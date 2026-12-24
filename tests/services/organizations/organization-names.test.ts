/**
 * @fileoverview Tests for finding the organization that a name or an identifier means: which records
 * a typed text leads to, when it is not clear which one is meant, and what is said of the others.
 * @module tests/services/organizations/organization-names.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProgrammeCode } from '@/services/mirror/types.js';
import { organizationError } from '@/services/organizations/organization-errors.js';
import type {
  OrganizationCandidate,
  OrganizationIdentity,
  OrganizationResolution,
} from '@/services/organizations/types.js';
import type { SourceParticipant } from '../../helpers/cordis-bundle.js';
import { organizationsOver } from '../../helpers/fake-openaire.js';
import {
  projectsWith,
  type TypedFiltersResolver,
  typedFiltersOver,
} from '../../helpers/typed-filters.js';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00Z') });
});

afterEach(() => {
  vi.useRealTimers();
});

type Counts = (readonly [participant: SourceParticipant, projects: number])[];

/** An organization with a PIC that ends in this number, as FP7 and later programmes list it. */
const withPic = (
  last: number,
  name: string,
  country: string,
  more: SourceParticipant = {},
): SourceParticipant => ({
  organisationID: String(900_000_000 + last),
  name,
  country,
  ...more,
});

/** A file with organizations that have so many projects each: `early` ones in FP5, the others in H2020. */
function over(
  { early = [], late = [] }: { early?: Counts; late?: Counts },
  openaire?: Parameters<typeof typedFiltersOver>[1],
): Promise<TypedFiltersResolver> {
  const projects: [ProgrammeCode, Counts][] = [
    ['FP5', early],
    ['H2020', late],
  ];
  return typedFiltersOver(
    Object.fromEntries(
      projects
        .filter(([, counts]) => counts.length > 0)
        .map(([programme, counts]) => [programme, projectsWith(programme, ...counts)]),
    ),
    openaire,
  );
}

/** OpenAIRE without any record. */
const NOBODY = { openaire: organizationsOver([]) };

const candidate = (
  select: string,
  name: string,
  country: string | null,
  project_count: number,
): OrganizationCandidate => ({
  select,
  name,
  country,
  project_count,
  pic: /^\d{9}$/.test(select) ? select : null,
});

function identityOf(resolution: OrganizationResolution | undefined): OrganizationIdentity {
  if (resolution?.outcome !== 'found') {
    throw new Error(`Expected an organization, and got ${JSON.stringify(resolution)}.`);
  }
  return resolution.identity;
}

function candidatesOf(resolution: OrganizationResolution | undefined): OrganizationCandidate[] {
  if (resolution?.outcome !== 'ambiguous') {
    throw new Error(`Expected candidates, and got ${JSON.stringify(resolution)}.`);
  }
  return resolution.candidates;
}

async function resolveOne(
  resolver: TypedFiltersResolver,
  input: string,
): Promise<OrganizationResolution> {
  const [resolution, ...others] = await resolver.organizations([input]);
  expect(others).toEqual([]);
  if (!resolution) throw new Error('There is no resolution.');
  return resolution;
}

/** Expects that a text is unclear between these, in this order. */
async function expectChoice(
  resolver: TypedFiltersResolver,
  input: string,
  candidates: OrganizationCandidate[],
): Promise<void> {
  expect(candidatesOf(await resolveOne(resolver, input))).toEqual(candidates);
}

const UNIVERSITY = {
  name: 'UNIVERSITÉ DE L’EXEMPLE',
  shortName: 'UDX',
  country: 'BE',
  vatNumber: 'BE 0999.999.999',
};

describe('one organization with an early record', () => {
  const file = () =>
    over({
      early: [[{ name: 'Universite de l-Exemple', country: 'BE' }, 3]],
      late: [
        [withPic(1, UNIVERSITY.name, 'BE', UNIVERSITY), 2],
        [withPic(2, 'OTHER UNIVERSITY', 'BE'), 1],
      ],
    });

  it.each([
    ['its PIC', '900000001'],
    ['its PIC with its label', 'PIC 900000001'],
    ['its name', 'UNIVERSITÉ DE L’EXEMPLE'],
    ['its name in small letters and with a straight apostrophe', "université de l'exemple"],
    ['its name with accents as marks of their own', 'Université de l’Exemple'.normalize('NFD')],
    ['its name without accents, between curly quotes', '“Universite de l’Exemple”'],
    ['its name with an en dash', 'Universite de l–Exemple'],
    ['its name and country', 'Université de l’Exemple [Belgium]'],
    ['its short name', 'udx'],
    ['its VAT number', 'VAT BE0999999999'],
  ])('is found by %s, with all its records', async (_, input) => {
    const resolver = await file();
    const [early, main] = ['n:universite de l exemple|BE', '900000001'].map((key) =>
      resolver.file.value('SELECT org_id FROM org WHERE org_key = ?', key),
    );
    expect(await resolveOne(resolver, input)).toEqual({
      outcome: 'found',
      requested: input,
      openaire: 'not_needed',
      identity: {
        name: UNIVERSITY.name,
        country: 'BE',
        pic: '900000001',
        select: '900000001',
        org_ids: [early, main].toSorted((a, b) => Number(a) - Number(b)),
        joined_org_ids: [early],
        left_out: [],
      },
    });
  });

  it('is one of several that a call names, each answered in its place', async () => {
    const resolver = await file();
    const inputs = ['Other University', 'UDX', '900000009', 'Other University'];
    const resolutions = await resolver.organizations(inputs);
    expect(resolutions.map(({ requested }) => requested)).toEqual(inputs);
    expect(resolutions.map(({ outcome }) => outcome)).toEqual([
      'found',
      'found',
      'not_found',
      'found',
    ]);
    expect(identityOf(resolutions[1]).pic).toBe('900000001');
    expect(resolutions[3]).toEqual(resolutions[0]);
  });
});

describe('a text that names no organization', () => {
  it.each([
    ['an unknown PIC', '900000009'],
    ['no letter or digit', '“–”'],
    ['the form of a VAT number', 'BE 0888.888.888'],
    ['the form of another number', '0888 888 888'],
    ['a number and a country', '0888888888 [BE]'],
  ])('is answered without OpenAIRE for %s', async (_, input) => {
    const resolver = await over({
      late: [[withPic(1, 'EXAMPLE UNIVERSITY', 'BE', UNIVERSITY), 1]],
    });
    expect(await resolveOne(resolver, input)).toEqual({
      outcome: 'not_found',
      requested: input,
      openaire: 'not_needed',
    });
  });

  it('is looked for in OpenAIRE when it can be a name', async () => {
    const resolver = await over({ late: [[withPic(1, 'EXAMPLE UNIVERSITY', 'BE'), 1]] }, NOBODY);
    expect(await resolveOne(resolver, 'Unheard Institute')).toEqual({
      outcome: 'not_found',
      requested: 'Unheard Institute',
      openaire: 'used',
    });
    expect(resolver.asked).toEqual(['Unheard Institute']);
  });

  it('gives those that have all of its words to choose from, even a single one', async () => {
    const resolver = await over(
      {
        late: [
          [withPic(1, 'EXAMPLE UNIVERSITY OF ARTS', 'BE'), 1],
          [withPic(2, 'EXAMPLE UNIVERSITY', 'BE'), 3],
        ],
      },
      NOBODY,
    );
    await expectChoice(resolver, 'arts example', [
      candidate('900000001', 'EXAMPLE UNIVERSITY OF ARTS', 'BE', 1),
    ]);
  });
});

describe('a VAT number of two organizations', () => {
  const sharing = (projects: number) => {
    const vatNumber = 'BE0999999999';
    return over({
      late: [
        [withPic(1, 'EXAMPLE FACULTY', 'BE', { vatNumber }), 2],
        [withPic(2, 'EXAMPLE UNIVERSITY', 'BE', { vatNumber: 'BE 0999.999.999' }), projects],
      ],
    });
  };

  it('is unclear, and is not in the answer', async () => {
    const resolver = await sharing(20);
    await expectChoice(resolver, 'BE 0999 999 999', [
      candidate('900000002', 'EXAMPLE UNIVERSITY', 'BE', 20),
      candidate('900000001', 'EXAMPLE FACULTY', 'BE', 2),
    ]);
  });

  it('means the one beside which the other is a leftover', async () => {
    expect(identityOf(await resolveOne(await sharing(21), 'BE0999999999'))).toMatchObject({
      pic: '900000002',
      left_out: [candidate('900000001', 'EXAMPLE FACULTY', 'BE', 2)],
    });
  });
});

describe('a name with an ampersand', () => {
  it.each(['Science & Arts College', 'SCIENCE&ARTS COLLEGE', 'Science\u00a0&\u00a0Arts College'])(
    'finds the record that spells it out, typed as %j',
    async (input) => {
      const resolver = await over({
        late: [[withPic(1, 'SCIENCE AND ARTS COLLEGE', 'IE'), 1]],
      });
      expect(identityOf(await resolveOne(resolver, input)).pic).toBe('900000001');
    },
  );

  it('finds the record that has one, typed with the word', async () => {
    const resolver = await over({ late: [[withPic(1, 'SCIENCE & ARTS COLLEGE', 'IE'), 1]] });
    const resolution = await resolveOne(resolver, 'Science and Arts College');
    expect(identityOf(resolution).pic).toBe('900000001');
  });

  it('leads to the main record, which the other spelling is joined to', async () => {
    const resolver = await over({
      early: [[{ name: 'Science & Arts College', country: 'IE' }, 2]],
      late: [[withPic(1, 'SCIENCE AND ARTS COLLEGE', 'IE'), 21]],
    });
    expect(identityOf(await resolveOne(resolver, 'Science & Arts College'))).toMatchObject({
      pic: '900000001',
      joined_org_ids: [expect.any(Number)],
      left_out: [],
    });
  });

  it('is one record with the name that spells it out', async () => {
    const resolver = await over({
      early: [
        [{ name: 'Science & Arts College', country: 'IE' }, 2],
        [{ name: 'Science and Arts College', country: 'IE' }, 1],
      ],
    });
    const [one, other] = await resolver.organizations([
      'Science & Arts College [IE]',
      'Science and Arts College [IE]',
    ]);
    expect(identityOf(one).org_ids).toHaveLength(1);
    expect(identityOf(other).org_ids).toEqual(identityOf(one).org_ids);
  });
});

describe('an exact name whose only record has no PIC', () => {
  const EARLY = { name: 'University of Example', shortName: 'UEX', country: 'FI' };
  const EARLY_CHOICE = candidate('University of Example [FI]', 'University of Example', 'FI', 2);

  it('is that record when nothing else is like it, and OpenAIRE knows no other name', async () => {
    const resolver = await over(
      {
        early: [[EARLY, 2]],
        late: [
          [withPic(1, 'EXAMPLE INSTITUTE', 'FI'), 30],
          // In another country, neither the short name nor the words say anything.
          [withPic(2, 'EXAMPLE UNIVERSITY OF MINES', 'SE', { shortName: 'UEX' }), 5],
        ],
      },
      NOBODY,
    );
    const resolution = await resolveOne(resolver, 'University of Example');
    expect(resolution.openaire).toBe('used');
    expect(identityOf(resolution)).toMatchObject({ pic: null, left_out: [] });
    expect(resolver.asked).toEqual(['University of Example']);
  });

  it('is unclear beside a main record of the same short name', async () => {
    const resolver = await over(
      {
        early: [[EARLY, 2]],
        late: [[withPic(1, 'ESIMERKIN YLIOPISTO', 'FI', { shortName: 'uex' }), 30]],
      },
      NOBODY,
    );
    await expectChoice(resolver, 'University of Example', [
      candidate('900000001', 'ESIMERKIN YLIOPISTO', 'FI', 30),
      EARLY_CHOICE,
    ]);
  });

  it('is unclear beside a main record that has all of its words', async () => {
    const resolver = await over(
      {
        early: [[EARLY, 2]],
        late: [[withPic(1, 'ESIMERKIN YLIOPISTO - EXAMPLE UNIVERSITY OF FINLAND', 'FI'), 1]],
      },
      NOBODY,
    );
    await expectChoice(resolver, 'University of Example', [
      EARLY_CHOICE,
      candidate('900000001', 'ESIMERKIN YLIOPISTO - EXAMPLE UNIVERSITY OF FINLAND', 'FI', 1),
    ]);
  });

  /**
   * As Imperial College is filed: an early record under its usual name, another under its legal name
   * with an `&`, both of one short name, and the main record with `AND` and without a short name.
   */
  it('is unclear beside a main record that one with its short name is joined to', async () => {
    const early = (name: string) => ({ name, shortName: 'EXCOL', country: 'UK' });
    const legal = 'EXAMPLE COLLEGE OF SCIENCE, TECHNOLOGY & MEDICINE';
    const main = 'EXAMPLE COLLEGE OF SCIENCE TECHNOLOGY AND MEDICINE';
    const resolver = await over(
      {
        early: [
          [early('Example College London'), 4],
          [early(legal), 3],
        ],
        late: [[withPic(1, main, 'UK'), 50]],
      },
      NOBODY,
    );
    await expectChoice(resolver, 'Example College London', [
      candidate('900000001', main, 'UK', 53),
      candidate('Example College London [UK]', 'Example College London', 'UK', 4),
    ]);
    expect(identityOf(await resolveOne(resolver, legal))).toMatchObject({ pic: '900000001' });
  });

  /** As CORDIS has `IMPERIAL COLLEGE LONDON`: once, as the short name of a record that is `ICL` now. */
  it('is unclear beside a main record that once had it as a short name', async () => {
    const main = 'EXAMPLE COLLEGE OF SCIENCE TECHNOLOGY AND MEDICINE';
    const legal = (shortName: string, year: number) => ({
      name: 'EXAMPLE COLLEGE OF SCIENCE, TECHNOLOGY AND MEDICINE',
      shortName,
      country: 'UK',
      contentUpdateDate: `${year}-05-01 09:00:00`,
    });
    const resolver = await over(
      {
        early: [
          [{ name: 'Example College London', country: 'UK' }, 4],
          [legal('Example College London', 2010), 1],
          [legal('ECL', 2024), 2],
        ],
        late: [[withPic(1, main, 'UK'), 50]],
      },
      NOBODY,
    );
    await expectChoice(resolver, 'Example College London', [
      candidate('900000001', main, 'UK', 52),
      candidate('Example College London [UK]', 'Example College London', 'UK', 4),
    ]);
  });

  it.each([
    [2, 'unclear, beside one with a PIC and more than a tenth of its projects', 19],
    [2, 'taken, beside one with a PIC and a tenth of its projects', 20],
  ])('with a similar record of %i projects is %s', async (projects, outcome, own) => {
    const resolver = await over(
      {
        early: [[EARLY, own]],
        late: [[withPic(1, 'ESIMERKIN YLIOPISTO', 'FI', { shortName: 'UEX' }), projects]],
      },
      NOBODY,
    );
    const resolution = await resolveOne(resolver, 'University of Example');
    expect(resolution.outcome).toBe(outcome.startsWith('taken') ? 'found' : 'ambiguous');
  });

  it('is that record when its country is named, whatever else is like it', async () => {
    const resolver = await over({
      early: [
        [EARLY, 2],
        [{ ...EARLY, name: 'University of Example, Helsinki' }, 1],
      ],
      late: [
        [withPic(1, 'ESIMERKIN YLIOPISTO', 'FI', { shortName: 'UEX' }), 30],
        [withPic(2, 'UNIVERSITY OF EXAMPLE', 'SE'), 30],
      ],
    });
    expect(identityOf(await resolveOne(resolver, 'University of Example [FI]'))).toMatchObject({
      select: 'University of Example [FI]',
      pic: null,
      left_out: [
        candidate('900000001', 'ESIMERKIN YLIOPISTO', 'FI', 30),
        candidate(
          'University of Example, Helsinki [FI]',
          'University of Example, Helsinki',
          'FI',
          1,
        ),
      ],
    });
  });
});

describe('an exact name whose record has a PIC', () => {
  it.each([
    [2, 20, 'ambiguous'],
    [2, 19, 'found'],
  ])(
    'with %i projects, beside a similar one with %i in its country, is %s',
    async (own, other, outcome) => {
      const resolver = await over(
        {
          late: [
            [withPic(1, 'EXAMPLE CENTRE', 'FR'), own],
            [withPic(2, 'EXAMPLE CENTRE FOR RESEARCH', 'FR'), other],
          ],
        },
        NOBODY,
      );
      expect((await resolveOne(resolver, 'Example Centre')).outcome).toBe(outcome);
    },
  );

  it('is not made unclear by a far larger one in another country', async () => {
    const resolver = await over({
      late: [
        [withPic(1, 'EXAMPLE CENTRE', 'FR'), 1],
        [withPic(2, 'EXAMPLE CENTRE FOR RESEARCH', 'IT'), 30],
      ],
    });
    expect(identityOf(await resolveOne(resolver, 'Example Centre'))).toMatchObject({
      pic: '900000001',
      left_out: [],
    });
  });

  it('is unclear beside a far larger holder of that short name elsewhere', async () => {
    const resolver = await over(
      {
        late: [
          [withPic(1, 'EXA', 'CY'), 2],
          [withPic(2, 'EXAMPLE ACADEMY', 'AT', { shortName: 'EXA' }), 20],
        ],
      },
      NOBODY,
    );
    await expectChoice(resolver, 'Exa', [
      candidate('900000002', 'EXAMPLE ACADEMY', 'AT', 20),
      candidate('900000001', 'EXA', 'CY', 2),
    ]);
    expect(identityOf(await resolveOne(resolver, 'Exa [Austria]')).pic).toBe('900000002');
    expect(identityOf(await resolveOne(resolver, 'Exa [Cyprus]')).pic).toBe('900000001');
  });

  it('is taken beside a holder of that short name that is not far larger, which is named', async () => {
    const resolver = await over({
      late: [
        [withPic(1, 'EXA', 'CY'), 2],
        [withPic(2, 'EXAMPLE ACADEMY', 'AT', { shortName: 'EXA' }), 19],
      ],
    });
    expect(identityOf(await resolveOne(resolver, 'Exa'))).toMatchObject({
      pic: '900000001',
      left_out: [candidate('900000002', 'EXAMPLE ACADEMY', 'AT', 19)],
    });
  });
});

describe('a short name', () => {
  it('is unclear when several have it', async () => {
    const resolver = await over(
      {
        late: [
          [withPic(1, 'EXAMPLE ACADEMY', 'AT', { shortName: 'EXA' }), 1],
          [withPic(2, 'EXAMPLE ASSOCIATION', 'BE', { shortName: 'EXA' }), 2],
        ],
      },
      NOBODY,
    );
    await expectChoice(resolver, 'EXA', [
      candidate('900000002', 'EXAMPLE ASSOCIATION', 'BE', 2),
      candidate('900000001', 'EXAMPLE ACADEMY', 'AT', 1),
    ]);
    expect(identityOf(await resolveOne(resolver, 'EXA [AT]')).pic).toBe('900000001');
  });

  /** As `Infineon` is filed: the short name of a small French company of the group alone. */
  it.each([
    ['larger', 3, 'ambiguous'],
    ['as large', 2, 'found'],
  ])(
    'of one company, beside one elsewhere with the word in its name and %s, is %s',
    async (_, projects, outcome) => {
      const resolver = await over(
        {
          late: [
            [withPic(1, 'EXACORP TECHNOLOGIES FRANCE', 'FR', { shortName: 'EXACORP' }), 2],
            [withPic(2, 'EXACORP TECHNOLOGIES AG', 'DE'), projects],
          ],
        },
        NOBODY,
      );
      const resolution = await resolveOne(resolver, 'Exacorp');
      expect(resolution.outcome).toBe(outcome);
      expect(identityOf(await resolveOne(resolver, 'Exacorp [France]')).pic).toBe('900000001');
      if (resolution.outcome === 'ambiguous') {
        expect(resolution.candidates.map(({ pic }) => pic)).toEqual(['900000002', '900000001']);
      }
    },
  );
});

describe('a name typed without its legal form', () => {
  /** As Nova Innovation is filed: the main company with its legal form in its short name too. */
  it('is unclear between companies of that name, whichever has it as a short name', async () => {
    const resolver = await over(
      {
        late: [
          [withPic(1, 'EXAMPLE INNOVATION LIMITED', 'IE', { shortName: 'Example Innovation' }), 1],
          [withPic(2, 'EXAMPLE INNOVATION LTD', 'UK', { shortName: 'EXAMPLE INNOVATION LTD' }), 7],
        ],
      },
      NOBODY,
    );
    await expectChoice(resolver, 'Example Innovation', [
      candidate('900000002', 'EXAMPLE INNOVATION LTD', 'UK', 7),
      candidate('900000001', 'EXAMPLE INNOVATION LIMITED', 'IE', 1),
    ]);
    expect(identityOf(await resolveOne(resolver, 'Example Innovation [Ireland]')).pic).toBe(
      '900000001',
    );
    expect(identityOf(await resolveOne(resolver, 'Example Innovation [UK]')).pic).toBe('900000002');
  });

  it.each([
    'EXAMPLE WORKS LIMITED',
    'EXAMPLE WORKS LTD.',
    'EXAMPLE WORKS S.R.L.',
    'EXAMPLE WORKS SPA',
    'EXAMPLE WORKS GMBH & CO. KG',
    'EXAMPLE WORKS AKTIENGESELLSCHAFT',
    'EXAMPLE WORKS SP. Z O.O.',
    'EXAMPLE WORKS A/S',
    'EXAMPLE WORKS E.V.',
  ])('means the only one that has it, %s', async (name) => {
    const resolver = await over({ late: [[withPic(1, name, 'BE'), 1]] }, NOBODY);
    const resolution = await resolveOne(resolver, 'Example Works');
    expect(resolution.openaire).toBe('not_needed');
    expect(identityOf(resolution)).toMatchObject({ pic: '900000001', left_out: [] });
  });

  it('means the one beside which the others are leftovers, and names them', async () => {
    const resolver = await over({
      late: [
        [withPic(1, 'EXAMPLE WORKS AS', 'NO'), 2],
        [withPic(2, 'EXAMPLE WORKS AG', 'DE'), 21],
      ],
    });
    expect(identityOf(await resolveOne(resolver, 'Example Works'))).toMatchObject({
      pic: '900000002',
      left_out: [candidate('900000001', 'EXAMPLE WORKS AS', 'NO', 2)],
    });
  });

  it.each([
    [2, 20, 'ambiguous'],
    [2, 19, 'found'],
  ])(
    'is the exact name of one with %i projects, and beside a company with %i elsewhere %s',
    async (own, other, outcome) => {
      const large = candidate('900000002', 'EXAMPLE WORKS GMBH', 'DE', other);
      const resolver = await over(
        {
          late: [
            [withPic(1, 'EXAMPLE WORKS', 'FR'), own],
            [withPic(2, large.name, 'DE'), other],
          ],
        },
        NOBODY,
      );
      const resolution = await resolveOne(resolver, 'Example Works');
      expect(resolution.outcome).toBe(outcome);
      const others =
        resolution.outcome === 'found' ? resolution.identity.left_out : candidatesOf(resolution);
      expect(others).toContainEqual(large);
    },
  );

  /** As the Fraunhofer Society is filed: `… FORSCHUNG` for early years, and `… FORSCHUNG EV`. */
  it.each([
    [21, 'DE', 'found'],
    [20, 'DE', 'ambiguous'],
    [21, 'AT', 'ambiguous'],
  ])(
    'is the exact name of an early record, and beside a company with %i projects in %s %s',
    async (projects, country, outcome) => {
      const early = candidate('Example Works [DE]', 'Example Works', 'DE', 2);
      const resolver = await over(
        {
          early: [[{ name: early.name, country: 'DE' }, 2]],
          late: [[withPic(1, 'EXAMPLE WORKS EV', country), projects]],
        },
        NOBODY,
      );
      const resolution = await resolveOne(resolver, 'Example Works');
      expect(resolution.outcome).toBe(outcome);
      if (resolution.outcome !== 'found') return;
      expect(resolution.identity).toMatchObject({ pic: '900000001', left_out: [early] });
      expect(identityOf(await resolveOne(resolver, early.select)).select).toBe(early.select);
    },
  );

  it('gives a company with another legal form than the one typed as a choice only', async () => {
    const resolver = await over({ late: [[withPic(1, 'EXAMPLE WORKS GMBH', 'DE'), 1]] }, NOBODY);
    await expectChoice(resolver, 'Example Works Ltd', [
      candidate('900000001', 'EXAMPLE WORKS GMBH', 'DE', 1),
    ]);
  });
});

describe('a name spelled as in another language', () => {
  const MAIN = 'INSTITUT EXEMPLAIRE';
  const EARLY_NAME = 'Institute Exemplaire';

  /** As the Institut Pasteur is filed: its main record, and one FP6 project under an English name. */
  it('is unclear between its early record and the main one', async () => {
    const resolver = await over(
      {
        early: [[{ name: EARLY_NAME, country: 'FR' }, 1]],
        late: [
          [withPic(1, MAIN, 'FR'), 30],
          [withPic(2, 'INSTITUT EXEMPLAIRE DE LILLE', 'FR'), 40],
          [withPic(3, MAIN, 'TN'), 40],
        ],
      },
      NOBODY,
    );
    await expectChoice(resolver, EARLY_NAME, [
      candidate('900000001', MAIN, 'FR', 30),
      candidate(`${EARLY_NAME} [FR]`, EARLY_NAME, 'FR', 1),
    ]);
  });

  it('is its early record when only longer names begin like it', async () => {
    const resolver = await over(
      {
        early: [[{ name: EARLY_NAME, country: 'FR' }, 1]],
        late: [[withPic(1, 'INSTITUT EXEMPLAIRE DE LILLE', 'FR'), 40]],
      },
      NOBODY,
    );
    expect(identityOf(await resolveOne(resolver, EARLY_NAME))).toMatchObject({ pic: null });
  });

  it.each([
    ['University of Munich', 'UNIVERSITAET MUENCHEN', 'DE'],
    ['University of Belgrade', 'UNIVERZITET U BEOGRADU', 'RS'],
    ['University of Lodz', 'UNIWERSYTET LODZKI', 'PL'],
    ['University of Vienna', 'UNIVERSITÄT WIEN', 'AT'],
    ['University of Copenhagen', 'KOBENHAVNS UNIVERSITET', 'DK'],
  ])('leads from %s to %s', async (typed, name, country) => {
    const resolver = await over(
      {
        early: [[{ name: typed, country }, 1]],
        late: [
          [withPic(1, name, country), 30],
          [withPic(2, 'UNIVERSITY OF ELSEWHERE', country), 30],
        ],
      },
      NOBODY,
    );
    await expectChoice(resolver, typed, [
      candidate('900000001', name, country, 30),
      candidate(`${typed} [${country}]`, typed, country, 1),
    ]);
  });

  it('is found by a short name and a city in either language', async () => {
    const main = withPic(1, 'LUDWIG-EXEMPEL-UNIVERSITAET MUENCHEN', 'DE', { shortName: 'LEU' });
    const resolver = await over({ late: [[main, 30]] }, NOBODY);
    await expectChoice(resolver, 'LEU Munich', [
      candidate('900000001', 'LUDWIG-EXEMPEL-UNIVERSITAET MUENCHEN', 'DE', 30),
    ]);
  });

  /** As the CNRS is filed: its main record has one more word, and ten early ones are misspelled. */
  it('leads to the main one with more words before small ones that are spelled alike', async () => {
    const spelledAlike = Array.from(
      'abcdefghij',
      (letter) => [{ name: `${MAIN}${letter}`, country: 'FR' }, 2] as const,
    );
    const resolver = await over(
      {
        early: [[{ name: EARLY_NAME, country: 'FR' }, 4], ...spelledAlike],
        late: [[withPic(1, `${EARLY_NAME} INEX`, 'FR'), 30]],
      },
      NOBODY,
    );
    const candidates = candidatesOf(await resolveOne(resolver, EARLY_NAME));
    expect(candidates).toHaveLength(10);
    expect(candidates.slice(0, 2).map(({ select }) => select)).toEqual([
      '900000001',
      `${EARLY_NAME} [FR]`,
    ]);
  });

  it('leads to the main one as a choice when no record is spelled that way', async () => {
    const resolver = await over(
      { late: [[withPic(1, 'INSTITUT EXEMPLAIRE S.A.', 'FR'), 30]] },
      NOBODY,
    );
    await expectChoice(resolver, EARLY_NAME, [
      candidate('900000001', 'INSTITUT EXEMPLAIRE S.A.', 'FR', 30),
    ]);
  });
});

describe('a name that several records with a PIC have', () => {
  const several = (first: number, second: number) =>
    over(
      {
        late: [
          [withPic(1, 'EXAMPLE CENTRE', 'FR'), second],
          [withPic(2, 'EXAMPLE CENTRE', 'FR'), first],
        ],
      },
      NOBODY,
    );
  const large = (projects: number) => candidate('900000002', 'EXAMPLE CENTRE', 'FR', projects);
  const small = (projects: number) => candidate('900000001', 'EXAMPLE CENTRE', 'FR', projects);

  it('is unclear when a smaller one has a tenth of the projects', async () => {
    await expectChoice(await several(20, 2), 'Example Centre', [large(20), small(2)]);
  });

  it('is the largest when no other has a tenth of its projects, and names the others', async () => {
    const resolver = await several(21, 2);
    for (const input of ['Example Centre', 'Example Centre [FR]', '900000002']) {
      expect(identityOf(await resolveOne(resolver, input))).toMatchObject({
        pic: '900000002',
        left_out: [small(2)],
      });
    }
    expect(identityOf(await resolveOne(resolver, '900000001'))).toMatchObject({
      pic: '900000001',
      left_out: [large(21)],
    });
  });

  it('is one of them for a country that only it is in', async () => {
    const resolver = await over(
      {
        late: [
          [withPic(1, 'EXAMPLE CENTRE', 'FR'), 2],
          [withPic(2, 'EXAMPLE CENTRE', 'EL'), 3],
        ],
      },
      NOBODY,
    );
    await expectChoice(resolver, 'Example Centre', [
      candidate('900000002', 'EXAMPLE CENTRE', 'EL', 3),
      candidate('900000001', 'EXAMPLE CENTRE', 'FR', 2),
    ]);
    expect(identityOf(await resolveOne(resolver, 'Example Centre [GR]'))).toMatchObject({
      pic: '900000002',
      left_out: [],
    });
  });
});

describe('a leftover PIC beside a large record without one', () => {
  const NAME = 'NATIONAL EXAMPLE CENTRE';
  const large = candidate(`${NAME} [FR]`, NAME, 'FR', 11);
  const leftover = candidate('900000001', NAME, 'FR', 1);
  const file = () =>
    over(
      { early: [[{ name: NAME, country: 'FR' }, 11]], late: [[withPic(1, NAME, 'FR'), 1]] },
      NOBODY,
    );

  it('makes the name unclear', async () => {
    await expectChoice(await file(), NAME, [large, leftover]);
  });

  it('is left out of what the name in its country means, and the other way round', async () => {
    const resolver = await file();
    expect(identityOf(await resolveOne(resolver, large.select))).toMatchObject({
      select: large.select,
      joined_org_ids: [],
      left_out: [leftover],
    });
    expect(identityOf(await resolveOne(resolver, leftover.select))).toMatchObject({
      select: leftover.select,
      left_out: [large],
    });
  });
});

describe('a record without a country', () => {
  const NAME = 'EXAMPLE HOLDING';
  const file = () =>
    over(
      {
        early: [[{ name: NAME }, 2]],
        late: [
          [withPic(1, NAME, 'LU'), 3],
          [withPic(2, 'OTHER', 'LU'), 1],
        ],
      },
      NOBODY,
    );

  it('is one of those that its bare name can mean', async () => {
    await expectChoice(await file(), NAME, [
      candidate('900000001', NAME, 'LU', 3),
      candidate(`${NAME} [no country]`, NAME, null, 2),
    ]);
  });

  it('is what its name means with the words for it in the brackets', async () => {
    expect(identityOf(await resolveOne(await file(), `${NAME} [no country]`))).toMatchObject({
      select: `${NAME} [no country]`,
      country: null,
      pic: null,
      left_out: [candidate('900000001', NAME, 'LU', 3)],
    });
  });

  /** As the University of Pristina is filed: without a country, and with the short name `UP`. */
  it('does not bring in every other holder of its short name', async () => {
    const resolver = await over(
      {
        early: [[{ name: 'University of Example', shortName: 'UE' }, 1]],
        late: [
          [withPic(1, 'UNIVERSITA DI ESTE', 'IT', { shortName: 'UE' }), 30],
          [withPic(2, 'UNIVERSITEIT EDE', 'NL', { shortName: 'UE' }), 20],
        ],
      },
      NOBODY,
    );
    expect(identityOf(await resolveOne(resolver, 'University of Example'))).toMatchObject({
      select: 'University of Example [no country]',
      left_out: [],
    });
  });

  /** As the Institute of Molecular Genetics and Genetic Engineering is filed, with `IMGGE`. */
  it('leads to the one other holder of its short name', async () => {
    const resolver = await over(
      {
        early: [[{ name: 'Institute of Examples', shortName: 'IEXX' }, 1]],
        late: [[withPic(1, 'INSTITUT ZA PRIMERE', 'RS', { shortName: 'IEXX' }), 30]],
      },
      NOBODY,
    );
    await expectChoice(resolver, 'Institute of Examples', [
      candidate('900000001', 'INSTITUT ZA PRIMERE', 'RS', 30),
      candidate('Institute of Examples [no country]', 'Institute of Examples', null, 1),
    ]);
    const select = 'Institute of Examples [no country]';
    expect(identityOf(await resolveOne(resolver, select)).left_out).toEqual([
      candidate('900000001', 'INSTITUT ZA PRIMERE', 'RS', 30),
    ]);
  });

  /** As Queen Mary College is filed: its record in the United Kingdom has no short name. */
  it('leads to the holders of its short name in the country of another one of its name', async () => {
    const resolver = await over(
      {
        early: [
          [{ name: 'Example College', shortName: 'UE' }, 1],
          [{ name: 'Example College', country: 'UK' }, 4],
        ],
        late: [
          [withPic(1, 'UNIVERSITY OF ELSEWHERE', 'UK', { shortName: 'UE' }), 30],
          [withPic(2, 'UNIVERSITEIT EDE', 'NL', { shortName: 'UE' }), 20],
        ],
      },
      NOBODY,
    );
    await expectChoice(resolver, 'Example College', [
      candidate('900000001', 'UNIVERSITY OF ELSEWHERE', 'UK', 30),
      candidate('Example College [UK]', 'Example College', 'UK', 4),
      candidate('Example College [no country]', 'Example College', null, 1),
    ]);
  });

  it('is not what a name means in a country', async () => {
    expect(identityOf(await resolveOne(await file(), `${NAME} [LU]`)).pic).toBe('900000001');
    expect((await resolveOne(await file(), 'Other [no country]')).outcome).toBe('not_found');
  });
});

describe('a name that is unclear', () => {
  it('lists those of other countries with all its words too, the largest first', async () => {
    const resolver = await over(
      {
        late: [
          [withPic(1, 'EXAMPLE AND COMPANY', 'FR'), 7],
          [withPic(2, 'Example & Company', ''), 1],
          [withPic(3, 'EXAMPLE AND COMPANY LTD', 'UK'), 72],
          [withPic(4, 'COMPANY OF OTHERS', 'UK'), 90],
        ],
      },
      NOBODY,
    );
    await expectChoice(resolver, 'Example & Company', [
      candidate('900000003', 'EXAMPLE AND COMPANY LTD', 'UK', 72),
      candidate('900000001', 'EXAMPLE AND COMPANY', 'FR', 7),
      candidate('900000002', 'Example & Company', null, 1),
    ]);
  });
});

describe('the organizations to choose from', () => {
  const COUNTRIES = ['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'EL', 'ES', 'FI', 'FR'];

  it('are ten at most, with most projects first, and each leads back to itself', async () => {
    const NAME = 'Köln & Söhne';
    const early = COUNTRIES.filter((_, index) => index % 2 === 0);
    const resolver = await over(
      {
        early: early.map((country) => [{ name: NAME, country }, COUNTRIES.indexOf(country) + 1]),
        late: COUNTRIES.filter((country) => !early.includes(country)).map((country) => [
          withPic(COUNTRIES.indexOf(country), NAME.toUpperCase(), country),
          COUNTRIES.indexOf(country) + 1,
        ]),
      },
      NOBODY,
    );
    const candidates = candidatesOf(await resolveOne(resolver, 'Koeln & Söhne'));
    expect(candidates.map(({ country }) => country)).toEqual(COUNTRIES.toReversed().slice(0, 10));
    expect(candidates.map(({ project_count }) => project_count)).toEqual([
      12, 11, 10, 9, 8, 7, 6, 5, 4, 3,
    ]);
    const chosen = await resolver.organizations(candidates.map(({ select }) => select));
    expect(chosen.map((resolution) => identityOf(resolution).select)).toEqual(
      candidates.map(({ select }) => select),
    );
    expect(chosen.map((resolution) => identityOf(resolution).country)).toEqual(
      candidates.map(({ country }) => country),
    );
  });

  it('have those of the exact name among them, however many similar ones are larger', async () => {
    const similar = Array.from(
      { length: 12 },
      (_, index) => [withPic(index + 10, `EXAMPLE CENTRE ${index}`, 'FR'), index + 3] as const,
    );
    const resolver = await over(
      {
        late: [
          [withPic(1, 'EXAMPLE CENTRE', 'FR'), 1],
          [withPic(2, 'EXAMPLE CENTRE', 'FR'), 2],
          ...similar,
        ],
      },
      NOBODY,
    );
    const candidates = candidatesOf(await resolveOne(resolver, 'Example Centre'));
    expect(candidates.map(({ project_count }) => project_count)).toEqual([
      14, 13, 12, 11, 10, 9, 8, 7, 2, 1,
    ]);
    expect(candidates.slice(-2).map(({ select }) => select)).toEqual(['900000002', '900000001']);
  });

  it('lead back to themselves when their names differ in how a letter is spelled only', async () => {
    const names = ['KÖNIG WERKE', 'KOENIG WERKE', 'KONIG WERKE [HOLDING]'];
    const resolver = await over(
      { early: names.map((name, index) => [{ name, country: 'DE' }, index + 1]) },
      NOBODY,
    );
    const candidates = candidatesOf(await resolveOne(resolver, 'König Werke'));
    expect(candidates.map(({ name }) => name)).toEqual(names.toReversed());
    for (const { name, select } of candidates) {
      const { left_out, ...identity } = identityOf(await resolveOne(resolver, select));
      expect(identity).toMatchObject({ name, select, country: 'DE' });
      expect(left_out.map((other) => other.select)).not.toContain(select);
    }
  });

  it('lead back to themselves when a name ends in what looks like a country', async () => {
    const resolver = await over({
      early: [
        [{ name: 'EXAMPLE TRUST [UK]', country: 'IE' }, 1],
        [{ name: 'EXAMPLE TRUST', country: 'UK' }, 2],
      ],
    });
    for (const select of ['EXAMPLE TRUST [UK] [IE]', 'EXAMPLE TRUST [UK]']) {
      expect(identityOf(await resolveOne(resolver, select)).select).toBe(select);
    }
  });
});

describe('a name of more than 32 words', () => {
  /** 45 words, as one real record has. */
  const words = Array.from({ length: 45 }, (_, index) => `word${index + 1}`);
  const NAME = `${words.slice(0, 20).join(' ')}, ${words.slice(20).join(' ')}`;
  const file = (openaire = NOBODY) =>
    over(
      {
        late: [
          [withPic(1, NAME, 'IT'), 2],
          [withPic(2, words.slice(0, 31).join(' '), 'IT'), 1],
        ],
      },
      openaire,
    );

  it('is found by its exact name', async () => {
    const resolver = await file();
    for (const input of [NAME, NAME.toUpperCase(), `${NAME} [IT]`]) {
      expect(identityOf(await resolveOne(resolver, input)).pic).toBe('900000001');
    }
    expect(resolver.asked).toEqual([]);
  });

  it('counts with its first 32 words where names are searched', async () => {
    const resolver = await file();
    const chosen = [candidate('900000001', NAME, 'IT', 2)];
    // The words after the 32nd, and their order, are not compared.
    await expectChoice(resolver, [...words.slice(0, 32), 'unknown', 'words'].join(' '), chosen);
    await expectChoice(resolver, words.slice(0, 44).join(' '), chosen);
    const changed = ['unknown', ...words.slice(1)].join(' ');
    expect((await resolveOne(resolver, changed)).outcome).toBe('not_found');
  });
});

describe('an organization that a tool cannot go on without', () => {
  const file = () =>
    over(
      {
        late: [
          [withPic(1, 'EXAMPLE CENTRE', 'FR'), 2],
          [withPic(2, 'EXAMPLE CENTRE', 'IT'), 1],
        ],
      },
      NOBODY,
    );

  const errorOf = (resolution: OrganizationResolution) => {
    if (resolution.outcome === 'found') throw new Error('The organization was taken as clear.');
    return organizationError(resolution, { parameter: 'organization', position: null });
  };

  it('is what the text means', async () => {
    const resolution = await resolveOne(await file(), 'Example Centre [IT]');
    expect(resolution).toMatchObject({ outcome: 'found', identity: { pic: '900000002' } });
  });

  it('fails with those to choose from when it is unclear', async () => {
    const resolution = await resolveOne(await file(), 'Example Centre');
    expect(errorOf(resolution)).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      message:
        'The value of organization does not name one organization for certain. Candidates: 900000001 (EXAMPLE CENTRE, FR, 2 projects); 900000002 (EXAMPLE CENTRE, IT, 1 project).',
      data: {
        reason: 'ambiguous_organization',
        parameter: 'organization',
        recovery: {
          hint: 'Repeat the call with the select value of the organization you mean.',
        },
      },
    });
  });

  it('says that the main record can be missing when none of them has a PIC', async () => {
    const early: Counts = [
      [{ name: 'Example Centre', country: 'FR' }, 2],
      [{ name: 'Example Centre', country: 'IT' }, 1],
    ];
    const resolution = await resolveOne(await over({ early }, NOBODY), 'Example Centre');
    expect(errorOf(resolution).message).toBe(
      'The value of organization does not name one organization for certain. Candidates: Example Centre [FR] (2 projects); Example Centre [IT] (1 project). None of these has a PIC, so the main record can be missing here, often since its name is in its own language. euresearch_search_organizations with name set to one distinctive word finds it.',
    );
  });

  it('says when more fit than are listed', async () => {
    const countries = ['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR'];
    const centres = countries.map(
      (country, index) => [withPic(index + 1, 'EXAMPLE CENTRE', country), 1] as const,
    );
    const messageOver = async (late: Counts) => {
      const resolution = await resolveOne(await over({ late }, NOBODY), 'Example Centre');
      expect(candidatesOf(resolution)).toHaveLength(10);
      return errorOf(resolution).message;
    };
    const more =
      '1 project). More organizations fit. euresearch_search_organizations with name finds them.';
    expect(await messageOver(centres)).toContain(more);
    expect(await messageOver(centres.slice(0, 10))).not.toContain('More organizations fit');
  });

  it('fails without repeating the text when it is unknown', async () => {
    const resolution = await resolveOne(await file(), 'BE 0888.888.888');
    expect(errorOf(resolution)).toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      message: 'The value of organization matches no organization in the local copy.',
      data: { reason: 'unknown_organization', parameter: 'organization' },
    });
  });
});
