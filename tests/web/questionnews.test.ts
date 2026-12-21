// Which waiting questions open the Needs you drawer: new ones in the open project, not those already
// waiting when the page opened or in a project you switch to.
import { describe, expect, it } from 'vitest';
import { questionNews } from '../../web/questionnews.ts';

describe('questionNews', () => {
  it('says nothing about the questions there when the page opened, then names new ones', () => {
    const news = questionNews();
    expect(news('p1', ['q1'])).toEqual([]);
    expect(news('p1', ['q1', 'q2'])).toEqual(['q2']);
    expect(news('p1', ['q2'])).toEqual([]);
  });

  it('a switch to another project brings no news, and coming back neither', () => {
    const news = questionNews();
    news('p1', ['q1']);
    expect(news('p2', ['q7', 'q8'])).toEqual([]);
    expect(news('p2', ['q7', 'q8', 'q9'])).toEqual(['q9']);
    expect(news('p1', ['q1', 'q3'])).toEqual([]);
  });
});
