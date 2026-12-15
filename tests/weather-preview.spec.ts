import { Battle, toID, type Pokemon, type PokemonSet } from '@pkmn/sim';
import { expect, test } from '@playwright/test';
import { BattleSession, type FieldView } from '../src/engine/battle.ts';
import { analysisOptions, evaluateDamage, previewDamage, publicHpCandidates, sameDamageSamples, summarizeDamage,
  type AnalysisRequest } from '../src/engine/damage-preview.ts';
import { fixtureTeams } from '../src/engine/fixtures.ts';
import { battleFormats, type BattleFormat } from '../src/engine/formats.ts';
import { publicWeatherFactor, resolvePreviewWeather } from '../src/engine/preview-weather.ts';
import { publicLines, readPublicSlots } from '../src/engine/public-slots.ts';
import { registerChampions } from '../src/engine/register-champions.ts';
import { spriteBase, spriteRevision, spriteSelector } from '../src/sprites.ts';

const fixture = fixtureTeams();
const points = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
const mon = (species: string, ability: string, moves = ['Protect'], item = ''): PokemonSet => ({
  ...fixture.player[0], species, name: species, ability, moves, item, gender: 'M',
});
const altaria = mon('Altaria', 'Cloud Nine', ['Dragon Pulse', 'Protect'], 'Altarianite');
const drampa = mon('Drampa', 'Cloud Nine', ['Flamethrower']);
const charizard = mon('Charizard', 'Blaze', ['Flamethrower', 'Sunny Day'], 'Charizardite Y');
const blastoise = mon('Blastoise', 'Torrent', ['Water Pulse', 'Protect']);
const ditto = mon('Ditto', 'Imposter', ['Transform']);
const raichu = mon('Raichu', 'Static', ['Thunderbolt']);
const basic = [charizard, raichu, fixture.player[2], fixture.player[3]];
const foes = [blastoise, fixture.opponent[0], fixture.opponent[2], fixture.opponent[3]];
const activeBattles: Battle[] = [];

test.afterEach(() => { while (activeBattles.length) activeBattles.pop()?.destroy(); });

function battleFor(format: BattleFormat = 'doubles', player = basic, opponent = foes, ownPicks?: string, foePicks?: string) {
  registerChampions();
  const battle = new Battle({ formatid: battleFormats[format].id as Battle['format']['id'], seed: '1,2,3,4',
    p1: { name: 'P1', team: structuredClone(player) }, p2: { name: 'P2', team: structuredClone(opponent) } });
  activeBattles.push(battle);
  const order = format === 'doubles' ? '1234' : '123';
  battle.makeChoices(`team ${ownPicks ?? order}`, `team ${foePicks ?? order}`);
  return battle;
}

function request(overrides: Partial<AnalysisRequest> = {}): AnalysisRequest {
  return { type: 'damage-analysis', battleId: 'fixture', revision: 1, ally: 0, opponent: 0, outgoingMove: 1,
    incomingMove: 'waterpulse', ability: 'torrent', item: '', nature: 'hardy', points, mega: false, ...overrides };
}

function field(battle: Battle, id: string) {
  if (id) battle.field.setWeather(id, battle.p1.active[0], battle.dex.conditions.get(id));
  else battle.field.clearWeather();
}

function project(battle: Battle) {
  return readPublicSlots(battle.dex, publicLines(battle), battle.activePerHalf);
}

function fork(battle: Battle) {
  const copy = Battle.fromJSON(JSON.parse(JSON.stringify(battle.toJSON())));
  activeBattles.push(copy);
  return copy;
}

function engineRolls(battle: Battle, side: 'p1' | 'p2', moveName: string, hp?: number, targetPosition = 0) {
  const copy = fork(battle);
  const source = copy[side].active[0];
  const target = source.side.foe.active[targetPosition];
  if (hp !== undefined) target.hp = hp;
  return Array.from({ length: 16 }, (_, index) => {
    copy.randomizer = base => Math.floor(base * (85 + index) / 100);
    const move = copy.dex.getActiveMove(moveName);
    move.willCrit = false;
    copy.setActiveMove(move, source, target);
    if (move.id === 'weatherball') {
      const state = copy.initEffectState({ id: move.id });
      copy.singleEvent('ModifyType', move, state, source, target, move, move);
      copy.singleEvent('ModifyMove', move, state, source, target, move, move);
    }
    const damage = copy.actions.getDamage(source, target, move, true);
    if (typeof damage !== 'number') throw new Error(`No engine damage for ${moveName}: ${damage}`);
    return damage;
  });
}

function sampleRolls(battle: Battle, query: AnalysisRequest, direction: 'outgoing' | 'incoming' = 'outgoing') {
  const found = evaluateDamage(battle, query)[direction];
  expect(found.result.state, JSON.stringify(found.result)).toBe('assumed');
  return found.samples!;
}

function registeredSession(battle: Battle, battleId = 'fixture') {
  return Object.assign(new BattleSession(), { battle, revision: 1, battleId, format: battle.gameType });
}

function viewOf(battle: Battle) {
  const session = registeredSession(battle) as unknown as { readField(battle: Battle): FieldView };
  return session.readField(battle);
}

function setAbility(battle: Battle, mon: Pokemon, ability: string) {
  mon.setAbility(ability, battle.p1.active[0], battle.dex.moves.get('worryseed'));
}

function gastro(battle: Battle, mon: Pokemon) {
  expect(mon.addVolatile('gastroacid', battle.p1.active[0], battle.dex.moves.get('gastroacid'))).toBe(true);
}

function rankedW01(suppression = false) {
  const player = [...fixture.player];
  if (suppression) player[1] = { ...altaria, moves: ['Dragon Pulse'] };
  return battleFor('doubles', player, fixture.opponent, '1234', '2145');
}

test('W-01-01 normal and sunny distributions match the M-D reproduction', () => {
  const battle = rankedW01();
  const query = request({ incomingMove: 'surf' });
  for (const [id, range] of [['', [26, 31]], ['sunnyday', [39, 47]]] as const) {
    field(battle, id);
    expect(previewDamage(battle, query).outgoing).toMatchObject({ damage: range });
    expect(sampleRolls(battle, query)[0].rolls).toEqual(engineRolls(battle, 'p1', 'Flamethrower'));
  }
});

test('W-01-02 ally Cloud Nine keeps the original sun but removes its damage effect', () => {
  const battle = rankedW01(true);
  field(battle, 'sunnyday');
  const query = request();
  const result = previewDamage(battle, query);
  expect(result.weather).toEqual({ candidate: 'sunnyday', status: 'suppressed', source: 'field', omittedUnrevealedSlots: false });
  expect(result.outgoing).toMatchObject({ damage: [26, 31] });
  expect(sampleRolls(battle, query)[0].rolls).toEqual(engineRolls(battle, 'p1', 'Flamethrower'));
});

test('W-02-01 hidden abilities cannot change options, weather, status or directional output', () => {
  const battle = battleFor();
  field(battle, 'sunnyday');
  for (const expected of ['applied', 'indeterminate']) {
    if (expected === 'indeterminate') battle.log.push('|-transform|p2b: Venusaur|p1b: Raichu|[from] move: Transform');
    const query = request();
    const before = evaluateDamage(battle, query);
    const options = analysisOptions(battle, { ...query, type: 'analysis-options' });
    const beforeView = viewOf(battle);
    for (const actor of battle.p2.active) actor.ability = toID('Cloud Nine');
    expect(evaluateDamage(battle, query)).toEqual(before);
    expect(analysisOptions(battle, { ...query, type: 'analysis-options' })).toEqual(options);
    expect(viewOf(battle)).toEqual(beforeView);
    expect(before.result.weather.status).toBe(expected);
  }
});

test('W-02-02 selected assumptions, revealed precedence and unselected disclosure', () => {
  const battle = battleFor('doubles', basic, [{ ...altaria, ability: 'Natural Cure' }, ...foes.slice(1)]);
  field(battle, 'sunnyday');
  const query = request({ incomingMove: 'dragonpulse', ability: 'naturalcure' });
  const natural = previewDamage(battle, query);
  expect(natural.weather).toMatchObject({ status: 'applied', omittedUnrevealedSlots: true });
  const cloudy = previewDamage(battle, { ...query, ability: 'cloudnine' });
  expect(cloudy.weather.status).toBe('suppressed');
  expect(cloudy.outgoing).not.toEqual(natural.outgoing);
  battle.log.push('|-ability|p2a: Altaria|Natural Cure');
  expect(previewDamage(battle, { ...query, ability: 'cloudnine' })).toEqual(natural);
  battle.log.push('|-ability|p2b: Venusaur|Cloud Nine');
  expect(previewDamage(battle, query).weather.status).toBe('suppressed');
});

test('W-02-03 a selected assumption does not resolve another unknown slot', () => {
  const battle = battleFor('doubles', basic, [{ ...altaria, ability: 'Natural Cure' }, ...foes.slice(1)]);
  field(battle, 'sunnyday');
  battle.log.push('|-transform|p2a: Altaria|p1b: Raichu', '|-transform|p2b: Venusaur|p1b: Raichu');
  const projected = project(battle);
  for (const ability of ['static', 'lightningrod']) {
    expect(resolvePreviewWeather('sunnyday', undefined, [], projected.slots.p2, 0, ability).status).toBe('indeterminate');
  }
  expect(resolvePreviewWeather('sunnyday', undefined, ['active'], projected.slots.p2, 0, 'static').status).toBe('suppressed');
  expect(projected.slots.p2.map(entry => entry?.weatherEvidenceLost)).toEqual([true, true]);
});

function illusionPair() {
  const team = [mon('Zoroark', 'Illusion', ['Protect']), blastoise, mon('Gengar', 'Cursed Body'), raichu];
  return [battleFor('doubles', basic, team, '1234', '1234'), battleFor('doubles', basic, team, '1234', '4231')] as const;
}

test('P2-02-04 실제 공개 뷰는 일루전 해제와 변신 전에 정체·후보의 이미지 경로를 제공하지 않는다', () => {
  const select = spriteSelector({ revision: spriteRevision, entries: [
    { formId: 'raichu', orientation: 'front', path: 'sprites/pokemon/991.png' },
    { formId: 'zoroark', orientation: 'front', path: 'sprites/pokemon/992.png' },
    { formId: 'charizard', orientation: 'front', path: 'sprites/pokemon/993.png' },
  ] });
  const [disguised, ordinary] = illusionPair();
  const current = (battle: Battle) => select(viewOf(battle).opponent[0]?.formId ?? null, 'front');
  expect(current(disguised)).toEqual([spriteBase + 'sprites/pokemon/991.png']);
  expect(current(disguised)).toEqual(current(ordinary));
  const foe = disguised.p2.active[0];
  disguised.singleEvent('End', disguised.dex.abilities.get('illusion'), foe.abilityState, foe);
  expect(current(disguised)).toEqual([spriteBase + 'sprites/pokemon/992.png']);
  expect(current(ordinary)).toEqual([spriteBase + 'sprites/pokemon/991.png']);
  ordinary.log.push('|-transform|p2a: Raichu|p1a: Charizard');
  expect(current(ordinary)).toEqual([spriteBase + 'sprites/pokemon/993.png']);
});

test('W-02-04 the apparent form is the only input to view, targets, options and results', () => {
  const [disguised, ordinary] = illusionPair();
  const protocol = (battle: Battle) => publicLines(battle).filter(line => !line.startsWith('|t:'));
  expect(protocol(ordinary)).toEqual(protocol(disguised));
  expect(ordinary.p2.active[0].species.id).not.toBe(disguised.p2.active[0].species.id);
  for (const battle of [disguised, ordinary]) field(battle, 'sunnyday');
  const secret = disguised.p2.active[0];
  secret.hp = 1;
  secret.boosts.spd = 6;
  secret.types = ['Water'];
  secret.ability = toID('Cloud Nine');
  secret.item = toID('focusband');
  const query = request({ ability: 'static', incomingMove: 'thunderbolt' });
  expect(viewOf(disguised)).toEqual(viewOf(ordinary));
  expect(analysisOptions(disguised, { ...query, type: 'analysis-options' })).toEqual(analysisOptions(ordinary, { ...query, type: 'analysis-options' }));
  expect(evaluateDamage(disguised, query)).toEqual(evaluateDamage(ordinary, query));
  expect(evaluateDamage(disguised, query).incoming.result.state).toBe('assumed');
  for (const battle of [disguised, ordinary]) battle.log.push('|-heal|p2a: Raichu|unknown');
  expect(previewDamage(disguised, query)).toEqual(previewDamage(ordinary, query));
  expect(previewDamage(ordinary, query).outgoing).toMatchObject({ state: 'unavailable', message: expect.stringContaining('공개 정보') });
});

test('W-02-05 replace keeps the entry and public observations while updating form and assumptions', () => {
  const [battle] = illusionPair();
  const foe = battle.p2.active[0];
  battle.log.push('|move|p2a: Raichu|Protect|p2a: Raichu', '|-damage|p2a: Raichu|50/100g brn');
  const before = project(battle).slots.p2[0]!;
  expect(viewOf(battle).opponent[0]).toMatchObject({ formId: 'raichu', types: ['Electric'], hpPercent: 50, status: 'brn' });
  battle.singleEvent('End', battle.dex.abilities.get('illusion'), foe.abilityState, foe);
  const after = project(battle).slots.p2[0]!;
  expect(after).toMatchObject({ entryId: before.entryId, publicFormId: 'zoroark', status: 'brn', hp: { percent: 50, color: 'g' } });
  expect(viewOf(battle).opponent[0]).toMatchObject({ formId: 'zoroark', types: ['Dark'], hpPercent: 50 });
  expect(viewOf(battle).player[0].moves[0].targets[0].label).toContain('조로아크');
  const query = request({ ability: 'illusion', incomingMove: 'darkpulse' });
  const options = analysisOptions(battle, { ...query, type: 'analysis-options' });
  expect(options.moves).toContainEqual(expect.objectContaining({ id: 'protect', revealed: true }));
  expect(options.abilities.map(option => option.id)).toEqual(['illusion']);
  expect(() => previewDamage(battle, { ...query, ability: 'static' })).toThrow('상대 특성을');
  expect(previewDamage(battle, query)).toMatchObject({ outgoing: { state: 'assumed' }, incoming: { state: 'assumed' } });
});

test('W-03-01 sun, rain, sand and snow match both directions in singles and doubles', () => {
  const cases = [
    ['sunnyday', charizard, blastoise],
    ['raindance', charizard, blastoise],
    ['sandstorm', mon('Glimmora', 'Toxic Debris', ['Power Gem']), mon('Tyranitar', 'Unnerve', ['Dark Pulse'])],
    ['snowscape', mon('Avalugg', 'Own Tempo', ['Ice Spinner']), mon('Glaceon', 'Ice Body', ['Ice Shard'])],
  ] as const;
  for (const format of ['singles', 'doubles'] as const) {
    for (const [weather, ally, foe] of cases) {
      for (const suppress of [false, true]) {
        const battle = battleFor(format, [ally, suppress ? altaria : raichu, ...basic.slice(2)], [foe, ...foes.slice(1)]);
        if (format === 'singles' && suppress) setAbility(battle, battle.p1.active[0], 'cloudnine');
        field(battle, weather);
        const query = request({ ability: toID(foe.ability), incomingMove: toID(foe.moves[0]) });
        expect(previewDamage(battle, query).weather.status, `${format} ${weather} ${suppress}`).toBe(suppress ? 'suppressed' : 'applied');
        expect(sampleRolls(battle, query)[0].rolls, `${format} ${weather} ${suppress} outgoing`).toEqual(engineRolls(battle, 'p1', ally.moves[0]));
        expect(sampleRolls(battle, query, 'incoming')[0].rolls, `${format} ${weather} ${suppress} incoming`).toEqual(engineRolls(battle, 'p2', foe.moves[0]));
      }
    }
  }
});

test('W-03-02 Mega Charizard sets sun before suppression and Mega Altaria removes its old factor', () => {
  for (const suppress of [false, true]) {
    const battle = battleFor('doubles', [charizard, suppress ? altaria : raichu, ...basic.slice(2)]);
    field(battle, 'raindance');
    const before = JSON.stringify(battle.toJSON());
    const projected = evaluateDamage(battle, request({ mega: true }));
    expect(projected.result.weather).toMatchObject({ candidate: 'sunnyday', source: 'mega', status: suppress ? 'suppressed' : 'applied' });
    expect(JSON.stringify(battle.toJSON())).toBe(before);
    const actual = fork(battle);
    expect(actual.actions.runMegaEvo(actual.p1.active[0])).toBe(true);
    expect(projected.outgoing.samples?.[0].rolls).toEqual(engineRolls(actual, 'p1', 'Flamethrower'));
    expect(projected.incoming.samples?.[0].rolls).toEqual(engineRolls(actual, 'p2', 'Water Pulse'));
  }
  const battle = battleFor('doubles', [altaria, ...basic.slice(1)]);
  field(battle, 'sunnyday');
  expect(previewDamage(battle, request()).weather.status).toBe('suppressed');
  expect(previewDamage(battle, request({ mega: true })).weather).toMatchObject({ candidate: 'sunnyday', source: 'field', status: 'applied' });
  expect(battle.p1.active[0].ability).toBe('cloudnine');
});

test('W-03-03 Weather Ball, Solar Power, Mega Sol and suppressed mega Drought', () => {
  const ball = battleFor('singles', [mon('Meganium', 'Overgrow', ['Weather Ball'], 'Meganiumite'), ...basic.slice(1)]);
  const solar = battleFor('singles', [mon('Charizard', 'Solar Power', ['Flamethrower'], 'Charizardite Y'), ...basic.slice(1)]);
  const dryBall = sampleRolls(ball, request())[0].rolls;
  expect(dryBall).toEqual(engineRolls(ball, 'p1', 'Weather Ball'));
  const dryPower = sampleRolls(solar, request())[0].rolls;
  const dryMega = sampleRolls(ball, request({ mega: true }))[0].rolls;
  field(ball, 'sunnyday'); field(solar, 'sunnyday');
  expect(sampleRolls(ball, request())[0].rolls).not.toEqual(dryBall);
  expect(sampleRolls(ball, request())[0].rolls).toEqual(engineRolls(ball, 'p1', 'Weather Ball'));
  expect(sampleRolls(solar, request())[0].rolls).not.toEqual(dryPower);
  expect(sampleRolls(solar, request())[0].rolls).toEqual(engineRolls(solar, 'p1', 'Flamethrower'));
  expect(sampleRolls(ball, request({ mega: true }))[0].rolls).toEqual(dryMega);
  expect(dryMega).not.toEqual(dryBall);
  const suppressed = battleFor('doubles', [mon('Meganium', 'Overgrow', ['Weather Ball'], 'Meganiumite'), altaria, ...basic.slice(2)]);
  field(suppressed, 'sunnyday');
  expect(previewDamage(suppressed, request({ mega: true })).weather.status).toBe('suppressed');
  expect(sampleRolls(suppressed, request({ mega: true }))[0].rolls).toEqual(dryMega);

  field(solar, 'raindance');
  gastro(solar, solar.p1.active[0]);
  const result = previewDamage(solar, request({ mega: true }));
  expect(result.weather).toMatchObject({ candidate: 'raindance', source: 'field' });
  expect(result.outgoing).toMatchObject({ state: 'unavailable', message: expect.stringContaining('아직 분석할 수 없는 조건') });
  const actual = fork(solar);
  expect(actual.actions.runMegaEvo(actual.p1.active[0])).toBe(true);
  expect(actual.field.weather).toBe('raindance');
});

test('W-04-01 zero, one and two factors follow switch, faint, Gastro Acid and Mummy', () => {
  const battle = battleFor();
  field(battle, 'sunnyday');
  const status = () => previewDamage(battle, request()).weather.status;
  expect(status()).toBe('applied');
  battle.log.push('|switch|p2b: Altaria|Altaria, L50|100/100', '|-ability|p2b: Altaria|Cloud Nine');
  expect(status()).toBe('suppressed');
  setAbility(battle, battle.p1.active[1], 'cloudnine');
  expect(status()).toBe('suppressed');
  battle.log.push('|faint|p2b: Altaria');
  expect(status()).toBe('suppressed');
  gastro(battle, battle.p1.active[1]);
  expect(status()).toBe('applied');
  battle.log.push('|switch|p2b: Altaria|Altaria, L50|100/100', '|-ability|p2b: Altaria|Cloud Nine');
  expect(status()).toBe('suppressed');
  battle.log.push('|-activate|p1b: Raichu|ability: Mummy|p2b: Altaria|[ability] Cloud Nine');
  expect(project(battle).slots.p2[1]?.abilityId).toBe('mummy');
  expect(status()).toBe('applied');
  battle.log.push('|switch|p2b: Venusaur|Venusaur, L50|100/100');
  expect(status()).toBe('applied');
});

test('W-04-02 Skill Swap, slot move, re-entry, replace and partial transition m-04', () => {
  const battle = battleFor();
  const lines = publicLines(battle);
  const read = (...extra: string[]) => readPublicSlots(battle.dex, [...lines, ...extra], 2).slots;
  const setup = ['|-ability|p2a: Blastoise|Cloud Nine', '|-endability|p2b: Venusaur', '|-ability|p1b: Raichu|Static'];
  const before = read(...setup);
  const swapped = read(...setup, '|-activate|p2a: Blastoise|Skill Swap|||[of] p2b: Venusaur');
  expect(swapped.p1).toEqual(before.p1);
  expect(swapped.p2[0]).toMatchObject({ entryId: before.p2[0]?.entryId, abilityId: null, abilityActivity: 'enabled' });
  expect(swapped.p2[1]).toMatchObject({ entryId: before.p2[1]?.entryId, abilityId: 'cloudnine', abilityActivity: 'disabled' });
  expect(publicWeatherFactor(swapped.p2[1])).toBe('inactive');
  const sameSide = read(...setup, '|-activate|p2b: Venusaur|Skill Swap|||[of] p2a: Blastoise');
  expect(sameSide.p2).toEqual(swapped.p2);
  const crossed = read(...setup, '|-activate|p1b: Raichu|Skill Swap|Cloud Nine|Static|[of] p2a: Blastoise');
  expect(crossed.p1[1]?.abilityId).toBe('cloudnine');
  expect(crossed.p2[0]?.abilityId).toBe('static');
  expect(crossed.p2[1]).toEqual(before.p2[1]);
  const shifted = read(...setup, '|swap|p2a: Blastoise|1');
  expect(shifted.p2).toEqual([...before.p2].reverse());
  const reentry = read(...setup, '|switch|p2a: Blastoise|Blastoise, L50|100/100');
  expect(reentry.p2[0]?.entryId).not.toBe(before.p2[0]?.entryId);
  expect(reentry.p2[0]?.abilityId).toBeNull();
  const observed = read(...setup, '|move|p2a: Blastoise|Water Pulse|p1a: Charizard', '|-item|p2a: Blastoise|Leftovers',
    '|switch|p2a: Gyarados|Gyarados, L50|100/100', '|switch|p2a: Blastoise|Blastoise, L50|100/100');
  expect(observed.p2[0]).toMatchObject({ abilityId: null, item: 'leftovers', moves: new Set(['waterpulse']) });
  const afterReveal = read(...setup, '|replace|p2b: Zoroark|Zoroark, L50', '|-end|p2b: Zoroark|Illusion');
  expect(afterReveal.p2[1]).toMatchObject({ publicFormId: 'zoroark', entryId: before.p2[1]?.entryId, abilityActivity: 'disabled' });
});

test('W-04-03 newest weather or expiry wins when the last factor leaves', () => {
  for (const next of ['raindance', '']) {
    const battle = battleFor('doubles', [charizard, altaria, ...basic.slice(2)]);
    field(battle, 'sunnyday');
    expect(previewDamage(battle, request()).weather.status).toBe('suppressed');
    field(battle, next);
    battle.makeChoices('move 1 1, switch 3', 'move 2, move 1 1');
    const actual = previewDamage(battle, request());
    expect(actual.weather).toEqual({ candidate: next || null, status: 'applied', source: 'field', omittedUnrevealedSlots: Boolean(next) });
    expect(actual.outgoing.state).toBe('assumed');
  }
});

test('m-05 PreviewWeather constructors enforce candidate, source and omission invariants', () => {
  const { slots } = project(battleFor());
  expect(resolvePreviewWeather('', undefined, ['active'], slots.p2, 0, 'torrent')).toEqual({ status: 'applied', candidate: null, source: 'field', omittedUnrevealedSlots: false });
  expect(resolvePreviewWeather('desolateland', undefined, ['active'], slots.p2, 0, 'torrent')).toEqual({ status: 'legacy' });
  expect(resolvePreviewWeather('raindance', 'sunnyday', ['active'], slots.p2, 0, 'torrent')).toEqual({ status: 'suppressed', candidate: 'sunnyday', source: 'mega', omittedUnrevealedSlots: false });
  expect(resolvePreviewWeather('raindance', undefined, ['indeterminate'], slots.p2, 0, 'torrent')).toEqual({ status: 'indeterminate', candidate: 'raindance', source: 'field', omittedUnrevealedSlots: false });
  expect(resolvePreviewWeather('raindance', undefined, [], slots.p2, 0, 'torrent')).toEqual({ status: 'applied', candidate: 'raindance', source: 'field', omittedUnrevealedSlots: true });
});

test('W-04-04 weather ambiguity holds only the sensitive direction', () => {
  const neutral = mon('Blastoise', 'Torrent', ['Ice Beam', 'Protect']);
  const battle = battleFor('doubles', basic, [neutral, ...foes.slice(1)]);
  field(battle, 'sunnyday');
  battle.log.push('|-transform|p2b: Venusaur|p1b: Raichu');
  const evaluation = evaluateDamage(battle, request({ incomingMove: 'icebeam' }));
  expect(evaluation.result.weather.status).toBe('indeterminate');
  expect(evaluation.result.outgoing).toMatchObject({ state: 'unavailable', reason: 'weather-unresolved' });
  expect(evaluation.result.incoming.state).toBe('assumed');
  expect(sameDamageSamples(evaluation.incoming.samples!, evaluation.incoming.alternate!)).toBe(true);
  expect(sameDamageSamples(evaluation.outgoing.samples!, evaluation.outgoing.alternate!)).toBe(false);
  expect(previewDamage(battle, request({ incomingMove: 'protect' })).incoming.state).toBe('no-damage');
});

test('W-04-05 same revision in a different battle cannot ask for options or calculation', () => {
  const a = registeredSession(battleFor(), 'A');
  const b = registeredSession(battleFor(), 'B');
  const query = request({ battleId: 'A' });
  expect(a.previewDamage(query).battleId).toBe('A');
  expect(() => b.previewDamage(query)).toThrow('현재 턴');
  expect(() => b.analysisOptions({ ...query, type: 'analysis-options' })).toThrow('현재 턴');
  expect(b.previewDamage({ ...query, battleId: 'B' }).revision).toBe(1);
  expect(() => a.previewDamage({ ...query, revision: 0 })).toThrow('현재 턴');
});

test('W-04-06 Transform and Imposter copy values and keep the recipient Gastro Acid state', () => {
  const transformed = battleFor('doubles', [charizard, altaria, ...basic.slice(2)], [ditto, blastoise, ...foes.slice(2)]);
  const initial = project(transformed).slots.p2[0]!;
  expect(initial).toMatchObject({ publicFormId: 'altaria', entryFormId: 'ditto', abilityId: 'cloudnine', transformed: true });
  expect(publicLines(transformed).some(line => line.includes('[from] ability: Imposter'))).toBe(true);
  for (const donorDisabled of [false, true]) {
    for (const copyDisabled of [false, true]) {
      const battle = battleFor('doubles', [charizard, altaria, ...basic.slice(2)], [{ ...ditto, ability: 'Limber' }, blastoise, ...foes.slice(2)]);
      const recipient = battle.p2.active[0];
      const donor = battle.p1.active[1];
      const entryId = project(battle).slots.p2[0]?.entryId;
      if (donorDisabled) gastro(battle, donor);
      if (copyDisabled) gastro(battle, recipient);
      expect(recipient.transformInto(donor, battle.dex.moves.get('transform'))).toBe(true);
      expect(project(battle).slots.p2[0]).toMatchObject({ entryId, publicFormId: 'altaria', abilityId: 'cloudnine',
        abilityActivity: copyDisabled ? 'disabled' : 'enabled' });
      field(battle, 'sunnyday');
      const query = request({ opponent: 1 });
      expect(previewDamage(battle, query).weather.status).toBe(donorDisabled && copyDisabled ? 'applied' : 'suppressed');
      expect(battle.field.effectiveWeather()).toBe(donorDisabled && copyDisabled ? 'sunnyday' : '');
      expect(previewDamage(battle, request({ ability: 'cloudnine' })).outgoing.state).toBe('unavailable');
      if (!donorDisabled && copyDisabled) {
        battle.makeChoices('move 1 2, switch 3', 'move 2, move 2');
        expect(battle.p1.active[1]).not.toBe(donor);
        expect(battle.field.effectiveWeather()).toBe('sunnyday');
        expect(previewDamage(battle, query).weather.status).toBe('applied');
      }
    }
  }
});

test('W-04-07 copied Cloud Nine survives the source leaving and expires with the copy', () => {
  for (const exit of ['switch', 'faint', 'ability']) {
    const battle = battleFor('doubles', [charizard, altaria, ...basic.slice(2)], [ditto, blastoise, ...foes.slice(2)]);
    const donor = battle.p1.active[1];
    const copy = battle.p2.active[0];
    field(battle, 'sunnyday');
    const query = request({ opponent: 1 });
    const before = previewDamage(battle, query);
    setAbility(battle, donor, 'insomnia');
    expect(previewDamage(battle, query)).toEqual(before);
    battle.makeChoices('move 1 2, switch 3', 'move 2, move 2');
    expect(project(battle).slots.p2[0]?.abilityId).toBe('cloudnine');
    expect(previewDamage(battle, query)).toEqual(before);
    if (exit === 'switch') battle.makeChoices('move 1 2, move 1 1', 'switch 3, move 2');
    if (exit === 'faint') { copy.faint(); battle.resolveFaints(); }
    if (exit === 'ability') setAbility(battle, copy, 'insomnia');
    expect(previewDamage(battle, query).weather.status).toBe('applied');
    expect(previewDamage(battle, query).outgoing).not.toEqual(before.outgoing);
    expect(battle.field.effectiveWeather()).toBe('sunnyday');
  }
});

test('W-04-08 unknown copied ability is private and stays unresolved after donor disclosure', () => {
  const natural = { ...altaria, ability: 'Natural Cure' };
  const battle = battleFor('doubles', basic, [{ ...ditto, ability: 'Limber' }, natural, ...foes.slice(2)]);
  const copy = battle.p2.active[0];
  expect(copy.transformInto(battle.p2.active[1], battle.dex.moves.get('transform'))).toBe(true);
  field(battle, 'sunnyday');
  const query = request({ ability: 'naturalcure', incomingMove: 'dragonpulse', opponent: 1 });
  const unknown = evaluateDamage(battle, query);
  expect(unknown.result.weather.status).toBe('indeterminate');
  expect(unknown.result).toMatchObject({ outgoing: { reason: 'weather-unresolved' }, incoming: { state: 'assumed' } });
  expect(project(battle).slots.p2[0]).toMatchObject({ abilityId: null, weatherEvidenceLost: true });
  copy.ability = toID('cloudnine');
  expect(evaluateDamage(battle, query)).toEqual(unknown);
  battle.log.push('|-ability|p2b: Altaria|Natural Cure');
  expect(evaluateDamage(battle, query)).toEqual(unknown);
  setAbility(battle, battle.p1.active[1], 'cloudnine');
  expect(previewDamage(battle, query).weather.status).toBe('suppressed');
  setAbility(battle, battle.p1.active[1], 'static');
  gastro(battle, copy);
  expect(previewDamage(battle, query).weather.status).toBe('applied');
});

test('W-05-01 complete 85–100 distributions, HP candidate metrics and display rounding', () => {
  const plain = [26, 27, 27, 27, 27, 27, 28, 28, 29, 29, 29, 30, 30, 30, 30, 31];
  const sun = [39, 40, 40, 41, 42, 42, 42, 42, 43, 44, 44, 45, 45, 45, 46, 47];
  for (const [id, suppressed, expected] of [['', false, plain], ['sunnyday', true, plain], ['sunnyday', false, sun]] as const) {
    const battle = rankedW01(suppressed);
    field(battle, id);
    const foe = battle.p2.active[0];
    expect(foe.maxhp).toBe(154);
    foe.hp = 28;
    battle.add('-damage', foe, foe.getHealth);
    const samples = sampleRolls(battle, request());
    expect(samples.map(sample => sample.hp)).toEqual([28, 29]);
    for (const sample of samples) {
      expect(sample.rolls).toEqual(expected);
      expect(sample.rolls).toEqual(engineRolls(battle, 'p1', 'Flamethrower', sample.hp));
    }
    const actual = previewDamage(battle, request()).outgoing;
    expect(actual).toMatchObject(summarizeDamage(samples, 154));
  }
  const calculated = summarizeDamage([{ hp: 28, rolls: plain }], 154);
  expect(calculated).toMatchObject({ damage: [26, 31], knockout: [62.5, 62.5], remaining: [0, 2] });
  expect(calculated.percent.map(value => value.toFixed(1))).toEqual(['16.9', '20.1']);
});

test('W-05-02 comparator uses both HP keys and exact duplicates, with fixed and immune single rolls', () => {
  const input = [{ attackerHp: 100, hp: 100, rolls: [26, 27, 27, 31] }, { attackerHp: 101, hp: 100, rolls: [25, 26, 29, 30] }];
  expect(sameDamageSamples(input, input.map(value => ({ ...value, rolls: [...value.rolls].reverse() })).reverse())).toBe(true);
  expect(sameDamageSamples(input, [{ ...input[0], rolls: [26, 29, 29, 31] }, input[1]])).toBe(false);
  expect(sameDamageSamples(input, input.slice(0, 1))).toBe(false);
  expect(sameDamageSamples(input, [input[0], { ...input[1], attackerHp: 102 }])).toBe(false);
  expect(sameDamageSamples(input, [input[0], { ...input[1], rolls: [NaN] }])).toBe(false);
  const battle = battleFor('singles', [mon('Charizard', 'Blaze', ['Seismic Toss', 'Scorching Sands']), ...basic.slice(1)],
    [mon('Rotom-Wash', 'Levitate', ['Hydro Pump']), ...foes.slice(1)]);
  expect(sampleRolls(battle, request({ ability: 'levitate' }))[0].rolls).toEqual([50]);
  expect(sampleRolls(battle, request({ ability: 'levitate', outgoingMove: 2 }))[0].rolls).toEqual([0]);
});

test('W-05-03 neutral Cloud Nine copies preserve distinct distributions and direction order', () => {
  const attack = battleFor('doubles', [drampa, ...basic.slice(1)], [blastoise, ...foes.slice(1)]);
  const defend = battleFor('doubles', [blastoise, ...basic.slice(1)], [drampa, ...foes.slice(1)]);
  attack.p1.active[0].abilityState.ending = true;
  attack.log.push('|-transform|p2b: Venusaur|p1b: Raichu');
  defend.log.push('|-endability|p2: Unknown');
  for (const [battle, query, first] of [[attack, request(), 'outgoing'], [defend, request({ ability: 'cloudnine', incomingMove: 'flamethrower' }), 'incoming']] as const) {
    field(battle, 'sunnyday');
    const result = evaluateDamage(battle, query);
    expect(result.result.weather.status).toBe('indeterminate');
    expect(result[first].samples?.[0].rolls.at(-1)).toBe(38);
    expect(result[first].alternate?.[0].rolls.at(-1)).toBe(25);
    expect(result[first].result).toMatchObject({ reason: 'weather-unresolved' });
    expect(evaluateDamage(battle, { ...query, outgoingMove: null }).incoming).toEqual(result.incoming);
    expect(evaluateDamage(battle, { ...query, incomingMove: '' }).outgoing).toEqual(result.outgoing);
    field(battle, '');
    expect(evaluateDamage(battle, query)[first].samples).toEqual(result[first].alternate);
    field(battle, 'sunnyday');
    expect(evaluateDamage(battle, query)).toEqual(result);
  }
});

test('W-05-04 M-D public rounding and color constraints give only legal HP candidates', () => {
  const battle = rankedW01();
  const foe = battle.p2.active[0];
  const cases: [number, number, string, number[]][] = [
    [154, 28, '18/100', [28, 29]], [154, 153, '99/100', [153]], [154, 154, '100/100', [154]],
    [150, 30, '20/100r', [30]], [150, 31, '20/100y', [31]], [150, 75, '50/100y', [75]], [150, 76, '50/100g', [76]],
  ];
  for (const [max, hp, notation, candidates] of cases) {
    foe.maxhp = max; foe.hp = hp;
    expect(foe.getHealth().shared).toBe(notation);
    battle.add('-damage', foe, foe.getHealth);
    expect(publicHpCandidates(project(battle).slots.p2[0]!.hp!, max)).toEqual(candidates);
  }
  const previewAt = (hp: number) => {
    foe.maxhp = 154; foe.hp = hp;
    battle.add('-damage', foe, foe.getHealth);
    return evaluateDamage(battle, request());
  };
  expect(previewAt(28)).toEqual(previewAt(29));
});

test('W-06-01 analysis preserves serialized state, PRNG, queued moves, and the next turn', () => {
  const battle = rankedW01(true);
  const reference = rankedW01(true);
  for (const value of [battle, reference]) {
    field(value, 'raindance');
    expect(value.p1.choose('move 1 1 mega, move 1 1')).toBe(true);
    expect(value.p2.choose('move 1, move 1 1')).toBe(true);
  }
  const seed = battle.prng.getSeed();
  const before = JSON.stringify(battle.toJSON());
  for (const mega of [false, true, false, true]) evaluateDamage(battle, request({ mega }));
  expect(JSON.stringify(battle.toJSON())).toBe(before);
  expect(battle.prng.getSeed()).toBe(seed);
  battle.commitChoices();
  reference.commitChoices();
  const snapshot = (value: Battle) => JSON.parse(JSON.stringify(value.toJSON()).replace(/\|t:\|\d+/g, '|t:|TIME'));
  expect(snapshot(battle)).toEqual(snapshot(reference));
  expect(battle.prng.getSeed()).toBe(reference.prng.getSeed());
});
