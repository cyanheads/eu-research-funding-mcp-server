/**
 * @fileoverview Tests for what tools say beside an answer: sources, dates, filters, and notices.
 * @module tests/mcp-server/tools/answer-context.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { describe, expect, it } from 'vitest';
import { CONTEXT_FIELDS, CONTEXT_TRAILER } from '@/mcp-server/tools/answer-context.js';
import { shownText } from '../../helpers/shown-text.js';

describe('CONTEXT_FIELDS', () => {
  it('needs everything but the notice, and refuses a source it does not know', () => {
    const context = z.object(CONTEXT_FIELDS);
    const answer = {
      source: ['cordis_mirror'],
      applied_filters: { programme: ['HORIZON'], basis: 'net' },
      mirror_as_of: { HORIZON: '2026-12-01' },
      programmes_covered: ['HORIZON'],
    };
    expect(context.parse(answer)).toEqual(answer);
    expect(context.safeParse({ ...answer, source: ['cordis'] }).success).toBe(false);
    expect(context.safeParse({ ...answer, mirror_as_of: undefined }).success).toBe(false);
  });
});

describe('CONTEXT_TRAILER', () => {
  it('has a rendering for each field', () => {
    expect(Object.keys(CONTEXT_TRAILER).sort()).toEqual(Object.keys(CONTEXT_FIELDS).sort());
  });

  it('writes codes on one line and texts on a line each', () => {
    expect(
      CONTEXT_TRAILER.applied_filters.render({
        programme: ['H2020', 'HORIZON'],
        topic: ['HORIZON-CL5-2024-D3-01-01'],
        organization: ['Commissariat à l’énergie atomique, Paris', 'CNRS'],
        starts_after: '2024-01-01',
        text: 'solid *state* batteries',
        country: [],
      }),
    ).toBe(
      [
        '**Filters applied:**',
        '- programme: H2020, HORIZON',
        '- topic: HORIZON-CL5-2024-D3-01-01',
        '- organization:',
        '  - Commissariat à l’énergie atomique, Paris',
        '  - CNRS',
        '- starts_after: 2024-01-01',
        '- text: solid \\*state\\* batteries',
        '- country: none',
        '',
      ].join('\n'),
    );
  });

  it('says so when nothing was filtered, read from the copy, or counted', () => {
    expect(CONTEXT_TRAILER.applied_filters.render({})).toBe('**Filters applied:** none');
    expect(CONTEXT_TRAILER.mirror_as_of.render({})).toBe('**Data as of:** no local copy used');
    expect(CONTEXT_TRAILER.programmes_covered.render([])).toBe('**Programmes covered:** none');
  });

  it('names each source, date, and programme', () => {
    expect(CONTEXT_TRAILER.source.render(['cordis_mirror', 'openaire'])).toBe(
      '**Source:** cordis_mirror, openaire',
    );
    expect(CONTEXT_TRAILER.mirror_as_of.render({ FP7: '2024-03-01', HORIZON: '2026-12-01' })).toBe(
      '**Data as of:** FP7 2024-03-01, HORIZON 2026-12-01',
    );
    expect(CONTEXT_TRAILER.programmes_covered.render(['FP7', 'HORIZON'])).toBe(
      '**Programmes covered:** FP7, HORIZON',
    );
  });

  it('keeps a notice in one quote, and leaves out one that is absent', () => {
    const notice = 'Totals leave out *some* projects.\n# Not a heading';
    const lines = CONTEXT_TRAILER.notice.render(notice).split('\n');
    expect(lines).toHaveLength(2);
    expect(lines.every((line) => line.startsWith('> '))).toBe(true);
    expect(shownText(lines.map((line) => line.slice(2)).join('\n'))).toBe(notice);
    expect(CONTEXT_TRAILER.notice.render(undefined)).toBe('');
  });
});
