import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import SourcingDesk from "../sourcing/SourcingDesk";
import { SAMPLE_RESULTS, SAMPLE_SAVED, SAMPLE_SPEND } from "../sourcing/sample-data";
import { DEFAULT_CAPS } from "@/lib/sourcing-policy";
import type { SourcingServices } from "../sourcing/services";

function services(over: Partial<SourcingServices> = {}): SourcingServices {
  return {
    search: vi.fn(async () => ({
      candidates: SAMPLE_RESULTS,
      sources: { exa: { count: 3, est_cost_usd: 0.02 } },
      enabled: { exa: true, parallel: false, harmonic: true, github: true, firecrawl: false },
      raw_count: SAMPLE_RESULTS.length,
      est_cost_usd: 0.02,
    })),
    enrich: vi.fn(async () => ({ results: [{ id: "chris", status: "success", email: "chris.adeyemi@gmail.com" }], found: 1, est_credits: 2 })),
    loadSaved: vi.fn(async () => SAMPLE_SAVED),
    loadSpend: vi.fn(async () => SAMPLE_SPEND),
    ...over,
  };
}

describe("SourcingDesk", () => {
  it("confirms a paid search, separates saved people, and looks up only the shortlist", async () => {
    const api = services();
    render(<SourcingDesk services={api} />);
    fireEvent.change(screen.getByLabelText("role"), { target: { value: "Staff payments engineer" } });
    fireEvent.change(screen.getByLabelText("must-haves"), { target: { value: "payments" } });
    fireEvent.click(screen.getByRole("button", { name: /continue to search/i }));
    expect(await screen.findByText("Mina Alvarez")).toBeInTheDocument();
    expect(api.search).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: /run search/i })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /run search/i }));
    await waitFor(() => expect(api.search).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Chris Adeyemi")).toBeInTheDocument();
    expect(screen.getByText("Pat Nguyen")).toBeInTheDocument();
    expect(screen.getByText("Already in your workspace")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("shortlist Chris Adeyemi"));
    fireEvent.click(screen.getByRole("button", { name: /continue to contact/i }));
    fireEvent.click(screen.getByRole("button", { name: /look up personal email/i }));
    await waitFor(() => expect(api.enrich).toHaveBeenCalledWith(["chris"]));
    expect(await screen.findByText(/chris.adeyemi@gmail.com/)).toBeInTheDocument();
    expect(screen.getByText(/Nothing here has been sent/)).toBeInTheDocument();
  });

  it("does not run a search that would pass the monthly cap", async () => {
    const api = services({
      loadSpend: vi.fn(async () => ({
        ...SAMPLE_SPEND,
        user: { searchUsd: DEFAULT_CAPS.userSearchUsd, emailCredits: 0, firecrawlCredits: 0 },
      })),
    });
    render(<SourcingDesk services={api} initialBrief={{ role: "Platform engineer", company: "Harbor", mustHaves: [], location: "", excludeStudents: false, excludeFounders: false, excludedEmployers: [] }} />);
    fireEvent.click(screen.getByRole("button", { name: /continue to search/i }));
    const button = await screen.findByRole("button", { name: /run search/i });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(api.search).not.toHaveBeenCalled();
  });
});
