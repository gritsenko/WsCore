import * as THREE from 'three';
import { CargoKind, type CityOrder } from '../CityBridge';
import { money } from '../hud/Format';
import { markerColors, MarkerIcon, markerMesh } from '../world/MarkerModel';
import type { PixelView } from './PixelView';
import { beamMaterial, voxelGeometry } from './VoxelMaterial';

type GroundTop = (x: number, z: number) => number;

interface Marker {
  icon: THREE.Mesh;
  beam: THREE.Mesh;
  tag: HTMLElement;
  kind: MarkerIcon;
  x: number;
  z: number;
  label: string;
  seed: number;
}

const iconOf = (kind: CargoKind): MarkerIcon =>
  kind === CargoKind.Parcel ? MarkerIcon.Parcel : MarkerIcon.Passenger;
/** The icon turns to the camera (which looks along the diagonal). */
const faceCamera = Math.PI / 4;
const beamHeight = 7;

/**
 * Markers in the world: every free order (an icon bobbing over a pillar of light, with the
 * fare on a label) and the own order's destination (brighter and wider).
 */
export class Markers {
  private readonly orders = new Map<number, Marker>();
  private destination: Marker | null = null;
  private readonly geometries = new Map<MarkerIcon, THREE.BufferGeometry>();
  private readonly beams = new Map<MarkerIcon, THREE.Material>();
  private readonly thin = new THREE.BoxGeometry(0.75, beamHeight, 0.75);
  private readonly wide = new THREE.BoxGeometry(1.5, beamHeight + 3, 1.5);
  private readonly point = new THREE.Vector3();
  private readonly screen = { x: 0, y: 0 };

  constructor(
    private readonly scene: THREE.Scene,
    private readonly tags: HTMLElement,
    private readonly material: THREE.Material,
    private readonly groundTop: GroundTop
  ) {
    this.thin.translate(0, beamHeight / 2, 0);
    this.wide.translate(0, (beamHeight + 3) / 2, 0);
  }

  private add(kind: MarkerIcon, x: number, z: number, seed: number): Marker {
    let geometry = this.geometries.get(kind);
    if (!geometry) {
      geometry = voxelGeometry(markerMesh(kind));
      this.geometries.set(kind, geometry);
    }
    let beamMat = this.beams.get(kind);
    if (!beamMat) {
      beamMat = beamMaterial(markerColors[kind]);
      this.beams.set(kind, beamMat);
    }
    const icon = new THREE.Mesh(geometry, this.material);
    icon.rotation.y = faceCamera;
    icon.renderOrder = 3;
    const beam = new THREE.Mesh(kind === MarkerIcon.Destination ? this.wide : this.thin, beamMat);
    beam.renderOrder = 3;
    icon.visible = beam.visible = false;
    this.scene.add(beam, icon);
    const tag = document.createElement('div');
    tag.className = `tag marker-tag marker-${MarkerIcon[kind].toLowerCase()}`;
    tag.hidden = true;
    this.tags.appendChild(tag);
    return { icon, beam, tag, kind, x, z, label: '', seed };
  }

  private remove(marker: Marker): void {
    this.scene.remove(marker.icon, marker.beam);
    marker.tag.remove();
  }

  /** @param fare what an order would pay this driver (the base fare times the car's rate). */
  syncOrders(orders: readonly CityOrder[], fare: (order: CityOrder) => number): void {
    const seen = new Set<number>();
    for (const order of orders) {
      seen.add(order.id);
      const kind = iconOf(order.kind);
      let marker = this.orders.get(order.id);
      if (marker && marker.kind !== kind) {
        this.remove(marker);
        marker = undefined;
      }
      if (!marker) {
        marker = this.add(kind, order.x, order.z, order.id);
        this.orders.set(order.id, marker);
      }
      marker.x = order.x;
      marker.z = order.z;
      const label = money(fare(order));
      if (label !== marker.label) marker.tag.textContent = marker.label = label;
    }
    for (const [id, marker] of this.orders) {
      if (seen.has(id)) continue;
      this.remove(marker);
      this.orders.delete(id);
    }
  }

  /** Where the own order goes, or null when there is none. */
  setDestination(spot: { x: number; z: number } | null): void {
    if (!spot) {
      if (this.destination) this.remove(this.destination);
      this.destination = null;
      return;
    }
    this.destination ??= this.add(MarkerIcon.Destination, spot.x, spot.z, 0);
    this.destination.x = spot.x;
    this.destination.z = spot.z;
    if (!this.destination.label) this.destination.tag.textContent = this.destination.label = 'Сюда';
  }

  /** Call before rendering: places the markers on the pixel grid. */
  update(now: number, view: PixelView, visible: boolean): void {
    for (const marker of this.all()) {
      const ground = this.groundTop(marker.x, marker.z);
      const own = marker.kind === MarkerIcon.Destination;
      const bob = Math.sin(now / 380 + marker.seed * 1.7) * 0.3;
      marker.beam.position.set(marker.x, ground, marker.z);
      view.snap(marker.beam.position);
      marker.icon.position.set(marker.x, ground + (own ? 4.4 : 3.4) + bob, marker.z);
      view.snap(marker.icon.position);
      marker.icon.visible = marker.beam.visible = visible;
    }
  }

  /** Call after rendering: moves the labels to where their markers were drawn. */
  placeTags(view: PixelView, visible: boolean): void {
    for (const marker of this.all()) {
      const top = marker.kind === MarkerIcon.Destination ? 6.6 : 5.4;
      this.point.set(marker.x, this.groundTop(marker.x, marker.z) + top, marker.z);
      view.toScreen(this.point, this.screen);
      marker.tag.style.transform = `translate(${Math.round(this.screen.x)}px, ${Math.round(this.screen.y)}px)`;
      marker.tag.hidden = !visible;
    }
  }

  private *all(): IterableIterator<Marker> {
    yield* this.orders.values();
    if (this.destination) yield this.destination;
  }

  clear(): void {
    for (const marker of this.all()) this.remove(marker);
    this.orders.clear();
    this.destination = null;
  }
}
