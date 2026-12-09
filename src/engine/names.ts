const names: Record<string, string> = {
  Charizard: '리자몽', 'Charizard-Mega-X': '메가리자몽X', 'Charizard-Mega-Y': '메가리자몽Y',
  Raichu: '라이츄', Pikachu: '피카츄', Dragonite: '망나뇽', Scizor: '핫삼', Gengar: '팬텀',
  Venusaur: '이상해꽃', Blastoise: '거북왕', Gyarados: '갸라도스', Machamp: '괴력몬', Snorlax: '잠만보', Lucario: '루카리오',
  Flamethrower: '화염방사', 'Air Slash': '에어슬래시', Thunderbolt: '10만볼트',
  'Volt Switch': '볼트체인지', 'Quick Attack': '전광석화', 'Dragon Claw': '드래곤클로',
  'Extreme Speed': '신속', 'Bullet Punch': '불릿펀치', 'X-Scissor': '시저크로스',
  'Shadow Ball': '섀도볼', 'Sludge Bomb': '오물폭탄', Surf: '파도타기', Waterfall: '폭포오르기',
  'Brick Break': '깨트리다', 'Body Slam': '누르기', 'Aura Sphere': '파동탄', Struggle: '발버둥',
  Protect: '방어', Earthquake: '지진', 'Fire Blast': '불대문자', 'Ice Beam': '냉동빔',
  'Flare Blitz': '플레어드라이브', 'Dragon Dance': '용의춤', 'Swords Dance': '칼춤',
  Blaze: '맹화', 'Solar Power': '선파워', Static: '정전기', 'Lightning Rod': '피뢰침',
  'Inner Focus': '정신력', Multiscale: '멀티스케일', Swarm: '벌레의알림', Technician: '테크니션',
  'Light Metal': '라이트메탈', 'Cursed Body': '저주받은바디', Overgrow: '심록', Chlorophyll: '엽록소',
  Torrent: '급류', 'Rain Dish': '젖은접시', Intimidate: '위협', Moxie: '자기과신',
  Guts: '근성', 'No Guard': '노가드', Steadfast: '불굴의마음', Immunity: '면역',
  'Thick Fat': '두꺼운지방', Gluttony: '먹보', Justified: '정의의마음',
  'Charizardite X': '리자몽나이트X', 'Charizardite Y': '리자몽나이트Y',
  'Sitrus Berry': '자뭉열매', Leftovers: '먹다남은음식', 'Life Orb': '생명의구슬',
  'Choice Scarf': '구애스카프', 'Choice Band': '구애머리띠', 'Choice Specs': '구애안경',
  Hardy: '노력', Lonely: '외로움', Brave: '용감', Adamant: '고집', Naughty: '개구쟁이',
  Bold: '대담', Docile: '온순', Relaxed: '무사태평', Impish: '장난꾸러기', Lax: '촐랑',
  Timid: '겁쟁이', Hasty: '성급', Serious: '성실', Jolly: '명랑', Naive: '천진난만',
  Modest: '조심', Mild: '의젓', Quiet: '냉정', Bashful: '수줍음', Rash: '덜렁',
  Calm: '차분', Gentle: '얌전', Sassy: '건방', Careful: '신중', Quirky: '변덕',
};

export function displayName(name: string) {
  return Object.hasOwn(names, name) ? names[name] : name;
}
