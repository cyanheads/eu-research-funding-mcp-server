/**
 * @fileoverview Deletes tables staged for SQL before they expire.
 * @module mcp-server/tools/definitions/dataframe-drop.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { getCanvas } from '@/services/canvas/canvas-accessor.js';
import { forgetStagedContext } from '@/services/canvas/staged-context.js';
import { CONTEXT_FIELDS, CONTEXT_TRAILER } from '../answer-context.js';

export const dataframeDrop = tool('euresearch_dataframe_drop', {
  title: 'Delete staged EU funding tables',
  description:
    'Delete the tables that euresearch_analyze_funding staged under a canvas_id, for every user of that ID. They expire on their own, so this is only for giving back memory early, once no more SQL will be run on them. Only the staged copy is deleted: staging the same filters again makes it anew under a new canvas_id.',
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  input: z.object({
    canvas_id: CanvasIdSchema.describe('canvas_id of the staged result to delete.'),
  }),
  output: z.object({
    dropped: z
      .boolean()
      .describe('Whether the tables were deleted by this call. False when there were none.'),
  }),
  enrichment: { notice: CONTEXT_FIELDS.notice },
  enrichmentTrailer: { notice: CONTEXT_TRAILER.notice },

  async handler({ canvas_id }, ctx) {
    const dropped = await getCanvas().drop(canvas_id, ctx);
    if (dropped) await forgetStagedContext(canvas_id, ctx);
    else {
      ctx.enrich({
        notice:
          'Nothing is staged under this canvas_id. It has expired, was deleted before, or was not copied exactly.',
      });
    }
    ctx.log.info('Dropped staged tables.', { dropped });
    return { dropped };
  },

  format: ({ dropped }) => [
    { type: 'text', text: `**Dropped:** ${dropped ? 'yes' : 'no, nothing was staged'}.` },
  ],
});
