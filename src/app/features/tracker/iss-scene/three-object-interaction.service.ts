import { Injectable } from '@angular/core';
import * as THREE from 'three';
import { BehaviorSubject, Observable, Subject } from 'rxjs';

const HOVER_REFRESH_INTERVAL_MS = 50;

export interface ThreeObjectSelection {
  id: string;
  object: THREE.Object3D;
  data: Readonly<Record<string, string | number | boolean>>;
  clientX: number;
  clientY: number;
}

interface RegisteredObject {
  object: THREE.Object3D;
  data: Readonly<Record<string, string | number | boolean>>;
}

export interface ThreeObjectScreenPosition {
  x: number;
  y: number;
  radius: number;
}

@Injectable()
export class ThreeObjectInteractionService {
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly pointerClient = new THREE.Vector2();
  private readonly pointerDown = new THREE.Vector2();
  private activePointerId?: number;
  private pointerMoved = false;
  private pointerOverElement = false;
  private lastHoverRefresh = 0;
  private readonly projectedPosition = new THREE.Vector3();
  private readonly cameraSpacePosition = new THREE.Vector3();
  private readonly worldBoundingSphere = new THREE.Sphere();
  private readonly worldBounds = new THREE.Box3();
  private readonly registeredObjects = new Map<string, RegisteredObject>();
  private readonly idsByObject = new WeakMap<THREE.Object3D, string>();
  private readonly hoverSubject = new BehaviorSubject<string | null>(null);
  private readonly selectionSubject = new Subject<ThreeObjectSelection | null>();

  readonly hoveredObject$: Observable<string | null> = this.hoverSubject.asObservable();
  readonly selection$: Observable<ThreeObjectSelection | null> =
    this.selectionSubject.asObservable();

  private element?: HTMLElement;
  private camera?: THREE.Camera;

  attach(element: HTMLElement, camera: THREE.Camera): void {
    if (this.element) {
      throw new Error('Three-object interactions are already attached.');
    }

    this.element = element;
    this.camera = camera;
    element.addEventListener('pointerdown', this.recordPointerDown, { capture: true });
    element.addEventListener('pointerenter', this.updateHoverFromEvent);
    element.addEventListener('pointermove', this.handlePointerMove);
    element.addEventListener('pointerleave', this.clearHover);
    element.addEventListener('pointerup', this.selectObject);
    element.addEventListener('pointercancel', this.cancelPointer);
  }

  register(
    id: string,
    object: THREE.Object3D,
    data: Readonly<Record<string, string | number | boolean>>
  ): () => void {
    if (!id.trim()) {
      throw new Error('A stable ID is required for an interactive 3D object.');
    }
    if (this.registeredObjects.has(id)) {
      throw new Error(`An interactive 3D object with ID "${id}" is already registered.`);
    }

    const registration = { object, data };
    this.registeredObjects.set(id, registration);
    this.idsByObject.set(object, id);

    return () => {
      if (this.registeredObjects.get(id) === registration) {
        this.registeredObjects.delete(id);
        this.refreshHover(true);
      }
    };
  }

  refreshHover(force = false): void {
    if (this.activePointerId !== undefined) {
      return;
    }

    if (!this.pointerOverElement) {
      this.setHoveredObject(null);
      return;
    }

    const now = performance.now();
    if (!force && now - this.lastHoverRefresh < HOVER_REFRESH_INTERVAL_MS) {
      return;
    }
    this.lastHoverRefresh = now;
    this.updateHoverAt(this.pointerClient.x, this.pointerClient.y);
  }

  getScreenPosition(object: THREE.Object3D): ThreeObjectScreenPosition | null {
    const element = this.element;
    const camera = this.camera;
    if (!element || !camera) {
      return null;
    }

    const bounds = element.getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) {
      return null;
    }

    object.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    const boundingSphere = this.getWorldBoundingSphere(object);
    if (!boundingSphere) {
      return null;
    }

    const projectedPosition = this.projectedPosition.copy(boundingSphere.center).project(camera);

    return {
      x: bounds.left + ((projectedPosition.x + 1) / 2) * bounds.width,
      y: bounds.top + ((1 - projectedPosition.y) / 2) * bounds.height,
      radius: this.getProjectedRadius(boundingSphere.radius, boundingSphere.center, bounds)
    };
  }

  clearSelection(): void {
    this.selectionSubject.next(null);
  }

  destroy(): void {
    this.element?.removeEventListener('pointerdown', this.recordPointerDown, { capture: true });
    this.element?.removeEventListener('pointerenter', this.updateHoverFromEvent);
    this.element?.removeEventListener('pointermove', this.handlePointerMove);
    this.element?.removeEventListener('pointerleave', this.clearHover);
    this.element?.removeEventListener('pointerup', this.selectObject);
    this.element?.removeEventListener('pointercancel', this.cancelPointer);
    this.element = undefined;
    this.camera = undefined;
    this.pointerOverElement = false;
    this.registeredObjects.clear();
    this.hoverSubject.next(null);
    this.hoverSubject.complete();
    this.selectionSubject.next(null);
    this.selectionSubject.complete();
  }

  private readonly recordPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !event.isPrimary) {
      return;
    }

    this.activePointerId = event.pointerId;
    this.pointerOverElement = true;
    this.pointerMoved = false;
    this.pointerClient.set(event.clientX, event.clientY);
    this.pointerDown.set(event.clientX, event.clientY);
    const hit = this.getRegisteredHit(event.clientX, event.clientY);
    this.setHoveredObject(hit?.id ?? null);
    if (hit?.id !== 'iss') {
      this.selectionSubject.next(null);
    }
  };

  private readonly updateHoverFromEvent = (event: PointerEvent): void => {
    this.pointerOverElement = true;
    this.pointerClient.set(event.clientX, event.clientY);
    this.refreshHover(true);
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    this.pointerOverElement = true;
    this.pointerClient.set(event.clientX, event.clientY);
    if (
      event.pointerId === this.activePointerId &&
      this.pointerDown.distanceTo(new THREE.Vector2(event.clientX, event.clientY)) > 5
    ) {
      this.pointerMoved = true;
    }

    if (this.activePointerId === undefined) {
      this.refreshHover(true);
    }
  };

  private readonly clearHover = (): void => {
    if (this.activePointerId !== undefined) {
      return;
    }

    this.pointerOverElement = false;
    this.setHoveredObject(null);
  };

  private readonly selectObject = (event: PointerEvent): void => {
    const element = this.element;
    const camera = this.camera;
    if (event.pointerId !== this.activePointerId) {
      return;
    }

    const pointerDistance = this.pointerDown.distanceTo(
      new THREE.Vector2(event.clientX, event.clientY)
    );
    const shouldSelect = !this.pointerMoved && pointerDistance <= 5 && event.button === 0;
    this.activePointerId = undefined;
    this.pointerMoved = false;
    this.pointerOverElement = true;
    this.pointerClient.set(event.clientX, event.clientY);

    if (element && camera && shouldSelect) {
      const hit = this.getRegisteredHit(event.clientX, event.clientY);
      this.selectionSubject.next(hit ? {
        id: hit.id,
        object: hit.registration.object,
        data: hit.registration.data,
        clientX: event.clientX,
        clientY: event.clientY
      } : null);
    }

    this.refreshHover(true);
  };

  private readonly cancelPointer = (event: PointerEvent): void => {
    if (event.pointerId === this.activePointerId) {
      this.activePointerId = undefined;
      this.pointerMoved = false;
      this.pointerClient.set(event.clientX, event.clientY);
      this.refreshHover(true);
    }
  };

  private getRegisteredHit(
    clientX: number,
    clientY: number
  ): { id: string; registration: RegisteredObject } | null {
    const element = this.element;
    const camera = this.camera;
    if (!element || !camera) {
      return null;
    }

    const bounds = element.getBoundingClientRect();
    if (
      bounds.width === 0 ||
      bounds.height === 0 ||
      clientX < bounds.left ||
      clientX > bounds.right ||
      clientY < bounds.top ||
      clientY > bounds.bottom
    ) {
      return null;
    }

    this.pointer.set(
      ((clientX - bounds.left) / bounds.width) * 2 - 1,
      -((clientY - bounds.top) / bounds.height) * 2 + 1
    );
    camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.pointer, camera);

    const roots = [...this.registeredObjects.values()].map(({ object }) => object);
    const hit = this.raycaster.intersectObjects(roots, true)[0];
    const registration = hit ? this.findRegistration(hit.object) : undefined;
    const id = registration ? this.idsByObject.get(registration.object) : undefined;
    return registration && id ? { id, registration } : null;
  }

  private updateHoverAt(clientX: number, clientY: number): void {
    const hit = this.getRegisteredHit(clientX, clientY);
    this.setHoveredObject(hit?.id ?? null);
  }

  private setHoveredObject(id: string | null): void {
    if (this.hoverSubject.value !== id) {
      this.hoverSubject.next(id);
    }
  }

  private findRegistration(object: THREE.Object3D): RegisteredObject | undefined {
    for (let current: THREE.Object3D | null = object; current; current = current.parent) {
      const id = this.idsByObject.get(current);
      const registration = id ? this.registeredObjects.get(id) : undefined;
      if (registration?.object === current) {
        return registration;
      }
    }

    return undefined;
  }

  private getWorldBoundingSphere(object: THREE.Object3D): THREE.Sphere | null {
    if (object instanceof THREE.Mesh) {
      if (!object.geometry.boundingSphere) {
        object.geometry.computeBoundingSphere();
      }

      const localSphere = object.geometry.boundingSphere;
      if (!localSphere) {
        return null;
      }

      this.worldBoundingSphere.copy(localSphere).applyMatrix4(object.matrixWorld);
    } else {
      this.worldBounds.setFromObject(object);
      if (this.worldBounds.isEmpty()) {
        return null;
      }
      this.worldBounds.getBoundingSphere(this.worldBoundingSphere);
    }

    return this.worldBoundingSphere.isEmpty() ? null : this.worldBoundingSphere;
  }

  private getProjectedRadius(
    worldRadius: number,
    worldCenter: THREE.Vector3,
    viewport: DOMRect
  ): number {
    const camera = this.camera;
    if (camera instanceof THREE.PerspectiveCamera) {
      this.cameraSpacePosition.copy(worldCenter).applyMatrix4(camera.matrixWorldInverse);
      const depth = -this.cameraSpacePosition.z;
      if (depth <= worldRadius) {
        return Infinity;
      }

      const focalLength = viewport.height / (
        2 * Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV()) / 2)
      );
      const radialDistance = Math.hypot(
        this.cameraSpacePosition.x,
        this.cameraSpacePosition.y
      );
      return focalLength * worldRadius * Math.sqrt(depth ** 2 + radialDistance ** 2) /
        (depth * (depth - worldRadius));
    }

    if (camera instanceof THREE.OrthographicCamera) {
      return worldRadius * viewport.height * camera.zoom / (camera.top - camera.bottom);
    }

    return 0;
  }
}
