// Records what KoSIT says about every document in the comparison corpus
// (packages/validate/test/corpus.ts) in fixtures/kosit-corpus.json. A test compares our EN 16931
// rules with the recording, so it runs without Java; CI runs this and fails if the recording changed.
//
//   pnpm kosit:corpus
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { corpus } from '../packages/validate/test/corpus.ts';
import { cache, root, runKosit } from './kosit-lib.ts';
import { downloadPeppolFiles } from './peppol-sources.ts';

const directory = join(cache, 'corpus');
rmSync(directory, { recursive: true, force: true });
mkdirSync(directory, { recursive: true });
await downloadPeppolFiles();
const documents = corpus();
const files = documents.map((document) => {
  const file = join(directory, `${document.name}.xml`);
  writeFileSync(file, document.xml);
  return file;
});

const results = await runKosit(files);
const lines = documents.map((document, index) => {
  const result = results.get(files[index] ?? '');
  if (result === undefined) throw new Error(`No KoSIT result for ${document.name}.`);
  const messages = result.messages.map((message) => `${message.level} ${message.code}`).sort();
  return `  ${JSON.stringify(document.name)}: { "acceptable": ${result.acceptable}, "messages": ${JSON.stringify(messages)} }`;
});
writeFileSync(join(root, 'fixtures', 'kosit-corpus.json'), `{\n${lines.join(',\n')}\n}\n`);
console.log(`Recorded KoSIT results for ${documents.length} documents in fixtures/kosit-corpus.json.`);
