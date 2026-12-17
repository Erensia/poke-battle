export const stats = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;
export const statLabels = { hp: 'HP', atk: '공격', def: '방어', spa: '특수공격', spd: '특수방어', spe: '스피드' };
export const statPointCap = 32;
export const totalStatPointCap = 66;
export const partySize = 6;
export const dataVersion = 'champions-md-pkmn-0.11.2';

export type StatPoints = Record<typeof stats[number], number>;
export type Option = { id: string; name: string };
export type LocalizedNames = { ko: string; en: string; ja: string };
export type Form = Option & { names: LocalizedNames; number: number; speciesId: string; abilities: Option[]; moves: Option[]; items: Option[] };
export type Catalog = { forms: Form[]; natures: Option[] };

export type Build = {
  formId: string;
  abilityId: string;
  natureId: string;
  itemId: string | null;
  statPoints: StatPoints;
  moveIds: string[];
};

export type BuildLabels = { form: string; ability: string; nature: string; item: string; moves: string[] };

export type RecordInfo = {
  id: string;
  name: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  schemaVersion: 1;
  dataVersion: string;
};

export type Sample = RecordInfo & { build: Build; labels: BuildLabels };
export type PartySlot = {
  id: string;
  sourceSampleId: string;
  sourceRevision: number;
  sourceDataVersion: string;
  name: string;
  build: Build;
  labels: BuildLabels;
};
export type Party = RecordInfo & { slots: PartySlot[] };

export function newRecord(): RecordInfo {
  return { id: crypto.randomUUID(), name: '', revision: 0, createdAt: '', updatedAt: '', schemaVersion: 1, dataVersion };
}

export function newBuild(): Build {
  return {
    formId: '', abilityId: '', natureId: 'hardy', itemId: null, moveIds: [],
    statPoints: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
  };
}

export const normalizeRecordName = (name: string) => name.trim();

export function normalizeBuildForSave(build: Build): Build {
  return { ...build, moveIds: build.moveIds.filter(Boolean) };
}

export function validateName(name: string) {
  const length = [...normalizeRecordName(name)].length;
  return length >= 1 && length <= 40 ? '' : '이름을 1~40자로 입력해 주세요.';
}

export function pointsTotal(points: StatPoints) {
  return stats.reduce((total, stat) => total + points[stat], 0);
}

export function getBuildIssues(build: Build, catalog: Catalog) {
  const issues: string[] = [];
  const form = catalog.forms.find(entry => entry.id === build.formId);
  if (!form) issues.push(build.formId ? 'M-D 참가 목록에 없는 폼입니다.' : '폼을 선택해 주세요.');
  if (form && !form.abilities.some(ability => ability.id === build.abilityId)) issues.push('선택한 폼의 특성을 지정해 주세요.');
  if (!catalog.natures.some(nature => nature.id === build.natureId)) issues.push('성격을 선택해 주세요.');
  if (form && build.itemId && !form.items.some(item => item.id === build.itemId)) issues.push('선택한 폼이 사용할 수 있는 지닌물건을 지정해 주세요.');
  if (build.moveIds.length < 1 || build.moveIds.length > 4) issues.push('기술을 1~4개 선택해 주세요.');
  if (new Set(build.moveIds).size !== build.moveIds.length) issues.push('같은 기술을 두 번 선택할 수 없습니다.');
  if (form && build.moveIds.some(id => !form.moves.some(move => move.id === id))) issues.push('선택한 폼이 배울 수 없는 기술이 있습니다.');
  if (stats.some(stat => !Number.isInteger(build.statPoints[stat]) || build.statPoints[stat] < 0 || build.statPoints[stat] > statPointCap)) {
    issues.push(`능력치 포인트는 항목마다 0~${statPointCap} 사이 정수여야 합니다.`);
  }
  if (pointsTotal(build.statPoints) > totalStatPointCap) issues.push(`능력치 포인트 합계는 ${totalStatPointCap} 이하여야 합니다.`);
  return issues;
}

export function copySample(sample: Sample, id: string = crypto.randomUUID()): PartySlot {
  return {
    id,
    name: sample.name,
    sourceSampleId: sample.id,
    sourceRevision: sample.revision,
    sourceDataVersion: sample.dataVersion,
    build: structuredClone(sample.build),
    labels: structuredClone(sample.labels),
  };
}

export function partyIssues(slots: PartySlot[], catalog: Catalog) {
  const issues: string[] = [];
  if (slots.length !== partySize) issues.push(`배틀에는 포켓몬 ${partySize}마리가 필요합니다.`);
  const species = new Set<string>();
  const items = new Set<string>();

  slots.forEach(({ build, labels }, index) => {
    const form = catalog.forms.find(entry => entry.id === build.formId);
    const slot = `${index + 1}번 슬롯`;
    if (!form) issues.push(`${slot}의 폼은 M-D에 참가할 수 없습니다.`);
    if (form && species.has(form.speciesId)) issues.push(`${slot}의 ${labels.form}과 같은 종이 이미 편성되어 있습니다.`);
    if (form) species.add(form.speciesId);
    if (build.itemId) {
      if (items.has(build.itemId)) issues.push(`${slot} 지닌물건 중복 · ${labels.item}`);
      items.add(build.itemId);
    }
  });
  return issues;
}
