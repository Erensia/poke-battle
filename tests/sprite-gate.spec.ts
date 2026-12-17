import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { auditSpriteBundle, buildSpriteManifest, loadSpriteManifest, readSpriteSurvey, spriteFormIds } from '../scripts/sprite-gate.mjs';
import { spriteRevision, spriteSelector, type SpriteManifest } from '../src/sprites.ts';

const surveyHash = 'e585dc81a8f10d6ffd464b2315b6f6cddbc45df74cd445f5b195913704607935';

function approvalFixture() {
  const formId = 'raichu';
  const orientation = 'front';
  const path = 'sprites/pokemon/991.png';
  const hash = 'f'.repeat(40);
  const material = { revision: spriteRevision, path, hash, surveyHash };
  const visual = { status: 'suitable', evidenceId: 'visual-check' };
  const rights = { status: 'confirmed', method: 'external-reference', evidenceId: 'rights-check', conditionsId: 'terms-v1', expiresAt: '2099-01-01' };
  const candidate = { status: 'passed', build: 'candidate-1', evidenceId: 'ui-check', material };
  const publicScopeId = 'scope-1';
  const approval = {
    status: 'approved', id: 'publish-1', approver: 'test-approver', approvedAt: '2026-12-01',
    externalReferenceApprovalId: 'reference-1', publicScopeId,
    snapshot: structuredClone({ material, visual, rights, candidate, publicScopeId }),
  };
  return {
    selected: { formId, orientation, path, hash, revision: spriteRevision },
    record: { formId, orientation, material, visual, rights, candidate, approval },
    known: new Set([formId]),
    survey: new Map([[formId + ':' + orientation, { path, hash }]]),
  };
}

test('P2-02-01 원본 376폼·752방향의 조사 키가 현재 카탈로그와 정확히 대응한다', async ({}, run) => {
  const survey = await readSpriteSurvey(process.cwd());
  const forms = spriteFormIds();
  expect(forms.size).toBe(376);
  expect(survey.size).toBe(752);
  expect([...survey.keys()].sort()).toEqual([...forms].flatMap(id => [id + ':back', id + ':front']).sort());
  const isolated = run.outputPath('invalid-selection');
  await mkdir(isolated, { recursive: true });
  const selection = join(isolated, 'sprite-public-selection.json');
  await writeFile(selection, JSON.stringify({ source: 'pinned-survey', revision: 'a'.repeat(40) }));
  await expect(loadSpriteManifest(isolated)).rejects.toThrow('리비전이 잘못되었습니다');
  await writeFile(selection, '[]');
  await expect(loadSpriteManifest(isolated)).resolves.toEqual({ revision: spriteRevision, entries: [] });
});

test('P2-02-02 빈 공개 목록과 유효한 대상만 공개 입력으로 생성한다', () => {
  const { selected, record, known, survey } = approvalFixture();
  expect(buildSpriteManifest([], [], known, survey).entries).toEqual([]);
  const approved = buildSpriteManifest([selected], [record], known, survey);
  expect(approved.entries).toEqual([{ formId: selected.formId, orientation: selected.orientation, path: selected.path }]);
  expect(spriteSelector(approved)('unknown', 'front')).toEqual([]);
  expect(spriteSelector(approved)('raichu', 'back')).toHaveLength(1);
  const invalid: SpriteManifest = { ...approved, entries: [{ ...approved.entries[0], path: 'sprites/pokemon/back/991.png' }] };
  expect(spriteSelector(invalid)('raichu', 'front')).toEqual([]);
});

const failures: [string, (fixture: ReturnType<typeof approvalFixture>) => void, string][] = [
  ['미승인 폼', f => { f.record.formId = 'gengar'; }, '검토 기록'],
  ['승인 식별자 누락', f => { f.record.approval.id = ''; }, '미승인'],
  ['방향 불일치', f => { f.selected.path = 'sprites/pokemon/back/991.png'; }, '방향'],
  ['다른 리비전', f => { f.selected.revision = 'a'.repeat(40); }, '리비전'],
  ['잘못된 경로', f => { f.selected.path += '\n'; }, '경로'],
  ['잘못된 해시', f => { f.selected.hash = 'b'.repeat(40); }, '해시'],
  ['존재하지 않는 내부 ID', f => { f.known.clear(); }, '알 수 없는 폼'],
  ['시각 부적합', f => { f.record.visual.status = 'unsuitable'; }, '시각'],
  ['권리 미확인', f => { f.record.rights.status = 'pending'; }, '권리'],
  ['권리 만료', f => { f.record.rights.expiresAt = '2000-01-01'; }, '권리'],
  ['권리 철회', f => { f.record.rights.status = 'revoked'; }, '권리'],
  ['후보 UI 실패', f => { f.record.candidate.status = 'failed'; }, '후보 UI'],
  ['후보 UI 증적 누락', f => { f.record.candidate.evidenceId = ''; }, '후보 UI'],
  ['승인 이후 조건 변경', f => { f.record.rights.conditionsId = 'terms-v2'; }, '조건 변경'],
  ['외부 방식 승인 누락', f => { f.record.approval.externalReferenceApprovalId = ''; }, '미승인'],
];

for (const [name, change, expected] of failures) {
  test('P2-02-02 빌드 거부 · ' + name, () => {
    const fixture = approvalFixture();
    change(fixture);
    expect(() => buildSpriteManifest([fixture.selected], [fixture.record], fixture.known, fixture.survey)).toThrow(expected);
  });
}

test('P2-02-02 중복 키와 합성 테스트 산출물·비공개 입력을 거부한다', () => {
  const { selected, record, known, survey } = approvalFixture();
  expect(() => buildSpriteManifest([selected, selected], [record], known, survey)).toThrow('중복 키');
  const manifest = buildSpriteManifest([], [], known, survey);
  const probe = (code: string, modules = {}) => ({ 'index.js': { type: 'chunk', code, modules } });
  expect(() => auditSpriteBundle(probe('const probe = "P202_SYNTHETIC_ONLY"'), manifest)).toThrow('이미지 데이터');
  expect(() => auditSpriteBundle(probe('', { 'C:/repo/tests/fixtures/sprite-field.tsx': {} }), manifest)).toThrow('테스트 모듈');
  expect(() => auditSpriteBundle(probe('', { 'C:/repo/docs/private.json': {} }), manifest)).toThrow('비공개 입력');
  expect(() => auditSpriteBundle(probe('const probe = "sprites/pokemon/991.png"'), manifest)).toThrow('승인 목록 밖');
});
