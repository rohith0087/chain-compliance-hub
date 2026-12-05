import { useCallback, useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { resolveStoragePath } from "@/utils/storagePath";
import {
  AlertCircle,
  Building2,
  CalendarClock,
  Download,
  FileCheck2,
  FileClock,
  FileText,
  FileX2,
  Loader2,
  SquareArrowOutUpRight,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { humanize } from "../../../supabase/functions/_shared/chat/agentUi";

interface DocumentReference {
  id: string;
  title: string;
  supplier_name?: string;
  document_type: string;
  expiration_date?: string;
  status: string;
  file_path?: string;
  metadata?: unknown;
}

interface ChatDocumentViewerProps {
  document: DocumentReference | null;
  isOpen: boolean;
  onClose: () => void;
}

function fileType(path: string): "pdf" | "image" | "other" {
  const ext = path.toLowerCase().split("?")[0].split(".").pop() || "";
  if (ext === "pdf") return "pdf";
  if (["jpg", "jpeg", "png", "gif", "webp"].includes(ext)) return "image";
  return "other";
}

function statusChip(status: string) {
  const s = (status || "").toLowerCase();
  if (s === "approved") return { cls: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900", Icon: FileCheck2, label: "Approved" };
  if (s === "rejected") return { cls: "bg-red-50 text-red-800 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-900", Icon: FileX2, label: "Rejected" };
  if (s.includes("pending") || s.includes("review") || s === "submitted") return { cls: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900", Icon: FileClock, label: "In review" };
  return { cls: "bg-muted text-muted-foreground border-border", Icon: FileText, label: humanize(s || "unknown") };
}

/** Inline preview of a document from the chat. Sized to the viewport: the
 *  header stays put and only the document area scrolls. */
const ChatDocumentViewer = ({ document, isOpen, onClose }: ChatDocumentViewerProps) => {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);

  const load = useCallback(async () => {
    if (!document?.file_path) return;
    setLoading(true);
    setError(null);
    try {
      const pathInfo = resolveStoragePath(document.file_path);
      if (!pathInfo) throw new Error("Invalid file path");
      const { data, error } = await supabase.functions.invoke("secure-document-url", {
        body: { bucket: pathInfo.bucket, key: pathInfo.key, expiresIn: 3600 },
      });
      if (error) throw error;
      if (!data?.url) throw new Error("No URL returned");
      setUrl(data.url);
    } catch (err) {
      console.error("Error loading document:", err);
      setError("We couldn't open this document. It may have moved, or you might not have access.");
    } finally {
      setLoading(false);
    }
  }, [document?.file_path]);

  useEffect(() => {
    setUrl(null);
    setError(null);
    setZoom(100);
    if (isOpen && document?.file_path) void load();
  }, [isOpen, document?.file_path, load]);

  const download = async () => {
    if (!url || !document) return;
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      const href = window.URL.createObjectURL(blob);
      const a = window.document.createElement("a");
      a.href = href;
      a.download = document.title || "document";
      window.document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(href);
      a.remove();
    } catch (err) {
      console.error("Error downloading document:", err);
    }
  };

  if (!document) return null;
  const kind = fileType(document.file_path || "");
  const chip = statusChip(document.status);
  const type = humanize(document.document_type || "Document");
  let expiry: string | null = null;
  if (document.expiration_date) {
    const d = new Date(document.expiration_date);
    if (!Number.isNaN(d.getTime())) {
      const days = Math.round((d.getTime() - Date.now()) / 86_400_000);
      const date = d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
      expiry = days < 0 ? `Expired ${date}` : `Expires ${date}${days <= 30 ? ` · in ${days} day${days === 1 ? "" : "s"}` : ""}`;
    }
  }

  const body = () => {
    if (!document.file_path) {
      return (
        <div className="grid h-full place-items-center p-6 text-center">
          <div className="space-y-3">
            <FileText className="mx-auto h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">No file is attached to this document yet.</p>
          </div>
        </div>
      );
    }
    if (loading) {
      return (
        <div className="grid h-full place-items-center">
          <div className="space-y-3 text-center">
            <Loader2 className="mx-auto h-7 w-7 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground">Loading document…</p>
          </div>
        </div>
      );
    }
    if (error) {
      return (
        <div className="grid h-full place-items-center p-6 text-center">
          <div className="space-y-3">
            <AlertCircle className="mx-auto h-7 w-7 text-destructive" />
            <p className="max-w-sm text-sm text-muted-foreground">{error}</p>
            <Button onClick={() => void load()} variant="outline" size="sm">Try again</Button>
          </div>
        </div>
      );
    }
    if (!url) return null;
    if (kind === "pdf") {
      // The browser's PDF viewer has its own zoom, paging and print.
      return <iframe src={url} className="block h-full w-full border-0 bg-white" title={document.title} />;
    }
    if (kind === "image") {
      return (
        <div className="h-full overflow-auto p-4">
          <img
            src={url}
            alt={document.title}
            className="mx-auto block rounded-md shadow-sm"
            style={{ width: `${zoom}%`, maxWidth: zoom <= 100 ? "100%" : "none" }}
          />
        </div>
      );
    }
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div className="space-y-3">
          <FileText className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">This file type can't be previewed here.</p>
          <Button onClick={download} variant="outline" size="sm">
            <Download className="mr-2 h-4 w-4" />
            Download to view
          </Button>
        </div>
      </div>
    );
  };

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:h-[min(92dvh,960px)] sm:w-[min(94vw,1100px)] sm:rounded-2xl">
        <header className="flex flex-none items-start gap-3 border-b px-4 py-3 pr-12 sm:px-5 sm:py-4 sm:pr-14">
          <span className="grid h-9 w-9 flex-none place-items-center rounded-xl bg-primary/10 text-primary">
            <FileText className="h-[18px] w-[18px]" />
          </span>
          <div className="min-w-0 flex-1 space-y-1.5">
            <DialogTitle className="truncate text-base font-semibold leading-tight sm:text-lg">{document.title}</DialogTitle>
            <DialogDescription className="sr-only">Document preview. Press Escape to close and continue chatting.</DialogDescription>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
              <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium ${chip.cls}`}>
                <chip.Icon className="h-3.5 w-3.5" />
                {chip.label}
              </span>
              {document.supplier_name && (
                <span className="inline-flex items-center gap-1"><Building2 className="h-3.5 w-3.5" />{document.supplier_name}</span>
              )}
              {type.toLowerCase() !== document.title.toLowerCase() && <span className="rounded-md bg-muted px-1.5 py-0.5">{type}</span>}
              {expiry && <span className="inline-flex items-center gap-1"><CalendarClock className="h-3.5 w-3.5" />{expiry}</span>}
            </div>
          </div>
        </header>

        {url && (
          <div className="flex flex-none flex-wrap items-center gap-1.5 border-b bg-muted/30 px-4 py-2 sm:px-5">
            {kind === "image" && (
              <>
                <Button onClick={() => setZoom((z) => Math.max(50, z - 25))} variant="ghost" size="sm" className="h-8 w-8 p-0" disabled={zoom <= 50} aria-label="Zoom out">
                  <ZoomOut className="h-4 w-4" />
                </Button>
                <span className="min-w-[3rem] text-center text-xs tabular-nums text-muted-foreground">{zoom}%</span>
                <Button onClick={() => setZoom((z) => Math.min(250, z + 25))} variant="ghost" size="sm" className="h-8 w-8 p-0" disabled={zoom >= 250} aria-label="Zoom in">
                  <ZoomIn className="h-4 w-4" />
                </Button>
              </>
            )}
            <span className="hidden text-xs text-muted-foreground sm:inline">Esc to close and keep chatting</span>
            <div className="ml-auto flex items-center gap-1.5">
              <Button asChild variant="ghost" size="sm" className="h-8 gap-1.5">
                <a href={url} target="_blank" rel="noopener noreferrer">
                  <SquareArrowOutUpRight className="h-4 w-4" />
                  <span className="hidden sm:inline">New tab</span>
                </a>
              </Button>
              <Button onClick={download} variant="outline" size="sm" className="h-8 gap-1.5">
                <Download className="h-4 w-4" />
                Download
              </Button>
            </div>
          </div>
        )}

        <div className="min-h-0 flex-1 bg-muted/40">{body()}</div>
      </DialogContent>
    </Dialog>
  );
};

export default ChatDocumentViewer;
