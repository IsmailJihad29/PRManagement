/**
 * Text report tests — pure builder, no database.
 *
 * Fixtures use shapes matching the real report DTOs (template, period
 * label + Dhaka boundaries, KPIs, cohort conversion) and name lists in
 * the shape the drill-down endpoints return. The empty-day and monthly
 * fixtures use the real live data (Dec 2026) — real company / role /
 * person names and numbers, including the live "Fullstack Software
 * Engeener" role spelling. Live has 0 meaningful conversations, 0
 * referrals and 0 hires, so the conversation / referral-grouping /
 * hire fixtures are synthetic values in those same real DTO shapes
 * (real company, role and candidate names from the user's data).
 */
import { describe, it, expect } from "vitest";
import {
  buildTextReport,
  conversationsFromRecords,
  emptyTextReportDetails,
  flipCompanyRole,
  followUpsFromRecords,
  formatDhakaDateTime,
  hiresFromRecords,
  partnersFromBookedRecords,
  roleCompanyLabel,
  waitingForReplyFromRecords,
  type TextReportDetails,
  type TextReportSource,
} from "@/lib/reports/textReport";

const MONTH_FROM = "2026-11-30T18:00:00.000Z"; // 1 Dec 00:00 Dhaka
const MONTH_TO = "2026-12-31T17:59:59.999Z"; // 31 Dec 23:59:59.999 Dhaka

/** Empty day: today (9 Dec 2026) with no activity at all. */
const EMPTY_DAY: TextReportSource = {
  template: "daily",
  period: {
    key: "today",
    label: "Today, 9 Dec 2026",
    from: "2026-12-08T18:00:00.000Z",
    to: "2026-12-09T17:59:59.999Z",
  },
  kpis: {
    outreachAttempts: 0,
    meaningfulConversations: 0,
    uniquePeopleContacted: 0,
    uniqueCompaniesContacted: 0,
    requisitionsCollected: 0,
    stageMovements: {},
    stageMovementsTotal: 0,
    referralsSent: 0,
    shortlisted: 0,
    hires: 0,
    followUpsDue: 0,
    followUpsOverdue: 0,
    waitingForReply: 0,
  },
  cohortConversion: {
    cohortSize: 0,
    booked: null,
    bookedPct: null,
  },
};

describe("buildTextReport", () => {
  it("(1) empty day reads correctly, never blank", () => {
    expect(buildTextReport(EMPTY_DAY, emptyTextReportDetails())).toBe(
      [
        "Daily Report — Today, 9 Dec 2026",
        "",
        "No activity recorded on 9 Dec 2026.",
        "",
        "Companies contacted: 0",
        "No companies contacted today.",
        "",
        "People contacted: 0",
        "No conversations today.",
        "",
        "Conversations: 0",
        "No conversations recorded.",
        "",
        "Requisitions collected: 0",
        "No requisitions collected today.",
        "",
        "Stage movements:",
        "No stage movements today.",
        "",
        "New partners: 0",
        "No new partners today.",
        "",
        "Shortlisted: 0",
        "No resumes shortlisted today.",
        "",
        "Referrals sent: 0",
        "No referrals sent today.",
        "",
        "Companies referred to: 0",
        "No companies referred to today.",
        "",
        "Referrals by company:",
        "No referrals sent today.",
        "",
        "Hires: 0",
        "No hires today.",
        "",
        "Follow-ups due: 0",
        "No follow-ups due today.",
        "",
        "Follow-ups overdue: 0",
        "No overdue follow-ups.",
        "",
        "Waiting for reply: 0",
        "No one waiting for a reply.",
        "",
        "No requisitions collected in this period.",
      ].join("\n"),
    );
  });

  it("wording follows the PERIOD, not the template: daily template + this-month period says 'this month', never 'today'", () => {
    const text = buildTextReport(
      {
        ...EMPTY_DAY,
        period: { key: "this-month", label: "This month, December 2026", from: MONTH_FROM, to: MONTH_TO },
        cohortConversion: { cohortSize: 0, booked: null, bookedPct: null },
      },
      emptyTextReportDetails(),
    );
    expect(text.split("\n")[0]).toBe("Daily Report — This month, December 2026");
    expect(text).toContain("No companies contacted this month.");
    expect(text).toContain("No requisitions collected this month.");
    expect(text).toContain("No hires this month.");
    expect(text).toContain("No stage movements this month.");
    expect(text).not.toContain("today");
  });

  it("(2) a day with mixed data, exact lines", () => {
    const report: TextReportSource = {
      template: "daily",
      period: {
        key: "today",
        label: "Today, 8 Dec 2026",
        from: "2026-12-07T18:00:00.000Z",
        to: "2026-12-08T17:59:59.999Z",
      },
      kpis: {
        outreachAttempts: 2,
        meaningfulConversations: 1,
        uniquePeopleContacted: 2,
        uniqueCompaniesContacted: 2,
        requisitionsCollected: 1,
        stageMovements: { Contacting: 1, Booked: 1 },
        stageMovementsTotal: 2,
        referralsSent: 3,
        shortlisted: 1,
        hires: 1,
        followUpsDue: 1,
        followUpsOverdue: 0,
        waitingForReply: 1,
      },
      cohortConversion: { cohortSize: 1, booked: 1, bookedPct: 100 },
    };
    const details: TextReportDetails = {
      companiesContacted: ["ReachSavvy Solutions Limited", "US-Bangla Airlines"],
      peopleContacted: ["Nishat Sultana Marha", "Rakibul Islam"],
      conversations: [
        {
          person: "Nishat Sultana Marha — ReachSavvy Solutions Limited",
          channel: "Phone Call",
          when: "2026-12-08T04:30:00.000Z",
          outcome: "Interested",
          notes: "Discussed the Junior Executive role; asked to send CVs.",
        },
      ],
      requisitionsCollected: ["Fullstack Software Engeener — Smart Technologies (BD) Ltd"],
      stageMovements: [
        { stage: "Booked", items: ["Fullstack Software Engeener — Smart Technologies (BD) Ltd"] },
        { stage: "Contacting", items: ["Junior Frontend Developer — Mugnee Multiple Limited"] },
      ],
      newPartners: [
        { company: "Smart Technologies (BD) Ltd", roles: ["Fullstack Software Engeener"] },
      ],
      shortlisted: ["Fullstack Software Engeener — Smart Technologies (BD) Ltd"],
      referrals: [
        { candidateName: "Sakibul Amin", company: "Smart Technologies (BD) Ltd", role: "Fullstack Software Engeener" },
        { candidateName: "Hasnath Ahmed Tamim", company: "Smart Technologies (BD) Ltd", role: "Fullstack Software Engeener" },
        { candidateName: "Sakibul Amin", company: "ReachSavvy Solutions Limited", role: "Junior Executive, Software Development" },
      ],
      hires: [
        { candidateName: "Sakibul Amin", company: "Smart Technologies (BD) Ltd", hireDate: "2026-12-08T00:00:00.000Z" },
      ],
      followUpsDue: [
        { title: "Follow up with Rakibul Islam", label: "US-Bangla Airlines · Software Team" },
      ],
      followUpsOverdue: [],
      waitingForReply: ["Rakibul Islam — US-Bangla Airlines"],
    };
    expect(buildTextReport(report, details)).toBe(
      [
        "Daily Report — Today, 8 Dec 2026",
        "",
        "Companies contacted: 2",
        "- ReachSavvy Solutions Limited",
        "- US-Bangla Airlines",
        "",
        "People contacted: 2",
        "- Nishat Sultana Marha",
        "- Rakibul Islam",
        "",
        "Conversations: 1",
        "- Nishat Sultana Marha — ReachSavvy Solutions Limited · Phone Call · 8 Dec 2026, 10:30 · Interested — Discussed the Junior Executive role; asked to send CVs.",
        "",
        "Requisitions collected: 1",
        "- Fullstack Software Engeener — Smart Technologies (BD) Ltd",
        "",
        "Stage movements:",
        "Contacting 1: Junior Frontend Developer — Mugnee Multiple Limited",
        "Booked 1: Fullstack Software Engeener — Smart Technologies (BD) Ltd",
        "",
        "New partners: 1",
        "- Smart Technologies (BD) Ltd — Fullstack Software Engeener",
        "",
        "Shortlisted: 1",
        "- Fullstack Software Engeener — Smart Technologies (BD) Ltd",
        "",
        "Referrals sent: 3",
        "- Fullstack Software Engeener — Smart Technologies (BD) Ltd",
        "- Fullstack Software Engeener — Smart Technologies (BD) Ltd",
        "- Junior Executive, Software Development — ReachSavvy Solutions Limited",
        "",
        "Companies referred to: 2",
        "- ReachSavvy Solutions Limited",
        "- Smart Technologies (BD) Ltd",
        "",
        "Referrals by company:",
        "- Smart Technologies (BD) Ltd — 2 students",
        "- ReachSavvy Solutions Limited — 1 student",
        "",
        "Hires: 1",
        "- Sakibul Amin — Smart Technologies (BD) Ltd (hired 8 Dec 2026)",
        "",
        "Follow-ups due: 1",
        "- Follow up with Rakibul Islam — US-Bangla Airlines · Software Team",
        "",
        "Follow-ups overdue: 0",
        "No overdue follow-ups.",
        "",
        "Waiting for reply: 1",
        "- Rakibul Islam — US-Bangla Airlines",
        "",
        "Out of 1 collected, 1 booked (100%).",
      ].join("\n"),
    );
  });

  it("(3) a filtered report reflects the filter — only the filtered company appears", () => {
    // Same month, filtered to Smart Technologies (BD) Ltd only.
    const report: TextReportSource = {
      template: "company",
      period: { key: "this-month", label: "This month, December 2026", from: MONTH_FROM, to: MONTH_TO },
      kpis: {
        outreachAttempts: 0,
        meaningfulConversations: 0,
        uniquePeopleContacted: 0,
        uniqueCompaniesContacted: 0,
        requisitionsCollected: 1,
        stageMovements: { Booked: 1 },
        stageMovementsTotal: 1,
        referralsSent: 0,
        shortlisted: 0,
        hires: 0,
        followUpsDue: 0,
        followUpsOverdue: 0,
        waitingForReply: 0,
      },
      cohortConversion: { cohortSize: 1, booked: 1, bookedPct: 100 },
    };
    const details: TextReportDetails = {
      companiesContacted: [],
      peopleContacted: [],
      conversations: [],
      requisitionsCollected: ["Fullstack Software Engeener — Smart Technologies (BD) Ltd"],
      stageMovements: [
        { stage: "Booked", items: ["Fullstack Software Engeener — Smart Technologies (BD) Ltd"] },
      ],
      newPartners: [
        { company: "Smart Technologies (BD) Ltd", roles: ["Fullstack Software Engeener"] },
      ],
      shortlisted: [],
      referrals: [],
      hires: [],
      followUpsDue: [],
      followUpsOverdue: [],
      waitingForReply: [],
    };
    const text = buildTextReport(report, details);
    expect(text).toBe(
      [
        "Company Relationship Report — This month, December 2026",
        "",
        "Companies contacted: 0",
        "No companies contacted this month.",
        "",
        "People contacted: 0",
        "No conversations this month.",
        "",
        "Conversations: 0",
        "No conversations recorded.",
        "",
        "Requisitions collected: 1",
        "- Fullstack Software Engeener — Smart Technologies (BD) Ltd",
        "",
        "Stage movements:",
        "Booked 1: Fullstack Software Engeener — Smart Technologies (BD) Ltd",
        "",
        "New partners: 1",
        "- Smart Technologies (BD) Ltd — Fullstack Software Engeener",
        "",
        "Shortlisted: 0",
        "No resumes shortlisted this month.",
        "",
        "Referrals sent: 0",
        "No referrals sent this month.",
        "",
        "Companies referred to: 0",
        "No companies referred to this month.",
        "",
        "Referrals by company:",
        "No referrals sent this month.",
        "",
        "Hires: 0",
        "No hires this month.",
        "",
        "Follow-ups due: 0",
        "No follow-ups due this month.",
        "",
        "Follow-ups overdue: 0",
        "No overdue follow-ups.",
        "",
        "Waiting for reply: 0",
        "No one waiting for a reply.",
        "",
        "Out of 1 collected, 1 booked (100%).",
      ].join("\n"),
    );
    // Nothing from outside the filter leaks in.
    expect(text).not.toContain("US-Bangla Airlines");
    expect(text).not.toContain("Rakibul Islam");
    expect(text).not.toContain("ReachSavvy");
  });

  it("(4) monthly period title + live this-month numbers", () => {
    const report: TextReportSource = {
      template: "monthly",
      period: { key: "this-month", label: "This month, December 2026", from: MONTH_FROM, to: MONTH_TO },
      kpis: {
        outreachAttempts: 1,
        meaningfulConversations: 0,
        uniquePeopleContacted: 1,
        uniqueCompaniesContacted: 1,
        requisitionsCollected: 10,
        stageMovements: { Contacting: 5, Booked: 2, Closed: 1 },
        stageMovementsTotal: 8,
        referralsSent: 0,
        shortlisted: 0,
        hires: 0,
        followUpsDue: 0,
        followUpsOverdue: 0,
        waitingForReply: 1,
      },
      cohortConversion: { cohortSize: 10, booked: 2, bookedPct: 20 },
    };
    const details: TextReportDetails = {
      companiesContacted: ["US-Bangla Airlines"],
      peopleContacted: ["Rakibul Islam"],
      conversations: [],
      requisitionsCollected: [
        "Fullstack Software Engeener — Smart Technologies (BD) Ltd",
        "Full Stack Magento Developer — Strativ AB",
        "Junior Developers — ZeroSoft",
        "Junior Executive, Software Development — ReachSavvy Solutions Limited",
        "Full Stack Developer Intern — CSI Smart Tech",
        "Full Stack Developer — Nexbild",
        "Support Intern — DataSoft Systems Bangladesh Limited",
        "Junior Frontend Developer — Mugnee Multiple Limited",
        "Software Engineer Intern — Mentors",
        "Software Team — US-Bangla Airlines",
      ],
      stageMovements: [
        {
          stage: "Booked",
          items: [
            "Fullstack Software Engeener — Smart Technologies (BD) Ltd",
            "Junior Executive, Software Development — ReachSavvy Solutions Limited",
          ],
        },
        {
          stage: "Contacting",
          items: [
            "Fullstack Software Engeener — Smart Technologies (BD) Ltd",
            "Junior Frontend Developer — Mugnee Multiple Limited",
            "Support Intern — DataSoft Systems Bangladesh Limited",
            "Full Stack Magento Developer — Strativ AB",
            "Junior Executive, Software Development — ReachSavvy Solutions Limited",
          ],
        },
        { stage: "Closed", items: ["Junior Frontend Developer — Mugnee Multiple Limited"] },
      ],
      newPartners: [
        { company: "ReachSavvy Solutions Limited", roles: ["Junior Executive, Software Development"] },
        { company: "Smart Technologies (BD) Ltd", roles: ["Fullstack Software Engeener"] },
      ],
      shortlisted: [],
      referrals: [],
      hires: [],
      followUpsDue: [],
      followUpsOverdue: [],
      waitingForReply: ["Rakibul Islam — US-Bangla Airlines"],
    };
    const text = buildTextReport(report, details);
    expect(text.split("\n")[0]).toBe("Monthly Report — This month, December 2026");
    expect(text).toContain("Companies contacted: 1\n- US-Bangla Airlines");
    expect(text).toContain("People contacted: 1\n- Rakibul Islam");
    expect(text).toContain("Conversations: 0\nNo conversations recorded.");
    expect(text).toContain("Requisitions collected: 10");
    expect(text).toContain("- Software Team — US-Bangla Airlines");
    expect(text).toContain(
      "Contacting 5: Fullstack Software Engeener — Smart Technologies (BD) Ltd, " +
        "Junior Frontend Developer — Mugnee Multiple Limited, " +
        "Support Intern — DataSoft Systems Bangladesh Limited, " +
        "Full Stack Magento Developer — Strativ AB, " +
        "Junior Executive, Software Development — ReachSavvy Solutions Limited",
    );
    expect(text).toContain(
      "Booked 2: Fullstack Software Engeener — Smart Technologies (BD) Ltd, " +
        "Junior Executive, Software Development — ReachSavvy Solutions Limited",
    );
    expect(text).toContain("Closed 1: Junior Frontend Developer — Mugnee Multiple Limited");
    expect(text).toContain(
      "New partners: 2\n" +
        "- ReachSavvy Solutions Limited — Junior Executive, Software Development\n" +
        "- Smart Technologies (BD) Ltd — Fullstack Software Engeener",
    );
    expect(text).toContain("Companies referred to: 0");
    expect(text).toContain("Hires: 0\nNo hires this month.");
    expect(text).toContain("Waiting for reply: 1\n- Rakibul Islam — US-Bangla Airlines");
    expect(text).toContain("Out of 10 collected, 2 booked (20%).");
    expect(text).not.toContain("No activity recorded");
  });

  it("a count with fewer names than the KPI says so honestly", () => {
    const text = buildTextReport(
      {
        ...EMPTY_DAY,
        kpis: { ...EMPTY_DAY.kpis, outreachAttempts: 1, requisitionsCollected: 3 },
        cohortConversion: { cohortSize: 3, booked: 0, bookedPct: 0 },
      },
      {
        ...emptyTextReportDetails(),
        requisitionsCollected: [
          "Fullstack Software Engeener — Smart Technologies (BD) Ltd",
          "Full Stack Magento Developer — Strativ AB",
        ],
      },
    );
    expect(text).toContain("Requisitions collected: 3");
    expect(text).toContain("…and 1 more not listed.");
    expect(text).toContain("Out of 3 collected, 0 booked (0%).");
  });

  it("companies referred to counts DISTINCT companies, not requisitions", () => {
    // 3 referrals to 2 requisitions at 1 company = 1 company referred to.
    const text = buildTextReport(
      {
        ...EMPTY_DAY,
        template: "monthly",
        period: { key: "this-month", label: "This month, December 2026", from: MONTH_FROM, to: MONTH_TO },
        kpis: { ...EMPTY_DAY.kpis, referralsSent: 3 },
        cohortConversion: { cohortSize: 0, booked: null, bookedPct: null },
      },
      {
        ...emptyTextReportDetails(),
        referrals: [
          { candidateName: "Sakibul Amin", company: "Smart Technologies (BD) Ltd", role: "Fullstack Software Engeener" },
          { candidateName: "Hasnath Ahmed Tamim", company: "Smart Technologies (BD) Ltd", role: "Fullstack Software Engeener" },
          { candidateName: "Sakibul Amin", company: "Smart Technologies (BD) Ltd", role: "Support Intern" },
        ],
      },
    );
    expect(text).toContain("Referrals sent: 3");
    expect(text).toContain("Companies referred to: 1\n- Smart Technologies (BD) Ltd");
    expect(text).not.toContain("Companies referred to: 3");
    expect(text).not.toContain("Companies referred to: 2");
    expect(text).toContain("- Smart Technologies (BD) Ltd — 3 students");
  });
});

describe("text report record extraction", () => {
  it("flips the stored 'Company · Role' label to 'Role — Company'", () => {
    expect(flipCompanyRole("Smart Technologies (BD) Ltd · Fullstack Software Engeener")).toBe(
      "Fullstack Software Engeener — Smart Technologies (BD) Ltd",
    );
    expect(roleCompanyLabel({ company: "ZeroSoft", role: "Junior Developers" })).toBe(
      "Junior Developers — ZeroSoft",
    );
    expect(
      roleCompanyLabel({ entityLabel: "ReachSavvy Solutions Limited · Junior Executive, Software Development" }),
    ).toBe("Junior Executive, Software Development — ReachSavvy Solutions Limited");
    expect(roleCompanyLabel({})).toBeUndefined();
  });

  it("conversations keep person, channel, time, outcome and notes (real live touchpoint)", () => {
    // The single live touchpoint, verbatim: Rakibul Islam, WhatsApp,
    // 6 Dec 2026 00:00Z (= 06:00 Dhaka), no outcome recorded.
    expect(
      conversationsFromRecords([
        {
          personName: "Rakibul Islam",
          company: "US-Bangla Airlines",
          channel: "WhatsApp",
          occurredAt: "2026-12-06T00:00:00.000Z",
          summary: "Called On what's app but didn't received. so send e text follow-up message",
          outcome: "",
          replyStatus: "Waiting for reply",
        },
      ]),
    ).toEqual([
      {
        person: "Rakibul Islam — US-Bangla Airlines",
        channel: "WhatsApp",
        when: "2026-12-06T00:00:00.000Z",
        outcome: undefined,
        notes: "Called On what's app but didn't received. so send e text follow-up message",
      },
    ]);
    expect(formatDhakaDateTime("2026-12-06T00:00:00.000Z")).toBe("6 Dec 2026, 06:00");
    expect(formatDhakaDateTime("2026-12-08T04:30:00.000Z")).toBe("8 Dec 2026, 10:30");
  });

  it("new partners group Booked movements by company (real live Booked labels)", () => {
    expect(
      partnersFromBookedRecords([
        { entityLabel: "Smart Technologies (BD) Ltd · Fullstack Software Engeener" },
        { entityLabel: "ReachSavvy Solutions Limited · Junior Executive, Software Development" },
        // A second Booked role at the same company stays one partner.
        { entityLabel: "Smart Technologies (BD) Ltd · Support Intern" },
        // No usable label: skipped, never invented.
        { entityLabel: "" },
        {},
      ]),
    ).toEqual([
      { company: "ReachSavvy Solutions Limited", roles: ["Junior Executive, Software Development"] },
      { company: "Smart Technologies (BD) Ltd", roles: ["Fullstack Software Engeener", "Support Intern"] },
    ]);
  });

  it("hires keep candidate, company and hire date", () => {
    expect(
      hiresFromRecords([
        { candidateName: "Sakibul Amin", company: "Smart Technologies (BD) Ltd", hireDate: "2026-12-08T00:00:00.000Z" },
        { candidateName: "Hasnath Ahmed Tamim", company: "ReachSavvy Solutions Limited" },
      ]),
    ).toEqual([
      { candidateName: "Sakibul Amin", company: "Smart Technologies (BD) Ltd", hireDate: "2026-12-08T00:00:00.000Z" },
      { candidateName: "Hasnath Ahmed Tamim", company: "ReachSavvy Solutions Limited", hireDate: undefined },
    ]);
  });

  it("waiting-for-reply keeps only waiting touchpoints, as 'Person — Company'", () => {
    expect(
      waitingForReplyFromRecords([
        { personName: "Rakibul Islam", company: "US-Bangla Airlines", replyStatus: "Waiting for reply" },
        { personName: "Nishat Sultana Marha", company: "ReachSavvy Solutions Limited", replyStatus: "Replied" },
        { personName: "Rabeya Zaman", company: "Smart Technologies (BD) Ltd", replyStatus: "Waiting for reply" },
      ]),
    ).toEqual([
      "Rakibul Islam — US-Bangla Airlines",
      "Rabeya Zaman — Smart Technologies (BD) Ltd",
    ]);
  });

  it("follow-ups keep the task title plus its linked requisition label", () => {
    expect(
      followUpsFromRecords([
        { title: "Follow up with Rakibul Islam", relatedLabel: "US-Bangla Airlines · Software Team" },
        { title: "Send CVs to ReachSavvy" },
      ]),
    ).toEqual([
      { title: "Follow up with Rakibul Islam", label: "US-Bangla Airlines · Software Team" },
      { title: "Send CVs to ReachSavvy" },
    ]);
  });
});
