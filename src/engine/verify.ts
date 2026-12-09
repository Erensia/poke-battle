import type { Battle, Dex, TeamValidator } from '@pkmn/sim';
import { calculate, Move, Pokemon } from '@smogon/calc';
import { fixtureTeams, invalidTeams } from './fixtures.ts';
import { championsFormats } from './formats.ts';

type Engine = {
  Battle: typeof Battle;
  Dex: typeof Dex;
  TeamValidator: typeof TeamValidator;
};

const seed = '1,2,3,4';

function requireResult(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function checkDamage(battle: Battle) {
  const attacker = battle.p1.active[0];
  const defender = battle.p2.active[0];
  const move = battle.dex.getActiveMove('Flamethrower');
  move.willCrit = false;
  const seedBeforeDamage = battle.prng.getSeed();
  const engineDamage = battle.actions.getDamage(attacker, defender, move, true);
  battle.prng.setSeed(seedBeforeDamage);
  requireResult(typeof engineDamage === 'number', '엔진이 데미지 값을 반환하지 않았습니다.');

  const generation = 0;
  const range = calculate(
    generation,
    new Pokemon(generation, attacker.species.name, { level: attacker.level, nature: 'Hardy' }),
    new Pokemon(generation, defender.species.name, { level: defender.level, nature: 'Hardy' }),
    new Move(generation, 'Flamethrower'),
  ).range();

  requireResult(engineDamage >= range[0] && engineDamage <= range[1], '데미지가 계산기 범위를 벗어났습니다.');
  return { engineDamage, range };
}

function playFixture(engine: Engine, formatId: string, check: boolean) {
  const format = engine.Dex.formats.get(formatId);
  requireResult(format.exists && format.mod === 'champions', `${formatId} 규칙을 찾을 수 없습니다.`);
  const doubles = format.gameType === 'doubles';
  const { player, opponent } = fixtureTeams();

  if (check) {
    const validator = engine.TeamValidator.get(format.id);
    for (const team of [player, opponent]) {
      const problems = validator.validateTeam(structuredClone(team));
      requireResult(!problems, `${formatId} 검증 팀 구성 오류\n${problems?.join('\n')}`);
    }
    for (const { team, expected } of invalidTeams()) {
      const problems = validator.validateTeam(team);
      requireResult(problems?.some(problem => expected.test(problem)), `${formatId} 참가 제한 검증 실패`);
    }
  }

  const battle = new engine.Battle({
    formatid: format.id,
    seed,
    p1: { name: '검증팀 A', team: player },
    p2: { name: '검증팀 B', team: opponent },
  });
  try {
    requireResult(battle.requestState === 'teampreview', '선출 요청을 받지 못했습니다.');
    battle.makeChoices();
    const picks = doubles ? 4 : 3;
    requireResult(battle.p1.pokemon.length === picks && battle.p2.pokemon.length === picks, '선출 수가 기대값과 다릅니다.');
    const damage = checkDamage(battle);

    // 더블에서는 두 공격의 대상을 첫 번째와 두 번째 상대 슬롯으로 명시한다.
    const choice = doubles ? 'move 1 1 mega, move 1 2' : 'move 1 mega';
    requireResult(battle.choose('p1', choice), '메가진화 행동을 확정할 수 없습니다.');
    battle.p2.autoChoose();
    battle.commitChoices();
    requireResult(battle.p1.pokemon[0].species.id === 'charizardmegay', '메가진화 폼으로 바뀌지 않았습니다.');

    for (let requests = 0; !battle.ended && requests < 100; requests += 1) {
      battle.makeChoices();
    }
    requireResult(battle.ended, '100회 이내에 경기가 종료되지 않았습니다.');
    requireResult(battle.log.some(line => line.startsWith('|win|') || line === '|tie'), '종료 결과 이벤트가 없습니다.');
    requireResult(battle.log.filter(line => line.startsWith('|-mega|p1')).length === 1, '메가진화 이벤트 수가 기대값과 다릅니다.');

    return {
      log: battle.log.filter(line => !line.startsWith('|t:|')).join('\n'),
      result: { formatId, doubles, turns: battle.turn, winner: battle.winner || '무승부', ...damage },
    };
  } finally {
    battle.destroy();
  }
}

export function verifyEngine(engine: Engine) {
  return championsFormats.map(formatId => {
    const first = playFixture(engine, formatId, true);
    const second = playFixture(engine, formatId, false);
    requireResult(first.log === second.log && first.result.engineDamage === second.result.engineDamage, `${formatId}에서 같은 시드의 경기 결과가 다릅니다.`);
    return first.result;
  });
}
