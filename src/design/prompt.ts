import { GIFT_BOX, JUICE_BOTTLE, WINDOW_BOX } from './examples'

const GUIDE = `You are helping a packaging designer. Turn the idea into one packaging design that the app "Pack it Maurice" can build as a flat dieline and a 3D model.

HOW TO REPLY
Reply with one code block of JSON and nothing after it. Before it, write at most two short sentences saying what you designed. Use plain JSON: double quotes, no comments, no trailing commas.
Pick sensible real-world sizes in millimetres whenever they aren't given. If something can't be made exactly, design the closest thing that can.

EVERY DESIGN HAS
- "name": a short name. "about": one sentence. "tips": up to 3 short practical printing or material tips (may be []).
- "type": "folded" (boxes, bags, trays, sleeves, cartons, display stands), "round" (bottles, jars, tins, cups, tubes, candles), "pouch" (stand-up pouches, sachets) or "pillow" (pillow boxes).
- "sizes": the measurements the designer can change later: [{"key": "width", "label": "Width", "value": 70}]. Keys are single words. Use 2 to 7 of them.
Any length below can be a number or a sum in quotes that uses those keys, such as "width / 2 + 5". Use sums, so the design still works when a size changes. Allowed: + - * / ( ) min max abs sqrt round hypot, and sin cos tan asin acos atan in degrees.

TYPE "folded"
Think of the flat, unfolded sheet with its printed side facing you. "top", "right", "bottom" and "left" always mean directions on that flat sheet.
"thickness": board thickness in mm (0.3 paper, 0.4 carton, 1.5 corrugated).
"panels": every flat piece between fold lines. One panel has no "on": it is the root. Each other panel hangs from the edge of another.
- "id": unique word. "name": shown to the designer.
- "on": "front.right" means this panel is joined to the right edge of the panel "front" and extends to the right of it. Its own left edge is the fold. Likewise a panel on "front.top" extends upwards from it.
- "w" and "h": width and height as seen on the flat sheet. The side along the fold can be left out: it then matches the edge it hangs from. The root needs both.
- For slanted panels use "wTop" and "wBottom" instead of "w" (or "hLeft" and "hRight" instead of "h"). They are centred, so the sides slant equally. 0 gives a triangle.
- "offset": slides the panel along the fold, in mm, right or down being positive. Normally left out.
- "fold": degrees when folded, default 90, always away from the printed side. Use 180 to fold flat against the back, a negative number to fold towards the printed side, and 0 for a panel that just continues without a crease (such as a hanging tab).
- "role": "wall" (default), "lid", "tuck", "dust", "glue" or "flap". Tuck, dust and glue flaps are shaped automatically.
- "shape": outer edge of the panel: "rect" (default), "arch", "point", "scallop", "tuck", "dust" or "glue". "radius" rounds free corners.
- "outline": for any other silhouette, a list of [x, y] or [x, y, cornerRadius] points measured from the panel's own top-left corner, x to the right and y down. It must still run along every edge that is folded. Give "w" and "h" too.
- "cutouts": windows and holes: [{"shape": "rect" | "oval" | "arch" | "heart" | "diamond" | "euro" | "custom", "w": 40, "h": 60, "x": .., "y": .., "radius": 3}]. x and y are the centre, measured from the panel's top-left corner; leave them out to centre it. "euro" is a shop hanging slot. Windows get clear film; add "open": true for handles and open holes. "custom" uses "points" like "outline", instead of w and h. A cut-out must stay inside its panel.
- "step": order of folding, 1 first (optional). The app works out which panel lies on top: whatever closes last from the outside ends up outside, and "tuck" flaps go inside.
- A flap that closes over the outside of a panel, like an envelope's, has the role "flap". One that slides in behind a panel has the role "tuck".
"joins": pairs of edges that touch once folded, such as ["left.right", "front.left"]. The app folds the design, uses these to check that it closes and fine-tunes slanted angles. List every pair that should meet, except glue flaps.
"pieces": only needed if the root shouldn't face the viewer, or if there is more than one root (such as a base and a separate lid). One entry per root, main piece first:
- "root": panel id. "face": which way its printed side points when finished: "front", "back", "left", "right", "up" or "down". For a tray or mailer whose root is the bottom, use "down": the panel on its top edge then becomes the front, and the one on its bottom edge the back. For a lid whose root is its top, use "up": the panel on its bottom edge becomes the front.
- "lift": height of the finished piece's underside above the floor. "shift": [right, towards the viewer] in mm from the centre of the main piece. "enters": "above", "front" or "side".
Rules for a design that works:
- Walls that go round a box form a chain: front, right side, back, left side, then a glue flap on the last one. Every wall in the chain has the same height.
- Panels must not overlap on the flat sheet. Neighbouring flaps often would, so check that each has room.
- Every opening needs a closure (lid with tuck, or bottom flaps) unless it is meant to be open.

TYPE "round"
"parts": turned shapes, each {"name", "material", "color", "profile", "open"}.
- "profile": points [radius, height] or [radius, height, cornerRadius] going up the outside from the bottom. Radius is half the diameter. Straight lines join the points; a large cornerRadius makes a smooth shoulder. All heights are measured from the floor, for caps and lids too.
- "material": "glass", "frosted", "plastic", "matte", "metal", "wood", "cork" or "paper". "color": "#rrggbb". "open": true for cups and tubs without a top.
"fill": {"color", "level"} for what is inside a clear container (optional).
"labels": the printed parts, each {"name", "part", "bottom", "height", "width", "overlap", "shape", "radius", "facing"}. "bottom" is the height of its lower edge from the floor. "width" is "wrap" for all the way round, or mm for a sticker. "shape": "rect", "oval" or "arch". "facing": "front", "back", "left" or "right". Put labels only where the side is straight (it may taper, but not curve).

TYPE "pouch"
"width", "height", "gusset" (full depth of the bottom when open, 0 for a flat sachet), "depth" (fullness of a sachet), "seal" (side seals), "topSeal", "zip" (distance from the top, 0 for none), "hole": "none", "round" or "euro", "radius" (corners).

TYPE "pillow"
"width", "height", "depth", and "ends": "sides" (curved ends left and right) or "topBottom".

THREE EXAMPLES
${[WINDOW_BOX, GIFT_BOX, JUICE_BOTTLE].map((e) => JSON.stringify(e.design)).join('\n\n')}`

const SKETCH = `I have added a picture (a sketch or a photo). Study it first: work out the type of packaging, its proportions, where it opens, and any windows, handles, tabs or unusual edges. Written sizes in the picture count. Match its shape as closely as you can.`

/** The message she pastes into her Claude chat for a new design. */
export function newRequest(wish: string, sketch: boolean): string {
  const idea = wish.trim()
  return [GUIDE, 'THE IDEA', sketch ? SKETCH : '', idea || (sketch ? 'Design the packaging in the picture.' : '')].filter(Boolean).join('\n\n')
}

/** Asks for a change to a design she already has. Works in a new chat too, because it brings everything along. */
export function changeRequest(source: string, sizes: Record<string, number | string>, wish: string, sketch: boolean): string {
  const design = JSON.parse(source) as { sizes?: { key?: string; value?: unknown }[] }
  for (const s of design.sizes ?? []) if (s.key && sizes[s.key] !== undefined) s.value = sizes[s.key]
  return [
    GUIDE,
    'THE CURRENT DESIGN\nIt is already in the app. Change only what is asked, keep everything else the same, and reply with the whole updated design.',
    JSON.stringify(design),
    'THE CHANGE',
    sketch ? SKETCH : '',
    wish.trim(),
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** A short follow-up for the same chat when the app found something wrong. */
export function fixRequest(problems: string[]): string {
  return `Pack it Maurice tried to build that design and found these problems:\n${problems.map((p) => `- ${p}`).join('\n')}\n\nPlease correct them and reply with the whole design again, as one JSON code block in the same format.`
}
