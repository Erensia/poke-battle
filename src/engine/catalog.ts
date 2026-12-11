import { Dex, TeamValidator, toID, type PokemonSet } from '@pkmn/sim';
import { getBuildIssues, partyIssues, type Build, type BuildLabels, type Catalog, type Option, type Party } from '../builds.ts';
import { battleFormats, championsSingles, type BattleFormat } from './formats.ts';
import { displayName } from './names.ts';
import roster from './md-roster.json' with { type: 'json' };

let catalog: Catalog | undefined;
const eligibleForms = new Set(roster.forms.map(form => form.id));
const eligibleItems = new Set(roster.itemIds);
const korean = new Intl.Collator('ko');

function option(entry: { id: string; name: string }): Option {
  return { id: entry.id, name: displayName(entry.name) };
}

function byName(left: Option, right: Option) {
  return korean.compare(left.name, right.name);
}

export function getCatalog(): Catalog {
  if (catalog) return catalog;
  const dex = Dex.mod('champions');
  const items = roster.itemIds.map(id => dex.items.get(id)).map(item => ({ ...option(item), megaStone: item.megaStone })).sort(byName);
  const moveOptions = new Map(dex.moves.all().filter(move => move.exists && !move.isNonstandard).map(move => [move.id, option(move)]));
  const forms = roster.forms.map(({ id, names }) => {
    const form = dex.species.get(id);
    return {
      id, name: names.ko, names, number: form.num, speciesId: toID(form.baseSpecies),
      abilities: Object.values(form.abilities)
        .filter(name => id !== 'greninja' || toID(name) !== 'battlebond')
        .map(name => option(dex.abilities.get(name))),
      items: items.filter(item => !item.megaStone || Object.hasOwn(item.megaStone, form.name)).map(({ id, name }) => ({ id, name })),
      moves: [...dex.species.getMovePool(form.id)].map(id => moveOptions.get(id))
        .filter(move => move !== undefined).sort(byName),
    };
  }).sort(byName);
  catalog = { forms, natures: dex.natures.all().map(option).sort(byName) };
  return catalog;
}

function battleSet(build: Build): PokemonSet {
  const dex = Dex.mod('champions');
  const species = dex.species.get(build.formId).name;
  return {
    name: species,
    species,
    ability: dex.abilities.get(build.abilityId).name,
    nature: dex.natures.get(build.natureId).name,
    item: build.itemId ? dex.items.get(build.itemId).name : '',
    moves: build.moveIds.map(id => dex.moves.get(id).name),
    level: 50,
    gender: '',
    evs: { ...build.statPoints },
    ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
  };
}

function explain(problems: string[]) {
  return [...new Set(problems.map(problem => {
    if (problem.includes('exactly 0 Stat Points')) {
      return '이 성격으로 저장하려면 능력치 포인트를 배분해 주세요. 0포인트 구성은 노력 등 다른 중립 성격을 고를 수 있습니다.';
    }
    const learnset = problem.match(/^(.+?) can't learn (.+?)\.$/);
    if (learnset) return `${displayName(learnset[1])}의 습득 목록에 ${displayName(learnset[2])} 기술이 없습니다.`;
    const ability = problem.match(/^(.+?) can't have (.+?)\.$/);
    if (ability) return `${displayName(ability[1])}에게 ${displayName(ability[2])} 특성을 지정할 수 없습니다.`;
    const unknown = problem.match(/^"(.+)" is an invalid (item|ability|nature|move)\.$/);
    if (unknown) {
      const fields = { item: '지닌물건', ability: '특성', nature: '성격', move: '기술' } as const;
      return `현재 규칙에서 사용할 수 없는 ${fields[unknown[2] as keyof typeof fields]}입니다. (${displayName(unknown[1])})`;
    }
    console.warn('Team validation:', problem);
    return '현재 M-D 규칙에서 사용할 수 없는 조합입니다. 폼·특성·기술·지닌물건을 확인해 주세요.';
  }))];
}

export function validateBuild(build: Build): BuildLabels {
  const issues = getBuildIssues(build, getCatalog());
  if (issues.length) throw new Error(issues.join('\n'));
  const set = battleSet(build);
  const problems = TeamValidator.get(championsSingles).validateSet(structuredClone(set), {});
  if (problems?.length) throw new Error(explain(problems).join('\n'));
  return {
    form: displayName(set.species),
    ability: displayName(set.ability),
    nature: displayName(set.nature),
    item: set.item ? displayName(set.item) : '없음',
    moves: set.moves.map(displayName),
  };
}

export function prepareParty(party: Party, format: BattleFormat) {
  const issues = partyIssues(party.slots, getCatalog());
  if (issues.length) throw new Error(issues.join('\n'));
  const team = party.slots.map(({ build }, index) => {
    const buildIssues = getBuildIssues(build, getCatalog());
    if (buildIssues.length) throw new Error(`${index + 1}번 슬롯 · ${buildIssues.join(' ')}`);
    return battleSet(build);
  });
  validateBattleTeam(team, format);
  return team;
}

export function validateBattleTeam(team: PokemonSet[], format: BattleFormat) {
  const dex = Dex.mod('champions');
  const eligibilityIssues = team.flatMap(set => {
    const form = dex.species.get(set.species);
    const issues = [];
    if (!eligibleForms.has(form.id)) issues.push(`${displayName(set.species)}의 폼은 M-D에 참가할 수 없습니다.`);
    if (form.id === 'greninja' && toID(set.ability) === 'battlebond') issues.push('유대변화는 해당 개굴닌자 폼에서만 사용할 수 있습니다.');
    if (set.item && !eligibleItems.has(dex.items.get(set.item).id)) issues.push(`${displayName(set.item)}은 M-D에서 사용할 수 없습니다.`);
    return issues;
  });
  if (eligibilityIssues.length) throw new Error(`참가할 수 없는 편성입니다.\n${eligibilityIssues.join('\n')}`);
  const problems = TeamValidator.get(battleFormats[format].id).validateTeam(structuredClone(team));
  if (problems?.length) throw new Error(`참가할 수 없는 편성입니다.\n${explain(problems).join('\n')}`);
}
