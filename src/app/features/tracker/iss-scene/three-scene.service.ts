import { Injectable } from '@angular/core';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BehaviorSubject, Observable, Subscription } from 'rxjs';

import { IssPosition } from '../../../core/models/iss-position.model';
import { ThreeObjectInteractionService } from './three-object-interaction.service';
import { IssPositionInterpolator } from './iss-position-interpolator';

const EARTH_RADIUS_SCENE = 90;
const EARTH_RADIUS_KM = 6_371;
const FOLLOW_RESUME_DELAY_MS = 30_000;
const MAXIMUM_CAMERA_RADIUS = EARTH_RADIUS_SCENE * 5;
const INITIAL_EARTH_ORBIT_RADIUS = EARTH_RADIUS_SCENE * 3.5;
const MINIMUM_EARTH_ORBIT_RADIUS = EARTH_RADIUS_SCENE * 1.1;
const MAXIMUM_EARTH_ORBIT_RADIUS = MAXIMUM_CAMERA_RADIUS + EARTH_RADIUS_SCENE;
const MINIMUM_FOCUS_DISTANCE = 1;
const MAXIMUM_FOCUS_DISTANCE = MAXIMUM_CAMERA_RADIUS;
const ISS_CAMERA_CLEARANCE_MARGIN_FACTOR = 1.5;
const CAMERA_ZOOM_FACTOR = 1.2;
const MAXIMUM_CAMERA_PITCH_DEGREES = 15;
const BASE_CAMERA_FOV_DEGREES = 75;
const ISS_OBJECT_ID = 'iss';

@Injectable()
export class ThreeSceneService {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(75, 1, 0.1, 1_000);
  private readonly orbitCamera = new THREE.PerspectiveCamera(75, 1, 0.1, 1_000);
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true });
  private readonly targetPosition = new THREE.Vector3();
  private readonly pointerDown = new THREE.Vector2();
  private readonly cameraOffset = new THREE.Vector3();
  private readonly issBoundingSphere = new THREE.Sphere();
  private readonly issWorldCenter = new THREE.Vector3();
  private readonly issWorldScale = new THREE.Vector3();
  private readonly issFocusAnchor = new THREE.Vector3();
  private readonly previousIssFocusAnchor = new THREE.Vector3();
  private readonly earthCenter = new THREE.Vector3();
  private readonly positionInterpolator = new IssPositionInterpolator();
  private readonly earthSunDirectionLocal = new THREE.Vector3(-1, 0, 0);
  private readonly followOutward = new THREE.Vector3();
  private readonly followNorth = new THREE.Vector3();
  private readonly followDirection = new THREE.Vector3();
  private readonly hasSolarPositionUniform = { value: 0 };
  private readonly trajectoryMaterial = new THREE.LineBasicMaterial({ vertexColors: true });
  private readonly liveConnectorMaterial = new THREE.LineBasicMaterial({ color: 0x8b00ff });
  private readonly zoomLevelSubject = new BehaviorSubject(0);
  private readonly cameraPitchSubject = new BehaviorSubject(0);
  private readonly interactionSubscription: Subscription;
  private readonly hoverSubscription: Subscription;

  readonly zoomLevel$: Observable<number> = this.zoomLevelSubject.asObservable();
  readonly cameraPitch$: Observable<number> = this.cameraPitchSubject.asObservable();

  constructor(private readonly objectInteractions: ThreeObjectInteractionService) {
    this.interactionSubscription = objectInteractions.selection$.subscribe((selection) => {
      this.selectFocus(selection?.id ?? null);
    });
    this.hoverSubscription = objectInteractions.hoveredObject$.subscribe((id) => {
      this.hoveredObjectId = id;
      this.updateCanvasCursor();
    });
  }

  private controls?: OrbitControls;
  private iss?: THREE.Object3D;
  private hitSphere?: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private trajectoryLine?: THREE.Line;
  private liveConnector?: THREE.Line;
  private liveConnectorStart?: THREE.Vector3;
  private earthNightTexture?: THREE.Texture;
  private resizeObserver?: ResizeObserver;
  private initialized = false;
  private initialCameraPositioned = false;
  private focusOnIss = false;
  private followingIss = false;
  private hoveredObjectId: string | null = null;
  private orbitDragging = false;
  private hasPreviousIssFocusAnchor = false;
  private cameraPitchDegrees = 0;
  private minimumFocusDistance = MINIMUM_FOCUS_DISTANCE;
  private pageWasHidden = false;
  private cameraTargetDistance = INITIAL_EARTH_ORBIT_RADIUS;
  private activeOrbitPointerId?: number;
  private followResumeTimer?: ReturnType<typeof setTimeout>;

  async initialize(host: HTMLElement): Promise<void> {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);
    this.objectInteractions.attach(this.renderer.domElement, this.camera);

    this.orbitCamera.position.set(
      0,
      0,
      INITIAL_EARTH_ORBIT_RADIUS
    );
    this.controls = new OrbitControls(this.orbitCamera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = -0.01;
    this.controls.enablePan = false;
    this.controls.enableZoom = false;
    this.controls.minDistance = this.orbitCamera.position.length();
    this.controls.maxDistance = this.orbitCamera.position.length();
    this.renderer.domElement.addEventListener('pointerdown', this.recordPointerDown);
    this.renderer.domElement.addEventListener('pointermove', this.stopFollowingOnOrbit);
    this.renderer.domElement.addEventListener('pointerup', this.finishPointerInteraction);
    this.renderer.domElement.addEventListener('pointercancel', this.finishPointerInteraction);
    this.renderer.domElement.addEventListener('wheel', this.zoomOnWheel, { passive: false });
    this.pageWasHidden = document.visibilityState === 'hidden';
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.8));
    this.scene.add(new THREE.DirectionalLight('#fcffbe', 1));
    const fillLight = new THREE.DirectionalLight('#bee2ff', 1);
    fillLight.position.set(0, 120, -180);
    this.scene.add(fillLight);

    await this.addEarth();
    await this.addIssModel();

    this.resizeObserver = new ResizeObserver(() => this.resize(host));
    this.resizeObserver.observe(host);
    this.resize(host);
    this.initialized = true;
    this.renderer.setAnimationLoop(() => this.render());
    this.updateZoomLevel();
  }

  update(position: IssPosition | null, trajectory: readonly IssPosition[]): void {
    if (!this.initialized) {
      return;
    }

    if (position) {
      this.targetPosition.copy(this.toCartesian(position));
      this.positionInterpolator.addSample(position);
      this.updateSunDirection(position);
      this.positionInitialCamera();
    }

    this.replaceTrajectory(trajectory);
  }

  zoomIn(): void {
    this.zoomCamera(1 / CAMERA_ZOOM_FACTOR);
  }

  zoomOut(): void {
    this.zoomCamera(CAMERA_ZOOM_FACTOR);
  }

  locateIss(): void {
    this.selectFocus(ISS_OBJECT_ID);
  }

  setZoomLevel(level: number): void {
    if (!Number.isFinite(level)) {
      throw new RangeError('Camera zoom level must be a finite number.');
    }

    if (!this.controls) {
      return;
    }

    const zoomLevel = THREE.MathUtils.clamp(level, 0, 100);
    const minimumDistance = this.getMinimumCameraDistance();
    const maximumDistance = this.getMaximumCameraDistance();
    const distance = maximumDistance * Math.pow(
      minimumDistance / maximumDistance,
      zoomLevel / 100
    );
    this.setCameraDistance(distance);
  }

  setCameraPitch(pitch: number): void {
    if (!Number.isFinite(pitch)) {
      throw new RangeError('Camera pitch must be a finite number.');
    }

    const previousPitch = this.cameraPitchDegrees;
    this.cameraPitchDegrees = THREE.MathUtils.clamp(
      pitch,
      -MAXIMUM_CAMERA_PITCH_DEGREES,
      MAXIMUM_CAMERA_PITCH_DEGREES
    );
    this.cameraPitchSubject.next(this.cameraPitchDegrees);
    const controls = this.controls;
    if (!controls || !this.iss) {
      return;
    }

    const target = this.getCameraFocusTarget();
    controls.target.copy(target);
    if (this.focusOnIss && this.followingIss) {
      this.orbitCamera.position
        .copy(target)
        .addScaledVector(this.getFollowCameraDirection(), this.cameraTargetDistance);
    } else {
      const spherical = new THREE.Spherical().setFromVector3(
        this.orbitCamera.position.clone().sub(target)
      );
      spherical.phi = THREE.MathUtils.clamp(
        spherical.phi -
          THREE.MathUtils.degToRad(this.cameraPitchDegrees - previousPitch),
        1e-4,
        Math.PI - 1e-4
      );
      this.orbitCamera.position.copy(target).add(
        new THREE.Vector3().setFromSpherical(spherical)
      );
    }
    this.updateOrbitRadius();
    controls.update();
    this.syncCameraFocus();
    this.updateZoomLevel();
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    this.renderer.setAnimationLoop(null);
    this.controls?.dispose();
    this.renderer.domElement.removeEventListener('pointerdown', this.recordPointerDown);
    this.renderer.domElement.removeEventListener('pointermove', this.stopFollowingOnOrbit);
    this.renderer.domElement.removeEventListener('pointerup', this.finishPointerInteraction);
    this.renderer.domElement.removeEventListener('pointercancel', this.finishPointerInteraction);
    this.renderer.domElement.removeEventListener('wheel', this.zoomOnWheel);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.interactionSubscription.unsubscribe();
    this.hoverSubscription.unsubscribe();
    this.objectInteractions.destroy();
    if (this.followResumeTimer) {
      clearTimeout(this.followResumeTimer);
    }
    this.trajectoryMaterial.dispose();
    this.liveConnectorMaterial.dispose();
    this.earthNightTexture?.dispose();
    this.zoomLevelSubject.complete();
    this.cameraPitchSubject.complete();
    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((material) => material.dispose());
      }
    });
    this.renderer.dispose();
  }

  private async addEarth(): Promise<void> {
    const [
      vertexShader,
      fragmentShader,
      atmosphereVertexShader,
      atmosphereFragmentShader,
      nightTexture
    ] =
      await Promise.all([
        this.loadTextAsset('shaders/vertex.glsl'),
        this.loadTextAsset('shaders/fragment.glsl'),
        this.loadTextAsset('shaders/atmosVertex.glsl'),
        this.loadTextAsset('shaders/atmosFragment.glsl'),
        new THREE.TextureLoader().loadAsync(
          this.assetUrl('images/earth_night_lights_2048.jpg')
        )
      ]);
    this.earthNightTexture = nightTexture;

    const cubeTextureLoader = new THREE.CubeTextureLoader().setPath(
      this.assetUrl('textures/environmentMaps/')
    );
    const environmentMap = cubeTextureLoader.load(['px.png', 'nx.png', 'py.png', 'ny.png', 'pz.png', 'nz.png']);
    this.scene.background = environmentMap;
    this.scene.environment = environmentMap;

    const earthTexture = new THREE.TextureLoader().load(this.assetUrl('images/earth_atmos_2048.jpg'));
    const earth = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_RADIUS_SCENE, 32, 32),
      new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: {
          uEarthTexture: { value: earthTexture },
          uNightTexture: { value: nightTexture },
          uSunDirectionLocal: { value: this.earthSunDirectionLocal },
          uHasSolarPosition: this.hasSolarPositionUniform,
          uTextureLongitudeOffset: { value: 0.5 }
        }
      })
    );
    this.scene.add(earth);

    this.scene.add(
      new THREE.Mesh(
        new THREE.SphereGeometry(95, 32, 32),
        new THREE.ShaderMaterial({
          vertexShader: atmosphereVertexShader,
          fragmentShader: atmosphereFragmentShader,
          blending: THREE.AdditiveBlending,
          side: THREE.BackSide
        })
      )
    );
  }

  private async addIssModel(): Promise<void> {
    const gltf = await new GLTFLoader().loadAsync(this.assetUrl('models/iss-station.gltf'));
    this.iss = gltf.scene;
    this.iss.scale.setScalar(0.2);
    this.scene.add(this.iss);
    this.iss.updateMatrixWorld(true);

    const worldBoundingSphere = new THREE.Box3()
      .setFromObject(this.iss)
      .getBoundingSphere(new THREE.Sphere());
    const localBoundingCenter = this.iss.worldToLocal(worldBoundingSphere.center.clone());
    const localBoundingRadius = worldBoundingSphere.radius / this.iss.scale.x;
    this.issBoundingSphere.set(localBoundingCenter, localBoundingRadius);

    this.hitSphere = new THREE.Mesh(
      new THREE.SphereGeometry(localBoundingRadius, 16, 16),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    this.hitSphere.position.copy(localBoundingCenter);
    this.iss.add(this.hitSphere);
    this.objectInteractions.register(ISS_OBJECT_ID, this.hitSphere, {
      name: 'International Space Station',
      type: 'space-station'
    });
  }

  private replaceTrajectory(samples: readonly IssPosition[]): void {
    this.trajectoryLine?.removeFromParent();
    this.trajectoryLine?.geometry.dispose();
    this.liveConnector?.removeFromParent();
    this.liveConnector?.geometry.dispose();

    if (samples.length < 2) {
      this.trajectoryLine = undefined;
      this.liveConnector = undefined;
      this.liveConnectorStart = undefined;
      return;
    }

    const points = samples.map((sample) => this.toCartesian(sample));
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    geometry.setAttribute('color', this.createTrajectoryColors(points.length));
    this.trajectoryLine = new THREE.Line(geometry, this.trajectoryMaterial);
    this.scene.add(this.trajectoryLine);

    this.liveConnectorStart = points.at(-1)?.clone();
    if (this.liveConnectorStart) {
      this.liveConnector = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([this.liveConnectorStart, this.liveConnectorStart]),
        this.liveConnectorMaterial
      );
      this.scene.add(this.liveConnector);
    }
  }

  private toCartesian(position: IssPosition): THREE.Vector3 {
    const latitude = THREE.MathUtils.degToRad(position.latitude);
    const longitude = THREE.MathUtils.degToRad(position.longitude);
    const radius = EARTH_RADIUS_SCENE * (1 + position.altitudeKm / EARTH_RADIUS_KM);

    return new THREE.Vector3(
      -radius * Math.cos(latitude) * Math.cos(longitude),
      radius * Math.sin(latitude),
      radius * Math.cos(latitude) * Math.sin(longitude)
    );
  }

  private updateSunDirection(position: IssPosition): void {
    if (position.solarLatitude === undefined || position.solarLongitude === undefined) {
      return;
    }

    const latitude = THREE.MathUtils.degToRad(position.solarLatitude);
    const longitude = THREE.MathUtils.degToRad(
      ((position.solarLongitude % 360) + 360) % 360
    );
    const latitudeScale = Math.cos(latitude);
    this.earthSunDirectionLocal
      .set(
        -latitudeScale * Math.cos(longitude),
        Math.sin(latitude),
        latitudeScale * Math.sin(longitude)
      )
      .normalize();
    this.hasSolarPositionUniform.value = 1;
  }

  private render(): void {
    const displayPosition = this.positionInterpolator.getPositionAt(Date.now() / 1000);
    if (this.iss) {
      if (displayPosition) {
        this.iss.position.copy(this.toCartesian(displayPosition));
        this.iss.lookAt(0, 0, 0);
      }
      this.iss.updateMatrixWorld(true);
      this.iss.getWorldPosition(this.issFocusAnchor);
      this.trackIssFocusAnchor();
      if (displayPosition) {
        this.updateMinimumCameraDistance();
        this.updateLiveConnector();
      }
      this.updateCameraFollow();
    }
    this.updateOrbitRadius();
    this.controls?.update();
    this.syncCameraFocus();
    this.objectInteractions.refreshHover();
    this.updateZoomLevel();
    this.renderer.render(this.scene, this.camera);
  }

  private resize(host: HTMLElement): void {
    const { width, height } = host.getBoundingClientRect();
    if (width === 0 || height === 0) {
      return;
    }
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private async loadTextAsset(path: string): Promise<string> {
    const response = await fetch(this.assetUrl(path));
    if (!response.ok) {
      throw new Error(`Unable to load scene asset: ${path}.`);
    }
    return response.text();
  }

  private assetUrl(path: string): string {
    return new URL(path, document.baseURI).toString();
  }

  private readonly recordPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !event.isPrimary) {
      this.activeOrbitPointerId = undefined;
      return;
    }
    this.activeOrbitPointerId = event.pointerId;
    this.pointerDown.set(event.clientX, event.clientY);
  };

  private readonly selectFocus = (selectionId: string | null): void => {
    this.focusOnIss = selectionId === ISS_OBJECT_ID;
    this.followingIss = this.focusOnIss;
    this.clearFollowResumeTimer();

    const controls = this.controls;
    if (!controls) {
      return;
    }

    if (this.focusOnIss) {
      this.updateMinimumCameraDistance();
    }
    const target = this.getCameraFocusTarget();
    controls.target.copy(target);
    this.cameraTargetDistance = THREE.MathUtils.clamp(
      this.orbitCamera.position.distanceTo(target),
      this.getMinimumCameraDistance(),
      this.getMaximumCameraDistance()
    );
    this.previousIssFocusAnchor.copy(this.issFocusAnchor);
    this.hasPreviousIssFocusAnchor = true;
    this.updateOrbitRadius();
    controls.update();
    this.syncCameraFocus();
    this.objectInteractions.refreshHover(true);
    this.updateZoomLevel();
  };

  private readonly stopFollowingOnOrbit = (event: PointerEvent): void => {
    if (
      event.pointerId === this.activeOrbitPointerId &&
      event.buttons !== 0 &&
      this.pointerDown.distanceTo(new THREE.Vector2(event.clientX, event.clientY)) > 5
    ) {
      this.followingIss = false;
      if (!this.orbitDragging) {
        this.orbitDragging = true;
        this.updateCanvasCursor();
      }
      if (this.focusOnIss) {
        this.scheduleFollowResume();
      }
    }
  };

  private readonly finishPointerInteraction = (event: PointerEvent): void => {
    if (event.pointerId === this.activeOrbitPointerId) {
      this.activeOrbitPointerId = undefined;
      this.orbitDragging = false;
      this.objectInteractions.refreshHover(true);
      this.updateCanvasCursor();
    }
  };

  private updateCanvasCursor(): void {
    this.renderer.domElement.style.cursor = this.orbitDragging
      ? 'grabbing'
      : this.hoveredObjectId
        ? 'pointer'
        : 'grab';
  }

  private readonly zoomOnWheel = (event: WheelEvent): void => {
    event.preventDefault();
    this.zoomCamera(event.deltaY < 0 ? 1 / CAMERA_ZOOM_FACTOR : CAMERA_ZOOM_FACTOR);
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      this.pageWasHidden = true;
      return;
    }
    if (this.pageWasHidden) {
      this.pageWasHidden = false;
      this.positionInterpolator.beginResumeTransition(Date.now() / 1000);
    }
  };

  private zoomCamera(factor: number): void {
    if (!this.controls) {
      return;
    }

    this.setCameraDistance(this.cameraTargetDistance * factor);
  }

  private updateCameraFollow(): void {
    const controls = this.controls;
    if (!this.focusOnIss || !this.followingIss || !this.iss || !controls) {
      return;
    }

    const targetDirection = this.getFollowCameraDirection();
    const nextDirection = this.cameraOffset
      .copy(this.orbitCamera.position)
      .sub(this.issFocusAnchor)
      .normalize()
      .lerp(targetDirection, 0.05)
      .normalize();
    this.orbitCamera.position
      .copy(this.issFocusAnchor)
      .addScaledVector(nextDirection, this.cameraTargetDistance);
    controls.target.copy(this.issFocusAnchor);
  }

  private syncCameraFocus(): void {
    const target = this.getCameraFocusTarget();
    this.controls?.target.copy(target);
    this.camera.position.copy(this.orbitCamera.position);
    if (this.camera.fov !== BASE_CAMERA_FOV_DEGREES) {
      this.camera.fov = BASE_CAMERA_FOV_DEGREES;
      this.camera.updateProjectionMatrix();
    }
    this.camera.lookAt(target);
  }

  private getFollowCameraDirection(): THREE.Vector3 {
    this.followOutward.copy(this.issFocusAnchor).normalize();
    this.followNorth
      .set(0, 1, 0)
      .addScaledVector(this.followOutward, -this.followOutward.y);
    if (this.followNorth.lengthSq() < 1e-8) {
      this.followNorth
        .set(0, 0, 1)
        .addScaledVector(this.followOutward, -this.followOutward.z);
    }
    this.followNorth.normalize();

    const pitch = THREE.MathUtils.degToRad(this.cameraPitchDegrees);
    return this.followDirection
      .copy(this.followOutward)
      .multiplyScalar(Math.cos(pitch))
      .addScaledVector(this.followNorth, Math.sin(pitch))
      .normalize();
  }

  private updateOrbitRadius(): void {
    const controls = this.controls;
    if (!controls) {
      return;
    }

    const target = this.getCameraFocusTarget();
    controls.target.copy(target);
    this.cameraTargetDistance = THREE.MathUtils.clamp(
      this.cameraTargetDistance,
      this.getMinimumCameraDistance(),
      this.getMaximumCameraDistance()
    );
    this.cameraOffset.copy(this.orbitCamera.position).sub(target);
    if (this.cameraOffset.lengthSq() === 0) {
      this.cameraOffset.set(0, 0, 1);
    } else {
      this.cameraOffset.normalize();
    }
    this.orbitCamera.position
      .copy(target)
      .addScaledVector(this.cameraOffset, this.cameraTargetDistance);
    controls.minDistance = this.cameraTargetDistance;
    controls.maxDistance = this.cameraTargetDistance;
  }

  private updateMinimumCameraDistance(): void {
    if (!this.iss || this.issBoundingSphere.isEmpty()) {
      return;
    }

    this.issWorldCenter.copy(this.issBoundingSphere.center);
    this.iss.localToWorld(this.issWorldCenter);
    this.iss.getWorldScale(this.issWorldScale);
    const maximumScale = Math.max(
      Math.abs(this.issWorldScale.x),
      Math.abs(this.issWorldScale.y),
      Math.abs(this.issWorldScale.z)
    );
    const worldRadius = this.issBoundingSphere.radius * maximumScale;
    this.minimumFocusDistance = Math.min(
      MAXIMUM_FOCUS_DISTANCE,
      Math.max(
        MINIMUM_FOCUS_DISTANCE,
        this.issWorldCenter.distanceTo(this.issFocusAnchor) +
          worldRadius * (1 + ISS_CAMERA_CLEARANCE_MARGIN_FACTOR)
      )
    );
    if (this.focusOnIss) {
      this.cameraTargetDistance = THREE.MathUtils.clamp(
        this.cameraTargetDistance,
        this.minimumFocusDistance,
        MAXIMUM_FOCUS_DISTANCE
      );
    }
  }

  private updateLiveConnector(): void {
    if (!this.liveConnector || !this.liveConnectorStart || !this.iss) {
      return;
    }

    const positions = this.liveConnector.geometry.getAttribute('position') as THREE.BufferAttribute;
    positions.setXYZ(0, this.liveConnectorStart.x, this.liveConnectorStart.y, this.liveConnectorStart.z);
    positions.setXYZ(1, this.iss.position.x, this.iss.position.y, this.iss.position.z);
    positions.needsUpdate = true;
    this.liveConnector.geometry.computeBoundingSphere();
  }

  private createTrajectoryColors(pointCount: number): THREE.BufferAttribute {
    const colors = new Float32Array(pointCount * 3);
    const color = new THREE.Color();

    for (let index = 0; index < pointCount; index += 1) {
      const progress = pointCount > 1 ? index / (pointCount - 1) : 0;
      color.setHSL(progress * 0.75, 1, 0.5);
      colors.set([color.r, color.g, color.b], index * 3);
    }

    return new THREE.BufferAttribute(colors, 3);
  }

  private scheduleFollowResume(): void {
    this.clearFollowResumeTimer();
    this.followResumeTimer = setTimeout(() => {
      const controls = this.controls;
      if (!controls || !this.focusOnIss) {
        return;
      }

      this.followingIss = true;
      this.updateMinimumCameraDistance();
      this.updateOrbitRadius();
      controls.update();
      this.syncCameraFocus();
      this.updateZoomLevel();
      this.followResumeTimer = undefined;
    }, FOLLOW_RESUME_DELAY_MS);
  }

  private setCameraDistance(distance: number): void {
    if (!this.controls) {
      return;
    }

    this.cameraTargetDistance = THREE.MathUtils.clamp(
      distance,
      this.getMinimumCameraDistance(),
      this.getMaximumCameraDistance()
    );
    this.updateOrbitRadius();
    this.controls.update();
    this.syncCameraFocus();
    this.updateZoomLevel();
  }

  private updateZoomLevel(): void {
    if (!this.controls) {
      return;
    }

    const minimumDistance = this.getMinimumCameraDistance();
    const maximumDistance = this.getMaximumCameraDistance();
    const distance = THREE.MathUtils.clamp(
      this.cameraTargetDistance,
      minimumDistance,
      maximumDistance
    );
    const zoomRange = Math.log(maximumDistance / minimumDistance);
    const zoomLevel = zoomRange === 0
      ? 100
      : Math.round(Math.log(maximumDistance / distance) / zoomRange * 100);
    if (this.zoomLevelSubject.value !== zoomLevel) {
      this.zoomLevelSubject.next(zoomLevel);
    }
  }

  private clearFollowResumeTimer(): void {
    if (this.followResumeTimer) {
      clearTimeout(this.followResumeTimer);
      this.followResumeTimer = undefined;
    }
  }

  private positionInitialCamera(): void {
    if (this.initialCameraPositioned || !this.controls) {
      return;
    }

    if (this.iss) {
      this.iss.position.copy(this.targetPosition);
      this.iss.lookAt(0, 0, 0);
      this.iss.updateMatrixWorld(true);
      this.iss.getWorldPosition(this.issFocusAnchor);
    } else {
      this.issFocusAnchor.copy(this.targetPosition);
    }
    this.focusOnIss = false;
    this.followingIss = false;
    this.cameraTargetDistance = INITIAL_EARTH_ORBIT_RADIUS;
    this.orbitCamera.position.copy(
      this.issFocusAnchor
        .clone()
        .normalize()
        .multiplyScalar(this.cameraTargetDistance)
    );
    this.controls.target.copy(this.earthCenter);
    this.previousIssFocusAnchor.copy(this.issFocusAnchor);
    this.hasPreviousIssFocusAnchor = true;
    this.updateOrbitRadius();
    this.controls.update();
    this.updateMinimumCameraDistance();
    this.updateOrbitRadius();
    this.syncCameraFocus();
    this.initialCameraPositioned = true;
    this.updateZoomLevel();
  }

  private getCameraFocusTarget(): THREE.Vector3 {
    return this.focusOnIss ? this.issFocusAnchor : this.earthCenter;
  }

  private getMinimumCameraDistance(): number {
    return this.focusOnIss ? this.minimumFocusDistance : MINIMUM_EARTH_ORBIT_RADIUS;
  }

  private getMaximumCameraDistance(): number {
    return this.focusOnIss ? MAXIMUM_FOCUS_DISTANCE : MAXIMUM_EARTH_ORBIT_RADIUS;
  }

  private trackIssFocusAnchor(): void {
    if (this.focusOnIss && !this.followingIss && this.hasPreviousIssFocusAnchor) {
      this.cameraOffset.copy(this.issFocusAnchor).sub(this.previousIssFocusAnchor);
      this.orbitCamera.position.add(this.cameraOffset);
    }

    this.previousIssFocusAnchor.copy(this.issFocusAnchor);
    this.hasPreviousIssFocusAnchor = true;
  }
}
