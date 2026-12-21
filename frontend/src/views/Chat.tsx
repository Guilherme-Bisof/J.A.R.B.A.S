import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { chatAPI, learningAPI, projectsAPI } from "../api/client";
import { useStore } from "../store/useStore";
import type { Message, Project } from "../types";
import {
  Plus,
  Send,
  Trash2,
  MessageSquare,
  Bot,
  User,
  Loader2,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Database,
  Cpu,
  Network,
  Bell,
  X,
  FolderGit2,
  Eye,
  AlertTriangle,
  Sparkles,
  Radio,
  Square,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ptBR } from "date-fns/locale";
import MarkdownViewer from "../components/MarkdownViewer";
import JarbasPresence, {
  type PresenceState,
} from "../components/JarbasPresence";

/** Remove marcacoes Markdown para o narrador TTS falar texto limpo sem travar */
function stripMarkdownForSpeech(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " bloco de código omitido. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, t, alias) => alias || t)
    .replace(/!\[.*?\]\(.*?\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Escolhe a melhor voz pt-BR disponivel (prioriza vozes Natural/Neural/Google) */
function pickBestPortugueseVoice(): SpeechSynthesisVoice | null {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  const ptVoices = voices.filter((v) => v.lang.toLowerCase().startsWith("pt"));
  if (ptVoices.length === 0) return null;

  const preferred =
    ptVoices.find((v) =>
      /natural|neural|google|antonio|francisca/i.test(v.name),
    ) ||
    ptVoices.find((v) => v.lang.toLowerCase() === "pt-br") ||
    ptVoices[0];
  return preferred || null;
}

const VOICE_ERROR_MSG: Record<string, string> = {
  "not-allowed":
    "Permissão de microfone bloqueada. Libere o microfone no cadeado da barra de endereço do navegador.",
  "service-not-allowed":
    "Serviço de reconhecimento de voz bloqueado pelo navegador.",
  "audio-capture":
    "Nenhum microfone foi detectado pelo sistema. Verifique seu dispositivo de entrada no Windows.",
  network:
    "O reconhecimento de voz nativo do navegador (Chrome/Edge) falhou na conexão com o servidor de voz (comum no Brave ou offline). Na Sprint 6 entrará o Whisper 100% local.",
  "no-speech":
    "Nenhuma fala foi detectada. Clique no microfone e fale logo em seguida.",
  aborted: "Captura de voz interrompida.",
};

export default function Chat() {
  const store = useStore();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [learningBusy, setLearningBusy] = useState(false);
  const [learnNotice, setLearnNotice] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [ttsOn, setTtsOn] = useState(false);
  const [selectedVoice, setSelectedVoice] = useState<string>("jarbas_br");
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [continuousVoice, setContinuousVoice] = useState(false);
  const [wakeWordOnly, setWakeWordOnly] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [livePrompt, setLivePrompt] = useState("");
  const [liveReply, setLiveReply] = useState("");
  const [stageThinking, setStageThinking] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [showPresenceHeader, setShowPresenceHeader] = useState(false);
  const [loadingConvs, setLoadingConvs] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [toast, setToast] = useState<{ convId: string; title: string } | null>(
    null,
  );
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectScope, setProjectScope] = useState<string>(
    () => searchParams.get("project") || "",
  );
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const vadRafRef = useRef<number>(0);
  const continuousRef = useRef<boolean>(false);
  const wakeWordRef = useRef<boolean>(false);
  const voiceConvIdRef = useRef<string | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioRafRef = useRef<number>(0);

  useEffect(() => {
    continuousRef.current = continuousVoice;
  }, [continuousVoice]);

  useEffect(() => {
    wakeWordRef.current = wakeWordOnly;
  }, [wakeWordOnly]);

  const stopSpeaking = () => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    if (audioRafRef.current) {
      cancelAnimationFrame(audioRafRef.current);
      audioRafRef.current = 0;
    }
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
    setAudioLevel(0);
  };

  /** Sintese de voz neural brasileira via backend (/api/voice/tts) + Web Audio AnalyserNode */
  const speakResponse = async (rawMarkdown: string, voiceOverride?: string) => {
    stopSpeaking();

    try {
      const res = await fetch("/api/voice/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: rawMarkdown,
          voice: voiceOverride || selectedVoice,
        }),
      });
      if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioElRef.current = audio;

      // Conecta ao Web Audio AnalyserNode para animar o holograma em tempo real
      const AudioCtx =
        window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      const src = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      analyser.connect(ctx.destination);
      const dataArr = new Uint8Array(analyser.frequencyBinCount);

      const pumpLevel = () => {
        if (
          !audioElRef.current ||
          audioElRef.current.paused ||
          audioElRef.current.ended
        ) {
          setAudioLevel(0);
          return;
        }
        analyser.getByteFrequencyData(dataArr);
        let sum = 0;
        for (let i = 0; i < dataArr.length; i++) sum += dataArr[i];
        const avg = sum / dataArr.length / 115;
        setAudioLevel(Math.min(1, avg));
        audioRafRef.current = requestAnimationFrame(pumpLevel);
      };

      audio.onplay = () => {
        setSpeaking(true);
        if (ctx.state === "suspended") ctx.resume();
        audioRafRef.current = requestAnimationFrame(pumpLevel);
      };
      audio.onended = () => {
        setSpeaking(false);
        setAudioLevel(0);
        URL.revokeObjectURL(url);
        ctx.close().catch(() => {});
        // Em modo conversa continua, volta a escutar automaticamente apos falar
        if (continuousRef.current) {
          setTimeout(() => {
            if (continuousRef.current && !mediaRecRef.current) {
              startOfflineRecording();
            }
          }, 450);
        }
      };
      audio.onerror = () => {
        setSpeaking(false);
        setAudioLevel(0);
        URL.revokeObjectURL(url);
        ctx.close().catch(() => {});
      };

      await audio.play();
      return;
    } catch {
      // Fallback offline para speechSynthesis do navegador
      if ("speechSynthesis" in window) {
        const cleanText = stripMarkdownForSpeech(rawMarkdown);
        if (!cleanText) return;
        const utt = new SpeechSynthesisUtterance(cleanText);
        utt.lang = "pt-BR";
        utt.rate = 1.02;
        const voice = pickBestPortugueseVoice();
        if (voice) utt.voice = voice;
        utt.onstart = () => setSpeaking(true);
        utt.onend = () => {
          setSpeaking(false);
          setAudioLevel(0);
        };
        utt.onerror = () => {
          setSpeaking(false);
          setAudioLevel(0);
        };
        window.speechSynthesis.speak(utt);
      }
    }
  };

  const isActiveTyping = Boolean(
    stageThinking || (store.activeConvId && store.typingByConv[store.activeConvId]),
  );
  const presenceState: PresenceState = listening
    ? "listening"
    : isActiveTyping
      ? "thinking"
      : speaking
        ? "speaking"
        : "idle";
  const activeConv =
    store.conversations.find((c) => c.id === store.activeConvId) || null;
  const activeConvProject = activeConv?.project_id
    ? projects.find((p) => p.id === activeConv.project_id) || null
    : null;

  // Carrega projetos e sincroniza query param ?project=
  useEffect(() => {
    projectsAPI
      .getAll()
      .then((r) => setProjects(r.data))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const qp = searchParams.get("project");
    const qVoice = searchParams.get("voice");
    const qDelay = Number(searchParams.get("delay") || "0");

    if (qp) {
      setProjectScope(qp);
      store.setActiveConv(null);
    }

    if (qVoice === "1") {
      // Modo hands-free acionado por duas palmas: conversa direto na tela do holograma 3D!
      setSearchParams({}, { replace: true });
      store.setActiveConv(null);
      setTtsOn(true);
      setContinuousVoice(true);
      continuousRef.current = true;
      const waitMs = Number.isFinite(qDelay) && qDelay > 0 ? qDelay : 800;
      setTimeout(() => {
        if (continuousRef.current && !mediaRecRef.current) {
          startOfflineRecording();
        }
      }, waitMs);
    } else if (qp) {
      setSearchParams({}, { replace: true });
    }
  }, [searchParams]);

  // Carrega conversas ao montar ou ao trocar escopo de projeto
  useEffect(() => {
    setLoadingConvs(true);
    chatAPI.getConversations(projectScope || undefined).then((r) => {
      store.setConversations(r.data);
      // Garante que a conversa ativa pertence ao escopo atual
      const curActive = useStore.getState().activeConvId;
      if (curActive && !r.data.some((c) => c.id === curActive)) {
        store.setActiveConv(null);
      }
      setLoadingConvs(false);
    });
  }, [projectScope]);

  // Carrega mensagens quando a conversa ativa muda (protegido contra race condition)
  useEffect(() => {
    const convId = store.activeConvId;
    if (!convId) return;
    let cancelled = false;
    setLoadingMsgs(true);
    chatAPI.getMessages(convId).then((r) => {
      if (!cancelled && useStore.getState().activeConvId === convId) {
        store.setMessages(r.data);
        setLoadingMsgs(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [store.activeConvId]);

  // Auto-scroll
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [store.messages, isActiveTyping]);

  const newConversation = async () => {
    const r = await chatAPI.createConversation(
      "New Conversation",
      projectScope || null,
    );
    store.addConversation(r.data);
    store.setActiveConv(r.data.id);
    store.setMessages([]);
  };

  const deleteConversation = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    await chatAPI.deleteConversation(id);
    store.removeConversation(id);
    if (store.activeConvId === id) store.setActiveConv(null);
  };

  const send = async (overrideText?: string) => {
    const text = (typeof overrideText === "string" ? overrideText : input).trim();
    if (!text) return;

    let targetConvId = useStore.getState().activeConvId;
    const isHologramStage = !targetConvId;

    // Se estiver na tela cheia do holograma 3D, cria/reusa uma sessao de voz silenciosa sem sair da tela
    if (isHologramStage) {
      if (stageThinking) return;
      if (!voiceConvIdRef.current) {
        try {
          const r = await chatAPI.createConversation("Sessão de Voz", projectScope || null);
          store.addConversation(r.data);
          voiceConvIdRef.current = r.data.id;
        } catch {
          return;
        }
      }
      targetConvId = voiceConvIdRef.current;
      setLivePrompt(text);
      setLiveReply("");
      setStageThinking(true);
    } else if (useStore.getState().typingByConv[targetConvId!]) {
      return;
    }

    if (typeof overrideText !== "string") setInput("");
    const tempUserId = `temp-u-${Date.now()}`;
    const tempAsstId = `temp-a-${Date.now()}`;
    let streamBubbleAdded = false;

    if (!isHologramStage) {
      store.pushMessage({
        id: tempUserId,
        conversation_id: targetConvId!,
        role: "user",
        content: text,
        created_at: new Date().toISOString(),
      });
    }
    store.setConvTyping(targetConvId!, true);

    try {
      const response = await fetch("/api/chat/send/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversation_id: targetConvId, content: text }),
      });

      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      let streamSources: Message["sources"] = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const events = buffer.split("\n\n");
        buffer = events.pop() || "";

        for (const rawEvent of events) {
          const line = rawEvent.trim();
          if (!line.startsWith("data:")) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;

          let evt: any;
          try {
            evt = JSON.parse(jsonStr);
          } catch {
            continue;
          }

          const cur = useStore.getState();

          if (evt.type === "meta") {
            streamSources = evt.sources || [];
            if (cur.activeConvId === targetConvId && evt.user_message) {
              cur.replaceMessage(tempUserId, evt.user_message);
            }
          } else if (evt.type === "token" && evt.content) {
            if (isHologramStage) {
              setLiveReply((prev) => prev + evt.content);
            }
            if (cur.activeConvId === targetConvId) {
              if (!streamBubbleAdded) {
                streamBubbleAdded = true;
                cur.pushMessage({
                  id: tempAsstId,
                  conversation_id: targetConvId!,
                  role: "assistant",
                  content: evt.content,
                  sources: streamSources,
                  created_at: new Date().toISOString(),
                });
              } else {
                cur.appendMessageContent(tempAsstId, evt.content);
              }
            }
          } else if (evt.type === "done" && evt.assistant_message) {
            const targetConv = cur.conversations.find(
              (c) => c.id === targetConvId,
            );
            const resolvedTitle =
              evt.title ||
              (targetConv && targetConv.title !== "New Conversation"
                ? targetConv.title
                : text.slice(0, 45) + (text.length > 45 ? "…" : ""));

            if (targetConv) {
              cur.updateConversation({
                ...targetConv,
                title: resolvedTitle,
                updated_at: new Date().toISOString(),
              });
            }

            if (isHologramStage) {
              setLiveReply(evt.assistant_message.content);
              speakResponse(evt.assistant_message.content);
            } else if (cur.activeConvId === targetConvId) {
              if (streamBubbleAdded) {
                cur.replaceMessage(tempAsstId, evt.assistant_message);
              } else {
                cur.pushMessage(evt.assistant_message);
              }
              if (ttsOn) {
                speakResponse(evt.assistant_message.content);
              }
            } else {
              cur.markConvUnread(targetConvId!);
              setToast({ convId: targetConvId!, title: resolvedTitle });
            }
          }
        }
      }
    } catch {
      const errMsg =
        "Falha ao conectar ao backend do J.A.R.B.A.S. Verifique se o servidor e o Ollama estão ativos.";
      if (isHologramStage) {
        setLiveReply(errMsg);
      } else if (targetConvId && useStore.getState().activeConvId === targetConvId) {
        useStore.getState().pushMessage({
          id: Date.now().toString(),
          conversation_id: targetConvId,
          role: "assistant",
          content: errMsg,
          created_at: new Date().toISOString(),
        });
      }
    } finally {
      if (targetConvId) useStore.getState().setConvTyping(targetConvId, false);
      if (isHologramStage) setStageThinking(false);
    }
  };

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  const stopOfflineRecording = () => {
    if (vadRafRef.current) {
      cancelAnimationFrame(vadRafRef.current);
      vadRafRef.current = 0;
    }
    if (mediaRecRef.current && mediaRecRef.current.state !== "inactive") {
      try {
        mediaRecRef.current.stop();
      } catch {}
    }
    mediaRecRef.current = null;
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setListening(false);
  };

  const startOfflineRecording = async () => {
    setVoiceError(null);
    stopSpeaking(); // Interrupcao imediata de fala (barge-in)

    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceError("Microfone indisponível neste navegador.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      mediaRecRef.current = recorder;

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      // VAD (Detector de silencio) para encerrar fala automaticamente
      const AudioCtx =
        window.AudioContext || (window as any).webkitAudioContext;
      const vadCtx = new AudioCtx();
      const source = vadCtx.createMediaStreamSource(stream);
      const analyser = vadCtx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const timeData = new Uint8Array(analyser.fftSize);

      let heardSpeech = false;
      let silenceStart = 0;
      const startedAt = performance.now();

      const checkVad = () => {
        if (!mediaRecRef.current || mediaRecRef.current.state !== "recording") {
          vadCtx.close().catch(() => {});
          return;
        }
        analyser.getByteTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const norm = (timeData[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        const now = performance.now();

        if (rms > 0.025) {
          heardSpeech = true;
          silenceStart = 0;
        } else if (heardSpeech) {
          if (!silenceStart) silenceStart = now;
          if (now - silenceStart > 1350) {
            vadCtx.close().catch(() => {});
            stopOfflineRecording();
            return;
          }
        } else if (now - startedAt > 12000) {
          vadCtx.close().catch(() => {});
          stopOfflineRecording();
          return;
        }
        vadRafRef.current = requestAnimationFrame(checkVad);
      };

      recorder.onstop = async () => {
        vadCtx.close().catch(() => {});
        if (mediaStreamRef.current) {
          mediaStreamRef.current.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
        }
        mediaRecRef.current = null;
        setListening(false);

        const blob = new Blob(chunks, { type: mimeType || "audio/webm" });
        if (blob.size < 600 || !heardSpeech) {
          if (continuousRef.current) {
            setTimeout(() => {
              if (continuousRef.current && !mediaRecRef.current) {
                startOfflineRecording();
              }
            }, 400);
          }
          return;
        }

        setTranscribing(true);
        try {
          const form = new FormData();
          form.append("file", blob, "voice.webm");
          form.append("language", "pt");
          const res = await fetch("/api/voice/stt", {
            method: "POST",
            body: form,
          });
          if (!res.ok) throw new Error(`STT HTTP ${res.status}`);
          const data = await res.json();
          let transcript = String(data.text || "").trim();

          if (!transcript) {
            if (continuousRef.current) {
              setTimeout(() => {
                if (continuousRef.current && !mediaRecRef.current) {
                  startOfflineRecording();
                }
              }, 400);
            }
            return;
          }

          // Filtro opcional de Wake Word ("Jarbas") no modo continuo
          if (continuousRef.current && wakeWordRef.current) {
            const wakeRegex = /\bjarb[ae]s\b[:,]?\s*/i;
            if (!wakeRegex.test(transcript)) {
              setTimeout(() => {
                if (continuousRef.current && !mediaRecRef.current) {
                  startOfflineRecording();
                }
              }, 400);
              return;
            }
            transcript = transcript.replace(wakeRegex, "").trim();
            if (!transcript) return;
          }

          if (continuousRef.current || !useStore.getState().activeConvId) {
            send(transcript);
          } else {
            setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
          }
        } catch (err: any) {
          setVoiceError(
            `Erro no Whisper offline: ${err?.message || "falha na transcrição"}`,
          );
        } finally {
          setTranscribing(false);
        }
      };

      recorder.start(250);
      setListening(true);
      vadRafRef.current = requestAnimationFrame(checkVad);
    } catch (err: any) {
      setListening(false);
      setVoiceError(
        err?.name === "NotAllowedError"
          ? VOICE_ERROR_MSG["not-allowed"]
          : `Não foi possível acessar o microfone: ${err?.message || "erro"}`,
      );
    }
  };

  const toggleVoice = () => {
    if (listening) {
      stopOfflineRecording();
    } else {
      startOfflineRecording();
    }
  };

  const toggleContinuousVoice = () => {
    const next = !continuousVoice;
    setContinuousVoice(next);
    if (next) {
      setTtsOn(true);
      setShowPresenceHeader(true);
      startOfflineRecording();
    } else {
      stopOfflineRecording();
    }
  };

  return (
    <div className="flex h-full">
      {/*  Barra lateral  */}
      <div className="hidden md:flex w-56 flex-shrink-0 bg-j-surface border-r border-j-border flex-col">
        <div className="p-3 space-y-2 border-b border-j-border">
          <button
            onClick={newConversation}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg
                       bg-j-cyan/10 hover:bg-j-cyan/20 text-j-cyan text-sm font-medium
                       transition-all border border-j-cyan/20"
          >
            <Plus className="w-4 h-4" /> New Chat
          </button>
          <select
            value={projectScope}
            onChange={(e) => {
              setProjectScope(e.target.value);
              store.setActiveConv(null);
            }}
            className="w-full bg-j-card border border-j-border rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-j-text outline-none focus:border-j-purple/50"
            title="Filtrar e isolar contexto do Chat por Projeto"
          >
            <option value="">ESCOPO // GERAL (COFRE)</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id} className="bg-j-card">
                PROJETO // {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {loadingConvs ? (
            [1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-9 bg-j-hover rounded-lg animate-pulse"
              />
            ))
          ) : store.conversations.length === 0 ? (
            <p className="text-center text-xs text-j-muted py-8">
              No conversations
            </p>
          ) : (
            store.conversations.map((c) => {
              const isConvTyping = Boolean(store.typingByConv[c.id]);
              const isConvUnread = Boolean(store.unreadByConv[c.id]);
              return (
                <div
                  key={c.id}
                  onClick={() => store.setActiveConv(c.id)}
                  className={`group flex items-center gap-2 px-3 py-2.5 rounded-lg cursor-pointer
                                transition-all ${
                                  store.activeConvId === c.id
                                    ? "bg-j-cyan/10 border border-j-cyan/20 text-j-cyan"
                                    : "border border-transparent text-j-muted hover:bg-j-hover hover:text-j-text"
                                }`}
                >
                  {isConvTyping ? (
                    <Loader2 className="w-3.5 h-3.5 flex-shrink-0 animate-spin text-j-purpleBright" />
                  ) : (
                    <MessageSquare className="w-3.5 h-3.5 flex-shrink-0" />
                  )}
                  <span className="text-xs flex-1 truncate">{c.title}</span>
                  {isConvUnread && !isConvTyping && (
                    <span
                      className="w-2 h-2 rounded-full bg-j-purpleBright flex-shrink-0 animate-core-pulse"
                      title="Nova resposta disponível"
                    />
                  )}
                  <button
                    onClick={(e) => deleteConversation(c.id, e)}
                    className="opacity-0 group-hover:opacity-100 hover:text-red-400 transition-all"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/*  Chat area  */}
      <div className="relative flex-1 flex flex-col min-w-0">
        {/* Notificacao HUD quando outro chat termina em segundo plano */}
        {toast && (
          <div className="absolute top-4 right-5 z-30 hud-panel rounded-lg px-4 py-3 flex items-center gap-3 max-w-sm animate-hud-enter">
            <Bell className="w-4 h-4 text-j-purpleBright flex-shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-mono text-j-purpleBright tracking-wider">
                RESPOSTA PRONTA
              </p>
              <p className="text-xs text-white truncate">{toast.title}</p>
            </div>
            <button
              onClick={() => {
                store.setActiveConv(toast.convId);
                setToast(null);
              }}
              className="px-2.5 py-1 rounded bg-j-purple/20 hover:bg-j-purple/30 text-j-purpleBright text-[11px] font-mono border border-j-purple/40"
            >
              Abrir
            </button>
            <button
              onClick={() => setToast(null)}
              className="text-j-muted hover:text-j-text"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {!store.activeConvId ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center p-6 animate-hud-enter overflow-y-auto">
            <JarbasPresence state={presenceState} audioLevel={audioLevel} />

            {/* Legenda ao vivo da conversa direto no holograma */}
            {livePrompt || liveReply ? (
              <div className="w-full max-w-xl hud-panel rounded-lg p-4 text-left space-y-2 max-h-48 overflow-y-auto">
                {livePrompt && (
                  <p className="text-[11px] font-mono text-j-purpleBright">
                    VOCÊ // <span className="text-j-muted">{livePrompt}</span>
                  </p>
                )}
                {liveReply ? (
                  <div className="text-xs text-j-text leading-relaxed">
                    <MarkdownViewer content={liveReply} />
                  </div>
                ) : (
                  <p className="text-xs font-mono text-j-muted flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-j-purpleBright" />
                    Processando resposta...
                  </p>
                )}
              </div>
            ) : (
              <div className="mt-1">
                <h2 className="text-xl font-bold text-white mb-1">
                  J.A.R.B.A.S. Pronto
                </h2>
                <p className="text-j-muted text-xs max-w-md">
                  Fale diretamente aqui pelo microfone ou digite abaixo — sem precisar abrir um chat antes.
                </p>
              </div>
            )}

            {voiceError && (
              <div className="w-full max-w-xl px-3 py-2 rounded bg-red-500/15 border border-red-500/40 text-xs text-red-300 font-mono">
                {voiceError}
              </div>
            )}

            {/* Controles diretos de voz na tela do holograma */}
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                onClick={toggleVoice}
                disabled={transcribing}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg font-mono text-xs uppercase tracking-wider border transition-all ${
                  listening
                    ? "bg-red-500/20 text-red-300 border-red-500/60 animate-pulse"
                    : transcribing
                      ? "bg-j-purple/20 text-j-purpleBright border-j-purple/50"
                      : "bg-j-purple/20 hover:bg-j-purple/30 text-white border-j-purple/50"
                }`}
              >
                {transcribing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Transcrevendo...
                  </>
                ) : listening ? (
                  <>
                    <MicOff className="w-3.5 h-3.5" /> Ouvindo... (Clique p/ parar)
                  </>
                ) : (
                  <>
                    <Mic className="w-3.5 h-3.5 text-j-purpleBright" /> Falar Agora
                  </>
                )}
              </button>

              <button
                onClick={toggleContinuousVoice}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-mono text-xs border transition-colors ${
                  continuousVoice
                    ? "bg-j-purple/25 text-white border-j-purple/60 animate-pulse"
                    : "bg-j-surface hover:bg-j-hover text-j-muted hover:text-white border-j-border"
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                {continuousVoice ? "Voz Contínua ON" : "Voz Contínua"}
              </button>

              {speaking && (
                <button
                  onClick={stopSpeaking}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-mono text-xs bg-red-500/15 text-red-300 border border-red-500/40 hover:bg-red-500/25"
                >
                  <Square className="w-3 h-3 fill-current" /> Parar Fala
                </button>
              )}

              {voiceConvIdRef.current && (
                <button
                  onClick={() => store.setActiveConv(voiceConvIdRef.current)}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg font-mono text-xs bg-j-surface hover:bg-j-hover text-j-muted hover:text-j-purpleBright border border-j-border"
                >
                  <MessageSquare className="w-3.5 h-3.5" /> Ver Chat Completo
                </button>
              )}
            </div>

            {/* Campo rapido para digitar tambem direto na tela do holograma */}
            <div className="w-full max-w-xl flex items-center gap-2 bg-j-card border border-j-border rounded-xl px-3 py-2 focus-within:border-j-purple/50">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder="Ou digite diretamente para o J.A.R.B.A.S. aqui..."
                className="flex-1 bg-transparent text-sm text-j-text placeholder-j-dim outline-none px-1"
              />
              <button
                onClick={() => send()}
                disabled={!input.trim() || isActiveTyping}
                className="p-2 rounded-lg bg-j-purple/20 hover:bg-j-purple/30 text-j-purpleBright border border-j-purple/40 disabled:opacity-30"
              >
                {isActiveTyping ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Barra superior da conversa (Projeto + Toggle Presenca Gideon) */}
            <div className="px-6 py-2 bg-j-surface border-b border-j-border flex items-center justify-between text-[11px] font-mono">
              {activeConvProject ? (
                <span className="flex items-center gap-2 text-j-purpleBright">
                  <FolderGit2 className="w-3.5 h-3.5" />
                  CONTEXTO ISOLADO // PROJETO: {activeConvProject.name}
                </span>
              ) : (
                <span className="text-j-muted">
                  ESCOPO // COFRE GERAL + GRAFO
                </span>
              )}
              <div className="flex items-center gap-2">
                <select
                  value={selectedVoice}
                  onChange={(e) => setSelectedVoice(e.target.value)}
                  className="bg-j-card border border-j-border rounded px-2 py-1 text-[10px] font-mono text-j-text outline-none focus:border-j-purple/50"
                  title="Escolher voz (Híbrido: Neural PT-BR + Fallback Local Offline)"
                >
                  <option value="jarbas_br" className="bg-j-card">VOZ // J.A.R.B.A.S. BR (BARÍTONO CALMO)</option>
                  <option value="antonio_grave" className="bg-j-card">VOZ // J.A.R.B.A.S. GRAVE PROFUNDO</option>
                  <option value="antonio" className="bg-j-card">VOZ // ANTONIO NATURAL (PT-BR)</option>
                  <option value="jarbas" className="bg-j-card">VOZ // OFFLINE KOKORO (PT-BR)</option>
                  <option value="cadu" className="bg-j-card">VOZ // OFFLINE PIPER (CADU)</option>
                </select>
                <button
                  onClick={() => {
                    setShowPresenceHeader(true);
                    speakResponse(
                      "Boa tarde, senhor. Todos os sistemas locais estão operacionais. Suponho que tenha mais uma ideia ambiciosa para hoje.",
                      selectedVoice,
                    );
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded border text-[10px] bg-j-card text-j-purpleBright border-j-purple/40 hover:bg-j-purple/20 transition-colors"
                  title="Testar voz neural local (Piper) + movimento labial 3D"
                >
                  <Volume2 className="w-3 h-3" /> Testar Voz
                </button>
                <button
                  onClick={async () => {
                    if (!store.activeConvId || learningBusy) return;
                    setLearningBusy(true);
                    setLearnNotice(null);
                    try {
                      const res = await learningAPI.analyzeConversation(store.activeConvId);
                      window.dispatchEvent(new Event("jarbas:inbox-updated"));
                      setLearnNotice(
                        res.data.created_count > 0
                          ? `${res.data.created_count} aprendizado(s) enviado(s) para o Knowledge Inbox.`
                          : "Nenhum fato novo relevante detectado nesta conversa.",
                      );
                    } catch {
                      setLearnNotice("Erro ao analisar conversa.");
                    } finally {
                      setLearningBusy(false);
                    }
                  }}
                  disabled={learningBusy}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded border text-[10px] bg-j-card text-j-purpleBright border-j-purple/40 hover:bg-j-purple/20 transition-colors disabled:opacity-50"
                  title="Extrair fatos, decisões e preferências desta conversa para o Knowledge Inbox"
                >
                  {learningBusy ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  Aprender
                </button>
                <button
                  onClick={toggleContinuousVoice}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded border text-[10px] transition-colors ${
                    continuousVoice
                      ? "bg-j-purple/25 text-white border-j-purple/60 animate-pulse"
                      : "bg-j-card text-j-muted border-j-border hover:text-j-purpleBright"
                  }`}
                  title="Conversa contínua 100% offline (Whisper STT + VAD + resposta falada automática)"
                >
                  <Radio className="w-3 h-3" />
                  {continuousVoice ? "Voz Contínua ON" : "Voz Contínua"}
                </button>
                {continuousVoice && (
                  <button
                    onClick={() => setWakeWordOnly(!wakeWordOnly)}
                    className={`px-2 py-1 rounded border text-[10px] transition-colors ${
                      wakeWordOnly
                        ? "bg-j-purple/20 text-j-purpleBright border-j-purple/50"
                        : "bg-j-card text-j-muted border-j-border hover:text-j-text"
                    }`}
                    title='Quando ativo, só responde se você disser "Jarbas"'
                  >
                    {wakeWordOnly ? 'Wake: "Jarbas"' : "Wake: Livre"}
                  </button>
                )}
                {speaking && (
                  <button
                    onClick={stopSpeaking}
                    className="flex items-center gap-1 px-2.5 py-1 rounded border text-[10px] bg-red-500/15 text-red-400 border-red-500/40 hover:bg-red-500/25 transition-colors"
                    title="Interromper fala atual do J.A.R.B.A.S."
                  >
                    <Square className="w-2.5 h-2.5 fill-current" /> Parar Fala
                  </button>
                )}
                <button
                  onClick={() => setShowPresenceHeader(!showPresenceHeader)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded border text-[10px] transition-colors ${
                    showPresenceHeader
                      ? "bg-j-purple/20 text-j-purpleBright border-j-purple/50"
                      : "bg-j-card text-j-muted border-j-border hover:text-j-text"
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  {showPresenceHeader ? "Ocultar Presença" : "Modo Presença"}
                </button>
              </div>
            </div>

            {showPresenceHeader && (
              <div className="bg-j-bg border-b border-j-border py-2 flex justify-center animate-hud-enter">
                <JarbasPresence
                  compact
                  state={presenceState}
                  audioLevel={audioLevel}
                />
              </div>
            )}

            {learnNotice && (
              <div className="px-6 py-2 bg-j-purple/15 border-b border-j-purple/30 flex items-center justify-between text-xs font-mono text-j-purpleBright">
                <span>{learnNotice}</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => navigate("/inbox")}
                    className="px-2.5 py-0.5 rounded bg-j-purple/25 hover:bg-j-purple/35 text-white border border-j-purple/50 text-[10px]"
                  >
                    Abrir Inbox
                  </button>
                  <button
                    onClick={() => setLearnNotice(null)}
                    className="text-j-muted hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Mensagens */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {loadingMsgs ? (
                <div className="flex justify-center py-12">
                  <Loader2 className="w-5 h-5 animate-spin text-j-cyan/40" />
                </div>
              ) : store.messages.length === 0 ? (
                <p className="text-center text-j-muted text-sm py-12">
                  Conversation started. Send your first message.
                </p>
              ) : (
                store.messages.map((m) => <Bubble key={m.id} msg={m} />)
              )}

              {isActiveTyping && (
                <div className="flex gap-3 items-start animate-hud-enter">
                  <Avatar assistant />
                  <div className="hud-panel rounded-lg px-4 py-3 flex items-center gap-3">
                    <div className="flex gap-1 items-end h-4">
                      <div className="w-1 h-4 bg-j-purple rounded-sm eq-1" />
                      <div className="w-1 h-4 bg-j-purpleBright rounded-sm eq-2" />
                      <div className="w-1 h-4 bg-j-purple rounded-sm eq-3" />
                      <div className="w-1 h-4 bg-j-purpleBright rounded-sm eq-4" />
                    </div>
                    <span className="text-[10px] font-mono tracking-[0.16em] text-j-purpleBright">
                      PROCESSANDO...
                    </span>
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>

            {/* Input */}
            <div className="p-4 border-t border-j-border">
              {voiceError && (
                <div className="mb-2.5 px-3 py-2 rounded-lg bg-j-card border border-j-red/40 flex items-center justify-between gap-2 text-xs text-j-red animate-hud-enter">
                  <span className="flex items-center gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
                    {voiceError}
                  </span>
                  <button
                    onClick={() => setVoiceError(null)}
                    className="text-j-muted hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <div className="flex gap-2 items-end bg-j-card border border-j-border rounded-xl p-2">
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKey}
                  placeholder="Message J.A.R.B.A.S.  —  Shift+Enter for new line"
                  rows={1}
                  style={{ minHeight: 36, maxHeight: 160 }}
                  className="flex-1 bg-transparent text-sm text-j-text placeholder-j-dim
                             resize-none outline-none px-2 py-1 leading-relaxed"
                  onInput={(e) => {
                    const t = e.currentTarget;
                    t.style.height = "auto";
                    t.style.height = Math.min(t.scrollHeight, 160) + "px";
                  }}
                />
                <div className="flex gap-1.5 flex-shrink-0">
                  {/* TTS toggle */}
                  <button
                    onClick={() => setTtsOn(!ttsOn)}
                    title={
                      ttsOn ? "Disable voice output" : "Enable voice output"
                    }
                    className={`p-2 rounded-lg transition-all ${
                      ttsOn
                        ? "bg-j-cyan/10 text-j-cyan border border-j-cyan/30"
                        : "text-j-muted hover:text-j-text hover:bg-j-hover"
                    }`}
                  >
                    {ttsOn ? (
                      <Volume2 className="w-4 h-4" />
                    ) : (
                      <VolumeX className="w-4 h-4" />
                    )}
                  </button>

                  {/* Input por voz (Whisper 100% Offline) */}
                  <button
                    onClick={toggleVoice}
                    disabled={transcribing}
                    title={
                      transcribing
                        ? "Transcrevendo áudio offline (Whisper)..."
                        : listening
                          ? "Parar gravação"
                          : "Falar (Whisper 100% offline)"
                    }
                    className={`p-2 rounded-lg transition-all ${
                      transcribing
                        ? "bg-j-purple/20 text-j-purpleBright border border-j-purple/40"
                        : listening
                          ? "bg-red-400/10 text-red-400 border border-red-400/30 animate-pulse"
                          : "text-j-muted hover:text-j-text hover:bg-j-hover"
                    }`}
                  >
                    {transcribing ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : listening ? (
                      <MicOff className="w-4 h-4" />
                    ) : (
                      <Mic className="w-4 h-4" />
                    )}
                  </button>

                  {/* Enviar */}
                  <button
                    onClick={() => send()}
                    disabled={!input.trim() || isActiveTyping}
                    className="p-2 rounded-lg bg-j-cyan/10 hover:bg-j-cyan/20 text-j-cyan
                               transition-all border border-j-cyan/20
                               disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    {isActiveTyping ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
              <p className="text-[10px] text-center text-j-dim mt-2">
                Enter to send · Shift+Enter for newline · Mic for voice input ·
                Speaker for voice output
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Avatar({ assistant = false }: { assistant?: boolean }) {
  return (
    <div
      className={`w-7 h-7 rounded-md flex items-center justify-center flex-shrink-0 mt-0.5 ${
        assistant
          ? "bg-j-hover border border-j-purple/50 text-j-purpleBright"
          : "bg-j-card border border-j-border text-j-muted"
      }`}
    >
      {assistant ? (
        <Bot className="w-3.5 h-3.5" />
      ) : (
        <User className="w-3.5 h-3.5" />
      )}
    </div>
  );
}

function Bubble({ msg }: { msg: Message }) {
  const isUser = msg.role === "user";
  const navigate = useNavigate();
  const sources = msg.sources || [];

  return (
    <div
      className={`flex gap-3 items-start ${isUser ? "flex-row-reverse" : ""}`}
    >
      <Avatar assistant={!isUser} />
      <div
        className={`max-w-[80%] flex flex-col gap-1.5 ${isUser ? "items-end" : "items-start"}`}
      >
        <div
          className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
            isUser
              ? "bg-j-cyan/10 border border-j-cyan/20 text-j-text rounded-tr-sm whitespace-pre-wrap"
              : "bg-j-card border border-j-border text-j-text rounded-tl-sm"
          }`}
        >
          {isUser ? msg.content : <MarkdownViewer content={msg.content} />}

          {/* Rodape deterministico de origem / fontes da resposta */}
          {!isUser && (
            <div className="mt-3 pt-2.5 border-t border-j-border/80 flex flex-wrap items-center gap-1.5">
              {sources.length > 0 ? (
                <>
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono tracking-wider text-j-purpleBright mr-1">
                    <Database className="w-3 h-3" />
                    FONTES DO COFRE:
                  </span>
                  {sources.map((src) => (
                    <button
                      key={`${src.id}-${src.via}`}
                      type="button"
                      onClick={() =>
                        navigate(
                          `/knowledge?item=${encodeURIComponent(src.id)}`,
                        )
                      }
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono border transition-colors ${
                        src.via === "graph"
                          ? "bg-j-surface text-j-muted border-j-border hover:border-j-purple/50 hover:text-j-purpleBright"
                          : "bg-j-purple/15 text-j-purpleBright border-j-purple/40 hover:bg-j-purple/25"
                      }`}
                      title={
                        src.via === "graph"
                          ? `Puxado via grafo (${src.link_type || "link"}) — clique para abrir`
                          : src.via === "semantic"
                            ? `Match semântico por significado (${src.item_type}) — clique para abrir`
                            : src.via === "hybrid"
                              ? `Match híbrido FTS5 + Semântico (${src.item_type}) — clique para abrir`
                              : `Match direto no Cofre (${src.item_type}) — clique para abrir`
                      }
                    >
                      {src.via === "graph" && (
                        <Network className="w-2.5 h-2.5" />
                      )}
                      <span>
                        {src.title}
                        {src.page_number ? ` · Pág. ${src.page_number}` : ""}
                      </span>
                    </button>
                  ))}
                </>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[10px] font-mono tracking-wider text-j-muted">
                  <Cpu className="w-3 h-3 text-j-dim" />
                  ORIGEM // CONHECIMENTO INTERNO (LLAMA3 LOCAL)
                </span>
              )}
            </div>
          )}
        </div>
        <span className="text-[10px] text-j-dim px-1">
          {formatDistanceToNow(new Date(msg.created_at), {
            addSuffix: true,
            locale: ptBR,
          })}
        </span>
      </div>
    </div>
  );
}
