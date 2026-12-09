import { Dex, TeamValidator, toID, type PokemonSet } from '@pkmn/sim';
import { getBuildIssues, partyIssues, type Build, type BuildLabels, type Catalog, type Option, type Party } from '../builds.ts';
import { fixtureTeams } from './fixtures.ts';
import { battleFormats, championsSingles, type BattleFormat } from './formats.ts';
import { displayName } from './names.ts';

let catalog: Catalog | undefined;

function option(entry: { id: string; name: string }): Option {
  return { id: entry.id, name: displayName(entry.name) };
}

function byName(left: Option, right: Option) {
  return left.name.localeCompare(right.name, 'ko');
}

export function getCatalog(): Catalog {
  if (catalog) return catalog;
  const dex = Dex.mod('champions');
  const { player, opponent } = fixtureTeams();
  const items = dex.items.all().filter(item => item.exists && !item.isNonstandard);
  const forms = [...player, ...opponent].map(set => dex.species.get(set.species)).map(form => ({
    ...option(form),
    speciesId: toID(form.baseSpecies),
    abilities: Object.values(form.abilities).map(name => option(dex.abilities.get(name))),
    items: items.filter(item => !item.megaStone || Object.hasOwn(item.megaStone, form.name)).map(option).sort(byName),
    moves: [...dex.species.getMovePool(form.id)].map(id => dex.moves.get(id))
      .filter(move => move.exists && !move.isNonstandard).map(option).sort(byName),
  }));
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
  return problems.map(problem => problem.includes('exactly 0 Stat Points')
    ? '이 성격으로 저장하려면 능력치 포인트를 배분해 주세요. 0포인트 구성은 노력 등 다른 중립 성격을 고를 수 있습니다.'
    : problem);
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
  const problems = TeamValidator.get(battleFormats[format].id).validateTeam(structuredClone(team));
  if (problems?.length) throw new Error(`참가할 수 없는 편성입니다.\n${explain(problems).join('\n')}`);
}
