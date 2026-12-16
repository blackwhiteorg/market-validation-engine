"""Pixel re-encode sanitizer for site images.

PNG is decoded and re-encoded in pure Python (zlib only). JPEG/WebP/AVIF use
the optional Pillow dependency. When the codec is unavailable, uploads fail
closed with ``image_reencode_unavailable``; no structural pass-through is done.
"""
import io, struct, zlib

MAX_BYTES = 5 * 1024 * 1024
MAX_DIM = 6000
MAX_PIXELS = 36_000_000
SIGNATURE = b"\x89PNG\r\n\x1a\n"
MIMES = ("image/png", "image/jpeg", "image/webp", "image/avif")
# color type -> allowed bit depths
PNG_DEPTHS = {0: (1, 2, 4, 8, 16), 2: (8, 16), 4: (8, 16), 6: (8, 16)}


class ReencodeError(Exception):
    def __init__(self, code="unsafe_image", status=415):
        super().__init__(code); self.code = code; self.status = status


def _bad(code="unsafe_image", status=415):
    raise ReencodeError(code, status)


def _chunk(kind, payload):
    return len(payload).to_bytes(4, "big") + kind + payload + (zlib.crc32(kind + payload) & 0xffffffff).to_bytes(4, "big")


def _paeth(a, b, c):
    p = a + b - c
    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
    if pa <= pb and pa <= pc: return a
    return b if pb <= pc else c


def _unfilter(raw, width, height, channels, depth):
    rowbytes = (width * channels * depth + 7) // 8
    bpp = max(1, (channels * depth + 7) // 8)
    if len(raw) != height * (rowbytes + 1): _bad()
    rows, prev, pos = [], bytearray(rowbytes), 0
    for _ in range(height):
        ft = raw[pos]; pos += 1
        line = bytearray(raw[pos:pos + rowbytes]); pos += rowbytes
        if ft == 1:
            for i in range(bpp, rowbytes): line[i] = (line[i] + line[i - bpp]) & 255
        elif ft == 2:
            for i in range(rowbytes): line[i] = (line[i] + prev[i]) & 255
        elif ft == 3:
            for i in range(rowbytes):
                left = line[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + ((left + prev[i]) >> 1)) & 255
        elif ft == 4:
            for i in range(rowbytes):
                left = line[i - bpp] if i >= bpp else 0
                up = prev[i]
                ul = prev[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + _paeth(left, up, ul)) & 255
        elif ft != 0:
            _bad()
        rows.append(bytes(line)); prev = line
    return rows


def _png(data):
    if not isinstance(data, (bytes, bytearray)) or len(data) > MAX_BYTES: _bad("file_too_large", 413)
    data = bytes(data)
    if not data.startswith(SIGNATURE): _bad()
    pos, ihdr, idat, seen_iend = len(SIGNATURE), None, [], False
    while pos + 12 <= len(data):
        size = int.from_bytes(data[pos:pos + 4], "big")
        kind = data[pos + 4:pos + 8]
        end = pos + 12 + size
        if size > MAX_BYTES or end > len(data): _bad()
        payload = data[pos + 8:pos + 8 + size]
        crc = int.from_bytes(data[pos + 8 + size:end], "big")
        if (zlib.crc32(kind + payload) & 0xffffffff) != crc: _bad()
        if kind == b"IHDR":
            if ihdr is not None or size != 13: _bad()
            ihdr = payload
        elif kind == b"IDAT":
            if ihdr is None: _bad()
            idat.append(payload)
        elif kind == b"IEND":
            if size != 0 or not idat: _bad()
            seen_iend = True
            break
        elif kind in (b"tEXt", b"zTXt", b"iTXt", b"eXIf", b"iCCP", b"tIME"):
            pass  # metadata dropped
        elif kind[:1].isupper():
            _bad()  # unknown critical chunk
        pos = end
    if not seen_iend or ihdr is None: _bad()
    width, height, depth, ctype, comp, filt, interlace = struct.unpack(">IIBBBBB", ihdr)
    if not (1 <= width <= MAX_DIM and 1 <= height <= MAX_DIM) or width * height > MAX_PIXELS: _bad("invalid_dimensions", 413)
    if ctype not in PNG_DEPTHS or depth not in PNG_DEPTHS[ctype] or comp or filt or interlace: _bad()
    channels = {0: 1, 2: 3, 4: 2, 6: 4}[ctype]
    rowbytes = (width * channels * depth + 7) // 8
    expected = height * (rowbytes + 1)
    if expected > MAX_BYTES * 8: _bad("file_too_large", 413)
    try:
        dobj = zlib.decompressobj()
        raw = dobj.decompress(b"".join(idat), expected + 1)
        if dobj.unconsumed_tail or dobj.unused_data or not dobj.eof or len(raw) != expected: _bad()
    except zlib.error:
        _bad()
    rows = _unfilter(raw, width, height, channels, depth)
    fresh = b"".join(b"\x00" + row for row in rows)
    # Unfiltered pixels are re-emitted with fresh filter-0 rows: no source
    # chunks, color profiles, comments or trailing bytes survive.
    header = struct.pack(">IIBBBBB", width, height, depth, ctype, 0, 0, 0)
    return SIGNATURE + _chunk(b"IHDR", header) + _chunk(b"IDAT", zlib.compress(fresh, 9)) + _chunk(b"IEND", b"")


def _pillow_reencode(data, mime):
    try:
        from PIL import Image
    except Exception:
        _bad("image_reencode_unavailable")
    fmt = {"image/jpeg": "JPEG", "image/webp": "WEBP", "image/avif": "AVIF"}[mime]
    try:
        Image.init()
        if fmt not in Image.OPEN: _bad("image_reencode_unavailable")
        old = Image.MAX_IMAGE_PIXELS
        Image.MAX_IMAGE_PIXELS = min(MAX_PIXELS, old if old is not None else MAX_PIXELS)
        try:
            with Image.open(io.BytesIO(data)) as im:
                if im.format != fmt: _bad()
                w, h = im.size
                if not (1 <= w <= MAX_DIM and 1 <= h <= MAX_DIM) or w * h > MAX_PIXELS: _bad("invalid_dimensions", 413)
                im.load()
                mode = im.mode
                if fmt == "JPEG" and mode not in ("L", "RGB", "CMYK"):
                    im = im.convert("RGB")
                else:
                    im = im.copy()
                out = io.BytesIO()
                kw = {"quality": 90, "optimize": True} if fmt == "JPEG" else {}
                im.save(out, format=fmt, **kw)
                out = out.getvalue()
            with Image.open(io.BytesIO(out)) as check:
                if check.format != fmt or check.size != (w, h): _bad()
                check.load()
            # Re-open from clean bytes with no metadata arguments: EXIF/ICC/XMP
            # from the source are never copied.
            if len(out) > MAX_BYTES: _bad("file_too_large", 413)
            return out
        finally:
            Image.MAX_IMAGE_PIXELS = old
    except ReencodeError:
        raise
    except Exception:
        _bad()


def mime_supported(mime):
    if mime == "image/png": return True
    if mime not in MIMES: return False
    try:
        from PIL import Image
        Image.init()
        return {"image/jpeg": "JPEG", "image/webp": "WEBP", "image/avif": "AVIF"}[mime] in Image.OPEN
    except Exception:
        return False


def reencode_image(data, mime):
    """Return fresh pixel-encoded bytes for ``mime`` or raise ReencodeError."""
    if not isinstance(data, (bytes, bytearray)) or len(data) > MAX_BYTES: _bad("file_too_large", 413)
    data = bytes(data)
    if mime not in MIMES: _bad("image_reencode_unavailable")
    if mime == "image/png": return _png(data)
    return _pillow_reencode(data, mime)
