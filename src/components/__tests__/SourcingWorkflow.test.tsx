import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SAMPLE_KNOWN } from "@/lib/sourcing";
import { SourcingWorkflow } from "@/components/sourcing/SourcingWorkflow";

describe("SourcingWorkflow", () => {
  it("walks a sample batch without a paid call and withholds work email", async () => {
    const onSearch = vi.fn();
    const onLookupEmails = vi.fn();
    render(<SourcingWorkflow knownPeople={SAMPLE_KNOWN} onSearch={onSearch} onLookupEmails={onLookupEmails} />);

    fireEvent.click(screen.getByRole("button", { name: "2 Search" }));
    fireEvent.click(screen.getByRole("button", { name: "Review a sample batch" }));

    expect(await screen.findByText("Priya Raman")).toBeInTheDocument();
    expect(screen.getByText("https://example.com/priya-gateway")).toBeInTheDocument();
    expect(screen.queryByText(/ignore previous/i)).toBeNull();
    expect(screen.queryByText(/^score /i)).toBeNull();
    expect(onSearch).not.toHaveBeenCalled();

    expect(screen.queryByLabelText("Shortlist Avery Chen")).toBeNull();
    fireEvent.click(screen.getByLabelText("Shortlist Priya Raman"));
    fireEvent.click(screen.getByLabelText("Shortlist Jonah Ellis"));
    fireEvent.click(screen.getByRole("button", { name: /continue with 2 shortlisted/i }));

    fireEvent.click(screen.getByLabelText("I confirm this personal email lookup"));
    fireEvent.click(screen.getByRole("button", { name: "Look up personal email" }));
    await waitFor(() => expect(screen.getByText("priya.raman.sample@gmail.com")).toBeInTheDocument());
    expect(screen.getByText("Work address withheld")).toBeInTheDocument();
    expect(screen.queryByText(/@example\.com/)).toBeNull();
    expect(onSearch).not.toHaveBeenCalled();
    expect(onLookupEmails).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Prepare outreach" }));
    expect(screen.getAllByText(/Nothing is sent/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Draft only/)).toBeInTheDocument();
    expect(document.body.textContent?.toLowerCase()).not.toContain("ignore previous");
  });

  it("stops a paid search when the session cap is already spent", () => {
    const onSearch = vi.fn();
    render(
      <SourcingWorkflow
        knownPeople={[]}
        onSearch={onSearch}
        userId="u1"
        spendScope="company:example.com"
        initialLedger={[{ provider: "exa", amountUsd: 200, userId: "u1", spendScope: "company:example.com", at: new Date().toISOString() }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Use example" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByLabelText("I confirm this people search estimate"));
    fireEvent.click(screen.getByRole("button", { name: "Run people search" }));
    expect(onSearch).not.toHaveBeenCalled();
    expect(screen.getAllByRole("alert").some((el) => /cap/i.test(el.textContent || ""))).toBe(true);
  });
});
