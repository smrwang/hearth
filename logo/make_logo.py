from PIL import Image, ImageDraw, ImageFont, ImageOps, ImageFilter

W = 1024
FREG = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
FBOLD = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"

def bez(p0, p1, p2, p3, n=40):
    pts = []
    for i in range(n + 1):
        t = i / n; mt = 1 - t
        pts.append((mt**3*p0[0] + 3*mt*mt*t*p1[0] + 3*mt*t*t*p2[0] + t**3*p3[0],
                    mt**3*p0[1] + 3*mt*mt*t*p1[1] + 3*mt*t*t*p2[1] + t**3*p3[1]))
    return pts

def build_icon():
    # background vertical gradient
    g = Image.linear_gradient("L").resize((W, W))
    bg = ImageOps.colorize(g, black="#FF9B5C", white="#E8453C")
    mask = Image.new("L", (W, W), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, W - 1, W - 1), radius=232, fill=255)
    icon = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    icon.paste(bg, (0, 0), mask)
    d = ImageDraw.Draw(icon)

    white = (255, 255, 255, 255)
    # speech bubble + tail
    d.rounded_rectangle((212, 250, 812, 668), radius=128, fill=white)
    d.polygon([(318, 610), (318, 790), (318, 800), (344, 786), (486, 664)], fill=white)

    # flame mask
    fm = Image.new("L", (W, W), 0)
    fd = ImageDraw.Draw(fm)
    segs = [
        ((512, 352), (512, 430), (596, 452), (596, 540)),
        ((596, 540), (596, 596), (560, 632), (512, 632)),
        ((512, 632), (464, 632), (428, 596), (428, 540)),
        ((428, 540), (428, 494), (456, 466), (476, 436)),
        ((476, 436), (486, 464), (498, 474), (510, 480)),
        ((510, 480), (514, 436), (512, 396), (512, 352)),
    ]
    pts = []
    cur = segs[0][0]
    for s in segs:
        a, b, c, e = s
        pts += bez(cur, b, c, e)
        cur = e
    fd.polygon(pts, fill=255)
    # flame fill: gradient
    flame = ImageOps.colorize(Image.linear_gradient("L").resize((W, W)), black="#FFB258", white="#E8453C")
    icon.paste(flame, (0, 0), fm)
    return icon

icon = build_icon()
icon.save("hearth-icon-1024.png")

# lockup 1600x560
LW, LH = 1600, 560
lock = Image.new("RGBA", (LW, LH), (0, 0, 0, 0))
small = icon.resize((400, 400), Image.LANCZOS)
lock.paste(small, (80, 80), small)
d = ImageDraw.Draw(lock)
f1 = ImageFont.truetype(FBOLD, 196, index=2)
f2 = ImageFont.truetype(FREG, 46, index=2)
d.text((560, 150), "Hearth", font=f1, fill="#0F172A", anchor="ls")
d.text((566, 300), "Chat  ·  Community  ·  Projects", font=f2, fill="#64748B", anchor="ls")
lock.save("hearth-logo-primary.png")
print("ok")
