import { forwardRef, useEffect, useImperativeHandle, useRef, type ReactNode } from "react";
import { ArrowUp, Loader2, Mic, MicOff } from "lucide-react";

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  loading: boolean;
  placeholder: string;
  /** Scope chip shown inside the box, left of the text. */
  leading?: ReactNode;
  /** @mention picker, positioned above the box. */
  overlay?: ReactNode;
  /** "Looking at …" context line above the box. */
  context?: ReactNode;
  recording: boolean;
  transcribing: boolean;
  onMic: () => void;
  footnote?: string;
}

/** Autosizing composer: Enter sends, Shift+Enter adds a line. */
const Composer = forwardRef<HTMLTextAreaElement, Props>(function Composer(
  { value, onChange, onSend, onStop, loading, placeholder, leading, overlay, context, recording, transcribing, onMic, footnote },
  ref,
) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => taRef.current as HTMLTextAreaElement);

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    // An empty box stays one line even when the placeholder would wrap.
    if (!value) {
      ta.style.height = "";
      ta.style.overflowY = "hidden";
      return;
    }
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 168)}px`;
    ta.style.overflowY = ta.scrollHeight > 168 ? "auto" : "hidden";
  }, [value]);

  const canSend = value.trim().length > 0 && !recording && !transcribing;

  return (
    <div className="cc-composer">
      {context}
      <div className="cc-box">
        {overlay}
        {leading}
        <textarea
          ref={taRef}
          rows={1}
          value={value}
          placeholder={placeholder}
          aria-label="Ask Compliance Compass"
          disabled={recording || transcribing}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!loading && canSend) onSend();
            }
          }}
        />
        <button
          type="button"
          className={`cc-ib${recording ? " rec" : ""}`}
          onClick={onMic}
          disabled={transcribing || loading}
          aria-label={recording ? "Stop recording" : "Dictate a question"}
          title={recording ? "Stop recording" : "Dictate"}
        >
          {transcribing ? <Loader2 className="animate-spin" /> : recording ? <MicOff /> : <Mic />}
        </button>
        <button
          type="button"
          className={`cc-snd${loading ? " stop" : ""}`}
          onClick={loading ? onStop : onSend}
          disabled={!loading && !canSend}
          aria-label={loading ? "Stop answering" : "Send"}
          title={loading ? "Stop" : "Send"}
        >
          {loading ? <span className="sq" aria-hidden /> : <ArrowUp aria-hidden />}
        </button>
      </div>
      {footnote && <p className="cc-fn">{footnote}</p>}
    </div>
  );
});

export default Composer;
