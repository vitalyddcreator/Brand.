"""Rebuild the compact vector outlines used by the browser without loading remote fonts."""
import json
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen

chars = ''.join(chr(n) for n in range(32,127))+''.join(chr(n) for n in range(0x400,0x460))+'«»№₽—–’éèçàöüä'
result={}
for key,fontname in [('grotesk','LiberationSans-Bold'),('editorial','LiberationSerif-Regular'),('mono','LiberationMono-Bold')]:
    file=next(p for d in ('liberation2','liberation') if (p:=Path('/usr/share/fonts/truetype')/d/(fontname+'.ttf')).exists())
    font=TTFont(file); glyphs=font.getGlyphSet(); cmap=font.getBestCmap(); scale=1000/font['head'].unitsPerEm
    outline={}
    for c in chars:
        if ord(c) not in cmap: continue
        glyph=glyphs[cmap[ord(c)]]
        pen=SVGPathPen(glyphs,ntos=lambda n:str(round(n)))
        glyph.draw(TransformPen(pen,(scale,0,0,-scale,0,0)))
        bounds=BoundsPen(glyphs);glyph.draw(TransformPen(bounds,(scale,0,0,-scale,0,0)))
        outline[c]=[round(glyph.width*scale),pen.getCommands(),[round(i) for i in bounds.bounds] if bounds.bounds else None]
    result[key]=outline
Path('web/glyphs.json').write_text(json.dumps(result,ensure_ascii=False,separators=(',',':')))
