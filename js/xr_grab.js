/**
 * Meta Quest 2 WebXR 컨트롤러 인터랙션 모듈 (v5)
 * - 선택(Selection):
 *     1) 목표 구 근처(0.25m 이내)에서 버튼 -> Direct Grab
 *     2) 멀리서 레이저로 목표 구를 겨냥하고 버튼 -> Remote Grab (허공 오작동 방지)
 * - 조작(Manipulation — Direct/Remote 통일):
 *     잡은 순간의 Grab Offset을 유지한 채 컨트롤러 3D 이동량 그대로 추종
 *     target = startTarget + scale * (currentHand - startHand)
 *     -> 조이스틱 없이 팔의 앞/뒤/상/하/좌/우 움직임만으로 깊이까지 직관적으로 제어
 * - 잡지 않은 상태에서 엄지 조이스틱 좌/우 톡 -> 로봇 중심 45도 시점 공전 (Orbit Snap Turn)
 * - A/X 버튼: 로봇 Home 자세 리셋
 * - B/Y 버튼: Scaled Manipulation 배율 순환 (1.0x -> 0.5x 정밀 -> 2.0x 확장)
 */
(function (global) {
  'use strict';

  const DIRECT_GRAB_RADIUS = 0.25; // 직접 잡기 인식 반경 (m)
  const REMOTE_HIT_RADIUS = 0.12;  // 원거리 레이저 히트 반경 (m)
  const MAX_RAY_DIST = 2.50;       // 원거리 레이 최대 인식 거리 (m)
  const DEFAULT_RAY_LEN = 2.20;    // 대기 시 레이저 시각화 길이 (m)
  const SNAP_THRESHOLD = 0.65;     // 조이스틱 좌/우 스냅 회전 임계값
  const SNAP_RESET = 0.30;         // 스냅 회전 재입력 중립 임계값
  const SCALE_PRESETS = [1.0, 0.5, 2.0];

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

    const state = {
      activeHand: null,
      activeButton: null,       // 'grip' | 'trigger'
      grabType: 'none',         // 'none' | 'direct' | 'remote'
      scaleIdx: 0,
      scale: SCALE_PRESETS[0],
      grabStartHandPos: new THREE.Vector3(),
      grabStartTargetPos: new THREE.Vector3(),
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
    const _localEnd = new THREE.Vector3();

    const hands = [leftHandEl, rightHandEl].filter(Boolean);
    const rayLines = new Map();
    const prevBtnState = new Map();
    hands.forEach((h) => {
      prevBtnState.set(h, { trigger: false, grip: false, ax: false, by: false, snapLatched: false });
    });

    // 각 컨트롤러 앞쪽으로 뻗는 조준 레이저 선 생성
    hands.forEach((handEl) => {
      const positions = new Float32Array([0, 0, 0, 0, 0, -DEFAULT_RAY_LEN]);
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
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

    function setLineLocalEnd(line, x, y, z) {
      const posAttr = line.geometry.attributes.position;
      posAttr.array[3] = x;
      posAttr.array[4] = y;
      posAttr.array[5] = z;
      posAttr.needsUpdate = true;
    }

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
          scale: state.scale
        });
      }
    }

    /**
     * 자동 전환 원버튼 Grab:
     * 1순위) 구 근처(0.25m 이내) -> Direct Grab
     * 2순위) 레이저 조준 히트    -> Remote Grab
     * 두 모드 모두 잡은 순간의 Grab Offset을 기준으로 3D 평행이동 제어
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
        state.grabStartHandPos.copy(_handPos);
        state.grabStartTargetPos.copy(_targetPos);
        notifyState();
      }
    }

    function stopGrab(handEl, buttonKind) {
      if (state.activeHand !== handEl) return;
      if (buttonKind && state.activeButton && state.activeButton !== buttonKind) return;
      state.activeHand = null;
      state.activeButton = null;
      state.grabType = 'none';
      notifyState();
    }

    function cycleScale() {
      state.scaleIdx = (state.scaleIdx + 1) % SCALE_PRESETS.length;
      state.scale = SCALE_PRESETS[state.scaleIdx];
      // 배율 전환 시 현재 손·목표 위치를 새 기준점으로 재설정해 튐(Snapping) 방지
      if (state.activeHand && state.grabType !== 'none') {
        getHandRay(state.activeHand, state.grabStartHandPos, _rayDir);
        targetEl.object3D.getWorldPosition(state.grabStartTargetPos);
      }
      notifyState();
    }

    function handleOrbitSnapInput(handEl, stickX) {
      const prev = prevBtnState.get(handEl);
      if (!prev) return;
      if (!prev.snapLatched && Math.abs(stickX) > SNAP_THRESHOLD) {
        prev.snapLatched = true;
        if (onOrbitSnap) onOrbitSnap(stickX > 0 ? 1 : -1);
      } else if (prev.snapLatched && Math.abs(stickX) < SNAP_RESET) {
        prev.snapLatched = false;
      }
    }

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
        if (!evt.detail || state.grabType !== 'none') return;
        const x = typeof evt.detail.x === 'number' ? evt.detail.x : 0;
        handleOrbitSnapInput(handEl, x);
      });

      handEl.addEventListener('abuttondown', () => onReset && onReset());
      handEl.addEventListener('xbuttondown', () => onReset && onReset());
      handEl.addEventListener('bbuttondown', cycleScale);
      handEl.addEventListener('ybuttondown', cycleScale);
    });

    /**
     * WebXR Gamepad(xr-standard) 직접 폴링 백업
     * buttons[0]=Trigger, buttons[1]=Grip, buttons[4]=A/X, buttons[5]=B/Y, axes[2]=Stick X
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
        if (byNow && !prev.by) cycleScale();

        if (state.grabType === 'none' && gp.axes && gp.axes.length >= 3) {
          handleOrbitSnapInput(handEl, gp.axes[2]);
        }

        prev.trigger = trigNow;
        prev.grip = gripNow;
        prev.ax = axNow;
        prev.by = byNow;
      });
    }

    function update() {
      pollGamepads();
      targetEl.object3D.getWorldPosition(_targetPos);

      // 1. 잡고 있는 상태: Direct/Remote 모두 Grab Offset + Scaled Manipulation으로 3D 평행이동
      if (state.activeHand && state.grabType !== 'none') {
        getHandRay(state.activeHand, _handPos, _rayDir);

        _delta.subVectors(_handPos, state.grabStartHandPos).multiplyScalar(state.scale);
        targetEl.object3D.position.copy(state.grabStartTargetPos).add(_delta);

        if (clampTargetPos) {
          clampTargetPos(targetEl.object3D.position);
        }

        // 클램핑 후 실제 목표 구 위치로 Remote 연결선 업데이트
        targetEl.object3D.getWorldPosition(_targetPos);
        rayLines.forEach((line, hEl) => {
          const isAct = hEl === state.activeHand;
          if (isAct && state.grabType === 'remote') {
            // 원거리 잡기 중에는 컨트롤러에서 목표 구까지 연결선으로 표시
            _localEnd.copy(_targetPos);
            hEl.object3D.worldToLocal(_localEnd);
            setLineLocalEnd(line, _localEnd.x, _localEnd.y, _localEnd.z);
            line.material.color.setHex(0x22c55e);
            line.material.opacity = 0.95;
          } else {
            setLineLocalEnd(line, 0, 0, -DEFAULT_RAY_LEN);
            line.material.color.setHex(0x38bdf8);
            line.material.opacity = 0.25;
          }
        });

        return {
          grabbing: true,
          hovering: true,
          grabType: state.grabType,
          scale: state.scale
        };
      }

      // 2. 대기 상태: 기본 직선 레이저 복원 및 호버(선택 가능) 판정
      let anyDirect = false;
      let anyRemote = false;

      hands.forEach((handEl) => {
        // 컨트롤러가 실제로 연결되어 visible 상태일 때만 호버/레이 판정 (PC 미연결 컨트롤러 오감지 방지)
        if (!handEl.object3D.visible) return;
        getHandRay(handEl, _handPos, _rayDir);
        const dist = _handPos.distanceTo(_targetPos);
        const directHit = dist <= DIRECT_GRAB_RADIUS;
        const remoteHit = intersectRayWithTarget(_handPos, _rayDir, _targetPos, REMOTE_HIT_RADIUS) !== null;

        if (directHit) anyDirect = true;
        if (remoteHit) anyRemote = true;

        const line = rayLines.get(handEl);
        if (line) {
          setLineLocalEnd(line, 0, 0, -DEFAULT_RAY_LEN);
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
