# 포켓몬 배틀 웹앱

AI 대전을 연습하고 배틀 중 데미지를 분석하는 웹앱입니다. [기획서와 MVP 범위](docs/기획서_포켓몬배틀웹앱_20261209_v0.2.md)

## M-D 연습 화면

Node.js 24에서 아래 명령을 실행하고 [로컬 개발 화면](http://127.0.0.1:5175)을 엽니다.

```sh
npm ci
npm run dev -- --host 127.0.0.1 --port 5175 --strictPort
```

- **싱글배틀**에서 준비된 6마리 중 3마리를 고른 뒤 기술, 교체, 메가진화를 선택할 수 있습니다. 연습 상대는 엔진의 기본 자동 선택을 사용합니다. 100턴 연습 규칙을 적용하며 진행 중인 경기는 현재 탭의 Worker에 보관합니다.
- **배틀 엔진 검증**에서 M-D 싱글·더블을 자동으로 완주합니다. 같은 시드의 경기 기록, 메가진화, 데미지 예시와 참가 제한 세 가지를 대조합니다. 재현 비교에서는 실행 시각을 기록하는 줄을 제외합니다.

브라우저 Worker는 `@pkmn/sim@0.11.2`에 `@pkmn/mods@0.11.2`의 챔피언스 M-D 형식을 등록합니다. 고정된 테스트 편성으로 검증했으며, 전체 참가 목록과 효과의 공식 게임 대조는 [상세설계서](docs/상세설계서_배틀엔진·모드_20261209_v0.2.md)의 수용 테스트 범위에 남아 있습니다.

## 브라우저 테스트

Playwright로 프로덕션 빌드에서 자동 검증과 싱글 경기 조작을 확인합니다. 설치된 Chrome을 사용하려면 `PLAYWRIGHT_CHANNEL` 환경 변수를 `chrome`으로 설정하고 브라우저 설치 단계를 건너뜁니다.

```sh
npx playwright install chromium
npm run test:browser
```

## Showdown 원본 대조

원본 비교에는 [Showdown `59d1ddf`](https://github.com/smogon/pokemon-showdown/tree/59d1ddf8aa3d01bb54ad3a5a0721b8543f5ceeb4)와 [Smogon 데미지 계산기](https://github.com/smogon/damage-calc)의 `@smogon/calc@0.12.0` 챔피언스 모드를 사용합니다.

1. 앱 폴더 밖에 Showdown을 복제합니다. `git checkout 59d1ddf8aa3d01bb54ad3a5a0721b8543f5ceeb4`로 버전을 고정하고 그 폴더에서 `npm ci --ignore-scripts`와 `node build`를 실행합니다.
2. 앱 폴더에서 `npm run verify:champions -- <Showdown/dist/sim/index.js 경로>`를 실행합니다. 경로에 공백이 있으면 따옴표로 감쌉니다.

기본 데미지 사례에서 두 형식의 엔진 값은 128 HP였고 계산기 범위는 110–132 HP였습니다. 현재 브라우저 Worker는 압축 전 약 7.5 MB이며, 엔진 패키지의 디버그용 `eval`에서 번들러 경고가 발생합니다.
