import { Battle, Dex, PRNG, extractChannelMessages, type PokemonSet } from '@pkmn/sim';
import type { Party } from '../builds.ts';
import type { RankRound } from '../rank.ts';
import type { MatchOutcome, StreakRound } from '../streak.ts';
import type { TournamentOpponentId } from '../tournament.ts';
import { AiDecisionError, chooseAiAction } from './ai-policy.ts';
import { megaSlots, type BattleForm, type MegaEvolution, type moveCategories } from './battle-display.ts';
import { prepareParty, validateBattleTeam } from './catalog.ts';
import { analysisOptions, previewDamage, type AnalysisOptionsRequest, type AnalysisRequest } from './damage-preview.ts';
import { readFieldEffects, type FieldEffect } from './field-effects.ts';
import { fixtureTeams, practiceOpponent, rankOpponent, roundSeed, streakOpponent, tournamentOpponent } from './fixtures.ts';
import { battleFormats, type BattleFormat } from './formats.ts';
import { displayName } from './names.ts';
import { publicLines, publicOpponent, readPublicSlots, type PublicOpponent, type PublicSlots } from './public-slots.ts';

const turnLimit = 100;

export type SlotAction = { position: number } & (
  | { type: 'move'; slot: number; target?: number; mega: boolean }
  | { type: 'switch'; slot: number }
  | { type: 'pass' }
);

type ModeMatch = { mode: 'streak' } & StreakRound
  | { mode: 'rank' } & RankRound
  | { mode: 'tournament'; opponentId: TournamentOpponentId } & StreakRound;

export type BattleCommand =
  | { type: 'prepare'; party?: Party | null; format?: BattleFormat; match?: ModeMatch | null }
  | { type: 'start'; revision: number; picks: number[] }
  | { type: 'submit'; revision: number; actions: SlotAction[] }
  | { type: 'forfeit'; revision: number };

type Fighter = BattleForm & { hp: number; maxHp: number; status: string; stats: Pick<Pokemon['storedStats'], 'atk' | 'def' | 'spa' | 'spd' | 'spe'> };
export type MoveChoice = {
  slot: number;
  name: string;
  pp?: number;
  details?: { type: string; category: keyof typeof moveCategories; accuracy: number | true };
  targets: { location: number; label: string }[];
};
export type ActiveSlot = {
  fighter: Fighter | null;
  required: boolean;
  moves: MoveChoice[];
  canSwitch: boolean;
  canMega: boolean;
};

type ViewInfo = { revision: number; format: BattleFormat; opponentName?: string };
export type FieldView = ViewInfo & {
  phase: 'actions' | 'replacement' | 'finished';
  turn: number;
  player: ActiveSlot[];
  opponent: (PublicOpponent | null)[];
  bench: (Fighter & { slot: number })[];
  replacements: number;
  battleId: string;
  result: MatchOutcome | null;
  log: string[];
  megaEvolutions: MegaEvolution[];
  effects: FieldEffect[];
};
export type BattleView = FieldView | (ViewInfo & {
  phase: 'selection';
  roster: { name: string; moves: string[]; label?: string }[];
  partyName: string;
  notice?: string;
});

type Pokemon = Battle['p1']['pokemon'][number];

function recentEvents(lines: readonly string[]) {
  const name = (actor: string) => displayName(actor.slice(actor.indexOf(': ') + 2));
  return lines.flatMap(line => {
    const [, kind, actor, detail, target] = line.split('|');
    switch (kind) {
      case 'move': return [`${name(actor)}의 ${displayName(detail)}${target?.startsWith('p') ? ` → ${name(target)}` : ''}`];
      case 'switch': return [`${name(actor)} 출전`];
      case 'faint': return [`${name(actor)} 기절`];
      case '-mega': return [`${name(actor)} 메가진화`];
      default: return [];
    }
  }).slice(-8);
}

function battleForm({ species }: Pick<Pokemon, 'species'>): BattleForm {
  return { formId: species.id, name: displayName(species.name), types: [...species.types], mega: Boolean(species.isMega) };
}

function fighter(pokemon: Pokemon): Fighter {
  return { ...battleForm(pokemon), hp: pokemon.hp, maxHp: pokemon.maxhp, status: pokemon.status, stats: { ...pokemon.storedStats } };
}

function targetsFor(battle: Battle, source: Pokemon, targetType: string, opponent: PublicSlots['slots']['p2']) {
  if (battle.activePerHalf < 2 || !battle.actions.targetTypeChoices(targetType)) return [];

  const candidates = [
    ...opponent.map((entry, position) => ({
      location: position + 1,
      label: `상대 ${position === 0 ? 'A' : 'B'} · ${entry?.occupancy === 'active' ? publicOpponent(battle.dex, entry).name : '빈 자리'}`,
      available: entry?.occupancy === 'active' && !entry.effects.has('commanding'),
    })),
    ...battle.p1.active.map((target, position) => ({
      location: -(position + 1),
      label: `아군 ${position === 0 ? 'A' : 'B'} · ${target && !target.fainted ? displayName(target.species.name) : '빈 자리'}`,
      available: Boolean(target && !target.fainted && !target.volatiles.commanding),
    })),
  ].filter(target => battle.validTargetLoc(target.location, source, targetType));

  const living = candidates.filter(target => target.available);
  // 기술이 빈 슬롯만 가리킬 수 있으면 엔진이 실패 처리를 할 수 있도록 그 좌표를 남긴다.
  return (living.length ? living : candidates).map(({ location, label }) => ({ location, label }));
}

function encodeActions(view: FieldView, actions: SlotAction[]) {
  const selected = new Map(actions.map(action => [action.position, action]));
  const required = view.player.filter(slot => slot.required).length;
  if (actions.length !== required || selected.size !== required) throw new Error('행동이 필요한 슬롯마다 하나씩 선택해 주세요.');

  const switches = actions.flatMap(action => action.type === 'switch' ? [action.slot] : []);
  if (switches.length !== new Set(switches).size) throw new Error('같은 포켓몬을 두 슬롯에 교체할 수 없습니다.');
  if (actions.filter(action => action.type === 'move' && action.mega).length > 1) throw new Error('한 턴에 메가진화는 한 슬롯만 예약할 수 있습니다.');
  if (view.phase === 'replacement' && switches.length !== view.replacements) {
    throw new Error(`교체할 포켓몬 ${view.replacements}마리를 선택해 주세요.`);
  }

  return view.player.map((slot, position) => {
    const action = selected.get(position);
    if (!slot.required && !action) return 'pass';
    if (!slot.required || !action) throw new Error('현재 행동할 수 있는 슬롯인지 확인해 주세요.');
    if (action.type === 'pass') {
      if (view.phase !== 'replacement' || required === view.replacements) throw new Error('이 슬롯에는 행동이 필요합니다.');
      return 'pass';
    }
    if (action.type === 'switch') {
      if (!slot.canSwitch || !view.bench.some(pokemon => pokemon.slot === action.slot)) throw new Error('지금은 해당 포켓몬으로 교체할 수 없습니다.');
      return `switch ${action.slot}`;
    }
    const move = slot.moves.find(option => option.slot === action.slot);
    if (!move || (action.mega && !slot.canMega)) throw new Error('지금은 그 기술을 사용할 수 없습니다.');
    if (move.targets.length ? !move.targets.some(target => target.location === action.target) : action.target !== undefined) {
      throw new Error('기술의 유효한 대상을 선택해 주세요.');
    }
    return `move ${action.slot}${action.target === undefined ? '' : ` ${action.target}`}${action.mega ? ' mega' : ''}`;
  }).join(', ');
}

export class BattleSession {
  private battle: Battle | null = null;
  private revision = 0;
  private playerTeam = fixtureTeams().player;
  private party: Party | null = null;
  private format: BattleFormat = 'singles';
  private round?: StreakRound;
  private opponent?: { name: string; team: PokemonSet[] };
  private battleId = '';
  private forfeited = false;
  private aiSeed = PRNG.generateSeed();
  private notice?: string;

  analysisOptions(request: AnalysisOptionsRequest) {
    return analysisOptions(this.analysisBattle(request), request);
  }

  previewDamage(request: AnalysisRequest) {
    return previewDamage(this.analysisBattle(request), request);
  }

  private analysisBattle({ battleId, revision }: AnalysisOptionsRequest | AnalysisRequest) {
    if (!battleId || battleId !== this.battleId || revision !== this.revision || this.battle?.requestState !== 'move' || this.battle.ended) {
      throw new Error('현재 턴에서 분석 대상을 다시 선택해 주세요.');
    }
    return this.battle;
  }

  respond(command: BattleCommand): BattleView {
    const logStart = this.battle?.log.length ?? 0;
    this.notice = undefined;
    if (command.type === 'prepare') {
      const format = command.format ?? this.format;
      if (command.party !== undefined) {
        this.playerTeam = command.party ? prepareParty(command.party, format) : fixtureTeams().player;
        this.party = command.party;
      }
      if (command.match !== undefined) {
        const match = command.match;
        this.round = match ?? undefined;
        switch (match?.mode) {
          case 'streak': this.opponent = streakOpponent(match); break;
          case 'rank': this.opponent = rankOpponent(match.opponentId); break;
          case 'tournament': this.opponent = tournamentOpponent(match.opponentId); break;
          default: this.opponent = undefined;
        }
      }
      this.format = format;
      this.battle?.destroy();
      this.battle = null;
    } else {
      if (command.revision !== this.revision) throw new Error('현재 턴에서 다시 선택해 주세요.');
      try {
        if (command.type === 'start') this.start(command.picks);
        else this.act(command);
      } catch (error) {
        if (!(error instanceof AiDecisionError)) throw error;
        this.battle?.destroy();
        this.battle = null;
        this.notice = error.message;
      }
    }
    this.revision += 1;
    return this.readView(logStart);
  }

  private start(picks: number[]) {
    if (this.battle) throw new Error('진행 중인 경기가 있습니다.');
    const player = structuredClone(this.playerTeam);
    const opponent = this.opponent ? structuredClone(this.opponent.team) : practiceOpponent();
    const rule = battleFormats[this.format];
    if (new Set(picks).size !== rule.picks || picks.length !== rule.picks ||
        picks.some(index => !Number.isInteger(index) || index < 0 || index >= player.length)) {
      throw new Error(`선출할 포켓몬 ${rule.picks}마리를 골라 주세요.`);
    }

    const format = Dex.formats.get(rule.id);
    if (!format.exists || format.mod !== 'champions' || format.gameType !== this.format) {
      throw new Error(`챔피언스 M-D ${rule.label} 규칙을 불러올 수 없습니다.`);
    }
    validateBattleTeam(player, this.format);
    validateBattleTeam(opponent, this.format);

    const battle = new Battle({
      formatid: format.id,
      seed: this.round && roundSeed(this.round, 2),
      p1: { name: '플레이어', team: player },
      p2: { name: this.opponent?.name ?? '연습 상대', team: opponent },
    });
    this.aiSeed = this.round ? roundSeed(this.round, 3) : PRNG.generateSeed();
    try {
      this.choose(battle, `team ${picks.map(index => index + 1).join(', ')}`);
    } catch (error) {
      battle.destroy();
      throw error;
    }
    this.battleId = crypto.randomUUID();
    this.forfeited = false;
    this.battle = battle;
  }

  private act(command: Extract<BattleCommand, { type: 'submit' | 'forfeit' }>) {
    const battle = this.battle;
    if (!battle || battle.ended) throw new Error('진행 중인 경기가 없습니다.');
    if (command.type === 'forfeit') {
      battle.lose('p1');
      this.forfeited = true;
      return;
    }
    this.choose(battle, encodeActions(this.readField(battle), command.actions));
  }

  private choose(battle: Battle, choice: string) {
    if (!battle.p1.choose(choice) || !battle.p1.isChoiceDone()) {
      throw new Error('엔진이 해당 행동을 거부했습니다. 다시 선택해 주세요.');
    }
    try {
      do {
        const response = chooseAiAction(battle, this.aiSeed);
        if (response && (!battle.p2.choose(response) || !battle.p2.isChoiceDone())) throw new AiDecisionError();
        battle.commitChoices();
      } while (!battle.ended && battle.requestState === 'switch' && battle.p1.activeRequest?.wait);
    } catch (error) {
      throw new AiDecisionError(error);
    }
    if (!battle.ended && battle.turn > turnLimit) battle.tie();
  }

  private readView(logStart: number): BattleView {
    if (this.battle) {
      const battle = this.battle;
      const delta = extractChannelMessages(battle.log.slice(logStart).join('\n'), [0])[0];
      const evolutions = delta.flatMap(line => megaSlots([line]).flatMap(slot => {
        const [, , , base, item] = line.split('|');
        const species = battle.dex.species.get(battle.dex.items.get(item).megaStone?.[battle.dex.species.get(base).name] ?? '');
        if (species.exists) return [{ ...slot, form: battleForm({ species }) }];
        const evolved = slot.side === 'player' && battle.p1.pokemon.find(pokemon => pokemon.species.isMega);
        return evolved ? [{ ...slot, form: battleForm(evolved) }] : [];
      }));
      return this.readField(battle, evolutions);
    }
    return {
      phase: 'selection',
      format: this.format,
      revision: this.revision,
      roster: this.playerTeam.map((set, index) => ({
        name: displayName(set.species), moves: set.moves.map(displayName), label: this.party?.slots[index].name,
      })),
      partyName: this.party?.name ?? '기본 연습 파티',
      opponentName: this.opponent?.name,
      notice: this.notice,
    };
  }

  private readField(battle: Battle, megaEvolutions: MegaEvolution[] = []): FieldView {
    const lines = publicLines(battle);
    const { slots } = readPublicSlots(battle.dex, lines, battle.activePerHalf);
    const request = battle.p1.activeRequest;
    const active = request && 'active' in request ? request.active : [];
    const forced = request && 'forceSwitch' in request ? request.forceSwitch ?? [] : [];
    const bench = battle.ended ? [] : battle.p1.pokemon.flatMap((pokemon, index) =>
      pokemon.isActive || pokemon.fainted ? [] : [{ ...fighter(pokemon), slot: index + 1 }]);
    const megaUsed = battle.p1.pokemon.some(pokemon => pokemon.species.isMega);
    const player = battle.p1.active.map((pokemon, position): ActiveSlot => {
      const input = active[position];
      const canAct = Boolean(input && pokemon && !pokemon.fainted && !pokemon.volatiles.commanding);
      return {
        fighter: pokemon ? fighter(pokemon) : null,
        required: Boolean(forced[position]) || canAct,
        moves: !canAct ? [] : input.moves.flatMap((move, index) => {
          if (move.disabled) return [];
          const { type, category, accuracy, exists, target } = battle.dex.moves.get(move.id);
          return [{
            slot: index + 1,
            name: displayName(move.move),
            pp: move.pp,
            details: exists ? { type, category, accuracy } : undefined,
            targets: targetsFor(battle, pokemon, move.target ?? target, slots.p2),
          }];
        }),
        canSwitch: bench.length > 0 && (Boolean(forced[position]) || (canAct && !input.trapped)),
        canMega: canAct && !megaUsed && Boolean(input.canMegaEvo),
      };
    });

    return {
      phase: battle.ended ? 'finished' : battle.requestState === 'switch' ? 'replacement' : 'actions',
      format: this.format,
      opponentName: this.opponent?.name,
      revision: this.revision,
      battleId: this.battleId,
      turn: Math.min(battle.turn, turnLimit),
      player,
      opponent: slots.p2.map(entry => entry ? publicOpponent(battle.dex, entry) : null),
      bench,
      replacements: Math.min(forced.filter(Boolean).length, bench.length),
      result: battle.ended ? this.matchOutcome(battle) : null,
      log: recentEvents(lines),
      megaEvolutions,
      effects: readFieldEffects(battle),
    };
  }

  private matchOutcome(battle: Battle): MatchOutcome {
    if (this.round && this.forfeited) return 'forfeit';
    if (!battle.winner) return 'draw';
    return battle.winner === battle.p1.name ? 'win' : 'loss';
  }
}
