import type { Violation } from '../engine.ts';
import type { View } from '../view.ts';

/** A violation at a field, with the value it holds when there is one. */
export function at<T>(view: View<T>, key: keyof T & string): Violation {
  const value = view.shown(key);
  return value === undefined ? { field: view.field(key) } : { field: view.field(key), value };
}

/** A violation at a field that is missing. */
export function missing<T>(view: View<T>, key: keyof T & string): Violation[] {
  return view.has(key) ? [] : [{ field: view.field(key) }];
}

/** An allowance or charge needs a reason or a reason code. */
export function reasonMissing(item: View<{ reason?: string | undefined; reasonCode?: string | undefined }>): Violation[] {
  return item.has('reason') || item.has('reasonCode') ? [] : [{ field: item.field('reason') }];
}
