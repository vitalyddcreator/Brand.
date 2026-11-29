"""Editorial page compositions and brand colour calculations. Text stays native in PowerPoint."""
from PIL import Image
from pptx.util import Inches


def luminance(color):
    values = [int(color[i:i+2], 16) / 255 for i in (0, 2, 4)]
    linear = [v / 12.92 if v <= .04045 else ((v+.055)/1.055)**2.4 for v in values]
    return sum(a*b for a, b in zip(linear, (.2126, .7152, .0722)))


def text_on(color):
    lum = luminance(color)
    return "FFFFFF" if 1.05 / (lum+.05) >= (lum+.05) / .05 else "000000"


def mix(first, second, weight):
    return "".join(f"{round(int(first[i:i+2], 16)*(1-weight)+int(second[i:i+2], 16)*weight):02X}" for i in (0,2,4))


def photo_panel(slide, path, x, y, w, h, name, fill, box, picture):
    # Keep the full original image in view. Use its own edge colour for a close fit.
    with Image.open(path) as img:
        iw, ih = img.size
        transparent = img.mode == "RGBA" and img.getextrema()[3][0] < 255
    if transparent or abs((iw / ih) / (w / h) - 1) > .08:
        box(slide, x, y, w, h, fill)
        picture(slide, path, x, y, w, h, name)
        return
    scale = max(w / iw, h / ih)
    pic = slide.shapes.add_picture(str(path), Inches(x), Inches(y), Inches(w), Inches(h))
    dx, dy = max(0, (1-w/(iw*scale))/2), max(0, (1-h/(ih*scale))/2)
    pic.crop_left = pic.crop_right = dx
    pic.crop_top = pic.crop_bottom = dy
    pic.name = name


def page(slide, data, deck, index, owner, palette, *, label, box, asset, picture, rgb):
    """Return True when the complete composition, including folio and logo, was drawn."""
    kind = data["layout"]
    if kind not in {"cover", "photo", "figure", "statement", "columns", "process"}:
        return False
    dark, paper, tint, accent = palette
    sid, blocks = data["id"], data["blocks"]
    W, H = 13.333, 7.5
    photo = data.get("photo")
    left = .78
    dark_page = kind == "cover" or (kind == "statement" and index == len(deck["slides"])-1)
    bg, fg = (dark, paper) if dark_page else (paper, dark)
    slide.background.fill.solid()
    slide.background.fill.fore_color.rgb = rgb(bg)
    cue = tint if dark_page else accent
    rule = mix(bg, fg, .28)
    logo = deck.get("logo")
    # Place the intact supplied logo on a quiet plaque, including on a full-height photograph.
    def header():
        if logo:
            box(slide, left, .28, 1.65, .57, "FFFFFF")
            picture(slide, asset(owner, logo), left+.08, .31, 1.49, .51, "brand.logo")
        else:
            box(slide, left, .53, .68, .06, cue)
    def footer(end):
        box(slide, left, 6.91, end-left, .014, rule)
        label(slide, "folio", f"{index+1:02d} / {len(deck['slides']):02d}", left, 7.00, 1.55, .26, 11, fg)
    def body(x,y,w,h,pt):
        if blocks:
            gap=.13
            slot=(h-gap*(len(blocks)-1))/len(blocks)
            for j,value in enumerate(blocks):
                label(slide,sid+f".body.{j}",value,x,y+j*(slot+gap),w,slot,pt,fg)
    if kind in {"cover", "photo"} and photo:
        cut=7.00
        photo_panel(slide,asset(owner,photo),cut,0,W-cut,H,sid+".photo",tint,box,picture)
        header()
        label(slide,sid+".title",data["title"],left,1.13,cut-left-.43,2.74,68 if kind=="cover" else 48,fg,False,"serif")
        body(left,4.24,cut-left-.45,2.32,24)
        footer(cut-.46)
    elif kind == "figure":
        header()
        box(slide,7.35,0,W-7.35,H,tint)
        label(slide,sid+".title",data["title"],.73,1.82,6.35,3.47,107,fg,False,"serif")
        if blocks:
            slot=4.48/len(blocks)
            for j,value in enumerate(blocks):
                label(slide,sid+f".body.{j}",value,7.93,1.78+j*slot,4.86,slot-.12,34,text_on(tint))
        footer(6.81)
    elif kind in {"columns", "process"} and len(blocks)>1:
        header()
        label(slide,sid+".title",data["title"],left,1.08,11.80,1.61,46,fg,False,"serif")
        step=11.78/len(blocks)
        for j,value in enumerate(blocks):
            x=left+j*step
            box(slide,x,2.99,step-.25,.032,cue)
            if kind=="process":
                label(slide,sid+f".step.{j}",f"{j+1:02d}",x,3.21,1.2,.67,33,cue,False,"serif")
            top=4.13 if kind=="process" else 3.33
            label(slide,sid+f".body.{j}",value,x,top,step-.32,6.57-top,26,fg)
        footer(12.55)
    else:
        header()
        available = 11.68 if kind!="cover" else 10.45
        label(slide,sid+".title",data["title"],left,1.22,available,2.72,69 if kind=="cover" else 60,fg,False,"serif")
        box(slide,left,4.31,.83,.065,cue)
        body(2.14,4.22,10.32,2.40,26)
        footer(12.55)
    return True
