/**
 * Meta Quest 2 WebXR 컨트롤러 인터랙션 모듈 (v4)
 * - 자동 전환 원버튼 Grab (중지 Grip 또는 검지 Trigger 중 편한 버튼 하나 사용):
 *     1) 목표 구 근처(0.25m 이내) -> Direct Grab (손 3D 위치 그대로 추종 + Grab Offset)
 *     2) 멀리서 레이저 조준       -> Remote Grab (+ 엄지 조이스틱 상/하로 앞뒤 깊이 조절)
 * - 잡지 않은 상태에서 엄지 조이스틱 좌/우 톡 -> 로봇 중심 45도 시점 공전 (Orbit Snap Turn, 정지 경계 탈출 방지)
 * - A/X 버튼: 로봇 Home 자세 리셋
 * - B/Y 버튼: 조작 배율(Scaled Manipulation: 1.0x <-> 0.5x 정밀 모드) 토글
 */
(function (global) {
  'use strict';

  const DIRECT_GRAB_RADIUS = 0.25; // 직접 잡기 인식 반경 (m)
  const REMOTE_HIT_RADIUS = 0.12;  // 원거리 레이저 히트 반경 (m)
  const MIN_RAY_DIST = 0.25;       // 원거리 레이 최소 깊이 (m)
  const MAX_RAY_DIST = 2.50;       // 원거리 레이 최대 깊이 (m)
  const DEPTH_SPEED = 0.9;         // 조이스틱 깊이 조절 속도 (m/s)
  const SNAP_THRESHOLD = 0.65;     // 조이스틱 좌/우 스냅 회전 입력 임계값
  const SNAP_RESET = 0.30;         // 스냅 회전 재입력을 위한 중립 복귀 임계값

  function createXRGrabController(config) {
    const {
      targetEl,
      leftHandEl,
      rightHandEl,
      clampTargetPos,
      onReset,
      onModeChange,
      onOrbitSnap,
      onGrabStateChange
    } = config;

    // 현재 활성 잡기 상태 (한 번에 한 손, 한 버튼이 제어)
    const state = {
      activeHand: null,        // leftHandEl 또는 rightHandEl
      activeButton: null,      // 'grip' 또는 'trigger' (누른 그 버튼을 뗄 때 해제)
      grabType: 'none',        // 'none' | 'direct' | 'remote'
      scale: 1.0,              // 조작 배율 (1.0x 기본, 0.5x 정밀 모드)
      stickY: 0,               // Remote Grab 시 깊이 조절용 조이스틱 Y (-1 ~ +1)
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
    const prevBtnState = new Map();
    hands.forEach((h) => {
      prevBtnState.set(h, { trigger: false, grip: false, ax: false, by: false, snapLatched: false });
    });

    // 각 컨트롤러 앞쪽으로 뻗는 얇은 조준 레이저 선 생성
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

    function getHandRay(handEl, outOrigin, outDir) {
      handEl.object3D.updateMatrixWorld(true);
      handEl.object3D.getWorldPosition(outOrigin);
      handEl.object3D.getWorldQuaternion(_handQuat);
      outDir.set(0, 0, -1).applyQuaternion(_handQuat).normalize();
    }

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

    /**
     * 자동 전환 원버튼 Grab:
     * 1순위) 컨트롤러가 구 근처(DIRECT_GRAB_RADIUS)이면 -> Direct Grab
     * 2순위) 레이저가 구를 겨냥하고 있으면              -> Remote Grab
     */
    function tryHybridGrab(handEl, buttonKind) {
      if (state.grabType !== 'none') return;

      getHandRay(handEl, _handPos, _rayDir);
      targetEl.object3D.getWorldPosition(_targetPos);

      const dist = _handPos.distanceTo(_targetPos);
      if (dist <= DIRECT_GRAB_RADIUS) {
        if (onModeChange) onModeChange('ik');
        state.activeHand = handEl;
        state.activeButton = buttonKind;
        state.grabType = 'direct';
        state.grabStartHandPos.copy(_handPos);
        state.grabStartTargetPos.copy(_targetPos);
        notifyState();
        return;
      }

      const hitT = intersectRayWithTarget(_handPos, _rayDir, _targetPos, REMOTE_HIT_RADIUS);
      if (hitT !== null) {
        if (onModeChange) onModeChange('ik');
        state.activeHand = handEl;
        state.activeButton = buttonKind;
        state.grabType = 'remote';
        state.rayDistance = Math.max(MIN_RAY_DIST, Math.min(MAX_RAY_DIST, hitT));
        _rayPoint.copy(_handPos).addScaledVector(_rayDir, state.rayDistance);
        state.remoteOffset.subVectors(_targetPos, _rayPoint);
        notifyState();
      }
    }

    function stopGrab(handEl, buttonKind) {
      if (state.activeHand !== handEl) return;
      if (buttonKind && state.activeButton && state.activeButton !== buttonKind) return;
      state.activeHand = null;
      state.activeButton = null;
      state.grabType = 'none';
      state.stickY = 0;
      notifyState();
    }

    function toggleScale() {
      state.scale = state.scale === 1.0 ? 0.5 : 1.0;
      if (state.activeHand && state.grabType === 'direct') {
        getHandRay(state.activeHand, state.grabStartHandPos, _rayDir);
        targetEl.object3D.getWorldPosition(state.grabStartTargetPos);
      }
      notifyState();
    }

    // 이벤트 바인딩 (Grip / Trigger 모두 자동 전환 원버튼으로 동일하게 동작)
    hands.forEach((handEl) => {
      const onGripDown = () => tryHybridGrab(handEl, 'grip');
      const onGripUp = () => stopGrab(handEl, 'grip');
      handEl.addEventListener('gripdown', onGripDown);
      handEl.addEventListener('gripup', onGripUp);
      handEl.addEventListener('squeezestart', onGripDown);
      handEl.addEventListener('squeezeend', onGripUp);

      const onTriggerDown = () => tryHybridGrab(handEl, 'trigger');
      const onTriggerUp = () => stopGrab(handEl, 'trigger');
      handEl.addEventListener('triggerdown', onTriggerDown);
      handEl.addEventListener('triggerup', onTriggerUp);
      handEl.addEventListener('selectstart', onTriggerDown);
      handEl.addEventListener('selectend', onTriggerUp);

      handEl.addEventListener('thumbstickmoved', (evt) => {
        if (!evt.detail) return;
        const x = typeof evt.detail.x === 'number' ? evt.detail.x : 0;
        const y = typeof evt.detail.y === 'number' ? evt.detail.y : 0;

        if (state.activeHand === handEl && state.grabType === 'remote') {
          state.stickY = Math.abs(y) > 0.12 ? y : 0;
        } else if (state.grabType === 'none') {
          handleOrbitSnapInput(handEl, x);
        }
      });

      handEl.addEventListener('abuttondown', () => onReset && onReset());
      handEl.addEventListener('xbuttondown', () => onReset && onReset());
      handEl.addEventListener('bbuttondown', toggleScale);
      handEl.addEventListener('ybuttondown', toggleScale);
    });

    /**
     * 구를 잡지 않은 상태에서 조이스틱 좌/우로 로봇 주위 45도 스냅 공전
     */
    function handleOrbitSnapInput(handEl, stickX) {
      const prev = prevBtnState.get(handEl);
      if (!prev) return;
      if (!prev.snapLatched && Math.abs(stickX) > SNAP_THRESHOLD) {
        prev.snapLatched = true;
        if (onOrbitSnap) {
          onOrbitSnap(stickX > 0 ? 1 : -1);
        }
      } else if (prev.snapLatched && Math.abs(stickX) < SNAP_RESET) {
        prev.snapLatched = false;
      }
    }

    /**
     * WebXR Gamepad(xr-standard) 직접 폴링 백업
     * buttons[0]=Trigger, buttons[1]=Grip, buttons[4]=A/X, buttons[5]=B/Y, axes[2]=X, axes[3]=Y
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

        if (gripNow && !prev.grip && state.grabType === 'none') tryHybridGrab(handEl, 'grip');
        if (!gripNow && prev.grip && state.activeHand === handEl && state.activeButton === 'grip') stopGrab(handEl, 'grip');

        if (trigNow && !prev.trigger && state.grabType === 'none') tryHybridGrab(handEl, 'trigger');
        if (!trigNow && prev.trigger && state.activeHand === handEl && state.activeButton === 'trigger') stopGrab(handEl, 'trigger');

        if (axNow && !prev.ax && onReset) onReset();
        if (byNow && !prev.by) toggleScale();

        if (gp.axes && gp.axes.length >= 4) {
          const sx = gp.axes[2];
          const sy = gp.axes[3];
          if (state.activeHand === handEl && state.grabType === 'remote') {
            state.stickY = Math.abs(sy) > 0.12 ? sy : 0;
          } else if (state.grabType === 'none') {
            handleOrbitSnapInput(handEl, sx);
          }
        }

        prev.trigger = trigNow;
        prev.grip = gripNow;
        prev.ax = axNow;
        prev.by = byNow;
      });
    }

    function update(dtSec) {
      pollGamepads();
      targetEl.object3D.getWorldPosition(_targetPos);

      if (state.activeHand && state.grabType !== 'none') {
        getHandRay(state.activeHand, _handPos, _rayDir);

        if (state.grabType === 'direct') {
          _delta.subVectors(_handPos, state.grabStartHandPos).multiplyScalar(state.scale);
          targetEl.object3D.position.copy(state.grabStartTargetPos).add(_delta);
        } else if (state.grabType === 'remote') {
          if (state.stickY !== 0) {
            const step = -state.stickY * DEPTH_SPEED * state.scale * dtSec;
            state.rayDistance = Math.max(MIN_RAY_DIST, Math.min(MAX_RAY_DIST, state.rayDistance + step));
          }
          _rayPoint.copy(_handPos).addScaledVector(_rayDir, state.rayDistance);
          targetEl.object3D.position.copy(_rayPoint).add(state.remoteOffset);
        }

        if (clampTargetPos) {
          clampTargetPos(targetEl.object3D.position);
        }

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
        hoverMode: anyDirect ? 'direct' : anyRemote ? 'remote' : 'none',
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
