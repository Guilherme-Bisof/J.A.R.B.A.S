import { useEffect, useRef } from "react";
import * as THREE from "three";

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

/** Textura circular suave para pontos holograficos no Three.js */
function createDotTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(250, 232, 255, 1)");
  grad.addColorStop(0.35, "rgba(192, 132, 252, 0.9)");
  grad.addColorStop(0.7, "rgba(168, 85, 247, 0.35)");
  grad.addColorStop(1, "rgba(168, 85, 247, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/**
 * Esculpe uma geometria 3D de cranio + face superior (testa, arcos superciliares,
 * cavidades oculares, nariz, macas do rosto e labio superior).
 */
function buildUpperHeadGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1.0, 44, 34);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Alongar formato humano do cranio
    x *= 0.84;
    y *= 1.12;
    z *= 0.95;

    // Achatar ligeiramente as laterais da cabeca
    if (Math.abs(x) > 0.55) {
      x *= 0.94;
    }

    // Recortar parte inferior frontal para dar espaco a mandibula articulada
    if (y < -0.25 && z > 0.05) {
      y = Math.max(y, -0.32 - (1 - Math.min(1, z)) * 0.35);
    }

    // Escultura facial frontal (z > 0)
    if (z > 0.15) {
      // Arco superciliar (testa / sobrancelha)
      if (y > 0.16 && y < 0.34 && Math.abs(x) < 0.56) {
        const brow = Math.cos(((y - 0.25) / 0.09) * (Math.PI / 2));
        z += Math.max(0, brow) * 0.08;
      }

      // Cavidades oculares
      const eyeL = Math.hypot((x + 0.28) / 0.17, (y - 0.08) / 0.11);
      const eyeR = Math.hypot((x - 0.28) / 0.17, (y - 0.08) / 0.11);
      if (eyeL < 1) z -= (1 - eyeL * eyeL) * 0.16;
      if (eyeR < 1) z -= (1 - eyeR * eyeR) * 0.16;

      // Ponte e ponta do nariz
      if (Math.abs(x) < 0.14 && y > -0.22 && y < 0.18) {
        const nx = 1 - Math.abs(x) / 0.14;
        const ny = (0.18 - y) / 0.4; // cresce ate a ponta
        z += nx * Math.sin(Math.min(1, ny) * Math.PI * 0.85) * 0.22;
      }

      // Macas do rosto (cheekbones)
      const cheekL = Math.hypot((x + 0.42) / 0.22, (y + 0.12) / 0.16);
      const cheekR = Math.hypot((x - 0.42) / 0.22, (y + 0.12) / 0.16);
      if (cheekL < 1) z += (1 - cheekL * cheekL) * 0.09;
      if (cheekR < 1) z += (1 - cheekR * cheekR) * 0.09;

      // Labio superior
      if (Math.abs(x) < 0.24 && y > -0.34 && y < -0.22) {
        const lx = Math.cos((x / 0.24) * (Math.PI / 2));
        z += lx * 0.09;
      }
    }

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Esculpe a mandibula articulada 3D (queixo, maxilar inferior e labio inferior)
 * com pivo na articulacao temporomandibular para abrir e fechar ao falar!
 */
function buildJawGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.76, 30, 20, 0, Math.PI * 2, Math.PI * 0.48, Math.PI * 0.52);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Afinar para o queixo
    const depth = Math.max(0, (-y) / 0.76);
    x *= 0.92 - depth * 0.44;
    y *= 0.92;
    z *= 1.05 - depth * 0.15;

    // Queixo pronunciado na frente
    if (z > 0.2 && Math.abs(x) < 0.25 && y < -0.35) {
      z += 0.12;
    }

    // Labio inferior
    if (z > 0.35 && Math.abs(x) < 0.23 && y > -0.18 && y < -0.02) {
      z += 0.08 * Math.cos((x / 0.23) * (Math.PI / 2));
    }

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Esculpe pescoco + ombros holograficos estilo busto Gideon/J.A.R.V.I.S.
 */
function buildShouldersGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.36, 1.75, 1.35, 36, 14, true);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);

    // t=0 no topo do pescoco, t=1 na base dos ombros
    const t = (0.675 - y) / 1.35;
    if (t < 0.35) {
      // Pescoco cilindrico
      const factor = 0.36 / Math.max(0.001, Math.hypot(x, z));
      x *= factor * (1 + t * 0.35);
      z *= factor * (1 + t * 0.25);
    } else {
      // Abertura larga nos ombros (eixo X largo, eixo Z mais fino)
      const u = (t - 0.35) / 0.65;
      const angle = Math.atan2(z, x);
      const rx = 0.42 + Math.pow(u, 0.72) * 1.45;
      const rz = 0.4 + Math.pow(u, 0.85) * 0.45;
      x = Math.cos(angle) * rx;
      z = Math.sin(angle) * rz;
    }
    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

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
    const height = compact ? 260 : 390;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 100);
    camera.position.set(0, 0.15, 5.4);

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

    const dotTex = createDotTexture();

    // Materiais holograficos roxos
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0x7e22ce,
      wireframe: true,
      transparent: true,
      opacity: 0.22,
    });
    const pointsMat = new THREE.PointsMaterial({
      color: 0xc084fc,
      size: compact ? 0.048 : 0.042,
      map: dotTex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    // Grupo raiz do busto
    const bustGroup = new THREE.Group();
    bustGroup.position.set(0, 0.1, 0);
    scene.add(bustGroup);

    // Ombros + pescoco (fixos na base do busto)
    const shouldersGeo = buildShouldersGeometry();
    const shouldersWire = new THREE.Mesh(shouldersGeo, wireMat);
    const shouldersPts = new THREE.Points(shouldersGeo, pointsMat);
    const shouldersGroup = new THREE.Group();
    shouldersGroup.position.set(0, -1.25, -0.05);
    shouldersGroup.add(shouldersWire, shouldersPts);
    bustGroup.add(shouldersGroup);

    // Grupo da cabeca (gira com o mouse e faz acenos ao falar)
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.28, 0);
    bustGroup.add(headGroup);

    const upperGeo = buildUpperHeadGeometry();
    headGroup.add(new THREE.Mesh(upperGeo, wireMat));
    headGroup.add(new THREE.Points(upperGeo, pointsMat));

    // Crista frontal estilo capacete/visor (como na referencia)
    const crestPts = [
      new THREE.Vector3(-0.28, 0.72, 0.68),
      new THREE.Vector3(-0.18, 0.46, 0.85),
      new THREE.Vector3(0.18, 0.46, 0.85),
      new THREE.Vector3(0.28, 0.72, 0.68),
    ];
    const crestGeo = new THREE.BufferGeometry().setFromPoints(crestPts);
    const crestLine = new THREE.Line(
      crestGeo,
      new THREE.LineBasicMaterial({ color: 0xe9d5ff, transparent: true, opacity: 0.9 }),
    );
    headGroup.add(crestLine);

    // Olhos luminosos 3D com piscada real (scaleY)
    const eyeGeo = new THREE.SphereGeometry(0.11, 16, 12);
    eyeGeo.scale(1.45, 0.58, 0.5);
    const eyeMat = new THREE.MeshBasicMaterial({
      color: 0xf3e8ff,
      transparent: true,
      opacity: 0.92,
    });
    const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
    leftEye.position.set(-0.28, 0.08, 0.83);
    const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
    rightEye.position.set(0.28, 0.08, 0.83);
    headGroup.add(leftEye, rightEye);

    // Mandibula 3D articulada (pivo na altura dos ouvidos/TMJ para abrir a boca de verdade!)
    const jawPivot = new THREE.Group();
    jawPivot.position.set(0, -0.22, 0.05);
    headGroup.add(jawPivot);

    const jawGeo = buildJawGeometry();
    const jawMesh = new THREE.Mesh(jawGeo, wireMat);
    const jawPts = new THREE.Points(jawGeo, pointsMat);
    jawMesh.position.set(0, -0.08, 0.02);
    jawPts.position.set(0, -0.08, 0.02);
    jawPivot.add(jawMesh, jawPts);

    // Linha luminosa dos labios (superior fixo + inferior na mandibula)
    const upperLipPts = [
      new THREE.Vector3(-0.22, -0.28, 0.83),
      new THREE.Vector3(-0.08, -0.26, 0.88),
      new THREE.Vector3(0, -0.275, 0.89),
      new THREE.Vector3(0.08, -0.26, 0.88),
      new THREE.Vector3(0.22, -0.28, 0.83),
    ];
    const upperLip = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(upperLipPts),
      new THREE.LineBasicMaterial({ color: 0xe9d5ff, transparent: true, opacity: 0.85 }),
    );
    headGroup.add(upperLip);

    const lowerLipPts = [
      new THREE.Vector3(-0.2, -0.1, 0.78),
      new THREE.Vector3(0, -0.12, 0.84),
      new THREE.Vector3(0.2, -0.1, 0.78),
    ];
    const lowerLip = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(lowerLipPts),
      new THREE.LineBasicMaterial({ color: 0xe9d5ff, transparent: true, opacity: 0.9 }),
    );
    jawPivot.add(lowerLip);

    // Base projetora com 3 aneis orbitais
    const ringGroup = new THREE.Group();
    ringGroup.position.set(0, -1.78, 0);
    scene.add(ringGroup);

    const rings: THREE.Mesh[] = [];
    for (let i = 0; i < 3; i++) {
      const rGeo = new THREE.RingGeometry(1.15 + i * 0.36, 1.19 + i * 0.36, 64, 1, 0, Math.PI * (i === 1 ? 1.55 : 2));
      const rMat = new THREE.MeshBasicMaterial({
        color: i === 1 ? 0xc084fc : 0x7e22ce,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: i === 1 ? 0.7 : 0.4,
      });
      const rMesh = new THREE.Mesh(rGeo, rMat);
      rMesh.rotation.x = Math.PI / 2;
      ringGroup.add(rMesh);
      rings.push(rMesh);
    }

    // Feixe de varredura (visivel no THINKING)
    const scanRingGeo = new THREE.RingGeometry(0.92, 0.98, 48);
    const scanRingMat = new THREE.MeshBasicMaterial({
      color: 0xe9d5ff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
    });
    const scanRing = new THREE.Mesh(scanRingGeo, scanRingMat);
    scanRing.rotation.x = Math.PI / 2;
    bustGroup.add(scanRing);

    // Ondas acusticas laterais 3D (esquerda e direita)
    const waveSamples = 48;
    const makeWaveLine = (xStart: number, xEnd: number) => {
      const arr = new Float32Array(waveSamples * 3);
      for (let i = 0; i < waveSamples; i++) {
        arr[i * 3] = xStart + (i / (waveSamples - 1)) * (xEnd - xStart);
        arr[i * 3 + 1] = 0.05;
        arr[i * 3 + 2] = -0.3;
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
    const leftWave = makeWaveLine(-3.1, -1.35);
    const rightWave = makeWaveLine(1.35, 3.1);
    scene.add(leftWave, rightWave);

    // Particulas holograficas flutuando ao redor
    const dustCount = 90;
    const dustArr = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      dustArr[i * 3] = (Math.random() - 0.5) * 4.5;
      dustArr[i * 3 + 1] = (Math.random() - 0.5) * 3.4;
      dustArr[i * 3 + 2] = (Math.random() - 0.5) * 2.0 - 0.3;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(dustArr, 3));
    const dustPts = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({
        color: 0xa855f7,
        size: 0.045,
        map: dotTex,
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    scene.add(dustPts);

    let rafId = 0;
    let t = 0;
    let smoothAudio = 0;
    let nextBlink = 2.4;
    let blinkProgress = 0;

    const animate = () => {
      const curState = stateRef.current;
      const dt = 0.016;
      t += dt;

      // Nivel de audio suavizado (reage ao microfone/Piper TTS)
      const targetAudio =
        curState === "speaking"
          ? Math.max(audioRef.current, 0.25 + Math.abs(Math.sin(t * 11)) * 0.35)
          : curState === "listening"
            ? Math.max(audioRef.current, 0.3)
            : 0;
      smoothAudio += (targetAudio - smoothAudio) * 0.32;

      // 1. Movimento da cabeca (mouse + respiracao + expressividade ao falar)
      const speakNod = curState === "speaking" ? Math.sin(t * 4.5) * 0.045 * (0.4 + smoothAudio) : 0;
      const speakTilt = curState === "speaking" ? Math.cos(t * 2.8) * 0.05 : 0;
      const targetRotY = mouseRef.current.x * 0.36 + Math.sin(t * 0.7) * 0.06 + speakTilt;
      const targetRotX = mouseRef.current.y * 0.18 + Math.cos(t * 0.55) * 0.025 + speakNod;
      headGroup.rotation.y += (targetRotY - headGroup.rotation.y) * 0.08;
      headGroup.rotation.x += (targetRotX - headGroup.rotation.x) * 0.08;
      bustGroup.position.y = 0.1 + Math.sin(t * 1.4) * 0.035;

      // 2. Articulacao REAL da mandibula / boca ao falar!
      const jawAngle = curState === "speaking" ? smoothAudio * 0.34 : 0.01;
      jawPivot.rotation.x += (jawAngle - jawPivot.rotation.x) * 0.4;
      jawPivot.position.y = -0.22 - jawPivot.rotation.x * 0.12;

      // 3. Piscada natural dos olhos a cada ~3-5s
      if (t > nextBlink) {
        blinkProgress = 1;
        nextBlink = t + 2.8 + Math.random() * 2.6;
      }
      if (blinkProgress > 0) {
        blinkProgress = Math.max(0, blinkProgress - dt * 7);
      }
      const eyeScaleY = blinkProgress > 0 ? Math.max(0.08, Math.abs(1 - blinkProgress * 2)) : 1;
      leftEye.scale.y = eyeScaleY;
      rightEye.scale.y = eyeScaleY;
      eyeMat.opacity = curState === "listening" || curState === "speaking" ? 1 : 0.82;

      // 4. Aneis orbitais da base
      const ringSpeed = curState === "thinking" ? 2.4 : curState === "speaking" ? 1.4 : 0.6;
      rings[0].rotation.z += dt * 0.35 * ringSpeed;
      rings[1].rotation.z -= dt * 0.65 * ringSpeed;
      rings[2].rotation.z += dt * 0.25 * ringSpeed;

      // 5. Feixe de varredura no THINKING
      if (curState === "thinking") {
        scanRingMat.opacity = 0.75;
        scanRing.position.y = -0.7 + ((t * 1.6) % 2.1);
      } else {
        scanRingMat.opacity += (0 - scanRingMat.opacity) * 0.15;
      }

      // 6. Ondas acusticas laterais 3D
      const wAmp =
        curState === "speaking"
          ? 0.16 + smoothAudio * 0.55
          : curState === "listening"
            ? 0.25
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
            0.05 +
            Math.sin(i * 0.55 + t * 12 * dir) *
              Math.cos(i * 0.2 - t * 4) *
              wAmp *
              env;
          attr.setY(i, yVal);
        }
        attr.needsUpdate = true;
      }

      // 7. Particulas subindo lentamente
      const dAttr = dustGeo.attributes.position as THREE.BufferAttribute;
      const dSpeed = curState === "thinking" ? 0.018 : 0.007;
      for (let i = 0; i < dustCount; i++) {
        let py = dAttr.getY(i) + dSpeed;
        if (py > 1.7) py = -1.7;
        dAttr.setY(i, py);
      }
      dAttr.needsUpdate = true;

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      renderer.dispose();
      dotTex.dispose();
      shouldersGeo.dispose();
      upperGeo.dispose();
      jawGeo.dispose();
      eyeGeo.dispose();
      crestGeo.dispose();
      scanRingGeo.dispose();
      dustGeo.dispose();
      wireMat.dispose();
      pointsMat.dispose();
      eyeMat.dispose();
      scanRingMat.dispose();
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
        className={compact ? "w-[540px] max-w-full h-[260px]" : "w-[760px] max-w-full h-[390px]"}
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
