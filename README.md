# Pack it Maurice

A free app for designing packaging: generate dielines, design them in Illustrator, preview the result in 3D, and make product videos.

[![Preview: a "Subscribe to unlock it" pop-up is cut along a box template and folded into a box, which then goes through the app's sizes, layers, foil, sketches and product scenes.](docs/preview.webp)](https://pack-it-maurice.vercel.app)

**Use it at [pack-it-maurice.vercel.app](https://pack-it-maurice.vercel.app).** Press *Install app* there to give it its own icon and use it without internet. It is also available as a Windows app under [Releases](https://github.com/hiransamahon/Pack-it-Maurice/releases/latest).

Everything you make is saved by itself on the home screen, with its artwork, finishes and video. It is kept in the browser on your own device and is never uploaded, so clearing the browser's site data deletes it.

## Watch the demo

One minute, with sound. If it doesn't play here, [download it](https://github.com/hiransamahon/Pack-it-Maurice/raw/main/docs/demo.mp4) (9 MB).

https://github.com/user-attachments/assets/5e204876-4584-4049-b8c3-8d33f041796c

## How it works

1. **Pick a shape and size**: tuck end box, sleeve or wrap-around label. Or **describe or sketch your own**:
   - Write what you'd like, or tick that you'll add a picture. The app copies a request; paste it into a normal [Claude](https://claude.ai) chat (a free account is enough) and send it.
   - Copy Claude's reply and paste it back. The app builds the dieline and the 3D model: boxes, bags, trays, two-piece boxes, bottles, jars, cups, pouches and pillow boxes.
   - The app test-folds every design. If something doesn't fit, it says what and writes a fix request for Claude.
   - Sizes can be changed afterwards, and *Change with Claude* asks for bigger changes.
   - **Inside or outside**: say whether the sizes are what has to fit in, or the finished box. The app then allows for the thickness of the board: wall widths, the depth of the lids, the creases of the side flaps and the glued seam. This is for the tuck end box and the sleeve; designs made with Claude are measured between the creases.
2. **Get the template**: export the dieline as
   - **Illustrator script (.jsx)**: in Illustrator use *File › Scripts › Other Script…*. It builds a CMYK document with locked layers (Cut, Fold, Bleed, Safe zone, Glue, Panel names) and the *CutContour* / *Crease* spot colours that printers expect. Design on the **Artwork** layer.
   - **PDF**: the same lines, 1:1 in millimetres. *CutContour* and *Crease* are real spot colours that overprint, each kind of line has its own layer, and helper layers such as the safe zone never print.
   - **SVG**: the same lines for other programs. SVG has no spot colours or overprint.
   - **Glue areas stay free of ink**: a white shape removes the print from glue flaps, apart from a strip next to the fold so that no white line shows. Change or switch this off under *Print settings*.
   - **Grain and flute direction**: an arrow beside the template shows which way the board should run. For corrugated board (1 mm and up) the app finds the direction in which most of the walls get upright flutes, and warns when they would lie on their side. For thin board, printers want different things, so nothing is marked until you choose under *Print settings*.
3. **Add your artwork**: hide the dieline layers, export from Illustrator as PDF or PNG **using the same artboard**, then drop the file into the app. Any other picture works too: press **Unlock artwork** to move, resize and turn it with handles (on a tablet, pinch and twist). *Save PDF with artwork* gives the result at real size, with trim and bleed boxes for the printer. The artwork in it is an RGB picture; for CMYK artwork, place the original in Illustrator with the .jsx template.
4. **Preview in 3D**: rotate around the product, play the fold animation, change the finish (matte, satin, gloss, metallic), lighting and background, and save a high-resolution PNG. Folds are rounded, the board has its real thickness, and shadows are soft.
   - **Paper texture**: smooth, uncoated, cotton, linen, rough kraft or corrugated, as deep as you like. *My own texture* takes a black and white bump map.
5. **Shine, foil and embossing** (optional): press *Foil*, *Spot gloss*, *Emboss* or *Deboss*, then tap the colour of your artwork that should get it. Up to six effects can be combined, for example a raised gold logo with glossy lettering on a matte box.
   - Instead of a colour, an effect can use a separate layer: draw the areas in solid black on the **Foil or spot finish** layer and export that layer on its own with the same artboard.
   - **Stickers and labels** lie on top of the finished box: matte or glossy paper, clear film, kraft or foil, in any shape. They aren't printed with the box, so its PDF leaves them out.
6. **Make a video** (*Video* tab):
   - **Record my own move**: turn the product with the mouse; the movement is steadied and added to the timeline.
   - **Add this view**: place the camera, add the view, repeat. The video glides from one to the next.
   - **Ready-made moves**: full showcase, turntable, fold it up, close-up pan and more.
   - Click a card in the timeline to change its timing. Space plays, Delete removes, Ctrl+Z undoes.
   - Choose the shape (16:9, 1:1, 4:5, 9:16), quality (up to 4K) and music, then **Make the video** (MP4 or WebM).

7. **Check it before printing**: *Print check* looks for blurry pictures, missing bleed, stretched artwork, and text that is tiny or too close to a cut or fold, and shows where.
8. **Plan the printing sheet**: *Sheet layout* nests as many copies as possible on common metric sheets (A4 to B1 XL), US sheets (12 × 18 to 48 × 96 in) or your own size, and works out how many sheets to order. If a grain or flute direction is marked, every copy keeps to it, and the plan says which side of the sheet it must run along. It saves a PDF with a printing page and a cutting page.
9. **Show products together**: once you have saved two or more packagings, *Product family scene* on the home screen puts them side by side at their true sizes, for pictures and videos.

## For developers

```powershell
npm install
npm run dev      # app window with live reload
npm run web      # same app in a browser at http://127.0.0.1:5173
npm run dist     # builds the Windows installer into release/
npm run dist:portable  # builds a single no-install .exe into release/
```

- `src/dieline/`: templates and dieline geometry. Each template is a tree of panels joined by hinges (fold lines), which drives the cut/fold lines, the exports and the 3D fold. `grain.ts` works out which way the board should run.
- `src/design/`: designs made with Claude. `prompt.ts` writes the request, `spec.ts` reads and checks the reply, `folded.ts`, `round.ts` and `soft.ts` turn it into a dieline. Replies are plain data: sums are worked out by `expr.ts`, never run as code.
- `src/projects/`: the home screen and saved packagings (IndexedDB).
- `build/sw.js`: lets the web version open without internet. `vite.config.ts` fills in the file list for every build.
- `src/check/`: the print check (`analyse.ts`). `src/sheet/`: nesting (`nest.ts`) and the printer's files. `src/scene/`: product family scenes.
- `src/export/`: SVG, PDF and Illustrator (.jsx) exporters. `pdfFile.ts` is a small PDF writer with spot colours, overprint and layers.
- `src/three/`: 3D preview (three.js via react-three-fiber). `foldModel.ts` moves the panels and `board.ts` draws the board round them, with rounded folds. `bake.ts` stores soft shadows and shading on the flat dieline. `layers.ts` lays foil, varnish, relief and stickers over the print, `paper.ts` makes the paper textures, and `finish.ts` turns it all into materials.
- `src/surface/`: what effects, stickers and papers there are, and picking colours from the artwork.
- `src/video/`: video studio. `timeline.ts` holds the camera maths, `presets.ts` the ready-made moves, `render.ts` draws every frame offline and encodes it with mediabunny (WebCodecs).
- `build/icon.svg`: source of the app icon (`build/icon.png` and `public/icon.png` are rendered from it at 512 px).
- `electron/`: desktop app shell (window, Save dialogs).
