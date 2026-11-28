// Scores one model reply with the extension's own parseAnswers and the expected answers. Manual benchmark helper.
// stdin: {"content": "<raw reply>", "questions": [...with expected...]}; stdout: JSON score report.
// A text answer counts only if it equals the expected string exactly (format and 4th decimal).
// A choice answer counts only if its option-id set equals the expected set.
import { parseAnswers } from '../../extension/answers.js';

let raw = '';
for await (const chunk of process.stdin) raw += chunk;
const { content, questions } = JSON.parse(raw);
const bare = questions.map(({ expected, ...q }) => q);
let answers;
try {
  answers = parseAnswers(content, bare);
} catch (error) {
  process.stdout.write(JSON.stringify({ parsed: false, error: error?.kind ?? 'error', score: 0, results: [] }));
  process.exit(0);
}
const sameSet = (a, b) => a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);
const results = questions.map((q) => {
  const answer = answers.find((a) => a.id === q.id);
  const isText = q.kind === 'text';
  const got = isText ? answer?.text ?? null : answer?.options ?? null;
  const ok = isText ? got === q.expected : Array.isArray(got) && sameSet(got, q.expected);
  return { id: q.id, kind: isText ? 'text' : 'choice', expected: q.expected, got, ok };
});
const score = results.filter((r) => r.ok).length;
process.stdout.write(JSON.stringify({ parsed: true, error: null, score, results }));
