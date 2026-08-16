"use client";

import { useRef, type FormEvent, type RefObject } from "react";

import { Waveform } from "@/components/hud/Waveform";

/** Gemini reads images and PDFs directly, so no separate OCR step is needed. */
const ACCEPTED_TYPES = "image/*,application/pdf,text/plain,text/markdown";
const MAX_FILE_BYTES = 12 * 1024 * 1024;
const MAX_FILES = 5;

export function BottomBar({
  listening,
  draft,
  pending,
  files,
  onFilesChange,
  onDraftChange,
  onSubmit,
  onToggleListen,
  inputRef,
}: {
  listening: boolean;
  draft: string;
  pending: boolean;
  files: File[];
  onFilesChange: (files: File[]) => void;
  onDraftChange: (value: string) => void;
  onSubmit: (value: string) => void;
  onToggleListen: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  // An attachment alone is a valid message: "here, deal with this".
  const canSend = (draft.trim().length > 0 || files.length > 0) && !pending;

  function addFiles(selected: FileList | null) {
    if (!selected) return;
    const accepted = Array.from(selected).filter(
      (file) => file.size <= MAX_FILE_BYTES,
    );
    onFilesChange([...files, ...accepted].slice(0, MAX_FILES));
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(draft);
  }

  return (
    <form
      onSubmit={handleSubmit}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        addFiles(event.dataTransfer.files);
      }}
      className="shrink-0 border-t border-border px-3 py-3 sm:px-6"
    >
      {files.length > 0 ? (
        <ul className="mb-2 flex flex-wrap gap-1.5">
          {files.map((file, index) => (
            <li
              key={`${file.name}-${index}`}
              className="inline-flex max-w-56 items-center gap-2 rounded-md border border-border bg-surface px-2 py-1"
            >
              <span className="truncate font-mono text-[11px] tracking-tight text-muted">
                {file.name}
              </span>
              <button
                type="button"
                onClick={() =>
                  onFilesChange(files.filter((_, i) => i !== index))
                }
                aria-label={`Remove ${file.name}`}
                className="text-muted transition-colors duration-[180ms] ease-hud hover:text-foreground"
              >
                <svg viewBox="0 0 16 16" className="size-3" fill="none" aria-hidden>
                  <path
                    d="M4 4l8 8M12 4l-8 8"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2 transition-[border-color] duration-[180ms] ease-hud focus-within:border-border-hover">
        <Waveform live={listening} />
        <input
          ref={inputRef}
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          placeholder={listening ? "Listening…" : "What's going on?"}
          aria-label="Command"
          className="min-w-0 flex-1 bg-transparent text-[14px] tracking-tight text-foreground outline-none placeholder:text-muted"
        />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_TYPES}
          onChange={(event) => addFiles(event.target.files)}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          aria-label="Attach a file"
          className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border text-muted transition-[border-color,color] duration-[180ms] ease-hud hover:border-border-hover hover:text-foreground"
        >
          <PaperclipIcon />
        </button>
        <button
          type="button"
          onClick={onToggleListen}
          aria-pressed={listening}
          aria-label={listening ? "Stop listening" : "Start listening"}
          className={`flex size-8 shrink-0 items-center justify-center rounded-md border transition-[background-color,border-color,color] duration-[180ms] ease-hud ${
            listening
              ? "border-accent bg-accent-soft text-accent"
              : "border-border text-muted hover:border-border-hover hover:text-foreground"
          }`}
        >
          <MicIcon />
        </button>
        {/* Dictation leaves focus on the mic button, where Enter would just
            re-toggle the mic. An explicit submit is the only reliable way to
            send a transcript. */}
        <button
          type="submit"
          disabled={!canSend}
          aria-label="Send"
          className={`flex size-8 shrink-0 items-center justify-center rounded-md border transition-[background-color,border-color,color,opacity] duration-[180ms] ease-hud ${
            canSend
              ? "border-accent bg-accent text-background hover:opacity-90"
              : "cursor-not-allowed border-border text-muted opacity-40"
          }`}
        >
          <SendIcon />
        </button>
      </div>
    </form>
  );
}

function PaperclipIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5" fill="none" aria-hidden>
      <path
        d="M11.5 7.5 7 12a2.5 2.5 0 0 1-3.5-3.5l5-5a1.75 1.75 0 0 1 2.5 2.5l-5 5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5" fill="none" aria-hidden>
      <path
        d="M2.5 8h11M9 3.5 13.5 8 9 12.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MicIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5" fill="none" aria-hidden>
      <rect
        x="5.5"
        y="2"
        width="5"
        height="8"
        rx="2.5"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}
