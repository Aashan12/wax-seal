// ============================================================
//  WAX SEAL STUDIO — Three.js Photorealistic Rendering Engine
// ============================================================
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// ────────────────────────────────────────────────────────────
//  CONSTANTS
// ────────────────────────────────────────────────────────────
const SEAL_RADIUS      = 2.5;    // Outer wax disc radius
const INNER_RADIUS     = 1.95;   // Inner stamp impression radius
const BASE_DEPTH       = 0.28;   // Wax disc thickness (extrude depth)
const INNER_DEPTH      = 0.06;   // Inner platform added height
const BASE_BEVEL_T     = 0.045;  // Base bevel thickness
const BASE_BEVEL_S     = 0.07;   // Base bevel size (in-plane)
const INNER_BEVEL_T    = 0.018;  // Inner bevel thickness
const INNER_BEVEL_S    = 0.025;  // Inner bevel size
const RING_TUBE        = 0.032;  // Border ring tube cross-section
const TEXT_FONT_PX     = 72;     // Internal font rasterization size
const RELIEF_MAP_SIZE  = 512;    // Canvas mask resolution for wax-fused lettering
const SURFACE_RINGS    = 118;    // Inner face radial subdivisions
const SURFACE_SEGMENTS = 288;    // Inner face angular subdivisions

// Z-layer positions (before group rotation)
const Z_BASE_TOP       = BASE_DEPTH + BASE_BEVEL_T;
const Z_INNER_TOP      = Z_BASE_TOP + INNER_DEPTH + INNER_BEVEL_T;

// ────────────────────────────────────────────────────────────
//  STATE
// ────────────────────────────────────────────────────────────
const state = {
    text:        'A&N',
    fontName:    'GreatVibes-Regular',
    fontSize:    50,          // slider value 20–90
    fontSize:    78,
    color:       '#8B1A1A',
    shape:       'circle',
    embossDepth: 3,           // slider 1–8, mapped to real depth
    embossDepth: 5,
    borderStyle: 'double',
    finish:      'semi-gloss',
};

// ────────────────────────────────────────────────────────────
//  GLOBALS
// ────────────────────────────────────────────────────────────
let renderer, scene, camera, controls;
let sealGroup      = null;
let shadowMesh     = null;
let waxMaterial    = null;
let normalMapTex   = null;
let envMap         = null;
const fontCache    = {};
let currentFont    = null;
let rebuildTimer   = null;

// Font file map
const FONT_FILES = {
    'GreatVibes-Regular':           'fonts/GreatVibes-Regular.ttf',
    'PinyonScript-Regular':         'fonts/PinyonScript-Regular.ttf',
    'Allura-Regular':               'fonts/Allura-Regular.ttf',
    'AlexBrush-Regular':            'fonts/AlexBrush-Regular.ttf',
    'MonsieurLaDoulaise-Regular':   'fonts/MonsieurLaDoulaise-Regular.ttf',
    'VIVALDII':                     'fonts/VIVALDII.TTF',
};

// ────────────────────────────────────────────────────────────
//  INITIALIZATION
// ────────────────────────────────────────────────────────────
async function init() {
    createRenderer();
    createCamera();
    createEnvironment();
    createLighting();
    createOrbitControls();
    createShadow();
    createWaxMaterial();

    // Load initial font, then build
    try {
        currentFont = await loadFont(state.fontName);
    } catch (err) {
        console.error('Font load failed:', err);
    }

    rebuildSeal();
    hideLoading();
    bindUI();
    animate();
    onResize();
    window.addEventListener('resize', onResize);
}

// ────────────────────────────────────────────────────────────
//  RENDERER
// ────────────────────────────────────────────────────────────
function createRenderer() {
    const canvas = document.getElementById('seal-canvas');
    renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true, // needed for PNG export
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping      = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    scene = new THREE.Scene();
    // Transparent background (CSS shows through)
}

// ────────────────────────────────────────────────────────────
//  CAMERA
// ────────────────────────────────────────────────────────────
function createCamera() {
    const frust = 6.05;
    camera = new THREE.OrthographicCamera(
        -frust / 2, frust / 2,
         frust / 2, -frust / 2,
        0.1, 100
    );
    // Looking down at seal laid flat on XZ plane (Y-up)
    camera.position.set(0, 15, 0.01);
    camera.lookAt(0, 0, 0);
}

// ────────────────────────────────────────────────────────────
//  ENVIRONMENT MAP (subtle studio reflections for PBR)
// ────────────────────────────────────────────────────────────
function createEnvironment() {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileCubemapShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0xd8d0c8);

    // Soft studio lights in the environment
    const l1 = new THREE.PointLight(0xfff8f0, 300, 0);
    l1.position.set(8, 12, 8);
    envScene.add(l1);

    const l2 = new THREE.PointLight(0xf0f0ff, 150, 0);
    l2.position.set(-10, 8, -6);
    envScene.add(l2);

    const l3 = new THREE.PointLight(0xfff0e0, 80, 0);
    l3.position.set(0, -5, 10);
    envScene.add(l3);

    envMap = pmrem.fromScene(envScene, 0.04).texture;
    scene.environment = envMap;

    pmrem.dispose();
    envScene.traverse(c => { if (c.dispose) c.dispose(); });
}

// ────────────────────────────────────────────────────────────
//  LIGHTING (creates emboss shadows on text)
// ────────────────────────────────────────────────────────────
function createLighting() {
    // Main light — top-left → shadows on bottom-right of embossed features
    const main = new THREE.DirectionalLight(0xfff8f0, 5.0);
    main.position.set(-6, 12, 5);
    scene.add(main);

    // Fill light — opposite side, softer
    const fill = new THREE.DirectionalLight(0xf0f0ff, 0.55);
    fill.position.set(4, 8, -3);
    scene.add(fill);

    // Rim / back light — subtle edge highlight
    const rim = new THREE.DirectionalLight(0xfff0e0, 0.85);
    rim.position.set(0, 6, -8);
    scene.add(rim);

    // Ambient — prevent pitch-black shadows
    scene.add(new THREE.AmbientLight(0xffffff, 0.25));

    // Hemisphere — subtle sky/ground color variation
    scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3028, 0.16));
}

// ────────────────────────────────────────────────────────────
//  ORBIT CONTROLS
// ────────────────────────────────────────────────────────────
function createOrbitControls() {
    controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0, 0);
    controls.enableRotate  = true;
    controls.enableZoom    = true;
    controls.enablePan     = false;
    controls.minZoom       = 0.6;
    controls.maxZoom       = 2.5;
    controls.minPolarAngle = 0;
    controls.maxPolarAngle = Math.PI / 3;  // Max 60° tilt
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.update();

    // Double-click resets view
    renderer.domElement.addEventListener('dblclick', () => {
        controls.reset();
    });
}

// ────────────────────────────────────────────────────────────
//  DROP SHADOW (soft circle under the seal)
// ────────────────────────────────────────────────────────────
function createShadow() {
    const size = 128;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(size/2, size/2, 0, size/2, size/2, size/2);
    g.addColorStop(0,   'rgba(0,0,0,0.22)');
    g.addColorStop(0.6, 'rgba(0,0,0,0.08)');
    g.addColorStop(1,   'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(c);
    const geo = new THREE.PlaneGeometry(7.5, 7.5);
    const mat = new THREE.MeshBasicMaterial({
        map: tex, transparent: true, depthWrite: false,
    });
    shadowMesh = new THREE.Mesh(geo, mat);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.y = -0.02;
    scene.add(shadowMesh);
}

// ────────────────────────────────────────────────────────────
//  PROCEDURAL WAX NORMAL MAP (surface grain / imperfections)
// ────────────────────────────────────────────────────────────
function generateWaxNormalMap(size = 256) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');

    // Multi-octave value noise for wax grain
    const heightMap = new Float32Array(size * size);

    for (let oct = 0; oct < 4; oct++) {
        const freq    = Math.pow(2, oct + 2);
        const amp     = 1.0 / Math.pow(2, oct);
        const gridN   = freq + 1;
        const grid    = new Float32Array(gridN * gridN);
        for (let i = 0; i < grid.length; i++) grid[i] = Math.random();

        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const gx = (x / size) * freq;
                const gy = (y / size) * freq;
                const x0 = Math.floor(gx), y0 = Math.floor(gy);
                const fx = gx - x0, fy = gy - y0;
                // Smoothstep
                const sx = fx * fx * (3 - 2 * fx);
                const sy = fy * fy * (3 - 2 * fy);
                const v00 = grid[y0 * gridN + x0];
                const v10 = grid[y0 * gridN + x0 + 1];
                const v01 = grid[(y0 + 1) * gridN + x0];
                const v11 = grid[(y0 + 1) * gridN + x0 + 1];
                const v = (v00 * (1 - sx) + v10 * sx) * (1 - sy)
                        + (v01 * (1 - sx) + v11 * sx) * sy;
                heightMap[y * size + x] += v * amp;
            }
        }
    }

    // Convert heightmap → normal map
    const imgData = ctx.createImageData(size, size);
    const d = imgData.data;
    const strength = 1.5;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const i = (y * size + x) * 4;
            const L = heightMap[y * size + ((x - 1 + size) % size)];
            const R = heightMap[y * size + ((x + 1) % size)];
            const U = heightMap[((y - 1 + size) % size) * size + x];
            const D = heightMap[((y + 1) % size) * size + x];
            d[i]     = Math.min(255, Math.max(0, 128 + (L - R) * strength * 128));
            d[i + 1] = Math.min(255, Math.max(0, 128 + (U - D) * strength * 128));
            d[i + 2] = 255;
            d[i + 3] = 255;
        }
    }
    ctx.putImageData(imgData, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    return tex;
}

// ────────────────────────────────────────────────────────────
//  WAX MATERIAL (MeshPhysicalMaterial — shared across ALL)
// ────────────────────────────────────────────────────────────
function createWaxMaterial() {
    normalMapTex = generateWaxNormalMap();
    const baseColor = new THREE.Color(state.color);

    waxMaterial = new THREE.MeshPhysicalMaterial({
        color:              baseColor,
        roughness:          0.36,
        metalness:          0.0,
        clearcoat:          0.34,
        clearcoatRoughness: 0.38,
        sheen:              1.0,
        sheenRoughness:     0.35,
        sheenColor:         baseColor.clone().offsetHSL(0, -0.05, 0.12),
        normalMap:          normalMapTex,
        normalScale:        new THREE.Vector2(0.13, 0.13),
        envMapIntensity:    0.70,
    });
}

function updateMaterialColor(hex) {
    state.color = hex;
    const c = new THREE.Color(hex);
    waxMaterial.color.copy(c);
    waxMaterial.sheenColor.copy(c.clone().offsetHSL(0, -0.05, 0.12));
}

function updateMaterialFinish(finish) {
    state.finish = finish;
    switch (finish) {
        case 'matte':
            waxMaterial.roughness          = 0.72;
            waxMaterial.clearcoat          = 0.04;
            waxMaterial.clearcoatRoughness = 0.9;
            waxMaterial.sheen              = 0.4;
            break;
        case 'semi-gloss':
            waxMaterial.roughness          = 0.36;
            waxMaterial.clearcoat          = 0.34;
            waxMaterial.clearcoatRoughness = 0.38;
            waxMaterial.sheen              = 1.0;
            break;
        case 'glossy':
            waxMaterial.roughness          = 0.14;
            waxMaterial.clearcoat          = 0.65;
            waxMaterial.clearcoatRoughness = 0.15;
            waxMaterial.sheen              = 1.5;
            break;
    }
}

// ────────────────────────────────────────────────────────────
//  FONT LOADING (opentype.js)
// ────────────────────────────────────────────────────────────
async function loadFont(name) {
    if (fontCache[name]) return fontCache[name];
    const url = FONT_FILES[name];
    if (!url) throw new Error('Unknown font: ' + name);
    const res = await fetch(url);
    if (!res.ok) throw new Error('Failed to fetch ' + url);
    const buf = await res.arrayBuffer();
    const font = opentype.parse(buf);
    fontCache[name] = font;
    return font;
}

// ────────────────────────────────────────────────────────────
//  ORGANIC EDGE SHAPES
// ────────────────────────────────────────────────────────────

/** Create a circle with organic wax-drip edge irregularity */
function createOrganicCircle(radius, segs = 128) {
    const shape = new THREE.Shape();

    // Pre-defined lobe positions for wax-drip protrusions
    const lobes = [
        { a: 0.7,  s: 0.10, w: 0.35 },
        { a: 2.1,  s: 0.07, w: 0.28 },
        { a: 3.6,  s: 0.12, w: 0.40 },
        { a: 5.0,  s: 0.06, w: 0.22 },
        { a: 5.8,  s: 0.08, w: 0.30 },
    ];

    for (let i = 0; i <= segs; i++) {
        const t = (i / segs) * Math.PI * 2;
        let r = radius;

        // Multi-frequency waviness
        r += radius * 0.018 * Math.sin(t * 5 + 1.2);
        r += radius * 0.012 * Math.sin(t * 7 + 3.4);
        r += radius * 0.008 * Math.sin(t * 11 + 5.6);
        r += radius * 0.005 * Math.sin(t * 17 + 0.3);

        // Wax drip lobes
        for (const lb of lobes) {
            const d = Math.abs(t - lb.a);
            const wd = Math.min(d, Math.PI * 2 - d);
            if (wd < lb.w) {
                const f = 1 - wd / lb.w;
                r += radius * lb.s * f * f * (3 - 2 * f); // smoothstep
            }
        }

        const x = Math.cos(t) * r;
        const y = Math.sin(t) * r;
        if (i === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
    }
    return shape;
}

/** Create an oval with organic edge */
function createOrganicOval(rx, ry, segs = 128) {
    const shape = new THREE.Shape();
    for (let i = 0; i <= segs; i++) {
        const t = (i / segs) * Math.PI * 2;
        let dr = 1;
        dr += 0.020 * Math.sin(t * 5 + 1.2);
        dr += 0.014 * Math.sin(t * 7 + 3.4);
        dr += 0.008 * Math.sin(t * 11 + 5.6);
        // Add 2 lobes
        const d1 = Math.min(Math.abs(t - 1.5), Math.PI * 2 - Math.abs(t - 1.5));
        if (d1 < 0.35) dr += 0.08 * Math.pow(1 - d1 / 0.35, 2);
        const d2 = Math.min(Math.abs(t - 4.3), Math.PI * 2 - Math.abs(t - 4.3));
        if (d2 < 0.30) dr += 0.06 * Math.pow(1 - d2 / 0.30, 2);

        const x = Math.cos(t) * rx * dr;
        const y = Math.sin(t) * ry * dr;
        if (i === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
    }
    return shape;
}

/** Create a hexagon with organic edge */
function createOrganicHexagon(radius, segs = 128) {
    const shape = new THREE.Shape();
    for (let i = 0; i <= segs; i++) {
        const t = (i / segs) * Math.PI * 2;
        // Hexagonal radius modulation
        const sector = ((t + Math.PI / 6) % (Math.PI / 3)) - Math.PI / 6;
        let r = radius * 0.93 / Math.cos(sector);
        // Smooth the corners
        r = radius * 0.15 + r * 0.85;
        // Organic waviness
        r += radius * 0.015 * Math.sin(t * 7 + 1.2);
        r += radius * 0.010 * Math.sin(t * 11 + 3.8);
        // One lobe
        const d = Math.min(Math.abs(t - 2.5), Math.PI * 2 - Math.abs(t - 2.5));
        if (d < 0.30) r += radius * 0.06 * Math.pow(1 - d / 0.30, 2);

        const x = Math.cos(t) * r;
        const y = Math.sin(t) * r;
        if (i === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
    }
    return shape;
}

// ────────────────────────────────────────────────────────────
//  GEOMETRY BUILDERS
// ────────────────────────────────────────────────────────────

function organicEdgeScale(theta) {
    const lobes = [
        { a: 0.22, s: 0.026, w: 0.42 },
        { a: 1.38, s: 0.034, w: 0.36 },
        { a: 2.72, s: 0.020, w: 0.30 },
        { a: 3.55, s: 0.042, w: 0.44 },
        { a: 4.74, s: 0.030, w: 0.34 },
        { a: 5.62, s: 0.024, w: 0.32 },
    ];

    let scale = 1;
    scale += 0.012 * Math.sin(theta * 3.0 + 0.30);
    scale += 0.010 * Math.sin(theta * 5.0 + 1.80);
    scale += 0.005 * Math.sin(theta * 9.0 + 2.35);
    scale += 0.003 * Math.sin(theta * 17.0 + 0.70);

    for (const lobe of lobes) {
        const delta = Math.abs(theta - lobe.a);
        const wrapped = Math.min(delta, Math.PI * 2 - delta);
        if (wrapped < lobe.w) {
            const t = 1 - wrapped / lobe.w;
            scale += lobe.s * t * t * (3 - 2 * t);
        }
    }

    return scale;
}

function waxProfileHeight(fraction, theta) {
    const centerDish = -0.028 * Math.exp(-Math.pow(fraction / 0.60, 2));
    const raisedOuterLip = 0.175 * Math.exp(-Math.pow((fraction - 0.925) / 0.088, 2));
    const innerShoulder = 0.028 * Math.exp(-Math.pow((fraction - 0.755) / 0.055, 2));
    const softCenterDome = 0.018 * Math.max(0, 1 - fraction * fraction);
    const edgeSettle = -0.030 * smoothstep(0.955, 1.0, fraction);
    const flow = 0.007 * waxSurfaceNoise(Math.cos(theta) * fraction * 2.4, Math.sin(theta) * fraction * 2.4);

    return Z_INNER_TOP - 0.006 +
        centerDish +
        raisedOuterLip +
        innerShoulder +
        softCenterDome +
        edgeSettle +
        flow * (0.35 + 0.65 * fraction);
}

function waxPoint(theta, fraction, shapeType, sideInset = 0) {
    const organic = organicEdgeScale(theta);
    let radius = SEAL_RADIUS * organic * (1 - sideInset);
    let xScale = 1;
    let yScale = 1;

    if (shapeType === 'oval') {
        xScale = 1.08;
        yScale = 0.80;
    } else if (shapeType === 'hexagon') {
        const sector = ((theta + Math.PI / 6) % (Math.PI / 3)) - Math.PI / 6;
        const hexRadius = 0.90 / Math.max(Math.cos(sector), 0.55);
        radius *= 0.18 + hexRadius * 0.82;
    }

    return {
        x: Math.cos(theta) * radius * fraction * xScale,
        y: Math.sin(theta) * radius * fraction * yScale,
    };
}

/** Thick melted wax body with a raised lip and rounded outer wall. */
function buildBaseDisc(shapeType) {
    const radialRings = 112;
    const edgeSegments = 300;
    const sideRings = 12;
    const vertices = [];
    const uvs = [];
    const indices = [];

    function addVertex(x, y, z) {
        vertices.push(x, y, z);
        uvs.push(x / (SEAL_RADIUS * 2.35) + 0.5, y / (SEAL_RADIUS * 2.35) + 0.5);
        return vertices.length / 3 - 1;
    }

    const center = addVertex(0, 0, waxProfileHeight(0, 0));

    for (let ri = 1; ri <= radialRings; ri++) {
        const fraction = ri / radialRings;
        for (let si = 0; si < edgeSegments; si++) {
            const theta = (si / edgeSegments) * Math.PI * 2;
            const p = waxPoint(theta, fraction, shapeType);
            addVertex(p.x, p.y, waxProfileHeight(fraction, theta));
        }
    }

    const ringStart = (ringIndex) => 1 + (ringIndex - 1) * edgeSegments;

    for (let si = 0; si < edgeSegments; si++) {
        const next = (si + 1) % edgeSegments;
        indices.push(center, ringStart(1) + si, ringStart(1) + next);
    }

    for (let ri = 2; ri <= radialRings; ri++) {
        const prev = ringStart(ri - 1);
        const curr = ringStart(ri);
        for (let si = 0; si < edgeSegments; si++) {
            const next = (si + 1) % edgeSegments;
            indices.push(prev + si, curr + si, curr + next, prev + si, curr + next, prev + next);
        }
    }

    const topOuter = ringStart(radialRings);
    let previousSideStart = topOuter;

    for (let sr = 1; sr <= sideRings; sr++) {
        const t = sr / sideRings;
        const rounded = t * t * (3 - 2 * t);
        const inset = 0.035 + rounded * 0.075;
        const zDrop = 0.09 + rounded * 0.40;
        const sideStart = vertices.length / 3;

        for (let si = 0; si < edgeSegments; si++) {
            const theta = (si / edgeSegments) * Math.PI * 2;
            const p = waxPoint(theta, 1, shapeType, inset);
            const z = waxProfileHeight(1, theta) - zDrop;
            addVertex(p.x, p.y, z);
        }

        for (let si = 0; si < edgeSegments; si++) {
            const next = (si + 1) % edgeSegments;
            indices.push(
                previousSideStart + si,
                sideStart + si,
                sideStart + next,
                previousSideStart + si,
                sideStart + next,
                previousSideStart + next
            );
        }

        previousSideStart = sideStart;
    }

    const bottomCenter = addVertex(0, 0, -0.060);
    for (let si = 0; si < edgeSegments; si++) {
        const next = (si + 1) % edgeSegments;
        indices.push(bottomCenter, previousSideStart + next, previousSideStart + si);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    return new THREE.Mesh(geo, waxMaterial);
}

/** Inner platform (stamped impression area) */
function buildInnerPlatform() {
    const shape = new THREE.Shape();
    shape.absarc(0, 0, INNER_RADIUS, 0, Math.PI * 2, false);

    const geo = new THREE.ExtrudeGeometry(shape, {
        depth:          INNER_DEPTH,
        bevelEnabled:   true,
        bevelThickness: INNER_BEVEL_T,
        bevelSize:      INNER_BEVEL_S,
        bevelOffset:    0,
        bevelSegments:  4,
    });

    const mesh = new THREE.Mesh(geo, waxMaterial);
    mesh.position.z = Z_BASE_TOP - 0.01; // Slightly below base top for seamless join
    return mesh;
}

/** Border rings */
function buildBorderRings(style) {
    const meshes = [];
    if (style === 'none') return meshes;

    const ringZ = Z_INNER_TOP + 0.005;

    const makeRing = (radius, tube) => {
        const geo = new THREE.TorusGeometry(radius, tube, 12, 100);
        const mesh = new THREE.Mesh(geo, waxMaterial);
        // Torus is in XY plane by default → needs no rotation since we rotate the whole group later
        mesh.position.z = ringZ;
        return mesh;
    };

    switch (style) {
        case 'single':
            meshes.push(makeRing(INNER_RADIUS, RING_TUBE));
            break;
        case 'double':
            meshes.push(makeRing(INNER_RADIUS,        RING_TUBE));
            meshes.push(makeRing(INNER_RADIUS - 0.12,  RING_TUBE * 0.7));
            break;
        case 'triple':
            meshes.push(makeRing(INNER_RADIUS,        RING_TUBE));
            meshes.push(makeRing(INNER_RADIUS - 0.10,  RING_TUBE * 0.7));
            meshes.push(makeRing(INNER_RADIUS - 0.20,  RING_TUBE * 0.5));
            break;
    }
    return meshes;
}

// ────────────────────────────────────────────────────────────
//  TEXT MESH (opentype → THREE.ShapePath → ExtrudeGeometry)
// ────────────────────────────────────────────────────────────
function clamp01(value) {
    return Math.min(1, Math.max(0, value));
}

function smoothstep(edge0, edge1, value) {
    const t = clamp01((value - edge0) / Math.max(edge1 - edge0, 1e-6));
    return t * t * (3 - 2 * t);
}

function fract(value) {
    return value - Math.floor(value);
}

function hash2(x, y) {
    return fract(Math.sin(x * 127.1 + y * 311.7 + 9821.0) * 43758.5453123);
}

function valueNoise2D(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);

    const a = hash2(ix,     iy);
    const b = hash2(ix + 1, iy);
    const c = hash2(ix,     iy + 1);
    const d = hash2(ix + 1, iy + 1);
    const x1 = a * (1 - sx) + b * sx;
    const x2 = c * (1 - sx) + d * sx;
    return x1 * (1 - sy) + x2 * sy;
}

function waxSurfaceNoise(x, y) {
    let total = 0;
    let amp = 1;
    let scale = 3.5;
    let norm = 0;

    for (let i = 0; i < 4; i++) {
        total += (valueNoise2D(x * scale + 17.3, y * scale - 9.1) - 0.5) * amp;
        norm += amp;
        amp *= 0.52;
        scale *= 2.15;
    }

    return total / Math.max(norm, 1e-6);
}

function drawOpenTypePath(ctx, path) {
    ctx.beginPath();
    for (const cmd of path.commands) {
        switch (cmd.type) {
            case 'M':
                ctx.moveTo(cmd.x, cmd.y);
                break;
            case 'L':
                ctx.lineTo(cmd.x, cmd.y);
                break;
            case 'Q':
                ctx.quadraticCurveTo(cmd.x1, cmd.y1, cmd.x, cmd.y);
                break;
            case 'C':
                ctx.bezierCurveTo(cmd.x1, cmd.y1, cmd.x2, cmd.y2, cmd.x, cmd.y);
                break;
            case 'Z':
                ctx.closePath();
                break;
        }
    }
    ctx.fill('nonzero');
}

function blurFloatMap(src, size, radius) {
    const tmp = new Float32Array(src.length);
    const out = new Float32Array(src.length);
    const width = radius * 2 + 1;

    for (let y = 0; y < size; y++) {
        let sum = 0;
        for (let dx = -radius; dx <= radius; dx++) {
            const x = Math.min(size - 1, Math.max(0, dx));
            sum += src[y * size + x];
        }
        for (let x = 0; x < size; x++) {
            tmp[y * size + x] = sum / width;
            const removeX = Math.max(0, x - radius);
            const addX = Math.min(size - 1, x + radius + 1);
            sum += src[y * size + addX] - src[y * size + removeX];
        }
    }

    for (let x = 0; x < size; x++) {
        let sum = 0;
        for (let dy = -radius; dy <= radius; dy++) {
            const y = Math.min(size - 1, Math.max(0, dy));
            sum += tmp[y * size + x];
        }
        for (let y = 0; y < size; y++) {
            out[y * size + x] = sum / width;
            const removeY = Math.max(0, y - radius);
            const addY = Math.min(size - 1, y + radius + 1);
            sum += tmp[addY * size + x] - tmp[removeY * size + x];
        }
    }

    return out;
}

function createTextReliefData(text, font, fontSizeSlider) {
    if (!text.trim() || !font) return null;

    const size = RELIEF_MAP_SIZE;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const path = font.getPath(text, 0, 0, TEXT_FONT_PX);
    if (!path.commands || path.commands.length === 0) return null;

    const bb = path.getBoundingBox();
    const width = Math.max(bb.x2 - bb.x1, 1);
    const height = Math.max(bb.y2 - bb.y1, 1);
    const sizeT = fontSizeSlider / 100;
    const targetW = size * sizeT * 0.75;
    const targetH = size * sizeT * 0.55;
    const scale = Math.min(targetW / width, targetH / height);
    const tx = size / 2 - (bb.x1 + width / 2) * scale;
    const ty = size / 2 + (bb.y1 + height / 2) * scale;

    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(scale, -scale);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.25 / Math.max(scale, 1e-6);
    ctx.strokeStyle = '#fff';
    ctx.fillStyle = '#fff';
    drawOpenTypePath(ctx, path);
    ctx.stroke();
    ctx.restore();

    const data = ctx.getImageData(0, 0, size, size).data;
    const sharp = new Float32Array(size * size);
    for (let i = 0; i < sharp.length; i++) {
        sharp[i] = data[i * 4 + 3] / 255;
    }

    return {
        size,
        sharp,
        soft: blurFloatMap(sharp, size, 5),
        wide: blurFloatMap(sharp, size, 16),
    };
}

function sampleReliefLayer(layer, size, u, v) {
    if (!layer) return 0;
    const x = clamp01(u) * (size - 1);
    const y = clamp01(v) * (size - 1);
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = Math.min(size - 1, x0 + 1);
    const y1 = Math.min(size - 1, y0 + 1);
    const fx = x - x0;
    const fy = y - y0;

    const a = layer[y0 * size + x0];
    const b = layer[y0 * size + x1];
    const c = layer[y1 * size + x0];
    const d = layer[y1 * size + x1];
    const top = a * (1 - fx) + b * fx;
    const bottom = c * (1 - fx) + d * fx;
    return top * (1 - fy) + bottom * fy;
}

function textReliefHeight(relief, x, y, embossSlider) {
    if (!relief) return 0;

    const u = x / (INNER_RADIUS * 2) + 0.5;
    const v = y / (INNER_RADIUS * 2) + 0.5;
    const sharp = sampleReliefLayer(relief.sharp, relief.size, u, v);
    const soft = sampleReliefLayer(relief.soft, relief.size, u, v);
    const wide = sampleReliefLayer(relief.wide, relief.size, u, v);

    const core = smoothstep(0.10, 0.72, sharp);
    const shoulder = smoothstep(0.020, 0.42, soft);
    const broadWaxLift = smoothstep(0.015, 0.28, wide);
    const compressedEdge = Math.max(0, shoulder - core);
    const realDepth = embossSlider * 0.009;

    return realDepth * (
        core * 0.22 +
        shoulder * 0.42 +
        broadWaxLift * 0.14 -
        compressedEdge * 0.18
    );
}

function borderReliefHeight(radius, style) {
    if (style === 'none') return 0;

    let radii;
    switch (style) {
        case 'single':
            radii = [INNER_RADIUS - 0.08];
            break;
        case 'triple':
            radii = [INNER_RADIUS - 0.08, INNER_RADIUS - 0.21, INNER_RADIUS - 0.34];
            break;
        case 'double':
        default:
            radii = [INNER_RADIUS - 0.08, INNER_RADIUS - 0.22];
            break;
    }

    let height = 0;
    for (const ringRadius of radii) {
        const narrow = Math.exp(-Math.pow((radius - ringRadius) / 0.025, 2));
        const broad = Math.exp(-Math.pow((radius - ringRadius) / 0.065, 2));
        height += 0.070 * narrow + 0.014 * broad;
    }
    return height;
}

function buildEmbossedStampSurface(text, font, fontSizeSlider, embossSlider, borderStyle) {
    const relief = createTextReliefData(text, font, fontSizeSlider);
    const vertices = [];
    const uvs = [];
    const indices = [];
    const topZ = Z_INNER_TOP + 0.004;

    function pushVertex(radius, theta) {
        const x = Math.cos(theta) * radius;
        const y = Math.sin(theta) * radius;
        const normalizedR = radius / INNER_RADIUS;
        const dome = 0.014 * Math.max(0, 1 - normalizedR * normalizedR);
        const edgeSettle = -0.012 * smoothstep(0.86, 1.0, normalizedR);
        const grainFade = 1 - smoothstep(0.92, 1.0, normalizedR);
        const grain = waxSurfaceNoise(x, y) * 0.008 * grainFade;
        const ring = borderReliefHeight(radius, borderStyle);
        const letters = textReliefHeight(relief, x, y, embossSlider);
        const z = topZ + dome + edgeSettle + grain + ring + letters;

        vertices.push(x, y, z);
        uvs.push(
            x / (INNER_RADIUS * 2) + 0.5,
            y / (INNER_RADIUS * 2) + 0.5
        );
    }

    pushVertex(0, 0);

    for (let ri = 1; ri <= SURFACE_RINGS; ri++) {
        const radius = INNER_RADIUS * (ri / SURFACE_RINGS);
        for (let si = 0; si < SURFACE_SEGMENTS; si++) {
            const theta = (si / SURFACE_SEGMENTS) * Math.PI * 2;
            pushVertex(radius, theta);
        }
    }

    const ringStart = (ringIndex) => 1 + (ringIndex - 1) * SURFACE_SEGMENTS;

    for (let si = 0; si < SURFACE_SEGMENTS; si++) {
        const next = (si + 1) % SURFACE_SEGMENTS;
        indices.push(0, ringStart(1) + si, ringStart(1) + next);
    }

    for (let ri = 2; ri <= SURFACE_RINGS; ri++) {
        const prevStart = ringStart(ri - 1);
        const currStart = ringStart(ri);
        for (let si = 0; si < SURFACE_SEGMENTS; si++) {
            const next = (si + 1) % SURFACE_SEGMENTS;
            const a = prevStart + si;
            const b = currStart + si;
            const c = currStart + next;
            const d = prevStart + next;
            indices.push(a, b, c, a, c, d);
        }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    return new THREE.Mesh(geo, waxMaterial);
}

function buildTextMesh(text, font, fontSizeSlider, embossSlider) {
    if (!text.trim() || !font) return null;

    // 1. Get opentype path at a fixed pixel size
    const path = font.getPath(text, 0, 0, TEXT_FONT_PX);
    if (!path.commands || path.commands.length === 0) return null;

    // 2. Convert to THREE.ShapePath
    const sp = new THREE.ShapePath();
    for (const cmd of path.commands) {
        switch (cmd.type) {
            case 'M': sp.moveTo(cmd.x, -cmd.y); break;
            case 'L': sp.lineTo(cmd.x, -cmd.y); break;
            case 'Q': sp.quadraticCurveTo(cmd.x1, -cmd.y1, cmd.x, -cmd.y); break;
            case 'C': sp.bezierCurveTo(cmd.x1, -cmd.y1, cmd.x2, -cmd.y2, cmd.x, -cmd.y); break;
            case 'Z':
                if (sp.currentPath) sp.currentPath.autoClose = true;
                break;
        }
    }

    // 3. Convert sub-paths to shapes (try both winding orders)
    let shapes = sp.toShapes(false);
    if (!shapes || shapes.length === 0) shapes = sp.toShapes(true);
    if (!shapes || shapes.length === 0) return null;

    // 4. Extrude with subtle depth + smooth bevel (KEY for blended look)
    const realDepth = embossSlider * 0.012;  // 1→0.012, 8→0.096
    const bevelT = realDepth * 0.35;
    const bevelS = realDepth * 0.28;

    const geo = new THREE.ExtrudeGeometry(shapes, {
        depth:          embossSlider * 0.017,
        bevelEnabled:   true,
        bevelThickness: Math.max(embossSlider * 0.017 * 0.42, 0.004),
        bevelSize:      Math.max(embossSlider * 0.017 * 0.34, 0.003),
        bevelOffset:    0,
        bevelSegments:  5,
        curveSegments:  8,
    });

    // 5. Scale to fit within the inner radius, modulated by fontSize slider
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    const geoW = bb.max.x - bb.min.x;
    const geoH = bb.max.y - bb.min.y;
    const sizeT = fontSizeSlider / 100; // 0.2 → 0.9
    const targetW = INNER_RADIUS * 2 * sizeT * 0.75;
    const targetH = INNER_RADIUS * 2 * sizeT * 0.55;
    const s = Math.min(targetW / Math.max(geoW, 0.01), targetH / Math.max(geoH, 0.01));
    geo.scale(s, s, 1);

    // 6. Center in XY (not Z)
    geo.computeBoundingBox();
    const center = new THREE.Vector3();
    geo.boundingBox.getCenter(center);
    geo.translate(-center.x, -center.y, 0);

    // 7. Create mesh, position on inner platform
    const mesh = new THREE.Mesh(geo, waxMaterial);
    mesh.position.z = Z_INNER_TOP + 0.006;
    return mesh;
}

// ────────────────────────────────────────────────────────────
//  SEAL BUILDER (orchestrate all parts)
// ────────────────────────────────────────────────────────────
function rebuildSeal() {
    // Dispose old
    if (sealGroup) {
        scene.remove(sealGroup);
        sealGroup.traverse(child => {
            if (child.geometry) child.geometry.dispose();
        });
        sealGroup = null;
    }

    sealGroup = new THREE.Group();

    // Melted wax body
    sealGroup.add(buildBaseDisc(state.shape));

    // Text and border relief are fused into one wax surface instead of layered meshes.
    sealGroup.add(buildEmbossedStampSurface(
        state.text,
        currentFont,
        state.fontSize,
        state.embossDepth,
        state.borderStyle
    ));

    if (currentFont) {
        const textCap = buildTextMesh(state.text, currentFont, state.fontSize, state.embossDepth);
        if (textCap) sealGroup.add(textCap);
    }

    // Rotate the group: shapes were built in XY plane with Z extrusion.
    // Rotate -90° around X so the seal lies flat on XZ plane (Y-up).
    sealGroup.rotation.x = -Math.PI / 2;

    scene.add(sealGroup);
}

/** Debounced version for rapid changes */
function scheduledRebuild(delay = 150) {
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(rebuildSeal, delay);
}

// ────────────────────────────────────────────────────────────
//  UI BINDING
// ────────────────────────────────────────────────────────────
function bindUI() {
    // --- Text input ---
    const textInput = document.getElementById('text-input');
    textInput.addEventListener('input', () => {
        state.text = textInput.value;
        scheduledRebuild(250);
    });

    // --- Font select ---
    const fontSelect = document.getElementById('font-select');
    fontSelect.addEventListener('change', async () => {
        state.fontName = fontSelect.value;
        showLoading();
        try {
            currentFont = await loadFont(state.fontName);
            rebuildSeal();
        } catch (e) {
            console.error('Font load error:', e);
        }
        hideLoading();
    });

    // --- Font size slider ---
    const fontSizeSlider = document.getElementById('font-size');
    const fontSizeVal    = document.getElementById('font-size-value');
    fontSizeSlider.addEventListener('input', () => {
        state.fontSize = parseInt(fontSizeSlider.value, 10);
        fontSizeVal.textContent = state.fontSize;
        scheduledRebuild(100);
    });

    // --- Color swatches ---
    const swatches = document.querySelectorAll('.swatch');
    const customColor = document.getElementById('custom-color');
    swatches.forEach(sw => {
        sw.addEventListener('click', () => {
            swatches.forEach(s => s.classList.remove('active'));
            sw.classList.add('active');
            const hex = sw.dataset.color;
            customColor.value = hex;
            updateMaterialColor(hex);
        });
    });
    customColor.addEventListener('input', () => {
        swatches.forEach(s => s.classList.remove('active'));
        updateMaterialColor(customColor.value);
    });

    // --- Shape buttons ---
    bindToggleGroup('shape-group', (val) => {
        state.shape = val;
        rebuildSeal();
    });

    // --- Emboss depth slider ---
    const embossSlider = document.getElementById('emboss-depth');
    const embossVal    = document.getElementById('emboss-value');
    embossSlider.addEventListener('input', () => {
        state.embossDepth = parseInt(embossSlider.value, 10);
        embossVal.textContent = state.embossDepth;
        scheduledRebuild(100);
    });

    // --- Border style ---
    const borderSelect = document.getElementById('border-style');
    borderSelect.addEventListener('change', () => {
        state.borderStyle = borderSelect.value;
        rebuildSeal();
    });

    // --- Surface finish buttons ---
    bindToggleGroup('finish-group', (val) => {
        updateMaterialFinish(val);
    });

    // --- Export ---
    document.getElementById('export-png').addEventListener('click', exportPNG);
    document.getElementById('export-svg').addEventListener('click', exportSVG);
}

/** Bind a group of toggle buttons */
function bindToggleGroup(groupId, onChange) {
    const group = document.getElementById(groupId);
    const btns  = group.querySelectorAll('.toggle-btn');
    btns.forEach(btn => {
        btn.addEventListener('click', () => {
            btns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            onChange(btn.dataset.value);
        });
    });
}

// ────────────────────────────────────────────────────────────
//  EXPORT — PNG (transparent, 2048×2048)
// ────────────────────────────────────────────────────────────
function exportPNG() {
    const exportSize = 2048;

    // Save current state
    const curSize = new THREE.Vector2();
    renderer.getSize(curSize);
    const curPR = renderer.getPixelRatio();

    // Hide shadow for clean export
    if (shadowMesh) shadowMesh.visible = false;

    // Resize renderer
    renderer.setPixelRatio(1);
    renderer.setSize(exportSize, exportSize);

    // Update camera aspect (it's 1:1, so no change needed for ortho)
    renderer.render(scene, camera);

    // Grab pixels
    const dataURL = renderer.domElement.toDataURL('image/png');

    // Restore
    renderer.setPixelRatio(curPR);
    renderer.setSize(curSize.x, curSize.y);
    if (shadowMesh) shadowMesh.visible = true;

    // Download
    const link = document.createElement('a');
    link.download = `wax-seal-${state.text.replace(/\s+/g, '')}.png`;
    link.href = dataURL;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

// ────────────────────────────────────────────────────────────
//  EXPORT — SVG (2D paths + emboss filter)
// ────────────────────────────────────────────────────────────
function exportSVG() {
    if (!currentFont || !state.text.trim()) return;

    const svgNS = 'http://www.w3.org/2000/svg';
    const viewSize = 600;
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('xmlns', svgNS);
    svg.setAttribute('viewBox', `0 0 ${viewSize} ${viewSize}`);
    svg.setAttribute('width', '1024');
    svg.setAttribute('height', '1024');

    // Defs: emboss filter
    const defs = document.createElementNS(svgNS, 'defs');

    // Emboss filter using lighting
    const filter = document.createElementNS(svgNS, 'filter');
    filter.setAttribute('id', 'emboss');
    filter.setAttribute('x', '-20%');
    filter.setAttribute('y', '-20%');
    filter.setAttribute('width', '140%');
    filter.setAttribute('height', '140%');

    const blur = document.createElementNS(svgNS, 'feGaussianBlur');
    blur.setAttribute('in', 'SourceAlpha');
    blur.setAttribute('stdDeviation', '2');
    blur.setAttribute('result', 'blur');
    filter.appendChild(blur);

    const spec = document.createElementNS(svgNS, 'feSpecularLighting');
    spec.setAttribute('in', 'blur');
    spec.setAttribute('surfaceScale', '4');
    spec.setAttribute('specularConstant', '0.8');
    spec.setAttribute('specularExponent', '25');
    spec.setAttribute('lighting-color', '#ffffff');
    spec.setAttribute('result', 'spec');
    const ptLight = document.createElementNS(svgNS, 'fePointLight');
    ptLight.setAttribute('x', '-100');
    ptLight.setAttribute('y', '-100');
    ptLight.setAttribute('z', '200');
    spec.appendChild(ptLight);
    filter.appendChild(spec);

    const comp1 = document.createElementNS(svgNS, 'feComposite');
    comp1.setAttribute('in', 'spec');
    comp1.setAttribute('in2', 'SourceAlpha');
    comp1.setAttribute('operator', 'in');
    comp1.setAttribute('result', 'specIn');
    filter.appendChild(comp1);

    const comp2 = document.createElementNS(svgNS, 'feComposite');
    comp2.setAttribute('in', 'SourceGraphic');
    comp2.setAttribute('in2', 'specIn');
    comp2.setAttribute('operator', 'arithmetic');
    comp2.setAttribute('k1', '0');
    comp2.setAttribute('k2', '1');
    comp2.setAttribute('k3', '1');
    comp2.setAttribute('k4', '0');
    filter.appendChild(comp2);

    defs.appendChild(filter);

    // Drop shadow filter
    const shadowFilter = document.createElementNS(svgNS, 'filter');
    shadowFilter.setAttribute('id', 'shadow');
    const feShadow = document.createElementNS(svgNS, 'feDropShadow');
    feShadow.setAttribute('dx', '0');
    feShadow.setAttribute('dy', '3');
    feShadow.setAttribute('stdDeviation', '6');
    feShadow.setAttribute('flood-opacity', '0.25');
    shadowFilter.appendChild(feShadow);
    defs.appendChild(shadowFilter);

    svg.appendChild(defs);

    const cx = viewSize / 2;
    const cy = viewSize / 2;

    // Background circle (wax body)
    const waxCircle = document.createElementNS(svgNS, 'circle');
    waxCircle.setAttribute('cx', cx);
    waxCircle.setAttribute('cy', cy);
    waxCircle.setAttribute('r', viewSize * 0.42);
    waxCircle.setAttribute('fill', state.color);
    waxCircle.setAttribute('filter', 'url(#shadow)');
    svg.appendChild(waxCircle);

    // Inner circle
    const innerCircle = document.createElementNS(svgNS, 'circle');
    innerCircle.setAttribute('cx', cx);
    innerCircle.setAttribute('cy', cy);
    innerCircle.setAttribute('r', viewSize * 0.34);
    innerCircle.setAttribute('fill', state.color);
    innerCircle.setAttribute('stroke', state.color);
    innerCircle.setAttribute('stroke-width', '2');
    svg.appendChild(innerCircle);

    // Border rings
    if (state.borderStyle !== 'none') {
        const ringRadii = state.borderStyle === 'single' ? [0.34]
                        : state.borderStyle === 'triple' ? [0.34, 0.31, 0.28]
                        : [0.34, 0.31]; // double
        for (const rr of ringRadii) {
            const ring = document.createElementNS(svgNS, 'circle');
            ring.setAttribute('cx', cx);
            ring.setAttribute('cy', cy);
            ring.setAttribute('r', viewSize * rr);
            ring.setAttribute('fill', 'none');
            ring.setAttribute('stroke', state.color);
            ring.setAttribute('stroke-width', '2.5');
            ring.setAttribute('opacity', '0.6');
            svg.appendChild(ring);
        }
    }

    // Text path
    const path = currentFont.getPath(state.text, 0, 0, TEXT_FONT_PX);
    const bb = path.getBoundingBox();
    const pw = bb.x2 - bb.x1;
    const ph = bb.y2 - bb.y1;
    const sizeT = state.fontSize / 100;
    const targetDim = viewSize * 0.5 * sizeT;
    const s = Math.min(targetDim / pw, targetDim * 0.8 / ph);
    const tx = cx - (bb.x1 + pw / 2) * s;
    const ty = cy - (bb.y1 + ph / 2) * s;

    const textEl = document.createElementNS(svgNS, 'path');
    textEl.setAttribute('d', path.toPathData(3));
    textEl.setAttribute('fill', state.color);
    textEl.setAttribute('transform', `translate(${tx},${ty}) scale(${s},${-s}) translate(0,${-(bb.y1 + ph)})`);
    textEl.setAttribute('filter', 'url(#emboss)');
    svg.appendChild(textEl);

    // Serialize and download
    const serializer = new XMLSerializer();
    const svgStr = serializer.serializeToString(svg);
    const blob = new Blob([svgStr], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = `wax-seal-${state.text.replace(/\s+/g, '')}.svg`;
    link.href = url;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

// ────────────────────────────────────────────────────────────
//  HELPERS
// ────────────────────────────────────────────────────────────
function showLoading() {
    const el = document.getElementById('loading-overlay');
    if (el) el.classList.remove('hidden');
}

function hideLoading() {
    const el = document.getElementById('loading-overlay');
    if (el) el.classList.add('hidden');
}

function onResize() {
    const wrapper = document.getElementById('canvas-wrapper');
    if (!wrapper) return;
    const w = wrapper.clientWidth;
    const h = wrapper.clientHeight;
    const size = Math.min(w, h);
    renderer.setSize(size, size);
}

// ────────────────────────────────────────────────────────────
//  ANIMATION LOOP
// ────────────────────────────────────────────────────────────
function animate() {
    requestAnimationFrame(animate);
    if (controls) controls.update();
    renderer.render(scene, camera);
}

// ────────────────────────────────────────────────────────────
//  START
// ────────────────────────────────────────────────────────────
init();
