# Phase 1.0 세션 인계

기준일은 2026-12-11 (JST)이다.

## 완료한 작업

- 작업 시작 전 로컬 `main`과 원격 `main`이 MVP 기준 커밋 `c0f232a`에서 일치했고, 기존 인계 문서나 집에서 작업한 별도 브랜치가 확인되지 않았다.
- MVP 문서 5건을 `docs/00_MVP/`로 옮기고 문서 링크를 확인했다. Phase 1.0 작업 순서와 운영 방식은 [Phase 1.0 개발 계획](README.md)에 기록했다.
- 로컬·원격 `dev`에는 문서 구조 변경 커밋 `69671f4`가 반영되어 있다. 첫 작업 브랜치 `fix/damage-preview-weather`는 이 `dev`를 기준으로 한다.
- 날씨부정이 활성화된 쾌청 조건에서 미리보기 39~47 HP와 배틀 엔진 26~31 HP의 차이를 재현했다. [데미지 미리보기 오차 수정 기획서 v0.1](01_damage-preview/기획서_데미지미리보기오차수정_20261211_v0.1.md)에 재현 결과를 기록했다.
- 독립 검수 F-01~F-07을 [기획서 v0.2](01_damage-preview/기획서_데미지미리보기오차수정_20261211_v0.2.md)에 반영했다. 수용 6건, 부분 수용 1건이며 상태는 Draft(사용자 승인 대기)다. 엔진에서 쾌청·메가진화·무효화 상태 전환을 재현했고 기존 엔진·브라우저 회귀 테스트 7건이 통과했다.

## 다른 PC에서 이어서 작업하기

저장소에서 작업 트리와 로컬 브랜치를 먼저 확인한 뒤 원격을 가져온다. 사용 환경의 로컬 브랜치가 앞서거나 갈라져 있으면 변경 커밋을 확인하고 보존한다.

```sh
git status --short --branch
git fetch origin
git branch -vv
```

로컬에 작업 브랜치가 없으면 아래 명령으로 원격 작업 브랜치를 추적한다.

```sh
git switch --track origin/fix/damage-preview-weather
```

이미 로컬 작업 브랜치가 있으면 커밋을 비교한다. 로컬이 원격과 같거나 뒤처져 있고 작업 트리가 깨끗하면 아래 명령으로 이어서 작업한다.

```sh
git log --oneline --left-right fix/damage-preview-weather...origin/fix/damage-preview-weather
git switch fix/damage-preview-weather
git pull --ff-only origin fix/damage-preview-weather
```

## 다음 작업

1. 기획서 v0.2의 검수 대응과 잔존 확인 사항을 함께 검토하고 사용자 승인을 받는다.
2. 기획을 확정한 뒤 같은 항목 폴더에 설계서 초안을 작성하고 검수한다. 설계 검수 완료 후 작업 브랜치에서 구현한다.
3. 첫 항목을 끝낸 다음 도감의 한국어 기술 효과 설명, 저장 데이터 삭제 안내 순으로 각 항목의 기획을 시작한다.
