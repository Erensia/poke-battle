import { dataVersion } from './builds.ts';

export function SourcesScreen() {
  return (
    <article>
      <h1>출처 및 권리 안내</h1>
      <p>이 앱은 비공식 팬 프로젝트입니다. 공식 서비스 및 권리자와 제휴하거나 후원받지 않습니다.</p>
      <h2>상표와 저작권</h2>
      <p>Pokémon 및 포켓몬 관련 상표와 저작권은 Nintendo, Creatures Inc., GAME FREAK inc. 및 The Pokémon Company 등 각 권리자에게 있습니다.</p>
      <h2>데이터</h2>
      <p>카탈로그 버전 {dataVersion}</p>
      <ul>
        <li><a href="/licenses/pokeapi.txt">PokéAPI 데이터 고지</a></li>
        <li><a href="https://github.com/PokeAPI/sprites">PokéAPI 스프라이트 출처</a></li>
      </ul>
      <p>스프라이트를 표시할 때 브라우저가 GitHub에 직접 이미지를 요청합니다. 이때 GitHub는 IP 주소와 이미지 요청 경로를 받을 수 있습니다.</p>
      <h2>배틀 및 데미지 계산 라이브러리</h2>
      <ul>
        <li><a href="https://github.com/pkmn/ps">@pkmn/sim 및 @pkmn/mods</a> 0.11.2</li>
        <li><a href="https://github.com/smogon/damage-calc">@smogon/calc</a> 0.12.0</li>
        <li><a href="/licenses/battle-libraries.txt">라이브러리 저작권 및 라이선스</a></li>
      </ul>
      <h2>권리 문의</h2>
      <p>권리 문의 채널이 확정되면 이 페이지에 게시합니다.</p>
    </article>
  );
}
