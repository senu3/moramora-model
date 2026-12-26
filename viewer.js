import { setupEnvironment } from './water.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import modelUrl from './public/models/sunfish_game_compressed.glb?url';

const $ = selector => document.querySelector(selector);
const stage = $('#stage');
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, .01, 100);
const views = {
  oblique: [[0,0,0], [5,1.3,4.5]],
  side: [[0,0,0], [1,0,0]],
  front: [[0,0,0], [0,0,1]],
  rear: [[0,0,0], [0,0,-1]],
  mouth: [[0,-.019,1.565], [.255,.021,.445], .52],
  eye: [[.32,.16,1.03], [.83,.14,.67], .95],
  gill: [[.47,.02,.6], [1.18,.08,.5], 1.05],
  fin: [[.52,.12,.398], [.94,0,.102], 1.25],
};

function setupCamera(renderer) {
  camera.position.z = 7;
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.minDistance = .12;
  controls.maxDistance = 50;
  const buttons = document.querySelectorAll('[data-view]');
  let fit = 1, transition;
  function select(name) {
    buttons.forEach(button => button.setAttribute('aria-pressed', button.dataset.view === name));
  }
  function resize() {
    const width = stage.clientWidth, height = stage.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const next = 1 / Math.min(1, camera.aspect);
    const ratio = next / fit;
    camera.position.sub(controls.target).multiplyScalar(ratio).add(controls.target);
    if (transition) {
      transition.from.radius *= ratio;
      transition.to.radius *= ratio;
    }
    fit = next;
    controls.update();
  }
  new ResizeObserver(resize).observe(stage);
  new ResizeObserver(() => {
    stage.style.setProperty('--panel-height', $('aside').offsetHeight + 'px');
  }).observe($('aside'));
  resize();

  function move(name, instant = false) {
    select(name);
    const [center, direction, distance = 7] = views[name];
    const target = new THREE.Vector3(...center);
    const offset = new THREE.Vector3(...direction).setLength(distance * fit);
    if (instant || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      transition = null;
      controls.target.copy(target);
      camera.position.copy(target).add(offset);
      controls.update();
      return;
    }
    const from = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    const to = new THREE.Spherical().setFromVector3(offset);
    to.theta -= Math.round((to.theta - from.theta) / (2 * Math.PI)) * 2 * Math.PI;
    transition = { start: performance.now(), origin: controls.target.clone(), target, from, to };
  }
  buttons.forEach(button => button.onclick = () => move(button.dataset.view));
  controls.addEventListener('start', () => {
    transition = null;
    select(null);
  });
  move('oblique', true);
  function update(now) {
    if (!transition) return;
    const { start, origin, target, from, to } = transition;
    const t = THREE.MathUtils.smoothstep(now - start, 0, 420);
    const mix = key => THREE.MathUtils.lerp(from[key], to[key], t);
    controls.target.lerpVectors(origin, target, t);
    camera.position.setFromSphericalCoords(mix('radius'), mix('phi'), mix('theta')).add(controls.target);
    controls.update();
    if (t === 1) transition = null;
  }
  return { move, update };
}

function setupPlayback(model, view, environment) {
  const mixer = new THREE.AnimationMixer(model.scene);
  const clip = model.animations[0];
  mixer.clipAction(clip).play();
  const timeline = $('#time'), speed = $('#speed'), play = $('#play');
  timeline.max = clip.duration;
  let loopOffset = 0; // Keep the light continuous across swim loops.
  let time = 0, last = null, playing = true;
  const parts = Object.entries({mouth:'Mouth_Open', gill:'Gill_Open', bulge:'Gill_Bulge'}).map(([id, key]) => {
    const input = $('#' + id), output = $('output[for="' + id + '"]');
    const bindings = [];
    model.scene.traverse(mesh => {
      const index = mesh.morphTargetDictionary?.[key];
      if (index !== undefined) bindings.push({ weights: mesh.morphTargetInfluences, index });
    });
    input.oninput = () => {
      setPlaying(false);
      for (const { weights, index } of bindings) weights[index] = input.valueAsNumber / 100;
      output.value = input.value + '%';
    };
    return { input, output, bindings };
  });

  // Restore the last sampled weights even when the mixer skips unchanged tracks.
  function restore() {
    for (const { bindings } of parts) {
      for (const binding of bindings) binding.weights[binding.index] = binding.sample;
    }
  }
  function sample(seconds) {
    environment.update(loopOffset + seconds);
    time = seconds;
    mixer.setTime(Math.min(time, clip.duration - 1e-6));
    timeline.value = time;
    $('#clock').textContent = time.toFixed(1) + ' / ' + clip.duration.toFixed(1) + ' 秒';
    for (const { input, output, bindings } of parts) {
      for (const binding of bindings) binding.sample = binding.weights[binding.index];
      input.value = Math.round(bindings[0].sample * 100);
      output.value = input.value + '%';
    }
  }
  function setPlaying(value) {
    playing = value;
    last = null;
    play.title = playing ? '一時停止' : '再生';
    play.setAttribute('aria-label', play.title);
    $('#play path').setAttribute('d', playing ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M6 3v18l15-9z');
    if (playing) restore();
  }
  play.onclick = () => setPlaying(!playing);
  timeline.oninput = () => {
    restore();
    sample(timeline.valueAsNumber);
    last = null;
  };
  $('#restore').onclick = () => {
    restore();
    sample(time);
  };
  $('#reset').onclick = () => {
    $('details').open = false;
    speed.value = '1';
    environment.reset();
    loopOffset = 0;
    view.move('oblique');
    setPlaying(true);
    sample(0);
  };
  document.addEventListener('visibilitychange', () => last = null);
  sample(0);
  return now => {
    if (!playing || document.hidden) return;
    if (last !== null) {
      const next = time + (now - last) * speed.value / 1000;
      loopOffset += next - next % clip.duration;
      sample(next % clip.duration);
    }
    last = now;
  };
}

async function start() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  stage.append(renderer.domElement);
  const view = setupCamera(renderer);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const model = await loader.loadAsync(modelUrl, event => {
    if (!event.total) return;
    $('progress').value = event.loaded / event.total;
    if (event.loaded === event.total) $('#loading p').textContent = '表示を準備中…';
  });
  scene.add(model.scene);
  const environment = setupEnvironment(scene, model.scene, $('#environment'));
  const advance = setupPlayback(model, view, environment);
  const visibility = $('#visibility');
  visibility.onclick = () => {
    const hidden = document.body.classList.toggle('clean');
    visibility.title = hidden ? '操作を表示' : '操作を隠す';
    visibility.setAttribute('aria-label', visibility.title);
  };
  if (matchMedia('(pointer: coarse)').matches) $('#hint').textContent = 'ドラッグで回転　·　ピンチで拡大・縮小';
  function frame(now) {
    advance(now);
    view.update(now);
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  renderer.render(scene, camera);
  $('#loading').hidden = true;
  document.body.classList.add('ready');
  requestAnimationFrame(frame);
}

start().catch(error => {
  console.error(error);
  $('#loading p').textContent = '表示できなかった。通信環境とWebGL対応を確認。';
  $('progress').hidden = true;
  $('#retry').hidden = false;
  $('#retry').onclick = () => location.reload();
});
