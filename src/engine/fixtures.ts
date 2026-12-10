import { PRNG, type PokemonSet } from '@pkmn/sim';
import type { StreakRound } from '../streak.ts';

function makeSet(species: string, ability: string, moves: string[], item = ''): PokemonSet {
  return {
    name: species,
    species,
    ability,
    moves,
    item,
    nature: 'Hardy',
    gender: '',
    level: 50,
    evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
    ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
  };
}

export function fixtureTeams() {
  const player = [
    makeSet('Charizard', 'Blaze', ['Flamethrower', 'Air Slash'], 'Charizardite Y'),
    makeSet('Raichu', 'Static', ['Thunderbolt', 'Volt Switch']),
    makeSet('Pikachu', 'Static', ['Thunderbolt', 'Quick Attack']),
    makeSet('Dragonite', 'Inner Focus', ['Dragon Claw', 'Extreme Speed']),
    makeSet('Scizor', 'Swarm', ['Bullet Punch', 'X-Scissor']),
    makeSet('Gengar', 'Cursed Body', ['Shadow Ball', 'Sludge Bomb']),
  ];
  const opponent = [
    makeSet('Venusaur', 'Overgrow', ['Sludge Bomb']),
    makeSet('Blastoise', 'Torrent', ['Surf']),
    makeSet('Gyarados', 'Intimidate', ['Waterfall']),
    makeSet('Machamp', 'No Guard', ['Brick Break']),
    makeSet('Snorlax', 'Thick Fat', ['Body Slam']),
    makeSet('Lucario', 'Inner Focus', ['Aura Sphere']),
  ];
  return { player, opponent };
}

export function practiceOpponent() {
  return [
    makeSet('Venusaur', 'Overgrow', ['Sludge Bomb', 'Energy Ball', 'Earth Power', 'Protect'], 'Venusaurite'),
    makeSet('Blastoise', 'Torrent', ['Surf', 'Ice Beam', 'Aura Sphere', 'Protect'], 'Blastoisinite'),
    makeSet('Gyarados', 'Intimidate', ['Waterfall', 'Crunch', 'Dragon Dance', 'Protect'], 'Sitrus Berry'),
    makeSet('Machamp', 'No Guard', ['Brick Break', 'Stone Edge', 'Knock Off', 'Bullet Punch'], 'Assault Vest'),
    makeSet('Snorlax', 'Thick Fat', ['Body Slam', 'High Horsepower', 'Rest', 'Protect'], 'Leftovers'),
    makeSet('Lucario', 'Inner Focus', ['Aura Sphere', 'Flash Cannon', 'Dark Pulse', 'Protect'], 'Life Orb'),
  ];
}

const streakOpponents = [
  { name: '수비 팀', build: practiceOpponent },
  { name: '속공 팀', build: () => [
    makeSet('Charizard', 'Blaze', ['Flamethrower', 'Air Slash', 'Solar Beam', 'Protect'], 'Charizardite Y'),
    makeSet('Raichu', 'Static', ['Thunderbolt', 'Volt Switch', 'Fake Out', 'Protect'], 'Focus Sash'),
    makeSet('Pikachu', 'Static', ['Thunderbolt', 'Quick Attack', 'Grass Knot', 'Protect'], 'Light Ball'),
    makeSet('Dragonite', 'Inner Focus', ['Dragon Claw', 'Extreme Speed', 'Earthquake', 'Protect'], 'Lum Berry'),
    makeSet('Scizor', 'Technician', ['Bullet Punch', 'X-Scissor', 'Swords Dance', 'Protect'], 'Scizorite'),
    makeSet('Gengar', 'Cursed Body', ['Shadow Ball', 'Sludge Bomb', 'Thunderbolt', 'Protect'], 'Life Orb'),
  ] },
  { name: '교체 팀', build: () => [
    makeSet('Charizard', 'Blaze', ['Flamethrower', 'Air Slash', 'Dragon Pulse', 'Protect'], 'Charizardite X'),
    makeSet('Venusaur', 'Overgrow', ['Sludge Bomb', 'Energy Ball', 'Earth Power', 'Protect'], 'Venusaurite'),
    makeSet('Gyarados', 'Intimidate', ['Waterfall', 'Crunch', 'Dragon Dance', 'Protect'], 'Sitrus Berry'),
    makeSet('Raichu', 'Static', ['Thunderbolt', 'Volt Switch', 'Fake Out', 'Protect'], 'Focus Sash'),
    makeSet('Scizor', 'Technician', ['Bullet Punch', 'U-turn', 'Swords Dance', 'Protect'], 'Leftovers'),
    makeSet('Lucario', 'Inner Focus', ['Aura Sphere', 'Flash Cannon', 'Dark Pulse', 'Protect'], 'Life Orb'),
  ] },
];

export function streakSeed({ runSeed, round }: StreakRound, stream: number): ReturnType<typeof PRNG.generateSeed> {
  return `${runSeed >>> 16},${runSeed & 0xffff},${round & 0xffff},${(round >>> 16) + stream}`;
}

export function streakOpponent(round: StreakRound) {
  const count = streakOpponents.length;
  const rng = new PRNG(streakSeed({ ...round, round: 0 }, 1));
  const first = rng.random(count);
  const step = rng.random(1, count);
  const rival = streakOpponents[(first + (round.round - 1) * step) % count];
  return { name: rival.name, team: rival.build() };
}

export function invalidTeams() {
  const { player } = fixtureTeams();
  return [
    {
      team: [makeSet('Mewtwo', 'Pressure', ['Psychic']), ...player.slice(1)],
      expected: /Mewtwo.*banned/i,
    },
    {
      team: player.map((set, index) => index === 1 || index === 2 ? { ...set, item: 'Sitrus Berry' } : set),
      expected: /more than 1 Sitrus Berry/i,
    },
    {
      team: player.slice(0, 5),
      expected: /at least 6/i,
    },
  ];
}
