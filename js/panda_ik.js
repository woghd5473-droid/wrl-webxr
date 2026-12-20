/**
 * Franka Emika Panda 7-DOF Position Inverse Kinematics Solver
 * - 방식: Geometric Position Jacobian + Damped Least Squares (DLS)
 * - 7자유도 여유 자유도(Redundancy) 안정화를 위해 약한 Home 자세 복원력(Null-space bias) 포함
 * - 매 반복마다 URDF 관절 제한(Joint Limits)을 적용하여 발산 및 비정상 꺾임 방지
 */
(function (global) {
  'use strict';

  /**
   * 3x3 대칭/일반 행렬의 역행렬 계산 (행 우선 9원소 배열)
   */
  function invert3x3(m) {
    const a00 = m[0], a01 = m[1], a02 = m[2];
    const a10 = m[3], a11 = m[4], a12 = m[5];
    const a20 = m[6], a21 = m[7], a22 = m[8];

    const c00 = a11 * a22 - a12 * a21;
    const c01 = -(a10 * a22 - a12 * a20);
    const c02 = a10 * a21 - a11 * a20;

    const det = a00 * c00 + a01 * c01 + a02 * c02;
    if (Math.abs(det) < 1e-12) return null;
    const invDet = 1.0 / det;

    return [
      c00 * invDet,
      -(a01 * a22 - a02 * a21) * invDet,
      (a01 * a12 - a02 * a11) * invDet,
      c01 * invDet,
      (a00 * a22 - a02 * a20) * invDet,
      -(a00 * a12 - a02 * a10) * invDet,
      c02 * invDet,
      -(a00 * a21 - a01 * a20) * invDet,
      (a00 * a11 - a01 * a10) * invDet
    ];
  }

  // GC(메모리 할당) 최소화를 위한 재사용 임시 벡터/쿼터니언
  const _eePos = new THREE.Vector3();
  const _jointPos = new THREE.Vector3();
  const _jointQuat = new THREE.Quaternion();
  const _axisWorld = new THREE.Vector3();
  const _rVec = new THREE.Vector3();
  const _colVec = new THREE.Vector3();
  const _errVec = new THREE.Vector3();

  /**
   * 7-DOF Position IK 풀이 (World 좌표계 기준)
   * @param {object} robot - PandaURDF.loadPandaURDF() 반환 객체
   * @param {THREE.Vector3} targetWorldPos - 목표 EE 위치 (World 좌표)
   * @param {object} [opts] - 반복 횟수, 감쇠 계수 등 옵션
   */
  function solvePositionIK(robot, targetWorldPos, opts) {
    const options = Object.assign(
      {
        maxIterations: 16,
        tolerance: 0.0005, // 0.5 mm 이하이면 조기 종료
        damping: 0.08,     // Damped Least Squares 감쇠 계수 (lambda)
        maxStepPos: 0.12,  // 한 반복당 최대 목표 스텝 크기 (m)
        maxDeltaQ: 0.2,    // 한 반복당 관절 최대 변화량 (rad)
        nullSpaceGain: 0.035 // 7-DOF 여유 자유도에서 Home 자세로 부드럽게 유도
      },
      opts || {}
    );

    const joints = robot.joints;
    const n = joints.length;
    const home = robot.homeAngles;
    const lambda2 = options.damping * options.damping;

    // 3 x n Jacobian 저장 배열 (J[row * n + col])
    const J = new Float64Array(3 * n);
    // 의사역행렬 J_pinv (n x 3)
    const Jpinv = new Float64Array(n * 3);
    const dq = new Float64Array(n);
    const dqNull = new Float64Array(n);

    let finalError = Infinity;
    let iter = 0;

    for (iter = 0; iter < options.maxIterations; iter++) {
      robot.root.updateMatrixWorld(true);
      robot.eeNode.getWorldPosition(_eePos);

      _errVec.subVectors(targetWorldPos, _eePos);
      finalError = _errVec.length();
      if (finalError < options.tolerance) {
        break;
      }

      // 목표가 멀 때 한 번에 너무 크게 뛰지 않도록 스텝 길이 제한
      let ex = _errVec.x;
      let ey = _errVec.y;
      let ez = _errVec.z;
      if (finalError > options.maxStepPos) {
        const s = options.maxStepPos / finalError;
        ex *= s;
        ey *= s;
        ez *= s;
      }

      // 1. Geometric Position Jacobian 계산: J_i = z_i x (p_ee - o_i)
      for (let i = 0; i < n; i++) {
        const jt = joints[i];
        jt.axisGroup.getWorldPosition(_jointPos);
        jt.axisGroup.getWorldQuaternion(_jointQuat);

        _axisWorld.copy(jt.axis).applyQuaternion(_jointQuat).normalize();
        _rVec.subVectors(_eePos, _jointPos);
        _colVec.crossVectors(_axisWorld, _rVec);

        J[0 * n + i] = _colVec.x;
        J[1 * n + i] = _colVec.y;
        J[2 * n + i] = _colVec.z;
      }

      // 2. A = J * J^T + lambda^2 * I (3x3)
      const A = [
        lambda2, 0, 0,
        0, lambda2, 0,
        0, 0, lambda2
      ];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          let sum = 0;
          for (let i = 0; i < n; i++) {
            sum += J[r * n + i] * J[c * n + i];
          }
          A[r * 3 + c] += sum;
        }
      }

      const Ainv = invert3x3(A);
      if (!Ainv) break;

      // 3. J_pinv = J^T * A^{-1} (n x 3)
      for (let i = 0; i < n; i++) {
        const j0 = J[0 * n + i];
        const j1 = J[1 * n + i];
        const j2 = J[2 * n + i];
        Jpinv[i * 3 + 0] = j0 * Ainv[0] + j1 * Ainv[3] + j2 * Ainv[6];
        Jpinv[i * 3 + 1] = j0 * Ainv[1] + j1 * Ainv[4] + j2 * Ainv[7];
        Jpinv[i * 3 + 2] = j0 * Ainv[2] + j1 * Ainv[5] + j2 * Ainv[8];
      }

      // 4. 주 작업(EE 위치 추종) 관절 변화량: dq = J_pinv * e
      for (let i = 0; i < n; i++) {
        dq[i] = Jpinv[i * 3 + 0] * ex + Jpinv[i * 3 + 1] * ey + Jpinv[i * 3 + 2] * ez;
      }

      // 5. Null-space posture 정규화: (I - J_pinv * J) * gain * (q_home - q)
      //    EE 위치 오차에 영향을 주지 않으면서 팔꿈치가 자연스러운 자세를 유지하도록 함
      if (options.nullSpaceGain > 0) {
        let jv0 = 0, jv1 = 0, jv2 = 0;
        for (let i = 0; i < n; i++) {
          const pref = options.nullSpaceGain * (home[i] - joints[i].value);
          dqNull[i] = pref;
          jv0 += J[0 * n + i] * pref;
          jv1 += J[1 * n + i] * pref;
          jv2 += J[2 * n + i] * pref;
        }
        for (let i = 0; i < n; i++) {
          const proj = Jpinv[i * 3 + 0] * jv0 + Jpinv[i * 3 + 1] * jv1 + Jpinv[i * 3 + 2] * jv2;
          dq[i] += dqNull[i] - proj;
        }
      }

      // 6. 관절 변화량 제한 및 관절각 갱신 (URDF soft limit 자동 클램핑)
      for (let i = 0; i < n; i++) {
        const step = Math.max(-options.maxDeltaQ, Math.min(options.maxDeltaQ, dq[i]));
        joints[i].setValue(joints[i].value + step);
      }
    }

    robot.root.updateMatrixWorld(true);
    robot.eeNode.getWorldPosition(_eePos);
    finalError = _eePos.distanceTo(targetWorldPos);

    return {
      converged: finalError < options.tolerance,
      error: finalError,
      iterations: iter
    };
  }

  global.PandaIK = {
    solvePositionIK
  };
})(window);
