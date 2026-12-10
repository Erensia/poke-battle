import type { Battle } from '@pkmn/sim';

export type FieldEffect = {
  id: string;
  scope: 'field' | 'player' | 'opponent';
  name: string;
  turns?: number;
  layers?: number;
};

const weatherNames: Record<string, string> = {
  sunnyday: '쾌청', raindance: '비', sandstorm: '모래바람', snowscape: '눈', hail: '싸라기눈',
  desolateland: '강한 햇살', primordialsea: '강한 비', deltastream: '난기류',
};
const terrainNames: Record<string, string> = {
  electricterrain: '일렉트릭필드', grassyterrain: '그래스필드', mistyterrain: '미스트필드', psychicterrain: '사이코필드',
};
const fieldNames = {
  trickroom: '트릭룸', magicroom: '매직룸', wonderroom: '원더룸', gravity: '중력',
};
const sideNames = {
  reflect: '리플렉터', lightscreen: '빛의장막', auroraveil: '오로라베일',
  tailwind: '순풍', safeguard: '신비의부적', mist: '흰안개',
  stealthrock: '스텔스록', spikes: '압정뿌리기', toxicspikes: '독압정', stickyweb: '끈적끈적네트',
};
const extendableScreens = new Set(['reflect', 'lightscreen', 'auroraveil']);
const layeredHazards = new Set(['spikes', 'toxicspikes']);

type EffectState = Battle['field']['weatherState'];

export function readFieldEffects({ field, p1, p2 }: Pick<Battle, 'field' | 'p1' | 'p2'>): FieldEffect[] {
  const effects: FieldEffect[] = [];

  function add(scope: FieldEffect['scope'], id: string, name: string | undefined, state: EffectState | undefined, knownDuration: boolean) {
    if (!name || !state) return;
    const effect: FieldEffect = { scope, id, name };
    if (knownDuration && typeof state.duration === 'number' && state.duration > 0) effect.turns = state.duration;
    if (layeredHazards.has(id) && typeof state.layers === 'number' && state.layers > 0) effect.layers = state.layers;
    effects.push(effect);
  }

  // Exact durations for item-extended effects could reveal an opponent's held item.
  const fromPlayer = (state?: EffectState) => state?.source?.side === p1;
  add('field', field.weather, weatherNames[field.weather], field.weatherState, fromPlayer(field.weatherState));
  add('field', field.terrain, terrainNames[field.terrain], field.terrainState, fromPlayer(field.terrainState));
  for (const [id, name] of Object.entries(fieldNames)) add('field', id, name, field.pseudoWeather[id], true);
  for (const [scope, side] of [['player', p1], ['opponent', p2]] as const) {
    for (const [id, name] of Object.entries(sideNames)) {
      const state = side.sideConditions[id];
      add(scope, id, name, state, !extendableScreens.has(id) || fromPlayer(state));
    }
  }
  return effects;
}
