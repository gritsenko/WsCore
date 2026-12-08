import { setText } from '../hud/Dom';
import * as THREE from 'three';
import { CargoKind, type CityOrder } from '../net/Wire';
import { money } from '../hud/Format';
import { MarkerIcon, markerMesh, ringMesh } from '../world/MarkerModel';
import type { PixelView } from '../../voxel/PixelView';
import { voxelGeometry } from '../../voxel/VoxelMaterial';

type GroundTop = (x: number, z: number) => number;

interface Marker {
  /** A flat ring on the ground around the spot. */
  ring: THREE.Mesh;
  /** The parcel's box on the pavement, the destination's arrow; none for a passenger. */
  icon: THREE.Mesh | null;
  tag: HTMLElement;
  kind: MarkerIcon;
  x: number;
  z: number;
  label: string;
  seed: number;
}

const iconOf = (kind: CargoKind): MarkerIcon =>
  kind === CargoKind.Parcel ? MarkerIcon.Parcel : MarkerIcon.Passenger;
/** Lifted a hair off the ground so the ring never fights with the pavement. */
const ringLift = 0.02;
/** Where the label sits above the ground: over the passenger's head, the box, the arrow. */
const tagHeight: Record<MarkerIcon, number> = {
  [MarkerIcon.Passenger]: 2.4,
  [MarkerIcon.Parcel]: 1.6,
  [MarkerIcon.Destination]: 5.2,
};

/**
 * Markers in the world, kept apart so they read at a glance in the pixel view: a flat ring
 * on the ground in the order's colour, the thing itself (the waiting passenger is a
 * pedestrian the server sends; a parcel is a box on the pavement), and a label with an icon
 * and the fare above it. The own destination has a wider dashed ring and a bobbing arrow.
 */
export class Markers {
  private readonly orders = new Map<number, Marker>();
  private destination: Marker | null = null;
  private readonly geometries = new Map<MarkerIcon, THREE.BufferGeometry>();
  private readonly ringGeometries = new Map<MarkerIcon, THREE.BufferGeometry>();
  private readonly point = new THREE.Vector3();
  private readonly screen = { x: 0, y: 0 };

  constructor(
    private readonly scene: THREE.Scene,
    private readonly tags: HTMLElement,
    private readonly material: THREE.Material,
    private readonly groundTop: GroundTop
  ) {}

  private geometry(
    cache: Map<MarkerIcon, THREE.BufferGeometry>,
    kind: MarkerIcon,
    make: (kind: MarkerIcon) => Parameters<typeof voxelGeometry>[0]
  ): THREE.BufferGeometry {
    let geometry = cache.get(kind);
    if (!geometry) {
      geometry = voxelGeometry(make(kind));
      cache.set(kind, geometry);
    }
    return geometry;
  }

  private add(kind: MarkerIcon, x: number, z: number, seed: number): Marker {
    const ring = new THREE.Mesh(this.geometry(this.ringGeometries, kind, ringMesh), this.material);
    ring.receiveShadow = true;
    let icon: THREE.Mesh | null = null;
    if (kind !== MarkerIcon.Passenger) {
      icon = new THREE.Mesh(this.geometry(this.geometries, kind, markerMesh), this.material);
      icon.rotation.order = 'YXZ';
      icon.castShadow = kind === MarkerIcon.Parcel;
      this.scene.add(icon);
      icon.visible = false;
    }
    ring.visible = false;
    this.scene.add(ring);
    const tag = document.createElement('div');
    tag.className = `tag marker-tag marker-${MarkerIcon[kind].toLowerCase()}`;
    tag.hidden = true;
    this.tags.appendChild(tag);
    return { ring, icon, tag, kind, x, z, label: '', seed };
  }

  private remove(marker: Marker): void {
    this.scene.remove(marker.ring);
    if (marker.icon) this.scene.remove(marker.icon);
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
      if (label !== marker.label) setText(marker.tag, (marker.label = label));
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
      marker.ring.position.set(marker.x, ground + ringLift, marker.z);
      view.snap(marker.ring.position);
      marker.ring.visible = visible;
      if (!marker.icon) continue;
      // The parcel stands still on the pavement; only the destination's arrow bobs.
      const lift =
        marker.kind === MarkerIcon.Destination
          ? 3.2 + Math.round(Math.sin(now / 380 + marker.seed * 1.7) * 2) * 0.125
          : 0;
      // The icon turns to the camera; the floating arrow also leans back to face it, or a
      // camera looking almost straight down would see it edge-on.
      marker.icon.rotation.y = view.yaw;
      marker.icon.rotation.x = marker.kind === MarkerIcon.Destination ? -view.pitch : 0;
      marker.icon.position.set(marker.x, ground + lift, marker.z);
      view.snap(marker.icon.position);
      marker.icon.visible = visible;
    }
  }

  /** Call after rendering: moves the labels to where their markers were drawn. */
  placeTags(view: PixelView, visible: boolean): void {
    for (const marker of this.all()) {
      this.point.set(
        marker.x,
        this.groundTop(marker.x, marker.z) + tagHeight[marker.kind],
        marker.z
      );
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
