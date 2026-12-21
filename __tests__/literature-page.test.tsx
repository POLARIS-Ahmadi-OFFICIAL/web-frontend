import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LiteraturePageClient } from "@/components/pages/LiteraturePageClient";
import * as api from "@/lib/api-client";

vi.mock("@/lib/use-access-token", () => ({ useAccessToken: () => "token" }));

vi.mock("@/lib/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api-client")>();
  return {
    ...actual,
    fetchLiteratureHealth: vi.fn(),
    fetchLiteratureJobs: vi.fn(),
    fetchLiteratureJobDetail: vi.fn(),
    searchLiterature: vi.fn(),
    startLiteratureExtraction: vi.fn(),
    startLiteratureEvidenceJob: vi.fn(),
    fetchLiteratureEvidenceJob: vi.fn(),
    cancelLiteratureJob: vi.fn(),
  };
});

const mocked = vi.mocked(api);

const detail = (overrides: Partial<api.LiteratureJobDetail> = {}): api.LiteratureJobDetail => ({
  job_id: "job_1",
  stage: "extract_batch",
  status: "running",
  created_at: 1,
  log_tail: "extracting paper 1",
  return_code: null,
  owner: "me",
  can_cancel: true,
  ...overrides,
});

beforeEach(() => {
  mocked.fetchLiteratureHealth.mockResolvedValue({ ok: true, active_jobs: [], path_checks: {} });
  mocked.fetchLiteratureJobs.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const openTab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));

describe("LiteraturePageClient", () => {
  it("searches and flags related-context papers", async () => {
    mocked.searchLiterature.mockResolvedValue([
      { paper_slug: "a", title: "Direct paper", doi: "10.1/a", score: 9.5, summary_excerpt: "direct", strong_relevance_passed: true },
      { paper_slug: "b", title: "Background paper", doi: null, score: 2.1, summary_excerpt: "bg", strong_relevance_passed: false },
    ]);
    render(<LiteraturePageClient />);
    fireEvent.change(screen.getByPlaceholderText("Search mined literature…"), { target: { value: "MAPbI3 humidity" } });
    fireEvent.click(screen.getByRole("button", { name: /Search/ }));

    expect(await screen.findByText("Direct paper")).toBeTruthy();
    expect(screen.getAllByText("Related context only")).toHaveLength(1);
    expect(mocked.searchLiterature).toHaveBeenCalledWith("token", "MAPbI3 humidity");
  });

  it("launches with a clamped batch, shows the log and cancels an owned job", async () => {
    mocked.startLiteratureExtraction.mockResolvedValue({ job_id: "job_1", status: "running" });
    mocked.fetchLiteratureJobDetail.mockResolvedValue(detail());
    mocked.cancelLiteratureJob.mockResolvedValue({ job_id: "job_1", status: "cancelled" });

    render(<LiteraturePageClient />);
    fireEvent.change(screen.getByLabelText("Batch size"), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: /Launch Extraction/ }));

    await waitFor(() =>
      expect(mocked.startLiteratureExtraction).toHaveBeenCalledWith(
        "token", "perovskite solar cell stability T80 retention", 1000, "pce_stability_modeling",
      ),
    );
    openTab("History");
    expect(await screen.findByText("extracting paper 1")).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "Cancel job" }));
    await waitFor(() => expect(mocked.cancelLiteratureJob).toHaveBeenCalledWith("token", "job_1"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel job" })).toBeNull());
  });

  it("labels system jobs and offers no cancel", async () => {
    mocked.fetchLiteratureJobs.mockResolvedValue([
      { job_id: "sys_1", stage: "extract_batch", status: "running", created_at: 1 },
    ]);
    mocked.fetchLiteratureJobDetail.mockResolvedValue(detail({ job_id: "sys_1", owner: "system", can_cancel: false }));

    render(<LiteraturePageClient />);
    fireEvent.click(await screen.findByText("sys_1"));
    openTab("History");

    expect(await screen.findByText("Shared system job")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel job" })).toBeNull();
  });

  it("shows the job cap error as readable text", async () => {
    mocked.startLiteratureExtraction.mockRejectedValue(
      new Error(JSON.stringify({ detail: "You already have 3 active literature jobs (limit 3)." })),
    );
    render(<LiteraturePageClient />);
    fireEvent.click(screen.getByRole("button", { name: /Launch Extraction/ }));
    expect(await screen.findByText("You already have 3 active literature jobs (limit 3).")).toBeTruthy();
  });

  it("builds evidence as a background job and shows the packet", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocked.startLiteratureEvidenceJob.mockResolvedValue({ job_id: "ev_1", status: "running" });
    mocked.fetchLiteratureEvidenceJob
      .mockResolvedValueOnce({ job_id: "ev_1", status: "running", created_at: 1, packet: null })
      .mockResolvedValueOnce({
        job_id: "ev_1",
        status: "completed",
        created_at: 1,
        packet: {
          query: "humidity",
          formatted_context: "[E1] Encapsulation raised T80",
          claims: [{
            claim_id: "E1", claim: "Encapsulation raised T80", evidence_type: "direct_reported_evidence",
            query_relevance: "direct", source_id: "10.1/x",
          }],
        },
      });

    render(<LiteraturePageClient />);
    fireEvent.click(screen.getByRole("button", { name: "Build Packet" }));
    expect(await screen.findByRole("button", { name: /Building/ })).toBeTruthy();

    await waitFor(() => expect(mocked.fetchLiteratureEvidenceJob).toHaveBeenCalledTimes(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    // Button re-enables on the Context tab once the job finishes...
    expect(await screen.findByRole("button", { name: "Build Packet" })).toBeTruthy();
    // ...and the packet is shown on the History tab.
    openTab("History");
    expect(await screen.findByText("[E1] Encapsulation raised T80")).toBeTruthy();
    expect(screen.getByText(/1 citable claim/)).toBeTruthy();
  });
});
