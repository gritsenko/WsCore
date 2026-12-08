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
  /** Device pixels per low-resolution pixel now: whole at rest, between two while zooming. */
  private scale = 1;
  /** The whole scale the zoom asks for; `tick` eases `scale` to it. */
  private wholeScale = 0;
  /** The low-resolution target's allocated size (it only grows; a viewport uses part of it). */
  private capacityWidth = 0;
  private capacityHeight = 0;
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
    private shortSide = targetShortSide,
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
      // Linear, for the sharp-bilinear blit below: at a whole scale it samples texel centres
      // only (as nearest would), between two scales it blends just the seams.
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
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
        textureSize: { value: new THREE.Vector2(1, 1) },
        outSize: { value: new THREE.Vector2(1, 1) },
      },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform sampler2D picture;
        uniform vec2 offset;
        uniform float scale;
        uniform vec2 lowSize;
        uniform vec2 textureSize;
        uniform vec2 outSize;
        void main() {
          vec2 at = (floor(gl_FragCoord.xy) + 0.5 - outSize * 0.5) / scale + lowSize * 0.5 + offset;
          // Sharp bilinear: flat inside a low-resolution pixel, blended only across the one
          // device pixel that straddles its edge — even pixels at any (fractional) scale.
          vec2 cell = floor(at);
          vec2 fromCentre = at - cell - 0.5;
          vec2 region = vec2(0.5 - 0.5 / scale);
          vec2 inside = (fromCentre - clamp(fromCentre, -region, region)) * scale + 0.5;
          gl_FragColor = texture2D(picture, (cell + inside) / textureSize);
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
    // A new window size is taken at once; a new zoom eases (tick).
    this.wholeScale = this.wholeFor(this.shortSide);
    this.scale = this.wholeScale;
    this.apply();
  }

  private wholeFor(shortSide: number): number {
    return Math.max(1, Math.round(Math.min(this.deviceWidth, this.deviceHeight) / shortSide));
  }

  /** Sizes the low-resolution picture, the camera and the blit for the scale now. */
  private apply(): void {
    const width = this.deviceWidth;
    const height = this.deviceHeight;
    // One spare pixel on each side covers the sub-pixel shift.
    this.lowWidth = Math.ceil(width / this.scale) + 2;
    this.lowHeight = Math.ceil(height / this.scale) + 2;
    if (this.lowWidth > this.capacityWidth || this.lowHeight > this.capacityHeight) {
      // Room for the zoomed-out picture too, so easing between scales never reallocates.
      this.capacityWidth = Math.max(
        this.lowWidth,
        Math.ceil(width / Math.max(1, this.wholeScale - 2)) + 2
      );
      this.capacityHeight = Math.max(
        this.lowHeight,
        Math.ceil(height / Math.max(1, this.wholeScale - 2)) + 2
      );
      this.target.setSize(this.capacityWidth, this.capacityHeight);
    }
    this.target.viewport.set(0, 0, this.lowWidth, this.lowHeight);
    this.target.scissor.set(0, 0, this.lowWidth, this.lowHeight);
    this.target.scissorTest = true;
    const halfX = (this.lowWidth * unitsPerPixel) / 2;
    const halfY = (this.lowHeight * unitsPerPixel) / 2;
    Object.assign(this.camera, { left: -halfX, right: halfX, top: halfY, bottom: -halfY });
    this.camera.updateProjectionMatrix();
    const uniforms = this.blit.uniforms;
    uniforms.scale.value = this.scale;
    uniforms.lowSize.value.set(this.lowWidth, this.lowHeight);
    uniforms.textureSize.value.set(this.capacityWidth, this.capacityHeight);
    uniforms.outSize.value.set(width, height);
  }

  /**
   * Changes the zoom: how many low-resolution pixels the short side aims at. At rest the
   * picture is scaled by whole device pixels (4 → 3 → 2 on a 1080-pixel screen); `tick`
   * eases from one to the next.
   * @param at once: jump there instead of easing
   */
  setShortSide(shortSide: number, at = false): void {
    if (shortSide === this.shortSide) return;
    this.shortSide = shortSide;
    this.wholeScale = this.wholeFor(shortSide);
    if (at && this.scale !== this.wholeScale) {
      this.scale = this.wholeScale;
      this.apply();
    }
  }

  /** Eases the scale towards the whole one the zoom asks for (call every frame). */
  tick(seconds: number): void {
    if (this.scale === this.wholeScale) return;
    const left = this.wholeScale - this.scale;
    this.scale =
      Math.abs(left) < 0.01 ? this.wholeScale : this.scale + left * (1 - Math.exp(-seconds * 5));
    this.apply();
  }

  /** Device pixels per low-resolution pixel the view settles at (whole; the HUD's unit). */
  get pixelScale(): number {
    return this.wholeScale;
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
