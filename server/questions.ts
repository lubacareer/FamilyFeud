import { readFileSync } from 'node:fs';

export type Answer = { label: string; points: number; aliases: string[] };
export type Question = { id: string; prompt: string; answers: Answer[] };

let archive: Question[] | undefined;

/** The server ships the archive locally; only revealed answers belong in client state. */
export function loadQuestions(): Question[] {
  archive ??= JSON.parse(readFileSync(new URL('../data/questions.json', import.meta.url), 'utf8')) as Question[];
  return archive;
}

const smallNumbers = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const tens = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const numberWords = new Map(smallNumbers.map((name, n) => [name, String(n)]));
for (const [i, name] of tens.entries()) {
  const ten = (i + 2) * 10;
  numberWords.set(name, String(ten));
  for (let n = 1; n <= 9; n++) numberWords.set(name + ' ' + smallNumbers[n], String(ten + n));
}
numberWords.set('one hundred', '100');

const synonyms = [
  ['television', 'tv'], ['couch', 'sofa'], ['bike', 'bicycle'],
  ['cellphone', 'cell phone', 'mobile phone'], ['airplane', 'aeroplane'],
  ['refrigerator', 'fridge'], ['automobile', 'car'], ['movie theater', 'cinema', 'movie theatre'],
  ['air conditioner', 'air conditioning', 'ac', 'air conditioning unit'],
  ['trash can', 'garbage can'], ['garbage', 'trash'], ['soda', 'soft drink'],
  ['sneakers', 'tennis shoes'], ['mom', 'mum', 'mother'], ['dad', 'father'],
];

function normalize(value: string): string {
  const plain = value.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().trim().replace(/[!?.]+$/, '');
  if (/^[+-]?\d+(?:\s*[/.,:-]\s*\d+)*%?$/.test(plain)) return plain.replace(/\s+/g, '');
  const words = plain.replace(/\ba\/c\b/g, 'ac')
    .replace(/\b(?:[a-z]\.)+[a-z]\b\.?/g, name => name.replaceAll('.', ''))
    .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/^(?:an?|the) (?=.)/, '');
  return numberWords.get(words) ?? words;
}

function plural(value: string): string {
  if (/[^aeiou]y$/.test(value)) return value.slice(0, -1) + 'ies';
  if (/(?:[sxz]|sh|ch)$/.test(value)) return value + 'es';
  return value + 's';
}

/** A single insertion, deletion, substitution or adjacent transposition. */
function oneTypoApart(left: string, right: string): boolean {
  if (Math.min(left.length, right.length) < 5 || Math.abs(left.length - right.length) > 1) return false;
  let p = 0;
  while (p < left.length && left[p] === right[p]) p++;
  if (left.length !== right.length) {
    const [longer, shorter] = left.length > right.length ? [left, right] : [right, left];
    return longer.slice(p + 1) === shorter.slice(p);
  }
  return left.slice(p + 1) === right.slice(p + 1) ||
    (left[p] === right[p + 1] && left[p + 1] === right[p] && left.slice(p + 2) === right.slice(p + 2));
}

function typoMatch(left: string, right: string): boolean {
  if (/\d/.test(left) || /\d/.test(right)) return false;
  const leftWords = left.split(' ');
  const rightWords = right.split(' ');
  if (leftWords.length !== rightWords.length) return false;
  let corrected = false;
  for (const [i, word] of leftWords.entries()) {
    const otherWord = rightWords[i];
    if (word === otherWord) continue;
    if (corrected || !oneTypoApart(word, otherWord)) return false;
    corrected = true;
  }
  return corrected;
}

/** A stronger match wins. Ties across distinct slots at that strength are rejected. */
function matchStrength(answer: Answer, guess: string): number {
  const label = normalize(answer.label);
  if (label === guess) return 4;
  const forms = [label, ...answer.aliases.map(normalize)].filter(Boolean);
  if (forms.includes(guess)) return 3;
  if (/\d/.test(guess)) return 0;
  const equivalent = synonyms.filter(group => group.includes(guess)).flat();
  if (forms.some(form => plural(form) === guess || plural(guess) === form || equivalent.includes(form))) return 2;
  return forms.some(form => typoMatch(guess, form)) ? 1 : 0;
}

export function matchAnswer(question: Question, guess: string): number {
  if (guess.length > 160) return -1;
  const term = normalize(guess);
  if (!term) return -1;
  const scores = question.answers.map(answer => matchStrength(answer, term));
  const best = Math.max(0, ...scores);
  const index = scores.indexOf(best);
  return best > 0 && scores.lastIndexOf(best) === index ? index : -1;
}
