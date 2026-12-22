import { Component, EventEmitter, Input, Output } from '@angular/core';

@Component({
  selector: 'app-iss-camera-controls',
  template: `
    <nav class="camera-controls" aria-label="ISS camera controls">
      <button type="button" aria-label="Zoom in" title="Zoom in" (click)="zoomIn.emit()">
        <span aria-hidden="true">+</span>
      </button>
      <input
        class="camera-controls__slider"
        type="range"
        min="0"
        max="100"
        step="1"
        aria-label="Zoom level"
        [attr.aria-valuetext]="'Zoom ' + zoomLevel + ' percent'"
        [value]="zoomLevel"
        (input)="onZoomLevelInput($event)">
      <button type="button" aria-label="Zoom out" title="Zoom out" (click)="zoomOut.emit()">
        <span aria-hidden="true">−</span>
      </button>
      <label class="camera-controls__pitch">
        <span aria-hidden="true">Pitch</span>
        <input
          class="camera-controls__slider"
          type="range"
          min="-15"
          max="15"
          step="1"
          aria-label="Camera pitch"
          [attr.aria-valuetext]="'Camera pitch ' + pitch + ' degrees'"
          [value]="pitch"
          (input)="onPitchInput($event)">
      </label>
      <button
        class="camera-controls__locate"
        type="button"
        aria-label="Locate the ISS"
        title="Locate the ISS"
        [disabled]="!hasLocation"
        (click)="locate.emit()">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="6.5"></circle>
          <path d="M12 2v3m0 14v3M2 12h3m14 0h3"></path>
        </svg>
      </button>
    </nav>
  `,
  styles: [`
    .camera-controls {
      background: rgb(12 17 30 / 82%);
      border: 1px solid rgb(255 255 255 / 20%);
      border-radius: 0.6rem;
      box-shadow: 0 0.4rem 1rem rgb(0 0 0 / 28%);
      display: flex;
      flex-direction: column;
      padding: 0.25rem;
      position: fixed;
      right: 16px;
      bottom: 64px;
      z-index: 90;
    }

    .camera-controls button {
      align-items: center;
      background: transparent;
      border: 0;
      border-radius: 0.35rem;
      color: #f5f5ff;
      cursor: pointer;
      display: flex;
      font: inherit;
      height: 2.5rem;
      justify-content: center;
      width: 2.5rem;
    }

    .camera-controls button:hover:not(:disabled) {
      background: rgb(255 255 255 / 14%);
    }

    .camera-controls button:focus-visible {
      outline: 2px solid #a99bff;
      outline-offset: 1px;
    }

    .camera-controls button:disabled {
      cursor: not-allowed;
      opacity: 0.45;
    }

    .camera-controls button span {
      font-size: 1.5rem;
      line-height: 1;
    }

    .camera-controls__slider {
      accent-color: #8b70ff;
      cursor: pointer;
      height: 7rem;
      margin: 0 auto;
      width: 2rem;
      writing-mode: vertical-lr;
      direction: rtl;
    }

    .camera-controls__pitch {
      align-items: center;
      color: #f5f5ff;
      display: flex;
      flex-direction: column;
      font-size: 0.65rem;
      gap: 0.1rem;
      text-align: center;
    }

    .camera-controls__pitch .camera-controls__slider {
      height: 5rem;
    }

    .camera-controls__locate {
      border-top: 1px solid rgb(255 255 255 / 20%) !important;
      border-radius: 0 !important;
      margin-top: 0.2rem;
      padding-top: 0.2rem;
    }

    .camera-controls__locate svg {
      fill: none;
      height: 1.25rem;
      stroke: currentColor;
      stroke-linecap: round;
      stroke-width: 1.8;
      width: 1.25rem;
    }

    @media (max-height: 420px) {
      .camera-controls {
        bottom: 54px;
      }

      .camera-controls__slider {
        height: 4rem;
      }

      .camera-controls__pitch .camera-controls__slider {
        height: 3rem;
      }
    }
  `]
})
export class IssCameraControlsComponent {
  @Input() hasLocation = false;
  @Input() zoomLevel = 0;
  @Input() pitch = 0;
  @Output() readonly zoomIn = new EventEmitter<void>();
  @Output() readonly zoomOut = new EventEmitter<void>();
  @Output() readonly zoomLevelChange = new EventEmitter<number>();
  @Output() readonly pitchChange = new EventEmitter<number>();
  @Output() readonly locate = new EventEmitter<void>();

  onZoomLevelInput(event: Event): void {
    if (event.target instanceof HTMLInputElement) {
      this.zoomLevelChange.emit(event.target.valueAsNumber);
    }
  }

  onPitchInput(event: Event): void {
    if (event.target instanceof HTMLInputElement) {
      this.pitchChange.emit(event.target.valueAsNumber);
    }
  }
}
