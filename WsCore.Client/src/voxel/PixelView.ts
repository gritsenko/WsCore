import * as THREE from 'three';

/** World units per low-resolution pixel: a voxel (0.25) spans about two pixels. */
export const unitsPerPixel = 0.125;
/** The low-resolution picture's short side aims at this many pixels. */
const targetShortSide = 300;

/** Which way the camera looks: the default is the classic diagonal view from above. */
export interface ViewAngle {
  /** Turn around the vertical, radians: 0 = looking north (−z), screen up = north. */
  yaw: number;
  /** Height above the horizon, radians: π/2 = straight down. */
  pitch: number;
}

const diagonal: ViewAngle = { yaw: Math.PI / 4, pitch: (42 * Math.PI) / 180 };

/**
 * Draws a scene as crisp pixel art that still scrolls smoothly.
 *
 * The scene is rendered into a small target through an orthographic camera whose
 * position is snapped to that target's pixel grid, so static voxels land on the same
 * pixels every frame (no shimmering). The target is then scaled up to the canvas by a
 * whole number of *device* pixels (exact, never blurred) and shifted by the part of a
 * pixel the snap took away, so following a moving car is smooth rather than steppy.
 */
export class PixelView {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 600);
  /** Unit vectors of the camera: screen right, screen up, and towards the viewer. */
  readonly right = new THREE.Vector3();
  readonly up = new THREE.Vector3();
  readonly back = new THREE.Vector3();
  private readonly target: THREE.WebGLRenderTarget;
  private readonly blitScene = new THREE.Scene();
  private readonly blitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly blit: THREE.ShaderMaterial;
  readonly yaw: number;
  readonly pitch: number;
  private readonly snapped = new THREE.Vector3();
  private readonly offset = new THREE.Vector2();
  private scale = 1;
  private lowWidth = 1;
  private lowHeight = 1;
  private deviceWidth = 1;
  private deviceHeight = 1;

  /**
   * @param shortSide how many low-resolution pixels the picture's short side aims at (fewer =
   * bigger pixels, a closer view).
   * @param angle which way the camera looks (the diagonal view by default).
   */
  constructor(
    private readonly container: HTMLElement,
    private readonly shortSide = targetShortSide,
    angle: ViewAngle = diagonal
  ) {
    const { yaw, pitch } = angle;
    this.yaw = yaw;
    this.pitch = pitch;
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    const canvas = this.renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    this.back.set(
      Math.cos(pitch) * Math.sin(yaw),
      Math.sin(pitch),
      Math.cos(pitch) * Math.cos(yaw)
    );
    this.camera.position.copy(this.back);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
    this.right.setFromMatrixColumn(this.camera.matrixWorld, 0);
    this.up.setFromMatrixColumn(this.camera.matrixWorld, 1);

    this.target = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      type: THREE.HalfFloatType,
      depthBuffer: true,
      stencilBuffer: true, // the cars' silhouettes show only through buildings
    });
    this.blit = new THREE.ShaderMaterial({
      uniforms: {
        picture: { value: this.target.texture },
        offset: { value: this.offset },
        scale: { value: 1 },
        lowSize: { value: new THREE.Vector2(1, 1) },
        outSize: { value: new THREE.Vector2(1, 1) },
      },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform sampler2D picture;
        uniform vec2 offset;
        uniform float scale;
        uniform vec2 lowSize;
        uniform vec2 outSize;
        void main() {
          vec2 at = (floor(gl_FragCoord.xy) + 0.5 - outSize * 0.5) / scale + lowSize * 0.5 + offset;
          gl_FragColor = texelFetch(picture, ivec2(floor(at)), 0);
          #include <colorspace_fragment>
        }`,
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blit);
    quad.frustumCulled = false;
    this.blitScene.add(quad);

    const observer = new ResizeObserver(entries => {
      const entry = entries[0];
      const device = entry.devicePixelContentBoxSize?.[0];
      const dpr = window.devicePixelRatio || 1;
      this.resize(
        device ? device.inlineSize : Math.round(entry.contentRect.width * dpr),
        device ? device.blockSize : Math.round(entry.contentRect.height * dpr)
      );
    });
    try {
      observer.observe(container, { box: 'device-pixel-content-box' });
    } catch {
      observer.observe(container);
    }
    const dpr = window.devicePixelRatio || 1;
    this.resize(Math.round(container.clientWidth * dpr), Math.round(container.clientHeight * dpr));
  }

  private resize(width: number, height: number): void {
    if (!width || !height) return;
    this.deviceWidth = width;
    this.deviceHeight = height;
    this.renderer.setSize(width, height, false);
    this.scale = Math.max(1, Math.round(Math.min(width, height) / this.shortSide));
    // One spare pixel on each side covers the sub-pixel shift.
    this.lowWidth = Math.ceil(width / this.scale) + 2;
    this.lowHeight = Math.ceil(height / this.scale) + 2;
    this.target.setSize(this.lowWidth, this.lowHeight);
    const halfX = (this.lowWidth * unitsPerPixel) / 2;
    const halfY = (this.lowHeight * unitsPerPixel) / 2;
    Object.assign(this.camera, { left: -halfX, right: halfX, top: halfY, bottom: -halfY });
    this.camera.updateProjectionMatrix();
    const uniforms = this.blit.uniforms;
    uniforms.scale.value = this.scale;
    uniforms.lowSize.value.set(this.lowWidth, this.lowHeight);
    uniforms.outSize.value.set(width, height);
  }

  /** Device pixels per low-resolution pixel (whole). */
  get pixelScale(): number {
    return this.scale;
  }

  /** How much of the world the view spans, in world units (for sizing the shadow box). */
  get viewSpan(): number {
    return Math.max(this.lowWidth, this.lowHeight) * unitsPerPixel;
  }

  /** Moves a point within the screen plane onto the pixel grid, so its pixels stay put. */
  snap(position: THREE.Vector3): THREE.Vector3 {
    const a = position.dot(this.right) / unitsPerPixel;
    const b = position.dot(this.up) / unitsPerPixel;
    position.addScaledVector(this.right, (Math.round(a) - a) * unitsPerPixel);
    position.addScaledVector(this.up, (Math.round(b) - b) * unitsPerPixel);
    return position;
  }

  /** The grid point the camera looks at for this focus; render() uses the same. */
  snappedFocus(focus: THREE.Vector3): THREE.Vector3 {
    return this.snap(this.snapped.copy(focus));
  }

  render(scene: THREE.Scene, focus: THREE.Vector3): void {
    this.snappedFocus(focus);
    this.offset.set(
      focus.dot(this.right) / unitsPerPixel - this.snapped.dot(this.right) / unitsPerPixel,
      focus.dot(this.up) / unitsPerPixel - this.snapped.dot(this.up) / unitsPerPixel
    );
    this.camera.position.copy(this.snapped).addScaledVector(this.back, 300);
    this.camera.updateMatrixWorld();
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.blitScene, this.blitCamera);
  }

  /** Where a world point shows up, in CSS pixels from the canvas's top left. */
  toScreen(world: THREE.Vector3, out: { x: number; y: number }): { x: number; y: number } {
    const dx = world.dot(this.right) / unitsPerPixel - this.snapped.dot(this.right) / unitsPerPixel;
    const dy = world.dot(this.up) / unitsPerPixel - this.snapped.dot(this.up) / unitsPerPixel;
    const dpr = this.deviceWidth / Math.max(1, this.container.clientWidth);
    out.x = ((dx - this.offset.x) * this.scale + this.deviceWidth / 2) / dpr;
    out.y = (this.deviceHeight / 2 - (dy - this.offset.y) * this.scale) / dpr;
    return out;
  }

  /**
   * The world point under a screen point (CSS pixels from the canvas's top left) on the
   * horizontal plane at `planeY` — `toScreen` backwards, for aiming with a mouse.
   */
  fromScreen(x: number, y: number, planeY: number, out: THREE.Vector3): THREE.Vector3 {
    const dpr = this.deviceWidth / Math.max(1, this.container.clientWidth);
    const dx = (x * dpr - this.deviceWidth / 2) / this.scale + this.offset.x;
    const dy = (this.deviceHeight / 2 - y * dpr) / this.scale + this.offset.y;
    out
      .copy(this.snapped)
      .addScaledVector(this.right, dx * unitsPerPixel)
      .addScaledVector(this.up, dy * unitsPerPixel);
    return out.addScaledVector(this.back, (planeY - out.y) / this.back.y);
  }

  dispose(): void {
    this.target.dispose();
    this.blit.dispose();
    this.renderer.dispose();
  }
}
