import {
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  ViewChild
} from '@angular/core';

let nextPopoverId = 0;
const CONNECTOR_OBJECT_GAP_PX = 6;

interface ConnectorLine {
  visible: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

@Component({
  selector: 'app-object-info-popover',
  template: `
    <svg
      class="object-popover__connector"
      [attr.viewBox]="viewBox"
      aria-hidden="true">
      <defs>
        <marker
          [attr.id]="arrowMarkerId"
          markerWidth="8"
          markerHeight="8"
          refX="7"
          refY="4"
          orient="auto"
          markerUnits="strokeWidth">
          <path d="M0,0 L8,4 L0,8 Z"></path>
        </marker>
      </defs>
      <line
        [attr.x1]="connectorLine.x1"
        [attr.y1]="connectorLine.y1"
        [attr.x2]="connectorLine.x2"
        [attr.y2]="connectorLine.y2"
        [attr.visibility]="connectorLine.visible ? 'visible' : 'hidden'"
        [attr.marker-end]="'url(#' + arrowMarkerId + ')'">
      </line>
    </svg>
    <aside
      #popover
      class="object-popover"
      role="dialog"
      aria-modal="false"
      [attr.aria-label]="title"
      [style.left.px]="left"
      [style.top.px]="top"
      [class.object-popover--collapsed]="collapsed">
      <header
        #header
        class="object-popover__header"
        title="Drag to reposition"
        (pointerdown)="startDrag($event)"
        (pointermove)="moveDrag($event)"
        (pointerup)="endDrag($event)"
        (pointercancel)="endDrag($event)">
        <h2>{{ title }}</h2>
        <div class="object-popover__actions">
          <button
            type="button"
            [attr.aria-label]="collapsed ? 'Expand details' : 'Collapse details'"
            [attr.aria-expanded]="!collapsed"
            (click)="toggleCollapsed()">
            {{ collapsed ? '+' : '−' }}
          </button>
          <button type="button" aria-label="Close details" (click)="close.emit()">×</button>
        </div>
      </header>
      <div class="object-popover__content" [hidden]="collapsed">
        <ng-content></ng-content>
      </div>
    </aside>
  `,
  styles: [`
    .object-popover__connector {
      height: 100vh;
      inset: 0;
      overflow: visible;
      pointer-events: none;
      position: fixed;
      width: 100vw;
      z-index: 149;
    }

    .object-popover__connector line {
      fill: none;
      stroke: #8b70ff;
      stroke-width: 2;
    }

    .object-popover__connector marker path {
      fill: #8b70ff;
    }

    .object-popover {
      background: rgb(12 17 30 / 94%);
      border: 1px solid rgb(139 112 255 / 70%);
      border-radius: 0.75rem;
      box-shadow: 0 0.75rem 2rem rgb(0 0 0 / 40%);
      box-sizing: border-box;
      color: #f5f5ff;
      font-size: 0.75rem;
      max-height: min(65vh, 20rem);
      max-width: calc(100vw - 1.5rem);
      overflow: auto;
      position: fixed;
      width: 15rem;
      z-index: 150;
    }

    .object-popover__header {
      align-items: center;
      border-bottom: 1px solid rgb(255 255 255 / 14%);
      cursor: grab;
      display: flex;
      justify-content: space-between;
      padding: 0.5rem 0.75rem;
      touch-action: none;
      user-select: none;
    }

    .object-popover__actions {
      align-items: center;
      display: flex;
      gap: 0.25rem;
    }

    .object-popover__header:active {
      cursor: grabbing;
    }

    .object-popover__header h2 {
      font-size: 0.9rem;
      margin: 0;
    }

    .object-popover__actions button {
      background: transparent;
      border: 0;
      color: inherit;
      cursor: pointer;
      font-size: 1.25rem;
      line-height: 1;
    }

    .object-popover__content[hidden] {
      display: none;
    }

    .object-popover__content {
      padding: 0.6rem 0.75rem;
    }
  `]
})
export class ObjectInfoPopoverComponent implements OnChanges, OnDestroy {
  @Input({ required: true }) title!: string;
  @Input() x = 16;
  @Input() y = 16;
  @Input() anchorX = 0;
  @Input() anchorY = 0;
  @Input() anchorRadius = 0;
  @Input() dragResetKey = 0;
  @Output() readonly close = new EventEmitter<void>();

  readonly arrowMarkerId = `object-info-arrow-${nextPopoverId++}`;

  @ViewChild('popover') private readonly popover?: ElementRef<HTMLElement>;
  @ViewChild('header') private readonly header?: ElementRef<HTMLElement>;

  collapsed = false;

  private drag?: {
    pointerId: number;
    pointerX: number;
    pointerY: number;
    offsetX: number;
    offsetY: number;
  };
  private dragOffsetX = 0;
  private dragOffsetY = 0;

  get left(): number {
    const width = this.header?.nativeElement.parentElement?.offsetWidth ?? 240;
    return this.clampToViewport(this.x + this.dragOffsetX, width, window.innerWidth);
  }

  get top(): number {
    const height = this.header?.nativeElement.parentElement?.offsetHeight ?? 160;
    return this.clampToViewport(this.y + this.dragOffsetY, height, window.innerHeight);
  }

  get viewBox(): string {
    return `0 0 ${window.innerWidth} ${window.innerHeight}`;
  }

  get connectorLine(): ConnectorLine {
    const bounds = this.popover?.nativeElement.getBoundingClientRect();
    if (!bounds) {
      return {
        visible: false,
        x1: this.anchorX,
        y1: this.anchorY,
        x2: this.anchorX,
        y2: this.anchorY
      };
    }

    const centerX = bounds.left + bounds.width / 2;
    const centerY = bounds.top + bounds.height / 2;
    const towardPopoverX = centerX - this.anchorX;
    const towardPopoverY = centerY - this.anchorY;
    const distanceToPopover = Math.hypot(towardPopoverX, towardPopoverY);
    const endpointDistance = this.anchorRadius + CONNECTOR_OBJECT_GAP_PX;
    if (distanceToPopover <= endpointDistance) {
      return {
        visible: false,
        x1: centerX,
        y1: centerY,
        x2: centerX,
        y2: centerY
      };
    }

    const x2 = this.anchorX + towardPopoverX / distanceToPopover * endpointDistance;
    const y2 = this.anchorY + towardPopoverY / distanceToPopover * endpointDistance;
    const deltaX = x2 - centerX;
    const deltaY = y2 - centerY;
    const scale = Math.min(
      deltaX === 0 ? Infinity : bounds.width / 2 / Math.abs(deltaX),
      deltaY === 0 ? Infinity : bounds.height / 2 / Math.abs(deltaY),
      1
    );

    return {
      visible: true,
      x1: centerX + deltaX * scale,
      y1: centerY + deltaY * scale,
      x2,
      y2
    };
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['dragResetKey']) {
      this.resetDragState();
    }
  }

  ngOnDestroy(): void {
    this.resetDragState();
  }

  toggleCollapsed(): void {
    this.collapsed = !this.collapsed;
  }

  startDrag(event: PointerEvent): void {
    if (event.button !== 0 || !this.header) {
      return;
    }
    if (event.target instanceof Element && event.target.closest('button')) {
      return;
    }

    event.preventDefault();
    this.header.nativeElement.setPointerCapture(event.pointerId);
    this.drag = {
      pointerId: event.pointerId,
      pointerX: event.clientX,
      pointerY: event.clientY,
      offsetX: this.dragOffsetX,
      offsetY: this.dragOffsetY
    };
  }

  moveDrag(event: PointerEvent): void {
    if (!this.drag || event.pointerId !== this.drag.pointerId) {
      return;
    }

    this.dragOffsetX = this.drag.offsetX + event.clientX - this.drag.pointerX;
    this.dragOffsetY = this.drag.offsetY + event.clientY - this.drag.pointerY;
  }

  endDrag(event: PointerEvent): void {
    if (!this.drag || event.pointerId !== this.drag.pointerId) {
      return;
    }

    this.releasePointerCapture(this.drag.pointerId);
    this.drag = undefined;
  }

  private resetDragState(): void {
    if (this.drag) {
      this.releasePointerCapture(this.drag.pointerId);
    }

    this.drag = undefined;
    this.dragOffsetX = 0;
    this.dragOffsetY = 0;
    this.collapsed = false;
  }

  private releasePointerCapture(pointerId: number): void {
    const header = this.header?.nativeElement;
    if (header?.hasPointerCapture(pointerId)) {
      header.releasePointerCapture(pointerId);
    }
  }

  private clampToViewport(position: number, size: number, viewportSize: number): number {
    return Math.max(12, Math.min(position, viewportSize - size - 12));
  }
}
