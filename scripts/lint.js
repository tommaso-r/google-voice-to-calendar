'use strict';
// Dependency-free baseline lint: syntax, whitespace, privacy and manifest policy.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : [file];
  });
}
for (const file of ['src', 'test', 'scripts'].flatMap(walk)) {
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!/[ \t]+$/m.test(text), file + ': trailing whitespace');
  assert.ok(text.endsWith('\n'), file + ': missing final newline');
  if (file.endsWith('.json')) JSON.parse(text);
  if (file.endsWith('.js')) new vm.Script(text, { filename: file });
  if (file.startsWith('src/')) {
    assert.ok(!/Logger\.|console\.(error|warn|debug)|console\.log\((?!JSON.stringify\(result\))/.test(text),
      file + ': unreviewed logging');
  }
}
const manifest = JSON.parse(fs.readFileSync('src/appsscript.json', 'utf8'));
assert.equal(manifest.exceptionLogging, 'NONE');
assert.deepEqual(manifest.oauthScopes, [
  'admin.reports.audit.readonly', 'calendar.app.created', 'contacts.readonly',
  'script.scriptapp', 'script.external_request'
].map(scope => 'https://www.googleapis.com/auth/' + scope));
console.log('Lint passed: JavaScript syntax, whitespace, JSON, logging and scopes.');
