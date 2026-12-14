import type { Rule } from '../engine.ts';
import { BASIC_RULES } from './basic.ts';
import { CATEGORY_RULES } from './categories.ts';
import { CODE_RULES, UNCHECKED_CODE_RULES } from './codes.ts';
import { DECIMAL_RULES, UNCHECKED_DECIMAL_RULES } from './decimals.ts';
import { TOTALS_RULES, UNCHECKED_TOTALS_RULES } from './totals.ts';

/** The EN 16931 business rules implemented so far. */
export const EN16931_RULES: readonly Rule[] = [...BASIC_RULES, ...TOTALS_RULES, ...DECIMAL_RULES, ...CODE_RULES, ...CATEGORY_RULES];

/** Official rules that are not checked, with the reason. */
export const UNCHECKED_RULES: Readonly<Record<string, string>> = { ...UNCHECKED_TOTALS_RULES, ...UNCHECKED_DECIMAL_RULES, ...UNCHECKED_CODE_RULES };
