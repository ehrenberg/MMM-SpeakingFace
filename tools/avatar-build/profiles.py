"""Aussehen der Köpfe: je Profil Körperbau, Gesichtszüge (MakeHuman-Targets) und Assets.

Frei modelliert, ohne Fotovorlage. Die Gewichte sind Schieberegler-Werte wie in MakeHuman.
"""
import os

MALE = {
    "gender": "male",
    "age": {"young": 0.76, "old": 0.24},
    "race": {"caucasian": 0.85, "asian": 0.15},
    "build": {"averagemuscle": 0.8, "maxmuscle": 0.2},
    "weight": {"averageweight": 0.85, "minweight": 0.15},
    # langes, kantiges Gesicht, hohe Wangenknochen, kräftiger Kiefer, gerade Nase,
    # tiefliegende dunkle Augen (offen genug, dass man Iris und Glanzlicht sieht), gerade tiefe Brauen, volle Unterlippe
    "face": {
        "head/head-oval": 0.35, "head/head-rectangular": 0.35, "head/head-scale-vert-incr": 0.15,
        "head/head-scale-horiz-decr": 0.1,
        "chin/chin-bones-incr": 0.45, "chin/chin-prominent-incr": 0.3, "chin/chin-height-incr": 0.15,
        "chin/chin-width-decr": 0.1,
        "cheek/l-cheek-bones-incr": 0.6, "cheek/r-cheek-bones-incr": 0.6,
        "cheek/l-cheek-volume-decr": 0.45, "cheek/r-cheek-volume-decr": 0.45,
        "cheek/l-cheek-inner-decr": 0.3, "cheek/r-cheek-inner-decr": 0.3,
        "eyes/l-eye-bag-decr": 0.4, "eyes/r-eye-bag-decr": 0.4,
        "eyes/l-eye-push1-in": 0.25, "eyes/r-eye-push1-in": 0.25,
        "eyes/l-eye-eyefold-down": 0.08, "eyes/r-eye-eyefold-down": 0.08,
        "eyes/l-eye-scale-incr": 0.12, "eyes/r-eye-scale-incr": 0.12,
        "eyes/l-eye-corner2-up": 0.1, "eyes/r-eye-corner2-up": 0.1,
        "nose/nose-scale-vert-incr": 0.2, "nose/nose-point-width-decr": 0.25, "nose/nose-hump-decr": 0.25,
        "nose/nose-width1-decr": 0.15, "nose/nose-flaring-decr": 0.2,
        "mouth/mouth-scale-horiz-incr": 0.1, "mouth/mouth-lowerlip-volume-incr": 0.25,
        "mouth/mouth-upperlip-volume-incr": 0.1, "mouth/mouth-angles-down": 0.1,
        "eyebrows/eyebrows-trans-down": 0.2, "eyebrows/eyebrows-angle-up": 0.1,
        "forehead/forehead-scale-vert-decr": 0.15, "forehead/forehead-temple-decr": 0.2,
        "neck/neck-scale-horiz-incr": 0.2, "neck/neck-scale-depth-incr": 0.15,
    },
    "hair_proxy": "long01",
    "brows": "eyebrow012",
    "lashes": "eyelashes01",
    "skin": "middleage_caucasian_male/middleage_lightskinned_male_diffuse.png",
    "eye": "brown_eye.png",
    # Iris natürlicher: dunkler, weniger gesättigt, Rotstich Richtung Braun (ImageMagick -modulate Helligkeit,Sättigung,Farbton)
    "eye_tex": ["-modulate", "82,62,107"],
    "beard": True,
    # Kurzhaar-Schalen: Dicke in dm, Kämmrichtung (x zur Seite, y, z), Haarfarbe dunkel/hell (linear RGB)
    "shell": {"thickness": 0.075, "comb": (1.0, -0.6, -0.5), "side": True},
    "hair_color": [[0.016, 0.011, 0.008], [0.05, 0.034, 0.024]],
    "hair_tex": ["-modulate", "70,50,100", "-sigmoidal-contrast", "4x40%", "-fill", "#1a120c", "-colorize", "30%"],
    "brow_tint": "#140e0a",
}

FEMALE = {
    "gender": "female",
    "age": {"young": 0.93, "old": 0.07},
    "race": {"caucasian": 0.9, "asian": 0.1},
    "build": {"averagemuscle": 0.85, "minmuscle": 0.15},
    "weight": {"averageweight": 0.6, "minweight": 0.4},
    # ebenmäßiges ovales Gesicht, hohe Wangenknochen, schmale Nase, große mandelförmige Augen,
    # volle Lippen mit betontem Amorbogen, zierliches Kinn, schlanker Hals
    "face": {
        "head/head-oval": 0.55, "head/head-invertedtriangular": 0.35, "head/head-scale-horiz-decr": 0.08,
        "chin/chin-width-decr": 0.45, "chin/chin-triangle": 0.2, "chin/chin-height-decr": 0.1, "chin/chin-prominent-incr": 0.15,
        "chin/chin-bones-decr": 0.2,
        "cheek/l-cheek-bones-incr": 0.45, "cheek/r-cheek-bones-incr": 0.45,
        "cheek/l-cheek-volume-decr": 0.4, "cheek/r-cheek-volume-decr": 0.4,
        "cheek/l-cheek-inner-decr": 0.25, "cheek/r-cheek-inner-decr": 0.25,
        "cheek/l-cheek-trans-up": 0.2, "cheek/r-cheek-trans-up": 0.2,
        "eyes/l-eye-scale-incr": 0.35, "eyes/r-eye-scale-incr": 0.35,
        "eyes/l-eye-height2-incr": 0.15, "eyes/r-eye-height2-incr": 0.15,
        "eyes/l-eye-corner2-up": 0.3, "eyes/r-eye-corner2-up": 0.3,
        "eyes/l-eye-bag-decr": 0.6, "eyes/r-eye-bag-decr": 0.6,
        "eyes/l-eye-eyefold-angle-up": 0.2, "eyes/r-eye-eyefold-angle-up": 0.2,
        "nose/nose-scale-horiz-decr": 0.25, "nose/nose-point-width-decr": 0.35, "nose/nose-width1-decr": 0.2,
        "nose/nose-point-up": 0.15, "nose/nose-hump-decr": 0.4, "nose/nose-flaring-decr": 0.3,
        "nose/nose-scale-vert-decr": 0.1,
        "mouth/mouth-upperlip-volume-incr": 0.35, "mouth/mouth-lowerlip-volume-incr": 0.4,
        "mouth/mouth-cupidsbow-incr": 0.35, "mouth/mouth-angles-up": 0.15,
        "mouth/mouth-scale-horiz-incr": 0.05,
        "eyebrows/eyebrows-angle-up": 0.25, "eyebrows/eyebrows-trans-up": 0.1,
        "forehead/forehead-temple-decr": 0.15,
        "neck/neck-scale-horiz-decr": 0.25, "neck/neck-scale-depth-decr": 0.1,
    },
    "hair_proxy": os.environ.get("SF_HAIR_PROXY", "long01"),
    "cards": True,  # lange Frisur als Haarkarten (Proxy-Mesh mit Alpha-Textur) statt Kurzhaar-Schalen
    "brows": os.environ.get("SF_BROWS", "eyebrow010"),
    "lashes": "eyelashes02",
    "skin": os.environ.get("SF_SKIN", "young_caucasian_female2/young_lightskinned_female_diffuse2.png"),
    "eye": os.environ.get("SF_EYE", "green_eye.png"),
    # graugrün statt leuchtend: weniger Sättigung, etwas dunkler
    "eye_tex": ["-modulate", os.environ.get("SF_EYE_MOD", "88,45,96")],
    "beard": False,
    # nach hinten gekämmt (Zopf), etwas mehr Volumen
    "shell": None,
    "hair_color": [[0.05, 0.022, 0.010], [0.16, 0.075, 0.035]],
    "hair_tex": ["-modulate", "95,90,100"],
    "card_color": "#e6d8cc",
    "card_sheen": 0.12,
    "card_roughness": 0.85,
    "card_specular": 0.35,
    "scalp_darken": 0.93,
    "lip_tint": "#f6dcd8",  # Lippen eine Spur rosiger
    "brow_tint": "#3a2416",
}

PROFILES = {"male": MALE, "female": FEMALE}
