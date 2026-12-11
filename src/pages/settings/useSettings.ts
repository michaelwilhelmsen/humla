import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  ipc,
  onDiarizeDownloadProgress,
  onLocalModelDownloadError,
  onLocalModelProgress,
  type DiarizeEngine,
  type LocalModelStatus,
  type ProviderConfig,
  type TranscribeConfig,
} from "../../lib/ipc";
import { DIARIZE_ENGINES } from "../../lib/diarizeEngine";
import {
  localConfig,
  recommendedTranscriber,
  whisperQuality,
  withRow,
  withWhisperQuality,
  type PendingChoice,
} from "../../lib/transcribers";
import { onSettingChange, writeSetting } from "../../lib/settingsBus";
import {
  DEFAULTS,
  EMPTY_DIARIZE_STATE,
  EMPTY_LOCAL_STATE,
  type DiarizeState,
  type EditableKey,
  type LocalState,
} from "./types";

// One hook to own every piece of Settings page state plus the handlers
// the tabs need. Pulled out of the page component so individual tabs
// can grab only the slices they care about, and so the page renders
// stay focused on layout.
export function useSettings() {
  const [local, setLocal] = useState<LocalState>(EMPTY_LOCAL_STATE);
  // One per engine, so each can be downloaded or deleted on its own whichever
  // `diarize_model` selects.
  const [diarize, setDiarize] = useState<Record<DiarizeEngine, DiarizeState>>({
    nemotron3: EMPTY_DIARIZE_STATE,
    community1: EMPTY_DIARIZE_STATE,
  });
  const updateDiarize = useCallback(
    (engine: DiarizeEngine, f: (s: DiarizeState) => DiarizeState) =>
      setDiarize((p) => ({ ...p, [engine]: f(p[engine]) })),
    [],
  );
  const loadDiarizeStatuses = useCallback(async () => {
    const statuses = await Promise.all(
      DIARIZE_ENGINES.map((e) => ipc.diarizeStatus(e).catch(() => null)),
    );
    DIARIZE_ENGINES.forEach((engine, i) =>
      updateDiarize(engine, (d) => ({ ...d, status: statuses[i] })),
    );
  }, [updateDiarize]);
  const [s, setS] = useState<Record<EditableKey, string>>(DEFAULTS);
  const [transcribeConfig, setTranscribeConfig] = useState<TranscribeConfig>({
    default: { provider: "openai", model: "whisper-1" },
    per_language: {},
  });

  // The local download listeners below outlive the render that bound them, so
  // they read the config and pending choices through refs.
  const configRef = useRef(transcribeConfig);
  const pendingRef = useRef<Record<string, PendingChoice>>({});
  const [pending, setPendingState] = useState<Record<string, PendingChoice>>({});
  const setPending = useCallback((f: (p: Record<string, PendingChoice>) => Record<string, PendingChoice>) => {
    pendingRef.current = f(pendingRef.current);
    setPendingState(pendingRef.current);
  }, []);

  // The stored settings and transcription config. `live` is asked before each
  // write so an unmounted or superseded load changes nothing.
  const loadStored = useCallback(async (live: () => boolean) => {
    const cfg = await ipc.getTranscribeConfig().catch(() => null);
    if (!live()) return;
    if (cfg) {
      configRef.current = cfg;
      setTranscribeConfig(cfg);
    }
    const entries = await Promise.all(
      (Object.keys(DEFAULTS) as EditableKey[]).map(
        async (key) => [key, (await ipc.getSetting(key)) ?? DEFAULTS[key]] as const,
      ),
    );
    if (!live()) return;
    setS(Object.fromEntries(entries) as Record<EditableKey, string>);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [models] = await Promise.all([ipc.localModels(), loadDiarizeStatuses()]);
      if (cancelled) return;
      setLocal((p) => ({ ...p, models }));
      await loadStored(() => !cancelled);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadDiarizeStatuses, loadStored]);

  // An arriving policy can rewrite settings in the backend (`apply_local_only`),
  // which says so with its own event; reload them, or the next edit here writes
  // the stale value back. Nothing else reloads them.
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen("org_settings_rewritten", () => void loadStored(() => !cancelled)).then((u) => {
      if (cancelled) u();
      else unlisten = u;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [loadStored]);

  // A write from another view, such as Home's offer switching the engine once
  // its model is ready, while this dialog is open over it.
  useEffect(
    () =>
      onSettingChange((key, value) => {
        if (!(key in DEFAULTS)) return;
        setS((p) => (p[key as EditableKey] === value ? p : { ...p, [key]: value }));
        if (key === "diarize_model") void loadDiarizeStatuses();
      }),
    [loadDiarizeStatuses],
  );

  const writeConfig = useCallback(async (f: (c: TranscribeConfig) => TranscribeConfig) => {
    const next = f(configRef.current);
    configRef.current = next;
    setTranscribeConfig(next);
    try {
      await ipc.setTranscribeConfig(next);
    } catch (e) {
      console.warn("[settings] setTranscribeConfig failed:", e);
    }
  }, []);

  // A finished download: the rows waiting on the model switch to it.
  const settleDownload = useCallback(
    (modelId: string, models: LocalModelStatus[]) => {
      const inPlace = models.find((m) => m.id === modelId)?.downloaded ?? false;
      setLocal((s) => {
        const downloading = { ...s.downloading };
        if (inPlace) delete downloading[modelId];
        return { models, downloading };
      });
      if (!inPlace) return;
      const waiting = Object.entries(pendingRef.current).filter(([, p]) => p.modelId === modelId && !p.failed);
      if (waiting.length === 0) return;
      setPending((p) => Object.fromEntries(Object.entries(p).filter(([, c]) => c.modelId !== modelId)));
      void writeConfig((c) =>
        waiting.reduce(
          (acc, [key]) => withRow(acc, key, localConfig(modelId, whisperQuality(acc, models))),
          c,
        ),
      );
    },
    [setPending, writeConfig],
  );

  // Completion is read from the event stream: the invoke promise in
  // downloadModel() dies with the mount that started it.
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    // Two terminal events can fire around the backend's atomic rename and
    // their fetches resolve out of order; only the newest is applied.
    let fetchSeq = 0;
    onLocalModelProgress((p) => {
      if (p.total !== null && p.received >= p.total) {
        const seq = ++fetchSeq;
        void ipc
          .localModels()
          .then((models) => {
            if (!cancelled && seq === fetchSeq) settleDownload(p.modelId, models);
          })
          .catch(() => {});
        return;
      }
      setLocal((s) => ({
        ...s,
        downloading: { ...s.downloading, [p.modelId]: { received: p.received, total: p.total } },
      }));
    }).then((u) => {
      if (cancelled) u();
      else unlisten = u;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [settleDownload]);

  // A cancelled download drops the choices waiting on it; a failed one keeps
  // them, marked, so their rows offer to try again.
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    onLocalModelDownloadError((e) => {
      setLocal((s) => {
        const downloading = { ...s.downloading };
        delete downloading[e.modelId];
        return { ...s, downloading };
      });
      setPending((p) =>
        Object.fromEntries(
          Object.entries(p)
            .filter(([, c]) => !(e.cancelled && c.modelId === e.modelId))
            .map(([k, c]) => [k, c.modelId === e.modelId ? { ...c, failed: true } : c]),
        ),
      );
    }).then((u) => {
      if (cancelled) u();
      else unlisten = u;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [setPending]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    onDiarizeDownloadProgress((p) => {
      if (!DIARIZE_ENGINES.includes(p.engine)) return;
      updateDiarize(p.engine, (d) => ({ ...d, fraction: p.fraction, phase: p.phase }));
    }).then((u) => {
      if (cancelled) u();
      else unlisten = u;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [updateDiarize]);

  async function downloadModel(modelId: string) {
    setLocal((p) => ({ ...p, downloading: { ...p.downloading, [modelId]: { received: 0, total: null } } }));
    setPending((p) =>
      Object.fromEntries(Object.entries(p).map(([k, c]) => [k, c.modelId === modelId ? { ...c, failed: false } : c])),
    );
    try {
      await ipc.localModelDownload(modelId);
      settleDownload(modelId, await ipc.localModels());
    } catch {
      // The download's error event reports how it ended.
    }
  }

  async function cancelDownload(modelId: string) {
    await ipc.localModelCancel(modelId).catch(() => false);
  }

  async function deleteModel(modelId: string) {
    try {
      await ipc.localModelDelete(modelId);
    } finally {
      const models = await ipc.localModels().catch(() => null);
      if (models) setLocal((p) => ({ ...p, models }));
    }
  }

  /** Points row `key` at `cfg`; a local model not on disk is downloaded first
   *  and the row keeps its model until it is. */
  async function chooseTranscriber(key: string, cfg: ProviderConfig) {
    const model = cfg.provider === "local" ? local.models.find((m) => m.id === cfg.model_id) : undefined;
    if (model && !model.downloaded) {
      setPending((p) => ({ ...p, [key]: { modelId: model.id, failed: false } }));
      if (!(model.id in local.downloading)) await downloadModel(model.id);
      return;
    }
    setPending((p) => {
      const next = { ...p };
      delete next[key];
      return next;
    });
    await writeConfig((c) => withRow(c, key, cfg));
  }

  async function addLanguage(language: string) {
    await writeConfig((c) =>
      withRow(c, language, recommendedTranscriber(language, local.models, c.default)),
    );
  }

  async function setWhisperQuality(preset: string) {
    await writeConfig((c) => withWhisperQuality(c, local.models, preset));
  }

  /** The custom endpoint's base URL, as typed, and the model every row on it uses. */
  async function setCustomEndpoint(baseUrl: string, model: string) {
    await update("custom_base_url", baseUrl);
    const onCustom = (c: ProviderConfig): ProviderConfig => (c.provider === "custom" ? { provider: "custom", model } : c);
    await writeConfig((c) => ({
      default: onCustom(c.default),
      per_language: Object.fromEntries(Object.entries(c.per_language).map(([l, cfg]) => [l, onCustom(cfg)])),
    }));
  }

  const pendingEngineRef = useRef<DiarizeEngine | null>(null);
  const [pendingEngine, setPendingEngine] = useState<DiarizeEngine | null>(null);

  async function downloadDiarize(engine: DiarizeEngine) {
    updateDiarize(engine, () => ({ ...EMPTY_DIARIZE_STATE, downloading: true }));
    try {
      await ipc.diarizeDownload(engine);
      const status = await ipc.diarizeStatus(engine);
      updateDiarize(engine, () => ({ ...EMPTY_DIARIZE_STATE, status }));
      if (pendingEngineRef.current === engine && status.downloaded) {
        pendingEngineRef.current = null;
        setPendingEngine(null);
        await update("diarize_model", engine);
      }
    } catch (e) {
      const status = await ipc.diarizeStatus(engine).catch(() => null);
      updateDiarize(engine, () => ({ ...EMPTY_DIARIZE_STATE, status, error: String(e) }));
      if (pendingEngineRef.current === engine) {
        pendingEngineRef.current = null;
        setPendingEngine(null);
      }
    }
  }

  /** Labels speakers with `engine`, downloading it first when it isn't on disk. */
  async function chooseEngine(engine: DiarizeEngine) {
    if (diarize[engine].status?.downloaded) {
      pendingEngineRef.current = null;
      setPendingEngine(null);
      await update("diarize_model", engine);
      return;
    }
    pendingEngineRef.current = engine;
    setPendingEngine(engine);
    if (!diarize[engine].downloading) await downloadDiarize(engine);
  }

  async function deleteDiarize(engine: DiarizeEngine) {
    try {
      await ipc.diarizeDelete(engine);
      const status = await ipc.diarizeStatus(engine);
      updateDiarize(engine, () => ({ ...EMPTY_DIARIZE_STATE, status }));
    } catch (e) {
      updateDiarize(engine, (d) => ({ ...d, error: String(e) }));
    }
  }

  async function update(key: EditableKey, value: string) {
    setS((prev) => ({ ...prev, [key]: value }));
    await writeSetting(key, value);
  }

  async function updateTranscribeConfig(cfg: TranscribeConfig) {
    await writeConfig(() => cfg);
  }

  async function removeLanguageOverride(language: string) {
    setPending((p) => {
      const next = { ...p };
      delete next[language];
      return next;
    });
    await writeConfig((c) => {
      if (!(language in c.per_language)) return c;
      const per_language = { ...c.per_language };
      delete per_language[language];
      return { ...c, per_language };
    });
  }

  return {
    s,
    update,
    transcribeConfig,
    updateTranscribeConfig,
    removeLanguageOverride,
    chooseTranscriber,
    addLanguage,
    setWhisperQuality,
    setCustomEndpoint,
    pending,
    local,
    downloadModel,
    cancelDownload,
    deleteModel,
    diarize,
    pendingEngine,
    chooseEngine,
    downloadDiarize,
    deleteDiarize,
  };
}

export type SettingsHook = ReturnType<typeof useSettings>;
