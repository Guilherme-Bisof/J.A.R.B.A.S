import { useEffect, useRef } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

export type PresenceState = "idle" | "listening" | "thinking" | "speaking";

interface JarbasPresenceProps {
  state?: PresenceState;
  audioLevel?: number; // 0.0 a 1.0 vindo do Web Audio AnalyserNode
  compact?: boolean;
  label?: string;
}

const STATE_LABEL: Record<PresenceState, string> = {
  idle: "PRESENCE // STANDBY",
  listening: "VOICE_INPUT // LISTENING",
  thinking: "NEURAL_CORE // PROCESSING",
  speaking: "VOICE_SYNTH // SPEAKING",
};

function createDotTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(250, 232, 255, 1)");
  grad.addColorStop(0.4, "rgba(192, 132, 252, 0.85)");
  grad.addColorStop(0.75, "rgba(168, 85, 247, 0.28)");
  grad.addColorStop(1, "rgba(168, 85, 247, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/**
 * Busto 3D Real em WebGL (Three.js + GLTFLoader) carregando `/jarbas-bust.glb`.
 * Aplica estetica holografica roxa (base obsidian-purple + rim lights + wireframe aditivo)
 * e dirige lip-sync real, piscadas e sobrancelhas via ARKit morphTargetInfluences.
 */
export default function JarbasPresence({
  state = "idle",
  audioLevel = 0,
  compact = false,
  label,
}: JarbasPresenceProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<PresenceState>(state);
  const audioRef = useRef<number>(audioLevel);
  const mouseRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    audioRef.current = audioLevel;
  }, [audioLevel]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = compact ? 540 : 760;
    const height = compact ? 260 : 400;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 100);
    camera.position.set(0, 0.08, 4.4);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "low-power",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";

    // Iluminacao holografica roxa (rim lights laterais + luz projetora inferior)
    const ambient = new THREE.AmbientLight(0x3b0764, 1.3);
    const keyLight = new THREE.DirectionalLight(0xd8b4fe, 2.2);
    keyLight.position.set(0, 1.5, 4);
    const rimLeft = new THREE.PointLight(0xa855f7, 8, 12);
    rimLeft.position.set(-2.6, 0.6, 1.2);
    const rimRight = new THREE.PointLight(0xc084fc, 8, 12);
    rimRight.position.set(2.6, 0.6, 1.2);
    const bottomBeam = new THREE.PointLight(0x9333ea, 10, 10);
    bottomBeam.position.set(0, -2.1, 1.1);
    scene.add(ambient, keyLight, rimLeft, rimRight, bottomBeam);

    const dotTex = createDotTexture();

    // Grupo raiz do busto (recebe paralaxe do mouse + acenos de cabeca)
    const headRoot = new THREE.Group();
    headRoot.position.set(0, 0.05, 0);
    scene.add(headRoot);

    // Materiais holograficos roxos para qualquer .glb carregado
    const holoBodyMat = new THREE.MeshStandardMaterial({
      color: 0x1e0b38,
      emissive: 0x6b21a8,
      emissiveIntensity: 0.62,
      roughness: 0.35,
      metalness: 0.65,
      transparent: true,
      opacity: 0.88,
    });
    const holoWireMat = new THREE.MeshBasicMaterial({
      color: 0xc084fc,
      wireframe: true,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // Referencias para dirigir ARKit morph targets em tempo real
    const morphMeshes: THREE.Mesh[] = [];
    let disposed = false;

    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(
      "/jarbas-bust.glb",
      (gltf) => {
        if (disposed) return;
        const model = gltf.scene;

        // Auto-centraliza e auto-escala qualquer .glb (facecap ou busto customizado)
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const scale = 2.05 / maxDim;
        model.scale.setScalar(scale);
        model.position.set(
          -center.x * scale,
          -center.y * scale + 0.08,
          -center.z * scale,
        );

        // Coleta meshes antes de adicionar clones wireframe
        const originalMeshes: THREE.Mesh[] = [];
        model.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            originalMeshes.push(child as THREE.Mesh);
          }
        });

        for (const mesh of originalMeshes) {
          mesh.material = holoBodyMat;
          if (mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
            morphMeshes.push(mesh);
          }

          // Camada wireframe holografica sincronizada com os mesmos morph targets
          const wireClone = new THREE.Mesh(mesh.geometry, holoWireMat);
          wireClone.name = `${mesh.name}_wire`;
          wireClone.scale.setScalar(1.003);
          if (mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
            wireClone.morphTargetDictionary = mesh.morphTargetDictionary;
            wireClone.morphTargetInfluences = mesh.morphTargetInfluences;
          }
          mesh.add(wireClone);
        }

        headRoot.add(model);
      },
      undefined,
      (err) => {
        console.error("Erro ao carregar /jarbas-bust.glb:", err);
      },
    );

    // Base projetora com 3 aneis orbitais
    const ringGroup = new THREE.Group();
    ringGroup.position.set(0, -1.32, 0);
    scene.add(ringGroup);

    const rings: THREE.Mesh[] = [];
    for (let i = 0; i < 3; i++) {
      const rGeo = new THREE.RingGeometry(
        0.95 + i * 0.3,
        0.985 + i * 0.3,
        64,
        1,
        0,
        Math.PI * (i === 1 ? 1.55 : 2),
      );
      const rMat = new THREE.MeshBasicMaterial({
        color: i === 1 ? 0xc084fc : 0x7e22ce,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: i === 1 ? 0.72 : 0.4,
      });
      const rMesh = new THREE.Mesh(rGeo, rMat);
      rMesh.rotation.x = Math.PI / 2;
      ringGroup.add(rMesh);
      rings.push(rMesh);
    }

    // Feixe de varredura (visivel no THINKING)
    const scanRingGeo = new THREE.RingGeometry(0.85, 0.91, 48);
    const scanRingMat = new THREE.MeshBasicMaterial({
      color: 0xe9d5ff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
    });
    const scanRing = new THREE.Mesh(scanRingGeo, scanRingMat);
    scanRing.rotation.x = Math.PI / 2;
    scene.add(scanRing);

    // Ondas acusticas laterais 3D (esquerda e direita)
    const waveSamples = 48;
    const makeWaveLine = (xStart: number, xEnd: number) => {
      const arr = new Float32Array(waveSamples * 3);
      for (let i = 0; i < waveSamples; i++) {
        arr[i * 3] = xStart + (i / (waveSamples - 1)) * (xEnd - xStart);
        arr[i * 3 + 1] = 0.0;
        arr[i * 3 + 2] = -0.35;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(arr, 3));
      const m = new THREE.LineBasicMaterial({
        color: 0xc084fc,
        transparent: true,
        opacity: 0.75,
      });
      return new THREE.Line(g, m);
    };
    const leftWave = makeWaveLine(-2.9, -1.25);
    const rightWave = makeWaveLine(1.25, 2.9);
    scene.add(leftWave, rightWave);

    // Particulas holograficas flutuando
    const dustCount = 85;
    const dustArr = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      dustArr[i * 3] = (Math.random() - 0.5) * 4.4;
      dustArr[i * 3 + 1] = (Math.random() - 0.5) * 3.0;
      dustArr[i * 3 + 2] = (Math.random() - 0.5) * 1.8 - 0.2;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(dustArr, 3));
    const dustPts = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({
        color: 0xa855f7,
        size: 0.04,
        map: dotTex,
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    scene.add(dustPts);

    /** Helper seguro para setar qualquer morph target ARKit (suporta nomes com _L / Left) */
    const setMorph = (names: string[], value: number) => {
      for (const mesh of morphMeshes) {
        const dict = mesh.morphTargetDictionary;
        const inf = mesh.morphTargetInfluences;
        if (!dict || !inf) continue;
        for (const n of names) {
          const idx = dict[n];
          if (idx !== undefined) {
            inf[idx] += (value - inf[idx]) * 0.38;
          }
        }
      }
    };

    let rafId = 0;
    let t = 0;
    let smoothAudio = 0;
    let nextBlink = 2.6;
    let blinkProgress = 0;

    const animate = () => {
      const curState = stateRef.current;
      const dt = 0.016;
      t += dt;

      const targetAudio =
        curState === "speaking"
          ? Math.max(audioRef.current, 0.22 + Math.abs(Math.sin(t * 11.5)) * 0.32)
          : curState === "listening"
            ? Math.max(audioRef.current, 0.28)
            : 0;
      smoothAudio += (targetAudio - smoothAudio) * 0.34;

      // 1. Rotacao natural da cabeca (mouse + micro-acenos ao falar)
      const speakNod = curState === "speaking" ? Math.sin(t * 4.2) * 0.04 * (0.4 + smoothAudio) : 0;
      const speakTilt = curState === "speaking" ? Math.cos(t * 2.5) * 0.045 : 0;
      const targetRotY = mouseRef.current.x * 0.34 + Math.sin(t * 0.65) * 0.055 + speakTilt;
      const targetRotX = mouseRef.current.y * 0.16 + Math.cos(t * 0.5) * 0.02 + speakNod;
      headRoot.rotation.y += (targetRotY - headRoot.rotation.y) * 0.08;
      headRoot.rotation.x += (targetRotX - headRoot.rotation.x) * 0.08;
      headRoot.position.y = 0.05 + Math.sin(t * 1.35) * 0.025;

      // 2. ARKit Lip-Sync REAL (boca, mandibula, vogais, sobrancelhas e piscada!)
      if (curState === "speaking") {
        const jaw = Math.min(0.78, smoothAudio * 0.85);
        const funnel = Math.max(0, Math.sin(t * 13) * smoothAudio * 0.45);
        const pucker = Math.max(0, Math.cos(t * 9.5) * smoothAudio * 0.32);
        const stretch = Math.max(0, Math.sin(t * 7.2 + 1) * smoothAudio * 0.28);
        setMorph(["jawOpen"], jaw);
        setMorph(["mouthFunnel"], funnel);
        setMorph(["mouthPucker"], pucker);
        setMorph(["mouthStretch_L", "mouthStretchLeft"], stretch);
        setMorph(["mouthStretch_R", "mouthStretchRight"], stretch);
        setMorph(["browInnerUp"], 0.15 + smoothAudio * 0.3);
        setMorph(["mouthSmile_L", "mouthSmileLeft", "mouthSmile_R", "mouthSmileRight"], 0.12);
      } else {
        setMorph(["jawOpen"], 0);
        setMorph(["mouthFunnel"], 0);
        setMorph(["mouthPucker"], 0);
        setMorph(["mouthStretch_L", "mouthStretchLeft", "mouthStretch_R", "mouthStretchRight"], 0);
        setMorph(["browInnerUp"], curState === "listening" ? 0.25 : 0.04);
        setMorph(["mouthSmile_L", "mouthSmileLeft", "mouthSmile_R", "mouthSmileRight"], 0.08);
      }

      // Piscada natural a cada 3-5s
      if (t > nextBlink) {
        blinkProgress = 1;
        nextBlink = t + 2.8 + Math.random() * 2.8;
      }
      if (blinkProgress > 0) {
        blinkProgress = Math.max(0, blinkProgress - dt * 7.5);
      }
      const blinkVal = blinkProgress > 0 ? Math.sin(blinkProgress * Math.PI) : 0;
      setMorph(["eyeBlink_L", "eyeBlinkLeft", "eyeBlink_R", "eyeBlinkRight"], blinkVal);

      // 3. Intensidade holografica por estado
      holoBodyMat.emissiveIntensity =
        curState === "thinking"
          ? 0.82 + Math.sin(t * 8) * 0.15
          : curState === "speaking"
            ? 0.68 + smoothAudio * 0.35
            : 0.58;
      holoWireMat.opacity =
        curState === "thinking" ? 0.34 : curState === "speaking" ? 0.28 + smoothAudio * 0.15 : 0.22;

      // 4. Aneis orbitais da base
      const ringSpeed = curState === "thinking" ? 2.4 : curState === "speaking" ? 1.4 : 0.6;
      rings[0].rotation.z += dt * 0.35 * ringSpeed;
      rings[1].rotation.z -= dt * 0.65 * ringSpeed;
      rings[2].rotation.z += dt * 0.25 * ringSpeed;

      // 5. Feixe de varredura no THINKING
      if (curState === "thinking") {
        scanRingMat.opacity = 0.78;
        scanRing.position.y = -0.9 + ((t * 1.5) % 1.9);
      } else {
        scanRingMat.opacity += (0 - scanRingMat.opacity) * 0.15;
      }

      // 6. Ondas acusticas laterais 3D
      const wAmp =
        curState === "speaking"
          ? 0.16 + smoothAudio * 0.55
          : curState === "listening"
            ? 0.26
            : curState === "thinking"
              ? 0.15
              : 0.04;
      for (const [line, dir] of [
        [leftWave, -1],
        [rightWave, 1],
      ] as [THREE.Line, number][]) {
        const attr = line.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < waveSamples; i++) {
          const norm = i / (waveSamples - 1);
          const env = Math.sin(norm * Math.PI);
          const yVal =
            Math.sin(i * 0.55 + t * 12 * dir) *
            Math.cos(i * 0.2 - t * 4) *
            wAmp *
            env;
          attr.setY(i, yVal);
        }
        attr.needsUpdate = true;
      }

      // 7. Particulas subindo
      const dAttr = dustGeo.attributes.position as THREE.BufferAttribute;
      const dSpeed = curState === "thinking" ? 0.016 : 0.006;
      for (let i = 0; i < dustCount; i++) {
        let py = dAttr.getY(i) + dSpeed;
        if (py > 1.5) py = -1.5;
        dAttr.setY(i, py);
      }
      dAttr.needsUpdate = true;

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      renderer.dispose();
      dotTex.dispose();
      holoBodyMat.dispose();
      holoWireMat.dispose();
      scanRingGeo.dispose();
      scanRingMat.dispose();
      dustGeo.dispose();
    };
  }, [compact]);

  return (
    <div
      className="relative flex flex-col items-center justify-center select-none"
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        mouseRef.current = {
          x: ((e.clientX - rect.left) / rect.width) * 2 - 1,
          y: ((e.clientY - rect.top) / rect.height) * 2 - 1,
        };
      }}
      onMouseLeave={() => {
        mouseRef.current = { x: 0, y: 0 };
      }}
    >
      <div
        ref={mountRef}
        className={compact ? "w-[540px] max-w-full h-[260px]" : "w-[760px] max-w-full h-[400px]"}
      />
      <div className="flex items-center gap-2 -mt-2 text-[10px] font-mono tracking-[0.22em] text-j-purpleBright uppercase">
        <span
          className={`w-1.5 h-1.5 rounded-full ${
            state === "listening"
              ? "bg-j-red animate-pulse"
              : state === "thinking"
                ? "bg-j-purpleBright animate-ping"
                : state === "speaking"
                  ? "bg-j-purpleBright animate-pulse"
                  : "bg-j-purple animate-core-pulse"
          }`}
        />
        <span>{label || STATE_LABEL[state]}</span>
      </div>
    </div>
  );
}
