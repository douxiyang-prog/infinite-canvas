import * as THREE from "three";
import { ImprovedNoise } from "three/examples/jsm/math/ImprovedNoise.js";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import cloudsUrl from "@/assets/space/jovian.webp";
import backgroundUrl from "@/assets/space/rings-clean.webp";

const width = 1672,
    height = 941;
const cx = 505,
    cy = 405,
    tilt = 0.31,
    tau = Math.PI * 2;
const { sin, cos, pow } = Math;
const noise = new ImprovedNoise();
const angularSpeed = 0.015;

// Work in the original plate's pixel coordinates. Keep the illuminated limb and
// the front arc of the photographed rings above the rotating cloud surface.
function planet(clouds: THREE.Texture) {
    const material = new THREE.ShaderMaterial({
        uniforms: { clouds: { value: clouds } },
        transparent: true,
        vertexShader: `
            varying vec2 tex;
            varying vec3 n;
            void main(){
                tex=uv;
                n=normalMatrix*normal;
                gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
            }`,
        fragmentShader: `
            uniform sampler2D clouds;
            varying vec2 tex;
            varying vec3 n;
            void main(){
                vec3 normal=normalize(n);
                vec2 p=vec2(normal.x,-normal.y)*390.;
                vec2 q=mat2(.952,-.305,.305,.952)*p;
                float r=length(vec2(q.x,q.y/.243));
                float ring=step(0.,q.y)*smoothstep(440.,560.,r)*(1.-smoothstep(820.,935.,r));
                float lit=dot(normal,normalize(vec3(.84,.48,.13)));
                float sun=smoothstep(-.38,.96,lit);
                vec2 uv=vec2(tex.x*.95,tex.y);
                vec3 gas=texture2D(clouds,uv).rgb;
                if(tex.x<.05) gas=mix(texture2D(clouds,uv+vec2(.95,0.)).rgb,gas,smoothstep(0.,.05,tex.x));
                vec3 color=gas*(.07+1.14*sun)+vec3(.008,.018,.031);
                color+=vec3(.52,.36,.21)*pow(1.-normal.z,3.)*sun;
                float opacity=smoothstep(.08,.43,normal.z)*(1.-ring)*.92;
                gl_FragColor=vec4(color,opacity);
            }`,
    });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(390, 112, 72), material);
    sphere.rotation.order = "ZXY";
    sphere.rotation.z = -tilt;
    sphere.rotation.x = 0.245;
    return sphere;
}

// Shared, indexed geometry. Displace vertices in object space so craters rotate
// with the surface and normals respond to a fixed sun.
function asteroid(seed: number, detail: number) {
    const base = new THREE.IcosahedronGeometry(1, detail);
    base.deleteAttribute("uv");
    base.deleteAttribute("normal");
    const geometry = mergeVertices(base);
    base.dispose();
    const position = geometry.getAttribute("position");
    const p = new THREE.Vector3();
    const colors = [];
    const craters = Array.from({ length: detail > 10 ? 28 : 5 }, (_, i) => {
        const dir = new THREE.Vector3(sin(i * 87 + seed), cos(i * 73 + seed), sin(i * 23 - seed)).normalize();
        return { dir, radius: 0.052 + 0.21 * pow(sin(i * 93 + seed), 4) };
    });
    for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i).normalize();
        const sample = (k: number) => noise.noise(p.x * k + seed, p.y * k, p.z * k);
        const relief = sample(1.55) * 0.24 + sample(4) * 0.065 + sample(11) * 0.025 + sample(29) * 0.011 + sample(67) * 0.004;
        let pit = 0;
        for (const crater of craters) {
            const d = p.distanceTo(crater.dir) / crater.radius;
            if (d < 1.25) pit += crater.radius * (0.1 * Math.max(0, 1 - Math.abs(d - 1) * 4) - 0.42 * Math.max(0, 1 - d * d));
        }
        const shade = THREE.MathUtils.clamp(0.66 + sample(12) * 0.24 + sample(62) * 0.19 + pit * 5, 0.12, 1);
        colors.push(shade, shade * 0.87, shade * 0.76);
        p.multiplyScalar(1 + relief + pit);
        position.setXYZ(i, p.x * 1.08, p.y * 0.87, p.z);
    }
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    return geometry;
}

const rockVertex = `
    varying vec3 n, point, tint, radial;
    varying float proximity;
    void main(){
        mat4 transform=modelViewMatrix*instanceMatrix;
        n=mat3(transform)*normal;
        point=position;
        radial=mat3(transform)*position;
        tint=color;
        proximity=smoothstep(0.,380.,instanceMatrix[3].z);
        gl_Position=projectionMatrix*transform*vec4(position,1.);
    }`;
const rockFragment = `
    varying vec3 n, point, tint, radial;
    varying float proximity;
    float hash(vec3 p){
        p=fract(p*.1031);
        p+=dot(p,p.yzx+33.33);
        return fract((p.x+p.y)*p.z);
    }
    void main(){
        vec3 normal=normalize(n);
        float grain=hash(floor(point*230.));
        vec3 lightDir=normalize(vec3(.76,.57,-.6));
        float horizon=smoothstep(-.43,.14,dot(normalize(radial),lightDir));
        float broad=dot(normal,lightDir);
        float sun=max(0.,broad+.09*(grain-.5));
        float sky=.5+.5*normal.y;
        vec3 dark=vec3(.018,.021,.029)+vec3(.047,.054,.064)*sky;
        vec3 light=vec3(1.5,1.32,1.18)*pow(sun,.7)*horizon*(.85+.28*grain);
        float falloff=1.-smoothstep(.51,.72,gl_FragCoord.x/1672.);
        gl_FragColor=vec4((dark+light*falloff)*tint,proximity);
    }`;

// Convert the two reference silhouettes and their neighbours to initial orbital
// elements. The camera is offset so the planet remains left of the login form.
const eye = 2280;
function belt(scene: THREE.Scene) {
    const material = new THREE.ShaderMaterial({ vertexShader: rockVertex, fragmentShader: rockFragment, vertexColors: true, transparent: true });
    const body = new THREE.Object3D();
    const layers = [
        { count: 10, detail: 82, size: 182, period: 173, x: 103, y: 830 },
        { count: 11, detail: 34, size: 36, period: 81, x: 223, y: 516 },
        { count: 15, detail: 23, size: 41, period: 63, x: 452, y: 797 },
        { count: 69, detail: 9, size: 14, period: 70, x: 389, y: 621 },
        { count: 173, detail: 4, size: 7, period: 49, x: 125, y: 458 },
        { count: 1600, detail: 1, size: 3.4, period: 39, x: 498, y: 734 },
        { count: 1200, detail: 0, size: 4.6, period: 53, x: 220, y: 800 },
    ];
    return layers.map(({ count, detail, size, period, x, y }, layer) => {
        const batch = new THREE.InstancedMesh(asteroid(layer + 7, detail), material, count);
        batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        batch.frustumCulled = false;
        batch.renderOrder = -layer;
        scene.add(batch);
        const u = (x - cx) * cos(tilt) + (y - cy) * sin(tilt);
        const v = (y - cy) * cos(tilt) - (x - cx) * sin(tilt);
        const slope = 0.25;
        const depth = v / slope;
        const along = Math.hypot(v, depth);
        const distance = Math.hypot(u, along) / (1 + depth / eye);
        const start = Math.atan2(along, u);
        const rocks = Array.from({ length: count }, (_, i) => {
            const radius = distance + (layer > 2 ? 245 : 38) * sin(i * 33.47);
            const inclination = Math.atan(slope + (layer === 0 ? 0.008 : 0.038) * sin(i * 19.71));
            return {
                radius,
                speed: angularSpeed * pow(700 / radius, 1.5),
                phase: start + (i * tau) / count + 0.13 * sin(i * 3.41),
                vertical: radius * sin(inclination),
                depth: radius * cos(inclination),
                spin: (tau / period) * (1 + 0.48 * sin(i * 91)),
                axis: new THREE.Vector3(sin(i * 31 + layer + 0.2), cos(i * 17 + layer), sin(i * 12 + 0.3)).normalize(),
                scale: (size / (1 + depth / eye)) * (0.7 + 0.3 * cos(i * 39)),
            };
        });
        return {
            batch,
            draw(t: number) {
                let visible = 0;
                for (const rock of rocks) {
                    const a = rock.phase + rock.speed * t;
                    const z = rock.depth * sin(a);
                    if (z <= 0) continue;
                    const s = rock.radius * cos(a),
                        h = rock.vertical * sin(a);
                    const px = s * cos(tilt) - h * sin(tilt),
                        py = s * sin(tilt) + h * cos(tilt);
                    const f = eye / (eye - z);
                    const scale = rock.scale;
                    if (cx + (px - scale * 1.6) * f > width || cx + (px + scale * 1.6) * f < 0 || cy + (py - scale * 1.6) * f > height) continue;
                    body.position.set(px, -py, z);
                    body.scale.setScalar(scale);
                    body.quaternion.setFromAxisAngle(rock.axis, rock.phase + t * rock.spin);
                    body.updateMatrix();
                    batch.setMatrixAt(visible++, body.matrix);
                }
                batch.count = visible;
                batch.instanceMatrix.needsUpdate = true;
            },
        };
    });
}

// Each grain conserves its angular velocity, with the inner lanes overtaking
// the outer lanes. Render the far side only where the planet does not occult it.
function ringDust() {
    const geometry = new THREE.BufferGeometry();
    const grains = [];
    for (let i = 0; i < 4600; i++) grains.push(555 + 268 * ((i * 0.75487766) % 1), i * 2.4, sin(i * 14.5));
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(grains, 3));
    const material = new THREE.ShaderMaterial({
        uniforms: { time: { value: 0 } },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        vertexShader: `
            uniform float time;
            varying float brightness;
            void main(){
                float r=position.x, a=position.y+${angularSpeed}*pow(700./r,1.5)*time;
                float z=r*sin(a);
                vec2 p=vec2(r*cos(a),z*.243+position.z*6.);
                brightness=.15+.28*pow(abs(position.z),9.)+.09*sin(a*4.+position.y);
                if(z<0.) brightness*=smoothstep(387.,398.,length(p));
                gl_PointSize=1.+1.6*pow(abs(position.z),14.);
                gl_Position=projectionMatrix*modelViewMatrix*vec4(p.x,-p.y,0.,1.);
            }`,
        fragmentShader: `
            varying float brightness;
            void main(){
                gl_FragColor=vec4(1.,.85,.68,brightness*(1.-smoothstep(.2,.5,length(gl_PointCoord-.5))));
            }`,
    });
    const dust = new THREE.Points(geometry, material);
    dust.rotation.z = -tilt;
    dust.frustumCulled = false;
    dust.renderOrder = 1;
    return dust;
}

export async function createRingScene(canvas: HTMLCanvasElement) {
    const loader = new THREE.TextureLoader();
    const [plate, clouds] = await Promise.all([loader.loadAsync(backgroundUrl), loader.loadAsync(cloudsUrl)]);
    plate.colorSpace = THREE.SRGBColorSpace;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "low-power" });
    renderer.autoClear = false;
    const distant = new THREE.Scene();
    distant.background = plate;
    const sky = new THREE.OrthographicCamera(-cx, width - cx, cy, cy - height, 1, 4000);
    sky.position.z = 1500;
    const sphere = planet(clouds);
    const dust = ringDust();
    distant.add(sphere, dust);

    const foreground = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(2 * Math.atan(height / (2 * eye))), width / height, 1, 4000);
    camera.position.z = eye;
    camera.setViewOffset(width, height, width / 2 - cx, height / 2 - cy, width, height);
    const layers = belt(foreground);
    return {
        draw(t: number) {
            sphere.rotation.y = 2.05 - t * 0.007;
            dust.material.uniforms.time.value = t;
            for (const layer of layers) layer.draw(t);
            renderer.clear();
            renderer.render(distant, sky);
            renderer.clearDepth();
            renderer.render(foreground, camera);
        },
        dispose() {
            for (const { batch } of layers) {
                batch.dispose();
                batch.geometry.dispose();
            }
            layers[0].batch.material.dispose();
            for (const mesh of [sphere, dust]) {
                mesh.geometry.dispose();
                mesh.material.dispose();
            }
            clouds.dispose();
            plate.dispose();
            renderer.dispose();
        },
    };
}
