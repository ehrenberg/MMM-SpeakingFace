# Kopfmodell für den Spiegelgeist bauen

Quellen (beide frei lizenziert, nur als Daten gelesen):
- MPFB 2.0.18 (extensions.blender.org) – daraus nur `data/` (Basismesh, Targets, CC0)
- MakeHuman System Assets CC0 (files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip)

```bash
python3 build_head.py <mpfb>/data <assets> /tmp/sf-out
python3 export_model.py /tmp/sf-out <assets> <mpfb>/data ../../model
# danach das Modul auf den Spiegel kopieren (z. B. per rsync nach ~/MagicMirror/modules/)
```

Gesichtszüge: Tabelle `face` in `build_head.py`. Bart: Maske in `export_model.py`,
Aussehen im Shader in `avatar.js`. Braucht numpy, Pillow und ImageMagick.
