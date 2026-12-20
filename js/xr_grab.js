/**
 * Meta Quest 2 WebXR 컨트롤러 인터랙션 모듈
 * - 중지 그립(Grip): 직접 잡기 (Direct Grab) — 컨트롤러 3D 위치 변화 그대로 추종 (+ Grab Offset)
 * - 검지 트리거(Trigger): 원거리 잡기 (Remote Grab) — 레이저 조준 + 엄지 조이스틱 위/아래로 깊이 조절
 * - A/X 버튼: 로봇 Home 자세 리셋
 * - B/Y 버튼: 조작 배율(Scaled Manipulation: 1.0x <-> 0.5x 정밀 모드) 토글
 */
(function (global) {
  'use strict';

  const DIRECT_GRAB_RADIUS = 0.25; // 직접 잡기 인식 반경 (m)
  const REMOTE_HIT_RADIUS = 0.12;  // 원거리 레이저 히트 반경 (m, 조준 여유 확보)
  const MIN_RAY_DIST = 0.25;       // 원거리 레이 최소 깊이 (m)
  const MAX_RAY_DIST = 2.50;       // 원거리 레이 최대 깊이 (m)
  const DEPTH_SPEED = 0.9;         // 조이스틱 깊이 조절 속도 (m/s)
  const MIN_TARGET_Y = 0.78;       // 테이블 윗면(0.75m) 충돌 방지 하한

  function createXRGrabController(config) {
    const {
      targetEl,
      leftHandEl,
      rightHandEl,
      onReset,
      onModeChange,
      onGrabStateChange
    } = config;

    // 현재 활성 잡기 상태 (한 번에 한 손이 제어)
    const state = {
      activeHand: null,        // leftHandEl 또는 rightHandEl
      grabType: 'none',        // 'none' | 'direct' | 'remote'
      scale: 1.0,              // 조작 배율 (1.0x 기본, 0.5x 정밀 모드)
      stickY: 0,               // 현재 활성 손의 조이스틱 상하 입력 (-1 ~ +1)
      rayDistance: 1.0,        // Remote Grab 시 레이 길이 (m)
      grabStartHandPos: new THREE.Vector3(),
      grabStartTargetPos: new THREE.Vector3(),
      remoteOffset: new THREE.Vector3(),
      isDirectHover: false,
      isRemoteHover: false
    };

    // 재사용 임시 벡터/쿼터니언 (GC 최소화)
    const _handPos = new THREE.Vector3();
    const _handQuat = new THREE.Quaternion();
    const _rayDir = new THREE.Vector3();
    const _targetPos = new THREE.Vector3();
    const _toTarget = new THREE.Vector3();
    const _rayPoint = new THREE.Vector3();
    const _delta = new THREE.Vector3();

    const hands = [leftHandEl, rightHandEl].filter(Boolean);
    const rayLines = new Map();
    // Gamepad 직접 폴링용 이전 프레임 버튼 상태 저장 (이벤트 누락 방지 이중 안전장치)
    const prevBtnState = new Map();
    hands.forEach((h) => {
      prevBtnState.set(h, { trigger: false, grip: false, ax: false, by: false });
    });

    // 각 컨트롤러 앞쪽으로 뻗는 얇은 조준 레이저 선 생성 (원거리 선택 시각화)
    hands.forEach((handEl) => {
      const geom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 0, -2.2)
      ]);
      const mat = new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.65
      });
      const line = new THREE.Line(geom, mat);
      line.name = 'xr-laser-line';
      handEl.object3D.add(line);
      rayLines.set(handEl, line);
    });

    /**
     * 컨트롤러의 World 위치와 앞쪽(-Z) 레이 단위벡터 계산
     */
    function getHandRay(handEl, outOrigin, outDir) {
      handEl.object3D.updateMatrixWorld(true);
      handEl.object3D.getWorldPosition(outOrigin);
      handEl.object3D.getWorldQuaternion(_handQuat);
      outDir.set(0, 0, -1).applyQuaternion(_handQuat).normalize();
    }

    /**
     * 레이(origin, dir)와 목표 구(targetPos, hitRadius)의 교차 판정
     * 교차하면 레이 위 최근접 거리 t (>0) 반환, 아니면 null
     */
    function intersectRayWithTarget(origin, dir, targetPos, hitRadius) {
      _toTarget.subVectors(targetPos, origin);
      const t = _toTarget.dot(dir);
      if (t < 0.05 || t > MAX_RAY_DIST) return null;
      _rayPoint.copy(origin).addScaledVector(dir, t);
      const perpDist = _rayPoint.distanceTo(targetPos);
      return perpDist <= hitRadius ? t : null;
    }

    function notifyState() {
      if (onGrabStateChange) {
        onGrabStateChange({
          grabType: state.grabType,
          scale: state.scale,
          rayDistance: state.rayDistance
        });
      }
    }

    function startDirectGrab(handEl) {
      getHandRay(handEl, _handPos, _rayDir);
      targetEl.object3D.getWorldPosition(_targetPos);
      const dist = _handPos.distanceTo(_targetPos);
      if (dist > DIRECT_GRAB_RADIUS) return;

      if (onModeChange) onModeChange('ik');
      state.activeHand = handEl;
      state.grabType = 'direct';
      state.grabStartHandPos.copy(_handPos);
      state.grabStartTargetPos.copy(_targetPos);
      notifyState();
    }

    function startRemoteGrab(handEl) {
      getHandRay(handEl, _handPos, _rayDir);
      targetEl.object3D.getWorldPosition(_targetPos);
      const hitT = intersectRayWithTarget(_handPos, _rayDir, _targetPos, REMOTE_HIT_RADIUS);
      if (hitT === null) return;

      if (onModeChange) onModeChange('ik');
      state.activeHand = handEl;
      state.grabType = 'remote';
      state.rayDistance = Math.max(MIN_RAY_DIST, Math.min(MAX_RAY_DIST, hitT));
      // 레이 위 교차점과 목표 구 중심 사이의 오프셋 저장 (원거리 Grab Offset -> Snapping 방지)
      _rayPoint.copy(_handPos).addScaledVector(_rayDir, state.rayDistance);
      state.remoteOffset.subVectors(_targetPos, _rayPoint);
      notifyState();
    }

    function stopGrab(handEl, expectedType) {
      if (state.activeHand !== handEl) return;
      if (expectedType && state.grabType !== expectedType) return;
      state.activeHand = null;
      state.grabType = 'none';
      state.stickY = 0;
      notifyState();
    }

    function toggleScale() {
      state.scale = state.scale === 1.0 ? 0.5 : 1.0;
      // 배율 전환 시 현재 손·목표 위치를 새 기준으로 재설정해 튐 방지
      if (state.activeHand && state.grabType === 'direct') {
        getHandRay(state.activeHand, state.grabStartHandPos, _rayDir);
        targetEl.object3D.getWorldPosition(state.grabStartTargetPos);
      }
      notifyState();
    }

    // 각 컨트롤러 버튼 이벤트 바인딩 (A-Frame 이벤트 + WebXR 표준 이벤트 이중 지원)
    hands.forEach((handEl) => {
      // 중지 그립(Grip) -> 직접 잡기 (Direct Grab)
      const onGripDown = () => startDirectGrab(handEl);
      const onGripUp = () => stopGrab(handEl, 'direct');
      handEl.addEventListener('gripdown', onGripDown);
      handEl.addEventListener('gripup', onGripUp);
      handEl.addEventListener('squeezestart', onGripDown);
      handEl.addEventListener('squeezeend', onGripUp);

      // 검지 트리거(Trigger) -> 원거리 잡기 (Remote Grab)
      const onTriggerDown = () => startRemoteGrab(handEl);
      const onTriggerUp = () => stopGrab(handEl, 'remote');
      handEl.addEventListener('triggerdown', onTriggerDown);
      handEl.addEventListener('triggerup', onTriggerUp);
      handEl.addEventListener('selectstart', onTriggerDown);
      handEl.addEventListener('selectend', onTriggerUp);

      // 엄지 조이스틱 -> Remote Grab 중 앞/뒤 깊이 조절
      handEl.addEventListener('thumbstickmoved', (evt) => {
        if (state.activeHand === handEl && state.grabType === 'remote') {
          const y = evt.detail && typeof evt.detail.y === 'number' ? evt.detail.y : 0;
          state.stickY = Math.abs(y) > 0.12 ? y : 0;
        }
      });

      // A / X 버튼 -> Home 자세 리셋
      handEl.addEventListener('abuttondown', () => onReset && onReset());
      handEl.addEventListener('xbuttondown', () => onReset && onReset());

      // B / Y 버튼 -> Scaled Manipulation 배율 토글 (1.0x <-> 0.5x 정밀 조작)
      handEl.addEventListener('bbuttondown', toggleScale);
      handEl.addEventListener('ybuttondown', toggleScale);
    });

    /**
     * WebXR Gamepad(xr-standard) 직접 폴링:
     * buttons[0]=Trigger, buttons[1]=Grip, buttons[4]=A/X, buttons[5]=B/Y, axes[3]=Thumbstick Y
     */
    function pollGamepads() {
      hands.forEach((handEl) => {
        const tc = handEl.components && handEl.components['tracked-controls'];
        const controller = tc && tc.controller;
        const gp = controller && controller.gamepad;
        if (!gp || !gp.buttons) return;

        const prev = prevBtnState.get(handEl);
        const trigNow = !!(gp.buttons[0] && (gp.buttons[0].pressed || gp.buttons[0].value > 0.5));
        const gripNow = !!(gp.buttons[1] && (gp.buttons[1].pressed || gp.buttons[1].value > 0.5));
        const axNow = !!(gp.buttons[4] && gp.buttons[4].pressed);
        const byNow = !!(gp.buttons[5] && gp.buttons[5].pressed);

        if (gripNow && !prev.grip && state.grabType === 'none') startDirectGrab(handEl);
        if (!gripNow && prev.grip && state.activeHand === handEl && state.grabType === 'direct') stopGrab(handEl, 'direct');

        if (trigNow && !prev.trigger && state.grabType === 'none') startRemoteGrab(handEl);
        if (!trigNow && prev.trigger && state.activeHand === handEl && state.grabType === 'remote') stopGrab(handEl, 'remote');

        if (axNow && !prev.ax && onReset) onReset();
        if (byNow && !prev.by) toggleScale();

        if (state.activeHand === handEl && state.grabType === 'remote' && gp.axes && gp.axes.length >= 4) {
          const y = gp.axes[3];
          state.stickY = Math.abs(y) > 0.12 ? y : 0;
        }

        prev.trigger = trigNow;
        prev.grip = gripNow;
        prev.ax = axNow;
        prev.by = byNow;
      });
    }

    /**
     * 매 프레임 호출하여 컨트롤러 움직임을 Target Sphere 위치에 반영
     * @param {number} dtSec - 이전 프레임과의 시간 차(초)
     * @returns {{ grabbing: boolean, hovering: boolean, grabType: string, scale: number }}
     */
    function update(dtSec) {
      pollGamepads();
      targetEl.object3D.getWorldPosition(_targetPos);

      // 1. 잡고 있는 상태라면 목표 구 위치 갱신
      if (state.activeHand && state.grabType !== 'none') {
        getHandRay(state.activeHand, _handPos, _rayDir);

        if (state.grabType === 'direct') {
          // Direct Grab + Grab Offset + Scaled Manipulation:
          // target = startTarget + scale * (currentHand - startHand)
          _delta.subVectors(_handPos, state.grabStartHandPos).multiplyScalar(state.scale);
          targetEl.object3D.position.copy(state.grabStartTargetPos).add(_delta);
        } else if (state.grabType === 'remote') {
          // 조이스틱 위(y < 0)로 밀면 멀어지고, 아래(y > 0)로 당기면 가까워짐
          if (state.stickY !== 0) {
            const step = -state.stickY * DEPTH_SPEED * state.scale * dtSec;
            state.rayDistance = Math.max(MIN_RAY_DIST, Math.min(MAX_RAY_DIST, state.rayDistance + step));
          }
          _rayPoint.copy(_handPos).addScaledVector(_rayDir, state.rayDistance);
          targetEl.object3D.position.copy(_rayPoint).add(state.remoteOffset);
        }

        if (targetEl.object3D.position.y < MIN_TARGET_Y) {
          targetEl.object3D.position.y = MIN_TARGET_Y;
        }

        // 활성 레이저 색상 강조
        rayLines.forEach((line, hEl) => {
          const isAct = hEl === state.activeHand;
          line.material.color.setHex(isAct && state.grabType === 'remote' ? 0x22c55e : 0x38bdf8);
          line.material.opacity = isAct && state.grabType === 'remote' ? 0.95 : 0.35;
        });

        return {
          grabbing: true,
          hovering: true,
          grabType: state.grabType,
          scale: state.scale
        };
      }

      // 2. 잡고 있지 않을 때 Direct/Remote 호버(조준) 여부 확인
      let anyDirect = false;
      let anyRemote = false;

      hands.forEach((handEl) => {
        getHandRay(handEl, _handPos, _rayDir);
        const dist = _handPos.distanceTo(_targetPos);
        const directHit = dist <= DIRECT_GRAB_RADIUS;
        const remoteHit = intersectRayWithTarget(_handPos, _rayDir, _targetPos, REMOTE_HIT_RADIUS) !== null;

        if (directHit) anyDirect = true;
        if (remoteHit) anyRemote = true;

        const line = rayLines.get(handEl);
        if (line) {
          if (directHit) {
            line.material.color.setHex(0xfacc15);
            line.material.opacity = 0.85;
          } else if (remoteHit) {
            line.material.color.setHex(0x06b6d4);
            line.material.opacity = 0.9;
          } else {
            line.material.color.setHex(0x94a3b8);
            line.material.opacity = 0.4;
          }
        }
      });

      state.isDirectHover = anyDirect;
      state.isRemoteHover = anyRemote;

      return {
        grabbing: false,
        hovering: anyDirect || anyRemote,
        grabType: 'none',
        scale: state.scale
      };
    }

    return {
      update,
      getState() {
        return { grabType: state.grabType, scale: state.scale };
      }
    };
  }

  global.XRGrab = {
    createXRGrabController
  };
})(window);
