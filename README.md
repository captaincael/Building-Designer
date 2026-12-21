# Building Designer (source, v0.1)

Draw a building floor by floor on a 2D plan and see it in 3D beside it as you draw. Floors are layers, as in Photoshop.
Electron app; plain HTML/CSS/JS with no build step, like the Research Designer and the Ship Designer.

## Run from source

    npm install
    npm start

## Build the Windows .exe

    npm run build-win

The portable app goes to `dist/Building Designer-win32-x64/`.

## Using it

- **Draw** (keys in brackets): walls (**W**), a whole room box (**R**), doors (**D**), windows (**N**), stairs (**S**), a slab
  outside the walls such as a balcony (**A**), a hole in the floor (**H**), a room's name (**T**), a scale character (**C**).
  While drawing, type a length and press Enter: `3.5`, `250mm`, `12'6"`, or `5x4` for a room box. Shift draws in 45° steps,
  Alt turns snapping off. Double doors and open gaps are in the door tool's *Kind*.
- **Adjust on the plan**: a door, window or staircase is selected as soon as it is placed, and so is anything clicked. Drag its ends or
  sides to resize it (Ctrl: from the middle, Alt: off the grid), drag it to move it, click a length beside it to type another, click
  a door's arrows to change its side or hinge, and drag the round knob to turn stairs, roofs and characters. The tool stays
  on, so the next click elsewhere places another; *Set up the next one* changes what that will be.
- **Joined walls stay joined**: drag a wall or a corner and its neighbours follow; doors and windows keep their place. A room
  box drawn against another shares its wall instead of doubling it.
- **Floors**: the list on the left, highest first. Add floors, basements and a roof layer; drag to restack, double-click to
  rename; the eye hides, the padlock locks, *Opacity* fades a floor in 3D and in the onion skin. Each has its own height
  (floor to floor) and slab thickness, and levels follow from the order. PgUp / PgDn change floor. *Duplicate* (Ctrl+J)
  copies a floor over itself, all but its characters. *Make ground floor* says which one is at level 0.
- **Rooms in the list**: a floor opens (▸) to its rooms, and a room to its doors, windows, stairs, characters, holes and walls. What you
  draw goes into the room it is in by itself, and a room drawn inside a room nests in it. A wall or door between two rooms is
  listed in both (⇄). Click a row to select it, a room's row to select the whole room (to move, copy or delete it, shared walls
  too), double-click a room to name it. It is worked out from the drawing, so it isn't saved in the file.
- **Hide and lock** (👁 and 🔓 on a row) work on a floor, a room or a single part, and are saved. What is hidden is left out of the
  plan, the 3D view and exports, as if it weren't there: a hidden door leaves plain wall, a hidden hole or staircase a whole slab.
  Rooms and floor slabs stay. What two rooms share is hidden only when both are. What is locked can't be moved, changed or
  deleted, also not by moving something joined to it, and nothing can be added to a locked room or wall. What two rooms share
  is locked when either is. Deleting a whole floor still deletes what is locked on it.
- **Walls split** by themselves where another wall meets or crosses them, so each room has its own piece to hide, lock or select. The
  pieces stay in line when one is moved, and join again when the wall that met them is moved or deleted. A wall isn't split
  inside a door or window, nor while it is locked. Thickness and height are set per piece, or for all the walls selected; pieces that differ stay apart.
- **Slabs** make themselves: under a floor's rooms and over the whole floor below, so a smaller floor leaves a terrace. Stairs
  open the slab above them.
- **Stairs through several floors**: *Goes up to* takes a staircase to a floor further up, or always to the top one, with a flight
  on every floor on the way and each slab opened. It is one staircase: change it on the floor it starts from (double-click it on
  another floor to go there).
- **Roof** (**O**, *Fit roof*): fitted over the top floor's walls, then changed by its *Type* or by *Pictures…*. Residential: gable, hip,
  cross gable, Dutch gable, half-hip, pyramid, gambrel, mansard, saltbox, shed, butterfly, clerestory, flat. Industrial: low gable,
  sawtooth, monitor, multi-span, barrel vault, flat with parapet. Each has its own measures. Roofs are shells with eaves, and come
  with their gable walls and windows. A house with wings gets a roof for each where the type allows it (gable, low gable, gambrel,
  hip, mansard, Dutch gable, half-hip); the others cover it as one box. Fitting again keeps the type. Walls
  drawn on the roof layer are parapets.
- **3D**: *All*, *Up to active*, *Active*, or *Section*, which cuts the active floor at 1.2 m. *Explode* pulls floors apart.
  Click selects (and goes to that floor). *Walk* goes through it at eye height with WASD: walls stop you, stairs carry you.
- **Scale references**: characters have a height (Adult 1.8 m, Short, Child, or any). *Import mesh* (**I**) places a GLB, glTF, FBX
  or OBJ; give it a height, or leave it as in the file (glTF and OBJ read as metres, FBX as centimetres). Meshes are
  linked by path, not copied into the building. A selected one has a move gizmo in 3D.
- **Copy** parts between floors with Ctrl+C / Ctrl+V: they land in the same place.
- **Export** (Ctrl+E): GLB, glTF, FBX, OBJ + MTL, STL, PLY or USDZ, or the active floor's plan as PNG. Hidden floors are left
  out. All but STL and PLY keep an object per floor, with meshes for walls, floor, glass, stairs and roof; UVs are 1 unit per
  metre. GLB, glTF and USDZ are in metres and FBX in centimetres, Y up, and say so in the file. OBJ, STL and PLY can't, so
  their up axis and units are asked (STL starts at Z up, millimetres). Scale references can come along; only GLB and glTF keep
  their textures. FBX and MTL colours are sRGB values, which Blender reads as linear (paler).
- **To Hyperborea** (Ctrl+Shift+E): into a game project, picked from the ones the editor opened lately or by folder. The dialog
  lists every file before writing it. See below.
- Ctrl+S saves a `.bldg` (JSON, millimetres). The last session is restored on launch, saved or not.

## Choices made where the design doc is still open

OpenCalque is a reference, not a fork: it is a React / TypeScript workspace, and the other tools are plain JS. Its conventions
and its way of finding rooms, floors and roofs are used here. Its MIT licence allows it (`THIRD-PARTY.txt`).
Also: one building per file; metric or feet; roofs fitted, then edited; 3D selects everything but moves only references;
plain colours, no textures. Not made: curved walls, furniture, sub-layers, spiral stairs.

## Export to Hyperborea

It goes through HyBrazil, the engine's way in for other tools. The building is written to `HyBrazil/building-designer/out` as GLB;
the Hyperborea editor converts it to `.mesh` files in `Content/assets/building-designer` and does so again after each export, keeping
material settings made there. One mesh for the whole building or one per floor; the glass is always a mesh of its own, with the
material `Building_Glass.hbmat`, as the importer doesn't read transparency.

If a level is picked, it gets a `Class.Structure` prefab of the building with exact (triangle) collision, and one instance at the
origin. Text is only added. A prefab that is already there is never changed: it shows the new meshes by itself. If floors were
added, renamed or removed since, the dialog says which meshes it doesn't use.

- The first export adds `HyBrazil/building-designer.hybrazil.json`. An editor that has the project open reads it on *Rescan* in
  its HyBrazil panel, or on its next start.
- Objects whose mesh didn't exist when the level was loaded stay empty in the editor until the level is loaded again. This app does
  that by giving the level file a new time after the import, if it is still open then; otherwise reopen the level.
- Refused: a building whose mesh name belongs to another asset of the project (the import would replace it), or whose name is
  taken in the level. Two buildings with the same name share their files.

## Layout

| File | What it does |
|---|---|
| `main.js`, `preload.js` | Electron main process (window, files, reading meshes) and the bridge `window.native` |
| `app/js/model.js` | Project model, `.bldg` format, floors, joined walls, lengths, problems |
| `app/js/geom.js` | Wall corners, rooms, slabs, stairs, roofs, and the solids of the 3D view |
| `app/js/viewer.js` | three.js view: picking, characters and meshes, walking, the scene for exports |
| `app/js/meshfiles.js` | FBX, OBJ, STL, PLY and USDZ writers |
| `hyperborea.js` | Export into a Hyperborea project: files, manifest, level edits |
| `app/js/app.js` | Controller: plan, layers, properties, files |
| `scripts/vendor.js` | Copies three.js and clipper-lib into `app/vendor` |
| `test/model.js`, `test/walls.js`, `test/geom.js`, `test/hyperborea.js` | `npm test`: the model, solids checked by volume, and the game export in a temporary project |
| `test/ui.js`, `test/ui_edit.js`, `test/ui_tree.js`, `test/mesh.js` | Drive the real app off the screen (`npm i --no-save playwright`, then `npm run test-ui`). `mesh.js` reads every format back, also with Blender if it is installed |
