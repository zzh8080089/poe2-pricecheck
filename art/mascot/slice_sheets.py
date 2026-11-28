"""把 Codex 画的表情表切成一张张对齐的小图。
用法：python3 slice_sheets.py OUT_DIR SHEET:name1,name2,... [SHEET:...]
每张表 3 列 2 行，背景透明。第一张表的第一格是基准：
别的格子按透明度的面积缩放到一样大，再按「脚底」和「左右重心」对齐。"""
import sys, math, pathlib
from PIL import Image, ImageFilter

COLS, ROWS = 3, 2
import os
# 输出高度：默认 256（小尺寸用）；OUT_H=512 切一套大图给放大的大肥鱼用（renderer/public/images/mascot/2x）
OUT_H = int(os.environ.get("OUT_H", "256"))
ALPHA_MIN = 16       # 低于这个透明度算背景

def alpha_mask(im):
    return im.getchannel("A").point(lambda a: 255 if a >= ALPHA_MIN else 0)

def centroid_x(mask):
    col = mask.resize((mask.width, 1), Image.BOX)
    vals = list(col.get_flattened_data()) if hasattr(col, "get_flattened_data") else list(col.getdata())
    tot = sum(vals) or 1
    return sum(i * v for i, v in enumerate(vals)) / tot

def area(mask):
    return sum(mask.histogram()[255:]) 

def cells(sheet):
    W, H = sheet.size
    cw, ch = W / COLS, H / ROWS
    for r in range(ROWS):
        for c in range(COLS):
            box = (round(c * cw), round(r * ch), round((c + 1) * cw), round((r + 1) * ch))
            yield sheet.crop(box)

def main():
    out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
    frames = []  # (name, image cropped to bbox, mask)
    for arg in sys.argv[2:]:
        path, names = arg.split(":", 1)
        sheet = Image.open(path).convert("RGBA")
        for name, cell in zip(names.split(","), cells(sheet)):
            if not name:
                continue
            m = alpha_mask(cell)
            bb = m.getbbox()
            img, m = cell.crop(bb), m.crop(bb)
            frames.append((name, img, m))
    # 按面积缩放到和第一格一样大
    a0 = area(frames[0][2])
    scaled = []
    for name, img, m in frames:
        k = math.sqrt(a0 / max(1, area(m)))
        if abs(k - 1) > 0.002:
            size = (max(1, round(img.width * k)), max(1, round(img.height * k)))
            img, m = img.resize(size, Image.LANCZOS), m.resize(size, Image.LANCZOS)
        scaled.append((name, img, m, k))
    # 画布：左右以重心为中线，底边对齐
    halfw = max(max(cx, img.width - cx) for _, img, m, _ in scaled for cx in [centroid_x(m)])
    H = max(img.height for _, img, _, _ in scaled)
    pad = 12
    OUTLINE = 11  # 白边：在原图上外扩 5 像素，缩到 256 高约 2.5 像素（512 高约 5 像素）
    CW, CH = math.ceil(halfw * 2) + pad * 2, H + pad * 2
    report = []
    for name, img, m, k in scaled:
        canvas = Image.new("RGBA", (CW, CH), (0, 0, 0, 0))
        x = round(CW / 2 - centroid_x(m)); y = CH - pad - img.height
        canvas.alpha_composite(img, (x, y))
        # 贴纸白边：暗的游戏背景上也看得清
        edge = alpha_mask(canvas).filter(ImageFilter.MaxFilter(OUTLINE)).filter(ImageFilter.GaussianBlur(1))
        sticker = Image.new("RGBA", canvas.size, (255, 255, 255, 0))
        sticker.putalpha(edge)
        sticker.alpha_composite(canvas)
        canvas = sticker
        w = round(CW * OUT_H / CH)
        final = canvas.resize((w, OUT_H), Image.LANCZOS)
        final.save(out / f"{name}.png")
        final.save(out / f"{name}.webp", "WEBP", quality=90, alpha_quality=100, method=6)
        report.append((name, round(k, 3), (out / f"{name}.webp").stat().st_size))
    # 对齐检查：每张和第一张的轮廓重合度
    base = alpha_mask(Image.open(out / f"{scaled[0][0]}.png"))
    for name, k, size in report:
        m = alpha_mask(Image.open(out / f"{name}.png"))
        inter = area(Image.composite(m, Image.new("L", m.size, 0), base))
        union = area(Image.composite(Image.new("L", m.size, 255), m, base))
        print(f"{name:10s} scale={k:<6} webp={size/1024:.1f}KB  IoU={inter/max(1,union):.3f}")
    print("canvas", CW, CH, "->", round(CW * OUT_H / CH), OUT_H)

main()
