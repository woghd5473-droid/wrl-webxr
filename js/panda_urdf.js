/**
 * Franka Emika Panda URDF 로더 (A-Frame / Three.js window.THREE 호환)
 * - 외부 ESM/번들러 충돌 없이 브라우저 내장 DOMParser로 URDF XML을 직접 파싱
 * - 삼각형 OBJ 메쉬를 THREE.BufferGeometry로 변환해 2단 관절 계층(Origin -> Axis) 구성
 */
(function (global) {
  'use strict';

  /**
   * 공백으로 구분된 숫자 문자열(예: "0 0 0.333")을 숫자 배열로 변환
   */
  function parseVec(str, fallback) {
    if (!str) return fallback.slice();
    const parts = str.trim().split(/\s+/).map(Number);
    return parts.length === 3 && parts.every((n) => !Number.isNaN(n)) ? parts : fallback.slice();
  }

  /**
   * 경량 Wavefront OBJ 파서 (v, vn, 삼각형 f 지원)
   */
  function parseOBJ(text) {
    const rawV = [];
    const rawVN = [];
    const outPositions = [];
    const outNormals = [];
    let hasNormals = false;

    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line[0] === '#') continue;

      if (line.startsWith('v ')) {
        const p = line.split(/\s+/);
        rawV.push(parseFloat(p[1]), parseFloat(p[2]), parseFloat(p[3]));
      } else if (line.startsWith('vn ')) {
        const p = line.split(/\s+/);
        rawVN.push(parseFloat(p[1]), parseFloat(p[2]), parseFloat(p[3]));
      } else if (line.startsWith('f ')) {
        const parts = line.split(/\s+/).slice(1);
        // 다각형이 들어오더라도 팬(fan) 삼각분할로 안전하게 처리
        for (let t = 1; t + 1 < parts.length; t++) {
          const tri = [parts[0], parts[t], parts[t + 1]];
          for (let k = 0; k < 3; k++) {
            const idxParts = tri[k].split('/');
            let vIdx = parseInt(idxParts[0], 10);
            if (vIdx < 0) vIdx = rawV.length / 3 + vIdx;
            else vIdx -= 1;

            outPositions.push(
              rawV[vIdx * 3] || 0,
              rawV[vIdx * 3 + 1] || 0,
              rawV[vIdx * 3 + 2] || 0
            );

            if (idxParts.length >= 3 && idxParts[2] !== '') {
              let vnIdx = parseInt(idxParts[2], 10);
              if (vnIdx < 0) vnIdx = rawVN.length / 3 + vnIdx;
              else vnIdx -= 1;
              outNormals.push(
                rawVN[vnIdx * 3] || 0,
                rawVN[vnIdx * 3 + 1] || 0,
                rawVN[vnIdx * 3 + 2] || 1
              );
              hasNormals = true;
            }
          }
        }
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(outPositions, 3));
    if (hasNormals && outNormals.length === outPositions.length) {
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(outNormals, 3));
    } else {
      geometry.computeVertexNormals();
    }
    return geometry;
  }

  /**
   * 링크별 Franka Panda 시그니처 재질 생성
   */
  function createLinkMaterial(linkName) {
    // 베이스와 손가락/손목 일부에 약간의 톤 차이를 주어 관절 경계가 선명하게 보이도록 설정
    if (linkName === 'panda_link0') {
      return new THREE.MeshStandardMaterial({ color: 0xdbe2ea, roughness: 0.45, metalness: 0.25 });
    }
    if (linkName === 'panda_hand') {
      return new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.35 });
    }
    if (linkName.includes('finger')) {
      return new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.35, metalness: 0.4 });
    }
    return new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.15 });
  }

  /**
   * 터널/무선 환경에서 간헐적 끊김을 견디기 위한 재시도 fetch 헬퍼
   */
  async function fetchTextWithRetry(url, maxRetries) {
    let lastErr = null;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
        return await res.text();
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 350 * attempt));
      }
    }
    throw lastErr;
  }

  /**
   * URDF XML을 불러와 Three.js 관절 계층과 메쉬를 조립
   * @param {string} urdfUrl - URDF 파일 경로 (예: "assets/panda/panda.urdf")
   * @param {string} assetBaseUrl - 메쉬 루트 디렉터리 (예: "assets/panda/")
   * @param {function} [onProgress] - 진행률 콜백 (loadedCount, totalCount)
   */
  async function loadPandaURDF(urdfUrl, assetBaseUrl, onProgress) {
    const xmlText = await fetchTextWithRetry(urdfUrl, 3);
    const xmlDoc = new DOMParser().parseFromString(xmlText, 'application/xml');

    const linkGroups = {};
    const visualSpecs = [];
    const uniqueMeshUrls = new Set();

    // URL에 ?hq=1 이 없으면 Quest 2 고속 로딩·고프레임을 위해 URDF의 경량 <collision> 메쉬(총 427KB) 우선 사용
    const useHighQuality = window.location.search.includes('hq=1');
    const primaryTag = useHighQuality ? 'visual' : 'collision';
    const fallbackTag = useHighQuality ? 'collision' : 'visual';

    // 1. 모든 <link> 노드 생성 및 메쉬 메타데이터 수집
    const linkEls = Array.from(xmlDoc.querySelectorAll('robot > link'));
    for (const linkEl of linkEls) {
      const name = linkEl.getAttribute('name');
      const group = new THREE.Group();
      group.name = name;
      linkGroups[name] = group;

      const geomParentEl = linkEl.querySelector(primaryTag) || linkEl.querySelector(fallbackTag);
      if (!geomParentEl) continue;

      const meshEl = geomParentEl.querySelector('geometry > mesh');
      if (!meshEl) continue;

      const rawFilename = meshEl.getAttribute('filename') || '';
      const relPath = rawFilename.replace(/^package:\/\//, '');
      const fullUrl = assetBaseUrl + relPath;

      const originEl = geomParentEl.querySelector('origin');
      const vXyz = parseVec(originEl && originEl.getAttribute('xyz'), [0, 0, 0]);
      const vRpy = parseVec(originEl && originEl.getAttribute('rpy'), [0, 0, 0]);

      uniqueMeshUrls.add(fullUrl);
      visualSpecs.push({ name, group, fullUrl, vXyz, vRpy });
    }

    // 무료 터널의 동시 연결 제한을 피하기 위해 최대 2개씩 배치 다운로드 + 자동 재시도
    const urlList = Array.from(uniqueMeshUrls);
    const geomCache = {};
    let loadedCount = 0;
    if (onProgress) onProgress(0, urlList.length);

    let nextIdx = 0;
    async function worker() {
      while (nextIdx < urlList.length) {
        const myIdx = nextIdx++;
        const url = urlList[myIdx];
        const objText = await fetchTextWithRetry(url, 3);
        geomCache[url] = parseOBJ(objText);
        loadedCount++;
        if (onProgress) onProgress(loadedCount, urlList.length);
      }
    }

    const workers = [worker(), worker()];
    await Promise.all(workers);

    // 다운로드 완료된 Geometry를 각 링크 그룹에 부착
    for (const spec of visualSpecs) {
      const mesh = new THREE.Mesh(geomCache[spec.fullUrl], createLinkMaterial(spec.name));
      mesh.position.set(spec.vXyz[0], spec.vXyz[1], spec.vXyz[2]);
      // URDF rpy(roll, pitch, yaw)는 Intrinsic Z-Y-X 회전 순서와 일치
      mesh.rotation.set(spec.vRpy[0], spec.vRpy[1], spec.vRpy[2], 'ZYX');
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      spec.group.add(mesh);
    }

    // 2. 모든 <joint> 파싱 및 부모-자식 2단 계층(Origin -> Axis -> ChildLink) 연결
    const jointEls = Array.from(xmlDoc.querySelectorAll('robot > joint'));
    const childLinkSet = new Set();
    const revoluteJoints = [];
    const fingerJoints = [];
    const jointMap = {};

    for (const jointEl of jointEls) {
      const name = jointEl.getAttribute('name');
      const type = jointEl.getAttribute('type');
      const parentName = jointEl.querySelector('parent').getAttribute('link');
      const childName = jointEl.querySelector('child').getAttribute('link');

      const parentGroup = linkGroups[parentName];
      const childGroup = linkGroups[childName];
      if (!parentGroup || !childGroup) continue;
      childLinkSet.add(childName);

      const originEl = jointEl.querySelector('origin');
      const xyz = parseVec(originEl && originEl.getAttribute('xyz'), [0, 0, 0]);
      const rpy = parseVec(originEl && originEl.getAttribute('rpy'), [0, 0, 0]);

      const axisEl = jointEl.querySelector('axis');
      const axisArr = parseVec(axisEl && axisEl.getAttribute('xyz'), [0, 0, 1]);
      const axisVec = new THREE.Vector3(axisArr[0], axisArr[1], axisArr[2]);
      if (axisVec.lengthSq() > 0) axisVec.normalize();

      // 고정 오프셋(origin)을 담당하는 그룹
      const originGroup = new THREE.Group();
      originGroup.name = `${name}_origin`;
      originGroup.position.set(xyz[0], xyz[1], xyz[2]);
      originGroup.rotation.set(rpy[0], rpy[1], rpy[2], 'ZYX');

      // 관절 변수(회전 또는 직선 이동)를 적용하는 그룹
      const axisGroup = new THREE.Group();
      axisGroup.name = `${name}_axis`;

      originGroup.add(axisGroup);
      axisGroup.add(childGroup);
      parentGroup.add(originGroup);

      // 관절 제한(안전 soft limit 우선, 없으면 hard limit 사용)
      const safetyEl = jointEl.querySelector('safety_controller');
      const limitEl = jointEl.querySelector('limit');
      const lower = safetyEl && safetyEl.getAttribute('soft_lower_limit') !== null
        ? parseFloat(safetyEl.getAttribute('soft_lower_limit'))
        : (limitEl ? parseFloat(limitEl.getAttribute('lower')) : -Math.PI);
      const upper = safetyEl && safetyEl.getAttribute('soft_upper_limit') !== null
        ? parseFloat(safetyEl.getAttribute('soft_upper_limit'))
        : (limitEl ? parseFloat(limitEl.getAttribute('upper')) : Math.PI);

      const jointInfo = {
        name,
        type,
        axis: axisVec,
        lower,
        upper,
        value: 0,
        originGroup,
        axisGroup,
        setValue(val) {
          const clamped = Math.max(this.lower, Math.min(this.upper, val));
          this.value = clamped;
          if (this.type === 'revolute') {
            this.axisGroup.quaternion.setFromAxisAngle(this.axis, clamped);
          } else if (this.type === 'prismatic') {
            this.axisGroup.position.copy(this.axis).multiplyScalar(clamped);
          }
        }
      };

      jointMap[name] = jointInfo;
      if (type === 'revolute') {
        revoluteJoints.push(jointInfo);
      } else if (type === 'prismatic') {
        fingerJoints.push(jointInfo);
      }
    }

    // 3. 루트 링크(panda_link0) 찾기 및 URDF(Z-up) -> Three.js(Y-up) 회전 컨테이너 구성
    const rootLinkName = Object.keys(linkGroups).find((n) => !childLinkSet.has(n)) || 'panda_link0';
    const root = new THREE.Group();
    root.name = 'panda_urdf_root';
    // URDF의 +Z(위)를 Three.js의 +Y(위)로 맞추기 위해 X축 기준 -90도 회전
    root.rotation.x = -Math.PI / 2;
    root.add(linkGroups[rootLinkName]);

    // Panda 표준 Home 자세 (특이점 회피 및 관절 제한 내부)
    const homeAngles = [0, -0.785, 0, -2.356, 0, 1.571, 0.785];

    const robot = {
      root,
      links: linkGroups,
      joints: revoluteJoints,
      fingerJoints,
      jointMap,
      homeAngles,
      // URDF에 정의된 손가락 사이 파지 중심(panda_grasptarget)을 End-Effector로 사용
      eeNode: linkGroups['panda_grasptarget'] || linkGroups['panda_hand'] || linkGroups['panda_link8'],

      setJointAngles(angles) {
        for (let i = 0; i < this.joints.length && i < angles.length; i++) {
          this.joints[i].setValue(angles[i]);
        }
        this.root.updateMatrixWorld(true);
      },

      getJointAngles() {
        return this.joints.map((j) => j.value);
      },

      setGripperWidth(halfWidth) {
        for (const fj of this.fingerJoints) {
          fj.setValue(halfWidth);
        }
        this.root.updateMatrixWorld(true);
      },

      getEEWorldPosition(outVec) {
        this.root.updateMatrixWorld(true);
        return this.eeNode.getWorldPosition(outVec || new THREE.Vector3());
      },

      worldToBase(worldVec, outVec) {
        this.root.updateMatrixWorld(true);
        const v = (outVec || new THREE.Vector3()).copy(worldVec);
        // root는 Z-up->Y-up 회전이 적용돼 있으므로 panda_link0 기준의 순수 URDF 좌표를 반환
        return this.links[rootLinkName].worldToLocal(v);
      }
    };

    // 초기 Home 자세 및 그리퍼 약간 벌림(0.032m) 적용
    robot.setJointAngles(homeAngles);
    robot.setGripperWidth(0.032);

    return robot;
  }

  global.PandaURDF = {
    loadPandaURDF
  };
})(window);
