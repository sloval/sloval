import { describe, expect, it } from 'vitest';
import {
  ZIERDED_ARTICLES,
  ZIERDED_TOPICS,
  ZIERDED_URI,
  zierdedArticle,
  zierdedIndexMarkdown,
  zierdedTextMarkdown,
  zierdedTopicMarkdown,
} from './zierded.ts';

const golden = (name: string) => `../../../../fixtures/compliance/zierded-${name}.md`;

/** The article numbers a summary cites, as »Art. n« or »Art. n(m)«. */
const cited = (summary: string): number[] => [...summary.matchAll(/\bArt\. (\d+)/g)].map(([, number = '']) => Number(number));

describe('ZIERDED topics', () => {
  it('quote exactly the articles their summaries cite', () => {
    for (const topic of ZIERDED_TOPICS) {
      expect([...new Set(cited(topic.summary))].sort((a, b) => a - b), topic.id).toEqual(topic.articles);
      // Articles are cited one at a time, so none hides in a range or a plural the check above misses.
      expect(topic.summary, topic.id).not.toMatch(/\bArts\b|\bArticles?\b|člen/);
      expect(topic.summary, topic.id).not.toMatch(/\bArt\. \d+(\(\d+\))*\s*(,|and|or|to|–|-)\s*\d/);
      for (const number of topic.articles) expect(zierdedArticle(number), `${topic.id}: Art. ${number}`).toBeDefined();
    }
  });

  it('have unique ids and link only to topics that exist', () => {
    const ids = ZIERDED_TOPICS.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z]+(-[a-z]+)*$/);
    const known = new Set([...ids, 'text']);
    for (const topic of ZIERDED_TOPICS) {
      for (const [, link = ''] of topic.summary.matchAll(/sloval:\/\/zierded\/([\w-]+)/g)) expect(known, `${topic.id} links to ${link}`).toContain(link);
    }
  });

  it('quote every article of the Act in at least one topic', () => {
    const quoted = new Set(ZIERDED_TOPICS.flatMap(({ articles }) => articles));
    expect(ZIERDED_ARTICLES.filter(({ number }) => !quoted.has(number)).map(({ number }) => number)).toEqual([]);
  });

  it("quote the articles' text as plain text, which Markdown can't misread", () => {
    for (const { number, text } of ZIERDED_ARTICLES) {
      for (const { text: line } of text) {
        // Points start with their number (»1.«) or letter (»a)«), which Markdown shows as written.
        expect(line, `Art. ${number}`).not.toMatch(/^[#>\-*+|`]|[*_`[\]<>\\]/);
      }
    }
  });

  it('render the overview, each topic and the whole Act', async () => {
    const index = zierdedIndexMarkdown();
    for (const topic of ZIERDED_TOPICS) expect(index).toContain(`${ZIERDED_URI}/${topic.id}`);
    await expect(index).toMatchFileSnapshot(golden('index'));
    for (const topic of ZIERDED_TOPICS) await expect(zierdedTopicMarkdown(topic)).toMatchFileSnapshot(golden(topic.id));
    const text = zierdedTextMarkdown();
    for (const article of ZIERDED_ARTICLES) for (const { text: line } of article.text) expect(text).toContain(line);
    await expect(text).toMatchFileSnapshot(golden('text'));
  });
});
