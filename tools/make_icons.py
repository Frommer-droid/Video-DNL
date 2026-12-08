"""Generate Video-DNL icons as PNG files using only the standard library."""

import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICON_DIR = os.path.join(ROOT, "extension", "icons")


def inside_rounded_rect(px, py, x0, y0, x1, y1, radius):
    cx = min(max(px, x0 + radius), x1 - radius)
    cy = min(max(py, y0 + radius), y1 - radius)
    return math.hypot(px - cx, py - cy) <= radius


def point_in_polygon(px, py, points):
    inside = False
    j = len(points) - 1
    for i, (xi, yi) in enumerate(points):
        xj, yj = points[j]
        if ((yi > py) != (yj > py)) and (
            px < (xj - xi) * (py - yi) / (yj - yi) + xi
        ):
            inside = not inside
        j = i
    return inside


def render(size, scale=4):
    width = size * scale
    pixels = [[(0, 0, 0, 0)] * width for _ in range(width)]

    def blend(x, y, color):
        r, g, b, a = color
        br, bg, bb, ba = pixels[y][x]
        src_a = a / 255.0
        dst_a = ba / 255.0
        out_a = src_a + dst_a * (1 - src_a)
        if out_a <= 0:
            pixels[y][x] = (0, 0, 0, 0)
            return
        out_r = (r * src_a + br * dst_a * (1 - src_a)) / out_a
        out_g = (g * src_a + bg * dst_a * (1 - src_a)) / out_a
        out_b = (b * src_a + bb * dst_a * (1 - src_a)) / out_a
        pixels[y][x] = (
            int(round(out_r)),
            int(round(out_g)),
            int(round(out_b)),
            int(round(out_a * 255)),
        )

    s = width / 128.0
    margin = 1 * s
    radius = 28 * s
    for y in range(width):
        for x in range(width):
            px = x + 0.5
            py = y + 0.5
            if inside_rounded_rect(px, py, margin, margin, width - margin, width - margin, radius):
                t = (py - margin) / (width - 2 * margin)
                r = int(round(37 + (11 - 37) * t))
                g = int(round(99 + (61 - 99) * t))
                b = int(round(235 + (145 - 235) * t))
                blend(x, y, (r, g, b, 255))

    white = (255, 255, 255, 255)

    def rounded_rect(x0, y0, x1, y1, r):
        for y in range(int(y0), int(math.ceil(y1))):
            for x in range(int(x0), int(math.ceil(x1))):
                px = x + 0.5
                py = y + 0.5
                if inside_rounded_rect(px, py, x0, y0, x1, y1, r):
                    blend(x, y, white)

    def polygon(points):
        xs = [p[0] for p in points]
        ys = [p[1] for p in points]
        for y in range(int(min(ys)), int(math.ceil(max(ys)))):
            for x in range(int(min(xs)), int(math.ceil(max(xs)))):
                if point_in_polygon(x + 0.5, y + 0.5, points):
                    blend(x, y, white)

    rounded_rect(54 * s, 20 * s, 74 * s, 56 * s, 5 * s)
    polygon([(36 * s, 50 * s), (92 * s, 50 * s), (64 * s, 82 * s)])
    rounded_rect(27 * s, 82 * s, 39 * s, 100 * s, 5 * s)
    rounded_rect(89 * s, 82 * s, 101 * s, 100 * s, 5 * s)
    rounded_rect(27 * s, 94 * s, 101 * s, 106 * s, 5 * s)

    output = []
    for oy in range(size):
        row = []
        for ox in range(size):
            r_sum = g_sum = b_sum = a_sum = 0
            for sy in range(scale):
                for sx in range(scale):
                    r, g, b, a = pixels[oy * scale + sy][ox * scale + sx]
                    r_sum += r * a
                    g_sum += g * a
                    b_sum += b * a
                    a_sum += a
            if a_sum == 0:
                row.append((0, 0, 0, 0))
            else:
                samples = scale * scale
                row.append(
                    (
                        int(round(r_sum / a_sum)),
                        int(round(g_sum / a_sum)),
                        int(round(b_sum / a_sum)),
                        int(round(a_sum / samples)),
                    )
                )
        output.append(row)
    return output


def write_png(path, size, rows):
    raw = bytearray()
    for row in rows:
        raw.append(0)
        for r, g, b, a in row:
            raw.extend((r, g, b, a))

    def chunk(tag, data):
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    payload = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )
    with open(path, "wb") as file:
        file.write(payload)


def write_ico(path, images):
    header = struct.pack("<HHH", 0, 1, len(images))
    entries = bytearray()
    payload = bytearray()
    offset = 6 + 16 * len(images)
    for size, png in images:
        dimension = 0 if size >= 256 else size
        entries.extend(
            struct.pack(
                "<BBBBHHII",
                dimension,
                dimension,
                0,
                0,
                1,
                32,
                len(png),
                offset,
            )
        )
        payload.extend(png)
        offset += len(png)
    with open(path, "wb") as file:
        file.write(header + bytes(entries) + bytes(payload))


def main():
    os.makedirs(ICON_DIR, exist_ok=True)
    images = []
    for size in (16, 32, 48, 128):
        rows = render(size)
        path = os.path.join(ICON_DIR, f"icon{size}.png")
        write_png(path, size, rows)
        with open(path, "rb") as file:
            images.append((size, file.read()))
        print(f"{path} ({os.path.getsize(path)} bytes)")

    ico_path = os.path.join(ICON_DIR, "video-dnl.ico")
    write_ico(ico_path, images)
    print(f"{ico_path} ({os.path.getsize(ico_path)} bytes)")


if __name__ == "__main__":
    main()
