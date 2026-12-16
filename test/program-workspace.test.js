// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APPLICATION_STATUSES,
  ORG_RESEARCH_STATUSES,
  PREPARATION_STAGES,
  REVIEW_FINDING_STATUSES,
  WORKSPACE_BACKUP_KEY,
  WORKSPACE_PROGRAM_STATUSES,
  WORKSPACE_SCHEMA_VERSION,
  WORKSPACE_STORAGE_KEY,
  createProgramWorkspaceStore,
  evaluateProposalCompleteness,
  exportProposalJson,
  exportProposalMarkdown,
  formatDeadlineDisplay,
  resolveProgramWorkspaceMeta,
  validateDateInput,
  validateExternalUrl,
} from '../src/hub/program-workspace.js';
import { EVIDENCE_CATEGORIES, createContributionRecordsStore } from '../src/hub/contribution-tracking.js';
import { createContributionPathwayStore } from '../src/hub/contribution-pathway.js';
import { createLearningGrowthStore } from '../src/hub/learning-growth.js';
import { createStudentSkillProfileStore, createEmptySkillProfile, normalizeSkillProfile } from '../src/hub/skill-matching.js';
import { createHubApiClient } from '../src/hub/hub-api.js';
import { mountHubBeginnerView } from '../src/hub/hub-beginner-view.js';
import { mountHubShell } from '../src/hub/hub-shell.js';
import { parseHubRoute, unmountHub } from '../src/hub/hub-router.js';

const NOW_MS = Date.parse('2026-12-16T12:00:00Z');

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
  };
}

describe('Program Workspace — Official Program & Season Evidence', () => {
  it('derives Announced, Applications Open, Applications Closed, Not Published, Historical, and Unavailable statuses truthfully', () => {
    // GSoC 2027 progression strictly from official catalog window
    expect(resolveProgramWorkspaceMeta('gsoc', 2027, { nowMs: Date.parse('2026-12-16T00:00:00Z') }).status).toBe(
      WORKSPACE_PROGRAM_STATUSES.ANNOUNCED
    );
    expect(resolveProgramWorkspaceMeta('gsoc', 2027, { nowMs: Date.parse('2027-03-20T12:00:00Z') }).status).toBe(
      WORKSPACE_PROGRAM_STATUSES.APPLICATIONS_OPEN
    );
    expect(resolveProgramWorkspaceMeta('gsoc', 2027, { nowMs: Date.parse('2027-04-02T00:00:00Z') }).status).toBe(
      WORKSPACE_PROGRAM_STATUSES.APPLICATIONS_CLOSED
    );

    // GSSoC 2027 is unannounced — zero fabricated deadlines or eligibility
    const gssoc27 = resolveProgramWorkspaceMeta('gssoc', 2027, { nowMs: NOW_MS });
    expect(gssoc27.status).toBe(WORKSPACE_PROGRAM_STATUSES.NOT_PUBLISHED);
    expect(gssoc27.officialDeadlines).toEqual([]);
    expect(gssoc27.eligibility).toEqual([]);
    expect(gssoc27.eligibilityNote).toContain('not yet');

    // Historical cohorts remain strictly historical
    const gsoc26 = resolveProgramWorkspaceMeta('gsoc', 2026, { nowMs: NOW_MS });
    const gssoc26 = resolveProgramWorkspaceMeta('gssoc', 2026, { nowMs: NOW_MS });
    expect(gsoc26.status).toBe(WORKSPACE_PROGRAM_STATUSES.HISTORICAL);
    expect(gsoc26.isHistorical).toBe(true);
    expect(gssoc26.status).toBe(WORKSPACE_PROGRAM_STATUSES.HISTORICAL);
    expect(gssoc26.isHistorical).toBe(true);

    // Missing/unknown program or year
    const missing = resolveProgramWorkspaceMeta('unknown', 2030, { nowMs: NOW_MS });
    expect(missing.status).toBe(WORKSPACE_PROGRAM_STATUSES.UNAVAILABLE);
    expect(missing.officialDeadlines).toEqual([]);
  });
});

describe('Program Workspace — Orgs, Ideas, Checklist, Proposals, Deadlines & Storage', () => {
  it('saves researched orgs, prevents duplicates, preserves official evidence, and isolates program/year', () => {
    const store = createProgramWorkspaceStore({ storage: makeMemoryStorage(), nowFn: () => NOW_MS });
    const saved = store.saveOrg({
      programKey: 'gsoc',
      year: 2026,
      orgId: 'alpha',
      orgName: 'Alpha Org',
      officialEvidenceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/alpha',
      seasonStatus: 'historical',
      isHistorical: true,
      repositories: ['alpha/core'],
      technologies: ['Python'],
    });
    expect(saved.ok).toBe(true);
    expect(store.saveOrg({ programKey: 'gsoc', year: 2026, orgId: 'alpha', orgName: 'Alpha Org' }).duplicate).toBe(true);
    // Same orgId in GSSoC 2026 is isolated and allowed
    expect(store.saveOrg({ programKey: 'gssoc', year: 2026, orgId: 'alpha', orgName: 'Alpha Org' }).ok).toBe(true);

    const upd = store.updateOrg('gsoc:2026:alpha', {
      researchStatus: ORG_RESEARCH_STATUSES[3],
      officialEvidenceUrl: 'https://evil.example/fake',
      isHistorical: false,
      researchNotes: 'Checked docs',
    });
    expect(upd.org.researchStatus).toBe('Ready to Consider');
    // Official evidence URL & historical flag cannot be overwritten by user edits
    expect(upd.org.officialEvidenceUrl).toContain('summerofcode.withgoogle.com');
    expect(upd.org.isHistorical).toBe(true);
    expect(store.removeOrg('gsoc:2026:alpha').ok).toBe(true);
    expect(store.restoreBackup().ok).toBe(true);
    expect(store.load().savedOrgs).toHaveLength(2);
  });

  it('validates official vs personal project ideas, URLs, historical markers, editing, and deletion', () => {
    const store = createProgramWorkspaceStore({ storage: makeMemoryStorage(), nowFn: () => NOW_MS });
    expect(validateExternalUrl('javascript:alert(1)').ok).toBe(false);
    expect(store.addProjectIdea({ programKey: 'gsoc', year: 2027, title: 'No URL', sourceType: 'official' }).ok).toBe(false);
    expect(
      store.addProjectIdea({ programKey: 'gsoc', year: 2027, title: 'Bad URL', sourceType: 'official', officialSourceUrl: 'javascript:bad()' }).ok
    ).toBe(false);

    const official = store.addProjectIdea({
      programKey: 'gsoc',
      year: 2026,
      title: 'CLI Refactor',
      orgName: 'Alpha Org',
      sourceType: 'official',
      isHistorical: true,
      officialSourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/alpha',
      expectedSkills: ['Python', 'Pytest'],
      technicalRequirements: 'Familiarity with Python CLI testing.',
    });
    expect(official.ok).toBe(true);
    expect(official.idea.isHistorical).toBe(true);

    const personal = store.addProjectIdea({
      programKey: 'gsoc',
      year: 2027,
      title: 'My Custom Draft Idea',
      sourceType: 'personal',
    });
    expect(personal.ok).toBe(true);
    expect(personal.idea.sourceType).toBe('personal');
    expect(store.updateProjectIdea(personal.idea.id, { studentNotes: 'Ask maintainer' }).idea.studentNotes).toBe('Ask maintainer');
    expect(store.deleteProjectIdea(personal.idea.id).ok).toBe(true);
  });

  it('persists checklist completion, undo, custom personal items, notes, malformed JSON, unsupported version, and unavailable storage', () => {
    const mem = makeMemoryStorage();
    const store = createProgramWorkspaceStore({ storage: mem, nowFn: () => NOW_MS });
    expect(PREPARATION_STAGES).toHaveLength(5);

    expect(store.toggleChecklistItem('gsoc', 2027, 'pu-guidelines', true).bucket.completedIds).toContain('pu-guidelines');
    expect(store.toggleChecklistItem('gsoc', 2027, 'pu-guidelines', false).bucket.completedIds).not.toContain('pu-guidelines');
    const custom = store.addCustomChecklistItem('gsoc', 2027, 'org-research', 'Ask clarifying question');
    expect(custom.ok).toBe(true);
    store.toggleChecklistItem('gsoc', 2027, custom.itemId, true);
    store.setChecklistNotes('gsoc', 2027, 'Reviewed FAQ.');
    expect(store.load().checklist['gsoc-2027'].notes).toBe('Reviewed FAQ.');
    expect(store.removeCustomChecklistItem('gsoc', 2027, custom.itemId).bucket.customItems).toHaveLength(0);

    // Malformed & unsupported schema handling
    mem.setItem(WORKSPACE_STORAGE_KEY, '{broken');
    expect(store.load().corrupted).toBe(true);
    mem.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify({ schemaVersion: WORKSPACE_SCHEMA_VERSION + 2 }));
    expect(store.load().unsupportedVersion).toBe(true);

    // Storage unavailable
    const broken = createProgramWorkspaceStore({
      storage: {
        getItem() { throw new Error('blocked'); },
        setItem() { throw new Error('blocked'); },
        removeItem() { throw new Error('blocked'); },
      },
    });
    expect(broken.load().ok).toBe(false);
    expect(broken.createProposal({ programKey: 'gsoc', year: 2027 }).ok).toBe(false);
  });

  it('supports proposal CRUD, versioning, restore, duplicate, rename, delete, Markdown/JSON exports, and deterministic review with no quality score', () => {
    const mem = makeMemoryStorage();
    const store = createProgramWorkspaceStore({ storage: mem, nowFn: () => NOW_MS });
    const created = store.createProposal({ programKey: 'gsoc', year: 2027, name: 'Initial Draft', orgName: 'Alpha' });
    expect(created.ok).toBe(true);

    // Review on blank draft flags missing sections & insufficient prerequisites (zero numeric quality score)
    const emptyRev = evaluateProposalCompleteness(created.proposal);
    expect(emptyRev.summaryCounts.missingCount).toBeGreaterThan(0);
    expect(emptyRev.findings.some((f) => f.id === 'check:prerequisites' && f.status === REVIEW_FINDING_STATUSES.INSUFFICIENT)).toBe(true);
    expect('score' in emptyRev).toBe(false);

    // Populate sections & save version snapshot
    store.updateProposal(created.proposal.id, {
      sections: {
        title: 'CLI Refactor Proposal',
        abstract: 'Refactor CLI flags cleanly to improve usability and automated testing coverage.',
        problemStatement: 'Existing flags lack strict validation and clear user-facing error handling.',
        proposedSolution: 'Scope includes updating CLI parser deliverables; out of scope is GUI work.',
        technicalApproach: 'Use Python argparse subcommands with modular handler functions.',
        skillsExperience: 'Built small Python scripts and pytest unit tests.',
        implementationPlan: '1. Audit parser\n2. Implement handlers\n3. Add regression tests',
        milestonesTimeline: 'Week 1-2: Audit. Week 3-4: Build handlers. Week 5-6: Tests.',
        testingStrategy: 'Unit tests in pytest covering valid, empty, and malformed inputs.',
        risksMitigation: 'Risk: breaking existing flags. Mitigation: preserve aliases and deprecation notices.',
        references: 'https://github.com/alpha/core/issues/12',
      },
      importedContext: {
        capturedAt: '2026-12-16T12:00:00Z',
        skillSummary: 'Experience: Beginner · Know: Python',
        contributions: ['alpha/core PR #4 (User Recorded)'],
        learningGoals: ['Pytest [Planned]'],
        milestones: [],
      },
    });
    const ver = store.saveProposalVersion(created.proposal.id, 'v1 Snapshot');
    expect(ver.ok).toBe(true);

    // Overwrite then restore version
    store.updateProposal(created.proposal.id, { sections: { title: 'Temporary Title' } });
    expect(store.restoreProposalVersion(created.proposal.id, ver.version.id).proposal.sections.title).toBe('CLI Refactor Proposal');

    // Duplicate & rename
    const dup = store.duplicateProposal(created.proposal.id);
    expect(dup.ok).toBe(true);
    expect(dup.proposal.name).toContain('(Copy)');
    store.updateProposal(dup.proposal.id, { name: 'Alt Draft' });
    expect(store.load().proposals.find((p) => p.id === dup.proposal.id).name).toBe('Alt Draft');

    // Review linked to project idea checks unmentioned expected skills
    const rev = evaluateProposalCompleteness(
      store.load().proposals.find((p) => p.id === created.proposal.id),
      { projectIdea: { title: 'CLI Refactor', expectedSkills: ['Python', 'Docker'], technicalRequirements: 'Python + Docker' } }
    );
    expect(rev.findings.find((f) => f.id === 'check:prerequisites').explanation).toContain('Docker');
    expect(rev.disclaimer).toContain('never measures technical quality');

    // Markdown & JSON export keep imported context separate & preserve written text
    const active = store.load().proposals.find((p) => p.id === created.proposal.id);
    const md = exportProposalMarkdown(active, { programLabel: 'GSoC 2027', orgName: 'Alpha', projectTitle: 'CLI Refactor' });
    expect(md).toContain('# CLI Refactor Proposal');
    expect(md).toContain('Optional Supporting Context (Imported from Repology');
    const jsonParsed = JSON.parse(exportProposalJson(active, { review: rev, programLabel: 'GSoC 2027' }));
    expect(jsonParsed.evidenceCategory).toBe(EVIDENCE_CATEGORIES.USER_RECORDED);
    expect(jsonParsed.sections.title).toBe('CLI Refactor Proposal');

    // Delete saves backup
    expect(store.deleteProposal(dup.proposal.id).ok).toBe(true);
    expect(mem.getItem(WORKSPACE_BACKUP_KEY)).toBeTruthy();
  });

  it('validates deadlines, local timezone formatting with original timestamp preservation, missing tz, date-only safety, application statuses, user-recorded outcomes, and reminders', () => {
    expect(validateDateInput('2027-02-30').ok).toBe(false);
    expect(validateDateInput('not-a-date').ok).toBe(false);
    expect(validateDateInput('2027-03-30T18:00:00').missingTimezone).toBe(true);
    expect(validateDateInput('2027-03-30T18:00:00Z').kind).toBe('timestamp');

    // Date-only values must NEVER invent a time or reinterpret as UTC
    expect(formatDeadlineDisplay('2027-03-30')).toBe('2027-03-30 (date only — no time or timezone specified)');
    // Missing timezone & invalid timestamps reported honestly
    expect(formatDeadlineDisplay('2027-03-30T18:00:00')).toContain('timezone missing');
    expect(formatDeadlineDisplay('2027-02-30')).toContain('Invalid deadline');
    // Explicit timezone conversion preserves original official timestamp verbatim
    const kolkataFormatted = formatDeadlineDisplay('2027-03-30T18:00:00Z', { isOfficial: true, timeZone: 'Asia/Kolkata' });
    expect(kolkataFormatted).toContain('(original: 2027-03-30T18:00:00Z)');
    expect(kolkataFormatted).toContain('23:30');
    expect(formatDeadlineDisplay('', { isOfficial: true })).toBe('Official deadline unavailable');

    const store = createProgramWorkspaceStore({ storage: makeMemoryStorage(), nowFn: () => NOW_MS });
    expect(store.upsertApplication('gsoc', 2027, { personalDeadline: '2027-02-30' }).ok).toBe(false);
    expect(APPLICATION_STATUSES).toEqual([
      'Not Started',
      'Preparing',
      'Drafting',
      'Ready for Personal Review',
      'Submitted',
      'Withdrawn',
      'Outcome Unavailable',
      'Accepted',
      'Rejected',
    ]);
    for (const st of ['Submitted', 'Withdrawn', 'Outcome Unavailable', 'Accepted', 'Rejected']) {
      const res = store.upsertApplication('gsoc', 2027, { status: st, submissionDate: '2027-03-29' });
      expect(res.ok).toBe(true);
      expect(res.application.statusEvidenceCategory).toBe(EVIDENCE_CATEGORIES.USER_RECORDED);
    }
    const rem = store.addReminder({ programKey: 'gsoc', year: 2027, title: 'Review draft', dueDate: '2027-03-20' });
    expect(rem.ok).toBe(true);
    expect(rem.reminder.isOfficial).toBe(false);
    expect(store.deleteReminder(rem.reminder.id).reminders).toHaveLength(0);
  });
});

describe('Program Workspace — Full Hub UI Integration', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    unmountHub();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('integrates Org Profile save, Skill Profile, Contributions, Learning Goals, Proposals, Review, Exports, and Deadlines with 0 extra API calls', () => {
    const dirs = {
      'gsoc-2026': {
        program: 'GSoC',
        year: 2026,
        organizations: [
          {
            id: 'py-alpha',
            name: 'Py Alpha',
            summary: 'Python docs and testing org.',
            languages: ['Python'],
            representativeRepos: [{ fullName: 'pyalpha/core', language: 'Python', beginnerFriendlyHint: true }],
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/py-alpha',
          },
        ],
      },
      'gssoc-2026': { program: 'GSSoC', year: 2026, organizations: [] },
    };
    const fetchSpy = vi.fn(async () => {
      throw new Error('Unexpected API call in Program Applications workspace');
    });
    const analyzeSpy = vi.fn(async () => ({ ok: false }));

    createStudentSkillProfileStore({ nowFn: () => NOW_MS }).save(
      normalizeSkillProfile({
        ...createEmptySkillProfile(),
        experienceLevel: 'beginner',
        languages: { known: ['Python'], familiar: [], learning: [] },
      }).profile
    );
    createContributionRecordsStore({ nowFn: () => NOW_MS }).createRecord({
      orgName: 'Py Alpha',
      repoFullName: 'pyalpha/core',
      issueNumber: 5,
      issueTitle: 'Add docs check',
      issueUrl: 'https://github.com/pyalpha/core/issues/5',
      userStatus: 'In Progress',
      programKey: 'gsoc',
      programLabel: 'GSoC 2026',
    });
    createLearningGrowthStore({ nowFn: () => NOW_MS }).createGoal({
      skill: 'Testing',
      description: 'Write pytest suite',
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const shell = mountHubShell(host, {
      route: parseHubRoute('/hub/programs/beginner'),
      title: 'Beginner Discovery',
      eyebrow: 'Open Source Hub',
      badges: [],
    });
    mountHubBeginnerView(shell, {
      getDirectory: (id) => dirs[id] || { organizations: [] },
      getFreshnessMeta: () => ({ freshnessState: 'fresh', lastVerified: '2026-12-14' }),
      isSnapshotsLoaded: () => true,
      loadSnapshots: async () => true,
      getCachedRepoAnalysis: () => null,
      analyzeRepo: analyzeSpy,
      hubClient: createHubApiClient({ fetchImpl: fetchSpy, nowFn: () => NOW_MS }),
      nowFn: () => NOW_MS,
    });

    // Save org directly from Organization Profile (prevents duplicates)
    shell.root.querySelector('[data-view-profile-id*="py-alpha"]').click();
    const saveWsBtn = shell.root.querySelector('[data-save-workspace-org]');
    expect(saveWsBtn).not.toBeNull();
    saveWsBtn.click();
    expect(shell.root.querySelector('[data-save-workspace-org]').disabled).toBe(true);

    // Open Program Applications tab -> verify GSoC 2027 Announced vs GSSoC 2027 Not Published
    shell.root.querySelector('[data-beginner-tab="applications"]').click();
    expect(shell.root.querySelector('[data-workspace-overview="gsoc-2027"]').textContent).toContain('Announced');
    shell.root.querySelector('#workspace-program-select').value = 'gssoc';
    shell.root.querySelector('#workspace-program-select').dispatchEvent(new Event('change', { bubbles: true }));
    expect(shell.root.querySelector('[data-workspace-overview="gssoc-2027"]').textContent).toContain('Not Published');

    // Switch to GSoC 2026 to verify saved org + historical badge + keyboard sub-tab nav
    shell.root.querySelector('#workspace-program-select').value = 'gsoc';
    shell.root.querySelector('#workspace-program-select').dispatchEvent(new Event('change', { bubbles: true }));
    shell.root.querySelector('#workspace-year-select').value = '2026';
    shell.root.querySelector('#workspace-year-select').dispatchEvent(new Event('change', { bubbles: true }));
    const ovSub = shell.root.querySelector('[data-workspace-subtab="overview"]');
    ovSub.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(shell.root.querySelector('[data-workspace-orgs="gsoc-2026"]').textContent).toContain('Py Alpha');
    expect(shell.root.querySelector('[data-workspace-orgs="gsoc-2026"]').textContent).toContain('Historical Cohort');

    // Project Ideas -> Add personal idea -> Start Proposal Draft
    shell.root.querySelector('[data-workspace-subtab="ideas"]').click();
    shell.root.querySelector('#btn-workspace-new-idea').click();
    shell.root.querySelector('#idea-title-input').value = 'Docs Validator CLI';
    shell.root.querySelector('#idea-org-input').value = 'Py Alpha';
    shell.root.querySelector('#workspace-idea-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(shell.root.querySelector('[data-workspace-ideas="gsoc-2026"]').textContent).toContain('Docs Validator CLI');
    shell.root.querySelector('[data-project-idea-id] .btn-primary').click();

    // Proposals -> Edit, Attach Context, Save Version, Review, Preview MD & JSON
    shell.root.querySelector('#proposal-sec-abstract').value = 'Build a lightweight CLI tool to validate documentation links automatically.';
    shell.root.querySelector('#btn-proposal-save').click();
    shell.root.querySelector('#btn-proposal-import-context').click();
    shell.root.querySelector('#btn-proposal-save-version').click();
    shell.root.querySelector('#btn-proposal-preview-toggle').click();
    expect(shell.root.querySelector('[data-proposal-imported-context]').textContent).toContain('Python');
    expect(shell.root.querySelector('[data-proposal-preview-md]').textContent).toContain('Build a lightweight CLI tool');
    expect(JSON.parse(shell.root.querySelector('[data-proposal-export-json]').textContent).versionsCount).toBe(1);
    expect(shell.root.querySelector('[data-proposal-review]').textContent).toContain('never measures technical quality');

    // Checklist & Deadlines
    shell.root.querySelector('[data-workspace-subtab="checklist"]').click();
    const cb = shell.root.querySelector('[data-checklist-item="pu-guidelines"]');
    cb.checked = true;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
    expect(JSON.parse(localStorage.getItem(WORKSPACE_STORAGE_KEY)).checklist['gsoc-2026'].completedIds).toContain('pu-guidelines');

    shell.root.querySelector('[data-workspace-subtab="deadlines"]').click();
    shell.root.querySelector('#app-status-select').value = 'Submitted';
    shell.root.querySelector('#workspace-application-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(shell.root.querySelector('#workspace-feedback-banner').textContent).toContain('User Recorded');

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(analyzeSpy).not.toHaveBeenCalled();
  });
});

describe('Program Workspace — Proposal Autosave & Loss Prevention', () => {
  let activeShell = null;

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    activeShell?.destroy?.();
    activeShell = null;
    unmountHub();
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function mountProposals({ workspaceStore = null } = {}) {
    activeShell?.destroy?.();
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    const shell = mountHubShell(host, {
      route: parseHubRoute('/hub/programs/beginner?tab=applications&program=gsoc&year=2027&sub=proposals'),
      title: 'Beginner Discovery',
      eyebrow: 'Open Source Hub',
      badges: [],
    });
    mountHubBeginnerView(shell, {
      getDirectory: () => ({ organizations: [] }),
      getFreshnessMeta: () => ({ freshnessState: 'fresh', lastVerified: '2026-12-14' }),
      isSnapshotsLoaded: () => true,
      loadSnapshots: async () => true,
      getCachedRepoAnalysis: () => null,
      workspaceStore,
      hubClient: createHubApiClient({ fetchImpl: vi.fn(), nowFn: () => NOW_MS }),
      search: '?tab=applications&program=gsoc&year=2027&sub=proposals',
      nowFn: () => NOW_MS,
    });
    activeShell = shell;
    return shell;
  }

  it('debounces rapid edits, preserves importedContext/versions/names, and avoids creating version snapshots on autosave', () => {
    const store = createProgramWorkspaceStore({ nowFn: () => NOW_MS });
    const created = store.createProposal({
      programKey: 'gsoc',
      year: 2027,
      name: 'My GSoC Draft',
      importedContext: {
        capturedAt: '2026-12-16T12:00:00Z',
        skillSummary: 'Know: Python',
        contributions: ['org/repo PR #1'],
        learningGoals: [],
        milestones: [],
      },
    });
    const updateSpy = vi.spyOn(store, 'updateProposal');
    const shell = mountProposals({ workspaceStore: store });
    const abstract = shell.root.querySelector('#proposal-sec-abstract');

    // Multiple rapid edits before debounce window collapse into ONE write with latest value
    abstract.value = 'First draft text';
    abstract.dispatchEvent(new Event('input', { bubbles: true }));
    expect(shell.root.querySelector('#proposal-autosave-status').textContent).toBe('Unsaved Changes');
    vi.advanceTimersByTime(250);
    abstract.value = 'Second draft text';
    abstract.dispatchEvent(new Event('input', { bubbles: true }));
    vi.advanceTimersByTime(250);
    expect(updateSpy).not.toHaveBeenCalled();
    abstract.value = 'Final rapid draft text';
    abstract.dispatchEvent(new Event('input', { bubbles: true }));
    vi.advanceTimersByTime(600);

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(shell.root.querySelector('#proposal-autosave-status').textContent).toBe('Saved');
    const persisted = store.load().proposals.find((p) => p.id === created.proposal.id);
    expect(persisted.sections.abstract).toBe('Final rapid draft text');
    expect(persisted.name).toBe('My GSoC Draft');
    expect(persisted.versions).toHaveLength(0);
    expect(persisted.importedContext.skillSummary).toBe('Know: Python');

    // Explicit Save Version Snapshot captures latest text as version 1
    shell.root.querySelector('#btn-proposal-save-version').click();
    expect(store.load().proposals.find((p) => p.id === created.proposal.id).versions).toHaveLength(1);
  });

  it('flushes pending edits on sub-tab navigation, top-tab navigation, draft switching, and reload/unmount', () => {
    const store = createProgramWorkspaceStore({ nowFn: () => NOW_MS });
    const d1 = store.createProposal({ programKey: 'gsoc', year: 2027, name: 'Draft A' }).proposal;
    const d2 = store.createProposal({ programKey: 'gsoc', year: 2027, name: 'Draft B' }).proposal;

    let shell = mountProposals({ workspaceStore: store });
    // Draft B is listed first (newest). Edit Draft B and immediately switch to Draft A before debounce.
    const abstractB = shell.root.querySelector('#proposal-sec-abstract');
    abstractB.value = 'Unsaved Draft B body';
    abstractB.dispatchEvent(new Event('input', { bubbles: true }));
    shell.root.querySelector(`[data-select-proposal-id="${d1.id}"]`).click();
    expect(store.load().proposals.find((p) => p.id === d2.id).sections.abstract).toBe('Unsaved Draft B body');

    // Edit Draft A and immediately switch workspace sub-tab
    const abstractA = shell.root.querySelector('#proposal-sec-abstract');
    abstractA.value = 'Unsaved Draft A subtab text';
    abstractA.dispatchEvent(new Event('input', { bubbles: true }));
    shell.root.querySelector('[data-workspace-subtab="deadlines"]').click();
    expect(store.load().proposals.find((p) => p.id === d1.id).sections.abstract).toBe('Unsaved Draft A subtab text');

    // Return to Proposals, edit again, switch top tab to Learning & Growth
    shell.root.querySelector('[data-workspace-subtab="proposals"]').click();
    const abstractA2 = shell.root.querySelector('#proposal-sec-abstract');
    abstractA2.value = 'Unsaved Draft A top-tab text';
    abstractA2.dispatchEvent(new Event('input', { bubbles: true }));
    shell.root.querySelector('[data-beginner-tab="learning"]').click();
    expect(store.load().proposals.find((p) => p.id === d1.id).sections.abstract).toBe('Unsaved Draft A top-tab text');

    // Edit, destroy shell (simulating unmount/reload before debounce), and remount
    shell.root.querySelector('[data-beginner-tab="applications"]').click();
    const abstractA3 = shell.root.querySelector('#proposal-sec-abstract');
    abstractA3.value = 'Persisted across reload';
    abstractA3.dispatchEvent(new Event('input', { bubbles: true }));
    shell.destroy();
    activeShell = null;

    expect(store.load().proposals.find((p) => p.id === d1.id).sections.abstract).toBe('Persisted across reload');
    shell = mountProposals({ workspaceStore: store });
    shell.root.querySelector(`[data-select-proposal-id="${d1.id}"]`).click();
    expect(shell.root.querySelector('#proposal-sec-abstract').value).toBe('Persisted across reload');
  });

  it('shows Save Failed honestly on storage error, blocks silent navigation loss, prevents bad snapshots, warns on beforeunload & destructive actions', () => {
    const baseStore = createProgramWorkspaceStore({ nowFn: () => NOW_MS });
    const draft = baseStore.createProposal({ programKey: 'gsoc', year: 2027, name: 'Protected Draft', sections: { abstract: 'Baseline' } }).proposal;
    baseStore.saveProposalVersion(draft.id, 'v1');
    let failWrites = true;
    const flakyStore = {
      ...baseStore,
      updateProposal(id, patch) {
        if (failWrites) return { ok: false, error: 'Storage quota exceeded' };
        return baseStore.updateProposal(id, patch);
      },
    };

    const shell = mountProposals({ workspaceStore: flakyStore });
    const abstract = shell.root.querySelector('#proposal-sec-abstract');
    abstract.value = 'Important unsaved edit';
    abstract.dispatchEvent(new Event('input', { bubbles: true }));
    vi.advanceTimersByTime(600);

    // Must never claim Saved when storage write failed
    expect(shell.root.querySelector('#proposal-autosave-status').textContent).toContain('Save Failed');
    expect(shell.root.querySelector('#proposal-autosave-status').textContent).toContain('Storage quota exceeded');

    // Attempt top-tab & sub-tab navigation -> kept on editor with unsaved text intact
    shell.root.querySelector('[data-workspace-subtab="deadlines"]').click();
    expect(shell.root.querySelector('#proposal-sec-abstract').value).toBe('Important unsaved edit');
    shell.root.querySelector('[data-beginner-tab="learning"]').click();
    expect(shell.root.querySelector('#proposal-sec-abstract').value).toBe('Important unsaved edit');

    // Save Version Snapshot refuses to snapshot stale content
    shell.root.querySelector('#btn-proposal-save-version').click();
    expect(baseStore.load().proposals[0].versions).toHaveLength(1);
    expect(shell.root.querySelector('#workspace-feedback-banner').textContent).toContain('Save Failed');

    // beforeunload warns browser before losing failed/unsaved edits
    const unloadEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadEvent);
    expect(unloadEvent.defaultPrevented).toBe(true);

    // Destructive actions warn explicitly before discarding unsaved edits
    const restoreDet = [...shell.root.querySelectorAll('details')].find((d) => d.textContent.includes('Saved Versions'));
    restoreDet.open = true;
    shell.root.querySelector('[data-restore-version-id]').click();
    expect(shell.root.querySelector('[data-confirm-restore-version]').textContent).toContain('Discard Unsaved');
    shell.root.querySelector('#btn-workspace-clear').click();
    expect(shell.root.querySelector('#btn-workspace-clear-confirm').textContent).toContain('Discard Unsaved');

    // Once storage recovers, Save Draft succeeds cleanly
    failWrites = false;
    shell.root.querySelector('#btn-proposal-save').click();
    expect(shell.root.querySelector('#proposal-autosave-status').textContent).toBe('Saved');
    expect(baseStore.load().proposals[0].sections.abstract).toBe('Important unsaved edit');
  });

  it('handles unavailable storage without crashing or falsely claiming Saved', () => {
    const unavailableStore = createProgramWorkspaceStore({
      storage: {
        getItem() { throw new Error('blocked'); },
        setItem() { throw new Error('blocked'); },
        removeItem() { throw new Error('blocked'); },
      },
      nowFn: () => NOW_MS,
    });
    const shell = mountProposals({ workspaceStore: unavailableStore });
    expect(shell.root.textContent).toContain('Storage Unavailable');
  });
});

describe('Program Workspace — Targeted Phase 5 Completion UI Flows', () => {
  let activeShell = null;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    activeShell?.destroy?.();
    activeShell = null;
    unmountHub();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  function mountWorkspace({ search = '?tab=applications&program=gsoc&year=2026&sub=orgs', workspaceStore = null } = {}) {
    activeShell?.destroy?.();
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    const shell = mountHubShell(host, {
      route: parseHubRoute(`/hub/programs/beginner${search}`),
      title: 'Beginner Discovery',
      eyebrow: 'Open Source Hub',
      badges: [],
    });
    mountHubBeginnerView(shell, {
      getDirectory: () => ({ organizations: [] }),
      getFreshnessMeta: () => ({ freshnessState: 'fresh', lastVerified: '2026-12-14' }),
      isSnapshotsLoaded: () => true,
      loadSnapshots: async () => true,
      getCachedRepoAnalysis: () => null,
      workspaceStore,
      hubClient: createHubApiClient({ fetchImpl: vi.fn(), nowFn: () => NOW_MS }),
      search,
      nowFn: () => NOW_MS,
    });
    activeShell = shell;
    return shell;
  }

  it('edits saved org repositories (add, edit, remove, reject invalid), preserves official evidence, and shows pathway progress distinctly', () => {
    const store = createProgramWorkspaceStore({ nowFn: () => NOW_MS });
    store.saveOrg({
      programKey: 'gsoc',
      year: 2026,
      orgId: 'alpha',
      orgName: 'Alpha Org',
      officialEvidenceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/alpha',
      isHistorical: true,
      repositories: ['alpha/core'],
      technologies: ['Python'],
    });
    const pathwayStore = createContributionPathwayStore({ nowFn: () => NOW_MS });
    pathwayStore.toggleStep('alpha/core#10', 'understand-issue', { completed: true });
    pathwayStore.toggleStep('alpha/core#10', 'review-guidelines', { completed: true });

    const shell = mountWorkspace({ workspaceStore: store });
    const cardText = shell.root.querySelector('[data-saved-org-id="gsoc:2026:alpha"]').textContent;
    expect(cardText).toContain('2 personal step(s) completed across 1 issue(s)');
    expect(cardText).toContain('not verified repository readiness');

    // Add invalid slug -> rejected
    shell.root.querySelector('[data-edit-saved-org="gsoc:2026:alpha"]').click();
    shell.root.querySelector('#ws-org-new-repo-alpha').value = 'not a repo';
    shell.root.querySelector('[data-ws-org-add-repo="gsoc:2026:alpha"]').click();
    expect(shell.root.querySelector('#workspace-feedback-banner').textContent).toContain('Invalid repository reference');

    // Add valid repo, edit existing repo, save, then remove one repo
    shell.root.querySelector('#ws-org-new-repo-alpha').value = 'alpha/docs';
    shell.root.querySelector('[data-ws-org-add-repo="gsoc:2026:alpha"]').click();
    shell.root.querySelector('[data-ws-org-repo-index="0"]').value = 'alpha/cli';
    shell.root.querySelector('[data-saved-org-id="gsoc:2026:alpha"] form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    let saved = store.load().savedOrgs[0];
    expect(saved.repositories).toEqual(['alpha/cli', 'alpha/docs']);
    expect(saved.officialEvidenceUrl).toContain('summerofcode.withgoogle.com');

    shell.root.querySelector('[data-edit-saved-org="gsoc:2026:alpha"]').click();
    shell.root.querySelector('[data-ws-org-remove-repo="1"]').click();
    shell.root.querySelector('[data-saved-org-id="gsoc:2026:alpha"] form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    saved = store.load().savedOrgs[0];
    expect(saved.repositories).toEqual(['alpha/cli']);
  });

  it('links project ideas to saved orgs strictly within current program/year and validates official idea URLs in UI', () => {
    const store = createProgramWorkspaceStore({ nowFn: () => NOW_MS });
    store.saveOrg({ programKey: 'gsoc', year: 2026, orgId: 'gsoc-org', orgName: 'GSoC 26 Org' });
    store.saveOrg({ programKey: 'gssoc', year: 2026, orgId: 'gssoc-org', orgName: 'GSSoC 26 Org' });
    store.saveOrg({ programKey: 'gsoc', year: 2027, orgId: 'gsoc27-org', orgName: 'GSoC 27 Org' });

    // Store layer blocks cross-program & cross-year orgId associations
    expect(store.addProjectIdea({ programKey: 'gsoc', year: 2026, title: 'Leak 1', orgId: 'gssoc-org' }).ok).toBe(false);
    expect(store.addProjectIdea({ programKey: 'gsoc', year: 2026, title: 'Leak 2', orgId: 'gsoc27-org' }).ok).toBe(false);

    const shell = mountWorkspace({ search: '?tab=applications&program=gsoc&year=2026&sub=ideas', workspaceStore: store });
    shell.root.querySelector('#btn-workspace-new-idea').click();

    // Dropdown lists ONLY GSoC 2026 saved orgs
    const options = [...shell.root.querySelectorAll('#idea-org-select option')].map((o) => o.value);
    expect(options).toEqual(['', 'gsoc-org']);

    // Official idea without URL displays explicit error banner and does not save
    shell.root.querySelector('#idea-title-input').value = 'Official Missing URL';
    shell.root.querySelector('#idea-source-type').value = 'official';
    shell.root.querySelector('#idea-url-input').value = '';
    shell.root.querySelector('#workspace-idea-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(shell.root.querySelector('#workspace-feedback-banner').textContent).toContain('official source URL');
    expect(store.load().projectIdeas).toHaveLength(0);

    // Selecting saved org stores BOTH orgId and orgName
    shell.root.querySelector('#idea-title-input').value = 'Official Valid Idea';
    shell.root.querySelector('#idea-source-type').value = 'official';
    shell.root.querySelector('#idea-org-select').value = 'gsoc-org';
    shell.root.querySelector('#idea-org-select').dispatchEvent(new Event('change', { bubbles: true }));
    shell.root.querySelector('#idea-url-input').value = 'https://summerofcode.withgoogle.com/programs/2026/organizations/gsoc-org';
    shell.root.querySelector('#workspace-idea-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const savedOfficial = store.load().projectIdeas[0];
    expect(savedOfficial.orgId).toBe('gsoc-org');
    expect(savedOfficial.orgName).toBe('GSoC 26 Org');
    expect(savedOfficial.sourceType).toBe('official');

    // Personal idea without an organization remains supported
    shell.root.querySelector('#btn-workspace-new-idea').click();
    shell.root.querySelector('#idea-title-input').value = 'Unlinked Personal Idea';
    shell.root.querySelector('#idea-source-type').value = 'personal';
    shell.root.querySelector('#workspace-idea-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const savedPersonal = store.load().projectIdeas.find((i) => i.title === 'Unlinked Personal Idea');
    expect(savedPersonal.orgId).toBe('');
    expect(savedPersonal.sourceType).toBe('personal');
  });

  it('exercises checklist undo/custom items/notes, reminders add/delete, proposal rename/duplicate/delete/restore/downloads, Not Applicable & Timeline review, and dirty program/year switch', () => {
    const store = createProgramWorkspaceStore({ nowFn: () => NOW_MS });
    const shell = mountWorkspace({ search: '?tab=applications&program=gssoc&year=2027&sub=checklist', workspaceStore: store });

    // Checklist check -> undo -> custom item add/remove -> notes save
    let cb = shell.root.querySelector('[data-checklist-item="pu-guidelines"]');
    cb.checked = true;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
    expect(store.load().checklist['gssoc-2027'].completedIds).toContain('pu-guidelines');
    cb = shell.root.querySelector('[data-checklist-item="pu-guidelines"]');
    cb.checked = false;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
    expect(store.load().checklist['gssoc-2027'].completedIds).not.toContain('pu-guidelines');
    shell.root.querySelector('#checklist-custom-input').value = 'Ask maintainer about tests';
    shell.root.querySelector('#btn-checklist-add-custom').closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(store.load().checklist['gssoc-2027'].customItems).toHaveLength(1);
    [...shell.root.querySelectorAll('.hub-pathway-stage button')].find((b) => b.textContent === 'Remove').click();
    expect(store.load().checklist['gssoc-2027'].customItems).toHaveLength(0);
    shell.root.querySelector('#checklist-notes-input').value = 'Checked guidelines.';
    shell.root.querySelector('#checklist-notes-input').closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(store.load().checklist['gssoc-2027'].notes).toBe('Checked guidelines.');

    // Reminders add & delete
    shell.root.querySelector('[data-workspace-subtab="deadlines"]').click();
    shell.root.querySelector('#rem-title-input').value = 'Check announcements';
    shell.root.querySelector('#rem-date-input').value = '2027-02-15';
    shell.root.querySelector('#workspace-reminder-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(shell.root.textContent).toContain('Check announcements');
    expect(shell.root.textContent).toContain('User Reminder');
    [...shell.root.querySelectorAll('button')].find((b) => b.textContent === 'Delete').click();
    expect(store.load().reminders).toHaveLength(0);

    // Personal idea linked to GSSoC proposal -> verifies genuine Not Applicable + separate Timeline findings
    const personalIdea = store.addProjectIdea({ programKey: 'gssoc', year: 2027, title: 'Docs Idea', sourceType: 'personal' }).idea;
    const draft = store.createProposal({
      programKey: 'gssoc',
      year: 2027,
      name: 'GSSoC Draft',
      projectIdeaId: personalIdea.id,
      sections: { milestonesTimeline: 'Deliverable: Build CLI command parser and docs guide.' },
    }).proposal;
    const rev = evaluateProposalCompleteness(draft, { projectIdea: personalIdea });
    expect(rev.findings.find((f) => f.id === 'check:official-idea-source')?.status).toBe(REVIEW_FINDING_STATUSES.NOT_APPLICABLE);
    expect(rev.findings.find((f) => f.id === 'check:gsoc-extended-timeline')?.status).toBe(REVIEW_FINDING_STATUSES.NOT_APPLICABLE);
    expect(rev.findings.find((f) => f.id === 'check:milestones')?.status).toBe(REVIEW_FINDING_STATUSES.COMPLETE);
    expect(rev.findings.find((f) => f.id === 'check:timeline')?.status).toBe(REVIEW_FINDING_STATUSES.NEEDS_ATTENTION);
    expect(rev.summaryCounts.notApplicableCount).toBe(2);

    // Proposals UI: Review summary shows n/a + rename + duplicate + version restore + download MD/JSON + delete confirm
    shell.root.querySelector('[data-workspace-subtab="proposals"]').click();
    expect(shell.root.querySelector('[data-proposal-review] > summary').textContent).toContain('2 n/a');
    shell.root.querySelector('#proposal-rename-input').value = 'Renamed Draft';
    [...shell.root.querySelectorAll('button')].find((b) => b.textContent === 'Rename').click();
    expect(store.load().proposals[0].name).toBe('Renamed Draft');

    shell.root.querySelector('#btn-proposal-save-version').click();
    shell.root.querySelector('#btn-proposal-duplicate').click();
    expect(store.load().proposals).toHaveLength(2);
    [...shell.root.querySelectorAll('button')].find((b) => b.textContent === 'Delete Draft').click();
    [...shell.root.querySelectorAll('button')].find((b) => b.textContent === 'Confirm Delete').click();
    expect(store.load().proposals).toHaveLength(1);

    // Markdown & JSON download triggers
    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    const createUrlSpy = vi.fn(() => 'blob:test');
    URL.createObjectURL = createUrlSpy;
    URL.revokeObjectURL = vi.fn();
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    shell.root.querySelector('#btn-proposal-export-md').click();
    shell.root.querySelector('#btn-proposal-export-json').click();
    expect(createUrlSpy).toHaveBeenCalledTimes(2);
    expect(anchorClickSpy).toHaveBeenCalledTimes(2);
    URL.createObjectURL = origCreateObjectUrl;
    URL.revokeObjectURL = origRevokeObjectUrl;

    // Clean restore version works directly
    const restoreDet = [...shell.root.querySelectorAll('details')].find((d) => d.textContent.includes('Saved Versions'));
    restoreDet.open = true;
    shell.root.querySelector('[data-restore-version-id]').click();
    expect(shell.root.querySelector('#workspace-feedback-banner').textContent).toContain('Restored draft content');

    // Dirty proposal edits flush when switching program & year
    const abstract = shell.root.querySelector('#proposal-sec-abstract');
    abstract.value = 'Dirty text saved before program switch';
    abstract.dispatchEvent(new Event('input', { bubbles: true }));
    shell.root.querySelector('#workspace-program-select').value = 'gsoc';
    shell.root.querySelector('#workspace-program-select').dispatchEvent(new Event('change', { bubbles: true }));
    expect(store.load().proposals.find((p) => p.id === draft.id).sections.abstract).toBe('Dirty text saved before program switch');

    // Year switch flush check
    shell.root.querySelector('#workspace-program-select').value = 'gssoc';
    shell.root.querySelector('#workspace-program-select').dispatchEvent(new Event('change', { bubbles: true }));
    const abstract2 = shell.root.querySelector('#proposal-sec-abstract');
    abstract2.value = 'Dirty text saved before year switch';
    abstract2.dispatchEvent(new Event('input', { bubbles: true }));
    shell.root.querySelector('#workspace-year-select').value = '2026';
    shell.root.querySelector('#workspace-year-select').dispatchEvent(new Event('change', { bubbles: true }));
    expect(store.load().proposals.find((p) => p.id === draft.id).sections.abstract).toBe('Dirty text saved before year switch');
  });
});
