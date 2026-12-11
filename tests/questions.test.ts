import { describe, expect, it } from 'vitest';
import { loadQuestions, matchAnswer, type Question } from '../server/questions.js';

const board: Question = {
  id: 'example',
  prompt: 'What might appear here?',
  answers: [
    { label: 'Peanut butter', points: 32, aliases: ['peanut spread'] },
    { label: 'Dogs', points: 21, aliases: ['hounds'] },
    { label: 'Blue car', points: 12, aliases: [] },
    { label: 'Blue cap', points: 7, aliases: [] },
    { label: 'Chocolate', points: 5, aliases: [] },
    { label: '15', points: 3, aliases: [] },
  ],
};

describe('answer matching', () => {
  it('accepts case, articles, punctuation, plurals and explicit synonyms', () => {
    expect(matchAnswer(board, '  THE PEANUT-BUTTER!  ')).toBe(0);
    expect(matchAnswer(board, 'peanut spread')).toBe(0);
    expect(matchAnswer(board, 'dog')).toBe(1);
    expect(matchAnswer(board, 'hound')).toBe(1);
  });

  it('permits one unambiguous typo in a sufficiently long word', () => {
    expect(matchAnswer(board, 'chocloate')).toBe(4);
    expect(matchAnswer(board, 'choclate')).toBe(4);
    expect(matchAnswer(board, 'blue cat')).toBe(-1);
    expect(matchAnswer(board, 'blue car')).toBe(2);
    expect(matchAnswer(board, 'butter')).toBe(-1);
  });

  it('handles numeric responses, short guesses and empty or excessive input', () => {
    expect(matchAnswer(board, '15')).toBe(5);
    expect(matchAnswer(board, 'fifteen')).toBe(5);
    expect(matchAnswer(board, '14')).toBe(-1);
    expect(matchAnswer(board, '1')).toBe(-1);
    expect(matchAnswer(board, '')).toBe(-1);
    expect(matchAnswer(board, '.!?')).toBe(-1);
    expect(matchAnswer(board, 'x'.repeat(500))).toBe(-1);
  });

  it('treats A/C as an abbreviation in full answers and standalone aliases', () => {
    const cooling = { ...board, answers: [
      { label: 'heater/A/C', points: 10, aliases: ['heater', 'A/C'] },
      { label: 'use less A/C', points: 8, aliases: [] },
    ] };
    expect(matchAnswer(cooling, 'c')).toBe(-1);
    expect(matchAnswer(cooling, 'air conditioning')).toBe(0);
    expect(matchAnswer(cooling, 'use less AC')).toBe(1);
  });

  it('recognizes common synonyms while giving exact labels priority', () => {
    const tv: Question = { ...board, answers: [{ label: 'television', points: 18, aliases: [] }] };
    expect(matchAnswer(tv, 'TV')).toBe(0);
    expect(matchAnswer(tv, 'T.V.')).toBe(0);
    expect(matchAnswer({ ...tv, answers: [...tv.answers, { label: 'TV', points: 5, aliases: [] }] }, 'TV')).toBe(1);
  });

  it('keeps fractions and negative numbers distinct', () => {
    const numbers: Question = { ...board, answers: ['1/2', '12', '-4', '4'].map(label => ({ label, points: 1, aliases: [] })) };
    expect(matchAnswer(numbers, '1/2')).toBe(0);
    expect(matchAnswer(numbers, '12')).toBe(1);
    expect(matchAnswer(numbers, '-4')).toBe(2);
    expect(matchAnswer(numbers, '-4!')).toBe(2);
    expect(matchAnswer(numbers, '4')).toBe(3);
    expect(matchAnswer(numbers, '1/3')).toBe(-1);
  });

  it('rejects ambiguous alias and typo matches', () => {
    const ties: Question = { ...board, answers: ['cartons', 'cartons of milk', 'cartoon'].map(label => ({ label, points: 5, aliases: ['same answer'] })) };
    expect(matchAnswer(ties, 'same answer')).toBe(-1);
    expect(matchAnswer(ties, 'cartonn')).toBe(-1);
  });
});

describe('packaged archive', () => {
  const archive = new Map(loadQuestions().map(question => [question.id, question]));

  it.each([
    ['train_q296', 'Juliet', 15],
    ['train_q397', 'host', 42],
    ['train_q2907', 'latte', 62],
    ['train_q9545', 'Martin Luther King, Jr.', 63],
    ['train_q9545', 'Martin Luther King', 63],
    ['train_q2630', '$30.00', 21],
    ['train_q2630', '$15.00', 5],
    ['train_q4048', '7', 23],
    ['train_q4048', '14', 14],
    ['dev-scraped_q9173', 'no money', 59],
    ['dev-scraped_q9173', 'lose money', 59],
    ['dev-scraped_q9173', 'weather', 6],
    ['train_q4677', 'no', 19],
  ] as const)('accepts %s answer %s for its recorded score', (id, guess, points) => {
    const question = archive.get(id)!;
    expect(question.answers[matchAnswer(question, guess)]?.points).toBe(points);
  });

  it.each([
    ['train_q1426', 'c'], ['train_q7415', 'c'], ['dev-scraped_q9173', 'no'],
    ['train_q2630', '$30.50'], ['train_q4048', '15'],
  ])('rejects %s fragment or incorrect value %s', (id, guess) => {
    expect(matchAnswer(archive.get(id)!, guess)).toBe(-1);
  });

  it('keeps the original display formats for motel prices and beard growth', () => {
    expect(archive.get('train_q2630')!.answers[0].label).toBe('$30');
    expect(archive.get('train_q4048')!.answers[0].label).toBe('7 days');
  });

  it('excludes the reported mismatched and incomplete boards', () => {
    for (const id of ['train_q610', 'train_q3841', 'train_q6772', 'train_q8615', 'dev-scraped_q9513',
      'train_q5710', 'train_q9805', 'dev-scraped_q4423']) expect(archive.has(id), id).toBe(false);
  });

  it('includes curated crowdsourced boards with their original counts and answer variants', () => {
    const board = loadQuestions().find(q => q.id === 'r1q7');
    expect(board).toBeDefined();
    expect(board!.answers[0]).toMatchObject({label:'Pumpkin', points:54});
    expect(matchAnswer(board!, 'auyama')).toBe(0);
  });
  it('loads thousands of distinct valid, score-ordered boards', () => {
    const boards = loadQuestions();
    expect(boards.length).toBeGreaterThan(8000);
    expect(new Set(boards.map(q => q.id)).size).toBe(boards.length);
    expect(boards.every(q => q.prompt.trim() && q.answers.length >= 4 && q.answers.length <= 8
      && q.answers.every((a, i) => a.label.trim() && Number.isInteger(a.points) && a.points > 0
        && (i === 0 || q.answers[i - 1]!.points >= a.points))
      && q.answers.reduce((s, a) => s + a.points, 0) <= 100)).toBe(true);
  });
});
