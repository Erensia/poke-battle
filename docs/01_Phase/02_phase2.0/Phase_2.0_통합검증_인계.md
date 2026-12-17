# Phase 2.0 통합 검증 인계

2026-12-17 기준. 각 후보의 실행과 `dev` 통합 실행은 별도로 기록한다. Phase 종료는 별도 판정한다. [Phase 진행 상태](README.md#작업-상태)

| 작업 | 구현 검증 후보 | 당시 수용 결과와 현 상태 | 재사용 증적 |
|---|---|---|---|
| P2-01 | `8b54dd9` | 수용 4/4, 체크리스트 21/21, Chrome 92/92 · CLOSED | [구현보고서](01_battle-field-and-labels/구현보고서_배틀배치및포켓몬표기_20261214.md) · [저장 호환성](01_battle-field-and-labels/evidence/storage-compatibility.json) |
| P2-02 | `7ea4724` | 표시 기반 최종 검수 PASS, Chrome 131/131, 추적표 PASS 24·공개 단계 PENDING 4 · 표시 기반 CLOSED | [구현보고서 v0.3](02_pokemon-sprites/구현보고서_PokéAPI스프라이트표시기반_20261215_v0.3.md) · [재검증 증적](02_pokemon-sprites/evidence/p2-02-ir-validation.json) |
| P2-03 | `3bfc728` | 최종 검수 PASS, Chrome 139/139 · CLOSED | [구현보고서 v0.2](03_battle-ui/구현보고서_배틀UI개선_20261215_v0.2.md) · [재검증 증적](03_battle-ui/evidence/p2-03-ir-validation.json) |
| P2-04 | `7ea2911` · v0.1 증적 보존 `f4b291a` | 독립 구현 검수 **PASS** · 7/7 CLOSED · Critical·Major·미해결 Minor 각 0건 · 승인 후보 Chrome 150/150 PASS · `dev` 병합 `fcca71d` | [구현보고서 v0.2](04_menu-ui/구현보고서_메뉴UI개선_20261217_v0.2.md) · [원본 색인](04_menu-ui/evidence/p2-04-validation.json) · [보완 색인](04_menu-ui/evidence/ir/sha256-index.json) |

## 통합 후보에서 보호할 계약

- **P2-01**은 싱글·더블 필드의 좌우·상하 정렬, 행/카드 폭, 더블 슬롯 순서 및 빈 슬롯, 비중첩과 가로 넘침을 검증한다. 저장 호환성의 동일 오리진과 실제 자산 응답 대조를 재사용한다.
- **P2-02**는 폼·방향 표시와 대체, 공개 전 상대 폼 경계, 출처 안내를 검증한다. 이전 후보의 빈 목록과 외부 요청 0건 증적을 보존한다. 통합 후보에서는 376폼·752방향의 조사 목록 일치, 실제 요청 경로의 고정 리비전과 매니페스트 일치, CSP의 다른 리비전 차단을 검증한다.
- **P2-03**은 배틀의 42rem, 960px·38rem 동시 충족, 3:2·1rem, 선출과 행동·분석·포커스 계약을 검증한다. `P203_BASELINE_URL` 조건부 3건을 포함한다.
- **P2-04**는 네 메뉴의 폭과 포커스, 편집·저장·정산·동일 오리진 호환성을 검증한다. N-04-03 사이트 데이터 삭제를 재사용하고, 포커스 윤곽과 간격의 CSS 선언 2px를 유지한다. 검증된 Chrome 125% 샘플 이름 입력의 계산값 1.6/1.6 CSS px만 가시성·대비·입력 유지·키보드 조작 확인을 전제로 예외 적용한다.

## dev 통합 검증 결과

- 비교 기준 `693957a2e77d436c103a4943cc87a6b25fb6e651`, 통합 검증 후보 `e8b3c98ad5a5e74e03d49f695719acf688da7ded`. Node 24.18.0의 TypeScript 검사와 Vite 프로덕션 빌드 PASS.
- Chrome 159.0.8154.107 1워커에서 150/150 PASS. 실패·스킵·Flaky·재시도 각 0건. 기준 빌드를 연결하여 P2-03 조건부 비교와 P2-04 동일 오리진 저장 호환성·명령 대조를 포함했다. 로컬 실행 JSON은 `test-results/dev-integration-regression.json`에 있다.
- 기존 배틀 Worker SHA-256 `ca611b631b148fd69e0ae000ad1e098cc0f979e447da7dc46fb66c33996dcfce` 일치. 배포 목록의 752개 키와 경로가 조사 CSV와 일치하고 다른 리비전의 CSS·srcset·preload 이미지 요청은 CSP에서 차단됐다. 실제 이미지 표시 확인 범위는 [세션 인계](session_handoff.md#p2-04와-스프라이트의-dev-통합)에 기록했다.

## 잔존 상태와 운영 항목

| 항목 | 후속 조건 |
|---|---|
| CSP 채널 표기 · P203-IR-S02 | P2-02 원본 이벤트와 기존 집계를 보존한다. 이전 증적의 CSS와 srcset 채널 표기는 URL의 `?css`·`?srcset` 접미사를 기준으로 읽는다. 통합 테스트는 각 요소를 순서대로 추가하고 URL까지 일치하는 CSP 이벤트를 채널에 연결한다. |
| 실제 스프라이트 · DD-03 T-24 | 사용자 지시로 `dev`에서 미리보기와 동일한 외부 참조를 활성화했다. 전수 시각 판정, 권리자 이용 허락 확인(0/376), 문의 경로와 T-24 공개 수용은 잔존 항목이다. |
| 원격 `dev` 통합 | P2-04 작업 이력을 `dev`에 병합했다. 원격 게시 대상은 `origin/dev`이며 저장소의 `vercel.json`이 `git.deploymentEnabled.dev`를 `false`로 설정한다. |

통합 실행에서는 대상 SHA·단계·환경·수용 ID·테스트명·관측값·판정·원본 위치를 새 색인에 남긴다. P2-04의 종료와 Phase 전체 종료는 각각의 조건으로 확인한다. [Phase 종료 기준](README.md#페이즈-종료-기준)
