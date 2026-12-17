import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Dex } from '@pkmn/sim';
import { registerChampions } from '../src/engine/register-champions.ts';
import roster from '../src/engine/md-roster.json' with { type: 'json' };
import { spriteBase, spriteKey, spriteRevision, spriteURL } from '../src/sprites.ts';

const csvPath = 'docs/01_Phase/02_phase2.0/02_pokemon-sprites/evidence/sprite-coverage.csv';
const surveyHash = 'e585dc81a8f10d6ffd464b2315b6f6cddbc45df74cd445f5b195913704607935';
const testMarker = 'P202_SYNTHETIC_ONLY';
const licensePaths = new Set(['licenses/pokeapi.txt', 'licenses/battle-libraries.txt']);

export function spriteFormIds() {
  registerChampions();
  const dex = Dex.mod('champions');
  const base = new Set(roster.forms.map(({ id }) => id));
  const eligibleNames = new Set([...base].map(id => dex.species.get(id).name));
  for (const id of roster.itemIds) {
    for (const [form, evolution] of Object.entries(dex.items.get(id).megaStone ?? {})) {
      const mega = dex.species.get(evolution);
      if (eligibleNames.has(form) && mega.exists) base.add(mega.id);
    }
  }
  return base;
}

export async function readSpriteSurvey(root) {
  const bytes = await readFile(join(root, csvPath));
  if (createHash('sha256').update(bytes).digest('hex') !== surveyHash) {
    throw new Error('스프라이트 조사 원본의 SHA-256이 승인 기준과 다릅니다.');
  }
  // The pinned CSV uses plain, comma-free values in all fields.
  const [header, ...rows] = bytes.toString('utf8').trimEnd().split(/\r?\n/).map(line => line.split(','));
  const survey = new Map();
  for (const values of rows) {
    if (values.length !== header.length) throw new Error('스프라이트 조사 CSV 열 수가 다릅니다.');
    const row = Object.fromEntries(header.map((name, index) => [name, values[index]]));
    for (const side of ['front', 'back']) {
      const key = spriteKey(row.md_form_id, side);
      if (survey.has(key)) throw new Error('스프라이트 조사 키 중복');
      survey.set(key, { path: row[side + '_path'], hash: row[side + '_git_blob'] });
    }
  }
  return survey;
}

const id = value => typeof value === 'string' && value.trim().length > 0 && !value.includes(testMarker);

function activeRights(rights, now) {
  if (rights?.status !== 'confirmed' || rights.method !== 'external-reference' ||
      !id(rights.evidenceId) || !id(rights.conditionsId)) return false;
  if (rights.expiresAt === null) return true;
  return typeof rights.expiresAt === 'string' && Date.parse(rights.expiresAt) > now;
}

export function buildSpriteManifest(selection, records, knownForms, survey, now = Date.now()) {
  if (!Array.isArray(selection) || !Array.isArray(records)) throw new Error('스프라이트 목록과 근거는 배열이어야 합니다.');
  const keys = new Set();
  const entries = selection.map(entry => {
    const { formId, orientation, path, revision, hash } = entry ?? {};
    const key = spriteKey(formId, orientation);
    const fail = reason => { throw new Error('스프라이트 공개 게이트 [' + key + '] ' + reason); };
    if (keys.has(key)) fail('중복 키');
    keys.add(key);
    if (!knownForms.has(formId)) fail('알 수 없는 폼');
    if (!spriteURL(revision, orientation, path)) fail('리비전·방향·경로 불일치');
    const original = survey.get(key);
    if (!original || original.path !== path || original.hash !== hash || !/^[0-9a-f]{40}$/.test(hash)) fail('조사 경로·해시 불일치');

    const matches = records.filter(record => record?.formId === formId && record.orientation === orientation);
    if (matches.length !== 1) fail('검토 기록 누락 또는 중복');
    const { material, visual, rights, candidate, approval } = matches[0];
    if (!isDeepStrictEqual(material, { revision, path, hash, surveyHash })) fail('검토 소재 불일치');
    if (!['suitable', 'shared-suitable'].includes(visual?.status) || !id(visual.evidenceId)) fail('시각 판정 미충족');
    if (!activeRights(rights, now)) fail('공개 방식의 권리 근거 미충족');
    if (candidate?.status !== 'passed' || !id(candidate.build) || !id(candidate.evidenceId) ||
        !isDeepStrictEqual(candidate.material, material)) fail('후보 UI 증적 불일치');
    if (approval?.status !== 'approved' || !id(approval.id) || !id(approval.approver) ||
        !id(approval.externalReferenceApprovalId) || !id(approval.publicScopeId) ||
        !Number.isFinite(Date.parse(approval.approvedAt)) || Date.parse(approval.approvedAt) > now ||
        !isDeepStrictEqual(approval.snapshot, { material, visual, rights, candidate, publicScopeId: approval.publicScopeId })) {
      fail('공개 미승인 또는 승인 조건 변경');
    }
    return { formId, orientation, path };
  });
  return { revision: spriteRevision, entries };
}

export async function loadSpriteManifest(root) {
  const selection = JSON.parse(await readFile(join(root, 'sprite-public-selection.json'), 'utf8'));
  if (isDeepStrictEqual(selection, { source: 'pinned-survey', revision: spriteRevision })) {
    const survey = await readSpriteSurvey(root);
    const entries = [...spriteFormIds()].flatMap(formId => ['front', 'back'].map(orientation => {
      const key = spriteKey(formId, orientation);
      const original = survey.get(key);
      if (!original || !spriteURL(spriteRevision, orientation, original.path) || !/^[0-9a-f]{40}$/.test(original.hash)) {
        throw new Error('스프라이트 조사 경로·해시 불일치: ' + key);
      }
      return { formId, orientation, path: original.path };
    }));
    if (entries.length !== survey.size) throw new Error('스프라이트 조사와 카탈로그의 범위가 다릅니다.');
    return { revision: spriteRevision, entries };
  }
  if (!Array.isArray(selection)) throw new Error('스프라이트 공개 목록의 조사 원본 또는 리비전이 잘못되었습니다.');
  if (Array.isArray(selection) && selection.length === 0) return buildSpriteManifest([], [], new Set(), new Map());
  const evidenceFile = process.env.POKE_BATTLE_SPRITE_APPROVALS_FILE;
  if (!evidenceFile) throw new Error('비어 있지 않은 공개 목록에는 승인 기록 파일이 필요합니다.');
  const [records, survey] = await Promise.all([
    readFile(evidenceFile, 'utf8').then(JSON.parse),
    readSpriteSurvey(root),
  ]);
  return buildSpriteManifest(selection, records, spriteFormIds(), survey);
}

export function spriteCsp(manifest) {
  return "img-src 'self'" + (manifest.entries.length ? ' ' + spriteBase + 'sprites/pokemon/' : '');
}

export async function assertPublicFiles(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const name = prefix + entry.name;
    if (entry.isDirectory() && name === 'licenses') {
      await assertPublicFiles(join(directory, entry.name), 'licenses/');
    } else if (!entry.isFile() || !licensePaths.has(name)) {
      throw new Error('승인되지 않은 정적 파일: ' + name);
    } else {
      const notice = await readFile(join(directory, entry.name));
      const text = new TextDecoder('utf-8', { fatal: true }).decode(notice);
      if (/[\u0000-\u0008\u000e-\u001f]/.test(text) || text.includes(testMarker)) throw new Error('잘못된 고지 파일: ' + name);
    }
  }
}

export function auditSpriteBundle(bundle, manifest) {
  const allowed = new Set(manifest.entries.map(entry => entry.path));
  for (const [name, output] of Object.entries(bundle)) {
    if (output.type === 'chunk') {
      const modules = Object.keys(output.modules).map(file => file.replaceAll('\\', '/'));
      if (modules.some(file => /\/(?:docs|tests)\//.test(file) || file.endsWith('/sprite-public-selection.json'))) {
        throw new Error('비공개 입력 또는 테스트 모듈 포함: ' + name);
      }
    } else if (!/\.(?:css|html|js)$/.test(name)) {
      throw new Error('승인되지 않은 번들 자산: ' + name);
    }
    const source = output.type === 'chunk' ? output.code : Buffer.from(output.source).toString('utf8');
    if (source.includes(testMarker) || /data:image\//i.test(source)) throw new Error('테스트 또는 이미지 데이터 포함: ' + name);
    if ((output.type === 'asset' || !manifest.entries.length) && /raw\.githubusercontent\.com/i.test(source)) {
      throw new Error('승인되지 않은 외부 이미지 경로: ' + name);
    }
    for (const [path] of source.matchAll(/sprites\/pokemon\/(?:back\/)?[a-z0-9-]+\.png/gi)) {
      if (!allowed.has(path)) throw new Error('승인 목록 밖 번들 경로: ' + path);
    }
  }
}

export async function auditSpriteOutput(directory, outputNames, manifest) {
  const allowed = new Set([...outputNames, ...licensePaths]);
  async function check(folder, prefix = '') {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (entry.isDirectory()) await check(join(folder, entry.name), path + '/');
      else if (!entry.isFile() || !allowed.has(path)) throw new Error('승인되지 않은 빌드 파일: ' + path);
    }
  }
  await check(directory);
  const manifestFile = join(directory, 'sprite-manifest.json');
  const expected = JSON.stringify(manifest) + '\n';
  await writeFile(manifestFile, expected, { flag: 'wx' });
  if (await readFile(manifestFile, 'utf8') !== expected) throw new Error('빌드의 공개 목록이 다릅니다.');
}
