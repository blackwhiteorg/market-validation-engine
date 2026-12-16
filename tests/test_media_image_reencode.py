import importlib.util, pathlib, struct, unittest, zlib
ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("ir", ROOT / "website-builder/media/image_reencode.py")
ir = importlib.util.module_from_spec(spec); spec.loader.exec_module(ir)

def ch(k, p): return len(p).to_bytes(4, "big") + k + p + (zlib.crc32(k + p) & 0xffffffff).to_bytes(4, "big")

def png_rgba(pixels, w=2, h=2, extra=b"", tail=b"", filters=None, depth=8, ctype=6):
    # pixels: list of rows of RGB tuples or raw bytes rows
    raw = bytearray()
    prev = bytes(w * 4)
    for y in range(h):
        row = bytes(pixels[y]) if isinstance(pixels[y], (bytes, bytearray)) else b"".join(bytes(px) for px in pixels[y])
        ft = (filters or [0] * h)[y]
        if ft == 0: enc = row
        elif ft == 1:
            enc = bytearray(row)
            for i in range(4, len(row)): enc[i] = (row[i] - row[i - 4]) & 255
            enc = bytes(enc)
        elif ft == 2:
            enc = bytes((row[i] - prev[i]) & 255 for i in range(len(row)))
        else: raise ValueError
        raw.append(ft); raw += enc; prev = row
    ihdr = struct.pack(">IIBBBBB", w, h, depth, ctype, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", ihdr) + extra + ch(b"IDAT", zlib.compress(bytes(raw))) + ch(b"IEND", b"") + tail

def parse_clean(data):
    chunks = []
    assert data.startswith(b"\x89PNG\r\n\x1a\n")
    pos = 8
    while pos < len(data):
        n = int.from_bytes(data[pos:pos + 4], "big"); k = data[pos + 4:pos + 8]; p = data[pos + 8:pos + 8 + n]
        crc = int.from_bytes(data[pos + 8 + n:pos + 12 + n], "big")
        assert crc == (zlib.crc32(k + p) & 0xffffffff)
        chunks.append((k, p)); pos += 12 + n
    assert pos == len(data)
    return chunks

class T(unittest.TestCase):
    def test_png_pixels_preserved_metadata_and_polyglot_removed(self):
        rows = [[(255,0,0,255),(0,255,0,128)],[(0,0,255,255),(255,255,255,10)]]
        src = png_rgba(rows, extra=ch(b"tEXt", b"Exif\x00secret")+ch(b"eXIf", b"private-gps")+ch(b"iCCP", b"profile"), tail=b"<?php system($_GET[0]); ?>", filters=[1,2])
        out = ir.reencode_image(src, "image/png")
        chunks = parse_clean(out)
        self.assertEqual([k for k, _ in chunks], [b"IHDR", b"IDAT", b"IEND"])
        for leak in (b"secret", b"private-gps", b"profile", b"<?php", b"Exif"):
            self.assertNotIn(leak, out)
        # independent decode and pixel equality
        pos, idat = 8, b""
        while pos < len(out):
            n = int.from_bytes(out[pos:pos+4], "big"); k = out[pos+4:pos+8]; p = out[pos+8:pos+8+n]
            if k == b"IDAT": idat += p
            pos += 12 + n
        raw = zlib.decompress(idat)
        dec = [row for row in (raw[i*9:(i+1)*9] for i in range(2))]
        self.assertTrue(all(r[0] == 0 for r in dec))
        want = [bytes(b for px in row for b in px) for row in rows]
        self.assertEqual([r[1:] for r in dec], want)
        self.assertFalse(out.endswith(b"<?php system($_GET[0]); ?>"))
    def test_png_invalid_inputs_fail_closed(self):
        good = png_rgba([[(1,2,3,255)]*1], w=1, h=1)
        bads = [
            good[:-1], b"not png", good.replace(b"IEND", b"XXXX"),
            good[:30] + bytes([good[30] ^ 1]) + good[31:],
            png_rgba([[(1,2,3,255)]], w=1, h=1, filters=[1], ctype=2),
        ]
        for b in bads:
            with self.assertRaises(ir.ReencodeError): ir.reencode_image(b, "image/png")
        # unknown critical chunk (uppercase first letter) rejected
        with self.assertRaises(ir.ReencodeError): ir.reencode_image(png_rgba([[(1,2,3,255)]], w=1, h=1, extra=ch(b"ABCD", b"x")), "image/png")
        # oversized dimensions from header fail before allocation
        huge = b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", 10000, 10000, 8, 6, 0, 0, 0)) + ch(b"IDAT", zlib.compress(b"\0")) + ch(b"IEND", b"")
        with self.assertRaises(ir.ReencodeError) as e: ir.reencode_image(huge, "image/png")
        self.assertEqual((e.exception.status, e.exception.code), (413, "invalid_dimensions"))
    def test_png_palette_and_trailing_idat_rejected(self):
        pal = b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 3, 0, 0, 0)) + ch(b"PLTE", b"\0\0\0") + ch(b"IDAT", zlib.compress(b"\0\0")) + ch(b"IEND", b"")
        with self.assertRaises(ir.ReencodeError): ir.reencode_image(pal, "image/png")
        src = png_rgba([[(1,2,3,255)]], w=1, h=1)
        # trailing compressed bytes after a complete zlib stream are rejected
        ch_pos = src.index(b"IDAT") - 4; n = int.from_bytes(src[ch_pos:ch_pos+4], "big")
        payload = src[ch_pos+8:ch_pos+8+n] + b"junk"
        tampered = src[:ch_pos] + ch(b"IDAT", payload) + src[ch_pos+12+n:]
        with self.assertRaises(ir.ReencodeError): ir.reencode_image(tampered, "image/png")
    def test_optional_codecs_fail_closed_or_supported(self):
        for mime in ("image/jpeg", "image/webp", "image/avif"):
            if ir.mime_supported(mime): continue
            with self.assertRaises(ir.ReencodeError) as e: ir.reencode_image(b"anything", mime)
            self.assertEqual((e.exception.status, e.exception.code), (415, "image_reencode_unavailable"))
        with self.assertRaises(ir.ReencodeError) as e: ir.reencode_image(b"<svg/>", "image/svg+xml")
        self.assertEqual(e.exception.code, "image_reencode_unavailable")
    def test_png_limits_and_oversize(self):
        with self.assertRaises(ir.ReencodeError) as e: ir.reencode_image(b"x" * (ir.MAX_BYTES + 1), "image/png")
        self.assertEqual((e.exception.status, e.exception.code), (413, "file_too_large"))
        self.assertEqual(ir.mime_supported("image/png"), True)

if __name__ == "__main__": unittest.main()
