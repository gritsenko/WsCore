import * as THREE from 'three';
import { cityBridgeSource, DriveKey, type CityCar, type CityState } from './CityBridge';
import { buildDistrict, carModel, label } from './DistrictView';
import './city.css';

const keyboard = new Map([
  ['KeyW', DriveKey.Forward],
  ['ArrowUp', DriveKey.Forward],
  ['KeyS', DriveKey.Reverse],
  ['ArrowDown', DriveKey.Reverse],
  ['KeyA', DriveKey.Left],
  ['ArrowLeft', DriveKey.Left],
  ['KeyD', DriveKey.Right],
  ['ArrowRight', DriveKey.Right],
  ['Space', DriveKey.Handbrake],
]);
const colors = [0x499c99, 0xcb6951, 0x7d8ec7, 0xa2a356, 0xb47caa];

interface CarView {
  model: THREE.Group;
  tag: THREE.Sprite;
  state: CityCar;
}

function start(status: HTMLElement): void {
  const viewport = document.querySelector<HTMLElement>('#viewport')!;
  const speed = document.querySelector<HTMLOutputElement>('#speed')!;
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  viewport.appendChild(renderer.domElement);
  renderer.domElement.tabIndex = 0;
  renderer.domElement.addEventListener('pointerdown', () => renderer.domElement.focus());
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x151f21);
  scene.add(new THREE.HemisphereLight(0xffecd0, 0x3e5a67, 1.65));
  const sun = new THREE.DirectionalLight(0xffc28d, 1.6);
  sun.position.set(-30, 55, 24);
  scene.add(sun);
  buildDistrict(scene);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  function resize(): void {
    const { clientWidth: width, clientHeight: height } = viewport;
    if (!width || !height) return;
    const halfY = Math.max(19, (24 * height) / width);
    const halfX = halfY * (width / height);
    camera.left = -halfX;
    camera.right = halfX;
    camera.top = halfY;
    camera.bottom = -halfY;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(0.85 * Math.min(devicePixelRatio, 1.5));
    renderer.setSize(width, height, false);
  }
  new ResizeObserver(resize).observe(viewport);
  resize();

  const held = new Set<string>();
  const touching = new Map<number, HTMLButtonElement>();
  const reset = () => {
    held.clear();
    for (const button of touching.values()) delete button.dataset.held;
    touching.clear();
  };
  window.addEventListener('keydown', event => {
    if (!keyboard.has(event.code) || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    held.add(event.code);
  });
  window.addEventListener('keyup', event => held.delete(event.code));
  window.addEventListener('blur', reset);
  document.addEventListener('visibilitychange', reset);
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-drive]')) {
    button.addEventListener('pointerdown', event => {
      button.setPointerCapture(event.pointerId);
      touching.set(event.pointerId, button);
      button.dataset.held = '';
    });
    const release = (event: PointerEvent) => {
      touching.delete(event.pointerId);
      if (![...touching.values()].includes(button)) delete button.dataset.held;
    };
    button.addEventListener('lostpointercapture', release);
  }

  const cars = new Map<number, CarView>();
  const portal = new URLSearchParams(location.search).get('_jam_o');
  const hosted = portal !== null && parent !== window;
  let localId = -1;
  let lastSnapshot = -Infinity;
  const target = new THREE.Vector3(-25, 0, 43);
  let tracking = false;
  if (!hosted) status.textContent = 'Для заезда откройте игру на витрине TOX';

  function drop(id: number, view: CarView): void {
    view.tag.material.map?.dispose();
    view.tag.material.dispose();
    for (const part of view.model.children) {
      if (part instanceof THREE.InstancedMesh) part.dispose();
    }
    scene.remove(view.model);
    cars.delete(id);
  }

  window.addEventListener('message', event => {
    if (!hosted || event.origin !== portal || event.source !== parent) return;
    if (event.data?.source !== cityBridgeSource || !event.data.state) return;
    const { cars: states, clientId } = event.data.state as CityState;
    if (localId !== clientId) {
      for (const [id, view] of cars) drop(id, view);
      localId = clientId;
      tracking = false;
    }
    lastSnapshot = performance.now();
    const active = new Set(states.map(car => car.clientId));
    for (const [id, view] of cars) {
      if (!active.has(id)) drop(id, view);
    }

    for (const state of states) {
      const { clientId: id, name, x, z, heading } = state;
      const existing = cars.get(id);
      if (existing) {
        if (existing.state.name !== name) {
          existing.tag.material.map?.dispose();
          existing.tag.material.map = label(name || 'Водитель', '#f4e7cd', '#1b2829');
        }
        existing.state = state;
        continue;
      }

      const model = carModel(id === localId ? 0xf6b840 : colors[id % colors.length]);
      model.position.set(x, 0, z);
      model.rotation.y = -heading;
      const tag = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: label(name || 'Водитель', '#f4e7cd', '#1b2829'),
          transparent: true,
        })
      );
      tag.position.set(0, 1, 2.45);
      tag.scale.set(6, 1.5, 1);
      tag.visible = id !== localId;
      model.add(tag);
      scene.add(model);
      cars.set(id, { model, tag, state });
    }
  });

  let lastFrame = 0;
  let lastSent = -Infinity;
  let previousKeys = 0;
  function draw(now: number): void {
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    let keys = 0;
    for (const code of held) keys |= keyboard.get(code) ?? 0;
    for (const button of touching.values()) keys |= Number(button.dataset.drive);
    if (hosted && (now - lastSent >= 100 || (keys !== previousKeys && now - lastSent >= 35))) {
      parent.postMessage({ source: cityBridgeSource, keys }, portal);
      lastSent = now;
      previousKeys = keys;
    }

    for (const { model, state } of cars.values()) {
      const smoothing = 1 - Math.exp(-19 * dt);
      model.position.x += (state.x - model.position.x) * smoothing;
      model.position.z += (state.z - model.position.z) * smoothing;
      const angle = -state.heading - model.rotation.y;
      model.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * smoothing;
    }

    const local = cars.get(localId);
    const online = now - lastSnapshot <= 1500;
    if (local) {
      if (!tracking) {
        target.copy(local.model.position);
        tracking = true;
      } else {
        target.lerp(local.model.position, 1 - Math.exp(-7 * dt));
      }
    }
    if (hosted) {
      const message = !online
        ? 'Подключаемся к городу…'
        : local
          ? `Машин в городе · ${cars.size}`
          : 'Таксопарк заполнен. Ожидаем свободную машину…';
      if (status.textContent !== message) status.textContent = message;
    }
    speed.value = String(online && local ? Math.round(Math.abs(local.state.speed) * 3.6) : 0);
    camera.position.set(target.x, 62, target.z + 24);
    camera.lookAt(target);
    renderer.render(scene, camera);
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}

const status = document.querySelector<HTMLElement>('#status')!;
try {
  start(status);
} catch (error) {
  status.textContent = 'Не удалось запустить 3D-графику';
  console.error(error);
}
