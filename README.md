# 포켓몬 배틀 웹앱

AI 대전을 연습하고 배틀 중 데미지를 분석하는 웹앱입니다. 현재 개발 브랜치에서는 [기획서](docs/기획서_포켓몬배틀웹앱_20261209_v0.2.md)의 1단계인 엔진 기술 검증을 진행합니다.

## 브라우저 검증

Node.js 24에서 아래 명령을 실행하고 Vite가 표시하는 주소를 엽니다. **검증 실행**을 누르면 Web Worker에서 9세대 싱글과 더블 테스트 경기를 실행합니다. 형식별로 동일한 시드의 경기 기록을 대조하고, 기본 공격의 엔진 데미지가 계산기 범위 안에 있는지 확인합니다.

```sh
npm ci
npm run dev
```

프로덕션 빌드의 Worker도 Playwright로 확인할 수 있습니다. PC에 설치된 Chrome을 쓰려면 `PLAYWRIGHT_CHANNEL` 환경 변수를 `chrome`으로 설정하고 브라우저 설치 단계를 건너뜁니다.

```sh
npx playwright install chromium
npm run test:browser
```

## 챔피언스 M-D 검증

2026-12-09 기준 `@pkmn/sim@0.11.2`에서 M-D 싱글·더블 형식을 찾을 수 없었습니다. M-D 검증에는 별도로 빌드한 [Showdown 원본 `59d1ddf`](https://github.com/smogon/pokemon-showdown/tree/59d1ddf8aa3d01bb54ad3a5a0721b8543f5ceeb4)와 [Smogon 데미지 계산기](https://github.com/smogon/damage-calc)의 `@smogon/calc@0.12.0` 챔피언스 모드를 사용합니다.

1. 앱 폴더 밖에 Showdown을 복제합니다. `git checkout 59d1ddf8aa3d01bb54ad3a5a0721b8543f5ceeb4`로 버전을 고정하고 그 폴더에서 `npm ci --ignore-scripts`와 `node build`를 실행합니다.
2. 앱 폴더에서 `npm run verify:champions -- <Showdown/dist/sim/index.js 경로>`를 실행합니다. 경로에 공백이 있으면 따옴표로 감쌉니다.

두 형식에서 각각 6마리 편성의 유효성, 싱글 3마리·더블 4마리 선출, 메가진화 폼 전환, 경기 종료, 동일 시드 재현을 확인했습니다. 재현 비교에서는 실행 시각을 기록하는 줄을 제외합니다. 기본 데미지 사례에서 두 형식의 엔진 값은 128 HP였고 계산기 범위는 110–132 HP였습니다. 이 결과는 고정된 구성과 시드 한 개를 사용합니다. UI의 메가진화 이미지 전환과 기술·특성·지닌물건별 예외 대조는 남아 있습니다.

브라우저 통합 후보를 확정하려면 M-D 경기를 프로덕션 Worker에서 재현해야 합니다. 현재 브라우저 검증용 Worker는 압축 전 약 7.1 MB이며, 엔진 패키지의 디버그용 `eval`에서 번들러 경고가 발생합니다. 엔진 도입 시 Worker에 필요한 모듈과 데이터만 포함할 수 있는지 확인합니다.
