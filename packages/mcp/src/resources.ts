import type { McpServer } from '@modelcontextprotocol/server';
import { ZIERDED_TOPICS, ZIERDED_URI, zierdedIndexMarkdown, zierdedTextMarkdown, zierdedTopicMarkdown } from '@sloval/core';

// The compliance knowledge as resources: ZIERDED, the e-invoicing act, as an overview, eight topics and
// its whole text, each Markdown from core. They are fixed text, the same on every server, and work offline.

const MIME = 'text/markdown';

function register(server: McpServer, name: string, uri: string, title: string, description: string, markdown: () => string): void {
  server.registerResource(name, uri, { title, description, mimeType: MIME }, (url) => ({
    contents: [{ uri: url.href, mimeType: MIME, text: markdown() }],
  }));
}

export function registerComplianceResources(server: McpServer): void {
  register(
    server,
    'zierded',
    ZIERDED_URI,
    'ZIERDED: the e-invoicing act',
    'Overview of ZIERDED, the Act that makes e-invoices the only way to invoice between Slovenian businesses from 1 January 2028, with links to its topics.',
    zierdedIndexMarkdown,
  );
  for (const topic of ZIERDED_TOPICS) {
    register(server, `zierded-${topic.id}`, `${ZIERDED_URI}/${topic.id}`, `ZIERDED: ${topic.title}`, `${topic.description} An English summary, then the articles in Slovene.`, () =>
      zierdedTopicMarkdown(topic),
    );
  }
  register(server, 'zierded-text', `${ZIERDED_URI}/text`, 'ZIERDED: the whole Act', 'All articles of ZIERDED, in Slovene, by chapter.', zierdedTextMarkdown);
}
