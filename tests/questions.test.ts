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
