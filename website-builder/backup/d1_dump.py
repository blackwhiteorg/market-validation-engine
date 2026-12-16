"""Site-scoped D1/SQLite dump and restore with checksum, tenant boundary and secret/PII stripping."""
import hashlib, hmac, json, re, sqlite3, time
FORMAT, VERSION = "mve.backup.d1", 1
IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
SID = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
SECRET = ("secret", "token", "password", "passwd", "api_key", "apikey", "private_key", "credential", "authorization", "cookie")
PII = ("email", "phone", "mobile", "ip_address", "user_agent", "address", "full_name", "national_id")

class D1DumpError(Exception):
    def __init__(self, code):
        super().__init__(code); self.code = code

def _fail(code):
    raise D1DumpError(code)

def canon(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")

def sha(data):
    return hashlib.sha256(data).hexdigest()

def _q(name):
    if not isinstance(name, str) or not IDENT.match(name): _fail("D1-IDENT")
    return '"' + name + '"'

def _hidden(col):
    low = col.lower()
    return any(x in low for x in SECRET + PII)

def _ev(v):
    if isinstance(v, (bytes, bytearray, memoryview)): return {"$hex": bytes(v).hex()}
    if v is None or isinstance(v, (str, int, float, bool)): return v
    return str(v)

def _dv(v):
    if isinstance(v, dict) and set(v.keys()) == {"$hex"} and isinstance(v["$hex"], str):
        return bytes.fromhex(v["$hex"])
    return v

def _cols(conn, table):
    return [r[1] for r in conn.execute("PRAGMA table_info(%s)" % _q(table)).fetchall()]

def _rows(conn, sql, args):
    cur = conn.execute(sql, args)
    names = [d[0] for d in cur.description]
    return [dict(zip(names, tuple(r))) for r in cur.fetchall()]

def _site_tables(conn):
    rows = conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").fetchall()
    return [r[0] for r in rows]

def dump_site(conn, site_id, now=None):
    if not isinstance(site_id, str) or not SID.match(site_id): _fail("D1-SCOPE")
    tables = _site_tables(conn)
    data, counts, found_site = {}, {}, False
    for table in tables:
        cols = _cols(conn, table)
        if table == "sites" and "id" in cols:
            rows = _rows(conn, "SELECT * FROM %s WHERE id=?" % _q(table), (site_id,))
            if rows: found_site = True
        elif "site_id" in cols:
            rows = _rows(conn, "SELECT * FROM %s WHERE site_id=?" % _q(table), (site_id,))
        else:
            continue
        keep = sorted(c for c in cols if not _hidden(c))
        if not keep: continue
        out = [{c: _ev(r.get(c)) for c in keep} for r in rows]
        out.sort(key=canon)
        data[table] = {"columns": keep, "rows": out}
        counts[table] = len(out)
    if "sites" in tables and not found_site: _fail("D1-SCOPE")
    payload = {"format": FORMAT, "schema_version": VERSION, "site_id": site_id,
               "created_at": int(time.time() if now is None else now),
               "tables": data, "row_counts": counts}
    return {**payload, "checksum_sha256": sha(canon(payload))}

def verify_dump(dump):
    if not isinstance(dump, dict) or dump.get("format") != FORMAT: _fail("D1-MANIFEST")
    if dump.get("schema_version") != VERSION: _fail("D1-VERSION")
    sid = dump.get("site_id")
    if not isinstance(sid, str) or not SID.match(sid): _fail("D1-SCOPE")
    given = dump.get("checksum_sha256")
    if not isinstance(given, str) or not hmac.compare_digest(given, sha(canon({k: v for k, v in dump.items() if k != "checksum_sha256"}))):
        _fail("D1-CHECKSUM")
    tables = dump.get("tables")
    if not isinstance(tables, dict) or not isinstance(dump.get("row_counts"), dict): _fail("D1-MANIFEST")
    counts = {}
    for table, obj in tables.items():
        _q(table)
        if not isinstance(obj, dict): _fail("D1-MANIFEST")
        cols, rows = obj.get("columns"), obj.get("rows")
        if not isinstance(cols, list) or not cols or not isinstance(rows, list): _fail("D1-MANIFEST")
        if len(set(cols)) != len(cols) or any(not isinstance(c, str) or not IDENT.match(c) for c in cols): _fail("D1-MANIFEST")
        if any(_hidden(c) for c in cols): _fail("D1-SECRET")
        for row in rows:
            if not isinstance(row, dict) or set(row.keys()) != set(cols): _fail("D1-MANIFEST")
            if table == "sites":
                if "id" not in row or row.get("id") != sid: _fail("D1-SCOPE")
            elif row.get("site_id") != sid: _fail("D1-SCOPE")
        counts[table] = len(rows)
    if dump.get("row_counts") != counts: _fail("D1-MANIFEST")
    return dump

def encode_dump(dump):
    verify_dump(dump)
    return json.dumps(dump, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")

def decode_dump(data):
    try:
        text = data.decode("utf-8") if isinstance(data, (bytes, bytearray)) else data
        dump = json.loads(text)
    except Exception:
        _fail("D1-MANIFEST")
    return verify_dump(dump)

def restore_dump(conn, dump, replace=False):
    verify_dump(dump)
    sid = dump["site_id"]
    report = {"site_id": sid, "tables": {}, "rows": 0, "checksum_sha256": dump["checksum_sha256"]}
    try:
        for table in sorted(dump["tables"]):
            obj = dump["tables"][table]
            existing = _cols(conn, table)
            if not existing or any(c not in existing for c in obj["columns"]): _fail("D1-SCHEMA")
            if table == "sites":
                if "id" not in obj["columns"]: _fail("D1-SCHEMA")
            elif "site_id" not in obj["columns"]: _fail("D1-SCOPE")
            if replace:
                sql = "DELETE FROM %s WHERE %s=?" % (_q(table), _q("id" if table == "sites" else "site_id"))
                conn.execute(sql, (sid,))
            sql = "INSERT INTO %s (%s) VALUES (%s)" % (_q(table), ",".join(_q(c) for c in obj["columns"]), ",".join("?" * len(obj["columns"])))
            for row in obj["rows"]:
                if (row.get("id") if table == "sites" else row.get("site_id")) != sid: _fail("D1-SCOPE")
                conn.execute(sql, [_dv(row[c]) for c in obj["columns"]])
                report["rows"] += 1
            report["tables"][table] = len(obj["rows"])
        conn.commit()
    except D1DumpError:
        conn.rollback(); raise
    except sqlite3.IntegrityError:
        conn.rollback(); _fail("D1-CONFLICT")
    except sqlite3.Error:
        conn.rollback(); _fail("D1-SCHEMA")
    return report
