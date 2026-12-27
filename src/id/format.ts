export const idDigits = { timestamp: 9, counter: 3, random: 13 } as const;
export const sequenceLength = idDigits.timestamp + idDigits.counter;
const templatePrefixLength = 4;

export const idFormat = (prefix: string) => {
  const randomLength = idDigits.random + templatePrefixLength - prefix.length;
  if (randomLength < 8) {
    throw new RangeError(`ID prefix "${prefix}" leaves fewer than 8 random digits`);
  }
  return { start: prefix + 'c', bodyLength: sequenceLength + randomLength, randomLength };
};
