"""Erzeugt echte Haarsträhnen (dünne Bänder) für den Spiegelgeist.

Schulterlanges, dunkles Haar mit Mittelscheitel, das Gesicht seitlich einrahmend.
Strähnen wachsen aus der Kopfhaut, folgen dem Schädel und fallen dann nach unten.
Gruppiert in Locken (Leitsträhne + Kinder), damit es nicht wie ein Helm aussieht.
Alle Maße in dm im MakeHuman-Koordinatensystem (y oben, z vorne).
"""
import numpy as np

rng = np.random.default_rng(7)


def _nearest(points, verts, chunk=2048):
    idx = np.empty(len(points), int)
    for i in range(0, len(points), chunk):
        p = points[i:i + chunk]
        d = ((p[:, None, :] - verts[None, :, :]) ** 2).sum(-1)
        idx[i:i + chunk] = d.argmin(1)
    return idx


def grow(head_pos, head_idx, head_src, hair_ref, eye_y, chin_y, n_guides=520, kids=7, cut_y=None):
    """head_pos: Kopf-Vertices (dm), head_idx: Dreiecke, hair_ref: Vertices der MakeHuman-Frisur (Abdeckung)."""
    P = head_pos
    # Vertex-Normalen
    N = np.zeros_like(P)
    a, b, c = P[head_idx[:, 0]], P[head_idx[:, 1]], P[head_idx[:, 2]]
    fn = np.cross(b - a, c - a)
    for k in range(3):
        np.add.at(N, head_idx[:, k], fn)
    # über UV-Nähte gemittelt
    Ns = np.zeros((head_src.max() + 1, 3))
    np.add.at(Ns, head_src, N)
    N = Ns[head_src]
    N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-9

    # Kopfhaut: Dreiecke unter der Referenzfrisur, oberhalb der Augen-/Ohrlinie, nicht im Gesicht
    tri_c = (a + b + c) / 3
    near = _nearest(tri_c, hair_ref[:: max(1, len(hair_ref) // 2500)])
    d = np.linalg.norm(tri_c - hair_ref[:: max(1, len(hair_ref) // 2500)][near], axis=1)
    hairline_front = eye_y + 0.66  # Stirn-Haaransatz
    is_front = tri_c[:, 2] > 0.75
    ok = (d < 0.45) & (tri_c[:, 1] > eye_y + 0.15) & ~(is_front & (tri_c[:, 1] < hairline_front)) & (tri_c[:, 1] < 9.5)
    # Schläfen/Koteletten vor den Ohren nicht zu weit nach vorn
    ok &= ~((tri_c[:, 1] < eye_y + 0.6) & (tri_c[:, 2] > 0.55))
    tris = np.where(ok)[0]
    area = np.linalg.norm(fn[tris], axis=1)
    pick = rng.choice(tris, size=n_guides, p=area / area.sum())
    r1, r2 = rng.random(n_guides), rng.random(n_guides)
    s = np.sqrt(r1)
    bary = np.stack([1 - s, s * (1 - r2), s * r2], 1)
    roots = (bary[:, :, None] * np.stack([a[pick], b[pick], c[pick]], 1)).sum(1)
    rn = (bary[:, :, None] * np.stack([N[head_idx[pick, 0]], N[head_idx[pick, 1]], N[head_idx[pick, 2]]], 1)).sum(1)
    rn /= np.linalg.norm(rn, axis=1, keepdims=True)

    top_y = P[:, 1].max()
    face_half = np.abs(P[(P[:, 2] > 0.9) & (np.abs(P[:, 1] - eye_y) < 0.3), 0]).max() * 0.98

    def push_out(q, layer, t=1.0):
        """Punkte außerhalb des Kopfes halten (Abstand = layer) und nicht vor das Gesicht hängen lassen."""
        idx = _nearest(q, P)
        v, n = P[idx], N[idx]
        depth = ((q - v) * n).sum(1) - layer
        q = q - np.minimum(depth, 0)[:, None] * n
        if t < 0.7:
            # oben am Kopf anliegen lassen (kein Helm, kein Abstehen)
            q = q - np.maximum(depth, 0)[:, None] * n * 0.7 * (1 - t / 0.7)
        # Gesichtsfeld freihalten: vorne (z groß) zwischen Stirn und Kinn seitlich wegschieben
        front = (q[:, 2] > 0.55) & (q[:, 1] < hairline_front + 0.1) & (q[:, 1] > chin_y - 0.6)
        lim = face_half + 0.06 + layer
        inside = front & (np.abs(q[:, 0]) < lim)
        q[inside, 0] = np.sign(q[inside, 0] + 1e-6) * lim[inside] if np.ndim(lim) else np.sign(q[inside, 0] + 1e-6) * lim
        return q

    SEG = int(__import__("os").environ.get("SF_SEG", 12))
    length = 2.9 + rng.random(n_guides) * 0.6 - np.clip((roots[:, 1] - (top_y - 0.4)), 0, None) * 0.0
    layer = 0.03 + rng.random(n_guides) * 0.1
    side = np.sign(roots[:, 0] + rng.normal(0, 0.015, n_guides))
    side[side == 0] = 1
    strands = np.zeros((n_guides, SEG + 1, 3))
    strands[:, 0] = roots + rn * 0.01
    # Startrichtung: vom Scheitel weg, entlang der Kopfoberfläche, etwas nach hinten
    away = np.stack([side, -0.5 * np.ones(n_guides), -0.3 * np.ones(n_guides)], 1)
    d0 = away - (away * rn).sum(1, keepdims=True) * rn
    d0 /= np.linalg.norm(d0, axis=1, keepdims=True)
    dirs = d0
    step = length / SEG
    wave_ph = rng.random(n_guides) * 6.28
    for k in range(1, SEG + 1):
        t = k / SEG
        grav = np.array([0, -1.0, 0]) * (0.35 + 1.6 * t)
        wav = np.stack([np.sin(k * 0.9 + wave_ph) * 0.12 * side, np.zeros(n_guides), np.cos(k * 0.7 + wave_ph) * 0.08], 1)
        dirs = dirs + grav * 0.45 + wav
        dirs /= np.linalg.norm(dirs, axis=1, keepdims=True)
        q = strands[:, k - 1] + dirs * step[:, None]
        q = push_out(q, layer, t)
        seg = q - strands[:, k - 1]
        seg = seg / (np.linalg.norm(seg, axis=1, keepdims=True) + 1e-9) * step[:, None]
        strands[:, k] = strands[:, k - 1] + seg
        dirs = seg / step[:, None]

    # Kinder: um die Leitsträhne verteilt, zur Spitze hin zusammenlaufend (Locken)
    all_s = [strands]
    for _ in range(kids):
        off = rng.normal(0, 0.05, (n_guides, 3))
        off -= (off * rn).sum(1, keepdims=True) * rn
        t = np.linspace(0, 1, SEG + 1)[None, :, None]
        clump = 1 - 0.75 * t ** 1.5
        jitter = rng.normal(0, 0.012, (n_guides, SEG + 1, 3)) * t
        kid = strands + off[:, None, :] * clump + jitter
        kid[:, :, 1] -= (rng.random(n_guides)[:, None] * 0.25) * t[:, :, 0]  # unterschiedlich lang
        all_s.append(kid)
    S = np.concatenate(all_s, 0)
    if cut_y is not None:
        pass  # Ausblenden übernimmt der Shader
    return S, np.concatenate([rn] * (kids + 1), 0)


def ribbons(S, rn, width=0.016):
    """Strähnen -> Dreiecksbänder. Rückgabe: pos, tangent, uv (t entlang, s quer), seed, index."""
    n, m, _ = S.shape
    T = np.gradient(S, axis=1)
    T /= np.linalg.norm(T, axis=2, keepdims=True) + 1e-9
    # Bänder zur Kamera (vorn) ausrichten, sonst sind flach liegende Strähnen oben auf dem Kopf unsichtbar
    view = np.array([0.0, 0.25, 1.0])
    view /= np.linalg.norm(view)
    side = np.cross(T, view[None, None, :])
    alt = np.cross(T, rn[:, None, :])
    weak = np.linalg.norm(side, axis=2, keepdims=True) < 0.2
    side = np.where(weak, alt, side)
    side /= np.linalg.norm(side, axis=2, keepdims=True) + 1e-9
    t = np.linspace(0, 1, m)[None, :, None]
    w = width * (1 - 0.7 * t ** 2)
    pos = np.stack([S - side * w / 2, S + side * w / 2], 2).reshape(-1, 3)
    tan = np.repeat(T, 2, axis=1).reshape(-1, 3)
    uv = np.stack([np.broadcast_to(t[:, :, 0], (n, m)), np.zeros((n, m))], 2)
    uv = np.stack([uv, uv], 2)
    uv[:, :, 0, 1] = -1
    uv[:, :, 1, 1] = 1
    uv = uv.reshape(-1, 2)
    seed = np.repeat(rng.random(n), m * 2)
    base = (np.arange(n)[:, None] * m * 2 + np.arange(m - 1)[None, :] * 2).reshape(-1)
    idx = np.stack([base, base + 1, base + 2, base + 1, base + 3, base + 2], 1).reshape(-1, 3)
    return pos, tan, uv, seed, idx.astype(np.uint32)
