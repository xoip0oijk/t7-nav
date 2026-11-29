#!/usr/bin/env python3
"""
Baut die Erweiterung t7x (Hardenduro-Modus, Tools) in eine fertige T7-Nav-APK ein und signiert sie neu (APK-Signatur v2).
Ohne Android-SDK: nur Python 3 und das Paket "cryptography".

  python3 tools/apk-patch.py T7Nav.apk T7Nav-hardenduro.apk [schluessel.pem]

Der Signaturschlüssel wird beim ersten Lauf erzeugt und in schluessel.pem abgelegt (Standard: t7x-key.pem neben der
Ausgabe). Weil er ein anderer ist als der Debug-Schlüssel des Mac, muss eine dort gebaute T7 Nav vor der Installation
einmal deinstalliert werden. Spätere Fassungen mit demselben schluessel.pem lassen sich darüber installieren.
"""
import sys, os, struct, zlib, zipfile, hashlib, datetime
from cryptography import x509
from cryptography.x509.oid import NameOID
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa, padding

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)

def patch_html(h):
    if "t7x.js" in h: return h
    assert "<title>" in h and '<script src="app.js"></script>' in h, "app.html hat nicht den erwarteten Aufbau"
    h = h.replace("<title>", '<link rel="stylesheet" href="t7x.css">\n<title>', 1)
    pre = '<script>try{if(JSON.parse(localStorage.getItem("t7x_cfg")||"{}").design==="rally")document.getElementById("app").classList.add("x-rally")}catch(e){}</script>\n'
    return h.replace('<script src="app.js"></script>', pre + '<script src="app.js"></script>\n<script src="t7x.js"></script>', 1)

def raw_entry(f, zi):
    """Rohdaten (so wie gespeichert) eines Eintrags aus der Original-APK."""
    f.seek(zi.header_offset); hd = f.read(30); assert hd[:4] == b"PK\x03\x04"
    n, m = struct.unpack("<HH", hd[26:30]); f.seek(zi.header_offset + 30 + n + m); return f.read(zi.compress_size)

def build_zip(src, repl, add):
    """Neue ZIP: Einträge in Originalreihenfolge, unveränderte roh übernommen, ungepackte auf 4 Byte ausgerichtet."""
    out = bytearray(); cd = bytearray(); count = 0
    def put(name, method, crc, csize, usize, data, flag=0x0800, dt=(0x0021, 0x0021), ext_attr=0):
        nonlocal count
        nb = name.encode("utf-8"); extra = b""
        if method == 0:
            pad = (-(len(out) + 30 + len(nb))) % 4; extra = b"\0" * pad
        off = len(out)
        out.extend(struct.pack("<4sHHHHHIIIHH", b"PK\x03\x04", 20, flag, method, dt[0], dt[1], crc, csize, usize, len(nb), len(extra)) + nb + extra + data)
        cd.extend(struct.pack("<4sHHHHHHIIIHHHHHII", b"PK\x01\x02", 20, 20, flag, method, dt[0], dt[1], crc, csize, usize, len(nb), 0, 0, 0, 0, ext_attr, off) + nb)
        count += 1
    def put_new(name, data):
        c = zlib.compressobj(9, zlib.DEFLATED, -15); comp = c.compress(data) + c.flush()
        put(name, 8, zlib.crc32(data) & 0xffffffff, len(comp), len(data), comp)
    with open(src, "rb") as f, zipfile.ZipFile(src) as z:
        for zi in z.infolist():
            if zi.filename in repl: put_new(zi.filename, repl[zi.filename]); continue
            if zi.filename in add: continue
            assert not (zi.flag_bits & 0x08) or True
            put(zi.filename, zi.compress_type, zi.CRC, zi.compress_size, zi.file_size, raw_entry(f, zi), flag=zi.flag_bits & ~0x08, ext_attr=zi.external_attr)
    for name, data in add.items(): put_new(name, data)
    return bytes(out), bytes(cd), count

def lp(b): return struct.pack("<I", len(b)) + b

def load_key(path):
    if os.path.exists(path):
        pem = open(path, "rb").read()
        key = serialization.load_pem_private_key(pem, None); cert = x509.load_pem_x509_certificate(pem)
        return key, cert
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "T7 Nav (t7x)"), x509.NameAttribute(NameOID.ORGANIZATION_NAME, "T7 Nav")])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - datetime.timedelta(days=1)).not_valid_after(now + datetime.timedelta(days=365 * 30)).sign(key, hashes.SHA256()))
    with open(path, "wb") as f:
        f.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())); f.write(cert.public_bytes(serialization.Encoding.PEM))
    os.chmod(path, 0o600)
    return key, cert

def sign_v2(entries, cd, count, key, cert):
    eocd = lambda cd_off: struct.pack("<4sHHHHIIH", b"PK\x05\x06", 0, 0, count, count, len(cd), cd_off, 0)
    # Prüfsumme über: Einträge, Inhaltsverzeichnis, Endsatz (mit Verweis auf den Signaturblock = Ende der Einträge)
    chunks = []
    for sec in (entries, cd, eocd(len(entries))):
        for i in range(0, len(sec), 1 << 20):
            c = sec[i:i + (1 << 20)]; chunks.append(hashlib.sha256(b"\xa5" + struct.pack("<I", len(c)) + c).digest())
    digest = hashlib.sha256(b"\x5a" + struct.pack("<I", len(chunks)) + b"".join(chunks)).digest()
    ALG = 0x0103   # RSASSA-PKCS1-v1_5 mit SHA-256
    signed = lp(lp(struct.pack("<I", ALG) + lp(digest))) + lp(lp(cert.public_bytes(serialization.Encoding.DER))) + lp(b"")
    sig = key.sign(signed, padding.PKCS1v15(), hashes.SHA256())
    pub = key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    signer = lp(signed) + lp(lp(struct.pack("<I", ALG) + lp(sig))) + lp(pub)
    value = lp(lp(signer))
    pair = struct.pack("<QI", len(value) + 4, 0x7109871a) + value
    size = len(pair) + 8 + 16
    block = struct.pack("<Q", size) + pair + struct.pack("<Q", size) + b"APK Sig Block 42"
    return entries + block + cd + eocd(len(entries) + len(block))

def main():
    if len(sys.argv) < 3: sys.exit(__doc__)
    src, dst = sys.argv[1], sys.argv[2]; keyfile = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.abspath(dst)), "t7x-key.pem")
    with zipfile.ZipFile(src) as z: html = z.read("assets/app.html").decode("utf-8")
    repl = {"assets/app.html": patch_html(html).encode("utf-8")}
    add = {"assets/t7x.js": open(os.path.join(ROOT, "t7x.js"), "rb").read(), "assets/t7x.css": open(os.path.join(ROOT, "t7x.css"), "rb").read()}
    entries, cd, count = build_zip(src, repl, add)
    key, cert = load_key(keyfile)
    open(dst, "wb").write(sign_v2(entries, cd, count, key, cert))
    print(f"fertig: {dst} · {os.path.getsize(dst) // 1024} KB · {count} Einträge · Schlüssel: {keyfile}")

if __name__ == "__main__": main()
