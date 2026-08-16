"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { BottomBar } from "@/components/hud/BottomBar";
import { CommandFeed } from "@/components/hud/CommandFeed";
import { TopBar } from "@/components/hud/TopBar";
import { feedFromMessages } from "@/lib/feed/from-messages";
import type { ConnectionStatus } from "@/lib/feed/types";

type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};

type SpeechRecognitionEventLike = {
  results: ArrayLike<{
    0: { transcript: string };
    isFinal: boolean;
  }>;
};

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognition(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const browser = window as Window & {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition ?? null;
}

function describeError(error: Error): string {
  try {
    const parsed = JSON.parse(error.message) as { error?: unknown };
    if (typeof parsed.error === "string") return parsed.error;
  } catch {
    // The transport sometimes surfaces the raw response body.
  }
  return error.message;
}

export function HudShell({
  sessionMode,
  email,
  firstName,
  calendarConnected,
}: {
  sessionMode: "guest" | "user";
  email: string | null;
  firstName: string | null;
  calendarConnected: boolean;
}) {
  const timeZone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    [],
  );
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        body: { timeZone },
      }),
    [timeZone],
  );

  const { messages, sendMessage, status, error, clearError } = useChat({
    transport,
  });

  const [taskOverrides, setTaskOverrides] = useState<Record<string, boolean>>(
    {},
  );
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [listening, setListening] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const listeningRef = useRef(false);
  const cancelledRef = useRef(false);

  const events = useMemo(() => {
    const mapped = feedFromMessages(messages, {
      // `calendarConnected` already accounts for solo-owner mode, where an
      // unauthenticated session still drives the real calendar. Gating on
      // sessionMode as well would badge genuine events as mock previews.
      timeZone,
      calendarSync: calendarConnected ? "mcp" : "mock",
    });
    return mapped.map((event) => {
      if (event.type !== "task") return event;
      const override = taskOverrides[event.id];
      return override === undefined ? event : { ...event, completed: override };
    });
  }, [calendarConnected, messages, taskOverrides, timeZone]);

  const pending = status === "submitted";
  const errorText = error ? describeError(error) : null;

  const connectionStatus: ConnectionStatus = listening
    ? "listening"
    : error
      ? "offline"
      : "connected";

  const stopListening = useCallback(() => {
    cancelledRef.current = true;
    listeningRef.current = false;
    setListening(false);
    recognitionRef.current?.abort();
  }, []);

  const handleSubmit = useCallback(
    (value: string) => {
      const body = value.trim();
      if (!body && files.length === 0) return;

      // sendMessage wants a FileList, which can't be constructed directly;
      // DataTransfer is the standard way to synthesise one.
      let fileList: FileList | undefined;
      if (files.length > 0) {
        const transfer = new DataTransfer();
        for (const file of files) transfer.items.add(file);
        fileList = transfer.files;
      }

      stopListening();
      setDraft("");
      setFiles([]);
      clearError();
      void sendMessage({ text: body, files: fileList });
    },
    [clearError, files, sendMessage, stopListening],
  );

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognition();

    // No Web Speech support (Firefox, some embedded webviews). Don't pretend to
    // listen — a waveform that animates while nothing is recorded is worse than
    // no mic at all. Fall back to the keyboard.
    if (!Ctor) {
      inputRef.current?.focus();
      return;
    }

    cancelledRef.current = false;
    listeningRef.current = true;
    setListening(true);

    recognitionRef.current?.abort();
    const recognition = new Ctor();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = navigator.language || "en-US";
    recognition.onresult = (event) => {
      const result = event.results[event.results.length - 1];
      if (!result) return;
      const transcript = result[0].transcript;
      setDraft(transcript);
      if (result.isFinal && !cancelledRef.current) {
        handleSubmit(transcript);
      }
    };
    recognition.onerror = () => {
      listeningRef.current = false;
      setListening(false);
    };
    recognition.onend = () => {
      listeningRef.current = false;
      setListening(false);
      // Recognition often ends on a pause without ever flagging a final result,
      // which strands the transcript in the input. Put the cursor back so the
      // user can edit it and press Enter, rather than losing the dictation.
      if (!cancelledRef.current) inputRef.current?.focus();
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      listeningRef.current = false;
      setListening(false);
    }
  }, [handleSubmit]);

  const toggleListen = useCallback(() => {
    if (listeningRef.current) {
      stopListening();
      return;
    }
    startListening();
  }, [startListening, stopListening]);

  function handleToggleTask(id: string) {
    setTaskOverrides((current) => {
      const event = events.find((item) => item.id === id);
      const currentValue =
        event?.type === "task" ? event.completed : Boolean(current[id]);
      return { ...current, [id]: !currentValue };
    });
  }

  useEffect(() => {
    const node = feedRef.current;
    if (!node) return;
    node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
  }, [events.length, pending, errorText]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        stopListening();
        return;
      }

      if (event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const target = event.target as HTMLElement | null;
        if (isTypingTarget(target)) return;
        event.preventDefault();
        inputRef.current?.focus();
        return;
      }

      if (event.code !== "Space" || event.repeat) return;
      const target = event.target as HTMLElement | null;
      if (isTypingTarget(target)) return;
      event.preventDefault();
      toggleListen();
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stopListening, toggleListen]);

  useEffect(() => {
    return () => recognitionRef.current?.abort();
  }, []);

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <TopBar status={connectionStatus} sessionMode={sessionMode} email={email} />
      <div ref={feedRef} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-[720px] flex-col px-4 py-6 sm:px-6 sm:py-8">
          <CommandFeed
            events={events}
            pending={pending}
            error={errorText}
            firstName={firstName}
            onToggleTask={handleToggleTask}
          />
        </div>
      </div>
      <BottomBar
        listening={listening}
        draft={draft}
        pending={pending}
        files={files}
        onFilesChange={setFiles}
        onDraftChange={setDraft}
        onSubmit={handleSubmit}
        onToggleListen={toggleListen}
        inputRef={inputRef}
      />
    </div>
  );
}

function isTypingTarget(target: HTMLElement | null) {
  if (!target) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.isContentEditable
  );
}
