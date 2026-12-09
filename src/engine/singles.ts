import { Battle, Dex, extractChannelMessages, TeamValidator } from '@pkmn/sim';
import { fixtureTeams } from './fixtures.ts';
import { championsSingles } from './formats.ts';

const names: Record<string, string> = {
  Charizard: '리자몽', 'Charizard-Mega-Y': '메가리자몽Y', Raichu: '라이츄', Pikachu: '피카츄',
  Dragonite: '망나뇽', Scizor: '핫삼', Gengar: '팬텀', Venusaur: '이상해꽃',
  Blastoise: '거북왕', Gyarados: '갸라도스', Machamp: '괴력몬', Snorlax: '잠만보', Lucario: '루카리오',
  Flamethrower: '화염방사', 'Air Slash': '에어슬래시', Thunderbolt: '10만볼트',
  'Volt Switch': '볼트체인지', 'Quick Attack': '전광석화', 'Dragon Claw': '드래곤클로',
  'Extreme Speed': '신속', 'Bullet Punch': '불릿펀치', 'X-Scissor': '시저크로스',
  'Shadow Ball': '섀도볼', 'Sludge Bomb': '오물폭탄', Surf: '파도타기', Waterfall: '폭포오르기',
  'Brick Break': '깨트리다', 'Body Slam': '누르기', 'Aura Sphere': '파동탄', Struggle: '발버둥',
};

const displayName = (name: string) => names[name] ?? name;

const pickCount = 3;
const turnLimit = 100;

export type SinglesCommand =
  | { type: 'prepare' }
  | { type: 'start'; revision: number; picks: number[] }
  | { type: 'move'; revision: number; slot: number; mega: boolean }
  | { type: 'switch'; revision: number; slot: number }
  | { type: 'forfeit'; revision: number };

type Fighter = { name: string; hp: number; maxHp: number; status: string };

export type SinglesView =
  | { phase: 'selection'; revision: number; roster: { name: string; moves: string[] }[]; pickCount: number }
  | {
    phase: 'actions' | 'replacement' | 'finished';
    revision: number;
    turn: number;
    player: Fighter;
    opponent: { name: string; hpPercent: number; status: string };
    moves: { slot: number; name: string; pp?: number }[];
    bench: (Fighter & { slot: number })[];
    canMega: boolean;
    outcome: '승리' | '패배' | '무승부' | null;
    log: string[];
  };

function recentEvents(battle: Battle) {
  const lines = extractChannelMessages(battle.log.join('\n'), [0])[0];
  return lines.flatMap(line => {
    const [, kind, actor, detail] = line.split('|');
    const name = () => displayName(actor.slice(actor.indexOf(': ') + 2));

    switch (kind) {
      case 'move': return [`${name()}의 ${displayName(detail)}`];
      case 'switch': return [`${name()} 출전`];
      case 'faint': return [`${name()} 기절`];
      case '-mega': return [`${name()} 메가진화`];
      default: return [];
    }
  }).slice(-8);
}

function fighter(pokemon: Battle['p1']['pokemon'][number]): Fighter {
  return {
    name: displayName(pokemon.species.name),
    hp: pokemon.hp,
    maxHp: pokemon.maxhp,
    status: pokemon.status,
  };
}

export class SinglesSession {
  private battle: Battle | null = null;
  private revision = 0;

  respond(command: SinglesCommand): SinglesView {
    if (command.type === 'prepare') {
      this.battle?.destroy();
      this.battle = null;
    } else {
      if (command.revision !== this.revision) throw new Error('현재 턴에서 다시 선택해 주세요.');
      if (command.type === 'start') {
        if (this.battle) throw new Error('진행 중인 경기가 있습니다.');
        this.start(command.picks);
      } else {
        this.act(command);
      }
    }

    this.revision += 1;
    return this.readView();
  }

  private start(picks: number[]) {
    const { player, opponent } = fixtureTeams();
    if (!Array.isArray(picks) || new Set(picks).size !== pickCount || picks.length !== pickCount ||
        picks.some(index => !Number.isInteger(index) || index < 0 || index >= player.length)) {
      throw new Error('선출할 포켓몬 3마리를 골라 주세요.');
    }

    const format = Dex.formats.get(championsSingles);
    if (!format.exists || format.mod !== 'champions' || format.gameType !== 'singles') {
      throw new Error('챔피언스 M-D 싱글 규칙을 불러올 수 없습니다.');
    }

    const validator = TeamValidator.get(format);
    for (const team of [player, opponent]) {
      const problems = validator.validateTeam(structuredClone(team));
      if (problems?.length) throw new Error(`참가할 수 없는 편성입니다. ${problems.join(' ')}`);
    }

    const battle = new Battle({
      formatid: format.id,
      p1: { name: '플레이어', team: player },
      p2: { name: '연습 상대', team: opponent },
    });

    try {
      this.choose(battle, `team ${picks.map(index => index + 1).join(', ')}`);
    } catch (error) {
      battle.destroy();
      throw error;
    }
    this.battle = battle;
  }

  private act(command: Exclude<SinglesCommand, { type: 'prepare' | 'start' }>) {
    const battle = this.battle;
    if (!battle || battle.ended) throw new Error('진행 중인 경기가 없습니다.');

    if (command.type === 'forfeit') {
      battle.lose('p1');
      return;
    }

    const view = this.readView();
    if (view.phase === 'selection' || view.phase === 'finished') throw new Error('지금은 행동을 선택할 수 없습니다.');
    if (command.type === 'move') {
      if (!view.moves.some(move => move.slot === command.slot) || (command.mega && !view.canMega)) {
        throw new Error('지금은 그 기술을 사용할 수 없습니다.');
      }
      this.choose(battle, `move ${command.slot}${command.mega ? ' mega' : ''}`);
    } else {
      if (!view.bench.some(pokemon => pokemon.slot === command.slot)) throw new Error('지금은 교체할 수 없습니다.');
      this.choose(battle, `switch ${command.slot}`);
    }
  }

  private choose(battle: Battle, choice: string) {
    if (!battle.p1.choose(choice) || !battle.p1.isChoiceDone()) {
      throw new Error('엔진이 해당 행동을 거부했습니다. 다시 선택해 주세요.');
    }
    battle.p2.autoChoose();
    battle.commitChoices();

    // 상대만 강제 교체할 차례라면 플레이어 입력 없이 진행한다.
    while (!battle.ended && battle.requestState === 'switch' && battle.p1.activeRequest?.wait) {
      battle.p2.autoChoose();
      battle.commitChoices();
    }
    if (!battle.ended && battle.turn > turnLimit) battle.tie();
  }

  private readView(): SinglesView {
    const battle = this.battle;
    if (!battle) {
      return {
        phase: 'selection',
        revision: this.revision,
        roster: fixtureTeams().player.map(set => ({ name: displayName(set.species), moves: set.moves.map(displayName) })),
        pickCount,
      };
    }

    const request = battle.p1.activeRequest;
    const active = request && 'active' in request ? request.active[0] : undefined;
    const player = fighter(battle.p1.active[0]);
    const opponent = fighter(battle.p2.active[0]);
    return {
      phase: battle.ended ? 'finished' : battle.requestState === 'switch' ? 'replacement' : 'actions',
      revision: this.revision,
      turn: Math.min(battle.turn, turnLimit),
      player,
      opponent: { name: opponent.name, hpPercent: Math.ceil(100 * opponent.hp / opponent.maxHp), status: opponent.status },
      moves: (active?.moves ?? []).flatMap((move, index) => move.disabled ? [] : [{
        slot: index + 1, name: displayName(move.move), pp: move.pp,
      }]),
      bench: battle.ended || active?.trapped ? [] : battle.p1.pokemon.flatMap((pokemon, index) =>
        pokemon.isActive || pokemon.fainted ? [] : [{ ...fighter(pokemon), slot: index + 1 }]),
      canMega: Boolean(active?.canMegaEvo),
      outcome: battle.ended ? !battle.winner ? '무승부' : battle.winner === battle.p1.name ? '승리' : '패배' : null,
      log: recentEvents(battle),
    };
  }
}
