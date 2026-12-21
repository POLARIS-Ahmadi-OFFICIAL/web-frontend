"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { AgentShell, Alert, Button, TextArea } from "@/components/ui";
import {
  cancelLiteratureJob,
  type LiteratureJobSummary,
  type LiteratureJobDetail,
  type LiteratureHealth,
  type LiteratureExtractionProfile,
  type LiteratureEvidencePacket,
  type PaperHit,
  LITERATURE_ACTIVE_STATUSES as ACTIVE_STATUSES,
  fetchLiteratureEvidenceJob,
  fetchLiteratureHealth,
  literatureErrorMessage,
  startLiteratureEvidenceJob,
  fetchLiteratureJobDetail,
  fetchLiteratureJobs,
  searchLiterature,
  startLiteratureExtraction,
} from "@/lib/api-client";
import { useAccessToken } from "@/lib/use-access-token";

// ── Status badge ─────────────────────────────────────────────────────────────

const STATUS_BADGE: Record<string, { bg: string; text: string; label: string }> = {
  running:   { bg: "bg-[var(--st-info-bg)]",    text: "text-[var(--st-info-text)]",    label: "Running" },
  completed: { bg: "bg-[var(--st-success-bg)]", text: "text-[var(--st-success-text)]", label: "Done" },
  failed:    { bg: "bg-[var(--st-error-bg)]",   text: "text-[var(--st-error-text)]",   label: "Failed" },
  cancelled: { bg: "bg-[var(--st-surface-raised)]", text: "text-[var(--st-muted)]",   label: "Cancelled" },
  queued:    { bg: "bg-[var(--st-warning-bg)]", text: "text-[var(--st-warning-text)]", label: "Queued" },
};

function JobStatusBadge({ status }: { status: string }) {
  const s = STATUS_BADGE[status] ?? STATUS_BADGE.queued;
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.bg} ${s.text}`}>
      {s.label}
    </span>
  );
}

const MAX_BATCH = 1000;

function clampBatch(value: number) {
  if (!Number.isFinite(value)) return 1;
  return Math.min(MAX_BATCH, Math.max(1, Math.round(value)));
}

// ── Main component ────────────────────────────────────────────────────────────

export function LiteraturePageClient() {
  const token = useAccessToken();

  // Search state
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<PaperHit[]>([]);
  const [selectedPaper, setSelectedPaper] = useState<PaperHit | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Health + jobs state
  const [health, setHealth] = useState<LiteratureHealth | null>(null);
  const [jobs, setJobs] = useState<LiteratureJobSummary[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [logTail, setLogTail] = useState("");
  const [jobStatus, setJobStatus] = useState<string>("");
  const [jobDetail, setJobDetail] = useState<LiteratureJobDetail | null>(null);
  const [cancelling, setCancelling] = useState(false);

  // Launch state
  const [launchQuery, setLaunchQuery] = useState(
    "perovskite solar cell stability T80 retention"
  );
  const [maxPapers, setMaxPapers] = useState(100);
  const [extractionProfile, setExtractionProfile] =
    useState<LiteratureExtractionProfile>("pce_stability_modeling");
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  // Evidence packet state
  const [evidenceQuery, setEvidenceQuery] = useState(
    "perovskite humidity stability T80"
  );
  const [evidencePacket, setEvidencePacket] = useState<LiteratureEvidencePacket | null>(null);
  const [loadingEvidence, setLoadingEvidence] = useState(false);
  const [evidenceJobId, setEvidenceJobId] = useState<string | null>(null);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);

  // Polling ref
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refreshOverview = useCallback(() => {
    fetchLiteratureHealth(token)
      .then(setHealth)
      .catch(() => setHealth({ ok: false, active_jobs: [], path_checks: {} }));
    fetchLiteratureJobs(token).then(setJobs).catch(() => setJobs([]));
  }, [token]);

  // Load health + jobs on mount
  useEffect(() => {
    refreshOverview();
  }, [refreshOverview]);

  // Poll selected job log while it is queued/running. Skips ticks while the tab is
  // hidden and stops on a terminal status or an error.
  useEffect(() => {
    if (pollRef.current) clearInterval(pollRef.current);
    if (!selectedJobId) return;
    let stopped = false;

    const stop = () => {
      stopped = true;
      if (pollRef.current) clearInterval(pollRef.current);
    };

    const poll = async () => {
      if (stopped || (typeof document !== "undefined" && document.hidden)) return;
      try {
        const detail: LiteratureJobDetail = await fetchLiteratureJobDetail(token, selectedJobId);
        if (stopped) return;
        setLogTail(detail.log_tail);
        setJobStatus(detail.status);
        setJobDetail(detail);
        if (!ACTIVE_STATUSES.has(detail.status)) {
          stop();
          refreshOverview();
        }
      } catch {
        stop();
      }
    };

    void poll();
    pollRef.current = setInterval(poll, 3000);
    return stop;
  }, [selectedJobId, token, refreshOverview]);

  const handleCancel = useCallback(async () => {
    if (!selectedJobId) return;
    setCancelling(true);
    try {
      const result = await cancelLiteratureJob(token, selectedJobId);
      setJobStatus(result.status);
      setJobDetail((d) => (d ? { ...d, status: result.status, can_cancel: false } : d));
      refreshOverview();
    } catch (e) {
      setLaunchError(literatureErrorMessage(e, "Cancel failed"));
    } finally {
      setCancelling(false);
    }
  }, [refreshOverview, selectedJobId, token]);

  const handleSearch = useCallback(async () => {
    if (!query.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      const results = await searchLiterature(token, query.trim());
      setSearchResults(results);
    } catch (e) {
      setSearchError(literatureErrorMessage(e, "Search failed"));
    } finally {
      setSearching(false);
    }
  }, [query, token]);

  const handleLaunch = useCallback(async () => {
    if (!launchQuery.trim()) return;
    setLaunching(true);
    setLaunchError(null);
    try {
      const result = await startLiteratureExtraction(
        token,
        launchQuery.trim(),
        clampBatch(maxPapers),
        extractionProfile,
      );
      setLogTail("");
      setJobStatus(result.status);
      setSelectedJobId(result.job_id);
      refreshOverview();
    } catch (e) {
      setLaunchError(literatureErrorMessage(e, "Launch failed"));
    } finally {
      setLaunching(false);
    }
  }, [extractionProfile, launchQuery, maxPapers, refreshOverview, token]);

  const handleEvidencePacket = useCallback(async () => {
    if (!evidenceQuery.trim()) return;
    setLoadingEvidence(true);
    setEvidenceError(null);
    try {
      const job = await startLiteratureEvidenceJob(token, evidenceQuery.trim(), 5);
      setEvidenceJobId(job.job_id);
    } catch (e) {
      setEvidenceError(literatureErrorMessage(e, "Evidence packet failed"));
      setLoadingEvidence(false);
    }
  }, [evidenceQuery, token]);

  // Poll the background evidence job until it finishes.
  useEffect(() => {
    if (!evidenceJobId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const job = await fetchLiteratureEvidenceJob(token, evidenceJobId);
        if (stopped) return;
        if (ACTIVE_STATUSES.has(job.status)) {
          timer = setTimeout(poll, 2000);
          return;
        }
        if (job.packet) {
          setEvidencePacket(job.packet);
          setSelectedJobId(null); // show the packet in the History tab
        } else {
          setEvidenceError(`Evidence job ${job.status}.`);
        }
        setEvidenceJobId(null);
        setLoadingEvidence(false);
        refreshOverview();
      } catch (e) {
        if (stopped) return;
        setEvidenceError(literatureErrorMessage(e, "Evidence packet failed"));
        setEvidenceJobId(null);
        setLoadingEvidence(false);
      }
    };
    void poll();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [evidenceJobId, token, refreshOverview]);

  // ── Slots ──────────────────────────────────────────────────────────────────

  const chatContentSlot = (
    <div className="flex flex-col gap-3">
      {searchResults.length === 0 && !searching && (
        <p className="text-sm text-[var(--st-muted)]">
          Search the mined literature corpus using the input below.
        </p>
      )}
      {searchResults.map((paper) => (
        <button
          key={paper.paper_slug}
          type="button"
          onClick={() => setSelectedPaper(paper)}
          className="w-full rounded-[var(--st-radius)] border border-[var(--st-border)]
                     bg-[var(--st-surface)] p-3 text-left transition-colors
                     hover:border-[var(--st-primary)]"
        >
          <p className="text-sm font-medium text-[var(--st-text)]">{paper.title}</p>
          {paper.strong_relevance_passed === false && (
            <span className="mt-1 inline-block rounded-full bg-[var(--st-warning-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--st-warning-text)]">
              Related context only
            </span>
          )}
          {paper.doi && (
            <p className="mt-0.5 text-xs text-[var(--st-muted)]">DOI: {paper.doi}</p>
          )}
          <p className="mt-1 line-clamp-2 text-xs text-[var(--st-text-secondary)]">
            {paper.summary_excerpt}
          </p>
        </button>
      ))}
      {searchError && <Alert variant="error">{searchError}</Alert>}
    </div>
  );

  const chatInputSlot = (
    <div className="flex gap-2">
      <TextArea
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void handleSearch();
          }
        }}
        placeholder="Search mined literature…"
        rows={1}
        className="flex-1"
      />
      <Button
        variant="primary"
        onClick={() => void handleSearch()}
        disabled={searching || !query.trim()}
      >
        {searching ? (
          "Searching…"
        ) : (
          <>
            <i className="bi bi-search mr-1" aria-hidden="true" />
            Search
          </>
        )}
      </Button>
    </div>
  );

  const documentSlot = selectedPaper ? (
    <div className="flex flex-col gap-3">
      <h3 className="font-semibold text-[var(--st-text)]">{selectedPaper.title}</h3>
      {selectedPaper.doi && (
        <p className="text-xs text-[var(--st-muted)]">DOI: {selectedPaper.doi}</p>
      )}
      <p className="whitespace-pre-wrap text-sm text-[var(--st-text-secondary)]">
        {selectedPaper.summary_excerpt}
      </p>
      <p className="text-xs text-[var(--st-muted)]">
        slug: {selectedPaper.paper_slug} &middot; relevance score: {selectedPaper.score}
      </p>
    </div>
  ) : (
    <p className="text-sm text-[var(--st-muted)]">
      Select a search result to see full details here.
    </p>
  );

  const contextSlot = (
    <div className="flex flex-col gap-4">
      {/* Health badge */}
      {health && (
        <div className="flex items-center gap-2">
          <span
            className={`h-2 w-2 rounded-full ${
              health.ok ? "bg-[var(--st-success-border)]" : "bg-[var(--st-warning-border)]"
            }`}
          />
          <span className="text-xs text-[var(--st-text-secondary)]">
            {health.ok ? "Connected" : (health.errors?.[0] ?? "Configuration needs attention")}
            {" · "}
            {health.active_jobs.length} active job
            {health.active_jobs.length !== 1 ? "s" : ""}
          </span>
        </div>
      )}

      {/* Launch form */}
      <div className="flex flex-col gap-2 rounded-[var(--st-radius)] border border-[var(--st-border)] bg-[var(--st-surface)] p-3">
        <p className="text-xs font-medium text-[var(--st-text)]">Launch Extraction</p>
        <TextArea
          value={launchQuery}
          onChange={(e) => setLaunchQuery(e.target.value)}
          placeholder="Expansion query…"
          rows={2}
        />
        <div className="flex items-center gap-2">
          <label className="shrink-0 text-xs text-[var(--st-muted)]">Batch size</label>
          <input
            type="number"
            min={1}
            max={MAX_BATCH}
            step={10}
            value={maxPapers}
            onChange={(e) => setMaxPapers(Number(e.target.value))}
            onBlur={() => setMaxPapers((v) => clampBatch(v))}
            aria-label="Batch size"
            className="w-20 rounded-[var(--st-radius-sm)] border border-[var(--st-border)]
                       bg-[var(--st-bg)] px-2 py-1 text-sm text-[var(--st-text)]"
          />
        </div>
        <label className="flex flex-col gap-1 text-xs text-[var(--st-muted)]">
          Extraction profile
          <select
            value={extractionProfile}
            onChange={(e) => setExtractionProfile(e.target.value as LiteratureExtractionProfile)}
            className="rounded-[var(--st-radius-sm)] border border-[var(--st-border)]
                       bg-[var(--st-bg)] px-2 py-1 text-sm text-[var(--st-text)]"
          >
            <option value="hypothesis_support">Hypothesis support</option>
            <option value="general_literature">General literature</option>
            <option value="pce_stability_modeling">PCE/stability modeling</option>
          </select>
        </label>
        {launchError && <Alert variant="error">{launchError}</Alert>}
        <Button
          variant="primary"
          onClick={() => void handleLaunch()}
          disabled={launching || !launchQuery.trim()}
          className="self-end"
        >
          {launching ? (
            "Starting…"
          ) : (
            <>
              <i className="bi bi-play-fill mr-1" aria-hidden="true" />
              Launch Extraction
            </>
          )}
        </Button>
      </div>

      {/* Evidence packet form */}
      <div className="flex flex-col gap-2 rounded-[var(--st-radius)] border border-[var(--st-border)] bg-[var(--st-surface)] p-3">
        <p className="text-xs font-medium text-[var(--st-text)]">Hypothesis Evidence Packet</p>
        <TextArea
          value={evidenceQuery}
          onChange={(e) => setEvidenceQuery(e.target.value)}
          placeholder="Evidence query..."
          rows={2}
        />
        {evidenceError && <Alert variant="error">{evidenceError}</Alert>}
        <Button
          variant="secondary"
          onClick={() => void handleEvidencePacket()}
          disabled={loadingEvidence || !evidenceQuery.trim()}
          className="self-end"
        >
          {loadingEvidence ? "Building… (can take a few minutes)" : "Build Packet"}
        </Button>
      </div>

      {/* Jobs list */}
      <div className="flex flex-col gap-1">
        <p className="text-xs font-medium text-[var(--st-text)]">Recent Jobs</p>
        {jobs.length === 0 && (
          <p className="text-xs text-[var(--st-muted)]">No jobs yet.</p>
        )}
        {jobs.map((job) => (
          <button
            key={job.job_id}
            type="button"
            aria-pressed={selectedJobId === job.job_id}
            onClick={() => {
              setLogTail("");
              setJobStatus(job.status);
              setSelectedJobId(job.job_id);
            }}
            className="flex items-center justify-between rounded-[var(--st-radius-sm)]
                       border border-[var(--st-border)] bg-[var(--st-surface)] px-3 py-2
                       text-left transition-colors hover:border-[var(--st-primary)]"
          >
            <div>
              <p className="font-mono text-xs text-[var(--st-text)]">
                {job.job_id.slice(0, 32)}
              </p>
              <p className="text-xs text-[var(--st-muted)]">{job.stage}</p>
            </div>
            <JobStatusBadge status={job.status} />
          </button>
        ))}
      </div>
    </div>
  );

  const historySlot = selectedJobId ? (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="break-all font-mono text-xs text-[var(--st-muted)]">{selectedJobId}</p>
        <div className="flex gap-2">
          {jobDetail?.job_id === selectedJobId && jobDetail.owner === "system" && (
            <span className="self-center text-xs text-[var(--st-muted)]">Shared system job</span>
          )}
          {jobDetail?.job_id === selectedJobId && jobDetail.can_cancel && ACTIVE_STATUSES.has(jobStatus) && (
            <Button
              variant="secondary"
              onClick={() => void handleCancel()}
              disabled={cancelling}
            >
              {cancelling ? "Cancelling…" : "Cancel job"}
            </Button>
          )}
          {evidencePacket && (
            <Button variant="secondary" onClick={() => setSelectedJobId(null)}>
              Show evidence packet
            </Button>
          )}
        </div>
      </div>
      <pre aria-live="polite"
        className="max-h-[400px] overflow-auto whitespace-pre-wrap rounded-[var(--st-radius-sm)]
                   bg-[var(--st-surface)] p-3 font-mono text-xs text-[var(--st-text-secondary)]"
      >
        {logTail || "No log output yet."}
      </pre>
      {ACTIVE_STATUSES.has(jobStatus) && (
        <p className="text-xs text-[var(--st-muted)]">Refreshing every 3 s…</p>
      )}
    </div>
  ) : (
    <div className="flex flex-col gap-3">
      {evidencePacket ? (
        <>
          <p className="text-xs text-[var(--st-muted)]">
            Evidence packet for: {evidencePacket.query}
            {" · "}
            {evidencePacket.claims?.length ?? 0} citable claim
            {(evidencePacket.claims?.length ?? 0) === 1 ? "" : "s"}
          </p>
          <pre
            className="max-h-[460px] overflow-auto whitespace-pre-wrap rounded-[var(--st-radius-sm)]
                       bg-[var(--st-surface)] p-3 font-mono text-xs text-[var(--st-text-secondary)]"
          >
            {evidencePacket.formatted_context}
          </pre>
        </>
      ) : (
        <p className="text-sm text-[var(--st-muted)]">
          Select a job from the Context tab to view its log, or build an evidence packet.
        </p>
      )}
    </div>
  );

  return (
    <AgentShell
      title="Literature Agent"
      iconClass="bi-journals"
      status={health ? (health.ok ? "ready" : "error") : undefined}
      statusLabel={health ? (health.ok ? "Connected" : "Needs attention") : "Checking…"}
      chatContent={chatContentSlot}
      chatInput={chatInputSlot}
      documentContent={documentSlot}
      contextContent={contextSlot}
      historyContent={historySlot}
      defaultTab="Context"
    />
  );
}
