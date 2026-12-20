"use strict";

const byId = id => document.getElementById(id);
const scene = document.querySelector("a-scene");
const q1 = byId("q1");
const q2 = byId("q2");
const presets = document.querySelectorAll("[data-pose]");

// 1. 링크 길이는 각각 1 m다. 0°에서 +Y를 향하고, +90°에서 왼쪽을 향한다.
// 장면의 관절 값이나 EE 위치를 사용하지 않고 슬라이더 입력만으로 검산한다.
function forwardKinematics(shoulderDeg, elbowDeg) {
  const toRad = Math.PI / 180;
  const upper = shoulderDeg * toRad;
  const lower = (shoulderDeg + elbowDeg) * toRad;
  return new THREE.Vector3(
    -Math.sin(upper) - Math.sin(lower),
     Math.cos(upper) + Math.cos(lower),
    -2
  );
}

// 2. 각 관절에는 자신의 상대각만 지정한다. 부모의 회전은 Three.js가 누적한다.
function moveArm(shoulderDeg, elbowDeg) {
  byId("joint1").setAttribute("rotation", { x: 0, y: 0, z: shoulderDeg });
  byId("joint2").setAttribute("rotation", { x: 0, y: 0, z: elbowDeg });
  return byId("ee").object3D.getWorldPosition(new THREE.Vector3());
}

// 화면에 표시할 때만 반올림하고, 0에 가까운 값이 -0.000으로 보이지 않게 한다.
function format(value) {
  return Math.abs(value) < 0.0005 ? "0.000" : value.toFixed(3);
}

function showPosition(rowId, point) {
  point.toArray().forEach((value, i) => {
    byId(rowId).cells[i + 1].textContent = format(value);
  });
}

// 3. 각도를 바꿀 때마다 실제 장면과 삼각함수 결과의 거리(m)를 비교한다.
function update() {
  const shoulder = q1.valueAsNumber;
  const elbow = q2.valueAsNumber;
  const actual = moveArm(shoulder, elbow);
  const expected = forwardKinematics(shoulder, elbow);
  const distance = actual.distanceTo(expected);
  const matches = distance <= 1e-6;

  byId("v1").value = shoulder + "°";
  byId("v2").value = elbow + "°";
  byId("angle").textContent = shoulder + "° " + (elbow < 0 ? "− " : "+ ") +
    Math.abs(elbow) + "° = " + (shoulder + elbow) + "°";
  const elbowWorld = byId("joint2").object3D.getWorldPosition(new THREE.Vector3());
  byId("elbowPosition").textContent = "(" + elbowWorld.toArray().map(format).join(", ") + ") m";
  showPosition("actual", actual);
  showPosition("expected", expected);
  byId("result").textContent = matches ? "✓  FK 일치" : "FK 불일치";
  byId("result").parentElement.dataset.match = matches;
  byId("error").textContent = "거리 오차 " +
    (distance < 1e-6 ? "< 0.001" : (distance * 1000).toPrecision(5)) + " mm";

  // 5 m 폭 정면도에서 1 m는 20%다. 화면의 세로 좌표는 아래가 양수다.
  const marker = byId("marker");
  marker.style.left = (50 + 20 * actual.x) + "%";
  marker.style.top = (50 - 20 * actual.y) + "%";
  // 아래팔이 세로면 옆에, 가로면 위에 이름을 붙인다.
  const vertical = Math.abs(actual.y - elbowWorld.y) > 0.7;
  marker.classList.toggle("side", vertical);
  for (const button of presets) {
    button.setAttribute("aria-pressed", button.dataset.pose === [shoulder, elbow].join(","));
  }
}

function start() {
  update();
  document.querySelector("fieldset").disabled = false;
  byId("loading").hidden = true;
  byId("marker").hidden = false;
  q1.addEventListener("input", update);
  q2.addEventListener("input", update);
  for (const button of presets) {
    button.addEventListener("click", () => {
      [q1.value, q2.value] = button.dataset.pose.split(",");
      update();
    });
  }
}

// A-Frame이 모델과 카메라를 준비한 후에만 좌표를 읽는다.
if (!window.AFRAME) {
  byId("loading").textContent = "A-Frame을 불러오지 못했어요. 인터넷 연결을 확인한 뒤 새로고침하세요.";
} else if (scene.renderStarted) {
  start();
} else {
  scene.addEventListener("renderstart", start, { once: true });
  setTimeout(() => {
    if (!byId("loading").hidden) {
      byId("loading").textContent = "3D 장면을 시작하지 못했어요. WebGL 지원 여부를 확인하세요.";
    }
  }, 10000);
}
