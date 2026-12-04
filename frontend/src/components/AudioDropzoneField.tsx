import { AlertCircle, CheckCircle2, FileAudio, RefreshCw, Trash2, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import { SUPPORTED_AUDIO_EXTENSIONS, validateAudioUploadFile } from "../utils/audioLibrary";
import { formatByteSize } from "../utils/voiceEvidence";

interface AudioDropzoneFormProps {
  busy: boolean;
  hasTargetCall: boolean;
  targetCallHasEvents: boolean;
  uploadProgress: number | null;
  submitError: string | null;
  submitSuccess: string | null;
  onSubmitFile: (
    file: File,
    options: { autoTranscribe: boolean; ingestEvents: boolean },
  ) => Promise<void>;
  onClearStatus?: () => void;
  compact?: boolean;
}

export function AudioDropzoneForm({
  busy,
  hasTargetCall,
  targetCallHasEvents,
  uploadProgress,
  submitError,
  submitSuccess,
  onSubmitFile,
  onClearStatus,
  compact = false,
}: AudioDropzoneFormProps) {
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [autoTranscribe, setAutoTranscribe] = useState(true);
  const [ingestEvents, setIngestEvents] = useState(!targetCallHasEvents);

  useEffect(() => {
    setIngestEvents(!targetCallHasEvents);
  }, [targetCallHasEvents]);

  const activeError = localError || submitError;
  const uploading = uploadProgress !== null;

  function pickFile(file: File | null) {
    onClearStatus?.();
    if (!file) {
      setSelectedFile(null);
      setLocalError(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      return;
    }
    const validationErr = validateAudioUploadFile(file);
    setSelectedFile(file);
    setLocalError(validationErr);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    const dropped = e.dataTransfer.files?.[0] ?? null;
    pickFile(dropped);
  }

  function handleDropzoneKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInputRef.current?.click();
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    onClearStatus?.();
    if (!hasTargetCall) {
      setLocalError("Select or create a call session before uploading.");
      return;
    }
    if (!selectedFile) {
      setLocalError("Choose a recording file first.");
      return;
    }
    const validationErr = validateAudioUploadFile(selectedFile);
    if (validationErr) {
      setLocalError(validationErr);
      return;
    }
    setLocalError(null);
    await onSubmitFile(selectedFile, {
      autoTranscribe,
      ingestEvents: targetCallHasEvents ? false : ingestEvents,
    });
    setSelectedFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  const effectivePrimaryLabel = uploading
    ? "Uploading recording..."
    : autoTranscribe
      ? "Upload & Transcribe Recording"
      : "Upload Recording Privately";

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-3">
      <div>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 text-xs">
          <label htmlFor={inputId} className="font-medium text-slate-700 dark:text-slate-200">
            Audio Recording File <span className="text-red-600 dark:text-red-400">*</span>
          </label>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Max 25 MB · Excluded from AI training
          </span>
        </div>

        <input
          id={inputId}
          ref={fileInputRef}
          type="file"
          aria-label="Choose audio recording file"
          aria-invalid={Boolean(activeError)}
          aria-describedby={activeError ? errorId : undefined}
          accept=".wav,.mp3,.ogg,.webm,.m4a,.flac,audio/*"
          onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
          className="sr-only"
        />

        <div
          role="button"
          tabIndex={0}
          aria-label="Drop an audio file here or press Enter to browse files"
          aria-describedby={activeError ? errorId : undefined}
          onKeyDown={handleDropzoneKeyDown}
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={`rounded-lg border-2 border-dashed text-center transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
            compact ? "p-4" : "p-5"
          } ${
            activeError
              ? "border-red-300 bg-red-50/40 dark:border-red-800 dark:bg-red-950/20"
              : dragActive
                ? "border-blue-500 bg-blue-50/70 dark:bg-blue-950/40"
                : "border-slate-300 bg-slate-50/70 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-950/50 dark:hover:border-slate-600"
          }`}
        >
          <Upload className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
          <p className="mt-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
            Drag and drop a call recording here
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Supported: {SUPPORTED_AUDIO_EXTENSIONS.join(", ")} · up to 25 MB
          </p>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              className="sf-btn-secondary"
            >
              {selectedFile ? "Replace File" : "Browse Files"}
            </button>
            {selectedFile && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  pickFile(null);
                }}
                className="sf-btn-secondary border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/40"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Remove
              </button>
            )}
          </div>
        </div>
      </div>

      {selectedFile && (
        <div className="sf-subpanel flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs">
          <div className="flex min-w-0 items-center gap-2.5">
            <FileAudio className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <div className="min-w-0">
              <div className="truncate font-mono font-semibold text-slate-900 dark:text-white">
                {selectedFile.name}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                {formatByteSize(selectedFile.size)} ·{" "}
                {selectedFile.type || selectedFile.name.split(".").pop()?.toUpperCase() || "Audio"}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="text-[11px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
            >
              Replace
            </button>
            <span className="text-slate-300 dark:text-slate-600">·</span>
            <button
              type="button"
              onClick={() => pickFile(null)}
              className="text-[11px] font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
            >
              Remove
            </button>
          </div>
        </div>
      )}

      {activeError && (
        <div
          id={errorId}
          role="alert"
          className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{activeError}</span>
        </div>
      )}

      <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-300">
        <label className="sf-touch-target flex items-start gap-2">
          <input
            type="checkbox"
            checked={autoTranscribe}
            onChange={(e) => setAutoTranscribe(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0"
          />
          <span>
            <span className="font-medium text-slate-900 dark:text-slate-100">
              Transcribe spoken audio locally after upload
            </span>
            <span className="block text-[11px] text-slate-500 dark:text-slate-400">
              Runs offline faster-whisper ASR to generate word and segment timestamps.
            </span>
          </span>
        </label>

        <label className="sf-touch-target flex items-start gap-2">
          <input
            type="checkbox"
            checked={targetCallHasEvents ? false : ingestEvents}
            disabled={targetCallHasEvents || !autoTranscribe}
            onChange={(e) => setIngestEvents(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 disabled:opacity-50"
          />
          <span>
            <span className="font-medium text-slate-900 dark:text-slate-100">
              Populate call transcript turns from speech
            </span>
            <span className="block text-[11px] text-slate-500 dark:text-slate-400">
              {targetCallHasEvents
                ? "Selected call already contains conversation events; speech timestamps will align to them automatically."
                : "Recommended for new calls so the 5 safety agents can inspect spoken sentences."}
            </span>
          </span>
        </label>
      </div>

      {uploading && (
        <div
          className="space-y-1"
          role="progressbar"
          aria-label="Audio upload progress"
          aria-valuenow={uploadProgress ?? 0}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="flex justify-between text-[11px] font-medium text-slate-600 tabular-nums dark:text-slate-300">
            <span>Uploading &amp; verifying audio checksum...</span>
            <span>{uploadProgress}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div
              className="h-full bg-blue-600 transition-all"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
        </div>
      )}

      {submitSuccess && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
        >
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{submitSuccess}</span>
        </div>
      )}

      <button
        type="submit"
        disabled={busy || uploading || !selectedFile || !hasTargetCall || Boolean(localError)}
        className="sf-btn-primary w-full"
      >
        {uploading ? (
          <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : (
          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        {effectivePrimaryLabel}
      </button>
    </form>
  );
}
