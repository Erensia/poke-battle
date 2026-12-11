import { readFile, writeFile } from 'node:fs/promises';
import { Dex, TeamValidator, toID } from '@pkmn/sim';
import { championsFormats } from '../src/engine/formats.ts';
import { registerChampions } from '../src/engine/register-champions.ts';

const announcement = 'https://news.pokemon-home.com/ko/page/878.html';
const lists = 'https://web-view.app.pokemonchampions.jp/battle/pages/events/rs179440087330payxlf/';
const pokeApi = 'https://raw.githubusercontent.com/PokeAPI/pokeapi/5787c890a4d0650e4c624bf1d17e5e7286b4500c/data/v2/csv/';

// HOME's form numbers identify the variants even when the displayed names omit the variant.
const formIds = {
  '0026-001': 'raichualola', '0038-001': 'ninetalesalola', '0053-001': 'persianalola',
  '0059-001': 'arcaninehisui', '0080-002': 'slowbrogalar', '0128-001': 'taurospaldeacombat',
  '0128-002': 'taurospaldeablaze', '0128-003': 'taurospaldeaaqua', '0157-001': 'typhlosionhisui',
  '0199-001': 'slowkinggalar', '0479-000': 'rotom', '0479-001': 'rotomheat', '0479-002': 'rotomwash',
  '0479-003': 'rotomfrost', '0479-004': 'rotomfan', '0479-005': 'rotommow', '0503-001': 'samurotthisui',
  '0571-001': 'zoroarkhisui', '0618-001': 'stunfiskgalar', '0658-001': 'greninjabond',
  '0666-018': 'vivillonfancy', '0670-005': 'floetteeternal', '0678-000': 'meowstic', '0678-001': 'meowsticf',
  '0706-001': 'goodrahisui', '0711-000': 'gourgeist', '0711-001': 'gourgeistsmall', '0711-002': 'gourgeistlarge',
  '0711-003': 'gourgeistsuper', '0713-001': 'avalugghisui', '0724-001': 'decidueyehisui',
  '0745-000': 'lycanroc', '0745-001': 'lycanrocmidnight', '0745-002': 'lycanrocdusk',
  '0849-000': 'toxtricity', '0849-001': 'toxtricitylowkey', '0876-000': 'indeedee', '0876-001': 'indeedeef',
  '0902-000': 'basculegion', '0902-001': 'basculegionf', '0925-001': 'mausholdfour',
  '0931-002': 'squawkabillyyellow', '0978-000': 'tatsugiri', '0978-001': 'tatsugiridroopy',
  '0978-002': 'tatsugiristretchy',
};

// HOME omits the plumage on both rows. Use the official Pokédex form names to distinguish them.
const formLabels = {
  '0931-000': { ko: '시비꼬 (그린 페더)', en: 'Squawkabilly (Green Plumage)', ja: 'イキリンコ (グリーンフェザー)' },
  '0931-002': { ko: '시비꼬 (옐로 페더)', en: 'Squawkabilly (Yellow Plumage)', ja: 'イキリンコ (イエローフェザー)' },
};

async function read(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.text();
}

function rosterNames(page) {
  const rows = JSON.parse(page.match(/const pokemons = (\[[^\r\n]*\]);/)?.[1] ?? 'null');
  if (!Array.isArray(rows) || rows.length !== 288 || new Set(rows.map(([id]) => id)).size !== rows.length) {
    throw new Error('The M-D roster no longer matches the December 2 snapshot');
  }
  return new Map(rows.map(([id, , name]) => [id, name]));
}

function readTranslations(csv) {
  const rows = new Map();
  for (const line of csv.split(/\r?\n/).slice(1)) {
    const match = /^(\d+),(\d+),(.*)$/.exec(line);
    if (!match) continue;
    const [, id, language, rawName] = match;
    const names = rows.get(id) ?? {};
    names[language] = rawName.startsWith('"') ? rawName.slice(1, -1).replaceAll('""', '"') : rawName;
    rows.set(id, names);
  }
  return new Map([...rows.values()].filter(row => row[9] && row[3]).map(row => [toID(row[9]), { ko: row[3], ja: row[11] ?? row[1] ?? '' }]));
}

registerChampions();
const dex = Dex.mod('champions');
const [en, ko, ja, itemsEn, itemsKo, moveNames, abilityNames] = await Promise.all([
  ...['en', 'ko', 'ja'].map(locale => read(`${lists}${locale}/pokemon.html`).then(rosterNames)),
  ...['en', 'ko'].map(locale => read(`${lists}${locale}/item.html`).then(page => [...page.matchAll(/>・([^<]+)</g)].map(([, name]) => name))),
  read(`${pokeApi}move_names.csv`).then(readTranslations),
  read(`${pokeApi}ability_names.csv`).then(readTranslations),
]);
const itemIds = itemsEn.map(toID);
if (itemIds.length !== 178 || itemsKo.length !== itemIds.length || new Set(itemIds).size !== itemIds.length ||
    itemIds.some(id => !dex.items.get(id).exists || dex.items.get(id).isNonstandard)) {
  throw new Error('The official held items no longer match the M-D engine');
}

const forms = [...en].map(([officialId, name]) => {
  const form = dex.species.get(formIds[officialId] ?? toID(name));
  if (!form.exists || form.isNonstandard || form.battleOnly || form.num !== Number(officialId.split('-')[0]) ||
      !ko.has(officialId) || !ja.has(officialId)) throw new Error(`Missing registration form ${officialId} ${name}`);
  const names = formLabels[officialId] ?? { ko: ko.get(officialId), en: name, ja: ja.get(officialId) };
  return { id: form.id, engineName: form.name, officialId, names };
});
if (new Set(forms.map(({ id }) => id)).size !== forms.length) throw new Error('Duplicate engine form in the M-D roster');

const namesFile = new URL('../src/engine/dex-localizations.json', import.meta.url);
const translations = JSON.parse(await readFile(namesFile, 'utf8'));
const itemsFile = new URL('../src/engine/item-localizations-ko.json', import.meta.url);
const itemTranslations = JSON.parse(await readFile(itemsFile, 'utf8'));
for (const [index, id] of itemIds.entries()) {
  const name = dex.items.get(id).name;
  const localized = itemsKo[index];
  if (itemTranslations[name] && itemTranslations[name] !== localized) throw new Error(`Held item locale order mismatch for ${name}`);
  itemTranslations[name] = localized;
}
const validators = championsFormats.map(id => TeamValidator.get(id));
const megaNames = {};
for (const { id, engineName, names } of forms) {
  const form = dex.species.get(id);
  const moves = [...dex.species.getMovePool(id)].map(move => dex.moves.get(move)).filter(move => move.exists && !move.isNonstandard);
  const abilities = Object.values(form.abilities).map(ability => dex.abilities.get(ability));
  for (const [entries, source] of [[moves, moveNames], [abilities, abilityNames]]) {
    for (const entry of entries) {
      const localized = source.get(entry.id);
      if (localized) translations[entry.name] ??= localized;
    }
  }
  const stats = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
  if (!moves.some(move => validators.every(validator => !validator.validateSet({
    name: engineName, species: engineName, ability: abilities[0].name, moves: [move.name],
    item: form.requiredItem ?? '', nature: 'Hardy', level: 50, evs: { ...stats },
  }, {})))) throw new Error(`No legal representative build for ${engineName}`);

  for (const itemId of itemIds) {
    const mega = dex.items.get(itemId).megaStone?.[engineName];
    if (!mega || !dex.species.get(mega).exists || dex.species.get(mega).isNonstandard) continue;
    const variant = /-Mega-([XYZ])$/.exec(mega)?.[1] ?? '';
    const name = names.ko.replace(/^(.*?)( \(.*\))?$/, (_, base, detail = '') => `메가${base}${variant}${detail}`);
    megaNames[mega] ??= name;
  }
}

const rosterFile = new URL('../src/engine/md-roster.json', import.meta.url);
await Promise.all([
  writeFile(rosterFile, `{
  "source": ${JSON.stringify(announcement)},
  "forms": [
    ${forms.map(form => JSON.stringify(form)).join(',\n    ')}
  ],
  "itemIds": ${JSON.stringify(itemIds.sort())},
  "megaNames": ${JSON.stringify(megaNames, null, 2).replaceAll('\n', '\n  ')}
}\n`),
  writeFile(namesFile, `{
  ${Object.entries(translations).sort(([left], [right]) => left.localeCompare(right, 'en'))
    .map(([key, { ko, ja }]) => `${JSON.stringify(key)}: { "ko": ${JSON.stringify(ko)}, "ja": ${JSON.stringify(ja)} }`).join(',\n  ')}
}\n`),
  writeFile(itemsFile, `{
    ${Object.entries(itemTranslations).sort(([left], [right]) => left.localeCompare(right, 'en'))
    .map(([key, value]) => `${JSON.stringify(key)}:  ${JSON.stringify(value)}`).join(',\n    ')}
}\n`),
]);
console.log(`Verified ${forms.length} roster forms and ${itemIds.length} held items.`);
