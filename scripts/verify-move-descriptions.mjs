import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseSync } from 'vite';
import { getDexCatalog } from '../src/engine/dex-catalog.ts';
import { championsFormats } from '../src/engine/formats.ts';
import { moveDescriptions } from '../src/engine/move-descriptions-ko.ts';
import { registerChampions } from '../src/engine/register-champions.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = 'docs/01_Phase/01_phase1.0/02_dex-move-descriptions/move-effect-verification.json';
const source = 'src/engine/move-descriptions-ko.ts';
const baseline = {
  commit: '674cbb2',
  catalogVersion: 'champions-md-pkmn-0.11.2',
  packages: { '@pkmn/sim': '0.11.2', '@pkmn/mods': '0.11.2' },
  formats: [...championsFormats].sort(),
};
const kinds = new Set(['fields', 'short_desc', 'callback', 'replay']);
const pending = new Set(['research_pending', 'writing_pending', 'review_pending', 'unconfirmed', 'open_error']);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const hasDescription = value => nonempty(value) && /\p{Script=Hangul}/u.test(value) && !/준비\s*중/.test(value);
const strings = value => Array.isArray(value) && value.every(nonempty);
const nonemptyStrings = value => strings(value) && value.length > 0;
const orderTuples = values => values.map(value => JSON.stringify(value)).sort();
const unknownPairs = values => values.map(({ effect, reason }) => [effect, reason]);
const unknownList = values => Array.isArray(values) && values.every(value => value && nonempty(value.effect) && nonempty(value.reason));
const formatList = values => nonemptyStrings(values) && values.every(id => baseline.formats.includes(id)) && new Set(values).size === values.length;
const validEvidence = item => item && kinds.has(item.kind) && formatList(item.formats) && nonempty(item.ref) && nonempty(item.observed);
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

export function evidenceHash(record, context = baseline) {
  const { commit, catalogVersion, packages, formats } = context;
  const refs = record.evidence.map(({ kind, formats, ref, observed }) => [kind, [...formats].sort(), ref, observed]);
  return createHash('sha256').update(JSON.stringify([
    'move-effect-evidence-v1',
    [commit, catalogVersion, packages['@pkmn/sim'], packages['@pkmn/mods'], [...formats].sort()],
    record.id, [...record.effects].sort(), orderTuples(refs).map(value => JSON.parse(value)),
    orderTuples(unknownPairs(record.unconfirmed)).map(value => JSON.parse(value)),
  ])).digest('hex');
}

function inspectSource(text) {
  const { program, errors } = parseSync(source, text);
  const declaration = program.body[0]?.declaration;
  const binding = declaration?.declarations?.[0];
  const issues = [];
  const keys = new Set();
  const duplicateKeys = new Set();
  if (errors.length || program.body.length !== 1 || declaration?.type !== 'VariableDeclaration'
    || declaration.kind !== 'const' || declaration.declarations.length !== 1
    || binding?.id?.name !== 'moveDescriptions' || binding.init?.type !== 'ObjectExpression') {
    return { keys, duplicateKeys, issues: ['SOURCE_DECLARATION'] };
  }
  for (const property of binding.init.properties) {
    const key = property.key?.type === 'Identifier' ? property.key.name : property.key?.value;
    if (property.type !== 'Property' || property.computed || property.method || property.shorthand
      || !nonempty(key) || typeof property.value?.value !== 'string') {
      issues.push(`SOURCE_PROPERTY:${property.start}`);
      continue;
    }
    if (keys.has(key)) {
      duplicateKeys.add(key);
      issues.push(`DUPLICATE_KEY:${key}:${property.start}`);
    }
    keys.add(key);
  }
  return { keys, duplicateKeys, issues };
}

function recordIssues(record, initial, product, catalogText, context) {
  const issues = [];
  const expectedAction = initial == null ? 'new' : initial === product ? 'keep' : 'revise';
  if (record.action !== expectedAction || (record.action === 'revise' && !nonempty(record.changeReason))) issues.push('ACTION');
  if (!hasDescription(product)) issues.push('DESCRIPTION');
  if (product !== record.description || product !== catalogText || product !== record.review?.text) issues.push('REVIEW_TEXT');
  if (!nonempty(record.writtenBy?.actor) || !nonempty(record.writtenBy?.session)) issues.push('AUTHOR');
  const review = record.review;
  if (!review || !nonempty(review.reviewer) || !nonempty(review.session) || !validDate(review.date)
    || !['independent', 'separate_pass'].includes(review.mode)
    || (review.mode === 'independent') === (review.reviewer === record.writtenBy?.actor)) issues.push('REVIEW');
  const evidenceValid = nonemptyStrings(record.effects) && Array.isArray(record.evidence)
    && record.evidence.length > 0 && record.evidence.every(validEvidence);
  if (!evidenceValid) issues.push('EVIDENCE');
  if (evidenceValid && new Set(record.evidence.flatMap(item => item.formats)).size !== baseline.formats.length) issues.push('FORMATS');
  const unknownValid = unknownList(record.unconfirmed);
  if (!unknownValid) issues.push('UNKNOWN_SCHEMA');
  const currentHash = evidenceValid && unknownValid ? evidenceHash(record, context) : null;
  if (!currentHash || review?.evidenceHash !== currentHash) issues.push('EVIDENCE_HASH');
  if (!Array.isArray(record.openErrors) || record.openErrors.length > 0) issues.push('OPEN_ERROR');
  if (record.status === 'verified' && (!unknownValid || record.unconfirmed.length || record.exception !== null)) issues.push('VERIFIED_UNKNOWN');
  if (record.status === 'approved_exception') {
    const exception = record.exception;
    if (exception?.state !== 'approved' || !nonempty(exception.approvalRef)) issues.push('EXCEPTION_APPROVAL');
    if (!unknownValid || !record.unconfirmed.length || !unknownList(exception?.scope)
      || !same(orderTuples(unknownPairs(exception.scope)), orderTuples(unknownPairs(record.unconfirmed)))) issues.push('EXCEPTION_SCOPE');
    if (exception?.text !== product) issues.push('EXCEPTION_TEXT');
    if (!currentHash || exception?.evidenceHash !== currentHash) issues.push('EXCEPTION_HASH');
  }
  return issues;
}

function same(a, b) {
  try {
    assert.deepEqual(a, b);
    return true;
  } catch {
    return false;
  }
}

function catalogIssues(initial, current) {
  const issues = [];
  if (initial.version !== current.version) issues.push('CATALOG:version');
  for (const group of ['moves', 'forms']) {
    const known = new Map(initial[group].map(row => [row.id, row]));
    if (!same(initial[group].map(row => row.id), current[group].map(row => row.id))) issues.push(`CATALOG:${group}:ids/order`);
    for (const row of current[group]) {
      const base = known.get(row.id);
      if (!base) continue;
      for (const key of new Set([...Object.keys(row), ...Object.keys(base)])) {
        if (group === 'moves' && key === 'description') continue;
        if (!same(base[key], row[key])) issues.push(`CATALOG:${group}:${row.id}:${key}`);
      }
    }
  }
  const metadata = ({ moves, forms, ...rest }) => rest;
  if (!same(metadata(initial), metadata(current))) issues.push('CATALOG:metadata');
  return issues;
}

function verify(ledger, syntax, product, catalog, initial, final) {
  const issues = [...syntax.issues, ...catalogIssues(initial.catalog, catalog)];
  const validLedger = ledger?.schemaVersion === 1 && same(ledger.baseline, baseline) && Array.isArray(ledger.moves);
  if (!validLedger) issues.push('LEDGER_SCHEMA');
  const known = new Map(initial.catalog.moves.map(move => [move.id, move]));
  const runtime = new Map(catalog.moves.map(move => [move.id, move]));
  const records = new Map();
  const duplicates = new Set();
  for (const record of Array.isArray(ledger?.moves) ? ledger.moves : []) {
    if (!known.has(record?.id)) { issues.push(`UNKNOWN_RECORD:${record?.id}`); continue; }
    if (records.has(record.id)) {
      duplicates.add(record.id);
      issues.push(`DUPLICATE_RECORD:${record.id}`);
    }
    records.set(record.id, record);
  }
  for (const id of new Set([...syntax.keys, ...Object.keys(product)])) {
    if (!known.has(id)) issues.push(`UNKNOWN_KEY:${id}`);
    if (!Object.hasOwn(product, id) || !syntax.keys.has(id)) issues.push(`SOURCE_RUNTIME:${id}`);
    if (!hasDescription(product[id])) issues.push(`DESCRIPTION:${id}`);
  }
  const counts = { total: known.size, registered: 0, recorded: 0, verified: 0, approved_exception: 0 };
  const outstanding = [];
  for (const [id, move] of known) {
    const record = records.get(id);
    const declaredOnce = syntax.keys.has(id) && !syntax.duplicateKeys.has(id);
    if (declaredOnce && hasDescription(product[id]) && runtime.get(id)?.description === product[id]) counts.registered++;
    if (!record) { issues.push(`MISSING_RECORD:${id}`); continue; }
    if (record.nameKo !== move.names.ko) issues.push(`NAME:${id}`);
    const uniqueAndNamed = !duplicates.has(id) && record.nameKo === move.names.ko;
    if (uniqueAndNamed && nonemptyStrings(record.effects) && Array.isArray(record.evidence)
      && record.evidence.length && record.evidence.every(validEvidence)) counts.recorded++;
    if (pending.has(record.status)) {
      outstanding.push([id, record.status]);
      if (product[id] !== initial.descriptions[id]) issues.push(`EARLY_PRODUCT:${id}`);
      if (final) issues.push(`PENDING:${id}:${record.status}`);
      continue;
    }
    if (!['verified', 'approved_exception'].includes(record.status)) {
      issues.push(`STATUS:${id}`);
      continue;
    }
    const reasons = recordIssues(record, initial.descriptions[id], product[id], runtime.get(id)?.description, baseline);
    if (!validLedger) reasons.push('BASELINE');
    for (const reason of reasons) issues.push(`${reason}:${id}`);
    if (!reasons.length && uniqueAndNamed && declaredOnce) counts[record.status]++;
    else outstanding.push([id, 'invalidated', ...reasons]);
  }
  if (final && (counts.registered !== counts.total || counts.recorded !== counts.total
    || counts.verified + counts.approved_exception !== counts.total)) issues.push('INCOMPLETE');
  return { issues, counts, outstanding };
}

function readBaseline() {
  const scratch = mkdtempSync(join(root, '.dex-baseline-'));
  assert(scratch.startsWith(join(root, '.dex-baseline-')));
  try {
    const archive = join(scratch, 'baseline.tar');
    execFileSync('git', ['archive', '--output', archive, baseline.commit, 'src', 'package-lock.json'], { cwd: root });
    execFileSync('tar', ['-xf', archive, '-C', scratch]);
    assert(readFileSync(join(scratch, 'package-lock.json')).equals(readFileSync(join(root, 'package-lock.json'))), 'Locked dependencies changed');
    const code = `
      import { registerChampions } from './src/engine/register-champions.ts';
      import { getDexCatalog } from './src/engine/dex-catalog.ts';
      import { moveDescriptions } from './src/engine/move-descriptions-ko.ts';
      registerChampions();
      console.log(JSON.stringify({ catalog: getDexCatalog(), descriptions: moveDescriptions }));`;
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], {
      cwd: scratch, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
    }));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function selfTest() {
  const id = 'move';
  const text = '효과가 적용됩니다.';
  const old = '이전 설명입니다.';
  const fields = { kind: 'fields', formats: baseline.formats, ref: 'fields', observed: 'result' };
  const entry = { id, names: { ko: '기술' }, description: old, pp: 5 };
  const catalog = { version: baseline.catalogVersion, moves: [entry], forms: [{ id: 'form', moveIds: [id] }] };
  const record = {
    id, nameKo: '기술', action: 'revise', changeReason: '효과 수정', description: text,
    writtenBy: { actor: 'writer', session: '1' }, effects: ['효과'], evidence: [fields], status: 'verified',
    openErrors: [], unconfirmed: [], exception: null,
    review: { text, mode: 'separate_pass', reviewer: 'writer', session: '2', date: '2026-12-13' },
  };
  record.review.evidenceHash = evidenceHash(record);
  const exception = structuredClone(record);
  exception.status = 'approved_exception';
  exception.unconfirmed = [{ effect: '범위', reason: '조건 미확인' }];
  exception.review.evidenceHash = evidenceHash(exception);
  exception.exception = { state: 'approved', approvalRef: 'fixture', scope: structuredClone(exception.unconfirmed), text, evidenceHash: exception.review.evidenceHash };
  const current = { ...catalog, moves: [{ ...entry, description: text }] };
  const syntax = inspectSource(`export const moveDescriptions = { ${id}: '${text}' };`);
  const verifyCase = ({ moves = [record], ast = syntax, product = { [id]: text }, snapshot = current, initial = { catalog, descriptions: { [id]: old } }, context = baseline } = {}) =>
    verify({ schemaVersion: 1, baseline: context, moves }, ast, product, snapshot, initial, true);
  const edit = (base, mutate) => { const copy = structuredClone(base); mutate(copy); return copy; };
  const fails = (reason, input) => assert(verifyCase(input).issues.includes(reason), reason);
  const failsRecord = (reason, mutate, base = record) => fails(`${reason}:${id}`, { moves: [edit(base, mutate)] });
  const duplicated = verifyCase({ ast: inspectSource("export const moveDescriptions = { move: 'one', 'move': 'two' };") });
  assert(duplicated.issues.some(issue => issue.startsWith('DUPLICATE_KEY:move:')));
  assert.deepEqual([duplicated.counts.registered, duplicated.counts.verified], [0, 0]);
  fails('DUPLICATE_RECORD:move', { moves: [record, record] });
  fails('UNKNOWN_RECORD:bad', { moves: [record, { id: 'bad' }] });
  fails('UNKNOWN_KEY:bad', { product: { [id]: text, bad: text } });
  for (const blank of ['', ' ', '준비 중', 'English only']) fails('DESCRIPTION:move', { product: { [id]: blank } });
  for (const base of [record, exception]) {
    failsRecord('EVIDENCE', value => { value.evidence = []; }, base);
    failsRecord('EVIDENCE', value => { delete value.evidence[0].ref; }, base);
    failsRecord('FORMATS', value => { value.evidence[0].formats.pop(); }, base);
    failsRecord('OPEN_ERROR', value => { value.openErrors = ['오류']; }, base);
    for (const mutate of [
      value => { value.effects.push('changed'); },
      value => { value.evidence[0].observed = 'changed'; },
      value => { value.unconfirmed.push({ effect: 'other', reason: 'changed' }); },
    ]) failsRecord('EVIDENCE_HASH', mutate, base);
    const versionChanged = { ...baseline, packages: { ...baseline.packages, '@pkmn/sim': '0.11.3' } };
    assert.notEqual(evidenceHash(base), evidenceHash(base, versionChanged));
    const invalid = verifyCase({ context: versionChanged, moves: [base] });
    assert(invalid.issues.includes('BASELINE:move'));
    assert.equal(invalid.counts[base.status], 0);
    const formatChanged = verifyCase({ context: { ...baseline, formats: baseline.formats.slice(0, 1) }, moves: [base] });
    assert(formatChanged.issues.includes('BASELINE:move'));
    assert.equal(formatChanged.counts[base.status], 0);
  }
  failsRecord('REVIEW', value => { value.review = null; });
  failsRecord('REVIEW', value => { value.review.mode = 'independent'; });
  failsRecord('REVIEW_TEXT', value => { value.review.text += ' '; });
  fails('REVIEW_TEXT:move', { product: { [id]: '문장이 바뀝니다.' } });
  failsRecord('VERIFIED_UNKNOWN', value => { value.unconfirmed = exception.unconfirmed; value.review.evidenceHash = evidenceHash(value); });
  for (const state of ['pending', 'rejected']) failsRecord('EXCEPTION_APPROVAL', value => { value.exception.state = state; }, exception);
  failsRecord('EXCEPTION_APPROVAL', value => { value.exception.approvalRef = ''; }, exception);
  for (const scope of [[], [...exception.unconfirmed, { effect: '다른 범위', reason: '다른 조건' }], [{ effect: '범위', reason: '다른 사유' }]]) {
    failsRecord('EXCEPTION_SCOPE', value => { value.exception.scope = scope; }, exception);
  }
  failsRecord('EXCEPTION_TEXT', value => { value.exception.text += ' '; }, exception);
  failsRecord('EXCEPTION_HASH', value => { value.exception.evidenceHash = 'old'; }, exception);
  fails('CATALOG:moves:move:pp', { snapshot: edit(current, value => { value.moves[0].pp++; }) });
  fails('CATALOG:forms:form:moveIds', { snapshot: edit(current, value => { value.forms[0].moveIds = []; }) });
  fails('CATALOG:moves:ids/order', { snapshot: edit(current, value => { value.moves[0].id = 'bad'; }) });
  fails('CATALOG:forms:ids/order', { snapshot: edit(current, value => { value.forms[0].id = 'bad'; }) });
  assert.deepEqual(verifyCase().issues, []);
  assert.deepEqual(verifyCase({ moves: [{ ...record, action: 'new' }], initial: { catalog, descriptions: {} } }).issues, []);
  const approved = verifyCase({ moves: [exception] });
  assert.deepEqual(approved.issues, []);
  assert.deepEqual([approved.counts.verified, approved.counts.approved_exception], [0, 1]);
  const adminChange = edit(record, value => { value.notes = '진행 중'; value.batch = 'A02'; value.evidence[0].formats.reverse(); });
  assert.deepEqual(verifyCase({ moves: [adminChange] }).issues, []);
  console.log('N-01~N-11, P-01~P-03 PASS');
}

function main(command) {
  if (command === '--self-test') return selfTest();
  assert(['--init', '--checkpoint', '--final'].includes(command), 'Use --init, --checkpoint, --final or --self-test');
  assert.equal(process.versions.node.split('.')[0], '24', 'Use Node.js 24');
  for (const [name, version] of Object.entries(baseline.packages)) {
    assert.equal(JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8')).version, version, name);
  }
  const initial = readBaseline();
  registerChampions();
  const catalog = getDexCatalog();
  assert.equal(catalog.version, baseline.catalogVersion);
  assert.equal(initial.catalog.moves.length, 520);
  if (command === '--init') {
    const moves = initial.catalog.moves.map(({ id, names }) => ({
      id, nameKo: names.ko, batch: null, action: Object.hasOwn(initial.descriptions, id) ? null : 'new',
      changeReason: null, effects: [], evidence: [], description: null, writtenBy: null,
      status: 'research_pending', review: null, openErrors: [], unconfirmed: [], notes: '', exception: null,
    })).sort((a, b) => a.id < b.id ? -1 : 1);
    writeFileSync(join(root, manifest), JSON.stringify({ schemaVersion: 1, baseline, moves }, null, 2) + '\n', { flag: 'wx' });
    return;
  }
  const ledger = JSON.parse(readFileSync(join(root, manifest), 'utf8'));
  const syntax = inspectSource(readFileSync(join(root, source), 'utf8'));
  const result = verify(ledger, syntax, moveDescriptions, catalog, initial, command === '--final');
  console.log(JSON.stringify(result, null, 2));
  if (result.issues.length) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv[2]);
