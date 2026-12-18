import { number } from '#server/spreadsheet/globals';
import { safeNumber } from '#shared/util';

export { number } from '#server/spreadsheet/globals';

export function sumAmounts(...amounts: unknown[]): number {
  return safeNumber(
    amounts.reduce<number>((total, amount) => {
      return total + number(amount);
    }, 0),
  );
}

export function flatten2<T>(arr: T[][]): T[] {
  return Array.prototype.concat.apply([], arr);
}

export function unflatten2<T>(arr: T[]): Array<[T, T | undefined]> {
  const res: Array<[T, T | undefined]> = [];
  for (let i = 0; i < arr.length; i += 2) {
    res.push([arr[i], arr[i + 1]]);
  }
  return res;
}

export function flatten3<T>(arr: T[][]): T[] {
  return Array.prototype.concat.apply([], arr);
}

export function unflatten3<T>(
  arr: T[],
): Array<[T, T | undefined, T | undefined]> {
  const res: Array<[T, T | undefined, T | undefined]> = [];
  for (let i = 0; i < arr.length; i += 3) {
    res.push([arr[i], arr[i + 1], arr[i + 2]]);
  }
  return res;
}
