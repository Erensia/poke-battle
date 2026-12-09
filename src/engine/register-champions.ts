import { Dex, toID, type ModData } from '@pkmn/sim';
import * as champions from '@pkmn/mods/champions';
import { championsFormats } from './formats.ts';

export function registerChampions() {
  if (championsFormats.every(id => Dex.formats.get(id).exists)) return;

  const { Formats, ...data } = champions as ModData;
  const formats = Formats?.filter(format => 'name' in format && championsFormats.some(id => id === toID(format.name)));
  if (formats?.length !== championsFormats.length) {
    throw new Error('챔피언스 M-D 규칙을 불러올 수 없습니다.');
  }

  Dex.mod('champions', data);
  Dex.formats.extend(formats);
}
