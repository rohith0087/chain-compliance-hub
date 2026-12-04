// src/pages/ChatPage.tsx
import React, { useState, useEffect, useRef, useCallback } from "react";
import logger from '@/utils/logger';
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { publicEnvironment } from "@/config/env";
import MarkdownMessage from "@/components/chat/MarkdownMessage";
import ComplianceVisualizer from "@/components/chat/ComplianceVisualizer";
import DailyInsightsPanel from "@/components/chat/DailyInsightsPanel";
import ActionExecutor from "@/components/chat/ActionExecutor";
import ChatDocumentViewer from "@/components/chat/ChatDocumentViewer";
import ShareDialog from "@/components/chat/ShareDialog";
import { CodeVisualizationRenderer } from "@/components/chat/CodeVisualizationRenderer";
import AdvancedComplianceInsightsDashboard from "@/components/chat/AdvancedComplianceInsightsDashboard";
import ComplianceEmailComposer from "@/components/chat/ComplianceEmailComposer";
import { StructuredResponseRenderer, hasStructuredContent } from "@/components/chat/structured";
import { topHelpArticles } from "@/components/help/helpRetrieval";
import { useWorkspaceProfile } from "@/hooks/useWorkspaceProfile";
import { CiteProvider, CitedMarkdown, SourcesRow } from "@/components/chat/compass/Cite";
import ThinkingSteps from "@/components/chat/compass/ThinkingSteps";
import Composer from "@/components/chat/compass/Composer";
import EmptyState from "@/components/chat/compass/EmptyState";
import { suggestFollowups } from "@/components/chat/compass/followups";
import { possessive, stripCitations } from "@/components/chat/compass/citations";
import Visuals from "@/components/chat/compass/Visuals";
import { ActionBar, ConfirmBar, EmailDraftCard, RequestCreatedCard } from "@/components/chat/compass/Actions";
import type { ChatAction, ChatConfirm, ChatSource, ChatStep, ChatVisual, CompassMeta } from "@/components/chat/compass/types";
import "@/components/chat/compass/compass.css";
import {
  MessageSquare,
  Plus,
  FileText,
  AlertCircle,
  Calendar,
  CheckCircle,
  Clock,
  XCircle,
  ExternalLink,
  Sparkles,
  ChevronDown,
  Building,
  Link,
  Volume2,
  Square,
  Home,
  Trash2,
  AtSign,
  X,
  Copy,
  RotateCw,
  Share2,
  CornerDownRight,
  PanelLeft,
  SquarePen,
  Maximize2,
} from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { format } from "date-fns";

// Charts (client-side fallback)
import ClientPieFromRows from "@/components/charts/ClientPieFromRows";

/* ------------ Types ------------ */

interface Message {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  metadata?: any & CompassMeta;
  created_at: string;
}

interface ChatSession {
  id: string;
  session_title: string;
  created_at: string;
  updated_at: string;
}

interface DocumentReference {
  id: string;
  title: string;
  supplier_name?: string;
  document_type: string;
  expiration_date?: string;
  status: string;
  file_path?: string;
  metadata?: any;
}

/**
 * This mirrors what the edge can return (either under `response` or flat).
 * Only fields actually used by the UI are strictly necessary.
 */
interface StructuredResponse {
  response?: string;            // narrative
  content?: string;             // narrative (alt)
  sections?: Array<{ title: string; content: string; type?: string }>;

  documents?: DocumentReference[];
  rows?: Array<Record<string, any>>;

  generated_image?: string;     // base64 PNG
  image?: string;
  image_base64?: string;
  b64_json?: string;

  visual_data?: any;
  daily_insights?: any;

  actionable_items?: Array<{
    type: string;
    description: string;
    priority: "low" | "medium" | "high";
    estimated_time: string;
    action_type: string;
    parameters: Record<string, any>;
  }>;
  suggested_actions?: Array<{
    label: string;
    description: string;
    action_type: string;
    parameters: Record<string, any>;
    urgency: "low" | "medium" | "high";
  }>;
  quick_actions?: Array<{
    label: string;
    action: string;
    action_type?: string;
    parameters?: Record<string, any>;
    data?: any;
  } | string>;

  sql?: string;                 // transparency
  params?: Record<string, any>;
  type?: string;                // route/type sent by edge
  intent?: string;              // optional route hint

  error?: boolean;              // UI error banner flag
  error_code?: string;          // "insufficient_quota" | "429" etc.
  explanation?: string;         // optional narrative fallback
  
  action?: string;              // Action type (e.g., 'document_requests_created')
  data?: any;                   // Action data payload
  
  // Code visualization
  code?: string;                // Generated React component code
  summary?: string;             // Summary of the visualization
  
  // Compliance Insights Dashboard
  metrics?: any;                // Dashboard metrics
  supplier_metrics?: any[];     // Supplier performance data
  ai_insights?: any[];          // AI-generated insights
  timeframe?: string;           // Dashboard timeframe
  
  // Email composer
  drafts?: any[];               // Email drafts for composer
  action_type?: string;         // Email action type
  total_suppliers?: number;     // Number of suppliers
  total_documents?: number;     // Number of documents
  buyer_id?: string;            // Buyer ID for emails
  draft_id?: string;            // One-off email draft awaiting a send
  draft?: { to_email?: string; to_name?: string; subject?: string; body?: string; sender_name?: string; sender_company?: string };
}

type CompanyInfo = { id: string; type: "buyer" | "supplier"; industry?: string } | null;

/** Final JSON payload of a turn (also the `final` event of a tool turn). */
interface TurnPayload {
  answer?: string;
  session_id?: string;
  checked?: number;
  sources?: ChatSource[];
  structured_response?: StructuredResponse;
  visuals?: ChatVisual[];
  actions?: ChatAction[];
  confirm?: ChatConfirm;
}

/** ndjson events streamed by simple-rag-chat. */
type StreamEvent =
  | { type: "sources"; sources: ChatSource[] }
  | { type: "step"; id: string; label: string; status: ChatStep["status"]; detail?: string; tool?: string }
  | { type: "text_delta"; text: string }
  | { type: "visuals"; visuals: ChatVisual[] }
  | { type: "final"; payload?: TurnPayload }
  | { type: "done"; session_id?: string; sources?: ChatSource[]; checked?: number }
  | { type: "error"; message?: string };

type AssistantMeta = CompassMeta & { structured_response?: StructuredResponse; error?: boolean; scope?: string };
type ScopedSupplier = { id: string; name: string } | null;

interface ChatPageProps {
  /** When true, renders without full-screen chrome/headers for embedding (e.g. the supplier workspace). */
  embedded?: boolean;
  /** Pre-scope the conversation to one supplier (locks the scope chip). */
  lockedSupplier?: { id: string; name: string };
  /** "panel": the docked side panel (compact header, close / expand). */
  variant?: "page" | "panel";
  /** What the user is looking at behind the panel, e.g. "Suppliers". */
  pageContext?: string;
  onClose?: () => void;
}

const DOCK_SESSION_KEY = "compass_dock_session";

/* ------------ Helpers ------------ */

const tidyTitle = (s?: string) => (s || "Untitled").replace(/_/g, " ");

const getStatusColor = (status: string) => {
  switch (status) {
    case "approved":
      return "border-l-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/20";
    case "pending_review":
      return "border-l-amber-500 bg-amber-50/50 dark:bg-amber-950/20";
    case "rejected":
      return "border-l-red-500 bg-red-50/50 dark:bg-red-950/20";
    case "expired":
      return "border-l-red-600 bg-red-50/50 dark:bg-red-950/20";
    default:
      return "border-l-primary/20 bg-card";
  }
};

const getStatusIcon = (status: string) => {
  switch (status) {
    case "approved":
      return <CheckCircle className="w-3 h-3 text-emerald-600" />;
    case "pending_review":
      return <Clock className="w-3 h-3 text-amber-600" />;
    case "rejected":
      return <XCircle className="w-3 h-3 text-red-600" />;
    case "expired":
      return <AlertCircle className="w-3 h-3 text-red-600" />;
    default:
      return <FileText className="w-3 h-3 text-muted-foreground" />;
  }
};

// Normalize known list routes that return only rows → UI documents
function rowsToDocuments(rows?: any[]): DocumentReference[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => ({
    id: r.id,
    title: tidyTitle(r.document_name || r.file_name),
    supplier_name: r.supplier_name || "Unknown Supplier",
    document_type: r.document_type || "Unknown",
    expiration_date: r.expiration_date || undefined,
    status: r.status || "unknown",
    file_path: r.file_path || undefined,
    metadata: r,
  }));
}

function extractImageB64(obj?: any): string | null {
  if (!obj) return null;
  return obj.generated_image || obj.image || obj.image_base64 || obj.b64_json || null;
}

/* ------------ Component ------------ */

const ChatPage: React.FC<ChatPageProps> = ({ embedded = false, lockedSupplier, variant = "page", pageContext, onClose }) => {
  const isPanel = variant === "panel";
  const { user, profile } = useAuth();
  const { t: wsT } = useWorkspaceProfile();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [companyInfo, setCompanyInfo] = useState<CompanyInfo>(null);
  // Holds a prompt arriving with `autoSend` until the send path's prerequisites
  // (companyInfo, user) exist. See the auto-send effect below.
  const pendingAutoSendRef = useRef<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [chatSessions, setChatSessions] = useState<ChatSession[]>([]);
  const [currentSession, setCurrentSession] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputMessage, setInputMessage] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [selectedDocument, setSelectedDocument] = useState<DocumentReference | null>(null);
  const [isDocumentViewerOpen, setIsDocumentViewerOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [messageToShare, setMessageToShare] = useState<Message | null>(null);
  // In-flight request, so the composer's stop button can cancel it.
  const abortRef = useRef<AbortController | null>(null);
  // Messages added this visit animate in; ones loaded from history don't.
  const freshIdsRef = useRef<Set<string>>(new Set());
  const [companyName, setCompanyName] = useState<string | null>(null);

  // Voice state
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false);
  const [audioMsgId, setAudioMsgId] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // Follow the streaming answer unless the reader has scrolled up.
  const stickRef = useRef(true);

  // Supplier scoping via @/ mentions (one chat bar for everything).
  const [connectedSuppliers, setConnectedSuppliers] = useState<Array<{ id: string; name: string }>>([]);
  const [scopedSupplier, setScopedSupplier] = useState<ScopedSupplier>(lockedSupplier ?? null);
  const [mention, setMention] = useState<{ open: boolean; query: string }>({ open: false, query: "" });

  // Keep the scope locked to the embedding supplier if it changes.
  useEffect(() => { if (lockedSupplier) setScopedSupplier(lockedSupplier); }, [lockedSupplier?.id]);

  // Load this buyer's connected suppliers for the @mention picker.
  useEffect(() => {
    if (!companyInfo || companyInfo.type !== 'buyer') return;
    let active = true;
    (async () => {
      const { data } = await supabase
        .from('buyer_supplier_connections')
        .select('supplier_id, suppliers(id, company_name)')
        .eq('buyer_id', companyInfo.id)
        .eq('status', 'approved');
      if (!active) return;
      const opts = ((data || []) as Array<{ suppliers: { id: string; company_name: string } | { id: string; company_name: string }[] | null }>)
        .flatMap((row) => { const s = Array.isArray(row.suppliers) ? row.suppliers[0] : row.suppliers; return s ? [{ id: s.id, name: s.company_name }] : []; });
      setConnectedSuppliers(opts);
    })();
    return () => { active = false; };
  }, [companyInfo]);

  // Detect an "@…" or leading "/" trigger at the caret and open the picker.
  function handleInputChange(value: string) {
    setInputMessage(value);
    const m = value.match(/(?:^|\s)([@/])([\w-]*)$/);
    if (m && connectedSuppliers.length > 0) setMention({ open: true, query: m[2].toLowerCase() });
    else if (mention.open) setMention({ open: false, query: "" });
  }

  function pickScopedSupplier(s: { id: string; name: string }) {
    setScopedSupplier(s);
    setInputMessage((prev) => prev.replace(/(?:^|\s)[@/][\w-]*$/, '').replace(/^\s+/, ''));
    setMention({ open: false, query: "" });
    inputRef.current?.focus();
  }

  const mentionMatches = connectedSuppliers.filter((s) => s.name.toLowerCase().includes(mention.query)).slice(0, 6);

  useEffect(() => {
    const state = location.state as
      | { initialPrompt?: string; sessionId?: string; autoSend?: boolean }
      | null;
    const initialPrompt = state?.initialPrompt;
    const resumeSessionId = state?.sessionId;
    // The docked panel lives on every page; route state belongs to /chat.
    if (isPanel) return;
    if (!initialPrompt && !resumeSessionId) return;

    if (resumeSessionId) {
      setCurrentSession(resumeSessionId);
      void loadChatHistory(resumeSessionId);
    }
    if (initialPrompt) {
      setInputMessage(initialPrompt);
      // Auto-send can't fire here: sendMessage() bails unless companyInfo and
      // user are loaded, and on a cold navigation they aren't yet. Park the
      // prompt and let the effect below send it once they are.
      if (state?.autoSend) pendingAutoSendRef.current = initialPrompt;
    }
    navigate(location.pathname, { replace: true, state: null });
  }, [location.pathname, location.state, navigate, isPanel]);

  // The panel keeps its conversation as you move around the workspace.
  useEffect(() => {
    if (!isPanel) return;
    let saved: string | null = null;
    try { saved = sessionStorage.getItem(DOCK_SESSION_KEY); } catch { /* private mode */ }
    if (saved) {
      setCurrentSession(saved);
      void loadChatHistory(saved);
    }
  }, [isPanel]);

  useEffect(() => {
    if (!isPanel) return;
    try {
      if (currentSession) sessionStorage.setItem(DOCK_SESSION_KEY, currentSession);
      else sessionStorage.removeItem(DOCK_SESSION_KEY);
    } catch { /* private mode */ }
  }, [isPanel, currentSession]);

  // Fires the parked prompt exactly once, after the session context the send
  // path depends on has loaded. The ref is cleared before sending so a
  // re-render (or a later refresh) can't replay the message.
  useEffect(() => {
    if (!pendingAutoSendRef.current) return;
    if (!companyInfo || !user) return;
    const prompt = pendingAutoSendRef.current;
    pendingAutoSendRef.current = null;
    const t = setTimeout(() => sendMessage(prompt), 100);
    return () => clearTimeout(t);
    // sendMessage is a plain function declaration, so it is a new reference each
    // render; listing it would re-run this effect constantly. The ref guard above
    // is what makes the send happen exactly once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyInfo, user]);

  /* ---- Effects ---- */

  useEffect(() => {
    if (scrollAreaRef.current && stickRef.current) {
      scrollAreaRef.current.scrollTop = scrollAreaRef.current.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    if (!user) return;
    setUserId(user.id);
    (async () => {
      try {
        // Step 1: Check if user is company OWNER (buyer)
        const { data: buyer } = await supabase
          .from("buyers")
          .select("id, industry, company_name")
          .eq("profile_id", user.id)
          .maybeSingle();
        if (buyer) {
          setCompanyName(buyer.company_name ?? null);
          setCompanyInfo({ id: buyer.id, type: "buyer", industry: buyer.industry });
          return;
        }

        // Step 2: Check if user is company OWNER (supplier)
        const { data: supplier } = await supabase
          .from("suppliers")
          .select("id, industry, company_name")
          .eq("profile_id", user.id)
          .maybeSingle();
        if (supplier) {
          setCompanyName(supplier.company_name ?? null);
          setCompanyInfo({ id: supplier.id, type: "supplier", industry: supplier.industry });
          return;
        }

        // Step 3: Check if user is a company TEAM MEMBER
        const { data: companyUser } = await supabase
          .from("company_users")
          .select("company_id, company_type")
          .eq("profile_id", user.id)
          .eq("status", "active")
          .maybeSingle();

        if (companyUser) {
          if (companyUser.company_type === 'buyer') {
            const { data: teamBuyer } = await supabase
              .from("buyers")
              .select("id, industry, company_name")
              .eq("id", companyUser.company_id)
              .single();
            if (teamBuyer) {
              setCompanyName(teamBuyer.company_name ?? null);
          setCompanyInfo({ id: teamBuyer.id, type: "buyer", industry: teamBuyer.industry });
              return;
            }
          } else if (companyUser.company_type === 'supplier') {
            const { data: teamSupplier } = await supabase
              .from("suppliers")
              .select("id, industry, company_name")
              .eq("id", companyUser.company_id)
              .single();
            if (teamSupplier) {
              setCompanyName(teamSupplier.company_name ?? null);
          setCompanyInfo({ id: teamSupplier.id, type: "supplier", industry: teamSupplier.industry });
              return;
            }
          }
        }
      } catch (e) {
        console.error("getCompanyInfo", e);
      }
    })();
  }, [user]);

  useEffect(() => {
    if (!user || !companyInfo) return;
    (async () => {
      const { data: sessions } = await supabase
        .from("chat_sessions")
        .select("id, session_title, created_at, updated_at")
        .eq("user_id", user.id)
        .eq("company_id", companyInfo.id)
        .eq("company_type", companyInfo.type)
        .order("updated_at", { ascending: false })
        .limit(20);
      if (sessions) setChatSessions(sessions);
    })();
  }, [user, companyInfo]);

  /* ---- Data helpers ---- */

  async function loadChatHistory(sessionId: string) {
    const { data: msgs } = await supabase
      .from("chat_messages")
      .select("*")
      .eq("session_id", sessionId)
      .order("created_at", { ascending: true });
    if (msgs) {
      setMessages(msgs.map((m: any) => ({ ...m, role: m.role as Message["role"] })));
    }
  }

  async function startNewChat() {
    if (!user || !companyInfo) {
      toast({ title: "Error", description: "User or company not loaded.", variant: "destructive" });
      return;
    }

    try {
      const { data, error } = await supabase.functions.invoke("chat-session-manager", {
        body: {
          action: 'create',
          user_id: user.id,
          company_id: companyInfo.id,
          company_type: companyInfo.type,
          title: 'New Chat'
        }
      });

      if (error) throw error;

      logger.debug('✓ Created new session:', data.session.id);
      
      setCurrentSession(data.session.id);
      setMessages([]);
      inputRef.current?.focus();

    } catch (e: any) {
      console.error('Failed to create session:', e);
      toast({
        title: "Error",
        description: "Failed to start new chat.",
        variant: "destructive"
      });
    }
  }

  function selectSession(s: ChatSession) {
    setCurrentSession(s.id);
    loadChatHistory(s.id);
    setShowHistory(false);
  }

  async function triggerKnowledgeRefresh() {
    if (!companyInfo) {
      toast({ title: "Error", description: "Company not resolved yet.", variant: "destructive" });
      return;
    }
    setIsRefreshing(true);
    try {
      const { data, error } = await supabase.functions.invoke("knowledge-refresh", {
        body: { mode: "initial_population", company_id: companyInfo.id, company_type: companyInfo.type },
      });
      if (error) throw error;
      toast({ title: "Knowledge Base Updated", description: data?.message || "Refreshed." });
    } catch (e: any) {
      console.error(e);
      toast({ title: "Refresh Failed", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsRefreshing(false);
    }
  }

  /* ---- Send Message ---- */

  async function sendMessage(override?: string) {
    const text = (override ?? inputMessage).trim();
    if (!text || !companyInfo || !user || isLoading) return;

    const userMsg: Message = {
      id: `user-${Date.now()}`,
      role: "user",
      content: text,
      metadata: scopedSupplier ? { scope: scopedSupplier.name } : undefined,
      created_at: new Date().toISOString(),
    };
    const assistantId = `assistant-${Date.now()}`;
    const startedAt = performance.now();
    // The first step is local, so the answer starts moving the moment you send.
    const firstStep: ChatStep = {
      id: "read",
      label: scopedSupplier ? `Reading ${possessive(scopedSupplier.name)} requirements` : "Reading your workspace",
      status: "run",
    };
    const assistantStub: Message = {
      id: assistantId,
      role: "assistant",
      content: "",
      metadata: { streaming: true, steps: [firstStep] } satisfies CompassMeta,
      created_at: new Date().toISOString(),
    };
    freshIdsRef.current.add(userMsg.id);
    freshIdsRef.current.add(assistantId);
    setMessages((prev) => [...prev, userMsg, assistantStub]);
    setInputMessage("");
    setMention({ open: false, query: "" });
    setIsLoading(true);

    const patch = (fn: (m: Message) => Message) =>
      setMessages((prev) => prev.map((m) => (m.id === assistantId ? fn(m) : m)));
    const patchMeta = (update: (meta: AssistantMeta) => Partial<AssistantMeta>) =>
      patch((m) => ({ ...m, metadata: { ...(m.metadata ?? {}), ...update(m.metadata ?? {}) } }));
    const settleFirstStep = (steps: ChatStep[] = []) =>
      steps.map((s) => (s.id === "read" && s.status === "run" ? { ...s, status: "ok" as const } : s));

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("No active session - please log in again");

      let timezone = "UTC";
      try { timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { /* keep UTC */ }

      const response = await fetch(`${publicEnvironment.VITE_SUPABASE_URL}/functions/v1/simple-rag-chat`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          question: text,
          buyer_id: companyInfo.id,
          session_id: currentSession,
          supplier_id: scopedSupplier?.id ?? null,
          user_context: {
            user_id: user.id,
            company_type: companyInfo.type,
            industry: companyInfo.industry || "General",
            timezone,
            ...(isPanel && pageContext ? { page: pageContext } : {}),
          },
          // Product how-to grounding from the in-app Help Center.
          help_context: topHelpArticles(text, 4),
          stream: true,
        }),
      });
      if (!response.ok) throw new Error(`simple-rag-chat returned ${response.status}`);

      const updateSessionTitle = (newSessionId: string) => {
        logger.debug('✓ Session created by edge function:', newSessionId);
        setCurrentSession(newSessionId);
        const autoTitle = text.length > 50 ? text.substring(0, 47) + '...' : text;
        supabase.functions.invoke("chat-session-manager", {
          body: { action: 'update_title', session_id: newSessionId, title: autoTitle }
        }).catch(console.error);
        setChatSessions((prev) => [{ id: newSessionId, session_title: autoTitle, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }, ...prev.filter((s) => s.id !== newSessionId)]);
      };

      const contentType = response.headers.get("Content-Type") || "";

      if (contentType.includes("application/x-ndjson") && response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let resolvedSessionId: string | null = null;
        // Defer live display until we know whether this is plain text (stream
        // it) or a tagged compliance card (buffer silently, render formatted
        // once complete -- raw "<COMPLIANCE_SUMMARY>" tag soup is never shown).
        let accumulatedText = "";
        let structuredDecision: "pending" | "plain" | "structured" = "pending";
        let finalPayload: TurnPayload | null = null;
        let doneMeta: { sources?: ChatSource[]; checked?: number } = {};

        const handleEvent = (event: StreamEvent) => {
          switch (event.type) {
            case "sources":
              patchMeta(() => ({ sources: event.sources as ChatSource[] }));
              break;
            case "step":
              patchMeta((meta) => {
                const steps = settleFirstStep(meta.steps);
                const step: ChatStep = { id: event.id, label: event.label, status: event.status, detail: event.detail, tool: event.tool };
                const i = steps.findIndex((s) => s.id === step.id);
                return { steps: i === -1 ? [...steps, step] : steps.map((s, j) => (j === i ? step : s)) };
              });
              break;
            case "text_delta":
              accumulatedText += event.text;
              if (structuredDecision === "pending" && accumulatedText.length >= 20) {
                structuredDecision = accumulatedText.trimStart().startsWith("<COMPLIANCE_SUMMARY") ? "structured" : "plain";
              }
              if (structuredDecision === "plain") {
                const snapshot = accumulatedText;
                patch((m) => ({ ...m, content: snapshot, metadata: { ...(m.metadata ?? {}), steps: settleFirstStep(m.metadata?.steps) } }));
              }
              // structured (or still pending/short): keep buffering, don't display yet.
              break;
            case "visuals":
              // Charts land as soon as the data is in, before the answer is written.
              patchMeta(() => ({ visuals: event.visuals }));
              break;
            case "final":
              finalPayload = event.payload ?? null;
              break;
            case "done":
              resolvedSessionId = event.session_id || null;
              doneMeta = { sources: event.sources, checked: event.checked };
              break;
            case "error":
              patch((m) => ({ ...m, content: event.message || "Something went wrong reaching the assistant.", metadata: { ...(m.metadata ?? {}), error: true } }));
              break;
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newlineIndex: number;
          while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
            const line = buffer.slice(0, newlineIndex);
            buffer = buffer.slice(newlineIndex + 1);
            if (!line.trim()) continue;
            try {
              handleEvent(JSON.parse(line));
            } catch (parseError) {
              console.error("Failed to parse stream line", parseError);
            }
          }
        }

        const elapsedMs = Math.round(performance.now() - startedAt);
        const payload = finalPayload as TurnPayload | null;
        if (payload) {
          // Tool turn: the payload carries the cleaned answer and any cards.
          const answer = payload.answer || accumulatedText || "I wasn't able to put an answer together.";
          patch((m) => ({
            ...m,
            content: answer,
            metadata: {
              ...(m.metadata ?? {}),
              streaming: false,
              elapsedMs,
              steps: settleFirstStep(m.metadata?.steps),
              checked: payload.checked ?? m.metadata?.checked,
              structured_response: payload.structured_response,
              visuals: payload.visuals ?? m.metadata?.visuals,
              actions: payload.actions,
              confirm: payload.confirm,
            },
          }));
          if (payload.session_id && !resolvedSessionId) resolvedSessionId = payload.session_id;
        } else {
          const finalText = accumulatedText;
          patch((m) => ({
            ...m,
            content: m.metadata?.error ? m.content : finalText || m.content,
            metadata: {
              ...(m.metadata ?? {}),
              streaming: false,
              elapsedMs,
              steps: settleFirstStep(m.metadata?.steps),
              checked: doneMeta.checked ?? m.metadata?.checked,
            },
          }));
        }
        if (resolvedSessionId && !currentSession) updateSessionTitle(resolvedSessionId);
      } else {
        // Early-routed answers (charts, confirmations) still arrive as JSON.
        const data = await response.json();
        console.debug("[simple-rag-chat] response", data);

        if (data.session_id && !currentSession) updateSessionTitle(data.session_id);
        const answer = data?.answer || "I apologize, but I was unable to process your request.";
        patch((m) => ({
          ...m,
          content: answer,
          metadata: {
            ...(m.metadata ?? {}),
            streaming: false,
            elapsedMs: Math.round(performance.now() - startedAt),
            steps: settleFirstStep(m.metadata?.steps),
            sources: data?.sources,
            checked: data?.checked,
            structured_response: data?.structured_response || { content: answer },
            visuals: data?.visuals,
            actions: data?.actions,
            confirm: data?.confirm,
          },
        }));
      }
    } catch (e: any) {
      if (e?.name === "AbortError") {
        patch((m) => ({
          ...m,
          metadata: { ...(m.metadata ?? {}), streaming: false, stopped: true, steps: (m.metadata?.steps ?? []).map((s: ChatStep) => (s.status === "run" ? { ...s, status: "warn" as const } : s)) },
        }));
      } else {
        console.error("sendMessage", e);
        patch((m) => ({
          ...m,
          content: m.content || "I couldn't reach the assistant just now. Please try again.",
          metadata: { ...(m.metadata ?? {}), streaming: false, error: true, steps: (m.metadata?.steps ?? []).map((s: ChatStep) => (s.status === "run" ? { ...s, status: "warn" as const } : s)) },
        }));
        toast({
          title: "Chat error",
          description: e?.message || "Edge function returned a non-2xx status.",
          variant: "destructive",
        });
      }
    } finally {
      abortRef.current = null;
      setIsLoading(false);
    }
  }

  function stopAnswer() {
    abortRef.current?.abort();
  }

  function handleViewDocument(doc: DocumentReference) {
    setSelectedDocument(doc);
    setIsDocumentViewerOpen(true);
  }
  
  function closeDocumentViewer() {
    setIsDocumentViewerOpen(false);
    setSelectedDocument(null);
  }

  function handleRegenerate(question: string) {
    void sendMessage(question);
  }

  function handleShareMessage(message: Message) {
    setMessageToShare(message);
    setShareDialogOpen(true);
  }

  // Handle email action from structured supplier grid
  function handleEmailSupplier(entity: { id: string; name?: string; email?: string }) {
    const supplierName = entity.name || 'supplier';
    const prompt = `Draft a compliance follow-up email to ${supplierName} about their pending documents`;
    toast({
      title: "Drafting email...",
      description: `Preparing email for ${supplierName}`,
    });
    void sendMessage(prompt);
  }

  // Handle view details action from structured supplier grid
  function handleViewSupplierDetails(entity: { id: string; name?: string; email?: string }) {
    const supplierName = entity.name || 'supplier';
    const prompt = `Show me detailed compliance information for ${supplierName}`;
    toast({
      title: "Loading details...",
      description: `Fetching information for ${supplierName}`,
    });
    void sendMessage(prompt);
  }

  // Handle the four real action buttons on a compliance-card (<QUICK_ACTIONS>) response.
  async function handleStructuredQuickAction(actionType: string, metadata: Record<string, string>) {
    const supplierId = metadata.entity_id;
    const supplierLabel = metadata.entity_name || metadata.supplier_name || 'this supplier';

    if (actionType === 'request_documents') {
      void sendMessage(`Request the missing documents from ${supplierLabel}`);
      return;
    }
    if (actionType === 'generate_email') {
      void sendMessage(`Draft a compliance follow-up email to ${supplierLabel} about the missing documents`);
      return;
    }
    if (actionType === 'view_supplier_profile') {
      localStorage.setItem('buyerDashboard_activeTab', 'suppliers');
      navigate('/dashboard');
      return;
    }
    if (actionType === 'create_task') {
      if (!companyInfo || !user || !supplierId) {
        toast({ title: "Can't create task", description: "Missing supplier information.", variant: "destructive" });
        return;
      }
      try {
        const dueDate = new Date();
        dueDate.setDate(dueDate.getDate() + 7);
        const { error } = await supabase.rpc('create_compliance_task_v1', {
          p_buyer_id: companyInfo.id,
          p_subject_type: 'supplier',
          p_subject_id: supplierId,
          p_supplier_id: supplierId,
          p_task_type: 'corrective_action',
          p_title: `Follow up: missing documents from ${supplierLabel}`,
          p_description: 'Created from the Compliance AI assistant.',
          p_assignee_id: user.id,
          p_due_date: dueDate.toISOString().slice(0, 10),
          p_decision_result_id: null,
        });
        if (error) throw error;
        toast({ title: "Task created", description: `Follow-up task created for ${supplierLabel}.` });
      } catch (e) {
        console.error('create_compliance_task_v1 failed', e);
        toast({ title: "Couldn't create task", description: e instanceof Error ? e.message : "Please try again.", variant: "destructive" });
      }
    }
  }

  async function handleViewDocumentInNewWindow(doc: DocumentReference) {
    if (!doc.file_path) {
      toast({
        title: "No file available",
        description: "This document doesn't have a file attached.",
        variant: "destructive"
      });
      return;
    }
    
    try {
      const { data, error } = await supabase.functions.invoke('secure-document-url', {
        body: { file_path: doc.file_path }
      });
      
      if (error) throw error;
      
      window.open(data.url, '_blank', 'noopener,noreferrer');
    } catch (e: any) {
      toast({
        title: "Error",
        description: "Failed to open document.",
        variant: "destructive"
      });
    }
  }

  async function handleCopyDocumentLink(doc: DocumentReference) {
    try {
      const { data, error } = await supabase.functions.invoke('document-link-handler', {
        body: {
          action: 'create_link',
          document_id: doc.id,
          permission_level: 'view',
          expires_in_days: 30
        }
      });
      
      if (error) throw error;
      
      const shareableUrl = `${window.location.origin}/shared/document/${data.access_token}`;
      
      await navigator.clipboard.writeText(shareableUrl);
      
      toast({
        title: "Link copied!",
        description: "Document link copied to clipboard",
      });
    } catch (e: any) {
      toast({
        title: "Error",
        description: "Failed to copy link.",
        variant: "destructive"
      });
    }
  }

  /* ---- Voice Functions ---- */

  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          sampleRate: 16000,
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        }
      });
      
      const mediaRecorder = new MediaRecorder(stream, { 
        mimeType: 'audio/webm;codecs=opus' 
      });
      
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];
      
      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };
      
      mediaRecorder.onstop = async () => {
        // Stop all tracks
        stream.getTracks().forEach(track => track.stop());
        
        if (audioChunksRef.current.length === 0) {
          toast({
            title: "No audio recorded",
            description: "Please try speaking louder or check your microphone.",
            variant: "destructive"
          });
          return;
        }
        
        // Convert to base64 and send for transcription
        const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        await transcribeAudio(audioBlob);
      };
      
      mediaRecorder.start(100); // Collect data every 100ms
      setIsRecording(true);
      
      toast({
        title: "Recording started",
        description: "Speak now... Click mic again to stop.",
      });
    } catch (error: any) {
      console.error('Failed to start recording:', error);
      toast({
        title: "Microphone access denied",
        description: "Please allow microphone access to use voice input.",
        variant: "destructive"
      });
    }
  }

  function stopRecording() {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  }

  async function transcribeAudio(audioBlob: Blob) {
    setIsTranscribing(true);
    try {
      // Convert blob to base64
      const buffer = await audioBlob.arrayBuffer();
      const uint8Array = new Uint8Array(buffer);
      let binary = '';
      const chunkSize = 32768;
      for (let i = 0; i < uint8Array.length; i += chunkSize) {
        const chunk = uint8Array.subarray(i, Math.min(i + chunkSize, uint8Array.length));
        binary += String.fromCharCode.apply(null, Array.from(chunk));
      }
      const base64Audio = btoa(binary);
      
      const { data, error } = await supabase.functions.invoke('voice-to-text', {
        body: { audio: base64Audio }
      });
      
      if (error) throw error;
      
      if (data?.text) {
        setInputMessage(prev => prev ? `${prev} ${data.text}` : data.text);
        toast({
          title: "Transcription complete",
          description: "Your speech has been added to the input.",
        });
        inputRef.current?.focus();
      } else {
        throw new Error('No text returned from transcription');
      }
    } catch (error: any) {
      console.error('Transcription error:', error);
      toast({
        title: "Transcription failed",
        description: error.message || "Failed to transcribe audio. Please try again.",
        variant: "destructive"
      });
    } finally {
      setIsTranscribing(false);
    }
  }

  function handleMicClick() {
    if (isRecording) {
      stopRecording();
    } else {
      startRecording();
    }
  }

  async function playLastResponse(target?: Message) {
    // Read the given answer, or the latest one
    const lastAssistant = target ?? [...messages].reverse().find(m => m.role === 'assistant');
    if (!lastAssistant) {
      toast({
        title: "No response to play",
        description: "There's no AI response to read aloud yet.",
        variant: "destructive"
      });
      return;
    }
    
    // Extract text from structured response or plain content
    let textToSpeak = '';
    const structured = lastAssistant.metadata?.structured_response;
    
    if (structured) {
      // Priority: response > content > narrative extraction
      textToSpeak = structured.response || structured.content || '';
      
      // If still empty, try to extract from sections
      if (!textToSpeak && structured.sections) {
        textToSpeak = structured.sections.map((s: any) => s.content).join(' ');
      }
    }
    
    if (!textToSpeak && typeof lastAssistant.content === 'string') {
      textToSpeak = lastAssistant.content;
    }
    
    if (!textToSpeak) {
      toast({
        title: "Cannot read response",
        description: "This response doesn't contain readable text.",
        variant: "destructive"
      });
      return;
    }
    
    // Clean markdown and HTML
    textToSpeak = stripCitations(textToSpeak)
      .replace(/\*\*(.*?)\*\*/g, '$1')  // Bold
      .replace(/\*(.*?)\*/g, '$1')       // Italic
      .replace(/#{1,6}\s/g, '')          // Headers
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')  // Links
      .replace(/<[^>]+>/g, '')           // HTML tags
      .replace(/`{1,3}[^`]*`{1,3}/g, '') // Code blocks
      .trim();
    
    if (textToSpeak.length > 4096) {
      textToSpeak = textToSpeak.substring(0, 4096);
    }
    
    setIsGeneratingAudio(true);
    
    try {
      const { data, error } = await supabase.functions.invoke('text-to-voice', {
        body: { text: textToSpeak, voice: 'alloy' }
      });
      
      if (error) throw error;
      
      if (!data?.audioContent) {
        throw new Error('No audio content returned');
      }
      
      // Decode base64 and play
      const audioData = atob(data.audioContent);
      const audioArray = new Uint8Array(audioData.length);
      for (let i = 0; i < audioData.length; i++) {
        audioArray[i] = audioData.charCodeAt(i);
      }
      
      const audioBlob = new Blob([audioArray], { type: 'audio/mp3' });
      const audioUrl = URL.createObjectURL(audioBlob);
      
      if (audioRef.current) {
        audioRef.current.pause();
        URL.revokeObjectURL(audioRef.current.src);
      }
      
      const audio = new Audio(audioUrl);
      audioRef.current = audio;
      
      audio.onplay = () => setIsPlayingAudio(true);
      audio.onended = () => {
        setIsPlayingAudio(false);
        URL.revokeObjectURL(audioUrl);
      };
      audio.onerror = () => {
        setIsPlayingAudio(false);
        URL.revokeObjectURL(audioUrl);
        toast({
          title: "Playback error",
          description: "Failed to play audio.",
          variant: "destructive"
        });
      };
      
      await audio.play();
    } catch (error: any) {
      console.error('TTS error:', error);
      toast({
        title: "Text-to-speech failed",
        description: error.message || "Failed to generate audio.",
        variant: "destructive"
      });
    } finally {
      setIsGeneratingAudio(false);
    }
  }

  function stopAudio() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      setIsPlayingAudio(false);
    }
  }

  function handleAudioClick(target?: Message) {
    if (isPlayingAudio) {
      stopAudio();
    } else {
      setAudioMsgId(target?.id ?? null);
      playLastResponse(target);
    }
  }

  /* ---- Renderers ---- */

  const renderGeneratedImage = (imageBase64: string) => (
    <div className="my-4 rounded-lg overflow-hidden border border-border bg-card">
      <div className="px-3 py-2 text-xs text-muted-foreground flex items-center gap-1">
        <Sparkles className="w-3 h-3" />
        AI-generated visualization
      </div>
      <img src={`data:image/png;base64,${imageBase64}`} alt="AI-Generated Visualization" className="w-full h-auto" />
    </div>
  );

  const renderStructuredMessage = (message: Message) => {
    const parsed: StructuredResponse =
      message.metadata?.structured_response || (typeof message.content === "object" ? (message.content as any) : {});

    // ✅ Treat backend `{ type: "error" }` as an error too.
    const isError = Boolean((parsed as any)?.error || parsed?.type === "error");

    const imgB64 = extractImageB64(parsed) || message.metadata?.generated_image || null;

    // ✅ Added "expiring_documents" so expiring lists render as document cards.
    const isListRoute =
      parsed?.type === "expired_documents" ||
      parsed?.type === "expiring_documents" ||
      parsed?.intent === "expired_documents" ||
      parsed?.intent === "document_status" ||
      parsed?.intent === "pending_documents" ||
      parsed?.intent === "document_review" ||
      parsed?.type === "text_to_sql";

    const normalizedDocs =
      parsed?.documents?.length
        ? parsed.documents
        : isListRoute && parsed?.rows
        ? rowsToDocuments(parsed?.rows)
        : undefined;

    return (
      <div className="space-y-6">
        {/* Error banner */}
        {isError && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4">
            <div className="text-sm text-destructive font-medium mb-1">Something went wrong</div>
            <div className="text-sm text-muted-foreground">
              {typeof parsed.response === "string" ? parsed.response : "Request failed — want to try again?"}
            </div>
            {message.metadata?.req_id && (
              <div className="mt-2 text-xs text-muted-foreground">
                Request ID: <code className="px-1 py-0.5 rounded bg-muted">{message.metadata.req_id}</code>
              </div>
            )}
          </div>
        )}

        {/* Structured Response Renderer - for AI responses with HTML-like tags */}
        {!isError && (parsed.response || parsed.content) && hasStructuredContent(parsed.response || parsed.content || '') && (
          <StructuredResponseRenderer
            content={parsed.response || parsed.content || ''}
            onEmailSupplier={handleEmailSupplier}
            onViewSupplierDetails={handleViewSupplierDetails}
            onQuickAction={handleStructuredQuickAction}
          />
        )}

        {/* Narrative / markdown - only if no structured content */}
        {!isError && (parsed.response || parsed.content) && !hasStructuredContent(parsed.response || parsed.content || '') && (
          <CitedMarkdown text={parsed.response || parsed.content || ""} />
        )}

        {/* Document request creation success */}
        {!isError && parsed.action === 'document_requests_created' && parsed.data && (
          <RequestCreatedCard data={parsed.data} />
        )}

        {/* One-off email draft, waiting on a send */}
        {!isError && parsed.type === 'email_draft' && parsed.draft && (
          <EmailDraftCard
            draft={parsed.draft}
            acted={message.metadata?.acted}
            disabled={isLoading}
            onSend={() => actOn(message, "Yes, send it", "Yes, send it")}
            onEdit={() => prefill("Change the email: ")}
          />
        )}

        {/* Code Visualization - PRIORITY RENDERING */}
        {!isError && parsed.type === 'code_visualization' && parsed.code && parsed.data && (
          <div className="my-4">
            <CodeVisualizationRenderer
              code={parsed.code}
              data={parsed.data}
              summary={parsed.summary || ''}
            />
          </div>
        )}

        {/* Compliance Insights Dashboard - AI Tool Triggered */}
        {!isError && parsed.type === 'compliance_insights_dashboard' && parsed.metrics && companyInfo && (
          <div className="my-4">
            <AdvancedComplianceInsightsDashboard
              companyId={companyInfo.id}
              companyType={companyInfo.type}
              initialData={{
                metrics: {
                  ...parsed.metrics,
                  trend_data: parsed.metrics.trend_data || []
                },
                supplier_metrics: parsed.supplier_metrics || [],
                ai_insights: parsed.ai_insights || []
              }}
              timeframe={(parsed.timeframe as '7D' | '30D' | '90D' | '1Y') || '30D'}
            />
          </div>
        )}

        {/* Email Composer - Compliance Follow-up Emails */}
        {!isError && parsed.type === 'email_composer' && parsed.drafts && companyInfo && (
          <ComplianceEmailComposer
            drafts={parsed.drafts}
            actionType={parsed.action_type || 'general_followup'}
            buyerId={companyInfo.id}
            onClose={() => {}}
            onSent={(results) => {
              toast({
                title: "Emails Sent",
                description: `Successfully sent ${results.total_emails_sent} email(s).`,
              });
            }}
          />
        )}
        {!isError && imgB64 && renderGeneratedImage(imgB64)}

        {/* Client-side chart fallback */}
        {!isError && !imgB64 && parsed?.rows && <ClientPieFromRows rows={parsed.rows} />}

        {/* Action executor */}
        {!isError &&
          ((parsed.actionable_items?.length ?? 0) > 0 ||
            (parsed.suggested_actions?.length ?? 0) > 0 ||
            (Array.isArray(parsed.quick_actions) &&
              parsed.quick_actions.some((qa: any) => qa && typeof qa === "object" && qa?.action_type && qa?.action_type !== "navigate"))) && (
            <div className="border-l-4 border-primary/20 pl-4">
              <ActionExecutor
                actionItems={parsed.actionable_items}
                suggestedActions={parsed.suggested_actions}
                quickActions={Array.isArray(parsed.quick_actions) ? parsed.quick_actions.filter((qa): qa is { label: string; action: string; action_type?: string; parameters?: Record<string, any>; data?: any; } => typeof qa === "object" && qa !== null) : []}
                sessionId={currentSession || "temp-session"}
                onActionComplete={(result) => toast({ title: "Action Completed", description: result.message })}
              />
            </div>
          )}

        {/* Sections */}
        {Array.isArray(parsed.sections) &&
          parsed.sections.map((s, i) => (
            <div
              key={i}
              className={`rounded-lg border border-border/50 p-4 space-y-3 ${
                s.type === "executive_summary"
                  ? "bg-primary/5 border-primary/20"
                  : s.type === "actions"
                  ? "bg-secondary/5 border-secondary/20"
                  : "bg-card/30"
              }`}
            >
              <h4 className="font-semibold text-card-foreground">{s.title}</h4>
              <MarkdownMessage>{s.content}</MarkdownMessage>
            </div>
          ))}

        {/* Empty-states for known intents */}
        {isListRoute && (!normalizedDocs || normalizedDocs.length === 0) && (
          <div className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">
            No documents found matching your query.
          </div>
        )}

        {/* Documents list */}
        {!isError && normalizedDocs && normalizedDocs.length > 0 && (
          <div className="space-y-4">
            <h4 className="font-semibold text-foreground flex items-center gap-2">
              <FileText className="w-4 h-4" />
              Documents ({normalizedDocs.length})
            </h4>

            {/* Top 3 */}
            <div className="grid gap-3">
              {normalizedDocs.slice(0, 3).map((doc, index) => (
                <Card
                  key={doc.id || index}
                  className={`border-l-4 transition-all hover:shadow-lg ${getStatusColor(doc.status)}`}
                >
                  <div className="flex items-start justify-between gap-4 p-4">
                    <div className="flex-1 space-y-2">
                      <div className="flex items-center gap-2">
                        {getStatusIcon(doc.status)}
                        <h3 className="font-semibold text-lg text-foreground">{doc.title}</h3>
                      </div>

                      {doc.supplier_name && (
                        <div className="flex items-center gap-2 text-muted-foreground">
                          <Building className="w-4 h-4" />
                          <span>{doc.supplier_name}</span>
                        </div>
                      )}

                      <div className="flex items-center gap-3 flex-wrap">
                        <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-400">
                          {doc.document_type}
                        </Badge>

                        {doc.expiration_date && (
                          <div className="flex items-center gap-1 text-sm text-muted-foreground">
                            <Calendar className="w-4 h-4" />
                            <span>
                              Expires:{" "}
                              {(() => {
                                try {
                                  return format(new Date(doc.expiration_date), "MMM dd, yyyy");
                                } catch {
                                  return String(doc.expiration_date);
                                }
                              })()}
                            </span>
                          </div>
                        )}

                        <Badge
                          variant="outline"
                          className={`capitalize ${
                            doc.status === "approved"
                              ? "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-400"
                              : doc.status === "pending_review"
                              ? "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-400"
                              : "bg-red-100 text-red-800 border-red-300 dark:bg-red-950 dark:text-red-400"
                          }`}
                        >
                          {doc.status.replace("_", " ")}
                        </Badge>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2">
                      {doc.file_path && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleViewDocumentInNewWindow(doc)}
                          className="gap-2 hover:bg-primary/10"
                        >
                          <ExternalLink className="w-4 h-4" />
                          View
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleCopyDocumentLink(doc)}
                        className="gap-2 hover:bg-primary/10"
                      >
                        <Link className="w-4 h-4" />
                        Copy Link
                      </Button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>

            {/* Collapsible for rest */}
            {normalizedDocs.length > 3 && (
              <Collapsible>
                <CollapsibleTrigger asChild>
                  <Button
                    variant="ghost"
                    className="w-full justify-center gap-2 text-muted-foreground hover:text-foreground"
                  >
                    <span>Show {normalizedDocs.length - 3} more documents</span>
                    <ChevronDown className="w-4 h-4" />
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="mt-3">
                  <div className="grid gap-3">
                    {normalizedDocs.slice(3).map((doc, index) => (
                      <Card
                        key={doc.id || `rest-${index}`}
                        className={`border-l-4 transition-all hover:shadow-lg ${getStatusColor(doc.status)}`}
                      >
                        <div className="flex items-start justify-between gap-4 p-4">
                          <div className="flex-1 space-y-2">
                            <div className="flex items-center gap-2">
                              {getStatusIcon(doc.status)}
                              <h3 className="font-semibold text-lg text-foreground">{doc.title}</h3>
                            </div>

                            {doc.supplier_name && (
                              <div className="flex items-center gap-2 text-muted-foreground">
                                <Building className="w-4 h-4" />
                                <span>{doc.supplier_name}</span>
                              </div>
                            )}

                            <div className="flex items-center gap-3 flex-wrap">
                              <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-400">
                                {doc.document_type}
                              </Badge>

                              {doc.expiration_date && (
                                <div className="flex items-center gap-1 text-sm text-muted-foreground">
                                  <Calendar className="w-4 h-4" />
                                  <span>
                                    Expires:{" "}
                                    {(() => {
                                      try {
                                        return format(new Date(doc.expiration_date), "MMM dd, yyyy");
                                      } catch {
                                        return String(doc.expiration_date);
                                      }
                                    })()}
                                  </span>
                                </div>
                              )}

                              <Badge
                                variant="outline"
                                className={`capitalize ${
                                  doc.status === "approved"
                                    ? "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-400"
                                    : doc.status === "pending_review"
                                    ? "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-400"
                                    : "bg-red-100 text-red-800 border-red-300 dark:bg-red-950 dark:text-red-400"
                                }`}
                              >
                                {doc.status.replace("_", " ")}
                              </Badge>
                            </div>
                          </div>

                          {doc.file_path && (
                            <div className="flex flex-col gap-2">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleViewDocumentInNewWindow(doc)}
                                className="gap-2 hover:bg-primary/10"
                              >
                                <ExternalLink className="w-4 h-4" />
                                View
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleCopyDocumentLink(doc)}
                                className="gap-2 hover:bg-primary/10"
                              >
                                <Link className="w-4 h-4" />
                                Copy Link
                              </Button>
                            </div>
                          )}
                        </div>
                      </Card>
                    ))}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            )}
          </div>
        )}

        {/* Quick actions */}
        {Array.isArray(parsed.quick_actions) && parsed.quick_actions.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-2">
            {parsed.quick_actions.map((action: any, i) => {
              const label = typeof action === "string" ? action : action.label;
              const text = typeof action === "string" ? action : action.action || action.label;
              return (
                <Button
                  key={i}
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    // Retry special-case
                    if (label?.toLowerCase() === "retry") {
                      const lastUser = [...messages].reverse().find((m) => m.role === "user");
                      if (lastUser) {
                        void sendMessage(lastUser.content);
                        return;
                      }
                    }
                    setInputMessage(text);
                  }}
                  className="text-xs hover:bg-primary/10 hover:border-primary/20"
                >
                  {label}
                </Button>
              );
            })}
          </div>
        )}

        {/* Visual data / insights */}
        {!isError && parsed.visual_data && (
          <div className="mt-4">
            <ComplianceVisualizer visualData={parsed.visual_data} />
          </div>
        )}
        {!isError && parsed.daily_insights && (
          <div className="mt-4">
            <DailyInsightsPanel insights={parsed.daily_insights} />
          </div>
        )}

        {/* Transparency: SQL + params */}
        {(parsed.sql || parsed.params) && (
          <Collapsible className="mt-2">
            <CollapsibleTrigger className="flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground">
              <ChevronDown className="w-3 h-3" />
              <span>View SQL</span>
            </CollapsibleTrigger>
            <CollapsibleContent className="mt-2">
              <div className="p-3 bg-muted rounded-md border">
                {parsed.sql && (
                  <>
                    <div className="text-xs text-muted-foreground mb-1">Query</div>
                    <pre className="text-xs whitespace-pre-wrap break-all">{parsed.sql}</pre>
                  </>
                )}
                {parsed.params && Object.keys(parsed.params).length > 0 && (
                  <>
                    <div className="text-xs text-muted-foreground mt-3 mb-1">Parameters</div>
                    <pre className="text-xs">{JSON.stringify(parsed.params, null, 2)}</pre>
                  </>
                )}
                {Array.isArray(parsed.rows) && (
                  <div className="text-xs text-muted-foreground mt-3">Result rows: {parsed.rows.length}</div>
                )}
              </div>
            </CollapsibleContent>
          </Collapsible>
        )}
      </div>
    );
  };

  async function clearAllHistory() {
    if (!user) return;
    const ok = window.confirm("Delete all chat history? This cannot be undone.");
    if (!ok) return;
    try {
      const { data: sessions, error: fetchErr } = await supabase
        .from("chat_sessions")
        .select("id")
        .eq("user_id", user.id);
      if (fetchErr) throw fetchErr;
      const ids = (sessions || []).map((s: any) => s.id);
      if (ids.length > 0) {
        await supabase.from("chat_messages").delete().in("session_id", ids);
        const { error: delErr } = await supabase
          .from("chat_sessions")
          .delete()
          .eq("user_id", user.id);
        if (delErr) throw delErr;
      }
      setChatSessions([]);
      setCurrentSession(null);
      setMessages([]);
      toast({ title: "Chat history cleared" });
    } catch (e: any) {
      console.error("Failed to clear history:", e);
      toast({ title: "Error", description: e.message || "Failed to clear history", variant: "destructive" });
    }
  }

  const handleQuickAction = (query: string) => {
    void sendMessage(query);
  };

  /* ---- Scope chip + @mention picker ---- */

  const renderMentionDropdown = () => {
    if (!mention.open || mentionMatches.length === 0) return null;
    return (
      <div className="cc-mention" role="listbox" aria-label="Focus on a supplier">
        <span className="cc-label">Focus on a supplier</span>
        {mentionMatches.map((s) => (
          <button key={s.id} type="button" role="option" aria-selected={false} onClick={() => pickScopedSupplier(s)}>
            <Building aria-hidden />
            <span>{s.name}</span>
          </button>
        ))}
      </div>
    );
  };

  const renderScopeChip = () => {
    if (!scopedSupplier) return null;
    return (
      <span className="cc-scope">
        <AtSign aria-hidden />
        <span>{scopedSupplier.name}</span>
        {!lockedSupplier && (
          <button type="button" onClick={() => setScopedSupplier(null)} aria-label="Clear supplier focus" title="Clear supplier focus">
            <X />
          </button>
        )}
      </span>
    );
  };

  /* ---- Citations, copy, regenerate ---- */

  // Open the record behind a citation: a document opens in the viewer,
  // everything else jumps to its place in the workspace.
  function openSource(src: ChatSource) {
    const o = src.open;
    if (!o) return;
    if (o.type === "document") {
      handleViewDocument({
        id: o.id,
        title: o.title || src.title,
        document_type: src.snippet.split(" · ")[0] || "Document",
        status: (src.snippet.match(/status ([a-z ]+)/i)?.[1] ?? "").trim().replace(/ /g, "_"),
        supplier_name: src.kicker.replace(/^Document · ?/, "") || undefined,
        file_path: o.file_path ?? undefined,
      });
      return;
    }
    if (o.type === "route") {
      navigate(o.path);
      return;
    }
    localStorage.setItem("buyerDashboard_activeTab", o.tab);
    navigate("/dashboard");
  }

  async function copyMessage(m: Message) {
    const node = document.querySelector(`[data-copy-id="${m.id}"]`) as HTMLElement | null;
    let html = "";
    let plain = "";
    if (node) {
      const clone = node.cloneNode(true) as HTMLElement;
      clone.querySelectorAll(".cc-cite").forEach((el) => el.remove());
      html = clone.innerHTML.trim();
      plain = (clone.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
    }
    if (!plain) plain = stripCitations(typeof m.content === "string" ? m.content : "");
    try {
      if (html && typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([plain], { type: "text/plain" }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(plain);
      }
      toast({ title: "Copied", description: "Formatting kept, citation markers removed." });
    } catch {
      toast({ title: "Couldn't copy", description: "Your browser blocked clipboard access.", variant: "destructive" });
    }
  }

  /** Runs a next-step button: asks the agent, or jumps into the workspace. */
  function actOn(m: Message, label: string, prompt?: string, open?: ChatAction["open"]) {
    if (open) {
      openSource({ n: 0, kind: "record", title: label, kicker: "", snippet: "", open });
      return;
    }
    if (!prompt || isLoading) return;
    setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, metadata: { ...(x.metadata ?? {}), acted: label } } : x)));
    sendMessage(prompt);
  }

  function prefill(text: string) {
    setInputMessage(text);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function questionBefore(m: Message): string | null {
    const i = messages.findIndex((x) => x.id === m.id);
    for (let j = i - 1; j >= 0; j--) if (messages[j].role === "user") return messages[j].content;
    return null;
  }

  /* ---- Auto-scroll: follow the answer unless the reader scrolled up ---- */

  useEffect(() => {
    const el = scrollAreaRef.current;
    if (!el) return;
    const onScroll = () => {
      stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  const lastAssistantId = [...messages].reverse().find((m) => m.role === "assistant")?.id;
  const firstName = profile?.full_name?.trim().split(/\s+/)[0] || null;

  /* ---- Message renderers ---- */

  const renderAssistantBody = (m: Message) => {
    const meta = (m.metadata ?? {}) as AssistantMeta;
    const text = typeof m.content === "string" ? m.content : "";
    if (meta.error) return <div className="cc-error">{text}</div>;
    if (meta.structured_response || typeof m.content !== "string") {
      return <div className="cc-structured">{renderStructuredMessage(m)}</div>;
    }
    if (!text) return meta.streaming && !meta.steps?.length ? <span className="cc-caret" aria-hidden /> : null;
    if (hasStructuredContent(text)) {
      return (
        <StructuredResponseRenderer
          content={text}
          onEmailSupplier={handleEmailSupplier}
          onViewSupplierDetails={handleViewSupplierDetails}
          onQuickAction={handleStructuredQuickAction}
        />
      );
    }
    return <CitedMarkdown text={text} streaming={meta.streaming} />;
  };

  const renderAssistant = (m: Message) => {
    const meta = (m.metadata ?? {}) as AssistantMeta;
    const streaming = !!meta.streaming;
    const narrative: string =
      meta.structured_response?.content || meta.structured_response?.response || (typeof m.content === "string" ? m.content : "");
    const showTail = !streaming && !meta.error && !meta.stopped && Boolean(narrative || meta.structured_response);
    const isLast = m.id === lastAssistantId;
    // Follow-up questions skip whatever the action buttons already do.
    const hasSendAction = meta.actions?.some((a) => a.icon === "send") || !!meta.confirm;
    const hasMailAction = meta.actions?.some((a) => a.icon === "mail") || !!meta.confirm;
    const followups = isLast && showTail && !meta.confirm
      ? suggestFollowups({ question: questionBefore(m) ?? undefined, steps: meta.steps, sources: meta.sources, scopedName: scopedSupplier?.name })
          .filter((q) => !(hasSendAction && /\brequests?\b/i.test(q)) && !(hasMailAction && /\bemails?\b/i.test(q)))
      : [];
    const reading = audioMsgId === m.id && (isPlayingAudio || isGeneratingAudio);

    return (
      <div key={m.id} className={`cc-msg a${freshIdsRef.current.has(m.id) ? " new" : ""}`}>
        <CiteProvider sources={meta.sources} onOpen={openSource}>
          <div className="cc-who">
            <span className="cc-mk" aria-hidden>
              <img src="/brand/compliance-compass-on-dark.svg" alt="" />
            </span>
            Compass
            {!streaming && m.created_at && <time dateTime={m.created_at}>{format(new Date(m.created_at), "h:mm a")}</time>}
          </div>
          {meta.steps?.length ? (
            <ThinkingSteps steps={meta.steps} live={streaming} elapsedMs={meta.elapsedMs} checked={meta.checked} stopped={meta.stopped} />
          ) : null}
          <div className="cc-ans" data-copy-id={m.id}>
            {renderAssistantBody(m)}
          </div>
          <Visuals visuals={meta.visuals} onAsk={isLoading ? undefined : (q) => sendMessage(q)} />
          {!streaming && !meta.error && (
            <>
              <ConfirmBar confirm={meta.structured_response?.type === "email_draft" ? undefined : meta.confirm} acted={meta.acted} disabled={isLoading} onAnswer={(t) => actOn(m, t, t)} />
              <ActionBar actions={meta.actions} acted={meta.acted} disabled={isLoading} onAct={(a) => actOn(m, a.label, a.prompt, a.open)} />
            </>
          )}
          {meta.stopped && <p className="cc-stopped">Stopped. Ask again whenever you're ready.</p>}
          {showTail && (
            <div className="cc-tail">
              <SourcesRow text={narrative} />
              <div className="cc-tools">
                <button type="button" className="cc-ib" onClick={() => copyMessage(m)} aria-label="Copy answer" title="Copy">
                  <Copy />
                </button>
                <button
                  type="button"
                  className="cc-ib"
                  onClick={() => { const q = questionBefore(m); if (q) handleRegenerate(q); }}
                  disabled={isLoading}
                  aria-label="Ask again"
                  title="Ask again"
                >
                  <RotateCw />
                </button>
                <button
                  type="button"
                  className="cc-ib"
                  onClick={() => handleAudioClick(m)}
                  disabled={isGeneratingAudio && !reading}
                  aria-label={reading ? "Stop reading" : "Read aloud"}
                  title={reading ? "Stop reading" : "Read aloud"}
                >
                  {reading ? <Square /> : <Volume2 />}
                </button>
                <button type="button" className="cc-ib" onClick={() => handleShareMessage(m)} aria-label="Share answer" title="Share">
                  <Share2 />
                </button>
                {meta.checked ? (
                  <span>
                    Checked against <b>{meta.checked}</b> record{meta.checked === 1 ? "" : "s"}
                  </span>
                ) : null}
              </div>
              {followups.length > 0 && (
                <div className="cc-nexts">
                  {followups.map((q) => (
                    <button key={q} type="button" onClick={() => handleQuickAction(q)} disabled={isLoading}>
                      <CornerDownRight aria-hidden />
                      {q}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </CiteProvider>
      </div>
    );
  };

  /* ---- UI ---- */

  return (
    <div className={`cc ${isPanel ? "panel h-full" : embedded ? "embedded h-[calc(100vh-190px)] min-h-[460px]" : "h-screen"}`}>
      {/* Chat history */}
      <Sheet open={showHistory} onOpenChange={setShowHistory}>
        <SheetContent side="left" className="w-80 p-0">
          <div className="cc-hist">
            <div className="cc-hist-h">
              <div>
                <SheetTitle asChild><h2>Chat history</h2></SheetTitle>
                <SheetDescription className="sr-only">Your recent conversations with Compliance Compass</SheetDescription>
              </div>
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="ghost" onClick={clearAllHistory} disabled={chatSessions.length === 0} className="text-destructive hover:text-destructive" title="Delete all chats">
                  <Trash2 className="w-4 h-4" />
                </Button>
                <Button size="sm" variant="outline" onClick={() => { void startNewChat(); setShowHistory(false); }}>
                  <Plus className="w-4 h-4 mr-1" />
                  New
                </Button>
              </div>
            </div>
            <div className="cc-hist-list">
              {chatSessions.map((s) => (
                <button key={s.id} type="button" className={`cc-hist-item${currentSession === s.id ? " on" : ""}`} onClick={() => selectSession(s)}>
                  <MessageSquare aria-hidden />
                  <span className="min-w-0">
                    <b>{s.session_title || "Untitled chat"}</b>
                    <small>{format(new Date(s.updated_at), "MMM d, yyyy · h:mm a")}</small>
                  </span>
                </button>
              ))}
              {chatSessions.length === 0 && (
                <div className="text-center py-10 text-muted-foreground">
                  <MessageSquare className="w-7 h-7 mx-auto mb-2 opacity-50" />
                  <p className="text-sm">No conversations yet</p>
                </div>
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {isPanel && (
        <header className="cc-head">
          <div className="cc-brand">
            <span className="cc-mk" aria-hidden>
              <img src="/brand/compliance-compass-on-dark.svg" alt="" />
            </span>
            <div className="min-w-0">
              <b>{wsT.compliance_compass || "Compliance Compass"}</b>
              <small>
                <i aria-hidden />
                {pageContext ? <>Looking at <b>{pageContext}</b></> : "Cites every answer"}
              </small>
            </div>
          </div>
          <div className="sp" />
          <button type="button" className="cc-ib" onClick={() => setShowHistory(true)} aria-label="Chat history" title="Chat history">
            <PanelLeft />
          </button>
          <button type="button" className="cc-ib" onClick={() => void startNewChat()} disabled={isLoading} aria-label="New chat" title="New chat">
            <SquarePen />
          </button>
          <button
            type="button"
            className="cc-ib"
            onClick={() => navigate("/chat", { state: currentSession ? { sessionId: currentSession } : undefined })}
            aria-label="Open full screen"
            title="Open full screen"
          >
            <Maximize2 />
          </button>
          <button type="button" className="cc-ib" onClick={onClose} aria-label="Close Compass" title="Close (Esc)">
            <X />
          </button>
        </header>
      )}

      {!embedded && !isPanel && (
        <header className="cc-head">
          <button type="button" className="cc-ib" onClick={() => navigate("/dashboard")} aria-label="Back to dashboard" title="Dashboard">
            <Home />
          </button>
          <button type="button" className="cc-ib" onClick={() => setShowHistory(true)} aria-label="Chat history" title="Chat history">
            <PanelLeft />
          </button>
          <div className="cc-brand">
            <span className="cc-mk" aria-hidden>
              <img src="/brand/compliance-compass-on-dark.svg" alt="" />
            </span>
            <div className="min-w-0">
              <b>{wsT.compliance_compass || "Compliance Compass"}</b>
              <small>
                <i aria-hidden />
                Cites every answer
              </small>
            </div>
          </div>
          <div className="sp" />
          <button type="button" className="cc-pillbtn" onClick={() => void startNewChat()} disabled={isLoading} title="New chat">
            <SquarePen aria-hidden />
            <span>New chat</span>
          </button>
        </header>
      )}

      <div className="cc-scroll" ref={scrollAreaRef}>
        <div className="cc-col">
          {messages.length === 0 ? (
            <EmptyState
              firstName={firstName}
              companyName={companyName}
              industry={companyInfo?.industry}
              scopedName={scopedSupplier?.name}
              supplierHint={connectedSuppliers[0]?.name}
              onAsk={handleQuickAction}
              disabled={isLoading || !companyInfo}
              compact={embedded || isPanel}
              locked={Boolean(lockedSupplier)}
            />
          ) : (
            <div className="cc-thread" aria-live="polite">
              {messages.map((m) =>
                m.role === "user" ? (
                  <div key={m.id} className={`cc-msg u${freshIdsRef.current.has(m.id) ? " new" : ""}`}>
                    <p>
                      {m.metadata?.scope && <span className="scope">@{m.metadata.scope}</span>}
                      {m.content}
                    </p>
                  </div>
                ) : m.role === "assistant" ? (
                  renderAssistant(m)
                ) : null,
              )}
            </div>
          )}
        </div>
      </div>

      <div className="cc-foot">
        <div className="cc-col">
          <Composer
            ref={inputRef}
            value={inputMessage}
            onChange={handleInputChange}
            onSend={() => { stickRef.current = true; void sendMessage(); }}
            onStop={stopAnswer}
            loading={isLoading}
            placeholder={scopedSupplier ? `Ask about ${scopedSupplier.name}…` : "Ask about suppliers, documents or requirements. Type @ to focus."}
            leading={renderScopeChip()}
            overlay={renderMentionDropdown()}
            context={
              messages.length > 0 && !isPanel ? (
                <div className="cc-ctx">
                  <i aria-hidden />
                  Looking at <b>{scopedSupplier?.name ?? companyName ?? "your workspace"}</b>
                </div>
              ) : undefined
            }
            recording={isRecording}
            transcribing={isTranscribing}
            onMic={handleMicClick}
            footnote="Compass cites every answer. Your reviewer decides."
          />
        </div>
      </div>

      {/* Document Viewer */}
      <ChatDocumentViewer
        document={selectedDocument}
        isOpen={isDocumentViewerOpen}
        onClose={closeDocumentViewer}
      />

      {/* Share Dialog */}
      {messageToShare && (
        <ShareDialog
          open={shareDialogOpen}
          onOpenChange={setShareDialogOpen}
          message={messageToShare}
        />
      )}
    </div>
  );
};

export default ChatPage;
