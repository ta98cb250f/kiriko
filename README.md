# Web2D Rig

English | [日本語](docs/README.ja.md)

A browser-based 2D character rigging and animation tool. It works on smartphones, and its export describes itself well enough that any AI can reimplement playback for any engine. You cut parts from images or PSD files, add meshes, bones and deformers, animate them, and export a portable zip (PNG + JSON). It is plain HTML and JavaScript with no build step and no server, so your images never leave the browser.

- Live version: https://ta98cb250f.github.io/web2d-rig/
- The user interface is in Japanese. A Japanese README is at [docs/README.ja.md](docs/README.ja.md).

## Samples

### Walking girl

<img src="samples/walking-girl/walk.gif" alt="A girl walking in side view" width="200">

[samples/walking-girl](samples/walking-girl/) is a girl walking in side view. It was assembled from part PNGs using only the AI tools (see below):

- Each arm and leg is one drawing bent by bone weights, so there are no visible joints.
- The skirt uses a lattice deformer. The ponytail and ribbon are spring bones.
- The leg motion follows measured human walking curves.

[Open it in the tool](https://ta98cb250f.github.io/web2d-rig/?sample=walking-girl) with no download, or press New in the tool and pick the walking girl under Open sample. The AI tool `open_project` takes `sample: "walking-girl"`.

### Kohaku the fox

<img src="samples/kohaku/kohaku.gif" alt="Kohaku blinks and turns left and right" width="200">

[Kohaku](samples/kohaku/) looks left and right in a six-second loop. In the animation timeline, compare the gaze and head turn tracks to see how the eyes lead the head. The blink track works together with eyelid opacity.

[Open Kohaku in the tool](https://ta98cb250f.github.io/web2d-rig/?sample=kohaku), or press New and pick Kohaku under Open sample, or pass `sample: "kohaku"` to `open_project`.

### Talking VTuber “Cosmic Microwave Background”

<img src="samples/cmb/cmb.gif" alt="The VTuber blinks, nods and greets the audience" width="288">

[Open the sample](https://ta98cb250f.github.io/web2d-rig/?sample=cmb) or press New and pick the talking VTuber under Open sample. For `open_project`, use `sample: "cmb"`.

Play the nine-second greeting and compare the mouth opening and mouth width tracks. The editor plays the animation silently. To hear the greeting, line up [voice.wav](samples/cmb/voice.wav) with the first frame in a video editor. See [voice credits](samples/cmb/README.md).

### Ribbon Rhythm, a 1990s anime-style dance

<img src="samples/ribbon-90s/ribbon-90s.gif" alt="A dancer sways, opens her arms and breaks into a smile" width="288">

[Open Ribbon Rhythm](https://ta98cb250f.github.io/web2d-rig/?sample=ribbon-90s), choose it under New, or pass `sample: "ribbon-90s"` to `open_project`.

Watch the forearms and wrists around the eight-second mark in this 16-second loop. Each eye uses the white of the eye as a clipping mask for the iris and highlights. The editor plays silently. [Editing notes and the separate 120 BPM track](samples/ribbon-90s/).

## Two principles

1. **Usable on a smartphone.** There is nothing to install. Everything from cutting parts to export works in a phone browser. On narrow screens the lists and settings collapse into drawers, two fingers pan and zoom, and on-screen buttons replace modifier keys.
2. **Hand it to an AI and use it anywhere.** The exported `character.json` contains:
   - an overview;
   - the meaning, type and unit of every field (`fields`);
   - the exact evaluation steps and formulas (`algorithm`).

   Give this JSON and the PNGs to an AI and it can write a player for Godot, Unity, the web, or any other engine or language. A reference player (`web/player/web2d-rig-player.js`) renders from the JSON and PNGs alone. Tests check pixel by pixel that its output matches the editor's own rendering.

New features must keep both: everything stays operable on a phone, and the JSON alone stays enough to reproduce the animation.

## Workflow

Load images → cut parts → layout and draw order → mesh → bones → weights → deformers → keys and animations → export zip.

- **Sources**:
  - PSD files. Each layer becomes a part, keeping its position, order, visibility and opacity (8-bit RGB/gray, RLE and ZIP compression).
  - Transparent PNG/WebP, which are used as is.
  - Images on a green (#00FF00) background, which is keyed out.
- **Deformers (Live2D-style)**:
  - For each parameter value (e.g. "torso twist"), you store a shape: offsets of lattice points or of the part's own vertices.
  - Between stored values the shapes blend linearly, and several parameters add together.
  - Lattice offsets reach the vertices through bicubic Catmull-Rom interpolation.
  - Evaluation order: lattice → vertex shapes → bone skinning → glue.
- **Clipping masks**: a part can be drawn only inside the shape of other parts (an iris inside the eye white, blush inside the face), or only outside with invert. Masks follow the posed, deformed shape and its opacity.
- **Glue**: pairs nearby seam vertices of two parts. After skinning, each pair moves together, keeping its rest offset, so the seam never opens. The weight decides which part leads, and spread eases nearby vertices along.
  - Shapes can also be keyed directly inside an animation.
- **Animation**:
  - Keys for bone rotation, position and stretch, parameters, part opacity and draw order.
  - Per-key easing: linear, step, ease in/out, or cubic Bézier.
  - Spring bones whose motion depends only on time, so any frame can be computed on its own.
  - The top row of the timeline ("all keys") selects, moves, deletes, copies and pastes every key at a given time.
- **Help**: the "?" buttons around the screen open a short guide with annotated screenshots.
- **Saving**:
  - Work is autosaved in the browser (IndexedDB).
  - Save writes a portable `.chara.json`.
  - Open reads `.chara.json` files and exported zips.

## Export (zip)

| File | Contents |
|---|---|
| `character.json` | Engine-neutral format (`web2d-rig-export` v1): bones, part meshes and weights, deformers, animations, baked samples |
| `parts/*.png` | One image per part |
| `FORMAT.md` | Description of the character.json format |
| `project.chara.json` | The full tool project, to reopen and keep editing |
| `sprites/` (optional) | A sprite sheet (transparent PNG + JSON) and numbered PNG frames for each animation |

`character.json` is designed so that another engine or an AI can reproduce the animation from it and the PNGs alone:

- `overview` (prose summary), a `summary` for each element, `fields` (meaning, type and unit of every field), and the `description` text written in the tool.
- `algorithm`: the steps from data to pixels: evaluation order, interpolation and easing formulas, deformer blending, skinning, and how spring bones are handled.
- `animations[].baked`: bone and part values sampled at an even interval `dt` (= length / round(length × fps)), including spring motion. A player can use these instead of reimplementing the math.
- `files`: kind, size, pixel dimensions and source position of every file in the zip.

The reference player [`web/player/web2d-rig-player.js`](web/player/web2d-rig-player.js) implements the same math without using any editor code:

```js
import { RigPlayer, drawFrame } from "./web2d-rig-player.js";
const player = new RigPlayer(characterJson);   // parsed character.json
const frame = player.frame("run", 0.25);        // animation name and seconds → parts in draw order (vertices, uv, triangles, opacity)
cache = drawFrame(gl, frame, images, { x: 0, y: 0, zoom: 1 }, width, height, cache); // draw with WebGL
```

## AI tools (WebMCP)

Every editing operation is available as a tool an AI can call.

In browsers that support WebMCP, the tools are registered with `document.modelContext.registerTool` when the page opens. WebMCP is a draft from the W3C Web Machine Learning Community Group ([spec](https://webmachinelearning.github.io/webmcp/)). As of December 2026 it is only available behind a Chrome experimental flag or an origin trial. In other browsers, including current smartphones, nothing is registered and the UI is unchanged.

Without WebMCP, the same tools can be called in any browser through `window.web2dRig.call(name, input)`, and the list is in `window.web2dRig.tools`. This also works from Playwright or from browser-driving AI agents.

```js
await web2dRig.call("add_image", { url: "body.png" });
await web2dRig.call("add_part", { auto_at: [150, 130], name: "torso" });   // traces the outline automatically on transparent images
await web2dRig.call("add_bone", { name: "spine", x: 150, y: 220, tip_x: 150, tip_y: 50 });
await web2dRig.call("set_keys", { keys: [{ kind: "bone", target: "spine", channel: "rot", time: 0.5, value: 0.2, ease: "inout" }] });
await web2dRig.call("render_frame", { time: 0.25 });                       // check the result as a PNG
```

| Tool | What it does |
|---|---|
| `get_project_summary` | Lists the images, parts, bones, parameters, lattices and animations (ids, names, positions), plus the current mode, time and selection |
| `get_project_json` | The whole project as JSON (the tool's save format, `web2d-rig-project`) |
| `get_export_json` | The exported `character.json` (`web2d-rig-export`) |
| `render_frame` | Renders one frame as a PNG data URL (white background) |
| `new_project` | Starts a new empty project (the current one is discarded) |
| `open_project` | Opens a project from JSON or a URL (`.chara.json` or an exported zip) |
| `set_project_info` | Sets the project name and description (written into the export) and the default mesh density |
| `undo` / `redo` | Undo or redo the last change. Tool calls and on-screen edits share one history |
| `add_image` | Adds a source image (PNG, WebP, JPEG). A PSD becomes one part per layer |
| `add_part` | Cuts a part from a source image (polygon, rectangle, or automatic outline) |
| `update_part` | Changes a part's placement, draw order, visibility, opacity, description, outline or clipping masks |
| `add_bone` | Adds a bone (root, tip, parent) |
| `update_bone` | Changes a bone's rest pose, parent, name or spring settings |
| `set_weights` | Sets which bones move a part and by how much (auto, rigid or manual) |
| `get_mesh` | Returns a part's mesh (rest vertices in world space, triangles, outline count) and weights |
| `add_param` | Adds a parameter (e.g. torso twist) |
| `add_deformer` | Adds a cols×rows lattice deformer around parts (bicubic Catmull-Rom) |
| `set_shape` | Stores the shape (offsets) for a parameter value |
| `add_glue` / `update_glue` | Glues the seam vertices of two parts so the seam stays closed while they move separately (weight, radius, spread) |
| `add_clip` / `update_clip` | Adds an animation (1 s, looping, smooth by default) or changes its name, length, loop or interpolation |
| `set_keys` | Sets many keys at once: bones, parameters, opacity, draw order and deforms, each with optional easing |
| `delete_keys` | Deletes keys |
| `copy_keys` | Copies every key at one time (bones, parameters, parts and deforms, with easing) to other times or another animation |
| `simplify_keys` | Thins out bone and parameter keys while the motion stays within a tolerance (px), refitting the remaining keys. `same_times` keeps keys at the same times for every bone |
| `get_pose` | Returns bone values, parameter values and part states for an animation at a given time (optionally with spring motion) |
| `delete_item` | Deletes a part, bone, image, parameter, lattice, glue or animation, along with its keys, shapes, weights and glues |
| `set_view` | Changes what the screen shows (mode, animation, time, selection). For humans watching; data is unchanged |
| `get_help` | The on-screen help: the topic list, or one topic's text with the URL of its annotated screenshot |
| `export_zip` | Builds the export zip (`character.json`, `parts/*.png`, `FORMAT.md`, `project.chara.json`, optional `sprites/`) |

Coordinates are source-image pixels (x right, y down). Angles are radians, with positive meaning clockwise on screen, and time is in seconds. Parts, bones and other items can be referred to by id or by name. Changes made through tools go into the same undo history as on-screen edits and are autosaved.

## Files

- `web/` — the published tool (GitHub Pages content)
  - `js/model.js` data and math (layout, bones, weights, interpolation, skinning, deformers, springs). No DOM dependency
  - `js/geom.js` polygons, Delaunay, matrices / `js/trace.js` outline tracing from opaque pixels
  - `js/render.js` WebGL rendering / `js/textures.js` image loading and part cut-outs
  - `js/psd.js` PSD reader / `js/export.js` export JSON and its documentation / `js/zip.js`, `js/unzip.js` ZIP / `js/store.js` autosave
  - `js/main.js` UI and interaction
  - `js/agent.js` AI tools (WebMCP and `window.web2dRig`)
  - `js/help.js` help text and how each screenshot is taken / `help/*.jpg` annotated screenshots
  - `player/web2d-rig-player.js` reference player for the export
- `samples/kohaku/` — fox sample (editable project and animated preview)
- `samples/cmb/` — talking VTuber (editable project, animated preview and separate voice track)
- `samples/ribbon-90s/` — Ribbon Rhythm (editable dance, animated preview and separate music track)
- `samples/walking-girl/` — sample character (parts, project, export, build script)
- `tests/` — tests
- `docs/README.ja.md` — Japanese README

## Tests and running locally

```sh
npm test               # math, export, import, and vertex match with the reference player (node only)
npm run test:pixel     # re-renders exports with the reference player and compares pixels with the editor (needs Playwright + Chromium)
npm run test:agent     # builds and exports a character using only the AI tools; also checks WebMCP registration and phone layouts
npm run help:shots     # retakes the help screenshots web/help/*.jpg (after UI changes; HELP_PROJECT=x.chara.json picks the character)
npm run serve          # serves the tool and samples at http://localhost:8000/
```

Set `WEB2D_RIG_PROJECTS=a.chara.json:b.chara.json` to run the same checks on your own projects.

## Publishing

`.github/workflows/pages.yml` publishes `web/` to GitHub Pages. It runs only when started manually (Run workflow on the Actions page).

## Compatibility with older files

Files from the tool's earlier names (Kiriko, and before that muscle-chara) still open. Their format names are `kiriko-project` and `muscle-chara-tool` (projects) and `kiriko-export` and `muscle-chara-export` (exports). The autosave location (IndexedDB name) is still `muscle-chara-tool`.

## License

MIT
