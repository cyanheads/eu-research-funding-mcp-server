/**
 * @fileoverview The functions and types a query may use, by what each gives back, and what to write
 * in place of some that are not here.
 *
 * A function of the engine that no list names is not available, so a new one stays out until
 * somebody has looked at what it gives back. Names are as the engine's parser has them, which turns
 * `extract(year FROM d)` into `date_part`, and `x || y` into a function called `||`.
 * @module services/canvas/sql-functions
 */

const words = (text: string): readonly string[] => text.trim().split(/\s+/);

/** What every value counts as at least. A number or a date is no longer than this as a text. */
export const SHORT_BYTES = 50;

/** These give a number, a date, a truth value, or one character, whatever they are given. */
export const SCALARS: ReadonlySet<string> = new Set(
  words(`
  - * / // % ** ^ @ & | << >> ~ !__postfix ^@ && @> <@ ~~ !~~ ~~* !~~* ~~~
  like_escape not_like_escape ilike_escape not_ilike_escape
  abs acos acosh asin asinh atan atan2 atanh bit_count cbrt ceil ceiling cos cosh cot degrees
  divide even exp factorial fdiv floor fmod gamma gcd greatest_common_divisor isfinite isinf isnan
  lcm least_common_multiple lgamma ln log log10 log2 mod multiply nextafter pi pow power radians
  random round round_even roundbankers sign signbit sin sinh sqrt subtract tan tanh trunc xor
  approx_count_distinct avg bit_and bit_or bit_xor bool_and bool_or corr count count_if count_star
  countif covar_pop covar_samp cume_dist dense_rank entropy favg fsum geomean geometric_mean
  kahan_sum kurtosis kurtosis_pop mad mean ntile percent_rank product rank rank_dense regr_avgx
  regr_avgy regr_count regr_intercept regr_r2 regr_slope regr_sxx regr_sxy regr_syy row_number sem
  skewness stddev stddev_pop stddev_samp sum sum_no_overflow sumkahan var_pop var_samp variance wavg
  weighted_avg
  ascii bit_length char_length character_length chr contains ends_with instr length octet_length ord
  position prefix regexp_full_match regexp_matches starts_with strlen strpos suffix unicode
  array_contains array_has array_has_all array_has_any array_indexof array_length array_position
  array_unique cardinality len list_avg list_contains list_count list_has list_has_all list_has_any
  list_indexof list_median list_position list_sum list_unique
  age century current_date current_localtimestamp date_add date_diff date_sub date_trunc
  datediff datesub datetrunc day dayname dayofmonth dayofweek dayofyear days_in_month
  decade epoch epoch_ms epoch_ns epoch_us era get_current_timestamp hour isodow isoyear julian
  last_day make_date make_timestamp microsecond millennium millisecond minute month monthname now
  quarter second strptime time_bucket to_days to_hours to_microseconds to_milliseconds to_minutes
  to_months to_quarters to_seconds to_timestamp to_weeks to_years today transaction_timestamp
  try_strptime week weekday weekofyear year yearweek
`),
);

/** These give back one of the values they are given, or for `date_part` a number for each. */
export const VALUES: ReadonlySet<string> = new Set(
  words(`
  any_value arbitrary arg_max arg_max_null arg_max_nulls_last arg_min arg_min_null
  arg_min_nulls_last argmax argmin constant_or_null date_part datepart fill first first_value greatest
  if lag last last_value lead least list_any_value list_max list_min max max_by median min min_by mode
  nth_value nullif unnest
`),
);

/** These give back one element of a list. */
export const EXTRACTORS: ReadonlySet<string> = new Set(
  words('array_extract list_element list_extract'),
);

/** These put the texts of many rows into one. */
export const TEXT_COLLECTORS: ReadonlySet<string> = new Set(
  words('group_concat listagg string_agg'),
);

/** These put the values of many rows into one text or list. */
export const COLLECTORS: ReadonlySet<string> = new Set([
  ...TEXT_COLLECTORS,
  ...words('array_agg histogram list'),
]);

/** These give rows in FROM, a batch at a time. */
export const ROW_SOURCES: ReadonlySet<string> = new Set(['generate_series', 'range', 'unnest']);

/**
 * With one argument more than this, a number, these give back a list of that many values: the
 * largest three with `max(x, 3)`.
 */
export const TOP_AFTER: ReadonlyMap<string, number> = new Map([
  ['max', 1],
  ['min', 1],
  ...words(
    'arg_max arg_max_null arg_max_nulls_last arg_min arg_min_null arg_min_nulls_last argmax argmin max_by min_by',
  ).map((name): [string, number] => [name, 2]),
]);

/** The engine writes the arguments of these out this many times. */
export const COPIES: ReadonlyMap<string, number> = new Map(
  words('array_to_string nullif split_part wavg weighted_avg').map((name) => [name, 2]),
);

/**
 * What these functions take counts like this many texts made from it. Patterns are matched against a
 * text again and again, and an error of `strptime` quotes the whole text.
 */
export const WEIGHTS: ReadonlyMap<string, number> = new Map([
  ...words(
    'regexp_extract regexp_extract_all regexp_full_match regexp_matches regexp_replace regexp_split_to_array',
  ).map((name): [string, number] => [name, 4]),
  ['strptime', 1],
]);

/** Characters that have more than one byte in UTF-8 have four at most. */
const CHARACTER_BYTES = 4;

/** Bytes of one element in a list, however short the element is. */
const ELEMENT_BYTES = 24;

/** Digits of the longest number, with its separators. */
const LONGEST_NUMBER = 500;

/** The arguments of one call. */
export interface Given {
  /** Their constants, in order. Undefined for one that is no constant. */
  readonly constants: readonly (number | string | undefined)[];
  /** Bytes that all of them together can have. */
  readonly width: number;
  /** Bytes that each can have, {@link SHORT_BYTES} at least. */
  readonly widths: readonly number[];
}

/** Most bytes that a call can make, or undefined when its constants do not say. */
type Made = (given: Given) => number | undefined;

const times =
  (growth: number): Made =>
  ({ width }) =>
    width * growth;

/** Keeps as many characters as a constant says, and otherwise what there was. */
const cutAt =
  (position: number): Made =>
  ({ constants, width }) => {
    const count = constants[position];
    return typeof count === 'number' && count >= 0
      ? Math.min(width, count * CHARACTER_BYTES)
      : width;
  };

const padded: Made = ({ constants: [, count] }) =>
  typeof count === 'number' ? Math.max(count, 0) * CHARACTER_BYTES : undefined;

/** A format whose fields are at most two digits wide, and take no width from an argument. */
const formatted =
  (tooWide: RegExp): Made =>
  ({ constants: [format], width }) => {
    if (typeof format !== 'string' || tooWide.test(format)) return;
    const fields = format.match(/[{%]/g)?.length ?? 0;
    return Buffer.byteLength(format) + fields * (width + LONGEST_NUMBER);
  };

const series: Made = ({ constants }) => {
  const numbers = constants.filter((value) => typeof value === 'number');
  if (numbers.length !== constants.length) return;
  const [first = 0, second, step = 1] = numbers;
  const [start, stop] = second === undefined ? [0, first] : [first, second];
  return SHORT_BYTES + (Math.abs((stop - start) / (step || 1)) + 1) * ELEMENT_BYTES;
};

/** Numbers and dates make a number or a date. Lists, which are always wider, are put together. */
const added: Made = ({ constants, width, widths }) =>
  constants.some((value) => typeof value === 'number') || Math.max(...widths) <= SHORT_BYTES
    ? 0
    : width;

/** One value, or one for each in a list such as `[0.25, 0.75]`, whose numbers count double. */
const quantiles: Made = ({ widths: [value = 0, positions = 0] }) =>
  value * Math.ceil(positions / SHORT_BYTES);

/** These make a new text or list. */
export const MAKERS: ReadonlyMap<string, Made> = new Map<string, Made>([
  ...words(`
    || concat ltrim reverse rtrim trim typeof
    array_cat array_concat array_distinct array_intersect array_reverse array_reverse_sort
    array_slice array_sort flatten list_cat list_concat list_distinct list_intersect list_reverse
    list_reverse_sort list_slice list_sort
  `).map((name): [string, Made] => [name, times(1)]),
  ...words('+ add').map((name): [string, Made] => [name, added]),
  ...words('approx_quantile quantile quantile_cont quantile_disc').map((name): [string, Made] => [
    name,
    quantiles,
  ]),
  // Written out as a text, a list has a second character for each quote and backslash in it.
  ...words('list_append list_prepend list_value row').map((name): [string, Made] => [
    name,
    times(2),
  ]),
  [
    // With names for its groups it gives all of them.
    'regexp_extract',
    ({ constants, width }) =>
      constants.length < 3 || typeof constants[2] === 'number' ? width : undefined,
  ],
  // The most that any character gains in bytes.
  ...words('lcase lower ucase upper').map((name): [string, Made] => [name, times(1.5)]),
  ['strip_accents', times(4 / 3)],
  ['translate', times(CHARACTER_BYTES)],
  ...words('left right').map((name): [string, Made] => [name, cutAt(1)]),
  ...words('substr substring').map((name): [string, Made] => [name, cutAt(2)]),
  ...words('lpad rpad').map((name): [string, Made] => [name, padded]),
  ['format', formatted(/\{[^}]*(?:\d{3}|\{)/)],
  ['printf', formatted(/%[^a-z%]*(?:\d{3}|\*)/i)],
  ...words('generate_series range').map((name): [string, Made] => [name, series]),
  // The separator stands between all the others.
  ['concat_ws', ({ constants, width }) => width * constants.length],
  // Two characters of a format, such as %c, make a date with its time.
  ['strftime', times(12)],
  // Each part of the text is an element of a list, and can be a single character.
  ...words(
    'regexp_extract_all regexp_split_to_array split split_part str_split str_split_regex string_split string_split_regex string_to_array',
  ).map((name): [string, Made] => [name, times(1 + ELEMENT_BYTES)]),
  [
    // As a text, a list has two characters between its elements already.
    'array_to_string',
    ({ constants: [, separator], width }) =>
      typeof separator === 'string'
        ? width * Math.max(1, (1 + Buffer.byteLength(separator)) / 3)
        : undefined,
  ],
  [
    'replace',
    ({ constants: [, from, to], width }) => {
      if (typeof from !== 'string' || typeof to !== 'string') return;
      if (from === '') return width;
      return width * Math.max(1, Buffer.byteLength(to) / Buffer.byteLength(from));
    },
  ],
  [
    // A pattern can match before every character, and the new text can repeat what it matched.
    'regexp_replace',
    ({ constants: [, , to], width }) =>
      typeof to === 'string' ? width * (1 + 2 * Buffer.byteLength(to)) : undefined,
  ],
]);

/** What a query may call outside FROM. */
export const isAvailable = (name: string): boolean =>
  SCALARS.has(name) ||
  VALUES.has(name) ||
  EXTRACTORS.has(name) ||
  COLLECTORS.has(name) ||
  MAKERS.has(name);

/** Those of the types below that make a text. */
export const TEXT_TYPES: ReadonlySet<string> = new Set(
  words('bpchar char nvarchar string text varchar'),
);

/** The types a value can be cast to, in lower case. Each holds one value. */
export const CAST_TYPES: ReadonlySet<string> = new Set([
  ...TEXT_TYPES,
  ...words(`
    bigint bool boolean dec decimal double float float4 float8 hugeint int int1 int128 int16 int2
    int32 int4 int64 int8 integer integral logical long numeric real short signed smallint tinyint
    ubigint uhugeint uint128 uint16 uint32 uint64 uint8 uinteger usmallint utinyint
    date datetime interval time timestamp timestamptz
  `),
  'timestamp with time zone',
]);

const EITHER = "CASE WHEN country = 'DE' THEN 'Germany' ELSE country END chooses between values.";
const FILLED = 'coalesce(city, country) gives the first value that is not NULL.';
const COMPARED =
  "Compare names with ILIKE '%name%', or with lower(strip_accents(a)) = lower(strip_accents(b)).";
const COLUMNS = 'Select the columns on their own. Every row comes back as an object.';
const STEPS =
  'floor(max_eu_contribution_eur / 1000000) puts amounts into steps of a million, and start_year - start_year % 5 puts years into fives.';

/** What does the job of a function that is not available. */
export const INSTEAD: ReadonlyMap<string, string> = new Map([
  ['approx_top_k', 'Count with GROUP BY, and take the first with ORDER BY and LIMIT.'],
  ['bar', 'Select the number itself.'],
  ['damerau_levenshtein', COMPARED],
  ['dateadd', 'Add an interval, as in start_date + INTERVAL 1 YEAR.'],
  ['decode', EITHER],
  ['editdist3', COMPARED],
  ['equi_width_bins', STEPS],
  ['generate_series', 'It works in FROM, as in SELECT * FROM generate_series(2014, 2027).'],
  ['getdate', 'Use current_date.'],
  ['iif', EITHER],
  ['isnull', FILLED],
  ['jaccard', COMPARED],
  ['jaro_similarity', COMPARED],
  ['jaro_winkler_similarity', COMPARED],
  ['json_group_array', 'Collect with list(DISTINCT country ORDER BY country).'],
  ['json_object', COLUMNS],
  ['levenshtein', COMPARED],
  ['map', COLUMNS],
  ['nvl', FILLED],
  ['repeat', 'Select the number itself.'],
  ['row_to_json', COLUMNS],
  [
    'struct_pack',
    `${COLUMNS} For one text of several, use concat_ws(': ', organization, country).`,
  ],
  ['switch', EITHER],
  ['to_char', "Use strftime(start_date, '%Y-%m') for dates and round(x, 2) for numbers."],
  ['to_date', 'Cast the text, as in CAST(x AS DATE).'],
  ['to_json', COLUMNS],
  ['width_bucket', STEPS],
]);

/** What the constants of a function have to be, where it is available with constants only. */
export const CONSTANTS: ReadonlyMap<string, string> = new Map([
  ['array_to_string', "Give the separator as a constant, as in array_to_string(names, '; ')."],
  [
    'format',
    "Give the format as a constant, with fields at most two digits wide, as in format('{:.1f} %', x).",
  ],
  ['generate_series', 'Give whole numbers, or read it in FROM, where it takes columns and dates.'],
  ['lpad', "Give the length as a number, as in lpad(x, 2, '0')."],
  [
    'printf',
    "Give the format as a constant, with fields at most two digits wide, as in printf('%.1f', x).",
  ],
  ['range', 'Give whole numbers, or read it in FROM, where it takes columns and dates.'],
  ['regexp_extract', "Take one group at a time, as in regexp_extract(topic, '(\\d{4})', 1)."],
  [
    'regexp_replace',
    "Give the new text as a constant, as in regexp_replace(title, '\\s+', ' ', 'g').",
  ],
  ['replace', `Give both texts as constants, as in replace(title, '&', 'and'). ${EITHER}`],
  ['rpad', "Give the length as a number, as in rpad(x, 10, ' ')."],
]);
