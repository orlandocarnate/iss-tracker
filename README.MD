# ISS Tracker

An Angular 22 and Three.js visualization of the International Space Station in real time. The ISS model was created in 3DS Max and exported as GLTF.

![ISS Tracker](./public/images/isstracker.jpg)

## Features

- Live ISS position polling every five seconds via [Where the ISS At](https://wheretheiss.at/w/developer)
- A 95-minute historical trajectory sampled every five minutes, with a live connector to the interpolated station position
- Smooth client-side position interpolation between timestamped API samples
- Day and night Earth textures blended using solar coordinates from the live position response
- Reusable raycast-based 3D object selection, with the ISS as the current example
- A draggable, collapsible ISS details popover linked to the station by a camera-tracked arrow
- Camera focus switching between the ISS and Earth's center, with hover, drag, zoom, and Locate controls

## How interactions work

- **Select the ISS:** Click its invisible hit target to focus the camera on the station and open its details popover. The popover shows the current latitude, longitude, altitude, update time, and trajectory range. It follows the projected ISS position; its connector stops just outside the model's projected bounds. Drag the header to move the popover, collapse its details, or close it.
- **Orbit Earth:** Clicking or starting a drag on Earth, another non-ISS object, or empty space clears ISS focus and retargets the camera to Earth's center. This happens on pointerdown, before OrbitControls handles a drag, so the first drag immediately orbits Earth. The ISS retains focus when pointerdown starts on its hit target. A five-pixel movement threshold distinguishes a click from a drag.
- **Navigate:** Use the mouse wheel, the bottom-right plus/minus buttons, or the synchronized zoom slider. Locate the ISS to focus and follow it without opening the details popover. Zoom limits account for the ISS model bounds.
- **Read the cursor:** The 3D view shows a pointer over a selectable object, a grab cursor when orbiting is available, and a grabbing cursor during a drag. The popover header has its own drag cursor.

Interactive objects are registered with stable IDs and data payloads through `ThreeObjectInteractionService`, so other scene objects can reuse the same selection and hover mechanism.

## Architecture

| Area | Location |
| --- | --- |
| API access | `src/app/core/services/iss-api.service.ts` |
| Polling and trajectory state | `src/app/features/tracker/tracker.facade.ts` |
| Timestamp-based position interpolation | `src/app/features/tracker/iss-scene/iss-position-interpolator.ts` |
| 3D object selection and hover | `src/app/features/tracker/iss-scene/three-object-interaction.service.ts` |
| Three.js rendering and camera behavior | `src/app/features/tracker/iss-scene/three-scene.service.ts` |
| ISS popover and scene canvas | `src/app/features/tracker/iss-scene/iss-scene.component.ts` |
| Reusable object details popover | `src/app/shared/object-info-popover/object-info-popover.component.ts` |
| Earth day/night rendering | `public/shaders/fragment.glsl` |

See [Developer Notes](./DEVELOPERS_NOTES.md) for implementation details, interpolation and resume behavior, coordinate alignment, and development instructions.

## Development

Angular 22 requires Node.js 22.22.3 or later.

```bash
npm install
npm start
```

Run unit tests:

```bash
npm test
```

Create a production build:

```bash
npm run build
```

## Custom shaders

The Earth surface and atmosphere use custom GLSL shaders. The atmosphere glow was inspired by the [Chris Courses tutorial](https://youtu.be/vM8M4QloVL0).
