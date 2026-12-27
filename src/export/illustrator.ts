import type { DielineGeometry } from '../dieline/geometry'
import { caption, grainArrow, type Grain } from '../dieline/grain'
import type { Pt } from '../dieline/types'
import { FOLD_DASH, INK_FREE, LINE, SAFE_DASH } from './svg'

/**
 * Builds an Illustrator script (.jsx). Running it in Illustrator (File › Scripts › Other Script…)
 * creates a new CMYK document with real named layers and CutContour / Crease spot colours,
 * which is what print shops and die-cutters expect.
 * ExtendScript is old JavaScript (ES3): no let/const, arrow functions or template strings inside.
 */
export function buildIllustratorScript(geom: DielineGeometry, title: string, bare: Pt[][] = [], grain: Grain | null = null): string {
  const { doc } = geom
  const W = doc.maxX - doc.minX
  const H = doc.maxY - doc.minY
  // Move everything so the artboard's top-left corner is 0,0.
  const pts = (p: Pt[]) =>
    JSON.stringify(p.map(([x, y]) => [Math.round((x - doc.minX) * 1000) / 1000, Math.round((y - doc.minY) * 1000) / 1000]))

  const lines: string[] = []
  const add = (s: string) => lines.push(s)

  add('#target illustrator')
  add('// Pack it Maurice - dieline: ' + title.replace(/[\r\n]/g, ' '))
  add('(function () {')
  add('var MM = 2.834645669;')
  add(`var doc = app.documents.add(DocumentColorSpace.CMYK, ${W.toFixed(3)} * MM, ${H.toFixed(3)} * MM);`)
  add('app.coordinateSystem = CoordinateSystem.ARTBOARDCOORDINATESYSTEM;')
  add('try { doc.rulerUnits = RulerUnits.Millimeters; } catch (e) {}')
  add(`function cmyk(c, m, y, k) { var col = new CMYKColor(); col.cyan = c; col.magenta = m; col.yellow = y; col.black = k; return col; }
function spot(name, c, m, y, k) {
  var s;
  try { s = doc.spots.getByName(name); } catch (e) { s = doc.spots.add(); s.name = name; s.color = cmyk(c, m, y, k); s.colorType = ColorModel.SPOT; }
  var sc = new SpotColor(); sc.spot = s; sc.tint = 100; return sc;
}
function conv(p) { var out = []; for (var i = 0; i < p.length; i++) out.push([p[i][0] * MM, -p[i][1] * MM]); return out; }
function line(layer, p, closed, color, widthPt, dashes) {
  var it = layer.pathItems.add(); it.setEntirePath(conv(p)); it.closed = closed;
  it.filled = false; it.stroked = true; it.strokeColor = color; it.strokeWidth = widthPt;
  if (dashes) it.strokeDashes = dashes; return it;
}
function tool(it) { try { it.strokeOverprint = true; } catch (e) {} return it; }
function area(layer, p, color, opacity) {
  var it = layer.pathItems.add(); it.setEntirePath(conv(p)); it.closed = true;
  it.stroked = false; it.filled = true; it.fillColor = color; it.opacity = opacity; return it;
}
function label(layer, text, x, y, sizeMm, color, rotate, bold) {
  var t = layer.textFrames.pointText([x * MM, -y * MM]);
  t.contents = text; t.textRange.characterAttributes.size = sizeMm * MM;
  t.textRange.characterAttributes.fillColor = color;
  try { t.textRange.paragraphAttributes.justification = Justification.CENTER; } catch (e) {}
  if (rotate) t.rotate(-rotate);
  return t;
}
function newLayer(name) { var l = doc.layers.add(); l.name = name; return l; }`)

  const c = (k: keyof typeof LINE) => `cmyk(${(LINE[k] as { cmyk: readonly number[] }).cmyk.join(', ')})`
  const mmToPt = (mm: number) => (mm * 2.834645669).toFixed(2)
  const dashPt = (d: number[]) => `[${d.map(mmToPt).join(', ')}]`

  // Layers are stacked bottom → top in the order they are created.
  add('var art = doc.layers[0]; art.name = "Artwork";')

  // Empty layer for foil, spot gloss or embossing: black shapes here become the finish in the 3D preview.
  add('var foil = newLayer("Foil or spot finish");')

  // White shapes above the artwork: they remove the ink below, and show the printer where varnish must stay away.
  if (bare.length) {
    add(`var nk = newLayer(${JSON.stringify(INK_FREE)});`)
    for (const g of bare) add(`area(nk, ${pts(g)}, cmyk(0, 0, 0, 0), 100).fillOverprint = false;`)
    add('nk.locked = true;')
  }

  add('var gl = newLayer("Glue");')
  for (const g of geom.glue) add(`area(gl, ${pts(g)}, ${c('glue')}, 30);`)

  add('var bl = newLayer("Bleed");')
  for (const b of geom.bleed) add(`line(bl, ${pts(b)}, true, ${c('bleed')}, 0.3);`)

  add('var sl = newLayer("Safe zone");')
  for (const s of geom.safe) add(`line(sl, ${pts(s)}, true, ${c('safe')}, 0.3, ${dashPt(SAFE_DASH)});`)

  add('var gd = newLayer("Guides");')
  for (const g of geom.guides) {
    add(`line(gd, ${pts(g.seg)}, false, ${c('guide')}, 0.3, ${dashPt([1, 1])});`)
    add(`label(gd, ${JSON.stringify(g.name)}, ${(g.seg[0][0] - doc.minX + 6).toFixed(2)}, ${(g.seg[0][1] - doc.minY + 3).toFixed(2)}, 2.2, ${c('guide')}, 0, false);`)
  }

  add(`var crease = spot("${LINE.fold.spot}", ${LINE.fold.cmyk.join(', ')});`)
  add('var fl = newLayer("Fold");')
  for (const f of geom.folds) add(`tool(line(fl, ${pts(f)}, false, crease, 0.5, ${dashPt(FOLD_DASH)}));`)

  add(`var cutc = spot("${LINE.cut.spot}", ${LINE.cut.cmyk.join(', ')});`)
  add('var cl = newLayer("Cut");')
  for (const cut of geom.cuts) {
    const closed = cut.length > 2 && cut[0][0] === cut[cut.length - 1][0] && cut[0][1] === cut[cut.length - 1][1]
    add(`tool(line(cl, ${pts(cut)}, ${closed}, cutc, 0.5));`)
  }

  add('var nl = newLayer("Panel names");')
  for (const l of geom.labels) {
    const x = (l.at[0] - doc.minX).toFixed(2)
    const y = (l.at[1] - doc.minY).toFixed(2)
    add(`label(nl, ${JSON.stringify(l.text)}, ${x}, ${y}, ${l.size.toFixed(2)}, ${c('text')}, ${l.rotate}, true);`)
  }

  if (grain) {
    const arrow = grainArrow(doc, grain.axis, 3)
    add(`var gr = newLayer(${JSON.stringify(LINE.grain.name)});`)
    for (const l of arrow.lines) add(`line(gr, ${pts(l)}, false, ${c('grain')}, 0.8);`)
    add(`label(gr, ${JSON.stringify(caption(grain))}, ${(arrow.at[0] - doc.minX).toFixed(2)}, ${(arrow.at[1] - doc.minY).toFixed(2)}, ${arrow.size}, ${c('grain')}, ${arrow.turn}, false);`)
    add('gr.printable = false; gr.locked = true;')
  }

  add('var il = newLayer("Info");')
  add(`label(il, ${JSON.stringify(title)}, ${(W / 2).toFixed(2)}, 5, 3, ${c('text')}, 0, false);`)

  // Guides should never print, and dieline layers are locked so they don't get moved by accident.
  add('var guideLayers = [gl, bl, sl, gd, nl, il];')
  add('for (var i = 0; i < guideLayers.length; i++) { guideLayers[i].printable = false; }')
  add('var lockLayers = [gl, bl, sl, gd, fl, cl, nl, il];')
  add('for (var j = 0; j < lockLayers.length; j++) { lockLayers[j].locked = true; }')
  add('doc.activeLayer = art;')
  add('alert("Pack it Maurice: dieline ready!\\n\\nDesign on the Artwork layer. When you are done, hide the dieline layers and export using this same artboard.\\n\\nFor foil, spot gloss or embossing, draw those shapes in solid black on the Foil layer and export that layer on its own.");')
  add('})();')
  // The byte-order mark tells Illustrator the file is UTF-8, so symbols like × survive.
  return '﻿' + lines.join('\n')
}
