# Pack it Maurice

A free desktop app for designing packaging: generate dielines, design them in Illustrator, preview the result in 3D, and make product videos.

## How it works

1. **Pick a shape and size**: tuck end box, sleeve or wrap-around label.
2. **Get the template**: export the dieline as
   - **Illustrator script (.jsx)**: in Illustrator use *File › Scripts › Other Script…*. It builds a CMYK document with locked layers (Cut, Fold, Bleed, Safe zone, Glue, Panel names) and the *CutContour* / *Crease* spot colours that printers expect. Design on the **Artwork** layer.
   - **PDF** or **SVG**: the same lines, 1:1 in millimetres.
3. **Add your artwork**: hide the dieline layers, export from Illustrator as PDF or PNG **using the same artboard**, then drop the file into the app.
4. **Preview in 3D**: rotate around the product, play the fold animation, change the finish (matte, satin, gloss, metallic), lighting and background, and save a high-resolution PNG.
5. **Foil and embossing** (optional): draw the special areas in solid black on the **Foil or spot finish** layer, export that layer on its own with the same artboard, and drop it into *Foil and embossing*. Choose gold, silver, rose gold, copper, holographic or spot gloss, and flat, embossed or debossed.
6. **Make a video** (*Video* tab):
   - **Record my own move**: turn the product with the mouse; the movement is steadied and added to the timeline.
   - **Add this view**: place the camera, add the view, repeat. The video glides from one to the next.
   - **Ready-made moves**: full showcase, turntable, fold it up, close-up pan and more.
   - Click a card in the timeline to change its timing. Space plays, Delete removes, Ctrl+Z undoes.
   - Choose the shape (16:9, 1:1, 4:5, 9:16), quality (up to 4K) and music, then **Make the video** (MP4 or WebM).

## For developers

```powershell
npm install
npm run dev      # app window with live reload
npm run web      # same app in a browser at http://127.0.0.1:5173
npm run dist     # builds the Windows installer into release/
npm run dist:portable  # builds a single no-install .exe into release/
```

- `src/dieline/`: templates and dieline geometry. Each template is a tree of panels joined by hinges (fold lines), which drives the cut/fold lines, the exports and the 3D fold.
- `src/export/`: SVG, PDF and Illustrator (.jsx) exporters.
- `src/three/`: 3D preview (three.js via react-three-fiber), lighting presets (`Lights.tsx`) and board, foil and embossing materials (`finish.ts`).
- `src/video/`: video studio. `timeline.ts` holds the camera maths, `presets.ts` the ready-made moves, `render.ts` draws every frame offline and encodes it with mediabunny (WebCodecs).
- `build/icon.svg`: source of the app icon (`build/icon.png` and `public/icon.png` are rendered from it at 512 px).
- `electron/`: desktop app shell (window, Save dialogs).
