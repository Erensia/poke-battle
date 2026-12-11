import dexLocalizations from './dex-localizations.json' with { type: 'json' };
import itemLocalizations from './item-localizations-ko.json' with { type: 'json' };
import roster from './md-roster.json' with { type: 'json' };
import type { LocalizedNames } from '../builds.ts';

const localized: Readonly<Record<string, { ko: string; ja: string }>> = dexLocalizations;
const items: Readonly<Record<string, string>> = itemLocalizations;
const rosterNames = new Map(roster.forms.map(form => [form.engineName, form.names]));
const megaNames: Readonly<Record<string, string>> = roster.megaNames;

const names: Record<string, string> = {
  'Charizard-Mega-X': '메가리자몽X', 'Charizard-Mega-Y': '메가리자몽Y',
  'Raichu-Mega-X': '메가라이츄X', 'Raichu-Mega-Y': '메가라이츄Y', 'Dragonite-Mega': '메가망나뇽',
  'Scizor-Mega': '메가핫삼', 'Gengar-Mega': '메가팬텀', 'Venusaur-Mega': '메가이상해꽃',
  'Blastoise-Mega': '메가거북왕', 'Gyarados-Mega': '메가갸라도스', 'Lucario-Mega': '메가루카리오',
  'Lucario-Mega-Z': '메가루카리오Z', Struggle: '발버둥',
  Blaze: '맹화', 'Solar Power': '선파워', Static: '정전기', 'Lightning Rod': '피뢰침',
  'Inner Focus': '정신력', Multiscale: '멀티스케일', Swarm: '벌레의알림', Technician: '테크니션',
  'Light Metal': '라이트메탈', 'Cursed Body': '저주받은바디', Overgrow: '심록', Chlorophyll: '엽록소',
  Torrent: '급류', 'Rain Dish': '젖은접시', Intimidate: '위협', Moxie: '자기과신',
  Guts: '근성', 'No Guard': '노가드', Steadfast: '불굴의마음', Immunity: '면역',
  'Thick Fat': '두꺼운지방', Gluttony: '먹보', Justified: '정의의마음',
  Hardy: '노력', Lonely: '외로움', Brave: '용감', Adamant: '고집', Naughty: '개구쟁이',
  Bold: '대담', Docile: '온순', Relaxed: '무사태평', Impish: '장난꾸러기', Lax: '촐랑',
  Timid: '겁쟁이', Hasty: '성급', Serious: '성실', Jolly: '명랑', Naive: '천진난만',
  Modest: '조심', Mild: '의젓', Quiet: '냉정', Bashful: '수줍음', Rash: '덜렁',
  Calm: '차분', Gentle: '얌전', Sassy: '건방', Careful: '신중', Quirky: '변덕',
};

export function displayName(name: string) {
  const form = rosterNames.get(name);
  if (form) return form.ko;
  if (Object.hasOwn(localized, name)) return localized[name].ko;
  if (Object.hasOwn(items, name)) return items[name];
  if (Object.hasOwn(names, name)) return names[name];
  return Object.hasOwn(megaNames, name) ? megaNames[name] : name;
}

export function displayNames(name: string): LocalizedNames {
  return rosterNames.get(name) ?? { ko: displayName(name), en: name, ja: Object.hasOwn(localized, name) ? localized[name].ja : '' };
}
