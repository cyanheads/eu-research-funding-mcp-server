/**
 * @fileoverview Names of one city in several languages. CORDIS publishes a city as the participant
 * registered it, so one city is in the data as `MÜNCHEN`, `MUENCHEN`, and `MUNICH`.
 * @module services/text/city-names
 */

import { nameKeys } from './normalize.js';

/**
 * Each city under every name that CORDIS holds or that is common in English, as `nameKey()` leaves
 * them, with an umlaut written either way.
 */
const CITIES: readonly (readonly string[])[] = [
  ['aarhus', 'arhus'],
  ['algiers', 'alger'],
  ['alicante', 'alacant'],
  ['antwerp', 'antwerpen', 'anvers'],
  ['athens', 'athina', 'athinai', 'athenes', 'athen'],
  ['basel', 'basle', 'bale'],
  ['beersheba', 'beer sheva', 'beersheva', 'be er sheva'],
  ['beijing', 'peking'],
  ['belgrade', 'beograd'],
  ['bern', 'berne'],
  ['bolzano', 'bozen'],
  ['bruges', 'brugge'],
  ['brunswick', 'braunschweig'],
  ['brussels', 'brussel', 'bruxelles', 'bruessel'],
  ['bucharest', 'bucuresti', 'bukarest', 'bucarest'],
  ['cairo', 'le caire'],
  ['chania', 'hania'],
  ['chisinau', 'kishinev'],
  ['cologne', 'koln', 'koeln'],
  ['copenhagen', 'kobenhavn', 'koebenhavn', 'kopenhagen', 'copenhague'],
  ['corunna', 'coruna'],
  ['donostia', 'san sebastian'],
  ['dunkirk', 'dunkerque'],
  ['dusseldorf', 'duesseldorf'],
  ['florence', 'firenze'],
  ['frankfurt am main', 'frankfurt main', 'frankfurt'],
  ['freiburg im breisgau', 'freiburg in breisgau', 'freiburg breisgau', 'freiburg'],
  ['gdansk', 'danzig'],
  ['geneva', 'geneve', 'genf'],
  ['genoa', 'genova'],
  ['ghent', 'gent', 'gand'],
  ['girona', 'gerona'],
  ['gothenburg', 'goteborg', 'goeteborg'],
  ['gottingen', 'goettingen'],
  ['hanover', 'hannover'],
  ['helsinki', 'helsingfors'],
  ['heraklion', 'heraclion', 'herakleion', 'iraklion', 'iraklio', 'irakleio', 'irakleion'],
  ['istanbul', 'constantinople'],
  ['jonkoping', 'joenkoeping'],
  ['julich', 'juelich'],
  ['jyvaskyla', 'jyvaeskylae'],
  ['kharkiv', 'kharkov'],
  ['kongens lyngby', 'kgs lyngby', 'lyngby'],
  ['kortrijk', 'courtrai'],
  ['krakow', 'cracow', 'cracovie', 'krakau'],
  ['kyiv', 'kiev', 'kiew', 'kyyiv'],
  ['larnaca', 'larnaka'],
  ['leuven', 'louvain'],
  ['liege', 'luik', 'luttich'],
  ['limassol', 'lemesos'],
  ['linkoping', 'linkoeping'],
  ['lisbon', 'lisboa', 'lisbonne', 'lissabon'],
  ['lleida', 'lerida'],
  ['lubeck', 'luebeck'],
  ['lucerne', 'luzern'],
  ['luxembourg', 'luxemburg'],
  ['lviv', 'lvov'],
  ['lyon', 'lyons'],
  ['malmo', 'malmoe'],
  ['mantua', 'mantova'],
  ['marseille', 'marseilles'],
  ['mechelen', 'malines'],
  ['milan', 'milano'],
  ['moscow', 'moskva', 'moscou', 'moskau'],
  ['munich', 'munchen', 'muenchen'],
  ['munster', 'muenster'],
  ['naples', 'napoli'],
  ['nicosia', 'lefkosia', 'nicosie'],
  ['nuremberg', 'nurnberg', 'nuernberg'],
  ['odesa', 'odessa'],
  ['osnabruck', 'osnabrueck'],
  ['ostend', 'oostende'],
  ['padua', 'padova'],
  ['patras', 'patra', 'patrai'],
  ['petah tikva', 'petach tikva', 'petah tiqwa', 'petach tiqwa'],
  ['pilsen', 'plzen'],
  ['piraeus', 'pireas', 'peiraias', 'pireaus'],
  ['porto', 'oporto'],
  ['prague', 'praha', 'prag'],
  ['pristina', 'prishtina', 'prishtine'],
  ['rome', 'roma', 'rom'],
  ['s hertogenbosch', 'den bosch'],
  ['saarbrucken', 'saarbruecken'],
  ['saint petersburg', 'st petersburg', 'sankt petersburg', 'sankt peterburg'],
  ['seville', 'sevilla'],
  ['skopje', 'skopie', 'skoplje'],
  ['sofia', 'sofiya'],
  ['strasbourg', 'strassburg', 'strasburg'],
  ['the hague', 'den haag', 's gravenhage', 'gravenhage', 'la haye'],
  ['thessaloniki', 'salonica', 'salonika', 'thessalonique'],
  ['tirana', 'tirane'],
  ['tromso', 'tromsoe'],
  ['tubingen', 'tuebingen'],
  ['turin', 'torino'],
  ['venice', 'venezia'],
  ['vienna', 'wien', 'vienne'],
  ['vilnius', 'vilna'],
  ['warsaw', 'warszawa', 'varsovie', 'warschau'],
  ['wurzburg', 'wuerzburg'],
  ['zaragoza', 'zaragossa', 'saragossa'],
  ['zurich', 'zuerich'],
];

/** Other places whose names hold the name of a city above, or of a common one, as whole words. */
const OTHER_PLACES: readonly string[] = [
  'bergen op zoom',
  'frankfurt an der oder',
  'frankfurt oder',
  'louvain la neuve',
  'new york',
  'porto alegre',
  'porto salvo',
  'porto velho',
  'san sebastian de los reyes',
];

const NAMES_OF: ReadonlyMap<string, readonly string[]> = new Map(
  CITIES.flatMap((names) => names.map((name) => [name, names] as const)),
);

/** Fewest letters of a name that is also compared without its digraphs. `CAEN` is not `CAN THO`. */
const MIN_CONTRACTED_LENGTH = 5;

/**
 * The keys of a city's names, that of the text first: also with `ä ö ü å` spelled as two letters,
 * and in other languages where those are known.
 */
export function cityNames(text: string): string[] {
  const keys = nameKeys(text);
  return [...new Set([...keys, ...keys.flatMap((key) => NAMES_OF.get(key) ?? [])])];
}

/** The names of one word that a city with this name of one word also has, itself included. */
export function cityWords(word: string): string[] {
  const others = NAMES_OF.get(word) ?? [];
  return [...new Set([word, ...others.filter((name) => !name.includes(' '))])];
}

/** `ae oe ue` as `a o u`. */
function contracted(key: string): string {
  return key.replace(/[aou]e/g, (vowels) => vowels.charAt(0));
}

function holds(text: string, words: string): boolean {
  return ` ${text} `.includes(` ${words} `);
}

/**
 * Whether a published city can be one of these names: it holds one as whole words, as `PRAHA 6` and
 * `BRUXELLES BRUSSEL` do, with an umlaut written either way.
 */
export function isCityNamed(published: string, names: readonly string[]): boolean {
  const isOther = OTHER_PLACES.some(
    (place) => holds(published, place) && !names.some((name) => holds(name, place)),
  );
  if (isOther) return false;
  const plain = contracted(published);
  return names.some((name) => {
    const short = contracted(name);
    return holds(published, name) || (short.length >= MIN_CONTRACTED_LENGTH && holds(plain, short));
  });
}
