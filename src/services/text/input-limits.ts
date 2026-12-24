/**
 * @fileoverview The most that one text and one list of an input can hold. The longest name, title,
 * or heading in the sources has about 360 characters.
 * @module services/text/input-limits
 */

// From `zod` itself: reader workers load the shared filters, which use this file.
import { z } from 'zod';

/** A name, a code, a date, or some words. */
export const ShortText = z.string().max(500);

/** A code or a number that can also come as a link. */
export const LinkText = z.string().max(2_000);

/** Most organizations that one filter can name. */
export const MAX_NAMED_ORGANIZATIONS = 50;

/** Most entries of a list that names records to read or to count, such as projects and topics. */
export const MAX_NAMED_RECORDS = 500;

/** Most entries of any other list. The portal has 55 programmes. */
export const MAX_LISTED_VALUES = 100;
