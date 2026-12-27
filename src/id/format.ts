export const idDigits = { timestamp: 9, counter: 3, random: 13 } as const;
export const idStart = (prefix: string) => prefix + 'c';
