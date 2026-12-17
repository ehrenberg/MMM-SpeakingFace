#!/usr/bin/env python3
"""Schreibt das Kopfmodell als head.json + head.bin + Texturen für MMM-SpeakingFace.

Aufruf: SF_PROFILE=male|female export_model.py <build-out-dir> <asset-dir> <mpfb-data-dir> <ziel-dir>
"""
import json
import os
import subprocess
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from profiles import PROFILES

PROF = PROFILES[os.environ.get("SF_PROFILE", "male")]
BUILD, ASSETS, DATA, DST = sys.argv[1:5]
os.makedirs(DST, exist_ok=True)
z = np.load(os.path.join(BUILD, "meshes.npz"))
meta = json.load(open(os.path.join(BUILD, "meta.json")))

meshes = {}
for k in z.files:
    parts = k.split("__")
    m = meshes.setdefault(parts[0], {"morph": {}})
    if parts[1] == "morph":
        m["morph"][parts[2]] = z[k]
    else:
        m[parts[1]] = z[k]

# Gemeinsames Koordinatensystem: Ursprung zwischen den Augen, Meter
eyeL = meshes["EyeL"]["pos"].mean(0)
eyeR = meshes["EyeR"]["pos"].mean(0)
origin = (eyeL + eyeR) / 2
S = 0.1  # dm -> m


def smooth_normals(pos, idx, src):
    n_src = np.zeros((src.max() + 1, 3))
    a, b, c = pos[idx[:, 0]], pos[idx[:, 1]], pos[idx[:, 2]]
    fn = np.cross(b - a, c - a)
    for k in range(3):
        np.add.at(n_src, src[idx[:, k]], fn)
    n = n_src[src]
    l = np.linalg.norm(n, axis=1, keepdims=True)
    l[l == 0] = 1
    return n / l


# ---- Bartmaske auf dem Kopf ----
head = meshes["Head"]
P = head["pos"]
lips = np.linalg.norm(head["morph"].get("mouth-eversion", np.zeros_like(P)), axis=1) + \
    np.linalg.norm(head["morph"].get("mouth-protusion", np.zeros_like(P)), axis=1)
mouth = np.array(meta["landmarks"]["mouth"])


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


rel = P - mouth  # dm, y hoch, z nach vorn
# Kinn/Kiefer: unterhalb ca. 0.25 dm über der Mundmitte, vorne und seitlich bis zum Ohr
up = 1 - smoothstep(0.05, 0.5, rel[:, 1] + 0.35 * np.abs(rel[:, 0]) - 0.1)        # nicht über die Wangen hinaus
down = smoothstep(-1.0, -0.72, rel[:, 1])                                     # unterm Kinn auslaufen
side = 1 - smoothstep(0.7, 0.88, np.abs(rel[:, 0]))                           # bis kurz vor die Ohren
front = smoothstep(-1.25, -0.85, rel[:, 2])                                    # nicht am Nacken
# Lippen über die Farbe in der Hauttextur erkennen (rot statt hautfarben)
from PIL import Image

img = np.asarray(Image.open(f"{ASSETS}/skins/{PROF['skin']}").convert("RGB").resize((512, 512)), np.float32) / 255
uvp = np.clip((head["uv"] * 511).astype(int), 0, 511)
rgb = img[511 - uvp[:, 1], uvp[:, 0]]
red = rgb[:, 0] - (rgb[:, 1] + rgb[:, 2]) / 2
skin_red = np.median(red)
lipmask = 1 - smoothstep(skin_red + 0.06, skin_red + 0.14, red)
print("lip verts", int((lipmask < 0.5).sum()), "skin red", round(float(skin_red), 3))
beard = up * down * side * front
# Schnurrbart über der Oberlippe, mit dem Kinnbart verbunden
nose_mv = np.linalg.norm(head["morph"]["nose-left-elevation"], axis=1) + np.linalg.norm(head["morph"]["nose-right-elevation"], axis=1)
nosemask = 1 - smoothstep(0.004, 0.012, nose_mv) * smoothstep(0.1, 0.2, rel[:, 1])
must = (smoothstep(-0.04, 0.02, rel[:, 1]) * (1 - smoothstep(0.2, 0.3, rel[:, 1]))
        * (1 - smoothstep(0.3, 0.42, np.abs(rel[:, 0]))) * smoothstep(-0.3, 0.0, rel[:, 2]))
beard = np.clip(np.maximum(beard, must * 0.85) * lipmask * nosemask, 0, 1)
# Oberlippenbart etwas lichter
beard *= np.where((rel[:, 1] > 0.03) & (np.abs(rel[:, 0]) < 0.3), 0.85, 1.0)
head["beard"] = (beard if PROF["beard"] else np.zeros_like(beard)).astype(np.float32)
# Lippen als eigene Maske: dort glänzt die Haut feuchter
head["lips"] = (1 - lipmask).astype(np.float32)

# ---- Hauttextur: nur Kopf und Hals aus dem Ganzkörper-Atlas ausschneiden ----
# Der Kopf belegt im Atlas nur ein gutes Viertel. Ausgeschnitten bleibt er in voller Auflösung der Vorlage
# (doppelt so scharf wie der verkleinerte Atlas), bei gleicher Texturgröße auf dem Spiegel.
skin_src = Image.open(f"{ASSETS}/skins/{PROF['skin']}").convert("RGB")
SW, SH = skin_src.size
uvi = np.c_[head["uv"][:, 0], 1 - head["uv"][:, 1]]  # Bildkoordinaten (Ursprung oben links)
is_head = uvi[:, 0] > 0.6
ATLAS_H = 2048


def island(mask, pad=6):
    u0, v0 = np.floor(uvi[mask].min(0) * [SW, SH]).astype(int) - pad
    u1, v1 = np.ceil(uvi[mask].max(0) * [SW, SH]).astype(int) + pad
    return max(u0, 0), max(v0, 0), min(u1, SW), min(v1, SH)


box_a, box_b = island(is_head), island(~is_head)
wa, ha = box_a[2] - box_a[0], box_a[3] - box_a[1]
ka = min(1.0, (ATLAS_H * 0.84) / ha)
wa2, ha2 = int(wa * ka), int(ha * ka)
ATLAS_W = (wa2 + 3) // 4 * 4
wb, hb = box_b[2] - box_b[0], box_b[3] - box_b[1]
kb = min(ATLAS_W / wb, (ATLAS_H - ha2) / hb)
wb2, hb2 = int(wb * kb), int(hb * kb)
atlas = Image.new("RGB", (ATLAS_W, ATLAS_H), skin_src.getpixel((4, 4)))
atlas.paste(skin_src.crop(box_a).resize((wa2, ha2), Image.LANCZOS), (0, 0))
atlas.paste(skin_src.crop(box_b).resize((wb2, hb2), Image.LANCZOS), (0, ha2))
px = uvi * [SW, SH]
new_uv = np.where(is_head[:, None],
                  (px - box_a[:2]) * ka / [ATLAS_W, ATLAS_H],
                  ((px - box_b[:2]) * kb + [0, ha2]) / [ATLAS_W, ATLAS_H])
head["uv_atlas"] = new_uv.astype(np.float32)
print("skin atlas: head", box_a, "scale", round(ka, 2), "rest", box_b, "scale", round(kb, 2))

# Haaransatz: Kopfhaut nahe den Haaren dunkel tönen (Haarwurzeln), damit keine harte Kante entsteht
hair_pts = meshes["Hair"]["pos"]
step = max(1, len(hair_pts) // 3000)
hs = hair_pts[::step]
d = np.full(len(P), 9.0)
for i in range(0, len(P), 500):
    blk = P[i:i + 500]
    d[i:i + 500] = np.sqrt(((blk[:, None, :] - hs[None, :, :]) ** 2).sum(-1)).min(1)
brow_y = (meshes["EyeL"]["pos"][:, 1].mean() + meshes["EyeR"]["pos"][:, 1].mean()) / 2 + 0.25
scalp = (1 - smoothstep(0.25, 0.6, d)) * smoothstep(brow_y + 0.1, brow_y + 0.45, P[:, 1])
# Weicher Übergang am vorderen Haaransatz: Unterkante der Haare je Spalte finden
front_h = hair_pts[(hair_pts[:, 2] > 0.6) & (hair_pts[:, 1] > brow_y)]
edge = np.full(len(P), 99.0)
for i in range(len(P)):
    if P[i, 2] > 0.5 and P[i, 1] > brow_y:
        near = front_h[np.abs(front_h[:, 0] - P[i, 0]) < 0.12]
        if len(near):
            edge[i] = near[:, 1].min()
band = smoothstep(edge - 0.12, edge + 0.03, P[:, 1]) * (edge < 98)
scalp = np.maximum(scalp, band)
head["scalp"] = scalp.astype(np.float32)
print("scalp verts", int((scalp > 0.5).sum()), "d front-top", np.round(np.percentile(d[(P[:,2]>1.0)&(P[:,1]>brow_y+0.6)], [5,50,95]),2))
print("beard verts", int((beard > 0.5).sum()), "of", len(beard))

# ---- Haarkarten: Haaransatz zum Gesicht hin ausfransen ----
# Offene Kanten der Frisur, die vorn dicht an der Haut liegen (Stirn, Schläfen), bekommen fringe = 0.
# Der Shader blendet dort strähnig aus: kein wie ausgeschnitten wirkender Haaransatz.
if PROF.get("cards"):
    hair = meshes["Hair"]
    HP, HI = hair["pos"], hair["idx"].astype(np.int64)
    _, inv = np.unique(np.round(HP, 4), axis=0, return_inverse=True)
    inv = inv.ravel()
    ed = np.sort(np.concatenate([inv[HI[:, [0, 1]]], inv[HI[:, [1, 2]]], inv[HI[:, [2, 0]]]]), axis=1)
    uniq, cnt = np.unique(ed, axis=0, return_counts=True)
    on_edge = np.zeros(inv.max() + 1, bool)
    on_edge[uniq[cnt == 1].ravel()] = True
    eye_y = (meshes["EyeL"]["pos"][:, 1].mean() + meshes["EyeR"]["pos"][:, 1].mean()) / 2
    near_skin = np.full(len(HP), 9.0)
    face = P[(P[:, 2] > 0.2) & (P[:, 1] > eye_y - 0.6)]
    for i in range(0, len(HP), 400):
        blk = HP[i:i + 400]
        near_skin[i:i + 400] = np.sqrt(((blk[:, None, :] - face[None, ::2, :]) ** 2).sum(-1)).min(1)
    top_y = HP[:, 1].max()
    fr = on_edge[inv] & (near_skin < 0.22) & (HP[:, 2] > 0.3) & (HP[:, 1] > eye_y - 0.5) & (HP[:, 1] < top_y - 0.3)
    hair["fringe"] = (~fr).astype(np.float32)
    print("fringe verts", int(fr.sum()), "of", len(HP))

# ---- Echte Haarsträhnen ----
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import hair_strands

eye_y_dm = (meshes["EyeL"]["pos"][:, 1].mean() + meshes["EyeR"]["pos"][:, 1].mean()) / 2
S_, rn_ = hair_strands.grow(head["pos"], head["idx"].astype(np.int64), head["src"], meshes["Hair"]["pos"],
                            eye_y_dm, mouth[1] - 0.6, n_guides=int(os.environ.get("SF_GUIDES", 560)), kids=int(os.environ.get("SF_KIDS", 6)))
# Kopfhaut überall dort dunkel, wo Haare wachsen
roots = S_[:, 0]
dr = np.full(len(P), 9.0)
for i in range(0, len(P), 400):
    blk = P[i:i + 400]
    dr[i:i + 400] = np.sqrt(((blk[:, None, :] - roots[None, ::3, :]) ** 2).sum(-1)).min(1)
head["scalp"] = np.maximum(head["scalp"], 1 - smoothstep(0.1, 0.28, dr)).astype(np.float32)
# Maske über die Nachbarpunkte glätten: sonst zeichnet sich am Haaransatz das Dreiecksnetz als Zickzack ab
src_h = head["src"]
tri_s = src_h[head["idx"].astype(np.int64)]
pairs = np.concatenate([tri_s[:, [0, 1]], tri_s[:, [1, 2]], tri_s[:, [2, 0]]])
pairs = np.concatenate([pairs, pairs[:, ::-1]])
sc_s = np.zeros(src_h.max() + 1)
np.maximum.at(sc_s, src_h, head["scalp"])
deg = np.bincount(pairs[:, 0], minlength=len(sc_s)).astype(float)
deg[deg == 0] = 1
for _ in range(int(os.environ.get("SF_SCALP_SMOOTH", 3))):
    sc_s = 0.5 * sc_s + 0.5 * np.bincount(pairs[:, 0], weights=sc_s[pairs[:, 1]], minlength=len(sc_s)) / deg
head["scalp"] = sc_s[src_h].astype(np.float32)
print("scalp verts total", int((head["scalp"] > 0.5).sum()))

# ---- Binärdatei ----
blob = bytearray()


def add(arr, dtype):
    global blob
    a = np.ascontiguousarray(arr, dtype=dtype)
    while len(blob) % 4:
        blob.append(0)
    off = len(blob)
    blob += a.tobytes()
    return {"offset": off, "count": int(a.size)}


MATS = {
    "Head": {"map": "skin.jpg", "kind": "skin"},
    "Hair": {"map": "hair.png", "kind": "hair"},
    "Brows": {"map": "brows.png", "kind": "alpha"},
    "Lashes": {"map": "lashes.png", "kind": "alpha"},
    "EyeL": {"map": "eye.jpg", "kind": "eye"},
    "EyeR": {"map": "eye.jpg", "kind": "eye"},
    "Teeth": {"map": "teeth.jpg", "kind": "teeth"},
    "Tongue": {"map": "tongue.jpg", "kind": "teeth"},
}
order = ["Head", "Teeth", "Tongue", "EyeL", "EyeR", "Brows", "Lashes"] + (["Hair"] if PROF.get("cards") else [])
out = {"meshes": [], "cut": (meta["cut"] - origin[1]) * S, "profile": PROF["gender"], "hairColor": PROF["hair_color"],
       "cardColor": PROF.get("card_color", "#6e625a"), "cardSheen": PROF.get("card_sheen", 0.35),
       "cardRoughness": PROF.get("card_roughness", 0.62), "cardSpecular": PROF.get("card_specular", 1.0),
       "scalpDarken": PROF.get("scalp_darken", 0.97)}
for k_json, k_prof in (("lipTint", "lip_tint"), ("skinBump", "skin_bump"), ("skinScatter", "skin_scatter"), ("hairGloss", "hair_gloss")):
    if k_prof in PROF:
        out[k_json] = PROF[k_prof]
for name in order:
    m = meshes[name]
    pos = (m["pos"] - origin) * S
    src = m["src"] if "src" in m else np.arange(len(pos))
    if name.startswith("Eye"):
        src = np.arange(len(pos))
    if name.startswith("Eye"):
        # Hornhaut-Schale (UV auf dem weißen Punkt unten rechts) weglassen, sonst verdeckt sie die Iris
        uvf = np.c_[m["uv"][:, 0], 1 - m["uv"][:, 1]]
        cornea = np.all((uvf[m["idx"]][:, :, 0] > 0.82) & (uvf[m["idx"]][:, :, 1] > 0.82), axis=1)
        m["idx"] = m["idx"][~cornea]
    nrm = smooth_normals(pos, m["idx"].astype(np.int64), src)
    if name == "Hair":
        # Haarkarten: Normalen weich vom Kopfmittelpunkt aus, sonst wirkt die Frisur kantig
        ctr = np.array([0.0, -0.01, -0.03])
        radial = pos - ctr
        radial /= np.linalg.norm(radial, axis=1, keepdims=True)
        nrm = radial * 0.75 + nrm * np.sign((nrm * radial).sum(1, keepdims=True)) * 0.25
        nrm /= np.linalg.norm(nrm, axis=1, keepdims=True)
    e = {"name": name, **MATS[name],
         "position": add(pos, np.float32), "normal": add(nrm, np.float32),
         "uv": add(m["uv_atlas"] if "uv_atlas" in m else np.c_[m["uv"][:, 0], 1 - m["uv"][:, 1]], np.float32),
         "index": add(m["idx"], np.uint32), "morphs": {}}
    if name.startswith("Eye"):
        e["center"] = (pos.mean(0)).tolist()
    if "beard" in m:
        e["beard"] = add(m["beard"], np.float32)
        e["scalp"] = add(m["scalp"], np.float32)
        e["lips"] = add(m["lips"], np.float32)
    if "fringe" in m:
        e["fringe"] = add(m["fringe"], np.float32)
    for u, d in m["morph"].items():
        e["morphs"][u] = add(d * S, np.float32)
    out["meshes"].append(e)
    print(name, len(pos), "verts", len(m["idx"]), "tris", len(e["morphs"]), "morphs")


if PROF["shell"] is None:
    hp = None
elif os.environ.get("SF_HAIR", "shell") == "strands":
    hp, ht, huv, hseed, hidx = hair_strands.ribbons(S_, rn_, width=float(os.environ.get("SF_HAIR_W", 0.018)))
    kind = "strands"
else:
    # Kurzhaar als Schalen über der Kopfhaut (Fell-Technik): wenig Geometrie, wenig Überzeichnung
    sc = head["scalp"]
    tri = head["idx"].astype(np.int64)
    # auch Dreiecke am Rand mitnehmen: dort läuft die Haardichte bis auf null aus, sonst endet das Haar in Stufen
    keep = tri[(sc[tri] > 0.25).any(1)]
    Nh = smooth_normals(head["pos"], tri, head["src"])
    used = np.unique(keep)
    remap = -np.ones(len(P), int)
    remap[used] = np.arange(len(used))
    base_p, base_n, base_s = P[used], Nh[used], sc[used]
    # Kämmrichtung: vom Mittelscheitel zur Seite und nach hinten unten
    cx, cy, cz = PROF["shell"]["comb"]
    comb = np.stack([np.sign(base_p[:, 0] + 1e-6) * cx, cy * np.ones(len(used)), cz * np.ones(len(used))], 1)
    comb -= (comb * base_n).sum(1, keepdims=True) * base_n
    comb /= np.linalg.norm(comb, axis=1, keepdims=True) + 1e-9
    L = int(os.environ.get("SF_SHELLS", 5))
    hp_l, ht_l, huv_l, hidx_l = [], [], [], []
    for k in range(L):
        f = (k + 1) / L
        off = 0.012 + PROF["shell"]["thickness"] * f * (0.4 + 0.6 * base_s)
        hp_l.append(base_p + base_n * off[:, None] + comb * 0.02 * f * f)
        ht_l.append(comb)
        huv_l.append(np.stack([np.full(len(used), f), base_s], 1))
        hidx_l.append(remap[keep] + k * len(used))
    hp, ht, huv = np.concatenate(hp_l), np.concatenate(ht_l), np.concatenate(huv_l)
    hidx = np.concatenate(hidx_l).astype(np.uint32)
    hseed = np.zeros(len(hp))
    kind = "shell"
if hp is not None:
    hp = (hp - origin) * S
    out["meshes"].append({"name": "Strands", "kind": kind,
                          "position": add(hp, np.float32), "tangent": add(ht, np.float32), "uv": add(huv, np.float32),
                          "seed": add(hseed, np.float32), "index": add(hidx, np.uint32), "morphs": {}})
    print("Strands", len(hp), "verts", len(hidx), "tris")

open(os.path.join(DST, "head.bin"), "wb").write(bytes(blob))
json.dump(out, open(os.path.join(DST, "head.json"), "w"))
print("bin", len(blob) // 1024, "KB")


# ---- Texturen (verkleinert für den Pi) ----
def tex(src, dst, size, extra=()):
    subprocess.run(["magick", src, "-resize", f"{size}x{size}", *extra, os.path.join(DST, dst)], check=True)


A = ASSETS
atlas.save(os.path.join(DST, "skin.jpg"), quality=90)
# Haare: dunkelbraun-schwarz einfärben, Alpha behalten
tex(f"{A}/hair/{PROF['hair_proxy']}/{PROF['hair_proxy']}_diffuse.png", "hair.png", 1024,
    ["-channel", "RGB", *PROF["hair_tex"], "+channel"])
tex(f"{A}/eyebrows/{PROF['brows']}/{PROF['brows']}.png", "brows.png", 256, ["-channel", "RGB", "-fill", PROF["brow_tint"], "-colorize", "70%", "+channel"])
tex(f"{A}/eyelashes/{PROF['lashes']}/{PROF['lashes']}.png", "lashes.png", 256)
tex(f"{A}/eyes/materials/{PROF['eye']}", "eye.jpg", 512, ["-background", "white", "-flatten", *PROF.get("eye_tex", []), "-quality", "90"])
tex(f"{A}/teeth/teeth_base/teeth.png", "teeth.jpg", 256, ["-background", "#d8cfc4", "-flatten"])
tex(f"{A}/tongue/tongue01/tongue01_diffuse.png", "tongue.jpg", 128)
print("textures ok")
