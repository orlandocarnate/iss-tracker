# Developer Notes - 2026-12-21

## ELI5 summary

The app draws Earth and the ISS with Three.js, while Angular supplies live position data and the interface. New timestamped API samples feed a client-side interpolator so the station moves smoothly between updates. The scene also supports reusable 3D selection, an ISS information popover, camera navigation, and Earth day/night lighting.

## Angular application

- The application uses Angular 22 standalone components and services.
- `IssSceneComponent` owns the canvas and delegates rendering, camera, model, trajectory, and cleanup work to `ThreeSceneService`.
- Static models, textures, images, and GLSL shaders are served from `public/`.
- UI state uses Angular bindings and signals rather than direct DOM mutation.

## ISS data and trajectory

- `IssApiService` polls [Where the ISS At](https://wheretheiss.at/w/developer) every five seconds for live position and solar coordinates.
- The first live response supplies the timestamp for a one-time 95-minute historical trajectory request. Historical positions are requested in five-minute samples, in batches of ten, then merged chronologically.
- Live and historical positions use the same API. Mixing providers for the same timestamp produced inconsistent locations and made the trajectory appear to cross Earth.
- Orbital radius is calculated from the Earth scene radius and API altitude:

  ```text
  earthRadiusScene * (1 + altitudeKm / 6371)
  ```

- `IssPositionInterpolator` accepts finite, strictly increasing samples. Duplicate and out-of-order timestamps are ignored.
- The renderer evaluates the interpolator against wall-clock time, with a five-second buffer behind the newest sample. Latitude/longitude directions are interpolated on the unit sphere; altitude is interpolated linearly. This avoids longitude-wrap artifacts and lets motion progress independently of animation-frame timing.
- When a hidden tab becomes visible again, the interpolator blends from the last rendered position toward the current time-based position over 1.5 seconds, avoiding a long-pause jump.
- The historical line retains its sampled timestamps and colors from oldest red to newest violet. A separate violet connector runs from the newest historical point to the displayed, interpolated ISS position.

## Earth coordinates and day/night rendering

- Latitude and longitude use the Three.js sphere coordinate conversion directly; the ISS position is not offset to match the texture.
- `public/shaders/fragment.glsl` offsets the equirectangular map's U coordinate by `0.5` to align its prime meridian with the geographic coordinate conversion.
- The live API response's `solar_lat` and `solar_lon` fields are mapped to `solarLatitude` and `solarLongitude`, then converted into a sun direction in the Earth's local frame.
- The fragment shader samples `earth_atmos_2048.jpg` for daylight and `earth_night_lights_2048.jpg` for the night side, blending by the dot product between the local surface normal and sun direction. If solar coordinates are unavailable, it displays the daylight map.

## Reusable 3D interactions

- `ThreeObjectInteractionService.register(id, object, data)` registers an interactive object with a stable ID and data payload. The service raycasts registered objects and exposes selection and hover streams for scene components to reuse.
- The ISS model is scaled to `0.2`. Its invisible hit sphere is derived from the imported model's bounding box and attached to the model, so the selectable target follows its actual rendered bounds and scale.
- A primary pointer gesture selects only if movement stays within the five-pixel click threshold. Pointer movement beyond that threshold remains an orbit gesture rather than a click.
- Pointerdown is handled in the capture phase. A start on Earth, empty space, or a registered non-ISS object clears ISS selection and retargets the camera to Earth's center before OrbitControls handles the gesture. A start on the ISS hit sphere preserves ISS focus. This makes the first Earth/background drag work without a preliminary click.
- The canvas cursor is `pointer` over a registered object, `grab` when orbiting is available, and `grabbing` during an orbit drag. The popover header uses its own drag cursor.

## ISS information popover

- Clicking the ISS opens a non-modal dialog with the current latitude, longitude, altitude, update time, and trajectory range.
- The dialog tracks the projected ISS position. Its arrow endpoint uses the current projected bounding-sphere radius plus a six-pixel gap, so the arrow stays outside the model as the camera moves or zooms.
- Drag the header to reposition the dialog; its controls collapse or expand the details and close the selection. Closing clears selection and returns camera focus to Earth.

## Camera and navigation

- OrbitControls manages the camera orbit. Its target switches to the ISS while ISS focus is active and to Earth's center when ISS focus is cleared.
- Selecting the ISS enables camera follow. Manual orbit temporarily pauses that follow; it resumes after 30 seconds if ISS focus remains active. A gesture that starts away from the ISS instead retargets Earth before orbiting.
- The bottom-right navigation provides zoom-in/out buttons, a zoom slider synchronized with wheel and button zoom, and Locate. Locate runs the ISS focus/follow action without opening the details dialog.
- Camera zoom limits are clamped for the active focus target. The minimum ISS focus distance is calculated from the ISS model bounds with a clearance margin.
- The renderer sizes its drawing buffer and CSS display size from the canvas host's bounds, keeping Earth centered after resize.

## Important files

| File | Responsibility |
| --- | --- |
| `src/app/core/services/iss-api.service.ts` | Live and historical ISS API requests |
| `src/app/features/tracker/tracker.facade.ts` | Polling, loading state, and trajectory merging |
| `src/app/features/tracker/iss-scene/iss-position-interpolator.ts` | Timestamp-based spatial interpolation and resume transition |
| `src/app/features/tracker/iss-scene/three-object-interaction.service.ts` | Reusable 3D hit-testing, selection, and hover |
| `src/app/features/tracker/iss-scene/three-scene.service.ts` | Three.js scene, Earth shader, model, path, camera, and cleanup |
| `src/app/features/tracker/iss-scene/iss-scene.component.ts` | Angular canvas host, selection state, and ISS details |
| `src/app/shared/object-info-popover/object-info-popover.component.ts` | Reusable draggable and collapsible details popover |
| `public/shaders/fragment.glsl` | Earth day/night texture blend and longitude alignment |

## Development

Angular 22 requires Node.js 22.22.3 or later.

```bash
npm install
npm start
```

Run the unit tests with:

```bash
npm test
```

Build a production bundle with:

```bash
npm run build
```
