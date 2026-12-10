# 포켓몬 배틀 웹앱

AI 대전을 연습하고 배틀 중 데미지를 분석하는 웹앱입니다. [기획서와 MVP 범위](docs/기획서_포켓몬배틀웹앱_20261209_v0.2.md)

## M-D 연습 화면

Node.js 24에서 아래 명령을 실행하고 [로컬 개발 화면](http://127.0.0.1:5175)을 엽니다.

```sh
npm ci
npm run dev -- --host 127.0.0.1 --port 5175 --strictPort
```

- **싱글배틀**에서 6마리 중 3마리를 선출합니다. **더블배틀**에서는 4마리를 선출하고, 처음 고른 2마리가 선발로 나갑니다. 두 슬롯의 기술과 대상 또는 교체를 고른 뒤 턴을 한 번에 확정합니다. 연습 상대는 엔진의 기본 자동 선택을 사용합니다. 100턴 연습 규칙을 적용하며 진행 중인 경기는 현재 탭의 Worker에 보관합니다.
- **배틀 엔진 검증**에서 M-D 싱글·더블을 자동으로 완주합니다. 같은 시드의 경기 기록, 메가진화, 데미지 예시와 참가 제한 세 가지를 대조합니다. 재현 비교에서는 실행 시각을 기록하는 줄을 제외합니다.

## 포켓몬 샘플과 파티 편성

1. **포켓몬 샘플**에서 검증팀에 사용한 12개 폼 중 하나를 골라 특성, 성격, 지닌물건, 능력치 포인트와 기술을 저장합니다. 현재 폼의 습득 목록과 엔진 검사를 모두 사용합니다.
2. **파티 편성**에서 저장된 샘플을 추가하고 순서를 정합니다. 각 슬롯은 등록 시점 구성의 복사본을 저장하며, 필요할 때 원본에서 갱신할 수 있습니다. 1~5마리의 편성도 저장할 수 있습니다.
3. **배틀**에서 저장한 파티와 싱글·더블 형식을 골라 선출을 준비합니다. 6마리 구성, 종·지닌물건 중복, 해당 M-D 형식의 엔진 검사를 통과하면 선출할 수 있습니다.

샘플과 파티는 동일한 브라우저 주소의 IndexedDB에 저장됩니다. 사이트 데이터를 지우면 저장한 내용도 삭제됩니다.

## 도감·기술

**도감·기술**에서 포켓몬과 기술을 한국어·일본어·영어 이름으로 찾거나 포켓몬을 도감 번호로 찾습니다. 포켓몬 상세에서 습득 기술로 이동하고, 기술 상세에서 해당 기술을 배우는 포켓몬으로 돌아갈 수 있습니다. 검색과 샘플 편집기는 같은 M-D 습득 목록을 사용합니다.

이름은 PokéAPI `5787c89`의 이름 CSV를 수록 범위로 추려 사용합니다. 기술 수치는 브라우저의 챔피언스 엔진에서 가져오며, 효과 설명은 해당 엔진의 기술 요약을 한국어로 표시합니다. 기존 샘플과 파티에 저장된 영어 지닌물건 이름도 불러올 때 한국어로 표시합니다. [포켓몬 이름 원본](https://github.com/PokeAPI/pokeapi/blob/5787c890a4d0650e4c624bf1d17e5e7286b4500c/data/v2/csv/pokemon_species_names.csv) [기술 이름 원본](https://github.com/PokeAPI/pokeapi/blob/5787c890a4d0650e4c624bf1d17e5e7286b4500c/data/v2/csv/move_names.csv) [지닌물건 이름 원본](https://github.com/PokeAPI/pokeapi/blob/5787c890a4d0650e4c624bf1d17e5e7286b4500c/data/v2/csv/item_names.csv) [PokéAPI 라이선스](public/licenses/pokeapi.txt)

브라우저 Worker는 `@pkmn/sim@0.11.2`에 `@pkmn/mods@0.11.2`의 챔피언스 M-D 형식을 등록합니다. 고정된 테스트 편성으로 검증했으며, 전체 참가 목록과 효과의 공식 게임 대조는 [상세설계서](docs/상세설계서_배틀엔진·모드_20261209_v0.2.md)의 수용 테스트 범위에 남아 있습니다.

## 브라우저 테스트

Playwright로 프로덕션 빌드에서 자동 검증과 싱글·더블 경기 조작을 확인합니다. 설치된 Chrome을 사용하려면 `PLAYWRIGHT_CHANNEL` 환경 변수를 `chrome`으로 설정하고 브라우저 설치 단계를 건너뜁니다.

```sh
npx playwright install chromium
npm run test:browser
```

## Showdown 원본 대조

원본 비교에는 [Showdown `59d1ddf`](https://github.com/smogon/pokemon-showdown/tree/59d1ddf8aa3d01bb54ad3a5a0721b8543f5ceeb4)와 [Smogon 데미지 계산기](https://github.com/smogon/damage-calc)의 `@smogon/calc@0.12.0` 챔피언스 모드를 사용합니다.

1. 앱 폴더 밖에 Showdown을 복제합니다. `git checkout 59d1ddf8aa3d01bb54ad3a5a0721b8543f5ceeb4`로 버전을 고정하고 그 폴더에서 `npm ci --ignore-scripts`와 `node build`를 실행합니다.
2. 앱 폴더에서 `npm run verify:champions -- <Showdown/dist/sim/index.js 경로>`를 실행합니다. 경로에 공백이 있으면 따옴표로 감쌉니다.

기본 데미지 사례에서 두 형식의 엔진 값은 128 HP였고 계산기 범위는 110–132 HP였습니다. 현재 브라우저 Worker는 압축 전 약 7.5 MB이며, 엔진 패키지의 디버그용 `eval`에서 번들러 경고가 발생합니다.
