/**
 * @fileoverview How large a statement is once every alias and star is written out, and how much text
 * it makes from one row. A statement above a limit is refused, and so is what has no size: functions
 * and types that are not available, and recursion that makes a value longer each time.
 *
 * How many rows a statement reads, joins, or groups is not measured here. The engine has its own
 * limits for that, on memory and time.
 *
 * It reads the engine's own parse of the statement, so quotes, capitals, and comments around a name
 * make no difference. Sizes err upwards: a name that several columns have counts as the widest of
 * them, and one that it cannot follow as the widest value in reach. Whether tables and columns exist
 * is left to the engine.
 * @module services/canvas/sql-size
 */

import {
  CAST_TYPES,
  COLLECTORS,
  CONSTANTS,
  COPIES,
  EXTRACTORS,
  INSTEAD,
  isAvailable,
  MAKERS,
  ROW_SOURCES,
  SCALARS,
  SHORT_BYTES,
  TEXT_COLLECTORS,
  TEXT_TYPES,
  TOP_AFTER,
  WEIGHTS,
} from './sql-functions.js';
import { notAvailable, queryTooLarge } from './sql-refusals.js';

/** Limits on a statement written out. */
const LIMITS = {
  expressions: 10_000,
  /** Tables, and SELECTs without one. */
  tables: 350,
  /** Bytes of the texts and lists that expressions make from one row. */
  texts: 200_000,
} as const;

/** Tables where a condition joins any of them, since the engine compares orders to join them in. */
const MAX_JOINED = 64;

/** Bytes of a row of the result, with the names of its columns. */
const MAX_ROW_BYTES = 600_000;

/** Bytes of a text collected with OVER, which every row has a copy of. */
const MAX_WINDOW_BYTES = 15_000;

/** Objects and arrays of the parse inside each other. A function inside another adds three. */
const MAX_LEVELS = 1_000;

/** Rounds in which the values of a recursive query have to stop getting longer. */
const MAX_ROUNDS = 5;

/** The expressions that each way to group counts as. The engine keeps a table for each. */
const GROUPING_EXPRESSIONS = 30;

/** SUMMARIZE describes each column in this many others, and with this many expressions. */
const SUMMARY_COLUMNS = 12;
const SUMMARY_EXPRESSIONS = 20;

/** The engine names a column without an alias by its expression, with short forms written out. */
const NAME_GROWTH = 6;

/** An object or an array of the engine's parse. */
export type Node = Record<string, unknown>;

type Size = Record<keyof typeof LIMITS, number>;

/** What an expression gives. */
interface Value {
  /** Bytes of one element, where the value is a collected list or text of any length. */
  readonly element?: number | undefined;
  /** Bytes of the longest text that it can be. */
  readonly width: number;
}

interface Column extends Value {
  /** Whether it comes from a star, whose columns can be fewer than here, and in another order. */
  readonly isLoose: boolean;
  /** Bytes of its name in the result. */
  readonly label: number;
  /** In lower case, or empty where it can have any name, such as one of a pivot. */
  readonly name: string;
  /** The name of its table in FROM. */
  readonly table: string;
}

/** What the names in an expression can stand for. */
interface Scope {
  /** The aliases so far, each of which stands for a whole expression of this size. */
  readonly aliases: Map<string, readonly (Value & { size: Size })[]>;
  /** The columns in reach by name. */
  readonly byName: ReadonlyMap<string, readonly Column[]>;
  /** The columns of the tables in FROM. */
  readonly from: readonly Column[];
  /** What a WITH has named, with the size of reading it once. */
  readonly named: ReadonlyMap<string, { columns: readonly Column[]; size: Size }>;
  /** The columns in FROM, and those of the queries around this one. */
  readonly reach: readonly Column[];
}

const NOTHING: Value = { width: 0 };
const NO_SCOPE: Scope = {
  aliases: new Map(),
  byName: new Map(),
  from: [],
  named: new Map(),
  reach: [],
};

const LISTS_AS_ROWS =
  'Work on rows in place of lists: unnest, GROUP BY, FILTER, and window functions do the same.';
const ANY_OTHER =
  'Aggregates, window functions, arithmetic, dates, and text functions such as concat, lower, and substring are available.';

/** The engine writes out what is around such a star once for each column. */
const NAME_COLUMNS = () =>
  notAvailable(
    'COLUMNS, or a star inside an expression,',
    'Name each column, as in avg(total_cost_eur), avg(max_eu_contribution_eur).',
  );

const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null;
const listOf = (value: unknown): readonly Node[] =>
  Array.isArray(value) ? value.filter(isNode) : [];
const nameOf = (value: unknown): string => (typeof value === 'string' ? value.toLowerCase() : '');
const namesOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(nameOf) : []);

const isQuery = ({ type }: Node): boolean => typeof type === 'string' && type.endsWith('_NODE');
const isCollector = ({ function_name }: Node): boolean => COLLECTORS.has(nameOf(function_name));
const isColumn = (node: Node): boolean => node.class === 'COLUMN_REF';
const isStar = (node: Node): boolean => node.class === 'STAR';

/** Whether this node, or one inside it, meets the condition. */
const some = (value: unknown, condition: (node: Node) => boolean): boolean =>
  isNode(value) &&
  (condition(value) || Object.values(value).some((child) => some(child, condition)));

/** Whether a comparison has columns on more than one side. */
const isLink = (comparison: Node): boolean =>
  Object.values(comparison).filter((side) => some(side, isColumn)).length > 1;

const bytesOf = (text: unknown): number => Buffer.byteLength(String(text));

const widest = (values: readonly Value[]): number =>
  values.reduce((most, { width }) => Math.max(most, width), 0);
const totalWidth = (values: readonly Value[]): number =>
  values.reduce((sum, { width }) => sum + width, 0);

/** Bytes of all columns together, with their names. */
const rowWidth = (columns: readonly Column[]): number =>
  columns.reduce((sum, { label, width }) => sum + label + width, 0);

/** Bytes of the longest value or name. */
const longest = (columns: readonly Column[]): number =>
  columns.reduce((most, { label, width }) => Math.max(most, label, width), 0);

const columnOf = (name: string, width: number, label = bytesOf(name)): Column => ({
  element: undefined,
  isLoose: false,
  label,
  name: nameOf(name),
  table: '',
  width: Math.max(width, SHORT_BYTES),
});

/** The columns of a staged table, by the bytes of the longest text in each. */
export const tableColumns = (
  columns: readonly (readonly [name: string, bytes: number])[],
): readonly Column[] => columns.map(([name, bytes]) => columnOf(name, bytes));

/** The same columns, of a table with this name, and with other names for the first ones. */
function renamed(
  columns: readonly Column[],
  names: readonly string[],
  table = '',
): readonly Column[] {
  const width = columns.some(({ isLoose }) => isLoose) ? widest(columns) : undefined;
  return columns.map((column, index) => {
    const name = names[index];
    const named = { ...column, table: table || column.table };
    if (name === undefined) return named;
    return { ...named, label: bytesOf(name), name, ...(width && { element: undefined, width }) };
  });
}

/** Columns that can have any name, each as long as the longest of these. */
const anonymous = (columns: readonly Column[], width = longest(columns)): Column[] =>
  columns.map(({ label }) => columnOf('', width, label));

/** The scope of an expression beside these columns, with that of the query around it. */
function beside(outer: Scope, from: readonly Column[]): Scope {
  const reach = [...outer.reach, ...from];
  return {
    aliases: new Map(outer.aliases),
    byName: Map.groupBy(reach, ({ name }) => name),
    from,
    named: outer.named,
    reach,
  };
}

const argumentsOf = (call: Node): unknown[] =>
  listOf(call.arguments).map(({ expression: given }) => given);

/** The value of a constant, when it is a whole number or a text. */
function constantOf(value: unknown): number | string | undefined {
  if (!isNode(value)) return;
  if (value.function_name === '-') {
    const [first, ...others] = argumentsOf(value);
    const number = constantOf(first);
    return typeof number === 'number' && others.length === 0 ? -number : undefined;
  }
  if (value.class !== 'CONSTANT' || !isNode(value.literal)) return;
  const { kind, text } = value.literal;
  if (kind === 'STRING') return String(text);
  const number = Number(text);
  return kind === 'INTEGER' && Number.isFinite(number) ? number : undefined;
}

/** Whether anything else in the same SELECT uses the alias of this column. */
function isUsed(item: Node, { cte_map, from_table, ...select }: Node): boolean {
  const alias = nameOf(item.alias);
  const others = listOf(select.select_list).filter((other) => other !== item);
  return (
    alias !== '' &&
    some({ ...select, select_list: others }, (node) => namesOf(node.column_names).at(-1) === alias)
  );
}

/** Elements in a slice such as `list(title ORDER BY total_cost_eur DESC)[1:3]`, where it says so. */
function sliceLength({ children }: Node): number | undefined {
  const [, start, ...ends] = listOf(children);
  // The parse has an empty list for a side that is left out, as in `[:3]`.
  const isLeftOut = start?.function_name === 'list_value' && argumentsOf(start).length === 0;
  const first = isLeftOut ? 1 : constantOf(start);
  const [last, ...others] = ends.map(constantOf);
  if (typeof first !== 'number' || typeof last !== 'number' || others.length > 0) return;
  return first > 0 && last >= first ? last - first + 1 : undefined;
}

const otherThan = (name: string): string =>
  /^(?:array|list|map|struct)_/.test(name) ? LISTS_AS_ROWS : ANY_OTHER;

/** A collected value that has to be kept to a length as the statement runs. */
interface Collected {
  /** Whether it is a column of its own, which the engine names by its expression. */
  isColumn: boolean;
  /** Bytes that it can have. */
  readonly most: number;
}

/** Measures one statement. */
export class StatementSize {
  /** What the statement collects that has to be kept to a length. */
  readonly collected = new Map<Node, Collected>();
  readonly #most: number;
  readonly #sql: Buffer;
  readonly #tables: ReadonlyMap<string, readonly Column[]>;
  #isInRecursion = false;
  /** Whether a condition joins any of the tables. */
  #isJoined = false;
  #level = 0;
  /** The item or clause that is measured now, for an error to name. */
  #part: unknown;
  #size: Size = { expressions: 0, tables: 0, texts: 0 };

  /**
   * Takes the staged tables by name, from {@link tableColumns}, and the bytes that a collected value
   * can have where it is more than read.
   */
  constructor(sql: string, tables: ReadonlyMap<string, readonly Column[]>, most: number) {
    this.#most = most;
    this.#sql = Buffer.from(sql);
    this.#tables = tables;
  }

  /**
   * Measures the query whose rows are the result.
   *
   * Throws `ValidationError`, reason `denied_function` or `query_too_large`.
   */
  measure(query: Node): void {
    const columns = this.#query(query, NO_SCOPE, true);
    if (this.#isJoined && this.#size.tables > MAX_JOINED) throw queryTooLarge('joined', MAX_JOINED);
    // Bound the projected expressions in one row, independently of the requested page length.
    if (rowWidth(columns) > MAX_ROW_BYTES) throw queryTooLarge('row', MAX_ROW_BYTES);
  }

  /** Adds this many times to the size. Throws when that goes above a limit, and says where. */
  #add(more: Partial<Size>, times = 1): void {
    for (const key of Object.keys(more) as (keyof Size)[]) {
      this.#size[key] += (more[key] ?? 0) * times;
      // A size can be too large for a number, and is no number then.
      if (!(this.#size[key] <= LIMITS[key])) throw queryTooLarge(key, LIMITS[key], this.#written());
    }
  }

  /** What the work gives, and the size that it adds. */
  #sized<T>(work: () => T): { result: T; size: Size } {
    const { expressions, tables, texts } = this.#size;
    const result = work();
    const size = {
      expressions: this.#size.expressions - expressions,
      tables: this.#size.tables - tables,
      texts: this.#size.texts - texts,
    };
    return { result, size };
  }

  /** A new text of this many bytes. */
  #text(width: number): Value {
    this.#add({ texts: width });
    return { width };
  }

  /** The part that is measured now, as it stands in the SQL. */
  #written(): string {
    if (!isNode(this.#part)) return String(this.#part);
    const start = Number(this.#part.query_location);
    const end = start + Number(this.#part.query_location_length);
    return this.#sql.subarray(start, end).toString() || nameOf(this.#part.alias);
  }

  /** Keeps count of the levels around whatever `work` measures. */
  #inside<T>(work: () => T): T {
    this.#level += 1;
    if (this.#level > MAX_LEVELS) throw queryTooLarge('levels', MAX_LEVELS);
    const result = work();
    this.#level -= 1;
    return result;
  }

  /** Everything in a node except these keys. What rows are sorted by is written out as well. */
  #rest(node: Node, scope: Scope, done: readonly string[] = [], isRead = false): number {
    let sum = 0;
    for (const [key, child] of Object.entries(node)) {
      if (done.includes(key)) continue;
      const { width } = this.#expression(child, scope, isRead);
      if (key === 'orders' || key === 'partitions') this.#add({ texts: width });
      sum += width;
    }
    return sum;
  }

  /** @param isRead Whether what is around the expression only reads its value. */
  #expression(node: unknown, scope: Scope, isRead = false): Value {
    if (!isNode(node)) return NOTHING;
    return this.#inside(() => {
      if (isQuery(node)) return { width: rowWidth(this.#query(node, scope)) };
      if (typeof node.class === 'string') {
        this.#add({ expressions: 1 });
        const { element, width } = this.#value(node, scope, isRead);
        return { element, width: Math.max(width, SHORT_BYTES) };
      }
      // `ORDER BY ALL`
      if ('null_order' in node && isNode(node.expression) && isStar(node.expression)) {
        return { width: rowWidth(this.#star(node.expression, scope)) };
      }
      // A list, or a part of the node around it, such as an argument with its name.
      return { width: this.#rest(node, scope, [], isRead) };
    });
  }

  #value(node: Node, scope: Scope, isRead: boolean): Value {
    switch (node.class) {
      case 'BETWEEN':
      case 'COMPARISON':
        this.#rest(node, scope, [], true);
        this.#isJoined ||= isLink(node);
        return NOTHING;
      case 'CASE': {
        const checks = listOf(node.case_checks);
        for (const { when_expr } of checks) this.#expression(when_expr, scope);
        const results = [...checks.map(({ then_expr }) => then_expr), node.else_expr];
        return { width: widest(results.map((result) => this.#expression(result, scope))) };
      }
      case 'CAST':
        return this.#cast(node, scope);
      case 'COLLATE': {
        const width = this.#rest(node, scope);
        this.#add({ texts: width * 4 });
        return { width };
      }
      case 'COLUMN_REF':
        return this.#column(node, scope);
      case 'CONJUNCTION':
        this.#rest(node, scope);
        return NOTHING;
      case 'CONSTANT':
        return { width: bytesOf(isNode(node.literal) ? node.literal.text : '') };
      case 'FUNCTION':
      case 'WINDOW':
        return this.#call(node, scope, isRead);
      case 'LAMBDA':
        throw notAvailable('A lambda', LISTS_AS_ROWS);
      case 'OPERATOR':
        return this.#operator(node, scope);
      case 'STAR':
        throw NAME_COLUMNS();
      case 'SUBQUERY':
        this.#rest(node, scope, ['subquery']);
        return this.#expression(node.subquery, scope);
      default:
        // Such as a column by its number, `#1`.
        return { width: Math.max(this.#rest(node, scope), widest(scope.reach)) };
    }
  }

  #cast(node: Node, scope: Scope): Value {
    const name = String(isNode(node.type_expr) ? node.type_expr.type_name : '');
    if (!CAST_TYPES.has(name.toLowerCase())) {
      throw notAvailable(
        `A cast to ${name}`,
        'Cast to a number, VARCHAR, BOOLEAN, DATE, or TIMESTAMP.',
      );
    }
    // A cast that fails quotes the whole text in its error.
    const text = this.#text(this.#expression(node.child, scope).width);
    return TEXT_TYPES.has(name.toLowerCase()) ? text : NOTHING;
  }

  #column(node: Node, { aliases, byName, reach }: Scope): Value {
    const name = namesOf(node.column_names).at(-1) ?? '';
    const known = [...(aliases.get(name) ?? []), ...(byName.get(name) ?? [])];
    // The engine names a subquery that has no name.
    const isTable = name.startsWith('unnamed_') || reach.some(({ table }) => table === name);
    if (known.length === 0 && isTable) {
      throw notAvailable(
        `The table ${name} as a value`,
        'Name one of its columns, as in count(DISTINCT project_id).',
      );
    }
    for (const { size } of aliases.get(name) ?? []) this.#add(size);
    const values = known.length > 0 ? [...known, ...(byName.get('') ?? [])] : reach;
    const [only, ...others] = values;
    return only && others.length === 0 ? only : { width: widest(values) };
  }

  /** `*` or `t.*` in a SELECT list, or the `ALL` in `ORDER BY ALL`. */
  #star(node: Node, scope: Scope): readonly Column[] {
    if (isNode(node.expr)) throw NAME_COLUMNS();
    const table = nameOf(node.relation_name);
    const from = table === '' ? scope.from : scope.reach.filter((column) => column.table === table);
    this.#add({ expressions: from.length + 1 });
    const width = Math.max(this.#rest(node, scope), longest(from));
    const changes = [node.rename_list, node.replace_list].flatMap(listOf);
    const isPlain = changes.length === 0;
    const names = isPlain ? 0 : bytesOf(JSON.stringify(node.rename_list));
    // With RENAME or REPLACE, any of the columns can have another name, or another value.
    return (isPlain ? from : anonymous(from, width)).map((column) => ({
      ...column,
      isLoose: true,
      label: column.label + names,
      table: '',
    }));
  }

  #operator(node: Node, scope: Scope): Value {
    const type = String(node.type);
    if (/^(?:COMPARE_|GROUPING|OPERATOR_(?:IS_|NOT))/.test(type)) {
      this.#rest(node, scope, [], true);
      return NOTHING;
    }
    const isSlice = type === 'ARRAY_SLICE';
    const count = isSlice ? sliceLength(node) : undefined;
    const isRead = count !== undefined || type === 'ARRAY_EXTRACT';
    const values = listOf(node.children).map((child) => this.#expression(child, scope, isRead));
    const [source = NOTHING] = values;
    if (isSlice) return this.#text(source.element && count ? source.element * count : source.width);
    if (type === 'ARRAY_EXTRACT') return { width: source.element ?? source.width };
    // Such as COALESCE, which gives back one of its values.
    return { width: widest(values) };
  }

  #call(node: Node, scope: Scope, isRead: boolean): Value {
    const name = nameOf(node.function_name);
    if (!isAvailable(name)) {
      throw notAvailable(`The function ${name}`, INSTEAD.get(name) ?? otherThan(name));
    }
    const given = argumentsOf(node);
    const constants = given.map(constantOf);
    const make = MAKERS.get(name);
    const weight = WEIGHTS.get(name) ?? 0;
    // One that cuts a text to a length can be given one of any length.
    const endless = given.map(() => Number.POSITIVE_INFINITY);
    const isCut = Number.isFinite(
      make?.({ constants, width: Number.POSITIVE_INFINITY, widths: endless }),
    );
    const isReader = (SCALARS.has(name) && weight === 0) || EXTRACTORS.has(name) || isCut;
    const { result: values, size } = this.#sized(() =>
      given.map((argument) => this.#expression(argument, scope, isReader)),
    );
    this.#add(size, (COPIES.get(name) ?? 1) - 1);
    this.#rest(node, scope, ['arguments']);
    const width = totalWidth(values);
    this.#add({ texts: weight && width * weight });

    if (COLLECTORS.has(name)) return this.#collect(node, 2 * widest(values), isRead);
    if (make) {
      const made = make({ constants, width, widths: values.map((value) => value.width) });
      if (made === undefined) {
        throw notAvailable(`${name} with these arguments`, CONSTANTS.get(name) ?? otherThan(name));
      }
      return this.#text(made);
    }
    if (SCALARS.has(name)) return NOTHING;
    if (EXTRACTORS.has(name)) return { width: values[0]?.element ?? widest(values) };

    const single = TOP_AFTER.get(name);
    if (single === undefined || given.length <= single) return { width: widest(values) };
    const top = constants[single];
    if (typeof top !== 'number') {
      throw notAvailable(
        `${name} with these arguments`,
        `Give the number of values as a constant, as in ${name}(${single === 1 ? 'x' : 'title, x'}, 3).`,
      );
    }
    return this.#text(2 * widest(values) * Math.max(top, 1));
  }

  /** A text or list of the values of many rows, where one value has these bytes in it. */
  #collect(node: Node, element: number, isRead: boolean): Value {
    const name = nameOf(node.function_name);
    const isWindow = node.class === 'WINDOW';
    if (isWindow && !TEXT_COLLECTORS.has(name)) {
      throw notAvailable(
        `${name} with OVER`,
        'Collect with GROUP BY in a common table expression, and join it to the rows.',
      );
    }
    const mostOfGroup = isRead ? Number.POSITIVE_INFINITY : this.#most;
    const most = isWindow ? MAX_WINDOW_BYTES : mostOfGroup;
    if (Number.isFinite(most)) this.collected.set(node, { isColumn: false, most });
    return { element, width: most };
  }

  // --- Rows ---

  /** @param isResult Whether the rows of the query are those of the result. */
  #query(node: Node, scope: Scope, isResult = false): readonly Column[] {
    return this.#inside(() => {
      const named = new Map(scope.named);
      const inner: Scope = { ...scope, named };
      for (const { key, value } of listOf(isNode(node.cte_map) ? node.cte_map.map : undefined)) {
        const { aliases, materialized, query_node, ...keys } = value as Node;
        const { result, size } = this.#sized(() => this.#query(query_node as Node, inner));
        this.#rest(keys, inner);
        // The engine makes its rows once, however many times they are read, unless told not to.
        const isCopied = materialized === 'CTE_MATERIALIZE_NEVER';
        named.set(nameOf(key), {
          columns: renamed(result, namesOf(aliases)),
          size: isCopied ? size : { expressions: result.length, tables: 1, texts: 0 },
        });
      }
      return this.#body(node, inner, isResult);
    });
  }

  #body(node: Node, scope: Scope, isResult: boolean): readonly Column[] {
    switch (node.type) {
      case 'RECURSIVE_CTE_NODE':
        return this.#recursion(node, scope);
      case 'SELECT_NODE':
        return this.#select(node, scope, isResult);
      case 'SET_OPERATION_NODE': {
        const sides = listOf(node.children).map((side) => this.#query(side, scope));
        const all = sides.flat();
        const first = node.setop_type === 'UNION_BY_NAME' ? all : (sides[0] ?? []);
        // The names are those of one side, and the values those of all.
        const columns = anonymous(first, longest(all));
        this.#rest(node, beside(scope, columns), ['children', 'cte_map']);
        return columns;
      }
      default:
        throw notAvailable(
          `${String(node.type).replace(/(?:_QUERY)?_NODE$/, '')} inside a query`,
          'Write one SELECT. The staged tables cannot be changed.',
        );
    }
  }

  #select(node: Node, scope: Scope, isResult: boolean): readonly Column[] {
    const around = this.#part;
    this.#part = node.from_table;
    const { result: from, size } = this.#sized(() => this.#from(node.from_table, scope));
    if (size.tables === 0) this.#add({ tables: 1 });
    const inner = beside(scope, from);
    const columns: Column[] = [];
    for (const item of listOf(node.select_list)) {
      this.#part = item;
      if (isStar(item)) {
        columns.push(...this.#star(item, inner));
        continue;
      }
      const isAlone =
        isResult && item.class === 'FUNCTION' && isCollector(item) && !isUsed(item, node);
      const { result: value, size: added } = this.#sized(() =>
        this.#expression(item, inner, isAlone),
      );
      columns.push(this.#item(item, isAlone ? NOTHING : value));
      const alias = nameOf(item.alias);
      const others = inner.aliases.get(alias) ?? [];
      if (alias === '') continue;
      // The name counts as one of the expressions wherever it stands.
      const size = { ...added, expressions: added.expressions - 1 };
      inner.aliases.set(alias, [...others, { ...value, size }]);
    }

    const sets = listOf(node.group_sets);
    this.#part = 'GROUP BY';
    this.#add({ expressions: sets.length * GROUPING_EXPRESSIONS + sets.flat().length });
    this.#part = 'what follows FROM';
    this.#rest(node, inner, ['cte_map', 'from_table', 'select_list']);
    this.#part = around;
    return columns;
  }

  /** The column that an item of a SELECT list gives. */
  #item(item: Node, { element, width }: Value): Column {
    const collected = this.collected.get(item);
    if (collected) collected.isColumn = true;
    const name = nameOf(item.alias) || (namesOf(item.column_names).at(-1) ?? '');
    // unnest gives the parts of a value as columns with names of their own.
    if (name !== '' && item.function_name !== 'unnest') {
      return { ...columnOf(name, width), element };
    }
    const written = Number(item.query_location_length ?? 0) * NAME_GROWTH;
    return { ...columnOf('', width, written), element };
  }

  /** A recursive query can count, and carry values along, but not make them longer each time. */
  #recursion(node: Node, scope: Scope): readonly Column[] {
    if (this.#isInRecursion) {
      throw notAvailable(
        'A recursive query inside another',
        'Write them one after the other in the same WITH.',
      );
    }
    let columns = renamed(this.#query(node.left as Node, scope), namesOf(node.aliases));
    this.#rest(node, scope, ['cte_map', 'left', 'right']);
    this.#isInRecursion = true;
    const size = { ...this.#size };
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      this.#size = { ...size };
      const self = { columns, size: { expressions: columns.length, tables: 1, texts: 0 } };
      const named = new Map(scope.named).set(nameOf(node.cte_name), self);
      const step = this.#query(node.right as Node, { ...scope, named });
      const isAligned =
        step.length === columns.length && [...columns, ...step].every(({ isLoose }) => !isLoose);
      const grown = columns.map((column, index): Column => {
        const made = isAligned ? [step[index] ?? column] : step;
        return { ...column, element: undefined, width: Math.max(column.width, widest(made)) };
      });
      if (grown.every(({ width }, index) => width === columns[index]?.width)) {
        this.#isInRecursion = false;
        return columns;
      }
      columns = grown;
    }
    throw notAvailable(
      'A recursive query that makes a text or list longer each time',
      'Let it count, and make the text in the SELECT that reads it.',
    );
  }

  #from(node: unknown, scope: Scope): readonly Column[] {
    if (!isNode(node)) return [];
    return this.#inside(() => {
      const table = nameOf(node.alias) || nameOf(node.table_name);
      return renamed(this.#source(node, scope), namesOf(node.column_name_alias), table);
    });
  }

  #source(node: Node, scope: Scope): readonly Column[] {
    switch (node.type) {
      case 'BASE_TABLE': {
        const name = nameOf(node.table_name);
        // What a WITH has named has no schema.
        const isStaged = nameOf(node.schema_name) !== '' || nameOf(node.catalog_name) !== '';
        const query = isStaged ? undefined : scope.named.get(name);
        this.#add(query?.size ?? { tables: 1 });
        this.#rest(node, scope);
        return query?.columns ?? this.#tables.get(name) ?? [];
      }
      case 'EXPRESSION_LIST': {
        const lines = listOf(node.values).map((cells) =>
          Object.values(cells).map((cell) => this.#expression(cell, scope)),
        );
        return (lines[0] ?? []).map((_, index) =>
          columnOf('', widest(lines.flatMap((line) => line[index] ?? []))),
        );
      }
      case 'JOIN': {
        const left = this.#from(node.left, scope);
        // The second side can use the columns of the first.
        const right = this.#from(node.right, beside(scope, left));
        const columns = [...left, ...right];
        this.#isJoined ||= node.ref_type === 'NATURAL' || namesOf(node.using_columns).length > 0;
        // A join can give a long value to many rows.
        this.#add({ texts: widest(columns) });
        this.#rest(node, beside(scope, columns), ['left', 'right']);
        return columns;
      }
      case 'PIVOT':
        return this.#pivot(node, scope);
      case 'SHOW_REF': {
        const columns = isNode(node.query) ? this.#query(node.query, scope) : [];
        this.#add({ expressions: columns.length * SUMMARY_EXPRESSIONS });
        // One row for each column, whose name is a value here.
        return Array.from({ length: SUMMARY_COLUMNS }, () => columnOf('', longest(columns)));
      }
      case 'SUBQUERY':
        this.#rest(node, scope, ['subquery']);
        return this.#query((node.subquery as Node).node as Node, scope);
      case 'TABLE_FUNCTION': {
        const call = node.function as Node;
        const name = nameOf(call.function_name);
        if (!ROW_SOURCES.has(name)) {
          throw notAvailable(
            `The function ${name} in FROM`,
            'Read the tables projects and participations, or rows from range, generate_series, or unnest.',
          );
        }
        this.#add({ tables: 1 });
        this.#rest(node, scope, ['function']);
        const width = this.#rest(call, scope);
        // The others give numbers and dates.
        return [columnOf('', name === 'unnest' ? width : SHORT_BYTES)];
      }
      default:
        return [columnOf('', this.#rest(node, scope))];
    }
  }

  /** PIVOT makes a column for each aggregate and each combination of the values that it lists. */
  #pivot(node: Node, scope: Scope): readonly Column[] {
    if (some(node.aggregates, isCollector)) {
      throw notAvailable(
        'Collecting values in PIVOT',
        "Collect with FILTER, as in string_agg(acronym, '; ') FILTER (status = 'SIGNED').",
      );
    }
    const source = this.#from(node.source, scope);
    const inner = beside(scope, source);
    const lists = listOf(node.pivots).map(({ entries }) => listOf(entries));
    const count = lists.reduce((product, entries) => product * entries.length, 1);
    const { result: aggregates, size } = this.#sized(() =>
      listOf(node.aggregates).map((item) => this.#item(item, this.#expression(item, inner))),
    );
    this.#add(size, count - 1);
    this.#rest(node, inner, ['aggregates', 'source']);
    // UNPIVOT has no aggregates, and gives the values and names of the columns that it lists.
    if (aggregates.length === 0) return anonymous(source);

    // Each new column is named by its values, and by its aggregate where there are several.
    const names = lists.map((entries) =>
      entries.map(({ alias, star_expr }) => ({
        width: bytesOf(alias) + this.#expression(star_expr, inner).width,
      })),
    );
    const label = names.reduce((sum, values) => sum + widest(values), 0);
    const made = Array.from({ length: count }, () => aggregates).flat();
    return [
      ...source.map((column) => ({ ...column, table: '' })),
      ...made.map((column) => ({ ...column, label: column.label + label, name: '' })),
    ];
  }
}
