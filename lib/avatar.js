/* Spiegelgeist – realistischer Kopf (eigenes Modell aus CC0-Daten von MakeHuman)
 * createAvatar(THREE, stage, {size, pixelRatio, base, accessory}) -> { update(frame), setAccessory(name), dispose() }
 * frame: { viseme:{…}, emo:{…}, lookX, lookY (positiv = nach unten), lid, winkR, glow, headRot:{x,y,z}, bob }
 */

// Mundformen je Laut -> Morph-Gewichte (MakeHuman Expression Units)
export const VISEME_MORPHS = {
	rest: {},
	mbp: { "mouth-compression": 0.7 },
	fv: { "mouth-open": 0.06, "mouth-depression-retraction": 0.35, "mouth-elevation": 0.25 },
	td: { "mouth-open": 0.22, "mouth-retraction": 0.25 },
	a: { "mouth-open": 0.7, "mouth-retraction": 0.1 },
	e: { "mouth-open": 0.32, "mouth-retraction": 0.55 },
	i: { "mouth-open": 0.18, "mouth-retraction": 0.75 },
	o: { "mouth-open": 0.42, "mouth-pursing": 0.55 },
	u: { "mouth-open": 0.16, "mouth-pursing": 0.85, "mouth-protusion": 0.4 }
};

// Mimik je Stimmung -> Morph-Gewichte
export const EMOTION_MORPHS = {
	neutral: {},
	freude: { "mouth-corner-puller": 0.55, "mouth-compression": 0.15, "mouth-elevation": 0.1, "eye-left-slit": 0.3, "eye-right-slit": 0.3 },
	lachen: { "mouth-corner-puller": 0.9, "mouth-open": 0.12, "mouth-parling": 0.4, "eye-left-slit": 0.6, "eye-right-slit": 0.6, "eyebrows-left-up": 0.2, "eyebrows-right-up": 0.2 },
	verschmitzt: { "mouth-corner-puller": 0.45, "eyebrows-left-up": 0.5, "eye-right-slit": 0.35, "eyebrows-right-down": 0.2 },
	zwinkern: { "mouth-corner-puller": 0.5, "eyebrows-left-up": 0.35, "mouth-compression": 0.1 },
	skeptisch: { "eyebrows-left-up": 0.8, "eyebrows-right-down": 0.55, "eye-right-slit": 0.35, "mouth-compression": 0.35, "mouth-depression": 0.15 },
	genervt: { "eyebrows-left-down": 0.45, "eyebrows-right-down": 0.45, "eye-left-slit": 0.25, "eye-right-slit": 0.25, "mouth-compression": 0.5, "mouth-depression": 0.2 },
	ueberrascht: { "eyebrows-left-up": 0.85, "eyebrows-right-up": 0.85, "eye-left-opened-up": 0.6, "eye-right-opened-up": 0.6, "mouth-open": 0.12 },
	nachdenklich: { "eyebrows-left-down": 0.3, "eyebrows-right-inner-up": 0.35, "mouth-compression": 0.3, "eye-left-slit": 0.15, "eye-right-slit": 0.15 },
	besorgt: { "eyebrows-left-inner-up": 0.85, "eyebrows-right-inner-up": 0.85, "mouth-depression": 0.3, "mouth-compression": 0.15 },
	traurig: { "eyebrows-left-inner-up": 0.9, "eyebrows-right-inner-up": 0.9, "mouth-depression": 0.65, "eye-left-slit": 0.2, "eye-right-slit": 0.2 }
};

/* Weihnachtsmütze, passend zum jeweiligen Kopf erzeugt: Fellrand um Stirn und Hinterkopf, Zipfel fällt zur Seite.
 * pts: Punkte von Kopf und Haaren (Float32Array-Tripel), damit die Mütze auch über der Frisur sitzt. */
function santaHat(THREE, pts) {
	const yb = 0.064; // Höhe des Fellrands über der Augenlinie (Meter): tief in der Stirn, über dem Haaransatz
	let x1 = 0;
	let z0 = 9;
	let z1 = -9;
	for (const p of pts) {
		for (let i = 0; i < p.length; i += 3) {
			if (p[i + 1] < yb - 0.02 || p[i + 1] > yb + 0.035) continue;
			x1 = Math.max(x1, Math.abs(p[i]));
			z0 = Math.min(z0, p[i + 2]);
			z1 = Math.max(z1, p[i + 2]);
		}
	}
	const rx = x1 + 0.007;
	const rz = (z1 - z0) / 2 + 0.007;
	const cz = (z0 + z1) / 2;
	const noise = (a, b) => {
		const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
		return v - Math.floor(v);
	};
	// Röhre entlang einer Mittellinie: Radius je Ring vorgegeben, Querschnitt Ellipse (a quer, b nach vorn)
	const tube = (curve, rings, segs, radius, bump) => {
		const pos = [];
		const idx = [];
		const B0 = new THREE.Vector3(0, 0, 1);
		for (let i = 0; i <= rings; i++) {
			const s = i / rings;
			const c = curve.getPoint(s);
			const T = curve.getTangent(s);
			const B = B0.clone().addScaledVector(T, -B0.dot(T)).normalize();
			const A = new THREE.Vector3().crossVectors(T, B);
			const [ra, rb] = radius(s);
			for (let j = 0; j < segs; j++) {
				const th = j / segs * Math.PI * 2;
				const k = 1 + (noise(i * 1.7, j * 2.3) - 0.5) * bump;
				pos.push(c.x + (A.x * Math.cos(th) * ra + B.x * Math.sin(th) * rb) * k, c.y + (A.y * Math.cos(th) * ra + B.y * Math.sin(th) * rb) * k, c.z + (A.z * Math.cos(th) * ra + B.z * Math.sin(th) * rb) * k);
				if (i < rings) {
					const a = i * segs + j;
					const b = i * segs + (j + 1) % segs;
					idx.push(a, a + segs, b, b, a + segs, b + segs);
				}
			}
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
		g.setIndex(idx);
		g.computeVertexNormals();
		return g;
	};
	// Stoff und Fell: matt, mit feiner Körnung und hellem Flaum an den Rändern (Blickwinkel flach)
	const fuzzy = (color, grain, rim) => {
		const mat = new THREE.MeshLambertMaterial({ color, emissive: new THREE.Color(color).multiplyScalar(0.05) });
		mat.customProgramCacheKey = () => `sf-hat-${grain}-${rim}`;
		mat.onBeforeCompile = (sh) => {
			sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vObj;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvObj = position;");
			sh.fragmentShader = sh.fragmentShader
				.replace("#include <common>", "#include <common>\nvarying vec3 vObj;\nfloat hh(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }")
				.replace("#include <map_fragment>", `#include <map_fragment>\n\tdiffuseColor.rgb *= 1.0 - ${grain.toFixed(2)} * hh(floor(vObj * 1400.0));`)
				.replace("#include <opaque_fragment>", `\toutgoingLight += diffuseColor.rgb * pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.5) * ${rim.toFixed(2)};\n\t#include <opaque_fragment>`);
		};
		return mat;
	};
	const grp = new THREE.Group();
	const V = (x, y, z) => new THREE.Vector3(x, y, z);
	const body = new THREE.CatmullRomCurve3([V(0, yb, cz), V(0.002, yb + 0.05, cz - 0.003), V(0.035, yb + 0.076, cz), V(0.095, yb + 0.06, cz + 0.015), V(0.126, yb + 0.006, cz + 0.028)]);
	const taper = (s) => (1 - s) ** 1.1 * 0.88 + 0.12;
	grp.add(new THREE.Mesh(tube(body, 18, 26, (s) => [rx * taper(s) + 0.003, rz * taper(s) + 0.003], 0.05), fuzzy(0xa3121a, 0.22, 0.35)));
	// Fellrand: geschlossener Ring, vorn etwas höher als hinten
	const ring = new THREE.CatmullRomCurve3(Array.from({ length: 16 }, (_, i) => {
		const a = i / 16 * Math.PI * 2;
		return V(Math.cos(a) * (rx + 0.004), yb + Math.sin(a) * 0.008, cz + Math.sin(a) * (rz + 0.004));
	}), true);
	const white = fuzzy(0xf1ede4, 0.14, 0.25);
	grp.add(new THREE.Mesh(tube(ring, 40, 10, () => [0.021, 0.021], 0.22), white));
	const pom = new THREE.SphereGeometry(0.027, 12, 9);
	const pp = pom.getAttribute("position");
	for (let i = 0; i < pp.count; i++) pp.setXYZ(i, ...V(pp.getX(i), pp.getY(i), pp.getZ(i)).multiplyScalar(0.9 + noise(pp.getX(i) * 900, pp.getY(i) * 700 + pp.getZ(i) * 300) * 0.22).toArray());
	pom.computeVertexNormals();
	const pomMesh = new THREE.Mesh(pom, white);
	pomMesh.position.copy(body.getPoint(1)).add(V(0.003, -0.018, 0.003));
	grp.add(pomMesh);
	return grp;
}

export async function createAvatar(THREE, stage, opts) {
	const size = opts.size;
	const base = opts.base; // URL-Pfad zum Ordner model/
	const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
	renderer.setPixelRatio(opts.pixelRatio || 1);
	renderer.setSize(size, size);
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.05;
	renderer.setClearColor(0x000000, 0);
	stage.appendChild(renderer.domElement);

	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(20, 1, 0.05, 10);
	camera.position.set(0, -0.02, 0.98);
	camera.lookAt(0, -0.03, 0);

	// Licht: warmes Hauptlicht, kühles Fülllicht, bläuliches Gegenlicht ("Geist im Spiegel")
	scene.add(new THREE.HemisphereLight(0xdfe6f2, 0x1a1410, 0.5));
	const key = new THREE.DirectionalLight(0xfff1e0, 2.4);
	key.position.set(-0.6, 0.7, 1.0);
	scene.add(key);
	const fill = new THREE.DirectionalLight(0xa8c4ff, 0.7);
	fill.position.set(0.9, 0.1, 0.6);
	scene.add(fill);
	const rimL = new THREE.DirectionalLight(0xb4dcff, 1.0);
	rimL.position.set(-0.8, 0.4, -1.0);
	scene.add(rimL);
	const rimR = new THREE.DirectionalLight(0xb4dcff, 0.7);
	rimR.position.set(0.9, 0.3, -0.9);
	scene.add(rimR);

	const meta = await (await fetch(`${base}/head.json`)).json();
	const bin = await (await fetch(`${base}/head.bin`)).arrayBuffer();
	const f32 = (a, n) => new THREE.BufferAttribute(new Float32Array(bin, a.offset, a.count), n);
	const loader = new THREE.TextureLoader();
	const texCache = {};
	const tex = (name) => {
		if (!texCache[name]) {
			const t = loader.load(`${base}/${name}`);
			t.colorSpace = THREE.SRGBColorSpace;
			t.flipY = false;
			t.anisotropy = 4;
			texCache[name] = t;
		}
		return texCache[name];
	};

	// Nach unten ins Schwarze auslaufen lassen (Schwarz = unsichtbar hinter dem Spiegel)
	const uFade = { value: new THREE.Vector2(meta.cut + 0.02, meta.cut + 0.075) };
	const uGlow = { value: 0 };
	// Haarfarbe dunkel/hell (linear) aus dem Modell, Standard: dunkelbraun
	const uHair = { value: (meta.hairColor || [[0.016, 0.011, 0.008], [0.05, 0.034, 0.024]]).map((c) => new THREE.Vector3(...c)) };
	// Richtung des Hauptlichts im Kamerasystem (die Kamera steht fest) und ein eigenes Glanzlicht für die Augen
	camera.updateMatrixWorld();
	const viewDir = (x, y, z) => new THREE.Vector3(x, y, z).normalize().transformDirection(camera.matrixWorldInverse);
	const uKeyV = { value: viewDir(key.position.x, key.position.y, key.position.z) };
	const uCatchV = { value: viewDir(-0.42, 0.36, 1.0) };
	// skin: Haut des Kopfes (Bart, Haaransatz, Lippen, Poren); sonst nur Ausblenden nach unten
	const patch = (mat, skin) => {
		const beard = skin;
		const lips = skin && !!skin.lips;
		mat.customProgramCacheKey = () => (skin ? `sf-skin${lips ? "-lips" : ""}` : "sf-plain");
		mat.onBeforeCompile = (sh) => {
			sh.uniforms.uFade = uFade;
			sh.uniforms.uGlow = uGlow;
			sh.uniforms.uHair = uHair;
			sh.uniforms.uKeyV = uKeyV;
			sh.uniforms.uScalp = { value: meta.scalpDarken ?? 0.97 };
			sh.uniforms.uLipTint = { value: new THREE.Color(meta.lipTint || "#ffffff") };
			sh.vertexShader = sh.vertexShader
				.replace("#include <common>", `#include <common>\nvarying float vY;\nvarying vec3 vObj;${beard ? "\nattribute float beard;\nattribute float scalp;\nvarying float vBeard;\nvarying float vScalp;" : ""}${lips ? "\nattribute float lips;\nvarying float vLips;" : ""}`)
				.replace("#include <begin_vertex>", `#include <begin_vertex>\nvY = position.y;\nvObj = position;${beard ? "\nvBeard = beard;\nvScalp = scalp;" : ""}${lips ? "\nvLips = lips;" : ""}`);
			sh.fragmentShader = sh.fragmentShader
				.replace("#include <common>", `#include <common>\nuniform vec2 uFade;\nuniform float uGlow;\nuniform vec3 uHair[2];\nuniform float uScalp;\nuniform vec3 uKeyV;\nuniform vec3 uLipTint;\nvarying float vY;\nvarying vec3 vObj;${beard ? "\nvarying float vBeard;\nvarying float vScalp;" : ""}${lips ? "\nvarying float vLips;" : ""}
float h3(vec3 p){ p=fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }`)
				.replace("#include <map_fragment>", `#include <map_fragment>${beard ? `
	// Bart: dunkler Bartschatten mit weicher Struktur, kurze Haare angedeutet
	float density = smoothstep(0.05, 0.9, vBeard);
	vec3 q = vObj*620.0; vec3 i0 = floor(q); vec3 fq = fract(q); fq = fq*fq*(3.0-2.0*fq);
	float n = mix(mix(mix(h3(i0),h3(i0+vec3(1,0,0)),fq.x),mix(h3(i0+vec3(0,1,0)),h3(i0+vec3(1,1,0)),fq.x),fq.y),
	              mix(mix(h3(i0+vec3(0,0,1)),h3(i0+vec3(1,0,1)),fq.x),mix(h3(i0+vec3(0,1,1)),h3(i0+vec3(1,1,1)),fq.x),fq.y),fq.z);
	float b = density * (0.7 + 0.3*n);
	diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06,0.045,0.035), b*0.85);
	// Haaransatz: Kopfhaut unter den Haaren dunkel, feine Struktur
	// zum Rand hin in feine Strähnen aufgelöst statt als gleichmäßiger Schatten
	float sfS = fract(sin(floor(vObj.x * 2600.0) * 12.9898) * 43758.5453);
	float sc = smoothstep(0.12 + sfS * 0.3, 0.7 + sfS * 0.3, vScalp);
	sc = min(1.0, sc + sc * sc * 0.4);
	diffuseColor.rgb = mix(diffuseColor.rgb, mix(uHair[0] * 0.7, uHair[1] * 0.75, sfS * sfS), sc * uScalp);
	// Poren und feine Falten: Helligkeit der Hauttextur als Höhe (kostet keine zweite Textur)
	float sfLum = dot(sampledDiffuseColor.rgb, vec3(0.3, 0.59, 0.11));` : ""}${lips ? "\n\tdiffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * uLipTint, vLips);" : ""}`)
				.replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>${beard ? `
	{
		vec2 dH = vec2(dFdx(sfLum), dFdy(sfLum)) * ${(meta.skinBump ?? 3).toFixed(2)};
		vec3 sX = normalize(dFdx(-vViewPosition));
		vec3 sY = normalize(dFdy(-vViewPosition));
		vec3 r1 = cross(sY, normal);
		vec3 r2 = cross(normal, sX);
		float det = dot(sX, r1);
		normal = normalize(abs(det) * normal - sign(det) * (dH.x * r1 + dH.y * r2));
	}` : ""}`)
				.replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>${beard ? "\n\tfloat scm = smoothstep(0.0, 1.0, vScalp);\n\tmaterial.sheenColor *= 1.0 - scm;\n\tmaterial.specularColor *= 1.0 - scm*0.85;" : ""}`)
				.replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>${beard ? "\n\troughnessFactor = mix(roughnessFactor, 1.0, smoothstep(0.0, 1.0, vScalp));" : ""}${lips ? "\n\troughnessFactor = mix(roughnessFactor, 0.3, vLips);" : ""}`)
				.replace("#include <opaque_fragment>", `${beard ? `
	// Haut lässt Licht durchscheinen: an der Grenze zum Schatten ein warmer, rötlicher Übergang statt harter Kante
	float sfNdl = dot(normal, uKeyV);
	float sfBand = smoothstep(-0.45, 0.05, sfNdl) * (1.0 - smoothstep(0.05, 0.55, sfNdl));
	outgoingLight += diffuseColor.rgb * vec3(0.5, 0.13, 0.07) * sfBand * ${(meta.skinScatter ?? 0.3).toFixed(2)} * (1.0 - smoothstep(0.0, 1.0, vScalp));` : ""}
	#include <opaque_fragment>`)
				.replace("#include <dithering_fragment>", `#include <dithering_fragment>
	float fade = smoothstep(uFade.x, uFade.y, vY - abs(vObj.x)*0.9);
	gl_FragColor.rgb = gl_FragColor.rgb * fade + vec3(0.35,0.6,0.85) * uGlow * fade * 0.08;`);
		};
	};

	// Augen: Schatten des Oberlids, dunklere Augenwinkel und ein Glanzlicht. Ohne sie wirken Augen aufgeklebt.
	// uEye dreht die Lage zurück ins Kopfsystem, damit der Lidschatten beim Blickwechsel am Lid bleibt.
	const patchEye = (mat, uEye, radius) => {
		mat.customProgramCacheKey = () => "sf-eye";
		mat.onBeforeCompile = (sh) => {
			sh.uniforms.uFade = uFade;
			sh.uniforms.uEye = uEye;
			sh.uniforms.uCatchV = uCatchV;
			sh.vertexShader = sh.vertexShader
				.replace("#include <common>", "#include <common>\nuniform mat3 uEye;\nvarying vec3 vEye;")
				.replace("#include <begin_vertex>", `#include <begin_vertex>\nvEye = uEye * position / ${radius.toFixed(5)};`);
			sh.fragmentShader = sh.fragmentShader
				.replace("#include <common>", "#include <common>\nuniform vec3 uCatchV;\nvarying vec3 vEye;")
				.replace("#include <map_fragment>", `#include <map_fragment>
	float sfLid = smoothstep(0.02, 0.62, vEye.y);
	float sfCorner = smoothstep(0.38, 0.95, abs(vEye.x));
	float sfLow = smoothstep(-0.3, -0.8, vEye.y);
	diffuseColor.rgb *= vec3(0.86, 0.8, 0.76) * mix(1.0, 0.3, sfLid) * mix(1.0, 0.5, sfCorner) * mix(1.0, 0.72, sfLow);`)
				.replace("#include <opaque_fragment>", `
	vec3 sfH = normalize(uCatchV + normalize(vViewPosition));
	float sfNh = max(dot(normal, sfH), 0.0);
	outgoingLight += (vec3(1.0, 0.98, 0.95) * pow(sfNh, 900.0) * 2.2 + vec3(0.7, 0.8, 1.0) * pow(sfNh, 90.0) * 0.1) * (1.0 - sfLid);
	#include <opaque_fragment>`);
		};
	};

	// Haarkarten: nach unten ausblenden, Strähnen im Schatten bleiben braun statt schwarz,
	// dazu ein weiches Glanzband quer zur Wuchsrichtung (Haare fallen nach unten)
	const patchHair = (mat) => {
		mat.customProgramCacheKey = () => "sf-hair";
		mat.onBeforeCompile = (sh) => {
			sh.uniforms.uFade = uFade;
			sh.uniforms.uGlow = uGlow;
			sh.uniforms.uKeyV = uKeyV;
			sh.uniforms.uHair = uHair;
			sh.vertexShader = sh.vertexShader
				.replace("#include <common>", "#include <common>\nattribute float fringe;\nvarying float vFringe;\nvarying float vY;\nvarying vec3 vObj;\nvarying vec3 vDown;")
				.replace("#include <begin_vertex>", "#include <begin_vertex>\nvFringe = fringe;\nvY = position.y;\nvObj = position;\nvDown = normalize(normalMatrix * vec3(0.0, -1.0, 0.0));");
			sh.fragmentShader = sh.fragmentShader
				.replace("#include <common>", "#include <common>\nuniform vec2 uFade;\nuniform float uGlow;\nuniform vec3 uKeyV;\nuniform vec3 uHair[2];\nvarying float vFringe;\nvarying float vY;\nvarying vec3 vObj;\nvarying vec3 vDown;")
				.replace("#include <map_fragment>", `#include <map_fragment>
	diffuseColor.a = smoothstep(0.12, 0.85, diffuseColor.a);
	// Haaransatz: feine Strähnen unterschiedlicher Länge statt einer Schnittkante
	float sfS = fract(sin(floor(vObj.x * 2600.0) * 12.9898) * 43758.5453);
	diffuseColor.a *= smoothstep(0.05, 0.6, vFringe * (1.0 + sfS * 1.6));
	if (diffuseColor.a < 0.06) discard;`)
				.replace("#include <opaque_fragment>", `
	vec3 sfT = normalize(vDown - normal * dot(normal, vDown));
	vec3 sfH = normalize(uKeyV + normalize(vViewPosition));
	float sfTh = dot(sfT, sfH);
	float sfStrand = dot(sampledDiffuseColor.rgb, vec3(0.34));
	float sfSpec = pow(sqrt(max(0.0, 1.0 - sfTh * sfTh)), 48.0) * smoothstep(-0.1, 0.5, dot(normal, uKeyV));
	outgoingLight = max(outgoingLight, diffuseColor.rgb * 0.09) + uHair[1] * sfSpec * (0.3 + sfStrand * 3.0) * ${(meta.hairGloss ?? 0.4).toFixed(2)};
	#include <opaque_fragment>`)
				.replace("#include <dithering_fragment>", `#include <dithering_fragment>
	float fade = smoothstep(uFade.x, uFade.y, vY - abs(vObj.x)*0.9);
	gl_FragColor.rgb = gl_FragColor.rgb * fade + vec3(0.35,0.6,0.85) * uGlow * fade * 0.08;`);
		};
	};

	const root = new THREE.Group();
	let rootY = 0;
	const headGrp = new THREE.Group();
	root.add(headGrp);
	scene.add(root);
	const morphMeshes = [];
	const eyes = [];
	// Haarsträhnen: Kajiya-Kay-Beleuchtung (Glanz entlang der Haarrichtung), Kanten per Alpha-to-Coverage
	camera.updateMatrixWorld();
	const toView = (l) => l.position.clone().normalize().transformDirection(camera.matrixWorldInverse);
	const hairLights = [[key, 1.0], [fill, 0.6], [rimL, 1.4], [rimR, 1.1]];
	const strandMat = new THREE.ShaderMaterial({
		side: THREE.DoubleSide,
		uniforms: {
			uL: { value: hairLights.map(([l]) => toView(l)) },
			uC: { value: hairLights.map(([l, k]) => l.color.clone().multiplyScalar(l.intensity * k)) },
			uFade,
			uGlow,
			uHair
		},
		vertexShader: `attribute vec3 tangent; attribute float seed;
			varying vec3 vT; varying vec3 vV; varying vec2 vUv; varying float vSeed; varying float vY; varying float vX;
			void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); vT = normalize(mat3(modelViewMatrix)*tangent); vV = -mv.xyz;
			vUv = uv; vSeed = seed; vY = position.y; vX = position.x; gl_Position = projectionMatrix*mv; }`,
		fragmentShader: `uniform vec3 uL[4]; uniform vec3 uC[4]; uniform vec2 uFade; uniform float uGlow; uniform vec3 uHair[2];
			varying vec3 vT; varying vec3 vV; varying vec2 vUv; varying float vSeed; varying float vY; varying float vX;
			void main(){
				float h = fract(sin(vSeed*91.7)*4375.85);
				vec3 T = normalize(vT + vec3(h-0.5, fract(h*13.1)-0.5, fract(h*7.3)-0.5)*0.35); vec3 V = normalize(vV);
				float t = vUv.x;
				vec3 base = mix(uHair[0], uHair[1], vSeed*vSeed) * mix(0.75, 1.0, smoothstep(0.0, 0.2, t));
				vec3 col = base * 0.35;
				for (int i = 0; i < 3; i++) {
					vec3 L = uL[i];
					float tl = dot(T, L);
					float diff = sqrt(max(0.0, 1.0 - tl*tl));
					vec3 H = normalize(L + V);
					float th = dot(T, H);
					float sth = sqrt(max(0.0, 1.0 - th*th));
					float spec1 = pow(sth, 48.0) * 0.045 * (0.4 + h);
					float spec2 = pow(sth, 8.0) * 0.06;
					col += uC[i] * (base * diff * 0.35 + vec3(0.75,0.6,0.48) * spec1 * 0.45 + base * 2.5 * spec2);
				}
				float across = 1.0 - vUv.y*vUv.y;
				float alpha = smoothstep(0.0, 0.6, across) * (1.0 - smoothstep(0.7, 1.0, t));
				float fade = smoothstep(uFade.x, uFade.y, vY - abs(vX)*0.9);
				col = col*fade + vec3(0.35,0.6,0.85)*uGlow*fade*0.03;
				if (alpha * fade < 0.4) discard;
				gl_FragColor = vec4(col, 1.0);
				#include <tonemapping_fragment>
				#include <colorspace_fragment>
			}`
	});

	// Kurzhaar-Schalen: viele feine, gekämmte Haare werden prozedural gezeichnet
	const shellMat = new THREE.ShaderMaterial({
		side: THREE.FrontSide,
		uniforms: { uL: strandMat.uniforms.uL, uC: strandMat.uniforms.uC, uFade, uGlow, uHair },
		vertexShader: `attribute vec3 tangent;
			varying vec3 vT; varying vec3 vV; varying vec2 vUv; varying vec3 vP; varying vec3 vTo;
			void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); vT = normalize(mat3(modelViewMatrix)*tangent); vTo = tangent; vV = -mv.xyz;
			vUv = uv; vP = position; gl_Position = projectionMatrix*mv; }`,
		fragmentShader: `uniform vec3 uL[4]; uniform vec3 uC[4]; uniform vec2 uFade; uniform float uGlow; uniform vec3 uHair[2];
			varying vec3 vT; varying vec3 vV; varying vec2 vUv; varying vec3 vP; varying vec3 vTo;
			float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
			void main(){
				float f = vUv.x;            // Schicht 0..1 (außen = Haarspitzen)
				float dens = smoothstep(0.2, 0.75, vUv.y);  // am Haaransatz lichter
				vec3 To = normalize(vTo);
				vec3 sd = normalize(cross(To, normalize(vP + vec3(0.0, 0.0, 0.05))));
				vec2 q = vec2(dot(vP, sd) * 2600.0, dot(vP, To) * 300.0);
				q.x += hash(vec2(floor(q.y), 1.7)) * 7.0;  // Reihen gegeneinander versetzen (kein Webmuster)
				q.y += hash(vec2(floor(q.x), 4.2));         // Haarenden versetzt
				vec2 cell = floor(q);
				float h = hash(cell);
				float hx = fract(q.x) - 0.5;
				float lenOk = step(f, 0.35 + 0.65 * h);           // unterschiedlich lange Haare
				float thick = 1.0 - smoothstep(0.18, 0.5, abs(hx) / (1.15 - f));
				float a = lenOk * thick * step(1.0 - dens, hash(cell + 3.1));
				if (f > 0.25 && a < 0.5) discard;
				vec3 T = normalize(vT); vec3 V = normalize(vV);
				vec3 base = mix(uHair[0], uHair[1], h) * mix(0.35, 1.0, f);
				vec3 col = base * 0.35;
				for (int i = 0; i < 3; i++) {
					vec3 L = uL[i];
					float tl = dot(T, L);
					vec3 H = normalize(L + V);
					float th = dot(T, H);
					float sth = sqrt(max(0.0, 1.0 - th*th));
					col += uC[i] * (base * sqrt(max(0.0, 1.0 - tl*tl)) * 0.35 + vec3(0.7,0.58,0.46) * pow(sth, 60.0) * 0.03 * f + base * 2.0 * pow(sth, 10.0) * 0.05);
				}
				// unterste Schicht deckt die Kopfhaut dunkel ab; zum Haaransatz hin löst sie sich in einzelne Haare auf
				if (f <= 0.25 && a < 0.5) {
					if (hash(cell * 1.7 + 0.3) > dens * 1.3) discard;
					col = mix(vec3(0.012,0.009,0.007), col, 0.3);
				}
				float fade = smoothstep(uFade.x, uFade.y, vP.y - abs(vP.x)*0.9);
				gl_FragColor = vec4(col * fade + vec3(0.35,0.6,0.85)*uGlow*fade*0.03, 1.0);
				#include <tonemapping_fragment>
				#include <colorspace_fragment>
			}`
	});

	for (const m of meta.meshes) {
		if (m.kind === "strands" || m.kind === "shell") {
			const g = new THREE.BufferGeometry();
			g.setAttribute("position", f32(m.position, 3));
			g.setAttribute("tangent", f32(m.tangent, 3));
			g.setAttribute("uv", f32(m.uv, 2));
			g.setAttribute("seed", f32(m.seed, 1));
			g.setIndex(new THREE.BufferAttribute(new Uint32Array(bin, m.index.offset, m.index.count), 1));
			const mesh = new THREE.Mesh(g, m.kind === "shell" ? shellMat : strandMat);
			mesh.frustumCulled = false;
			mesh.renderOrder = 3;
			headGrp.add(mesh);
			continue;
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", f32(m.position, 3));
		g.setAttribute("normal", f32(m.normal, 3));
		g.setAttribute("uv", f32(m.uv, 2));
		g.setIndex(new THREE.BufferAttribute(new Uint32Array(bin, m.index.offset, m.index.count), 1));
		if (m.beard) g.setAttribute("beard", f32(m.beard, 1));
		if (m.scalp) g.setAttribute("scalp", f32(m.scalp, 1));
		if (m.lips) g.setAttribute("lips", f32(m.lips, 1));
		if (m.kind === "hair") g.setAttribute("fringe", m.fringe ? f32(m.fringe, 1) : new THREE.BufferAttribute(new Float32Array(g.getAttribute("position").count).fill(1), 1));
		const names = Object.keys(m.morphs);
		if (names.length) {
			g.morphAttributes.position = names.map((n) => f32(m.morphs[n], 3));
			g.morphTargetsRelative = true;
		}
		let mat;
		if (m.kind === "skin") {
			mat = new THREE.MeshPhysicalMaterial({ map: tex(m.map), roughness: 0.52, metalness: 0, color: 0xf2e8e2, sheen: 0.25, sheenColor: new THREE.Color(0xd08a70), sheenRoughness: 0.8, specularIntensity: 0.6 });
		} else if (m.kind === "hair") {
			// Haarkarten: matte, günstige Beleuchtung. Die große Haarfläche wird mehrfach übermalt,
			// ein aufwendiges Material kostet auf dem Pi 4 mehrere Bilder pro Sekunde
			// Ohne harte Alpha-Schwelle: die Kantenglättung (MSAA) macht aus dem weichen Texturrand einen weichen Haaransatz
			mat = new THREE.MeshLambertMaterial({ map: tex(m.map), alphaToCoverage: true, side: THREE.DoubleSide, color: new THREE.Color(meta.cardColor || "#6e625a") });
		} else if (m.kind === "alpha" && m.name === "Lashes") {
			// Wimpern unbeleuchtet dunkel: beleuchtet fangen sie das bläuliche Gegenlicht und wirken hell
			mat = new THREE.MeshBasicMaterial({ map: tex(m.map), transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide, color: 0x2a1f1a });
		} else if (m.kind === "alpha") {
			mat = new THREE.MeshLambertMaterial({ map: tex(m.map), transparent: true, depthWrite: false, side: THREE.DoubleSide, color: 0x6a5f57 });
		} else if (m.kind === "eye") {
			// matt beleuchtet, das Glanzlicht kommt aus patchEye: sonst spiegeln dunkle Augen das blaue Gegenlicht
			mat = new THREE.MeshLambertMaterial({ map: tex(m.map) });
		} else {
			// Zähne und Zunge matt und warm getönt: der Mundraum liegt im Schatten und soll das blaue Gegenlicht nicht spiegeln
			mat = new THREE.MeshLambertMaterial({ map: tex(m.map), color: m.name === "Teeth" ? 0xe2d0b6 : 0x6e4648 });
		}
		if (m.kind === "eye") {
			const c = new THREE.Vector3(...m.center);
			const pa = g.getAttribute("position");
			let r = 0;
			for (let i = 0; i < pa.count; i++) r = Math.max(r, c.distanceTo(new THREE.Vector3().fromBufferAttribute(pa, i)));
			mat.userData.uEye = { value: new THREE.Matrix3() };
			patchEye(mat, mat.userData.uEye, r);
		} else if (m.kind === "hair") {
			patchHair(mat);
		} else {
			patch(mat, m.kind === "skin" && m.beard ? m : null);
		}
		const mesh = new THREE.Mesh(g, mat);
		if (m.kind === "alpha") mesh.renderOrder = 2;
		if (m.kind === "hair") mesh.renderOrder = 3;
		if (names.length) {
			mesh.morphTargetDictionary = Object.fromEntries(names.map((n, i) => [n, i]));
			mesh.morphTargetInfluences = names.map(() => 0);
			morphMeshes.push(mesh);
		}
		if (m.center) {
			// Auge um seinen Mittelpunkt drehbar machen
			const c = new THREE.Vector3(...m.center);
			g.translate(-c.x, -c.y, -c.z);
			const pivot = new THREE.Group();
			pivot.position.copy(c);
			pivot.add(mesh);
			pivot.userData = { uEye: mat.userData.uEye, inward: -Math.sign(c.x) };
			headGrp.add(pivot);
			eyes.push(pivot);
		} else {
			headGrp.add(mesh);
		}
	}
	// Drehpunkt des Kopfes etwa im Hals
	headGrp.position.set(0, 0.08, 0.02);
	headGrp.children.forEach((c) => c.position.add(new THREE.Vector3(0, -0.08, -0.02)));

	// Zubehör: "santa" = Weihnachtsmütze, "" = nichts. Die Mütze entsteht erst, wenn sie gebraucht wird.
	let hat = null;
	const setAccessory = (name) => {
		const on = name === "santa";
		if (on && !hat) {
			const pts = meta.meshes.filter((m) => ["Head", "Hair", "Strands"].includes(m.name)).map((m) => new Float32Array(bin, m.position.offset, m.position.count));
			hat = santaHat(THREE, pts);
			hat.position.set(0, -0.08, -0.02);
			headGrp.add(hat);
		}
		if (hat) hat.visible = on;
		// mit Mütze etwas kleiner und tiefer, damit der Zipfel ins Bild passt
		root.scale.setScalar(on ? 0.84 : 1);
		rootY = on ? -0.02 : 0;
	};
	setAccessory(opts.accessory || "");

	const weights = {};
	const apply = () => {
		for (const mesh of morphMeshes) {
			const d = mesh.morphTargetDictionary;
			for (const n in d) mesh.morphTargetInfluences[d[n]] = Math.min(1.2, weights[n] || 0);
		}
	};

	return {
		renderer,
		scene,
		setAccessory,
		update(f) {
			for (const k in weights) weights[k] = 0;
			const add = (set, s) => { for (const k in set) weights[k] = (weights[k] || 0) + set[k] * s; };
			add(f.emo, 1);
			add(f.viseme, 1);
			// Lider: Blinzeln / Zwinkern
			weights["eye-left-closure"] = Math.max(weights["eye-left-closure"] || 0, 1 - f.lid);
			weights["eye-right-closure"] = Math.max(weights["eye-right-closure"] || 0, 1 - f.lid * f.winkR);
			apply();
			for (const e of eyes) {
				// beide Augen leicht nach innen: sie fixieren den Betrachter, parallel wirkt der Blick starr
				e.rotation.set(f.lookY * 0.32, f.lookX * 0.42 + e.userData.inward * 0.035, 0);
				e.updateMatrix();
				e.userData.uEye.value.setFromMatrix4(e.matrix);
			}
			headGrp.rotation.set(f.headRot.x, f.headRot.y, f.headRot.z);
			root.position.y = f.bob + rootY;
			uGlow.value = f.glow;
			renderer.render(scene, camera);
		},
		// Grafikspeicher freigeben (Wechsel der Figur): Geometrien, Materialien, Texturen, WebGL-Kontext
		dispose() {
			scene.traverse((o) => {
				if (o.geometry) o.geometry.dispose();
				for (const m of [].concat(o.material || [])) {
					for (const v of Object.values(m)) if (v && v.isTexture) v.dispose();
					m.dispose();
				}
			});
			renderer.dispose();
			renderer.forceContextLoss();
			renderer.domElement.remove();
		}
	};
}
