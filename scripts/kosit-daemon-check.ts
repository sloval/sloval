// Checks the KoSIT daemon and our client for it (packages/validate/src/kosit/client.ts) against
// KoSIT's command-line results for the comparison corpus, recorded in fixtures/kosit-corpus.json:
// every document must get the same assessment and messages. With a URL it checks that daemon, as CI
// does for the services/kosit container; without one it starts the pinned validator as a daemon.
//
//   pnpm kosit:daemon-check [url]
//   pnpm kosit:daemon-check --record [url]   also records responses for the client's tests
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { kositClient } from '../packages/validate/src/kosit/client.ts';
import { corpus } from '../packages/validate/test/corpus.ts';
import { daemonSamples, withoutPeppolTexts } from '../packages/validate/test/kosit-daemon.ts';
import { root, startKositDaemon, type KositDaemon } from './kosit-lib.ts';
import { downloadPeppolFiles } from './peppol-sources.ts';

const record = process.argv.includes('--record');
const given = process.argv.slice(2).find((argument) => !argument.startsWith('--'));
const daemon: KositDaemon | undefined = given === undefined ? await startKositDaemon(18081) : undefined;
const url = given ?? daemon?.url ?? '';

try {
  const client = kositClient({ url });
  if (!(await client.healthy())) throw new Error(`The KoSIT daemon at ${url} is not healthy.`);

  const recording = JSON.parse(readFileSync(join(root, 'fixtures', 'kosit-corpus.json'), 'utf8')) as Record<string, { acceptable: boolean; messages: string[] }>;
  await downloadPeppolFiles();
  const documents = corpus();
  const differences: string[] = [];
  // A few requests at a time, as a busy service would see them.
  for (let start = 0; start < documents.length; start += 4) {
    await Promise.all(
      documents.slice(start, start + 4).map(async (document) => {
        const report = await client.validate(document.xml);
        const actual = { acceptable: report.acceptable, messages: report.messages.map((message) => `${message.level} ${message.code ?? ''}`).sort() };
        if (JSON.stringify(actual) !== JSON.stringify(recording[document.name])) {
          differences.push(`${document.name}: the daemon says ${JSON.stringify(actual)}, the command line said ${JSON.stringify(recording[document.name])}`);
        }
      }),
    );
  }
  if (differences.length > 0) {
    console.error(differences.join('\n'));
    throw new Error(`${differences.length} of ${documents.length} documents differ.`);
  }
  console.log(`The KoSIT daemon at ${url} agrees with the command line on all ${documents.length} documents.`);

  if (record) {
    const directory = join(root, 'fixtures', 'kosit-daemon');
    rmSync(directory, { recursive: true, force: true });
    mkdirSync(directory);
    for (const sample of daemonSamples()) {
      const response = await fetch(`${url}/`, { method: 'POST', headers: { 'Content-Type': 'application/xml' }, body: sample.xml });
      writeFileSync(join(directory, `${sample.name}.${response.status}.xml`), withoutPeppolTexts(await response.text()));
    }
    console.log("Recorded the daemon responses in fixtures/kosit-daemon/, without Peppol's rule texts.");
  }
} finally {
  daemon?.stop();
}
