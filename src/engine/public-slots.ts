import { extractChannelMessages, toID, type Battle } from '@pkmn/sim';
import { displayName } from './names.ts';
import type { BattleForm } from './battle-display.ts';

type Side = 'p1' | 'p2';
type Activity = 'enabled' | 'disabled' | 'unknown';
type Knowledge = 'known' | 'unrevealed' | 'invalidated';
type AbilityEvidence = { abilityId: string | null; abilityKnowledge: Knowledge; weatherEvidenceLost: boolean };
export type PublicHp = { percent: number; color?: string };
export type PublicEntry = AbilityEvidence & {
  entryId: number;
  actor: string;
  occupancy: 'active' | 'fainted';
  publicFormId: string | null;
  entryFormId: string | null;
  level: number;
  hp: PublicHp | null;
  status: string | null;
  abilityActivity: Activity;
  transformed: boolean;
  boosts: Record<string, number>;
  effects: Set<string>;
  turnEffects: Set<string>;
  moves: Set<string>;
  preTransformMoves?: Set<string>;
  item: string | null;
};

export type PublicSlots = {
  slots: Record<Side, (PublicEntry | null)[]>;
  sideEffects: Record<Side, Set<string>>;
};
export type PublicOpponent = Omit<BattleForm, 'formId'> & {
  formId: string | null;
  occupancy: PublicEntry['occupancy'];
  hpPercent: number | null;
  status: string | null;
};

const sideOf = (actor = '') => /^p1(?:[:a-z]|$)/.test(actor) ? 'p1' : /^p2(?:[:a-z]|$)/.test(actor) ? 'p2' : null;
const normalizedEffect = (value = '') => toID(value.replace(/^(?:move|ability|item):\s*/i, ''));
const from = (value = '') => value.replace(/^\[of\]\s*/, '');
const boostStats = ['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'];
const boostList = (value?: string) => value && !value.startsWith('[') ? value.split(/,\s*/) : boostStats;
const transientEffects = new Set(['protect', 'detect', 'endure', 'quickguard', 'wideguard', 'craftyshield', 'matblock', 'kingsshield', 'spikyshield', 'banefulbunker', 'obstruct', 'silktrap', 'burningbulwark', 'followme', 'ragepowder', 'helpinghand']);
const unneededEvents = new Set(['illusion', 'typechangebase']);
const volatileId = (value: string) => normalizedEffect(value).replace(/^(perish|stockpile)[0-9]+$/, '$1');

export function publicLines(battle: Battle) {
  return extractChannelMessages(battle.log.join('\n'), [0])[0];
}

function formId(dex: Battle['dex'], details = '') {
  const species = dex.species.get(details.split(',')[0]);
  return species.exists ? species.id : null;
}

export function publicOpponent(dex: Battle['dex'], entry: PublicEntry): PublicOpponent {
  const species = entry.publicFormId ? dex.species.get(entry.publicFormId) : null;
  return {
    formId: entry.publicFormId,
    name: displayName(species?.name ?? (entry.actor || '상대 포켓몬')),
    types: species ? [...species.types] : [],
    mega: Boolean(species?.isMega),
    hpPercent: entry.hp?.percent ?? null,
    status: entry.status,
    occupancy: entry.occupancy,
  };
}

function applyHealth(entry: PublicEntry, condition?: string) {
  if (!condition) return;
  if (condition === '0 fnt') {
    entry.hp = { percent: 0 };
    entry.occupancy = 'fainted';
    return;
  }
  const match = /^(\d{1,3})\/100([ryg])?(?: (\w+))?$/.exec(condition);
  entry.hp = match && Number(match[1]) <= 100 ? { percent: Number(match[1]), color: match[2] } : null;
  entry.status = match ? match[3] ?? '' : null;
}

function evidence(entry: AbilityEvidence): AbilityEvidence {
  return { abilityId: entry.abilityId, abilityKnowledge: entry.abilityKnowledge, weatherEvidenceLost: entry.weatherEvidenceLost };
}

function reveal(entry: PublicEntry, ability: string) {
  entry.abilityId = toID(ability);
  entry.abilityKnowledge = 'known';
  entry.weatherEvidenceLost = false;
}

function invalidate(entry: PublicEntry, lost = entry.abilityId === 'cloudnine' || entry.weatherEvidenceLost) {
  entry.abilityId = null;
  entry.abilityKnowledge = 'invalidated';
  entry.weatherEvidenceLost = lost;
}

export function readPublicSlots(dex: Battle['dex'], lines: readonly string[], positions: number): PublicSlots {
  const slots: PublicSlots['slots'] = { p1: Array.from({ length: positions }, () => null), p2: Array.from({ length: positions }, () => null) };
  const sideEffects: PublicSlots['sideEffects'] = { p1: new Set(), p2: new Set() };
  const teamForms: Record<Side, string[]> = { p1: [], p2: [] };
  const history: Record<Side, Map<string, Pick<PublicEntry, 'moves' | 'item'>>> = { p1: new Map(), p2: new Map() };
  const sideEntries = (side: Side) => slots[side].filter((entry): entry is PublicEntry => entry !== null);
  const entries = () => [...sideEntries('p1'), ...sideEntries('p2')];
  let sequence = 0;

  function locate(actor = '') {
    const match = /^(p[12])([a-z])?: (.*)$/.exec(from(actor));
    if (!match) return;
    const side = match[1] as Side;
    if (match[2]) {
      const position = match[2].charCodeAt(0) - 97;
      if (position < positions) return { side, position, name: match[3] };
    } else {
      const matches = slots[side].flatMap((entry, position) => entry?.actor === match[3] ? [position] : []);
      if (matches.length === 1) return { side, position: matches[0], name: match[3] };
    }
  }

  function lookup(actor?: string) {
    const loc = locate(actor);
    return loc ? slots[loc.side][loc.position] : null;
  }

  function publicIdentity(side: Side, form: string | null, actor: string) {
    if (!form) return;
    const roster = teamForms[side];
    if (roster.some(id => Object.values(dex.species.get(id).abilities).some(ability => toID(ability) === 'illusion'))) return;
    const base = dex.species.get(form).baseSpecies;
    if (roster.filter(id => dex.species.get(id).baseSpecies === base).length === 1) return `${base}:${actor}`;
  }

  function swapAbilities(actor: string, target: string | undefined, first?: string, second?: string) {
    const left = lookup(actor);
    const right = lookup(target);
    if (left && right && left !== right) {
      if (first && second) {
        reveal(left, first);
        reveal(right, second);
      } else {
        const previous = evidence(left);
        Object.assign(left, evidence(right));
        Object.assign(right, previous);
      }
      return;
    }
    const possible = [actor, target].flatMap(raw => {
      const entry = lookup(raw);
      const side = sideOf(from(raw));
      return entry ? [entry] : side ? sideEntries(side) : [];
    });
    for (const slot of new Set(possible)) {
      if (slot.occupancy === 'active') invalidate(slot, true);
    }
  }

  for (const line of lines) {
    const [, event, actor = '', detail = '', ...rest] = line.split('|');
    const side = sideOf(actor);
    const location = locate(actor);
    const entry = location && slots[location.side][location.position];

    if (event === 'switch' || event === 'drag') {
      if (!location) continue;
      const id = formId(dex, detail);
      const previousIdentity = entry && publicIdentity(location.side, entry.entryFormId, entry.actor);
      if (entry && previousIdentity) history[location.side].set(previousIdentity, { moves: entry.preTransformMoves ?? entry.moves, item: entry.item });
      const identity = publicIdentity(location.side, id, location.name);
      const observed = identity ? history[location.side].get(identity) : undefined;
      const current: PublicEntry = {
        entryId: ++sequence, actor: location.name, occupancy: 'active', publicFormId: id, entryFormId: id,
        level: Number(/(?:^|, )L(\d+)(?:,|$)/.exec(detail)?.[1] ?? 50), hp: null, status: null,
        abilityId: null, abilityKnowledge: 'unrevealed', weatherEvidenceLost: false, abilityActivity: 'enabled',
        transformed: false, boosts: {}, effects: new Set(), turnEffects: new Set(), moves: new Set(observed?.moves), item: observed?.item ?? null,
      };
      applyHealth(current, rest[0]);
      if (rest.some(value => /baton pass|shed tail/i.test(value))) current.effects.add('unresolvedpass');
      slots[location.side][location.position] = current;
      continue;
    }
    switch (event) {
      case 'poke': {
        const id = formId(dex, detail);
        if (side && id) teamForms[side].push(id);
        continue;
      }
      case 'clearpoke':
        teamForms.p1 = [];
        teamForms.p2 = [];
        continue;
      case 'turn':
        for (const slot of entries()) slot.turnEffects.clear();
        continue;
      case '-clearallboost':
        for (const slot of entries()) slot.boosts = {};
        continue;
      case '-sidestart':
        if (side) sideEffects[side].add(normalizedEffect(detail));
        continue;
      case '-sideend':
        if (side) sideEffects[side].delete(normalizedEffect(detail));
        continue;
      case '-swapsideconditions':
        [sideEffects.p1, sideEffects.p2] = [sideEffects.p2, sideEffects.p1];
        continue;
      case '-cureteam':
        if (side) for (const slot of sideEntries(side)) slot.status = '';
        continue;
      case '-endability':
        if (!entry && side) {
          for (const slot of sideEntries(side)) if (slot.occupancy === 'active') slot.abilityActivity = 'unknown';
        } else if (entry) {
          entry.abilityActivity = 'disabled';
          entry.effects.add('gastroacid');
        }
        continue;
      case '-activate': {
        const effect = normalizedEffect(detail);
        if (effect === 'skillswap') swapAbilities(actor, rest.find(value => value.startsWith('[of]')), rest[0], rest[1]);
        if (effect === 'mummy' || effect === 'lingeringaroma') {
          const affected = lookup(rest[0]);
          if (affected) reveal(affected, effect);
        }
        if (effect === 'commander') entry?.effects.add('commanding');
        continue;
      }
    }
    if (!entry || !location) continue;

    switch (event) {
      case 'swap': {
        const destination = Number(detail);
        const active = slots[location.side];
        if (detail && Number.isInteger(destination) && destination >= 0 && destination < active.length) {
          [active[location.position], active[destination]] = [active[destination], entry];
        } else {
          for (const slot of sideEntries(location.side)) invalidate(slot, true);
        }
        break;
      }
      case 'faint':
        entry.occupancy = 'fainted';
        entry.hp = { percent: 0 };
        break;
      case '-damage': case '-heal':
        applyHealth(entry, detail);
        break;
      case '-sethp': {
        applyHealth(entry, detail);
        const other = lookup(rest[0]);
        if (other) applyHealth(other, rest[1]);
        break;
      }
      case '-status': entry.status = toID(detail); break;
      case '-curestatus': entry.status = ''; break;
      case 'replace':
        entry.actor = location.name;
        entry.entryFormId = entry.publicFormId = formId(dex, detail);
        entry.effects.delete('illusion');
        applyHealth(entry, rest[0]);
        break;
      case 'detailschange': case '-formechange': {
        const next = formId(dex, detail);
        if (next !== entry.publicFormId && entry.abilityId) {
          const previous = dex.species.get(entry.publicFormId ?? '');
          const changed = dex.species.get(next ?? '');
          if (previous.baseSpecies !== changed.baseSpecies || Object.values(previous.abilities).join() !== Object.values(changed.abilities).join()) {
            invalidate(entry);
          }
        }
        entry.publicFormId = next;
        break;
      }
      case '-mega': {
        const stone = dex.items.get(rest[0] ?? '');
        const mega = stone.megaStone?.[dex.species.get(detail).name];
        if (mega) entry.publicFormId = formId(dex, mega);
        if (stone.megaStone) entry.item = stone.id;
        const abilities = Object.values(dex.species.get(entry.publicFormId ?? '').abilities);
        if (abilities.length === 1) reveal(entry, abilities[0]);
        break;
      }
      case '-transform': {
        const donor = lookup(detail);
        entry.preTransformMoves = entry.moves;
        entry.moves = new Set(donor?.moves);
        entry.transformed = true;
        entry.publicFormId = donor?.publicFormId ?? null;
        entry.boosts = { ...donor?.boosts };
        if (donor?.abilityId) reveal(entry, donor.abilityId);
        else invalidate(entry, true);
        break;
      }
      case '-ability': if (detail) reveal(entry, detail); break;
      case '-item': entry.item = toID(detail); break;
      case '-enditem': entry.item = ''; break;
      case 'move':
        if (!rest.some(value => value.startsWith('[from]'))) entry.moves.add(toID(detail));
        break;
      case '-boost': case '-unboost': case '-setboost': {
        if (!boostStats.includes(detail)) break;
        const previous = entry.boosts[detail] ?? 0;
        const delta = Number(rest[0]);
        if (Number.isFinite(delta)) entry.boosts[detail] = Math.max(-6, Math.min(6, event === '-setboost' ? delta : previous + (event === '-boost' ? delta : -delta)));
        break;
      }
      case '-clearboost': entry.boosts = {}; break;
      case '-invertboost':
        for (const key of Object.keys(entry.boosts)) entry.boosts[key] *= -1;
        break;
      case '-clearpositiveboost': case '-clearnegativeboost':
        for (const key of Object.keys(entry.boosts)) {
          if (Math.sign(entry.boosts[key]) === (event === '-clearpositiveboost' ? 1 : -1)) delete entry.boosts[key];
        }
        break;
      case '-copyboost': case '-swapboost': {
        const other = lookup(detail);
        if (!other) {
          entry.effects.add('unresolvedboost');
          break;
        }
        for (const key of boostList(rest[0])) {
          const value = entry.boosts[key] ?? 0;
          entry.boosts[key] = other.boosts[key] ?? 0;
          if (event === '-swapboost') other.boosts[key] = value;
        }
        break;
      }
      case '-singleturn': case '-singlemove':
        if (transientEffects.has(normalizedEffect(detail))) entry.turnEffects.add(normalizedEffect(detail));
        break;
      case '-start': {
        const effect = volatileId(detail);
        if (effect && !unneededEvents.has(effect)) entry.effects.add(effect);
        if (effect === 'gastroacid') entry.abilityActivity = 'disabled';
        break;
      }
      case '-end': {
        const effect = volatileId(detail);
        entry.effects.delete(effect);
        entry.turnEffects.delete(effect);
        if (effect === 'gastroacid') entry.abilityActivity = 'enabled';
        if (effect === 'commanded') entry.effects.delete('commanding');
        break;
      }
    }
  }
  return { slots, sideEffects };
}
