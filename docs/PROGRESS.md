# WRL WebXR 프로젝트 공유 진도 및 학습 노트

> **사용 목적:** 「프로젝트 구현 채팅」과 「기초공부(3D Graphics / WebXR / Robot Kinematics) 채팅」 사이의 컨텍스트를 공유하기 위한 중앙 노트입니다.  
> **작성 원칙:** 실제로 구현·검증하거나 이해를 확인한 내용만 완료(`[x]`)로 기록합니다.

---

## 1. 프로젝트 개요 및 주요 결정 사항

- **프로젝트:** WebXR 기반 7자유도 로봇 매니퓰레이터의 인터랙티브 제어 시스템 구현
- **수행 기간:** 2026-11-27 ~ 2027-01-21 (예정, 8주)
- **프로젝트 폴더:** `C:\Users\woghd\.gemini\antigravity\scratch\wrl-webxr-robot-ik`
- **제출된 계획서:** `docs/WRL_WebXR_Project_Plan_조재홍.pdf` (2026-11-25 제출 완료)

### 확정된 기술 방향
- **실행 구조:** Meta Quest 2 독립형 브라우저(Quest Browser) 중심의 클라이언트 측 실시간 실행
- **대상 로봇:** Franka Emika Panda (7-DOF, 우선 검토) — 공개된 URDF 파일 로딩 확정 (초기 FK/IK 검증은 단순 2~3자유도 모델로 선행)
- **물리 시뮬레이션:** 기구학 중심 과제이므로 MuJoCo 등 물리 엔진은 필수 범위에서 제외
- **기능 범위:** 필수(위치 기반 IK 및 EE 직접 조작 MVP) / 선택(Remote Grab, Scaled Manipulation)

### 미확정 사항 (교수님과 진행 중 확인 필요)
- 최종 로봇 모델 및 자유도 확정 여부
- IK 알고리즘의 구체적인 방식 (사전 학습·비교 후 선정)
- EE 자세(orientation) 제어 포함 여부
- 최종 산출물 형식 및 평가 기준

---

## 2. 프로젝트 구현 진도 (프로젝트 채팅 관리)

- [x] **계획서 작성 및 제출:** 아키텍처 구조도 정리, 2주 단위 4단계 로드맵 작성, PDF 제출 완료 (2026-11-25)
- [x] **Step 0 — Quest 2 기기 세팅:** 초기 페어링, Wi-Fi 연결, 컨트롤러 건전지 디버깅, `aframe.io` VR 진입 체험 (2026-12-01)
- [x] **Step 1-A — 첫 번째 PC 3D 장면:** `index.html` 작성, Python 로컬 웹 서버(`http://localhost:8000`) 실행, A-Frame Inspector(`Ctrl + Alt + I`) 확인 (2026-12-01)
- [x] **Step 1-B — Quest 2 VR 접속:** GitHub Pages 영구 HTTPS 배포(`https://woghd5473-droid.github.io/wrl-webxr/`) 완료 및 Quest 2 VR 진입·Panda 모델 표시 확인 (2026-12-20)
- [x] **Step 2-A — 단순 모델 FK 검증 (PC)** — `fk.html`에서 2-DOF 관절각 슬라이더, 팔꿈치·EE World Position, 삼각함수 FK 비교를 구현하고 PC 브라우저에서 확인 (2026-12-18)
- [x] **Step 2-B — Panda URDF 로딩:** `assets/panda/`(공개 `panda.urdf` + 10개 `.obj` 메쉬)와 `js/panda_urdf.js`(URDF XML 파싱, Z-up→Y-up 변환, 2단 관절 계층) 구현 및 PC 브라우저 표시 확인 (2026-12-20)
- [x] **Step 3 — 기본 IK 구현 (PC):** `js/panda_ik.js`(7-DOF Geometric Position Jacobian + Damped Least Squares + Null-space Home 보정 + URDF soft limit) 및 `panda_ik.html` PC 드래그 제어 구현·확인 (2026-12-20)
- [x] **Step 4 — XR 컨트롤러 인터랙션:** `js/xr_grab.js` 구현 및 Quest 2 실기 검증 완료(중지 Grip Direct Grab, 검지 Trigger Remote Grab + 조이스틱 깊이 조절, Grab Offset, Scaled Manipulation 1.0x/0.5x, A/X 리셋, VR 3D 정보판) (2026-12-20)
- [x] **Step 5 — 통합 제어 및 안정화 (MVP):** GitHub Pages 영구 HTTPS 배포(`https://woghd5473-droid.github.io/wrl-webxr/`), 고화질 `visual` 메쉬 복원, WebXR `tick` 루프 및 `oculus-touch-controls` 수정 후 Quest 2 실기에서 7-DOF 실시간 IK 추종 확인 (2026-12-20)
- [ ] **Step 6 — 선택 기능 고도화 및 최종 정리:** 버튼 UX 튜닝, 오차 측정, 한계(자기 충돌 미반영 등) 분석 및 중간·최종 보고 정리

---

## 3. 학습 및 이해 완료 목록

### 프로젝트 채팅에서 기초 이해 확인 완료
- 웹 서버 vs 웹 브라우저, 로컬 웹 서버(`localhost`, `python -m http.server 8000`)
- HTML / CSS / JavaScript 역할 및 API 개념
- `A-Frame → Three.js → WebGL → GPU` 렌더링 경로 및 `WebXR`(XR 기기 I/O) 역할 분리
- A-Frame Component 및 A-Frame Inspector(`Ctrl + Alt + I`)
- WebXR / Three.js / A-Frame의 **Y-up 오른손 좌표계**(`+X` 우, `+Y` 위, `-Z` 앞, 단위: m)
- Interaction Logic 개념 및 **Grab Offset** 원리 (1차원 수치 계산 확인 완료)
- Coordinate Transformation(XR 월드 ↔ Robot Base) 직관 및 **URDF** 개념
- 오른손 법칙(Right-Hand Rule) 기반 3D 축 회전 방향, `<a-entity>` vs Component 관계, 겉모습(Visual) vs 기구학 뼈대(Joint Entity) 분리
- 부모-자식 계층의 **Local Position vs World Position** 구분 및 2-DOF FK 회전·이동 누적 원리 (90°/90° 수치 계산 검증 완료)

### 기초공부 채팅에서 심화 학습 완료
- *(아직 본격 학습 전 — 기초공부 채팅에서 학습을 마치면 여기에 항목을 추가)*

---

## 4. 채팅 간 연결 큐 (필요 개념 ↔ 실습 검증)

### 프로젝트 채팅 → 기초공부 채팅 *(구현에서 곧 필요해질 이론)*
1. **3D 회전 표현 기초:** Euler Angles, Rotation Matrix, Quaternion의 차이와 쓰임새
2. **좌표 변환 & 동차변환행렬(Homogeneous Transformation Matrix):** World / Local / Robot Base 좌표계 연결 및 Z-up(URDF) ↔ Y-up(Three.js) 변환
3. **Forward Kinematics (FK):** 부모-자식 관절 계층과 링크 변환의 곱으로 EE 위치 구하기
4. **Inverse Kinematics (IK) 개요:** 다관절 로봇에서 목표 위치로부터 관절각을 푸는 수치적/반복 기반 접근 직관

### 기초공부 채팅 → 프로젝트 채팅 *(이론 학습 후 코드로 검증할 항목)*
- *(기초공부 채팅에서 이론 정리 후 여기에 추가)*

---

## 5. 주요 작업 및 문제 해결 기록

### 2026-11-25 — 프로젝트 수행 계획서 완성 및 제출
- **해결한 문제:** 클라이언트 중심 실행 구조와 로봇 제어 6단계 데이터 흐름을 하나의 구조도로 통합하고, 초기 단계에서 미확정된 IK 알고리즘 표현을 학습·비교 방향으로 완화.
- **결과:** 4페이지 분량 PDF(`docs/WRL_WebXR_Project_Plan_조재홍.pdf`) 생성 및 교수님께 제출 완료.

### 2026-12-01 — Quest 2 초기 세팅 디버깅 및 첫 번째 로컬 3D 장면 확인
- **발생한 문제:** 스마트폰 앱에서는 헤드셋·Wi-Fi·컨트롤러가 연결된 것처럼 표시되었으나, HMD가 `oculus.com/pairing` 코드 화면에서 넘어가지 않고 컨트롤러가 반응하지 않음.
- **원인 분석 및 해결:**
  1. 초기 페어링 시 Wi-Fi 미연결 확인 및 연결.
  2. 앱에 표시된 배터리 잔량(30%/20%)은 이전 캐시였고, 실제 컨트롤러 단독 LED/진동 테스트로 **AA 건전지 방전** 확인 → 건전지 교체 후 즉시 해결.
- **구현 및 확인:** `index.html` 작성 후 `python -m http.server 8000`으로 PC 브라우저(`http://localhost:8000`)에서 빨간 상자·바닥 렌더링 및 `Ctrl + Alt + I` Inspector 동작 확인.

### 2026-12-17 ~ 12-18 — HTTPS 터널 확인 및 부모-자식 계층·FK 원리 학습
- **환경 확인:** PC에 `Python 3.9.12`, `git`, `ssh` 설치 확인 (`node`, `cloudflared`, `ngrok`, `openssl`, `adb` 미설치). `python -m http.server 8000` + `ssh -R 80:localhost:8000 nokey@localhost.run`으로 무료 HTTPS 터널 정상 생성 확인.
- **보류 사유:** Quest 2 배터리 부족으로 HMD 실제 접속(Step 1-B)은 충전 후로 보류하고, 중간보고 일정이 빠듯해 PC에서 바로 Step 2(2-DOF FK → Panda URDF) 구현을 먼저 진행하기로 결정.
- **학습 내용:** `<a-entity>`와 Component 구조, 오른손 법칙 축 회전, Visual(`a-cylinder`)과 Joint(`a-entity`) 분리, Local vs World Position 및 부모 좌표계 회전에 따른 자식 좌표 변환(FK) 학습.

### 2026-12-20 — Panda 7-DOF URDF + IK + Quest 2 WebXR 실기 검증 및 트러블슈팅
- **구현 내용:** `assets/panda/`(공개 `panda.urdf` + OBJ 메쉬), `js/panda_urdf.js`(XML 파싱 + Z-up→Y-up 변환), `js/panda_ik.js`(7-DOF Geometric Position Jacobian + DLS + Null-space Home 보정 + URDF soft limit), `js/xr_grab.js`(Direct/Remote Grab + 조이스틱 깊이 + Scaled Manipulation), `panda_ik.html` 구현.
- **트러블슈팅 1 (무료 터널 로딩 멈춤):** `localhost.run` 무료 티어 속도 제한과 무압축 10MB 메쉬 전송으로 `1/10`에서 중단됨 → GitHub Pages(`https://woghd5473-droid.github.io/wrl-webxr/`) 영구 배포로 해결하여 고화질 `visual` 메쉬도 고속 로딩 확인.
- **트러블슈팅 2 (VR 모드에서 조작 무반응):** `window.requestAnimationFrame()`은 WebXR `immersive-vr` 세션 진입 시 브라우저에 의해 정지됨 → A-Frame `tick()` 컴포넌트(`panda-ik-loop`)로 교체하여 `XRSession.requestAnimationFrame`에서 정상 실행.
- **트러블슈팅 3 (VR 컨트롤러 미표시):** A-Frame 1.6.0 실제 소스 검증 결과 `meta-touch-controls` 미포함(`oculus-touch-controls` 사용 필요) 확인 → 복원 + WebXR Gamepad 직접 폴링 백업 + `?v=3` 캐시 갱신으로 해결.
- **실기 확인 결과:** Quest 2에서 고화질 Panda 로봇의 7개 관절이 컨트롤러 조작에 따라 부드럽게 실시간 추종함을 확인. 단, 링크 간 자기 충돌(Self-Collision) 미반영으로 그리퍼가 팔 링크를 통과하는 한계 확인.

### 2026-12-22 — UX 고도화 (v4 ~ v5)
- **v4 개선:** 중지/검지 자동 전환 원버튼 Grab, 로봇 베이스 기둥 안전 반경(Keep-out Cylinder, r≥0.16m), 정지 경계 탈출 방지를 위한 로봇 중심 45° 시점 공전(`Orbit Snap Turn`) 및 3D 정보판 자동 회전 추가.
- **v5 개선:** 원거리 잡기(Remote Grab) 시 조이스틱 깊이 조작을 제거하고, **레이저로 선택 후 Grab Offset 기반 3D 평행이동**으로 Direct Grab과 조작 방식을 통일(팔 움직임만으로 깊이 제어 + 원거리 연결선 표시). Scaled Manipulation 배율도 `1.0x / 0.5x / 2.0x` 3단계로 확장.
- **v6~v7 버그 수정:** (v6) HMD 없는 PC 전체화면 `enter-vr` 시 `isPresenting` 구분으로 카메라 바닥 추락 및 미연결 컨트롤러 잔상 수정. (v7) PC 드래그 중 `Q/E`·휠·`Shift+드래그` 깊이 변경 시 원근 레이 교점 변화에 맞춰 `grabOffset`도 함께 재계산하도록 수정해 Snapping 제거.

### 2026-12-18 — Step 2-A · 2-DOF FK 구현 및 PC 브라우저 검증

- **파일** — `fk.html`에 어깨 → 팔꿈치 → EE 계층, `fk.js`에 관절 제어 및 검산, `fk.css`에 화면 스타일을 추가했다. 기존 `index.html`은 Step 1-B용으로 유지했다.
- **재실행** — 프로젝트 폴더에서 `python -m http.server 8001 --bind 127.0.0.1`을 실행하고 [FK 실습](http://127.0.0.1:8001/fk.html)을 연다. 기존 8000번 서버를 사용 중이라면 그 주소 뒤에 `/fk.html`을 붙인다. A-Frame 1.6.0은 기존과 같이 CDN에서 받는다.
- **설정** — 어깨는 (0, 0, −2) m에 고정하고 두 링크는 각각 로컬 +Y 방향으로 1 m씩 배치했다. 각 관절의 로컬 +Z축 회전을 도 단위로 입력한다. 삼각함수는 라디안으로 변환해 계산한다.
- **검증 방법** — `ee.object3D.getWorldPosition()`으로 읽은 장면의 좌표와 슬라이더 각도로 계산한 삼각함수 FK 좌표를 반올림 전에 비교했다. 아래 네 자세에서 두 값의 거리 차이는 모두 0.001 mm 미만이었다. 이 오차는 두 FK 계산의 차이이며 IK 추종 오차는 아직 측정하지 않았다.

| 어깨 / 팔꿈치 | 팔꿈치 World (m) | EE World (m) | 삼각함수 FK (m) |
|---|---|---|---|
| 0° / 0° | (0, 1, −2) | (0, 2, −2) | (0, 2, −2) |
| 90° / 0° | (−1, 0, −2) | (−2, 0, −2) | (−2, 0, −2) |
| 90° / 90° | (−1, 0, −2) | (−1, −1, −2) | (−1, −1, −2) |
| 30° / 45° | (−0.500, 0.866, −2) | (−1.466, 1.125, −2) | (−1.466, 1.125, −2) |

- **추가 확인** — 마우스 드래그와 키보드로 두 관절각을 바꿔 좌표가 갱신되는 것을 확인했다. 팔꿈치를 180°로 완전히 접으면 EE와 어깨가 겹쳐 가려지던 문제는 EE 표시를 앞에 그려 해결했다. 좌표는 그대로 유지된다.
- **학습 확인 대기** — 어깨 90°를 유지하고 팔꿈치를 0°에서 90°로 바꿀 때 아래팔 방향과 EE 좌표가 어떻게 바뀌는지 설명해 보기. PC 구현 검증과 사용자 이해 확인은 별개로 기록한다.
- **남은 항목** — Step 1-B의 Quest 2 실제 접속, Step 2-B의 Panda URDF 로딩·관절 제어, IK 및 XR 입력은 미검증이다.
