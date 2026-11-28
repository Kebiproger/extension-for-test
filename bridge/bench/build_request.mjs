// Builds the exact request the extension sends for questions.json (one batch). Manual benchmark helper.
// Imports the extension's own buildPayload, so the system prompt and user text match the real code.
// Usage: node build_request.mjs questions.json  -> prints {"system": "...", "user": "..."} on stdout.
import { readFileSync } from 'node:fs';
import { buildPayload } from '../../extension/answers.js';

const file = process.argv[2];
if (!file) { console.error('usage: node build_request.mjs <questions.json>'); process.exit(2); }
const all = JSON.parse(readFileSync(file, 'utf8'));
// `expected` is for scoring only; the extension never sees it.
const questions = all.map(({ expected, ...q }) => q);
const payload = buildPayload({ provider: 'bridge', model: 'agy' }, questions);
if (payload.batches.length !== 1 || payload.skipped.length) {
  console.error(`expected one batch and no skipped questions, got ${payload.batches.length} batches`);
  process.exit(3);
}
const { system, user } = payload.batches[0];
process.stdout.write(JSON.stringify({ system, user }));
