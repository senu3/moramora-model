import * as THREE from 'three';

// Two smooth periodic fields. Generate once, then animate only the lookup coordinates.
function waveMap() {
  const size = 128;
  const data = new Uint8Array(size * size * 2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x * Math.PI * 2 / size, v = y * Math.PI * 2 / size;
      const i = (y * size + x) * 2;
      data[i] = 128 + 48 * Math.sin(3*u + v) + 44 * Math.cos(2*v - u) + 32 * Math.sin(3*v + 2*u);
      data[i+1] = 128 + 50 * Math.cos(2*u - 3*v) + 40 * Math.sin(u + 4*v) + 34 * Math.cos(4*u + v);
    }
  }
  const map = new THREE.DataTexture(data, size, size, THREE.RGFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

const lightPattern = /* glsl */ `
  if (underwater) {
    vec3 n = inverseTransformDirection(normal, viewMatrix);
    float exposureUp = smoothstep(-0.38, 0.82, n.y);
    float depthFade = smoothstep(-0.95, 0.55, waterPosition.y);
    vec2 uv = (waterPosition.xz + waterPosition.y * vec2(0.42, -0.24)) * 0.52;
    // A broad swell bends two crossing wave trains.
    vec2 swell = texture2D(waves, uv * 0.42 + waveTime * vec2(0.031, 0.022)).rg - 0.5;
    uv += 0.16 * swell;
    vec2 a = texture2D(waves, uv + waveTime * vec2(0.072, -0.036)).rg - 0.5;
    vec2 b = texture2D(waves, uv.yx * 0.83 + 0.10 * a + waveTime * vec2(0.043, 0.019)).rg - 0.5;
    vec2 d = abs(a + 0.82 * b);
    vec2 lines = 1.0 - smoothstep(vec2(0.0), vec2(0.105) + 0.5 * fwidth(d), d);
    float focus = 1.12 + 0.76 * swell.x;
    float light = (lines.x + lines.y + 0.45 * lines.x * lines.y) * focus * exposureUp * depthFade;
    reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.36, 0.73, 0.82) * light;
  }
`;

export function setupEnvironment(scene, model, select) {
  const sky = new THREE.HemisphereLight();
  const key = new THREE.DirectionalLight();
  const fill = new THREE.DirectionalLight();
  fill.position.set(-4, 1, -2);
  scene.add(sky, key, fill);
  const uniforms = {
    waves: { value: waveMap() },
    waveTime: { value: 0 },
    underwater: { value: true },
  };
  function change() {
    const water = select.value === 'water';
    uniforms.underwater.value = water;
    document.body.classList.toggle('water', water);
    sky.color.set(water ? 0x9eeaff : 0xeaf2ff);
    sky.groundColor.set(water ? 0x406d94 : 0x8a8170);
    sky.intensity = water ? 2.1 : 2;
    key.color.set(water ? 0xc3f6ff : 0xfff5e8);
    key.position.set(4, water ? 7 : 5, 4);
    key.intensity = 2.4;
    fill.color.set(water ? 0x78dfff : 0xdce8ff);
    fill.intensity = .7;
  }
  select.onchange = change;
  change();
  model.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);
      // transformed already includes morph targets and skinning.
      shader.vertexShader = 'varying vec3 waterPosition;\n' + shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nwaterPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;'
      );
      shader.fragmentShader = `
        varying vec3 waterPosition;
        uniform sampler2D waves;
        uniform float waveTime;
        uniform bool underwater;
      ` + shader.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + lightPattern);
    };
  });
  return {
    update(seconds) { uniforms.waveTime.value = seconds; },
    reset() { select.value = 'water'; change(); },
  };
}
