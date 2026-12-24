/**
 * @fileoverview Common names of programmes, programme parts, and funding schemes, and the codes they
 * stand for.
 * @module services/reference/aliases
 */

import { PROGRAMMES } from '@/services/mirror/programmes.js';
import { PROGRAMME_CODES, type ProgrammeCode } from '@/services/mirror/types.js';
import { nameKey } from '@/services/text/normalize.js';
import { unknownCode } from './suggestions.js';

// --- Programmes ---

const ORDINALS = [
  ['first', '1st'],
  ['second', '2nd'],
  ['third', '3rd'],
  ['fourth', '4th'],
  ['fifth', '5th'],
  ['sixth', '6th'],
  ['seventh', '7th'],
  ['eighth', '8th'],
  ['ninth', '9th'],
];

/** Names besides the code, the published name, and those made from the number. */
const PROGRAMME_NAMES: Partial<Record<ProgrammeCode, readonly string[]>> = {
  H2020: ['H 2020', 'Horizon2020', 'Horizon 2020 Framework Programme'],
  HORIZON: ['HE', 'HEU', 'HorizonEurope', 'Horizon Europe Framework Programme'],
};

function programmeKey(name: string): string {
  return nameKey(name).replace(/\bprogram\b/, 'programme');
}

const PROGRAMME_OF_NAME: ReadonlyMap<string, ProgrammeCode> = new Map(
  Object.values(PROGRAMMES).flatMap(({ code, name, no }) => {
    const names = [
      code,
      name,
      `FP${no}`,
      `FP ${no}`,
      `Framework Programme ${no}`,
      ...(ORDINALS[no - 1] ?? []).map((ordinal) => `${ordinal} Framework Programme`),
      ...(PROGRAMME_NAMES[code] ?? []),
    ];
    return names.map((text) => [programmeKey(text), code] as const);
  }),
);

/** The programme that a code or name stands for, or null. */
export function findProgramme(text: string): ProgrammeCode | null {
  return PROGRAMME_OF_NAME.get(programmeKey(text)) ?? null;
}

/**
 * The programmes that codes or names stand for, such as `h2020`, `Horizon Europe`, or `FP9`, each
 * once and oldest first. Blank entries are ignored.
 *
 * Throws `ValidationError`, reason `unknown_code`, for the first one that stands for none. `data`
 * has `parameter` and `suggestions`, and the message names the topic `programmes` to look values up.
 */
export function resolveProgrammes(
  values: readonly string[],
  { hasPartInput = false }: { hasPartInput?: boolean } = {},
): ProgrammeCode[] {
  const named = new Set<ProgrammeCode>();
  for (const [index, value] of values.entries()) {
    if (value.trim() === '') continue;
    const programme = findProgramme(value);
    if (!programme) {
      const isPart = partCodesOfAlias(value) !== null;
      throw unknownCode(
        'programmes',
        isPart
          ? `Value ${index + 1} of programmes is a part of several programmes.${hasPartInput ? ' Pass it as programme_part.' : ''} Topic programmes lists the programmes.`
          : `Value ${index + 1} of programmes is not a framework programme. Topic programmes lists them.`,
        PROGRAMME_CODES.toReversed(),
      );
    }
    named.add(programme);
  }
  return PROGRAMME_CODES.filter((programme) => named.has(programme));
}

// --- Programme parts and funding schemes ---

/** Codes that go by a common name. */
export interface Alias {
  codes: readonly string[];
  /** The short name first. */
  names: readonly string[];
  /** A word that marks a code as one of them wherever it stands, for codes that are not listed yet. */
  word?: string;
}

function byName(aliases: readonly Alias[]): ReadonlyMap<string, Alias> {
  return new Map(
    aliases.flatMap((alias) => alias.names.map((name) => [nameKey(name), alias] as const)),
  );
}

/** The highest part of each programme. What is below it counts with it. */
const PARTS = byName([
  {
    names: ['ERC', 'European Research Council'],
    codes: ['FP7-IDEAS-ERC', 'H2020-EU.1.1.', 'HORIZON.1.1'],
  },
  {
    names: [
      'MSCA',
      'MSC Actions',
      'Marie Curie',
      'Marie Curie Actions',
      'Marie Skłodowska-Curie',
      'Marie Skłodowska-Curie Actions',
    ],
    codes: ['FP6-MOBILITY', 'FP7-PEOPLE', 'H2020-EU.1.3.', 'HORIZON.1.2'],
  },
  // Horizon 2020 tried the council out under parts that also paid for other things.
  { names: ['EIC', 'European Innovation Council'], codes: ['HORIZON.3.1'] },
  {
    names: ['Euratom', 'European Atomic Energy Community'],
    codes: [
      'FP1-DECOM 2C',
      'FP1-RADPROT 6C',
      'FP1-RADWASTOM 3C',
      'FP2-DECOM 3C',
      'FP2-FUSION 10C',
      'FP2-RADPROT 7C',
      'FP2-RADWASTOM 4C',
      'FP2-TELEMAN',
      'FP3-NFS 1',
      'FP5-EAECTP C',
      'FP6-EURATOM-NUCHORIZ',
      'FP6-EURATOM-NUCTECH',
      'FP6-EURATOM-NUWASTE',
      'FP6-EURATOM-RADPROT',
      'FP7-EURATOM-FISSION',
      'FP7-EURATOM-FUSION',
      'H2020-Euratom',
      'EURATOM2027',
    ],
  },
]);

/** Codes of the programme parts that a name such as `ERC` or `MSCA` covers across programmes, or null. */
export function partCodesOfAlias(text: string): readonly string[] | null {
  return PARTS.get(nameKey(text))?.codes ?? null;
}

/**
 * A code of one word, such as `RIA`, stands for every code that ends in it too, such as
 * `HORIZON-RIA`. Only the others are listed beside it.
 */
const SCHEMES = byName([
  {
    names: ['RIA', 'Research and Innovation Action', 'Research & Innovation Action'],
    codes: ['RIA', 'Shift2Rail-RIA-LS'],
  },
  // `IA-I3` and `IA-CA` are integrating activities of FP4 and FP6.
  {
    names: ['IA', 'Innovation Action'],
    codes: ['IA', 'IA-LS', 'BBI-IA-DEMO', 'BBI-IA-FLAG'],
  },
  {
    names: ['CSA', 'Coordination and Support Action', 'Coordination & Support Action'],
    codes: [
      'CSA',
      'CSA-CA',
      'CSA-ERA-Plus',
      'CSA-ERANET',
      'CSA-LSP',
      'CSA-SA',
      'CSA-SA(POC)',
      'JTI-CSA-FCH',
    ],
  },
  // FP7 kept the names of FP6 in use for its focused and its large projects.
  {
    names: ['STREP', 'Specific Targeted Research Project'],
    codes: ['STREP', 'CP-FP', 'CP-FP-SICA'],
  },
  { names: ['IP', 'Integrated Project'], codes: ['IP', 'CP-IP', 'CP-IP-SICA'] },
  { names: ['NoE', 'Network of Excellence'], codes: ['NoE'] },
  {
    names: ['ERC', 'European Research Council'],
    word: 'ERC',
    codes: [
      'CSA-SA(POC)',
      'ERC-ADG',
      'ERC-AG',
      'ERC-CG',
      'ERC-COG',
      'ERC-LVG',
      'ERC-POC',
      'ERC-POC-LS',
      'ERC-SG',
      'ERC-STG',
      'ERC-SyG',
      'HORIZON-ERC',
      'HORIZON-ERC-POC',
      'HORIZON-ERC-SYG',
    ],
  },
  {
    names: ['MSCA', 'Marie Curie', 'Marie Curie Actions', 'Marie Skłodowska-Curie Actions'],
    word: 'MSCA',
    codes: [
      'EIF',
      'ERG',
      'EST',
      'EXC',
      'EXT',
      'IIF',
      'IRG',
      'LCF',
      'OIF',
      'RTN',
      'SCF',
      'TOK',
      'MC-CIG',
      'MC-COFUND',
      'MC-ERG',
      'MC-IAPP',
      'MC-IEF',
      'MC-IIF',
      'MC-IIFR',
      'MC-IOF',
      'MC-IRG',
      'MC-IRSES',
      'MC-ITN',
      'MSCA-COFUND',
      'MSCA-COFUND-DP',
      'MSCA-IF',
      'MSCA-IF-EF-CAR',
      'MSCA-IF-EF-RI',
      'MSCA-IF-EF-SE',
      'MSCA-IF-EF-ST',
      'MSCA-IF-GF',
      'MSCA-ITN',
      'MSCA-ITN-EID',
      'MSCA-ITN-EJD',
      'MSCA-ITN-ETN',
      'MSCA-RISE',
      'HORIZON-TMA-MSCA-Cofund-CE',
      'HORIZON-TMA-MSCA-Cofund-D',
      'HORIZON-TMA-MSCA-Cofund-P',
      'HORIZON-TMA-MSCA-DN',
      'HORIZON-TMA-MSCA-DN-ID',
      'HORIZON-TMA-MSCA-DN-JD',
      'HORIZON-TMA-MSCA-PF-EF',
      'HORIZON-TMA-MSCA-PF-GF',
      'HORIZON-TMA-MSCA-SE',
    ],
  },
  {
    names: ['EIC', 'European Innovation Council'],
    word: 'EIC',
    codes: ['HORIZON-EIC', 'HORIZON-EIC-ACC', 'HORIZON-EIC-ACC-BF'],
  },
  { names: ['SME Instrument'], codes: ['SME-1', 'SME-2', 'SME-2b'] },
]);

/** The funding schemes that go by a common name, in the singular or the plural, or null. */
export function schemeAlias(text: string): Alias | null {
  const key = nameKey(text);
  return SCHEMES.get(key) ?? SCHEMES.get(key.replace(/s$/, '')) ?? null;
}
