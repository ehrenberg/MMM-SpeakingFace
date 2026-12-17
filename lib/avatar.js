/* Spiegelgeist – realistischer Kopf (eigenes Modell aus CC0-Daten von MakeHuman)
 * createAvatar(THREE, stage, {size, base}) -> { update(frame), dispose() }
 * frame: { t, open, width, round, viseme:{…}, emo:{…}, lookX, lookY, lid, winkR, glow, headRot:{x,y,z}, bob, shown }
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
	verschmitzt: { "mouth-corner-puller": 0.45, "eyebrows-left-up": 0.5, "eye-right-slit": 0.35, "eyebrows-right-down": 0.2 },
	ueberrascht: { "eyebrows-left-up": 0.85, "eyebrows-right-up": 0.85, "eye-left-opened-up": 0.6, "eye-right-opened-up": 0.6, "mouth-open": 0.12 },
	nachdenklich: { "eyebrows-left-down": 0.3, "eyebrows-right-inner-up": 0.35, "mouth-compression": 0.3, "eye-left-slit": 0.15, "eye-right-slit": 0.15 },
	besorgt: { "eyebrows-left-inner-up": 0.85, "eyebrows-right-inner-up": 0.85, "mouth-depression": 0.3, "mouth-compression": 0.15 },
	traurig: { "eyebrows-left-inner-up": 0.9, "eyebrows-right-inner-up": 0.9, "mouth-depression": 0.65, "eye-left-slit": 0.2, "eye-right-slit": 0.2 }
};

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
	const patch = (mat, beard) => {
		mat.customProgramCacheKey = () => (beard ? "sf-beard" : "sf-plain");
		mat.onBeforeCompile = (sh) => {
			sh.uniforms.uFade = uFade;
			sh.uniforms.uGlow = uGlow;
			sh.uniforms.uHair = uHair;
			sh.uniforms.uScalp = { value: meta.scalpDarken ?? 0.97 };
			sh.vertexShader = sh.vertexShader
				.replace("#include <common>", `#include <common>\nvarying float vY;\nvarying vec3 vObj;${beard ? "\nattribute float beard;\nattribute float scalp;\nvarying float vBeard;\nvarying float vScalp;" : ""}`)
				.replace("#include <begin_vertex>", `#include <begin_vertex>\nvY = position.y;\nvObj = position;${beard ? "\nvBeard = beard;\nvScalp = scalp;" : ""}`);
			sh.fragmentShader = sh.fragmentShader
				.replace("#include <common>", `#include <common>\nuniform vec2 uFade;\nuniform float uGlow;\nuniform vec3 uHair[2];\nuniform float uScalp;\nvarying float vY;\nvarying vec3 vObj;${beard ? "\nvarying float vBeard;\nvarying float vScalp;" : ""}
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
	float sc = smoothstep(0.0, 1.0, vScalp);
	diffuseColor.rgb = mix(diffuseColor.rgb, uHair[0] * 0.8, sc * uScalp);` : ""}`)
				.replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>${beard ? "\n\tfloat scm = smoothstep(0.0, 1.0, vScalp);\n\tmaterial.sheenColor *= 1.0 - scm;\n\tmaterial.specularColor *= 1.0 - scm*0.85;" : ""}`)
				.replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>${beard ? "\n\troughnessFactor = mix(roughnessFactor, 1.0, smoothstep(0.0, 1.0, vScalp));" : ""}`)
				.replace("#include <dithering_fragment>", `#include <dithering_fragment>
	float fade = smoothstep(uFade.x, uFade.y, vY - abs(vObj.x)*0.9);
	gl_FragColor.rgb = gl_FragColor.rgb * fade + vec3(0.35,0.6,0.85) * uGlow * fade * 0.08;`);
		};
	};

	const root = new THREE.Group();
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
				// unterste Schicht deckt die Kopfhaut (dunkel, je nach Dichte)
				if (f <= 0.25 && a < 0.5) col = mix(vec3(0.012,0.009,0.007), col, 0.3) * dens + vec3(0.0);
				if (f <= 0.25 && a < 0.5 && dens < 0.05) discard;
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
			mat = new THREE.MeshLambertMaterial({ map: tex(m.map), alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide, color: new THREE.Color(meta.cardColor || "#6e625a") });
		} else if (m.kind === "alpha") {
			mat = new THREE.MeshStandardMaterial({ map: tex(m.map), roughness: 0.8, transparent: true, depthWrite: false, side: THREE.DoubleSide, color: 0x60564f });
		} else if (m.kind === "eye") {
			mat = new THREE.MeshStandardMaterial({ map: tex(m.map), roughness: 0.12, metalness: 0 });
		} else {
			mat = new THREE.MeshStandardMaterial({ map: tex(m.map), roughness: 0.45, color: m.name === "Teeth" ? 0xe0d6c8 : 0xa08080 });
		}
		patch(mat, !!m.beard);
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
			headGrp.add(pivot);
			eyes.push(pivot);
		} else {
			headGrp.add(mesh);
		}
	}
	// Drehpunkt des Kopfes etwa im Hals
	headGrp.position.set(0, 0.08, 0.02);
	headGrp.children.forEach((c) => c.position.add(new THREE.Vector3(0, -0.08, -0.02)));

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
		update(f) {
			for (const k in weights) weights[k] = 0;
			const add = (set, s) => { for (const k in set) weights[k] = (weights[k] || 0) + set[k] * s; };
			add(f.emo, 1);
			add(f.viseme, 1);
			// Lider: Blinzeln / Zwinkern
			weights["eye-left-closure"] = Math.max(weights["eye-left-closure"] || 0, 1 - f.lid);
			weights["eye-right-closure"] = Math.max(weights["eye-right-closure"] || 0, 1 - f.lid * f.winkR);
			apply();
			eyes.forEach((e) => { e.rotation.set(-f.lookY * 0.32, f.lookX * 0.42, 0); });
			headGrp.rotation.set(f.headRot.x, f.headRot.y, f.headRot.z);
			root.position.y = f.bob;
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
