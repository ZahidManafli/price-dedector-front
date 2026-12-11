// CheckilaMascot — admin-only 3D mascot + natural-language operational
// assistant. Wanders around the viewport on its own, and opens a chat panel
// on click that talks to POST /mascot/chat (services/mascotAgentService.js on
// the backend), which turns plain-language admin requests into real calls
// against the app's own REST API (price updates, Checkila Smart listing,
// etc.) and reports back what it did.
//
// The 3D model is built from plain Three.js primitives (no GLTF asset, no
// @react-three/fiber) — a stylized approximation of the mascot artwork, not a
// photoreal render. Requires the `three` package (not installed by this
// change — run `npm install three` before this renders).
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import * as THREE from 'three';
import { Send, X, Sparkles, Pin, PinOff, Trash2, ClipboardCopy, Check, ImageOff, ArrowUpRight } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { mascotAPI } from '../services/api';
import { findDewisoTemplateById, buildDewisoFullHtmlForTemplate } from '../utils/dewisoTemplates';
import { copyAddressToExtension } from '../utils/checkilaExtensionBridge';

const WIDGET_SIZE = 150;
const MARGIN = 16;
const PIN_STORAGE_KEY = 'checkila.mascot.pinned';

const DEFAULT_GREETING_MESSAGE = {
  role: 'assistant',
  content:
    'Salam! Mən Checkila-yam 👋 Real əməliyyatları sadə dillə sizin əvəzinizə icra edə bilərəm — nəyisə klikləmə yerinə sadəcə mənə yazın kifayətdir:\n\n' +
    '📦 Products — məhsul axtarmaq, Amazon/eBay qiymətini dəyişmək, marja (margin) və reklam faizi (ad rate) təyin etmək, yoxlama tənzimləmələrini aç/bağlamaq, yeni məhsul izləməyə qoşmaq, ASIN-i Checkila Smart ilə birbaşa eBay-ə list etmək və ya məhsulu silmək\n' +
    '🏷️ Listings — siyahıdakı qiyməti/stoku dəyişmək, reklam faizini və auto-stoku təyin etmək, donmuş (uzun müddət satılmayan) listingləri tapmaq, listingi silmək\n' +
    '🧾 Orders — sifarişi tapmaq (tarix aralığına görə də), alıcının məlumatlarını göstərmək (kopyalama düyməsi ilə), qalan mənfəəti, eBay ödənişini və Amazon xərcini, izləmə kodunu, hansı məhsulun neçə ədəd alındığını və açıq case/inquiry-ləri söyləmək\n' +
    '🚚 Tracking — izləmə yazısını tapıb detallarına baxmaq, manual izləmə kodu yaratmaq, kodu çevirmək, Amazon izləmə linkini təyin etmək, kodu eBay-ə göndərmək və ya izləməni silmək\n' +
    '🧩 Dewiso şablonları — Amazon linkindən seçdiyiniz şablonla hazır eBay HTML-i yaratmaq və bir kliklə kopyalamaq\n' +
    '🧮 Kalkulyator — "5 dollara aldığım məhsulu 4 faiz reklamla neçəyə satsam 1 dollar mənfəət qalar?" kimi fərziyə sualları\n\n' +
    'Məsələn: "B0C7BKZ883 ASIN-li məhsulun Amazon qiymətini 19.99 et" və ya "bu həftə neçə sifariş olub?" yaza bilərsiniz. Nə köməklik edim?',
};

// Shown to a logged-out landing-page visitor instead (see the `publicMode`
// prop below) — no capability list of real account actions, since there's no
// account yet and the public endpoint has no tools at all (see
// mascotAPI.publicChat/runPublicMascotChat on the backend).
const PUBLIC_GREETING_MESSAGE = {
  role: 'assistant',
  content:
    'Salam! Mən Checkila-nın dost canlısı 3D maskotuyam 👋 Checkila ilə bağlı suallarınıza — məsələn necə plan ala biləcəyinizə — cavab verə bilərəm. ' +
    'Hesabınızla bağlı məsələlər üçün (məhsul, sifariş, qiymət və s.) əvvəlcə daxil olmalısınız, orada sizə daha ətraflı kömək edə bilərəm. Nə bilmək istəyirsiniz?',
};

// ---------------------------------------------------------------------------
// 3D model — a small chibi-proportioned figure (big head, small body) rigged
// with shoulder-pivot arms so it can wave/dance, auto-framed by the camera
// (see fitCameraToObject) so proportions here never have to be hand-tuned
// against a fixed camera distance again.
// ---------------------------------------------------------------------------

const GRADIENT_VERTEX_SHADER = `
  varying vec3 vPos;
  varying vec3 vNormal;
  void main() {
    vPos = position;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GRADIENT_FRAGMENT_SHADER = `
  uniform vec3 colorTop;
  uniform vec3 colorBottom;
  uniform float minY;
  uniform float maxY;
  varying vec3 vPos;
  varying vec3 vNormal;
  void main() {
    float t = clamp((vPos.y - minY) / max(0.0001, (maxY - minY)), 0.0, 1.0);
    vec3 base = mix(colorBottom, colorTop, t);
    float lightAmt = clamp(dot(normalize(vNormal), normalize(vec3(0.45, 0.65, 1.0))) * 0.5 + 0.5, 0.0, 1.0);
    vec3 shaded = base * (0.4 + 0.75 * lightAmt);
    gl_FragColor = vec4(shaded, 1.0);
  }
`;

function gradientMaterial(colorTop, colorBottom, minY, maxY) {
  return new THREE.ShaderMaterial({
    uniforms: {
      colorTop: { value: new THREE.Color(colorTop) },
      colorBottom: { value: new THREE.Color(colorBottom) },
      minY: { value: minY },
      maxY: { value: maxY },
    },
    vertexShader: GRADIENT_VERTEX_SHADER,
    fragmentShader: GRADIENT_FRAGMENT_SHADER,
  });
}

// Builds one shoulder-pivoted arm: a Group placed AT the shoulder joint, with
// the upper-arm/forearm capsule and the hand both hanging below the pivot
// (local space) — so rotating the pivot swings the whole arm+hand naturally,
// the same way a real shoulder joint would, instead of each piece having to
// be re-positioned by hand for every pose.
function buildArm(side, armColor, handColor) {
  const pivot = new THREE.Group();
  const upperArm = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.1, 0.42, 6, 12),
    new THREE.MeshStandardMaterial({ color: armColor, roughness: 0.55 })
  );
  upperArm.position.y = -0.32;
  pivot.add(upperArm);

  const hand = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 16), new THREE.MeshStandardMaterial({ color: handColor, roughness: 0.5 }));
  hand.position.y = -0.62;
  pivot.add(hand);

  pivot.userData.restRotationZ = side * 0.22;
  pivot.rotation.z = pivot.userData.restRotationZ;
  return pivot;
}

// Same shoulder-pivot idea, at the hip — lets a leg swing forward/back (and,
// for the frontal camera here, kick out to the side) from a fixed joint
// instead of the whole leg mesh having to be re-positioned for each pose.
function buildLeg(legColor, shoeColor) {
  const pivot = new THREE.Group();
  const upperLeg = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.17, 0.3, 6, 12),
    new THREE.MeshStandardMaterial({ color: legColor, roughness: 0.6 })
  );
  upperLeg.position.y = -0.24;
  pivot.add(upperLeg);

  const shoe = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.17, 0.2, 6, 12),
    new THREE.MeshStandardMaterial({ color: shoeColor, roughness: 0.5 })
  );
  shoe.rotation.z = Math.PI / 2;
  shoe.position.set(0, -0.5, 0.08);
  pivot.add(shoe);

  return pivot;
}

function buildMascot() {
  const root = new THREE.Group();

  // --- Head -----------------------------------------------------------
  const headGroup = new THREE.Group();
  headGroup.position.y = 1.25;
  root.add(headGroup);

  const hoodMat = gradientMaterial('#3fc6ec', '#2fd17e', -1.05, 1.0);
  const hood = new THREE.Mesh(new THREE.SphereGeometry(1.0, 48, 48), hoodMat);
  hood.scale.set(1, 1.05, 0.78);
  headGroup.add(hood);

  // Dark face screen, pushed clearly in front of the hood's own front
  // surface so it's never occluded by it.
  const faceMat = new THREE.MeshStandardMaterial({ color: '#0b0b10', roughness: 0.2, metalness: 0.4 });
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.72, 48, 32), faceMat);
  face.scale.set(1, 1.08, 0.42);
  face.position.set(0, 0.02, 0.82);
  headGroup.add(face);

  const rimMat = new THREE.MeshStandardMaterial({ color: '#eef6ff', roughness: 0.4, metalness: 0.1 });
  const faceRim = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.03, 16, 48), rimMat);
  faceRim.scale.set(1, 1.08, 1);
  faceRim.position.set(0, 0.02, 0.82);
  headGroup.add(faceRim);

  // One matching pair of eyes (not one eye + a "wink" brow, which read as a
  // missing eye at small widget sizes) — both wrapped in eyeGroup so the
  // blink animation (see MascotScene) scales them together as one unit.
  const buildEyeball = () => {
    const eye = new THREE.Group();
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.15, 24, 24),
      new THREE.MeshStandardMaterial({ color: '#1f8dff', emissive: '#1f8dff', emissiveIntensity: 1.0, roughness: 0.25 })
    );
    eye.add(ball);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.065, 16, 16), new THREE.MeshStandardMaterial({ color: '#05101c' }));
    pupil.position.z = 0.1;
    eye.add(pupil);
    const highlight = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 12), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    highlight.position.set(0.05, 0.055, 0.14);
    eye.add(highlight);
    return eye;
  };

  const eyeGroup = new THREE.Group();
  const leftEye = buildEyeball();
  leftEye.position.set(-0.27, 0.08, 1.1);
  eyeGroup.add(leftEye);
  const rightEye = buildEyeball();
  rightEye.position.set(0.27, 0.08, 1.1);
  eyeGroup.add(rightEye);
  headGroup.add(eyeGroup);

  const smile = new THREE.Mesh(
    new THREE.TorusGeometry(0.2, 0.018, 8, 24, Math.PI * 0.75),
    new THREE.MeshStandardMaterial({ color: '#ff5a7a' })
  );
  smile.position.set(0.03, -0.18, 1.08);
  smile.rotation.z = Math.PI * 1.12;
  headGroup.add(smile);

  const leaf1 = new THREE.Mesh(
    new THREE.SphereGeometry(0.26, 16, 16),
    new THREE.MeshStandardMaterial({ color: '#2fb6e0', roughness: 0.4 })
  );
  leaf1.scale.set(0.32, 1, 0.45);
  leaf1.position.set(-0.1, 1.0, -0.05);
  leaf1.rotation.z = -0.35;
  headGroup.add(leaf1);

  const leaf2 = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 16, 16),
    new THREE.MeshStandardMaterial({ color: '#39d17d', roughness: 0.4 })
  );
  leaf2.scale.set(0.28, 0.85, 0.4);
  leaf2.position.set(0.14, 0.92, -0.05);
  leaf2.rotation.z = 0.5;
  headGroup.add(leaf2);

  // --- Santa hat (winter theme) — sits on top of the hood, tilted and
  // flopped to one side like a classic Christmas hat; the two leaf sprouts
  // above still poke out from underneath it.
  const hatGroup = new THREE.Group();
  hatGroup.position.set(0, 0.92, -0.08);
  hatGroup.rotation.set(0.08, 0, -0.3);
  headGroup.add(hatGroup);

  const hatBrimMat = new THREE.MeshStandardMaterial({ color: '#f7f7f7', roughness: 0.85 });
  const hatBrim = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.11, 16, 32), hatBrimMat);
  hatBrim.rotation.x = Math.PI / 2;
  hatGroup.add(hatBrim);

  const hatConeMat = new THREE.MeshStandardMaterial({ color: '#d61f33', roughness: 0.5 });
  const hatCone = new THREE.Mesh(new THREE.ConeGeometry(0.44, 0.9, 32), hatConeMat);
  hatCone.position.y = 0.38;
  hatGroup.add(hatCone);

  const hatPomMat = new THREE.MeshStandardMaterial({ color: '#f7f7f7', roughness: 0.85 });
  const hatPom = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 16), hatPomMat);
  hatPom.position.set(0.32, 0.78, 0.1);
  hatGroup.add(hatPom);

  // --- Torso ------------------------------------------------------------
  const torsoGroup = new THREE.Group();
  torsoGroup.position.y = 0.1;
  root.add(torsoGroup);

  const bodyMat = gradientMaterial('#3fc6ec', '#2fd17e', -0.55, 0.4);
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.46, 0.4, 8, 24), bodyMat);
  torsoGroup.add(body);

  const beltMat = new THREE.MeshStandardMaterial({ color: '#15161a', roughness: 0.6 });
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.1, 24), beltMat);
  belt.position.y = -0.55;
  torsoGroup.add(belt);

  // --- Legs + feet (hip-pivoted, see buildLeg) ---------------------------
  const legsGroup = new THREE.Group();
  legsGroup.position.y = -0.85;
  root.add(legsGroup);

  const leftLeg = buildLeg('#15161a', '#2fb6e0');
  leftLeg.position.set(-0.22, 0.1, 0);
  legsGroup.add(leftLeg);

  const rightLeg = buildLeg('#15161a', '#39d17d');
  rightLeg.position.set(0.22, 0.1, 0);
  legsGroup.add(rightLeg);

  // --- Arms (shoulder-pivoted, see buildArm) -----------------------------
  const leftArm = buildArm(-1, '#101114', '#f3f6fb');
  leftArm.position.set(-0.56, 0.42, 0.02);
  torsoGroup.add(leftArm);

  const rightArm = buildArm(1, '#101114', '#f3f6fb');
  rightArm.position.set(0.56, 0.42, 0.02);
  torsoGroup.add(rightArm);

  return { root, headGroup, torsoGroup, legsGroup, leftLeg, rightLeg, eyeGroup, leftEye, rightEye, leftArm, rightArm };
}

function fitCameraToObject(camera, object, paddingFactor = 1.45) {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const fovRad = (camera.fov * Math.PI) / 180;
  const fitHeightDistance = size.y / 2 / Math.tan(fovRad / 2);
  const fitWidthDistance = size.x / 2 / Math.tan(fovRad / 2) / camera.aspect;
  const distance = Math.max(fitHeightDistance, fitWidthDistance) * paddingFactor;

  camera.position.set(center.x, center.y, center.z + distance);
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  return center;
}

// Three "moods" the idle loop cycles through at random while the mascot is
// stationary — mostly idle, with occasional waves/dances so it feels alive
// without being distracting. A fourth pose, applyRunPose, takes over
// whenever the wander loop (CheckilaMascot component) reports it's actually
// traveling between two points, instead of these three. Each entry returns
// nothing; they mutate the rig in place.
function applyIdlePose(rig, t) {
  rig.root.scale.x = 1;
  rig.root.rotation.x = 0;
  rig.headGroup.rotation.y = Math.sin(t * 0.6) * 0.18;
  rig.headGroup.rotation.z = Math.sin(t * 0.8) * 0.03;
  rig.headGroup.rotation.x = 0;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ + Math.sin(t * 1.4) * 0.05;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ + Math.sin(t * 1.4 + Math.PI) * 0.05;
  rig.leftArm.rotation.x = 0;
  rig.rightArm.rotation.x = 0;
  rig.root.rotation.z = 0;
  rig.legsGroup.rotation.z = 0;
  rig.leftLeg.rotation.z = 0;
  rig.rightLeg.rotation.z = 0;
}

function applyWavePose(rig, t, progress) {
  applyIdlePose(rig, t);
  // Raise the right arm up (toward the viewer) and wiggle it side to side.
  const raise = Math.min(1, progress * 4);
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ + raise * 2.3;
  rig.rightArm.rotation.x = Math.sin(t * 9) * 0.35 * raise;
  rig.headGroup.rotation.y = Math.sin(t * 2) * 0.08;
}

function applyDancePose(rig, t) {
  rig.root.position.y += Math.abs(Math.sin(t * 6)) * 0.12;
  rig.root.rotation.z = Math.sin(t * 6) * 0.1;
  rig.headGroup.rotation.z = Math.sin(t * 6 + 0.3) * 0.12;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ + Math.sin(t * 6) * 1.1;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ + Math.sin(t * 6 + Math.PI) * 1.1;
  rig.legsGroup.rotation.z = Math.sin(t * 6) * 0.12;
  rig.leftLeg.rotation.z = Math.sin(t * 6) * 0.3;
  rig.rightLeg.rotation.z = Math.sin(t * 6 + Math.PI) * 0.3;
}

// Big overhead stretch — both arms raised straight up, a little lean back —
// `progress` (0→1 over the mood's duration) ramps the stretch in then eases
// it back out near the end instead of snapping in/out.
function applyStretchPose(rig, t, progress) {
  const ramp = Math.min(1, progress * 3.2) * Math.min(1, (1 - progress) * 4);
  rig.root.scale.x = 1;
  rig.root.rotation.z = 0;
  rig.root.rotation.x = -0.08 * ramp;
  rig.root.position.y = 0.12 * ramp;
  rig.headGroup.rotation.x = -0.12 * ramp;
  rig.headGroup.rotation.y = Math.sin(t * 1.1) * 0.06;
  rig.headGroup.rotation.z = 0;
  rig.leftArm.rotation.x = -2.6 * ramp;
  rig.rightArm.rotation.x = -2.6 * ramp;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ * (1 - ramp) - 0.25 * ramp;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ * (1 - ramp) + 0.25 * ramp;
  rig.leftLeg.rotation.z = 0;
  rig.rightLeg.rotation.z = 0;
  rig.legsGroup.rotation.z = 0;
}

// A full playful twirl — `progress` drives rotation.y linearly through one
// complete 2π turn over the mood's duration, so it lands facing forward
// again right as the mood ends (no jump when the idle facing-lerp resumes).
function applySpinPose(rig, t, progress) {
  rig.root.scale.x = 1;
  rig.root.rotation.x = 0;
  rig.root.rotation.z = 0;
  rig.root.rotation.y = progress * Math.PI * 2;
  rig.root.position.y = Math.sin(Math.min(1, progress) * Math.PI) * 0.16;
  rig.headGroup.rotation.x = 0;
  rig.headGroup.rotation.y = 0;
  rig.headGroup.rotation.z = Math.sin(t * 10) * 0.05;
  rig.leftArm.rotation.x = 0;
  rig.rightArm.rotation.x = 0;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ - 0.65;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ + 0.65;
  rig.leftLeg.rotation.z = 0;
  rig.rightLeg.rotation.z = 0;
}

// A "hmm, let me think" pose — one hand up near the head, head tilted,
// gentle sway. Pairs nicely with a thought-bubble moment.
function applyThinkPose(rig, t) {
  rig.root.scale.x = 1;
  rig.root.rotation.x = 0;
  rig.root.rotation.z = 0;
  rig.root.position.y = Math.sin(t * 1.2) * 0.04;
  rig.headGroup.rotation.z = 0.18 + Math.sin(t * 0.8) * 0.04;
  rig.headGroup.rotation.y = -0.15;
  rig.headGroup.rotation.x = 0.05;
  rig.rightArm.rotation.x = -1.6;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ - 0.5;
  rig.leftArm.rotation.x = 0;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ + Math.sin(t * 1.4) * 0.05;
  rig.leftLeg.rotation.z = 0;
  rig.rightLeg.rotation.z = 0;
}

// Quick, happy clapping — both arms swing in and out of center rapidly with
// a light bounce, like applauding something.
function applyClapPose(rig, t) {
  const clap = Math.abs(Math.sin(t * 8));
  rig.root.scale.x = 1;
  rig.root.rotation.x = 0;
  rig.root.rotation.z = 0;
  rig.root.position.y = clap * 0.08;
  rig.headGroup.rotation.y = Math.sin(t * 2) * 0.06;
  rig.headGroup.rotation.z = 0;
  rig.headGroup.rotation.x = 0;
  rig.leftArm.rotation.x = -0.9;
  rig.rightArm.rotation.x = -0.9;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ - 0.9 + clap * 0.5;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ + 0.9 - clap * 0.5;
  rig.leftLeg.rotation.z = 0;
  rig.rightLeg.rotation.z = 0;
}

// A cheerful double-hop, arms thrown up at the peak of each hop — reads as
// genuine excitement rather than the dance pose's continuous bounce.
// `progress` drives two discrete hops across the mood's duration via a
// clipped sine (only the positive half of each cycle renders), instead of
// looping forever like dance/idle do.
function applyJumpPose(rig, t, progress) {
  const arc = Math.max(0, Math.sin(progress * Math.PI * 4));
  rig.root.scale.x = 1;
  rig.root.rotation.x = 0;
  rig.root.rotation.z = 0;
  rig.root.position.y = arc * 0.45;
  rig.headGroup.rotation.x = 0;
  rig.headGroup.rotation.y = Math.sin(t * 3) * 0.08;
  rig.headGroup.rotation.z = 0;
  rig.leftArm.rotation.x = -arc * 2.4;
  rig.rightArm.rotation.x = -arc * 2.4;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ * (1 - arc) - 0.3 * arc;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ * (1 - arc) + 0.3 * arc;
  rig.leftLeg.rotation.x = -arc * 0.5;
  rig.rightLeg.rotation.x = -arc * 0.5;
  rig.leftLeg.rotation.z = 0;
  rig.rightLeg.rotation.z = 0;
  rig.legsGroup.rotation.z = 0;
}

// Both arms curl up and inward — a stylized "sending love" gesture.
// `progress` ramps the curl in, holds, then eases back out so it doesn't
// snap in/out at the mood's edges (same ramp shape as applyStretchPose).
function applyHeartPose(rig, t, progress) {
  const ramp = Math.min(1, progress * 5) * Math.min(1, (1 - progress) * 6);
  const pulse = 1 + Math.sin(t * 5) * 0.04;
  rig.root.scale.x = 1;
  rig.root.rotation.x = 0;
  rig.root.rotation.z = 0;
  rig.root.position.y = 0.05 * ramp;
  rig.headGroup.rotation.x = -0.08 * ramp;
  rig.headGroup.rotation.y = 0;
  rig.headGroup.rotation.z = 0;
  rig.leftArm.rotation.x = -2.1 * ramp * pulse;
  rig.rightArm.rotation.x = -2.1 * ramp * pulse;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ * (1 - ramp) - 1.0 * ramp;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ * (1 - ramp) + 1.0 * ramp;
  rig.leftLeg.rotation.z = 0;
  rig.rightLeg.rotation.z = 0;
}

// Curious, slow head turns side to side — as if watching what's happening on
// the page — with a light body sway. Wider/slower than idle's subtle sway so
// it reads as a distinct, deliberate "looking around" beat.
function applyLookAroundPose(rig, t) {
  rig.root.scale.x = 1;
  rig.root.rotation.x = 0;
  rig.root.rotation.z = 0;
  rig.root.position.y = Math.sin(t * 1.5) * 0.04;
  rig.headGroup.rotation.y = Math.sin(t * 0.9) * 0.55;
  rig.headGroup.rotation.x = Math.sin(t * 0.9) * 0.08;
  rig.headGroup.rotation.z = 0;
  rig.leftArm.rotation.x = 0;
  rig.rightArm.rotation.x = 0;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ + Math.sin(t * 1.2) * 0.04;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ + Math.sin(t * 1.2 + Math.PI) * 0.04;
  rig.leftLeg.rotation.z = 0;
  rig.rightLeg.rotation.z = 0;
}

// A simple, friendly agreement nod.
function applyNodPose(rig, t) {
  rig.root.scale.x = 1;
  rig.root.rotation.x = 0;
  rig.root.rotation.z = 0;
  rig.root.position.y = 0;
  rig.headGroup.rotation.x = Math.sin(t * 7) * 0.22;
  rig.headGroup.rotation.y = 0;
  rig.headGroup.rotation.z = 0;
  rig.leftArm.rotation.x = 0;
  rig.rightArm.rotation.x = 0;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ;
  rig.leftLeg.rotation.z = 0;
  rig.rightLeg.rotation.z = 0;
}

// A playful "I don't know" shrug — shoulders lift briefly with a
// questioning head tilt, then settle back down. `progress` ramps it in/out
// the same way applyStretchPose does.
function applyShrugPose(rig, t, progress) {
  const ramp = Math.min(1, progress * 4) * Math.min(1, (1 - progress) * 5);
  rig.root.scale.x = 1;
  rig.root.rotation.x = 0;
  rig.root.rotation.z = 0;
  rig.root.position.y = 0.06 * ramp;
  rig.headGroup.rotation.z = 0.12 * ramp;
  rig.headGroup.rotation.y = Math.sin(t * 2) * 0.05;
  rig.headGroup.rotation.x = 0.06 * ramp;
  rig.leftArm.rotation.x = -0.6 * ramp;
  rig.rightArm.rotation.x = -0.6 * ramp;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ - 0.5 * ramp;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ + 0.5 * ramp;
  rig.leftLeg.rotation.z = 0;
  rig.rightLeg.rotation.z = 0;
}

// Leans the whole body sideways as if peeking around something — a rarer,
// more exaggerated curiosity beat than applyLookAroundPose's plain head turn.
function applyPeekPose(rig, t, progress) {
  const ramp = Math.min(1, progress * 3) * Math.min(1, (1 - progress) * 4);
  rig.root.scale.x = 1;
  rig.root.rotation.x = 0;
  rig.root.rotation.z = 0.18 * ramp;
  rig.root.position.y = 0;
  rig.headGroup.rotation.y = 0.4 * ramp + Math.sin(t * 3) * 0.03;
  rig.headGroup.rotation.z = -0.1 * ramp;
  rig.headGroup.rotation.x = 0;
  rig.leftArm.rotation.x = 0;
  rig.rightArm.rotation.x = 0;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ;
  rig.leftLeg.rotation.z = 0;
  rig.rightLeg.rotation.z = 0;
}

// Triggered (not part of the random idle rotation) right after a mascot chat
// reply actually succeeded at doing something real — see the forcedMood
// handling in MascotScene's animate() and ChatPanel's send(). An energetic
// alternating arm-pump plus a little hop, like a "yes!" reaction.
function applyCelebratePose(rig, t, progress) {
  const pump = Math.abs(Math.sin(t * 9));
  const arc = Math.max(0, Math.sin(progress * Math.PI * 3));
  rig.root.scale.x = 1;
  rig.root.rotation.x = 0;
  rig.root.rotation.z = Math.sin(t * 9) * 0.08;
  rig.root.position.y = arc * 0.35;
  rig.headGroup.rotation.y = Math.sin(t * 6) * 0.12;
  rig.headGroup.rotation.x = 0;
  rig.headGroup.rotation.z = 0;
  rig.leftArm.rotation.x = -2.5 * pump;
  rig.rightArm.rotation.x = -2.5 * (1 - pump);
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ - 0.4;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ + 0.4;
  rig.leftLeg.rotation.z = 0;
  rig.rightLeg.rotation.z = 0;
}

// Triggered (not part of the random idle rotation) right after a mascot chat
// reply successfully did something DESTRUCTIVE (deleting a product, listing
// or tracking entry) — a brief, respectful nod with a hand raised toward the
// chest, instead of applyCelebratePose's upbeat cheer, since "done" isn't
// always something to celebrate.
function applySalutePose(rig, t, progress) {
  const ramp = Math.min(1, progress * 4) * Math.min(1, (1 - progress) * 5);
  rig.root.scale.x = 1;
  rig.root.rotation.x = 0;
  rig.root.rotation.z = 0;
  rig.root.position.y = 0;
  rig.headGroup.rotation.x = 0.15 * ramp;
  rig.headGroup.rotation.y = 0;
  rig.headGroup.rotation.z = 0;
  rig.rightArm.rotation.x = -1.9 * ramp;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ - 0.15 * ramp;
  rig.leftArm.rotation.x = 0;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ;
  rig.leftLeg.rotation.z = 0;
  rig.rightLeg.rotation.z = 0;
}

// Triggered right after a mascot chat reply came back as an error — see the
// forcedMood handling in MascotScene's animate() and ChatPanel's send(). A
// slow, sheepish head tilt/shake with drooped shoulders and one hand raised
// near the head, like "oops, that didn't work".
function applyConfusedPose(rig, t, progress) {
  const ramp = Math.min(1, progress * 3);
  rig.root.scale.x = 1;
  rig.root.rotation.x = 0;
  rig.root.rotation.z = Math.sin(t * 1.6) * 0.05 * ramp;
  rig.root.position.y = -0.03 * ramp;
  rig.headGroup.rotation.z = Math.sin(t * 1.4) * 0.18 * ramp;
  rig.headGroup.rotation.y = Math.sin(t * 1.1) * 0.12;
  rig.headGroup.rotation.x = 0.05 * ramp;
  rig.rightArm.rotation.x = -1.4 * ramp;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ - 0.3 * ramp;
  rig.leftArm.rotation.x = 0;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ + 0.1 * ramp;
  rig.leftLeg.rotation.z = 0;
  rig.rightLeg.rotation.z = 0;
}

// Running + hopping combined, used while the mascot is actually traveling
// across the screen (see the wander loop's motionRef in CheckilaMascot).
// Legs/arms swing opposite each other and the whole body hops — tuned for a
// camera that's always front-on, so the swing mostly reads as side-to-side
// kicks rather than a true forward/back running stride.
function applyRunPose(rig, t) {
  const speed = 10;
  const swing = Math.sin(t * speed);
  rig.root.scale.x = 1;
  // Assignment, NOT +=: this runs every frame for as long as the mascot is
  // traveling, so accumulating onto the previous value here would make it
  // drift upward without bound (and right out of the camera's view) the
  // longer a single run lasts, only "coming back" once it arrives and the
  // idle/dance poses (which also assign, not accumulate) reset it.
  rig.root.position.y = Math.abs(Math.sin(t * speed)) * 0.2;
  rig.root.rotation.z = swing * 0.07;
  rig.headGroup.rotation.x = 0.1;
  rig.headGroup.rotation.y = swing * 0.1;
  rig.headGroup.rotation.z = 0;
  rig.leftLeg.rotation.z = swing * 0.65;
  rig.rightLeg.rotation.z = -swing * 0.65;
  rig.legsGroup.rotation.z = 0;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ - swing * 0.9;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ + swing * 0.9;
  rig.leftArm.rotation.x = 0;
  rig.rightArm.rotation.x = 0;
}

// Played after arriving at a randomly-picked product row (see the "visit"
// state machine in CheckilaMascot) — an exaggerated alternating reach-and-pull
// motion, like scaling a wall, instead of the run/idle poses.
// `progress` (0→1 over the whole climb) drives two extra touches beyond the
// basic reach-and-pull cycle: a slight body twist per reach (more convincing
// than a flat front-on climb), and a brief "almost slipped!" wobble partway
// through — both a visual flourish and a nice setup for a matching "aman, az
// qaldı sürüşürdüm!" flavor line once the bubble shows.
function applyClimbPose(rig, t, progress) {
  const cycle = t * 6.5;
  const phase = Math.sin(cycle);
  const stepPhase = Math.sin(cycle * 2 + Math.PI / 2);

  // Eases in over the first ~15% and out over the last ~10% so the climb
  // doesn't start/stop on an abrupt mid-swing frame.
  const settle = Math.min(1, progress / 0.15) * Math.min(1, (1 - progress) / 0.1);

  // A short wobble window roughly a third of the way through the climb.
  const slipStart = 0.32;
  const slipSpan = 0.16;
  const slipT = (progress - slipStart) / slipSpan;
  const slip = slipT > 0 && slipT < 1 ? Math.sin(slipT * Math.PI) : 0;

  rig.root.scale.x = 1;
  rig.root.rotation.z = (phase * 0.06 - slip * 0.22) * settle;
  rig.root.rotation.y = Math.sin(cycle * 0.5) * 0.14 * settle;
  rig.root.position.y = (Math.abs(phase) * 0.1 - slip * 0.1) * settle;

  rig.headGroup.rotation.x = (-0.15 + slip * 0.3) * settle;
  rig.headGroup.rotation.y = slip * 0.35;
  rig.headGroup.rotation.z = phase * 0.05 * settle;

  rig.leftArm.rotation.x = (-1.15 + phase * 0.5 - slip * 0.7) * settle;
  rig.rightArm.rotation.x = (-1.15 - phase * 0.5 - slip * 0.7) * settle;
  rig.leftArm.rotation.z = rig.leftArm.userData.restRotationZ + slip * 0.45;
  rig.rightArm.rotation.z = rig.rightArm.userData.restRotationZ - slip * 0.45;

  rig.leftLeg.rotation.z = phase * 0.55 * settle;
  rig.rightLeg.rotation.z = -phase * 0.55 * settle;
  rig.leftLeg.rotation.x = Math.max(0, stepPhase) * 0.4 * settle;
  rig.rightLeg.rotation.x = Math.max(0, -stepPhase) * 0.4 * settle;
  rig.legsGroup.rotation.z = slip * 0.18;
}

// motionRef is a plain ref object ({ isMoving, direction, forcedMood,
// forcedMoodStart, forcedMoodUntil }) the wander loop in CheckilaMascot
// mutates every frame, and ChatPanel's send() also sets forcedMood/
// forcedMoodStart/forcedMoodUntil right after a reply comes back — read
// directly here instead of via React state/props so the Three.js render loop
// (its own rAF, independent of React's render cycle) never needs to restart
// to pick up a new value.
function MascotScene({ containerRef, motionRef }) {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const width = WIDGET_SIZE;
    const height = WIDGET_SIZE;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(28, width / height, 0.1, 20);

    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 0.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.3);
    key.position.set(2, 3, 4);
    scene.add(key);
    const rimLight = new THREE.DirectionalLight(0x8ab4ff, 0.85);
    rimLight.position.set(-3, 1.5, -2);
    scene.add(rimLight);
    const fillLight = new THREE.DirectionalLight(0xbfffe0, 0.35);
    fillLight.position.set(0, -2, 3);
    scene.add(fillLight);

    const rig = buildMascot();
    scene.add(rig.root);
    fitCameraToObject(camera, rig.root, 1.14);

    let frameId;
    let nextBlinkAt = performance.now() + 1500 + Math.random() * 2500;
    let blinkUntil = 0;
    // A rarer, one-eyed wink — independent of the regular two-eyed blink
    // above. Only the right eye ever winks; left stays on the shared blink
    // schedule, so a wink always reads as deliberate rather than a glitch.
    let nextWinkAt = performance.now() + 9000 + Math.random() * 12000;
    let winkUntil = 0;
    const start = performance.now();

    // Mood state machine for when the mascot is STATIONARY: idle most of the
    // time, occasionally wave or dance. While motionRef reports it's
    // traveling, applyRunPose takes over instead and this cycle is paused
    // (and reset, so arriving somewhere never resumes a stale countdown).
    let mood = 'idle';
    let moodUntil = performance.now() + 4000 + Math.random() * 4000;
    let moodStart = performance.now();
    let wasMoving = false;
    // Smoothly turned to face the direction of travel while running, and
    // smoothly turned back to face the viewer once stopped — interpolated
    // here (not snapped) so the turn itself reads as a deliberate "turning to
    // run that way" motion instead of an instant flip.
    let facingY = 0;

    // A richer set of idle flourishes than just wave/dance — picked at
    // random. Each non-idle mood is short (1.1-2.6s) while idle itself runs
    // much longer (5-10s) once picked, so even though idle's own pick chance
    // here is modest, it still dominates total screen time — the mascot
    // reads as "resting" most of the time rather than constantly performing.
    // celebrate/salute/confused are intentionally NOT included here — they
    // only ever play as a forced reaction to a real chat outcome (see
    // animate() below), never as ambient idle variety.
    const pickNextMood = (now) => {
      const roll = Math.random();
      if (roll < 0.12) {
        mood = 'wave';
        moodUntil = now + 1800;
      } else if (roll < 0.21) {
        mood = 'dance';
        moodUntil = now + 2600 + Math.random() * 1400;
      } else if (roll < 0.29) {
        mood = 'stretch';
        moodUntil = now + 1900;
      } else if (roll < 0.36) {
        mood = 'spin';
        moodUntil = now + 1100;
      } else if (roll < 0.47) {
        mood = 'think';
        moodUntil = now + 2800 + Math.random() * 1400;
      } else if (roll < 0.53) {
        mood = 'clap';
        moodUntil = now + 1500;
      } else if (roll < 0.6) {
        mood = 'jump';
        moodUntil = now + 1400;
      } else if (roll < 0.66) {
        mood = 'heart';
        moodUntil = now + 1800;
      } else if (roll < 0.75) {
        mood = 'lookAround';
        moodUntil = now + 2600 + Math.random() * 1200;
      } else if (roll < 0.81) {
        mood = 'nod';
        moodUntil = now + 1300;
      } else if (roll < 0.87) {
        mood = 'shrug';
        moodUntil = now + 1600;
      } else if (roll < 0.93) {
        mood = 'peek';
        moodUntil = now + 2000;
      } else {
        mood = 'idle';
        moodUntil = now + 5000 + Math.random() * 5000;
      }
      moodStart = now;
    };

    const animate = () => {
      const now = performance.now();
      const t = (now - start) / 1000;
      const isMoving = !!motionRef?.current?.isMoving;
      const climbing = !!motionRef?.current?.climbing;
      const climbProgress = motionRef?.current?.climbProgress ?? 0;
      const direction = motionRef?.current?.direction || 1;
      // direction > 0 means moving toward +X (screen right): rotating root.y
      // POSITIVE swings its front (local +Z, facing the camera at rest)
      // toward world +X, i.e. turns it to face screen-right — so this must
      // match direction's own sign, not oppose it (that was the bug: it was
      // inverted, so it turned to face away from where it was actually going).
      const targetFacingY = isMoving ? (direction < 0 ? -0.85 : 0.85) : 0;
      facingY += (targetFacingY - facingY) * 0.08;
      rig.root.rotation.y = facingY;

      // A chat reply landing (success or error) can force a specific
      // reaction pose for a short window, taking priority over the random
      // mood cycle below — see ChatPanel's send(), which sets these three
      // fields on motionRef.current right after a reply comes back.
      const forcedMood = motionRef?.current?.forcedMood;
      const forcedActive = !!forcedMood && now < (motionRef.current.forcedMoodUntil || 0);

      if (climbing) {
        applyClimbPose(rig, t, climbProgress);
      } else if (isMoving) {
        applyRunPose(rig, t);
      } else if (forcedActive) {
        const forcedStart = motionRef.current.forcedMoodStart || now;
        const forcedProgress = Math.min(1, Math.max(0, (now - forcedStart) / Math.max(1, motionRef.current.forcedMoodUntil - forcedStart)));
        if (forcedMood === 'celebrate') applyCelebratePose(rig, t, forcedProgress);
        else if (forcedMood === 'salute') applySalutePose(rig, t, forcedProgress);
        else if (forcedMood === 'confused') applyConfusedPose(rig, t, forcedProgress);
        else applyIdlePose(rig, t);
      } else {
        if (motionRef?.current?.forcedMood) motionRef.current.forcedMood = null; // just expired
        if (wasMoving) {
          // Just arrived somewhere — start a fresh, short idle window
          // instead of resuming whatever mood countdown was running before
          // it started moving.
          mood = 'idle';
          moodStart = now;
          moodUntil = now + 1200 + Math.random() * 2000;
        }
        if (now >= moodUntil) pickNextMood(now);
        const moodProgress = Math.min(1, Math.max(0, (now - moodStart) / Math.max(1, moodUntil - moodStart)));

        rig.root.position.y = Math.sin(t * 1.8) * 0.06;

        if (mood === 'wave') applyWavePose(rig, t, moodProgress);
        else if (mood === 'dance') applyDancePose(rig, t);
        else if (mood === 'stretch') applyStretchPose(rig, t, moodProgress);
        else if (mood === 'spin') applySpinPose(rig, t, moodProgress);
        else if (mood === 'think') applyThinkPose(rig, t);
        else if (mood === 'clap') applyClapPose(rig, t);
        else if (mood === 'jump') applyJumpPose(rig, t, moodProgress);
        else if (mood === 'heart') applyHeartPose(rig, t, moodProgress);
        else if (mood === 'lookAround') applyLookAroundPose(rig, t);
        else if (mood === 'nod') applyNodPose(rig, t);
        else if (mood === 'shrug') applyShrugPose(rig, t, moodProgress);
        else if (mood === 'peek') applyPeekPose(rig, t, moodProgress);
        else applyIdlePose(rig, t);
      }
      wasMoving = isMoving;

      if (now >= nextBlinkAt && now >= blinkUntil) {
        blinkUntil = now + 140;
        nextBlinkAt = now + 2200 + Math.random() * 3000;
      }
      // Only roll for a wink while stationary and not already mid-blink, so
      // it never collides with a blink or fires during a travel/climb pose.
      if (!climbing && !isMoving && now >= nextWinkAt && now >= winkUntil && now >= blinkUntil) {
        winkUntil = now + 220;
        nextWinkAt = now + 10000 + Math.random() * 14000;
      }
      rig.leftEye.scale.y = now < blinkUntil ? 0.12 : 1;
      rig.rightEye.scale.y = now < blinkUntil || now < winkUntil ? 0.12 : 1;

      renderer.render(scene, camera);
      frameId = requestAnimationFrame(animate);
    };
    animate();

    return () => {
      cancelAnimationFrame(frameId);
      scene.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
    };
  }, [containerRef, motionRef]);

  return null;
}

// ---------------------------------------------------------------------------
// "Copy HTML" button — shown under a chat bubble right after
// generate_deviso_listing_html succeeds. Builds the final full HTML
// on-click (splice + wrap, see utils/dewisoTemplates.js) rather than ahead
// of time, since there's nothing else to do with the payload until the
// admin actually wants it.
// ---------------------------------------------------------------------------

function DevisoCopyButton({ payload, isDark }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const template = findDewisoTemplateById(payload?.templateId);
    if (!template) return;
    const html = buildDewisoFullHtmlForTemplate(template, {
      title: payload.title,
      description: payload.description,
      images: payload.images,
    });
    try {
      await navigator.clipboard.writeText(html);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard permission can be denied by the browser — fail silently,
      // same as DewisoPage.jsx's own copy button does.
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`mt-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
        isDark ? 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
      }`}
    >
      {copied ? <Check size={13} className="text-green-500" /> : <ClipboardCopy size={13} />}
      {copied ? 'Kopyalandı!' : 'HTML-i kopyala'}
    </button>
  );
}

// ---------------------------------------------------------------------------
// "Copy buyer address" button — shown under a chat bubble right after
// get_order_details succeeds and the order actually has a usable shipping
// address. Sends the SAME shipTo shape, via the SAME extension bridge, as
// the Orders page's own "Copy address" button (see OrdersPage.jsx's
// buildShipTo/copyAddressToExtension) — so clicking it fills the
// extension's "Checkila Fill" button on Amazon exactly like that one does.
// ---------------------------------------------------------------------------

function OrderBuyerCopyButton({ payload, isDark }) {
  const [status, setStatus] = useState(null); // null | 'copying' | 'success' | 'error' | 'unavailable'
  const shipTo = payload?.buyer?.shipTo;
  if (!shipTo || (!shipTo.addressLine1 && !shipTo.fullName)) return null;

  const handleClick = async () => {
    setStatus('copying');
    const result = await copyAddressToExtension({ shipTo, orderId: payload.orderId });
    setStatus(result.unavailable ? 'unavailable' : result.success ? 'success' : 'error');
    setTimeout(() => setStatus(null), 4000);
  };

  const label =
    status === 'copying' ? 'Göndərilir...'
      : status === 'success' ? 'Kopyalandı!'
      : status === 'unavailable' ? 'Uzantı tapılmadı'
      : status === 'error' ? 'Alınmadı, yenidən cəhd edin'
      : 'Alıcı ünvanını kopyala';

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={status === 'copying'}
      className={`mt-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-60 ${
        isDark ? 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
      }`}
    >
      {status === 'success' ? <Check size={13} className="text-green-500" /> : <ClipboardCopy size={13} />}
      {label}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Result cards — shown under a chat bubble right after find_products,
// find_listings, find_orders, or get_order_details returns at least one real
// match (see the resultCards builders below ChatPanel). Each card is a full
// mini info-panel — thumbnail, title, and every key field (ASIN/eBay ID,
// prices, profit, stock, buyer, etc.) laid out as proper label/value pairs —
// plus a "Bax" button that navigates straight to that product/listing/
// order's own admin page and closes the floating chat so the page is
// immediately visible. This is deliberately the ONLY place these fields are
// shown: the system prompt tells the model not to also spell them out as
// text (see REPLY FORMAT in buildSystemPrompt), since a plain-text chat
// bubble can't render a markdown image link or bold labels anyway — it was
// rendering the raw "**ASIN:**"/"![img](url)" syntax literally. Capped at
// MAX_RESULT_CARDS so a big "list my products" answer never turns into a
// wall of cards inside the narrow chat panel — the text reply already covers
// the full list/count.
// ---------------------------------------------------------------------------

const MAX_RESULT_CARDS = 5;

function ResultCardThumbnail({ src, isDark }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div
        className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-lg ${
          isDark ? 'bg-slate-800 text-slate-600' : 'bg-slate-100 text-slate-400'
        }`}
      >
        <ImageOff size={18} />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt=""
      onError={() => setFailed(true)}
      className="h-14 w-14 shrink-0 rounded-lg border border-black/5 object-cover"
    />
  );
}

function ResultCard({ item, isDark, onNavigate }) {
  return (
    <div
      className={`rounded-xl border p-2.5 ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
    >
      <div className="flex items-start gap-2.5">
        <ResultCardThumbnail src={item.image} isDark={isDark} />
        <div className="min-w-0 flex-1">
          <p className={`text-xs font-semibold leading-snug ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
            {item.title}
          </p>
          {Array.isArray(item.fields) && item.fields.length > 0 && (
            <dl className="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5">
              {item.fields.map((f) => (
                <div key={f.label} className="flex items-baseline gap-1 min-w-0">
                  <dt className={`shrink-0 text-[10px] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{f.label}:</dt>
                  <dd className={`truncate text-[11px] font-medium ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                    {f.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={() => onNavigate(item.path)}
        className={`mt-2 inline-flex w-full items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition ${
          isDark
            ? 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
            : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
        }`}
      >
        Bax <ArrowUpRight size={12} />
      </button>
    </div>
  );
}

// A card with no resolvable path (e.g. a listing with neither an eBay item
// id, sku, nor offer id) has nowhere to send the admin — drop it rather than
// render a dead "Bax" button. Shared between ResultCardList itself and the
// message bubble's own "do I even have a card to show" check (see
// hasNavigableResultCards below) so both agree on exactly the same set.
function getNavigableResultCards(items) {
  return Array.isArray(items) ? items.filter((it) => it?.path) : [];
}

function hasNavigableResultCards(items) {
  return getNavigableResultCards(items).length > 0;
}

function ResultCardList({ items, isDark, onNavigate }) {
  // Always capped to MAX_RESULT_CARDS — a big "list my products" answer
  // never turns into a wall of cards in this narrow panel. Seeing the rest
  // is MoreResultsLink's job (navigates to the real page with the same
  // filter applied), not an inline expansion here.
  const navigable = getNavigableResultCards(items);
  if (!navigable.length) return null;
  const shown = navigable.slice(0, MAX_RESULT_CARDS);

  return (
    <div className="mt-2 space-y-1.5">
      {shown.map((item) => (
        <ResultCard key={item.key} item={item} isDark={isDark} onNavigate={onNavigate} />
      ))}
    </div>
  );
}

// A link line (not a card) offering to see the FULL, real result on its own
// admin page — with the exact same filter the mascot used already applied
// there (see utils/mascotFilter.js and each page's own "mascot filter"
// banner + clear button). Shown whenever a tool call's match count exceeds
// what the chat preview is showing (products/listings/orders) or whenever a
// targeted tracking filter matched at least one row (tracking has no
// per-item chat cards of its own to show in the first place).
function MoreResultsLink({ link, isDark, onNavigate }) {
  return (
    <button
      type="button"
      onClick={() => onNavigate(link.path, link.state)}
      className={`mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
        isDark
          ? 'border-blue-900 bg-blue-950/40 text-blue-300 hover:bg-blue-950/70'
          : 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
      }`}
    >
      {link.label} <ArrowUpRight size={12} />
    </button>
  );
}

function formatMoney(value) {
  const n = Number(value);
  return Number.isFinite(n) ? `$${n.toFixed(2)}` : null;
}

// Each builder turns one raw tool-result item into the common
// {key, title, image, path, fields: [{label, value}]} shape ResultCardList
// renders — kept here (not server-side) since route paths and display
// formatting are a frontend concern, while the tool results themselves stay
// plain data.
function pathTo(base, id) {
  return `${base}/${encodeURIComponent(String(id))}`;
}

function productToCard(p) {
  return {
    key: `product-${p.id}`,
    title: p.productName || p.amazonAsin || 'Məhsul',
    image: p.productImage || null,
    path: pathTo('/product', p.id),
    fields: [
      p.amazonAsin && { label: 'ASIN', value: p.amazonAsin },
      p.ebayItemId && { label: 'eBay ID', value: p.ebayItemId },
      formatMoney(p.currentAmazonPrice) && { label: 'Amazon', value: formatMoney(p.currentAmazonPrice) },
      formatMoney(p.currentEbayPrice) && { label: 'eBay', value: formatMoney(p.currentEbayPrice) },
      p.profit != null && { label: 'Profit', value: formatMoney(p.profit) },
    ].filter(Boolean),
  };
}

function listingToCard(it) {
  // Same id priority as ListingsPage.jsx's own "open details" link
  // (ebayListingId || internalSku || offerId) — legacyItemId alone can be
  // null for an inventory-item-only listing that has no live eBay item id
  // yet, which would otherwise build a broken /listings/null link.
  const id = it.legacyItemId || it.sku || it.offerId;
  return {
    key: `listing-${id}`,
    title: it.title || 'Listing',
    image: it.imageUrl || null,
    path: id ? pathTo('/listings', id) : null,
    fields: [
      it.legacyItemId && { label: 'eBay ID', value: it.legacyItemId },
      formatMoney(it.price) && { label: 'Qiymət', value: formatMoney(it.price) },
      it.quantity != null && { label: 'Stok', value: String(it.quantity) },
      it.isDeadStock && { label: 'Status', value: '🧊 Donmuş' },
    ].filter(Boolean),
  };
}

function orderToCard(o) {
  const firstProduct = Array.isArray(o.products) ? o.products[0] : null;
  return {
    key: `order-${o.orderId}`,
    title: firstProduct?.title || o.buyerName || o.orderId,
    image: firstProduct?.imageUrl || null,
    path: pathTo('/orders', o.orderId),
    fields: [
      { label: 'Sifariş ID', value: o.orderId },
      o.buyerName && { label: 'Alıcı', value: o.buyerName },
      formatMoney(o.totalPaid) && { label: 'Ödənilib', value: formatMoney(o.totalPaid) },
    ].filter(Boolean),
  };
}

function orderDetailsToCard(payload) {
  const firstProduct = Array.isArray(payload?.products) ? payload.products[0] : null;
  return {
    key: `order-details-${payload.orderId}`,
    title: firstProduct?.title || payload?.buyer?.ebayUsername || payload.orderId,
    // payload.imageUrl (not firstProduct.imageUrl) is the one with a
    // listings-cache fallback already applied server-side — see
    // get_order_details' primaryImageUrl in mascotAgentService.js.
    image: payload?.imageUrl || firstProduct?.imageUrl || null,
    path: pathTo('/orders', payload.orderId),
    fields: [
      { label: 'Sifariş ID', value: payload.orderId },
      payload?.buyer?.ebayUsername && { label: 'Alıcı', value: payload.buyer.ebayUsername },
      formatMoney(payload?.profit?.amazonPrice) && { label: 'Amazon xərci', value: formatMoney(payload.profit.amazonPrice) },
      formatMoney(payload?.profit?.ebayPayout) && { label: 'eBay ödənişi', value: formatMoney(payload.profit.ebayPayout) },
      payload?.profit?.netProfit != null && { label: 'Mənfəət', value: formatMoney(payload.profit.netProfit) },
    ].filter(Boolean),
  };
}

// Turns one reply's raw tool-call actions (the SAME shape runMascotChat
// returns, and the SAME shape now persisted to mascot_chat_messages —
// see routes/mascot.js's saveChatMessage) into the rich-content fields a
// chat message can carry: devisoHtml (the "copy HTML" button), orderDetails
// (the "copy address" button), and resultCards (the image+fields+"Bax"
// cards). Shared between the live reply path (ChatPanel's send()) and the
// chat-history reload path (CheckilaMascot's history-load effect) so a page
// refresh rebuilds the EXACT same rich content the admin saw live, instead
// of silently losing it (actions used to only ever live in memory for the
// lifetime of that one response).
function buildMessageExtras(actions) {
  const list = Array.isArray(actions) ? actions : [];
  const findLastSuccess = (tool) => [...list].reverse().find((a) => a.tool === tool && a.result && !a.result.error);

  const devisoAction = findLastSuccess('generate_deviso_listing_html');
  const orderDetailsAction = findLastSuccess('get_order_details');
  const findProductsAction = findLastSuccess('find_products');
  const findListingsAction = findLastSuccess('find_listings');
  const findOrdersAction = findLastSuccess('find_orders');

  // get_order_details is always a deliberate "tell me about THIS ONE order"
  // follow-up to find_orders' resolution step (see the ORDERS rule in
  // buildSystemPrompt) — when it ran, its own richer card (profit, Amazon
  // cost, eBay payout) is the answer; find_orders' plainer card for the same
  // turn is just the resolution step's leftover output, not a second result
  // the admin asked to see, so it's dropped entirely rather than shown
  // alongside a seemingly-unrelated order and confusing the admin.
  const resultCards = [
    ...(Array.isArray(findProductsAction?.result?.products) ? findProductsAction.result.products.map(productToCard) : []),
    ...(Array.isArray(findListingsAction?.result?.listings) ? findListingsAction.result.listings.map(listingToCard) : []),
    ...(!orderDetailsAction && Array.isArray(findOrdersAction?.result?.orders) ? findOrdersAction.result.orders.map(orderToCard) : []),
    ...(orderDetailsAction ? [orderDetailsToCard(orderDetailsAction.result)] : []),
  ];

  // "See the rest on the real page" — the backend no longer caps a filtered
  // find_products/find_listings/find_orders/find_tracking_entries query at
  // some small number (see mascotAgentService.js), so the chat's own
  // MAX_RESULT_CARDS preview is often only a fraction of the true match
  // count. Rather than cramming every match into this narrow 370px panel,
  // this hands the EXACT same filter/sort args the tool call used to the
  // real Products/Listings/Orders/Tracking page (via navigate state — see
  // utils/mascotFilter.js and each page's own "mascot filter" banner), which
  // already has proper search/sort/pagination for however many there are.
  const findTrackingAction = findLastSuccess('find_tracking_entries');
  const moreLinks = [
    !orderDetailsAction && findProductsAction && Array.isArray(findProductsAction.result?.products) && findProductsAction.result.products.length > MAX_RESULT_CARDS
      ? { key: 'products', label: `Products səhifəsində hamısına bax (${findProductsAction.result.products.length})`, path: '/products', state: { mascotFilter: { source: 'products', args: findProductsAction.args || {} } } }
      : null,
    findListingsAction && Array.isArray(findListingsAction.result?.listings) && findListingsAction.result.listings.length > MAX_RESULT_CARDS
      ? { key: 'listings', label: `Listings səhifəsində hamısına bax (${findListingsAction.result.listings.length})`, path: '/listings', state: { mascotFilter: { source: 'listings', args: findListingsAction.args || {} } } }
      : null,
    !orderDetailsAction && findOrdersAction && Array.isArray(findOrdersAction.result?.orders) && findOrdersAction.result.orders.length > MAX_RESULT_CARDS
      ? { key: 'orders', label: `Orders səhifəsində hamısına bax (${findOrdersAction.result.orders.length})`, path: '/orders', state: { mascotFilter: { source: 'orders', args: findOrdersAction.args || {} } } }
      : null,
    // Tracking has no per-item chat cards (no dedicated detail page to link
    // each row to) — offer the "view filtered on the real page" link
    // whenever a targeted filter actually matched something, not just when
    // the count is large, since that's the only way to SEE these results at
    // all outside of chat.
    findTrackingAction &&
    (findTrackingAction.args?.onlyDelayed || findTrackingAction.args?.deliveryIssueType || findTrackingAction.args?.query) &&
    Number(findTrackingAction.result?.count) > 0
      ? { key: 'tracking', label: `Tracking səhifəsində bax (${findTrackingAction.result.count})`, path: '/tracking', state: { mascotFilter: { source: 'tracking', args: findTrackingAction.args || {} } } }
      : null,
  ].filter(Boolean);

  return {
    devisoHtml: devisoAction ? devisoAction.result : null,
    orderDetails: orderDetailsAction ? orderDetailsAction.result : null,
    resultCards,
    moreLinks,
  };
}

// Which window CustomEvent(s) (see ProductsPage.jsx / ListingsPage.jsx —
// each registers its own listener and refetches its own data) to fire after
// a tool call actually succeeds, so whichever of those pages happens to be
// open reflects the mascot's own change immediately instead of only after a
// manual reload. Read-only tools (find_products, get_price_history,
// get_ebay_status, find_listings, generate_deviso_listing_html) are
// deliberately absent — nothing to refetch for those.
const TOOL_REFRESH_EVENTS = {
  update_amazon_price: ['checkila:productsChanged'],
  update_ebay_price: ['checkila:productsChanged'],
  set_product_margin: ['checkila:productsChanged'],
  update_ad_rate: ['checkila:productsChanged'],
  toggle_check_setting: ['checkila:productsChanged'],
  track_new_product: ['checkila:productsChanged'],
  // Also best-effort deletes the matching live listing — see
  // deleteEbayListingByIdentifier in backend-for-server/src/routes/ebay.js.
  delete_product: ['checkila:productsChanged', 'checkila:listingsChanged'],
  update_listing: ['checkila:listingsChanged'],
  set_listing_ad_rate: ['checkila:listingsChanged'],
  set_listing_auto_stock: ['checkila:listingsChanged'],
  delete_listing: ['checkila:listingsChanged'],
  // Creates both a tracked Product row and a live eBay listing.
  list_on_checkila_smart: ['checkila:productsChanged', 'checkila:listingsChanged'],
  get_manual_tracking_code: ['checkila:trackingChanged'],
  get_tracking: ['checkila:trackingChanged'],
  update_labels: ['checkila:trackingChanged'],
  convert_tracking_code: ['checkila:trackingChanged'],
  set_amazon_tracking_link: ['checkila:trackingChanged'],
  send_tracking_to_ebay: ['checkila:trackingChanged'],
  delete_tracking: ['checkila:trackingChanged'],
  // Changes which account every other page's data is scoped to — refresh all of them.
  switch_ebay_account: ['checkila:productsChanged', 'checkila:listingsChanged', 'checkila:trackingChanged'],
};

function dispatchRefreshEventsForActions(actions) {
  if (!Array.isArray(actions)) return;
  const eventNames = new Set();
  for (const action of actions) {
    if (action?.result?.error) continue; // only a successful mutation needs a refetch
    for (const eventName of TOOL_REFRESH_EVENTS[action?.tool] || []) eventNames.add(eventName);
  }
  eventNames.forEach((eventName) => window.dispatchEvent(new CustomEvent(eventName)));
}

// Makes the mascot actually react to a chat outcome instead of only showing
// text — 'celebrate' after a reply that did at least one real thing
// successfully, 'confused' after a reply that failed outright. Read by
// MascotScene's animate() (forcedMood/forcedMoodStart/forcedMoodUntil on the
// same motionRef the wander loop already uses), so it takes over the 3D rig
// for a couple of seconds regardless of which mood the random idle cycle was
// in at the time.
function triggerMascotReaction(motionRef, moodName, durationMs = 2200) {
  if (!motionRef?.current) return;
  const now = performance.now();
  motionRef.current.forcedMood = moodName;
  motionRef.current.forcedMoodStart = now;
  motionRef.current.forcedMoodUntil = now + durationMs;
}

// ---------------------------------------------------------------------------
// Chat panel
// ---------------------------------------------------------------------------

function ChatPanel({ messages, setMessages, onClose, onReset, anchor, isDark, motionRef, publicMode }) {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const scrollRef = useRef(null);
  const navigate = useNavigate();

  // A result card's "Bax" button (or a MoreResultsLink's "see all") takes
  // the admin straight to that product/listing/order/tracking page — closing
  // the floating chat at the same time so it doesn't sit on top of the page
  // it just opened. `state`, when given, carries a mascotFilter (see
  // utils/mascotFilter.js) the destination page picks up on mount.
  const handleResultCardNavigate = (path, state) => {
    onClose();
    navigate(path, state ? { state } : undefined);
  };

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, sending]);

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    // Shown immediately for responsiveness; the backend independently saves
    // this same text (and its own reply) to that admin's DB-stored history —
    // see mascotAPI.startChat/services/mascotAgentService.js.
    const nextMessages = [...messages, { role: 'user', content: text }];
    setMessages(nextMessages);
    setInput('');
    setError(null);
    setSending(true);
    try {
      if (publicMode) {
        // No login, no DB history, no tools — a single synchronous call
        // (see mascotAPI.publicChat/runPublicMascotChat), not the job+poll
        // pattern below (which only exists because a tool call can be slow;
        // the public endpoint never calls a tool at all). Resend the visible
        // conversation each time since nothing is persisted server-side for
        // an anonymous visitor.
        const res = await mascotAPI.publicChat(
          nextMessages
            .filter((m) => m.role === 'user' || m.role === 'assistant')
            .map((m) => ({ role: m.role, content: m.content }))
        );
        const replyText = res?.data?.reply || 'Bağışlayın, cavab ala bilmədim.';
        setMessages((prev) => [...prev, { role: 'assistant', content: replyText }]);
        return;
      }

      // A mascot reply can involve a slow real action (product creation,
      // Checkila Smart listing) that takes well over a minute — /mascot/chat
      // only kicks the job off and returns a jobId right away, so this polls
      // GET /mascot/chat/:jobId until it's done instead of holding one long
      // connection open (which a reverse proxy in front of the server can
      // cut before the real reply ever arrives).
      const startRes = await mascotAPI.startChat(text);
      const jobId = startRes?.data?.jobId;
      if (!jobId) throw new Error('Cavab gözlənilmədi (jobId yoxdur)');

      const deadline = Date.now() + 180000;
      let result = null;
      for (;;) {
        const statusRes = await mascotAPI.getChatStatus(jobId);
        const data = statusRes?.data || {};
        if (data.status !== 'processing') {
          result = data;
          break;
        }
        if (Date.now() >= deadline) {
          result = { status: 'error', error: 'Cavab gözləmə vaxtı bitdi' };
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }

      if (result.status === 'error') throw new Error(result.error || 'Checkila köməkçisi uğursuz oldu');

      // Tell whichever of Products/Listings pages is currently open to
      // refetch its own data — see TOOL_REFRESH_EVENTS above.
      dispatchRefreshEventsForActions(result.actions);

      // A genuine reaction, not just a text reply: cheer after a real
      // success, but tone it down to a respectful nod (not a party) when
      // every successful action this turn was a deletion — "done" isn't
      // always something worth celebrating.
      const successfulActions = Array.isArray(result.actions) ? result.actions.filter((a) => a && !a.result?.error) : [];
      if (successfulActions.length) {
        const allDestructive = successfulActions.every((a) => /^delete_/.test(a.tool || ''));
        triggerMascotReaction(motionRef, allDestructive ? 'salute' : 'celebrate');
      }

      // devisoHtml (the "copy HTML" button), orderDetails (the "copy
      // address" button), and resultCards (image+fields+"Bax" cards) — see
      // buildMessageExtras, shared with the chat-history reload path so a
      // refresh rebuilds the exact same rich content.
      const { devisoHtml, orderDetails, resultCards, moreLinks } = buildMessageExtras(result.actions);

      const replyText = result.reply || 'Bağışlayın, cavab ala bilmədim.';
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: replyText,
          devisoHtml,
          orderDetails,
          resultCards,
          moreLinks,
        },
      ]);
    } catch (e) {
      setError(e?.response?.data?.error || e.message || 'Xəta baş verdi');
      triggerMascotReaction(motionRef, 'confused');
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  // Anchor the panel above/left of the mascot, clamped to the viewport.
  const panelWidth = 370;
  const panelHeight = 480;
  const left = Math.min(Math.max(8, anchor.x - panelWidth + WIDGET_SIZE), window.innerWidth - panelWidth - 8);
  const top = Math.min(Math.max(8, anchor.y - panelHeight - 12), window.innerHeight - panelHeight - 8);

  return createPortal(
    <div
      style={{ position: 'fixed', left, top, width: panelWidth, height: panelHeight, zIndex: 2147483000 }}
      className={`flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${
        isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'
      }`}
    >
      <div className={`flex items-center justify-between px-4 py-3 border-b ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
        <div className="flex items-center gap-2">
          <Sparkles size={16} className="text-blue-500" />
          <span className={`text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>Checkila Köməkçi</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={onReset}
            title="Söhbəti təmizlə"
            className={`p-1 rounded-lg ${isDark ? 'hover:bg-slate-800 text-slate-400' : 'hover:bg-slate-100 text-slate-500'}`}
          >
            <Trash2 size={15} />
          </button>
          <button onClick={onClose} className={`p-1 rounded-lg ${isDark ? 'hover:bg-slate-800 text-slate-400' : 'hover:bg-slate-100 text-slate-500'}`}>
            <X size={16} />
          </button>
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
        {messages.map((m, i) => (
          <div key={i} className={`flex fade-in ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap leading-relaxed ${
                m.role === 'user'
                  ? 'bg-blue-600 text-white rounded-br-sm'
                  : isDark
                  ? 'bg-slate-800 text-slate-100 rounded-bl-sm'
                  : 'bg-slate-100 text-slate-800 rounded-bl-sm'
              }`}
            >
              {/* When a result card is showing, it already carries every
                  field the text reply would otherwise restate — the admin
                  asked for just the card, not both, so skip the text bubble
                  content entirely in that case (the card itself always
                  renders below, regardless). */}
              {!hasNavigableResultCards(m.resultCards) && <div>{m.content}</div>}
              {m.devisoHtml && <DevisoCopyButton payload={m.devisoHtml} isDark={isDark} />}
              {m.orderDetails && <OrderBuyerCopyButton payload={m.orderDetails} isDark={isDark} />}
              <ResultCardList items={m.resultCards} isDark={isDark} onNavigate={handleResultCardNavigate} />
              {Array.isArray(m.moreLinks) &&
                m.moreLinks.map((link) => (
                  <MoreResultsLink key={link.key} link={link} isDark={isDark} onNavigate={handleResultCardNavigate} />
                ))}
            </div>
          </div>
        ))}
        {sending && (
          <div className="flex justify-start fade-in">
            <div className={`flex items-center gap-1 rounded-2xl rounded-bl-sm px-3.5 py-3 ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
              {[0, 1, 2].map((dot) => (
                <span
                  key={dot}
                  className={`inline-block h-1.5 w-1.5 rounded-full animate-bounce ${isDark ? 'bg-slate-400' : 'bg-slate-500'}`}
                  style={{ animationDelay: `${dot * 0.15}s` }}
                />
              ))}
            </div>
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
      </div>

      <div className={`flex items-end gap-2 p-3 border-t ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={sending}
          rows={2}
          placeholder="Məsələn: B0C7BKZ883 ASIN-li məhsulun Amazon qiymətini 19.99 et"
          className={`flex-1 resize-none rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed min-h-[52px] max-h-32 focus:outline-none focus:ring-2 focus:ring-blue-500 ${
            isDark ? 'bg-slate-800 border-slate-700 text-slate-100 placeholder-slate-500' : 'bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400'
          }`}
        />
        <button
          onClick={send}
          disabled={sending || !input.trim()}
          className="inline-flex items-center justify-center h-11 w-11 rounded-xl bg-blue-600 text-white disabled:opacity-40 hover:bg-blue-700 transition shrink-0"
        >
          <Send size={17} />
        </button>
      </div>
    </div>,
    document.body
  );
}

// ---------------------------------------------------------------------------
// "Visit a random product row" flourish — only on the Products page, only
// while not pinned. The mascot runs over to a random row in the table (or
// grid card — see the data-mascot-product-* attributes in ProductsPage.jsx),
// plays a short climb animation, then shows a speech bubble with a flavor
// line (see backend GET /mascot/flavor-lines) filled in with that product's
// real name/profit.
// ---------------------------------------------------------------------------

const DEFAULT_FLAVOR_LINES = [
  'Uf, bura qədər dırmaşmaq çox vaxt apardı! 😅',
  'Nəfəsim kəsildi, bir azca dincəlim burda.',
  'Aman Allah, bu qədər pillə var imiş burda!',
  'Bir az tərlədim bu dırmaşmaqdan, amma dəyərdi 😄',
  '{productName}-a qədər gəldim, möhkəm imiş bu!',
  'Bilirsinizmi, {productName} satmaqla {profit}$ qazanırsınız? 💰',
  'Elə buradan görürəm ki, {productName} yaxşı gedir!',
  'Yorulmayasınız, işləriniz qaydasındadır 💪',
  '{productName} üstündə {profit}$ mənfəət var — pis deyil ha!',
  'Deyəsən {productName} bu gün xoş xəbərlər gətirib 😊',
  'Bir az tərlədim, amma gəlməyə dəydi!',
  '{productName}-a baxanda işlərin yaxşı getdiyini görürəm.',
  'Checkila-da hər gün fərqli bir hekayə var.',
  'Sizi izləmək xoşuma gəlir, davam edin belə!',
  'Bir az nəfəs alım, sonra yenə işə qarışaram.',
  '{productName} üçün əməyiniz boşa getməyib, {profit}$ buna sübutdur!',
  'Bura qədər gəlməyimin səbəbi sizə yaxın olmaqdır 😊',
  'Deyəsən bu gün formadayam, tez çatdım bura!',
  'Hər məhsulun öz hekayəsi var, {productName} da maraqlıdır.',
  'Bir az dincəlim, sonra davam edək.',
  'Niyə kompüterlər heç vaxt ac qalmır? Çünki hər zaman bir "bayt" tapırlar 🍪',
  'Mən robotam, amma zarafat etməyi də bacarıram — söz verirəm, ikisini qarışdırmaram 😄',
  '{productName} haqqında zarafat etsəm pis olar, amma {profit}$ mənfəət barədə deyə bilərəm: pis deyil ha! 😄',
  'Bəzən düşünürəm ki, mən də maaş almalıyam — sonra yadıma düşür ki, mən robotam 🤖',
];

// Shown while pinned (no product row to reference, so no {productName}/
// {profit} placeholders here) — used as a fallback when the curated batch
// from the backend (see getFlavorLines) doesn't have enough placeholder-free
// lines loaded yet.
const GENERIC_FLAVOR_LINES = [
  'Burda rahatam, təşəkkürlər 😌',
  'Siz işinizə davam edin, mən burda gözləyirəm.',
  'Bu gün hər şey qaydasındadır!',
  'Bir az darıxdım, danışaq? 💬',
  'Checkila-da gözəl bir gün keçirirsiniz, elə deyilmi?',
  'Hər şey qaydasında görünür, narahat olmayın 👍',
  'Bura pəncərə kimidir, hər şeyi görürəm buradan 👀',
  'Sizi izləyirəm, lazım olsam buradayam 😊',
  'Bu guşəni özümə ev etmişəm artıq 😄',
  'Nə vaxt desəniz hazır olum, sadəcə yazın.',
  'Bir az sakitləşmək lazım idi, elə burda etdim.',
  'Siz işinizdə, mən də öz işimdə — hər şey yaxşıdır.',
  'Gün sakit keçir, bu da yaxşıdır.',
  'Mən həmişə buradayam, narahat olmayın.',
  'Bəzən susmaq da yaxşıdır, sadəcə burda olmaq kifayətdir.',
  'Checkila ailəsinin bir hissəsi olmaq xoşdur.',
  'Bu gün güləsim gəlir, bilirsinizmi niyə? Çünki siz mənə baxırsınız 😄',
  'Mən köməkçiyəm, amma gizli arzum stendap komediyaçı olmaqdır 😄',
  'Sualınız yoxdursa, mən özümə sual verirəm: "niyə mən bura qədər gəldim?" 😄',
];

function fillFlavorLine(template, { productName, profit }) {
  const profitText = Number.isFinite(Number(profit)) ? Number(profit).toFixed(2) : '—';
  return String(template || '')
    .replaceAll('{productName}', productName || 'bu məhsul')
    .replaceAll('{profit}', profitText);
}

// For the pinned "just feeling chatty" bubble, which has no product in
// context — prefer lines that don't need {productName}/{profit} filled in,
// falling back to the small built-in generic set if the AI-generated batch
// turns out to be all product-specific this time.
function pickGenericFlavorLine(lines) {
  const placeholderFree = (Array.isArray(lines) ? lines : []).filter(
    (l) => !l.includes('{productName}') && !l.includes('{profit}')
  );
  const pool = placeholderFree.length ? placeholderFree : GENERIC_FLAVOR_LINES;
  return pool[Math.floor(Math.random() * pool.length)];
}

function pickRandomProductElement() {
  const nodes = Array.from(document.querySelectorAll('[data-mascot-product-id]'));
  const visible = nodes.filter((el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.top > 40 && rect.top < window.innerHeight - 60;
  });
  if (!visible.length) return null;
  return visible[Math.floor(Math.random() * visible.length)];
}

// Position is driven imperatively (see syncBubblePosition in the tick loop
// below), the same way the mascot's own wrapper div is — a ref assigned here
// lets the parent keep the bubble glued to the body's actual on-screen
// position every frame, instead of a React-state anchor that only reflected
// wherever the mascot was the instant the bubble was created (and then went
// stale as soon as the body kept moving, e.g. still finishing its approach
// to the pinned corner).
const SpeechBubble = React.forwardRef(function SpeechBubble({ text, anchor, isDark }, ref) {
  if (!text) return null;
  const width = 230;
  const left = Math.min(Math.max(8, anchor.x + WIDGET_SIZE / 2 - width / 2), window.innerWidth - width - 8);
  const top = Math.max(8, anchor.y - 98);

  return createPortal(
    <div ref={ref} style={{ position: 'fixed', left, top, width, zIndex: 2147482950 }} className="pointer-events-none">
      <div
        className={`relative rounded-2xl border px-3.5 py-2.5 text-xs leading-snug shadow-xl ${
          isDark ? 'bg-slate-800 border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-800'
        }`}
      >
        {text}
        <div
          className={`absolute -bottom-[7px] left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border-b border-r ${
            isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200'
          }`}
        />
      </div>
    </div>,
    document.body
  );
});

// ---------------------------------------------------------------------------
// Wandering widget
// ---------------------------------------------------------------------------

function getCornerPosition() {
  return {
    x: window.innerWidth - WIDGET_SIZE - MARGIN,
    y: window.innerHeight - WIDGET_SIZE - MARGIN,
  };
}

const CUSTOM_POSITION_STORAGE_KEY = 'checkila.mascot.customPosition';

// The spot the admin last DRAGGED the mascot to, if any — used instead of
// the default bottom-right corner while pinned (see the tick loop's `if
// (pinned)` branch), so un-pinning (let it wander) and re-pinning always
// brings it back to the exact same place, not the out-of-the-box corner.
function loadCustomPosition() {
  try {
    const raw = localStorage.getItem(CUSTOM_POSITION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Number.isFinite(parsed?.x) && Number.isFinite(parsed?.y)) return { x: parsed.x, y: parsed.y };
  } catch {
    // Best-effort only — a private window or blocked storage just means no
    // remembered custom position, not a crash.
  }
  return null;
}

function clampToViewport(pos) {
  const maxX = Math.max(MARGIN, window.innerWidth - WIDGET_SIZE - MARGIN);
  const maxY = Math.max(MARGIN, window.innerHeight - WIDGET_SIZE - MARGIN);
  return {
    x: Math.min(Math.max(MARGIN, pos.x), maxX),
    y: Math.min(Math.max(MARGIN, pos.y), maxY),
  };
}

export default function CheckilaMascot({ publicMode = false }) {
  const { isDark } = useTheme();
  const location = useLocation();
  const containerRef = useRef(null);
  const wrapperRef = useRef(null);
  // The admin's own last-dragged spot (see handlePointerUp below) — read
  // once here so a pinned mascot starts exactly there on mount instead of
  // flashing at the default corner first.
  const customPositionRef = useRef(loadCustomPosition());
  const posRef = useRef(customPositionRef.current || getCornerPosition());
  const targetRef = useRef({ ...posRef.current });
  const nextTargetAtRef = useRef(0);
  // Tracks an in-progress drag (pointerdown -> pointermove -> pointerup) on
  // the mascot itself — see handlePointerDown/Move/Up. `moved` only flips to
  // true once the pointer has actually traveled past a small threshold, so a
  // plain click/tap (no real movement) still opens/closes the chat exactly
  // as before instead of being swallowed as a zero-distance drag.
  const dragStateRef = useRef({ active: false, moved: false, startX: 0, startY: 0, offsetX: 0, offsetY: 0 });
  // Mutated directly by the wander loop below and read directly by
  // MascotScene's own render loop — see that component's comment on why this
  // is a plain ref instead of React state.
  const motionRef = useRef({
    isMoving: false,
    direction: 1,
    climbing: false,
    climbProgress: 0,
    forcedMood: null,
    forcedMoodStart: 0,
    forcedMoodUntil: 0,
  });
  // "Visit a random product row" state machine — see the tick loop below.
  // phase: 'idle' | 'traveling' | 'climbing' | 'bubble'.
  const visitRef = useRef({ phase: 'idle', el: null, productName: '', profit: null });
  const nextVisitAtRef = useRef(performance.now() + 6000 + Math.random() * 8000);
  const phaseUntilRef = useRef(0);
  const climbStartAtRef = useRef(0);
  const flavorLinesRef = useRef(DEFAULT_FLAVOR_LINES);
  // Pinned mode has no product to visit/climb to, but should still feel
  // alive — a separate, independent timer for just popping up a feelings
  // bubble while parked in the corner (see the tick loop's `if (pinned)`
  // branch).
  const pinnedBubbleActiveRef = useRef(false);
  const pinnedBubbleUntilRef = useRef(0);
  const nextPinnedBubbleAtRef = useRef(performance.now() + 7000 + Math.random() * 8000);
  const [chatOpen, setChatOpen] = useState(false);
  const [anchor, setAnchor] = useState({ x: 60, y: 60 });
  const [bubble, setBubble] = useState(null); // { text, anchor } | null
  // The bubble's DOM node — see syncBubblePosition in the tick loop, which
  // repositions it imperatively every frame so it stays glued to the mascot
  // even while the mascot itself keeps moving (position updates on the
  // mascot's own wrapper are likewise imperative, not React state, for the
  // same reason: a 60fps state update would be wasteful re-rendering).
  const bubbleWrapperRef = useRef(null);
  // Chat history lives in MySQL (mascot_chat_messages), scoped per admin —
  // loaded once on mount; the greeting below is shown locally whenever that
  // admin has no saved history yet, never written to the DB itself (only
  // real exchanges are).
  const [chatMessages, setChatMessages] = useState([publicMode ? PUBLIC_GREETING_MESSAGE : DEFAULT_GREETING_MESSAGE]);

  useEffect(() => {
    // A logged-out visitor has no token, and getChatHistory requires one —
    // calling it anyway would hit the api.js request interceptor's
    // no-token-on-a-non-public-URL branch, which hard-redirects the whole
    // page to /login. There's also nothing to load: public chat history
    // isn't persisted server-side at all (see mascotAPI.publicChat).
    if (publicMode) return undefined;
    let cancelled = false;
    mascotAPI
      .getChatHistory()
      .then((res) => {
        const stored = res?.data?.messages;
        if (!cancelled && Array.isArray(stored) && stored.length) {
          // Rebuilds the exact same rich cards/copy-buttons the admin saw
          // live, from the actions persisted alongside each reply (see
          // routes/mascot.js's saveChatMessage) — without this, a refresh
          // would silently drop every card back to a bare text bubble.
          setChatMessages(
            stored.map(({ role, content, actions }) => ({
              role,
              content,
              ...(role === 'assistant' ? buildMessageExtras(actions) : {}),
            }))
          );
        }
      })
      .catch(() => {
        // Keep the local greeting — not worth surfacing an error for this.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const resetChatHistory = useCallback(() => {
    setChatMessages([publicMode ? PUBLIC_GREETING_MESSAGE : DEFAULT_GREETING_MESSAGE]);
    // Same no-token/non-public-URL concern as the chat-history load above —
    // there's nothing to clear server-side for a public visitor anyway.
    if (publicMode) return;
    mascotAPI.clearChatHistory().catch(() => {
      // Best-effort — the local reset already happened either way.
    });
  }, [publicMode]);

  useEffect(() => {
    // Same no-token/non-public-URL concern as above — and moot anyway, since
    // the "visit a random product row" flourish these lines are for only
    // runs on /products, which a logged-out visitor never has open.
    if (publicMode) return undefined;
    let cancelled = false;
    mascotAPI
      .getFlavorLines()
      .then((res) => {
        const lines = res?.data?.lines;
        if (!cancelled && Array.isArray(lines) && lines.length) {
          flavorLinesRef.current = lines;
        }
      })
      .catch(() => {
        // Keep the built-in default lines — this is a cosmetic flourish, not
        // worth surfacing an error for.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const [pinned, setPinned] = useState(() => {
    try {
      // Defaults to pinned (bottom-right corner) until the admin explicitly
      // un-pins it at least once — free wandering is opt-in, not the
      // out-of-the-box behavior.
      const stored = localStorage.getItem(PIN_STORAGE_KEY);
      return stored === null ? true : stored === '1';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(PIN_STORAGE_KEY, pinned ? '1' : '0');
    } catch {
      // Best-effort only — a private window or blocked storage just means
      // the pinned choice won't be remembered next visit.
    }
  }, [pinned]);

  const pickNewTarget = useCallback(() => {
    const maxX = window.innerWidth - WIDGET_SIZE - MARGIN;
    const maxY = window.innerHeight - WIDGET_SIZE - MARGIN;
    targetRef.current = {
      x: MARGIN + Math.random() * Math.max(1, maxX - MARGIN),
      y: MARGIN + Math.random() * Math.max(1, maxY - MARGIN),
    };
    nextTargetAtRef.current = performance.now() + 4000 + Math.random() * 5000;
  }, []);

  useEffect(() => {
    if (!pinned) pickNewTarget();

    let frameId;
    // Constant speed (px/sec) rather than an exponential lerp — a lerp
    // covers most of the distance in its first few frames and then crawls
    // the last little bit, which (especially over the short hops this does)
    // reads as an instant jump rather than a visible run. A fixed speed
    // keeps it on screen, actually running, for a consistent, noticeable
    // stretch of time no matter the distance.
    const RUN_SPEED_PX_PER_SEC = 260;
    const CLIMB_DURATION_MS = 1900;
    let lastTickAt = performance.now();

    const isProductsPage = location.pathname.startsWith('/products');

    const resetVisit = () => {
      visitRef.current = { phase: 'idle', el: null, productName: '', profit: null };
      motionRef.current.climbing = false;
      setBubble(null);
    };

    // Keeps the speech bubble glued above the mascot's actual on-screen
    // position every frame — same formula SpeechBubble uses for its own
    // initial placement, just applied imperatively so it never goes stale
    // while the body keeps moving (e.g. still travelling to the pinned
    // corner when the "feelings" bubble fires).
    const syncBubblePosition = (pos) => {
      const node = bubbleWrapperRef.current;
      if (!node) return;
      const width = 230;
      const left = Math.min(Math.max(8, pos.x + WIDGET_SIZE / 2 - width / 2), window.innerWidth - width - 8);
      const top = Math.max(8, pos.y - 98);
      node.style.left = `${left}px`;
      node.style.top = `${top}px`;
    };

    const tick = () => {
      const now = performance.now();
      const dtSec = Math.min(0.05, (now - lastTickAt) / 1000);
      lastTickAt = now;

      // Pinning or opening the chat always wins — drop whatever visit was in
      // progress rather than letting it fight the corner/chat anchor.
      if ((pinned || chatOpen || !isProductsPage) && visitRef.current.phase !== 'idle') {
        resetVisit();
      }
      // Un-pinning (or opening chat) mid-bubble clears it too, the same way.
      if ((!pinned || chatOpen) && pinnedBubbleActiveRef.current) {
        pinnedBubbleActiveRef.current = false;
        setBubble(null);
      }

      // An active drag drives posRef/the DOM directly (see handlePointerMove)
      // — the tick loop must not fight it by also chasing a wander/pin
      // target this same frame.
      if (!chatOpen && wrapperRef.current && !dragStateRef.current.active) {
        const visit = visitRef.current;

        if (pinned) {
          targetRef.current = clampToViewport(customPositionRef.current || getCornerPosition());
          // Independent of the product-row "visit" flow above (which never
          // runs while pinned) — just a periodic feelings bubble while
          // parked in the corner, picked from placeholder-free flavor lines.
          if (pinnedBubbleActiveRef.current) {
            if (now >= pinnedBubbleUntilRef.current) {
              pinnedBubbleActiveRef.current = false;
              setBubble(null);
              nextPinnedBubbleAtRef.current = now + 10000 + Math.random() * 10000;
            }
          } else if (now >= nextPinnedBubbleAtRef.current) {
            const text = pickGenericFlavorLine(flavorLinesRef.current);
            pinnedBubbleActiveRef.current = true;
            pinnedBubbleUntilRef.current = now + 4500;
            setBubble({ text, anchor: { x: posRef.current.x, y: posRef.current.y } });
          }
        } else if (visit.phase === 'idle' && isProductsPage && now >= nextVisitAtRef.current) {
          const el = pickRandomProductElement();
          if (el) {
            const rect = el.getBoundingClientRect();
            const maxX = window.innerWidth - WIDGET_SIZE - MARGIN;
            const maxY = window.innerHeight - WIDGET_SIZE - MARGIN;
            targetRef.current = {
              x: Math.min(Math.max(MARGIN, rect.left + rect.width / 2 - WIDGET_SIZE / 2), maxX),
              y: Math.min(Math.max(MARGIN, rect.top - WIDGET_SIZE + 24), maxY),
            };
            visitRef.current = {
              phase: 'traveling',
              el,
              productName: el.dataset.mascotProductName || '',
              profit: el.dataset.mascotProductProfit || null,
            };
          }
          // Whether or not a row was found, don't retry again for a while —
          // an empty/loading Products table shouldn't spin this check every
          // frame.
          nextVisitAtRef.current = now + 9000 + Math.random() * 9000;
        } else if (visit.phase === 'idle' && now >= nextTargetAtRef.current) {
          pickNewTarget();
        }

        const pos = posRef.current;
        const target = targetRef.current;
        const dx = target.x - pos.x;
        const dy = target.y - pos.y;
        const dist = Math.hypot(dx, dy);

        if (dist > 2) {
          const travel = Math.min(dist, RUN_SPEED_PX_PER_SEC * dtSec);
          pos.x += (dx / dist) * travel;
          pos.y += (dy / dist) * travel;
        }
        wrapperRef.current.style.left = `${pos.x}px`;
        wrapperRef.current.style.top = `${pos.y}px`;
        syncBubblePosition(pos);

        const arrived = dist <= 3;
        motionRef.current.isMoving = !arrived;
        if (Math.abs(dx) > 1) motionRef.current.direction = dx >= 0 ? 1 : -1;

        // Visit phase transitions: traveling -> climbing -> bubble -> idle.
        if (visit.phase === 'traveling' && arrived) {
          visitRef.current.phase = 'climbing';
          motionRef.current.climbing = true;
          climbStartAtRef.current = now;
          phaseUntilRef.current = now + CLIMB_DURATION_MS;
        } else if (visit.phase === 'climbing') {
          motionRef.current.climbProgress = Math.min(1, (now - climbStartAtRef.current) / CLIMB_DURATION_MS);
          if (now >= phaseUntilRef.current) {
            visitRef.current.phase = 'bubble';
            motionRef.current.climbing = false;
            const lines = flavorLinesRef.current;
            const template = lines[Math.floor(Math.random() * lines.length)];
            const text = fillFlavorLine(template, { productName: visit.productName, profit: visit.profit });
            setBubble({ text, anchor: { x: pos.x, y: pos.y } });
            phaseUntilRef.current = now + 4500;
          }
        } else if (visit.phase === 'bubble' && now >= phaseUntilRef.current) {
          resetVisit();
          nextTargetAtRef.current = now; // pick a fresh wander target right away
        }
      } else {
        motionRef.current.isMoving = false;
        motionRef.current.climbing = false;
      }
      frameId = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frameId);
  }, [chatOpen, pinned, pickNewTarget, location.pathname]);

  const handleClick = () => {
    const pos = posRef.current;
    setAnchor({ x: pos.x, y: pos.y });
    setChatOpen((v) => !v);
  };

  const togglePinned = (e) => {
    e.stopPropagation();
    setPinned((v) => !v);
  };

  // Lets the admin grab the mascot and drag it anywhere on screen. Pointer
  // Capture (not window-level listeners) keeps every move/up event routed to
  // this same element even once the cursor leaves its small bounds — the
  // standard, simplest way to implement a drag with the Pointer Events API.
  const handlePointerDown = (e) => {
    if (e.button != null && e.button !== 0) return; // left click / primary touch only
    dragStateRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - posRef.current.x,
      offsetY: e.clientY - posRef.current.y,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handlePointerMove = (e) => {
    const drag = dragStateRef.current;
    if (!drag.active) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 5) return; // still within click-tolerance, not a drag yet
      drag.moved = true;
      if (chatOpen) setChatOpen(false); // don't trail a stale anchor while it moves
    }
    const next = clampToViewport({ x: e.clientX - drag.offsetX, y: e.clientY - drag.offsetY });
    posRef.current = next;
    targetRef.current = next;
    if (wrapperRef.current) {
      wrapperRef.current.style.left = `${next.x}px`;
      wrapperRef.current.style.top = `${next.y}px`;
    }
  };

  const handlePointerUp = (e) => {
    const wasDragging = dragStateRef.current.moved;
    dragStateRef.current = { active: false, moved: false, startX: 0, startY: 0, offsetX: 0, offsetY: 0 };
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    if (!wasDragging) {
      handleClick();
      return;
    }
    // A real drag — remember this exact spot so un-pinning (wander) then
    // re-pinning always brings it back here, not the default corner, and
    // pin it now: dropping it somewhere specific only means something while
    // it actually stays there.
    customPositionRef.current = { ...posRef.current };
    try {
      localStorage.setItem(CUSTOM_POSITION_STORAGE_KEY, JSON.stringify(customPositionRef.current));
    } catch {
      // Best-effort only.
    }
    if (!pinned) setPinned(true);
  };

  return (
    <>
      <div
        ref={wrapperRef}
        style={{
          position: 'fixed',
          left: posRef.current.x,
          top: posRef.current.y,
          width: WIDGET_SIZE,
          height: WIDGET_SIZE,
          zIndex: 2147482900,
        }}
      >
        <button
          type="button"
          onClick={togglePinned}
          title={pinned ? 'Sərbəst gəzsin' : 'Sağ-alt küncdə qalsın'}
          className={`absolute -top-1 -right-1 z-10 flex h-6 w-6 items-center justify-center rounded-full border shadow transition ${
            pinned
              ? 'bg-blue-600 text-white border-blue-700'
              : isDark
              ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
              : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
          }`}
        >
          {pinned ? <Pin size={11} /> : <PinOff size={11} />}
        </button>
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            width: '100%',
            height: '100%',
            cursor: 'grab',
            touchAction: 'none',
            filter: chatOpen ? 'drop-shadow(0 0 14px rgba(59,130,246,0.55))' : 'drop-shadow(0 6px 12px rgba(0,0,0,0.25))',
          }}
          title="Checkila Köməkçi (tutub sürüşdürə bilərsiniz)"
        >
          <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
          <MascotScene containerRef={containerRef} motionRef={motionRef} />
        </div>
      </div>
      {chatOpen && (
        <ChatPanel
          messages={chatMessages}
          setMessages={setChatMessages}
          onReset={resetChatHistory}
          anchor={anchor}
          onClose={() => setChatOpen(false)}
          isDark={isDark}
          motionRef={motionRef}
          publicMode={publicMode}
        />
      )}
      {!chatOpen && bubble && (
        <SpeechBubble ref={bubbleWrapperRef} text={bubble.text} anchor={bubble.anchor} isDark={isDark} />
      )}
    </>
  );
}
