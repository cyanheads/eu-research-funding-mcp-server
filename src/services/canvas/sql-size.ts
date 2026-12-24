/**
 * @fileoverview How large a statement is once every alias, subquery, and common table expression is
 * written out where it is used, and how much text it makes from one row. On the way it refuses what
 * has no size: functions and types that are not available, and recursion that makes a value longer
 * each time.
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
  PATTERN_WEIGHT,
  ROW_SOURCES,
  SCALARS,
  SHORT_BYTES,
  TEXT_COLLECTORS,
  TEXT_TYPES,
  TOP_AFTER,
} from './sql-functions.js';
import { notAvailable, queryTooLarge } from './sql-refusals.js';

/** Bytes that a collected text or list can have inside a subquery or another function. */
export const MAX_COLLECTED_BYTES = 15_000;

/** Objects and arrays of the parse inside each other. A function inside another adds three. */
const MAX_LEVELS = 1_000;

/** Rounds in which the values of a recursive query have to stop getting longer. */
const MAX_ROUNDS = 5;

/** SUMMARIZE describes each column in this many others, and with this many expressions. */
const SUMMARY_COLUMNS = 12;
const SUMMARY_EXPRESSIONS = 60;

/** The engine names a column without an alias by its expression, with short forms written out. */
const NAME_GROWTH = 6;

/** An object or an array of the engine's parse. */
export type Node = Record<string, unknown>;

/** Where a node stands: `holder[key]` is the node. */
export interface Place {
  readonly holder: Node;
  readonly key: string;
}

/** Of a part of a statement, written out. */
export interface Size {
  /** Expressions in it. */
  readonly expressions: number;
  /** SELECTs and tables in it. Each way to group beyond the first is a SELECT of its own. */
  readonly sources: number;
  /** Bytes of all the texts that it makes from one row. */
  readonly texts: number;
}

/** What an expression gives. */
interface Value extends Size {
  /** Bytes of one element, where the value is a collected list or text of any length. */
  readonly element?: number;
  /** Bytes of the longest text that it can be. */
  readonly width: number;
}

/** By name in lower case. */
type Names<T> = ReadonlyMap<string, T>;

/** What a query, a table, or a join hands to the query that reads it. */
interface Rows extends Size {
  readonly columns: Names<Value>;
  /** Bytes of the columns by position, where that is known. */
  readonly inOrder?: readonly number[] | undefined;
  /** Bytes of the widest column that can have any name, such as one of a pivot. 0 without such. */
  readonly open: number;
  /** All columns together, with their names. It has as many expressions as there are columns. */
  readonly row: Value;
  /** The tables that these rows are read from, as rows. */
  readonly tables: Names<Value>;
  /** Bytes of the widest column. */
  readonly widest: number;
}

/** What the names in an expression can stand for. */
interface Scope extends Pick<Rows, 'columns' | 'open' | 'row' | 'tables'> {
  /** What a WITH has named. */
  readonly named: Names<Rows>;
  /** What a name that is not known can stand for. */
  readonly widest: Value;
}

const NOTHING: Value = { expressions: 0, sources: 0, texts: 0, width: 0 };
const NO_ROWS: Rows = {
  ...NOTHING,
  columns: new Map(),
  open: 0,
  row: NOTHING,
  tables: new Map(),
  widest: 0,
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
const isStar = (node: Node): boolean => node.class === 'STAR';

/** Whether this node, or one inside it, meets the condition. */
const some = (value: unknown, condition: (node: Node) => boolean): boolean =>
  isNode(value) &&
  (condition(value) || Object.values(value).some((child) => some(child, condition)));

const total = (parts: readonly Size[]): Size => ({
  expressions: parts.reduce((sum, { expressions }) => sum + expressions, 0),
  sources: parts.reduce((sum, { sources }) => sum + sources, 0),
  texts: parts.reduce((sum, { texts }) => sum + texts, 0),
});

const totalWidth = (values: readonly Value[]): number =>
  values.reduce((sum, { width }) => sum + width, 0);
const widestOf = (values: Iterable<Value>): number =>
  Math.max(0, ...Array.from(values, ({ width }) => width));

const together = (values: readonly Value[]): Value => ({
  ...total(values),
  width: totalWidth(values),
});

const times = ({ expressions, sources, texts, width }: Value, count: number): Value => ({
  expressions: expressions * count,
  sources: sources * count,
  texts: texts * count,
  width: width * count,
});

/** One more expression, around those of this size. `made` are the bytes of the text that it makes. */
const expression = (inside: Size, width: number, made = 0): Value => ({
  expressions: inside.expressions + 1,
  sources: inside.sources,
  texts: inside.texts + made,
  width: Math.max(width, SHORT_BYTES),
});

/** A column, whose value is made where its rows are. */
const column = (width: number): Value => expression(NOTHING, width);

const larger = (a: Value, b: Value = NOTHING): Value => ({
  expressions: Math.max(a.expressions, b.expressions),
  sources: Math.max(a.sources, b.sources),
  texts: Math.max(a.texts, b.texts),
  width: Math.max(a.width, b.width),
});

/** The names of all. One that several have stands for the largest. */
function merged(...all: readonly Iterable<readonly [string, Value]>[]): Map<string, Value> {
  const names = new Map<string, Value>();
  for (const [name, value] of all.flatMap((some) => [...some])) {
    names.set(name, larger(value, names.get(name)));
  }
  return names;
}

const sizeOf = ({ expressions, sources, texts }: Size): Size => ({ expressions, sources, texts });

/** The same rows, with what else it takes to make them. */
const plus = (rows: Rows, ...others: readonly Size[]): Rows => ({
  ...rows,
  ...total([rows, ...others]),
});

/** Rows of columns that are known by name, or only by position, with an empty name. */
function rowsOf(columns: readonly (readonly [name: string, bytes: number])[]): Rows {
  const values = columns.map(([name, bytes]): [string, Value] => [nameOf(name), column(bytes)]);
  const widest = widestOf(values.map(([, value]) => value));
  return {
    ...NO_ROWS,
    columns: merged(values.filter(([name]) => name !== '')),
    inOrder: values.map(([, { width }]) => width),
    open: values.some(([name]) => name === '') ? widest : 0,
    row: {
      ...NOTHING,
      expressions: values.length,
      width: values.reduce((sum, [name, { width }]) => sum + Buffer.byteLength(name) + width, 0),
    },
    widest,
  };
}

/** The columns of a staged table, by the bytes of the longest text in each. */
export const tableRows = (columns: readonly (readonly [name: string, bytes: number])[]): Rows => ({
  ...rowsOf(columns),
  sources: 1,
});

/** The same rows, with other names for the first columns. */
function renamed(rows: Rows, names: readonly string[]): Rows {
  if (names.length === 0) return rows;
  const { columns, inOrder, open, row, widest } = rows;
  return {
    ...rows,
    columns: merged(
      columns,
      names.map((name, index) => [name, column(inOrder?.[index] ?? widest)]),
    ),
    // Each has a name now.
    open: names.length < row.expressions ? open : 0,
    row: { ...row, width: row.width + Buffer.byteLength(names.join('')) },
  };
}

/** Rows whose columns can have any name. */
const unnamed = (rows: Rows, open = rows.widest): Rows => ({
  ...rows,
  inOrder: undefined,
  open,
  tables: NO_ROWS.tables,
});

/** Rows with the name of their table. */
const called = (rows: Rows, name: string): Rows =>
  name === '' ? rows : { ...rows, tables: new Map([[name, rows.row]]) };

const joined = (sides: readonly Rows[]): Rows => ({
  ...total(sides),
  columns: merged(...sides.map(({ columns }) => columns)),
  open: Math.max(...sides.map(({ open }) => open)),
  row: together(sides.map(({ row }) => row)),
  tables: merged(...sides.map(({ tables }) => tables)),
  widest: Math.max(...sides.map(({ widest }) => widest)),
});

/** The scope of an expression beside these rows, with that of the query around it. */
const beside = (outer: Scope, { columns, open, row, tables, widest }: Rows): Scope => ({
  columns: merged(outer.columns, columns),
  named: outer.named,
  open: Math.max(outer.open, open),
  row,
  tables: merged(outer.tables, tables),
  widest: larger(column(widest), outer.widest),
});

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
  if (kind === 'INTEGER') return Number(text);
  return kind === 'STRING' ? String(text) : undefined;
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

/** Measures one statement. */
export class StatementSize {
  /** Collected values that have to be kept to {@link MAX_COLLECTED_BYTES}, and where they are. */
  readonly collected = new Map<Node, Place>();
  readonly #tables: ReadonlyMap<string, Rows>;
  #isInRecursion = false;
  #level = 0;

  /** Takes the staged tables by name, from {@link tableRows}. */
  constructor(tables: ReadonlyMap<string, Rows>) {
    this.#tables = tables;
  }

  /** The size of the query whose rows are the result. */
  measure(holder: Node, key: string): Size {
    const scope: Scope = { ...NO_ROWS, named: new Map(), widest: NOTHING };
    const { row, ...rows } = this.#query({ holder, key }, scope, true);
    // The whole row is written out as a text to know how much the result takes.
    return { ...sizeOf(rows), texts: rows.texts + row.width };
  }

  /** Keeps count of the levels around whatever `work` measures. */
  #inside<T>(work: () => T): T {
    this.#level += 1;
    if (this.#level > MAX_LEVELS) throw queryTooLarge('has too many expressions inside each other');
    const result = work();
    this.#level -= 1;
    return result;
  }

  /** Everything in a node except these keys. What rows are sorted by is written out as well. */
  #rest(node: Node, scope: Scope, done: readonly string[] = [], isRead = false): Value {
    const parts = Object.keys(node)
      .filter((key) => !done.includes(key))
      .map((key) => {
        const value = this.#expression({ holder: node, key }, scope, isRead);
        const isSorted = key === 'orders' || key === 'partitions';
        return isSorted ? { ...value, texts: value.texts + value.width } : value;
      });
    return together(parts);
  }

  /** @param isRead Whether what is around the expression only reads its value. */
  #expression(place: Place, scope: Scope, isRead = false): Value {
    const node = place.holder[place.key];
    if (!isNode(node)) return NOTHING;
    return this.#inside(() => {
      if (isQuery(node)) {
        const { row, ...rows } = this.#query(place, scope);
        return { ...sizeOf(rows), width: row.width };
      }
      // A list, or a part of the node around it, such as an argument with its name.
      if (typeof node.class !== 'string') return this.#rest(node, scope, [], isRead);
      switch (node.class) {
        case 'BETWEEN':
        case 'COMPARISON':
          return expression(this.#rest(node, scope, [], true), SHORT_BYTES);
        case 'CASE':
          return this.#case(node, scope);
        case 'CAST':
          return this.#cast(node, scope);
        case 'COLLATE': {
          const inside = this.#rest(node, scope);
          return expression(inside, inside.width, inside.width * 4);
        }
        case 'COLUMN_REF':
          return this.#column(node, scope);
        case 'CONJUNCTION':
          return expression(this.#rest(node, scope), SHORT_BYTES);
        case 'CONSTANT':
          return column(Buffer.byteLength(String((node.literal as Node | undefined)?.text ?? '')));
        case 'FUNCTION':
        case 'WINDOW':
          return this.#call(node, place, scope, isRead);
        case 'LAMBDA':
          throw notAvailable('A lambda', LISTS_AS_ROWS);
        case 'OPERATOR':
          return this.#operator(node, scope);
        case 'STAR':
          if ('null_order' in place.holder) return this.#star(node, scope);
          throw NAME_COLUMNS();
        case 'SUBQUERY': {
          const query = this.#expression({ holder: node, key: 'subquery' }, scope);
          const inside = total([query, this.#rest(node, scope, ['subquery'])]);
          return expression(inside, node.subquery_type === 'SCALAR' ? query.width : SHORT_BYTES);
        }
        default: {
          // Such as a column by its number, `#1`.
          const inside = this.#rest(node, scope);
          return expression(inside, Math.max(inside.width, scope.widest.width));
        }
      }
    });
  }

  /** The texts of a CASE come out as they went in. */
  #case(node: Node, scope: Scope): Value {
    const checks = listOf(node.case_checks);
    const results = [
      ...checks.map((holder) => this.#expression({ holder, key: 'then_expr' }, scope)),
      this.#expression({ holder: node, key: 'else_expr' }, scope),
    ];
    const conditions = checks.map((holder) => this.#rest(holder, scope, ['then_expr']));
    return expression(total([...results, ...conditions]), widestOf(results));
  }

  #cast(node: Node, scope: Scope): Value {
    const name = String(isNode(node.type_expr) ? node.type_expr.type_name : '');
    if (!CAST_TYPES.has(name.toLowerCase())) {
      throw notAvailable(
        `A cast to ${name}`,
        'Cast to a number, VARCHAR, BOOLEAN, DATE, or TIMESTAMP.',
      );
    }
    const { width, ...child } = this.#expression({ holder: node, key: 'child' }, scope);
    const inside = total([child, this.#rest(node, scope, ['child'])]);
    return TEXT_TYPES.has(name.toLowerCase())
      ? expression(inside, width, width)
      : expression(inside, SHORT_BYTES);
  }

  #column({ column_names }: Node, { columns, open, tables, widest }: Scope): Value {
    const name = namesOf(column_names).at(-1) ?? '';
    const known = columns.get(name);
    if (known) return open > 0 ? larger(known, column(open)) : known;
    // The engine names a subquery that has no name.
    if (tables.has(name) || name.startsWith('unnamed_')) {
      throw notAvailable(
        `The table ${name} as a value`,
        'Name one of its columns, as in count(DISTINCT project_id).',
      );
    }
    return widest;
  }

  /** `*` or `t.*` in a SELECT list, or the `ALL` in `ORDER BY ALL`. */
  #star(node: Node, scope: Scope): Value {
    if (isNode(node.expr)) throw NAME_COLUMNS();
    const name = nameOf(node.relation_name);
    const row = scope.tables.get(name) ?? scope.row;
    // In `v.*` it can be a value with parts of its own.
    const value = scope.columns.get(name) ?? NOTHING;
    const inside = this.#rest(node, scope);
    return expression(total([inside, row]), inside.width + row.width + value.width);
  }

  #operator(node: Node, scope: Scope): Value {
    const type = String(node.type);
    if (/^(?:COMPARE_|GROUPING|OPERATOR_(?:IS_|NOT))/.test(type)) {
      return expression(this.#rest(node, scope, [], true), SHORT_BYTES);
    }
    const isSlice = type === 'ARRAY_SLICE';
    const count = isSlice ? sliceLength(node) : undefined;
    const isRead = count !== undefined || type === 'ARRAY_EXTRACT';
    const values = listOf(node.children).map((_, index) =>
      this.#expression({ holder: node.children as Node, key: String(index) }, scope, isRead),
    );
    const inside = total(values);
    const [source = NOTHING] = values;
    if (isSlice) {
      const width = source.element ? source.element * (count ?? 1) : source.width;
      return expression(inside, width, width);
    }
    if (type === 'ARRAY_EXTRACT') return expression(inside, source.element ?? source.width);
    // Such as COALESCE, which gives back one of its values.
    return expression(inside, widestOf(values));
  }

  #call(node: Node, place: Place, scope: Scope, isRead: boolean): Value {
    const name = nameOf(node.function_name);
    if (!isAvailable(name)) {
      throw notAvailable(`The function ${name}`, INSTEAD.get(name) ?? otherThan(name));
    }
    const given = argumentsOf(node);
    const constants = given.map(constantOf);
    const make = MAKERS.get(name);
    const weight = PATTERN_WEIGHT.get(name) ?? 0;
    // One that cuts a text to a length can be given one of any length.
    const endless = given.map(() => Number.POSITIVE_INFINITY);
    const isCut = Number.isFinite(
      make?.({ constants, width: Number.POSITIVE_INFINITY, widths: endless }),
    );
    const isReader = (SCALARS.has(name) && weight === 0) || EXTRACTORS.has(name) || isCut;
    const values = listOf(node.arguments).map((holder) =>
      this.#expression({ holder, key: 'expression' }, scope, isReader),
    );
    const inside = total([
      times(together(values), COPIES.get(name) ?? 1),
      this.#rest(node, scope, ['arguments']),
    ]);
    const width = totalWidth(values);

    if (COLLECTORS.has(name)) return this.#collected(node, place, inside, values, isRead);
    if (make) {
      const made = make({ constants, width, widths: values.map((value) => value.width) });
      if (made === undefined) {
        throw notAvailable(`${name} with these arguments`, CONSTANTS.get(name) ?? otherThan(name));
      }
      return expression(inside, made, made + width * weight);
    }
    if (SCALARS.has(name)) return expression(inside, SHORT_BYTES, weight && width * weight);
    if (EXTRACTORS.has(name)) return expression(inside, values[0]?.element ?? widestOf(values));

    const single = TOP_AFTER.get(name);
    if (single === undefined || given.length <= single) return expression(inside, widestOf(values));
    const top = constants[single];
    if (typeof top !== 'number') {
      throw notAvailable(
        `${name} with these arguments`,
        `Give the number of values as a constant, as in ${name}(${single === 1 ? 'x' : 'title, x'}, 3).`,
      );
    }
    const list = 2 * widestOf(values) * Math.max(top, 1);
    return expression(inside, list, list);
  }

  #collected(
    node: Node,
    place: Place,
    inside: Size,
    values: readonly Value[],
    isRead: boolean,
  ): Value {
    const name = nameOf(node.function_name);
    if (node.class === 'WINDOW' && !TEXT_COLLECTORS.has(name)) {
      throw notAvailable(
        `${name} with OVER`,
        'Collect with GROUP BY in a common table expression, and join it to the rows.',
      );
    }
    if (isRead && node.class === 'FUNCTION') {
      const element = 2 * widestOf(values);
      return { ...expression(inside, 0), element, width: Number.POSITIVE_INFINITY };
    }
    this.collected.set(node, place);
    return expression(inside, MAX_COLLECTED_BYTES);
  }

  // --- Rows ---

  /** @param isResult Whether the rows of the query are those of the result. */
  #query(place: Place, scope: Scope, isResult = false): Rows {
    return this.#inside(() => {
      const node = place.holder[place.key] as Node;
      const named = new Map(scope.named);
      const inner: Scope = { ...scope, named };
      const definitions = listOf(isNode(node.cte_map) ? node.cte_map.map : undefined).map(
        ({ key, value }) => {
          const definition = value as Node;
          const rows = this.#query({ holder: definition, key: 'query_node' }, inner);
          named.set(
            nameOf(key),
            renamed({ ...rows, sources: rows.sources + 1 }, namesOf(definition.aliases)),
          );
          return total([rows, this.#rest(definition, inner, ['query_node'])]);
        },
      );
      return plus(this.#body(node, inner, isResult), ...definitions);
    });
  }

  #body(node: Node, scope: Scope, isResult: boolean): Rows {
    switch (node.type) {
      case 'RECURSIVE_CTE_NODE':
        return this.#recursion(node, scope);
      case 'SELECT_NODE':
        return this.#select(node, scope, isResult);
      case 'SET_OPERATION_NODE': {
        const sides = listOf(node.children).map((_, index) =>
          this.#query({ holder: node.children as Node, key: String(index) }, scope),
        );
        // The names are those of one side, and the values those of all.
        const rows = unnamed(joined(sides));
        return plus(rows, this.#rest(node, beside(scope, rows), ['children', 'cte_map']));
      }
      default:
        throw notAvailable(
          `${String(node.type).replace(/(?:_QUERY)?_NODE$/, '')} inside a query`,
          'Write one SELECT. The staged tables cannot be changed.',
        );
    }
  }

  #select(node: Node, scope: Scope, isResult: boolean): Rows {
    const from = this.#from({ holder: node, key: 'from_table' }, scope);
    const items = listOf(node.select_list);
    let inner = beside(scope, from);
    const columns = items.map((item, index) => {
      const isAlone =
        isResult && item.class === 'FUNCTION' && isCollector(item) && !isUsed(item, node);
      const place = { holder: node.select_list as Node, key: String(index) };
      const value = isStar(item)
        ? this.#star(item, inner)
        : this.#expression(place, inner, isAlone);
      const alias = nameOf(item.alias);
      if (alias !== '') {
        // Whatever comes after it can use the alias, which stands for the whole expression.
        inner = {
          ...inner,
          columns: merged(inner.columns, [[alias, value]]),
          widest: larger(inner.widest, value),
        };
      }
      return this.#item(item, isAlone ? { ...value, width: SHORT_BYTES } : value, from);
    });

    const sets = listOf(node.group_sets);
    const groupings = {
      ...NOTHING,
      expressions: sets.length + sets.flat().length,
      sources: Math.max(sets.length, 1),
    };
    const clauses = this.#rest(node, inner, ['cte_map', 'from_table', 'select_list']);
    const hasStar = columns.some(({ inOrder }) => inOrder === undefined);
    return {
      ...joined([NO_ROWS, ...columns]),
      ...total([from, ...columns, clauses, groupings]),
      inOrder: hasStar ? undefined : columns.flatMap(({ inOrder = [] }) => inOrder),
      tables: NO_ROWS.tables,
    };
  }

  /** The columns that one item of a SELECT list gives. */
  #item(item: Node, value: Value, from: Rows): Rows {
    if (isStar(item)) {
      const { width } = value;
      // With RENAME or REPLACE, it gives the columns other names or other values.
      const isPlain =
        [item.rename_list, item.replace_list].every((list) => listOf(list).length === 0) &&
        (nameOf(item.relation_name) === '' || from.tables.has(nameOf(item.relation_name)));
      return {
        ...from,
        ...sizeOf(value),
        inOrder: undefined,
        open: isPlain ? from.open : width,
        row: { ...NOTHING, expressions: from.row.expressions, width },
        widest: isPlain ? from.widest : width,
      };
    }
    const reference = namesOf(item.column_names).at(-1) ?? '';
    const name = nameOf(item.alias) || reference;
    const rows = { ...rowsOf([[name, value.width]]), ...sizeOf(value) };
    // unnest gives the parts of a value as columns with names of their own.
    if (name !== '' && item.function_name !== 'unnest') return rows;
    const written = Number(item.query_location_length ?? 0) * NAME_GROWTH;
    const { open, row, widest } = rows;
    return {
      ...rows,
      open: item.function_name === 'unnest' ? widest : open,
      row: { ...row, width: row.width + written },
    };
  }

  /** A recursive query can count, and carry values along, but not make them longer each time. */
  #recursion(node: Node, scope: Scope): Rows {
    if (this.#isInRecursion) {
      throw notAvailable(
        'A recursive query inside another',
        'Write them one after the other in the same WITH.',
      );
    }
    const start = this.#query({ holder: node, key: 'left' }, scope);
    const aliases = namesOf(node.aliases);
    const names = aliases.length > 0 ? aliases : [...start.columns.keys()];
    let widths = start.inOrder ?? names.map(() => start.widest);
    this.#isInRecursion = true;
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const widest = Math.max(start.widest, ...widths);
      const known = rowsOf(widths.map((width, index) => [names[index] ?? '', width]));
      const self: Rows = {
        ...known,
        open: start.open > 0 || widths.length === 0 ? widest : known.open,
        sources: 1,
        widest,
      };
      const named = new Map(scope.named).set(nameOf(node.cte_name), self);
      const step = this.#query({ holder: node, key: 'right' }, { ...scope, named });
      const isAligned = step.inOrder?.length === widths.length;
      const grown = widths.map((width, index) =>
        Math.max(width, (isAligned ? step.inOrder?.[index] : step.widest) ?? 0),
      );
      if (step.widest <= widest && grown.every((width, index) => width === widths[index])) {
        this.#isInRecursion = false;
        return plus(self, start, step, this.#rest(node, scope, ['cte_map', 'left', 'right']));
      }
      widths = grown;
    }
    throw notAvailable(
      'A recursive query that makes a text or list longer each time',
      'Let it count, and make the text in the SELECT that reads it.',
    );
  }

  #from(place: Place, scope: Scope): Rows {
    const node = place.holder[place.key];
    if (!isNode(node)) return NO_ROWS;
    return this.#inside(() => {
      const rows = renamed(this.#source(node, scope), namesOf(node.column_name_alias));
      return called(rows, nameOf(node.alias) || nameOf(node.table_name));
    });
  }

  #source(node: Node, scope: Scope): Rows {
    switch (node.type) {
      case 'BASE_TABLE': {
        const name = nameOf(node.table_name);
        // What a WITH has named has no schema.
        const isStaged = nameOf(node.schema_name) !== '' || nameOf(node.catalog_name) !== '';
        const query = isStaged ? undefined : scope.named.get(name);
        return plus(query ?? this.#tables.get(name) ?? NO_ROWS, this.#rest(node, scope));
      }
      case 'EXPRESSION_LIST': {
        const lines = listOf(node.values).map((cells) =>
          Object.keys(cells).map((key) => this.#expression({ holder: cells, key }, scope)),
        );
        const widths = (lines[0] ?? []).map((_, index) =>
          widestOf(lines.map((line) => line[index] ?? NOTHING)),
        );
        return { ...rowsOf(widths.map((width) => ['', width])), ...total(lines.flat()) };
      }
      case 'JOIN': {
        const left = this.#from({ holder: node, key: 'left' }, scope);
        // The second side can use the columns of the first.
        const right = this.#from({ holder: node, key: 'right' }, beside(scope, left));
        const sides = joined([left, right]);
        return plus(sides, this.#rest(node, beside(scope, sides), ['left', 'right']));
      }
      case 'PIVOT':
        return this.#pivot(node, scope);
      case 'SHOW_REF': {
        const query = isNode(node.query)
          ? this.#query({ holder: node, key: 'query' }, scope)
          : NO_ROWS;
        const summary = times(query.row, SUMMARY_EXPRESSIONS);
        // One row for each column, whose name and type are values here.
        const { width } = query.row;
        const row = times({ ...NOTHING, expressions: 1, width }, SUMMARY_COLUMNS);
        const rows = { ...query, columns: NO_ROWS.columns, row, widest: width };
        return unnamed(plus(rows, summary, this.#rest(node, scope, ['query'])));
      }
      case 'SUBQUERY': {
        const query = this.#query({ holder: node.subquery as Node, key: 'node' }, scope);
        return plus(query, this.#rest(node, scope, ['subquery']));
      }
      case 'TABLE_FUNCTION': {
        const call = node.function as Node;
        const name = nameOf(call.function_name);
        if (!ROW_SOURCES.has(name)) {
          throw notAvailable(
            `The function ${name} in FROM`,
            'Read the tables projects and participations, or rows from range, generate_series, or unnest.',
          );
        }
        const inside = this.#rest(call, scope);
        const { columns, ...rows } = rowsOf([[name, inside.width]]);
        const others = total([inside, this.#rest(node, scope, ['function'])]);
        return {
          ...plus({ ...rows, columns, sources: 1 }, others),
          // The column has the name of the table, too.
          columns: merged(columns, [[nameOf(node.alias) || name, column(inside.width)]]),
          open: name === 'unnest' ? inside.width : 0,
        };
      }
      default: {
        const inside = this.#rest(node, scope);
        return unnamed({ ...NO_ROWS, ...sizeOf(inside), row: inside, widest: inside.width });
      }
    }
  }

  /** PIVOT makes a column for each aggregate and each combination of the values that it lists. */
  #pivot(node: Node, scope: Scope): Rows {
    if (some(node.aggregates, isCollector)) {
      throw notAvailable(
        'Collecting values in PIVOT',
        "Collect with FILTER, as in string_agg(acronym, '; ') FILTER (status = 'SIGNED').",
      );
    }
    const source = this.#from({ holder: node, key: 'source' }, scope);
    const inner = beside(scope, source);
    const rest = this.#rest(node, inner, ['aggregates', 'source']);
    const aggregates = listOf(node.aggregates).map((_, index) =>
      this.#expression({ holder: node.aggregates as Node, key: String(index) }, inner),
    );
    const lists = listOf(node.pivots).map(({ entries }) => listOf(entries));
    const count = lists.reduce((product, entries) => product * entries.length, 1);
    const names = lists.map((entries) =>
      widestOf(entries.map((holder) => this.#expression({ holder, key: 'star_expr' }, inner))),
    );
    const name = names.reduce((sum, width) => sum + width, 0);
    const made = aggregates.map((value) => ({ ...value, width: value.width + name }));
    const row = { ...NOTHING, expressions: made.length, width: totalWidth(made) };
    // UNPIVOT has no aggregates, and gives the values of the columns that it lists.
    const open = made.length > 0 ? widestOf(aggregates) : source.widest;
    const rows = { ...source, row: together([source.row, times(row, count)]) };
    return {
      ...unnamed(plus(rows, rest, times(together(made), count)), open),
      widest: Math.max(source.widest, open),
    };
  }
}
