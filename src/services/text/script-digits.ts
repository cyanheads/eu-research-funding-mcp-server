/**
 * @fileoverview Shifts plain digits and signs to Unicode superscript or subscript characters.
 * @module services/text/script-digits
 */

export type ScriptPosition = 'sub' | 'sup';

const PLAIN = '0123456789+-=()';
const RAISED = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾';
const LOWERED = '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎';

/**
 * Shifts plain digits and signs (`0123456789+-=()`, with en dash and minus sign read as `-`) to
 * Unicode superscript or subscript characters. Returns `null` when the text is empty or contains
 * any other character.
 */
export function shiftScriptDigits(text: string, position: ScriptPosition): string | null {
  if (text === '') return null;
  const target = position === 'sup' ? RAISED : LOWERED;
  let result = '';
  for (const character of text) {
    const normalized = character === '–' || character === '−' ? '-' : character;
    const index = PLAIN.indexOf(normalized);
    if (index === -1) return null;
    result += target.charAt(index);
  }
  return result;
}
