# WRL WebXR Robot Manipulation & Inverse Kinematics

Meta Quest 2 및 PC 웹 브라우저에서 **Franka Emika Panda (7-DOF)** 가상 로봇의 End-Effector(EE)를 선택·이동시키고, 실시간 Inverse Kinematics(IK)로 관절이 목표 위치를 추종하도록 구현한 WebXR 프로젝트입니다.

## 바로 실행하기 (GitHub Pages)

- **프로젝트 홈 (런처):** https://woghd5473-droid.github.io/wrl-webxr/
- **Franka Emika Panda 7-DOF WebXR IK 데모:** https://woghd5473-droid.github.io/wrl-webxr/panda_ik.html
- **Step 2-A (2-DOF 로봇 팔 FK 검증):** https://woghd5473-droid.github.io/wrl-webxr/step2_fk.html
- **Step 1 (기본 A-Frame 3D 장면):** https://woghd5473-droid.github.io/wrl-webxr/step1_hello.html

---

## 주요 기능

- **클라이언트 중심 실행 구조:** 웹 서버는 정적 파일(HTML, JS, URDF, OBJ)만 제공하고, 컨트롤러 입력·IK 계산·렌더링은 모두 브라우저(Quest Browser / PC)에서 실시간 실행
- **Franka Emika Panda URDF 로더 (`js/panda_urdf.js`):** URDF XML 직접 파싱, `Z-up → Y-up` 좌표 변환, `origin → axis` 2단 관절 계층, URDF `soft_limit` 적용
- **7-DOF Position IK (`js/panda_ik.js`):** Geometric Position Jacobian + Damped Least Squares(DLS) + Null-space Home 자세 보정 + 관절 제한 클램핑
- **WebXR 컨트롤러 인터랙션 (`js/xr_grab.js`):**
  - **자동 전환 원버튼 (그립 / 트리거):** 근접(`0.25m` 이내) 시 `Direct Grab`, 원거리 레이저 조준 시 `Remote Grab`
  - **Grab Offset 3D 평행이동:** 잡은 순간의 상대 위치를 유지하여 Snapping 없이 팔 움직임만으로 3D(깊이 포함) 제어
  - **Scaled Manipulation (`B`/`Y` 버튼):** 조작 배율 `1.0x → 0.5x(정밀) → 2.0x(확장)` 순환
  - **360° 시점 이동 (미파지 시 조이스틱 좌/우):** 로봇 중심 `45°` 스냅 공전 (`Orbit Snap Turn`)
  - **Home 자세 리셋 (`A`/`X` 버튼)** 및 VR 3D 공중 상태/오차 정보판

---

## 조작법 요약

### PC 브라우저
- **주황색 구 클릭 + 드래그:** EE 목표 이동
- **`Q` / `E` 키** *(또는 마우스 휠 / `Shift + 드래그`)*: 앞·뒤 깊이 이동
- **빈 공간 드래그 / `WASD`:** 카메라 회전 및 이동
- **왼쪽 HUD:** IK 드래그 모드 ↔ FK 수동 슬라이더 전환, Home 리셋, Base 기준 좌표 및 오차(`mm`) 확인

### Meta Quest 2 (VR 모드)
- **중지 그립(Grip) 또는 검지 트리거(Trigger):** 구 근처에서 누르면 직접 잡기, 멀리서 레이저로 겨냥해 누르면 원거리 잡기
- **잡은 상태 팔 이동:** 3D 전 방향(깊이 포함) 조작
- **안 잡은 상태 조이스틱 좌/우:** 로봇 주위 `45°` 시점 이동
- **`A` / `X` 버튼:** Home 자세 리셋
- **`B` / `Y` 버튼:** 조작 배율 전환 (`1.0x / 0.5x / 2.0x`)

---

## 폴더 구성

```text
.
├── index.html          # 단계별 실행 런처
├── panda_ik.html       # 메인 Franka Panda 7-DOF WebXR IK 데모
├── step2_fk.html       # 2-DOF 로봇 팔 FK 수치 검증
├── step1_hello.html    # 기본 A-Frame 3D 장면
├── js/
│   ├── panda_urdf.js   # URDF XML 파서 + OBJ 로더 + 2단 관절 계층
│   ├── panda_ik.js     # 7-DOF Jacobian DLS IK 솔버
│   └── xr_grab.js      # Quest 2 Direct/Remote Grab + Orbit + Scale 모듈
├── assets/panda/       # Franka Emika Panda URDF 및 visual/collision OBJ 메쉬
├── scripts/
│   └── dev_server.py   # 로컬 개발용 gzip + 멀티스레드 HTTP 서버
└── docs/
    └── PROGRESS.md     # 프로젝트 진행 및 트러블슈팅 기록
```
