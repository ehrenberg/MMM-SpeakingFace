#!/usr/bin/env python3
"""Baut den Spiegelgeist-Kopf (head.glb) aus den CC0-Daten von MakeHuman.

Nur Daten werden gelesen (Basismesh, Targets, Proxy-Meshes, Texturen),
kein fremder Code ausgeführt. Ergebnis: ein Kopf mit Hals, Haaren,
Brauen, Wimpern, Augen, Zähnen, Zunge und Morph-Targets für Mimik und Lippen.

Aufruf: build_head.py <mpfb-data-dir> <asset-dir> <out-dir>
"""
import gzip
import json
import os
import sys

import numpy as np

DATA, ASSETS, OUT = sys.argv[1:4]
TGT = os.path.join(DATA, "targets")
os.makedirs(OUT, exist_ok=True)


# ---------- Basismesh ----------
def load_obj(path):
    vs, vts, faces, groups = [], [], [], []
    g = None
    for line in open(path, encoding="utf-8", errors="ignore"):
        if line.startswith("v "):
            vs.append([float(x) for x in line.split()[1:4]])
        elif line.startswith("vt "):
            vts.append([float(x) for x in line.split()[1:3]])
        elif line.startswith("g "):
            g = line.split(None, 1)[1].strip()
        elif line.startswith("f "):
            idx = []
            for p in line.split()[1:]:
                a = p.split("/")
                idx.append((int(a[0]) - 1, int(a[1]) - 1 if len(a) > 1 and a[1] else -1))
            faces.append(idx)
            groups.append(g)
    return np.array(vs, np.float64), np.array(vts, np.float64) if vts else None, faces, groups


base_v, base_vt, base_f, base_g = load_obj(os.path.join(DATA, "3dobjs", "base.obj"))
NV = len(base_v)
print("basemesh", NV, "verts", len(base_f), "faces")


def target(rel):
    d = np.zeros((NV, 3))
    with gzip.open(os.path.join(TGT, rel + ".target.gz"), "rt") as fh:
        for line in fh:
            if line.startswith("#") or not line.strip():
                continue
            p = line.split()
            d[int(p[0])] = [float(p[1]), float(p[2]), float(p[3])]
    return d


# ---------- Figur: Mann um die 40, markantes Gesicht ----------
age_young, age_old = 0.76, 0.24
race = {"caucasian": 0.85, "asian": 0.15}
mods = []
for r, rw in race.items():
    mods += [(f"macrodetails/{r}-male-young", rw * age_young), (f"macrodetails/{r}-male-old", rw * age_old)]
for a, aw in (("young", age_young), ("old", age_old)):
    for m, mw in (("averagemuscle", 0.8), ("maxmuscle", 0.2)):
        for w, ww in (("averageweight", 0.85), ("minweight", 0.15)):
            mods.append((f"macrodetails/universal-male-{a}-{m}-{w}", aw * mw * ww))

# Kantige, markante Gesichtszüge (frei modelliert, keine Fotovorlage):
# langes, kantiges Gesicht, hohe Wangenknochen, kräftiger Kiefer, gerade Nase,
# tiefliegende dunkle Augen, gerade tiefe Brauen, volle Unterlippe.
face = {
    "head/head-oval": 0.35, "head/head-rectangular": 0.35, "head/head-scale-vert-incr": 0.15,
    "head/head-scale-horiz-decr": 0.1,
    "chin/chin-bones-incr": 0.45, "chin/chin-prominent-incr": 0.3, "chin/chin-height-incr": 0.15,
    "chin/chin-width-decr": 0.1,
    "cheek/l-cheek-bones-incr": 0.6, "cheek/r-cheek-bones-incr": 0.6,
    "cheek/l-cheek-volume-decr": 0.45, "cheek/r-cheek-volume-decr": 0.45,
    "cheek/l-cheek-inner-decr": 0.3, "cheek/r-cheek-inner-decr": 0.3,
    "eyes/l-eye-height2-decr": 0.2, "eyes/r-eye-height2-decr": 0.2,
    "eyes/l-eye-bag-decr": 0.4, "eyes/r-eye-bag-decr": 0.4,
    "eyes/l-eye-push1-in": 0.25, "eyes/r-eye-push1-in": 0.25,
    "eyes/l-eye-eyefold-down": 0.25, "eyes/r-eye-eyefold-down": 0.25,
    "eyes/l-eye-corner2-up": 0.1, "eyes/r-eye-corner2-up": 0.1,
    "nose/nose-scale-vert-incr": 0.2, "nose/nose-point-width-decr": 0.25, "nose/nose-hump-decr": 0.25,
    "nose/nose-width1-decr": 0.15, "nose/nose-flaring-decr": 0.2,
    "mouth/mouth-scale-horiz-incr": 0.1, "mouth/mouth-lowerlip-volume-incr": 0.25,
    "mouth/mouth-upperlip-volume-incr": 0.1, "mouth/mouth-angles-down": 0.1,
    "eyebrows/eyebrows-trans-down": 0.2, "eyebrows/eyebrows-angle-up": 0.1,
    "forehead/forehead-scale-vert-decr": 0.15, "forehead/forehead-temple-decr": 0.2,
    "neck/neck-scale-horiz-incr": 0.2, "neck/neck-scale-depth-incr": 0.15,
}
mods += list(face.items())

V = base_v.copy()
for rel, w in mods:
    if w:
        V += target(rel) * w

# ---------- Mimik-Targets (MakeHuman Expression Units, CC0) ----------
UNITS = [
    "mouth-open", "mouth-pursing", "mouth-protusion", "mouth-retraction", "mouth-compression",
    "mouth-corner-puller", "mouth-depression", "mouth-elevation", "mouth-upward-retraction",
    "mouth-depression-retraction", "mouth-eversion", "mouth-parling",
    "eye-left-closure", "eye-right-closure", "eye-left-slit", "eye-right-slit",
    "eye-left-opened-up", "eye-right-opened-up",
    "eyebrows-left-up", "eyebrows-right-up", "eyebrows-left-down", "eyebrows-right-down",
    "eyebrows-left-inner-up", "eyebrows-right-inner-up",
    "nose-left-elevation", "nose-right-elevation",
]
units = {u: target(f"expression/units/caucasian/{u}") for u in UNITS}


# ---------- Proxy-Fitting (.mhclo) ----------
def fit_proxy(mhclo):
    refs, scales, obj = [], {}, None
    reading = False
    for line in open(mhclo, encoding="utf-8", errors="ignore"):
        s = line.split("#")[0].strip()
        if not s:
            continue
        p = s.split()
        if p[0] in ("x_scale", "y_scale", "z_scale"):
            scales[p[0][0]] = (int(p[1]), int(p[2]), float(p[3]))
        elif p[0] == "obj_file":
            obj = p[1]
        elif p[0] == "verts":
            reading = True
        elif p[0] in ("delete_verts",):
            reading = False
        elif reading and p[0][0].isdigit() and len(p) in (1, 9):
            if len(p) == 1:
                refs.append(((int(p[0]), int(p[0]), int(p[0])), (1.0, 0.0, 0.0), (0.0, 0.0, 0.0)))
            else:
                refs.append(((int(p[0]), int(p[1]), int(p[2])), tuple(map(float, p[3:6])), tuple(map(float, p[6:9]))))
    idx = np.array([r[0] for r in refs])
    w = np.array([r[1] for r in refs])
    off = np.array([r[2] for r in refs])

    def apply(coords):
        sc = np.ones(3)
        for k, ax in (("x", 0), ("y", 1), ("z", 2)):
            if k in scales:
                a, b, den = scales[k]
                sc[ax] = abs(coords[a][ax] - coords[b][ax]) / den
        return (coords[idx] * w[..., None]).sum(1) + off * sc

    pv, pvt, pf, pg = load_obj(os.path.join(os.path.dirname(mhclo), obj))
    return apply, pf


# ---------- Geometrie aufbereiten ----------
def build_mesh(positions, vts, faces, morphs, keep_face=None):
    """Teilt Ecken mit unterschiedlichen UVs, trianguliert, liefert Arrays."""
    key2i, out_uv, out_src, tris = {}, [], [], []
    for fi, f in enumerate(faces):
        if keep_face is not None and not keep_face(fi, f):
            continue
        ids = []
        for vi, ti in f:
            k = (vi, ti)
            if k not in key2i:
                key2i[k] = len(out_src)
                out_src.append(vi)
                out_uv.append(vts[ti] if ti >= 0 else (0, 0))
            ids.append(key2i[k])
        for j in range(1, len(ids) - 1):
            tris.append((ids[0], ids[j], ids[j + 1]))
    src = np.array(out_src)
    m = {"pos": positions[src], "uv": np.array(out_uv), "idx": np.array(tris, np.uint32), "src": src}
    m["morph"] = {k: d[src] for k, d in morphs.items()}
    return m


def normals(pos, idx):
    n = np.zeros_like(pos)
    a, b, c = pos[idx[:, 0]], pos[idx[:, 1]], pos[idx[:, 2]]
    fn = np.cross(b - a, c - a)
    for k in range(3):
        np.add.at(n, idx[:, k], fn)
    l = np.linalg.norm(n, axis=1, keepdims=True)
    l[l == 0] = 1
    return n / l


# Höhen für den Schnitt: Kopf + Hals + Schulteransatz
head_top = V[:, 1][[i for i, g in enumerate(base_g) if g == "body" for i in []] or slice(None)].max()
body_verts = sorted({vi for f, g in zip(base_f, base_g) if g == "body" for vi, _ in f})
by = V[body_verts, 1]
top = by.max()
CUT = top - 3.1  # Mitte Hals (Einheit: dm)
print("top", round(top, 2), "cut", round(CUT, 2))

meshes = {}
skin = build_mesh(V, base_vt, base_f, units,
                  keep_face=lambda fi, f: base_g[fi] == "body" and min(V[vi, 1] for vi, _ in f) > CUT)
meshes["Head"] = skin

proxies = {
    "Hair": os.path.join(ASSETS, "hair/long01/long01.mhclo"),
    "Brows": os.path.join(ASSETS, "eyebrows/eyebrow012/eyebrow012.mhclo"),
    "Lashes": os.path.join(ASSETS, "eyelashes/eyelashes01/eyelashes01.mhclo"),
    "Eyes": os.path.join(ASSETS, "eyes/high-poly/high-poly.mhclo"),
    "Teeth": os.path.join(ASSETS, "teeth/teeth_base/teeth_base.mhclo"),
    "Tongue": os.path.join(ASSETS, "tongue/tongue01/tongue01.mhclo"),
}
for name, mh in proxies.items():
    apply, pf = fit_proxy(mh)
    P = apply(V)
    morph = {}
    if name in ("Brows", "Lashes", "Teeth", "Tongue"):
        for u, d in units.items():
            dd = apply(V + d) - P
            if np.abs(dd).max() > 1e-5:
                morph[u] = dd
    _, pvt, _, _ = load_obj(os.path.join(os.path.dirname(mh), [l.split()[1] for l in open(mh) if l.startswith("obj_file")][0]))
    m = build_mesh(P, pvt, pf, morph)
    meshes[name] = m
    print(name, len(m["pos"]), "verts", len(m["idx"]), "tris", len(morph), "morphs")

# Augen in links/rechts teilen (Drehung um eigenen Mittelpunkt für den Blick)
eyes = meshes.pop("Eyes")
side = eyes["pos"][:, 0] > 0
for nm, sel in (("EyeL", side), ("EyeR", ~side)):
    keep = np.where(sel)[0]
    remap = -np.ones(len(sel), int)
    remap[keep] = np.arange(len(keep))
    tri = eyes["idx"][np.all(sel[eyes["idx"]], axis=1)]
    meshes[nm] = {"pos": eyes["pos"][keep], "uv": eyes["uv"][keep], "idx": remap[tri].astype(np.uint32), "morph": {}}

# Haare unterhalb der Schultern abschneiden
hair = meshes["Hair"]
# Haare näher an den Kopf: unterhalb der Augen seitlich schmaler (weniger "Kapuze")
eye_y = (meshes["EyeL"]["pos"][:, 1].mean() + meshes["EyeR"]["pos"][:, 1].mean()) / 2
hp = hair["pos"]
t = np.clip((eye_y + 0.6 - hp[:, 1]) / 1.6, 0, 1)
t = t * t * (3 - 2 * t)
cx = 0.0
hp[:, 0] = cx + (hp[:, 0] - cx) * (1 - 0.16 * t)
hp[:, 2] = hp[:, 2] - 0.12 * t * (hp[:, 2] > 0.6)  # vordere Strähnen etwas zurück
hk = np.all(hair["pos"][hair["idx"]][:, :, 1] > CUT + 0.4, axis=1)
hair["idx"] = hair["idx"][hk]

# Bart-Maske (Vertexattribut): Kinn, Kiefer, Oberlippe, Wangen unten – nicht auf den Lippen
P = skin["pos"]
src = skin["src"]
mouth_move = np.linalg.norm(units["mouth-open"][src], axis=1) + np.linalg.norm(units["mouth-pursing"][src], axis=1)
lips = np.linalg.norm(units["mouth-eversion"][src], axis=1) + np.linalg.norm(units["mouth-protusion"][src], axis=1)
# Landmarken aus Hilfsgruppen
def group_center(name):
    vs = {vi for f, g in zip(base_f, base_g) if g == name for vi, _ in f}
    return V[sorted(vs)].mean(0)
jaw = group_center("joint-jaw")
headj = group_center("joint-head")
mouth_c = P[np.argmax(lips)] if lips.max() > 0 else jaw
print("jaw", jaw.round(2), "head", headj.round(2), "mouth", mouth_c.round(2))
skin["landmarks"] = {"jaw": jaw.tolist(), "head": headj.tolist(), "mouth": mouth_c.tolist()}
np.save(os.path.join(OUT, "dbg_lips.npy"), lips)

# Mimik-Units auf dem Kopf abspeichern (nur die, die etwas tun)
skin["morph"] = {k: d for k, d in skin["morph"].items() if np.abs(d).max() > 1e-5}

np.savez_compressed(os.path.join(OUT, "meshes.npz"), **{f"{n}__{k}": v for n, m in meshes.items() for k, v in m.items() if k in ("pos", "uv", "idx", "src")},
                    **{f"{n}__morph__{u}": d for n, m in meshes.items() for u, d in m["morph"].items()})
json.dump({"cut": CUT, "top": float(top), "landmarks": skin["landmarks"]}, open(os.path.join(OUT, "meta.json"), "w"))
print("ok")
