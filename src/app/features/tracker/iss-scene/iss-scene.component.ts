import { DatePipe, DecimalPipe } from '@angular/common';
import {
  AfterViewInit,
  Component,
  DestroyRef,
  ElementRef,
  Input,
  OnChanges,
  OnDestroy,
  ViewChild,
  inject,
  signal
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { IssPosition } from '../../../core/models/iss-position.model';
import { ObjectInfoPopoverComponent } from '../../../shared/object-info-popover/object-info-popover.component';
import { ThreeObjectInteractionService, ThreeObjectSelection } from './three-object-interaction.service';
import { ThreeSceneService } from './three-scene.service';

@Component({
  selector: 'app-iss-scene',
  template: `
    <div #canvas class="scene-canvas" aria-label="Three-dimensional ISS tracker"></div>
    @if (selectedObject(); as selection) {
      <app-object-info-popover
        [title]="selection.data['name'].toString()"
        [x]="popoverPosition().x"
        [y]="popoverPosition().y"
        [anchorX]="projectedPosition().x"
        [anchorY]="projectedPosition().y"
        [anchorRadius]="projectedPosition().radius"
        [dragResetKey]="selectionVersion()"
        (close)="clearSelection()">
        @if (position; as current) {
          <dl class="iss-details">
            <div><dt>Latitude</dt><dd>{{ current.latitude | number: '1.4-4' }}°</dd></div>
            <div><dt>Longitude</dt><dd>{{ current.longitude | number: '1.4-4' }}°</dd></div>
            <div><dt>Altitude</dt><dd>{{ current.altitudeKm | number: '1.0-1' }} km</dd></div>
            <div><dt>Position updated</dt><dd>{{ current.timestamp * 1000 | date: 'mediumTime' : 'UTC' }} UTC</dd></div>
          </dl>
        } @else {
          <p>Waiting for the current ISS position…</p>
        }
        <p class="trajectory-summary">
          Trajectory: {{ trajectory.length }} recorded positions
          @if (trajectoryStartTime && trajectoryEndTime) {
            <span>({{ trajectoryStartTime | date: 'shortTime' : 'UTC' }}–{{ trajectoryEndTime | date: 'shortTime' : 'UTC' }} UTC)</span>
          }
        </p>
      </app-object-info-popover>
    }
  `,
  styles: [`
    .scene-canvas {
      inset: 0;
      overflow: hidden;
      position: fixed;
    }

    .iss-details {
      margin: 0;
    }

    .iss-details div {
      display: flex;
      justify-content: space-between;
      gap: 1rem;
      padding: 0.2rem 0;
    }

    .iss-details dt {
      color: #c5c6db;
    }

    .iss-details dd {
      margin: 0;
      text-align: right;
    }

    .trajectory-summary {
      border-top: 1px solid rgb(255 255 255 / 14%);
      margin: 0.75rem 0 0;
      padding-top: 0.65rem;
    }

    .trajectory-summary span {
      display: block;
      margin-top: 0.2rem;
    }
  `],
  imports: [DatePipe, DecimalPipe, ObjectInfoPopoverComponent],
  providers: [ThreeSceneService, ThreeObjectInteractionService]
})
export class IssSceneComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() position: IssPosition | null = null;
  @Input() trajectory: readonly IssPosition[] = [];

  @ViewChild('canvas', { static: true }) private readonly canvas!: ElementRef<HTMLElement>;

  readonly selectedObject = signal<ThreeObjectSelection | null>(null);
  readonly popoverPosition = signal({ x: 16, y: 16 });
  readonly projectedPosition = signal({ x: 16, y: 16, radius: 0 });
  readonly selectionVersion = signal(0);
  readonly zoomLevel = signal(0);
  readonly cameraPitch = signal(0);

  private readonly destroyRef = inject(DestroyRef);
  private followFrame?: number;
  private ready = false;

  constructor(
    private readonly scene: ThreeSceneService,
    private readonly interactions: ThreeObjectInteractionService
  ) {
    scene.zoomLevel$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((level) => this.zoomLevel.set(level));

    scene.cameraPitch$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((pitch) => this.cameraPitch.set(pitch));

    interactions.selection$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((selection) => {
        this.stopFollowingSelection();
        const selectedObject = selection?.id === 'iss' ? selection : null;
        this.selectedObject.set(selectedObject);
        if (selectedObject) {
          this.selectionVersion.update((version) => version + 1);
          this.followSelectedObject(selectedObject);
        }
      });
  }

  ngAfterViewInit(): void {
    void this.scene.initialize(this.canvas.nativeElement)
      .then(() => {
        this.ready = true;
        this.syncScene();
      })
      .catch((error: unknown) => {
        console.error('Unable to initialize the ISS scene.', error);
      });
  }

  ngOnChanges(): void {
    this.syncScene();
  }

  ngOnDestroy(): void {
    this.stopFollowingSelection();
    this.scene.destroy();
  }

  get trajectoryStartTime(): Date | null {
    const timestamp = this.trajectory.at(0)?.timestamp;
    return timestamp === undefined ? null : new Date(timestamp * 1000);
  }

  get trajectoryEndTime(): Date | null {
    const timestamp = this.trajectory.at(-1)?.timestamp;
    return timestamp === undefined ? null : new Date(timestamp * 1000);
  }

  clearSelection(): void {
    this.interactions.clearSelection();
  }

  zoomIn(): void {
    this.scene.zoomIn();
  }

  zoomOut(): void {
    this.scene.zoomOut();
  }

  setZoomLevel(level: number): void {
    this.scene.setZoomLevel(level);
  }

  setCameraPitch(pitch: number): void {
    this.scene.setCameraPitch(pitch);
  }

  locateIss(): void {
    this.scene.locateIss();
  }

  private followSelectedObject(selection: ThreeObjectSelection): void {
    const updatePosition = (): void => {
      if (this.selectedObject() !== selection) {
        this.followFrame = undefined;
        return;
      }

      const position = this.interactions.getScreenPosition(selection.object);
      if (position) {
        const nextAnchor = {
          x: Math.round(position.x),
          y: Math.round(position.y),
          radius: Math.round(position.radius * 10) / 10
        };
        const nextPosition = {
          x: nextAnchor.x + 24,
          y: nextAnchor.y + 20
        };
        const currentAnchor = this.projectedPosition();
        const currentPosition = this.popoverPosition();
        if (
          nextAnchor.x !== currentAnchor.x ||
          nextAnchor.y !== currentAnchor.y ||
          nextAnchor.radius !== currentAnchor.radius
        ) {
          this.projectedPosition.set(nextAnchor);
        }
        if (nextPosition.x !== currentPosition.x || nextPosition.y !== currentPosition.y) {
          this.popoverPosition.set(nextPosition);
        }
      }

      this.followFrame = requestAnimationFrame(updatePosition);
    };

    updatePosition();
  }

  private stopFollowingSelection(): void {
    if (this.followFrame !== undefined) {
      cancelAnimationFrame(this.followFrame);
      this.followFrame = undefined;
    }
  }

  private syncScene(): void {
    if (this.ready) {
      this.scene.update(this.position, this.trajectory);
    }
  }
}
